import json, sys, time, urllib.request, datetime
out=sys.argv[1]
def get(url):
    for i in range(6):
        try:
            return json.load(urllib.request.urlopen(urllib.request.Request(url,headers={"User-Agent":"research-script"}),timeout=30))
        except Exception: time.sleep(1.5)
    raise SystemExit("fail "+url)
end=datetime.datetime.now(datetime.UTC).replace(second=0,microsecond=0,tzinfo=None)
days=30; rows={}; cur=end-datetime.timedelta(days=days)
while cur<end:
    nxt=min(cur+datetime.timedelta(minutes=300),end)
    for r in get(f"https://api.exchange.coinbase.com/products/SOL-USD/candles?granularity=60&start={cur.isoformat()}Z&end={nxt.isoformat()}Z"): rows[r[0]]=r
    cur=nxt; time.sleep(0.12)
d=[rows[k] for k in sorted(rows)]; json.dump(d,open(out+"/SOL-1m.json","w")); print(len(d))
