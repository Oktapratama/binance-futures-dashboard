/* Simulasi modal untuk Backtest — fungsi murni, dites dengan node --test.
   Risiko = riskPct % dari ekuitas saat entry (compounding); qty = risiko ÷ jarak SL; notional maks maxLev × ekuitas.
   Biaya: fee + slippage per sisi dari notional. Trade terbuka (xi < 0) tidak dihitung. Ukuran posisi dihitung berurutan entry (sama dengan analisa/riset/portfolio.js);
   kurva, drawdown, dan statistik per tahun berurutan exit, jadi posisi yang tumpang tindih tetap tampil urut waktu. */
(() => {
  "use strict";
  const B = typeof window !== "undefined" ? (window.BFT = window.BFT || {}) : {};
  const DEF = { capital: 1000, riskPct: 1, maxLev: 5, fee: 0.0004, slip: 0.0002 };
  const yearOf = (sec) => new Date(sec * 1000).getUTCFullYear();

  // trades: trade mesin dashboard { fi, fill, dir, sl, xi, exit, res }. Hasil: { points, trades, final, growthPct, cagrPct, maxDDPct, maxStreak, skipped }.
  function equityCurve(trades, bars, opt = {}) {
    const o = { ...DEF, ...opt };
    let eq = o.capital, skipped = 0;
    const sized = [];
    // 1) ukuran posisi & PnL berurutan menurut entry (modal saat itu)
    for (const t of trades.filter((x) => x.xi >= 0).sort((a, b) => a.fi - b.fi)) {
      const dist = Math.abs(t.fill - t.sl);
      if (!(dist > 0) || !(eq > 0)) { skipped++; continue; }
      const qty = Math.min((eq * o.riskPct) / 100 / dist, (eq * o.maxLev) / t.fill);
      if (!(qty * t.fill >= 1)) { skipped++; continue; }
      const pnl = (t.exit - t.fill) * t.dir * qty - qty * (t.fill + t.exit) * (o.fee + o.slip);
      eq += pnl;
      sized.push({ ...t, entryTime: bars[t.fi].time, exitTime: bars[t.xi].time, pnl, rMoney: pnl / (qty * dist) });
    }
    // 2) kurva modal, drawdown & kalah beruntun menurut waktu exit (posisi yang tumpang tindih tetap berurutan waktu)
    sized.sort((a, b) => a.exitTime - b.exitTime || a.fi - b.fi);
    let cur = o.capital, peak = cur, dd = 0, s = 0, ms = 0;
    const points = bars.length ? [{ time: bars[0].time, value: cur }] : [];
    for (const t of sized) {
      cur += t.pnl; t.equityAfter = cur; peak = Math.max(peak, cur); dd = Math.max(dd, (peak - cur) / peak);
      s = t.pnl <= 0 ? s + 1 : 0; ms = Math.max(ms, s);
      if (points.length && points[points.length - 1].time >= t.exitTime) points[points.length - 1].value = cur; else points.push({ time: t.exitTime, value: cur });
    }
    const yrs = bars.length > 1 ? (bars[bars.length - 1].time - bars[0].time) / (365.25 * 86400) : 0;
    return { points, trades: sized, final: cur, growthPct: (cur / o.capital - 1) * 100, cagrPct: yrs > 0 && cur > 0 ? (Math.pow(cur / o.capital, 1 / yrs) - 1) * 100 : null, maxDDPct: dd * 100, maxStreak: ms, skipped, capital: o.capital };
  }

  // Statistik per tahun kalender (tahun exit). Tahun tanpa trade: n 0, wr/retPct/ddPct/maxStreak null.
  function yearly(curve, bars) {
    if (!bars.length) return [];
    const out = []; let startEq = curve.capital;
    for (let y = yearOf(bars[0].time); y <= yearOf(bars[bars.length - 1].time); y++) {
      const list = curve.trades.filter((t) => yearOf(t.exitTime) === y);
      if (!list.length) { out.push({ year: y, n: 0, wr: null, retPct: null, ddPct: null, maxStreak: null, pf: null, avgR: null }); continue; }
      let peak = startEq, dd = 0, s = 0, ms = 0;
      for (const t of list) { peak = Math.max(peak, t.equityAfter); dd = Math.max(dd, (peak - t.equityAfter) / peak); s = t.pnl <= 0 ? s + 1 : 0; ms = Math.max(ms, s); }
      const w = list.filter((t) => t.pnl > 0), gw = w.reduce((a, t) => a + t.pnl, 0), gl = -list.filter((t) => t.pnl <= 0).reduce((a, t) => a + t.pnl, 0);
      const endEq = list[list.length - 1].equityAfter;
      out.push({ year: y, n: list.length, wr: (w.length / list.length) * 100, retPct: (endEq / startEq - 1) * 100, ddPct: dd * 100, maxStreak: ms, pf: gl > 0 ? gw / gl : null, avgR: list.reduce((a, t) => a + t.rMoney, 0) / list.length });
      startEq = endEq;
    }
    return out;
  }

  // Buy & hold tanpa leverage: beli di open candle pertama (fee satu sisi), nilai = modal × close / open pertama.
  // points dijarangkan menjadi ≤ 2000 titik (titik terakhir selalu ada).
  function buyHold(bars, capital = 1000, fee = DEF.fee) {
    if (!bars.length) return { points: [], final: capital, growthPct: 0, maxDDPct: 0 };
    const k = (capital * (1 - fee)) / bars[0].open, step = Math.max(1, Math.ceil(bars.length / 2000)), points = [];
    let peak = 0, dd = 0;
    bars.forEach((b, i) => {
      const v = k * b.close; peak = Math.max(peak, v); dd = Math.max(dd, (peak - v) / peak);
      if (i % step === 0 || i === bars.length - 1) points.push({ time: b.time, value: v });
    });
    const final = k * bars[bars.length - 1].close;
    return { points, final, growthPct: (final / capital - 1) * 100, maxDDPct: dd * 100 };
  }

  B.btMoney = { equityCurve, yearly, buyHold, DEF };
  if (typeof module !== "undefined") module.exports = B.btMoney;
})();
