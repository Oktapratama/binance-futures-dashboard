const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const B = require("./helpers/load");

// B.klines butuh B.app (REST + toBar) dan fetch browser: diganti stub.
let calls = 0, next = null;
globalThis.fetch = async () => { calls++; return next(); };
const resp = (status, headers = {}, body = []) => ({
  status, ok: status >= 200 && status < 300,
  headers: { get: (k) => headers[k] ?? null },
  json: async () => body,
});
B.app = { REST: "https://x", toBar: (k) => ({ time: k[0] / 1000 }) };
require(path.resolve(__dirname, "../js/klines.js"));
const K = B.klines;
const reset = () => { calls = 0; K.blockedUntil = 0; };

test("429: blokir dicatat di modul bersama, request berikutnya ditolak tanpa memanggil Binance", async () => {
  reset();
  next = () => resp(429, { "Retry-After": "30" });
  await assert.rejects(K.fetch("BTCUSDT", "1h", 1500), (e) => e.rate && e.wait === 30);
  next = () => resp(200, {}, [[0]]);
  await assert.rejects(K.fetch("ETHUSDT", "1h", 1500), (e) => e.rate && e.wait > 0 && e.wait <= 30);
  assert.equal(calls, 1);
});

test("418 tanpa Retry-After: blokir minimal 5 menit", async () => {
  reset();
  next = () => resp(418);
  await assert.rejects(K.fetch("BTCUSDT", "1h", 1500), (e) => e.rate && e.wait >= 300);
  assert.ok(K.blockedUntil - Date.now() >= 299e3);
});

test("setelah blokir lewat, request jalan lagi", async () => {
  reset();
  K.blockedUntil = Date.now() - 1;
  next = () => resp(200, {}, [[60000]]);
  assert.deepEqual(await K.fetch("BTCUSDT", "1h", 2), [{ time: 60 }]);
  assert.equal(calls, 1);
});
