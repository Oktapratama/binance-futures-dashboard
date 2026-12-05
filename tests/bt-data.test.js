const test = require("node:test");
const assert = require("node:assert/strict");
const { parseKlineCsv, inferInterval, parseArchiveName, archivePlan, dailyPlanForMonth, mergeBars } = require("../js/bt-data.js");

const H = "open_time,open,high,low,close,volume,close_time,quote_volume,count,taker_buy_volume,taker_buy_quote_volume,ignore";
const R = (ms) => `${ms},1,2,0.5,1.5,10,${ms + 3599999},0,0,0,0,0`;
test("csv dengan & tanpa header sama", () => {
  const a = parseKlineCsv([H, R(1704067200000), R(1704070800000)].join("\n"));
  const b = parseKlineCsv([R(1704067200000), R(1704070800000)].join("\r\n"));
  assert.deepEqual(a, b);
  assert.deepEqual(a.bars[0], { time: 1704067200, open: 1, high: 2, low: 0.5, close: 1.5, vol: 10, closeT: 1704070799999 });
});
test("mikrodetik dinormalisasi, baris rusak dihitung", () => {
  const r = parseKlineCsv([`1704067200000000,1,2,0.5,1.5,10,1704070799999999`, "x,y", ""].join("\n"));
  assert.equal(r.bars[0].time, 1704067200); assert.equal(r.bad, 1);
});
test("inferInterval", () => {
  const { bars } = parseKlineCsv([0, 1, 2, 3].map((i) => R(1704067200000 + i * 3600000)).join("\n"));
  assert.equal(inferInterval(bars), "1h"); assert.equal(inferInterval(bars.slice(0, 1)), null);
});
test("parseArchiveName", () => {
  assert.deepEqual(parseArchiveName("BTCUSDT-1h-2024-01.zip"), { sym: "BTCUSDT", itv: "1h", period: "2024-01" });
  assert.deepEqual(parseArchiveName("ETHUSDT-15m-2026-12-03.csv"), { sym: "ETHUSDT", itv: "15m", period: "2026-12-03" });
  assert.equal(parseArchiveName("data saya.csv"), null);
});
test("archivePlan: bulan lalu bulanan, bulan berjalan harian s/d kemarin", () => {
  const now = Date.UTC(2026, 11, 5, 11);   // 5 Des 2026
  const p = archivePlan("BTCUSDT", "1h", Date.UTC(2026, 9, 15), now, now);
  assert.deepEqual(p.map((x) => x.period), ["2026-10", "2026-11", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]);
  assert.equal(p[0].url, "https://s3-ap-northeast-1.amazonaws.com/data.binance.vision/data/futures/um/monthly/klines/BTCUSDT/1h/BTCUSDT-1h-2026-10.zip");
  assert.equal(p[2].kind, "daily");
});
test("dailyPlanForMonth: hari dalam bulan, dibatasi rentang & kemarin", () => {
  const now = Date.UTC(2026, 11, 2, 5);   // 2 Des 2026: bulanan November mungkin belum terbit
  const p = dailyPlanForMonth("BTCUSDT", "1h", "2026-11", Date.UTC(2026, 10, 28), now, now);
  assert.deepEqual(p.map((x) => x.period), ["2026-11-28", "2026-11-29", "2026-11-30"]);
  assert.equal(p[0].kind, "daily");
  assert.ok(p[0].url.endsWith("/daily/klines/BTCUSDT/1h/BTCUSDT-1h-2026-11-28.zip"));
});
test("mergeBars buang duplikat & saring rentang", () => {
  const b = (t) => ({ time: t, open: 1, high: 1, low: 1, close: 1, vol: 1, closeT: 0 });
  assert.deepEqual(mergeBars([[b(3), b(1)], [b(2), b(3)], [b(9)]], 1000, 4000).map((x) => x.time), [1, 2, 3]);
});
