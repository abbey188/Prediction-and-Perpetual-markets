import test from "node:test";
import assert from "node:assert/strict";
import { frameRange, nodeForPrice, priceDomain, priceExtent, viewWindow } from "./chartScale";

test("view window: zoom shows a share of the samples, anchored at now", () => {
  assert.deepEqual(viewWindow(100, 1, 0), { start: 0, end: 100, width: 100, maxPan: 0 });
  assert.deepEqual(viewWindow(100, 4, 0), { start: 75, end: 100, width: 25, maxPan: 75 });
});

test("view window: panning slides back and is clamped at both ends", () => {
  assert.equal(viewWindow(100, 4, 10).end, 90);
  assert.equal(viewWindow(100, 4, 1000).start, 0);
  assert.equal(viewWindow(100, 4, -5).end, 100);
  assert.ok(viewWindow(3, 50, 0).width >= 2);
});

test("price extent: the grid is kept, and widened only on the side that a price leaves it", () => {
  assert.deepEqual(priceExtent(50, 70, 55, 65, 60), { lo: 50, hi: 70 });
  const e = priceExtent(50, 70, 48, 65, 60);
  assert.ok(e.lo < 48 && e.hi === 70);
  const f = priceExtent(50, 70, NaN, NaN, 75);
  assert.ok(f.hi > 75 && f.lo === 50);
});

test("price domain: zoom narrows around the middle and the shift moves it", () => {
  const d = priceDomain({ lo: 40, hi: 80 }, 4, 0);
  assert.equal(d.span, 10);
  assert.equal(d.lo, 55);
  assert.equal(d.hi, 65);
  assert.equal(priceDomain({ lo: 40, hi: 80 }, 1, 5).lo, 45);
  assert.equal(priceDomain({ lo: 40, hi: 80 }, 0.2, 0).span, 40);
});

test("node for price: ends and rounding", () => {
  assert.equal(nodeForPrice(50, 50, 70, 65), 0);
  assert.equal(nodeForPrice(70, 50, 70, 65), 64);
  assert.equal(nodeForPrice(60, 50, 70, 65), 32);
  assert.equal(nodeForPrice(1000, 50, 70, 65), 64);
  assert.equal(nodeForPrice(-1000, 50, 70, 65), 0);
});

test("frame range: a flat line in a wide grid is brought up, and the frame contains it", () => {
  const ext = { lo: 40, hi: 90 };
  const { zoom, shift } = frameRange(ext, 60, 62);
  assert.ok(zoom > 4);
  const d = priceDomain(ext, zoom, shift);
  assert.ok(d.lo <= 60 && d.hi >= 62);
  assert.deepEqual(frameRange(ext, 60, 60), { zoom: 1, shift: 0 });
});
