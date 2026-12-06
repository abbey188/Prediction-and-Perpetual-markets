import type { TokenInfo } from "@/lib/hooks";

/** A token's real logo; a pair is two logos overlapping side by side. Falls back to its first letter while a logo is missing. */
function Dot({ t, size }: { t: Pick<TokenInfo, "symbol" | "image">; size: number }) {
  return t.image
    ? <img src={t.image} alt="" width={size} height={size} style={{ width: size, height: size }} className="rounded-full flex-none bg-chip" />
    : <span style={{ width: size, height: size, fontSize: size * 0.42 }} className="rounded-full flex-none bg-chip text-ink font-extrabold flex items-center justify-center">{t.symbol[0]}</span>;
}
export default function TokenMark({ token, size = 32 }: { token: TokenInfo; size?: number }) {
  if (!token.legs?.length) return <Dot t={token} size={size} />;
  const [a, b] = token.legs; const w = Math.round(size * 1.55);
  return (
    <span className="relative flex-none" style={{ width: w, height: size }} aria-hidden>
      <span className="absolute left-0 top-0 rounded-full" style={{ boxShadow: "0 0 0 2px var(--paper)" }}><Dot t={a} size={size} /></span>
      <span className="absolute top-0 rounded-full" style={{ left: w - size, boxShadow: "0 0 0 2px var(--paper)" }}><Dot t={b} size={size} /></span>
    </span>
  );
}
