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

## Implemented

- CodeMirror 6 source editor, tabs, directory-aware explorer, C/C++, Python and TypeScript/JavaScript syntax modes.
- File drop/import, ZIP import/export, binary previews, local persistence. Project limit 16 MiB / 1024 files.
- Real CFabric invocation via local opt-in bridge: Wasm, host executable, RV64/x86-64/ARM64 object files. The current build operates on the selected translation unit (headers are available in the project); no multi-TU package build yet.
- Wasm inspection using WABT and execution in terminable workers, including directly imported `.wasm` files in static mode. Scalar `main`, `run` and minimal WASI `_start` are supported; arbitrary WASI or libc imports are not yet implemented.
- Native disassembly and `pdc` pseudocode when system radare2 is installed; `objdump` fallback for objects. No pseudo-output is invented when a tool is unavailable.
- Wall-clock compiler process latency, Wasm export-call latency, native process latency, actual byte size. Native process latency includes startup, unlike Wasm export timing; do not compare them as equivalent benchmark workloads. Instruction count is only shown when objdump provides parsed instructions. These are single-run measurements, not controlled benchmarks.
- xterm.js project console (`help`, `ls`, `build`, `run`, `clear`), cancellation, plain diagnostics and binary download. Not yet a Unix shell.

## Roadmap / important limits

The static build **does not yet compile source in the browser**. CFabric currently requires an ARM64/x86-64/RV64 host (`src/ir/cfabric_ir.h`), and its CLI uses native OS APIs. The optional local bridge is a tested first backend; an isolated RISC-V Linux guest or an upstream-supported portable compiler host is required for serverless compilation. Remaining work: guest shell and project sync, CFabric LSP once available, source-line mapping, package builds, radare2 Wasm + DQ, and native system-WebView packaging (reuse the radare2 web UI shim after checking the LGPL-3.0 licensing/attribution). No Electron. The desktop and mobile layouts share the same static frontend.

## Test

```sh
npm test                         # project/format tests, optionally integration
CFABRIC=/path/to/cfabric npm test # real compiler integration tests
npx playwright install chromium
CFABRIC=/path/to/cfabric node tests/browser.mjs
```

Dependencies are managed by npm: CodeMirror (MIT), xterm.js (MIT), fflate (MIT), WABT (Apache-2.0), Vite (MIT) and Playwright (Apache-2.0). See installed package licenses. CFabric remains a separately installed tool (MIT).
