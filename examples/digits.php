<?php
function digit_sum($n) {
    $sum = 0;
    while ($n > 0) {
        $sum += $n % 10;
        $n = $n / 10;
    }
    return $sum;
}

function main() {
    echo digit_sum(12345);
    return 0;
}
