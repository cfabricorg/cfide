#include <unistd.h>

int main(void) {
    char buf[64];
    write(1, "Enter text: ", 12);
    int n = read(0, buf, sizeof buf);
    if (n <= 0) {
        write(2, n == 0 ? "EOF\n" : "Read failed\n", n == 0 ? 4 : 12);
        return n < 0;
    }
    write(1, "You typed: ", 11);
    write(1, buf, n);
    return 0;
}
