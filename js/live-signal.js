/* Sinyal strategi di chart Trading ("Terapkan ke Trading" dari Backtest).
   Memakai mesin yang sama dengan Backtest (B.btInd.positions), hanya pada candle yang sudah tutup.
   Menampilkan badge posisi + ukuran posisi, garis Entry & SL, marker 20 sinyal terakhir, dan alert saat
   candle tutup memunculkan entry/exit baru. Hanya sinyal: tidak ada order otomatis. */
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

  const api = { state, size, MIN_BARS };
  B.liveSignal = api;
  if (typeof module !== "undefined") module.exports = api;
  if (!isBrowser || !B.app || !B.app.candles) return;

  // ================= UI (Trading) =================
  const app = B.app, S = B.btStrats;
  let cur = B.store.get("live_strat", null);
  let lines = [], lastNewBar = 0, lastRes = null;

  const badge = document.createElement("div");
  badge.className = "sig-badge hidden";
  app.container.appendChild(badge);
  badge.addEventListener("click", (e) => {
    const t = e.target.closest("button"); if (!t) return;
    if (t.dataset.act === "off") off();
    else if (t.dataset.act === "tf") app.open(app.getSymbol(), cur.itv);
    else if (t.dataset.act === "bt" && B.backtest) B.backtest.setMode("bt");
  });

  const fmtP = (p) => app.fmtPrice(p);
  const usd = (n) => "$" + Math.round(n).toLocaleString("id-ID");
  function fmtDate(t) {
    const d = new Date(t * 1000), p = (x) => String(x).padStart(2, "0");
    return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  const name = () => (S ? S.label(cur.key, cur.params) : cur.key) + " · " + cur.itv;

  function clearChart() {
    for (const l of lines) { try { app.candles.removePriceLine(l); } catch {} }
    lines = [];
    if (B.markers) B.markers.clear("signal");
  }
  function show(html) { badge.innerHTML = html; badge.classList.remove("hidden"); }
  const offBtn = `<button data-act="off" title="Matikan sinyal strategi">✕</button>`;

  function refresh(opts) {
    clearChart();
    if (!cur) { badge.classList.add("hidden"); return; }
    const head = `<b>📈 ${name()}</b>`;
    if (app.getInterval() !== cur.itv) {
      lastRes = null;
      return show(`${head}<span class="sig-warn">Strategi ini untuk ${cur.itv}, chart sedang ${app.getInterval()}</span><button data-act="tf" class="sig-go">Pindah ke ${cur.itv}</button>${offBtn}`);
    }
    const bars = app.getBars();
    if (!bars.length) return show(`${head}<span class="muted">memuat candle…</span>${offBtn}`);
    const r = state(bars, cur.key, cur.params, opts);
    lastRes = r;
    if (r.status === "few") return show(`${head}<span class="sig-warn">Data belum cukup (butuh ≥ ${MIN_BARS} candle, ada ${bars.length})</span>${offBtn}`);

    const first = bars[0].time, mk = [];
    for (const p of r.last) {
      const L = p.dir === 1;
      if (p.entryTime >= first) mk.push({ time: p.entryTime, position: L ? "belowBar" : "aboveBar", shape: L ? "arrowUp" : "arrowDown", color: L ? "#0ecb81" : "#f6465d", text: L ? "L" : "S" });
      if (p.exitTime && p.exitTime >= first) mk.push({ time: p.exitTime, position: L ? "aboveBar" : "belowBar", shape: "circle", color: p.res === "SL" ? "#f6465d" : "#c9a227", text: p.res === "SL" ? "SL" : "X" });
    }
    if (B.markers) B.markers.set("signal", mk);

    if (r.pos) {
      const L = r.pos.dir === 1, cap = cur.capital || 1000, risk = cur.riskPct || 1;
      const n = size(r.pos.entry, r.pos.sl, cap, risk, cur.maxLev || 0);
      lines.push(app.candles.createPriceLine({ price: r.pos.entry, color: "#8a94a6", lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: "Entry" }));
      lines.push(app.candles.createPriceLine({ price: r.pos.sl, color: "#f6465d", lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: "SL" }));
      show(`${head}<span class="${L ? "up" : "down"}">${L ? "LONG" : "SHORT"} sejak ${fmtDate(r.pos.entryTime)}</span>` +
        `<span>masuk ${fmtP(r.pos.entry)} · SL ${fmtP(r.pos.sl)}</span>` +
        `<span class="muted">posisi ${usd(n)} (risiko ${risk}% dari modal ${usd(cap)})</span>${offBtn}`);
    } else {
      const p = r.last[r.last.length - 1];
      show(`${head}<span class="muted">Tidak ada posisi · tunggu sinyal${p && p.exitTime ? ` (keluar terakhir ${fmtDate(p.exitTime)})` : ""}</span>${offBtn}`);
    }
    if (opts && opts.alert) alertNew(r);
  }

  // Alert hanya untuk event di candle yang baru tutup, sekali per pair+timeframe (disimpan di bft_live_alerted).
  function alertNew(r) {
    if (!B.alerts || r.status !== "ok") return;
    const sym = app.getSymbol(), k = sym + "@" + cur.itv, done = B.store.get("live_alerted", {}) || {};
    if ((done[k] || 0) >= r.closedTime) return;
    const title = `Sinyal ${name()}`;
    let fired = false;
    for (const p of r.last) {
      if (p.exitSigTime === r.closedTime) {
        B.alerts.fire({ kind: "info", title, body: `${sym} keluar ${p.dir === 1 ? "LONG" : "SHORT"} (${p.res === "SL" ? "kena SL" : "sinyal keluar"}) di ${fmtP(p.exit)}`, sym, tf: cur.itv });
        fired = true;
      }
      if (p.sigTime === r.closedTime) {
        B.alerts.fire({ kind: p.dir === 1 ? "up" : "down", title, body: `${sym} ${p.dir === 1 ? "LONG" : "SHORT"} di ${fmtP(p.entry)}, SL ${fmtP(p.sl)}`, sym, tf: cur.itv });
        fired = true;
      }
    }
    if (fired) { done[k] = r.closedTime; B.store.set("live_alerted", done); }
  }

  function apply(st) {
    cur = { key: st.key, params: { ...st.params }, itv: st.itv, capital: st.capital, riskPct: st.riskPct, maxLev: st.maxLev };
    B.store.set("live_strat", cur);
    if (B.backtest && B.backtest.getMode() !== "trade") B.backtest.setMode("trade");
    const sym = st.sym && app.getPairs().has(st.sym) ? st.sym : app.getSymbol();
    if (sym !== app.getSymbol() || app.getInterval() !== cur.itv) app.open(sym, cur.itv);
    refresh();
    if (B.alerts) B.alerts.toast(`${name()} aktif di chart. Sinyal baru muncul saat candle ${cur.itv} tutup.`, "info", { title: "Strategi diterapkan" });
  }
  function off() {
    cur = null; lastRes = null;
    B.store.set("live_strat", null);
    refresh();
  }

  B.on("bars", () => refresh());
  B.on("context", () => refresh());
  B.on("bar", (e) => {
    if (!cur) return;
    if (e.closed) refresh({ lastClosed: true, alert: true });
    else if (e.bar.time > lastNewBar) { lastNewBar = e.bar.time; refresh(); } // candle baru: harga masuk = open asli
  });

  Object.assign(api, { apply, off, current: () => cur, last: () => lastRes });
  refresh();
})();
