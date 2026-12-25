// Compiled for the Linux guest. Enter a line (up to 64 bytes).
import fs from "node:fs";
import { Buffer } from "node:buffer";

console.log("Enter a line:");
const fd = fs.openSync("/dev/stdin", "r");
const buf = Buffer.alloc(64);
const n = fs.readSync(fd, buf, { length: 64 });
console.log("You typed:");
console.log(buf.subarray(0, n).toString());
fs.closeSync(fd);
