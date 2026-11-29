/* Order Block.
   Bullish OB = candle bearish terakhir sebelum pergerakan naik impulsif yang memecah struktur (BOS/CHoCH naik).
   Bearish OB = candle bullish terakhir sebelum pergerakan turun impulsif yang memecah struktur.
   Zona = high–low candle tersebut, aktif sampai ditembus (mitigated). */
(() => {
  "use strict";
  const B = window.BFT;

  // events: hasil B.structure.analyze(...).events
  // mitigation: "close" (close melewati zona) atau "wick" (high/low menyentuh sisi luar zona)
  function detect(bars, events, mitigation) {
    const wick = mitigation === "wick";
    const seen = new Set(), out = [];
    for (const ev of events) {
      const s = ev.swingI, j = ev.i;
      if (j - s < 1) continue;
      // titik asal pergerakan: low terendah (bullish) / high tertinggi (bearish) antara swing dan candle break
      let m = s;
      for (let x = s; x <= j; x++) {
        if (ev.dir === 1 ? bars[x].low < bars[m].low : bars[x].high > bars[m].high) m = x;
      }
      // mundur dari titik asal sampai ketemu candle berlawanan arah
      const opposite = (b) => (ev.dir === 1 ? b.close < b.open : b.close > b.open);
      let k = m;
      while (k >= s && !opposite(bars[k])) k--;
      if (k < s) k = m;
      const key = k + ":" + ev.dir;
      if (seen.has(key)) continue;
      seen.add(key);

      const ob = { dir: ev.dir, i: k, top: bars[k].high, bottom: bars[k].low, breakI: j, kind: ev.kind, mitI: null };
      for (let x = j + 1; x < bars.length; x++) {
        const b = bars[x];
        const hitBull = ev.dir === 1 && (wick ? b.low : b.close) < ob.bottom;
        const hitBear = ev.dir === -1 && (wick ? b.high : b.close) > ob.top;
        if (hitBull || hitBear) { ob.mitI = x; break; }
      }
      out.push(ob);
    }
    return out;
  }

  // Pilih OB untuk digambar: max OB aktif terbaru (+ max OB mitigated terbaru bila diaktifkan).
  function visible(list, opt) {
    const active = list.filter((o) => o.mitI == null).sort((a, b) => b.breakI - a.breakI).slice(0, opt.max);
    const mit = opt.showMitigated
      ? list.filter((o) => o.mitI != null).sort((a, b) => b.mitI - a.mitI).slice(0, opt.max)
      : [];
    return mit.concat(active);
  }

  B.orderblock = { detect, visible };
})();
