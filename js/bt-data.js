/* Data arsip data.binance.vision untuk Backtest (USDⓈ-M Futures kline).
   - Fungsi murni: parse CSV, deteksi TF, nama file arsip, rencana URL bulanan/harian, gabung bar.
   - Penyimpanan per bulan/hari di IndexedDB, unduh (maks 3 paralel), impor file CSV/ZIP sendiri.
   Semua waktu UTC. Bentuk Bar: { time: detik, open, high, low, close, vol, closeT: ms }. */
(() => {
  "use strict";
  const B = typeof window !== "undefined" ? (window.BFT = window.BFT || {}) : {};
  const SEC = (B.ta && B.ta.SEC) || { "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400 };
  const DEFAULT_BASE = "https://s3-ap-northeast-1.amazonaws.com/data.binance.vision";
  const DAY = 86400000;
  const zip = () => B.btZip || (typeof require !== "undefined" ? require("./bt-zip.js") : null);
  const base = () => {
    const C = typeof window !== "undefined" && window.DASH_CONFIG;
    return ((C && C.ARCHIVE_BASE) || DEFAULT_BASE).replace(/\/+$/, "");
  };

  // ============================================================
  //  Fungsi murni
  // ============================================================
  const normMs = (v) => (v > 1e14 ? Math.floor(v / 1000) : v); // mikrodetik -> milidetik

  function parseKlineCsv(text) {
    const lines = String(text).split(/\r?\n/);
    const out = [];
    let bad = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      const c = line.split(",");
      if (i === 0 && !isFinite(parseFloat(c[0]))) continue; // baris header
      if (c.length < 6) { bad++; continue; }
      const ms = normMs(+c[0]);
      const open = +c[1], high = +c[2], low = +c[3], close = +c[4], vol = +c[5];
      if (![ms, open, high, low, close, vol].every(isFinite)) { bad++; continue; }
      const time = Math.floor(ms / 1000);
      const ct = c.length > 6 && c[6] !== "" && isFinite(+c[6]) ? normMs(+c[6]) : null;
      out.push({ time, open, high, low, close, vol, closeT: ct });
    }
    out.sort((a, b) => a.time - b.time);
    const bars = [];
    for (const b of out) if (!bars.length || bars[bars.length - 1].time !== b.time) bars.push(b);
    // closeT tidak ada di file: perkirakan dari jarak antar candle
    if (bars.some((b) => b.closeT === null)) {
      const itv = inferInterval(bars), step = itv ? SEC[itv] : 0;
      for (const b of bars) if (b.closeT === null) b.closeT = step ? (b.time + step) * 1000 - 1 : b.time * 1000;
    }
    return { bars, bad };
  }

  function inferInterval(bars) {
    if (!bars || bars.length < 2) return null;
    const d = [];
    for (let i = 1; i < bars.length; i++) d.push(bars[i].time - bars[i - 1].time);
    d.sort((a, b) => a - b);
    const med = d[Math.floor(d.length / 2)];
    for (const k in SEC) if (SEC[k] === med) return k;
    return null;
  }

  function parseArchiveName(name) {
    const m = /^([A-Z0-9]+)-(\d+[mhdw])-(\d{4}-\d{2}(?:-\d{2})?)\.(csv|zip)$/.exec(String(name).split(/[\\/]/).pop());
    return m ? { sym: m[1], itv: m[2], period: m[3] } : null;
  }

  const pad = (n) => String(n).padStart(2, "0");
  const ymd = (ms) => { const d = new Date(ms); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
  const ym = (ms) => ymd(ms).slice(0, 7);
  const dayStart = (ms) => Math.floor(ms / DAY) * DAY;
  const monthStart = (ms) => { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); };
  const nextMonth = (ms) => { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); };
  const item = (sym, itv, period, kind) => ({
    period, kind, url: `${base()}/data/futures/um/${kind}/klines/${sym}/${itv}/${sym}-${itv}-${period}.zip`,
  });

  // Hari-hari arsip harian di bulan `period` ("YYYY-MM"), dibatasi rentang [fromMs, toMs) dan kemarin (UTC).
  function dailyPlanForMonth(sym, itv, period, fromMs, toMs, nowMs) {
    const [y, m] = period.split("-").map(Number);
    const ms = Date.UTC(y, m - 1, 1), me = Date.UTC(y, m, 1) - DAY;
    const first = Math.max(ms, dayStart(fromMs));
    const last = Math.min(me, dayStart(nowMs) - DAY, dayStart(toMs - 1));
    const out = [];
    for (let t = first; t <= last; t += DAY) out.push(item(sym, itv, ymd(t), "daily"));
    return out;
  }

  // Bulan yang sudah lewat -> 1 file bulanan; bulan berjalan -> file harian s/d kemarin.
  function archivePlan(sym, itv, fromMs, toMs, nowMs) {
    const out = [];
    if (!(toMs > fromMs)) return out;
    const cur = monthStart(nowMs), lastM = monthStart(toMs - 1);
    for (let t = monthStart(fromMs); t <= lastM && t <= cur; t = nextMonth(t)) {
      if (t < cur) out.push(item(sym, itv, ym(t), "monthly"));
      else out.push(...dailyPlanForMonth(sym, itv, ym(t), fromMs, toMs, nowMs));
    }
    return out;
  }

  function mergeBars(chunks, fromMs, toMs) {
    const all = [];
    for (const c of chunks) for (const b of c) if (b.time * 1000 >= fromMs && b.time * 1000 < toMs) all.push(b);
    all.sort((a, b) => a.time - b.time);
    const out = [];
    for (const b of all) if (!out.length || out[out.length - 1].time !== b.time) out.push(b);
    return out;
  }

  // ============================================================
  //  Penyimpanan IndexedDB: db "bft_bt" v1, store "chunks" (data) + "meta" (ringkasan tanpa data,
  //  supaya daftar data tersimpan tidak perlu memuat jutaan candle). Key = sym|itv|period.
  //  indexedDB tidak ada / gagal dibuka -> semua no-op, data tetap dipakai di memori.
  // ============================================================
  const MAX_BARS = 2000000;
  const mem = new Map(); // cadangan di memori bila IndexedDB tidak bisa dipakai
  let dbp = null;
  function openDb() {
    if (dbp) return dbp;
    dbp = new Promise((res) => {
      if (typeof indexedDB === "undefined") return res(null);
      let req;
      try { req = indexedDB.open("bft_bt", 1); } catch (e) { return res(null); }
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains("chunks")) d.createObjectStore("chunks", { keyPath: "key" });
        if (!d.objectStoreNames.contains("meta")) d.createObjectStore("meta", { keyPath: "key" });
      };
      req.onsuccess = () => res(req.result);
      req.onerror = () => res(null);
      req.onblocked = () => res(null);
    });
    return dbp;
  }
  const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const txDone = (tx) => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error || new Error("abort")); });
  const pairRange = (sym, itv) => (typeof IDBKeyRange !== "undefined" ? IDBKeyRange.bound(`${sym}|${itv}|`, `${sym}|${itv}|￿`) : null);

  const db = {
    async get(key) {
      if (mem.has(key)) return mem.get(key);
      const d = await openDb(); if (!d) return undefined;
      return reqP(d.transaction("chunks").objectStore("chunks").get(key));
    },
    // Chunk hasil impor (imp-*) satu pair+TF; chunk arsip dibaca per key lewat get().
    async imports(sym, itv) {
      const out = new Map(), pre = `${sym}|${itv}|imp-`;
      const d = await openDb();
      if (d) {
        const r = typeof IDBKeyRange !== "undefined" ? IDBKeyRange.bound(pre, pre + "￿") : null;
        for (const c of await reqP(d.transaction("chunks").objectStore("chunks").getAll(r))) out.set(c.key, c);
      }
      for (const [k, c] of mem) if (k.startsWith(pre)) out.set(k, c);
      return out;
    },
    async put(chunk) {
      const rows = chunk.bars;
      const meta = { key: chunk.key, sym: chunk.sym, itv: chunk.itv, period: chunk.period, n: rows.length,
        from: rows.length ? rows[0][0] : 0, to: rows.length ? rows[rows.length - 1][0] : 0 };
      const d = await openDb();
      if (!d) { mem.set(chunk.key, chunk); return; }
      const tx = d.transaction(["chunks", "meta"], "readwrite");
      tx.objectStore("chunks").put(chunk); tx.objectStore("meta").put(meta);
      try { await txDone(tx); } catch (e) { mem.set(chunk.key, chunk); throw e; }
    },
    async list() {
      const metas = [];
      const d = await openDb();
      if (d) metas.push(...await reqP(d.transaction("meta").objectStore("meta").getAll()));
      for (const c of mem.values()) metas.push({ sym: c.sym, itv: c.itv, n: c.bars.length, from: c.bars.length ? c.bars[0][0] : 0, to: c.bars.length ? c.bars[c.bars.length - 1][0] : 0 });
      const g = new Map();
      for (const m of metas) {
        if (!m.n) continue;
        const k = m.sym + "|" + m.itv;
        const e = g.get(k) || { sym: m.sym, itv: m.itv, chunks: 0, bars: 0, from: Infinity, to: -Infinity };
        e.chunks++; e.bars += m.n; e.from = Math.min(e.from, m.from); e.to = Math.max(e.to, m.to);
        g.set(k, e);
      }
      return [...g.values()].sort((a, b) => (a.sym + a.itv).localeCompare(b.sym + b.itv));
    },
    async remove(sym, itv) {
      for (const k of [...mem.keys()]) if (k.startsWith(`${sym}|${itv}|`)) mem.delete(k);
      const d = await openDb(); if (!d) return;
      const tx = d.transaction(["chunks", "meta"], "readwrite");
      tx.objectStore("chunks").delete(pairRange(sym, itv)); tx.objectStore("meta").delete(pairRange(sym, itv));
      await txDone(tx);
    },
  };

  const toRows = (bars) => bars.map((b) => [b.time, b.open, b.high, b.low, b.close, b.vol]);
  // Hanya baris di [fromMs, toMs) yang diubah jadi Bar (hemat memori untuk data 1m bertahun-tahun).
  const fromRows = (rows, itv, fromMs = -Infinity, toMs = Infinity) => rows.filter((r) => r[0] * 1000 >= fromMs && r[0] * 1000 < toMs).map((r) => ({ time: r[0], open: r[1], high: r[2], low: r[3], close: r[4], vol: r[5], closeT: (r[0] + SEC[itv]) * 1000 - 1 }));
  const WARN_NODB = "Penyimpanan browser tidak tersedia (mode private?), data hanya dipakai untuk sesi ini.";
  const noDbWarn = async () => ((await openDb()) ? "" : WARN_NODB);
  const isQuota = (e) => e && (e.name === "QuotaExceededError" || /quota/i.test(e.message || ""));
  const WARN_FULL = "Penyimpanan browser penuh, data dipakai untuk run ini saja (tidak tersimpan). Hapus data lama di daftar data tersimpan.";

  // ============================================================
  //  Muat data arsip: dari IndexedDB, unduh yang belum ada (maks 3 paralel).
  // ============================================================
  async function loadArchive(sym, itv, fromMs, toMs, opt = {}) {
    const onProg = opt.onProg || (() => {});
    if (!SEC[itv]) throw new Error(`Timeframe ${itv} tidak didukung.`);
    const est = Math.ceil((toMs - fromMs) / (SEC[itv] * 1000));
    if (est > MAX_BARS) throw new Error(`Rentang terlalu panjang untuk ${itv} (±${est.toLocaleString("id-ID")} candle, maksimal ${MAX_BARS.toLocaleString("id-ID")}). Perpendek rentang tanggal atau pakai timeframe lebih besar.`);
    const now = Date.now();
    const plan = archivePlan(sym, itv, fromMs, toMs, now);
    const chunks = [], missing = [], queue = [];
    let warn = await noDbWarn(), fetched = 0, done = 0, read = 0;
    const keep = (rows) => { const b = fromRows(rows, itv, fromMs, toMs); if (b.length) chunks.push(b); };
    for (const c of (await db.imports(sym, itv)).values()) { keep(c.bars); read++; }
    for (const it of plan) {
      const c = await db.get(`${sym}|${itv}|${it.period}`);
      if (c) { keep(c.bars); read++; }
      else if (opt.download) queue.push(it);
      else missing.push(it.period);
    }
    let total = queue.length;
    const prevMonth = ym(monthStart(now) - 1);
    onProg(0, total, { name: "", warn });

    async function one(it) {
      const name = `${sym}-${itv}-${it.period}`;
      let res;
      try { res = await fetch(it.url); }
      catch (e) { throw new Error(`Arsip Binance tidak bisa diakses (${e.message || e}).`); }
      if (res.status === 404 || res.status === 403) {
        // bulan baru saja berganti: file bulanan bulan lalu belum terbit -> pakai file harian
        if (it.kind === "monthly" && it.period === prevMonth) {
          for (const d of dailyPlanForMonth(sym, itv, it.period, fromMs, toMs, now)) {
            const c = await db.get(`${sym}|${itv}|${d.period}`);
            if (c) { keep(c.bars); read++; } else { queue.push(d); total++; }
          }
        } else missing.push(it.period);
        return;
      }
      if (!res.ok) throw new Error(`Arsip Binance tidak bisa diakses (HTTP ${res.status} untuk ${name}).`);
      const { text } = await zip().unzipFirst(await res.arrayBuffer());
      const rows = toRows(parseKlineCsv(text).bars);
      const chunk = { key: `${sym}|${itv}|${it.period}`, sym, itv, period: it.period, bars: rows };
      keep(rows); fetched++;
      try { await db.put(chunk); }
      catch (e) { warn = isQuota(e) ? WARN_FULL : `Data tidak tersimpan di browser (${e.message || e}).`; }
      onProg(++done, total, { name, warn });
    }
    async function worker() { while (queue.length) await one(queue.shift()); }
    await Promise.all([worker(), worker(), worker()]);

    const bars = mergeBars(chunks, fromMs, toMs);
    if (!bars.length) throw new Error(`Tidak ada data arsip untuk ${sym} ${itv} di rentang ini.`);
    missing.sort();
    return { bars, missing, fetched, read, warn };
  }

  // ============================================================
  //  Impor file CSV / ZIP sendiri (format kline Binance).
  // ============================================================
  async function importFiles(files, fallback) {
    const parsed = [];
    let key0 = null;
    for (const f of files) {
      let text, inner = "";
      if (/\.zip$/i.test(f.name)) ({ name: inner, text } = await zip().unzipFirst(await f.arrayBuffer()));
      else if (/\.csv$/i.test(f.name)) text = await f.text();
      else throw new Error(`File ${f.name} bukan CSV atau ZIP.`);
      const meta = parseArchiveName(f.name) || parseArchiveName(inner);
      // Pair boleh dari nama file arsip; timeframe harus sama dengan pilihan form.
      const sym = meta ? meta.sym : String(fallback.sym || "").toUpperCase(), itv = fallback.itv;
      if (!sym || !SEC[itv]) throw new Error(`Pair/timeframe untuk ${f.name} tidak dikenali.`);
      if (meta && meta.itv !== itv) throw new Error(`File ${f.name} berisi data ${meta.itv}, sedangkan TF yang dipilih ${itv}.`);
      const { bars, bad } = parseKlineCsv(text);
      if (!bars.length) throw new Error(`File ${f.name} tidak berisi candle yang valid.`);
      const tf = inferInterval(bars);
      if (bars.length >= 2 && tf !== itv) throw new Error(`File ${f.name} berisi data ${tf || "dengan jarak candle tidak dikenal"}, sedangkan TF yang dipilih ${itv}.`);
      const k = sym + "|" + itv;
      if (key0 && k !== key0) throw new Error("Semua file harus untuk pair dan timeframe yang sama.");
      key0 = k;
      parsed.push({ sym, itv, period: meta ? meta.period : `imp-${bars[0].time}`, bars, bad });
    }
    if (!parsed.length) throw new Error("Tidak ada file dipilih.");
    let warn = await noDbWarn();
    for (const p of parsed) {
      try { await db.put({ key: `${p.sym}|${p.itv}|${p.period}`, sym: p.sym, itv: p.itv, period: p.period, bars: toRows(p.bars) }); }
      catch (e) { warn = isQuota(e) ? WARN_FULL : `Data tidak tersimpan di browser (${e.message || e}).`; }
    }
    return { sym: parsed[0].sym, itv: parsed[0].itv, files: parsed.length,
      bars: parsed.reduce((a, p) => a + p.bars.length, 0), bad: parsed.reduce((a, p) => a + p.bad, 0), warn };
  }

  B.btData = { parseKlineCsv, inferInterval, parseArchiveName, archivePlan, dailyPlanForMonth, mergeBars, ymd, ym,
    MAX_BARS, db, loadArchive, importFiles };
  if (typeof module !== "undefined") module.exports = B.btData;
})();
