const test = require("node:test");
const assert = require("node:assert/strict");
const I = require("../js/bt-ind.js");

function rnd(seed) { return () => (seed = (seed * 16807) % 2147483647) / 2147483647; }
function mk(n, seed) { const r = rnd(seed); let p = 100; return Array.from({ length: n }, (_, i) => { const o = p; p = Math.max(1, p * (1 + (r() - 0.5) * 0.06)); const h = Math.max(o, p) * (1 + r() * 0.01), l = Math.min(o, p) * (1 - r() * 0.01); return { time: i * 3600, open: o, high: h, low: l, close: p }; }); }

for (const k of I.KEYS) test(`tanpa lookahead: ${k}`, () => {
  const a = mk(600, 7), b = a.map((x) => ({ ...x }));
  for (let i = 401; i < b.length; i++) { b[i].close *= 1.5; b[i].high *= 1.6; b[i].open *= 1.4; b[i].low *= 0.5; }
  const pick = (bars) => I.positions(bars, k).filter((t) => t.fi <= 400).map((t) => [t.fi, t.dir, t.entry, t.sl]);
  const ta = pick(a);
  assert.ok(ta.length > 0, "harus ada trade");
  assert.deepEqual(ta, pick(b));
});

test("donchian tidak memakai candle i", () => {
  const b = mk(50, 3), d1 = I.ta.donchian(b, 20);
  b[30] = { ...b[30], high: 1e9, low: 1e-9 };
  const d2 = I.ta.donchian(b, 20);
  assert.equal(d1.hi[30], d2.hi[30]); assert.equal(d1.lo[30], d2.lo[30]);
});

test("gap melewati SL keluar di open", () => {
  const bars = mk(400, 11), ps = I.positions(bars, "EMAX");
  const t = ps.find((x) => x.res === "SL");
  assert.ok(t, "ada trade SL");
  const b = bars[t.xi], exp = t.dir === 1 ? Math.min(b.open, t.sl) : Math.max(b.open, t.sl);
  assert.equal(t.exit, exp);
});

test("bentuk trade dashboard + fee + filter arah", () => {
  const bars = mk(600, 5), all = I.trades(bars, "DON", null, { fee: 0.04, side: "all" });
  assert.ok(all.length > 0);
  const t = all.find((x) => x.res !== "OPEN");
  const risk = (t.fill - t.sl) * t.dir, gross = ((t.exit - t.fill) * t.dir) / risk;
  assert.ok(Math.abs(t.r - (gross - (0.0004 * (t.fill + t.exit)) / risk)) < 1e-12);
  assert.equal(t.tp, null); assert.equal(t.setup, "DON");
  assert.ok(I.trades(bars, "DON", null, { fee: 0.04, side: "long" }).every((x) => x.dir === 1));
  const open = all.filter((x) => x.res === "OPEN");
  assert.ok(open.every((x) => x.xi === -1));
});

test("parameter mengubah hasil (Donchian 20/10 ≠ 55/20)", () => {
  const bars = mk(800, 9);
  assert.notDeepEqual(I.positions(bars, "DON", { n: 20, x: 10 }).map((t) => t.fi), I.positions(bars, "DON").map((t) => t.fi));
});
