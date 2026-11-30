/* Tab Backtest (panel bawah): winrate tiap kondisi indikator + kombinasinya di Top 50 pair.
   - Data: 1500 candle per pair per TF lewat B.klines (jeda BACKTEST_DELAY_MS, berhenti saat rate limit 429/418),
     di-cache di memori dengan TTL seperti screener. Candle terakhir yang belum close dibuang.
   - Hitungan: B.backtest.replay (tanpa lookahead) -> evaluate (simulasi trade, kombinasi, filter EMA200 & TF atas)
     -> aggregate per pair per TF. Diproses bertahap supaya UI tidak beku (tanpa Web Worker agar jalan juga via file://).
   - Hasil terakhir disimpan ringkas di localStorage (bft_bt_last); pilihan TF & jendela di bft_bt_cfg. */
(() => {
  "use strict";
  const B = window.BFT, app = B.app, C = window.DASH_CONFIG, BT = B.backtest;
  const $ = (id) => document.getElementById(id);
  const TFS = ["15m", "1h", "4h"];
  const HTF = { "15m": "1h", "1h": "4h", "4h": "1d" };
  const TTL = { "15m": 180e3, "1h": 300e3, "4h": 900e3, "1d": 1800e3 };
  const TOP = C.BACKTEST_TOP || 50, LIMIT = C.BACKTEST_KLINES || 1500, DELAY = C.BACKTEST_DELAY_MS ?? 500;
  const MIN_BARS = 250;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));

  // ---------- nama kondisi ----------
  const BASE_NAME = {
    qm: "Hit Quasimodo", ob: "Hit Order Block", gp: "Hit Golden Pocket", bos: "Break struktur (BOS/CHoCH)", bias: "Bias skor ±3",
    "qm+gp": "QM + Golden Pocket", "ob+gp": "OB + Golden Pocket", "qm+ob": "QM + OB", "qm+ob+gp": "QM + OB + Golden Pocket",
  };
  function condName(c) {
    const m = c.match(/^(.*?)(\+ema|\+htf)?$/);
    return BASE_NAME[m[1]] + (m[2] === "+ema" ? " + EMA200" : m[2] === "+htf" ? " + Bias TF atas" : "");
  }
  const COND_TIP = {
    qm: "Harga masuk zona entry QM yang belum invalid. SL di luar head.",
    ob: "Harga masuk order block aktif yang belum ditembus. SL di luar kotak OB.",
    gp: "Harga masuk area 0.618–0.65 fib otomatis. SL di luar level 0.786.",
    bos: "Close menembus swing (BOS/CHoCH). SL di luar swing terakhir.",
    bias: "Skor bias melewati +3 (Long) / −3 (Short). SL di luar swing terakhir.",
  };

  // ---------- state ----------
  const cfg = (() => {
    const c = B.store.get("bt_cfg", {}) || {};
    const tfs = Array.isArray(c.tfs) ? c.tfs.filter((t) => TFS.includes(t)) : TFS.slice();
    return { tfs: tfs.length ? tfs : TFS.slice(), window: [1, 3, 5].includes(c.window) ? c.window : 3 };
  })();
  const view = { tf: "all", dir: 0, min: 20, small: false, sort: { key: "winrate", dir: -1 }, detail: null };
  const st = { running: false, runId: 0 }; // blokir rate limit dicatat bersama di B.klines.blockedUntil
  const cache = new Map(); // `${sym}_${tf}` -> { at, bars }
  let result = loadResult();

  // Simpan ringkas: perPair[tf][sym] = [[idxKondisi, dir, n, win, loss, expired, skip], ...]
  function pack(rows) { return rows.map((r) => [BT.ALL_CONDITIONS.indexOf(r.cond), r.dir, r.n, r.win, r.loss, r.expired, r.skip]); }
  function unpack(a) { return a.map(([c, dir, n, win, loss, expired, skip]) => ({ cond: BT.ALL_CONDITIONS[c], dir, n, win, loss, expired, skip })); }
  function loadResult() {
    const s = B.store.get("bt_last", null);
    if (!s || !s.perPair || !s.params) return null;
    const perPair = {};
    for (const tf in s.perPair) { perPair[tf] = {}; for (const sym in s.perPair[tf]) perPair[tf][sym] = unpack(s.perPair[tf][sym]); }
    return { ...s, perPair };
  }
  function saveResult() {
    const perPair = {};
    for (const tf in result.perPair) { perPair[tf] = {}; for (const sym in result.perPair[tf]) perPair[tf][sym] = pack(result.perPair[tf][sym]); }
    if (!B.store.set("bt_last", { ...result, perPair })) status("Hasil terlalu besar untuk disimpan di browser (hanya tampil sampai halaman ditutup).");
  }

  // ---------- data ----------
  async function getBars(sym, tf, id) {
    const k = sym + "_" + tf, e = cache.get(k);
    if (e && Date.now() - e.at <= TTL[tf]) return e.bars;
    const bars = await B.klines.fetch(sym, tf, LIMIT);
    cache.set(k, { at: Date.now(), bars });
    if (id === st.runId) await sleep(DELAY);
    return bars;
  }
  const yieldUI = () => new Promise((r) => setTimeout(r, 0));

  async function run() {
    if (st.running) { st.runId++; st.running = false; status("Dihentikan."); finishRun("stopped"); return; }
    const blocked = B.klines.blockedUntil - Date.now();
    if (blocked > 0) { status(`Rate limit Binance — coba lagi dalam ${Math.ceil(blocked / 1000)} dtk.`); return; }
    const tfs = TFS.filter((t) => cfg.tfs.includes(t));
    if (!tfs.length) { status("Pilih minimal satu timeframe."); return; }
    const syms = [...app.getPairs().values()].sort((a, b) => (b.qv || 0) - (a.qv || 0)).slice(0, TOP).map((p) => p.symbol);
    if (!syms.length) { status("Daftar pair belum dimuat."); return; }

    const id = ++st.runId;
    const s = B.settings.get();
    const settings = { ob: { pivot: s.ob.pivot, mitigation: s.ob.mitigation }, qm: { pivot: s.qm.pivot }, fib: { pivot: s.fib.pivot } };
    const fetchTfs = [...new Set([...tfs, ...tfs.map((t) => HTF[t])])];
    result = { at: 0, status: "running", params: { tfs, window: cfg.window, top: syms.length, settings }, perPair: {}, skipped: 0, failed: 0 };
    tfs.forEach((tf) => (result.perPair[tf] = {}));
    view.detail = null;
    if (!tfs.includes(view.tf)) view.tf = "all";
    st.running = true; updateBtn(); render();
    const t0 = Date.now();

    for (let i = 0; i < syms.length; i++) {
      const sym = syms[i], data = {};
      for (const tf of fetchTfs) {
        if (id !== st.runId) return;
        progress(i, syms.length, sym, tf, t0);
        try {
          const raw = await getBars(sym, tf, id);
          data[tf] = BT.closedBars(raw, B.ta.SEC[tf], Date.now() / 1000);
        } catch (e) {
          if (id !== st.runId) return;
          if (e.rate) {
            status(`Kena rate limit Binance (HTTP 429/418). Dihentikan di pair ${i + 1}/${syms.length}; hasil parsial ditampilkan. Coba lagi dalam ${e.wait} dtk.`);
            finishRun("stopped");
            return;
          }
          result.failed++;
        }
      }
      if (id !== st.runId) return;

      const reps = {};
      const repOf = (tf) => (reps[tf] = reps[tf] || BT.replay(data[tf], settings));
      for (const tf of tfs) {
        const bars = data[tf];
        if (!bars || bars.length < MIN_BARS) { result.skipped++; continue; }
        try {
          const htf = HTF[tf], hb = data[htf];
          const htfLabelAt = hb && hb.length > 30 ? BT.htfLookup(hb, repOf(htf).label, B.ta.SEC[htf]) : undefined;
          const trades = BT.evaluate(bars, repOf(tf), { window: cfg.window, tfSec: B.ta.SEC[tf], htfLabelAt });
          result.perPair[tf][sym] = BT.aggregate(trades);
        } catch (e) { console.error("[backtest]", sym, tf, e); result.failed++; }
        await yieldUI();
        if (id !== st.runId) return;
      }
      renderSoon();
    }
    if (id !== st.runId) return;
    finishRun("done");
    const sec = Math.round((Date.now() - t0) / 1000);
    status(`Selesai dalam ${Math.floor(sec / 60)} mnt ${sec % 60} dtk · ${syms.length} pair × ${tfs.join(", ")}` +
      (result.skipped ? ` · ${result.skipped} pair-TF dilewati (< ${MIN_BARS} candle)` : "") + (result.failed ? ` · ${result.failed} gagal` : ""));
  }
  function finishRun(how) {
    st.running = false;
    if (result && result.status === "running") { result.status = how; result.at = Date.now(); saveResult(); }
    $("btBar").style.width = "0";
    updateBtn(); render();
  }
  function progress(i, total, sym, tf, t0) {
    const done = i / total, el = Date.now() - t0;
    const eta = i ? Math.ceil((el / i) * (total - i) / 60000) : null;
    $("btBar").style.width = (done * 100).toFixed(1) + "%";
    status(`Pair ${i + 1}/${total} · ${sym} · ${tf}${eta != null ? ` · sisa ±${eta} mnt` : ""}`);
  }

  // ---------- tampilan ----------
  function status(t) { $("btProg").textContent = t; }
  function updateBtn() { $("btRun").textContent = st.running ? "Stop" : "Mulai"; $("btRun").classList.toggle("on", st.running); }
  let rTimer = null;
  function renderSoon() { if (!rTimer) rTimer = setTimeout(() => { rTimer = null; render(); }, 400); }

  const fmtPct = (v) => (v == null ? "-" : v.toFixed(1) + "%");
  const fmtR = (v) => (v == null ? "-" : (v > 0 ? "+" : "") + v.toFixed(2) + "R");
  const fmtPf = (v) => (v == null ? "-" : v === Infinity ? "∞" : v.toFixed(2));
  const wrCls = (v) => (v == null ? "muted" : v > 100 / 3 ? "up" : "down"); // impas RR 1:2 = 33,3%
  const rCls = (v) => (v == null || v === 0 ? "muted" : v > 0 ? "up" : "down");
  const dirTxt = (d) => (d === 1 ? '<span class="up">▲ Long</span>' : '<span class="down">▼ Short</span>');

  function selectedTfs() { return !result ? [] : view.tf === "all" ? Object.keys(result.perPair) : [view.tf].filter((t) => result.perPair[t]); }
  function sortRows(rows, key, dir) {
    const v = (r) => (key === "cond" ? BT.ALL_CONDITIONS.indexOf(r.cond) : key === "sym" ? r.sym : r[key]);
    return rows.sort((a, b) => {
      const x = v(a), y = v(b);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return (typeof x === "string" ? x.localeCompare(y) : x - y) * dir || b.n - a.n;
    });
  }
  const NUM_COLS = [["n", "Muncul (n)"], ["win", "Win"], ["loss", "Loss"], ["expired", "Expired"], ["skip", "Skip"], ["winrate", "Winrate %"], ["avgR", "Avg R"], ["pf", "Profit factor"]];
  function head(first) {
    const k = view.sort.key, asc = view.sort.dir === 1 ? " asc" : "";
    const cell = (key, label, cls = "") => `<span data-bsort="${key}" class="${cls}${k === key ? " active" + asc : ""}">${label}</span>`;
    $("btHead").innerHTML = cell(first[0], first[1]) + (view.detail ? "" : cell("dir", "Arah")) + NUM_COLS.map(([key, l]) => cell(key, l, "r")).join("");
    $("btHead").classList.toggle("detail", !!view.detail);
  }
  function numCells(r) {
    return `<span class="r">${r.n}</span><span class="r up">${r.win}</span><span class="r down">${r.loss}</span>` +
      `<span class="r muted">${r.expired}</span><span class="r muted">${r.skip}</span>` +
      `<span class="r ${wrCls(r.winrate)}"><b>${fmtPct(r.winrate)}</b></span><span class="r ${rCls(r.avgR)}">${fmtR(r.avgR)}</span>` +
      `<span class="r">${fmtPf(r.pf)}</span>`;
  }

  function render() {
    // pilihan TF hasil
    const tfsRun = result ? Object.keys(result.perPair) : [];
    const opts = [["all", tfsRun.length > 1 ? "Semua TF" : "TF"], ...tfsRun.map((t) => [t, t])];
    $("btTf").innerHTML = opts.map(([v, l]) => `<option value="${v}"${v === view.tf ? " selected" : ""}>${l}</option>`).join("");
    $("btTf").classList.toggle("hidden", tfsRun.length < 2);
    $("btBack").classList.toggle("hidden", !view.detail);
    $("btDir").classList.toggle("hidden", !!view.detail);

    if (!result) { $("btHead").innerHTML = ""; $("btList").innerHTML = `<div class="empty">Pilih timeframe lalu klik <b>Mulai</b>. Proses ±3–5 menit untuk ${TOP} pair.</div>`; $("btInfo").textContent = ""; return; }
    const p = result.params, sset = p.settings;
    $("btInfo").textContent = (result.at ? new Date(result.at).toLocaleString("id-ID", { hour12: false }) : "berjalan…") +
      ` · ${p.top} pair · ${p.tfs.join("/")} · jendela ${p.window} · pivot OB ${sset.ob.pivot}/QM ${sset.qm.pivot}/Fib ${sset.fib.pivot}` +
      (result.status === "stopped" ? " · DIHENTIKAN (parsial)" : "");

    const tfs = selectedTfs();
    const small = (r) => r.win + r.loss < view.min;
    if (view.detail) return renderDetail(tfs, small);

    let rows = BT.mergeRows(tfs.flatMap((tf) => Object.values(result.perPair[tf])));
    if (view.dir) rows = rows.filter((r) => r.dir === view.dir);
    const hidden = rows.filter(small).length;
    if (!view.small) rows = rows.filter((r) => !small(r));
    sortRows(rows, view.sort.key, view.sort.dir);
    head(["cond", "Kondisi"]);
    $("btList").innerHTML = rows.map((r) => {
      const base = r.cond.replace(/\+(ema|htf)$/, "");
      const tip = (COND_TIP[base] || "Kombinasi: semua komponen terjadi searah dalam jendela " + p.window + " candle. SL = yang paling jauh.") +
        (small(r) ? `\n⚠ Sampel kecil (Win + Loss < ${view.min}), belum bisa disimpulkan.` : "") + "\nKlik untuk rincian per pair.";
      return `<div class="bt-row${small(r) ? " small" : ""}" data-c="${r.cond}" data-d="${r.dir}" title="${esc(tip)}">` +
        `<span class="nm">${small(r) ? "⚠ " : ""}${esc(condName(r.cond))}</span><span>${dirTxt(r.dir)}</span>${numCells(r)}</div>`;
    }).join("") || `<div class="empty">${st.running ? "Menghitung…" : "Tidak ada kondisi yang memenuhi filter."}${hidden && !view.small ? ` ${hidden} kondisi disembunyikan karena sampel kecil.` : ""}</div>`;
    if (rows.length && hidden && !view.small) $("btList").insertAdjacentHTML("beforeend", `<div class="empty small-note">${hidden} kondisi disembunyikan karena sampel kecil (Win + Loss &lt; ${view.min}).</div>`);
  }

  function renderDetail(tfs, small) {
    const { cond, dir } = view.detail;
    const syms = new Set(tfs.flatMap((tf) => Object.keys(result.perPair[tf])));
    let rows = [...syms].map((sym) => {
      const r = BT.mergeRows(tfs.map((tf) => (result.perPair[tf][sym] || []).filter((x) => x.cond === cond && x.dir === dir)))[0];
      return r ? { ...r, sym } : null;
    }).filter(Boolean);
    sortRows(rows, view.sort.key === "cond" || view.sort.key === "dir" ? "winrate" : view.sort.key, view.sort.dir);
    head(["sym", `${esc(condName(cond))} · ${dir === 1 ? "Long" : "Short"} — Pair`]);
    $("btList").innerHTML = rows.map((r) =>
      `<div class="bt-row detail${small(r) ? " small" : ""}" data-s="${r.sym}" title="Klik untuk membuka ${r.sym} di chart">` +
      `<span class="nm">${r.sym.replace(/USDT$/, "")}<span class="muted">/USDT</span></span>${numCells(r)}</div>`).join("") ||
      `<div class="empty">Kondisi ini tidak muncul di pair mana pun.</div>`;
  }

  // ---------- event ----------
  $("btTfs").querySelectorAll("input").forEach((el) => {
    el.checked = cfg.tfs.includes(el.value);
    el.addEventListener("change", () => {
      cfg.tfs = [...$("btTfs").querySelectorAll("input:checked")].map((x) => x.value);
      B.store.set("bt_cfg", cfg);
    });
  });
  $("btWin").value = String(cfg.window);
  $("btWin").addEventListener("change", (e) => { cfg.window = +e.target.value; B.store.set("bt_cfg", cfg); });
  $("btRun").addEventListener("click", () => run());
  $("btTf").addEventListener("change", (e) => { view.tf = e.target.value; render(); });
  $("btDir").addEventListener("click", (e) => {
    const b = e.target.closest("[data-d]"); if (!b) return;
    view.dir = +b.dataset.d;
    $("btDir").querySelectorAll("[data-d]").forEach((x) => x.classList.toggle("on", x === b));
    render();
  });
  $("btMin").addEventListener("input", (e) => { view.min = Math.max(0, +e.target.value || 0); render(); });
  $("btSmall").addEventListener("change", (e) => { view.small = e.target.checked; render(); });
  $("btHead").addEventListener("click", (e) => {
    const k = e.target.closest("[data-bsort]"); if (!k) return;
    const key = k.dataset.bsort;
    view.sort = view.sort.key === key ? { key, dir: -view.sort.dir } : { key, dir: key === "cond" || key === "sym" ? 1 : -1 };
    render();
  });
  $("btList").addEventListener("click", (e) => {
    const r = e.target.closest(".bt-row"); if (!r) return;
    if (r.dataset.s) { const tfs = selectedTfs(); app.open(r.dataset.s, tfs.length === 1 ? tfs[0] : undefined); return; }
    view.detail = { cond: r.dataset.c, dir: +r.dataset.d };
    view.sort = { key: "winrate", dir: -1 };
    render();
    $("btList").scrollTop = 0;
  });
  $("btBack").addEventListener("click", () => { view.detail = null; view.sort = { key: "winrate", dir: -1 }; render(); });

  if (result) status(`Hasil tersimpan ${new Date(result.at).toLocaleString("id-ID", { hour12: false })}. Klik Mulai untuk menjalankan ulang.`);
  render();
  B.btest = { run, isRunning: () => st.running };
})();
