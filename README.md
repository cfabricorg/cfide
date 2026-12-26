# CF IDE

Write, compile and run code in your browser with [CFabric](https://github.com/cfabricorg/cfabric). Inspect the generated WebAssembly, assembly or pseudocode alongside your source.

**[Open CF IDE](https://cfabricorg.github.io/cfide/)** and press **Run** to try the sample. Pick another under **Files → + → Examples**.

The first build downloads about 17 MB. Compilation happens locally. Projects stay in this browser, so use **cf → Export project ZIP** for backups.

Open the **☰** menu next to Run to choose the platform, architecture, output and compiler flags. Press **Cmd+S** (Ctrl+S on Linux and Windows) in the editor to save locally and build the project.

For targets with debug information, enable **Flags → -g** and build. Moving the source cursor highlights matching disassembly and pseudocode rows. The hex view selects the first byte emitted for the line. Lines without a mapping have no highlight.

Click the margin beside a line number, press **F9**, or right-click and choose **Toggle breakpoint**. Red dots mark lines for a future debugger. They persist locally and do not pause Run. See the [debugger plan](doc/debugger.md).

## Find and refactor

Right-click a symbol, file, tab, instruction, byte or terminal to see actions for that item. **Shift+F10** opens the menu from the keyboard.

Press **Cmd+F** (Ctrl+F on Linux and Windows) in the editor for file search, project search and actions on the symbol at the cursor. Add **Shift** to search the project directly. Enable **Vi mode** in the **cf** menu to use these commands.

| Action | Shortcut | Vi |
| --- | --- | --- |
| Select whole lines | | `V` (Shift+V), then `j` or `k` |
| Yank and paste | | `y` on a selection or `yy` for one line, then `p` |
| Set and revisit a mark | | `ma` then `'a` for mark a, or `m'` then `''` |
| Find in file | Cmd+F | `/pattern` or `:find text` |
| Find in project | Cmd+Shift+F | `:grep text` |
| Go to definition | F12 | `gd` or `:definition` |
| Find references | Shift+F12 | `gr`, `:refs` or `:xrefs` |
| Preview rename | F2 | `:rename newName` |
| Diagnostics and outline | Cmd+F → Analyze | `:analyze` |

Rename changes only the references in the preview. CFLSP resolves symbols in the active compilation unit. When it has no locations, the editor can resolve simple variable bindings in the current file.

[Run locally or build from source](doc/build.md) · [Releases](https://github.com/cfabricorg/cfide/releases) · [MIT license](LICENSE)
