# MiniPerl
sub factorial {
    my ($n) = @_;
    my $value = 1;
    while ($n > 1) {
        $value *= $n;
        $n -= 1;
    }
    return $value;
}

print factorial(6);
print "\n";
