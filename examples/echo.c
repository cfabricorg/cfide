#include <stdio.h>

int main(void) {
    printf("Name? ");
    int c = getchar();
    printf("Hello ");
    while (c != -1 && c != '\n') {
        putchar(c);
        c = getchar();
    }
    putchar('\n');
    return 0;
}
