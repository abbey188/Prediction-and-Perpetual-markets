import json, sys, time, urllib.request, datetime
out = sys.argv[1]
def get(url):
    for i in range(5):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "research-script"})
            return json.load(urllib.request.urlopen(req, timeout=30))
        except Exception as e:
            time.sleep(1.5)
    raise SystemExit("fail " + url)
end = datetime.datetime.utcnow().replace(minute=0, second=0, microsecond=0)
days = 365
for prod in ["SOL-USD", "BTC-USD"]:
    rows = {}
    t1 = end
    t0 = end - datetime.timedelta(days=days)
    cur = t0
    while cur < end:
        nxt = min(cur + datetime.timedelta(hours=300), end)
        url = f"https://api.exchange.coinbase.com/products/{prod}/candles?granularity=3600&start={cur.isoformat()}Z&end={nxt.isoformat()}Z"
        for r in get(url):
            rows[r[0]] = r
        cur = nxt
        time.sleep(0.15)
    data = [rows[k] for k in sorted(rows)]
    json.dump(data, open(f"{out}/{prod}.json", "w"))
    print(prod, len(data), datetime.datetime.utcfromtimestamp(data[0][0]), datetime.datetime.utcfromtimestamp(data[-1][0]))
