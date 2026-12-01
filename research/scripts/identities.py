import math, numpy as np
from math import erf, sqrt, exp, log, pi
def Phi(x): return 0.5*(1+erf(x/sqrt(2)))
def phi(x): return exp(-0.5*x*x)/sqrt(2*pi)
def Phinv(p):
    lo,hi=-10.0,10.0
    for _ in range(200):
        m=(lo+hi)/2
        if Phi(m)<p: lo=m
        else: hi=m
    return (lo+hi)/2
L=1.0
def xy(P): z=Phinv(P); return L*(z*P+phi(z)-z), L*(z*P+phi(z))
print("1) pm-AMM identities (Paradigm, static)")
res=[];slope=[]
for P in (0.02,0.1,0.3,0.5,0.7,0.9,0.98):
    x,y=xy(P); dd=y-x
    res.append(abs(dd*Phi(dd/L)+L*phi(dd/L)-y))
    h=1e-5; x1,y1=xy(P+h); x0,y0=xy(P-h); s=-(y1-y0)/(x1-x0); slope.append(abs(s-P/(1-P))/(P/(1-P)))
print(f"   invariant residual max {max(res):.2e}   no-arbitrage slope -dy/dx = P/(1-P): max relative error {max(slope):.2e}")
def V(P): return L*phi(Phinv(P))
errs=[]
for P in (0.05,0.2,0.5,0.8,0.95):
    h=1e-4; V2=(V(P+h)-2*V(P)+V(P-h))/h**2; lvr=-0.5*phi(Phinv(P))**2*V2
    errs.append(abs(lvr/V(P)-0.5))
print(f"   uniform LVR: LVR/V = 1/2 at every price (per unit 1/(T-t)); max deviation {max(errs):.2e}")
print("2) LVR/V (times T-t) for other AMMs under the same Gaussian score dynamics (pm-AMM is 0.5 everywhere)")
def lvr_cp(P):
    h=1e-5; Vc=lambda q:2*L*sqrt(q*(1-q)); V2=(Vc(P+h)-2*Vc(P)+Vc(P-h))/h**2; return -0.5*phi(Phinv(P))**2*V2/Vc(P)
print("   price    constant-product")
for P in (0.5,0.2,0.1,0.05,0.01,0.001): print(f"   {P:6}   {lvr_cp(P):8.2f}")
print("3) Power-payoff pricing: quadrature (our code path) vs closed form E[(X/P0)^p] = exp(p(p-1)s^2/2)")
zg=np.linspace(-8,8,4001); w=np.exp(-0.5*zg**2); w/=w.sum(); mx=0
for s in (0.02,0.05,0.1,0.2):
    for p in (0.5,2,3):
        X=np.exp(-0.5*s*s+s*zg); q=(w*X**p).sum(); cf=exp(0.5*p*(p-1)*s*s); mx=max(mx,abs(q-cf)/cf)
print(f"   max relative error {mx:.2e}")
# clamp-linear via quadrature vs closed-form call-spread
def call(P0,K,s):
    d1=(log(P0/K)+0.5*s*s)/s; return P0*Phi(d1)-K*Phi(d1-s)
mx=0
for s in (0.02,0.05,0.1):
    for fk,ck in ((-1,1),(0,2),(-2,0)):
        P0=100.0; a=P0*exp(fk*s); b=P0*exp(ck*s); X=P0*np.exp(-0.5*s*s+s*zg); fr=np.clip((X-a)/(b-a),0,1); q=(w*fr).sum(); cf=(call(P0,a,s)-call(P0,b,s))/(b-a); mx=max(mx,abs(q-cf))
print(f"   capped-linear price: quadrature vs closed form, max abs error {mx:.2e}")
