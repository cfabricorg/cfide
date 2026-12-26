#include <stdio.h>
#include <lua.h>
#include <lauxlib.h>
#include <lualib.h>

#ifdef __APPLE__
#define SECTION ".section __TEXT,__const\n_chunks:\n"
#else
#define SECTION ".section .rodata\nchunks:\n"
#endif
__asm__(SECTION ".incbin \"chunks.bin\"\n.text\n");
extern const char chunks[];
static const struct { size_t name, start, size; } entries[] = {
#include "chunks.h"
};

static int traceback(lua_State *L) {
    const char *message = lua_tostring(L, 1);
    luaL_traceback(L, L, message ? message : "(non-string error)", 1);
    return 1;
}

int main(int argc, char **argv) {
    lua_State *L = luaL_newstate();
    if (!L) return 1;
    luaL_openlibs(L);
    if (!lua_checkstack(L, argc + 8)) {
        fprintf(stderr, "Too many arguments\n");
        lua_close(L);
        return 1;
    }
    lua_createtable(L, argc, 0);
    for (int i = 0; i < argc; i++) {
        lua_pushstring(L, argv[i]);
        lua_rawseti(L, -2, i);
    }
    lua_setglobal(L, "arg");
    lua_pushcfunction(L, traceback);
    lua_getglobal(L, "package");
    lua_getfield(L, -1, "preload");
    for (size_t i = 1; i < sizeof(entries)/sizeof(entries[0]); i++) {
        const char *name = chunks + entries[i].name;
        if (luaL_loadbuffer(L, chunks + entries[i].start, entries[i].size, name))
            goto failed;
        lua_setfield(L, -2, name);
    }
    lua_pop(L, 2);
    if (luaL_loadbuffer(L, chunks + entries[0].start, entries[0].size, argv[0]))
        goto failed;
    for (int i = 1; i < argc; i++) lua_pushstring(L, argv[i]);
    if (lua_pcall(L, argc - 1, 0, 1)) goto failed;
    lua_close(L);
    return 0;
failed:
    fprintf(stderr, "%s\n", lua_tostring(L, -1));
    lua_close(L);
    return 1;
}
