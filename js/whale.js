/* Whale Tracker — hanya data publik Binance USDⓈ-M Futures (bukan data on-chain).
   1. Feed trade whale: stream <symbol>@aggTrade HANYA untuk pair aktif. Fill dengan waktu (T) dan sisi taker (m) yang sama
      digabung menjadi satu "trade" (satu market order besar biasanya terpecah menjadi beberapa aggTrade).
      m = true -> pembeli adalah maker -> taker JUAL. Trade dengan nilai >= threshold ditampilkan (default dari ⚙ Indikator,
      bisa di-override per pair di panel Whale) + marker kecil di chart.
   2. Akumulasi / distribusi: net beli whale − jual whale untuk 5m / 1h / 4h, dan garis CVD whale di pane bawah chart.
      Backfill dari REST /fapi/v1/aggTrades (bobot 20 per request, 1000 trade per request) dibatasi jumlah request
      (pengaturan "Backfill maks. request"). Untuk pair sangat ramai (mis. BTC) backfill hanya mencakup beberapa menit;
      cakupan data selalu ditampilkan.
   3. Posisi top trader (/futures/data/*), refresh tiap 5 menit, periode bisa dipilih, mini chart + tanda bila top trader
      dan ritel berlawanan arah.
   4. Alert: trade whale >= nilai alert dan delta whale 1h yang berbalik arah (masuk riwayat alert yang sudah ada).
   Semua request REST lewat B.pub (cache + berhenti otomatis saat Binance membalas 429/418). */
(() => {
  "use strict";
  const B = window.BFT, app = B.app, C = window.DASH_CONFIG;
  const $ = (id) => document.getElementById(id);
  const fmt = app.fmtPrice, big = app.fmtBig;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const DELAY = Math.max(150, C.WHALE_DELAY_MS ?? 300);   // jeda antar request backfill
  const STORE_MAX = 30000;                                  // trade disimpan per pair (memori)
  const KEEP_MS = 6 * 3600e3;                               // simpan maksimal 6 jam
  const WINDOWS = [["5m", 5 * 60e3], ["1h", 3600e3], ["4h", 4 * 3600e3]];
  const S = () => B.settings.get().whale;

  // ---------- REST publik: cache + rate limit (dipakai juga oleh liqzones.js) ----------
  const pub = (() => {
    const cache = new Map(), inflight = new Map();
    let blockedUntil = 0;
    async function get(path, ttl = 0) {
      const c = cache.get(path);
      if (c && ttl && Date.now() - c.at < ttl) return c.data;
      if (Date.now() < blockedUntil) {
        const e = new Error("rate limit Binance"); e.rate = true; e.wait = Math.ceil((blockedUntil - Date.now()) / 1000); throw e;
      }
      if (inflight.has(path)) return inflight.get(path);
      const p = (async () => {
        const res = await fetch(app.REST + path);
        if (res.status === 429 || res.status === 418) {
          const wait = +res.headers.get("Retry-After") || 60;
          blockedUntil = Date.now() + wait * 1000;
          const e = new Error("rate limit Binance"); e.rate = true; e.wait = wait; throw e;
        }
        if (!res.ok) throw new Error("HTTP " + res.status);
        const data = await res.json();
        if (ttl) {
          cache.set(path, { at: Date.now(), data });
          if (cache.size > 300) cache.delete(cache.keys().next().value);
        }
        return data;
      })();
      inflight.set(path, p);
      try { return await p; } finally { inflight.delete(path); }
    }
    return { get, blockedFor: () => Math.max(0, blockedUntil - Date.now()) };
  })();
  B.pub = pub;

  // ---------- threshold per pair ----------
  let thrMap = B.store.get("whale_thr", {});
  if (!thrMap || typeof thrMap !== "object") thrMap = {};
  const thrOf = (sym) => (thrMap[sym] > 0 ? thrMap[sym] : S().threshold);
  const tier = (usd) => (usd >= 1e6 ? 3 : usd >= 5e5 ? 2 : 1);
  const ICON = ["", "🐟", "🐬", "🐳"];

  // ---------- data per pair ----------
  // trade: { id, last, t (ms), sell (taker jual), q (qty base), usd }
  const books = new Map();
  function newBook(sym) {
    return { sym, trades: [], floor: Math.min(thrOf(sym), 25000), covFrom: 0, lastId: 0, ready: false, lastDir: null, err: "" };
  }
  function book(sym) {
    let b = books.get(sym);
    if (!b) { b = newBook(sym); books.set(sym, b); }
    return b;
  }

  // gabungkan fill berurutan dengan T & m yang sama
  function groupRaw(rows, out) {
    let g = null;
    for (const r of rows) {
      const p = +r.p, q = +r.q;
      if (g && g.t === r.T && g.sell === r.m) { g.q += q; g.usd += p * q; g.last = r.a; }
      else { if (g) out(g); g = { id: r.a, last: r.a, t: r.T, sell: r.m, q, usd: p * q }; }
    }
    if (g) out(g);
  }
  const priceOf = (g) => g.usd / g.q;

  // ---------- stream pair aktif ----------
  let cur = null; // { sym, stream, pending, backfilling, wsOk, opened, live, timer }

  function stop() {
    if (!cur) return;
    const t = cur; cur = null;
    if (t.live) flushLive(t);
    clearTimeout(t.timer);
    t.stream && t.stream.close();
  }

  function activate(sym) {
    if (cur && cur.sym === sym) return;
    stop();
    if (!S().on) { dirty = true; return; }
    let b = book(sym);
    if (thrOf(sym) < b.floor) { b = newBook(sym); books.set(sym, b); }
    const tok = { sym, pending: [], backfilling: true, wsOk: false, opened: false, live: null, timer: null };
    cur = tok;
    tok.stream = app.openStream("aggTrade " + sym, [sym.toLowerCase() + "@aggTrade"], (stream, d) => onTrade(tok, d), (ok) => {
      if (cur !== tok) return;
      tok.wsOk = ok;
      if (ok && tok.opened && !tok.backfilling) runBackfill(tok, book(sym)); // tersambung ulang -> isi celah
      if (ok) tok.opened = true;
      dirty = true;
    });
    runBackfill(tok, b);
    dirty = true;
  }

  function onTrade(tok, d) {
    if (cur !== tok) return;
    if (tok.backfilling) { if (tok.pending.length < 200000) tok.pending.push(d); return; }
    const b = book(tok.sym);
    if (d.a <= b.lastId) return;
    b.lastId = d.a;
    if (!b.covFrom) b.covFrom = d.T;
    const g = tok.live;
    if (g && g.t === d.T && g.sell === d.m) { g.q += +d.q; g.usd += +d.p * +d.q; g.last = d.a; }
    else {
      if (g) flushLive(tok);
      tok.live = { id: d.a, last: d.a, t: d.T, sell: d.m, q: +d.q, usd: +d.p * +d.q };
    }
    clearTimeout(tok.timer);
    tok.timer = setTimeout(() => { if (tok.live) flushLive(tok); }, 250);
  }

  function flushLive(tok) {
    const g = tok.live; tok.live = null;
    const b = book(tok.sym);
    if (g.usd < b.floor) return;
    b.trades.push(g);
    dirty = true;
    if (b.ready && cur === tok) onWhale(b, g);
  }

  async function runBackfill(tok, b) {
    tok.backfilling = true; dirty = true;
    const sym = b.sym, budget = S().backfill;
    let reqs = 0;
    b.err = "";
    try {
      if (b.lastId) {
        // isi celah ke depan dari trade terakhir yang sudah dimiliki
        let from = b.lastId + 1, closed = false;
        while (reqs < budget) {
          const rows = await pub.get(`/fapi/v1/aggTrades?symbol=${sym}&fromId=${from}&limit=1000`);
          reqs++;
          if (cur !== tok) return;
          const fresh = rows.filter((r) => r.a > b.lastId);
          groupRaw(fresh, (g) => { if (g.usd >= b.floor) b.trades.push(g); });
          if (fresh.length) b.lastId = fresh[fresh.length - 1].a;
          dirty = true;
          if (rows.length < 1000) { closed = true; break; }
          from = rows[rows.length - 1].a + 1;
          await sleep(DELAY);
        }
        if (!closed) { // celah terlalu besar untuk anggaran request -> mulai baru
          const nb = newBook(sym); nb.lastDir = b.lastDir; books.set(sym, nb); b = nb;
        }
      }
      if (!b.lastId) {
        if (budget <= reqs) b.covFrom = Date.now(); // backfill dimatikan: mulai dari stream
        else {
          const rows = await pub.get(`/fapi/v1/aggTrades?symbol=${sym}&limit=1000`);
          reqs++;
          if (cur !== tok) return;
          if (rows.length) {
            let acc = [];
            groupRaw(rows, (g) => { if (g.usd >= b.floor) acc.push(g); });
            b.trades = acc; b.lastId = rows[rows.length - 1].a; b.covFrom = rows[0].T;
            let oldest = rows[0].a;
            const target = Date.now() - 4 * 3600e3;
            while (reqs < budget && b.covFrom > target && oldest > 0) {
              await sleep(DELAY);
              if (cur !== tok) return;
              const from = Math.max(0, oldest - 1000);
              const page = (await pub.get(`/fapi/v1/aggTrades?symbol=${sym}&fromId=${from}&limit=1000`)).filter((r) => r.a < oldest);
              reqs++;
              if (cur !== tok) return;
              if (!page.length) break;
              const older = [];
              groupRaw(page, (g) => { if (g.usd >= b.floor) older.push(g); });
              acc = older.concat(acc);
              b.trades = acc; b.covFrom = page[0].T; oldest = page[0].a;
              dirty = true;
            }
          } else b.covFrom = Date.now();
        }
      }
    } catch (e) {
      if (cur !== tok) return;
      b.err = e.rate ? `Rate limit Binance, backfill dihentikan (${e.wait} dtk).` : `Backfill gagal (${e.message}).`;
      if (!b.covFrom) b.covFrom = Date.now();
    }
    if (cur !== tok) return;
    b.reqs = reqs;
    tok.backfilling = false;
    const pend = tok.pending; tok.pending = [];
    for (const d of pend) onTrade(tok, d);
    b.ready = true;
    dirty = true;
  }

  function trim(b) {
    const now = Date.now();
    let cut = 0;
    while (cut < b.trades.length && b.trades[cut].t < now - KEEP_MS) cut++;
    cut = Math.max(cut, b.trades.length - STORE_MAX);
    if (cut > 0) { b.covFrom = Math.max(b.covFrom, b.trades[cut - 1].t); b.trades.splice(0, cut); }
  }

  // ---------- delta akumulasi / distribusi ----------
  function deltaOf(b, ms, thr) {
    const now = Date.now(), from = now - ms;
    let buy = 0, sell = 0, n = 0;
    for (let i = b.trades.length - 1; i >= 0; i--) {
      const t = b.trades[i];
      if (t.t < from) break;
      if (t.usd < thr) continue;
      n++; if (t.sell) sell += t.usd; else buy += t.usd;
    }
    const net = buy - sell, tot = buy + sell, r = tot ? net / tot : 0;
    const label = !tot ? "Netral" : r >= 0.1 ? "Akumulasi" : r <= -0.1 ? "Distribusi" : "Netral";
    const cov = b.covFrom || now;
    return { buy, sell, net, n, label, partial: cov > from + 5000, covMs: now - Math.max(from, cov) };
  }

  // ---------- notifikasi whale (toast + suara + notifikasi desktop, dicatat di tab "🐳 Whale" panel bawah) ----------
  let wlog = B.store.get("whale_log", []);
  if (!Array.isArray(wlog)) wlog = [];
  let wUnread = 0;
  const wlogVisible = () => !$("bWhale").classList.contains("hidden") && !document.hidden && !(B.layout && B.layout.isBottomMin());
  const escH = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
  function notify(a, entry) {
    if (!B.alerts) return;
    if (B.alerts.fire({ ...a, log: false }) === false) return; // masih dalam jeda alert yang sama
    entry = entry || {};
    wlog.unshift({ t: Date.now(), kind: a.kind, title: a.title, body: a.body, sym: a.sym, ...entry });
    wlog.length = Math.min(wlog.length, 200);
    B.store.set("whale_log", wlog);
    if (!wlogVisible()) wUnread++;
    renderWlog(true);
  }
  function renderWlog(fresh) {
    const c = $("wLogCount");
    c.textContent = wUnread > 99 ? "99+" : String(wUnread);
    c.classList.toggle("hidden", !wUnread);
    if ($("bWhale").classList.contains("hidden")) return;
    $("whaleLog").innerHTML = wlog.length ? wlog.map((w, i) =>
      `<div class="wlog-row ${w.kind || ""}${w.usd >= 1e6 ? " t3" : ""}${fresh && i === 0 ? " new" : ""}" data-s="${w.sym}" title="${escH(w.title + " · " + (w.body || ""))}">` +
      `<span class="muted">${app.fmtTime(w.t)}</span>` +
      `<span>${w.sym.replace(/USDT$/, "")}<span class="muted">/USDT</span></span>` +
      `<span class="${w.kind === "up" ? "up" : w.kind === "down" ? "down" : ""}">${escH(w.label || w.title)}</span>` +
      `<span class="r">${w.price ? fmt(w.price) : "-"}</span>` +
      `<span class="r ${w.kind === "up" ? "up" : w.kind === "down" ? "down" : ""}">${w.usd ? "$" + big(w.usd) : "-"}</span>` +
      `<span class="muted">${escH(w.body || "")}</span></div>`).join("")
      : `<div class="empty">Belum ada notifikasi whale. Notifikasi muncul untuk trade ≥ nilai alert (⚙ Indikator → Whale Tracker, default $1M) dan saat delta whale 1h berbalik arah, untuk pair yang sedang dibuka.</div>`;
  }
  B.on("tz", () => { renderWlog(); dirty = true; renderAll(); renderTop(); });
  B.on("btab", (t) => { if (t === "whale") wUnread = 0; renderWlog(); });
  document.addEventListener("visibilitychange", () => { if (wlogVisible()) { wUnread = 0; renderWlog(); } });
  B.on("bottom-min", () => { if (wlogVisible()) { wUnread = 0; renderWlog(); } });
  $("whaleLog").addEventListener("click", (e) => { const r = e.target.closest("[data-s]"); if (r) app.open(r.dataset.s); });
  $("wLogClear").addEventListener("click", () => {
    if (wlog.length && confirm("Hapus semua notifikasi whale?")) { wlog = []; B.store.set("whale_log", wlog); wUnread = 0; renderWlog(); }
  });

  // ---------- nilai alert per pair ----------
  // override manual (input watchlist "PAIR:nilai") > otomatis dari volume 24 jam > nilai tetap
  let wlText = String(B.store.get("whale_wl", "") || "");
  let wlManual = [], wlOverride = {};
  function parseWl() {
    wlManual = []; wlOverride = {};
    for (const raw of wlText.split(/[,\s;]+/)) {
      const m = /^([A-Z0-9]+?)(?:USDT)?(?::([\d.]+)([KM]?))?$/i.exec(raw.trim());
      if (!m) continue;
      const sym = m[1].toUpperCase() + "USDT";
      if (m[2]) { const v = +m[2] * ({ K: 1e3, M: 1e6 }[(m[3] || "").toUpperCase()] || 1); if (v > 0) wlOverride[sym] = v; }
      else if (!wlManual.includes(sym)) wlManual.push(sym);
    }
  }
  parseWl();
  function alertThr(sym) {
    const s = S();
    if (wlOverride[sym]) return wlOverride[sym];
    if (!s.alertAuto) return s.alertMin;
    const p = app.getPairs().get(sym);
    return Math.max(25000, ((p && p.qv) || 0) * s.alertBp / 10000);
  }

  function onWhale(b, g) {
    const s = S();
    if (!s.alert || g.usd < alertThr(b.sym)) return;
    const base = b.sym.replace(/USDT$/, ""), side = g.sell ? "SELL" : "BUY";
    notify({
      key: `whale:${b.sym}:${g.id}`, kind: g.sell ? "down" : "up",
      title: `${ICON[tier(g.usd)]} ${b.sym}: whale ${side} $${big(g.usd)}`,
      body: `${big(g.q)} ${base} · taker ${g.sell ? "jual" : "beli"}`, sym: b.sym,
    }, { label: `${ICON[tier(g.usd)]} Whale ${side}`, price: priceOf(g), usd: g.usd });
  }
  function checkFlip(b) {
    if (!b.ready) return;
    const d = deltaOf(b, 3600e3, thrOf(b.sym));
    if (d.covMs < 15 * 60e3 || d.label === "Netral") return; // butuh minimal 15 menit data
    if (b.lastDir && b.lastDir !== d.label && S().flipAlert) {
      const up = d.label === "Akumulasi";
      notify({
        key: `wflip:${b.sym}:${d.label}`, kind: up ? "up" : "down",
        title: `${up ? "🐳▲" : "🐳▼"} ${b.sym}: delta whale 1h berbalik ke ${d.label}`,
        body: `Beli $${big(d.buy)} / jual $${big(d.sell)}`, sym: b.sym,
      }, { label: `${up ? "▲" : "▼"} Delta 1h → ${d.label}`, usd: Math.abs(d.net) });
    }
    b.lastDir = d.label;
  }

  // ---------- marker di chart ----------
  let markersSet = false;
  function updateMarkers() {
    const s = S(), bars = app.getBars();
    if (!s.on || !s.markers || !cur || !bars.length) {
      if (markersSet) { app.candles.setMarkers([]); markersSet = false; }
      return;
    }
    const b = book(cur.sym), thr = thrOf(cur.sym), sec = B.ta.SEC[app.getInterval()] || 60;
    const first = bars[0].time, last = bars[bars.length - 1].time;
    const agg = new Map(); // `${time}|${side}` -> trade terbesar di candle itu (menentukan ukuran marker)
    for (const t of b.trades) {
      if (t.usd < thr) continue;
      const bt = Math.floor(t.t / 1000 / sec) * sec;
      if (bt < first || bt > last) continue;
      const k = bt + "|" + (t.sell ? "s" : "b");
      agg.set(k, Math.max(agg.get(k) || 0, t.usd));
    }
    const out = [];
    for (const [k, usd] of agg) {
      const [time, side] = k.split("|"), tr = tier(usd), buy = side === "b";
      out.push({
        time: +time, position: buy ? "belowBar" : "aboveBar", shape: buy ? "arrowUp" : "arrowDown",
        color: buy ? "rgba(14,203,129,.9)" : "rgba(246,70,93,.9)", size: tr === 3 ? 1.2 : tr === 2 ? 0.9 : 0.6,
        text: tr === 3 ? "🐳" : "",
      });
    }
    out.sort((a, c) => a.time - c.time || (a.position < c.position ? -1 : 1));
    app.candles.setMarkers(out);
    markersSet = true;
  }

  // ---------- pane CVD whale ----------
  const cvdEl = $("whaleCvd");
  const sub = LightweightCharts.createChart(cvdEl, {
    autoSize: true,
    layout: { background: { color: "#141820" }, textColor: "#7c8696", fontFamily: "JetBrains Mono, Consolas, monospace", fontSize: 10 },
    grid: { vertLines: { visible: false }, horzLines: { visible: false } },
    rightPriceScale: { borderColor: "#232a36", scaleMargins: { top: 0.2, bottom: 0.1 } },
    timeScale: { visible: false, borderColor: "#232a36" },
    handleScroll: false, handleScale: false,
    crosshair: { mode: LightweightCharts.CrosshairMode.Normal, vertLine: { visible: false, labelVisible: false } },
    localization: { priceFormatter: (v) => (v < 0 ? "-" : "") + big(Math.abs(v)) },
  });
  const cvdS = sub.addBaselineSeries({
    baseValue: { type: "price", price: 0 }, lineWidth: 1, priceLineVisible: false,
    topLineColor: "rgba(14,203,129,1)", topFillColor1: "rgba(14,203,129,.28)", topFillColor2: "rgba(14,203,129,.03)",
    bottomLineColor: "rgba(246,70,93,1)", bottomFillColor1: "rgba(246,70,93,.03)", bottomFillColor2: "rgba(246,70,93,.28)",
  });
  const cvdOn = () => S().on && S().cvd;
  function applySubGrid() {
    const on = B.settings.get().grid.on;
    sub.applyOptions({ grid: { vertLines: { visible: on, color: "#1c222c" }, horzLines: { visible: on, color: "#1c222c" } } });
  }
  applySubGrid();
  function syncRange() {
    if (!cvdOn()) return;
    const r = app.chart.timeScale().getVisibleLogicalRange();
    if (r) sub.timeScale().setVisibleLogicalRange(r);
  }
  app.chart.timeScale().subscribeVisibleLogicalRangeChange(syncRange);
  let lastW = 0;
  function syncWidth() {
    if (!cvdOn()) return;
    const w = Math.max(app.chart.priceScale("right").width(), sub.priceScale("right").width());
    if (w && Math.abs(w - lastW) > 1) {
      lastW = w;
      app.chart.applyOptions({ rightPriceScale: { minimumWidth: w } });
      sub.applyOptions({ rightPriceScale: { minimumWidth: w } });
    }
  }
  function updateCvd() {
    const on = cvdOn();
    if (cvdEl.classList.contains("hidden") === on) {
      cvdEl.classList.toggle("hidden", !on);
      if (!on && lastW) { lastW = 0; app.chart.applyOptions({ rightPriceScale: { minimumWidth: 0 } }); }
    }
    if (!on) return;
    const bars = app.getBars();
    if (!cur || !bars.length) { cvdS.setData([]); $("whaleCvdLabel").textContent = "CVD whale"; return; }
    const b = book(cur.sym), thr = thrOf(cur.sym), sec = B.ta.SEC[app.getInterval()] || 60;
    const bucket = new Map();
    for (const t of b.trades) {
      if (t.usd < thr) continue;
      const bt = Math.floor(t.t / 1000 / sec) * sec;
      bucket.set(bt, (bucket.get(bt) || 0) + (t.sell ? -t.usd : t.usd));
    }
    const cov = (b.covFrom || Date.now()) / 1000;
    let acc = 0;
    cvdS.setData(bars.map((bar) => {
      if (bar.time + sec <= cov) return { time: bar.time };
      acc += bucket.get(bar.time) || 0;
      return { time: bar.time, value: acc };
    }));
    syncRange(); syncWidth();
    $("whaleCvdLabel").textContent = `CVD whale ≥ $${big(thr)} · data sejak ${b.covFrom ? app.fmtTime(b.covFrom) : "-"}` +
      (cur.backfilling ? " · backfill…" : "");
  }

  // ---------- panel Whale ----------
  const panel = $("whalePanel"), grid = document.querySelector("main.grid"), wBtn = $("whaleBtn");
  const panelOn = () => !panel.classList.contains("hidden");
  function showPanel(on) {
    panel.classList.toggle("hidden", !on);
    grid.classList.toggle("whale-on", on);
    wBtn.classList.toggle("on", on);
    B.store.set("whale_panel", on);
    if (on) { dirty = true; renderAll(); loadTop(); }
    if (B.overlay) B.overlay.invalidate();
  }
  wBtn.addEventListener("click", () => showPanel(!panelOn()));
  $("wClose").addEventListener("click", () => showPanel(false));

  function renderThr() {
    const sym = app.getSymbol();
    $("wSym").textContent = sym;
    $("wSymThr").textContent = "$" + big(thrOf(sym));
    const inp = $("wThr");
    if (document.activeElement !== inp) inp.value = thrMap[sym] > 0 ? thrMap[sym] : "";
    $("wThrNote").textContent = thrMap[sym] > 0 ? "override pair ini" : `default ⚙ ($${big(S().threshold)})`;
  }
  $("wThr").addEventListener("change", (e) => {
    const sym = app.getSymbol(), raw = e.target.value.trim();
    if (!raw) delete thrMap[sym];
    else {
      const v = Math.round(+raw);
      if (!isFinite(v) || v < 1000) { e.target.value = thrMap[sym] || ""; return; }
      thrMap[sym] = v;
    }
    B.store.set("whale_thr", thrMap);
    restartIfNeeded();
    dirty = true; renderAll();
  });

  const fmtUsd = (n) => (n > 0 ? "+" : n < 0 ? "-" : "") + "$" + big(Math.abs(n));
  const mins = (ms) => (ms >= 3600e3 ? (ms / 3600e3).toFixed(1) + " jam" : Math.max(0, Math.round(ms / 60e3)) + " mnt");
  function renderDelta() {
    const el = $("wDelta");
    if (!S().on || !cur) { el.innerHTML = `<div class="empty" style="grid-column:1/-1">Whale Tracker dimatikan di ⚙ Indikator.</div>`; return; }
    const b = book(cur.sym), thr = thrOf(cur.sym);
    el.innerHTML = WINDOWS.map(([name, ms]) => {
      const d = deltaOf(b, ms, thr);
      const c = d.label === "Akumulasi" ? "acc" : d.label === "Distribusi" ? "dist" : "";
      const k = d.net > 0 ? "up" : d.net < 0 ? "down" : "";
      return `<div class="w-card ${c}" title="Net taker beli whale − taker jual whale (trade ≥ $${big(thr)}) dalam ${name} terakhir.">` +
        `<div class="h"><span>${name}</span><span class="l ${c === "acc" ? "up" : c === "dist" ? "down" : "muted"}">${d.label}</span></div>` +
        `<div class="v ${k}">${fmtUsd(d.net)}</div>` +
        `<div class="s">B $${big(d.buy)} · S $${big(d.sell)}</div>` +
        `<div class="s">${d.partial ? `⚠ data ${mins(d.covMs)}` : `${d.n} trade`}</div></div>`;
    }).join("");
  }
  let lastFeedTop = 0;
  function renderFeed() {
    const el = $("wFeed");
    if (!S().on || !cur) { el.innerHTML = `<div class="empty">Whale Tracker dimatikan.</div>`; $("wFeedSum").textContent = ""; return; }
    const b = book(cur.sym), thr = thrOf(cur.sym), list = [];
    for (let i = b.trades.length - 1; i >= 0 && list.length < 150; i--) if (b.trades[i].usd >= thr) list.push(b.trades[i]);
    const prevTop = lastFeedTop;
    lastFeedTop = list.length ? list[0].id : 0;
    el.innerHTML = list.length ? list.map((t) => {
      const tr = tier(t.usd);
      return `<div class="w-row t${tr}${prevTop && t.id > prevTop ? " new" : ""}" title="${t.last - t.id + 1} aggTrade · ${big(t.q)} ${cur.sym.replace(/USDT$/, "")}">` +
        `<span class="muted">${app.fmtTime(t.t)}</span>` +
        `<span class="${t.sell ? "down" : "up"}">${ICON[tr]} ${t.sell ? "SELL" : "BUY"}</span>` +
        `<span class="r">${fmt(priceOf(t))}</span><span class="r ${t.sell ? "down" : "up"}">$${big(t.usd)}</span></div>`;
    }).join("") : `<div class="empty">${cur.backfilling ? "Mengambil riwayat trade…" : `Belum ada trade ≥ $${big(thr)}.`}</div>`;
    $("wFeedSum").textContent = list.length ? `${list.length}${list.length === 150 ? "+" : ""} trade` : "";
  }
  function renderStatus() {
    const el = $("wStatus");
    if (!S().on || !cur) { el.textContent = "Nonaktif."; return; }
    const b = book(cur.sym);
    const parts = [cur.wsOk ? "Stream live" : "Stream menghubungkan…"];
    if (cur.backfilling) parts.push("backfill riwayat…");
    else if (b.reqs != null) parts.push(`backfill ${b.reqs} request`);
    if (b.covFrom) parts.push(`data sejak ${app.fmtTime(b.covFrom)} (${mins(Date.now() - b.covFrom)})`);
    el.textContent = parts.join(" · ") + (b.err ? " · " + b.err : "");
  }
  function renderAll() {
    renderThr();
    if (!panelOn()) return;
    renderDelta(); renderFeed(); renderStatus();
  }

  // ---------- posisi top trader ----------
  const PERIODS = ["5m", "15m", "30m", "1h", "2h", "4h", "6h", "12h", "1d"];
  let period = PERIODS.includes(B.store.get("whale_period", "")) ? B.store.get("whale_period") : "1h";
  $("wPeriod").innerHTML = PERIODS.map((p) => `<option${p === period ? " selected" : ""}>${p}</option>`).join("");
  $("wPeriod").addEventListener("change", (e) => { period = e.target.value; B.store.set("whale_period", period); loadTop(); });
  const ratio = (r) => +r.longShortRatio;
  const TOP = [
    { k: "topPos", path: "/futures/data/topLongShortPositionRatio", label: "Top posisi L/S", val: ratio, base: 1,
      tip: "Rasio long/short posisi 20% akun teratas (berdasarkan margin)" },
    { k: "topAcc", path: "/futures/data/topLongShortAccountRatio", label: "Top akun L/S", val: ratio, base: 1,
      tip: "Rasio jumlah akun top trader yang net long vs net short" },
    { k: "global", path: "/futures/data/globalLongShortAccountRatio", label: "Ritel akun L/S", val: ratio, base: 1,
      tip: "Rasio semua akun yang net long vs net short" },
    { k: "taker", path: "/futures/data/takerlongshortRatio", label: "Taker B/S", val: (r) => +r.buySellRatio, base: 1,
      tip: "Volume taker beli / taker jual per periode" },
    { k: "oi", path: "/futures/data/openInterestHist", label: "Open interest", val: (r) => +r.sumOpenInterestValue, money: true,
      tip: "Open interest (nilai USD) per periode" },
  ];
  const topData = {};
  let topSym = "", topAt = 0, topErr = "", topToken = 0;
  async function loadTop() {
    if (!panelOn()) return;
    const sym = app.getSymbol(), p = period, my = ++topToken;
    if (topSym !== sym + p) { for (const t of TOP) delete topData[t.k]; topSym = sym + p; renderTop(); }
    topErr = "";
    for (const t of TOP) {
      try {
        const rows = await pub.get(`${t.path}?symbol=${sym}&period=${p}&limit=30`, 270e3);
        if (my !== topToken) return;
        topData[t.k] = Array.isArray(rows) ? rows.slice().sort((a, b) => a.timestamp - b.timestamp) : [];
      } catch (e) {
        if (my !== topToken) return;
        topErr = e.rate ? `Rate limit, coba lagi ${e.wait} dtk` : "Gagal memuat sebagian data";
        topData[t.k] = topData[t.k] || null;
        if (e.rate) break;
      }
      renderTop();
      await sleep(120);
    }
    if (my === topToken) { topAt = Date.now(); renderTop(); }
  }
  setInterval(loadTop, 5 * 60e3);

  function drawMini(cv, vals, base, color) {
    const dpr = window.devicePixelRatio || 1, w = 92, h = 26;
    cv.width = w * dpr; cv.height = h * dpr;
    const c = cv.getContext("2d");
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    if (vals.length < 2) return;
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (base != null) { lo = Math.min(lo, base); hi = Math.max(hi, base); }
    if (hi === lo) { hi += 1; lo -= 1; }
    const X = (i) => 1 + (i * (w - 2)) / (vals.length - 1), Y = (v) => h - 2 - ((v - lo) / (hi - lo)) * (h - 4);
    if (base != null) {
      c.strokeStyle = "rgba(124,134,150,.5)"; c.setLineDash([2, 2]); c.lineWidth = 1;
      c.beginPath(); c.moveTo(0, Y(base)); c.lineTo(w, Y(base)); c.stroke(); c.setLineDash([]);
    }
    c.strokeStyle = color; c.lineWidth = 1.3;
    c.beginPath(); vals.forEach((v, i) => (i ? c.lineTo(X(i), Y(v)) : c.moveTo(X(i), Y(v)))); c.stroke();
    c.fillStyle = color; c.beginPath(); c.arc(X(vals.length - 1), Y(vals[vals.length - 1]), 2, 0, Math.PI * 2); c.fill();
  }
  function renderTop() {
    const el = $("wTop");
    if (!el.children.length) {
      el.innerHTML = TOP.map((t) => `<div class="w-mini" data-k="${t.k}" title="${t.tip}"><div class="t"></div><canvas></canvas></div>`).join("");
    }
    for (const t of TOP) {
      const row = el.querySelector(`[data-k="${t.k}"]`), rows = topData[t.k];
      const txt = row.querySelector(".t"), cv = row.querySelector("canvas");
      if (!rows || !rows.length) { txt.innerHTML = `${t.label}: <b>${rows === null ? "gagal" : "…"}</b>`; drawMini(cv, [], null, ""); continue; }
      const vals = rows.map(t.val).filter(isFinite), last = vals[vals.length - 1], first = vals[0];
      const chg = first ? ((last - first) / first) * 100 : 0;
      const color = t.money ? "#f0b90b" : last >= t.base ? "#0ecb81" : "#f6465d";
      let extra = "";
      if (t.val === ratio) { const r = rows[rows.length - 1]; extra = ` <span class="muted">L ${(r.longAccount * 100).toFixed(1)}%</span>`; }
      txt.innerHTML = `${t.label}: <b>${t.money ? "$" + big(last) : last.toFixed(2)}</b>${extra} ` +
        `<span class="${chg > 0 ? "up" : chg < 0 ? "down" : "muted"}">${chg > 0 ? "+" : ""}${chg.toFixed(1)}%</span>`;
      drawMini(cv, vals, t.base ?? null, color);
    }
    $("wTopAt").textContent = topErr ? topErr : topAt ? `${period} · ${app.fmtTime(topAt)}` : "memuat…";
    // top trader vs ritel
    const last = (k) => { const r = topData[k]; return r && r.length ? ratio(r[r.length - 1]) : NaN; };
    const side = (v) => (v > 1.03 ? "LONG" : v < 0.97 ? "SHORT" : null);
    const tp = last("topPos"), rt = last("global"), a = side(tp), b = side(rt), dv = $("wDiv");
    if (a && b && a !== b) {
      dv.innerHTML = `⚠ <b>Top trader dan ritel berlawanan arah.</b> Top trader condong <b>${a}</b> (posisi L/S ${tp.toFixed(2)}), ` +
        `ritel condong <b>${b}</b> (L/S akun ${rt.toFixed(2)}).`;
      dv.classList.remove("hidden");
    } else dv.classList.add("hidden");
  }

  // ---------- event ----------
  function restartIfNeeded() {
    const sym = app.getSymbol();
    if (!S().on) { stop(); return; }
    const b = books.get(sym);
    if (!cur || cur.sym !== sym) { activate(sym); return; }
    if (b && thrOf(sym) < b.floor) { stop(); books.delete(sym); activate(sym); }
  }
  B.on("context", ({ symbol }) => {
    activate(symbol);
    renderThr();
    if (panelOn()) { lastFeedTop = 0; renderAll(); loadTop(); }
  });
  let lastBarsSym = "";
  B.on("bars", (bars) => {
    if (!bars.length && markersSet) { app.candles.setMarkers([]); markersSet = false; }
    if (bars.length) { dirty = true; lastBarsSym = app.getSymbol(); }
  });
  B.on("bar", (e) => { if (cur && e.closed) dirty = true; });
  B.on("settings", () => { applySubGrid(); restartIfNeeded(); dirty = true; renderAll(); });

  let dirty = true, tickN = 0;
  setInterval(() => {
    tickN++;
    if (cur) { const b = book(cur.sym); trim(b); if (tickN % 5 === 0) checkFlip(b); }
    if (dirty) {
      dirty = false;
      if (lastBarsSym === app.getSymbol()) { updateMarkers(); updateCvd(); } else updateCvd();
      if (panelOn()) { renderFeed(); renderStatus(); }
    }
    if (panelOn()) { renderDelta(); if (tickN % 5 === 0) renderStatus(); }
  }, 1000);

  showPanel(B.store.get("whale_panel", false) === true);
  renderWlog();
  renderThr(); // pair pertama diaktifkan lewat event "context" (app.js memanggil switchSymbol setelah daftar pair dimuat)

  // ---------- watchlist whale: pair lain di koneksi WebSocket TERPISAH ----------
  // Pair aktif di chart diabaikan di sini (sudah ditangani stream utama) supaya tidak ada notifikasi ganda.
  // Tanpa backfill; hanya notifikasi (tidak menyimpan trade). Toast/suara dibatasi 1 per 3 detik, sisanya tetap dicatat.
  let wl = null; // { key, stream, syms }
  const wlLive = new Map(); // sym -> grup fill yang sedang dikumpulkan
  let wlMsgs = 0, wlLoudAt = 0;
  function wlSymbols() {
    const s = S();
    if (!s.on || !s.alert || s.wl === "off") return [];
    const pairs = app.getPairs();
    let list = [];
    if (s.wl === "top" || s.wl === "both") {
      list = [...pairs.values()].sort((a, b) => (b.qv || 0) - (a.qv || 0)).slice(0, s.wlTop).map((p) => p.symbol);
    }
    if (s.wl === "manual" || s.wl === "both") for (const m of wlManual) if (pairs.has(m) && !list.includes(m)) list.push(m);
    return list.slice(0, 40);
  }
  function wlFlush(sym, g) {
    wlLive.delete(sym);
    if (sym === app.getSymbol() || g.usd < alertThr(sym)) return;
    const base = sym.replace(/USDT$/, ""), side = g.sell ? "SELL" : "BUY", now = Date.now();
    const loud = S().wlLoud && now - wlLoudAt >= 3000;
    if (loud) wlLoudAt = now;
    notify({
      key: `whale:${sym}:${g.id}`, kind: g.sell ? "down" : "up", quiet: !loud,
      title: `${ICON[tier(g.usd)]} ${sym}: whale ${side} $${big(g.usd)}`,
      body: `${big(g.q)} ${base} · taker ${g.sell ? "jual" : "beli"} · watchlist`, sym,
    }, { label: `${ICON[tier(g.usd)]} Whale ${side}`, price: g.usd / g.q, usd: g.usd });
  }
  function wlOnMsg(stream, d) {
    wlMsgs++;
    const sym = d.s;
    if (!sym || sym === app.getSymbol()) return;
    const g = wlLive.get(sym), q = +d.q, usd = +d.p * q;
    if (g && g.t === d.T && g.sell === d.m) { g.q += q; g.usd += usd; g.at = Date.now(); return; }
    if (g) wlFlush(sym, g);
    wlLive.set(sym, { id: d.a, t: d.T, sell: d.m, q, usd, at: Date.now() });
  }
  setInterval(() => { // tutup grup yang sudah 250 ms tidak bertambah
    const now = Date.now();
    for (const [sym, g] of wlLive) if (now - g.at >= 250) wlFlush(sym, g);
  }, 300);
  let wlOk = false;
  function wlSync() {
    const syms = wlSymbols(), key = syms.join(",");
    if (wl && wl.key === key) { renderWlInfo(); return; }
    if (wl) { wl.stream.close(); wl = null; wlLive.clear(); wlOk = false; }
    if (syms.length) {
      wl = { key, syms, stream: app.openStream("watchlist whale", syms.map((x) => x.toLowerCase() + "@aggTrade"), wlOnMsg,
        (ok) => { wlOk = ok; renderWlInfo(); }) };
    }
    renderWlInfo();
  }
  function renderWlInfo() {
    const el = $("wlInfo");
    if (!wl) { el.textContent = S().wl === "off" ? "Watchlist mati (⚙ Indikator) · notifikasi hanya pair di chart" : "Watchlist kosong"; el.title = ""; return; }
    el.textContent = `Watchlist ${wl.syms.length} pair ${wlOk ? "✓" : "…"} + pair di chart`;
    el.title = wl.syms.map((x) => `${x.replace(/USDT$/, "")} ≥ $${big(alertThr(x))}`).join("\n");
  }
  $("wlInput").value = wlText;

  // ---------- label 🐳 di daftar pair: tambah / hapus dari watchlist manual ----------
  B.wlTag = (sym) => {
    const on = wlManual.includes(sym);
    return `<i class="wl-tag${on ? " on" : ""}" data-wl="${sym}" title="${on ? "Hapus dari" : "Tambahkan ke"} watchlist whale">🐳</i>`;
  };
  function wlToggle(sym) {
    const base = sym.replace(/USDT$/, "");
    const tokens = wlText.split(/[,\s;]+/).map((t) => t.trim()).filter(Boolean);
    const isSym = (t) => !t.includes(":") && t.toUpperCase().replace(/USDT$/, "") === base;
    const adding = !wlManual.includes(sym);
    const next = adding ? tokens.concat(base) : tokens.filter((t) => !isSym(t));
    wlText = next.join(", ");
    B.store.set("whale_wl", wlText); parseWl();
    $("wlInput").value = wlText;
    const mode = S().wl;
    if (adding && mode === "off") B.settings.set("whale.wl", "manual");       // memicu wlSync lewat event "settings"
    else if (adding && mode === "top") B.settings.set("whale.wl", "both");
    else wlSync();
    app.renderPairs();
    if (B.alerts) B.alerts.toast(adding
      ? `${base} masuk watchlist whale (alert ≥ $${big(alertThr(sym))}). Notifikasi muncul di tab 🐳 Whale.`
      : `${base} dihapus dari watchlist whale.`, adding ? "up" : "info");
  }
  $("pairList").addEventListener("click", (e) => {
    const t = e.target.closest("[data-wl]");
    if (!t) return;
    e.stopPropagation(); // jangan ikut membuka pair
    wlToggle(t.dataset.wl);
  }, true);
  $("wlInput").addEventListener("change", (e) => {
    wlText = e.target.value.trim(); B.store.set("whale_wl", wlText); parseWl(); wlSync(); app.renderPairs();
  });
  B.on("settings", wlSync);
  setInterval(wlSync, 60e3); // Top N mengikuti volume 24 jam (dicek tiap menit)
  setTimeout(function first() { if (app.getPairs().size) wlSync(); else setTimeout(first, 1000); }, 1000);

  B.whale = {
    thrOf, book: (s) => books.get(s), pub, deltaOf,
    state: () => cur && { sym: cur.sym, wsOk: cur.wsOk, backfilling: cur.backfilling, pending: cur.pending.length }, // untuk debug
    watchlist: () => ({ syms: wl ? wl.syms : [], ok: wlOk, msgs: wlMsgs, thr: wl ? Object.fromEntries(wl.syms.map((x) => [x, Math.round(alertThr(x))])) : {} }),
    alertThr,
  };
})();
