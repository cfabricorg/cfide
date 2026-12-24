proc main() {
    var total = 0;
    for i in 1..5 {
        total += i * i * i;
    }
    writeln(total);
}
