import re,sys,random,numpy as np
src=open(sys.argv[1]).read(); vals=[int(x) for x in re.findall(r"-?\d+",src.split("= [")[1])]
T=np.array(vals,float)/1e12; N=len(T)-1; DMAX=8.0
def L(d):
    if d<=-DMAX: return T[0]
    if d>=DMAX: return T[N]+(d-DMAX)
    return float(np.interp(d,np.linspace(-DMAX,DMAX,N+1),T))
random.seed(11); SC=10**12; rows=[]
for _ in range(5000):
    m=1.0; s=random.uniform(0.005,0.4); a=m+s*random.uniform(-4,3); w=s*random.uniform(0.05,6); b=a+w
    if a<=0.01: continue
    p=s*(L((m-a)/s)-L((m-b)/s))/(b-a); rows.append((m,s,a,b,p))
open(sys.argv[2],"w").write("\n".join(",".join(str(round(v*SC)) for v in r) for r in rows)+"\n"); print(len(rows))
