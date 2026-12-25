import {zipSync, unzipSync} from 'fflate';
export const MAX_BYTES = 16 * 1024 * 1024;
export const MAX_FILES = 1024;
export const encoder = new TextEncoder(), decoder = new TextDecoder();
export function validPath(path) {
  return typeof path === 'string' && path.length <= 240 && path.split('/').every(p => p && p !== '.' && p !== '..' && !/[\\:<>?*|"\x00-\x1f\x7f]/.test(p) && !/^(?:__proto__|constructor|prototype)$/i.test(p) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p) && !/[. ]$/.test(p));
}
export function validate(files) {
  let total = 0;
  if (files.size > MAX_FILES) throw Error('Too many files');
  for (const [path, data] of files) {
    if (!validPath(path) || !(data instanceof Uint8Array)) throw Error('Invalid project file: ' + path);
    for (let parent = path.lastIndexOf('/'); parent !== -1; parent = path.lastIndexOf('/', parent - 1)) {
      if (files.has(path.slice(0, parent))) throw Error('File conflicts with a directory: ' + path);
      if (parent === 0) break;
    }
    total += data.length;
    if (total > MAX_BYTES) throw Error('Project exceeds 16 MiB');
  }
  return files;
}
export function unpack(bytes) {
  let total = 0;
  const names = new Set();
  const files = unzipSync(bytes, {filter: ({name, originalSize}) => {
    if (name.endsWith('/')) return false;
    if (names.has(name)) throw Error('Duplicate import: ' + name);
    names.add(name);
    if (!validPath(name) || originalSize < 0 || names.size > MAX_FILES || (total += originalSize) > MAX_BYTES) throw Error('Invalid or oversized ZIP');
    return true;
  }});
  return validate(new Map(Object.entries(files)));
}
export function pack(files) { return zipSync(Object.fromEntries(validate(files)), {level: 6}); }
export function isSource(path) {
  return /\.(c|h|fab|ts|py|v|vala|rs|zig|s|tforth|forth|lisp|swift|hc|holyc|pl|pm|go|js|lua|java|cpp|cc|cxx|php|bas|jl|r|f90|f|pas|cs|nim|m|chpl|odin|d|adb|ads|mojo|wren|fs|fth|4th|dyn|dynamo|i)$/i.test(path||'');
}
export function isText(path, bytes) {
  if (/\.(wasm|elf|exe|o|a|png|jpg|gif|zip|bin|so|dll)$/i.test(path)) return false;
  try { return !new TextDecoder('utf-8', {fatal:true}).decode(bytes).includes('\0'); } catch { return false; }
}
export function defaultFiles() { return new Map([
  ['main.c', encoder.encode('#include <stdio.h>\n\nint main(void) {\n    int sum = 0;\n    for (int i = 1; i <= 100; i++)\n        sum += i;\n    printf("Sum = %d\\n", sum);\n    return 0;\n}\n')],
  ['examples/sum.ts', encoder.encode('function main(): number {\n    let sum: number = 0;\n    for (let i: number = 1; i <= 100; i++) sum += i;\n    return sum;\n}\n')],
  ['examples/sum.py', encoder.encode('def sum_to(n):\n    total = 0\n    for i in range(1, n + 1):\n        total += i\n    return total\n\nprint("Sum =", sum_to(100))\n')],
]); }
export function database() {
  return new Promise((resolve,reject) => {
    const request = indexedDB.open('cfide', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('projects');
    request.onerror = () => reject(request.error); request.onsuccess = () => resolve(request.result);
  });
}
export async function restore(db) {
  return new Promise((resolve,reject) => {
    const r = db.transaction('projects').objectStore('projects').get('current');
    r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
  });
}
export async function save(db, data) {
  return new Promise((resolve,reject) => {
    const t = db.transaction('projects','readwrite');
    t.objectStore('projects').put(data,'current');
    t.oncomplete = resolve; t.onerror = () => reject(t.error); t.onabort = () => reject(t.error);
  });
}
