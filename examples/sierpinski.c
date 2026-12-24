#include <stdio.h>

// An odd entry in Pascal's triangle is a filled tile.
int main(void) {
    putchar('\n');
    for (int row = 0; row < 16; row++) {
        for (int i = row; i < 15; i++)
            putchar(' ');
        printf("\033[38;5;%dm", 39 + 36 * (row / 4));
        for (int col = 0; col <= row; col++)
            printf((col & row) == col ? "█ " : "  ");
        printf("\033[0m\n");
    }
    return 0;
}
