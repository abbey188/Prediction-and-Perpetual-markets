// Risk is colour only, green to amber to rose, from the model's chance that a position ends in profit (the design's heat scale):
// a likely win is green, about even is amber, a long shot is rose. The same colour marks the handle, the floor line, the level's bars and the axis flag.
const G = [25, 169, 116], A = [242, 169, 0], R = [229, 72, 107];
const mix = (p: number[], q: number[], u: number) => p.map((v, i) => Math.round(v + (q[i] - v) * u));
/** The colour for a chance of profit (0 to 1). */
export function heat(chance: number): string {
  const t = Math.min(1, Math.max(0, (0.62 - chance) / 0.4)); const c = t < 0.5 ? mix(G, A, t * 2) : mix(A, R, (t - 0.5) * 2);
  return "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
}
/** How many of five bars to fill: more bars for a longer shot. */
export const riskBars = (chance: number): number => Math.max(1, Math.min(5, Math.round((1 - chance) * 5.4)));
