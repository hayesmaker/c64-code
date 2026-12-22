*=$1000
.struct Point {x, y}
.var points = List()
.for (var i = 0; i < 4; i++) .eval points.add(Point(i, i * i))
.eval points.get(1).x = 40
.for (var i = 0; i < points.size(); i++) { .byte points.get(i).x, points.get(i).y }
.var h = Hashtable()
.eval h.put("a", 1)
.eval h.put("b", 2, "c", 3)
.byte h.get("a") + h.get("b") + h.get("c"), h.keys().size()
.var l = List(3)
.eval l.set(0, 9)
.eval l.set(1, 3)
.eval l.set(2, 6)
.eval l.sort()
.byte l.get(0), l.get(1), l.get(2)
.eval l.reverse()
.byte l.get(0)
.eval l.remove(0)
.byte l.size()
.var v = Vector(1, 2, 3)
.byte v.getX(), v.get(2), v * Vector(2, 2, 2), (v + Vector(1, 1, 1)).getY()
.var m = RotationMatrix(0, 0, toRadians(90))
.var r = m * Vector(10, 0, 0)
.byte round(r.getX()), round(r.getY())
.var p = MoveMatrix(1, 2, 3) * ScaleMatrix(2, 2, 2) * Vector(1, 1, 1)
.byte p.getX(), p.getY(), p.getZ()
.var s = "Hello"
.byte s.size()
.text s.substring(1, 3) + s.toUpperCase()
.if (s.charAt(0) == 'H') { .byte 1 }
.if (s == "Hello") { .byte 2 }
.byte "12".asNumber(), "ff".asNumber(16)
