// Claim phase of the end-to-end test: after a market settles, claim every position through the app and compare the USDC received with the cent-rounded amounts on the buttons.
// Run with the app on localhost:3100:  node e2e/claim-flow.cjs <screenshot dir> <test USDC mint>
// Claim phase: after the market settles, claim every position through the app and compare the USDC received with the amount shown on each button.
const { chromium } = require('playwright');
const W = '../../keeper/node_modules';
const { Keypair, Connection, Transaction, PublicKey } = require(W + '/@solana/web3.js'); const { getAssociatedTokenAddressSync } = require(W + '/@solana/spl-token');
const saved = JSON.parse(require('fs').readFileSync(process.env.TRADER_KEY || require('path').join(__dirname, '../../keeper/state/trader.json'), 'utf8'));
const kp = Keypair.fromSecretKey(Uint8Array.from(saved.secret)); const conn = new Connection('https://api.devnet.solana.com', 'confirmed');
const ata = getAssociatedTokenAddressSync(new PublicKey(process.argv[3]), kp.publicKey);
const bal = async () => BigInt((await conn.getTokenAccountBalance(ata)).value.amount);
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1280, height: 1100 } }); const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0, 200))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 160)); });
  await p.exposeFunction('__signTx', async (b64) => { const tx = Transaction.from(Buffer.from(b64, 'base64')); tx.partialSign(kp); const s = tx.signatures.find(x => x.publicKey.equals(kp.publicKey)).signature; return Buffer.from(s).toString('base64'); });
  await p.addInitScript((pub) => { const bytes = new Uint8Array(pub); const pk = { toBytes: () => bytes, toBase58: () => '', toString: () => '', toBuffer: () => bytes };
    window.isPhantomInstalled = true; window.phantom = { solana: { isPhantom: true, publicKey: null, isConnected: false, connect: async function () { this.publicKey = pk; this.isConnected = true; return { publicKey: pk }; }, disconnect: async function () {},
      signTransaction: async (tx) => { const raw = tx.serialize({ requireAllSignatures: false, verifySignatures: false }); let s = ''; raw.forEach(x => s += String.fromCharCode(x)); const sigB64 = await window.__signTx(btoa(s)); const bin = atob(sigB64); tx.addSignature(tx.feePayer, Uint8Array.from(bin, c => c.charCodeAt(0))); return tx; },
      signAllTransactions: async (t) => t, signMessage: async (m) => ({ signature: m }), on() {}, off() {}, removeListener() {} } }; }, Array.from(kp.publicKey.toBytes()));
  await p.goto('http://localhost:3100/app', { waitUntil: 'domcontentloaded', timeout: 120000 }); await p.waitForTimeout(3000);
  await p.getByText('Select Wallet').first().click(); await p.getByRole('button', { name: /Phantom/ }).first().click(); await p.waitForTimeout(1500);
  const cb = p.locator('header button', { hasText: /^Connect$/ }); if (await cb.count()) await cb.first().click();
  await p.waitForFunction(() => /Claim [\d,.]+ USDC/.test(document.body.innerText), null, { timeout: 90000 });
  const labels = await p.locator('button', { hasText: /^Claim [\d,.]+ USDC$/ }).allInnerTexts(); console.log('claimable:', labels);
  let shown = 0; for (const l of labels) shown += Number(l.replace(/[^\d.]/g, '')) * 1e6;
  const before = await bal();
  let n = 0; while (await p.locator('button', { hasText: /^Claim [\d,.]+ USDC$/ }).count()) {
    const btn = p.locator('button', { hasText: /^Claim [\d,.]+ USDC$/ }).first(); const before1 = await p.locator('text=/Claimed/').count(); await btn.click();
    await p.waitForFunction(() => document.body.innerText.includes('Claimed') || /failed|error/i.test(document.body.innerText), null, { timeout: 120000 }); n++; await p.waitForTimeout(9000); if (n > 8) break;
  }
  const after = await bal(); console.log('claims made:', n, '| USDC received:', Number(after - before) / 1e6, '| sum shown on the buttons:', shown / 1e6, Math.abs(Number(after - before) - shown) <= n * 5000 ? '-> MATCH' : '-> MISMATCH');
  console.log('positions panel now:', (await p.getByText('Your positions').locator('..').locator('..').innerText()).replace(/\n+/g, ' | ').slice(0, 300));
  await p.screenshot({ path: process.argv[2] + '/e2e-claim.png' }); console.log('console errors:', errs.length ? errs : 'none'); await b.close();
})().catch(e => { console.error('CLAIM E2E FAILED', String(e).slice(0, 400)); process.exit(1); });
