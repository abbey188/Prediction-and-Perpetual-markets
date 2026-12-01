import math
from math import erf, sqrt, log, exp, pi
def Phi(x): return 0.5*(1+erf(x/sqrt(2)))
def phi(x): return exp(-0.5*x*x)/sqrt(2*pi)
def logn(P0,a,b,s):
    def call(K):
        d1=(log(P0/K)+0.5*s*s)/s; return P0*Phi(d1)-K*Phi(d1-s)
    return (call(a)-call(b))/(b-a)
def bach(S,a,b,s):
    sa=S*s
    def call(K):
        d=(S-K)/sa; return (S-K)*Phi(d)+sa*phi(d)
    return (call(a)-call(b))/(b-a)
# fixed-point implementation: Q32 integers, 1025-entry tables over [-6,6], linear interpolation (what a Solana program would do)
Q=1<<32; N=1024; LO=-6.0; HI=6.0; STEP=(HI-LO)/N
PT=[int(round(Phi(LO+i*STEP)*Q)) for i in range(N+1)]; FT=[int(round(phi(LO+i*STEP)*Q)) for i in range(N+1)]
def interp(tab,xq):  # xq in Q32 fixed-point real
    if xq<=int(LO*Q): return tab[0]
    if xq>=int(HI*Q): return tab[N]
    pos=(xq-int(LO*Q))*N//int((HI-LO)*Q) if False else None
    u=(xq-int(LO*Q))*N; idx=u//int((HI-LO)*Q); frac=u-idx*int((HI-LO)*Q)
    w=int((HI-LO)*Q); return tab[idx]+((tab[idx+1]-tab[idx])*frac)//w
def bach_fx(S,a,b,s):
    Sq=int(S*Q); aq=int(a*Q); bq=int(b*Q); saq=int(S*s*Q)
    def call(Kq):
        dq=((Sq-Kq)*Q)//saq
        return ((Sq-Kq)*interp(PT,dq))//Q + (saq*interp(FT,dq))//Q
    return (call(aq)-call(bq))/Q/(b-a)
RANGES=[(-1,1),(0,2),(-2,0),(-0.5,1.5),(-1.5,0.5)]
print("capped-linear price error, in points of max payout (1.0 = 100%)")
print("horizon sd | lognormal vs Bachelier (float) max / mean | Bachelier float vs fixed-point max")
for s in (0.02,0.042,0.08,0.112):
    e1=[];e2=[]
    for fk,ck in RANGES:
        for S in (20.0,150.0,90000.0):
            a=S*exp(fk*s); b=S*exp(ck*s)
            L=logn(S,a,b,s); B=bach(S,a,b,s); F=bach_fx(S,a,b,s)
            e1.append(abs(L-B)); e2.append(abs(B-F))
    print(f"   {s*100:5.1f}%  |   {max(e1)*100:6.3f} / {sum(e1)/len(e1)*100:6.3f} pts                  |   {max(e2)*100:8.5f} pts")
