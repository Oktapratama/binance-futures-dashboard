/* Sinyal strategi di chart Trading ("Terapkan ke Trading" dari Backtest), sampai 5 strategi sekaligus.
   Memakai mesin yang sama dengan Backtest (B.btInd.positions), hanya pada candle yang sudah tutup.
   Strategi yang timeframe-nya sama dengan chart memakai candle chart; yang lain mengambil candle sendiri
   (B.klines) untuk pair aktif, jadi alert semua strategi tetap jalan walau chart di timeframe lain.
   Tampilan dibuat ringkas: satu chip di pojok chart (klik untuk daftar), dan hanya SATU strategi fokus
   yang menggambar garis Entry/SL + panah sinyal. Hanya sinyal: tidak ada order otomatis. */
(() => {
  "use strict";
  const isBrowser = typeof window !== "undefined" && typeof document !== "undefined";
  const B = typeof window !== "undefined" ? (window.BFT = window.BFT || {}) : {};
  const IND = B.btInd || (typeof require === "function" ? require("./bt-ind.js") : null);
  const MIN_BARS = 250;

  // Fungsi murni. bars: candle chart; opts.lastClosed = true bila candle terakhir sudah tutup.
  // Candle yang belum tutup hanya dipakai harga open-nya (harga masuk sinyal dari candle sebelumnya).
  function state(bars, key, params, opts) {
    const lastClosed = !!(opts && opts.lastClosed);
    const closed = lastClosed ? bars : bars.slice(0, -1);
    if (closed.length < MIN_BARS) return { status: "few", pos: null, last: [], closedTime: null };
    const L = closed[closed.length - 1];
    const nextOpen = lastClosed ? L.close : bars[bars.length - 1].open;
    const nextTime = lastClosed ? L.time + (L.time - closed[closed.length - 2].time) : bars[bars.length - 1].time;
    const ext = closed.concat([{ time: nextTime, open: nextOpen, high: nextOpen, low: nextOpen, close: nextOpen }]);
    const ps = IND.positions(ext, key, params).map((p) => ({
      dir: p.dir, entry: p.entry, sl: p.sl, res: p.res,
      entryTime: ext[p.fi].time,
      sigTime: ext[p.fi - 1].time, // candle yang memberi sinyal entry
      exit: p.xi < 0 ? null : p.exit,
      exitTime: p.xi < 0 ? null : ext[p.xi].time,
      exitSigTime: p.xi < 0 ? null : p.res === "SL" ? ext[p.xi].time : ext[p.xi - 1].time,
    }));
    const open = ps.length && ps[ps.length - 1].res === "OPEN" ? ps[ps.length - 1] : null;
    return {
      status: "ok",
      pos: open && { dir: open.dir, entryTime: open.entryTime, entry: open.entry, sl: open.sl },
      last: ps.slice(-20),
      closedTime: L.time,
    };
  }

  // Ukuran posisi (notional $) untuk risiko riskPct% dari modal, dibatasi leverage maksimum.
  function size(entry, sl, capital, riskPct, maxLev) {
    const dist = Math.abs(entry - sl) / entry;
    if (!(dist > 0)) return 0;
    const n = (capital * riskPct) / 100 / dist;
    return maxLev > 0 ? Math.min(n, capital * maxLev) : n;
  }

  // Saran margin & leverage (isolated). Ukuran posisi tetap dari risiko; leverage hanya menentukan margin yang dikunci.
  // Leverage dipilih supaya harga likuidasi minimal 2× jarak SL dari entry (mmr = maintenance margin ±0,5%),
  // dibatasi maxLev (default 5x). Margin = notional ÷ leverage.
  const MMR = 0.005;
  function plan(entry, sl, capital, riskPct, maxLev) {
    const dist = Math.abs(entry - sl) / entry, dir = sl < entry ? 1 : -1;
    const notional = size(entry, sl, capital, riskPct, maxLev);
    if (!(notional > 0)) return null;
    const safe = Math.max(1, Math.floor(1 / (2 * dist + MMR)));
    const lev = Math.max(1, Math.min(safe, maxLev > 0 ? maxLev : 5));
    const liq = entry * (1 - dir * (1 / lev - MMR));
    return { notional, lev, margin: notional / lev, liq, safe, riskUsd: (capital * riskPct) / 100 };
  }

  // Data tersimpan (bft_live_strat) -> bentuk baru { list, capital, riskPct, maxLev, focus, lines }.
  // Bentuk lama (satu strategi { key, params, itv, ... }) otomatis menjadi daftar berisi satu.
  const MAX = 5;
  function normalize(v) {
    if (!v || typeof v !== "object") return null;
    const base = { capital: v.capital || 1000, riskPct: v.riskPct || 1, maxLev: v.maxLev || 0, focus: v.focus || null, lines: v.lines !== false };
    const raw = Array.isArray(v.list) ? v.list : v.key ? [v] : [];
    const list = [];
    for (const x of raw) if (x && x.key && x.itv && !list.some((y) => y.key === x.key)) list.push({ key: x.key, params: { ...(x.params || {}) }, itv: x.itv, since: x.since || 0 });
    return list.length ? { ...base, list: list.slice(0, MAX), focus: list.some((x) => x.key === base.focus) ? base.focus : list[0].key } : null;
  }
  // Ringkasan untuk chip: jumlah LONG / SHORT / netral.
  function summary(results) {
    const o = { long: 0, short: 0, flat: 0 };
    for (const r of results) { if (r && r.pos) r.pos.dir === 1 ? o.long++ : o.short++; else o.flat++; }
    return o;
  }

  const api = { state, size, plan, normalize, summary, MIN_BARS, MAX };
  B.liveSignal = api;
  if (typeof module !== "undefined") module.exports = api;
  if (!isBrowser || !B.app || !B.app.candles) return;

  // ================= UI (Trading) =================
  const app = B.app, S = B.btStrats, SEC = (B.ta && B.ta.SEC) || { "1h": 3600, "4h": 14400, "1d": 86400 };
  let cur = normalize(B.store.get("live_strat", null));
  // Waktu strategi diterapkan (ms): rekap tab Sinyal hanya mencatat entry setelah ini. Data lama tanpa waktu = mulai sekarang.
  if (cur && cur.list.some((x) => !x.since)) { for (const x of cur.list) if (!x.since) x.since = Date.now(); B.store.set("live_strat", cur); }
  // Strategi yang sama persis (key, TF, parameter) mempertahankan waktu diterapkan lamanya.
  function stamp(list) {
    const now = Date.now();
    return list.map((x) => {
      const old = cur && cur.list.find((y) => y.key === x.key && y.itv === x.itv && JSON.stringify(y.params) === JSON.stringify(x.params || {}));
      return { ...x, since: old ? old.since : now };
    });
  }
  let open = B.store.get("live_open", false) === true;
  const res = {};          // key -> hasil state() + { src, err }
  const cache = {};        // `${sym}@${itv}` -> { bars, next (ms candle berikut tutup), busy }
  let lines = [], lastNewBar = 0;

  const box = document.createElement("div");
  box.className = "sig-box hidden";
  app.container.appendChild(box);
  box.addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]"); if (!b || !cur) return;
    const k = b.dataset.k, a = b.dataset.act;
    if (a === "toggle") { open = !open; B.store.set("live_open", open); draw(); }
    else if (a === "focus") { cur.focus = k; save(); const s = cur.list.find((x) => x.key === k); if (s && s.itv !== app.getInterval()) app.open(app.getSymbol(), s.itv); else draw(); }
    else if (a === "del") { cur.list = cur.list.filter((x) => x.key !== k); delete res[k]; if (!cur.list.length) return off(); if (cur.focus === k) cur.focus = cur.list[0].key; save(); draw(); }
    else if (a === "lines") { cur.lines = !cur.lines; save(); draw(); }
    else if (a === "off") off();
    else if (a === "scope" && B.sigScan && B.sigScan.setScope) { const v = b.dataset.v; B.sigScan.setScope(v === "all" ? "all" : +v); }
  });

  const fmtP = (p) => app.fmtPrice(p);
  const usd = (n) => "$" + Math.round(n).toLocaleString("id-ID");
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  function fmtDate(t) {
    const d = new Date(t * 1000), p = (x) => String(x).padStart(2, "0");
    return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  const nameOf = (s) => (S ? S.label(s.key, s.params) : s.key);
  const save = () => B.store.set("live_strat", cur);

  // Strategi yang digambar di chart: fokus pilihan user bila TF-nya sama dengan chart, selain itu strategi pertama yang TF-nya sama.
  function focused() {
    if (!cur) return null;
    const tf = app.getInterval(), f = cur.list.find((x) => x.key === cur.focus);
    return f && f.itv === tf ? f : cur.list.find((x) => x.itv === tf) || null;
  }

  // ---- hitung ----
  function compute(s, opts) {
    const sym = app.getSymbol();
    let bars, src;
    if (s.itv === app.getInterval()) { bars = app.getBars(); src = "chart"; }
    else { const c = cache[sym + "@" + s.itv]; if (!c || !c.bars) { res[s.key] = { status: "load" }; return; } bars = c.bars; src = "rest"; }
    if (!bars.length) { res[s.key] = { status: "load" }; return; }
    const r = state(bars, s.key, s.params, src === "chart" ? opts : null);
    res[s.key] = { ...r, src };
    const J = B.sigJournal;
    if (J && J.record) J.record(sym, s.itv, s, r, bars);
    if (opts && opts.alert) alertNew(s, r);
  }
  async function fetchTf(itv, alert) {
    const sym = app.getSymbol(), k = sym + "@" + itv, c = cache[k] || (cache[k] = {});
    if (c.busy || !B.klines) return;
    c.busy = true;
    try {
      const bars = await B.klines.fetch(sym, itv, 500);
      if (sym !== app.getSymbol()) return;
      c.bars = bars; c.err = null;
      const L = bars[bars.length - 1];
      c.next = L ? (L.time + (SEC[itv] || 3600)) * 1000 : Date.now() + 60e3;
    } catch (e) { c.err = e; c.next = Date.now() + (e.rate ? e.wait * 1000 : 60e3); }
    finally { c.busy = false; }
    if (!cur) return;
    for (const s of cur.list) if (s.itv === itv && s.itv !== app.getInterval()) { compute(s, alert ? { alert: true } : null); if (c.err && !c.bars) res[s.key] = { status: "err" }; }
    draw();
  }
  function refreshAll(opts) {
    if (!cur) return draw();
    const tf = app.getInterval(), sym = app.getSymbol();
    for (const s of cur.list) {
      if (s.itv === tf) compute(s, opts);
      else { const c = cache[sym + "@" + s.itv]; if (c && c.bars) compute(s); else { res[s.key] = { status: "load" }; fetchTf(s.itv, false); } }
    }
    draw();
  }

  // ---- gambar ----
  function clearChart() {
    for (const l of lines) { try { app.candles.removePriceLine(l); } catch {} }
    lines = [];
    if (B.markers) B.markers.clear("signal");
  }
  // Posisi selesai terakhir, mis. " · sebelumnya: LONG +3,2%" (merah/hijau, "SL" bila kena SL).
  function prevText(r) {
    const done = r.last.filter((p) => p.exitTime);
    const p = done[done.length - 1]; if (!p) return "";
    const pct = ((p.exit - p.entry) / p.entry) * p.dir * 100;
    return ` <span class="sig-prev" title="Posisi sebelumnya: ${fmtDate(p.entryTime)} → ${fmtDate(p.exitTime)}, masuk ${fmtP(p.entry)}, keluar ${fmtP(p.exit)}">· sebelumnya: ${p.dir === 1 ? "LONG" : "SHORT"} <span class="${pct >= 0 ? "up" : "down"}">${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%</span>${p.res === "SL" ? " (SL)" : ""}</span>`;
  }
  // Target TP1 (50% di 2R) dan apakah sudah kena (dari tab Sinyal bila posisi ini tercatat).
  function tpInfo(s, r) {
    const p = r.pos, price = p.entry + p.dir * 2 * Math.abs(p.entry - p.sl);
    const it = B.sigJournal && B.sigJournal.find ? B.sigJournal.find(`${app.getSymbol()}@${s.itv}@${s.key}@${p.entryTime}`) : null;
    return { price, hit: !!(it && it.tp1), skip: it && it.skip ? it.skip : null };
  }
  function rowText(s, r) {
    if (!r || r.status === "load") return `<span class="muted">memuat…</span>`;
    if (r.status === "err") return `<span class="sig-warn">gagal ambil candle ${s.itv}, dicoba lagi</span>`;
    if (r.status === "few") return `<span class="sig-warn">data belum cukup</span>`;
    if (!r.pos) return `<span class="muted">netral · tunggu sinyal</span>${prevText(r)}`;
    const L = r.pos.dir === 1, m = plan(r.pos.entry, r.pos.sl, cur.capital, cur.riskPct, cur.maxLev);
    const tip = m ? `Isolated ${m.lev}x: margin ${usd(m.margin)} untuk posisi ${usd(m.notional)}. Rugi bila kena SL ±${usd(m.riskUsd)} (${cur.riskPct}% modal). Perkiraan likuidasi ${fmtP(m.liq)}, jauh di luar SL ${fmtP(r.pos.sl)}.` : "";
    const t = tpInfo(s, r);
    return `<span class="${L ? "up" : "down"}">${L ? "LONG" : "SHORT"}</span> <span class="muted">${fmtDate(r.pos.entryTime)}</span> · ${fmtP(r.pos.entry)} · SL ${fmtP(t.hit ? r.pos.entry : r.pos.sl)}` +
      (t.hit ? ` · <span class="up" title="TP1 50% kena di ${fmtP(t.price)}, SL sisa digeser ke entry">TP1 ✓</span>` : ` · <span title="Ambil 50% di 2R, lalu geser SL ke entry">TP1 ${fmtP(t.price)}</span>`) +
      (t.skip ? ` · <span class="sig-warn" title="Trading plan: maks 1 posisi per pair, maks 6 posisi terbuka. ${t.skip}">dilewati (plan)</span>` : m ? ` · <span class="sig-plan" title="${tip}">posisi ${usd(m.notional)} · <b>${m.lev}x</b> · margin <b>${usd(m.margin)}</b></span>` : "") + prevText(r);
  }
  // Ringkasan modal untuk semua posisi terbuka: margin terpakai & total risiko.
  function footPlan() {
    let margin = 0, n = 0;
    for (const s of cur.list) { const r = res[s.key]; if (!r || !r.pos) continue; const m = plan(r.pos.entry, r.pos.sl, cur.capital, cur.riskPct, cur.maxLev); if (m) { margin += m.margin; n++; } }
    const base = `Modal ${usd(cur.capital)} · risiko ${cur.riskPct}%/posisi · isolated`;
    return n ? `${base} · ${n} posisi: margin ${usd(margin)}, risiko total ${+(n * cur.riskPct).toFixed(2)}%` : base;
  }
  function draw() {
    clearChart();
    if (!cur) { box.classList.add("hidden"); return; }
    const f = focused(), sm = summary(cur.list.map((s) => res[s.key]));
    if (f && cur.lines) {
      const r = res[f.key];
      if (r && r.status === "ok") {
        const first = (app.getBars()[0] || {}).time || 0, mk = [];
        for (const p of r.last.slice(-10)) {
          const L = p.dir === 1;
          if (p.entryTime >= first) mk.push({ time: p.entryTime, position: L ? "belowBar" : "aboveBar", shape: L ? "arrowUp" : "arrowDown", color: L ? "rgba(14,203,129,.85)" : "rgba(246,70,93,.85)", size: 0.7 });
          if (p.exitTime && p.exitTime >= first) mk.push({ time: p.exitTime, position: L ? "aboveBar" : "belowBar", shape: "circle", color: "rgba(201,162,39,.8)", size: 0.5 });
        }
        if (B.markers) B.markers.set("signal", mk);
        if (r.pos) {
          lines.push(app.candles.createPriceLine({ price: r.pos.entry, color: "rgba(138,148,166,.7)", lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: "" }));
          const t = tpInfo(f, r);
          lines.push(app.candles.createPriceLine({ price: t.hit ? r.pos.entry : r.pos.sl, color: "rgba(246,70,93,.7)", lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: t.hit ? "SL (entry)" : "SL" }));
          if (!t.hit) lines.push(app.candles.createPriceLine({ price: t.price, color: "rgba(14,203,129,.6)", lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: "TP1 50%" }));
        }
      }
    }
    const n = cur.list.length;
    const chip = `<button class="sig-chip" data-act="toggle" title="Klik untuk ${open ? "menutup" : "membuka"} daftar strategi">📈 ${n === 1 ? esc(nameOf(cur.list[0])) + " " + cur.list[0].itv : n + " strategi"}` +
      ` <span class="up">${sm.long}▲</span> <span class="down">${sm.short}▼</span> <span class="muted">${sm.flat}–</span>${f ? ` <span class="muted">· chart: ${esc(nameOf(f))}</span>` : ""} ${open ? "▾" : "▴"}</button>`;
    let list = "";
    if (open) {
      list = `<div class="sig-list">` + cur.list.map((s) => {
        const isF = f && f.key === s.key;
        return `<div class="sig-row${isF ? " on" : ""}"><button class="sig-name" data-act="focus" data-k="${s.key}" title="${s.itv === app.getInterval() ? "Gambar strategi ini di chart" : "Pindah chart ke " + s.itv + " dan gambar strategi ini"}">${isF ? "◉" : "○"} ${esc(nameOf(s))} <span class="bt-tf">${s.itv}</span></button>` +
          `<span class="sig-stat">${rowText(s, res[s.key])}</span><button class="sig-x" data-act="del" data-k="${s.key}" title="Hapus strategi ini">✕</button></div>`;
      }).join("") +
        `<div class="sig-foot"><span class="muted">${footPlan()}</span>` +
        `<button data-act="lines">${cur.lines ? "Sembunyikan garis" : "Tampilkan garis"}</button><button data-act="off">Matikan semua</button></div>` +
        (B.sigScan && B.sigScan.statusHtml ? B.sigScan.statusHtml() : "") + `</div>`;
    }
    box.innerHTML = list + chip;
    box.classList.remove("hidden");
  }

  // Alert hanya untuk event di candle yang baru tutup, sekali per pair+TF+strategi (bft_live_alerted).
  function alertNew(s, r) {
    if (!B.alerts || r.status !== "ok") return;
    const sym = app.getSymbol(), k = sym + "@" + s.itv + "@" + s.key, done = B.store.get("live_alerted", {}) || {};
    if ((done[k] || 0) >= r.closedTime) return;
    const title = `Sinyal ${nameOf(s)} · ${s.itv}`;
    let fired = false;
    for (const p of r.last) {
      // posisi yang dicatat di tab Sinyal sudah diberi alert "Tutup" sendiri (aturan 50% di 2R)
      if (p.exitSigTime === r.closedTime && !(B.sigJournal && B.sigJournal.has && B.sigJournal.has(`${sym}@${s.itv}@${s.key}@${p.entryTime}`))) {
        B.alerts.fire({ kind: "info", title, body: `${B.sigJournal && B.sigJournal.clock ? "pukul " + B.sigJournal.clock(Date.now() / 1000) + " · " : ""}${sym} keluar ${p.dir === 1 ? "LONG" : "SHORT"} (${p.res === "SL" ? "kena SL" : "sinyal keluar"}) di ${fmtP(p.exit)}`, sym, tf: s.itv });
        fired = true;
      }
      if (p.sigTime === r.closedTime) {
        const tx = B.sigJournal && B.sigJournal.entryText ? B.sigJournal.entryText(sym, s.itv, s.key, p) : { at: "", skip: null };
        B.alerts.fire({ kind: tx.skip ? "info" : p.dir === 1 ? "up" : "down", title, body: `${tx.at ? tx.at + " · " : ""}${sym} ${p.dir === 1 ? "LONG" : "SHORT"} di ${fmtP(p.entry)}, SL ${fmtP(p.sl)}${tx.skip ? ` · DILEWATI (trading plan): ${tx.skip}` : ""}`, sym, tf: s.itv });
        fired = true;
      }
    }
    if (fired) { done[k] = r.closedTime; B.store.set("live_alerted", done); }
  }

  function goTrading(sym, itv) {
    if (B.backtest && B.backtest.getMode() !== "trade") B.backtest.setMode("trade");
    const s = sym && app.getPairs().has(sym) ? sym : app.getSymbol();
    if (s !== app.getSymbol() || app.getInterval() !== itv) app.open(s, itv);
  }
  // Tambah / perbarui satu strategi (dari tombol Terapkan per strategi).
  function apply(st) {
    const prev = cur ? cur.list.filter((x) => x.key !== st.key) : [];
    cur = normalize({ ...(cur || {}), capital: st.capital || (cur && cur.capital), riskPct: st.riskPct || (cur && cur.riskPct), maxLev: st.maxLev || (cur && cur.maxLev),
      list: [...prev, ...stamp([{ key: st.key, params: { ...st.params }, itv: st.itv }])].slice(-MAX), focus: st.key, lines: cur ? cur.lines : true });
    save();
    goTrading(st.sym, st.itv);
    refreshAll();
    if (B.alerts) B.alerts.toast(`${nameOf(st)} ${st.itv} aktif (${cur.list.length} strategi). Sinyal baru muncul saat candle tutup.`, "info", { title: "Strategi diterapkan" });
  }
  // Ganti daftar dengan beberapa strategi sekaligus (Terapkan semua TOP 5).
  function applyAll(list, o) {
    o = o || {};
    cur = normalize({ capital: o.capital, riskPct: o.riskPct, maxLev: o.maxLev, list: stamp(list.map((x) => ({ ...x, params: { ...x.params } }))), lines: cur ? cur.lines : true });
    if (!cur) return;
    const tf = cur.list.some((x) => x.itv === app.getInterval()) ? app.getInterval() : cur.list[0].itv;
    cur.focus = cur.list.find((x) => x.itv === tf).key;
    save();
    goTrading(o.sym, tf);
    refreshAll();
    if (B.alerts) B.alerts.toast(`${cur.list.length} strategi aktif. Klik chip 📈 di pojok kiri bawah chart untuk melihat semua; garis di chart hanya untuk satu strategi (◉).`, "info", { title: "TOP 5 diterapkan" });
  }
  function off() {
    cur = null;
    for (const k in res) delete res[k];
    B.store.set("live_strat", null);
    draw();
  }

  B.on("bars", () => refreshAll());
  B.on("context", () => refreshAll());
  B.on("bar", (e) => {
    if (!cur) return;
    const mine = cur.list.filter((s) => s.itv === app.getInterval());
    if (!mine.length) return;
    if (e.closed) { for (const s of mine) compute(s, { lastClosed: true, alert: true }); draw(); }
    else if (e.bar.time > lastNewBar) { lastNewBar = e.bar.time; for (const s of mine) compute(s); draw(); }
  });
  // Strategi di TF lain: ambil ulang candle tak lama setelah candle TF itu tutup.
  setInterval(() => {
    if (!cur) return;
    const sym = app.getSymbol(), now = Date.now();
    for (const itv of new Set(cur.list.map((s) => s.itv))) {
      if (itv === app.getInterval()) continue;
      const c = cache[sym + "@" + itv];
      if (!c || (!c.busy && c.next && now >= c.next + 5000)) fetchTf(itv, true);
    }
  }, 15000);

  Object.assign(api, { apply, applyAll, off, redraw: () => draw(), list: () => (cur ? cur.list.slice() : []), current: () => cur, result: (k) => res[k] });
  refreshAll();
})();
