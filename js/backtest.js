/* Mode Backtest: tampilan terpisah (tombol "Trading | Backtest" di header) untuk menguji setup
   Order Block, Quasimodo, dan Fibonacci pada data historis kline Binance USDⓈ-M Futures dari arsip resmi data.binance.vision
   (js/bt-data.js: unduh otomatis / impor CSV, disimpan di IndexedDB). Backtest tidak memanggil API Binance.

   Aturan anti-lookahead:
   - Pivot dianggap terkonfirmasi setelah N candle di kanannya selesai (N = panjang pivot).
   - OB baru tersedia di candle setelah candle yang memecah struktur (BOS/CHoCH).
   - QM tersedia setelah swing ke-4 (yang memecah swing ke-2) terkonfirmasi; Fibonacci setelah ujung leg terkonfirmasi.
   Eksekusi: order limit di tepi zona / level fib. Bila SL dan TP tersentuh di candle yang sama, dianggap SL.
   Di candle entry hanya SL yang dicek (konservatif). Gap melewati SL/TP diisi di harga open. */
(() => {
  "use strict";
  const B = window.BFT, TA = B.ta, BD = B.btData;
  const $ = (id) => document.getElementById(id);
  const ITVS = ["1m", "5m", "15m", "1h", "4h", "1d"];
  const DAY = 86400000;
  const FIB_LEVELS = ["0.5", "0.618", "0.65", "0.786"];
  const SETUPS = ["OB", "QM", "FIB", "BOS", "SWP", "FVG"]; // urutan filter, ringkasan, dan label kombinasi
  const app = B.app;
  const fmtP = (p) => app.fmtPrice(p);

  // ============================================================
  //  Mode switch Trading | Backtest
  // ============================================================
  const grid = document.querySelector("main.grid"), view = $("btView"), sw = $("modeSw");
  const tradeOnly = document.querySelectorAll(".trade-only");
  let mode = "trade", inited = false;

  function setMode(m) {
    mode = m === "bt" ? "bt" : "trade";
    if (mode === "bt" && B.fullscreen && B.fullscreen.isOn()) B.fullscreen.toggle();
    grid.classList.toggle("hidden", mode === "bt");
    view.classList.toggle("hidden", mode !== "bt");
    tradeOnly.forEach((el) => el.classList.toggle("bt-hide", mode === "bt"));
    sw.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.mode === mode));
    B.store.set("mode", mode);
    if (mode === "bt") { init(); fillPairs(); }
    else if (B.overlay) B.overlay.invalidate();
    B.emit("mode", mode);
  }
  sw.addEventListener("click", (e) => { const m = e.target.dataset.mode; if (m && m !== mode) setMode(m); });

  // Selama mode Backtest, shortcut keyboard tampilan Trading (F, P, Delete, A, Esc) tidak boleh aktif.
  window.addEventListener("keydown", (e) => {
    if (mode !== "bt") return;
    const tag = (e.target && e.target.tagName) || "";
    if (/INPUT|SELECT|TEXTAREA/.test(tag)) return;
    e.stopPropagation();
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !e.ctrlKey && !e.metaKey && !e.altKey && stepTrade(e.key === "ArrowDown" ? 1 : -1)) e.preventDefault();
  }, true);

  // ============================================================
  //  Form & pengaturan (disimpan di bft_bt_cfg)
  // ============================================================
  const ind = B.settings ? B.settings.get() : null;
  // Tanggal form = tanggal UTC (sama dengan arsip). Arsip paling baru = kemarin (UTC).
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
  const todayUTC = () => Math.floor(Date.now() / DAY) * DAY;
  const yesterday = () => iso(todayUTC() - DAY);
  const MAX_FROM = "2020-01-01";
  const DEF = {
    sym: "", itv: "", from: iso(todayUTC() - 60 * DAY), to: iso(todayUTC() - DAY), autoDl: true,
    ob: { on: true, pivot: ind ? ind.ob.pivot : 5 },
    qm: { on: true, pivot: ind ? ind.qm.pivot : 5 },
    fib: { on: true, pivot: ind ? ind.fib.pivot : 10, level: "0.618", tp: "rr" },
    bos: { on: false, pivot: 5, kinds: "all" },
    swp: { on: false, pivot: 5, eqTol: 0.1 },
    fvg: { on: false, minGap: 0.2, entry: "mid" },
    combo: { mode: "single", minN: 2, window: 10, tol: 0.5 },
    side: "all", rr: 2, slAtr: 0.1, expiry: 50, fee: 0.04, oneAtATime: false,
  };
  function loadCfg() {
    const s = B.store.get("bt_cfg", null), out = JSON.parse(JSON.stringify(DEF));
    if (!s || typeof s !== "object") return out;
    for (const k in out) {
      if (out[k] && typeof out[k] === "object") { if (s[k] && typeof s[k] === "object") for (const kk in out[k]) if (typeof s[k][kk] === typeof out[k][kk]) out[k][kk] = s[k][kk]; }
      else if (typeof s[k] === typeof out[k]) out[k] = s[k];
    }
    return out;
  }
  let cfg = loadCfg();
  let running = false;

  function renderForm() {
    const num = (id, v, min, max, step) => `<input id="${id}" type="number" value="${v}" min="${min}" max="${max}" step="${step || 1}" />`;
    const chk = (id, v) => `<input id="${id}" type="checkbox"${v ? " checked" : ""} />`;
    const opts = (list, v) => list.map(([val, txt]) => `<option value="${val}"${val === v ? " selected" : ""}>${txt}</option>`).join("");
    $("btForm").innerHTML = `
      <fieldset><legend>Data</legend>
        <div class="f"><span>Pair</span><span id="btPair" class="bt-pair">
          <input id="btSym" type="hidden" value="${cfg.sym || app.getSymbol()}" />
          <button type="button" id="btPairBtn" class="btn" title="Pilih pair"></button>
        </span></div>
        <label class="f"><span>Timeframe</span><select id="btItv" class="sm">${ITVS.map((i) => `<option${i === (cfg.itv || app.getInterval()) ? " selected" : ""}>${i}</option>`).join("")}</select></label>
        <label class="f"><span>Dari</span><input id="btFrom" type="date" value="${cfg.from}" /></label>
        <label class="f"><span>Sampai</span><input id="btTo" type="date" value="${cfg.to}" /></label>
        <div class="bt-quick">${[[30, "30h"], [90, "90h"], [365, "1th"], [1095, "3th"], ["max", "Maks"]].map(([d, t]) => `<button type="button" class="btn" data-days="${d}"${d === "max" ? ` title="Dari ${MAX_FROM}"` : ""}>${t}</button>`).join("")}</div>
      </fieldset>
      <fieldset><legend>Data arsip</legend>
        <label class="f" title="Saat backtest dijalankan, file arsip data.binance.vision yang belum tersimpan di browser diunduh otomatis"><span>${chk("btAutoDl", cfg.autoDl)} Unduh otomatis yang belum ada</span></label>
        <div class="bt-quick bt-dl">
          <button type="button" id="btDl" class="btn" title="Unduh arsip untuk pair, timeframe, dan rentang di atas tanpa menjalankan backtest">⭳ Unduh data</button>
          <button type="button" id="btImp" class="btn" title="Impor file kline Binance (.csv atau .zip dari data.binance.vision)">📂 Impor CSV/ZIP</button>
          <input type="file" id="btImpFile" accept=".csv,.zip" multiple hidden />
        </div>
        <div id="btStore" class="bt-store"></div>
      </fieldset>
      <fieldset><legend>Setup</legend>
        <label class="f"><span>${chk("btObOn", cfg.ob.on)} Order Block</span></label>
        <label class="f sub"><span>Panjang pivot</span>${num("btObPiv", cfg.ob.pivot, 2, 20)}</label>
        <label class="f"><span>${chk("btQmOn", cfg.qm.on)} Quasimodo</span></label>
        <label class="f sub"><span>Panjang pivot</span>${num("btQmPiv", cfg.qm.pivot, 2, 20)}</label>
        <label class="f"><span>${chk("btFibOn", cfg.fib.on)} Fibonacci</span></label>
        <label class="f sub"><span>Panjang pivot</span>${num("btFibPiv", cfg.fib.pivot, 3, 50)}</label>
        <label class="f sub"><span>Level entry</span><select id="btFibLvl" class="sm">${FIB_LEVELS.map((l) => `<option${l === cfg.fib.level ? " selected" : ""}>${l}</option>`).join("")}</select></label>
        <label class="f sub"><span>Target</span><select id="btFibTp" class="sm"><option value="rr"${cfg.fib.tp === "rr" ? " selected" : ""}>Risk:Reward</option><option value="swing"${cfg.fib.tp === "swing" ? " selected" : ""}>Level 0 (ujung swing)</option></select></label>
        <label class="f"><span>${chk("btBosOn", cfg.bos.on)} BOS/CHoCH retest</span></label>
        <label class="f sub"><span>Panjang pivot</span>${num("btBosPiv", cfg.bos.pivot, 2, 20)}</label>
        <label class="f sub"><span>Jenis</span><select id="btBosKind" class="sm">${opts([["all", "BOS &amp; CHoCH"], ["bos", "BOS saja"], ["choch", "CHoCH saja"]], cfg.bos.kinds)}</select></label>
        <label class="f"><span>${chk("btSwpOn", cfg.swp.on)} Liquidity sweep</span></label>
        <label class="f sub"><span>Panjang pivot</span>${num("btSwpPiv", cfg.swp.pivot, 2, 20)}</label>
        <label class="f sub" title="Dua swing high/low dianggap sama bila selisihnya ≤ nilai ini × ATR"><span>Toleransi equal (× ATR)</span>${num("btSwpTol", cfg.swp.eqTol, 0, 1, 0.05)}</label>
        <label class="f"><span>${chk("btFvgOn", cfg.fvg.on)} Fair Value Gap</span></label>
        <label class="f sub"><span>Gap minimal (× ATR)</span>${num("btFvgMin", cfg.fvg.minGap, 0, 3, 0.05)}</label>
        <label class="f sub"><span>Entry</span><select id="btFvgEntry" class="sm">${opts([["mid", "Tengah gap (50%)"], ["edge", "Tepi gap"]], cfg.fvg.entry)}</select></label>
      </fieldset>
      <fieldset><legend>Kombinasi</legend>
        <label class="f"><span>Mode</span><select id="btComboMode" class="sm">${opts([["single", "Tunggal saja"], ["combo", "Kombinasi saja"], ["both", "Tunggal + kombinasi"]], cfg.combo.mode)}</select></label>
        <label class="f"><span>Minimal setup</span>${num("btComboMin", cfg.combo.minN, 2, 6)}</label>
        <label class="f" title="Setup-setup harus muncul dalam rentang candle ini"><span>Jendela waktu (candle)</span>${num("btComboWin", cfg.combo.window, 1, 200)}</label>
        <label class="f" title="Selisih harga entry maksimal antar setup"><span>Toleransi entry (× ATR)</span>${num("btComboTol", cfg.combo.tol, 0, 3, 0.05)}</label>
        <div class="bt-note muted">Kombinasi dibentuk dari setup yang dicentang di atas.</div>
      </fieldset>
      <fieldset><legend>Eksekusi</legend>
        <label class="f"><span>Arah</span><select id="btSide" class="sm"><option value="all">Long &amp; Short</option><option value="long">Long saja</option><option value="short">Short saja</option></select></label>
        <label class="f"><span>Risk:Reward (TP)</span>${num("btRR", cfg.rr, 0.5, 10, 0.1)}</label>
        <label class="f" title="SL diletakkan di luar zona / swing ditambah buffer = x × ATR(14)"><span>Buffer SL (× ATR)</span>${num("btSlAtr", cfg.slAtr, 0, 2, 0.05)}</label>
        <label class="f" title="Order limit dibatalkan bila tidak tersentuh dalam N candle"><span>Batas tunggu entry (candle)</span>${num("btExp", cfg.expiry, 1, 1000)}</label>
        <label class="f" title="Biaya per sisi (taker Binance Futures ≈ 0.05%, maker ≈ 0.02%)"><span>Biaya per sisi (%)</span>${num("btFee", cfg.fee, 0, 1, 0.01)}</label>
        <label class="f"><span>Maks. 1 posisi sekaligus</span>${chk("btOne", cfg.oneAtATime)}</label>
      </fieldset>`;
    $("btSide").value = cfg.side;
  }

  function readForm() {
    const n = (id, d) => { const v = +$(id).value; return isFinite(v) ? v : d; };
    cfg = {
      sym: $("btSym").value || app.getSymbol(), itv: $("btItv").value, from: $("btFrom").value, to: $("btTo").value,
      ob: { on: $("btObOn").checked, pivot: Math.round(n("btObPiv", 5)) },
      qm: { on: $("btQmOn").checked, pivot: Math.round(n("btQmPiv", 5)) },
      fib: { on: $("btFibOn").checked, pivot: Math.round(n("btFibPiv", 10)), level: $("btFibLvl").value, tp: $("btFibTp").value },
      bos: { on: $("btBosOn").checked, pivot: Math.round(n("btBosPiv", 5)), kinds: $("btBosKind").value },
      swp: { on: $("btSwpOn").checked, pivot: Math.round(n("btSwpPiv", 5)), eqTol: n("btSwpTol", 0.1) },
      fvg: { on: $("btFvgOn").checked, minGap: n("btFvgMin", 0.2), entry: $("btFvgEntry").value },
      combo: { mode: $("btComboMode").value, minN: Math.max(2, Math.min(6, Math.round(n("btComboMin", 2)))), window: Math.max(0, Math.round(n("btComboWin", 10))), tol: Math.max(0, n("btComboTol", 0.5)) },
      side: $("btSide").value, rr: n("btRR", 2), slAtr: n("btSlAtr", 0.1), expiry: Math.round(n("btExp", 50)),
      fee: n("btFee", 0.04), oneAtATime: $("btOne").checked, autoDl: $("btAutoDl").checked,
    };
    B.store.set("bt_cfg", cfg);
    return cfg;
  }

  // ---------- pemilih pair dengan pencarian (gaya sama dengan pemilih pair fullscreen) ----------
  let pop = null, pHl = 0, pShown = [];
  const popOpen = () => pop && !pop.classList.contains("hidden");
  function setSym(sym) {
    $("btSym").value = sym;
    $("btPairBtn").textContent = sym + " ▾";
  }
  function fillPairs() {
    const inp = $("btSym"); if (!inp) return;
    const syms = app.getPairs();
    let want = inp.value || cfg.sym || app.getSymbol();
    if (syms.size && !syms.has(want)) want = app.getSymbol();
    setSym(want);
    if (popOpen()) renderPop();
  }
  function ensurePop() {
    if (pop) return;
    pop = document.createElement("div");
    pop.className = "fs-pair-pop bt-pair-pop hidden";
    pop.innerHTML = `<input id="btPairSearch" type="search" placeholder="Cari pair… (Enter = pilih teratas)" autocomplete="off" spellcheck="false" /><div id="btPairList" class="scroll"></div>`;
    document.body.appendChild(pop);
    const q = $("btPairSearch"), list = $("btPairList");
    q.addEventListener("input", () => { pHl = 0; renderPop(); });
    q.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        pHl = Math.max(0, Math.min(pShown.length - 1, pHl + (e.key === "ArrowDown" ? 1 : -1)));
        renderPop();
        const el = list.querySelector(".hl"); if (el) el.scrollIntoView({ block: "nearest" });
      } else if (e.key === "Enter") { e.preventDefault(); if (pShown[pHl]) pickPair(pShown[pHl]); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePop(); }
    });
    list.addEventListener("click", (e) => { const r = e.target.closest("[data-s]"); if (r) pickPair(r.dataset.s); });
    document.addEventListener("mousedown", (e) => { if (popOpen() && !pop.contains(e.target) && !$("btPair").contains(e.target)) closePop(); });
    window.addEventListener("resize", () => { if (popOpen()) placePop(); });
  }
  function renderPop() {
    const q = $("btPairSearch").value.trim().toUpperCase().replace(/[^A-Z0-9]/g, ""), cur = $("btSym").value;
    const all = [...app.getPairs().values()].sort((a, b) => (b.qv || 0) - (a.qv || 0));
    const rows = all.filter((p) => !q || p.symbol.includes(q));
    pShown = rows.map((p) => p.symbol);
    // daftar pair belum termuat (mis. Binance tidak terjangkau): izinkan memakai teks yang diketik
    if (!rows.length && q) pShown = [q.endsWith("USDT") ? q : q + "USDT"];
    pHl = Math.min(pHl, Math.max(0, pShown.length - 1));
    $("btPairList").innerHTML = rows.length ? rows.map((p, i) =>
      `<div class="fs-pair-row${p.symbol === cur ? " sel" : ""}${i === pHl ? " hl" : ""}" data-s="${p.symbol}">` +
      `<span>${p.symbol.replace(/USDT$/, "")}<span class="muted">/USDT</span></span>` +
      `<span class="r">${fmtP(p.price)}</span><span class="r ${app.cls(p.change)}">${app.fmtPct(p.change)}</span></div>`).join("")
      : pShown.length ? `<div class="fs-pair-row hl" data-s="${pShown[0]}"><span>Pakai ${pShown[0]}</span><span></span><span></span></div>`
      : `<div class="empty">Tidak ada pair</div>`;
  }
  function placePop() {
    const r = $("btPairBtn").getBoundingClientRect();
    pop.style.left = Math.max(4, Math.min(r.left, window.innerWidth - pop.offsetWidth - 4)) + "px";
    pop.style.top = Math.min(r.bottom + 6, window.innerHeight - pop.offsetHeight - 4) + "px";
  }
  function openPop() {
    ensurePop();
    pop.classList.remove("hidden");
    $("btPairSearch").value = ""; pHl = 0; renderPop(); placePop();
    $("btPairSearch").focus();
  }
  function closePop() { if (!pop) return; pop.classList.add("hidden"); if (document.activeElement === $("btPairSearch")) $("btPairSearch").blur(); }
  function pickPair(sym) { closePop(); if (sym) setSym(sym); }
  function bindPairPicker() {
    $("btPairBtn").addEventListener("click", (e) => { e.stopPropagation(); popOpen() ? closePop() : openPop(); });
    fillPairs();
  }


  // ============================================================
  //  Data historis: arsip data.binance.vision (lihat js/bt-data.js)
  // ============================================================
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const esc = (t) => String(t).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
  const fmtD = (sec) => { const d = new Date(sec * 1000); return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${String(d.getUTCFullYear()).slice(2)}`; };
  const nf = (n) => n.toLocaleString("id-ID");

  // Rentang form -> [from, to) dalam ms UTC; "Sampai" dipotong ke kemarin (arsip paling baru).
  function range(c) {
    const from = Date.parse(c.from + "T00:00:00Z"), want = Date.parse(c.to + "T00:00:00Z") + DAY;
    const to = Math.min(want, todayUTC());
    return { from, to, clipped: want > to };
  }

  async function refreshStore() {
    const el = $("btStore"); if (!el) return;
    let list = [];
    try { list = await BD.db.list(); } catch (e) { el.innerHTML = `<div class="muted">Daftar data tersimpan tidak bisa dibaca (${esc(e.message || e)}).</div>`; return; }
    el.innerHTML = list.length ? list.map((g) =>
      `<div class="bt-store-row" data-sym="${esc(g.sym)}" data-itv="${esc(g.itv)}" title="Klik untuk memakai pair & timeframe ini">` +
      `<span><b>${esc(g.sym)}</b> ${esc(g.itv)} · ${nf(g.bars)} candle · ${fmtD(g.from)}–${fmtD(g.to)}</span>` +
      `<button type="button" class="bt-store-del" data-del="1" title="Hapus data ini dari browser">✕</button></div>`).join("")
      : `<div class="muted">Belum ada data tersimpan.</div>`;
  }

  function setBusy(b) {
    running = b;
    for (const id of ["btRun", "btDl", "btImp"]) if ($(id)) $(id).disabled = b;
  }

  const progMsg = (verb) => (done, total, info) => status(total
    ? `${verb} arsip… ${done}/${total} file${info && info.name ? ` (${esc(info.name)})` : ""}`
    : "Membaca data tersimpan…");
  const tailMsg = (r, clipped) => [
    clipped ? `data arsip s/d ${yesterday()}` : "",
    r.missing && r.missing.length ? `${r.missing.length} file tidak tersedia` : "",
    r.warn ? `<span class="down">${esc(r.warn)}</span>` : "",
  ].filter(Boolean).map((t) => " · " + t).join("");

  async function downloadOnly() {
    if (running) return;
    const c = readForm(), { from, to, clipped } = range(c);
    if (!isFinite(from) || !isFinite(to) || to <= from) return status(`<span class="down">Rentang tanggal tidak valid.</span>`);
    setBusy(true);
    try {
      const r = await BD.loadArchive(c.sym, c.itv, from, to, { download: true, onProg: progMsg("Mengunduh") });
      status(`Data ${esc(c.sym)} ${c.itv}: ${nf(r.bars.length)} candle (${r.fetched} file baru diunduh)${tailMsg(r, clipped)}`);
    } catch (e) {
      status(`<span class="down">${esc(e.message || e)}</span>`);
    } finally { setBusy(false); refreshStore(); }
  }

  async function importChosen(files) {
    if (running || !files.length) return;
    const c = readForm();
    setBusy(true);
    try {
      status(`Mengimpor ${files.length} file…`);
      const r = await BD.importFiles(files, { sym: c.sym, itv: c.itv });
      setSym(r.sym); $("btItv").value = r.itv; readForm();
      status(`Impor ${r.files} file ${esc(r.sym)} ${r.itv}: ${nf(r.bars)} candle (${nf(r.bad)} baris rusak).` + (r.warn ? ` <span class="down">${esc(r.warn)}</span>` : ""));
    } catch (e) {
      status(`<span class="down">${esc(e.message || e)}</span>`);
    } finally { setBusy(false); refreshStore(); }
  }

  // ============================================================
  //  Deteksi setup (logika sama dengan js/indicators/*, tanpa loop mitigasi ke depan)
  // ============================================================
  function zoneQM(bars, atr, a, dir) {
    const bar = bars[a.i], minZ = (atr[a.i] || bar.high - bar.low) * 0.15;
    if (dir === -1) { const top = a.price; return { top, bottom: Math.min(Math.max(bar.open, bar.close), top - minZ) }; }
    const bottom = a.price; return { bottom, top: Math.max(Math.min(bar.open, bar.close), bottom + minZ) };
  }

  function buildSetups(bars, c, atr) {
    const out = [];
    const buf = (i) => (atr[i] || 0) * c.slAtr;

    if (c.ob.on) { // = js/indicators/orderblock.js
      const st = B.structure.analyze(bars, c.ob.pivot), seen = new Set();
      for (const ev of st.events) {
        const s = ev.swingI, j = ev.i;
        if (j - s < 1) continue;
        let m = s;
        for (let x = s; x <= j; x++) if (ev.dir === 1 ? bars[x].low < bars[m].low : bars[x].high > bars[m].high) m = x;
        const opposite = (b) => (ev.dir === 1 ? b.close < b.open : b.close > b.open);
        let k = m;
        while (k >= s && !opposite(bars[k])) k--;
        if (k < s) k = m;
        const key = k + ":" + ev.dir;
        if (seen.has(key)) continue;
        seen.add(key);
        const top = bars[k].high, bottom = bars[k].low;
        out.push({
          setup: "OB", dir: ev.dir, avail: j + 1, refI: k, note: `OB ${ev.kind}`,
          entry: ev.dir === 1 ? top : bottom, sl: ev.dir === 1 ? bottom - buf(j) : top + buf(j),
        });
      }
    }

    if (c.qm.on) { // = js/indicators/quasimodo.js
      const len = c.qm.pivot, sws = TA.alternate(TA.pivots(bars, len));
      for (let k = 0; k + 3 < sws.length; k++) {
        const a = sws[k], b = sws[k + 1], cc = sws[k + 2], d = sws[k + 3];
        let dir = 0;
        if (a.type === "H" && cc.price > a.price && d.price < b.price) dir = -1;
        else if (a.type === "L" && cc.price < a.price && d.price > b.price) dir = 1;
        if (!dir) continue;
        const z = zoneQM(bars, atr, a, dir), av = d.i + len + 1;
        out.push({
          setup: "QM", dir, avail: av, refI: a.i, note: dir === 1 ? "QM bullish" : "QM bearish",
          entry: dir === 1 ? z.top : z.bottom, sl: dir === 1 ? cc.price - buf(av - 1) : cc.price + buf(av - 1),
          inv: cc.price, // close melewati head = pola batal
        });
      }
    }

    if (c.fib.on) { // leg swing signifikan, sama dengan js/indicators/fibonacci.js
      const len = c.fib.pivot, sws = TA.alternate(TA.pivots(bars, len)), r = +c.fib.level;
      for (let k = 1; k < sws.length; k++) {
        const a = sws[k - 1], b = sws[k], dir = b.type === "H" ? 1 : -1, range = Math.abs(b.price - a.price);
        if (!(range > 0)) continue;
        const av = b.i + len + 1;
        out.push({
          setup: "FIB", dir, avail: av, refI: a.i, note: `Fib ${c.fib.level} leg ${dir === 1 ? "naik" : "turun"}`,
          entry: b.price - dir * r * range, sl: a.price - dir * buf(av - 1),
          tp: c.fib.tp === "swing" ? b.price : null,
          inv: a.price, // close melewati level 1 = leg batal
        });
      }
    }
    const S = B.btSmc;
    if (c.bos.on) out.push(...S.bosRetest(bars, atr, B.structure.analyze(bars, c.bos.pivot).events, { pivot: c.bos.pivot, kinds: c.bos.kinds, slAtr: c.slAtr }));
    if (c.swp.on) out.push(...S.sweeps(bars, atr, TA.pivots(bars, c.swp.pivot), { pivot: c.swp.pivot, eqTol: c.swp.eqTol, slAtr: c.slAtr }));
    if (c.fvg.on) out.push(...S.fvgs(bars, atr, { minGap: c.fvg.minGap, entry: c.fvg.entry, slAtr: c.slAtr }));
    return out.filter((s) => s.avail < bars.length && (c.side === "all" || (c.side === "long" ? s.dir === 1 : s.dir === -1)));
  }

  // ============================================================
  //  Simulasi satu setup
  // ============================================================
  function simulate(bars, s, c) {
    const d = s.dir, risk0 = (s.entry - s.sl) * d;
    if (!(risk0 > 0)) return { status: "skip" };
    const tp = s.tp != null ? s.tp : s.entry + d * c.rr * risk0;
    if ((tp - s.entry) * d <= 0) return { status: "skip" };

    // 1) menunggu order limit tersentuh
    const end = Math.min(bars.length, s.avail + c.expiry);
    let fi = -1, fill = 0;
    for (let x = s.avail; x < end; x++) {
      const b = bars[x];
      const touch = d === 1 ? b.low <= s.entry : b.high >= s.entry;
      if (touch) { fi = x; fill = d === 1 ? Math.min(b.open, s.entry) : Math.max(b.open, s.entry); break; }
      if (d === 1 ? b.high >= tp : b.low <= tp) return { status: "missed" };          // target tercapai tanpa entry
      if (s.inv != null && (d === 1 ? b.close < s.inv : b.close > s.inv)) return { status: "invalid" };
    }
    if (fi < 0) return { status: "expired" };
    if ((fill - s.sl) * d <= 0) return { status: "skip" };                              // gap melewati SL

    // 2) posisi terbuka sampai SL / TP
    for (let x = fi; x < bars.length; x++) {
      const b = bars[x];
      const hitSL = d === 1 ? b.low <= s.sl : b.high >= s.sl;
      const hitTP = x > fi && (d === 1 ? b.high >= tp : b.low <= tp);
      let exit = null, res = null;
      if (hitSL) { exit = x > fi ? (d === 1 ? Math.min(b.open, s.sl) : Math.max(b.open, s.sl)) : s.sl; res = "SL"; }
      else if (hitTP) { exit = d === 1 ? Math.max(b.open, tp) : Math.min(b.open, tp); res = "TP"; }
      if (exit != null) return trade(s, c, fi, fill, tp, x, exit, res);
    }
    return trade(s, c, fi, fill, tp, -1, bars[bars.length - 1].close, "OPEN");
  }

  function trade(s, c, fi, fill, tp, xi, exit, res) {
    const risk = (fill - s.sl) * s.dir;
    const gross = ((exit - fill) * s.dir) / risk;
    const feeR = ((c.fee / 100) * (fill + exit)) / risk;
    return {
      status: "trade", setup: s.setup, members: s.members, note: s.note, dir: s.dir, fi, fill, sl: s.sl, tp, xi, exit, res, refI: s.refI,
      r: gross - feeR, pct: ((exit - fill) / fill) * 100 * s.dir,
    };
  }

  function run(bars, c) {
    const atr = TA.atr(bars, 14);
    const singles = buildSetups(bars, c, atr), mode = c.combo.mode;
    const combos = mode === "single" ? [] : B.btCombo.combineSetups(singles, atr, c.combo, SETUPS);
    const setups = mode === "combo" ? combos : mode === "both" ? singles.concat(combos) : singles;
    const counts = { setups: setups.length, combos: combos.length, missed: 0, invalid: 0, expired: 0, skip: 0, skippedBusy: 0 };
    let trades = [];
    for (const s of setups) {
      const r = simulate(bars, s, c);
      if (r.status === "trade") trades.push(r); else counts[r.status]++;
    }
    trades.sort((a, b) => a.fi - b.fi);
    if (c.oneAtATime) {
      const kept = []; let busyTo = -1;
      for (const t of trades) {
        if (t.fi <= busyTo) { counts.skippedBusy++; continue; }
        kept.push(t); busyTo = t.xi < 0 ? Infinity : t.xi;
      }
      trades = kept;
    }
    return { trades, counts };
  }

  function stats(list) {
    const closed = list.filter((t) => t.res !== "OPEN").sort((a, b) => a.xi - b.xi);
    const wins = closed.filter((t) => t.r > 0), losses = closed.filter((t) => t.r <= 0);
    const sumW = wins.reduce((s, t) => s + t.r, 0), sumL = -losses.reduce((s, t) => s + t.r, 0);
    let eq = 0, peak = 0, dd = 0, streak = 0, maxStreak = 0;
    for (const t of closed) {
      eq += t.r; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq);
      streak = t.r <= 0 ? streak + 1 : 0; maxStreak = Math.max(maxStreak, streak);
    }
    return {
      n: closed.length, open: list.length - closed.length, wins: wins.length, losses: losses.length,
      wr: closed.length ? (wins.length / closed.length) * 100 : NaN,
      total: eq, avg: closed.length ? eq / closed.length : NaN,
      pf: sumL > 0 ? sumW / sumL : sumW > 0 ? Infinity : NaN, dd, maxStreak, closed,
    };
  }

  // ============================================================
  //  Chart & tampilan hasil
  // ============================================================
  let chart, candles, eqChart, eqLine, lines = [];
  let last = null; // { bars, trades, ... }
  const useUtc = () => { try { return localStorage.getItem("bft_tz") === "utc"; } catch { return false; } };
  const p2 = (n) => String(n).padStart(2, "0");
  function fmtDT(t) {
    const d = new Date(t * 1000), u = useUtc();
    const Y = u ? d.getUTCFullYear() : d.getFullYear(), M = (u ? d.getUTCMonth() : d.getMonth()) + 1, D = u ? d.getUTCDate() : d.getDate();
    const h = u ? d.getUTCHours() : d.getHours(), m = u ? d.getUTCMinutes() : d.getMinutes();
    return `${p2(D)}/${p2(M)}/${String(Y).slice(2)} ${p2(h)}:${p2(m)}`;
  }
  const tick = (t, type) => {
    const d = new Date(t * 1000), u = useUtc();
    if (type === 0) return String(u ? d.getUTCFullYear() : d.getFullYear());
    if (type === 1) return ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"][u ? d.getUTCMonth() : d.getMonth()];
    if (type === 2) return String(u ? d.getUTCDate() : d.getDate());
    return `${p2(u ? d.getUTCHours() : d.getHours())}:${p2(u ? d.getUTCMinutes() : d.getMinutes())}`;
  };
  const chartOpts = () => ({
    autoSize: true,
    layout: { background: { color: "#141820" }, textColor: "#7c8696", fontFamily: "JetBrains Mono, Consolas, monospace" },
    grid: { vertLines: { color: "#1c222c" }, horzLines: { color: "#1c222c" } },
    rightPriceScale: { borderColor: "#232a36" },
    timeScale: { borderColor: "#232a36", timeVisible: true, secondsVisible: false, tickMarkFormatter: tick },
    crosshair: { mode: LightweightCharts.CrosshairMode.Normal },
    localization: { priceFormatter: fmtP, timeFormatter: fmtDT },
  });

  function init() {
    if (inited) return;
    inited = true;
    renderForm();
    bindPairPicker();
    chart = LightweightCharts.createChart($("btChart"), chartOpts());
    candles = chart.addCandlestickSeries({ upColor: "#0ecb81", downColor: "#f6465d", borderVisible: false, wickUpColor: "#0ecb81", wickDownColor: "#f6465d" });
    eqChart = LightweightCharts.createChart($("btEq"), { ...chartOpts(), localization: { priceFormatter: (v) => v.toFixed(1) + "R", timeFormatter: fmtDT } });
    eqLine = eqChart.addBaselineSeries({ baseValue: { type: "price", price: 0 }, lineWidth: 2,
      topLineColor: "#0ecb81", topFillColor1: "rgba(14,203,129,.25)", topFillColor2: "rgba(14,203,129,.02)",
      bottomLineColor: "#f6465d", bottomFillColor1: "rgba(246,70,93,.02)", bottomFillColor2: "rgba(246,70,93,.25)" });

    $("btForm").addEventListener("click", (e) => {
      const d = e.target.dataset.days;
      if (d) { $("btTo").value = yesterday(); $("btFrom").value = d === "max" ? MAX_FROM : iso(todayUTC() - +d * DAY); return; }
      const row = e.target.closest(".bt-store-row");
      if (!row) return;
      if (e.target.dataset.del) {
        if (running || !confirm(`Hapus data ${row.dataset.sym} ${row.dataset.itv} dari browser?`)) return;
        BD.db.remove(row.dataset.sym, row.dataset.itv).catch((er) => status(`<span class="down">${esc(er.message || er)}</span>`)).then(refreshStore);
        return;
      }
      setSym(row.dataset.sym); $("btItv").value = row.dataset.itv;
    });
    $("btDl").addEventListener("click", downloadOnly);
    $("btImp").addEventListener("click", () => { if (!running) $("btImpFile").click(); });
    $("btImpFile").addEventListener("change", (e) => { const f = [...e.target.files]; e.target.value = ""; importChosen(f); });
    refreshStore();
    $("btRun").addEventListener("click", start);
    $("btHead").addEventListener("click", (e) => { const h = e.target.closest("[data-sort]"); if (h) sortBy(h.dataset.sort); });
    renderSortHead();
    $("btSideMin").addEventListener("click", () => setSideMin(true));
    $("btSideStrip").addEventListener("click", () => setSideMin(false));
    setSideMin(B.store.get("bt_side_min", false) === true);
    const rz = $("btResize");
    rz.addEventListener("pointerdown", (e) => {
      e.preventDefault(); rz.setPointerCapture(e.pointerId); rz.classList.add("drag");
      const move = (ev) => setListH(view.getBoundingClientRect().bottom - ev.clientY - 4);
      const up = () => { rz.classList.remove("drag"); rz.removeEventListener("pointermove", move); rz.removeEventListener("pointerup", up); rz.removeEventListener("pointercancel", up); };
      rz.addEventListener("pointermove", move); rz.addEventListener("pointerup", up); rz.addEventListener("pointercancel", up);
    });
    rz.addEventListener("dblclick", () => setListH(LIST_H));
    const savedH = () => +B.store.get("bt_list_h", LIST_H) || LIST_H;
    window.addEventListener("resize", () => setListH(savedH(), false));
    setListH(savedH(), false);
    $("btTrades").addEventListener("click", (e) => { const r = e.target.closest("[data-k]"); if (r) focusTrade(+r.dataset.k); });
    $("btFilter").addEventListener("click", (e) => { const f = e.target.dataset.f; if (f) { setFilter(f); if (last) render(); } });
    $("btSum").addEventListener("click", (e) => {
      const r = e.target.closest("[data-combo]"); if (!r || !last) return;
      setFilter(filter === r.dataset.combo ? "all" : r.dataset.combo); // klik lagi = kembali ke Semua
      render();
    });
    B.on("tz", () => {
      const o = { timeScale: { tickMarkFormatter: (t, ty) => tick(t, ty) }, localization: { timeFormatter: (t) => fmtDT(t) } };
      chart.applyOptions(o); eqChart.applyOptions(o);
      if (last) renderTable();
    });
  }

  let filter = "all";
  const FILTERS = ["all", ...SETUPS, "COMBO"]; // kode tombol #btFilter
  // Label kombinasi tidak punya tombol: semua tombol dilepas.
  function setFilter(f) {
    filter = f;
    $("btFilter").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.f === f));
  }

  // Tinggi tabel trade bisa diseret (handle di atas tabel), disimpan di bft_bt_list_h; dibatasi 120..(tinggi jendela − 260) px,
  // dan chart + kurva ekuitas tetap kebagian minimal 220 px.
  const LIST_H = 230, CHART_MIN = 220;
  function setListH(px, save = true) {
    let max = window.innerHeight - 260;
    const sum = view.querySelector(".bt-sum");
    if (view.clientHeight && sum) max = Math.min(max, view.clientHeight - sum.offsetHeight - 4 - 5 - CHART_MIN - 8);
    const h = Math.round(Math.max(120, Math.min(max, px)));
    view.style.setProperty("--bt-list-h", h + "px");
    if (save) B.store.set("bt_list_h", h);
  }

  // Panel setup bisa diciutkan jadi strip (« / »), keadaan disimpan di bft_bt_side_min.
  function setSideMin(min) {
    view.classList.toggle("bt-side-min", min);
    if (min) closePop();
    B.store.set("bt_side_min", min);
  }
  const status = (html) => { $("btStatus").innerHTML = html; };

  async function start() {
    if (running) return;
    const c = readForm();
    if (![c.ob, c.qm, c.fib, c.bos, c.swp, c.fvg].some((x) => x.on)) return status(`<span class="down">Pilih minimal satu setup.</span>`);
    const { from, to, clipped } = range(c);
    if (!isFinite(from) || !isFinite(to) || to <= from) return status(`<span class="down">Rentang tanggal tidak valid.</span>`);
    setBusy(true);
    let arc = null;
    try {
      status("Membaca data arsip…");
      arc = await BD.loadArchive(c.sym, c.itv, from, to, { download: c.autoDl, onProg: progMsg("Mengunduh") });
      const bars = arc.bars;
      if (bars.length < 50) throw new Error("Data terlalu sedikit (kurang dari 50 candle).");
      status("Menghitung…");
      await sleep(0);
      const res = run(bars, c);
      last = { bars, cfg: c, ...res }; selK = -1;
      if (!FILTERS.includes(filter)) setFilter("all"); // filter label kombinasi dari hasil sebelumnya
      candles.setData(bars.map(({ time, open, high, low, close }) => ({ time, open, high, low, close })));
      render();
      setListH(+B.store.get("bt_list_h", LIST_H) || LIST_H, false); // ringkasan bisa lebih tinggi setelah ada hasil
      chart.timeScale().fitContent();
      status(`${nf(bars.length)} candle ${esc(c.sym)} ${c.itv} · ${fmtDT(bars[0].time)} – ${fmtDT(bars[bars.length - 1].time)}${c.combo.mode !== "single" ? ` · ${nf(res.counts.combos)} kombinasi ditemukan` : ""}${tailMsg(arc, clipped)}`);
    } catch (e) {
      status(`<span class="down">${esc(e.message || e)}</span>`);
    } finally { setBusy(false); if (arc && arc.fetched) refreshStore(); }
  }

  // filter: "all", kode setup tunggal, "COMBO" (semua trade kombinasi), atau label kombinasi (klik baris "Hasil per kombinasi")
  const visibleTrades = () => last.trades.filter((t) => filter === "all" || (filter === "COMBO" ? !!t.members : t.setup === filter));

  function render() {
    const list = visibleTrades(), st = stats(list), c = last.cfg;
    $("btTitle").textContent = `${c.sym} · ${c.itv}`;
    const f = (v, d = 2) => (isFinite(v) ? v.toFixed(d) : v === Infinity ? "∞" : "-");
    const sg = (v) => (v > 0 ? "up" : v < 0 ? "down" : "");
    const card = (label, val, cl = "", title = "") => `<div class="bt-card"${title ? ` title="${title}"` : ""}><label>${label}</label><b class="${cl}">${val}</b></div>`;
    const by = (fn) => { const s = stats(list.filter(fn)); return s.n ? `${s.n} trade · WR ${f(s.wr, 0)}% · <span class="${sg(s.total)}">${f(s.total)}R</span>` : "-"; };
    const k = last.counts;
    $("btSum").innerHTML =
      card("Trade selesai", st.n + (st.open ? ` <span class="muted">(+${st.open} terbuka)</span>` : "")) +
      card("Winrate", f(st.wr, 1) + "%", "", `${st.wins} menang / ${st.losses} kalah`) +
      card("Total", f(st.total) + "R", sg(st.total), "Jumlah R setelah biaya") +
      card("Rata-rata / trade", f(st.avg) + "R", sg(st.avg)) +
      card("Profit factor", f(st.pf)) +
      card("Max drawdown", f(st.dd) + "R", st.dd > 0 ? "down" : "") +
      card("Kalah beruntun", st.maxStreak) +
      `<div class="bt-break">
        <div><span class="muted">Long</span> ${by((t) => t.dir === 1)}</div>
        <div><span class="muted">Short</span> ${by((t) => t.dir === -1)}</div>
        ${SETUPS.filter((s) => filter === "all" && list.some((t) => t.setup === s)).map((s) => `<div><span class="muted">${s}</span> ${by((t) => t.setup === s)}</div>`).join("")}
        <div class="muted" title="Setup terdeteksi yang tidak menjadi trade">${k.setups} setup${c.combo.mode !== "single" ? ` (${k.combos} kombinasi)` : ""} · ${k.expired} kedaluwarsa · ${k.missed} lolos tanpa entry · ${k.invalid} batal${k.skippedBusy ? ` · ${k.skippedBusy} dilewati (posisi masih terbuka)` : ""}</div>
      </div>${comboTable()}`;

    // marker entry & exit
    const bars = last.bars, mk = [];
    for (const t of list) {
      mk.push({ time: bars[t.fi].time, position: t.dir === 1 ? "belowBar" : "aboveBar", color: t.dir === 1 ? "#0ecb81" : "#f6465d", shape: t.dir === 1 ? "arrowUp" : "arrowDown", text: t.setup });
      if (t.xi >= 0) mk.push({ time: bars[t.xi].time, position: t.dir === 1 ? "aboveBar" : "belowBar", color: t.r > 0 ? "#0ecb81" : "#f6465d", shape: "circle", text: (t.r > 0 ? "+" : "") + t.r.toFixed(1) + "R" });
    }
    mk.sort((a, b) => a.time - b.time);
    candles.setMarkers(mk);

    // kurva ekuitas (R kumulatif per candle exit)
    const pts = []; let eq = 0;
    for (const t of st.closed) {
      eq += t.r;
      const time = bars[t.xi].time;
      if (pts.length && pts[pts.length - 1].time === time) pts[pts.length - 1].value = eq; else pts.push({ time, value: eq });
    }
    eqLine.setData(pts);
    eqChart.timeScale().fitContent();
    clearLines();
    renderTable();
  }

  // Hasil per kombinasi: satu baris per label yang muncul, urut Total R turun; klik baris = filter tabel trade ke label itu.
  function comboTable() {
    const groups = new Map();
    for (const t of last.trades) if (t.members) { if (!groups.has(t.setup)) groups.set(t.setup, []); groups.get(t.setup).push(t); }
    if (!groups.size) return "";
    const f = (v, d = 2) => (isFinite(v) ? v.toFixed(d) : "-");
    const sg = (v) => (v > 0 ? "up" : v < 0 ? "down" : "");
    const rows = [...groups].map(([label, list]) => ({ label, st: stats(list) })).sort((a, b) => b.st.total - a.st.total || a.label.localeCompare(b.label));
    return `<div class="bt-combo"><div class="bt-combo-row head"><span>Hasil per kombinasi</span><span class="r">Trade</span><span class="r">Winrate</span><span class="r">Total R</span><span class="r">Rata-rata R</span></div>` +
      rows.map(({ label, st }) => `<div class="bt-combo-row${filter === label ? " on" : ""}" data-combo="${label}" title="Klik untuk menampilkan trade ${label} saja"><span>${label}</span>` +
        `<span class="r">${st.n}${st.open ? `<span class="muted">+${st.open}</span>` : ""}</span><span class="r">${f(st.wr, 1)}%</span>` +
        `<span class="r ${sg(st.total)}">${f(st.total)}</span><span class="r ${sg(st.avg)}">${f(st.avg)}</span></div>`).join("") + `</div>`;
  }

  // ---------- urutan tabel (klik judul kolom), disimpan di bft_bt_sort ----------
  const SORT_KEYS = ["no", "setup", "dir", "entry", "fill", "sl", "tp", "exit", "res", "r"];
  let sort = B.store.get("bt_sort", null);
  if (!sort || !SORT_KEYS.includes(sort.key) || (sort.dir !== 1 && sort.dir !== -1)) sort = { key: "no", dir: 1 };
  let selK = -1; // index trade terpilih di last.trades
  const shownTrades = () => B.btUtil.sortTrades(visibleTrades(), sort.key, sort.dir);
  function renderSortHead() {
    document.querySelectorAll("#btHead [data-sort]").forEach((el) => {
      const on = el.dataset.sort === sort.key;
      el.classList.toggle("sorted", on); el.classList.toggle("desc", on && sort.dir === -1);
    });
  }
  function sortBy(key) {
    sort = { key, dir: sort.key === key ? -sort.dir : 1 };
    B.store.set("bt_sort", sort);
    renderSortHead();
    if (last) renderTable();
  }
  // ↑/↓: pindah ke trade berikut/sebelumnya sesuai urutan tampil. true bila ada yang dipilih.
  function stepTrade(d) {
    if (!last) return false;
    const rows = [...document.querySelectorAll("#btTrades .bt-row")];
    if (!rows.length) return false;
    const cur = rows.findIndex((r) => +r.dataset.k === selK);
    const next = cur < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, cur + d));
    focusTrade(+rows[next].dataset.k);
    rows[next].scrollIntoView({ block: "nearest" });
    return true;
  }

  function renderTable() {
    const list = shownTrades(), bars = last.bars;
    $("btCount").textContent = `${list.length} trade`;
    $("btTrades").innerHTML = list.length ? list.map((t, i) => {
      const idx = last.trades.indexOf(t);
      const res = t.res === "OPEN" ? `<span class="muted">terbuka</span>` : `<span class="${t.r > 0 ? "up" : "down"}">${t.res}</span>`;
      return `<div class="bt-row${idx === selK ? " sel" : ""}" data-k="${idx}"><span class="muted">${i + 1}</span><span title="${t.members ? `${t.setup} — ${t.note}` : t.note}">${t.setup}</span>` +
        `<span class="${t.dir === 1 ? "up" : "down"}">${t.dir === 1 ? "Long" : "Short"}</span>` +
        `<span>${fmtDT(bars[t.fi].time)}</span><span class="r">${fmtP(t.fill)}</span><span class="r">${fmtP(t.sl)}</span><span class="r">${fmtP(t.tp)}</span>` +
        `<span>${t.xi >= 0 ? fmtDT(bars[t.xi].time) : "-"}</span><span>${res}</span>` +
        `<span class="r ${t.r > 0 ? "up" : t.r < 0 ? "down" : ""}">${(t.r > 0 ? "+" : "") + t.r.toFixed(2)}R</span></div>`;
    }).join("") : `<div class="empty">Tidak ada trade dengan pengaturan ini.</div>`;
  }

  function clearLines() { lines.forEach((l) => candles.removePriceLine(l)); lines = []; }
  function focusTrade(k) {
    const t = last && last.trades[k]; if (!t) return;
    selK = k;
    document.querySelectorAll("#btTrades .bt-row").forEach((r) => r.classList.toggle("sel", +r.dataset.k === k));
    clearLines();
    const pl = (price, color, title, style) => lines.push(candles.createPriceLine({ price, color, title, lineWidth: 1, lineStyle: style, axisLabelVisible: true }));
    pl(t.fill, "#f0b90b", "Entry", 0); pl(t.sl, "#f6465d", "SL", 2); pl(t.tp, "#0ecb81", "TP", 2);
    const a = Math.min(t.refI, t.fi), b = t.xi >= 0 ? t.xi : last.bars.length - 1, pad = Math.max(20, Math.round((b - a) * 0.4));
    chart.timeScale().setVisibleLogicalRange({ from: a - pad, to: b + pad });
  }

  // ---------- start ----------
  B.on("context", () => { if (inited) fillPairs(); }); // daftar pair siap setelah loadPairs
  B.backtest = { setMode, getMode: () => mode, run, stats };
  if (B.store.get("mode", "trade") === "bt") setMode("bt");
})();
