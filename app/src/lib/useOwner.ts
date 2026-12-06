"use client";
// Whose positions to show: the connected wallet, or any address given as ?as=... (positions are public on chain, so anyone can be looked at without connecting).
import { useEffect, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";

export function useOwner(): { owner: string | null; viewing: boolean } {
  const wallet = useWallet(); const [as, setAs] = useState<string | null>(null);
  useEffect(() => { try { setAs(new URLSearchParams(window.location.search).get("as")); } catch { setAs(null); } }, []);
  const connected = wallet.publicKey?.toBase58() ?? null;
  return { owner: connected ?? as, viewing: !connected && !!as };
}
