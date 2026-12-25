package main

import "fmt"

func main() {
    reverse := 0
    for n := 123; n > 0; n = n / 10 {
        reverse = reverse * 10 + n % 10
    }
    fmt.Println(reverse)
}
