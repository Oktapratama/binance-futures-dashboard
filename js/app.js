/* Berdvills Terminal (Binance USDⓈ-M Futures) — data publik, tanpa API key. */
(() => {
  "use strict";
  const C = window.DASH_CONFIG;
  const B = window.BFT;
  const REST = C.REST_BASE.replace(/\/+$/, "");
  const WS = C.WS_BASE.replace(/\/+$/, "");
  const WS_PATH = "/" + (C.WS_STREAM_PATH || "/market/stream").replace(/^\/+/, "");
  const INTERVALS = ["1m", "5m", "15m", "1h", "4h", "1d"];
  const $ = (id) => document.getElementById(id);

  // ---------- state ----------
  const state = {
    symbol: (location.hash.slice(1) || safeGet("sym") || C.DEFAULT_SYMBOL).toUpperCase(),
    interval: safeGet("itv") || C.DEFAULT_INTERVAL,
    pairs: new Map(),          // symbol -> {symbol, price, open, change, high, low, qv, funding, mark, index, nextFunding}
    sort: { key: "qv", dir: -1 },
    search: "",
    liqs: [],
    liqTotals: { long: 0, short: 0 },
    restOk: null, wsGlobalOk: false, wsSymOk: false,
    lastGlobal: 0, lastSym: 0, // waktu data terakhir diterima dari masing-masing stream
  };

  function safeGet(k) { try { return localStorage.getItem("bft_" + k); } catch { return null; } }
  function safeSet(k, v) { try { localStorage.setItem("bft_" + k, v); } catch {} }

  // ---------- format ----------
  function fmtPrice(p) {
    p = +p; if (!isFinite(p)) return "-";
    const d = p >= 1000 ? 2 : p >= 10 ? 3 : p >= 1 ? 4 : p >= 0.01 ? 5 : 7;
    return p.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  function fmtBig(n) {
    n = +n; if (!isFinite(n)) return "-";
    const a = Math.abs(n);
    if (a >= 1e9) return (n / 1e9).toFixed(2) + "B";
    if (a >= 1e6) return (n / 1e6).toFixed(2) + "M";
    if (a >= 1e3) return (n / 1e3).toFixed(1) + "K";
    return n.toFixed(2);
  }
  const fmtPct = (n) => (isFinite(n) ? (n > 0 ? "+" : "") + n.toFixed(2) + "%" : "-");
  const fmtFund = (r) => (isFinite(r) ? (r * 100).toFixed(4) + "%" : "-");
  const cls = (n) => (n > 0 ? "up" : n < 0 ? "down" : "");
  // jam:menit:detik mengikuti tombol zona waktu (WIB / UTC) di header chart
  const fmtTime = (t) => { const x = parts(t / 1000, tzMode); return `${p2(x.h)}.${p2(x.m)}.${p2(x.s)}`; };
  function countdown(t) {
    const s = Math.max(0, Math.floor((t - Date.now()) / 1000));
    const h = String(Math.floor(s / 3600)).padStart(2, "0");
    const m = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
    return `${h}:${m}:${String(s % 60).padStart(2, "0")}`;
  }

  // ---------- koneksi & error ----------
  const startAt = Date.now();
  function setConn() {
    const dot = $("connDot"), txt = $("connText");
    // status berdasarkan data yang benar-benar mengalir, bukan hanya status "tersambung" socket
    const now = Date.now();
    const gOk = now - state.lastGlobal < 10000 || (state.wsGlobalOk && now - state.lastGlobal < 30000);
    const sOk = now - state.lastSym < 15000 || state.wsSymOk;
    const all = state.restOk && gOk && sOk;
    const fail = state.restOk === false || (!gOk && !sOk && state.restOk !== null && now - startAt > 15000);
    dot.className = "dot " + (all ? "ok" : fail ? "err" : "wait");
    txt.textContent = all ? "Live" : fail ? "Terputus" : "Menghubungkan…";
    const mark = (v) => (v ? "✓" : v === false ? "✗" : "…");
    const age = (t) => (t ? ` (data ${Math.round((now - t) / 1000)} dtk lalu)` : " (belum ada data)");
    $("connDot").parentElement.title = `REST ${mark(state.restOk)} · Stream global ${mark(gOk)}${age(state.lastGlobal)} · Stream pair ${mark(sOk)}${age(state.lastSym)}`;
  }
  function showError(msg) {
    const b = $("banner");
    b.innerHTML = `<b>Gagal terhubung ke Binance.</b> ${msg} — Kemungkinan diblokir ISP. ` +
      `Coba VPN / DNS lain, atau ganti <code>REST_BASE</code> dan <code>WS_BASE</code> di <code>js/config.js</code> ` +
      `(misalnya ke relay Cloudflare Worker). Sekarang: <code>${REST}</code> | <code>${WS}</code>`;
    b.classList.remove("hidden");
  }
  const hideError = () => $("banner").classList.add("hidden");

  async function api(path) {
    let res;
    try { res = await fetch(REST + path); }
    catch (e) { state.restOk = false; setConn(); showError(`REST ${path.split("?")[0]} tidak bisa diakses (${e.message}).`); throw e; }
    if (!res.ok) {
      state.restOk = false; setConn();
      const hint = res.status === 451 || res.status === 403 ? " (akses dibatasi dari lokasi ini)" : "";
      showError(`REST ${path.split("?")[0]} membalas HTTP ${res.status}${hint}.`);
      throw new Error("HTTP " + res.status);
    }
    state.restOk = true; setConn();
    return res.json();
  }

  // WebSocket dengan auto-reconnect
  function openStream(name, streams, onMsg, onState) {
    let ws, retry = 0, closedByUs = false, timer;
    function connect() {
      ws = new WebSocket(`${WS}${WS_PATH}?streams=${streams.join("/")}`);
      let gotData = false;
      // tersambung tapi tidak ada data sama sekali (mis. path stream salah) -> tampilkan peringatan
      const silent = setTimeout(() => {
        if (!gotData && !closedByUs && name === "global") showError(`WebSocket ${name} tersambung tetapi tidak menerima data dalam 20 detik. Periksa <code>WS_STREAM_PATH</code> di js/config.js (sekarang <code>${WS_PATH}</code>).`);
      }, 20000);
      ws.addEventListener("message", () => { if (!gotData) { gotData = true; clearTimeout(silent); } });
      ws.addEventListener("close", () => clearTimeout(silent));
      ws.onopen = () => { retry = 0; onState(true); };
      ws.onmessage = (ev) => { try { const m = JSON.parse(ev.data); onMsg(m.stream, m.data); } catch {} };
      ws.onerror = () => {};
      ws.onclose = () => {
        // stream yang sengaja ditutup (ganti pair/timeframe) tidak boleh mengubah status koneksi:
        // onclose-nya bisa datang SETELAH stream baru tersambung, sehingga status tertahan di "Menghubungkan…"
        if (closedByUs) return;
        onState(false);
        retry++;
        if (retry >= 2) showError(`WebSocket ${name} terputus (percobaan ke-${retry}).`);
        timer = setTimeout(connect, Math.min(30000, 1000 * 2 ** retry));
      };
    }
    connect();
    return { close() { closedByUs = true; clearTimeout(timer); ws && ws.close(); } };
  }

  // ---------- chart ----------
  // Zona waktu sumbu chart: jam komputer (mis. WIB) atau UTC, bisa dipilih lewat tombol di header chart.
  // Label crosshair selalu menampilkan keduanya.
  const MON = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  const p2 = (n) => String(n).padStart(2, "0");
  const offH = -new Date().getTimezoneOffset() / 60;
  const LOCAL_NAME = { 7: "WIB", 8: "WITA", 9: "WIT" }[offH] || `UTC${offH >= 0 ? "+" : ""}${offH}`;
  let tzMode = safeGet("tz") === "utc" ? "utc" : "local";
  // komponen tanggal/jam sesuai mode
  function parts(t, mode) {
    const d = new Date(t * 1000), u = mode === "utc";
    return {
      Y: u ? d.getUTCFullYear() : d.getFullYear(), M: u ? d.getUTCMonth() : d.getMonth(), D: u ? d.getUTCDate() : d.getDate(),
      h: u ? d.getUTCHours() : d.getHours(), m: u ? d.getUTCMinutes() : d.getMinutes(), s: u ? d.getUTCSeconds() : d.getSeconds(),
    };
  }
  function tickLocal(t, type) {
    const x = parts(t, tzMode);
    if (type === 0) return String(x.Y);   // tahun
    if (type === 1) return MON[x.M];      // bulan
    if (type === 2) return String(x.D);   // tanggal
    return `${p2(x.h)}:${p2(x.m)}` + (type === 4 ? `:${p2(x.s)}` : "");
  }
  function timeLocal(t) { // label waktu crosshair: zona utama + zona lainnya
    const a = parts(t, tzMode), other = tzMode === "utc" ? "local" : "utc", b = parts(t, other);
    const name = (m) => (m === "utc" ? "UTC" : LOCAL_NAME);
    return `${p2(a.D)} ${MON[a.M]} '${String(a.Y).slice(2)} ${p2(a.h)}:${p2(a.m)} ${name(tzMode)} · ${p2(b.h)}:${p2(b.m)} ${name(other)}`;
  }
  const chart = LightweightCharts.createChart($("chartWrap"), {
    autoSize: true,
    layout: { background: { color: "#141820" }, textColor: "#7c8696", fontFamily: "JetBrains Mono, Consolas, monospace" },
    grid: { vertLines: { color: "#1c222c" }, horzLines: { color: "#1c222c" } },
    rightPriceScale: { borderColor: "#232a36" },
    timeScale: { borderColor: "#232a36", timeVisible: true, secondsVisible: false, tickMarkFormatter: tickLocal },
    crosshair: { mode: LightweightCharts.CrosshairMode.Normal },
    localization: { priceFormatter: fmtPrice, timeFormatter: timeLocal },
  });
  const candles = chart.addCandlestickSeries({
    upColor: "#0ecb81", downColor: "#f6465d", borderVisible: false, wickUpColor: "#0ecb81", wickDownColor: "#f6465d",
  });
  const volume = chart.addHistogramSeries({ priceFormat: { type: "volume" }, priceScaleId: "vol" });
  chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
  let lastBar = null;
  let bars = []; // candle pair & timeframe aktif (dipakai indikator, overlay, drawing)

  function toBar(k) { // array REST atau objek WS
    const a = Array.isArray(k) ? { t: k[0], o: k[1], h: k[2], l: k[3], c: k[4], v: k[5] } : k;
    return { time: Math.floor(a.t / 1000), open: +a.o, high: +a.h, low: +a.l, close: +a.c, vol: +a.v };
  }
  const volBar = (b) => ({ time: b.time, value: b.vol, color: b.close >= b.open ? "rgba(14,203,129,.4)" : "rgba(246,70,93,.4)" });
  function showOhlc(b) {
    if (!b) return;
    const ch = ((b.close - b.open) / b.open) * 100;
    $("ohlc").innerHTML = `O <span class="${cls(ch)}">${fmtPrice(b.open)}</span> H <span class="${cls(ch)}">${fmtPrice(b.high)}</span> ` +
      `L <span class="${cls(ch)}">${fmtPrice(b.low)}</span> C <span class="${cls(ch)}">${fmtPrice(b.close)}</span> ` +
      `<span class="${cls(ch)}">${fmtPct(ch)}</span> V ${fmtBig(b.vol)}`;
  }
  chart.subscribeCrosshairMove((p) => {
    const d = p && p.seriesData && p.seriesData.get(candles);
    if (d) { const v = p.seriesData.get(volume); showOhlc({ ...d, vol: v ? v.value : 0 }); } else showOhlc(lastBar);
  });

  async function loadKlines() {
    const sym = state.symbol, itv = state.interval;
    const rows = await api(`/fapi/v1/klines?symbol=${sym}&interval=${itv}&limit=${C.KLINE_LIMIT}`);
    if (sym !== state.symbol || itv !== state.interval) return;
    bars = rows.map(toBar);
    candles.setData(bars);
    volume.setData(bars.map(volBar));
    lastBar = bars[bars.length - 1];
    showOhlc(lastBar);
    chart.timeScale().scrollToRealTime();
    B.emit("bars", bars);
  }

  // tombol zona waktu (WIB / UTC)
  function renderTz() {
    const el = $("tzBtn"); if (!el) return;
    el.innerHTML = ["local", "utc"].map((m) => `<button data-tz="${m}" class="${m === tzMode ? "on" : ""}">${m === "utc" ? "UTC" : LOCAL_NAME}</button>`).join("");
    el.title = `Zona waktu dashboard (sumbu chart, feed, riwayat alert). Label crosshair selalu menampilkan ${LOCAL_NAME} dan UTC.`;
  }
  $("tzBtn").addEventListener("click", (e) => {
    const m = e.target.dataset.tz; if (!m || m === tzMode) return;
    tzMode = m; safeSet("tz", m); renderTz();
    renderLiqs(false);
    B.emit("tz", m); // modul lain menggambar ulang daftar ber-jam (feed whale, riwayat alert)
    // formatter baru (fungsi berbeda) supaya chart menggambar ulang sumbu waktu
    chart.applyOptions({ timeScale: { tickMarkFormatter: (t, ty) => tickLocal(t, ty) }, localization: { timeFormatter: (t) => timeLocal(t) } });
  });
  renderTz();

  function renderIntervals() {
    $("intervals").innerHTML = INTERVALS.map((i) => `<button data-i="${i}" class="${i === state.interval ? "on" : ""}">${i}</button>`).join("");
  }
  function setChartInterval(i) { state.interval = i; safeSet("itv", i); renderIntervals(); }
  $("intervals").addEventListener("click", (e) => {
    const i = e.target.dataset.i; if (!i || i === state.interval) return;
    setChartInterval(i); switchSymbol(state.symbol, true);
  });

  // ---------- header ----------
  function renderHeader() {
    const p = state.pairs.get(state.symbol); if (!p) return;
    $("hPrice").textContent = fmtPrice(p.price);
    $("hPrice").className = cls(p.change);
    $("hChange").textContent = fmtPct(p.change); $("hChange").className = cls(p.change);
    $("hMark").textContent = fmtPrice(p.mark);
    $("hIndex").textContent = fmtPrice(p.index);
    $("hFunding").innerHTML = `<span class="${cls(p.funding)}">${fmtFund(p.funding)}</span> / ${p.nextFunding ? countdown(p.nextFunding) : "-"}`;
    $("hHigh").textContent = fmtPrice(p.high);
    $("hLow").textContent = fmtPrice(p.low);
    $("hVol").textContent = fmtBig(p.qv);
    document.title = `${fmtPrice(p.price)} ${state.symbol} | Berdvills Terminal`;
  }

  async function loadOI() {
    const sym = state.symbol;
    try {
      const r = await api(`/fapi/v1/openInterest?symbol=${sym}`);
      if (sym !== state.symbol) return;
      const p = state.pairs.get(sym);
      const usd = p ? +r.openInterest * (p.mark || p.price) : NaN;
      $("hOI").textContent = `${fmtBig(+r.openInterest)} ${sym.replace(/USDT$/, "")}` + (isFinite(usd) ? ` ($${fmtBig(usd)})` : "");
    } catch {}
  }

  // ---------- pair list ----------
  function renderPairs() {
    const q = state.search;
    const { key, dir } = state.sort;
    const list = [...state.pairs.values()]
      .filter((p) => !q || p.symbol.includes(q))
      .sort((a, b) => (key === "symbol" ? a.symbol.localeCompare(b.symbol) : (a[key] || 0) - (b[key] || 0)) * dir);
    $("pairList").innerHTML = list.map((p) =>
      `<div class="pair-row${p.symbol === state.symbol ? " sel" : ""}" data-s="${p.symbol}">` +
      `<span>${B.wlTag ? B.wlTag(p.symbol) : ""}${p.symbol.replace(/USDT$/, "")}<span class="muted">/USDT</span></span>` +
      `<span class="r">${fmtPrice(p.price)}</span>` +
      `<span class="r ${cls(p.change)}">${fmtPct(p.change)}</span>` +
      `<span class="r ${cls(p.funding)}">${fmtFund(p.funding)}</span></div>`).join("") ||
      `<div class="empty">Tidak ada pair</div>`;
    document.querySelectorAll("#tabPairs [data-sort]").forEach((el) => {
      const k = el.dataset.sort === "symbol" ? "symbol" : el.dataset.sort;
      el.classList.toggle("active", k === key);
      el.classList.toggle("asc", dir === 1);
    });
  }
  function fillSelect() {
    const sel = $("symbolSelect");
    const syms = [...state.pairs.keys()].sort();
    if (sel.options.length === syms.length) { sel.value = state.symbol; return; }
    sel.innerHTML = syms.map((s) => `<option${s === state.symbol ? " selected" : ""}>${s}</option>`).join("");
  }
  $("pairList").addEventListener("click", (e) => {
    const r = e.target.closest("[data-s]"); if (r) switchSymbol(r.dataset.s);
  });
  $("symbolSelect").addEventListener("change", (e) => switchSymbol(e.target.value));
  $("pairSearch").addEventListener("input", (e) => { state.search = e.target.value.trim().toUpperCase(); renderPairs(); });
  document.querySelector("#tabPairs .table-head").addEventListener("click", (e) => {
    const k = e.target.dataset.sort; if (!k) return;
    state.sort = state.sort.key === k ? { key: k, dir: -state.sort.dir } : { key: k, dir: k === "symbol" ? 1 : -1 };
    renderPairs();
  });
  const isPerpUsdt = (s) => /^[A-Z0-9]+USDT$/.test(s);

  async function loadPairs() {
    const [tick, prem] = await Promise.all([api("/fapi/v1/ticker/24hr"), api("/fapi/v1/premiumIndex")]);
    const fund = new Map(prem.map((x) => [x.symbol, x]));
    for (const t of tick) {
      if (!isPerpUsdt(t.symbol) || !fund.has(t.symbol)) continue; // simbol delisted tidak punya premiumIndex
      const f = fund.get(t.symbol);
      state.pairs.set(t.symbol, {
        symbol: t.symbol, price: +t.lastPrice, open: +t.openPrice, change: +t.priceChangePercent,
        high: +t.highPrice, low: +t.lowPrice, qv: +t.quoteVolume,
        funding: +f.lastFundingRate, mark: +f.markPrice, index: +f.indexPrice, nextFunding: +f.nextFundingTime,
      });
    }
    if (!state.pairs.has(state.symbol)) state.symbol = C.DEFAULT_SYMBOL;
    fillSelect(); renderPairs(); renderHeader();
  }

  // ---------- likuidasi ----------
  function addLiq(o) {
    const usd = +o.ap * +o.z || +o.p * +o.q;
    // SELL = posisi long dilikuidasi, BUY = posisi short dilikuidasi
    const side = o.S === "SELL" ? "long" : "short";
    state.liqTotals[side] += usd;
    B.emit("liq", { t: o.T, s: o.s, side, price: +o.ap || +o.p, usd }); // dipakai liqzones.js (titik di chart)
    if (usd < C.LIQ_MIN_USD) return;
    state.liqs.unshift({ t: o.T, s: o.s, side, price: +o.ap || +o.p, usd });
    state.liqs.length = Math.min(state.liqs.length, C.LIQ_MAX_ROWS);
    renderLiqs(true);
  }
  function renderLiqs(fresh) {
    const only = $("liqOnlySym").checked;
    const rows = state.liqs.filter((l) => !only || l.s === state.symbol);
    $("liqList").innerHTML = rows.length ? rows.map((l, i) =>
      `<div class="liq-row${l.usd >= 100000 ? " big" : ""}${fresh && i === 0 ? " new" : ""}">` +
      `<span class="muted">${fmtTime(l.t)}</span><span>${l.s}</span>` +
      `<span class="${l.side === "long" ? "down" : "up"}">${l.side === "long" ? "Long likuid" : "Short likuid"}</span>` +
      `<span class="r">${fmtPrice(l.price)}</span><span class="r">${fmtBig(l.usd)}</span></div>`).join("")
      : `<div class="empty">Menunggu likuidasi…</div>`;
    $("liqSum").innerHTML = `Sesi ini: <span class="down">Long $${fmtBig(state.liqTotals.long)}</span> · <span class="up">Short $${fmtBig(state.liqTotals.short)}</span>`;
  }
  $("liqOnlySym").addEventListener("change", () => renderLiqs(false));

  // ---------- stream global (semua pair) ----------
  let pairsDirty = false;
  openStream("global", ["!miniTicker@arr", "!markPrice@arr@1s", "!forceOrder@arr"], (stream, d) => {
    state.lastGlobal = Date.now();
    if (stream === "!miniTicker@arr") {
      for (const t of d) {
        const p = state.pairs.get(t.s); if (!p) continue;
        p.price = +t.c; p.open = +t.o; p.high = +t.h; p.low = +t.l; p.qv = +t.q;
        p.change = ((p.price - p.open) / p.open) * 100;
      }
      pairsDirty = true;
      B.emit("tick", d); // harga terbaru semua pair (dipakai alert)
    } else if (stream.startsWith("!markPrice")) {
      for (const m of d) {
        const p = state.pairs.get(m.s); if (!p) continue;
        p.mark = +m.p; p.index = +m.i; p.funding = +m.r; p.nextFunding = +m.T;
      }
      pairsDirty = true;
    } else if (stream === "!forceOrder@arr") {
      addLiq(d.o);
    }
  }, (ok) => { state.wsGlobalOk = ok; if (ok && state.restOk) hideError(); setConn(); });

  setInterval(() => { if (pairsDirty) { pairsDirty = false; renderPairs(); } renderHeader(); setConn(); }, 1000);

  // ---------- stream per pair ----------
  let symStream = null, oiTimer = null;
  function switchSymbol(sym, force) {
    if (sym === state.symbol && !force && symStream) return;
    state.symbol = sym; safeSet("sym", sym);
    history.replaceState(null, "", "#" + sym);
    $("chartTitle").textContent = sym;
    $("hOI").textContent = "-";
    fillSelect(); renderPairs(); renderHeader(); renderLiqs(false);
    bars = []; B.emit("bars", bars);
    B.emit("context", { symbol: sym, interval: state.interval });
    loadKlines().catch(() => {});
    loadOI();
    clearInterval(oiTimer); oiTimer = setInterval(loadOI, C.OI_REFRESH_MS);
    if (symStream) symStream.close();
    const s = sym.toLowerCase();
    symStream = openStream(sym, [`${s}@kline_${state.interval}`], (stream, d) => {
      state.lastSym = Date.now();
      if (stream.includes("@kline_")) {
        if (d.k.i !== state.interval || (d.s && d.s !== state.symbol)) return;
        const b = toBar(d.k);
        if (lastBar && b.time < lastBar.time) return;
        candles.update(b); volume.update(volBar(b));
        lastBar = b;
        if (bars.length) {
          const L = bars[bars.length - 1];
          if (b.time === L.time) bars[bars.length - 1] = b;
          else if (b.time > L.time) bars.push(b);
          B.emit("bar", { bar: b, closed: !!d.k.x });
        }
      }
    }, (ok) => { state.wsSymOk = ok; setConn(); });
  }

  window.addEventListener("hashchange", () => {
    const s = location.hash.slice(1).toUpperCase();
    if (s && s !== state.symbol && state.pairs.has(s)) switchSymbol(s);
  });

  // ---------- API untuk modul lain (indikator, drawing, screener) ----------
  B.app = {
    chart, candles, container: $("chartWrap"), REST,
    getBars: () => bars,
    getSymbol: () => state.symbol,
    getInterval: () => state.interval,
    getPairs: () => state.pairs,
    renderPairs: () => renderPairs(),
    toBar, fmtPrice, fmtBig, fmtPct, cls, fmtTime, openStream,
    tzName: () => (tzMode === "utc" ? "UTC" : LOCAL_NAME),
    // buka pair (opsional dengan timeframe tertentu) di chart
    open(sym, itv) {
      if (itv && INTERVALS.includes(itv) && itv !== state.interval) { setChartInterval(itv); switchSymbol(sym, true); }
      else switchSymbol(sym);
    },
  };

  // ---------- start ----------
  renderIntervals();
  loadPairs().catch(() => {}).finally(() => switchSymbol(state.symbol, true));
})();
