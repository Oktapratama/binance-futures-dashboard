const test = require("node:test");
const assert = require("node:assert/strict");
const { combineSetups } = require("../js/bt-combo.js");

const S = (setup, dir, avail, entry, sl, extra = {}) => ({ setup, dir, avail, entry, sl, refI: avail - 3, note: setup, tp: null, ...extra });
const ATR = Array(100).fill(1);
const ORD = ["OB", "QM", "FIB", "BOS", "SWP", "FVG"];
const O = { window: 10, tol: 0.5, minN: 2 };

test("OB + QM berkonfluensi", () => {
  const c = combineSetups([S("QM", 1, 14, 100.3, 98.5, { inv: 98.7 }), S("OB", 1, 10, 100, 99)], ATR, O, ORD);
  assert.equal(c.length, 1);
  assert.deepEqual([c[0].setup, c[0].dir, c[0].avail, c[0].sl, c[0].inv, c[0].refI], ["OB+QM", 1, 14, 98.5, 98.7, 7]);
  assert.ok(Math.abs(c[0].entry - 100.15) < 1e-9);
  assert.deepEqual(c[0].members, ["OB", "QM"]);
});
test("tidak berkonfluensi: arah beda, terlalu jauh waktunya, terlalu jauh harganya, jenis sama", () => {
  assert.equal(combineSetups([S("OB", 1, 10, 100, 99), S("QM", -1, 12, 100, 101)], ATR, O, ORD).length, 0);
  assert.equal(combineSetups([S("OB", 1, 10, 100, 99), S("QM", 1, 21, 100, 99)], ATR, O, ORD).length, 0);
  assert.equal(combineSetups([S("OB", 1, 10, 100, 99), S("QM", 1, 12, 100.6, 99)], ATR, O, ORD).length, 0);
  assert.equal(combineSetups([S("OB", 1, 10, 100, 99), S("OB", 1, 12, 100.1, 99)], ATR, O, ORD).length, 0);
});
test("tiga jenis jadi satu kombinasi, tanpa subset", () => {
  const c = combineSetups([S("FVG", -1, 12, 50.2, 51), S("OB", -1, 10, 50, 50.8), S("QM", -1, 11, 50.1, 51.5)], ATR, O, ORD);
  assert.deepEqual(c.map((x) => x.setup), ["OB+QM+FVG"]);
  assert.equal(c[0].sl, 51.5);
});
test("minN 3 membuang pasangan", () => {
  assert.equal(combineSetups([S("OB", 1, 10, 100, 99), S("QM", 1, 12, 100.1, 99)], ATR, { ...O, minN: 3 }, ORD).length, 0);
});
test("per jenis diambil entry terdekat", () => {
  const c = combineSetups([S("OB", 1, 10, 100, 99), S("QM", 1, 11, 100.4, 99), S("QM", 1, 12, 100.1, 98)], ATR, O, ORD);
  assert.equal(c.length, 1); assert.ok(Math.abs(c[0].entry - 100.05) < 1e-9);
});
