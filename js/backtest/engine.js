/* Mesin replay backtest: memutar ulang candle satu per satu tanpa lookahead.
   Di setiap candle t hanya data s/d t yang dipakai, sehingga skor bias dan fib di candle t sama persis dengan
   B.analysis.run / B.fibonacci.compute yang dijalankan pada bars[0..t] (dibuktikan oleh tests/engine.test.js).

   Yang dihitung sekali dari data penuh karena memang kausal:
     EMA, ATR, pivot (pivot di i baru dipakai saat t >= i + panjang pivot), event BOS/CHoCH (event di i <= t),
     order block (lahir di breakI; "ter-mitigasi pada t" <=> mitI != null && mitI <= t).
   Yang inkremental: daftar swing bergantian (hanya elemen terakhir yang bisa berubah), pola QM, leg fib.

   Sinyal (satu per zona / leg, sentuhan pertama setelah zona diketahui, entry = close[t]):
     qm   : candle t menyentuh zona entry QM yang diketahui di t-1 dan belum invalid di akhir t
     ob   : candle t menyentuh OB aktif (lahir sebelum t) dan belum ter-mitigasi di akhir t
     gp   : candle t menyentuh golden pocket 0.618–0.65 dari fib di t-1
     bos  : BOS/CHoCH terjadi di candle t
     bias : skor melewati +3 (Long) / -3 (Short) di candle t
   SL sudah termasuk buffer 0.2 x ATR(14)[t]. */
(() => {
  "use strict";
  const B = window.BFT, TA = B.ta;
  const THRESHOLD = 3, QM_RECENT_BARS = 150, BUF_ATR = 0.2;
  const COND_ORDER = { qm: 0, ob: 1, gp: 2, bos: 3, bias: 4 };

  // Daftar swing bergantian (sama dengan TA.alternate atas pivot yang sudah terkonfirmasi), dengan label HH/HL/LH/LL.
  function swingTracker(bars, len) {
    const piv = TA.pivots(bars, len), list = [];
    let k = 0;
    const labelAt = (e) => {
      const s = list[e], prev = e >= 2 ? list[e - 2] : null;
      s.label = s.type === "H" ? (prev ? (s.price > prev.price ? "HH" : "LH") : "H") : (prev ? (s.price > prev.price ? "HL" : "LL") : "L");
    };
    return {
      list,
      // tambahkan pivot yang terkonfirmasi di candle t; true bila daftar swing berubah
      advance(t) {
        let changed = false;
        while (k < piv.length && piv[k].i + len <= t) {
          const p = piv[k++], last = list[list.length - 1];
          if (last && last.type === p.type) {
            if (p.type === "H" ? p.price > last.price : p.price < last.price) { list[list.length - 1] = { ...p }; labelAt(list.length - 1); changed = true; }
          } else { list.push({ ...p }); labelAt(list.length - 1); changed = true; }
        }
        return changed;
      },
      last(type) {
        for (let e = list.length - 1; e >= 0 && e >= list.length - 2; e--) if (list[e].type === type) return list[e];
        return null;
      },
    };
  }

  // Pola QM dari 4 swing terakhir (aturan sama dengan B.quasimodo.detect). invalidAt = candle pertama close menembus head.
  function qmPattern(bars, sw, e, atr) {
    const a = sw[e - 3], b = sw[e - 2], c = sw[e - 1], d = sw[e];
    let dir = 0;
    if (a.type === "H" && c.price > a.price && d.price < b.price) dir = -1;
    else if (a.type === "L" && c.price < a.price && d.price > b.price) dir = 1;
    if (!dir) return null;
    const bar = bars[a.i];
    const minZ = (atr[a.i] || bar.high - bar.low) * 0.15;
    let top, bottom;
    if (dir === -1) { top = a.price; bottom = Math.min(Math.max(bar.open, bar.close), top - minZ); }
    else { bottom = a.price; top = Math.max(Math.min(bar.open, bar.close), bottom + minZ); }
    let invalidAt = null;
    for (let x = d.i + 1; x < bars.length; x++) {
      if (dir === -1 ? bars[x].close > c.price : bars[x].close < c.price) { invalidAt = x; break; }
    }
    return { dir, a, c, d, top, bottom, invalidAt, zone: `qm:${a.i}:${dir}` };
  }

  // Tracker QM di atas sebuah swingTracker: patterns[e] = pola untuk jendela yang berakhir di swing ke-e.
  function qmTracker(bars, sw, atr) {
    const patterns = [];
    return {
      patterns,
      update() {
        const e = sw.list.length - 1;
        patterns.length = sw.list.length;
        if (e >= 3) patterns[e] = qmPattern(bars, sw.list, e, atr);
      },
    };
  }

  // Fib otomatis inkremental (aturan sama dengan B.fibonacci.compute pada bars[0..t]).
  function fibTracker(bars, sw) {
    let base = null; // { dir, start, end, opp }
    function rebuild(t) {
      const L = sw.list;
      if (L.length < 2) { base = null; return; }
      const a = L[L.length - 2], b = L[L.length - 1];
      base = { dir: b.type === "H" ? 1 : -1, start: { i: a.i, price: a.price }, end: { i: b.i, price: b.price }, opp: null };
      for (let x = b.i + 1; x <= t; x++) step(x);
    }
    function step(x) {
      const br = bars[x];
      if (base.dir === 1 ? br.high > base.end.price : br.low < base.end.price) {
        base.end = { i: x, price: base.dir === 1 ? br.high : br.low };
        base.opp = null;
      } else {
        const v = base.dir === 1 ? br.low : br.high;
        if (!base.opp || (base.dir === 1 ? v < base.opp.price : v > base.opp.price)) base.opp = { i: x, price: v };
      }
    }
    return {
      update(t, swingsChanged) {
        if (swingsChanged || !base) rebuild(t);
        else step(t);
      },
      current() {
        if (!base) return null;
        let { dir, start, end } = base;
        const opp = base.opp;
        if (opp && (dir === 1 ? opp.price < start.price : opp.price > start.price)) { start = end; end = opp; dir = -dir; }
        const hi = Math.max(start.price, end.price), lo = Math.min(start.price, end.price);
        return { dir, start, end, hi, lo };
      },
    };
  }

  const fibLevel = (f, r) => (f.dir === 1 ? f.hi - r * (f.hi - f.lo) : f.lo + r * (f.hi - f.lo));
  const touches = (bar, lo, hi) => bar.low <= hi && bar.high >= lo;

  function replay(bars, s) {
    const n = bars.length;
    const closes = bars.map((b) => b.close);
    const ema50 = TA.ema(closes, 50), ema200 = TA.ema(closes, 200), atr = TA.atr(bars, 14);
    const obLen = s.ob.pivot;
    const events = B.structure.analyze(bars, obLen).events;
    const obs = B.orderblock.detect(bars, events, s.ob.mitigation);

    const swOb = swingTracker(bars, obLen);
    const swQm = s.qm.pivot === obLen ? swOb : swingTracker(bars, s.qm.pivot);
    const swFib = swingTracker(bars, s.fib.pivot);
    const qm = qmTracker(bars, swQm, atr);
    const fib = fibTracker(bars, swFib);

    const score = new Array(n), label = new Array(n), fibOut = new Array(n), signals = [];
    const fired = new Set();
    let evK = 0, trend = 0;

    // OB: sentuhan pertama setelah lahir dan sebelum ter-mitigasi (dihitung sekali per OB).
    for (const ob of obs) {
      const end = ob.mitI == null ? n : ob.mitI; // candle mitigasi sendiri tidak boleh jadi entry
      for (let t = ob.breakI + 1; t < end; t++) {
        if (touches(bars[t], ob.bottom, ob.top)) {
          const zone = `ob:${ob.i}:${ob.dir}`;
          if (!fired.has(zone) && Number.isFinite(atr[t])) {
            fired.add(zone);
            const buf = BUF_ATR * atr[t];
            signals.push({ t, cond: "ob", dir: ob.dir, sl: ob.dir === 1 ? ob.bottom - buf : ob.top + buf, zone });
          }
          break;
        }
      }
    }

    let prevFib = null;
    for (let t = 0; t < n; t++) {
      const price = closes[t], A = atr[t], buf = BUF_ATR * A;
      const qmKnown = qm.patterns.slice(); // pola yang diketahui di akhir t-1

      // ---------- keadaan di akhir candle t ----------
      const obChanged = swOb.advance(t);
      if (swQm !== swOb) { if (swQm.advance(t)) qm.update(); }
      else if (obChanged) qm.update();
      const fibChanged = swFib.advance(t);
      fib.update(t, fibChanged);
      const f = fib.current();
      fibOut[t] = f;

      const newEvents = [];
      while (evK < events.length && events[evK].i <= t) { newEvents.push(events[evK]); trend = events[evK].dir; evK++; }

      // ---------- skor bias (sama dengan analysis.computeBias pada bars[0..t]) ----------
      let sc = trend * 2;
      const hH = swOb.last("H"), hL = swOb.last("L");
      if (hH && hL) {
        if (hH.label === "HH" && hL.label === "HL") sc += 1;
        else if (hH.label === "LH" && hL.label === "LL") sc -= 1;
      }
      const e50 = ema50[t], e200 = ema200[t];
      if (isFinite(e50)) sc += price > e50 ? 1 : -1;
      if (isFinite(e200)) sc += price > e200 ? 1 : -1;
      if (isFinite(e50) && isFinite(e200)) sc += e50 > e200 ? 1 : -1;
      const active = obs.filter((o) => o.breakI <= t && (o.mitI == null || o.mitI > t)).sort((a, b) => b.breakI - a.breakI);
      const ob = active.find((o) => price >= o.bottom && price <= o.top) || active[0];
      if (ob) sc += ob.dir;
      const q = qm.patterns
        .filter((p) => p && !(p.invalidAt != null && p.invalidAt <= t) && t - p.d.i <= QM_RECENT_BARS)
        .sort((a, b) => b.d.i - a.d.i)[0];
      if (q) sc += q.dir;
      score[t] = sc;
      label[t] = sc >= THRESHOLD ? "Bullish" : sc <= -THRESHOLD ? "Bearish" : "Netral";

      // ---------- sinyal di candle t ----------
      if (Number.isFinite(A)) {
        const bar = bars[t];
        for (const p of qmKnown) {
          if (!p || fired.has(p.zone)) continue;
          if (p.invalidAt != null && p.invalidAt <= t) continue;
          if (touches(bar, p.bottom, p.top)) {
            fired.add(p.zone);
            signals.push({ t, cond: "qm", dir: p.dir, sl: p.dir === 1 ? p.c.price - buf : p.c.price + buf, zone: p.zone });
          }
        }
        if (prevFib && prevFib.hi > prevFib.lo) {
          const zone = `gp:${prevFib.start.i}:${prevFib.dir}`;
          const g1 = fibLevel(prevFib, 0.618), g2 = fibLevel(prevFib, 0.65);
          if (!fired.has(zone) && touches(bar, Math.min(g1, g2), Math.max(g1, g2))) {
            fired.add(zone);
            const l786 = fibLevel(prevFib, 0.786);
            signals.push({ t, cond: "gp", dir: prevFib.dir, sl: prevFib.dir === 1 ? l786 - buf : l786 + buf, zone });
          }
        }
        const swingSl = (dir) => {
          const sw = swOb.last(dir === 1 ? "L" : "H");
          return sw ? (dir === 1 ? sw.price - buf : sw.price + buf) : null;
        };
        for (const ev of newEvents) {
          const sl = swingSl(ev.dir);
          if (sl != null) signals.push({ t, cond: "bos", dir: ev.dir, sl, zone: `bos:${t}:${ev.dir}` });
        }
        if (t > 0) {
          const dir = sc >= THRESHOLD && score[t - 1] < THRESHOLD ? 1 : sc <= -THRESHOLD && score[t - 1] > -THRESHOLD ? -1 : 0;
          const sl = dir ? swingSl(dir) : null;
          if (sl != null) signals.push({ t, cond: "bias", dir, sl, zone: `bias:${t}:${dir}` });
        }
      }
      prevFib = f;
    }

    signals.sort((a, b) => a.t - b.t || COND_ORDER[a.cond] - COND_ORDER[b.cond] || (a.zone < b.zone ? -1 : a.zone > b.zone ? 1 : 0));
    return { score, label, ema200, atr, fib: fibOut, signals };
  }

  B.backtest = Object.assign(B.backtest || {}, { replay });
})();
