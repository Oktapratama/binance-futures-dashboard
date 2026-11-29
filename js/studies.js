/* Menjalankan analisis untuk pair aktif lalu menggambar Order Block, Quasimodo, Fibonacci otomatis,
   EMA 50/200, dan badge bias. Dihitung ulang saat data dimuat, saat candle live berubah
   (maks. 2x per detik), dan saat pengaturan berubah. */
(() => {
  "use strict";
  const B = window.BFT, app = B.app, ov = B.overlay, U = ov.util;
  const fmt = app.fmtPrice;
  const RGB = { bull: "14,203,129", bear: "246,70,93", qmBull: "0,188,212", qmBear: "255,152,0", gold: "240,185,11", fib: "160,170,190" };

  let res = null, timer = null, lastRun = 0;

  function run() {
    clearTimeout(timer); timer = null; lastRun = Date.now();
    const bars = app.getBars();
    res = bars.length > 30 ? B.analysis.run(bars, B.settings.get()) : null;
    syncEma(); badge(); ov.invalidate();
    if (res) B.emit("analysis", { res, bars, symbol: app.getSymbol(), interval: app.getInterval() });
  }
  function schedule() {
    if (timer) return;
    timer = setTimeout(run, Math.max(0, 500 - (Date.now() - lastRun)));
  }
  B.on("bars", run);
  B.on("bar", schedule);
  B.on("settings", run);

  // ---------- EMA 50 / 200 ----------
  let e50s = null, e200s = null;
  function syncEma() {
    if (!B.settings.get().ema.on) {
      if (e50s) { app.chart.removeSeries(e50s); app.chart.removeSeries(e200s); e50s = e200s = null; }
      return;
    }
    if (!e50s) {
      const o = { lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, autoscaleInfoProvider: () => null };
      e50s = app.chart.addLineSeries({ ...o, color: "rgba(240,185,11,.85)" });
      e200s = app.chart.addLineSeries({ ...o, color: "rgba(179,136,255,.85)" });
    }
    if (!res) { e50s.setData([]); e200s.setData([]); return; }
    const bars = app.getBars();
    const d = (arr) => {
      const out = [];
      for (let i = 0; i < arr.length; i++) if (isFinite(arr[i])) out.push({ time: bars[i].time, value: arr[i] });
      return out;
    };
    e50s.setData(d(res.ema50)); e200s.setData(d(res.ema200));
  }

  // ---------- badge bias pair aktif ----------
  function badge() {
    const el = document.getElementById("biasBadge");
    if (!B.settings.get().bias.on || !res) { el.classList.add("hidden"); return; }
    const b = res.bias;
    el.className = "bias-badge " + b.label.toLowerCase();
    el.textContent = `${b.label} ${b.score > 0 ? "+" : ""}${b.score}`;
    el.title = `Bias ${app.getSymbol()} ${app.getInterval()} — skor ${b.score} (rentang -${b.max}..+${b.max})\n` +
      b.reasons.join("\n") + "\n\nAlat bantu analisis, bukan saran finansial.";
  }

  // ---------- painter ----------
  function paintOB(ctx, c, W) {
    const s = B.settings.get().ob;
    for (const o of B.orderblock.visible(res.obs, s)) {
      const x1 = c.indexToX(o.i), x2 = o.mitI != null ? c.indexToX(o.mitI) : W;
      const y1 = c.priceToY(o.top), y2 = c.priceToY(o.bottom);
      if (x1 == null || x2 == null || y1 == null || y2 == null) continue;
      const rgb = o.dir === 1 ? RGB.bull : RGB.bear, mit = o.mitI != null;
      ctx.fillStyle = `rgba(${rgb},${mit ? 0.05 : 0.15})`;
      ctx.fillRect(x1, y1, x2 - x1, y2 - y1);
      ctx.strokeStyle = `rgba(${rgb},${mit ? 0.3 : 0.7})`;
      ctx.lineWidth = 1; ctx.setLineDash(mit ? [3, 3] : []);
      ctx.strokeRect(x1 + 0.5, y1 + 0.5, x2 - x1, y2 - y1);
      if (Math.abs(y2 - y1) >= 9 || !mit) {
        U.text(ctx, `${o.dir === 1 ? "Bull" : "Bear"} OB${mit ? " ✕" : ""}`, Math.max(x1, 0) + 4, Math.min(y1, y2) + 7,
          { color: `rgba(${rgb},${mit ? 0.5 : 1})` });
      }
    }
  }

  function paintQM(ctx, c, W) {
    const max = B.settings.get().qm.max;
    const list = res.qms.slice().sort((a, b) => b.pts[3].i - a.pts[3].i).slice(0, max);
    for (const q of list) {
      const rgb = q.dir === 1 ? RGB.qmBull : RGB.qmBear, dead = q.status === "invalid";
      const P = q.pts.map((p) => ({ x: c.indexToX(p.i), y: c.priceToY(p.price), hi: p.type === "H" }));
      if (P.some((p) => p.x == null || p.y == null)) continue;
      const xe = q.endI != null ? c.indexToX(q.endI) : W;
      const yt = c.priceToY(q.top), yb = c.priceToY(q.bottom);

      // zona entry
      ctx.fillStyle = `rgba(${rgb},${dead ? 0.04 : 0.13})`;
      ctx.fillRect(P[0].x, yt, xe - P[0].x, yb - yt);
      // garis level QM
      ctx.strokeStyle = `rgba(${rgb},${dead ? 0.35 : 0.95})`; ctx.lineWidth = 1; ctx.setLineDash([6, 4]);
      U.line(ctx, P[0].x, P[0].y, xe, P[0].y);
      // zigzag pola
      ctx.setLineDash([]); ctx.lineWidth = 1.5; ctx.strokeStyle = `rgba(${rgb},${dead ? 0.3 : 0.75})`;
      ctx.beginPath(); P.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.stroke();
      // titik + nama swing
      const names = q.dir === -1 ? ["H", "L", "HH", "LL"] : ["L", "H", "LL", "HH"];
      P.forEach((p, i) => {
        ctx.fillStyle = `rgba(${rgb},${dead ? 0.4 : 1})`;
        ctx.beginPath(); ctx.arc(p.x, p.y, 3, 0, Math.PI * 2); ctx.fill();
        U.text(ctx, names[i], p.x, p.y + (p.hi ? -10 : 10), { align: "center", color: `rgba(${rgb},${dead ? 0.5 : 1})` });
      });
      const st = q.status === "tested" ? " · tested" : dead ? " · invalid" : "";
      U.text(ctx, `QM ${q.dir === 1 ? "Bullish" : "Bearish"}${st} ${fmt(q.level)}`, Math.max(P[3].x, P[0].x) + 8,
        P[0].y + (q.dir === -1 ? -9 : 9), { color: dead ? "#9aa3b2" : "#0b0e11", bg: `rgba(${rgb},${dead ? 0.25 : 0.9})` });
    }
  }

  function paintFib(ctx, c, W) {
    const f = res.fib;
    const xs = c.indexToX(Math.min(f.start.i, f.end.i));
    if (xs == null) return;
    const y = (p) => c.priceToY(p);
    const g1 = f.levels.find((l) => l.r === 0.618), g2 = f.levels.find((l) => l.r === 0.65);
    const yg1 = y(g1.price), yg2 = y(g2.price);
    ctx.fillStyle = `rgba(${RGB.gold},.18)`;
    ctx.fillRect(xs, Math.min(yg1, yg2), W - xs, Math.abs(yg2 - yg1));
    ctx.lineWidth = 1;
    const gUpper = yg1 < yg2 ? 0.618 : 0.65; // label golden pocket: atas di atas garis, bawah di bawah garis
    for (const l of f.levels) {
      const yy = y(l.price); if (yy == null) continue;
      const gold = l.r === 0.618 || l.r === 0.65;
      ctx.strokeStyle = gold ? `rgba(${RGB.gold},.9)` : `rgba(${RGB.fib},.5)`;
      ctx.setLineDash(l.r === 0 || l.r === 1 ? [] : [4, 3]);
      U.line(ctx, xs, yy, W, yy);
      const below = gold && l.r !== gUpper;
      const txt = `${l.r} (${fmt(l.price)})${gold && !below ? " · Golden pocket" : ""}`;
      U.text(ctx, txt, W - 6, yy + (below ? 7 : -7), { align: "right", color: gold ? `rgb(${RGB.gold})` : "#9aa3b2" });
    }
    const a = { x: c.indexToX(f.start.i), y: y(f.start.price) }, b = { x: c.indexToX(f.end.i), y: y(f.end.price) };
    ctx.setLineDash([2, 4]); ctx.strokeStyle = `rgba(${RGB.fib},.7)`;
    U.line(ctx, a.x, a.y, b.x, b.y);
    U.text(ctx, `Auto Fib ${f.dir === 1 ? "▲ leg naik" : "▼ leg turun"}`, a.x + 4, a.y + (f.dir === 1 ? 10 : -10), { color: "#9aa3b2" });
  }

  ov.add((ctx, c) => {
    if (!res) return;
    const s = B.settings.get(), W = c.paneW();
    if (s.fib.on && res.fib) paintFib(ctx, c, W);
    if (s.ob.on) paintOB(ctx, c, W);
    if (s.qm.on) paintQM(ctx, c, W);
  });

  B.studies = { get: () => res, run };
})();
