/* Optimasi parameter Backtest — fungsi murni, dites dengan node --test.
   grid: produk kartesius nilai parameter; splitTrades: pisah trade periode pilih / uji menurut waktu entry;
   summary: ringkasan R per periode; rank: urutkan menurut metrik periode pilih. */
(() => {
  "use strict";
  const B = typeof window !== "undefined" ? (window.BFT = window.BFT || {}) : {};

  // spec: [{ path: "rr" | "bos.pivot" | "ind.DON.n", values: [...] }] → [{ "rr": 1, "bos.pivot": 5 }, ...]
  function grid(spec) {
    let out = [{}];
    for (const { path, values } of spec) {
      if (!values || !values.length) continue;
      const next = [];
      for (const o of out) for (const v of values) next.push({ ...o, [path]: v });
      out = next;
    }
    return out;
  }
  // Salinan cfg dengan nilai di path bertitik diganti.
  function apply(cfg, combo) {
    const c = JSON.parse(JSON.stringify(cfg));
    for (const [path, v] of Object.entries(combo)) {
      const ks = path.split("."); let o = c;
      for (let i = 0; i < ks.length - 1; i++) { if (o[ks[i]] == null || typeof o[ks[i]] !== "object") o[ks[i]] = {}; o = o[ks[i]]; }
      o[ks[ks.length - 1]] = v;
    }
    return c;
  }
  // "3, 5,8" → [3,5,8]; teks non-angka dibiarkan string; kosong → []
  function parseValues(text) {
    return String(text).split(",").map((s) => s.trim()).filter(Boolean).map((s) => (isFinite(+s) ? +s : s));
  }
  const splitTrades = (trades, bars, splitTime) => ({
    is: trades.filter((t) => bars[t.fi].time < splitTime),
    os: trades.filter((t) => bars[t.fi].time >= splitTime),
  });
  // Hanya trade tertutup. streak = kalah beruntun maks; dd = drawdown maks dalam R.
  function summary(list) {
    const c = list.filter((t) => t.res !== "OPEN").sort((a, b) => a.xi - b.xi);
    let eq = 0, peak = 0, dd = 0, s = 0, ms = 0, gw = 0, gl = 0, w = 0;
    for (const t of c) { eq += t.r; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); s = t.r <= 0 ? s + 1 : 0; ms = Math.max(ms, s); if (t.r > 0) { w++; gw += t.r; } else gl -= t.r; }
    return { n: c.length, wr: c.length ? (w / c.length) * 100 : null, total: eq, avg: c.length ? eq / c.length : null, pf: gl > 0 ? gw / gl : gw > 0 ? Infinity : null, dd, streak: ms };
  }
  // rows: [{ is: summary, os: summary, ... }]. streak & dd naik, lainnya turun; baris dengan is.n < minTrades dibuang.
  function rank(rows, metric, minTrades = 0) {
    const asc = metric === "streak" || metric === "dd";
    const v = (r) => { const x = r.is[metric]; return x == null || Number.isNaN(x) ? (asc ? Infinity : -Infinity) : x; };
    return rows.filter((r) => r.is.n >= minTrades).sort((a, b) => (asc ? v(a) - v(b) : v(b) - v(a)) || b.is.total - a.is.total);
  }
  // Grid saran dari riset 6 Des 2026 untuk strategi indikator.
  const SUGGEST = {
    DON: [{ path: "ind.DON.n", values: [20, 40, 55, 80] }, { path: "ind.DON.x", values: [10, 20] }, { path: "ind.DON.sl", values: [2, 3] }],
    EMAX: [{ path: "ind.EMAX.f", values: [9, 20, 50] }, { path: "ind.EMAX.s", values: [21, 50, 100, 200] }, { path: "ind.EMAX.sl", values: [2, 3] }],
    ST: [{ path: "ind.ST.k", values: [2, 3, 4] }, { path: "ind.ST.sl", values: [2, 3] }],
    ADXT: [{ path: "ind.ADXT.th", values: [20, 25, 30] }, { path: "ind.ADXT.sl", values: [2, 3] }],
    MACD: [{ path: "ind.MACD.t", values: [100, 200] }, { path: "ind.MACD.sl", values: [2, 3] }],
  };
  // Kombinasi yang tidak masuk akal dibuang (EMA cepat harus < lambat).
  const valid = (combo) => !("ind.EMAX.f" in combo && "ind.EMAX.s" in combo) || combo["ind.EMAX.f"] < combo["ind.EMAX.s"];
  const MAX_COMBOS = 2000;

  B.btOpt = { grid, apply, parseValues, splitTrades, summary, rank, SUGGEST, valid, MAX_COMBOS };
  if (typeof module !== "undefined") module.exports = B.btOpt;
})();
