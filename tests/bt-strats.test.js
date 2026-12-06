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
