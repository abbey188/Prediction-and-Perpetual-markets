// The chart's scale arithmetic, kept apart from the drawing so it can be tested.
// Time: a window over the history samples, anchored at "now" and panned back by a number of samples.
// Price: the market's grid, widened to hold every visible price and the live price, then zoomed and shifted.

/** The slice of an n-sample history that is on screen: `zoom` shows n/zoom samples, `pan` slides the window back from now (clamped). */
export function viewWindow(n: number, zoom: number, pan: number): { start: number; end: number; width: number; maxPan: number } {
  const width = Math.max(2, Math.floor(n / Math.max(1, zoom)));
  const maxPan = Math.max(0, n - width);
  const end = n - Math.min(Math.max(0, pan), maxPan);
  return { start: Math.max(0, end - width), end, width, maxPan };
}

export interface Extent { lo: number; hi: number }

/** The price range the axis must contain: the grid, any visible price outside it (with 4% padding on the side that grew), and the live price. */
export function priceExtent(gridLo: number, gridHi: number, visibleLo: number, visibleHi: number, spot: number): Extent {
  let lo = gridLo, hi = gridHi;
  if (Number.isFinite(visibleLo)) lo = Math.min(lo, visibleLo);
  if (Number.isFinite(visibleHi)) hi = Math.max(hi, visibleHi);
  if (spot > 0) { lo = Math.min(lo, spot); hi = Math.max(hi, spot); }
  const pad = (hi - lo) * 0.04;
  return { lo: lo < gridLo ? lo - pad : lo, hi: hi > gridHi ? hi + pad : hi };
}

/** The visible price window: the extent divided by the zoom, centred on the extent's middle plus a shift. */
export function priceDomain(ext: Extent, zoom: number, shift: number): { lo: number; hi: number; span: number; mid: number } {
  const span = (ext.hi - ext.lo) / Math.max(1, zoom) || 1;
  const mid = (ext.hi + ext.lo) / 2 + shift;
  return { lo: mid - span / 2, hi: mid + span / 2, span, mid };
}

/** The grid node (0 to nodes-1) nearest a price. */
export function nodeForPrice(price: number, gridLo: number, gridHi: number, nodes: number): number {
  const span = gridHi - gridLo || 1;
  return Math.max(0, Math.min(nodes - 1, Math.round(((price - gridLo) / span) * (nodes - 1))));
}

/** Zoom and shift that frame a price range with some air around it (used to bring a flat line up to a readable size). */
export function frameRange(ext: Extent, lo: number, hi: number, maxZoom = 24): { zoom: number; shift: number } {
  if (!(hi > lo)) return { zoom: 1, shift: 0 };
  const pad = (hi - lo) * 0.18, a = lo - pad, b = hi + pad;
  return { zoom: Math.max(1, Math.min(maxZoom, (ext.hi - ext.lo) / (b - a))), shift: (a + b) / 2 - (ext.hi + ext.lo) / 2 };
}
