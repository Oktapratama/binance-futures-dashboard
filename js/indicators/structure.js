/* Struktur pasar: label swing (HH/HL/LH/LL) dan Break of Structure / Change of Character.
   - BOS   : close menembus swing terakhir searah tren berjalan.
   - CHoCH : close menembus swing terakhir berlawanan dengan tren berjalan (tanda pembalikan). */
(() => {
  "use strict";
  const B = window.BFT, TA = B.ta;

  function analyze(bars, len) {
    const piv = TA.pivots(bars, len);
    const swings = TA.alternate(piv);

    let lastHigh = null, lastLow = null;
    for (const s of swings) {
      if (s.type === "H") { s.label = lastHigh ? (s.price > lastHigh.price ? "HH" : "LH") : "H"; lastHigh = s; }
      else { s.label = lastLow ? (s.price > lastLow.price ? "HL" : "LL") : "L"; lastLow = s; }
    }

    // Jalan maju candle per candle; pivot hanya dipakai setelah terkonfirmasi (i + len).
    const events = [];
    let trend = 0, H = null, L = null, k = 0;
    for (let j = 0; j < bars.length; j++) {
      while (k < piv.length && piv[k].i + len <= j) {
        const p = piv[k++];
        if (p.type === "H") H = { i: p.i, price: p.price, broken: false };
        else L = { i: p.i, price: p.price, broken: false };
      }
      const c = bars[j].close;
      if (H && !H.broken && c > H.price) {
        H.broken = true;
        events.push({ dir: 1, kind: trend === -1 ? "CHoCH" : "BOS", level: H.price, swingI: H.i, i: j });
        trend = 1;
      }
      if (L && !L.broken && c < L.price) {
        L.broken = true;
        events.push({ dir: -1, kind: trend === 1 ? "CHoCH" : "BOS", level: L.price, swingI: L.i, i: j });
        trend = -1;
      }
    }

    let swingScore = 0;
    if (lastHigh && lastLow) {
      if (lastHigh.label === "HH" && lastLow.label === "HL") swingScore = 1;
      else if (lastHigh.label === "LH" && lastLow.label === "LL") swingScore = -1;
    }
    return { pivots: piv, swings, events, trend, swingScore, lastHigh, lastLow };
  }

  B.structure = { analyze };
})();
