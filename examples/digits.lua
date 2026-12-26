function main()
    local n = 12345
    local sum = 0
    while n > 0 do
        sum = sum + n % 10
        n = (n - n % 10) / 10
    end
    print(sum)
    return 0
end

main()
