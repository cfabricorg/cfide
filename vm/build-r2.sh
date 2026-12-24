#!/bin/sh
# Use the full set of architecture and binary loaders, including Capstone.
set -eu
cd "$R2_SRC"
[ "$(git rev-parse HEAD)" = 3dd9d36273c0473a70315889d9f33ba0d13859b8 ]
export CC="$CROSS_CC" HOST_CC=cc
cp dist/plugins-cfg/plugins.def.cfg plugins.cfg
CFLAGS="-Os -ffunction-sections -fdata-sections" ./configure \
    --host=riscv64-linux-gnu --with-ostype=gnulinux --prefix=/usr \
    --with-libr --with-static-themes --without-zydis --without-qjs --without-syscapstone
make -j"${JOBS:-4}" libs LIBS_TARGET=sublibs WITH_LIBS=0 WITH_LIBR=1
# The blob makefile puts libm before its users and omits the WinKD archive.
make -C binr/blob -f Makefile -f - build <<'MAKE'
LDFLAGS+= -static -Wl,--gc-sections -s ../../shlr/winkd/libr_winkd.a -lm
MAKE
