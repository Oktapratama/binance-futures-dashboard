/* Katalog TOP 5 strategi hasil riset 6 Des 2026 (gabungan BTC/ETH/SOL/BNB, modal $1.000, risiko 1%, 2020–Nov 2026).
   Dipakai kartu halaman Atur Backtest dan fitur "Terapkan ke Trading". Fungsi murni, dites dengan node --test. */
(() => {
  "use strict";
  const B = typeof window !== "undefined" ? (window.BFT = window.BFT || {}) : {};
  const TOP = [
    { id: "DON", key: "DON", itv: "1d", params: { n: 55, x: 20, sl: 2 }, riset: { final: 1961, wr: 42, streak: 7, dd: 4 }, why: "Kalah beruntun paling sedikit, trade jarang tapi rapi." },
    { id: "EMAX", key: "EMAX", itv: "4h", params: { f: 20, s: 50, sl: 2 }, riset: { final: 2978, wr: 26, streak: 14, dd: 9 }, why: "Pertumbuhan modal terbesar, siap dengan kalah beruntun panjang." },
    { id: "ST", key: "ST", itv: "4h", params: { k: 4, sl: 2 }, riset: { final: 2875, wr: 28, streak: 12, dd: 8 }, why: "Ikut tren dengan stop yang mengikuti volatilitas." },
    { id: "ADXT", key: "ADXT", itv: "1d", params: { th: 25, sl: 2 }, riset: { final: 1605, wr: 37, streak: 10, dd: 4 }, why: "Hanya masuk saat tren kuat, drawdown kecil." },
    { id: "MACD", key: "MACD", itv: "1d", params: { t: 200, sl: 2 }, riset: { final: 1361, wr: 37, streak: 8, dd: 2 }, why: "Drawdown paling kecil, searah tren besar (EMA200)." },
  ];
  // Nama strategi dengan parameternya, mis. "EMA cross 9/21".
  function label(key, p) {
    p = p || {};
    switch (key) {
      case "DON": return `Donchian ${p.n}/${p.x}`;
      case "EMAX": return `EMA cross ${p.f}/${p.s}`;
      case "ST": return `Supertrend 10/${p.k}`;
      case "ADXT": return `ADX 14/${p.th}`;
      case "MACD": return `MACD + EMA${p.t}`;
      default: return String(key);
    }
  }
  const ZONES = ["ob", "qm", "fib", "bos", "swp", "fvg"];
  // cfg baru: hanya strategi ini yang menyala (setup zona & indikator lain mati), timeframe = timeframe strategi.
  function toCfg(strat, base) {
    const c = JSON.parse(JSON.stringify(base));
    for (const z of ZONES) if (c[z]) c[z].on = false;
    c.ind = c.ind || {};
    for (const k of Object.keys(c.ind)) c.ind[k].on = false;
    c.ind[strat.key] = { ...(c.ind[strat.key] || {}), ...strat.params, on: true };
    c.itv = strat.itv;
    if (c.combo) c.combo.mode = "single";
    return c;
  }
  // Satu-satunya strategi indikator yang menyala di cfg (tanpa setup zona), atau null.
  function single(c) {
    if (ZONES.some((z) => c[z] && c[z].on)) return null;
    const on = Object.keys(c.ind || {}).filter((k) => c.ind[k].on);
    if (on.length !== 1) return null;
    const { on: _, ...params } = c.ind[on[0]];
    return { key: on[0], params, itv: c.itv };
  }
  B.btStrats = { TOP, label, toCfg, single };
  if (typeof module !== "undefined") module.exports = B.btStrats;
})();
