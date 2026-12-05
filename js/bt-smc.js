/* Setup SMC untuk Backtest (fungsi murni, tanpa DOM; dites dengan node --test):
   - bosRetest: entry limit di level yang ditembus BOS/CHoCH, SL di ujung leg.
   - sweeps   : wick menembus equal high/low (dua pivot berurutan yang hampir sama), lalu close kembali ke dalam range.
   - fvgs     : Fair Value Gap tiga candle, entry saat harga kembali ke gap.
   Tanpa lookahead: setiap setup hanya memakai candle dengan index < avail; pivot dianggap ada setelah pivot.i + len candle.
   Bentuk setup sama dengan simulate() di js/backtest.js: { setup, dir, avail, refI, note, entry, sl, inv, tp }. */
(() => {
  "use strict";
  const B = typeof window !== "undefined" ? (window.BFT = window.BFT || {}) : {};
  const A = (atr, i) => atr[i] || 0; // ATR awal data = NaN -> 0
  const buf = (atr, avail, slAtr) => A(atr, avail - 1) * slAtr;

  function fvgs(bars, atr, o) {
    const out = [];
    for (let c = 2; c < bars.length; c++) {
      const a = c - 2, avail = c + 1, b = buf(atr, avail, o.slAtr);
      let dir = 0, lo, hi;
      if (bars[c].low > bars[a].high) { dir = 1; lo = bars[a].high; hi = bars[c].low; }
      else if (bars[c].high < bars[a].low) { dir = -1; lo = bars[c].high; hi = bars[a].low; }
      if (!dir || hi - lo < o.minGap * A(atr, c)) continue;
      const far = dir === 1 ? lo : hi;
      const entry = o.entry === "edge" ? (dir === 1 ? hi : lo) : (lo + hi) / 2;
      out.push({ setup: "FVG", dir, avail, refI: a, entry, sl: far - dir * b, inv: far, tp: null, note: dir === 1 ? "FVG bullish" : "FVG bearish" });
    }
    return out;
  }

  function sweeps(bars, atr, pivots, o) {
    const out = [], fired = new Set(); // satu candle sweep = satu setup, walau menyapu beberapa pasangan equal sekaligus
    for (const type of ["H", "L"]) {
      const ps = pivots.filter((p) => p.type === type);
      const dir = type === "H" ? -1 : 1; // sweep equal high -> short, equal low -> long
      for (let k = 0; k + 1 < ps.length; k++) {
        const p1 = ps[k], p2 = ps[k + 1];
        if (Math.abs(p1.price - p2.price) > o.eqTol * A(atr, p2.i)) continue;
        const L = type === "H" ? Math.max(p1.price, p2.price) : Math.min(p1.price, p2.price);
        const active = p2.i + o.pivot + 1; // pivot ke-2 baru terkonfirmasi setelah len candle
        for (let x = p2.i + 1; x < bars.length; x++) {
          const bx = bars[x];
          const pierce = type === "H" ? bx.high > L : bx.low < L;
          const back = type === "H" ? bx.close < L : bx.close > L;
          if (x >= active && pierce && back) {
            if (fired.has(type + x)) break;
            fired.add(type + x);
            const avail = x + 1, ext = type === "H" ? bx.high : bx.low;
            out.push({ setup: "SWP", dir, avail, refI: p1.i, entry: bx.close, sl: ext - dir * buf(atr, avail, o.slAtr), inv: ext, tp: null,
              note: type === "H" ? "Sweep EQH" : "Sweep EQL" });
            break;
          }
          if (type === "H" ? bx.close > L : bx.close < L) break; // level ditembus dengan close: pasangan gugur
        }
      }
    }
    return out;
  }

  function bosRetest(bars, atr, events, o) {
    const out = [];
    for (const ev of events) {
      if (o.kinds === "bos" && ev.kind !== "BOS") continue;
      if (o.kinds === "choch" && ev.kind !== "CHoCH") continue;
      const d = ev.dir, s = ev.swingI;
      const L = d === 1 ? bars[s].high : bars[s].low;
      let ext = d === 1 ? Infinity : -Infinity;
      for (let j = s; j <= ev.i; j++) ext = d === 1 ? Math.min(ext, bars[j].low) : Math.max(ext, bars[j].high);
      const avail = Math.max(ev.i + 1, s + o.pivot + 1);
      out.push({ setup: "BOS", dir: d, avail, refI: s, entry: L, sl: ext - d * buf(atr, avail, o.slAtr), inv: ext, tp: null,
        note: ev.kind === "CHoCH" ? "Retest CHoCH" : "Retest BOS" });
    }
    return out;
  }

  B.btSmc = { fvgs, sweeps, bosRetest };
  if (typeof module !== "undefined") module.exports = B.btSmc;
})();
