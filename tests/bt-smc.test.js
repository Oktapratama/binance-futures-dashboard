const test = require("node:test");
const assert = require("node:assert/strict");
const { fvgs, sweeps, bosRetest } = require("../js/bt-smc.js");

const K = (o, h, l, c) => ({ time: 0, open: o, high: h, low: l, close: c });
const ATR1 = (n) => Array(n).fill(1);

test("FVG bullish, entry tengah", () => {
  const bars = [K(9.5, 10, 9, 9.8), K(10, 13.5, 9.8, 13), K(13, 14, 11, 13.5)];
  const s = fvgs(bars, ATR1(3), { minGap: 0.2, entry: "mid", slAtr: 0.1 });
  assert.equal(s.length, 1);
  assert.deepEqual({ ...s[0], note: undefined }, { setup: "FVG", dir: 1, avail: 3, refI: 0, entry: 10.5, sl: 9.9, inv: 10, tp: null, note: undefined });
});
test("FVG bearish entry tepi; gap kecil dilewati", () => {
  const bars = [K(14, 14.5, 13, 13.2), K(13.2, 13.3, 10, 10.2), K(10.2, 12, 9.5, 10)];
  const s = fvgs(bars, ATR1(3), { minGap: 0.2, entry: "edge", slAtr: 0 });
  assert.equal(s[0].dir, -1); assert.equal(s[0].entry, 12); assert.equal(s[0].sl, 13);
  assert.equal(fvgs(bars, ATR1(3), { minGap: 1.5, entry: "edge", slAtr: 0 }).length, 0);
});
test("sweep EQH -> short di close candle sweep", () => {
  const bars = Array.from({ length: 14 }, () => K(99, 99.5, 98.5, 99));
  bars[12] = K(99.2, 101, 99, 99.5);
  const piv = [{ i: 2, type: "H", price: 100 }, { i: 8, type: "H", price: 100.05 }];
  const s = sweeps(bars, ATR1(14), piv, { pivot: 2, eqTol: 0.1, slAtr: 0.1 });
  assert.equal(s.length, 1);
  assert.equal(s[0].setup, "SWP"); assert.equal(s[0].dir, -1);
  assert.equal(s[0].avail, 13); assert.equal(s[0].entry, 99.5); assert.equal(s[0].sl, 101.1); assert.equal(s[0].inv, 101);
});
test("sweep gugur bila ada close di atas level dulu, dan tidak sebelum pivot terkonfirmasi", () => {
  const base = () => Array.from({ length: 14 }, () => K(99, 99.5, 98.5, 99));
  const piv = [{ i: 2, type: "H", price: 100 }, { i: 8, type: "H", price: 100.05 }];
  const b1 = base(); b1[11] = K(99, 100.6, 99, 100.5); b1[12] = K(99.2, 101, 99, 99.5);
  assert.equal(sweeps(b1, ATR1(14), piv, { pivot: 2, eqTol: 0.1, slAtr: 0 }).length, 0);
  const b2 = base(); b2[10] = K(99.2, 101, 99, 99.5);           // 10 = 8 + pivot -> belum terkonfirmasi
  assert.equal(sweeps(b2, ATR1(14), piv, { pivot: 2, eqTol: 0.1, slAtr: 0 }).length, 0);
  const far = [{ i: 2, type: "H", price: 100 }, { i: 8, type: "H", price: 100.5 }]; // beda lebih dari 0.1 ATR
  assert.equal(sweeps(base(), ATR1(14), far, { pivot: 2, eqTol: 0.1, slAtr: 0 }).length, 0);
});
test("BOS retest: entry di level yang ditembus, SL di ujung leg, filter jenis", () => {
  const bars = Array.from({ length: 25 }, () => K(45, 46, 44, 45));
  bars[10] = K(48, 50, 47, 49); bars[15] = K(42, 43, 40, 41); bars[20] = K(49, 52, 48, 51);
  const ev = [{ i: 20, dir: 1, kind: "BOS", swingI: 10 }];
  const s = bosRetest(bars, ATR1(25), ev, { pivot: 3, kinds: "all", slAtr: 0.1 });
  assert.deepEqual([s[0].setup, s[0].dir, s[0].avail, s[0].entry, s[0].sl, s[0].inv, s[0].note], ["BOS", 1, 21, 50, 39.9, 40, "Retest BOS"]);
  assert.equal(bosRetest(bars, ATR1(25), ev, { pivot: 3, kinds: "choch", slAtr: 0.1 }).length, 0);
  assert.equal(bosRetest(bars, ATR1(25), [{ i: 11, dir: 1, kind: "BOS", swingI: 10 }], { pivot: 3, kinds: "all", slAtr: 0 })[0].avail, 14);
});
test("tiga equal high: satu candle sweep hanya jadi satu setup", () => {
  // pivot H di 1, 3, 5 (10, 10.05, 10.02); candle 8 wick 10.4 close 9.7 menyapu semua pasangan
  const bars = [];
  for (let i = 0; i < 10; i++) bars.push(K(9.5, 9.8, 9.2, 9.6));
  bars[1] = K(9.5, 10, 9.2, 9.6); bars[3] = K(9.5, 10.05, 9.2, 9.6); bars[5] = K(9.5, 10.02, 9.2, 9.6);
  bars[8] = K(9.6, 10.4, 9.4, 9.7);
  const piv = [{ i: 1, type: "H", price: 10 }, { i: 3, type: "H", price: 10.05 }, { i: 5, type: "H", price: 10.02 }];
  const s = sweeps(bars, ATR1(10), piv, { pivot: 2, eqTol: 0.1, slAtr: 0 });
  assert.equal(s.length, 1);
  assert.equal(s[0].avail, 9);
});
