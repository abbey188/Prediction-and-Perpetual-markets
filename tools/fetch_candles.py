"""Fetch hourly spot candles from Coinbase's public API into <out dir>/<PRODUCT>.json (rows: [time, low, high, open, close, volume]).
usage: python3 fetch_candles.py <out dir> <start YYYY-MM-DD> PRODUCT [PRODUCT ...]   e.g. SOL-USD BTC-USD
"""
import sys, json, time, datetime, urllib.request
out, start, products = sys.argv[1], sys.argv[2], sys.argv[3:]
t0 = int(datetime.datetime.fromisoformat(start).replace(tzinfo=datetime.timezone.utc).timestamp()); now = int(time.time())
def get(url):
    for k in range(6):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "wickless-tools"}), timeout=30) as r: return json.load(r)
        except Exception as e: time.sleep(1.5 * (k + 1))
    return None
for p in products:
    rows, t = {}, t0
    while t < now:
        e = min(t + 300 * 3600, now)
        d = get(f"https://api.exchange.coinbase.com/products/{p}/candles?granularity=3600&start={datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')}&end={datetime.datetime.fromtimestamp(e, datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')}")
        if d is None: print(p, "request failed at", t); break
        for r in d: rows[r[0]] = r
        t = e; time.sleep(0.12)
    arr = sorted(rows.values()); json.dump(arr, open(f"{out}/{p}.json", "w")); print(p, len(arr), "candles", arr[0][0] if arr else None)
