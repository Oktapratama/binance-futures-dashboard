const test = require("node:test");
const assert = require("node:assert/strict");
const { equityCurve, yearly } = require("../js/bt-money.js");

const bars = Array.from({ length: 10 }, (_, i) => ({ time: Date.UTC(2021, 0, 1 + i) / 1000, open: 100, high: 100, low: 100, close: 100 }));
const T = (o) => ({ fi: 1, fill: 100, dir: 1, sl: 98, xi: 3, exit: 104, res: "TP", ...o });

test("satu trade long 100/98/104, risiko 1% → ≈ 1019,388", () => {
  const c = equityCurve([T()], bars);
  assert.ok(Math.abs(c.final - 1019.388) < 0.01, String(c.final));
  assert.ok(Math.abs(c.growthPct - 1.9388) < 0.001);
});
test("gap melewati SL: rugi ≈ −2,5R", () => {
  const c = equityCurve([T({ xi: 2, exit: 95, res: "SL" })], bars);
  assert.ok(c.trades[0].rMoney < -2.4 && c.trades[0].rMoney > -2.6);
});
test("leverage dibatasi 5× ekuitas", () => {
  const c = equityCurve([T({ sl: 99.9, xi: 2, exit: 100 })], bars);
  assert.ok(Math.abs(c.trades[0].pnl) <= 5000 * 0.0012 + 1e-9);
});
test("trade terbuka tidak dihitung", () => {
  const c = equityCurve([T({ xi: -1, res: "OPEN" })], bars);
  assert.equal(c.trades.length, 0); assert.equal(c.final, 1000);
});
test("tahun tanpa trade → wr null; return tahun = return total", () => {
  const b2 = [...bars, { time: Date.UTC(2022, 5, 1) / 1000, open: 100, high: 100, low: 100, close: 100 }];
  const c = equityCurve([T()], b2), y = yearly(c, b2);
  assert.equal(y.find((r) => r.year === 2022).wr, null);
  assert.ok(Math.abs(y.find((r) => r.year === 2021).retPct - c.growthPct) < 1e-9);
});
test("drawdown & kalah beruntun", () => {
  const c = equityCurve([T({ fi: 1, xi: 2, exit: 98 }), T({ fi: 3, xi: 4, exit: 98 }), T({ fi: 5, xi: 6, exit: 104 })], bars);
  assert.equal(c.maxStreak, 2); assert.ok(c.maxDDPct > 2 && c.maxDDPct < 2.5);
});
test("posisi tumpang tindih: kurva tetap urut waktu exit", () => {
  const c = equityCurve([T({ fi: 1, xi: 6, exit: 104 }), T({ fi: 2, xi: 3, exit: 98 })], bars);
  const times = c.points.map((p) => p.time);
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
  assert.ok(Math.abs(c.points[c.points.length - 1].value - c.final) < 1e-9);
});
test("buy & hold: 100 → 150, fee 0,04%; DD dari 200 ke 100 = 50%", () => {
  const bh = require("../js/bt-money.js").buyHold;
  const b = [{ time: 1, open: 100, close: 100 }, { time: 2, open: 100, close: 150 }];
  assert.ok(Math.abs(bh(b, 1000, 0.0004).final - 1499.4) < 1e-9);
  const b2 = [{ time: 1, open: 100, close: 200 }, { time: 2, open: 200, close: 100 }];
  assert.ok(Math.abs(bh(b2, 1000, 0).maxDDPct - 50) < 1e-9);
});
