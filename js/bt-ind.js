/* Strategi indikator untuk Backtest (hasil riset 6 Des 2026) — fungsi murni, dites dengan node --test.
   Sinyal dibaca di close candle i, entry market di open candle i+1, tanpa TP. Keluar: SL intrabar (gap → open),
   sinyal keluar, atau sinyal arah berlawanan (keluar + balik arah di open berikutnya). Sama dengan analisa/riset/strategies.js. */
(() => {
  "use strict";
  const B = typeof window !== "undefined" ? (window.BFT = window.BFT || {}) : {};

  // ---- indikator: nilai di index i hanya memakai data <= i (donchian: < i) ----
  const N = (n) => new Array(n).fill(NaN);
  function sma(v, n) { const o = N(v.length); let s = 0; for (let i = 0; i < v.length; i++) { s += v[i]; if (i >= n) s -= v[i - n]; if (i >= n - 1) o[i] = s / n; } return o; }
  function ema(v, n) { const o = N(v.length); if (v.length < n) return o; let e = 0; for (let i = 0; i < n; i++) e += v[i]; e /= n; o[n - 1] = e; const k = 2 / (n + 1); for (let i = n; i < v.length; i++) { e = v[i] * k + e * (1 - k); o[i] = e; } return o; }
  function wilder(v, n, start = 0) { const o = N(v.length); let s = 0, c = 0, p = NaN; for (let i = start; i < v.length; i++) { if (c < n) { s += v[i]; c++; if (c === n) o[i] = p = s / n; } else o[i] = p = (p * (n - 1) + v[i]) / n; } return o; }
  function tr(bars) { return bars.map((b, i) => { const pc = i ? bars[i - 1].close : b.close; return Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc)); }); }
  const atr = (bars, n = 14) => wilder(tr(bars), n);
  function macd(v, f = 12, s = 26, g = 9) { const ef = ema(v, f), es = ema(v, s), m = v.map((_, i) => ef[i] - es[i]); const first = m.findIndex((x) => !isNaN(x)); const sig = N(v.length); if (first >= 0) { const e = ema(m.slice(first), g); for (let i = 0; i < e.length; i++) sig[first + i] = e[i]; } return { macd: m, signal: sig }; }
  function supertrend(bars, n = 10, f = 3) { const a = atr(bars, n), dir = N(bars.length), line = N(bars.length); let fu = NaN, fl = NaN, d = 1; for (let i = 0; i < bars.length; i++) { if (isNaN(a[i])) continue; const hl2 = (bars[i].high + bars[i].low) / 2, bu = hl2 + f * a[i], bl = hl2 - f * a[i]; const pc = i ? bars[i - 1].close : bars[i].close; fu = isNaN(fu) || bu < fu || pc > fu ? bu : fu; fl = isNaN(fl) || bl > fl || pc < fl ? bl : fl; if (d === 1 && bars[i].close < fl) d = -1; else if (d === -1 && bars[i].close > fu) d = 1; dir[i] = d; line[i] = d === 1 ? fl : fu; } return { dir, line }; }
  function donchian(bars, n) { const hi = N(bars.length), lo = N(bars.length); for (let i = n; i < bars.length; i++) { let h = -Infinity, l = Infinity; for (let j = i - n; j < i; j++) { h = Math.max(h, bars[j].high); l = Math.min(l, bars[j].low); } hi[i] = h; lo[i] = l; } return { hi, lo }; }
  function adx(bars, n = 14) { const L = bars.length, pdm = new Array(L).fill(0), mdm = new Array(L).fill(0); for (let i = 1; i < L; i++) { const up = bars[i].high - bars[i - 1].high, dn = bars[i - 1].low - bars[i].low; pdm[i] = up > dn && up > 0 ? up : 0; mdm[i] = dn > up && dn > 0 ? dn : 0; } const t = wilder(tr(bars), n, 1), p = wilder(pdm, n, 1), m = wilder(mdm, n, 1); const pdi = t.map((x, i) => 100 * p[i] / x), mdi = t.map((x, i) => 100 * m[i] / x); const dx = pdi.map((x, i) => { const s = x + mdi[i]; return isNaN(s) ? NaN : s === 0 ? 0 : 100 * Math.abs(x - mdi[i]) / s; }); const first = dx.findIndex((x) => !isNaN(x)); const ad = N(L); if (first >= 0) { const w = wilder(dx.slice(first), n); for (let i = 0; i < w.length; i++) ad[first + i] = w[i]; } return { adx: ad, pdi, mdi }; }

  // ---- strategi ----
  const C = (bars) => bars.map((b) => b.close);
  const crossUp = (a, b, i) => a[i] > b[i] && a[i - 1] <= b[i - 1];
  const crossDn = (a, b, i) => a[i] < b[i] && a[i - 1] >= b[i - 1];
  const KEYS = ["DON", "EMAX", "ST", "ADXT", "MACD"];
  // Default = setting hasil riset (Bagian A). sl = jarak SL dalam × ATR(14).
  const DEF = {
    DON: { n: 55, x: 20, sl: 2 }, EMAX: { f: 20, s: 50, sl: 2 }, ST: { k: 4, sl: 2 }, ADXT: { th: 25, sl: 2 }, MACD: { t: 200, sl: 2 },
  };
  const LABEL = { DON: "Donchian", EMAX: "EMA cross", ST: "Supertrend", ADXT: "ADX tren", MACD: "MACD+EMA" };
  const FACT = {
    DON: (p) => ({ prep: (b) => ({ c: C(b), e: donchian(b, p.n), x: donchian(b, p.x) }),
      entry: (x, i) => x.c[i] > x.e.hi[i] ? 1 : x.c[i] < x.e.lo[i] ? -1 : 0,
      exit: (x, i, d) => d === 1 ? x.c[i] < x.x.lo[i] : x.c[i] > x.x.hi[i] }),
    EMAX: (p) => ({ prep: (b) => { const c = C(b); return { f: ema(c, p.f), s: ema(c, p.s) }; },
      entry: (x, i) => crossUp(x.f, x.s, i) ? 1 : crossDn(x.f, x.s, i) ? -1 : 0,
      exit: (x, i, d) => d === 1 ? crossDn(x.f, x.s, i) : crossUp(x.f, x.s, i) }),
    ST: (p) => ({ prep: (b) => supertrend(b, 10, p.k),
      entry: (x, i) => x.dir[i] !== x.dir[i - 1] && !isNaN(x.dir[i - 1]) ? x.dir[i] : 0,
      exit: (x, i, d) => x.dir[i] !== d }),
    ADXT: (p) => ({ prep: (b) => adx(b, 14),
      entry: (x, i) => { const on = (k) => x.adx[k] > p.th && x.pdi[k] > x.mdi[k], os = (k) => x.adx[k] > p.th && x.mdi[k] > x.pdi[k]; return on(i) && !on(i - 1) ? 1 : os(i) && !os(i - 1) ? -1 : 0; },
      exit: (x, i, d) => x.adx[i] < p.th - 5 || (d === 1 ? x.pdi[i] < x.mdi[i] : x.mdi[i] < x.pdi[i]) }),
    MACD: (p) => ({ prep: (b) => { const c = C(b); return { c, e: ema(c, p.t), ...macd(c) }; },
      entry: (x, i) => crossUp(x.macd, x.signal, i) && x.c[i] > x.e[i] ? 1 : crossDn(x.macd, x.signal, i) && x.c[i] < x.e[i] ? -1 : 0,
      exit: (x, i, d) => d === 1 ? crossDn(x.macd, x.signal, i) : crossUp(x.macd, x.signal, i) }),
  };

  // Posisi mentah { fi, entry, dir, sl, xi, exit, res }; posisi yang masih terbuka di akhir data: xi = -1, exit = close terakhir.
  function positions(bars, key, params) {
    const p = { ...DEF[key], ...(params || {}) }, st = FACT[key](p), x = st.prep(bars), a = atr(bars, 14), out = [];
    let pos = null;
    for (let i = 1; i < bars.length - 1; i++) {
      const b = bars[i];
      if (pos && i >= pos.fi) {
        const hit = pos.dir === 1 ? b.low <= pos.sl : b.high >= pos.sl;
        if (hit) { out.push({ ...pos, xi: i, exit: pos.dir === 1 ? Math.min(b.open, pos.sl) : Math.max(b.open, pos.sl), res: "SL" }); pos = null; continue; }
      }
      let exitNext = pos && st.exit(x, i, pos.dir);
      const sig = isNaN(a[i]) ? 0 : st.entry(x, i);
      if (pos && sig === -pos.dir) exitNext = true;
      if (exitNext) { out.push({ ...pos, xi: i + 1, exit: bars[i + 1].open, res: "EXIT" }); pos = null; }
      if (!pos && sig) { const e = bars[i + 1].open; pos = { fi: i + 1, entry: e, dir: sig, sl: e - sig * p.sl * a[i] }; }
    }
    if (pos) out.push({ ...pos, xi: -1, exit: bars[bars.length - 1].close, res: "OPEN" });
    return out;
  }

  // Trade dalam bentuk mesin Backtest dashboard. c: { fee (% per sisi), side: "all"|"long"|"short" }.
  function trades(bars, key, params, c) {
    const fee = c && isFinite(c.fee) ? c.fee : 0.04, side = (c && c.side) || "all";
    return positions(bars, key, params).filter((t) => side === "all" || (side === "long" ? t.dir === 1 : t.dir === -1)).map((t) => {
      const risk = (t.entry - t.sl) * t.dir;
      const r = ((t.exit - t.entry) * t.dir) / risk - ((fee / 100) * (t.entry + t.exit)) / risk;
      return { status: "trade", setup: key, note: LABEL[key], dir: t.dir, fi: t.fi, fill: t.entry, sl: t.sl, tp: null, xi: t.xi, exit: t.exit, res: t.res, refI: t.fi - 1, r, pct: ((t.exit - t.entry) / t.entry) * 100 * t.dir };
    });
  }

  B.btInd = { KEYS, DEF, LABEL, trades, positions, ta: { sma, ema, atr, macd, supertrend, donchian, adx } };
  if (typeof module !== "undefined") module.exports = B.btInd;
})();
