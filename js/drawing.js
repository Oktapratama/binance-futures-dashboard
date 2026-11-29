/* Drawing tools ala TradingView: trendline, garis horizontal, ray, rectangle, fibonacci manual,
   long/short position (risk-reward), teks, penghapus, hapus semua.
   - Klik-klik (atau klik-tahan-geser) untuk membuat objek 2 titik.
   - Mode kursor: klik objek untuk memilih, geser badan/handle untuk memindah, Delete untuk menghapus,
     klik dua kali teks untuk mengubah. Esc membatalkan / kembali ke kursor.
   - Disimpan di localStorage per pair & per timeframe (kunci bft_draw_<PAIR>_<TF>). */
(() => {
  "use strict";
  const B = window.BFT, app = B.app, chart = app.chart, wrap = app.container;
  const c = B.overlay.coords, U = B.overlay.util, fmt = app.fmtPrice;
  const COLOR = "#4f8cff", SEL = "#f0b90b", ERASE = "#f6465d";
  const TEXT_FONT = "12px JetBrains Mono, Consolas, monospace";
  const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.65, 0.786, 1];

  const svg = (d) => `<svg viewBox="0 0 18 18" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const TOOLS = [
    { id: "cursor", title: "Pilih / geser objek (Esc)", icon: '<path d="M5 3l9 5.5-4.2 1.1L8 14z" fill="currentColor" stroke="none"/>' },
    { id: "trend", title: "Trendline", icon: '<path d="M3.5 14.5L14.5 3.5"/><circle cx="3.5" cy="14.5" r="1.6"/><circle cx="14.5" cy="3.5" r="1.6"/>' },
    { id: "hline", title: "Garis horizontal", icon: '<path d="M2 9h14"/><circle cx="9" cy="9" r="1.6"/>' },
    { id: "ray", title: "Ray", icon: '<path d="M3.5 13L17 5"/><circle cx="3.5" cy="13" r="1.6"/>' },
    { id: "rect", title: "Rectangle", icon: '<rect x="3" y="5" width="12" height="8" rx="1"/>' },
    { id: "fib", title: "Fibonacci retracement", icon: '<path d="M2 4h14M2 7.5h14M2 10.5h14M2 14h14"/><path d="M3 14L15 4" stroke-dasharray="1.5 2"/>' },
    { id: "long", title: "Long position (risk/reward)", icon: '<rect x="3" y="3" width="12" height="7" fill="rgba(14,203,129,.55)" stroke="none"/><rect x="3" y="10" width="12" height="5" fill="rgba(246,70,93,.55)" stroke="none"/>' },
    { id: "short", title: "Short position (risk/reward)", icon: '<rect x="3" y="3" width="12" height="5" fill="rgba(246,70,93,.55)" stroke="none"/><rect x="3" y="8" width="12" height="7" fill="rgba(14,203,129,.55)" stroke="none"/>' },
    { id: "text", title: "Teks", icon: '<path d="M4 4h10M9 4v11"/>' },
    { sep: true },
    { id: "alert", title: "Alert pada objek terpilih (A): garis horizontal, trendline/ray (diperpanjang ke kanan), long/short (target & stop)", icon: '<path d="M5 12.5V8a4 4 0 0 1 8 0v4.5l1.3 1.5H3.7z"/><path d="M7.5 15.5a1.6 1.6 0 0 0 3 0"/>' },
    { id: "eraser", title: "Penghapus (klik objek untuk menghapus)", icon: '<path d="M3 11.5l6-7 6 5-5 5.5H6.5z"/><path d="M6 8.5l6 5"/>' },
    { id: "clear", title: "Hapus semua gambar (pair & timeframe ini)", icon: '<path d="M3.5 5h11M7 5V3h4v2M5 5l1 10h6l1-10"/>' },
  ];
  const TWO_POINT = ["trend", "ray", "rect", "fib", "long", "short"];

  let objs = [], tool = "cursor", selId = null, hoverId = null, creating = null, drag = null, ctxKey = null;

  // ---------- simpan / muat ----------
  const keyNow = () => `draw_${app.getSymbol()}_${app.getInterval()}`;
  function load() {
    ctxKey = keyNow();
    const v = B.store.get(ctxKey, []);
    objs = Array.isArray(v) ? v.filter((o) => o && o.type && Array.isArray(o.pts)) : [];
    selId = hoverId = null; creating = drag = null;
    B.overlay.invalidate();
  }
  function save() {
    if (!ctxKey) return;
    if (!objs.length) B.store.del(ctxKey);
    else if (!B.store.set(ctxKey, objs)) console.warn("[drawing] localStorage penuh, gambar tidak tersimpan");
    B.emit("drawings", { key: ctxKey });
  }
  B.on("context", load);

  // ---------- geometri ----------
  const S = (pt) => ({ x: c.timeToX(pt.t), y: c.priceToY(pt.p) });
  const valid = (...ps) => ps.every((p) => p && p.x != null && p.y != null && isFinite(p.x) && isFinite(p.y));
  const toPt = (x, y) => { const t = c.xToTime(x), p = c.yToPrice(y); return t == null || p == null ? null : { t, p }; };
  function distSeg(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    let t = L ? ((px - ax) * dx + (py - ay) * dy) / L : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }
  function extend(a, b, W, H) { // perpanjang a->b sampai jauh melewati pane (canvas di-clip)
    const dx = b.x - a.x, dy = b.y - a.y, m = Math.max(Math.abs(dx), Math.abs(dy));
    if (!m) return b;
    const k = (W + H) * 3 / m + 1;
    return { x: a.x + dx * k, y: a.y + dy * k };
  }
  function posGeom(o) {
    const a = S(o.pts[0]), b = S(o.pts[1]), yS = c.priceToY(o.sl);
    return { a, b, x1: Math.min(a.x, b.x), x2: Math.max(a.x, b.x), yE: a.y, yT: b.y, yS };
  }
  function textBox(o) {
    const a = S(o.pts[0]), w = U.measure(o.text, TEXT_FONT);
    return { x: a.x, y: a.y, w: w + 8, h: 18 };
  }
  function handles(o) {
    if (o.type === "hline" || o.type === "text") return [];
    if (o.type === "long" || o.type === "short") {
      const g = posGeom(o);
      return [{ k: "p0", x: g.a.x, y: g.yE }, { k: "tp", x: g.a.x, y: g.yT }, { k: "sl", x: g.a.x, y: g.yS }, { k: "w", x: g.b.x, y: g.yE }];
    }
    return o.pts.map((pt, i) => ({ k: i, ...S(pt) }));
  }
  function hitBody(o, x, y, W, H) {
    const T = 5;
    switch (o.type) {
      case "trend": { const a = S(o.pts[0]), b = S(o.pts[1]); return valid(a, b) && distSeg(x, y, a.x, a.y, b.x, b.y) <= T; }
      case "ray": { const a = S(o.pts[0]), b = S(o.pts[1]); if (!valid(a, b)) return false; const e = extend(a, b, W, H); return distSeg(x, y, a.x, a.y, e.x, e.y) <= T; }
      case "hline": { const yy = c.priceToY(o.pts[0].p); return yy != null && Math.abs(y - yy) <= T; }
      case "rect": {
        const a = S(o.pts[0]), b = S(o.pts[1]); if (!valid(a, b)) return false;
        return x >= Math.min(a.x, b.x) - T && x <= Math.max(a.x, b.x) + T && y >= Math.min(a.y, b.y) - T && y <= Math.max(a.y, b.y) + T;
      }
      case "fib": {
        const a = S(o.pts[0]), b = S(o.pts[1]); if (!valid(a, b)) return false;
        if (distSeg(x, y, a.x, a.y, b.x, b.y) <= T) return true;
        if (x < Math.min(a.x, b.x) - T || x > Math.max(a.x, b.x) + T) return false;
        return FIB_LEVELS.some((r) => Math.abs(y - c.priceToY(fibPrice(o, r))) <= T);
      }
      case "long": case "short": {
        const g = posGeom(o); if (!valid(g.a, g.b) || g.yS == null) return false;
        return x >= g.x1 && x <= g.x2 && y >= Math.min(g.yT, g.yS) && y <= Math.max(g.yT, g.yS);
      }
      case "text": { const t = textBox(o); return valid(t) && x >= t.x - 2 && x <= t.x + t.w && y >= t.y - t.h && y <= t.y + 2; }
    }
    return false;
  }
  function hit(x, y) {
    const W = c.paneW(), H = c.paneH();
    for (let n = objs.length - 1; n >= 0; n--) {
      const o = objs[n];
      for (const h of handles(o)) if (valid(h) && Math.hypot(h.x - x, h.y - y) <= 6) return { o, part: h.k };
      if (hitBody(o, x, y, W, H)) return { o, part: "body" };
    }
    return null;
  }
  // fib manual: titik pertama = level 1, titik kedua = level 0 (sama seperti TradingView)
  const fibPrice = (o, r) => o.pts[1].p + r * (o.pts[0].p - o.pts[1].p);

  // ---------- menggambar ----------
  function paintObj(ctx, o, W, H, sel, hov) {
    const col = tool === "eraser" && hov ? ERASE : sel ? SEL : COLOR;
    ctx.strokeStyle = col; ctx.lineWidth = hov || sel ? 2 : 1.5; ctx.setLineDash([]);
    switch (o.type) {
      case "trend": { const a = S(o.pts[0]), b = S(o.pts[1]); if (valid(a, b)) U.line(ctx, a.x, a.y, b.x, b.y); break; }
      case "ray": { const a = S(o.pts[0]), b = S(o.pts[1]); if (valid(a, b)) { const e = extend(a, b, W, H); U.line(ctx, a.x, a.y, e.x, e.y); } break; }
      case "hline": {
        const y = c.priceToY(o.pts[0].p); if (y == null) break;
        U.line(ctx, 0, y, W, y);
        U.text(ctx, fmt(o.pts[0].p), W - 4, y - 8, { align: "right", color: "#fff", bg: col });
        break;
      }
      case "rect": {
        const a = S(o.pts[0]), b = S(o.pts[1]); if (!valid(a, b)) break;
        ctx.fillStyle = "rgba(79,140,255,.12)";
        ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
        ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
        break;
      }
      case "fib": {
        const a = S(o.pts[0]), b = S(o.pts[1]); if (!valid(a, b)) break;
        const x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x);
        const y618 = c.priceToY(fibPrice(o, 0.618)), y65 = c.priceToY(fibPrice(o, 0.65));
        ctx.fillStyle = "rgba(240,185,11,.18)";
        ctx.fillRect(x1, Math.min(y618, y65), x2 - x1, Math.abs(y65 - y618));
        ctx.lineWidth = 1;
        const gUpper = y618 < y65 ? 0.618 : 0.65;
        for (const r of FIB_LEVELS) {
          const p = fibPrice(o, r), y = c.priceToY(p), gold = r === 0.618 || r === 0.65;
          ctx.strokeStyle = gold ? "rgba(240,185,11,.95)" : sel || hov ? col : "rgba(79,140,255,.75)";
          U.line(ctx, x1, y, x2, y);
          U.text(ctx, `${r} (${fmt(p)})`, x1 + 3, y + (gold && r !== gUpper ? 7 : -7), { color: gold ? "#f0b90b" : "#9aa3b2" });
        }
        ctx.setLineDash([3, 3]); ctx.strokeStyle = col;
        U.line(ctx, a.x, a.y, b.x, b.y);
        break;
      }
      case "long": case "short": {
        const g = posGeom(o); if (!valid(g.a, g.b) || g.yS == null) break;
        const w = g.x2 - g.x1, e = o.pts[0].p, tp = o.pts[1].p, sl = o.sl;
        ctx.fillStyle = "rgba(14,203,129,.2)"; ctx.fillRect(g.x1, Math.min(g.yE, g.yT), w, Math.abs(g.yT - g.yE));
        ctx.fillStyle = "rgba(246,70,93,.2)"; ctx.fillRect(g.x1, Math.min(g.yE, g.yS), w, Math.abs(g.yS - g.yE));
        ctx.strokeStyle = sel || hov ? col : "rgba(213,218,227,.7)"; ctx.lineWidth = 1;
        U.line(ctx, g.x1, g.yE, g.x2, g.yE);
        const pct = (v) => ((v - e) / e) * 100;
        const rr = Math.abs(e - sl) > 0 ? Math.abs(tp - e) / Math.abs(e - sl) : 0;
        const cx = g.x1 + w / 2;
        U.text(ctx, `Target ${fmt(tp)} (${pct(tp) >= 0 ? "+" : ""}${pct(tp).toFixed(2)}%)`, cx, g.yT + (g.yT < g.yE ? 9 : -9), { align: "center", color: "#fff", bg: "rgba(14,203,129,.85)" });
        U.text(ctx, `Stop ${fmt(sl)} (${pct(sl) >= 0 ? "+" : ""}${pct(sl).toFixed(2)}%)`, cx, g.yS + (g.yS > g.yE ? -9 : 9), { align: "center", color: "#fff", bg: "rgba(246,70,93,.85)" });
        U.text(ctx, `${o.type === "long" ? "Long" : "Short"} ${fmt(e)} · R:R ${rr.toFixed(2)}`, cx, g.yE, { align: "center", color: "#0b0e11", bg: "rgba(213,218,227,.9)" });
        break;
      }
      case "text": {
        const t = textBox(o); if (!valid(t)) break;
        U.text(ctx, o.text, t.x + 4, t.y - t.h / 2, { font: TEXT_FONT, color: "#e6e9ef", bg: "rgba(20,24,32,.75)", h: t.h });
        if (sel || hov) { ctx.lineWidth = 1; ctx.strokeRect(t.x - 2, t.y - t.h, t.w + 2, t.h); }
        break;
      }
    }
  }
  function paintHandles(ctx, o) {
    for (const h of handles(o)) {
      if (!valid(h)) continue;
      ctx.beginPath(); ctx.arc(h.x, h.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = "#141820"; ctx.fill();
      ctx.lineWidth = 1.5; ctx.setLineDash([]); ctx.strokeStyle = SEL; ctx.stroke();
    }
  }
  B.overlay.add((ctx) => {
    const W = c.paneW(), H = c.paneH();
    const list = creating ? objs.concat([creating.o]) : objs;
    for (const o of list) {
      const sel = o.id === selId || (creating && o === creating.o);
      ctx.save(); paintObj(ctx, o, W, H, sel, o.id === hoverId); ctx.restore();
      if (o.alert) bell(ctx, o, W);
      if (sel && tool === "cursor") paintHandles(ctx, o);
    }
    const s = objs.find((x) => x.id === selId), ab = alertBtn();
    if (ab) { ab.classList.toggle("on", !!(s && s.alert)); ab.classList.toggle("dim", !s || !ALERTABLE.includes(s.type)); }
  });

  // ---------- toolbar ----------
  const bar = document.getElementById("drawBar");
  bar.innerHTML = TOOLS.map((t) => (t.sep ? "<hr>" : `<button data-t="${t.id}" title="${t.title}">${svg(t.icon)}</button>`)).join("");
  bar.addEventListener("click", (e) => {
    const b = e.target.closest("[data-t]"); if (!b) return;
    const id = b.dataset.t;
    if (id === "alert") { toggleAlert(); return; }
    if (id === "clear") {
      if (objs.length && confirm(`Hapus semua ${objs.length} gambar di ${app.getSymbol()} ${app.getInterval()}?`)) {
        objs = []; selId = null; save(); B.overlay.invalidate();
      }
      return;
    }
    setTool(tool === id && id !== "cursor" ? "cursor" : id);
  });
  function setTool(t) {
    tool = t; creating = null;
    bar.querySelectorAll("[data-t]").forEach((b) => b.classList.toggle("on", b.dataset.t === t));
    wrap.classList.toggle("draw-mode", isDrawTool());
    wrap.classList.remove("hover-obj", "hover-erase");
    lock(false); B.overlay.invalidate();
  }

  // Kunci pan chart saat menggambar / menggeser objek (zoom roda mouse tetap aktif).
  let locked = null;
  function lock(on) {
    on = on || isDrawTool() || !!drag || !!creating;
    if (on === locked) return;
    locked = on;
    chart.applyOptions({
      handleScroll: { mouseWheel: true, pressedMouseMove: !on, horzTouchDrag: !on, vertTouchDrag: !on },
      handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: { time: !on, price: !on } },
    });
  }

  // ---------- alert pada objek ----------
  const ALERTABLE = ["hline", "trend", "ray", "long", "short"];
  const NAMES = { hline: "garis horizontal", trend: "trendline", ray: "ray", long: "long position", short: "short position" };
  function toggleAlert() {
    const o = objs.find((x) => x.id === selId), A = B.alerts;
    if (!o) { if (A) A.toast("Pilih dulu garis atau posisi dengan alat Kursor, lalu klik 🔔.", "info"); return; }
    if (!ALERTABLE.includes(o.type)) { if (A) A.toast("Alert hanya untuk garis horizontal, trendline, ray, dan long/short position.", "info"); return; }
    o.alert = !o.alert;
    save(); B.overlay.invalidate();
    if (A) A.toast(o.alert ? `🔔 Alert aktif: ${NAMES[o.type]} ${app.getSymbol()}` : `Alert ${NAMES[o.type]} dimatikan`, "info");
  }
  const alertBtn = () => bar.querySelector('[data-t="alert"]');
  function bell(ctx, o, W) {
    let x, y;
    if (o.type === "hline") { x = 8; y = c.priceToY(o.pts[0].p) - 9; }
    else if (o.type === "long" || o.type === "short") { const g = posGeom(o); x = g.x2 + 4; y = g.yE; }
    else { const b = S(o.pts[1]); x = b.x + 6; y = b.y - 8; }
    if (x == null || y == null || !isFinite(x) || !isFinite(y)) return;
    U.text(ctx, "🔔", Math.min(x, W - 14), y, { font: "11px sans-serif", color: "#f0b90b" });
  }

  // ---------- operasi objek ----------
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  function commit(o) {
    o.id = newId(); objs.push(o); selId = o.id; save(); setTool("cursor");
  }
  function remove(id) {
    objs = objs.filter((o) => o.id !== id);
    if (selId === id) selId = null;
    if (hoverId === id) hoverId = null;
    save(); B.overlay.invalidate();
  }

  function startCreate(p) {
    const pt = toPt(p.x, p.y); if (!pt) return;
    if (tool === "hline") { commit({ type: "hline", pts: [pt] }); return; }
    if (tool === "text") {
      const t = prompt("Teks:");
      if (t && t.trim()) commit({ type: "text", pts: [pt], text: t.trim().slice(0, 200) }); else setTool("cursor");
      return;
    }
    const o = { type: tool, pts: [pt, { ...pt }] };
    if (tool === "long" || tool === "short") o.sl = pt.p;
    creating = { o, x0: p.x, y0: p.y, moved: false };
    lock(true);
  }
  function updateCreate(p) {
    const pt = toPt(p.x, p.y); if (!pt) return;
    const o = creating.o;
    if (o.type === "long" || o.type === "short") {
      const e = o.pts[0].p, d = Math.abs(pt.p - e), s = o.type === "long" ? 1 : -1;
      o.pts[1] = { t: pt.t, p: e + s * d };
      o.sl = e - (s * d) / 2; // default R:R 2
    } else o.pts[1] = pt;
    if (Math.hypot(p.x - creating.x0, p.y - creating.y0) > 4) creating.moved = true;
  }
  function finishCreate(p) {
    updateCreate(p);
    const o = creating.o;
    creating = null;
    if (o.type === "long" || o.type === "short") { // klik tanpa geser -> ukuran default
      const sec = B.ta.SEC[app.getInterval()] || 60, e = o.pts[0].p, s = o.type === "long" ? 1 : -1;
      if (Math.abs(o.pts[1].t - o.pts[0].t) < sec * 2) o.pts[1].t = o.pts[0].t + sec * 20;
      if (Math.abs(o.pts[1].p - e) < e * 0.001) { o.pts[1].p = e * (1 + s * 0.02); o.sl = e * (1 - s * 0.01); }
    }
    commit(o);
  }
  function applyDrag(p) {
    const { o, part, orig } = drag, dx = p.x - drag.x0, dy = p.y - drag.y0;
    if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true;
    const shiftP = (price) => c.yToPrice(c.priceToY(price) + dy);
    if (part === "body") {
      o.pts = orig.pts.map((pt) => {
        if (o.type === "hline") return { t: pt.t, p: shiftP(pt.p) };
        const s = S(pt);
        return (valid(s) && toPt(s.x + dx, s.y + dy)) || pt;
      });
      if (orig.sl != null) o.sl = shiftP(orig.sl);
      return;
    }
    const pt = toPt(p.x, p.y); if (!pt) return;
    if (o.type === "long" || o.type === "short") {
      if (part === "p0") o.pts[0] = pt;
      else if (part === "tp") o.pts[1] = { t: o.pts[1].t, p: pt.p };
      else if (part === "sl") o.sl = pt.p;
      else if (part === "w") o.pts[1] = { t: pt.t, p: o.pts[1].p };
      return;
    }
    o.pts[part] = pt;
  }

  // ---------- mouse & keyboard ----------
  const isDrawTool = () => TWO_POINT.includes(tool) || tool === "hline" || tool === "text";
  const pos = (e) => { const r = wrap.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const inPane = (p) => p.x >= 0 && p.y >= 0 && p.x <= c.paneW() && p.y <= c.paneH();
  const wants = (p) => !!creating || (inPane(p) && app.getBars().length > 0 && (isDrawTool() || !!hit(p.x, p.y)));
  const swallow = (e) => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };

  // Fase capture pada wrapper: event yang kita pakai tidak diteruskan ke chart (supaya chart tidak ikut geser).
  wrap.addEventListener("pointerdown", (e) => {
    if (e.button === 0 && wants(pos(e))) { e.stopPropagation(); e.stopImmediatePropagation(); }
  }, true);
  wrap.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    const p = pos(e);
    if (creating) { swallow(e); finishCreate(p); return; }
    if (!inPane(p) || !app.getBars().length) return;
    if (isDrawTool()) { swallow(e); startCreate(p); return; }
    const h = hit(p.x, p.y);
    if (tool === "eraser") { if (h) { swallow(e); remove(h.o.id); } return; }
    if (h) {
      swallow(e);
      selId = h.o.id;
      drag = { o: h.o, part: h.part, x0: p.x, y0: p.y, orig: JSON.parse(JSON.stringify(h.o)), moved: false };
      lock(true);
    } else selId = null;
    B.overlay.invalidate();
  }, true);
  window.addEventListener("mousemove", (e) => {
    const p = pos(e);
    if (creating) { updateCreate(p); B.overlay.invalidate(); return; }
    if (drag) { applyDrag(p); B.overlay.invalidate(); return; }
    if (e.buttons) return;
    const h = inPane(p) && (tool === "cursor" || tool === "eraser") ? hit(p.x, p.y) : null;
    const id = h ? h.o.id : null;
    if (id !== hoverId) { hoverId = id; B.overlay.invalidate(); }
    wrap.classList.toggle("hover-obj", !!h && tool === "cursor");
    wrap.classList.toggle("hover-erase", !!h && tool === "eraser");
  }, true);
  window.addEventListener("mouseup", (e) => {
    if (creating && creating.moved) { finishCreate(pos(e)); return; }
    if (drag) { const moved = drag.moved; drag = null; lock(false); if (moved) save(); B.overlay.invalidate(); }
  }, true);
  wrap.addEventListener("dblclick", (e) => {
    if (tool !== "cursor") return;
    const p = pos(e), h = hit(p.x, p.y);
    if (!h) return;
    swallow(e);
    if (h.o.type === "text") {
      const t = prompt("Ubah teks:", h.o.text);
      if (t != null) { if (t.trim()) h.o.text = t.trim().slice(0, 200); else remove(h.o.id); save(); B.overlay.invalidate(); }
    }
  }, true);
  document.addEventListener("keydown", (e) => {
    const tag = (document.activeElement || {}).tagName || "";
    if (/INPUT|SELECT|TEXTAREA/.test(tag)) return;
    if (e.key === "Escape") { creating = null; selId = null; setTool("cursor"); }
    else if ((e.key === "Delete" || e.key === "Backspace") && selId) { e.preventDefault(); remove(selId); }
    else if ((e.key === "a" || e.key === "A") && selId && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); toggleAlert(); }
  });

  setTool("cursor");
  B.drawing = { setTool, list: () => objs };
})();
