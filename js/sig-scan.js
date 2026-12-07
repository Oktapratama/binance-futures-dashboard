/* Alert sinyal strategi untuk SEMUA pair (bukan hanya pair di chart).
   Memakai strategi yang sedang diterapkan di Trading (B.liveSignal). Setelah candle tiap timeframe strategi tutup
   (4h / 1d, +20 dtk), pair USDT perpetual dipindai satu per satu (urut volume 24 jam) dengan jeda antar request,
   lalu alert dikirim bila candle yang baru tutup memberi sinyal ENTRY. Satu request per pair+TF dipakai bersama
   oleh semua strategi di TF itu. Alert dedupe sama dengan chart (bft_live_alerted, kunci pair@TF@strategi).
   Hanya berjalan selama dashboard terbuka. Hanya sinyal, tanpa order otomatis. */
(() => {
  "use strict";
  const isBrowser = typeof window !== "undefined" && typeof document !== "undefined";
  const B = typeof window !== "undefined" ? (window.BFT = window.BFT || {}) : {};
  const SCOPES = [0, 50, 100, "all"]; // 0 = mati

  // Pair yang dipindai: urut volume 24 jam (qv) terbesar; scope = jumlah atau "all".
  function pickPairs(pairs, scope) {
    if (!scope) return [];
    const list = [...pairs].sort((a, b) => (b.qv || 0) - (a.qv || 0)).map((p) => p.symbol);
    return scope === "all" ? list : list.slice(0, scope);
  }
  // Entry yang sinyalnya dari candle yang baru tutup (hasil B.liveSignal.state).
  const freshEntries = (r) => (r && r.status === "ok" ? r.last.filter((p) => p.sigTime === r.closedTime) : []);
  // Awal candle TF terakhir (ms) yang sudah lewat 'grace' ms; dipakai untuk menjadwalkan pindai setelah candle tutup.
  const boundary = (now, sec, grace) => Math.floor((now - grace) / (sec * 1000)) * sec * 1000;

  const api = { pickPairs, freshEntries, boundary, SCOPES };
  B.sigScan = api;
  if (typeof module !== "undefined") module.exports = api;
  if (!isBrowser || !B.app || !B.liveSignal || !B.liveSignal.apply) return;

  const app = B.app, LS = B.liveSignal, C = window.DASH_CONFIG || {};
  const SEC = (B.ta && B.ta.SEC) || { "1h": 3600, "4h": 14400, "1d": 86400 };
  const DELAY = C.SCREENER_DELAY_MS ?? 250, GRACE = 20e3;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let scope = B.store.get("live_scan", "all");
  if (!SCOPES.includes(scope)) scope = "all";
  const done = {};           // itv -> boundary terakhir yang sudah dipindai
  const st = { running: null, i: 0, n: 0, lastAt: 0, found: 0, wait: 0 };

  function setScope(v) {
    scope = SCOPES.includes(v) ? v : 0;
    B.store.set("live_scan", scope);
    if (!scope) for (const k in done) delete done[k];
    LS.redraw && LS.redraw();
    tick();
  }
  function statusHtml() {
    const opt = SCOPES.map((v) => `<button data-act="scope" data-v="${v}" class="${v === scope ? "on" : ""}">${v === 0 ? "Mati" : v === "all" ? "Semua" : "Top " + v}</button>`).join("");
    const t = (ms) => { const d = new Date(ms), p = (x) => String(x).padStart(2, "0"); return `${p(d.getHours())}:${p(d.getMinutes())}`; };
    const info = !scope ? "mati" : st.wait ? `limit Binance, lanjut ${st.wait} dtk lagi` : st.running ? `memindai ${st.running} ${st.i}/${st.n}…` : st.lastAt ? `terakhir dipindai ${t(st.lastAt)}${st.found ? ` · ${st.found} sinyal` : ""}` : "menunggu candle tutup";
    return `<div class="sig-scan"><span>🔔 Alert semua pair</span><span class="sig-scope">${opt}</span><span class="muted">${info}</span></div>`;
  }

  async function scan(itv) {
    const strats = LS.list().filter((s) => s.itv === itv);
    if (!strats.length) return;
    const syms = pickPairs(app.getPairs().values(), scope);
    st.running = itv; st.i = 0; st.n = syms.length; st.found = 0;
    const alerted = B.store.get("live_alerted", {}) || {};
    for (const sym of syms) {
      if (!scope || !LS.current()) break;
      st.i++;
      if (st.i % 10 === 0) LS.redraw && LS.redraw();
      if (sym === app.getSymbol() && app.getInterval() === itv) continue; // pair di chart sudah ditangani chart
      let bars;
      try { bars = await B.klines.fetch(sym, itv, 499); }
      catch (e) {
        if (e.rate) { for (st.wait = e.wait; st.wait > 0; st.wait--) { if (st.wait % 5 === 0) LS.redraw && LS.redraw(); await sleep(1000); } }
        await sleep(DELAY); continue;
      }
      for (const s of strats) {
        const r = LS.state(bars, s.key, s.params), k = sym + "@" + itv + "@" + s.key;
        if (B.sigJournal && B.sigJournal.record) B.sigJournal.record(sym, itv, s, r, bars); // termasuk entry saat dashboard tertutup
        const fresh = freshEntries(r);
        if (!fresh.length || (alerted[k] || 0) >= r.closedTime) continue;
        alerted[k] = r.closedTime;
        B.store.set("live_alerted", alerted);
        st.found++;
        const name = (B.btStrats ? B.btStrats.label(s.key, s.params) : s.key) + " · " + itv;
        for (const p of fresh) {
          const tx = B.sigJournal && B.sigJournal.entryText ? B.sigJournal.entryText(sym, itv, s.key, p) : { at: "", skip: null };
          B.alerts && B.alerts.fire({ kind: tx.skip ? "info" : p.dir === 1 ? "up" : "down", title: `Sinyal ${name}`, body: `${tx.at ? tx.at + " · " : ""}${sym} ${p.dir === 1 ? "LONG" : "SHORT"} di ${app.fmtPrice(p.entry)}, SL ${app.fmtPrice(p.sl)}${tx.skip ? ` · DILEWATI (trading plan): ${tx.skip}` : ""}`, sym, tf: itv });
        }
      }
      if (B.klines.lastUsedWeight > 1800) await sleep(15000);
      await sleep(DELAY);
    }
    st.running = null; st.lastAt = Date.now();
    LS.redraw && LS.redraw();
  }

  let busy = false;
  async function tick() {
    if (busy || !scope || !LS.current() || !app.getPairs().size) return;
    busy = true;
    try {
      const now = Date.now();
      for (const itv of [...new Set(LS.list().map((s) => s.itv))]) {
        const b = boundary(now, SEC[itv] || 3600, GRACE);
        if ((done[itv] || 0) >= b) continue;
        done[itv] = b;
        await scan(itv);
      }
    } finally { busy = false; }
  }
  setInterval(tick, 30e3);
  setTimeout(tick, 5000);

  Object.assign(api, { setScope, statusHtml, scope: () => scope, status: () => ({ ...st }), tick });
})();
