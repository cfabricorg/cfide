function handshakes(n)
    pairs = 0
    for i in 1:n
        pairs += i - 1
    end
    return pairs
end

function main()
    println(handshakes(8))
    return 0
end
