/* Screener bias multi-timeframe (15m, 1h, 4h, 1d) untuk pair USDT perpetual dengan volume 24 jam terbesar.
   - Setiap pair dipindai di 4 timeframe. Kolom "Searah" = jumlah TF Bullish dikurangi jumlah TF Bearish (−4 … +4).
   - Candle diambil satu request per pair+TF dengan jeda (SCREENER_DELAY_MS) dan di-cache di memori
     (TTL: 15m=3 mnt, 1h=5 mnt, 4h=15 mnt, 1d=30 mnt). Pindai ulang hanya mengambil TF yang cache-nya kedaluwarsa.
   - Respons 429/418 dari Binance menghentikan pemindaian sampai Retry-After lewat.
   - Hasil terakhir disimpan di localStorage supaya langsung tampil setelah refresh.
   - Memancarkan event "bias-change" dan "aligned" untuk alert. */
(() => {
  "use strict";
  const B = window.BFT, app = B.app, C = window.DASH_CONFIG;
  const $ = (id) => document.getElementById(id);
  const TFS = ["15m", "1h", "4h", "1d"];
  const TTL = { "15m": 180e3, "1h": 300e3, "4h": 900e3, "1d": 1800e3 };
  const DELAY = C.SCREENER_DELAY_MS ?? 250;
  const LIMIT = Math.min(C.SCREENER_KLINES || 499, 1000);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
  const sgn = (n) => (n > 0 ? "+" : "") + n;

  const barCache = new Map(); // `${sym}_${tf}` -> { at, bars }
  B.store.del("scr"); // format lama (satu timeframe)
  const st = {
    top: [30, 40, 50].includes(B.store.get("scr_top", 0)) ? B.store.get("scr_top") : (C.SCREENER_TOP || 30),
    sort: { key: "align", dir: -1 }, filter: "all",
    scanId: 0, running: false, blockedUntil: 0, lastAt: 0,
  };
  // rows: symbol -> { symbol, tf: { "15m": {score,label,reasons,at}, ... } }
  let rows = new Map();
  (() => {
    const s = B.store.get("scr_mtf", null);
    if (s && Array.isArray(s.rows)) { rows = new Map(s.rows.map((r) => [r.symbol, r])); st.lastAt = s.at || 0; }
  })();
  const persist = () => B.store.set("scr_mtf", { at: st.lastAt, rows: [...rows.values()] });

  function align(r) {
    let bull = 0, bear = 0, n = 0;
    for (const tf of TFS) {
      const c = r.tf[tf]; if (!c) continue;
      n++; if (c.label === "Bullish") bull++; else if (c.label === "Bearish") bear++;
    }
    return { v: bull - bear, bull, bear, n, full: n === TFS.length && (bull === n || bear === n) };
  }
  const total = (r) => TFS.reduce((s, tf) => s + (r.tf[tf] ? r.tf[tf].score : 0), 0);

  // ---------- data ----------
  async function fetchKlines(sym, tf) {
    const res = await fetch(`${app.REST}/fapi/v1/klines?symbol=${sym}&interval=${tf}&limit=${LIMIT}`);
    if (res.status === 429 || res.status === 418) {
      const e = new Error("rate limit"); e.rate = true; e.wait = +res.headers.get("Retry-After") || 60; throw e;
    }
    if (!res.ok) throw new Error("HTTP " + res.status);
    const used = +res.headers.get("X-MBX-USED-WEIGHT-1M"); // hanya terbaca bila header diekspos CORS
    if (used > 1800) { status(`Bobot API tinggi (${used}/2400), jeda 15 dtk…`); await sleep(15000); }
    return (await res.json()).map(app.toBar);
  }
  function computeCell(bars) {
    const a = B.analysis.run(bars, B.settings.get(), { fib: false });
    return { score: a.bias.score, label: a.bias.label, reasons: a.bias.reasons, at: Date.now() };
  }
  // simpan hasil satu TF; silent = jangan memancarkan alert (mis. saat pengaturan berubah)
  function setCell(sym, tf, cell, silent) {
    const r = rows.get(sym) || { symbol: sym, tf: {} };
    const prev = r.tf[tf];
    const before = align(r);
    r.tf[tf] = cell;
    rows.set(sym, r);
    if (silent) return;
    if (prev && prev.label !== cell.label) B.emit("bias-change", { symbol: sym, tf, from: prev.label, to: cell.label, score: cell.score });
    const after = align(r);
    if (after.full && !(before.full && Math.sign(before.v) === Math.sign(after.v))) B.emit("aligned", { symbol: sym, dir: Math.sign(after.v) });
  }

  async function scan() {
    const now = Date.now();
    if (now < st.blockedUntil) { status(`Rate limit Binance — coba lagi dalam ${Math.ceil((st.blockedUntil - now) / 1000)} dtk.`); return; }
    const id = ++st.scanId;
    const syms = [...app.getPairs().values()].sort((a, b) => (b.qv || 0) - (a.qv || 0)).slice(0, st.top).map((p) => p.symbol);
    if (!syms.length) { status("Daftar pair belum dimuat."); return; }
    st.running = true; updateBtn();
    let fetched = 0, cached = 0, failed = 0, stopped = false;
    outer:
    for (let i = 0; i < syms.length; i++) {
      const sym = syms[i];
      for (const tf of TFS) {
        if (id !== st.scanId) return;
        const k = sym + "_" + tf;
        let entry = barCache.get(k);
        if (!entry || Date.now() - entry.at > TTL[tf]) {
          status(`Memindai ${i + 1}/${syms.length} · ${sym} · ${tf}`);
          try {
            entry = { at: Date.now(), bars: await fetchKlines(sym, tf) };
            barCache.set(k, entry); fetched++;
          } catch (e) {
            if (id !== st.scanId) return;
            if (e.rate) {
              st.blockedUntil = Date.now() + e.wait * 1000; stopped = true;
              status(`Kena rate limit Binance (HTTP 429/418). Dihentikan, coba lagi dalam ${e.wait} dtk.`);
              break outer;
            }
            failed++; await sleep(DELAY); continue;
          }
          if (id !== st.scanId) return;
          await sleep(DELAY);
        } else cached++;
        if (entry.bars.length > 30) {
          try { setCell(sym, tf, computeCell(entry.bars)); } catch (e) { console.error("[screener]", sym, tf, e); }
        }
        renderSoon();
      }
    }
    if (id !== st.scanId) return;
    if (!stopped) for (const s of [...rows.keys()]) if (!syms.includes(s)) rows.delete(s);
    st.running = false; st.lastAt = Date.now();
    persist(); updateBtn(); render();
    if (!stopped) {
      status(`Selesai ${app.fmtTime(Date.now())} ${app.tzName()} · ${syms.length} pair × 4 TF · ${fetched} diambil, ${cached} dari cache` +
        (failed ? `, ${failed} gagal` : ""));
    }
  }
  function recomputeFromCache() {
    let n = 0;
    for (const sym of rows.keys()) {
      for (const tf of TFS) {
        const e = barCache.get(sym + "_" + tf);
        if (e && e.bars.length > 30) { setCell(sym, tf, computeCell(e.bars), true); n++; }
      }
    }
    if (n) { persist(); render(); }
  }

  // ---------- UI ----------
  function status(t) { $("scrStatus").textContent = t; }
  function updateBtn() { $("scrRun").textContent = st.running ? "Memindai…" : "Pindai"; $("scrRun").disabled = st.running; }
  let rTimer = null;
  function renderSoon() { if (!rTimer) rTimer = setTimeout(() => { rTimer = null; render(); }, 250); }

  const FILTERS = {
    all: () => true,
    bull: (a) => a.v >= 3,
    bear: (a) => a.v <= -3,
    full: (a) => a.full,
  };
  function render() {
    const pairs = app.getPairs();
    const all = [...rows.values()].map((r) => ({ r, a: align(r), sum: total(r), ch: pairs.get(r.symbol) ? pairs.get(r.symbol).change : NaN }));
    const cnt = { bull: 0, bear: 0, full: 0 };
    all.forEach(({ a }) => { if (a.v >= 3) cnt.bull++; if (a.v <= -3) cnt.bear++; if (a.full) cnt.full++; });
    $("scrCount").innerHTML = all.length ? `<span class="up">▲${cnt.bull}</span> <span class="down">▼${cnt.bear}</span> ⇅${cnt.full}` : "";
    const list = all.filter(({ a }) => FILTERS[st.filter](a));
    const { key, dir } = st.sort;
    const val = (x) => key === "align" ? x.a.v * 100 + x.sum : TFS.includes(key) ? (x.r.tf[key] ? x.r.tf[key].score : 99 * dir) : 0;
    list.sort((x, y) => key === "symbol" ? x.r.symbol.localeCompare(y.r.symbol) * dir : (val(x) - val(y)) * dir || x.r.symbol.localeCompare(y.r.symbol));
    const cur = app.getSymbol(), curTf = app.getInterval();
    $("scrList").innerHTML = list.map(({ r, a, sum, ch }) => {
      const cells = TFS.map((tf) => {
        const c = r.tf[tf];
        if (!c) return `<span class="tfc none" data-tf="${tf}">·</span>`;
        const on = r.symbol === cur && tf === curTf ? " cur" : "";
        return `<span class="tfc ${c.label.toLowerCase()}${on}" data-tf="${tf}" title="${esc(`${r.symbol} ${tf}: ${c.label} (skor ${sgn(c.score)})\n` + c.reasons.join("\n") + "\n\nKlik untuk membuka chart " + tf)}">${sgn(c.score)}</span>`;
      }).join("");
      const al = a.v > 0 ? `<span class="up">▲${a.v}</span>` : a.v < 0 ? `<span class="down">▼${-a.v}</span>` : `<span class="muted">0</span>`;
      return `<div class="scr-row${r.symbol === cur ? " sel" : ""}${a.full ? (a.v > 0 ? " full-up" : " full-down") : ""}" data-s="${r.symbol}" ` +
        `title="${esc(`${r.symbol} · 24j ${app.fmtPct(ch)} · total skor ${sgn(sum)}\n${a.bull} TF Bullish, ${a.bear} TF Bearish${a.full ? " — SEMUA SEARAH" : ""}`)}">` +
        `<span class="sym">${r.symbol.replace(/USDT$/, "")}</span>${cells}<span class="r al">${al}${a.full ? "★" : ""}</span></div>`;
    }).join("") ||
      `<div class="empty">${st.running ? "Memindai…" : rows.size ? "Tidak ada pair yang cocok dengan filter." : "Klik <b>Pindai</b> untuk memulai."}</div>`;
    document.querySelectorAll("#tabScreener [data-ssort]").forEach((el) => {
      el.classList.toggle("active", el.dataset.ssort === key);
      el.classList.toggle("asc", dir === 1);
    });
  }

  $("scrTop").value = String(st.top);
  $("scrTop").addEventListener("change", (e) => { st.top = +e.target.value; B.store.set("scr_top", st.top); scan(); });
  $("scrRun").addEventListener("click", () => scan());
  $("scrFilter").addEventListener("click", (e) => {
    const f = e.target.closest("[data-f]"); if (!f) return;
    st.filter = f.dataset.f;
    $("scrFilter").querySelectorAll("[data-f]").forEach((b) => b.classList.toggle("on", b === f));
    render();
  });
  document.querySelector("#tabScreener .table-head").addEventListener("click", (e) => {
    const k = e.target.dataset.ssort; if (!k) return;
    st.sort = st.sort.key === k ? { key: k, dir: -st.sort.dir } : { key: k, dir: k === "symbol" ? 1 : -1 };
    render();
  });
  // klik sel TF -> buka di timeframe itu; klik nama pair/kolom lain -> buka dengan timeframe chart sekarang
  $("scrList").addEventListener("click", (e) => {
    const r = e.target.closest("[data-s]"); if (!r) return;
    const cell = e.target.closest("[data-tf]");
    app.open(r.dataset.s, cell ? cell.dataset.tf : undefined);
  });

  let autoTimer = null;
  $("scrAuto").checked = !!B.store.get("scr_auto", false);
  function setAuto(on) {
    clearInterval(autoTimer); autoTimer = null;
    if (on) autoTimer = setInterval(() => { if (!st.running) scan(); }, 60e3);
  }
  $("scrAuto").addEventListener("change", (e) => { B.store.set("scr_auto", e.target.checked); setAuto(e.target.checked); });

  // ---------- tab Pair / Screener ----------
  const visible = () => !$("tabScreener").classList.contains("hidden");
  function showTab(t) {
    document.querySelectorAll(".pairs .tabs [data-tab]").forEach((b) => b.classList.toggle("on", b.dataset.tab === t));
    $("tabPairs").classList.toggle("hidden", t !== "pairs");
    $("tabScreener").classList.toggle("hidden", t !== "screener");
    B.store.set("tab", t);
    if (t === "screener") {
      render();
      const stale = !st.lastAt || Date.now() - st.lastAt > TTL["15m"];
      if (!st.running && (stale || !rows.size) && app.getPairs().size) scan();
    }
  }
  document.querySelector(".pairs .tabs").addEventListener("click", (e) => {
    const b = e.target.closest("[data-tab]"); if (b) showTab(b.dataset.tab);
  });

  B.on("context", () => { if (visible()) render(); });
  B.on("settings", recomputeFromCache);

  if (st.lastAt) status(`Hasil tersimpan ${new Date(st.lastAt).toLocaleString("id-ID", { hour12: false })}. Klik Pindai untuk memperbarui.`);
  render();
  // auto-scan & tab tersimpan: tunggu daftar pair dari REST
  const t0 = Date.now();
  const wait = setInterval(() => {
    if (!app.getPairs().size) { if (Date.now() - t0 > 60e3) clearInterval(wait); return; }
    clearInterval(wait);
    if (B.store.get("tab", "pairs") === "screener") showTab("screener");
    setAuto($("scrAuto").checked);
    if ($("scrAuto").checked && !st.running) scan();
  }, 300);
  if (B.store.get("tab", "pairs") === "screener") showTab("screener");
})();
