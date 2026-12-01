"""Address of a Pyth sponsored price feed account: PDA of seeds [shard u16 LE, 32-byte feed id] under the push oracle program.
usage: python3 pyth_pda.py <feed id hex> [shard]"""
import sys, hashlib
P = 2**255 - 19; D = (-121665 * pow(121666, -1, P)) % P
def on_curve(b):
    y = int.from_bytes(b, "little") & ((1 << 255) - 1)
    u = (y * y - 1) % P; v = (D * y * y + 1) % P
    x2 = u * pow(v, -1, P) % P
    return x2 == 0 or pow(x2, (P - 1) // 2, P) == 1
A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
def b58(b):
    n = int.from_bytes(b, "big"); s = ""
    while n: n, r = divmod(n, 58); s = A[r] + s
    return "1" * (len(b) - len(b.lstrip(b"\0"))) + s
def b58d(s):
    n = 0
    for c in s: n = n * 58 + A.index(c)
    return n.to_bytes(32, "big")
PROG = b58d("pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT")
def pda(feed_hex, shard=0):
    seeds = shard.to_bytes(2, "little") + bytes.fromhex(feed_hex)
    for bump in range(255, -1, -1):
        h = hashlib.sha256(seeds + bytes([bump]) + PROG + b"ProgramDerivedAddress").digest()
        if not on_curve(h): return b58(h)
if __name__ == "__main__": print(pda(sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 0))
