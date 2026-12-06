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
  const IND = B.btInd; // strategi indikator (DON, EMAX, ST, ADXT, MACD): entry market, tanpa TP
  // Parameter strategi indikator di form: [kunci, label, min, max, step]
  const IND_FIELDS = {
    DON: [["n", "Breakout (candle)", 5, 200], ["x", "Keluar (candle)", 2, 100]],
    EMAX: [["f", "EMA cepat", 2, 200], ["s", "EMA lambat", 3, 400]],
    ST: [["k", "Pengali ATR(10)", 0.5, 10, 0.5]],
    ADXT: [["th", "Ambang ADX", 5, 60]],
    MACD: [["t", "Filter EMA", 10, 400]],
  };
  const IND_NAME = { DON: "Donchian breakout", EMAX: "EMA cross", ST: "Supertrend", ADXT: "Tren ADX(14)", MACD: "MACD + filter EMA" };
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
    ind: Object.fromEntries(IND.KEYS.map((k) => [k, { on: false, ...IND.DEF[k] }])),
    money: { capital: 1000, riskPct: 1, maxLev: 5 },
    eqMode: "usd",
  };
  // Nilai tersimpan dipakai hanya bila jenisnya sama dengan default (berlaku di semua kedalaman), jadi konfigurasi lama tetap terbaca.
  function merge(def, s) {
    if (!s || typeof s !== "object") return def;
    for (const k in def) {
      if (def[k] && typeof def[k] === "object") merge(def[k], s[k]);
      else if (typeof s[k] === typeof def[k]) def[k] = s[k];
    }
    return def;
  }
  function loadCfg() { return merge(JSON.parse(JSON.stringify(DEF)), B.store.get("bt_cfg", null)); }
  let cfg = loadCfg();
  let running = false;

  function renderForm() {
    const num = (id, v, min, max, step) => `<input id="${id}" type="number" value="${v}" min="${min}" max="${max}" step="${step || 1}" />`;
    const chk = (id, v) => `<input id="${id}" type="checkbox"${v ? " checked" : ""} />`;
    const opts = (list, v) => list.map(([val, txt]) => `<option value="${val}"${val === v ? " selected" : ""}>${txt}</option>`).join("");
    $("btFormBasic").innerHTML = `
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
      <fieldset><legend>Modal</legend>
        <label class="f"><span>Modal awal ($)</span>${num("btCap", cfg.money.capital, 10, 1e9, 10)}</label>
        <label class="f" title="Rugi bila kena SL = persen ini dari modal saat itu (modal bertumbuh majemuk)"><span>Risiko per trade (%)</span>${num("btRisk", cfg.money.riskPct, 0.1, 10, 0.1)}</label>
        <label class="f" title="Nilai posisi maksimal = x × modal"><span>Leverage maks</span>${num("btLev", cfg.money.maxLev, 1, 125)}</label>
        <div class="bt-note muted">Simulasi memakai biaya per sisi di atas + slippage 0,02% per sisi. Trade yang masih terbuka tidak dihitung.</div>
      </fieldset>`;
    $("btForm").innerHTML = `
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
      <fieldset><legend>Strategi indikator</legend>
        ${IND.KEYS.map((k) => `<label class="f"><span>${chk("btInd" + k, cfg.ind[k].on)} ${IND_NAME[k]}</span></label>` +
          IND_FIELDS[k].map(([f, t, mn, mx, st]) => `<label class="f sub"><span>${t}</span>${num(`btInd${k}_${f}`, cfg.ind[k][f], mn, mx, st)}</label>`).join("") +
          `<label class="f sub" title="Jarak stop loss dari harga entry = x × ATR(14)"><span>SL (× ATR)</span>${num(`btInd${k}_sl`, cfg.ind[k].sl, 0.5, 10, 0.5)}</label>`).join("")}
        <div class="bt-note muted">Entry di open candle berikutnya setelah sinyal, tanpa TP: keluar saat kena SL, sinyal keluar, atau sinyal arah sebaliknya. RR, batas tunggu, dan kombinasi tidak berlaku. Setting awal = hasil riset 2020–2026 (Donchian & ADX & MACD di 1d, EMA & Supertrend di 4h).</div>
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
      </fieldset>
      <fieldset><legend>Data arsip</legend>
        <label class="f" title="Saat backtest dijalankan, file arsip data.binance.vision yang belum tersimpan di browser diunduh otomatis"><span>${chk("btAutoDl", cfg.autoDl)} Unduh otomatis yang belum ada</span></label>
        <div class="bt-quick bt-dl">
          <button type="button" id="btDl" class="btn" title="Unduh arsip untuk pair, timeframe, dan rentang di atas tanpa menjalankan backtest">⭳ Unduh data</button>
          <button type="button" id="btImp" class="btn" title="Impor file kline Binance (.csv atau .zip dari data.binance.vision)">📂 Impor CSV/ZIP</button>
          <input type="file" id="btImpFile" accept=".csv,.zip" multiple hidden />
        </div>
        <div id="btStore" class="bt-store"></div>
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
      ind: Object.fromEntries(IND.KEYS.map((k) => [k, { on: $("btInd" + k).checked,
        ...Object.fromEntries(IND_FIELDS[k].map(([f]) => [f, n(`btInd${k}_${f}`, IND.DEF[k][f])])), sl: Math.max(0.1, n(`btInd${k}_sl`, 2)) }])),
      money: { capital: Math.max(1, n("btCap", 1000)), riskPct: Math.min(10, Math.max(0.01, n("btRisk", 1))), maxLev: Math.max(1, n("btLev", 5)) },
      eqMode: cfg.eqMode,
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
    for (const id of ["btRun", "btCmp", "btDl", "btImp", "btOptBtn"]) if ($(id)) $(id).disabled = b;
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
    const zoneOn = [c.ob, c.qm, c.fib, c.bos, c.swp, c.fvg].some((x) => x && x.on);
    const singles = zoneOn ? buildSetups(bars, c, atr) : [], mode = c.combo.mode;
    const combos = mode === "single" ? [] : B.btCombo.combineSetups(singles, atr, c.combo, SETUPS);
    const setups = mode === "combo" ? combos : mode === "both" ? singles.concat(combos) : singles;
    const counts = { setups: setups.length, combos: combos.length, missed: 0, invalid: 0, expired: 0, skip: 0, skippedBusy: 0 };
    let trades = [];
    for (const s of setups) {
      const r = simulate(bars, s, c);
      if (r.status === "trade") trades.push(r); else counts[r.status]++;
    }
    if (c.ind && IND) for (const k of IND.KEYS) if (c.ind[k] && c.ind[k].on) trades.push(...IND.trades(bars, k, c.ind[k], c));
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
  let chart, candles, eqChart, eqLine, bhLine, lines = [];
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
    eqLine.setData([{ time: Math.floor(todayUTC() / 1000), value: 0 }]); // seri baseline kosong error saat kursor lewat (lightweight-charts 4.2)
    bhLine = eqChart.addLineSeries({ color: "#7c8696", lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: true, title: "buy & hold" });

    $("btPageSet").addEventListener("click", (e) => {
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
    $("btTrades").addEventListener("click", (e) => { const r = e.target.closest("[data-k]"); if (r) focusTrade(+r.dataset.k); });
    $("btFilter").addEventListener("click", (e) => { const f = e.target.dataset.f; if (f) { setFilter(f); if (last) render(); } });
    $("btEqMode").addEventListener("click", (e) => {
      const m = e.target.dataset.eq; if (!m) return;
      cfg.eqMode = m; B.store.set("bt_cfg", { ...B.store.get("bt_cfg", {}), eqMode: m });
      if (last) { drawEq(stats(visibleTrades()), last.money); eqChart.timeScale().fitContent(); }
      else $("btEqMode").querySelectorAll("[data-eq]").forEach((b) => b.classList.toggle("on", b.dataset.eq === m));
    });
    $("btEqMode").querySelectorAll("[data-eq]").forEach((b) => b.classList.toggle("on", b.dataset.eq === (cfg.eqMode === "r" ? "r" : "usd")));
    $("btOptBtn").addEventListener("click", openOpt);
    $("btOptBtn2").addEventListener("click", openOpt);
    $("btPageTabs").addEventListener("click", (e) => { const p = e.target.dataset.page; if (p && !e.target.disabled) setPage(p); });
    $("btBack").addEventListener("click", () => setPage("set"));
    $("btKpi").addEventListener("click", (e) => { if (e.target.dataset.back) setPage("set"); });
    $("btCmp").addEventListener("click", startCompare);
    $("btToCmp").addEventListener("click", () => showView("cmp"));
    $("btApplyAll").addEventListener("click", () => applyAll());
    $("btApplyAll2").addEventListener("click", () => applyAll());
    $("btCmpView").addEventListener("click", onCmp);
    $("btApply").addEventListener("click", () => { const one = last && B.btStrats.single(last.cfg); if (one) applyToTrading({ ...one, sym: last.cfg.sym }); });
    $("btCards").addEventListener("click", onCard);
    $("btPageSet").addEventListener("change", (e) => { if (e.target.closest(".bt-form")) { readForm(); renderCards(); } });
    $("btAdv").open = B.store.get("bt_adv", false) === true;
    $("btAdv").addEventListener("toggle", () => B.store.set("bt_adv", $("btAdv").open));
    $("btChartFold").addEventListener("toggle", () => { if ($("btChartFold").open && last) chart.timeScale().fitContent(); });
    renderCards();
    bindOpt();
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
  const FILTERS = ["all", ...SETUPS, "IND", "COMBO"]; // kode tombol #btFilter
  // Label kombinasi tidak punya tombol: semua tombol dilepas.
  function setFilter(f) {
    filter = f;
    $("btFilter").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.f === f));
  }

  // ---------- halaman Atur / Hasil ----------
  function setPage(p) {
    const res = p === "res" && !!(last || cmp);
    $("btPageSet").classList.toggle("hidden", res);
    $("btPageRes").classList.toggle("hidden", !res);
    $("btPageTabs").querySelectorAll("[data-page]").forEach((b) => b.classList.toggle("on", b.dataset.page === (res ? "res" : "set")));
    $("btTabNote").textContent = resView === "cmp" && cmp ? `Perbandingan TOP 5: ${cmp.sym}` : last ? `Hasil terakhir: ${last.cfg.sym} ${last.cfg.itv}` : "";
    if (res) showView(resView === "cmp" && cmp ? "cmp" : last ? "detail" : "cmp");
  }
  // Kartu TOP 5 + kartu "Setup saya". Kartu menyala = strategi tunggal yang sedang dipilih di form.
  function renderCards() {
    const cur = B.btStrats.single(cfg), usd = (v) => "$" + nf(v);
    $("btCards").innerHTML = B.btStrats.TOP.map((s, i) => {
      const on = cur && cur.key === s.key;
      return `<div class="bt-card-s${on ? " on" : ""}" data-strat="${s.id}"><div class="bt-card-top"><span class="bt-rank">#${i + 1}</span><b>${esc(B.btStrats.label(s.key, s.params))}</b><span class="bt-tf">${s.itv}</span></div>` +
        `<div class="bt-card-num"><span>$1.000 → <b class="up">${usd(s.riset.final)}</b></span><span>WR <b>${s.riset.wr}%</b></span><span>Kalah beruntun maks <b>${s.riset.streak}</b></span><span>DD <b>${s.riset.dd}%</b></span></div>` +
        `<div class="muted bt-card-why">${esc(s.why)}</div>` +
        `<div class="bt-card-btn"><button type="button" class="btn" data-pick="${s.id}">${on ? "✓ Dipilih" : "Pilih"}</button><button type="button" class="btn bt-apply" data-apply="${s.id}" title="Tampilkan sinyal strategi ini di chart Trading">📈 Terapkan ke Trading</button></div></div>`;
    }).join("") + `<div class="bt-card-s bt-card-mine${cur ? "" : " on"}"><div class="bt-card-top"><b>Setup saya</b></div><div class="muted bt-card-why">Order Block, Quasimodo, Fibonacci, BOS/CHoCH, liquidity sweep, FVG, dan kombinasinya. Diatur di Mode lanjutan.</div>` +
      `<div class="bt-card-btn"><button type="button" class="btn" data-mine="1">Buka mode lanjutan</button></div></div>`;
  }
  function onCard(e) {
    const t = e.target, find = (id) => B.btStrats.TOP.find((s) => s.id === id);
    if (t.dataset.pick) {
      cfg = B.btStrats.toCfg(find(t.dataset.pick), readForm());
      B.store.set("bt_cfg", cfg);
      renderForm(); bindPairPicker(); refreshStore(); renderCards();
    } else if (t.dataset.apply) {
      const s = find(t.dataset.apply), c = readForm();
      applyToTrading({ key: s.key, params: { ...s.params }, itv: s.itv, sym: c.sym });
    } else if (t.dataset.mine) {
      $("btAdv").open = true; $("btAdv").scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }
  // ================= Bandingkan TOP 5 =================
  // Tiap strategi dihitung di timeframe-nya sendiri (arsip 1d & 4h), modal & risiko sama (langkah Modal).
  let cmp = null, resView = "detail";
  async function startCompare() {
    if (running) return;
    const c = readForm();
    if (!c.sym) return status(`<span class="down">Pilih pair dulu.</span>`);
    const { from, to, clipped } = range(c);
    if (!isFinite(from) || !isFinite(to) || to <= from) return status(`<span class="down">Rentang tanggal tidak valid.</span>`);
    setBusy(true);
    let fetched = false;
    try {
      const barsByItv = {}, arcs = {};
      for (const itv of [...new Set(B.btStrats.TOP.map((s) => s.itv))]) {
        status(`Membaca data arsip ${itv}…`);
        const arc = await BD.loadArchive(c.sym, itv, from, to, { download: c.autoDl, onProg: progMsg(`Mengunduh ${itv}`) });
        fetched = fetched || arc.fetched; arcs[itv] = arc; barsByItv[itv] = arc.bars;
      }
      status("Menghitung 5 strategi…");
      await sleep(0);
      const res = B.btStrats.compareTop(barsByItv, { ...c.money, fee: c.fee, side: c.side });
      const d = barsByItv["1d"] && barsByItv["1d"].length ? barsByItv["1d"] : barsByItv["4h"];
      cmp = { sym: c.sym, from: c.from, to: c.to, res, bh: d && d.length ? B.btMoney.buyHold(d, c.money.capital, c.fee / 100) : null, first: d && d.length ? d[0].time : null, lastT: d && d.length ? d[d.length - 1].time : null, money: { ...c.money } };
      $("btPageTabs").querySelector('[data-page="res"]').disabled = false;
      resView = "cmp";
      setPage("res");
      status(`Perbandingan TOP 5 ${esc(c.sym)} selesai${tailMsg(arcs["1d"] || arcs["4h"], clipped)}`);
    } catch (e) {
      status(`<span class="down">${esc(e.message || e)}</span>`);
    } finally { setBusy(false); if (fetched) refreshStore(); }
  }
  function showView(v) {
    resView = v === "cmp" && cmp ? "cmp" : "detail";
    const isCmp = resView === "cmp";
    $("btCmpView").classList.toggle("hidden", !isCmp);
    $("btDetail").classList.toggle("hidden", isCmp);
    $("btToCmp").classList.toggle("hidden", isCmp || !cmp);
    $("btOptBtn2").classList.toggle("hidden", isCmp);
    $("btApplyAll").classList.toggle("hidden", !isCmp);
    if (isCmp) { $("btApply").classList.add("hidden"); renderCmp(); }
    else if (last) { render(); }
  }
  function spark(points, cap) {
    if (!points || points.length < 2) return "";
    const W = 240, H = 54, t0 = points[0].time, t1 = points[points.length - 1].time;
    const vs = points.map((p) => p.value).concat([cap]), lo = Math.min(...vs), hi = Math.max(...vs), sy = (v) => H - 3 - ((v - lo) / (hi - lo || 1)) * (H - 6);
    const d = points.map((p, i) => `${i ? "L" : "M"}${(((p.time - t0) / (t1 - t0 || 1)) * W).toFixed(1)},${sy(p.value).toFixed(1)}`).join("");
    const up = points[points.length - 1].value >= cap;
    return `<svg class="bt-spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><line x1="0" x2="${W}" y1="${sy(cap)}" y2="${sy(cap)}" class="base"/><path d="${d}" class="${up ? "up" : "down"}"/></svg>`;
  }
  function renderCmp() {
    const r = cmp.res, ok = r.filter((x) => !x.few && x.n), usd = (v) => "$" + nf(Math.round(v)), f1 = (v) => (v == null || !isFinite(v) ? "-" : v.toFixed(1));
    const best = (fn, hi) => { const v = ok.map(fn); return v.length ? (hi ? Math.max(...v) : Math.min(...v)) : null; };
    const bF = best((x) => x.final, true), bW = best((x) => x.wr, true), bD = best((x) => x.maxDDPct), bS = best((x) => x.maxStreak);
    const tag = (on, t) => (on ? `<span class="bt-best">${t}</span>` : "");
    $("btTitle").textContent = `${cmp.sym} · Bandingkan TOP 5 · ${cmp.first ? fmtD(cmp.first) + " – " + fmtD(cmp.lastT) : ""}`;
    const live = B.liveSignal && B.liveSignal.list ? B.liveSignal.list().map((x) => x.key) : [];
    $("btCmpView").innerHTML = `<div class="bt-cmp-note muted">Modal awal ${usd(cmp.money.capital)} · risiko ${cmp.money.riskPct}% per trade · tiap strategi di timeframe-nya sendiri${cmp.bh ? ` · buy &amp; hold: <b class="${cmp.bh.final >= cmp.money.capital ? "up" : "down"}">${usd(cmp.bh.final)}</b> (drawdown ${f1(cmp.bh.maxDDPct)}%)` : ""}</div>` +
      `<div class="bt-cmp-cards">` + r.map((x) => {
        const head = `<div class="bt-card-top"><b>${esc(x.name)}</b><span class="bt-tf">${x.itv}</span>${live.includes(x.key) ? `<span class="bt-live" title="Sedang aktif di chart Trading">● aktif</span>` : ""}</div>`;
        if (x.few || !x.n) return `<div class="bt-cmp-card dim">${head}<div class="muted">${x.few ? `Data ${x.itv} belum cukup (butuh ≥ 250 candle, ada ${x.bars}). Perpanjang periode.` : "Tidak ada trade di periode ini."}</div></div>`;
        return `<div class="bt-cmp-card">${head}` +
          `<div class="bt-cmp-final"><b class="${x.final >= cmp.money.capital ? "up" : "down"}">${usd(x.final)}</b>${tag(x.final === bF, "modal terbesar")}<span class="muted">${x.growthPct > 0 ? "+" : ""}${f1(x.growthPct)}%${x.cagrPct != null ? ` · ${f1(x.cagrPct)}%/tahun` : ""}</span></div>` +
          spark(x.points, cmp.money.capital) +
          `<div class="bt-cmp-stats"><span>Winrate <b>${f1(x.wr)}%</b>${tag(x.wr === bW, "tertinggi")}</span><span>Max DD <b class="down">${f1(x.maxDDPct)}%</b>${tag(x.maxDDPct === bD, "terkecil")}</span>` +
          `<span>Kalah beruntun <b>${x.maxStreak}</b>${tag(x.maxStreak === bS, "tersedikit")}</span><span class="muted">${x.n} trade${x.open ? ` · ${x.open} terbuka` : ""}</span></div>` +
          `<div class="bt-card-btn"><button type="button" class="btn" data-cdetail="${x.id}">Detail</button><button type="button" class="btn bt-apply" data-capply="${x.id}">📈 Terapkan</button></div></div>`;
      }).join("") + `</div>`;
  }
  function onCmp(e) {
    const t = e.target.closest("button"); if (!t || !cmp) return;
    const s = B.btStrats.TOP.find((x) => x.id === (t.dataset.cdetail || t.dataset.capply)); if (!s) return;
    if (t.dataset.capply) return applyToTrading({ key: s.key, params: { ...s.params }, itv: s.itv, sym: cmp.sym });
    cfg = B.btStrats.toCfg(s, { ...readForm(), sym: cmp.sym, from: cmp.from, to: cmp.to });
    B.store.set("bt_cfg", cfg);
    renderForm(); bindPairPicker(); refreshStore(); renderCards();
    start();
  }
  function applyAll() {
    if (!B.liveSignal || !B.liveSignal.applyAll) return status(`<span class="down">Fitur sinyal Trading belum termuat.</span>`);
    const sym = cmp ? cmp.sym : readForm().sym;
    B.liveSignal.applyAll(B.btStrats.TOP.map((s) => ({ key: s.key, params: { ...s.params }, itv: s.itv })), { sym, capital: cfg.money.capital, riskPct: cfg.money.riskPct, maxLev: cfg.money.maxLev });
  }
  // Pindah ke Trading dengan sinyal strategi ini (js/live-signal.js).
  function applyToTrading(st) {
    if (!B.liveSignal || !B.liveSignal.apply) return status(`<span class="down">Fitur sinyal Trading belum termuat.</span>`);
    B.liveSignal.apply({ ...st, capital: cfg.money.capital, riskPct: cfg.money.riskPct, maxLev: cfg.money.maxLev });
  }
  const status = (html) => { $("btStatus").innerHTML = html; };

  const anySetup = (c) => [c.ob, c.qm, c.fib, c.bos, c.swp, c.fvg].some((x) => x.on) || IND.KEYS.some((k) => c.ind[k].on);
  async function start() {
    if (running) return;
    const c = readForm();
    if (!anySetup(c)) return status(`<span class="down">Pilih minimal satu setup atau strategi indikator.</span>`);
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
      chart.timeScale().fitContent();
      $("btPageTabs").querySelector('[data-page="res"]').disabled = false;
      resView = "detail";
      setPage("res");
      status(`${nf(bars.length)} candle ${esc(c.sym)} ${c.itv} · ${fmtDT(bars[0].time)} – ${fmtDT(bars[bars.length - 1].time)}${c.combo.mode !== "single" ? ` · ${nf(res.counts.combos)} kombinasi ditemukan` : ""}${tailMsg(arc, clipped)}`);
    } catch (e) {
      status(`<span class="down">${esc(e.message || e)}</span>`);
    } finally { setBusy(false); if (arc && arc.fetched) refreshStore(); }
  }

  // filter: "all", kode setup tunggal, "COMBO" (semua trade kombinasi), atau label kombinasi (klik baris "Hasil per kombinasi")
  const visibleTrades = () => last.trades.filter((t) => filter === "all" || (filter === "COMBO" ? !!t.members : filter === "IND" ? IND.KEYS.includes(t.setup) : t.setup === filter));

  function render() {
    const list = visibleTrades(), st = stats(list), c = last.cfg, bars = last.bars;
    const mc = B.btMoney.equityCurve(list, bars, { ...c.money, fee: c.fee / 100 });
    last.money = mc;
    last.bh = B.btMoney.buyHold(bars, c.money.capital, c.fee / 100);
    const one = B.btStrats.single(c);
    const name = one ? B.btStrats.label(one.key, one.params) : setupNames(c);
    $("btTitle").textContent = `${c.sym} · ${c.itv} · ${name} · ${fmtD(bars[0].time)} – ${fmtD(bars[bars.length - 1].time)}`;
    $("btApply").classList.toggle("hidden", !one);
    const f = (v, d = 2) => (isFinite(v) ? v.toFixed(d) : v === Infinity ? "∞" : "-");
    const sg = (v) => (v > 0 ? "up" : v < 0 ? "down" : "");
    const big = (label, val, cl, sub) => `<div class="bt-kpi-card"><label>${label}</label><b class="${cl || ""}">${val}</b><span class="muted">${sub || ""}</span></div>`;
    const usd = (v) => "$" + nf(Math.round(v));
    $("btKpi").innerHTML = !st.n ? `<div class="empty">Tidak ada trade dengan pengaturan ini. <button type="button" class="btn" data-back="1">← Ubah pengaturan</button></div>` :
      big(`Modal akhir (awal ${usd(mc.capital)})`, usd(mc.final), sg(mc.final - mc.capital), `${mc.growthPct > 0 ? "+" : ""}${f(mc.growthPct, 1)}%${mc.cagrPct != null ? ` · ${f(mc.cagrPct, 1)}%/tahun` : ""} · buy &amp; hold ${usd(last.bh.final)}`) +
      big("Winrate", f(st.wr, 1) + "%", "", `${st.wins} menang / ${st.losses} kalah dari ${st.n} trade`) +
      big("Max drawdown modal", f(mc.maxDDPct, 1) + "%", mc.maxDDPct > 0 ? "down" : "", `buy &amp; hold ${f(last.bh.maxDDPct, 0)}%`) +
      big("Kalah beruntun maks", st.maxStreak, "", `risiko ${c.money.riskPct}% per trade`) +
      `<div class="bt-kpi-line muted">Total <b class="${sg(st.total)}">${f(st.total)}R</b> · rata-rata <b class="${sg(st.avg)}">${f(st.avg)}R</b>/trade · profit factor <b>${f(st.pf)}</b> · drawdown ${f(st.dd)}R${st.open ? ` · ${st.open} trade masih terbuka (tidak dihitung)` : ""}</div>`;

    const by = (fn) => { const s = stats(list.filter(fn)); return s.n ? `${s.n} trade · WR ${f(s.wr, 0)}% · <span class="${sg(s.total)}">${f(s.total)}R</span>` : "-"; };
    const k = last.counts;
    $("btSum").innerHTML = `<div class="bt-box-head"><h3>Rincian</h3></div><div class="bt-break">
        <div><span class="muted">Long</span> ${by((t) => t.dir === 1)}</div>
        <div><span class="muted">Short</span> ${by((t) => t.dir === -1)}</div>
        ${SETUPS.concat(IND.KEYS).filter((s) => (filter === "all" || filter === "IND") && list.some((t) => t.setup === s)).map((s) => `<div><span class="muted">${s}</span> ${by((t) => t.setup === s)}</div>`).join("")}
        ${k.setups || k.skippedBusy ? `<div class="muted" title="Setup terdeteksi yang tidak menjadi trade">${k.setups} setup${c.combo.mode !== "single" ? ` (${k.combos} kombinasi)` : ""} · ${k.expired} kedaluwarsa · ${k.missed} lolos tanpa entry · ${k.invalid} batal${k.skippedBusy ? ` · ${k.skippedBusy} dilewati (posisi masih terbuka)` : ""}</div>` : ""}
      </div>${comboTable()}`;
    $("btYears").innerHTML = yearCharts(mc);

    // marker entry & exit
    const mk = [];
    for (const t of list) {
      mk.push({ time: bars[t.fi].time, position: t.dir === 1 ? "belowBar" : "aboveBar", color: t.dir === 1 ? "#0ecb81" : "#f6465d", shape: t.dir === 1 ? "arrowUp" : "arrowDown", text: t.setup });
      if (t.xi >= 0) mk.push({ time: bars[t.xi].time, position: t.dir === 1 ? "aboveBar" : "belowBar", color: t.r > 0 ? "#0ecb81" : "#f6465d", shape: "circle", text: (t.r > 0 ? "+" : "") + t.r.toFixed(1) + "R" });
    }
    mk.sort((a, b) => a.time - b.time);
    candles.setMarkers(mk);
    drawEq(st, mc);
    eqChart.timeScale().fitContent();
    clearLines();
    renderTable();
  }
  // Nama setup yang menyala, mis. "OB + QM + Fib"
  function setupNames(c) {
    const z = [["ob", "OB"], ["qm", "QM"], ["fib", "Fib"], ["bos", "BOS"], ["swp", "Sweep"], ["fvg", "FVG"]].filter(([k]) => c[k].on).map(([, t]) => t);
    const i = IND.KEYS.filter((k) => c.ind[k].on).map((k) => B.btStrats.label(k, c.ind[k]));
    return z.concat(i).join(" + ") + (c.combo.mode !== "single" ? ` (${c.combo.mode === "combo" ? "kombinasi" : "tunggal + kombinasi"})` : "");
  }

  // Kurva: modal $ (strategi vs buy & hold putus-putus) atau R kumulatif.
  function drawEq(st, mc) {
    const bars = last.bars, money = cfg.eqMode !== "r";
    let pts = [];
    if (money) pts = mc.points.map((p) => ({ ...p }));
    else { let eq = 0; for (const t of st.closed) { eq += t.r; const time = bars[t.xi].time; if (pts.length && pts[pts.length - 1].time === time) pts[pts.length - 1].value = eq; else pts.push({ time, value: eq }); } }
    if (!pts.length) pts = [{ time: bars[0].time, value: money ? mc.capital : 0 }];
    eqLine.setData(pts); // data dulu: garis dasar di seri kosong membuat lightweight-charts error
    eqLine.applyOptions({ baseValue: { type: "price", price: money ? mc.capital : 0 } });
    bhLine.setData(money && last.bh ? last.bh.points : []);
    eqChart.applyOptions({ localization: { priceFormatter: money ? (v) => "$" + Math.round(v).toLocaleString("id-ID") : (v) => v.toFixed(1) + "R", timeFormatter: fmtDT } });
    $("btEqNote").textContent = money ? "Hijau/merah = strategi, garis putus-putus abu = buy & hold" : "R kumulatif setelah biaya";
    document.querySelectorAll("#btEqMode [data-eq]").forEach((b) => b.classList.toggle("on", b.dataset.eq === (money ? "usd" : "r")));
  }

  // Per tahun: grafik batang return & winrate (SVG) + tabel.
  function yearCharts(mc) {
    const ys = B.btMoney.yearly(mc, last.bars);
    if (!ys.some((y) => y.n)) return `<div class="empty">Belum ada trade selesai.</div>`;
    const f = (v, d = 1) => (v == null || !isFinite(v) ? "–" : v.toFixed(d));
    const W = 60 * ys.length + 40, H = 170, top = 18, bot = 22, mid = (H - bot + top) / 2;
    const maxR = Math.max(1, ...ys.map((y) => Math.abs(y.retPct || 0)));
    const ret = `<svg class="bt-ychart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Return modal per tahun">` +
      `<line x1="20" x2="${W - 10}" y1="${mid}" y2="${mid}" class="axis"/>` +
      ys.map((y, i) => { const x = 30 + i * 60, v = y.retPct; if (v == null) return `<text x="${x + 20}" y="${H - 6}" class="lbl">${y.year}</text>`;
        const h = (Math.abs(v) / maxR) * (mid - top), yy = v >= 0 ? mid - h : mid;
        return `<rect x="${x}" y="${yy}" width="40" height="${Math.max(1, h)}" rx="3" class="${v >= 0 ? "pos" : "neg"}"/><text x="${x + 20}" y="${v >= 0 ? yy - 4 : yy + h + 11}" class="val">${v > 0 ? "+" : ""}${f(v)}%</text><text x="${x + 20}" y="${H - 6}" class="lbl">${y.year}</text>`; }).join("") + `</svg>`;
    const y50 = top + (H - bot - top) / 2;
    const wr = `<svg class="bt-ychart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Winrate per tahun">` +
      `<line x1="20" x2="${W - 10}" y1="${H - bot}" y2="${H - bot}" class="axis"/><line x1="20" x2="${W - 10}" y1="${y50}" y2="${y50}" class="ref"/><text x="${W - 12}" y="${y50 - 3}" class="ref-lbl">50%</text>` +
      ys.map((y, i) => { const x = 30 + i * 60; if (y.wr == null) return `<text x="${x + 20}" y="${H - 6}" class="lbl">${y.year}</text>`;
        const h = (y.wr / 100) * (H - bot - top), yy = H - bot - h;
        return `<rect x="${x}" y="${yy}" width="40" height="${Math.max(1, h)}" rx="3" class="wr"/><text x="${x + 20}" y="${yy - 4}" class="val">${f(y.wr, 0)}%</text><text x="${x + 20}" y="${H - 6}" class="lbl">${y.year}</text>`; }).join("") + `</svg>`;
    return `<div class="bt-ycharts"><div><div class="muted bt-ycap">Return modal per tahun</div>${ret}</div><div><div class="muted bt-ycap">Winrate per tahun</div>${wr}</div></div>` +
      `<div class="bt-year-row head"><span>Tahun</span><span class="r">Trade</span><span class="r">Winrate</span><span class="r">Return</span><span class="r">Max DD</span><span class="r">Kalah beruntun</span><span class="r">Profit factor</span></div>` +
      ys.map((y) => `<div class="bt-year-row${y.retPct != null && y.retPct < 0 ? " neg" : ""}"><span>${y.year}</span><span class="r">${y.n}</span><span class="r">${y.wr == null ? "–" : f(y.wr, 0) + "%"}</span>` +
        `<span class="r ${y.retPct > 0 ? "up" : y.retPct < 0 ? "down" : ""}">${y.retPct == null ? "–" : (y.retPct > 0 ? "+" : "") + f(y.retPct) + "%"}</span>` +
        `<span class="r">${y.ddPct == null ? "–" : f(y.ddPct) + "%"}</span><span class="r">${y.maxStreak == null ? "–" : y.maxStreak}</span><span class="r">${y.pf == null ? "–" : f(y.pf, 2)}</span></div>`).join("");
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
        `<span>${fmtDT(bars[t.fi].time)}</span><span class="r">${fmtP(t.fill)}</span><span class="r">${fmtP(t.sl)}</span><span class="r">${t.tp == null ? "–" : fmtP(t.tp)}</span>` +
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
    pl(t.fill, "#f0b90b", "Entry", 0); pl(t.sl, "#f6465d", "SL", 2); if (t.tp != null) pl(t.tp, "#0ecb81", "TP", 2);
    const a = Math.min(t.refI, t.fi), b = t.xi >= 0 ? t.xi : last.bars.length - 1, pad = Math.max(20, Math.round((b - a) * 0.4));
    chart.timeScale().setVisibleLogicalRange({ from: a - pad, to: b + pad });
  }

  // ============================================================
  //  Optimasi otomatis (js/bt-opt.js): grid parameter, periode pilih / uji
  // ============================================================
  const OPT = B.btOpt;
  let optCancel = false, optRows = null, optSplit = 0;
  // [path, label] parameter yang bisa dioptimasi untuk setup yang dicentang
  function optParams(c) {
    const out = [];
    const z = [["ob", "OB pivot", "pivot"], ["qm", "QM pivot", "pivot"], ["fib", "Fib pivot", "pivot"], ["bos", "BOS pivot", "pivot"], ["swp", "Sweep pivot", "pivot"], ["swp", "Sweep toleransi equal", "eqTol"], ["fvg", "FVG gap minimal", "minGap"]];
    for (const [k, t, f] of z) if (c[k].on) out.push({ path: `${k}.${f}`, label: t, val: c[k][f] });
    if ([c.ob, c.qm, c.fib, c.bos, c.swp, c.fvg].some((x) => x.on)) out.push({ path: "rr", label: "Risk:Reward", val: c.rr }, { path: "slAtr", label: "Buffer SL (× ATR)", val: c.slAtr }, { path: "expiry", label: "Batas tunggu entry", val: c.expiry });
    for (const k of IND.KEYS) if (c.ind[k].on) {
      for (const [f, t] of IND_FIELDS[k]) out.push({ path: `ind.${k}.${f}`, label: `${IND_NAME[k]}: ${t}`, val: c.ind[k][f], ind: k });
      out.push({ path: `ind.${k}.sl`, label: `${IND_NAME[k]}: SL (× ATR)`, val: c.ind[k].sl, ind: k });
    }
    return out;
  }
  function optSpec() {
    return [...document.querySelectorAll("#btOptParams input[data-path]")].map((el) => ({ path: el.dataset.path, values: OPT.parseValues(el.value) })).filter((x) => x.values.length);
  }
  const optCombos = () => OPT.grid(optSpec()).filter(OPT.valid);
  function optCount() {
    const n = optCombos().length, el = $("btOptCount");
    el.textContent = `${nf(n)} kombinasi`;
    el.classList.toggle("down", n > OPT.MAX_COMBOS);
    $("btOptRun").disabled = running || n < 1 || n > OPT.MAX_COMBOS;
    if (n > OPT.MAX_COMBOS) el.textContent += ` (maks ${nf(OPT.MAX_COMBOS)}, kurangi nilai yang dicoba)`;
  }
  function openOpt() {
    if (running) return;
    const c = readForm();
    if (!anySetup(c)) return status(`<span class="down">Centang setup atau strategi indikator yang ingin dioptimasi.</span>`);
    const ps = optParams(c), { from, to } = range(c);
    const groups = [...new Set(ps.filter((p) => p.ind).map((p) => p.ind))];
    $("btOptParams").innerHTML = `<div class="muted bt-opt-hint">Isi nilai yang dicoba, dipisah koma (mis. <code>3,5,8</code>). Kosongkan untuk memakai nilai di form.</div>` +
      ps.map((p) => `<label class="f"><span>${esc(p.label)}</span><input type="text" data-path="${p.path}" value="${esc(p.val)}" spellcheck="false" /></label>`).join("") +
      (groups.length ? `<div class="bt-quick bt-opt-sug">${groups.map((k) => `<button type="button" class="btn" data-sug="${k}" title="Isi nilai dari riset 2020–2026 dan set pemisah periode ke 2024-01-01">Grid saran ${IND_NAME[k]}</button>`).join("")}</div>` : "");
    if (isFinite(from) && isFinite(to)) $("btOptSplit").value = iso(from + Math.round(((to - from) * 0.7) / DAY) * DAY);
    $("btOptStatus").textContent = `${c.sym} ${c.itv} · ${c.from} – ${c.to}`;
    $("btOptRes").innerHTML = "";
    optRows = null;
    $("btOpt").classList.remove("hidden");
    optCount();
  }
  const closeOpt = () => { optCancel = true; $("btOpt").classList.add("hidden"); };
  function optSuggest(k) {
    for (const sp of OPT.SUGGEST[k]) { const el = document.querySelector(`#btOptParams input[data-path="${sp.path}"]`); if (el) el.value = sp.values.join(","); }
    $("btOptSplit").value = "2024-01-01";
    optCount();
  }
  async function runOpt() {
    if (running) return;
    const combos = optCombos();
    if (!combos.length || combos.length > OPT.MAX_COMBOS) return optCount();
    const c = cfg, { from, to } = range(c);
    optSplit = Date.parse($("btOptSplit").value + "T00:00:00Z") / 1000;
    if (!isFinite(optSplit) || optSplit * 1000 <= from || optSplit * 1000 >= to) { $("btOptStatus").innerHTML = `<span class="down">Tanggal pemisah harus di dalam rentang ${c.from} – ${c.to}.</span>`; return; }
    setBusy(true); optCancel = false; $("btOptRun").disabled = true; $("btOptStop").disabled = false;
    const st = (h) => { $("btOptStatus").innerHTML = h; };
    try {
      st("Membaca data arsip…");
      const arc = await BD.loadArchive(c.sym, c.itv, from, to, { download: c.autoDl, onProg: (d, t) => st(t ? `Mengunduh arsip… ${d}/${t} file` : "Membaca data tersimpan…") });
      const bars = arc.bars;
      if (bars.length < 50) throw new Error("Data terlalu sedikit (kurang dari 50 candle).");
      const rows = [], t0 = Date.now();
      for (let i = 0; i < combos.length; i++) {
        if (optCancel) break;
        const res = run(bars, OPT.apply(c, combos[i])), sp = OPT.splitTrades(res.trades, bars, optSplit);
        rows.push({ combo: combos[i], is: OPT.summary(sp.is), os: OPT.summary(sp.os) });
        if (i % 5 === 4 || i === combos.length - 1) { st(`Menghitung ${nf(i + 1)}/${nf(combos.length)} kombinasi… (${Math.round((Date.now() - t0) / 1000)} dtk)`); await sleep(0); }
      }
      optRows = rows;
      st(`${optCancel ? "Dibatalkan. " : ""}${nf(rows.length)} kombinasi dihitung · ${nf(bars.length)} candle ${esc(c.sym)} ${c.itv} · periode pilih s/d ${$("btOptSplit").value}, uji sesudahnya`);
      renderOpt();
    } catch (e) { st(`<span class="down">${esc(e.message || e)}</span>`); }
    finally { setBusy(false); $("btOptStop").disabled = true; optCount(); }
  }
  function renderOpt() {
    if (!optRows) return;
    const metric = $("btOptMetric").value, minN = Math.max(0, Math.round(+$("btOptMin").value || 0)), hide = $("btOptHide").checked;
    let rows = OPT.rank(optRows, metric, minN);
    if (hide) rows = rows.filter((r) => r.os.total > 0);
    const f = (v, d = 1) => (v == null || !isFinite(v) ? "–" : v.toFixed(d));
    const sg = (v) => (v > 0 ? "up" : v < 0 ? "down" : "");
    const cell = (s) => `<span class="r">${s.n}</span><span class="r">${s.wr == null ? "–" : f(s.wr, 0) + "%"}</span><span class="r ${sg(s.total)}">${f(s.total)}</span><span class="r">${s.streak}</span>`;
    const label = (combo) => Object.entries(combo).map(([k, v]) => `${k.replace(/^ind\./, "")}=${v}`).join(" · ") || "(setting form)";
    const dropped = optRows.length - OPT.rank(optRows, metric, minN).length;
    $("btOptRes").innerHTML = `<div class="bt-opt-row head"><span>Setting</span><span class="r" title="Periode pilih">Trade</span><span class="r">WR</span><span class="r">Total R</span><span class="r" title="Kalah beruntun">Beruntun</span>` +
      `<span class="r" title="Periode uji">Trade uji</span><span class="r">WR uji</span><span class="r">Total R uji</span><span class="r">Beruntun uji</span><span>Uji untung</span><span></span></div>` +
      (rows.length ? rows.slice(0, 300).map((r) => `<div class="bt-opt-row" data-i="${optRows.indexOf(r)}"><span title="${esc(label(r.combo))}">${esc(label(r.combo))}</span>${cell(r.is)}${cell(r.os)}` +
        `<span class="${r.os.total > 0 ? "up" : "down"}">${r.os.n ? (r.os.total > 0 ? "ya" : "tidak") : "–"}</span><button type="button" class="btn" data-use="1">Pakai</button></div>`).join("")
        : `<div class="empty">Tidak ada setting yang lolos filter.</div>`) +
      (dropped ? `<div class="muted bt-opt-hint">${nf(dropped)} setting disembunyikan karena trade di periode pilih kurang dari ${minN}.</div>` : "");
  }
  function useOpt(i) {
    const r = optRows && optRows[i]; if (!r) return;
    cfg = OPT.apply(readForm(), r.combo);
    B.store.set("bt_cfg", cfg);
    renderForm(); bindPairPicker(); refreshStore(); renderCards();
    closeOpt();
    start();
  }
  function bindOpt() {
    $("btOptClose").addEventListener("click", closeOpt);
    $("btOptRun").addEventListener("click", runOpt);
    $("btOptStop").addEventListener("click", () => { optCancel = true; });
    $("btOptParams").addEventListener("input", optCount);
    $("btOptParams").addEventListener("click", (e) => { const k = e.target.dataset.sug; if (k) optSuggest(k); });
    for (const id of ["btOptMetric", "btOptMin", "btOptHide"]) $(id).addEventListener("change", renderOpt);
    $("btOptRes").addEventListener("click", (e) => { if (e.target.dataset.use) useOpt(+e.target.closest("[data-i]").dataset.i); });
  }

  // ---------- start ----------
  B.on("context", () => { if (inited) fillPairs(); }); // daftar pair siap setelah loadPairs
  B.backtest = { setMode, getMode: () => mode, run, stats };
  if (B.store.get("mode", "trade") === "bt") setMode("bt");
})();
