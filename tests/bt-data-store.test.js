// loadArchive / importFiles di Node: tanpa indexedDB (jalur memori) dan fetch di-stub.
const test = require("node:test");
const assert = require("node:assert/strict");
const D = require("../js/bt-data.js");

const H = "open_time,open,high,low,close,volume,close_time,quote_volume,count,taker_buy_volume,taker_buy_quote_volume,ignore";
const csv = (startMs, n, stepMs) => [H, ...Array.from({ length: n }, (_, i) => {
  const ms = startMs + i * stepMs; return `${ms},1,2,0.5,1.5,10,${ms + stepMs - 1},0,0,0,0,0`;
})].join("\n");

test("impor file bernama arsip dengan TF berbeda dari form ditolak, tidak ada yang disimpan", async () => {
  const f = new File([csv(Date.UTC(2024, 0, 1), 10, 900000)], "IMPAUSDT-15m-2024-01.csv");
  await assert.rejects(D.importFiles([f], { sym: "IMPAUSDT", itv: "1h" }), /15m.*1h/);
  assert.equal((await D.db.list()).filter((g) => g.sym === "IMPAUSDT").length, 0);
});

test("tanpa IndexedDB: loadArchive & importFiles memberi peringatan data hanya untuk sesi ini", async () => {
  const f = new File([csv(Date.UTC(2024, 0, 1), 48, 3600000)], "data.csv");
  const imp = await D.importFiles([f], { sym: "MEMUSDT", itv: "1h" });
  assert.match(imp.warn, /tidak tersedia/);
  const r = await D.loadArchive("MEMUSDT", "1h", Date.UTC(2024, 0, 1), Date.UTC(2024, 0, 3), { download: false });
  assert.equal(r.bars.length, 48);
  assert.match(r.warn, /tidak tersedia/);
});

test("loadArchive hanya membaca chunk di rentang yang diminta", async () => {
  const rows = (startMs, n) => Array.from({ length: n }, (_, i) => [Math.floor(startMs / 1000) + i * 3600, 1, 2, 0.5, 1.5, 10]);
  await D.db.put({ key: "RNGUSDT|1h|2023-05", sym: "RNGUSDT", itv: "1h", period: "2023-05", bars: rows(Date.UTC(2023, 4, 1), 24) });
  await D.db.put({ key: "RNGUSDT|1h|2024-01", sym: "RNGUSDT", itv: "1h", period: "2024-01", bars: rows(Date.UTC(2024, 0, 1), 24) });
  const r = await D.loadArchive("RNGUSDT", "1h", Date.UTC(2024, 0, 1), Date.UTC(2024, 1, 1), { download: false });
  assert.equal(r.bars.length, 24);
  assert.equal(r.read, 1);
});
