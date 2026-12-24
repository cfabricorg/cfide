package main

import "core:fmt"

volume :: proc(side: int) -> int {
    return side * side * side
}

main :: proc() {
    fmt.println(volume(7))
}
