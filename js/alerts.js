/* Alert / notifikasi.
   Sumber alert:
   1. Garis gambar yang diberi 🔔 (garis horizontal, trendline/ray diperpanjang ke kanan, target & stop long/short).
      Dipantau untuk SEMUA pair memakai harga dari stream global !miniTicker (±1 detik), plus candle live pair aktif.
   2. Harga masuk zona OB aktif, zona entry QM, atau golden pocket. Hanya untuk pair & timeframe yang sedang dibuka di chart.
   3. Perubahan bias dan kondisi "semua timeframe searah" dari screener.
   Cara memberi tahu: toast di halaman, suara (Web Audio), notifikasi desktop saat tab tidak aktif, dan log di tombol 🔔.
   Alert hanya berjalan selama dashboard terbuka di browser. */
(() => {
  "use strict";
  const B = window.BFT, app = B.app;
  const $ = (id) => document.getElementById(id);
  const TF_ORDER = ["15m", "1h", "4h", "1d"];

  const DEF = {
    sound: true, desktop: true, cooldownMin: 5,
    drawings: true, ob: true, qm: true, gp: true,
    bias: true, biasMinTf: "1h", aligned: true,
  };
  const cfg = Object.assign({}, DEF);
  const savedCfg = B.store.get("alert_cfg", {});
  for (const k in DEF) if (savedCfg && typeof savedCfg[k] === typeof DEF[k]) cfg[k] = savedCfg[k];
  let log = B.store.get("alert_log", []);
  if (!Array.isArray(log)) log = [];
  let unread = 0;
  const cooldown = new Map();

  // ---------- pengiriman ----------
  let audio = null;
  function unlockAudio() {
    if (audio) return;
    try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch {}
  }
  document.addEventListener("pointerdown", unlockAudio, { once: true, capture: true });
  document.addEventListener("keydown", unlockAudio, { once: true, capture: true });
  function beep(kind) {
    if (!cfg.sound || !audio) return;
    if (audio.state === "suspended") audio.resume().catch(() => {});
    const notes = kind === "up" ? [660, 880] : kind === "down" ? [660, 440] : [740, 740];
    notes.forEach((f, i) => {
      const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + i * 0.16;
      o.type = "sine"; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
      o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.15);
    });
  }

  const toastBox = document.createElement("div");
  toastBox.className = "toasts";
  document.body.appendChild(toastBox);
  // saat chart layar penuh (native), hanya isi panel chart yang terlihat -> pindahkan toast ke sana
  document.addEventListener("fullscreenchange", () => (document.fullscreenElement || document.body).appendChild(toastBox));
  function toast(msg, kind = "info", opts = {}) {
    const el = document.createElement("div");
    el.className = "toast " + kind;
    el.innerHTML = opts.title ? `<b>${esc(opts.title)}</b><div>${esc(msg)}</div>` : esc(msg);
    if (opts.sym) { el.classList.add("click"); el.title = "Klik untuk membuka di chart"; }
    el.addEventListener("click", () => { if (opts.sym) app.open(opts.sym, opts.tf); el.remove(); });
    toastBox.prepend(el);
    while (toastBox.children.length > 5) toastBox.lastChild.remove();
    setTimeout(() => el.remove(), opts.ms || (opts.title ? 10000 : 3500));
  }
  const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));

  // a = { key, kind: "up"|"down"|"info", title, body, sym, tf }
  function fire(a) {
    const now = Date.now();
    if (a.key) {
      if ((cooldown.get(a.key) || 0) > now) return false;
      cooldown.set(a.key, now + cfg.cooldownMin * 60e3);
    }
    if (a.log !== false) { // log: false = dicatat modul lain (mis. tab Whale), tidak masuk Riwayat Alert
      log.unshift({ t: now, kind: a.kind, title: a.title, body: a.body, sym: a.sym, tf: a.tf });
      log.length = Math.min(log.length, 100);
      B.store.set("alert_log", log);
      if (!historyVisible()) { unread++; renderBadge(); }
      if (!pop.classList.contains("hidden")) renderLog();
      renderHistory(true);
    }
    if (a.quiet) return true; // hanya dicatat (mis. watchlist whale yang sedang dibatasi)
    toast(a.body, a.kind, { title: a.title, sym: a.sym, tf: a.tf });
    beep(a.kind);
    if (cfg.desktop && document.hidden && "Notification" in window && Notification.permission === "granted") {
      try {
        const n = new Notification(a.title, { body: a.body, tag: a.key || undefined });
        n.onclick = () => { window.focus(); if (a.sym) app.open(a.sym, a.tf); n.close(); };
      } catch {}
    }
    return true;
  }

  // ---------- 1. garis gambar ----------
  let watched = []; // { key, id, sym, tf, type, o }
  function indexDrawings() {
    watched = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        const m = /^bft_draw_([A-Z0-9]+)_(\w+)$/.exec(k || "");
        if (!m) continue;
        const list = JSON.parse(localStorage.getItem(k) || "[]");
        for (const o of list) if (o && o.alert) watched.push({ id: o.id, sym: m[1], tf: m[2], o });
      }
    } catch {}
  }
  const fmt = app.fmtPrice;
  function levelsOf(o) {
    const now = Date.now() / 1000;
    switch (o.type) {
      case "hline": return [{ name: "garis horizontal", p: o.pts[0].p }];
      case "trend": case "ray": {
        const [a, b] = o.pts;
        if (b.t === a.t) return [];
        const right = a.t <= b.t ? b : a, left = right === b ? a : b;
        if (now < left.t) return [];
        return [{ name: o.type === "ray" ? "ray" : "trendline", p: a.p + ((b.p - a.p) * (now - a.t)) / (b.t - a.t) }];
      }
      case "long": case "short":
        return [
          { name: `target ${o.type}`, p: o.pts[1].p, tp: true },
          { name: `stop ${o.type}`, p: o.sl, sl: true },
        ];
    }
    return [];
  }
  const lastPx = new Map(); // `${id}:${name}` -> harga terakhir
  function checkDrawings(sym, price) {
    if (!cfg.drawings || !isFinite(price)) return;
    for (const w of watched) {
      if (w.sym !== sym) continue;
      for (const L of levelsOf(w.o)) {
        if (!isFinite(L.p)) continue;
        const k = w.id + ":" + L.name, prev = lastPx.get(k);
        lastPx.set(k, price);
        if (prev == null || prev === price) continue;
        if ((prev - L.p) * (price - L.p) > 0) continue; // belum menyentuh / melewati
        const up = price > prev;
        let title, kind = up ? "up" : "down";
        if (L.tp) { title = `🎯 ${sym}: target ${w.o.type} tercapai`; kind = w.o.type === "long" ? "up" : "down"; }
        else if (L.sl) { title = `⛔ ${sym}: stop ${w.o.type} tersentuh`; kind = w.o.type === "long" ? "down" : "up"; }
        else title = `${up ? "▲" : "▼"} ${sym} menembus ${L.name} ${up ? "ke atas" : "ke bawah"}`;
        fire({ key: "draw:" + k, kind, title, body: `Harga ${fmt(price)} · level ${fmt(L.p)} (${w.tf})`, sym, tf: w.tf });
      }
    }
  }
  B.on("drawings", indexDrawings);
  B.on("tick", (d) => {
    if (!watched.length) return;
    const syms = new Set(watched.map((w) => w.sym));
    for (const t of d) if (syms.has(t.s)) checkDrawings(t.s, +t.c);
  });
  B.on("bar", (e) => { if (watched.length) checkDrawings(app.getSymbol(), e.bar.close); });

  // ---------- 2. zona indikator pair aktif ----------
  const inside = new Map(); // key -> boolean
  B.on("analysis", ({ res, bars, symbol, interval }) => {
    const price = bars[bars.length - 1].close, zones = [];
    const T = (i) => bars[i] ? bars[i].time : i;
    if (cfg.ob) {
      const s = B.settings.get().ob;
      for (const o of B.orderblock.visible(res.obs, { max: s.max, showMitigated: false })) {
        zones.push({ key: `ob:${symbol}:${interval}:${T(o.i)}:${o.dir}`, lo: o.bottom, hi: o.top, dir: o.dir,
          title: `${symbol} masuk ${o.dir > 0 ? "Bullish" : "Bearish"} OB (${interval})` });
      }
    }
    if (cfg.qm) {
      for (const q of res.qms.filter((x) => x.status !== "invalid").slice(-B.settings.get().qm.max)) {
        zones.push({ key: `qm:${symbol}:${interval}:${q.pts[0].time}:${q.dir}`, lo: q.bottom, hi: q.top, dir: q.dir,
          title: `${symbol} masuk zona entry QM ${q.dir > 0 ? "Bullish" : "Bearish"} (${interval})` });
      }
    }
    if (cfg.gp && res.fib) {
      const f = res.fib, a = f.levels.find((l) => l.r === 0.618).price, b = f.levels.find((l) => l.r === 0.65).price;
      zones.push({ key: `gp:${symbol}:${interval}:${T(f.start.i)}:${f.dir}`, lo: Math.min(a, b), hi: Math.max(a, b), dir: f.dir,
        title: `${symbol} masuk golden pocket 0.618–0.65 (${interval})` });
    }
    for (const z of zones) {
      const now = price >= z.lo && price <= z.hi, prev = inside.get(z.key);
      inside.set(z.key, now);
      if (prev === false && now) {
        fire({ key: z.key, kind: z.dir > 0 ? "up" : "down", title: z.title,
          body: `Harga ${fmt(price)} · zona ${fmt(z.lo)} – ${fmt(z.hi)}`, sym: symbol, tf: interval });
      }
    }
  });

  // ---------- 3. screener ----------
  B.on("bias-change", ({ symbol, tf, from, to, score }) => {
    if (!cfg.bias || TF_ORDER.indexOf(tf) < TF_ORDER.indexOf(cfg.biasMinTf)) return;
    fire({ key: `bias:${symbol}:${tf}:${to}`, kind: to === "Bullish" ? "up" : to === "Bearish" ? "down" : "info",
      title: `${symbol} ${tf}: bias ${from} → ${to}`, body: `Skor ${score > 0 ? "+" : ""}${score}`, sym: symbol, tf });
  });
  B.on("aligned", ({ symbol, dir }) => {
    if (!cfg.aligned) return;
    const lbl = dir > 0 ? "Bullish" : "Bearish";
    fire({ key: `aligned:${symbol}:${dir}`, kind: dir > 0 ? "up" : "down",
      title: `${dir > 0 ? "⇈" : "⇊"} ${symbol}: semua TF searah ${lbl}`, body: "15m, 1h, 4h, dan 1d sama-sama " + lbl, sym: symbol });
  });

  // ---------- UI: tombol 🔔 + panel ----------
  const btn = $("alertBtn"), pop = $("alertPop");
  function renderBadge() {
    const c = $("alertCount");
    c.textContent = unread > 99 ? "99+" : String(unread);
    c.classList.toggle("hidden", !unread);
  }
  const FIELDS = [
    ["sound", "check", "Bunyikan suara"],
    ["desktop", "check", "Notifikasi desktop saat tab tidak aktif"],
    ["cooldownMin", "num", "Jeda alert yang sama (menit)", 1, 120],
    ["drawings", "check", "Garis gambar yang diberi 🔔 (semua pair)"],
    ["ob", "check", "Harga masuk zona OB aktif (pair di chart)"],
    ["qm", "check", "Harga masuk zona entry QM (pair di chart)"],
    ["gp", "check", "Harga masuk golden pocket (pair di chart)"],
    ["bias", "check", "Perubahan bias di screener"],
    ["biasMinTf", "sel", "…mulai timeframe", TF_ORDER.map((t) => [t, t + (t === "1d" ? "" : " ke atas")])],
    ["aligned", "check", "Semua TF searah 4/4 di screener"],
  ];
  function field([k, type, label, a, b]) {
    const v = cfg[k];
    if (type === "check") return `<label class="f"><span>${label}</span><input type="checkbox" data-k="${k}"${v ? " checked" : ""}></label>`;
    if (type === "num") return `<label class="f"><span>${label}</span><input type="number" data-k="${k}" min="${a}" max="${b}" value="${v}"></label>`;
    return `<label class="f"><span>${label}</span><select class="sm" data-k="${k}">${a.map(([x, t]) => `<option value="${x}"${x === v ? " selected" : ""}>${t}</option>`).join("")}</select></label>`;
  }
  function permText() {
    if (!("Notification" in window)) return "Browser tidak mendukung notifikasi desktop.";
    if (!window.isSecureContext) return "Notifikasi desktop butuh http://localhost / 127.0.0.1 (Live Server) atau https, bukan file://.";
    return { granted: "Notifikasi desktop: diizinkan ✓", denied: "Notifikasi desktop diblokir. Izinkan lewat ikon gembok di address bar.", default: "" }[Notification.permission];
  }
  function render() {
    const watchedCnt = watched.length;
    pop.innerHTML =
      `<div class="set-title">Alert <button class="x" data-act="close" title="Tutup">✕</button></div>` +
      `<fieldset><legend>Pengaturan</legend>${FIELDS.map(field).join("")}` +
      `<div class="perm muted">${permText() || `<button class="btn" data-act="perm">Izinkan notifikasi desktop</button>`}</div>` +
      `<div class="set-actions"><button class="btn" data-act="test">Tes alert</button> <button class="btn" data-act="clear">Bersihkan log</button></div></fieldset>` +
      `<fieldset><legend>Riwayat</legend><div class="muted small">${watchedCnt} garis dipantau. Pilih garis dengan Kursor, lalu klik 🔔 di toolbar chart (atau tekan A).</div><div id="alertLog" class="alert-log"></div></fieldset>` +
      `<p class="warn-note">Alert hanya berjalan selama dashboard terbuka di browser. Alat bantu analisis, bukan saran finansial.</p>`;
    renderLog();
  }
  function renderLog() {
    const el = $("alertLog"); if (!el) return;
    el.innerHTML = log.length ? log.slice(0, 50).map((a) =>
      `<div class="alert-item ${a.kind}"${a.sym ? ` data-s="${a.sym}" data-tf="${a.tf || ""}"` : ""}>` +
      `<span class="muted">${app.fmtTime(a.t)}</span> <b>${esc(a.title)}</b>` +
      `<div class="muted">${esc(a.body || "")}</div></div>`).join("") : `<div class="empty">Belum ada alert.</div>`;
  }
  pop.addEventListener("change", (e) => {
    const k = e.target.dataset.k; if (!k) return;
    const f = FIELDS.find((x) => x[0] === k);
    let v = f[1] === "check" ? e.target.checked : f[1] === "num" ? Math.round(+e.target.value) : e.target.value;
    if (f[1] === "num") { if (!isFinite(v)) v = cfg[k]; v = Math.min(f[4], Math.max(f[3], v)); e.target.value = v; }
    cfg[k] = v; B.store.set("alert_cfg", cfg);
    if (k === "desktop" && v && "Notification" in window && Notification.permission === "default") requestPerm();
  });
  function requestPerm() {
    if (!("Notification" in window)) return;
    Notification.requestPermission().then(render).catch(() => {});
  }
  pop.addEventListener("click", (e) => {
    const act = e.target.dataset.act;
    if (act === "close") pop.classList.add("hidden");
    else if (act === "perm") requestPerm();
    else if (act === "clear") { log = []; B.store.set("alert_log", log); renderLog(); renderHistory(); }
    else if (act === "test") {
      unlockAudio();
      fire({ kind: "up", title: "🔔 Tes alert", body: "Suara dan notifikasi berfungsi.", sym: app.getSymbol() });
    } else {
      const it = e.target.closest(".alert-item[data-s]");
      if (it) app.open(it.dataset.s, it.dataset.tf || undefined);
    }
  });
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    pop.classList.toggle("hidden");
    if (!pop.classList.contains("hidden")) { unread = 0; renderBadge(); render(); }
  });
  document.addEventListener("mousedown", (e) => {
    if (!pop.classList.contains("hidden") && !pop.contains(e.target) && !btn.contains(e.target)) pop.classList.add("hidden");
  });

  // ---------- panel bawah: tab Riwayat Alert / Likuidasi ----------
  const histEl = $("alertHistory"), bAlerts = $("bAlerts");
  const historyVisible = () => !bAlerts.classList.contains("hidden") && !document.hidden && !(B.layout && B.layout.isBottomMin());
  function renderHistory(fresh) {
    $("histCount").textContent = log.length ? `(${log.length})` : "";
    histEl.innerHTML = log.length ? log.map((a, i) =>
      `<div class="hist-row ${a.kind || ""}${fresh && i === 0 ? " new" : ""}"${a.sym ? ` data-s="${a.sym}" data-tf="${a.tf || ""}"` : ""} title="${esc(a.title + (a.body ? "\n" + a.body : ""))}">` +
      `<span class="muted">${app.fmtTime(a.t)}</span>` +
      `<span>${a.sym ? a.sym.replace(/USDT$/, "") + '<span class="muted">/USDT</span>' : "-"}</span>` +
      `<span class="muted">${a.tf || "-"}</span>` +
      `<span class="${a.kind === "up" ? "up" : a.kind === "down" ? "down" : ""}">${esc(a.title)}</span>` +
      `<span class="muted">${esc(a.body || "")}</span></div>`).join("")
      : `<div class="empty">Belum ada alert. Atur sumber alert lewat tombol 🔔 di kanan atas.</div>`;
  }
  histEl.addEventListener("click", (e) => {
    const r = e.target.closest("[data-s]"); if (r) app.open(r.dataset.s, r.dataset.tf || undefined);
  });
  $("histClear").addEventListener("click", () => {
    if (log.length && confirm("Hapus semua riwayat alert?")) { log = []; B.store.set("alert_log", log); renderHistory(); renderLog(); }
  });
  // Tab baru cukup menambah [data-btab], .btab-tools[data-for] dan .tab-body[data-bbody] di HTML.
  function showBottomTab(t) {
    document.querySelectorAll(".liq [data-btab]").forEach((b) => b.classList.toggle("on", b.dataset.btab === t));
    document.querySelectorAll(".liq .btab-tools").forEach((el) => el.classList.toggle("hidden", el.dataset.for !== t));
    document.querySelectorAll(".liq [data-bbody]").forEach((el) => el.classList.toggle("hidden", el.dataset.bbody !== t));
    if (B.layout && B.layout.isBottomMin()) B.layout.setBottomMin(false); // klik tab saat diminimize = buka lagi
    B.store.set("btab", t);
    if (t === "alerts") { unread = 0; renderBadge(); }
    B.emit("btab", t);
  }
  document.querySelector(".liq .btabs").addEventListener("click", (e) => {
    const b = e.target.closest("[data-btab]"); if (b) showBottomTab(b.dataset.btab);
  });
  document.addEventListener("visibilitychange", () => { if (historyVisible()) { unread = 0; renderBadge(); } });
  B.on("bottom-min", () => { if (historyVisible()) { unread = 0; renderBadge(); } });

  indexDrawings();
  const savedTab = B.store.get("btab", "alerts");
  const tabNames = [...document.querySelectorAll(".liq [data-btab]")].map((b) => b.dataset.btab);
  showBottomTab(tabNames.includes(savedTab) ? savedTab : "alerts");
  renderHistory();
  renderBadge();
  B.on("tz", () => { renderHistory(); renderLog(); });
  B.alerts = { toast, fire, config: () => cfg };
})();
