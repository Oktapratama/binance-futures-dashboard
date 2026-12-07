/* Rekap sinyal strategi (tab "📈 Sinyal" di panel bawah).
   Hanya entry setelah strategi diterapkan yang dicatat (pair di chart & pindai semua pair, termasuk yang terjadi saat
   dashboard tertutup). Aturan kelola posisi: ambil 50% di 2R, geser SL sisa ke entry, sisa ditutup saat tren berubah
   (sinyal keluar / arah berlawanan dari strategi) atau kena SL. Modal berjalan disimulasikan dari modal awal
   (risiko % dari modal saat itu, setelah fee 0,04%/sisi). Pair di chart dihitung langsung; pair lain dicek tiap 5 menit.
   Disimpan di bft_sig_journal (maks 500 baris). */
(() => {
  "use strict";
  const isBrowser = typeof window !== "undefined" && typeof document !== "undefined";
  const B = typeof window !== "undefined" ? (window.BFT = window.BFT || {}) : {};
  const FEE = 0.0004, MAX = 500;

  const TP_R = 2, PART = 0.5; // aturan kelola posisi: ambil 50% di 2R, lalu SL sisa digeser ke harga entry
  const idOf = (x) => `${x.sym}@${x.itv}@${x.key}@${x.entryTime}`;
  const tp1Price = (it) => it.entry + it.dir * TP_R * Math.abs(it.entry - it.sl);

  // Tutup posisi. Hasil gabungan dua bagian bila TP1 sudah kena: 50% di TP1 + 50% di harga keluar.
  // pct = gerak harga tertimbang; r = R bersih setelah fee 0,04%/sisi.
  function closeAt(it, tp1, exit, exitTime, res) {
    const risk = Math.abs(it.entry - it.sl), legs = tp1 ? [[PART, tp1.price], [1 - PART, exit]] : [[1, exit]];
    const pct = legs.reduce((a, [w, px]) => a + (w * (px - it.entry) / it.entry) * it.dir * 100, 0);
    const r = risk > 0 ? legs.reduce((a, [w, px]) => a + w * (((px - it.entry) * it.dir) / risk - (FEE * (it.entry + px)) / risk), 0) : null;
    return { ...it, status: "closed", tp1, exit, exitTime, res, pct, r };
  }
  // Putar ulang posisi di candle: SL (sebelum TP1 = SL awal, sesudah TP1 = harga entry), TP1 di 2R (50%),
  // dan sisa ditutup saat strategi memberi sinyal keluar / arah berlawanan (p.res "EXIT", keluar di open candle p.exitTime).
  // Dalam satu candle SL dicek lebih dulu (konservatif). p: posisi mesin dari state().last, atau null.
  function evaluate(it, bars, p) {
    if (it.status !== "open") return it;
    const i0 = bars.findIndex((b) => b.time === it.entryTime);
    if (i0 < 0) return it;
    const d = it.dir, tp = tp1Price(it), exitT = p && p.exitTime && p.res === "EXIT" ? p.exitTime : null;
    let tp1 = it.tp1 || null, stop = tp1 ? it.entry : it.sl;
    for (let i = i0; i < bars.length; i++) {
      const b = bars[i];
      if (exitT != null && b.time >= exitT) return closeAt(it, tp1, p.exit, exitT, "EXIT");
      if (d === 1 ? b.low <= stop : b.high >= stop) return closeAt(it, tp1, d === 1 ? Math.min(b.open, stop) : Math.max(b.open, stop), b.time, tp1 ? "BE" : "SL");
      if (!tp1 && (d === 1 ? b.high >= tp : b.low <= tp)) { tp1 = { time: b.time, price: d === 1 ? Math.max(b.open, tp) : Math.min(b.open, tp) }; stop = it.entry; }
    }
    return tp1 && !it.tp1 ? { ...it, tp1 } : it;
  }
  // Label hasil.
  const outcome = (it) => (it.skip ? "skip" : it.status === "open" ? "open" : it.status === "lost" ? "lost" : it.res === "SL" ? "sl" : it.pct > 0 ? "win" : "loss");
  // Modal berjalan: posisi selesai diurut waktu keluar, tiap posisi mempertaruhkan riskPct% dari modal saat itu (bunga majemuk).
  function equity(items, capital, riskPct) {
    let eq = capital; const by = {};
    for (const it of items.filter((x) => x.status === "closed" && x.r != null).sort((a, b) => a.exitTime - b.exitTime)) {
      const pnl = it.r * eq * riskPct / 100; eq += pnl; by[it.id] = { pnl, after: eq };
    }
    return { start: capital, final: eq, by };
  }
  function summary(items) {
    const done = items.filter((x) => x.status === "closed"), win = done.filter((x) => x.pct > 0);
    return {
      n: done.length, wins: win.length, wr: done.length ? (win.length / done.length) * 100 : null,
      sl: done.filter((x) => x.res === "SL").length, tp1: items.filter((x) => x.tp1).length,
      open: items.filter((x) => x.status === "open").length,
    };
  }

  // Statistik per strategi (key + TF): WR = posisi selesai yang untung (termasuk impas setelah TP1), total R bersih fee.
  function byStrategy(items) {
    const m = new Map();
    for (const it of items) {
      if (!counted(it)) continue;
      const k = it.key + "|" + it.itv;
      if (!m.has(k)) m.set(k, { k, key: it.key, itv: it.itv, list: [] });
      m.get(k).list.push(it);
    }
    return [...m.values()].map((g) => {
      const s = summary(g.list), done = g.list.filter((x) => x.status === "closed" && x.r != null);
      const sumR = done.reduce((a, x) => a + x.r, 0);
      return { k: g.k, key: g.key, itv: g.itv, ...s, sumR, avgR: done.length ? sumR / done.length : null };
    }).sort((a, b) => b.n - a.n || b.open - a.open);
  }

  // Trading plan (riset 7 Des 2026, modal $1.000 risiko 1%). Pilihan user: tanpa batas (semua sinyal dicatat).
  // Untuk membatasi, isi mis. { pairMax: 1, openMax: 6 }.
  // Posisi yang melanggar ditandai skip (alasan) dan tidak ikut modal/statistik; tetap dilacak agar penandaan bisa
  // dihitung ulang berurutan waktu entry setiap ada perubahan (catatan susulan bisa datang tidak berurutan).
  const PLAN = { pairMax: Infinity, openMax: Infinity };
  const counted = (x) => !x.skip && x.status !== "lost";
  // Posisi yang masih terbuka pada detik t (masuk sebelum/di t, belum keluar).
  const openAt = (it, t) => counted(it) && it.entryTime <= t && (it.status === "open" || it.exitTime > t);
  // Alasan dilewati, atau null bila boleh masuk.
  function admit(items, x, plan) {
    const P = plan || PLAN, live = items.filter((it) => it.id !== x.id && openAt(it, x.entryTime));
    const same = live.filter((it) => it.sym === x.sym);
    if (same.length >= P.pairMax) return `${x.sym} sudah ada posisi (${same[0].key} ${same[0].itv})`;
    if (live.length >= P.openMax) return `sudah ${live.length} posisi terbuka (maks ${P.openMax})`;
    return null;
  }
  // Tandai ulang semua catatan berurutan waktu entry (yang lebih dulu masuk menang).
  function applyPlan(items, plan) {
    const acc = [], out = new Map();
    for (const it of [...items].sort((a, b) => a.entryTime - b.entryTime || a.id.localeCompare(b.id))) {
      const base = it.skip ? (({ skip, ...rest }) => rest)(it) : it;
      if (base.status === "lost") { out.set(it.id, base); continue; }
      const why = admit(acc, base, plan);
      if (why) out.set(it.id, it.skip === why ? it : { ...base, skip: why });
      else { acc.push(base); out.set(it.id, it.skip ? base : it); }
    }
    return items.map((it) => out.get(it.id));
  }

  // Hanya entry setelah strategi diterapkan (since dalam ms, entryTime dalam detik).
  const afterApply = (entryTime, since) => !!since && entryTime * 1000 >= since;

  const api = { idOf, tp1Price, closeAt, evaluate, outcome, equity, summary, byStrategy, afterApply, admit, applyPlan, PLAN, TP_R, PART };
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
  items = applyPlan(items);
  const save = () => { items = applyPlan(items); if (items.length > MAX) items = items.slice(0, MAX); B.store.set("sig_journal", items); render(); };

  const SEC = (B.ta && B.ta.SEC) || { "1h": 3600, "4h": 14400, "1d": 86400 };
  const has = (id) => items.some((x) => x.id === id);

  // Catat posisi baru (entry setelah strategi diterapkan). x: { sym, itv, key, params, dir, entry, sl, entryTime }.
  function add(x) {
    const id = idOf(x);
    if (!afterApply(x.entryTime, sinceOf(x.key, x.itv)) || has(id)) return false;
    const it = { id, sym: x.sym, itv: x.itv, key: x.key, params: { ...(x.params || {}) }, dir: x.dir, entry: x.entry, sl: x.sl, entryTime: x.entryTime, status: "open", at: Date.now() };
    items.unshift(it); // penandaan plan dihitung ulang di save()
    return true;
  }
  // Alert TP1 / tutup posisi; kejadian lama (saat dashboard tertutup) hanya dicatat tanpa bunyi.
  function notify(before, after) {
    if (!B.alerts || after.skip) return;
    const fresh = (t) => t >= Date.now() / 1000 - 2 * (SEC[after.itv] || 3600);
    const title = `${name(after)} · ${after.itv}`, side = after.dir === 1 ? "LONG" : "SHORT", at = `pukul ${clock(Date.now() / 1000)}`;
    if (after.tp1 && !before.tp1 && fresh(after.tp1.time))
      B.alerts.fire({ kind: "up", title: `TP1 ${title}`, body: `${at} · ${after.sym} ${side}: ambil 50% di ${app.fmtPrice(after.tp1.price)} (2R), geser SL ke entry ${app.fmtPrice(after.entry)}`, sym: after.sym, tf: after.itv });
    if (after.status === "closed" && before.status === "open" && fresh(after.exitTime))
      B.alerts.fire({ kind: after.pct > 0 ? "up" : "down", title: `Tutup ${title}`, body: `${at} · ${after.sym} tutup ${side} (${reason(after)}) di ${app.fmtPrice(after.exit)} · total ${sgn(after.pct, 2)}%`, sym: after.sym, tf: after.itv });
  }
  // Dipakai chart, pindai semua pair & cek berkala: catat entry baru lalu putar ulang posisi terbuka di candle.
  function record(sym, itv, strat, r, bars) {
    if (!r || r.status !== "ok" || !bars || !bars.length) return;
    let changed = false;
    const since = sinceOf(strat.key, itv);
    for (const p of r.last) if (afterApply(p.entryTime, since)) changed = add({ sym, itv, key: strat.key, params: strat.params, dir: p.dir, entry: p.entry, sl: p.sl, entryTime: p.entryTime }) || changed;
    items = items.map((it) => {
      if (it.status !== "open" || it.sym !== sym || it.itv !== itv || it.key !== strat.key) return it;
      if (it.entryTime < bars[0].time) { changed = true; return { ...it, status: "lost" }; }
      const nx = evaluate(it, bars, r.last.find((x) => x.entryTime === it.entryTime) || null);
      if (nx !== it) { changed = true; notify(it, nx); }
      return nx;
    });
    if (changed) save();
  }

  // Pair lain: cek ulang posisi terbuka tiap 5 menit (TP1, SL, sinyal keluar).
  let busy = false;
  async function resolve() {
    if (busy || !B.klines) return;
    busy = true;
    try {
      const groups = new Map();
      for (const it of items) if (it.status === "open" && !(it.sym === app.getSymbol() && it.itv === app.getInterval())) {
        const k = it.sym + "@" + it.itv; if (!groups.has(k)) groups.set(k, new Map()); groups.get(k).set(it.key, it.params);
      }
      for (const [k, strats] of groups) {
        const [sym, itv] = k.split("@");
        let bars;
        try { bars = await B.klines.fetch(sym, itv, 499); } catch (e) { if (e.rate) break; continue; }
        for (const [key, params] of strats) record(sym, itv, { key, params }, LS.state(bars, key, params), bars);
        await new Promise((r) => setTimeout(r, 300));
      }
    } finally { busy = false; }
  }
  setInterval(resolve, 5 * 60e3);
  setTimeout(resolve, 20e3);

  // ---- tab ----
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  function name(it) { return B.btStrats ? B.btStrats.label(it.key, it.params) : it.key; }
  function sgn(v, d = 1) { return (v > 0 ? "+" : "") + v.toFixed(d); }
  const usd = (v) => (v < 0 ? "−$" : "$") + Math.abs(v).toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function fmtDate(t) {
    const d = new Date(t * 1000), p = (x) => String(x).padStart(2, "0");
    return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  // Jam lokal + zona (WIB/WITA/WIT bila di Indonesia).
  function tz() { const o = -new Date().getTimezoneOffset() / 60; return o === 7 ? "WIB" : o === 8 ? "WITA" : o === 9 ? "WIT" : `GMT${o >= 0 ? "+" : ""}${o}`; }
  function clock(t) { const d = new Date(t * 1000), p = (x) => String(x).padStart(2, "0"); return `${p(d.getHours())}:${p(d.getMinutes())} ${tz()}`; }
  function reason(it) { return it.res === "SL" ? "kena SL" : it.res === "BE" ? "kena SL di entry (impas)" : it.dir === 1 ? "tren berubah: sinyal bearish" : "tren berubah: sinyal bullish"; }
  const LBL = { open: "Terbuka", win: "Profit", loss: "Loss", sl: "Kena SL", lost: "Tak terlacak", skip: "Dilewati" };
  const movePct = (it, px) => ((px - it.entry) / it.entry) * it.dir * 100;
  const fp = (x) => app.fmtPrice(x);

  function note(it, live) {
    const t1 = it.tp1 ? `TP1 50% ✓ ${fmtDate(it.tp1.time)} di ${fp(it.tp1.price)} (${sgn(movePct(it, it.tp1.price), 2)}%)` : "";
    if (it.skip) return `Dilewati (trading plan): ${esc(it.skip)}${it.status === "closed" ? ` · kalau diambil: ${reason(it)} (${sgn(it.pct, 2)}%)` : ""}`;
    if (it.status === "open") {
      return it.tp1 ? `${t1} · sisa 50% jalan, SL di entry ${fp(it.entry)}` : `TP1 (50%) di ${fp(tp1Price(it))} · SL ${fp(it.sl)}${live != null ? ` · berjalan ${sgn(live, 2)}%` : ""}`;
    }
    if (it.status === "lost") return "Candle sudah di luar jangkauan data, tidak bisa dilacak.";
    const rest = `${it.tp1 ? "sisa 50% " : ""}ditutup ${fmtDate(it.exitTime)}: ${reason(it)} di ${fp(it.exit)} (${sgn(movePct(it, it.exit), 2)}%)`;
    return it.tp1 ? `${t1} · ${rest}` : rest;
  }

  // Saran isolated: leverage & margin untuk risiko risk% dari modal saat masuk (posisi terbuka: modal sekarang).
  function levCell(it, capital, cur, risk, skip) {
    const m = !skip && LS.plan ? LS.plan(it.entry, it.sl, capital, risk, cur.maxLev || 5) : null;
    if (!m) return `<span class="r muted">-</span>`;
    const tip = `Isolated ${m.lev}x · margin ${usd(m.margin)} untuk posisi ${usd(m.notional)} · rugi bila kena SL ±${usd(m.riskUsd)} (${risk}% dari modal ${usd(capital)}) · perkiraan likuidasi ${fp(m.liq)}, jauh di luar SL ${fp(it.sl)}`;
    return `<span class="r sigj-lev" title="${tip}"><b>${m.lev}x</b> · ${usd(m.margin)}</span>`;
  }
  function render() {
    const body = $("sigJournal"); if (!body) return;
    const sel = $("sigJFilter"), cur = LS.current() || {}, cap = cur.capital || 1000, risk = cur.riskPct || 1;
    const keys = [...new Set(items.map((x) => x.key + "|" + x.itv))];
    const opts = `<option value="all">Semua strategi</option>` + keys.map((k) => { const [key, itv] = k.split("|"), it = items.find((x) => x.key === key && x.itv === itv); return `<option value="${k}"${filter === k ? " selected" : ""}>${esc(name(it))} ${itv}</option>`; }).join("");
    if (sel.innerHTML !== opts) sel.innerHTML = opts;
    if (filter !== "all" && !keys.includes(filter)) filter = "all";
    const list = filter === "all" ? items : items.filter((x) => x.key + "|" + x.itv === filter);
    const live = list.filter(counted), nSkip = list.filter((x) => x.skip).length;
    const s = summary(live), eq = equity(live, cap, risk), g = (eq.final / cap - 1) * 100;
    // Nilai akun bila posisi terbuka ditutup sekarang (harga live), risiko tiap posisi = risk% dari modal saat ini.
    let float = 0; const fl = {};
    for (const it of live) if (it.status === "open") {
      const p = app.getPairs().get(it.sym), rk = Math.abs(it.entry - it.sl); if (!p || !p.price || !(rk > 0)) continue;
      const rr = (px) => ((px - it.entry) * it.dir) / rk;
      const v = (it.tp1 ? PART * rr(it.tp1.price) + (1 - PART) * rr(p.price) : rr(p.price)) * eq.final * risk / 100;
      fl[it.id] = v; float += v;
    }
    const nav = eq.final + float, gn = (nav / cap - 1) * 100;
    $("sigJSum").innerHTML = s.n || s.open ? `Modal <b>${usd(cap)}</b> → <b class="${g >= 0 ? "up" : "down"}">${usd(eq.final)}</b> (${sgn(g, 1)}%)${s.open ? ` · dengan posisi terbuka <b class="${gn >= 0 ? "up" : "down"}">${usd(nav)}</b> (${sgn(gn, 1)}%)` : ""} · ${s.n} selesai · menang ${s.wins}${s.wr != null ? ` (${s.wr.toFixed(0)}%)` : ""} · TP1 ${s.tp1} · kena SL ${s.sl} · terbuka ${s.open}${isFinite(PLAN.openMax) ? "/" + PLAN.openMax : ""}${nSkip ? ` · dilewati ${nSkip}` : ""}` : "";
    const strat = byStrategy(items).map((g) => {
      const it = items.find((x) => x.key === g.key && x.itv === g.itv), on = filter === g.k;
      const wr = g.wr == null ? "WR -" : `WR <b class="${g.wr >= 50 ? "up" : g.wr >= 35 ? "" : "down"}">${g.wr.toFixed(0)}%</b> (${g.wins}/${g.n})`;
      return `<button class="sigj-st${on ? " on" : ""}" data-k="${esc(g.k)}" title="Klik untuk menyaring tabel. Menang = posisi selesai yang untung (termasuk TP1 lalu impas). R setelah fee.">` +
        `<span>${esc(name(it))} ${g.itv}</span> ${wr}${g.n ? ` · <b class="${g.sumR >= 0 ? "up" : "down"}">${sgn(g.sumR)}R</b>` : ""} · SL ${g.sl}${g.open ? ` · terbuka ${g.open}` : ""}</button>`;
    }).join("");
    if ($("sigJStrat").innerHTML !== strat) $("sigJStrat").innerHTML = strat;
    $("sigJSum").title = `Simulasi: modal awal ${usd(cap)}, risiko ${risk}% dari modal saat itu per posisi, ambil 50% di 2R lalu SL ke entry, sisa ditutup saat tren berubah. ${isFinite(PLAN.pairMax) || isFinite(PLAN.openMax) ? `Trading plan: maks ${PLAN.pairMax} posisi per pair dan maks ${PLAN.openMax} posisi terbuka; sinyal lain dicatat sebagai Dilewati. ` : "Semua sinyal dicatat (tanpa batas posisi). "}Setelah fee 0,04%/sisi. Jam dalam ${tz()}.`;
    $("sigJCount").textContent = s.open ? s.open : "";
    $("sigJCount").classList.toggle("hidden", !s.open);
    if (!list.length) { body.innerHTML = `<div class="empty">Belum ada sinyal baru. Yang dicatat hanya entry yang muncul setelah strategi diterapkan (📈 Terapkan), dari pair di chart maupun semua pair. Aturan: ambil 50% di 2R, SL sisa ke entry, sisa ditutup saat tren berubah.</div>`; return; }
    body.innerHTML = list.map((it) => {
      const o = outcome(it), L = it.dir === 1, open = o === "open", skip = o === "skip";
      let pct = it.pct, live = null;
      if (open) { const p = app.getPairs().get(it.sym); if (p && p.price) { live = movePct(it, p.price); pct = it.tp1 ? PART * movePct(it, it.tp1.price) + (1 - PART) * live : live; } else pct = null; }
      const e = eq.by[it.id], f = fl[it.id];
      return `<div class="table-row sigj-row${skip ? " skip" : ""}" data-s="${esc(it.sym)}" data-tf="${it.itv}" title="Klik untuk membuka ${esc(it.sym)} ${it.itv}">` +
        `<span title="Waktu masuk (${tz()})">${fmtDate(it.entryTime)} <small class="muted">${tz()}</small></span><span>${esc(it.sym)}</span><span>${it.itv}</span><span>${esc(name(it))}</span>` +
        `<span class="${L ? "up" : "down"}">${L ? "LONG" : "SHORT"}</span><span class="r">${fp(it.entry)}</span>` + levCell(it, e ? e.after - e.pnl : eq.final, cur, risk, skip) +
        `<span><span class="sigj-tag ${o}">${LBL[o]}</span>${it.tp1 && open ? ` <span class="sigj-tag win">TP1 ✓</span>` : ""}</span>` +
        `<span class="sigj-note">${note(it, live)}</span>` +
        `<span class="r ${pct == null ? "" : pct >= 0 ? "up" : "down"}${open ? " muted" : ""}">${pct == null ? "-" : sgn(pct, 2) + "%"}${it.r != null && !open ? ` <span class="muted">${sgn(it.r)}R</span>` : ""}</span>` +
        (e ? `<span class="r ${e.pnl >= 0 ? "up" : "down"}">${usd(e.pnl)}</span>`
          : f != null ? `<span class="r ${f >= 0 ? "up" : "down"}" title="P/L berjalan bila ditutup sekarang (belum termasuk fee)">${f >= 0 ? "+" : "−"}${usd(Math.abs(f))}</span>`
          : `<span class="r">-</span>`) +
        `<span class="r">${e ? usd(e.after) : "-"}</span></div>`;
    }).join("");
  }
  $("sigJStrat").addEventListener("click", (e) => { const b = e.target.closest("[data-k]"); if (!b) return; filter = filter === b.dataset.k ? "all" : b.dataset.k; render(); });
  $("sigJFilter").addEventListener("change", (e) => { filter = e.target.value; render(); });
  $("sigJClear").addEventListener("click", () => { items = items.filter((x) => x.status === "open"); save(); });
  $("sigJournal").addEventListener("click", (e) => { const r = e.target.closest("[data-s]"); if (r) app.open(r.dataset.s, r.dataset.tf); });
  B.on("btab", (t) => { if (t === "signals") render(); });
  setInterval(() => { if (!$("bSignals").classList.contains("hidden") && items.some((x) => x.status === "open")) render(); }, 5000);

  // Teks alert entry: "pukul 23:00 WIB · BTCUSDT LONG ..." + keterangan bila dilewati trading plan.
  function entryText(sym, itv, key, p) {
    const it = items.find((x) => x.id === `${sym}@${itv}@${key}@${p.entryTime}`);
    return { at: `pukul ${clock(p.entryTime)}`, skip: it && it.skip ? it.skip : null };
  }
  Object.assign(api, { add, record, resolve, has, clock, tz, entryText, find: (id) => items.find((x) => x.id === id), items: () => items.slice(), render });
  render();
})();
