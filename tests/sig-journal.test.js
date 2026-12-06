const test = require("node:test");
const assert = require("node:assert/strict");
const J = require("../js/sig-journal.js");

const it0 = { id: "x", sym: "BTCUSDT", itv: "4h", key: "ST", params: {}, dir: 1, entry: 100, sl: 95, entryTime: 1000, notional: 200, status: "open" };

test("closeWith: profit lewat sinyal keluar -> %, R, $ setelah fee", () => {
  const c = J.closeWith(it0, { exit: 110, exitTime: 2000, res: "EXIT" });
  assert.equal(c.status, "closed"); assert.equal(J.outcome(c), "win");
  assert.ok(Math.abs(c.pct - 10) < 1e-9); assert.ok(Math.abs(c.r - 2) < 1e-9);
  assert.ok(Math.abs(c.usd - (20 - 200 * 0.0004 * 2.1)) < 1e-9);
});

test("closeWith: SHORT kena SL -> rugi, label sl", () => {
  const c = J.closeWith({ ...it0, dir: -1, sl: 105 }, { exit: 105, exitTime: 2000, res: "SL" });
  assert.ok(Math.abs(c.pct + 5) < 1e-9); assert.ok(Math.abs(c.r + 1) < 1e-9);
  assert.equal(J.outcome(c), "sl");
});

test("sync: hanya menutup item pair+TF+strategi+entry yang cocok", () => {
  const other = { ...it0, id: "y", sym: "ETHUSDT" };
  const r = { status: "ok", last: [{ entryTime: 1000, exit: 90, exitTime: 3000, res: "EXIT" }] };
  const out = J.sync([it0, other], "BTCUSDT", "4h", "ST", r);
  assert.equal(out[0].status, "closed"); assert.equal(J.outcome(out[0]), "loss");
  assert.equal(out[1], other);
  const still = J.sync([it0], "BTCUSDT", "4h", "ST", { status: "ok", last: [{ entryTime: 1000, exitTime: null }] });
  assert.equal(still[0].status, "open");
});

test("summary: hanya posisi selesai, WR & total", () => {
  const a = J.closeWith(it0, { exit: 110, exitTime: 2, res: "EXIT" }), b = J.closeWith({ ...it0, id: "b" }, { exit: 95, exitTime: 2, res: "SL" });
  const s = J.summary([a, b, it0]);
  assert.equal(s.n, 2); assert.equal(s.wins, 1); assert.equal(s.wr, 50); assert.equal(s.sl, 1); assert.equal(s.open, 1);
  assert.ok(Math.abs(s.pct - 5) < 1e-9);
});

test("afterApply: hanya entry setelah strategi diterapkan", () => {
  const since = 1_796_000_000_000;
  assert.equal(J.afterApply(1_796_000_000, since), true);
  assert.equal(J.afterApply(1_795_999_999, since), false);
  assert.equal(J.afterApply(1_796_000_000, 0), false);
});
