#!/bin/sh
# Build optional static RISC-V browser assets from pinned source and upstream image.
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
: "${CFABRIC_SRC:?dedicated CFabric checkout}"
: "${TINYEMU_SRC:?TinyEMU checkout at 56ba49be40a3d24b65bcb3ec2180f2bdddd7b0c3}"
: "${CROSS_CC:?absolute path to an RV64 Linux glibc cross compiler (tested GCC 12.3)}"
E2FSCK=${E2FSCK:-e2fsck}; RESIZE2FS=${RESIZE2FS:-resize2fs}; DEBUGFS=${DEBUGFS:-debugfs}
CFABRIC_SRC=$(cd "$CFABRIC_SRC" && pwd); TINYEMU_SRC=$(cd "$TINYEMU_SRC" && pwd)
git -C "$CFABRIC_SRC" diff --quiet HEAD --
[ "$(git -C "$TINYEMU_SRC" rev-parse HEAD)" = 56ba49be40a3d24b65bcb3ec2180f2bdddd7b0c3 ]
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
make -C "$CFABRIC_SRC" -j"${JOBS:-4}" CC="$CROSS_CC" LEGACY_MICRO=1 CHECKED_C=1 CF_RT_HTTP=0 LDFLAGS='-static -lm -ldl' cfabric
make -C "$CFABRIC_SRC" CC="$CROSS_CC" CFPKG_CFLAGS='-Os -Wall -Wextra -std=c99 -Itools/cfpkg -static' cfpkg
node "$ROOT/vm/targets.mjs" > "$TMP/targets.h"
"$CROSS_CC" -Os -static -I"$TMP" "$ROOT/vm/guest.c" "$ROOT/vm/sync.c" -o "$TMP/cfide-guest"
cp "$CFABRIC_SRC/cfabric" "$TMP/cfabric"
cp "$CFABRIC_SRC/cfpkg" "$TMP/cfpkg"
# Download the original archive unless a verified local copy is supplied.
if [ -n "${DISK_ARCHIVE:-}" ]; then cp "$DISK_ARCHIVE" "$TMP/disk.tar.gz"; else curl --fail --location --retry 2 https://bellard.org/tinyemu/diskimage-linux-riscv-2018-09-23.tar.gz -o "$TMP/disk.tar.gz"; fi
printf '808ecc1b32efdd76103172129b77b46002a616dff2270664207c291e4fde9e14  %s\n' "$TMP/disk.tar.gz" | sha256sum -c -
tar -xzf "$TMP/disk.tar.gz" -C "$TMP" diskimage-linux-riscv-2018-09-23/root-riscv64.bin diskimage-linux-riscv-2018-09-23/bbl64.bin diskimage-linux-riscv-2018-09-23/kernel-riscv64.bin diskimage-linux-riscv-2018-09-23/patches
IMG="$TMP/diskimage-linux-riscv-2018-09-23"; cp "$IMG/root-riscv64.bin" "$TMP/root.img"
"$E2FSCK" -fy "$TMP/root.img" || [ "$?" = 1 ]
if [ -z "${R2_RV64:-}" ]; then
    if [ -z "${R2_SRC:-}" ]; then
        R2_SRC="$TMP/radare2"
        git init -q "$R2_SRC"
        git -C "$R2_SRC" fetch --depth 1 https://github.com/radareorg/radare2.git "${R2_REF:-master}"
        git -C "$R2_SRC" checkout -q FETCH_HEAD
    fi
    if [ -n "${R2_REF:-}" ]; then [ "$(git -C "$R2_SRC" rev-parse HEAD)" = "$R2_REF" ]; fi
    R2_SRC="$R2_SRC" CROSS_CC="$CROSS_CC" sh "$ROOT/vm/build-r2.sh"
    R2_RV64="$R2_SRC/binr/blob/r2blob"
fi
test -x "$R2_RV64"
cp "$R2_RV64" "$TMP/r2"
size=$((49 + ($(wc -c < "$TMP/r2") + $(wc -c < "$TMP/cfpkg")) / 1048576 + 2))
truncate -s "${size}M" "$TMP/root.img"
"$RESIZE2FS" "$TMP/root.img"
for bin in cfabric cfpkg cfide-guest r2; do
    "$DEBUGFS" -w -R "write $TMP/$bin /usr/bin/$bin" "$TMP/root.img"
    "$DEBUGFS" -R "dump /usr/bin/$bin $TMP/verify-$bin" "$TMP/root.img"
    cmp "$TMP/$bin" "$TMP/verify-$bin"
done
OUT="$TMP/toolchain"; mkdir "$OUT"; cp "$IMG/bbl64.bin" "$IMG/kernel-riscv64.bin" "$OUT/"
if [ -n "${R2_SRC:-}" ]; then
    tar -czf "$OUT/radare2-licenses.tar.gz" -C "$R2_SRC" COPYING.md doc/licenses.md doc/licenses \
        subprojects/capstone-v5/LICENSE.TXT subprojects/capstone-v5/LICENSE_LLVM.TXT \
        subprojects/sdb/COPYING subprojects/otezip/README.md \
        subprojects/otezip/src/lib/lzfse/LICENSE subprojects/otezip/src/lib/brotli/LICENSE
fi
gzip -n -9 -c "$TMP/root.img" > "$OUT/root.img.gz"
node -e 'const [version,commit,binarySha256]=process.argv.slice(1);process.stdout.write(JSON.stringify({version,commit,binarySha256,backend:"rv64-guest"})+"\n")' \
    "$(cat "$CFABRIC_SRC/VERSION")" "$(git -C "$CFABRIC_SRC" rev-parse HEAD)" "$(sha256sum "$TMP/cfabric" | cut -d' ' -f1)" > "$OUT/compiler.json"
if [ -n "${R2_SRC:-}" ]; then
    node -e 'const [version,commit,binarySha256]=process.argv.slice(1);console.log(JSON.stringify({version,commit,binarySha256}))' \
        "$(sed -n "1s/.*version : '\([^']*\)'.*/\1/p" "$R2_SRC/meson.build")" "$(git -C "$R2_SRC" rev-parse HEAD)" "$(sha256sum "$TMP/r2" | cut -d' ' -f1)" > "$OUT/radare2.json"
fi
sh "$ROOT/vm/build-emulator.sh" "$TINYEMU_SRC" "$OUT"
cp "$CFABRIC_SRC/LICENSE" "$OUT/CFabric-LICENSE.txt"
tar -czf "$OUT/guest-patches.tar.gz" -C "$IMG" patches
mkdir -p "$ROOT/public/toolchain"; cp "$OUT/"* "$ROOT/public/toolchain/"
printf 'Browser toolchain prepared: %s\n' "$ROOT/public/toolchain"
