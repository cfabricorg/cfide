-- Keep bytecode out of the C parser, even for large input files.
local dir = arg[1]
local blob = assert(io.open(dir.."/chunks.bin", "wb"))
local index = assert(io.open(dir.."/chunks.h", "w"))
local seen, packages = {}, {}
for i = 2, #arg do
  local path = arg[i]
  local chunk, err = loadfile(path, "t")
  if not chunk then
    io.stderr:write("cfabric: ", err, "\n")
    os.exit(1)
  end
  local name = path:gsub("^%./", ""):gsub("%.lua$", ""):gsub("/", ".")
  if i > 2 then
    if seen[name] then error("duplicate module: "..name) end
    seen[name] = true
  end
  local bytes = string.dump(chunk)
  local offset = assert(blob:seek())
  if i > 2 and path:match("/init%.lua$") then
    packages[name:sub(1, -6)] = {offset+#name+1, #bytes}
  end
  assert(blob:write(name, "\0", bytes))
  assert(index:write(("{%d, %d, %d},\n"):format(offset, offset+#name+1, #bytes)))
end
-- A direct foo.lua takes precedence over foo/init.lua.
for name, entry in pairs(packages) do
  if not seen[name] then
    local offset = assert(blob:seek())
    assert(blob:write(name, "\0"))
    assert(index:write(("{%d, %d, %d},\n"):format(offset, entry[1], entry[2])))
  end
end
local notice = assert(io.open(arg[0]:gsub("compile.lua$", "COPYRIGHT", 1), "rb"))
assert(blob:write(notice:read("*a")))
notice:close()
assert(blob:close())
assert(index:close())
