const test = require("node:test");
const assert = require("node:assert/strict");
const I = require("../js/bt-ind.js");
const L = require("../js/live-signal.js");

function rnd(seed) { return () => (seed = (seed * 16807) % 2147483647) / 2147483647; }
function mk(n, seed) { const r = rnd(seed); let p = 100; return Array.from({ length: n }, (_, i) => { const o = p; p = Math.max(1, p * (1 + (r() - 0.5) * 0.06)); const h = Math.max(o, p) * (1 + r() * 0.01), l = Math.min(o, p) * (1 - r() * 0.01); return { time: i * 3600, open: o, high: h, low: l, close: p }; }); }

test("kurang dari 250 candle tutup -> few", () => {
  assert.equal(L.state(mk(250, 3), "EMAX").status, "few"); // 249 tutup + 1 berjalan
  assert.equal(L.state(mk(251, 3), "EMAX").status, "ok");
});

for (const k of I.KEYS) test(`posisi terbuka sama dengan mesin Backtest: ${k}`, () => {
  for (const seed of [1, 7, 42, 99]) {
    const bars = mk(700, seed), r = L.state(bars, k);
    const ps = I.positions(bars, k), o = ps.length && ps[ps.length - 1].res === "OPEN" ? ps[ps.length - 1] : null;
    if (!o) { assert.equal(r.pos, null); continue; }
    assert.deepEqual(r.pos, { dir: o.dir, entry: o.entry, sl: o.sl, entryTime: bars[o.fi].time });
  }
});

test("candle terakhir yang belum tutup (high/low/close) tidak mengubah hasil", () => {
  for (const k of I.KEYS) {
    const a = mk(600, 11), b = a.map((x) => ({ ...x })), z = b[b.length - 1];
    z.high *= 1.5; z.low *= 0.5; z.close *= 1.3;
    assert.deepEqual(L.state(a, k), L.state(b, k));
  }
});

test("lastClosed: candle terakhir ikut dihitung, closedTime = waktunya", () => {
  const bars = mk(600, 5), r = L.state(bars, "EMAX", null, { lastClosed: true });
  assert.equal(r.closedTime, bars[bars.length - 1].time);
  assert.equal(L.state(bars, "EMAX").closedTime, bars[bars.length - 2].time);
});

test("ukuran posisi: risiko 1% dari $1.000, SL 2% -> $500, dibatasi leverage", () => {
  assert.equal(Math.round(L.size(100, 98, 1000, 1, 5)), 500);
  assert.equal(L.size(100, 99.9, 1000, 1, 5), 5000);
  assert.equal(L.size(100, 100, 1000, 1, 5), 0);
});

test("normalize: data lama satu strategi -> daftar berisi satu", () => {
  const n = L.normalize({ key: "EMAX", params: { f: 20, s: 50, sl: 2 }, itv: "4h", capital: 500, riskPct: 2, maxLev: 3 });
  assert.deepEqual(n.list, [{ key: "EMAX", params: { f: 20, s: 50, sl: 2 }, itv: "4h", since: 0 }]);
  assert.equal(L.normalize({ list: [{ key: "DON", params: {}, itv: "1d", since: 123 }] }).list[0].since, 123);
  assert.equal(n.capital, 500); assert.equal(n.focus, "EMAX"); assert.equal(n.lines, true);
  assert.equal(L.normalize(null), null);
  assert.equal(L.normalize({ list: [] }), null);
});

test("normalize: maks 5, tanpa duplikat, fokus tidak valid -> strategi pertama", () => {
  const mk = (key) => ({ key, params: {}, itv: "1d" });
  const n = L.normalize({ list: [mk("DON"), mk("DON"), mk("EMAX"), mk("ST"), mk("ADXT"), mk("MACD"), mk("X")], focus: "ZZZ" });
  assert.deepEqual(n.list.map((x) => x.key), ["DON", "EMAX", "ST", "ADXT", "MACD"]);
  assert.equal(n.focus, "DON");
});

test("summary: hitung LONG / SHORT / netral", () => {
  assert.deepEqual(L.summary([{ pos: { dir: 1 } }, { pos: { dir: -1 } }, { pos: null }, undefined, { pos: { dir: 1 } }]), { long: 2, short: 1, flat: 2 });
});

test("plan: leverage supaya likuidasi ≥ 2× jarak SL, dibatasi maxLev", () => {
  // Donchian BTC: entry 71.423, SL 76.083 (6,5%) -> aman 7x, dibatasi 5x
  const a = L.plan(71423.3, 76082.64, 1000, 1, 5);
  assert.equal(a.lev, 5); assert.equal(Math.round(a.notional), 153); assert.equal(Math.round(a.margin), 31);
  assert.ok(a.liq > 76082.64 * 1.05, "likuidasi short jauh di atas SL");
  // SL lebar 16,9% -> aman 2x
  const b = L.plan(45474.8, 53136.5, 1000, 1, 5);
  assert.equal(b.lev, 2); assert.equal(Math.round(b.margin), 30);
  // long, SL 1% -> aman 40x, dibatasi 5x; likuidasi di bawah SL
  const c = L.plan(100, 99, 1000, 1, 5);
  assert.equal(c.lev, 5); assert.ok(c.liq < 99);
  assert.equal(L.plan(100, 100, 1000, 1, 5), null);
});
