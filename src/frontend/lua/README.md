# Native Lua

Install LuaJIT 2.1 (CLI, headers and static library from the same build),
pkg-config and a C compiler with assembler support for `.incbin`.
Run from the project root on macOS or Linux.

```sh
printf 'print("Hello", ...)\n' > hello.lua
src/frontend/lua/luac-native -o hello hello.lua
./hello world
```

With the local CF IDE server, select **Native → Host → Executable** and
leave compiler switches unchecked. **Run** requires the trusted server
option `--allow-native-run`. The bridge falls back to CFabric MicroLua
if the LuaJIT installation is missing. CFabric still handles builds with
custom switches, direct execution, guest builds and cross targets.

The first input is the entry point. Pass additional files by project-relative
path, e.g. `luac-native -o app main.lua lib/math.lua`. The IDE includes
every other `.lua` file automatically. Each must parse successfully.
The executable registers those files in `package.preload` so
`require("lib.math")` works without the source tree. Data files, paths
opened with `dofile` or `loadfile`, and external native modules still
need to be available at runtime.

The builder parses text with LuaJIT, embeds bytecode with line information,
and statically links the LuaJIT runtime. Hot traces compile to machine code
during execution. Language support follows the installed LuaJIT build
(Lua 5.1 with extensions). The executable sets `arg[0]` to its own path
and forwards arguments to the entry chunk. It does not process interpreter
switches or `LUA_INIT`. See [the runtime notices](COPYRIGHT).
