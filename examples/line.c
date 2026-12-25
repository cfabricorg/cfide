#include <stdio.h>

int main(void) {
    char name[64];
    printf("Name? ");
    fflush(stdout);
    if (!fgets(name, sizeof name, stdin)) {
        puts("EOF");
        return 0;
    }
    printf("Hello %s", name);
    return 0;
}
