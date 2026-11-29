/* Fibonacci retracement otomatis dari leg swing signifikan terakhir.
   - Leg naik (swing low -> swing high): level 0 di high, 1 di low.
   - Leg turun (swing high -> swing low): level 0 di low, 1 di high.
   Ujung leg diperpanjang ke ekstrem terbaru yang belum jadi pivot. Bila harga sudah menembus
   titik awal leg, arah dibalik (leg baru), sehingga fib ikut tren terakhir. */
(() => {
  "use strict";
  const B = window.BFT, TA = B.ta;
  const LEVELS = [0, 0.382, 0.5, 0.618, 0.65, 0.786, 1];

  function compute(bars, len) {
    if (!bars.length) return null;
    const sw = TA.alternate(TA.pivots(bars, len));
    if (sw.length < 2) return null;
    const a = sw[sw.length - 2], b = sw[sw.length - 1];
    let dir = b.type === "H" ? 1 : -1;
    let start = { i: a.i, price: a.price }, end = { i: b.i, price: b.price };

    for (let x = b.i + 1; x < bars.length; x++) {
      if (dir === 1 && bars[x].high > end.price) end = { i: x, price: bars[x].high };
      if (dir === -1 && bars[x].low < end.price) end = { i: x, price: bars[x].low };
    }
    let opp = null;
    for (let x = end.i + 1; x < bars.length; x++) {
      const v = dir === 1 ? bars[x].low : bars[x].high;
      if (!opp || (dir === 1 ? v < opp.price : v > opp.price)) opp = { i: x, price: v };
    }
    if (opp && (dir === 1 ? opp.price < start.price : opp.price > start.price)) {
      start = end; end = opp; dir = -dir;
    }

    const hi = Math.max(start.price, end.price), lo = Math.min(start.price, end.price), range = hi - lo;
    const levels = LEVELS.map((r) => ({ r, price: dir === 1 ? hi - r * range : lo + r * range }));
    return { dir, start, end, hi, lo, levels };
  }

  B.fibonacci = { compute, LEVELS };
})();
