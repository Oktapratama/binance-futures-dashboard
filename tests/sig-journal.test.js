const test = require("node:test");
const assert = require("node:assert/strict");
const J = require("../js/sig-journal.js");

// LONG di 100, SL 95 (risiko 5) -> TP1 (2R) = 110
const it0 = { id: "x", sym: "BTCUSDT", itv: "4h", key: "ST", params: {}, dir: 1, entry: 100, sl: 95, entryTime: 1000, status: "open" };
const bar = (time, open, high, low, close) => ({ time, open, high, low, close });
const near = (a, b) => Math.abs(a - b) < 1e-9;

test("tp1Price: 2R dari entry", () => {
  assert.equal(J.tp1Price(it0), 110);
  assert.equal(J.tp1Price({ ...it0, dir: -1, sl: 105 }), 90);
});

test("TP1 kena -> 50% dikunci, SL sisa ke entry, sisa ditutup saat tren berubah", () => {
  const bars = [bar(1000, 100, 104, 99, 103), bar(2000, 103, 111, 102, 109), bar(3000, 109, 120, 108, 118), bar(4000, 118, 119, 115, 116)];
  const open = J.evaluate(it0, bars.slice(0, 3), null);
  assert.equal(open.status, "open"); assert.deepEqual(open.tp1, { time: 2000, price: 110 });
  const c = J.evaluate(it0, bars, { exitTime: 4000, exit: 118, res: "EXIT" });
  assert.equal(c.status, "closed"); assert.equal(c.res, "EXIT"); assert.equal(J.outcome(c), "win");
  assert.ok(near(c.pct, 0.5 * 10 + 0.5 * 18));
  const fee = 0.5 * (0.0004 * 210) / 5 + 0.5 * (0.0004 * 218) / 5;
  assert.ok(near(c.r, 0.5 * 2 + 0.5 * 3.6 - fee));
});

test("setelah TP1, harga balik ke entry -> impas (BE), tetap profit +1R kotor", () => {
  const bars = [bar(1000, 100, 104, 99, 103), bar(2000, 103, 111, 102, 109), bar(3000, 109, 109, 99, 100)];
  const c = J.evaluate(it0, bars, null);
  assert.equal(c.res, "BE"); assert.equal(c.exit, 100); assert.ok(near(c.pct, 5));
  assert.equal(J.outcome(c), "win");
});

test("kena SL sebelum TP1 -> rugi penuh ~ -1R, label sl", () => {
  const bars = [bar(1000, 100, 104, 99, 103), bar(2000, 103, 104, 94, 95)];
  const c = J.evaluate(it0, bars, null);
  assert.equal(c.res, "SL"); assert.equal(c.exit, 95); assert.equal(J.outcome(c), "sl");
  assert.ok(c.r < -1 && c.r > -1.02);
});

test("SHORT gap melewati SL -> keluar di open (lebih buruk)", () => {
  const s = { ...it0, dir: -1, sl: 105 };
  const c = J.evaluate(s, [bar(1000, 100, 101, 99, 100), bar(2000, 107, 108, 106, 107)], null);
  assert.equal(c.exit, 107); assert.ok(near(c.pct, -7));
});

test("equity: modal berjalan majemuk, kena SL mengurangi modal", () => {
  const win = { ...it0, id: "a", status: "closed", r: 2, exitTime: 10 }, loss = { ...it0, id: "b", status: "closed", r: -1, exitTime: 20 };
  const e = J.equity([loss, win, it0], 1000, 1);
  assert.ok(near(e.by.a.after, 1020)); assert.ok(near(e.by.b.pnl, -10.2)); assert.ok(near(e.final, 1009.8));
});

test("summary & afterApply", () => {
  const a = { ...it0, id: "a", status: "closed", pct: 5, res: "BE", tp1: { time: 1, price: 110 } }, b = { ...it0, id: "b", status: "closed", pct: -5, res: "SL" };
  const s = J.summary([a, b, it0]);
  assert.equal(s.n, 2); assert.equal(s.wins, 1); assert.equal(s.wr, 50); assert.equal(s.sl, 1); assert.equal(s.tp1, 1); assert.equal(s.open, 1);
  assert.equal(J.afterApply(1_796_000_000, 1_796_000_000_000), true);
  assert.equal(J.afterApply(1_795_999_999, 1_796_000_000_000), false);
  assert.equal(J.afterApply(1_796_000_000, 0), false);
});

test("byStrategy: WR & total R per strategi + TF", () => {
  const mk = (o) => ({ ...it0, ...o });
  const g = J.byStrategy([
    mk({ id: "1", key: "DON", itv: "1d", status: "closed", pct: 4, r: 1.5, res: "EXIT" }),
    mk({ id: "2", key: "DON", itv: "1d", status: "closed", pct: -2, r: -1, res: "SL" }),
    mk({ id: "3", key: "DON", itv: "1d", status: "open" }),
    mk({ id: "4", key: "ST", itv: "4h", status: "lost" }),
    mk({ id: "5", key: "ST", itv: "4h", status: "open" }),
  ]);
  assert.equal(g.length, 2);
  assert.equal(g[0].k, "DON|1d"); assert.equal(g[0].n, 2); assert.equal(g[0].wr, 50); assert.ok(near(g[0].sumR, 0.5)); assert.equal(g[0].open, 1); assert.equal(g[0].sl, 1);
  assert.equal(g[1].k, "ST|4h"); assert.equal(g[1].n, 0); assert.equal(g[1].wr, null); assert.equal(g[1].open, 1);
});

test("admit & applyPlan: batas opsional (1 per pair, maks 6), default tanpa batas", () => {
  const P = { pairMax: 1, openMax: 6 };
  // default (pilihan user): tanpa batas
  assert.equal(J.applyPlan([{ ...it0, id: "p", sym: "X", entryTime: 1, status: "open" }, { ...it0, id: "q", sym: "X", entryTime: 1, status: "open" }]).filter((x) => x.skip).length, 0);
  const mk = (id, sym, et, o = {}) => ({ ...it0, id, sym, entryTime: et, status: "open", ...o });
  const a = mk("a", "POWERUSDT", 100), b = mk("b", "POWERUSDT", 100);
  assert.match(J.admit([a], b, P), /POWERUSDT sudah ada posisi/);
  // posisi lama sudah tutup sebelum entry baru -> boleh
  assert.equal(J.admit([mk("c", "POWERUSDT", 50, { status: "closed", exitTime: 90 })], b, P), null);
  // tutup tepat di waktu entry -> boleh
  assert.equal(J.admit([mk("c", "POWERUSDT", 50, { status: "closed", exitTime: 100 })], b, P), null);
  const six = Array.from({ length: 6 }, (_, i) => mk("s" + i, "P" + i, 10));
  assert.match(J.admit(six, mk("n", "NEWUSDT", 20), P), /maks 6/);
  assert.equal(J.admit(six.slice(0, 5), mk("n", "NEWUSDT", 20), P), null);
  // yang dilewati tidak dihitung
  assert.equal(J.admit([mk("x", "POWERUSDT", 10, { skip: "x" })], b, P), null);
  const out = J.applyPlan([b, a, mk("d", "BTCUSDT", 120)], P);
  assert.equal(out.filter((x) => x.skip).length, 1);
  assert.equal(out.find((x) => x.skip).id, "b"); // urutan id saat waktu sama
  assert.equal(J.outcome(out.find((x) => x.skip)), "skip");
  assert.equal(J.byStrategy(out).reduce((n, g) => n + g.open, 0), 2);
  // catatan susulan yang masuk lebih awal menggeser penandaan (berurutan waktu entry)
  const late = mk("e", "BTCUSDT", 90), re = J.applyPlan([...out, late], P);
  assert.equal(re.find((x) => x.id === "e").skip, undefined);
  assert.match(re.find((x) => x.id === "d").skip, /BTCUSDT sudah ada posisi/);
});
