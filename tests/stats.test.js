const test = require("node:test");
const assert = require("node:assert/strict");
const B = require("./helpers/load");
const { makeBars, SETTINGS } = require("./helpers/bars");

const bar = (o, h, l, c, time = 0) => ({ time, open: o, high: h, low: l, close: c, vol: 1 });
// candle entry (close 100) + candle-candle berikutnya
const series = (...next) => [bar(100, 100, 100, 100), ...next];
const flat = (k) => Array.from({ length: k }, () => bar(100, 109, 96, 100));

test("simulate Long: TP lebih dulu = win (+2R)", () => {
  assert.deepEqual(B.backtest.simulate(series(bar(100, 111, 99, 110)), 0, 1, 95, 5), { res: "win", r: 2 });
});
test("simulate Long: SL lebih dulu = loss (−1R)", () => {
  assert.deepEqual(B.backtest.simulate(series(bar(100, 104, 94, 95)), 0, 1, 95, 5), { res: "loss", r: -1 });
});
test("simulate: TP dan SL di candle yang sama = loss", () => {
  assert.equal(B.backtest.simulate(series(bar(100, 111, 94, 100)), 0, 1, 95, 5).res, "loss");
});
test("simulate: 50 candle tanpa TP/SL = expired", () => {
  assert.deepEqual(B.backtest.simulate(series(...flat(50)), 0, 1, 95, 5), { res: "expired", r: 0 });
});
test("simulate: data habis sebelum 50 candle tanpa TP/SL = open", () => {
  assert.equal(B.backtest.simulate(series(...flat(10)), 0, 1, 95, 5).res, "open");
});
test("simulate: SL di sisi yang salah dari entry = skip", () => {
  assert.equal(B.backtest.simulate(series(bar(100, 111, 99, 110)), 0, 1, 100, 5).res, "skip");
  assert.equal(B.backtest.simulate(series(bar(100, 111, 99, 110)), 0, -1, 99, 5).res, "skip");
});
test("simulate: jarak SL > 3 x ATR = skip", () => {
  assert.equal(B.backtest.simulate(series(bar(100, 140, 99, 130)), 0, 1, 84, 5).res, "skip"); // jarak 16 > 15
  assert.equal(B.backtest.simulate(series(bar(100, 131, 99, 130)), 0, 1, 85, 5).res, "win"); // jarak 15 = 3 x ATR
});
test("simulate Short dicerminkan: entry 100, SL 105, low 89 = win", () => {
  assert.deepEqual(B.backtest.simulate(series(bar(100, 101, 89, 90)), 0, -1, 105, 5), { res: "win", r: 2 });
});

const sig = (t, cond, dir, sl) => ({ t, cond, dir, sl, zone: `${cond}:${t}` });
test("combos: qm Long t=10 + gp Long t=12, jendela 3 = satu qm+gp di t=12 dengan SL terjauh", () => {
  const out = B.backtest.combos([sig(10, "qm", 1, 95), sig(12, "gp", 1, 93)], 3);
  assert.deepEqual(out, [{ t: 12, cond: "qm+gp", dir: 1, sl: 93, zone: "combo:12" }]);
});
test("combos: jendela 1 = harus di candle yang sama", () => {
  assert.deepEqual(B.backtest.combos([sig(10, "qm", 1, 95), sig(12, "gp", 1, 93)], 1), []);
  assert.equal(B.backtest.combos([sig(12, "qm", 1, 95), sig(12, "gp", 1, 93)], 1).length, 1);
});
test("combos: arah berbeda tidak digabung", () => {
  assert.deepEqual(B.backtest.combos([sig(10, "qm", 1, 95), sig(12, "gp", -1, 105)], 3), []);
});
test("combos: Short memakai SL tertinggi", () => {
  const out = B.backtest.combos([sig(10, "ob", -1, 104), sig(11, "gp", -1, 107)], 3);
  assert.deepEqual(out.map((x) => [x.cond, x.sl]), [["ob+gp", 107]]);
});
test("combos: qm+ob+gp butuh ketiganya di dalam jendela", () => {
  const two = B.backtest.combos([sig(10, "qm", 1, 95), sig(11, "ob", 1, 96)], 5).map((x) => x.cond);
  assert.deepEqual(two, ["qm+ob"]);
  const three = B.backtest.combos([sig(10, "qm", 1, 95), sig(11, "ob", 1, 96), sig(12, "gp", 1, 94)], 5).map((x) => x.cond).sort();
  assert.deepEqual(three, ["ob+gp", "qm+gp", "qm+ob", "qm+ob+gp"]);
});

test("htfLookup: hanya candle TF atas yang sudah close", () => {
  const htf = [0, 3600, 7200].map((time) => bar(1, 1, 1, 1, time));
  const at = B.backtest.htfLookup(htf, ["Bullish", "Bearish", "Netral"], 3600);
  assert.equal(at(3599), null);
  assert.equal(at(3600), "Bullish");
  assert.equal(at(7300), "Bearish");
  assert.equal(at(99999), "Netral");
});

test("closedBars: candle yang belum close dibuang", () => {
  const bars = [0, 900, 1800].map((time) => bar(1, 1, 1, 1, time));
  assert.deepEqual(B.backtest.closedBars(bars, 900, 2000).map((b) => b.time), [0, 900]);
  assert.deepEqual(B.backtest.closedBars(bars, 900, 2700).map((b) => b.time), [0, 900, 1800]);
});

test("evaluate: 27 nama kondisi valid, tanpa open, +ema subset kondisi dasarnya", () => {
  const bars = makeBars(1500, 5), rep = B.backtest.replay(bars, SETTINGS);
  const tr = B.backtest.evaluate(bars, rep, { window: 3, tfSec: 900, htfLabelAt: () => "Bullish" });
  const names = new Set(B.backtest.ALL_CONDITIONS);
  assert.equal(names.size, 27);
  for (const x of tr) { assert.ok(names.has(x.cond), x.cond); assert.notEqual(x.res, "open"); }
  const key = (x) => `${x.cond.replace(/\+(ema|htf)$/, "")}|${x.dir}|${x.t}`;
  const base = new Set(tr.filter((x) => !/\+(ema|htf)$/.test(x.cond)).map(key));
  for (const x of tr.filter((y) => /\+(ema|htf)$/.test(y.cond))) assert.ok(base.has(key(x)), x.cond);
  assert.ok(tr.some((x) => x.cond.endsWith("+htf")));
  assert.ok(tr.every((x) => !x.cond.endsWith("+htf") || x.dir === 1)); // TF atas selalu Bullish -> hanya Long
});
test("evaluate: tanpa htfLabelAt tidak ada kondisi +htf", () => {
  const bars = makeBars(1500, 5), rep = B.backtest.replay(bars, SETTINGS);
  assert.ok(B.backtest.evaluate(bars, rep, { window: 3, tfSec: 900 }).every((x) => !x.cond.endsWith("+htf")));
});
test("evaluate: filter +ema Long hanya bila close > EMA200", () => {
  const bars = makeBars(1500, 5), rep = B.backtest.replay(bars, SETTINGS);
  for (const x of B.backtest.evaluate(bars, rep, { window: 3, tfSec: 900 }).filter((y) => y.cond.endsWith("+ema"))) {
    assert.ok(x.dir === 1 ? bars[x.t].close > rep.ema200[x.t] : bars[x.t].close < rep.ema200[x.t]);
  }
});

test("aggregate: 3 win, 1 loss, 1 expired, 1 skip", () => {
  const T = (res, r) => ({ cond: "qm", dir: 1, t: 0, res, r });
  const rows = B.backtest.aggregate([T("win", 2), T("win", 2), T("win", 2), T("loss", -1), T("expired", 0), T("skip", 0)]);
  assert.deepEqual(rows, [{ cond: "qm", dir: 1, n: 6, win: 3, loss: 1, expired: 1, skip: 1, winrate: 75, avgR: 1.25, pf: 6 }]);
});
test("aggregate: tanpa loss = pf Infinity; tanpa win+loss = null", () => {
  const rows = B.backtest.aggregate([
    { cond: "ob", dir: -1, t: 0, res: "win", r: 2 }, { cond: "ob", dir: -1, t: 1, res: "win", r: 2 },
    { cond: "gp", dir: 1, t: 0, res: "expired", r: 0 },
  ]);
  const ob = rows.find((x) => x.cond === "ob"), gp = rows.find((x) => x.cond === "gp");
  assert.equal(ob.pf, Infinity);
  assert.equal(ob.winrate, 100);
  assert.deepEqual([gp.winrate, gp.avgR, gp.pf], [null, null, null]);
});

test("mergeRows: menjumlahkan baris dari beberapa pair lalu menghitung ulang winrate", () => {
  const T = (cond, res) => ({ cond, dir: 1, t: 0, res, r: res === "win" ? 2 : res === "loss" ? -1 : 0 });
  const a = B.backtest.aggregate([T("qm", "win"), T("qm", "loss")]);
  const b = B.backtest.aggregate([T("qm", "win"), T("qm", "win"), T("ob", "skip")]);
  const m = B.backtest.mergeRows([a, b]);
  assert.deepEqual(m.find((x) => x.cond === "qm"), { cond: "qm", dir: 1, n: 4, win: 3, loss: 1, expired: 0, skip: 0, winrate: 75, avgR: 1.25, pf: 6 });
  assert.equal(m.find((x) => x.cond === "ob").skip, 1);
});
