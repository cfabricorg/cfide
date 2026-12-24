import std.stdio;

void main() {
    long value = 1;
    foreach (i; 0 .. 5) {
        value *= 3;
    }
    writeln(value);
}
