// Candle sintetis deterministik: random walk dengan fase tren naik/turun bergantian,
// supaya muncul swing, BOS/CHoCH, order block, QM, dan leg fib. Format sama dengan app.toBar.
function makeBars(n, seed = 1) {
  let s = seed >>> 0 || 1;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  const bars = [];
  let price = 100, drift = 0, left = 0;
  for (let i = 0; i < n; i++) {
    if (left-- <= 0) { drift = (rnd() - 0.5) * 0.006; left = 20 + Math.floor(rnd() * 80); }
    const open = price;
    const close = open * (1 + drift + (rnd() - 0.5) * 0.012);
    const high = Math.max(open, close) * (1 + rnd() * 0.004);
    const low = Math.min(open, close) * (1 - rnd() * 0.004);
    bars.push({ time: 1_700_000_000 + i * 900, open, high, low, close, vol: 1000 + rnd() * 500 });
    price = close;
  }
  return bars;
}

// Hanya bagian pengaturan yang dipakai analisis/backtest (sama dengan default ⚙ Indikator).
const SETTINGS = { ob: { pivot: 5, mitigation: "close" }, qm: { pivot: 5 }, fib: { pivot: 10 } };
const SETTINGS_QM3 = { ob: { pivot: 5, mitigation: "close" }, qm: { pivot: 3 }, fib: { pivot: 10 } };

module.exports = { makeBars, SETTINGS, SETTINGS_QM3 };
