*=$1000
.print 10
.print "a"+10/4+" "+1/3+" "+true+" "+List().add(1,2)
.print toHexString(255.5)+" "+toIntString(-3.7)+" "+mod(-7,3)+" "+round(-2.5)+" "+100000000+" "+12345678.5+" "+0.0001
.print "x"+"abc".charAt(1)
.print toHexString(-1) + " " + toBinaryString(5,8)+" "+(-7>>1)+" "+(1<<31)+" "+(1<<33)+" "+$ffffffff+" "+($ffffffff&$ffffffff)+" "+(-1>>8)
.print null
.print Hashtable().put("a",1)
