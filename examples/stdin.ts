import stdio from "./stdio/Stdio.js";

console.log("Enter a letter:");
const code = stdio.getchar();
if (code < 0) {
    console.log("EOF");
} else {
    console.log("Character code: " + code);
}
