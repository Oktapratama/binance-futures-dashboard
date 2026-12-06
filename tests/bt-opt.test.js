const test = require("node:test");
const assert = require("node:assert/strict");
const O = require("../js/bt-opt.js");

test("grid: produk kartesius", () => {
  const g = O.grid([{ path: "rr", values: [1, 2] }, { path: "bos.pivot", values: [5, 8] }]);
  assert.equal(g.length, 4);
  assert.deepEqual(g[3], { rr: 2, "bos.pivot": 8 });
  assert.deepEqual(O.grid([]), [{}]);
});
test("apply: path bertitik, cfg asli tidak berubah", () => {
  const cfg = { rr: 2, bos: { pivot: 5, on: true }, ind: { DON: { n: 55 } } };
  const c = O.apply(cfg, { rr: 3, "bos.pivot": 8, "ind.DON.n": 20 });
  assert.equal(c.rr, 3); assert.equal(c.bos.pivot, 8); assert.equal(c.bos.on, true); assert.equal(c.ind.DON.n, 20);
  assert.equal(cfg.bos.pivot, 5);
});
test("parseValues", () => {
  assert.deepEqual(O.parseValues("3, 5,8"), [3, 5, 8]);
  assert.deepEqual(O.parseValues(" "), []);
  assert.deepEqual(O.parseValues("bos,all"), ["bos", "all"]);
});
test("splitTrades tepat di splitTime", () => {
  const bars = [0, 1, 2, 3].map((i) => ({ time: i * 100 }));
  const tr = [{ fi: 1 }, { fi: 2 }, { fi: 3 }];
  const s = O.splitTrades(tr, bars, 200);
  assert.deepEqual(s.is.map((t) => t.fi), [1]); assert.deepEqual(s.os.map((t) => t.fi), [2, 3]);
});
test("summary: total, winrate, streak, dd", () => {
  const T = (xi, r) => ({ xi, r, res: r > 0 ? "TP" : "SL" });
  const s = O.summary([T(1, 2), T(2, -1), T(3, -1), T(4, 1), { xi: -1, r: 5, res: "OPEN" }]);
  assert.equal(s.n, 4); assert.equal(s.total, 1); assert.equal(s.wr, 50); assert.equal(s.streak, 2); assert.equal(s.dd, 2); assert.equal(s.pf, 1.5);
});
test("rank streak: terkecil dulu, buang yang kurang trade", () => {
  const R = (n, streak, total) => ({ is: { n, streak, total }, os: {} });
  const out = O.rank([R(40, 9, 5), R(10, 1, 9), R(35, 4, 1), R(50, 4, 3)], "streak", 30);
  assert.deepEqual(out.map((r) => [r.is.n, r.is.streak]), [[50, 4], [35, 4], [40, 9]]);
  assert.deepEqual(O.rank([R(40, 9, 5), R(50, 4, 3)], "total", 0).map((r) => r.is.total), [5, 3]);
});
test("grid saran: Donchian 16, EMA hanya cepat < lambat", () => {
  assert.equal(O.grid(O.SUGGEST.DON).length, 16);
  const e = O.grid(O.SUGGEST.EMAX).filter(O.valid);
  assert.ok(e.every((c) => c["ind.EMAX.f"] < c["ind.EMAX.s"]));
  assert.equal(e.length, 20);
});
