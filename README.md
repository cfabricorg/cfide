# CF IDE

[![CI](https://github.com/cfabricorg/webide/actions/workflows/ci.yml/badge.svg)](https://github.com/cfabricorg/webide/actions/workflows/ci.yml)

A small browser project editor and CFabric playground, with a responsive split source/generated-code view. No account or hosted compilation service.

## Run

With Node 22+:

```sh
npm ci
npm run build
npm run dev         # static editor / browser Wasm runner; no compiler server
```

To compile with your locally installed CFabric (tested against 1.6.0):

```sh
CFABRIC=/absolute/path/to/cfabric npm start
# Open the printed 127.0.0.1 URL.
```

Select a source file, choose a target and press **Build** or **Run**. Native execution is off by default; enable only for projects you trust with `npm start -- --allow-native-run`. The local bridge is not a sandbox: compiler includes, native programs and toolchain dependencies may access host resources as your user. Never expose the bridge on a public interface. It serves only loopback, checks origin/host and a per-launch session token, takes no arbitrary shell commands and builds snapshots in temporary directories. The project is saved in browser IndexedDB; ZIP export is a portable backup.

## Static browser compiler and Linux shell (optional)

Prepare the RISC-V toolchain once, then serve the generated `dist/` directory from any static web server. Compilation and native RV64 execution occur in an isolated TinyEMU Linux guest inside a Web Worker; CFabric-generated Wasm runs separately in the browser's own WebAssembly engine. No compiler server or external service is contacted. The toolchain is lazy loaded on the first action (about 9 MB of assets); the VM has 384 MiB guest RAM, so this is not yet a low-memory mobile solution. The editor works without the VM.

Prerequisites on a Linux build host: GNU make, a RISC-V 64-bit Linux cross compiler (tested with [Bootlin GCC 12.3 glibc](https://toolchains.bootlin.com/downloads/releases/toolchains/riscv64-lp64d/tarballs/)), Emscripten 4.0.22, e2fsprogs, curl, gzip, and Git. Use separate source checkouts and preserve the cross compiler's executable basename (Bootlin uses wrapper symlinks).

```sh
git clone https://github.com/cfabricorg/cfabric.git /tmp/cfide-cfabric
git -C /tmp/cfide-cfabric checkout 0788190ef117ae768eb9bd368887d09dfa9b721a
git clone https://github.com/fernandotcl/TinyEMU.git /tmp/cfide-tinyemu
git -C /tmp/cfide-tinyemu checkout 56ba49be40a3d24b65bcb3ec2180f2bdddd7b0c3
# Activate emsdk 4.0.22 in the shell before running:
CFABRIC_SRC=/tmp/cfide-cfabric TINYEMU_SRC=/tmp/cfide-tinyemu \
  CROSS_CC=/absolute/path/to/riscv64-linux-gcc sh vm/prepare.sh
npm run build
npx vite preview --host 127.0.0.1
```

The prepare script checks the SHA-256 of Fabrice Bellard's upstream [RISC-V Linux disk image](https://bellard.org/tinyemu/diskimage-linux-riscv-2018-09-23.tar.gz), builds the compiler and VM from pinned sources, and injects a small guest transport. Generated assets are deliberately not committed. The disk image includes Linux/BusyBox and other third-party software with separate licenses; comply with its GPL and other redistribution/source obligations before publishing the generated guest image. See the [upstream TinyEMU image sources and patches](https://bellard.org/tinyemu/) for provenance. The VM has no network or host filesystem bridge: project snapshots and returned artifacts use an in-memory block device. **Linux shell** opens an independent, ephemeral guest; its files are not synchronized into the editor yet. A build gets a clean guest each time, so first-start latency is not part of compiler timing.

## Implemented

- CodeMirror 6 source editor, tabs, directory-aware explorer, C/C++, Python and TypeScript/JavaScript syntax modes.
- File drop/import, ZIP import/export, binary previews, local persistence. Project limit 16 MiB / 1024 files.
- Real CFabric invocation via local opt-in bridge: Wasm, host executable, RV64/x86-64/ARM64 object files. The current build operates on the selected translation unit (headers are available in the project); no multi-TU package build yet.
- Wasm inspection using WABT and execution in terminable workers, including directly imported `.wasm` files in static mode. Scalar `main`, `run` and minimal WASI `_start` are supported; arbitrary WASI or libc imports are not yet implemented.
- Native disassembly and `pdc` pseudocode when system radare2 is installed; `objdump` fallback for objects. No pseudo-output is invented when a tool is unavailable.
- Wall-clock compiler process latency, Wasm export-call latency, native process latency, actual byte size. Native process latency includes startup, unlike Wasm export timing; do not compare them as equivalent benchmark workloads. Instruction count is only shown when objdump provides parsed instructions. These are single-run measurements, not controlled benchmarks.
- xterm.js project console (`help`, `ls`, `build`, `run`, `clear`), cancellation, plain diagnostics and binary download. Optional real Unix shell in a separate guest.

## Roadmap / important limits

With optional toolchain assets, the static build performs real compilation and run without a backend, using a pinned compact CFabric configuration (C, Fab, TypeScript, Python and selected micro frontends). The browser VM uses its own emulated RV64 Linux host. The unprepared static build remains an editor plus Wasm runner. Guest clock build/run durations and host wall-clock guest request duration are separate; the latter includes guest transfer and execution if requested, but excludes VM boot. These are not comparable to native machine performance. The browser VM's old Linux image is isolated and must not be used as a general network-connected system. Remaining work: low-memory mobile VM, shared guest filesystem for the terminal, CFabric LSP once available, source-line mapping, package builds, radare2 Wasm + DQ, and native system-WebView packaging (reuse the radare2 web UI shim after checking the LGPL-3.0 licensing/attribution). No Electron. The desktop and mobile layouts share the same static frontend.

## Test

```sh
npm test                         # project/format tests, optionally integration
CFABRIC=/path/to/cfabric npm test # real compiler integration tests
npx playwright install chromium
CFABRIC=/path/to/cfabric node tests/browser.mjs
# After vm/prepare.sh and npm run build:
node tests/vm-browser.mjs
```

Dependencies are managed by npm: CodeMirror (MIT), xterm.js (MIT), fflate (MIT), WABT (Apache-2.0), Vite (MIT) and Playwright (Apache-2.0). See installed package licenses. CFabric remains a separately installed tool (MIT).
