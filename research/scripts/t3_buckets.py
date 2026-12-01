import numpy as np
# View: payoff rises linearly from 0 at floor to 1 at cap. Compare with replicating it using binary "ends in this bucket" markets.
print("legs needed and payoff error when replicating a linear ramp with N equal buckets inside [floor,cap] (+1 bucket above cap paying max)")
x=np.linspace(0,1,100001)
for N in (3,6,12,24):
    edges=np.linspace(0,1,N+1); mid=(edges[:-1]+edges[1:])/2
    pay=np.zeros_like(x)
    for k in range(N):
        m=(x>=edges[k])&(x<edges[k+1] if k<N-1 else x<=1.0); pay[m]=mid[k]      # best fixed bucket amounts: ramp value at bucket midpoint
    pay[x>1.0]=1.0
    err=pay-x; rms=np.sqrt(np.mean(err**2)); mx=np.max(np.abs(err))
    print(f"  N={N:3d} buckets: {N+1:3d} positions/transactions | RMS error {rms*100:5.2f}% of max payout | worst error {mx*100:5.2f}%")
print("  range bet: 1 position, 0.00% error")
