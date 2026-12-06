const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../js/sig-scan.js");

test("pickPairs: urut volume, Top N / semua / mati", () => {
  const p = [{ symbol: "A", qv: 5 }, { symbol: "B", qv: 50 }, { symbol: "C", qv: 20 }];
  assert.deepEqual(S.pickPairs(p, "all"), ["B", "C", "A"]);
  assert.deepEqual(S.pickPairs(p, 2), ["B", "C"]);
  assert.deepEqual(S.pickPairs(p, 0), []);
});

test("freshEntries: hanya entry dari candle yang baru tutup", () => {
  const r = { status: "ok", closedTime: 100, last: [{ sigTime: 50 }, { sigTime: 100, dir: 1 }] };
  assert.deepEqual(S.freshEntries(r), [{ sigTime: 100, dir: 1 }]);
  assert.deepEqual(S.freshEntries({ status: "few" }), []);
});

test("boundary: pindai baru boleh 20 dtk setelah candle 4h tutup", () => {
  const H4 = 14400e3, t = 10 * H4;
  assert.equal(S.boundary(t + 5e3, 14400, 20e3), 9 * H4);   // baru 5 dtk: masih candle sebelumnya
  assert.equal(S.boundary(t + 25e3, 14400, 20e3), 10 * H4); // lewat 20 dtk: candle baru
});
