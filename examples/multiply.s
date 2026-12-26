// AArch64: compute 6 * 7
.arch armv8-a
.text
.global main
main:
    mov x0, #6
    mov x1, #7
    mul x0, x0, x1
    ret
