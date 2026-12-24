class Counter {
  construct new() { _count = 0 }
  step() { _count = _count + 1 }
  value { _count }
}

var counter = Counter.new()
for (i in 1..7) counter.step()
System.print(counter.value)
