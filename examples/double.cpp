int main() {
    auto cells = 1;
    for (int day = 0; day < 8; day++) {
        cells *= 2;
    }
    std::cout << cells << std::endl;
    return 0;
}
