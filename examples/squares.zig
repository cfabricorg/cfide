pub fn main() i64 {
    var total: i64 = 0;
    var n: i64 = 1;
    while (n <= 5) : (n += 1) {
        total += n * n;
    }
    return total;
}
