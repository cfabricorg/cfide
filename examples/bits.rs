fn main() -> i32 {
    let mut n: i64 = 181;
    let mut count: i64 = 0;
    while n > 0 {
        count += n & 1;
        n = n >> 1;
    }
    println!("{}", count);
    return 0;
}
