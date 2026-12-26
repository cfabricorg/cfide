# CF IDE

[![CI](https://github.com/cfabricorg/cfide/actions/workflows/ci.yml/badge.svg)](https://github.com/cfabricorg/cfide/actions/workflows/ci.yml)

A small browser project editor and CFabric playground, with a responsive split source/generated-code view. No account or hosted compilation service.

[Open CF IDE](https://cfabricorg.github.io/cfide/) to compile the sample automatically in your browser. Press **Run** to execute it. The first build downloads about 17 MB of guest assets. Projects stay in this browser. Use **cf → Export project ZIP** to back them up.

## On a phone

Open the **cf** menu to set the UI accent, editor and r2 themes, VM RAM, build delay, Auto-run and terminal font size, enable Vim keys in the source editor, toggle Auto-build, export a ZIP, or visit the compiler and IDE repositories. Settings persist in this browser. In Vi mode press **i** to insert, **Esc** for normal mode and **:w** to flush the local save.

On desktop, drag the two vertical dividers to resize Files, Editor and Inspect; drag the horizontal divider to resize the bottom panel. Focus a divider and use the arrow keys (Shift for larger steps) or Home/End. Double-click a divider to reset it. The sizes and Files visibility are saved in this browser. Each panel can be maximized and restored without remounting its contents. Use **cf → Reset desktop layout** to restore the defaults.

On mobile, use the bottom bar to switch between **Files**, **Editor**, **Inspect** and **Terminal**. Tap **Split** to keep the editor beside the inspector or terminal. Drag the divider to resize them, or rotate the phone for a side-by-side view. Tap the target at the top to change compiler settings.

In **Terminal → Linux shell**, tap **Ctrl** once and then a letter, for example **C** to interrupt a command. **Esc** leaves insert mode in vi. **Tab** completes a command and **↑** recalls the previous one. The keyboard button hides or shows the phone keyboard without closing the shell.

## Live builds

**Auto-build** is enabled by default (under **Vi mode** in the **cf** menu). It compiles the active translation unit after 2 seconds without edits (configurable in the cf menu), including changes to headers and other project files, or a target/flag change. Opening a dependency keeps the last selected source as the translation unit. **Auto-run (Wasm)** is opt-in and runs successful current Wasm builds without another compilation. Automatic runs supply EOF instead of waiting for stdin. Manual Run supports interactive input. Turn Auto-build off to show the manual **Build** button.

The inspector retains the last valid artifact and marks it stale until the current snapshot compiles successfully. The **Build** tab in the output panel shows the latest compiler output separately from program output. The inspector’s **Details** tab contains Download binary, the compiler command and compiler process time (or emulated guest clock time) and end-to-end wall time, including the debounce, any pending build, VM startup/transfer and inspection. These are measurements, not estimated benchmark timings.

The static deployment currently uses the RV64 Linux compiler in a Web Worker, not a direct Wasm build of CFabric itself. Live builds reuse one guest, with a clean project directory per request; the idle emulator is parked. Direct execution modes require **Run**. Guest CFLSP analysis pauses Auto-build, and an uncached manual Run or turning Auto-build off releases the background build guest. The Linux/r2 shell has its own lifecycle and can remain open during compilation; two guests may require considerable memory on mobile. If the reusable guest cannot start or times out, the UI explains how to return to manual Build without changing the saved preference. Native compiler builds through the local bridge do not start a guest. Large projects or slow guest analysis can still take time; a new edit supersedes an in-flight build rather than queuing all intermediate snapshots.

## Editor assistance

For C and TypeScript, **Analyze** runs the actual CFLSP on a snapshot of the editor project. Diagnostics are displayed in CodeMirror and the footer outline uses compiler symbols. The local bridge calls the installed `cfabric lsp` subcommand after checking that the compiler advertises it (set `CFLSP` to use an explicitly configured standalone server) and checks after a short editing pause. The static site starts a dedicated isolated RV64 guest on demand; no analysis is sent to a remote server. It takes the same guest startup as a build, so it does not boot a VM for every keystroke. **F12** requests a definition and **Shift+F12** lists references. The current server resolves C function definitions and references in one translation unit, including headers; it does not index all files/languages or perform semantic rename. Unsupported or unmapped symbols return no locations. The old spelling-based rename action is removed.

The editor underlines location-bearing compiler diagnostics and the Build tab links them to the exact project file and reported line (and column, when supplied). Diagnostics without a path or with an out-of-range position remain plain text; in particular, older C frontend errors in headers may report only `line N`. The IDE does not guess which file that means. The toolchain versions menu links the guest compiler and radare2 build revisions and shows the local compiler's actual `--version`; a local executable that does not report a revision has an unknown commit. Direct Wasm execution uses the compiled artifact, not a second compiler.

The Pages workflow hashes the tested distribution and verifies the published files against that manifest after deployment, without rebuilding the toolchain.


CodeMirror's current-file suggestions and signature hints remain syntax-based until CFLSP advertises those capabilities. TypeScript analysis checks syntax only; other languages have no CFLSP diagnostics yet. See [CFLSP scope](https://github.com/cfabricorg/cfabric/blob/main/docs/lsp.md).

## Examples and terminal I/O

**Files → Examples** has 49 programs covering all 39 frontends in the pinned compiler. The picker preserves edited files and selects the target for each sample. Featured examples include the same sum in C, TypeScript and Python (each prints `Sum = 5050` using ordinary entry points), and Mandelbrot. Selecting a built-in example sets a shareable `#example=` URL; it opens the original bundled sample, not the current private edits. Most use Wasm. Try MiniPerl factorial, Python primes or C echo. The micro languages implement subsets of their namesakes. The picker lists them separately, including MicroForth alongside the separate Typed Forth frontend.

| Example | Action | Result |
| --- | --- | --- |
| HolyC, Hosted Wren | Run | CFabric runs the source directly inside Linux. No binary is produced. |
| MicroWren | Run | Wasm counter |
| Native Wren | Build | Host object for inspection. The guest lacks the external linker for an executable. |
| MicroPython | Build | Synthesizable Verilog for the scale function |
| DYNAMO | Build | RV64 object for a compound interest model |
| Assembly | Build | ARM64 object computing 6 × 7 |
| V | Build | Standalone Linux x64 object. No V standard library is bundled. |
| Lisp | Run | Wasm prints the final numeric expression (55) and returns 0. |
| Typed Forth | Run | Wasm prints the cube using the numeric output word `.` and returns 0. |

Use the output selector under **RV64 guest** for direct execution, Wren VM or Native Wren objects, and **Other outputs → FPGA** for MicroPython Verilog. On the local bridge, direct execution requires `--allow-native-run`.

### Graphics

Choose **Files → Examples → Graphics**, select `mandelbrot.c` or `sunset.c` and press **Run**. The bottom output panel opens the **Image** tab with the last frame. **Save PNG** exports the original resolution. Select WAT or ASM to inspect the module and download its binary.

For terminal graphics, run `sierpinski.c` with Wasm or the RV64 guest. It uses ANSI colors and Unicode tiles.

In a Wasm program, declare `extern void cf_present(const unsigned char *rgba, int width, int height);` and call it with packed RGBA bytes, left to right and top to bottom. Use alpha 255 for opaque pixels. The worker snapshots the pixels on each call and displays the last snapshot on return. Maximum dimensions are 4096 per side and 4,194,304 pixels total. This browser import is specific to CFIDE.

### Input and output

**Run** opens Output (program output and return/exit), **Build** collects compiler command, diagnostics and timing, and **Terminal** is the separate `cf>` / Linux console. Direct-run languages invoke compilation and execution in one process, so their diagnostics and output cannot be distinguished. The framebuffer examples open Image automatically.

CFabric compiles ordinary programs. C uses `main`, Python runs top-level statements such as `print(sum_to(100))`, and older function-only examples can still export `run`. A process return value is an exit status. Use `printf` to print the full value.

The Wasm runner handles basic CFabric `printf` formats, `puts`, `putchar`, `write` (stdout and stderr share the terminal), and TypeScript scalar/literal `console.log`. It does not implement the full TypeScript CORE runtime.

**Files → Examples → Interactive** offers C `getchar` and `read` (Wasm with JavaScript Promise Integration; switches to RV64 guest if JSPI is unavailable), C `fgets` (RV64), TypeScript via a typed native `getchar` import (Wasm), and Python `input("Name? ")` (Wasm). All are compiled by CFabric. Python reads one line (up to 4095 bytes); EOF before a line raises `EOFError`, handled in the sample. The Wasm libc adapter provides bounded stdin, not a filesystem. The TypeScript sample includes a separate native-module ABI declaration and prints the character code. TypeScript and Python input require JSPI; native TypeScript does not target RV64, and the guest has no external C linker for Python's executable path. Conventional C `fgets` requires the native guest because the pinned Wasm backend cannot lower the external stdio stream pointer. In Output, type a line and press Enter; press Ctrl+D or **EOF** on an empty line to end input, or **Stop** to interrupt execution. The local HTTP compiler bridge does not accept interactive native input.

Use **Files → URL** for HTTPS files and ZIPs up to 16 MiB. The browser sends no credentials. Cross-origin servers must allow CORS. This import runs outside the VM. The guest has no network interface.

## GitHub Pages and releases

**cf → Download CF IDE .xdc** saves the built app for Webxdc. The Pages package includes the compiler, Linux guest and r2. Your project stays private. Export a separate ZIP for your files. Offline builds require a WebView with module workers, WebAssembly and enough guest memory. External imports and links are hidden in the package.

Only the latest push to `main` updates [GitHub Pages](https://cfabricorg.github.io/cfide/) after both CI jobs pass. A new push cancels older runs for the same branch or pull request. Different branches, pull requests and release tags run independently. Pull requests and branches other than `main` only run tests.

To publish a downloadable [release](https://github.com/cfabricorg/cfide/releases), push a numeric `MAJOR.MINOR.PATCH` tag, for example `git push origin 0.1.1` after creating it with `git tag 0.1.1`. The tag builds and tests its own archive without changing the live site.

To self-host, extract `cfide-<version>.tar.gz` into an empty directory and serve it over HTTP, for example with `python3 -m http.server 8000 --bind 127.0.0.1`. Open http://127.0.0.1:8000/. The archive includes the browser compiler and Linux shell.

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

Select a source file and choose a target. Live builds are on by default; disable Auto-build for manual **Build**, or press **Run** to execute. Native execution is off by default; enable only for projects you trust with `npm start -- --allow-native-run`. The local bridge is not a sandbox: compiler includes, native programs and toolchain dependencies may access host resources as your user. Never expose the bridge on a public interface. It serves only loopback, checks origin/host and a per-launch session token, takes no arbitrary shell commands and builds snapshots in temporary directories. The project is saved in browser IndexedDB; ZIP export is a portable backup.

## Cross-compiling and inspecting output

Choose **Platform**, **Architecture**, **Output** and **Flags**. The command above the editor follows the selection. For example, choose Linux → rv64 → Object to inspect a RISC-V object, Windows → arm64 → Executable for a PE or Other outputs → LLVM for readable IR. Cross targets are build/download only. Run is for WebAssembly and the selected native host (including the RV64 guest).

The local bridge and VM share the presets in `src/targets.js`. They cover hosted executables, objects and libraries, bare metal, retro images, Wasm/WASI, JVM, LLVM, Verilog and GPU source. The list is curated for the pinned compiler. Some outputs need specific source languages or an external input (Nintendo 64 requires `ipl3.z64` in the project root). No arbitrary CLI arguments. Rebuild VM assets after updating the catalogue or guest protocol.

The browser VM bundles radare2. **ASM** and **Pseudocode** show UTF-8 `pdf` and `pdco` from one analysis per build. Select an analyzed function in the dropdown. Tap an ASM row address to select the instruction, then use **Show bytes** or **Show pseudocode**; follow highlighted branch or function names to navigate. **Lines** and **Bytes** toggle the graph and opcode columns. Both default off on small screens. Change the palette via **cf → r2 theme**. The guest limits the analysis transcript to 1 MiB; the optional instruction index is appended after the text views. For larger binaries use **Inspect → r2** to run commands directly in the guest. The inspector and terminal share one shell session. Wasm also has a **WAT** view. Type `afl`, `pdf` or `pdc` at the `cf>` prompt to print the same results. Type `r2` to open the artifact interactively in the Linux shell. Text outputs such as LLVM IR have no machine code to analyze. Results depend on the loader, instruction decoder and function discovery. The local compiler bridge uses `r2` on the host PATH with fixed commands only.

**Bytes** shows file offsets (always `0x`), not virtual addresses. Select hex or ASCII by click, drag, tap, or the arrow keys (Shift extends); **Extend** lets touch users select a range without interfering with scrolling. Jump to an offset or page through the full file, copy the range as hex, or copy its first offset. Header and executable colors come from the format and r2 metadata, not address heuristics. **Show ASM** highlights overlapping instructions in the selected function when possible. A file mapping is omitted when it cannot be verified; imported files without r2 analysis and unrecognized/raw regions may have no corresponding ASM.

**Linux shell** starts in `/project` with a snapshot of the editor files, including unsaved edits. The artifact from when the shell was opened is at `/tmp/program`. Try `ls`, `cat main.c`, `cfabric --exe -o demo main.c` and `r2 demo`. Click **Sync** to synchronize editor and guest files explicitly in both directions (on a phone, dismiss the terminal keyboard to reveal the toolbar). The three-way comparison uses the last common snapshot, including additions/deletions: changes on only one side are copied, identical changes are accepted, and differing changes to the same file are reported without automatically choosing either version. Sync refuses unsupported files (including symlinks), paths over 240 UTF-8 bytes, more than 1024 files or 16 MiB per project. It checks full expected file bytes before applying guest changes; replacements are atomic per file, not a project-wide transaction. Pause running programs that write to /project during a sync. Guest originals are retained temporarily under /tmp/cfide-sync-backups when replaced/deleted, and conflicts or partial guest updates can be retried. Click Sync before closing the ephemeral guest to preserve its edits in the editor. Build and Run use separate workers and separate Build/Output views without closing or writing into the Linux shell. Switch back to Terminal to continue the same session. Sync is deliberately manual; it does not restart Linux or inject commands into the terminal.

## Static browser compiler and Linux shell (optional)

Prepare the RISC-V toolchain once, then serve the generated `dist/` directory from any static web server. Compilation and native RV64 execution occur in an isolated TinyEMU Linux guest inside a Web Worker; CFabric-generated Wasm runs separately in the browser's own WebAssembly engine. Compilation runs locally. The toolchain is lazy loaded on the first action (about 17 MB of assets); the VM defaults to 384 MiB guest RAM (128–1024 MiB configurable for new guests), so this is not yet a low-memory mobile solution. The editor works without the VM.

Prerequisites on a Linux build host: Node 22+, GNU make, a RISC-V 64-bit Linux cross compiler (tested with [Bootlin GCC 12.3 glibc](https://toolchains.bootlin.com/downloads/releases/toolchains/riscv64-lp64d/tarballs/)), Emscripten 4.0.22, e2fsprogs, curl, gzip, and Git. Use separate source checkouts and preserve the cross compiler's executable basename (Bootlin uses wrapper symlinks).

```sh
git clone https://github.com/cfabricorg/cfabric.git /tmp/cfide-cfabric
git -C /tmp/cfide-cfabric checkout main
git clone https://github.com/fernandotcl/TinyEMU.git /tmp/cfide-tinyemu
git -C /tmp/cfide-tinyemu checkout 56ba49be40a3d24b65bcb3ec2180f2bdddd7b0c3
# Activate emsdk 4.0.22 in the shell before running:
CFABRIC_SRC=/tmp/cfide-cfabric TINYEMU_SRC=/tmp/cfide-tinyemu \
  CROSS_CC=/absolute/path/to/riscv64-linux-gcc sh vm/prepare.sh
npm run build
npx vite preview --host 127.0.0.1
```

The prepare script checks the SHA-256 of Fabrice Bellard's upstream [RISC-V Linux disk image](https://bellard.org/tinyemu/diskimage-linux-riscv-2018-09-23.tar.gz), builds the compiler and VM from pinned sources, and injects the guest transport and a static RV64 radare2. It fetches radare2 master by default. CI resolves CFabric main and radare2 master once per run and keys the guest cache on both exact commits. To reuse a dedicated checkout set `R2_SRC`, or supply a self-contained executable via `R2_RV64` and include its corresponding licenses and sources. Generated assets are deliberately not committed. The disk image includes Linux/BusyBox and other third-party software with separate licenses; comply with its GPL and other redistribution/source obligations before publishing the generated guest image. See the [upstream TinyEMU image sources and patches](https://bellard.org/tinyemu/) for provenance. The VM has no network or host filesystem bridge: project snapshots and returned artifacts use an in-memory block device. **Linux shell** opens an independent, ephemeral guest with a copy of the current artifact at `/tmp/program`. The same in-memory block device carries version-checked bidirectional project snapshots through the Sync button (no network or host mount). Each manual build/run gets a clean guest; live builds reuse a guest with a fresh project workspace. First-start latency is not part of compiler timing, but is included in end-to-end wall time.

## Implemented

- CodeMirror 6 source editor, tabs, directory-aware explorer, C/C++, Python and TypeScript/JavaScript syntax modes.
- File drop/import, ZIP import/export, binary previews, local persistence. Project limit 16 MiB / 1024 files.
- Real CFabric invocation via local opt-in bridge or the optional browser VM. The current build operates on the selected translation unit (headers are available in the project); root cfabric.toml projects use manual CF Package Build/Run in the guest or trusted native bridge; package artifacts are not yet imported into the inspector.
- Wasm inspection using WABT and execution in terminable workers, including directly imported `.wasm` files in static mode. Scalar `main`, `run` and minimal WASI `_start` are supported; arbitrary WASI or libc imports are not yet implemented.
- Guest and local disassembly and `pdc` pseudocode; `objdump` fallback for objects. No pseudo-output is invented when a tool is unavailable.
- Wall-clock compiler process latency, Wasm export-call latency, native process latency, actual byte size. Native process latency includes startup, unlike Wasm export timing; do not compare them as equivalent benchmark workloads. Instruction count is only shown when objdump provides parsed instructions. These are single-run measurements, not controlled benchmarks.
- xterm.js project console (`help`, `ls`, `build`, `run`, `clear`, `afl`, `pdf`, `pdc`), cancellation, plain diagnostics and binary download. Optional real Unix shell in a separate guest.

## Roadmap / important limits

With optional toolchain assets, the static build performs real compilation and run without a backend, using the pinned CFabric frontends, including MiniPerl and the micro languages. The browser VM uses its own emulated RV64 Linux host. A direct compiler WebAssembly worker is not available yet: CFabric currently requires an ARM64, x86-64 or RV64 compiler host, with native runtime and POSIX assumptions. Compiled Wasm programs do run in a separate native browser worker. The unprepared static build remains an editor plus Wasm runner. Guest clock build/run durations and host wall-clock guest request duration are separate; the latter includes guest transfer and execution if requested, but excludes VM boot. These are not comparable to native machine performance. The browser VM's old Linux image is isolated and must not be used as a general network-connected system. Remaining work: low-memory mobile VM, automatic sync with transactional filesystem semantics, full cross-TU/cross-language CFLSP, direct WebAssembly compiler host, source-line mapping, package artifact inspection, radare2 Wasm + DQ, and native system-WebView packaging (reuse the radare2 web UI shim after checking the LGPL-3.0 licensing/attribution). No Electron. The desktop and mobile layouts share the same static frontend.

## Test

```sh
npm test                         # project/format tests, optionally integration
CFABRIC=/path/to/cfabric npm test # real compiler integration tests
npx playwright install chromium
node tests/auto-browser.mjs      # deterministic live-build interaction test
CFABRIC=/path/to/cfabric node tests/browser.mjs
# After vm/prepare.sh and npm run build:
node tests/vm-browser.mjs
```

Dependencies are managed by npm: CodeMirror (MIT), xterm.js (MIT), fflate (MIT), WABT (Apache-2.0), Vite (MIT) and Playwright (Apache-2.0). See installed package licenses. CFabric remains a separately installed tool (MIT).

### CI latency

The `vm-smoke` job caches the complete prepared toolchain for exactly matching VM build inputs, including both resolved toolchain revisions, guest sources, emulator and toolchain versions. A cache miss rebuilds and saves the toolchain before browser tests; a cache hit skips cross-toolchain download and image construction. Both desktop/mobile browser smoke tests and deployment manifest verification still run on every commit.
