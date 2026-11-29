/* Canvas overlay di atas chart untuk indikator (OB, QM, Fib) dan drawing tools.
   Menyediakan konversi waktu/harga <-> piksel memakai API Lightweight Charts, lalu
   menggambar ulang otomatis saat chart digeser, di-zoom, di-resize, atau skala harga berubah. */
(() => {
  "use strict";
  const B = window.BFT, app = B.app;
  const chart = app.chart, series = app.candles, wrap = app.container, ts = chart.timeScale();

  const canvas = document.createElement("canvas");
  canvas.className = "overlay-canvas";
  wrap.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  const painters = [];
  let dirty = true, sig = "";

  const sec = () => B.ta.SEC[app.getInterval()] || 60;

  // waktu (detik, boleh pecahan / di luar data) -> indeks logical (boleh pecahan)
  function timeToLogical(t) {
    const bars = app.getBars(), n = bars.length;
    if (!n || t == null || !isFinite(t)) return null;
    const f = bars[0].time, l = bars[n - 1].time;
    if (t <= f) return (t - f) / sec();
    if (t >= l) return n - 1 + (t - l) / sec();
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (bars[mid].time <= t) lo = mid; else hi = mid; }
    return lo + (t - bars[lo].time) / (bars[hi].time - bars[lo].time);
  }
  function logicalToTime(L) {
    const bars = app.getBars(), n = bars.length;
    if (!n || L == null || !isFinite(L)) return null;
    if (L <= 0) return bars[0].time + L * sec();
    if (L >= n - 1) return bars[n - 1].time + (L - (n - 1)) * sec();
    const i = Math.floor(L);
    return bars[i].time + (L - i) * (bars[i + 1].time - bars[i].time);
  }

  const coords = {
    paneW: () => Math.max(0, wrap.clientWidth - chart.priceScale("right").width()),
    paneH: () => Math.max(0, wrap.clientHeight - ts.height()),
    indexToX: (i) => ts.logicalToCoordinate(i),
    timeToX(t) { const L = timeToLogical(t); return L == null ? null : ts.logicalToCoordinate(L); },
    xToTime(x) { const L = ts.coordinateToLogical(x); return L == null ? null : logicalToTime(L); },
    priceToY: (p) => series.priceToCoordinate(p),
    yToPrice: (y) => series.coordinateToPrice(y),
  };

  const FONT = "10px JetBrains Mono, Consolas, monospace";
  const util = {
    line(c, x1, y1, x2, y2) { c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); },
    // teks dengan baseline tengah; bg opsional
    text(c, s, x, y, o = {}) {
      c.font = o.font || FONT;
      c.textAlign = o.align || "left";
      c.textBaseline = "middle";
      if (o.bg) {
        const w = c.measureText(s).width, pad = 3, h = o.h || 14;
        const bx = c.textAlign === "right" ? x - w : c.textAlign === "center" ? x - w / 2 : x;
        c.fillStyle = o.bg; c.fillRect(bx - pad, y - h / 2, w + pad * 2, h);
      }
      c.fillStyle = o.color || "#d5dae3";
      c.fillText(s, x, y);
    },
    measure(s, font) { ctx.font = font || FONT; return ctx.measureText(s).width; },
    FONT,
  };

  function draw(w, h, dpr) {
    const W = Math.round(w * dpr), H = Math.round(h * dpr);
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W; canvas.height = H;
      canvas.style.width = w + "px"; canvas.style.height = h + "px";
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!app.getBars().length) return;
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, coords.paneW(), coords.paneH()); ctx.clip();
    for (const p of painters) {
      ctx.save();
      try { p(ctx, coords); } catch (e) { console.error("[overlay]", e); }
      ctx.restore();
    }
    ctx.restore();
  }

  // Loop ringan: hanya menggambar ulang bila ada perubahan tampilan (signature) atau invalidate().
  function frame() {
    const w = wrap.clientWidth, h = wrap.clientHeight, dpr = window.devicePixelRatio || 1;
    const bars = app.getBars();
    const r = ts.getVisibleLogicalRange();
    const ref = bars.length ? bars[bars.length - 1].close : 0;
    const s = [w, h, dpr, r ? r.from.toFixed(3) : "", r ? r.to.toFixed(3) : "",
      ref ? series.priceToCoordinate(ref) : "", ref ? series.priceToCoordinate(ref * 0.9) : "", coords.paneW()].join("|");
    if (dirty || s !== sig) { sig = s; dirty = false; draw(w, h, dpr); }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  B.on("bars", () => { dirty = true; });
  B.on("bar", () => { dirty = true; });

  B.overlay = {
    coords, util,
    add(fn) { painters.push(fn); dirty = true; },
    invalidate() { dirty = true; },
  };
})();
