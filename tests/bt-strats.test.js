const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../js/bt-strats.js");

const base = () => ({ itv: "1h", ob: { on: true, pivot: 5 }, qm: { on: true }, fib: { on: true }, bos: { on: false }, swp: { on: false }, fvg: { on: true },
  combo: { mode: "both" }, ind: { DON: { on: true, n: 20, x: 10, sl: 3 }, EMAX: { on: false, f: 20, s: 50, sl: 2 }, ST: { on: false, k: 4, sl: 2 }, ADXT: { on: false, th: 25, sl: 2 }, MACD: { on: false, t: 200, sl: 2 } } });

test("TOP 5: urutan & timeframe", () => {
  assert.deepEqual(S.TOP.map((s) => s.key + "@" + s.itv), ["DON@1d", "EMAX@4h", "ST@4h", "ADXT@1d", "MACD@1d"]);
  assert.ok(S.TOP.every((s) => s.params.sl === 2));
});
test("toCfg: satu strategi menyala, base tidak berubah", () => {
  const b = base(), c = S.toCfg(S.TOP[1], b);
  for (const z of ["ob", "qm", "fib", "bos", "swp", "fvg"]) assert.equal(c[z].on, false);
  assert.deepEqual(Object.keys(c.ind).filter((k) => c.ind[k].on), ["EMAX"]);
  assert.equal(c.itv, "4h"); assert.equal(c.combo.mode, "single");
  assert.equal(b.ob.on, true); assert.equal(b.ind.DON.on, true);
  assert.deepEqual(S.single(c), { key: "EMAX", params: { f: 20, s: 50, sl: 2 }, itv: "4h" });
  assert.equal(S.single(b), null);
});
test("label", () => {
  assert.equal(S.label("EMAX", { f: 9, s: 21 }), "EMA cross 9/21");
  assert.equal(S.label("DON", { n: 55, x: 20 }), "Donchian 55/20");
});

test("compareTop: 5 hasil, TF sendiri, sama dengan hitung terpisah", () => {
  const I = require("../js/bt-ind.js"), M = require("../js/bt-money.js");
  function rnd(seed) { return () => (seed = (seed * 16807) % 2147483647) / 2147483647; }
  function mk(n, seed, sec) { const r = rnd(seed); let p = 100; return Array.from({ length: n }, (_, i) => { const o = p; p = Math.max(1, p * (1 + (r() - 0.5) * 0.06)); return { time: i * sec, open: o, high: Math.max(o, p) * 1.005, low: Math.min(o, p) * 0.995, close: p }; }); }
  const bars = { "1d": mk(900, 3, 86400), "4h": mk(1500, 5, 14400) };
  const res = S.compareTop(bars, { capital: 1000, riskPct: 1, maxLev: 5, fee: 0.04 });
  assert.deepEqual(res.map((r) => r.id + "@" + r.itv), ["DON@1d", "EMAX@4h", "ST@4h", "ADXT@1d", "MACD@1d"]);
  const ema = M.equityCurve(I.trades(bars["4h"], "EMAX", { f: 20, s: 50, sl: 2 }, { fee: 0.04 }), bars["4h"], { capital: 1000, riskPct: 1, maxLev: 5, fee: 0.0004 });
  assert.equal(res[1].final, ema.final);
  assert.equal(res[1].maxStreak, ema.maxStreak);
  assert.ok(res.every((r) => r.points.length <= 151));
});

test("compareTop: data kurang -> few, yang lain tetap dihitung", () => {
  const flat = (n, sec) => Array.from({ length: n }, (_, i) => ({ time: i * sec, open: 1 + (i % 7) / 100, high: 1.1, low: 0.9, close: 1 + (i % 5) / 100 }));
  const res = S.compareTop({ "1d": flat(100, 86400), "4h": flat(600, 14400) }, {});
  assert.deepEqual(res.map((r) => !!r.few), [true, false, false, true, true]);
});
