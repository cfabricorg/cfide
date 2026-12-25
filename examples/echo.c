#include <stdio.h>

int main(void) {
    printf("Name? ");
    int c = getchar();
    if (c == -1) {
        puts("EOF");
        return 0;
    }
    printf("Hello ");
    while (c != -1 && c != '\n') {
        putchar(c);
        c = getchar();
    }
    putchar('\n');
    return 0;
}
