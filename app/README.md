# Wickless app

The product at [wickless.vercel.app/app](https://wickless.vercel.app/app) and the landing page at [wickless.vercel.app](https://wickless.vercel.app). Next.js 16, React 19, Tailwind 4, the Solana wallet adapter and the TypeScript quote engine in `src/lib/engine` (an exact integer port of the program's pricing arithmetic).

```
pnpm install
cp .env.example .env.local     # set RPC_URLS and PYTH_API_KEY (server only, never NEXT_PUBLIC_)
pnpm dev                       # http://localhost:3000 serves the landing page, /app the product
```

| Path | What |
| --- | --- |
| `src/app/app/` | Markets, trade screen, positions |
| `src/app/api/` | Server routes: live state, prices, history, kernel tables, RPC proxy, health |
| `src/lib/engine/` | Pricing and admission arithmetic, shared with the program's tests |
| `src/components/` | Chart, shell, switches, toasts |
| `public/landing.html` | The landing page, built from `../docs/landing` with `python3 build.py` |
| `e2e/` | Browser end-to-end scripts that drive the live app with a devnet-only test wallet |

Everything on screen is read from Solana devnet and Pyth. There is no database and no mock data.
