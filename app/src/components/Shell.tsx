"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ReactNode, Suspense, useEffect, useRef, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { ToastProvider, useToast } from "./Toast";
import { explorer, getTestUsdc } from "@/lib/client";
import { useBalances, useDismiss, useFaucet } from "@/lib/hooks";
import { explain } from "@/lib/errors";
import { countdown, money, shortKey } from "@/lib/format";

function ThemeToggle() {
  const [light, setLight] = useState(false);
  useEffect(() => { setLight(document.documentElement.dataset.theme === "light"); }, []);
  const flip = () => { const next = light ? "dark" : "light"; const root = document.documentElement; root.classList.add("no-transition"); root.dataset.theme = next; void root.offsetHeight; requestAnimationFrame(() => root.classList.remove("no-transition")); document.querySelector('meta[name="theme-color"]')?.setAttribute("content", next === "light" ? "#E8EDF2" : "#0C121D"); try { localStorage.setItem("wl-theme", next); } catch {} setLight(!light); };
  return (
    <button onClick={flip} aria-label={light ? "Switch to dark theme" : "Switch to light theme"} className="press w-[38px] h-[38px] rounded-xl bg-paper text-ink flex items-center justify-center">
      {light
        ? <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M16.5 11.6A6.8 6.8 0 0 1 8.4 3.5a6.8 6.8 0 1 0 8.1 8.1z" /></svg>
        : <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="10" cy="10" r="3.6" /><path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4" /></svg>}
    </button>
  );
}

function Balance() {
  const wallet = useWallet(); const { connection } = useConnection(); const toast = useToast();
  const bal = useBalances(wallet.publicKey); const faucet = useFaucet(wallet.publicKey); const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false); const boxRef = useDismiss<HTMLDivElement>(open, () => setOpen(false));
  if (!wallet.publicKey) return null;
  const claim = async () => {
    setBusy(true);
    try { const sig = await getTestUsdc(connection, wallet as any); toast({ text: "1,000 test USDC added", href: explorer(sig), action: "View" }); setOpen(false); bal.refresh(); faucet.refresh(); }
    catch (e) { const x = explain(e); toast({ text: `${x.title}. ${x.message}` }); }
    finally { setBusy(false); }
  };
  return (
    <div className="relative" ref={boxRef}>
      <div className="flex items-center gap-2 bg-paper rounded-xl h-[38px] pl-4 pr-1.5 text-sm font-bold">
        <span className="num">{bal.usdc === null ? "…" : money(bal.usdc)}</span><span className="text-slate text-xs font-bold">USDC</span>
        <button onClick={() => setOpen(!open)} aria-label="Get test USDC" aria-expanded={open} className="press w-7 h-7 rounded-lg bg-chip text-ink font-bold flex items-center justify-center">+</button>
      </div>
      {open && <div className="absolute right-0 top-11 z-40 w-[260px] bg-paper rounded-2xl p-4 flex flex-col gap-3 shadow-2xl border border-track">
        <div className="font-extrabold text-base">Test USDC</div>
        <div className="sub">Free on devnet. You can claim again every 6 hours.</div>
        <button className="cta" disabled={busy || !faucet.ready || !faucet.canClaim} onClick={claim}>{busy ? "Waiting for wallet…" : faucet.canClaim ? "Get 1,000 test USDC" : `Next claim in ${countdown(faucet.secondsLeft)}`}</button>
      </div>}
    </div>
  );
}

/** Choosing a wallet in the modal only selects it; connect it as the modal closes, wherever the modal was opened from. */
function ConnectOnPick() {
  const { visible } = useWalletModal(); const w = useWallet(); const toast = useToast(); const was = useRef(false);
  useEffect(() => { if (was.current && !visible && w.wallet && !w.connected && !w.connecting) w.connect().catch((e) => toast({ text: String(e?.message ?? "Could not connect the wallet").slice(0, 120) })); was.current = visible; }, [visible, w.wallet]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

function WalletPill() {
  const wallet = useWallet(); const modal = useWalletModal(); const toast = useToast(); const [open, setOpen] = useState(false); const boxRef = useDismiss<HTMLDivElement>(open, () => setOpen(false));
  if (!wallet.publicKey) return <button className="press h-[38px] px-4 rounded-xl bg-ink text-on font-bold text-sm whitespace-nowrap" onClick={() => modal.setVisible(true)}>{wallet.connecting ? "Connecting…" : "Connect wallet"}</button>;
  const key = wallet.publicKey.toBase58();
  return (
    <div className="relative" ref={boxRef}>
      <button onClick={() => setOpen(!open)} aria-expanded={open} aria-label={`Wallet ${key}`} className="press flex items-center gap-2 h-[38px] px-3.5 rounded-xl bg-paper font-bold text-sm whitespace-nowrap hover:bg-chip"><span className="w-2 h-2 rounded-full" style={{ background: "var(--up)" }} aria-hidden />{shortKey(key)}</button>
      {open && <div className="absolute right-0 top-11 z-40 w-[200px] bg-paper rounded-2xl p-2 flex flex-col shadow-2xl border border-track">
        <button className="menu-item" onClick={() => { navigator.clipboard?.writeText(key).then(() => toast({ text: "Address copied" })).catch(() => {}); setOpen(false); }}>Copy address</button>
        <button className="menu-item" onClick={() => { setOpen(false); modal.setVisible(true); }}>Change wallet</button>
        <button className="menu-item" onClick={() => { setOpen(false); wallet.disconnect(); }}>Disconnect</button></div>}
    </div>
  );
}

function Nav() {
  const path = usePathname();
  const tab = (href: string, label: string, on: boolean) => (
    <Link href={href} aria-current={on ? "page" : undefined} className={`px-4 py-2 rounded-xl text-[15px] font-bold transition-colors ${on ? "bg-paper text-ink" : "text-slate hover:text-ink"}`}>{label}</Link>
  );
  return <nav aria-label="Main" className="flex gap-1">{tab("/app", "Markets", path === "/app" || path.startsWith("/app/trade"))}{tab("/app/positions", "Positions", path.startsWith("/app/positions"))}</nav>;
}

export default function Shell({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <a href="#main" className="skip">Skip to content</a>
      <ConnectOnPick />
      <header className="grid grid-cols-[1fr_auto_1fr] items-center gap-4 px-10 py-5">
        <a href="/" className="flex items-center gap-2.5 font-extrabold text-[22px] tracking-tight justify-self-start" aria-label="Wickless home">
          <img src="/mark-dark.svg" alt="" width={16} height={28} className="h-7 w-auto dark-only" /><img src="/mark.svg" alt="" width={16} height={28} className="h-7 w-auto light-only" /><span translate="no">wickless</span>
        </a>
        <Suspense fallback={<nav className="h-10 w-[220px]" />}><Nav /></Suspense>
        <div className="flex items-center gap-2 justify-self-end"><Balance /><WalletPill /><ThemeToggle /></div>
      </header>
      <main id="main" className="flex-1 px-10 pt-6 pb-16">{children}</main>
    </ToastProvider>
  );
}
