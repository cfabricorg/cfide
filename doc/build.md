# Running CF IDE locally

For a ready-to-use copy with the compiler and Linux shell, extract the
[release archive](https://github.com/cfabricorg/cfide/releases) into an empty
directory and run `python3 -m http.server 8000 --bind 127.0.0.1` there.
Open [localhost](http://127.0.0.1:8000/).

## Development

Use Node.js 22+ and run `npm ci`. Start the editor and Wasm runner with
`npm run dev`. To compile with an installed [CFabric](https://github.com/cfabricorg/cfabric), run

```sh
npm run build
CFABRIC=/absolute/path/to/cfabric npm start
```

Open the printed loopback URL. Use only trusted projects with the local
compiler because it can access host files. Keep the server private.
Native execution requires `npm start -- --allow-native-run`.

On macOS, run `make mac` to build and open `build/cfide.app` with native
execution enabled. It bundles `cfabric` and `cfpkg` from `toolchain-source/`
by default. To use a different build, run `make mac CFABRIC=/absolute/path/to/cfabric`
with `cfpkg` alongside the compiler.

## Build the browser compiler and Linux shell

Run `npm ci` with Node.js 22+ first. On Linux, install GNU make, a RISC-V 64-bit Linux cross compiler
([Bootlin GCC 12.3 glibc](https://toolchains.bootlin.com/downloads/releases/toolchains/riscv64-lp64d/tarballs/) works),
Emscripten 4.0.22, e2fsprogs, curl, gzip and Git. Activate emsdk and keep
the cross compiler's original executable name.

```sh
git clone https://github.com/cfabricorg/cfabric.git /tmp/cfide-cfabric
git clone https://github.com/fernandotcl/TinyEMU.git /tmp/cfide-tinyemu
git -C /tmp/cfide-tinyemu checkout 56ba49be40a3d24b65bcb3ec2180f2bdddd7b0c3
CFABRIC_SRC=/tmp/cfide-cfabric TINYEMU_SRC=/tmp/cfide-tinyemu \
  CROSS_CC=/absolute/path/to/riscv64-linux-gcc sh vm/prepare.sh
npm run build
npx vite preview --host 127.0.0.1
```

Serve `dist/` on any static web server. The generated VM assets include
Linux, BusyBox and radare2. Before redistributing them, review their licenses
and source distribution requirements. See the [TinyEMU image sources](https://bellard.org/tinyemu/).

## Tests

```sh
npm test                         # project/format tests, optionally integration
CFABRIC=/path/to/cfabric npm test # real compiler integration tests
npx playwright install chromium
node tests/auto-browser.mjs      # deterministic live-build interaction test
CFABRIC=/path/to/cfabric node tests/browser.mjs
# After vm/prepare.sh and npm run build:
node tests/vm-browser.mjs
```
