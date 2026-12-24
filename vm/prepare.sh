#!/bin/sh
# Build optional static RISC-V browser assets from pinned source and upstream image.
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
: "${CFABRIC_SRC:?dedicated CFabric checkout at 0788190ef117ae768eb9bd368887d09dfa9b721a}"
: "${TINYEMU_SRC:?TinyEMU checkout at 56ba49be40a3d24b65bcb3ec2180f2bdddd7b0c3}"
: "${CROSS_CC:?absolute path to an RV64 Linux glibc cross compiler (tested GCC 12.3)}"
E2FSCK=${E2FSCK:-e2fsck}; RESIZE2FS=${RESIZE2FS:-resize2fs}; DEBUGFS=${DEBUGFS:-debugfs}
CFABRIC_SRC=$(cd "$CFABRIC_SRC" && pwd); TINYEMU_SRC=$(cd "$TINYEMU_SRC" && pwd)
[ "$(git -C "$CFABRIC_SRC" rev-parse HEAD)" = 0788190ef117ae768eb9bd368887d09dfa9b721a ]
[ "$(git -C "$TINYEMU_SRC" rev-parse HEAD)" = 56ba49be40a3d24b65bcb3ec2180f2bdddd7b0c3 ]
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
make -C "$CFABRIC_SRC" -j"${JOBS:-4}" CC="$CROSS_CC" FRONTENDS='c fab ts python' LEGACY_MICRO=1 CHECKED_C=0 CF_RT_HTTP=0 LDFLAGS='-static -lm -ldl' cfabric
node "$ROOT/vm/targets.mjs" > "$TMP/targets.h"
"$CROSS_CC" -Os -static -I"$TMP" "$ROOT/vm/guest.c" -o "$TMP/cfide-guest"
cp "$CFABRIC_SRC/cfabric" "$TMP/cfabric"
# Download the original archive unless a verified local copy is supplied.
if [ -n "${DISK_ARCHIVE:-}" ]; then cp "$DISK_ARCHIVE" "$TMP/disk.tar.gz"; else curl --fail --location --retry 2 https://bellard.org/tinyemu/diskimage-linux-riscv-2018-09-23.tar.gz -o "$TMP/disk.tar.gz"; fi
printf '808ecc1b32efdd76103172129b77b46002a616dff2270664207c291e4fde9e14  %s\n' "$TMP/disk.tar.gz" | sha256sum -c -
tar -xzf "$TMP/disk.tar.gz" -C "$TMP" diskimage-linux-riscv-2018-09-23/root-riscv64.bin diskimage-linux-riscv-2018-09-23/bbl64.bin diskimage-linux-riscv-2018-09-23/kernel-riscv64.bin diskimage-linux-riscv-2018-09-23/patches
IMG="$TMP/diskimage-linux-riscv-2018-09-23"; cp "$IMG/root-riscv64.bin" "$TMP/root.img"
"$E2FSCK" -fy "$TMP/root.img" || [ "$?" = 1 ]
size=48
if [ -n "${R2_RV64:-}" ]; then
    test -x "$R2_RV64"
    cp "$R2_RV64" "$TMP/r2"
    size=$((size + 1 + $(wc -c < "$TMP/r2") / 1048576))
fi
truncate -s "${size}M" "$TMP/root.img"
"$RESIZE2FS" "$TMP/root.img"
"$DEBUGFS" -w -R "write $TMP/cfabric /usr/bin/cfabric" "$TMP/root.img"
"$DEBUGFS" -w -R "write $TMP/cfide-guest /usr/bin/cfide-guest" "$TMP/root.img"
"$DEBUGFS" -R "dump /usr/bin/cfabric $TMP/verify-cf" "$TMP/root.img"
"$DEBUGFS" -R "dump /usr/bin/cfide-guest $TMP/verify-helper" "$TMP/root.img"
cmp "$TMP/cfabric" "$TMP/verify-cf"; cmp "$TMP/cfide-guest" "$TMP/verify-helper"
if [ -f "$TMP/r2" ]; then
    "$DEBUGFS" -w -R "write $TMP/r2 /usr/bin/r2" "$TMP/root.img"
    "$DEBUGFS" -R "dump /usr/bin/r2 $TMP/verify-r2" "$TMP/root.img"
    cmp "$TMP/r2" "$TMP/verify-r2"
fi
OUT="$TMP/toolchain"; mkdir "$OUT"; cp "$IMG/bbl64.bin" "$IMG/kernel-riscv64.bin" "$OUT/"
gzip -n -9 -c "$TMP/root.img" > "$OUT/root.img.gz"
sh "$ROOT/vm/build-emulator.sh" "$TINYEMU_SRC" "$OUT"
cp "$CFABRIC_SRC/LICENSE" "$OUT/CFabric-LICENSE.txt"
tar -czf "$OUT/guest-patches.tar.gz" -C "$IMG" patches
mkdir -p "$ROOT/public/toolchain"; cp "$OUT/"* "$ROOT/public/toolchain/"
printf 'Browser toolchain prepared: %s\n' "$ROOT/public/toolchain"
