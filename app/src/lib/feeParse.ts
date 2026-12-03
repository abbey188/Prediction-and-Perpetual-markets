// Pure parsing for the priority-fee answers, kept free of imports so it can be tested without the server.
/** Helius getPriorityFeeEstimate: {"result": {"priorityFeeEstimate": micro-lamports per compute unit}}. Null for anything else (an error, the wrong shape). */
export function parseHelius(text: string): number | null {
  try { const v = JSON.parse(text).result?.priorityFeeEstimate; return typeof v === "number" && v >= 0 ? Math.round(v) : null; } catch { return null; }
}
/** Standard getRecentPrioritizationFees: the median of the non-zero fees, 0 when none, null when the answer is not parseable. */
export function medianNonZero(text: string): number | null {
  try { const rows: { prioritizationFee: number }[] = JSON.parse(text).result ?? []; const v = rows.map((r) => r.prioritizationFee).filter((x) => x > 0).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : 0; } catch { return null; }
}
