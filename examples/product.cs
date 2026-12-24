using System;

class Program {
    static void Main(string[] args) {
        var product = 1;
        for (int n = 1; n <= 5; n++) {
            product *= n;
        }
        Console.WriteLine(product);
    }
}
