import json, sys, math, time, urllib.request, urllib.error
import numpy as np
d=sys.argv[1]
def get(url):
    for i in range(4):
        try: return json.load(urllib.request.urlopen(urllib.request.Request(url,headers={"User-Agent":"research-script"}),timeout=40))
        except Exception as e: time.sleep(1.5)
    return None
vol={}
for nm,p in (("BTC",d+"/BTC-long.json"),("SOL",d+"/SOL-long.json"),("BONK",d+"/tok-BONK.json"),("WIF",d+"/tok-WIF.json"),("JTO",d+"/tok-JTO.json"),("PENGU",d+"/tok-PENGU.json"),("FARTCOIN",d+"/tok-FARTCOIN.json")):
    rows=json.load(open(p)); c=np.array([r[4] for r in rows],float); vol[nm]=np.diff(np.log(c))[-336:].std()*math.sqrt(24)
print("Single-venue (Coinbase) cost to push the price: notional you must trade through the visible book to move the price by D. Snapshot taken now; lower bound, because an aggregate oracle uses many venues.")
print("horizon sd = trailing 14-day 1-day volatility; a +/-1sd range is 2 sd wide, so a price push of D shifts a payout by D/(2 sd) of its max.")
print("rule of thumb: keep total open max payout in a market below  E_max = 0.25 x cost(D) x (2 sd / D)  (attacker's best-case gain stays under a quarter of what the push costs)")
print(f"{'token':9}{'spread':>8}{'1d sd':>7}{'cost to move 1%':>17}{'cost to move 2%':>17}{'E_max (D=1%)':>15}{'E_max (D=2%)':>15}")
for nm in vol:
    bk=get(f"https://api.exchange.coinbase.com/products/{nm}-USD/book?level=3")
    if not bk: print(f"{nm:9} book unavailable"); continue
    asks=sorted([(float(a[0]),float(a[1])) for a in bk["asks"]]); bids=sorted([(float(b[0]),float(b[1])) for b in bk["bids"]],reverse=True)
    mid=(asks[0][0]+bids[0][0])/2; spr=(asks[0][0]-bids[0][0])/mid
    def cost(D):
        up=0.0; lim=mid*(1+D)
        for pr,sz in asks:
            if pr>lim: break
            up+=pr*sz
        dn=0.0; lim=mid*(1-D)
        for pr,sz in bids:
            if pr<lim: break
            dn+=pr*sz
        return min(up,dn)
    s=vol[nm]; c1=cost(0.01); c2=cost(0.02); depth_ok=(asks[-1][0]>mid*1.02 and bids[-1][0]<mid*0.98)
    e1=0.25*c1*(2*s/0.01); e2=0.25*c2*(2*s/0.02)
    print(f"{nm:9}{spr*100:7.3f}%{s*100:6.1f}%{c1:16,.0f}${c2:16,.0f}${e1:14,.0f}${e2:14,.0f}$"+("" if depth_ok else "  (book too shallow to reach 2%: cost is a floor)"))
    time.sleep(0.5)
