#!/bin/sh
# Build the audited upstream emulator without networking or host filesystem bridges.
set -eu
TINYEMU=${1:?path to TinyEMU source}; OUT=${2:?output directory}
TINYEMU=$(cd "$TINYEMU" && pwd); mkdir -p "$OUT"; OUT=$(cd "$OUT" && pwd)
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
cd "$TMP"
FLAGS="-O2 -D_FILE_OFFSET_BITS=64 -D_LARGEFILE_SOURCE -DCONFIG_RISCV_MAX_XLEN=64 -fno-strict-aliasing"
for f in softfp virtio fs fs_utils simplefb pci json iomem cutils riscv_machine machine elf; do
  emcc $FLAGS -I"$TINYEMU" -c "$TINYEMU/$f.c" -o "$f.o"
done
for bits in 32 64; do emcc $FLAGS -DMAX_XLEN=$bits -I"$TINYEMU" -c "$TINYEMU/riscv_cpu.c" -o "riscv_cpu$bits.o"; done
emcc $FLAGS -I"$TINYEMU" -c "$HERE/bridge.c" -o bridge.o
emcc -O2 *.o --no-entry -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=worker -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=67108864 -sSTACK_SIZE=2097152 -sEXPORTED_RUNTIME_METHODS=HEAPU8 -sEXPORTED_FUNCTIONS=_malloc,_free,_cfvm_start,_cfvm_input,_cfvm_resize,_cfvm_step -o "$OUT/tinyemu.js"
cp "$TINYEMU/MIT-LICENSE.txt" "$OUT/TinyEMU-LICENSE.txt"
