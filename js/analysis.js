/* Menjalankan semua indikator untuk satu set candle dan menghitung skor bias.
   Dipakai bersama oleh chart (studies.js) dan screener (screener.js), jadi hasilnya selalu konsisten.

   Skor bias (rentang -8 .. +8):
     Struktur  (BOS/CHoCH terakhir)         ±2
     Swing     (HH+HL / LH+LL)              ±1
     EMA       (harga vs EMA50, vs EMA200,  ±3
                EMA50 vs EMA200)
     Order block aktif                       ±1
     Quasimodo terakhir yang masih valid     ±1
   Skor >= +3 = Bullish, <= -3 = Bearish, selain itu Netral. */
(() => {
  "use strict";
  const B = window.BFT, TA = B.ta;
  const THRESHOLD = 3;
  const QM_RECENT_BARS = 150; // QM lebih tua dari ini tidak dihitung ke bias
  const sign = (n) => (n > 0 ? "+" + n : String(n));

  function run(bars, s, opts = {}) {
    const closes = bars.map((b) => b.close);
    const ema50 = TA.ema(closes, 50), ema200 = TA.ema(closes, 200);
    const atr = TA.atr(bars, 14);
    const st = B.structure.analyze(bars, s.ob.pivot);
    const obs = B.orderblock.detect(bars, st.events, s.ob.mitigation);
    const qmSwings = s.qm.pivot === s.ob.pivot ? st.swings : TA.alternate(TA.pivots(bars, s.qm.pivot));
    const qms = B.quasimodo.detect(bars, qmSwings, atr);
    const fib = opts.fib === false ? null : B.fibonacci.compute(bars, s.fib.pivot);
    const bias = computeBias(bars, st, obs, qms, ema50, ema200);
    return { ema50, ema200, st, obs, qms, fib, bias };
  }

  function computeBias(bars, st, obs, qms, ema50, ema200) {
    const n = bars.length - 1, price = bars[n].close, parts = {}, reasons = [];

    const ev = st.events[st.events.length - 1];
    parts.struct = st.trend * 2;
    reasons.push(ev ? `Struktur: ${ev.kind} ${ev.dir > 0 ? "naik" : "turun"} (${sign(parts.struct)})` : "Struktur: belum ada break (0)");

    parts.swing = st.swingScore;
    reasons.push(`Swing: ${st.lastHigh ? st.lastHigh.label : "-"} / ${st.lastLow ? st.lastLow.label : "-"} (${sign(parts.swing)})`);

    const e50 = ema50[n], e200 = ema200[n], txt = [];
    let e = 0;
    if (isFinite(e50)) { e += price > e50 ? 1 : -1; txt.push(`harga ${price > e50 ? ">" : "<"} EMA50`); }
    if (isFinite(e200)) { e += price > e200 ? 1 : -1; txt.push(`harga ${price > e200 ? ">" : "<"} EMA200`); }
    if (isFinite(e50) && isFinite(e200)) { e += e50 > e200 ? 1 : -1; txt.push(`EMA50 ${e50 > e200 ? ">" : "<"} EMA200`); }
    parts.ema = e;
    reasons.push(`EMA: ${txt.join(", ") || "data kurang"} (${sign(e)})`);

    // OB aktif: utamakan zona yang sedang disentuh harga, kalau tidak ada pakai OB aktif terbaru.
    const active = obs.filter((o) => o.mitI == null).sort((a, b) => b.breakI - a.breakI);
    const ob = active.find((o) => price >= o.bottom && price <= o.top) || active[0];
    parts.ob = ob ? ob.dir : 0;
    reasons.push(ob
      ? `OB aktif: ${ob.dir > 0 ? "bullish (demand)" : "bearish (supply)"}${price >= ob.bottom && price <= ob.top ? ", harga di dalam zona" : ""} (${sign(parts.ob)})`
      : "OB aktif: tidak ada (0)");

    const qm = qms
      .filter((q) => q.status !== "invalid" && n - q.pts[3].i <= QM_RECENT_BARS)
      .sort((a, b) => b.pts[3].i - a.pts[3].i)[0];
    parts.qm = qm ? qm.dir : 0;
    reasons.push(qm ? `QM ${qm.dir > 0 ? "bullish" : "bearish"} ${qm.status} (${sign(parts.qm)})` : "QM: tidak ada yang valid (0)");

    const score = parts.struct + parts.swing + parts.ema + parts.ob + parts.qm;
    const label = score >= THRESHOLD ? "Bullish" : score <= -THRESHOLD ? "Bearish" : "Netral";
    return { score, label, parts, reasons, max: 8 };
  }

  B.analysis = { run, THRESHOLD };
})();
