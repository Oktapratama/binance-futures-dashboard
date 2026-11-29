/* Estimasi zona likuidasi + titik likuidasi asli.
   ESTIMASI, BUKAN DATA LIKUIDASI ASLI. Binance tidak mempublikasikan leverage atau harga entry posisi.
   Cara hitung:
   - Ambil /futures/data/openInterestHist (periode = timeframe chart; 1m memakai 5m) untuk pair aktif, cache 5 menit.
   - Kenaikan OI per periode (ΔOI, USD) dianggap "signifikan" bila z-score-nya >= pengaturan (default 2).
   - Harga entry = rata-rata harga tipikal (H+L+C)/3 candle dalam periode itu.
   - Untuk leverage 10x/25x/50x/100x: liq long ≈ entry × (1 − 1/L + mm), liq short ≈ entry × (1 + 1/L − mm), mm = 0,5%.
   - Bobot zona = ΔOI × 50% (asumsi separuh long, separuh short) × porsi leverage (10x 40%, 25x 30%, 50x 20%, 100x 10%).
   - Zona hilang setelah harga menyentuhnya (posisi di level itu dianggap sudah terlikuidasi / ditutup).
   Titik likuidasi asli berasal dari stream !forceOrder@arr (app.js) selama halaman terbuka. Binance hanya mengirim
   maksimal satu likuidasi per pair per detik di stream ini, jadi titik bukan daftar lengkap. */
(() => {
  "use strict";
  const B = window.BFT, app = B.app, ov = B.overlay, U = ov.util, pub = B.pub;
  const S = () => B.settings.get().liqz;
  const LEV = [[10, 0.4], [25, 0.3], [50, 0.2], [100, 0.1]];
  const MM = 0.005;
  const OI_PERIOD = { "1m": "5m", "5m": "5m", "15m": "15m", "1h": "1h", "4h": "4h", "1d": "1d" };
  const RGB = { long: "255,64,129", short: "124,77,255" };
  const big = app.fmtBig;

  let oi = null, zones = [], token = 0, err = "";

  async function loadOI() {
    if (!S().on) return;
    const sym = app.getSymbol(), per = OI_PERIOD[app.getInterval()] || "1h", my = ++token;
    try {
      const rows = await pub.get(`/futures/data/openInterestHist?symbol=${sym}&period=${per}&limit=500`, 5 * 60e3);
      if (my !== token) return;
      oi = { sym, per, rows: rows.slice().sort((a, b) => a.timestamp - b.timestamp) };
      err = "";
    } catch (e) {
      if (my !== token) return;
      oi = null;
      err = e.rate ? `rate limit Binance (${e.wait} dtk)` : `OI history gagal dimuat (${e.message})`;
    }
    compute();
  }

  function lowerBound(bars, t) {
    let lo = 0, hi = bars.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (bars[m].time < t) lo = m + 1; else hi = m; }
    return lo;
  }

  function compute() {
    const bars = app.getBars(), s = S();
    zones = [];
    if (!s.on || !oi || oi.sym !== app.getSymbol() || bars.length < 2 || oi.rows.length < 3) { ov.invalidate(); return; }
    const per = B.ta.SEC[oi.per], rows = oi.rows;
    const ds = [];
    for (let i = 1; i < rows.length; i++) {
      ds.push({ d: +rows[i].sumOpenInterestValue - +rows[i - 1].sumOpenInterestValue, start: rows[i].timestamp / 1000 - per });
    }
    const mean = ds.reduce((a, x) => a + x.d, 0) / ds.length;
    const std = Math.sqrt(ds.reduce((a, x) => a + (x.d - mean) ** 2, 0) / ds.length) || 1;
    for (const x of ds) {
      if (!(x.d > 0) || (x.d - mean) / std < s.z) continue;
      const i0 = lowerBound(bars, x.start), i1 = lowerBound(bars, x.start + per) - 1;
      if (i0 >= bars.length || i1 < i0) continue;
      let sum = 0;
      for (let i = i0; i <= i1; i++) sum += (bars[i].high + bars[i].low + bars[i].close) / 3;
      const entry = sum / (i1 - i0 + 1);
      for (const [L, w] of LEV) {
        for (const side of ["long", "short"]) {
          const p = side === "long" ? entry * (1 - 1 / L + MM) : entry * (1 + 1 / L - MM);
          let hit = false;
          for (let k = i1 + 1; k < bars.length; k++) {
            if (side === "long" ? bars[k].low <= p : bars[k].high >= p) { hit = true; break; }
          }
          if (!hit) zones.push({ i: i0, p, side, L, w: x.d * 0.5 * w, entry });
        }
      }
    }
    zones.sort((a, b) => b.w - a.w);
    zones.length = Math.min(zones.length, s.max);
    ov.invalidate();
  }

  // ---------- likuidasi asli (stream global) ----------
  const liqs = new Map(); // symbol -> [{t, price, usd, side}]
  B.on("liq", (l) => {
    let a = liqs.get(l.s);
    if (!a) { a = []; liqs.set(l.s, a); }
    a.push(l);
    if (a.length > 300) a.shift();
    if (l.s === app.getSymbol() && S().real) ov.invalidate();
  });

  // ---------- gambar ----------
  ov.add((ctx, c) => {
    const s = S();
    if (!s.on && !s.real) return;
    const W = c.paneW();
    if (s.on && zones.length) {
      const maxW = zones[0].w || 1;
      zones.forEach((z, n) => {
        const x1 = Math.max(0, c.indexToX(z.i) ?? 0), y = c.priceToY(z.p);
        if (y == null) return;
        const y2 = c.priceToY(z.p * 1.0012);
        const half = Math.max(1.5, y2 == null ? 2 : Math.abs(y2 - y));
        const k = z.w / maxW;
        ctx.fillStyle = `rgba(${RGB[z.side]},${(0.06 + 0.34 * k).toFixed(3)})`;
        ctx.fillRect(x1, y - half, W - x1, half * 2);
        if (n < 6) {
          U.text(ctx, `Est. liq ${z.side} ${z.L}x · bobot OI $${big(z.w)}`, x1 + 4, y - half - 6,
            { color: `rgba(${RGB[z.side]},1)`, font: "9px JetBrains Mono, Consolas, monospace" });
        }
      });
    }
    if (s.real) {
      const list = liqs.get(app.getSymbol()) || [];
      for (const l of list) {
        const x = c.timeToX(l.t / 1000), y = c.priceToY(l.price);
        if (x == null || y == null) continue;
        const r = 2 + Math.min(7, Math.sqrt(l.usd / 20000));
        ctx.fillStyle = l.side === "long" ? "rgba(246,70,93,.85)" : "rgba(14,203,129,.85)";
        ctx.strokeStyle = "rgba(255,255,255,.7)"; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    }
    // legenda
    const lines = [];
    if (s.on) {
      lines.push(["⚠ Zona likuidasi: ESTIMASI, bukan data likuidasi asli", "#f0b90b"]);
      lines.push([err ? `  ${err}` : `  ■ long liq   ■ short liq · 10x/25x/50x/100x · dari kenaikan OI (${zones.length} zona)`, "#9aa3b2"]);
    }
    if (s.real) lines.push(["  ● likuidasi asli !forceOrder (sesi ini): merah = long, hijau = short", "#9aa3b2"]);
    lines.forEach(([t, color], i) => U.text(ctx, t, 8, 12 + i * 14, { color, bg: "rgba(20,24,32,.85)" }));
    if (s.on && !err) { // kotak warna di legenda
      const y = 12 + 14, x0 = 8 + U.measure("  ");
      ctx.fillStyle = `rgba(${RGB.long},.8)`; ctx.fillRect(x0, y - 4, 7, 8);
      ctx.fillStyle = `rgba(${RGB.short},.8)`; ctx.fillRect(x0 + U.measure("■ long liq   "), y - 4, 7, 8);
    }
  });

  // ---------- event ----------
  let t = null;
  const schedule = () => { if (!t) t = setTimeout(() => { t = null; compute(); }, 1000); };
  B.on("bars", (bars) => { if (bars.length) loadOI(); else { zones = []; oi = null; } });
  B.on("bar", schedule);
  B.on("settings", () => { if (S().on && (!oi || oi.sym !== app.getSymbol())) loadOI(); else compute(); });
  setInterval(() => { if (S().on && app.getBars().length) loadOI(); }, 5 * 60e3);

  B.liqzones = { get: () => zones, reload: loadOI };
})();
