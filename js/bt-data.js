/* Data arsip data.binance.vision untuk Backtest (USDⓈ-M Futures kline).
   - Fungsi murni: parse CSV, deteksi TF, nama file arsip, rencana URL bulanan/harian, gabung bar.
   - Penyimpanan per bulan/hari di IndexedDB, unduh (maks 3 paralel), impor file CSV/ZIP sendiri.
   Semua waktu UTC. Bentuk Bar: { time: detik, open, high, low, close, vol, closeT: ms }. */
(() => {
  "use strict";
  const B = typeof window !== "undefined" ? (window.BFT = window.BFT || {}) : {};
  const SEC = (B.ta && B.ta.SEC) || { "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400 };
  const DEFAULT_BASE = "https://s3-ap-northeast-1.amazonaws.com/data.binance.vision";
  const DAY = 86400000;
  const base = () => {
    const C = typeof window !== "undefined" && window.DASH_CONFIG;
    return ((C && C.ARCHIVE_BASE) || DEFAULT_BASE).replace(/\/+$/, "");
  };

  // ============================================================
  //  Fungsi murni
  // ============================================================
  const normMs = (v) => (v > 1e14 ? Math.floor(v / 1000) : v); // mikrodetik -> milidetik

  function parseKlineCsv(text) {
    const lines = String(text).split(/\r?\n/);
    const out = [];
    let bad = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      const c = line.split(",");
      if (i === 0 && !isFinite(parseFloat(c[0]))) continue; // baris header
      if (c.length < 6) { bad++; continue; }
      const ms = normMs(+c[0]);
      const open = +c[1], high = +c[2], low = +c[3], close = +c[4], vol = +c[5];
      if (![ms, open, high, low, close, vol].every(isFinite)) { bad++; continue; }
      const time = Math.floor(ms / 1000);
      const ct = c.length > 6 && c[6] !== "" && isFinite(+c[6]) ? normMs(+c[6]) : null;
      out.push({ time, open, high, low, close, vol, closeT: ct });
    }
    out.sort((a, b) => a.time - b.time);
    const bars = [];
    for (const b of out) if (!bars.length || bars[bars.length - 1].time !== b.time) bars.push(b);
    // closeT tidak ada di file: perkirakan dari jarak antar candle
    if (bars.some((b) => b.closeT === null)) {
      const itv = inferInterval(bars), step = itv ? SEC[itv] : 0;
      for (const b of bars) if (b.closeT === null) b.closeT = step ? (b.time + step) * 1000 - 1 : b.time * 1000;
    }
    return { bars, bad };
  }

  function inferInterval(bars) {
    if (!bars || bars.length < 2) return null;
    const d = [];
    for (let i = 1; i < bars.length; i++) d.push(bars[i].time - bars[i - 1].time);
    d.sort((a, b) => a - b);
    const med = d[Math.floor(d.length / 2)];
    for (const k in SEC) if (SEC[k] === med) return k;
    return null;
  }

  function parseArchiveName(name) {
    const m = /^([A-Z0-9]+)-(\d+[mhdw])-(\d{4}-\d{2}(?:-\d{2})?)\.(csv|zip)$/.exec(String(name).split(/[\\/]/).pop());
    return m ? { sym: m[1], itv: m[2], period: m[3] } : null;
  }

  const pad = (n) => String(n).padStart(2, "0");
  const ymd = (ms) => { const d = new Date(ms); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
  const ym = (ms) => ymd(ms).slice(0, 7);
  const dayStart = (ms) => Math.floor(ms / DAY) * DAY;
  const monthStart = (ms) => { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); };
  const nextMonth = (ms) => { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); };
  const item = (sym, itv, period, kind) => ({
    period, kind, url: `${base()}/data/futures/um/${kind}/klines/${sym}/${itv}/${sym}-${itv}-${period}.zip`,
  });

  // Hari-hari arsip harian di bulan `period` ("YYYY-MM"), dibatasi rentang [fromMs, toMs) dan kemarin (UTC).
  function dailyPlanForMonth(sym, itv, period, fromMs, toMs, nowMs) {
    const [y, m] = period.split("-").map(Number);
    const ms = Date.UTC(y, m - 1, 1), me = Date.UTC(y, m, 1) - DAY;
    const first = Math.max(ms, dayStart(fromMs));
    const last = Math.min(me, dayStart(nowMs) - DAY, dayStart(toMs - 1));
    const out = [];
    for (let t = first; t <= last; t += DAY) out.push(item(sym, itv, ymd(t), "daily"));
    return out;
  }

  // Bulan yang sudah lewat -> 1 file bulanan; bulan berjalan -> file harian s/d kemarin.
  function archivePlan(sym, itv, fromMs, toMs, nowMs) {
    const out = [];
    if (!(toMs > fromMs)) return out;
    const cur = monthStart(nowMs), lastM = monthStart(toMs - 1);
    for (let t = monthStart(fromMs); t <= lastM && t <= cur; t = nextMonth(t)) {
      if (t < cur) out.push(item(sym, itv, ym(t), "monthly"));
      else out.push(...dailyPlanForMonth(sym, itv, ym(t), fromMs, toMs, nowMs));
    }
    return out;
  }

  function mergeBars(chunks, fromMs, toMs) {
    const all = [];
    for (const c of chunks) for (const b of c) if (b.time * 1000 >= fromMs && b.time * 1000 < toMs) all.push(b);
    all.sort((a, b) => a.time - b.time);
    const out = [];
    for (const b of all) if (!out.length || out[out.length - 1].time !== b.time) out.push(b);
    return out;
  }

  B.btData = { parseKlineCsv, inferInterval, parseArchiveName, archivePlan, dailyPlanForMonth, mergeBars, ymd, ym };
  if (typeof module !== "undefined") module.exports = B.btData;
})();
