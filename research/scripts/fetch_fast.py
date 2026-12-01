import json, sys, time, urllib.request, urllib.error, datetime
prod,start,out=sys.argv[1:4]
def get(url):
    for i in range(6):
        try: return json.load(urllib.request.urlopen(urllib.request.Request(url,headers={"User-Agent":"research-script"}),timeout=30))
        except urllib.error.HTTPError as e:
            if e.code in (400,404): return []
            time.sleep(2)
        except Exception: time.sleep(2)
    return []
end=datetime.datetime.now(datetime.UTC).replace(minute=0,second=0,microsecond=0,tzinfo=None)
cur=datetime.datetime.fromisoformat(start); rows={}
while cur<end:
    nxt=min(cur+datetime.timedelta(hours=300),end)
    for r in get(f"https://api.exchange.coinbase.com/products/{prod}/candles?granularity=3600&start={cur.isoformat()}Z&end={nxt.isoformat()}Z"): rows[r[0]]=r
    cur=nxt; time.sleep(0.2)
d=[rows[k] for k in sorted(rows)]; json.dump(d,open(out,"w")); print(prod,len(d),datetime.datetime.fromtimestamp(d[0][0],datetime.UTC).date() if d else None)
