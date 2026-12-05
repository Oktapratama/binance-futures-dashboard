const test = require("node:test");
const assert = require("node:assert/strict");
const { sortTrades } = require("../js/bt-util.js");

const T = (o) => ({ setup: "OB", dir: 1, fi: 0, fill: 100, sl: 95, tp: 110, xi: 5, exit: 110, res: "TP", r: 1.9, note: "", ...o });
test("sort by r turun, input tidak berubah", () => {
  const a = [T({ fi: 1, r: 1 }), T({ fi: 2, r: -1 }), T({ fi: 3, r: 2 })];
  assert.deepEqual(sortTrades(a, "r", -1).map((t) => t.r), [2, 1, -1]);
  assert.deepEqual(a.map((t) => t.fi), [1, 2, 3]);
});
test("exit: trade terbuka paling akhir saat naik", () => {
  const a = [T({ fi: 1, xi: -1, res: "OPEN" }), T({ fi: 2, xi: 9 })];
  assert.deepEqual(sortTrades(a, "exit", 1).map((t) => t.fi), [2, 1]);
  assert.deepEqual(sortTrades(a, "exit", -1).map((t) => t.fi), [1, 2]);
});
test("seri diurutkan stabil by fi", () => {
  const a = [T({ fi: 5, setup: "QM" }), T({ fi: 2, setup: "QM" })];
  assert.deepEqual(sortTrades(a, "setup", 1).map((t) => t.fi), [2, 5]);
});
