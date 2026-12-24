mean_square <- function(n) {
    total <- 0
    for (i in 1:n) {
        total <- total + i * i
    }
    return(total / n)
}

main <- function() {
    result <- mean_square(7)
    print(result)
    return(0)
}
