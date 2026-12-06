/* Rekap sinyal strategi (tab "📈 Sinyal" di panel bawah).
   Setiap posisi yang dilihat dashboard sejak strategi diterapkan dicatat: pair di chart (posisi terbuka & entry baru)
   dan entry dari alert semua pair. Posisi terbuka dipantau sampai keluar: hasilnya Profit / Loss (sinyal keluar)
   atau Kena SL, dengan % gerak harga, R, dan perkiraan $ (ukuran posisi saran: risiko % modal, setelah fee 0,04%/sisi).
   Pair di chart ditutup langsung dari perhitungan chart; pair lain dicek ulang tiap 10 menit lewat B.klines.
   Disimpan di bft_sig_journal (maks 500 baris). */
(() => {
  "use strict";
  const isBrowser = typeof window !== "undefined" && typeof document !== "undefined";
  const B = typeof window !== "undefined" ? (window.BFT = window.BFT || {}) : {};
  const FEE = 0.0004, MAX = 500;

  const idOf = (x) => `${x.sym}@${x.itv}@${x.key}@${x.entryTime}`;
  // Tutup item dari posisi mesin { exit, exitTime, res }.
  function closeWith(item, p) {
    const pct = ((p.exit - item.entry) / item.entry) * item.dir * 100;
    const risk = Math.abs(item.entry - item.sl);
    const usd = item.notional ? (item.notional * pct) / 100 - item.notional * FEE * (1 + p.exit / item.entry) : null;
    return { ...item, status: "closed", exit: p.exit, exitTime: p.exitTime, res: p.res, pct, r: risk > 0 ? ((p.exit - item.entry) * item.dir) / risk : null, usd };
  }
  // Cocokkan item terbuka dengan hasil state() pair+TF+strategi yang sama. Mengembalikan daftar baru (tidak mengubah input).
  function sync(items, sym, itv, key, r) {
    if (!r || r.status !== "ok") return items;
    return items.map((it) => {
      if (it.status !== "open" || it.sym !== sym || it.itv !== itv || it.key !== key) return it;
      const p = r.last.find((x) => x.entryTime === it.entryTime);
      return p && p.exitTime ? closeWith(it, p) : it;
    });
  }
  // Label hasil untuk tampilan.
  const outcome = (it) => (it.status === "open" ? "open" : it.status === "lost" ? "lost" : it.res === "SL" ? "sl" : it.pct > 0 ? "win" : "loss");
  // Ringkasan: hanya posisi selesai.
  function summary(items) {
    const done = items.filter((x) => x.status === "closed"), win = done.filter((x) => x.pct > 0);
    return {
      n: done.length, wins: win.length, wr: done.length ? (win.length / done.length) * 100 : null,
      sl: done.filter((x) => x.res === "SL").length, pct: done.reduce((a, x) => a + x.pct, 0),
      usd: done.reduce((a, x) => a + (x.usd || 0), 0), open: items.filter((x) => x.status === "open").length,
    };
  }

  // Hanya entry setelah strategi diterapkan (since dalam ms, entryTime dalam detik).
  const afterApply = (entryTime, since) => !!since && entryTime * 1000 >= since;

  const api = { idOf, closeWith, sync, outcome, summary, afterApply };
  B.sigJournal = api;
  if (typeof module !== "undefined") module.exports = api;
  if (!isBrowser || !B.app || !B.liveSignal || !B.liveSignal.apply) return;

  // ================= UI =================
  const app = B.app, LS = B.liveSignal, $ = (id) => document.getElementById(id);
  let items = B.store.get("sig_journal", []);
  if (!Array.isArray(items)) items = [];
  let filter = "all";
  const sinceOf = (key, itv) => { const c = LS.current(), s = c && c.list.find((x) => x.key === key && x.itv === itv); return s ? s.since : 0; };
  // Bersihkan catatan lama yang masuk sebelum strategi diterapkan (versi awal mencatat posisi lama saat pair dibuka).
  { const n = items.length; items = items.filter((x) => afterApply(x.entryTime, sinceOf(x.key, x.itv)) || !sinceOf(x.key, x.itv) && x.status !== "open"); if (items.length !== n) B.store.set("sig_journal", items); }
  const save = () => { if (items.length > MAX) items = items.slice(0, MAX); B.store.set("sig_journal", items); render(); };

  // Catat posisi (dipanggil live-signal & sig-scan). x: { sym, itv, key, params, dir, entry, sl, entryTime }.
  function add(x) {
    const id = idOf(x);
    if (!afterApply(x.entryTime, sinceOf(x.key, x.itv)) || items.some((it) => it.id === id)) return;
    const cur = LS.current() || {}, m = LS.plan(x.entry, x.sl, cur.capital || 1000, cur.riskPct || 1, cur.maxLev || 5);
    items.unshift({ id, sym: x.sym, itv: x.itv, key: x.key, params: { ...(x.params || {}) }, dir: x.dir, entry: x.entry, sl: x.sl, entryTime: x.entryTime,
      notional: m ? m.notional : null, lev: m ? m.lev : null, status: "open", at: Date.now() });
    save();
  }
  // Catat semua posisi (terbuka maupun sudah selesai) yang entry-nya setelah strategi diterapkan, lalu tutup yang sudah keluar.
  // Dipakai chart & pindai semua pair, jadi entry yang terjadi saat dashboard tertutup ikut tercatat saat dibuka lagi.
  function record(sym, itv, strat, r) {
    if (!r || r.status !== "ok") return;
    const since = sinceOf(strat.key, itv);
    for (const p of r.last) if (afterApply(p.entryTime, since)) add({ sym, itv, key: strat.key, params: strat.params, dir: p.dir, entry: p.entry, sl: p.sl, entryTime: p.entryTime });
    syncState(sym, itv, strat.key, r);
  }
  function syncState(sym, itv, key, r) {
    const before = items;
    items = sync(items, sym, itv, key, r);
    if (items.some((x, i) => x !== before[i])) save();
  }

  // Pair lain: cek ulang posisi terbuka tiap 10 menit.
  let busy = false;
  async function resolve() {
    if (busy || !B.klines) return;
    busy = true;
    try {
      const groups = new Map();
      for (const it of items) if (it.status === "open" && !(it.sym === app.getSymbol() && it.itv === app.getInterval())) {
        const k = it.sym + "@" + it.itv; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(it);
      }
      for (const [k, list] of groups) {
        const [sym, itv] = k.split("@");
        let bars;
        try { bars = await B.klines.fetch(sym, itv, 499); } catch (e) { if (e.rate) break; continue; }
        for (const it of list) {
          if (bars.length && it.entryTime < bars[0].time) { items = items.map((x) => (x.id === it.id ? { ...x, status: "lost" } : x)); continue; }
          items = sync(items, sym, itv, it.key, LS.state(bars, it.key, it.params));
        }
        await new Promise((r) => setTimeout(r, 300));
      }
      save();
    } finally { busy = false; }
  }
  setInterval(resolve, 10 * 60e3);
  setTimeout(resolve, 20e3);

  // ---- tab ----
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const name = (it) => (B.btStrats ? B.btStrats.label(it.key, it.params) : it.key);
  const sgn = (v, d = 1) => (v > 0 ? "+" : "") + v.toFixed(d);
  const usd = (v) => (v < 0 ? "−$" : "$") + Math.abs(v).toFixed(2);
  function fmtDate(t) {
    const d = new Date(t * 1000), p = (x) => String(x).padStart(2, "0");
    return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  const LBL = { open: "Terbuka", win: "Profit", loss: "Loss", sl: "Kena SL", lost: "Tak terlacak" };

  function render() {
    const body = $("sigJournal"); if (!body) return;
    const sel = $("sigJFilter");
    const keys = [...new Set(items.map((x) => x.key + "|" + x.itv))];
    const opts = `<option value="all">Semua strategi</option>` + keys.map((k) => { const [key, itv] = k.split("|"), it = items.find((x) => x.key === key && x.itv === itv); return `<option value="${k}"${filter === k ? " selected" : ""}>${esc(name(it))} ${itv}</option>`; }).join("");
    if (sel.innerHTML !== opts) sel.innerHTML = opts;
    if (filter !== "all" && !keys.includes(filter)) filter = "all";
    const list = filter === "all" ? items : items.filter((x) => x.key + "|" + x.itv === filter);
    const s = summary(list);
    $("sigJSum").innerHTML = s.n || s.open ? `${s.n} selesai · menang ${s.wins}${s.wr != null ? ` (${s.wr.toFixed(0)}%)` : ""} · kena SL ${s.sl} · total <b class="${s.pct >= 0 ? "up" : "down"}">${sgn(s.pct)}%</b> ≈ <b class="${s.usd >= 0 ? "up" : "down"}">${usd(s.usd)}</b> · terbuka ${s.open}` : "";
    $("sigJCount").textContent = s.open ? s.open : "";
    $("sigJCount").classList.toggle("hidden", !s.open);
    if (!list.length) { body.innerHTML = `<div class="empty">Belum ada sinyal baru. Yang dicatat hanya entry yang muncul setelah strategi diterapkan (📈 Terapkan), dari pair di chart maupun semua pair. Posisi lama yang masih terbuka ada di daftar chip 📈 di chart.</div>`; return; }
    body.innerHTML = list.map((it) => {
      const o = outcome(it), L = it.dir === 1;
      let pct = it.pct, cls = "";
      if (o === "open") { const p = app.getPairs().get(it.sym); pct = p && p.price ? ((p.price - it.entry) / it.entry) * it.dir * 100 : null; cls = "muted"; }
      const usdV = o === "open" ? (pct != null && it.notional ? (it.notional * pct) / 100 : null) : it.usd;
      return `<div class="table-row sigj-row" data-s="${esc(it.sym)}" data-tf="${it.itv}" title="Klik untuk membuka ${esc(it.sym)} ${it.itv}">` +
        `<span>${fmtDate(it.entryTime)}</span><span>${esc(it.sym)}</span><span>${it.itv}</span><span>${esc(name(it))}</span>` +
        `<span class="${L ? "up" : "down"}">${L ? "LONG" : "SHORT"}</span>` +
        `<span class="r">${app.fmtPrice(it.entry)}</span><span class="r">${it.exit != null ? app.fmtPrice(it.exit) : `<span class="muted">SL ${app.fmtPrice(it.sl)}</span>`}</span>` +
        `<span><span class="sigj-tag ${o}">${LBL[o]}</span>${it.exitTime ? ` <span class="muted">${fmtDate(it.exitTime)}</span>` : ""}</span>` +
        `<span class="r ${pct == null ? "" : pct >= 0 ? "up" : "down"} ${cls}">${pct == null ? "-" : sgn(pct, 2) + "%"}${it.r != null && o !== "open" ? ` <span class="muted">${sgn(it.r)}R</span>` : ""}</span>` +
        `<span class="r ${usdV == null ? "" : usdV >= 0 ? "up" : "down"} ${cls}">${usdV == null ? "-" : usd(usdV)}</span></div>`;
    }).join("");
  }
  $("sigJFilter").addEventListener("change", (e) => { filter = e.target.value; render(); });
  $("sigJClear").addEventListener("click", () => { items = items.filter((x) => x.status === "open"); save(); });
  $("sigJournal").addEventListener("click", (e) => { const r = e.target.closest("[data-s]"); if (r) app.open(r.dataset.s, r.dataset.tf); });
  B.on("btab", (t) => { if (t === "signals") render(); });
  setInterval(() => { if (!$("bSignals").classList.contains("hidden") && items.some((x) => x.status === "open")) render(); }, 5000);

  Object.assign(api, { add, record, syncState, resolve, items: () => items.slice(), render });
  render();
})();
