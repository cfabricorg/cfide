class Score {
  construct new() { _points = 0 }
  add(n) { _points = _points + n }
  points { _points }
}

var a = Score.new()
var b = a
b.add(42)
System.print(a.points)
