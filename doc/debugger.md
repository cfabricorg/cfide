# Debugger plan

## What works today

Click the gutter beside a line number or press **F9** to toggle a red dot. The editor context menu offers the same action. Each project path has a set of one-based line numbers. CodeMirror moves them with edits. IndexedDB stores them with the project, so reopening a tab or reloading restores them. Closing a tab preserves its markers. Deleting a file or replacing it on import clears them.

Markers are local editor metadata. They do not change the compiler input, appear in ZIP exports, trigger a build or pause execution.

## First milestone — stop in a native program

Start with a local, trusted **Native → Executable** build. [Radare2's debugger](https://book.rada.re/debugger/intro.html) supports breakpoints and execution control. The current r2 analysis process exits after producing listings. A debug session needs its own lifetime.

1. Add an explicit Debug action when the local bridge allows native execution and a compatible debugger is available. Keep ordinary Run and automatic builds independent. Build with debug information and retain the exact executable and workspace until the session ends. Today `server/build.mjs` cleans them up at the end of the request.
2. Bind markers against that build's source revision. Use `dwarfLines` in `src/dwarf.js` to resolve paths and lines. The inspector currently picks the first emitted byte. A debugger should check executable instruction boundaries, handle multiple address ranges per line and account for the loaded image base. Leave unmapped lines pending and explain why.
3. Give the editor one session interface for start, breakpoint updates, continue, step and stop. Report running, paused, exited and error states. Return the paused location and reason. Keep the execution arrow separate from breakpoint dots and the editing cursor.
4. Implement the native adapter in the local bridge. Limit it to the executable built for this session. Keep the existing native execution opt-in. End the session and clean up on stop, disconnect or failure. Reject stale events after a rebuild.
5. Test a small loop in a supported host environment. Stop twice at one line, remove its marker, continue to exit and verify cleanup. Also test a non-executable line, a changed source file, missing debug information and a denied debugger launch.

## WebAssembly

CF IDE runs modules in `src/wasm-worker.js` using the browser's WebAssembly engine. The local CFabric compiler rejected `--target=wasm -g` during testing. The existing ELF and Mach-O line reader therefore cannot bind these source markers to the current Wasm builds.

First obtain a mapping from source locations to Wasm function indices and instruction offsets from the compiler. Check a tiny module with a loop and an included file. Keep module file offsets distinct from offsets within a function.

For an external proof of concept, [Chrome DevTools supports source breakpoints for compatible Wasm builds with DWARF](https://developer.chrome.com/docs/devtools/wasm/). Verify the compiler output and worker in DevTools before claiming compatibility. For an in-page debugger, evaluate a resumable interpreter or compiler-inserted debug hooks against that same fixture. Require pause, resume, cancellation and unchanged program output before exposing Debug for Wasm. Keep the existing worker for normal runs.
