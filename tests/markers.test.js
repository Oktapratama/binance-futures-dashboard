const test = require("node:test");
const assert = require("node:assert/strict");
const M = require("../js/markers.js");

test("merge: dua owner digabung urut waktu", () => {
  const out = M.merge({
    whale: [{ time: 30, position: "aboveBar" }, { time: 10, position: "belowBar" }],
    signal: [{ time: 20, position: "belowBar" }, { time: 10, position: "aboveBar" }],
  });
  assert.deepEqual(out.map((m) => m.time + m.position), ["10aboveBar", "10belowBar", "20belowBar", "30aboveBar"]);
});

test("clear satu owner tidak menghapus owner lain", () => {
  M.set("whale", [{ time: 1, position: "belowBar" }]);
  M.set("signal", [{ time: 2, position: "aboveBar" }]);
  M.clear("signal");
  assert.equal(M.get("signal").length, 0);
  assert.deepEqual(M.get("whale"), [{ time: 1, position: "belowBar" }]);
});

test("merge: owner kosong / null aman", () => {
  assert.deepEqual(M.merge({ a: null, b: [] }), []);
});
