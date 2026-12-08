// End-to-end test of the app against live devnet, driven in a real browser (Playwright). A test wallet (a devnet-only key from keeper/state/trader.json)
// sits behind a Phantom-compatible provider, so the app's own code builds, signs and sends a real position to the live market.
// Run with the app on localhost:3100 and a keeper-opened market:  node e2e/trade-flow.cjs <screenshot dir> <test USDC mint>
// End-to-end test of the app against live devnet: a test wallet (the trader's devnet key) behind a Phantom-compatible provider.
const { chromium } = require('playwright');
const { Keypair, Connection, Transaction } = require('../../keeper/node_modules/@solana/web3.js');
const saved = JSON.parse(require('fs').readFileSync(process.env.TRADER_KEY || require('path').join(__dirname, '../../keeper/state/trader.json'), 'utf8'));
const kp = Keypair.fromSecretKey(Uint8Array.from(saved.secret)); const conn = new Connection('https://api.devnet.solana.com', 'confirmed');
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1280, height: 1000 } }); const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push('PAGEERROR ' + String(e).slice(0, 300))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
  await p.exposeFunction('__signTx', async (b64) => { const tx = Transaction.from(Buffer.from(b64, 'base64')); tx.partialSign(kp); const s = tx.signatures.find(x => x.publicKey.equals(kp.publicKey)).signature; return Buffer.from(s).toString('base64'); });
  await p.addInitScript((pub) => {
    const bytes = new Uint8Array(pub);
    const pk = { toBytes: () => bytes, toBase58: () => '', toString: () => '' , toBuffer: () => bytes };
    const listeners = {};
    window.isPhantomInstalled = true; window.phantom = { solana: { isPhantom: true, publicKey: null, isConnected: false,
      connect: async function () { this.publicKey = pk; this.isConnected = true; return { publicKey: pk }; },
      disconnect: async function () { this.publicKey = null; this.isConnected = false; },
      signTransaction: async (tx) => { const raw = tx.serialize({ requireAllSignatures: false, verifySignatures: false }); let s = ''; raw.forEach(x => s += String.fromCharCode(x)); const sigB64 = await window.__signTx(btoa(s)); const bin = atob(sigB64); const sig = Uint8Array.from(bin, c => c.charCodeAt(0)); tx.addSignature(tx.feePayer, sig); return tx; }, signAllTransactions: async (t) => t, signMessage: async (m) => ({ signature: m }),
      on: (e, f) => { (listeners[e] ||= []).push(f); }, off: () => {}, removeListener: () => {} } };
  }, Array.from(kp.publicKey.toBytes()));
  await p.goto('http://localhost:3100/app', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await p.waitForFunction(() => document.body.innerText.includes('live market #'), null, { timeout: 90000 });
  console.log('header:', (await p.locator('header').innerText()).replace(/\n+/g, ' | '));
  await p.getByText('Select Wallet').first().click(); await p.getByRole('button', { name: /Phantom/ }).first().click();
  await p.waitForTimeout(1500); const cb = p.locator('header button', { hasText: /^Connect$/ }); if (await cb.count()) await cb.first().click();
  await p.waitForTimeout(4000); console.log('after click, header:', (await p.locator('header').innerText()).replace(/\n+/g,' | ')); console.log('modal text:', (await p.locator('.wallet-adapter-modal').allInnerTexts()).join(' ').replace(/\n+/g,' | ').slice(0,200)); console.log('errs so far:', errs); await p.screenshot({ path: process.argv[2] + '/e2e-debug.png' });
  await p.waitForFunction(() => !document.body.innerText.includes('Connect a wallet to trade'), null, { timeout: 30000 });
  await p.waitForTimeout(3000);
  console.log('trade button:', (await p.locator('aside button').last().innerText()));
  console.log('quote rows:', (await p.locator('aside dl').innerText()).replace(/\n+/g, ' | ').slice(0, 300));
  await p.screenshot({ path: process.argv[2] + '/e2e-before.png' });
  const before = await conn.getTokenAccountBalance(require('../../keeper/node_modules/@solana/spl-token').getAssociatedTokenAddressSync(new (require('../../keeper/node_modules/@solana/web3.js').PublicKey)(process.argv[3]), kp.publicKey));
  await p.locator('aside button', { hasText: 'Open position' }).click();
  await p.waitForFunction(() => document.body.innerText.includes('Position opened') || /Not enough|stale|moved|cannot|too large|closed|Cancelled|failed/i.test(document.body.innerText), null, { timeout: 120000 });
  console.log('notice:', (await p.locator('aside p').filter({ hasText: /Position opened|Not enough|stale|moved|cannot|too large|closed|Cancelled|failed/ }).first().innerText()));
  const href = await p.locator('aside a', { hasText: 'view transaction' }).first().getAttribute('href').catch(() => null); console.log('tx link:', href);
  await p.waitForTimeout(12000);
  console.log('positions panel:', (await p.getByText('Your positions').locator('..').locator('..').innerText()).replace(/\n+/g, ' | ').slice(0, 400));
  await p.screenshot({ path: process.argv[2] + '/e2e-after.png' });
  console.log('console errors:', errs.length ? errs : 'none'); await b.close();
})().catch(e => { console.error('E2E FAILED', String(e).slice(0, 400)); process.exit(1); });
