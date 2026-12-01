import random
FEE_BPS=150; CAP_MULT=4; PPM=1_000_000
def run(seed,steps,guard=True):
    """Integer micro-USDC. vault = LP capital + all stakes - payouts. Invariant: vault >= sum of max payouts of open positions."""
    r=random.Random(seed); vault=r.randint(1_000,50_000)*PPM; pos=[]; maxpay=0
    for t in range(steps):
        if r.random()<0.6:
            S=r.randint(1,5_000)*r.choice([1,10,1_000,100_000]); c=r.choice([r.randint(250_000,999_999),r.randint(250_000,260_000),999_999])
            fee=S*FEE_BPS//10_000; n=((S-fee)*PPM)//c            # units, rounded down (pool's favour)
            if n>(S-fee)*CAP_MULT: continue                       # 4x payout cap holds after rounding
            if guard and vault+S<maxpay+n: continue               # solvency guard: assets after the bet must cover all max payouts
            vault+=S; pos.append(n); maxpay+=n
        elif pos:
            i=r.randrange(len(pos)); n=pos.pop(i); pay=r.choice([0,PPM,r.randint(0,PPM),PPM-1,1])
            vault-=n*pay//PPM; maxpay-=n                           # payout rounded down
        if vault<0 or vault<maxpay: return t
    return None
steps=500; N=20_000
bad=[s for s in range(N) if run(s,steps) is not None]
print(f"with guard   : {N} random sequences x {steps} steps -> violations: {len(bad)}")
mut=[s for s in range(2000) if run(s,steps,guard=False) is not None]
print(f"guard removed: violations found in {len(mut)} of 2000 sequences  (shows the test can fail)")
