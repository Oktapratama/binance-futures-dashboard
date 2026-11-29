/* Namespace bersama (window.BFT), event bus, penyimpanan, dan util analisis teknikal.
   Dimuat sebelum file lain. */
window.BFT = window.BFT || {};
(() => {
  "use strict";
  const B = window.BFT;

  // ---------- event bus ----------
  // Event: "bars" (data candle dimuat ulang), "bar" (candle live diperbarui),
  //        "context" (pair/timeframe berganti), "settings" (pengaturan indikator berubah)
  const handlers = {};
  B.on = (ev, fn) => { (handlers[ev] = handlers[ev] || []).push(fn); };
  B.emit = (ev, data) => {
    (handlers[ev] || []).forEach((fn) => { try { fn(data); } catch (e) { console.error("[BFT]", ev, e); } });
  };

  // ---------- localStorage (JSON, prefix bft_) ----------
  B.store = {
    get(k, def) {
      try { const v = localStorage.getItem("bft_" + k); return v == null ? def : JSON.parse(v); } catch { return def; }
    },
    set(k, v) { try { localStorage.setItem("bft_" + k, JSON.stringify(v)); return true; } catch { return false; } },
    del(k) { try { localStorage.removeItem("bft_" + k); } catch {} },
  };

  // ---------- util teknikal ----------
  const TA = (B.ta = {});
  TA.SEC = { "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400 };

  TA.ema = (vals, len) => {
    const out = new Array(vals.length).fill(NaN);
    if (vals.length < len) return out;
    let e = 0;
    for (let i = 0; i < len; i++) e += vals[i];
    e /= len; out[len - 1] = e;
    const k = 2 / (len + 1);
    for (let i = len; i < vals.length; i++) { e = vals[i] * k + e * (1 - k); out[i] = e; }
    return out;
  };

  TA.atr = (bars, len = 14) => {
    const out = new Array(bars.length).fill(NaN);
    let prev = NaN, sum = 0;
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i], pc = i ? bars[i - 1].close : b.close;
      const tr = Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc));
      if (i < len) { sum += tr; if (i === len - 1) out[i] = prev = sum / len; }
      else out[i] = prev = (prev * (len - 1) + tr) / len;
    }
    return out;
  };

  // Pivot high/low: high[i] tertinggi di jendela [i-len, i+len].
  // Pivot baru "terkonfirmasi" setelah len candle di kanannya selesai.
  TA.pivots = (bars, len) => {
    const out = [];
    for (let i = len; i < bars.length - len; i++) {
      const h = bars[i].high, l = bars[i].low;
      let isH = true, isL = true;
      for (let j = i - len; j <= i + len && (isH || isL); j++) {
        if (j === i) continue;
        const hj = bars[j].high, lj = bars[j].low;
        if (j < i ? hj >= h : hj > h) isH = false;
        if (j < i ? lj <= l : lj < l) isL = false;
      }
      if (isH) out.push({ i, type: "H", price: h, time: bars[i].time });
      if (isL) out.push({ i, type: "L", price: l, time: bars[i].time });
    }
    return out;
  };

  // Urutan swing bergantian H-L-H-L (dua swing sejenis berturut-turut -> ambil yang paling ekstrem).
  TA.alternate = (piv) => {
    const out = [];
    for (const p of piv) {
      const last = out[out.length - 1];
      if (last && last.type === p.type) {
        if (p.type === "H" ? p.price > last.price : p.price < last.price) out[out.length - 1] = { ...p };
      } else out.push({ ...p });
    }
    return out;
  };
})();
