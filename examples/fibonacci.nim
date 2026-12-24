var a = 0
var b = 1
var next = 0
for i in 1..10:
  next = a + b
  a = b
  b = next
echo a
