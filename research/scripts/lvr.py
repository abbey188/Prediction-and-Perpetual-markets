import json, sys, math
import numpy as np

def erf_np(x):
    sgn=np.sign(x); x=np.abs(x); t=1/(1+0.3275911*x)
    y=1-(((((1.061405429*t-1.453152027)*t)+1.421413741)*t-0.284496736)*t+0.254829592)*t*np.exp(-x*x)
    return sgn*y
def ndtr(x): return 0.5*(1+erf_np(np.asarray(x,dtype=float)/math.sqrt(2)))
_a=[-3.969683028665376e+01,2.209460984245205e+02,-2.759285104469687e+02,1.383577518672690e+02,-3.066479806614716e+01,2.506628277459239e+00]
_b=[-5.447609879822406e+01,1.615858368580409e+02,-1.556989798598866e+02,6.680131188771972e+01,-1.328068155288572e+01]
_c=[-7.784894002430293e-03,-3.223964580411365e-01,-2.400758277161838e+00,-2.549732539343734e+00,4.374664141464968e+00,2.938163982698783e+00]
_d=[7.784695709041462e-03,3.224671290700398e-01,2.445134137142996e+00,3.754408661907416e+00]
def ndtri(p):
    p=np.asarray(p,dtype=float); out=np.empty_like(p); pl=0.02425
    lo=p<pl; hi=p>1-pl; mid=~(lo|hi)
    q=np.sqrt(-2*np.log(p[lo])); out[lo]=(((((_c[0]*q+_c[1])*q+_c[2])*q+_c[3])*q+_c[4])*q+_c[5])/((((_d[0]*q+_d[1])*q+_d[2])*q+_d[3])*q+1)
    q=np.sqrt(-2*np.log(1-p[hi])); out[hi]=-(((((_c[0]*q+_c[1])*q+_c[2])*q+_c[3])*q+_c[4])*q+_c[5])/((((_d[0]*q+_d[1])*q+_d[2])*q+_d[3])*q+1)
    q=p[mid]-0.5; r=q*q; out[mid]=(((((_a[0]*r+_a[1])*r+_a[2])*r+_a[3])*r+_a[4])*r+_a[5])*q/(((((_b[0]*r+_b[1])*r+_b[2])*r+_b[3])*r+_b[4])*r+1)
    return out
data_dir=sys.argv[1]; WARM=336
def run(name,H,kz):
    rows=json.load(open(f"{data_dir}/{name}.json")); c=np.array([r[4] for r in rows]); lr=np.diff(np.log(c)); n=len(c)
    stat=[];dyn=[];stat_last=[]
    for i in range(WARM,n-H):
        sh=lr[i-WARM:i].std(); S=c[i:i+H+1]
        K=c[i]*math.exp(kz*sh*math.sqrt(H))                # strike at kz horizon-sd from spot
        k=np.arange(0,H)                                   # steps 0..H-1 : price known for k<H, terminal at H
        tau=H-k
        d=(np.log(S[:H]/K)-0.5*sh**2*tau)/(sh*np.sqrt(tau))
        p=np.clip(ndtr(d),1e-9,1-1e-9)
        pT=1.0 if S[H]>K else 0.0
        pn=np.append(p[1:],pT)
        V=lambda x: np.exp(-0.5*ndtri(np.clip(x,1e-9,1-1e-9))**2)/math.sqrt(2*math.pi)   # phi(Phi^-1(p))
        Vp=-ndtri(p)
        Vn=np.where((pn<=0)|(pn>=1),0.0,V(pn))
        breg=V(p)+Vp*(pn-p)-Vn                              # LVR over each step per unit of liquidity L
        V0=V(p[0])
        stat.append(breg.sum()/V0)                          # static liquidity: loss as share of initial pool value
        w=np.sqrt(tau/H)                                    # dynamic taper L_t proportional to sqrt(T-t)
        dyn.append((w*breg).sum()/(2*V0))                   # share of initial wealth w0, theory predicts 0.25
        stat_last.append(breg[-max(1,H//10):].sum()/max(breg.sum(),1e-12))
    return np.array(stat),np.array(dyn),np.array(stat_last)
for name in ["SOL-USD","BTC-USD"]:
    for H,hl in [(24,"1d"),(168,"7d")]:
        for kz in (0.0,1.0):
            s,d,l=run(name,H,kz)
            sub=d[::H]; se=sub.std(ddof=1)/math.sqrt(len(sub))
            print(f"{name} {hl} strike {kz:+.0f} sd: static pool loses {s.mean()*100:5.1f}% of its value (median {np.median(s)*100:5.1f}%, p95 {np.percentile(s,95)*100:6.1f}%); last 10% of time = {l.mean()*100:4.1f}% of loss | tapered liquidity: loss = {d.mean()*100:5.1f}% of w0 (±{se*100:3.1f}), theory 25%, p95 {np.percentile(d,95)*100:5.1f}%")
