"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ReactNode, Suspense, useEffect, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { ToastProvider, useToast } from "./Toast";
import { explorer, getTestUsdc } from "@/lib/client";
import { useBalances, useFaucet } from "@/lib/hooks";
import { explain } from "@/lib/errors";
import { countdown, money } from "@/lib/format";

function ThemeToggle() {
  const [light, setLight] = useState(false);
  useEffect(() => { setLight(document.documentElement.dataset.theme === "light"); }, []);
  const flip = () => { const next = light ? "dark" : "light"; document.documentElement.dataset.theme = next; try { localStorage.setItem("wl-theme", next); } catch {} setLight(!light); };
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
  const bal = useBalances(wallet.publicKey); const faucet = useFaucet(wallet.publicKey); const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false);
  if (!wallet.publicKey) return null;
  const claim = async () => {
    setBusy(true);
    try { const sig = await getTestUsdc(connection, wallet as any); toast({ text: "1,000 test USDC added", href: explorer(sig), action: "View" }); setOpen(false); bal.refresh(); faucet.refresh(); }
    catch (e) { const x = explain(e); toast({ text: `${x.title}. ${x.message}` }); }
    finally { setBusy(false); }
  };
  return (
    <div className="relative">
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

function Nav() {
  const path = usePathname();
  const tab = (href: string, label: string, on: boolean) => (
    <Link href={href} aria-current={on ? "page" : undefined} className={`px-3 sm:px-4 py-2 rounded-xl text-[15px] font-semibold transition-colors ${on ? "bg-paper text-ink" : "text-slate hover:text-ink"}`}>{label}</Link>
  );
  return <nav className="flex gap-1 flex-1 justify-center">{tab("/", "Markets", path === "/" || path.startsWith("/trade"))}{tab("/positions", "Positions", path.startsWith("/positions"))}</nav>;
}

export default function Shell({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <header className="flex items-center gap-2 sm:gap-4 px-3 sm:px-10 py-4 sm:py-5">
        <Link href="/" className="flex items-center gap-2.5 font-extrabold text-[22px] tracking-tight sm:w-[190px]" aria-label="Wickless home">
          <img src="/mark-dark.svg" alt="" className="h-7 dark-only" /><img src="/mark.svg" alt="" className="h-7 light-only" /><span className="hidden sm:inline">wickless</span>
        </Link>
        <Suspense fallback={<nav className="flex-1" />}><Nav /></Suspense>
        <div className="flex items-center gap-2"><Balance /><WalletMultiButton /><ThemeToggle /></div>
      </header>
      <main className="flex-1 px-4 sm:px-8 pb-16">{children}</main>
      <footer className="px-4 sm:px-10 pb-8 text-center sub">Test USDC on Solana devnet. Unaudited. Nothing here is real money.</footer>
    </ToastProvider>
  );
}
