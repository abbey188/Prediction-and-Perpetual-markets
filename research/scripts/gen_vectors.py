import math,random,sys
random.seed(7)
def phi(z): return math.exp(-z*z/2)/math.sqrt(2*math.pi)
def Phi(z): return 0.5*(1+math.erf(z/math.sqrt(2)))
def call(m,s,k):
    d=(m-k)/s; return s*(phi(d)+d*Phi(d))
def price(m,s,a,b): return (call(m,s,a)-call(m,s,b))/(b-a)
rows=[]
for _ in range(5000):
    m=random.uniform(0.5,2.0)       # centre, e.g. price level
    s=m*random.uniform(0.005,0.4)   # std dev of settlement price
    a=m+s*random.uniform(-4,3); w=s*random.uniform(0.05,6); b=a+w
    if a<=0: continue
    rows.append((m,s,a,b,price(m,s,a,b)))
SC=10**12
with open(sys.argv[1],"w") as f:
    for r in rows: f.write(",".join(str(round(v*SC)) for v in r)+"\n")
print(len(rows))
