/* Pola Quasimodo (QM / Over-and-Under) dari urutan swing bergantian.
   Bearish QM: H -> L -> HH (lebih tinggi dari H) -> LL (memecah L). Level QM = H pertama (left shoulder).
   Bullish QM: L -> H -> LL (lebih rendah dari L) -> HH (memecah H). Level QM = L pertama.
   Zona entry = dari level QM ke badan candle left shoulder (minimal 0.15 x ATR).
   Status: active -> tested (harga kembali ke zona) -> invalid (close melewati head). */
(() => {
  "use strict";
  const B = window.BFT;

  function detect(bars, swings, atr) {
    const out = [];
    for (let k = 0; k + 3 < swings.length; k++) {
      const a = swings[k], b = swings[k + 1], c = swings[k + 2], d = swings[k + 3];
      let dir = 0;
      if (a.type === "H" && c.price > a.price && d.price < b.price) dir = -1;
      else if (a.type === "L" && c.price < a.price && d.price > b.price) dir = 1;
      if (!dir) continue;

      const bar = bars[a.i];
      const minZ = (atr[a.i] || bar.high - bar.low) * 0.15;
      let top, bottom;
      if (dir === -1) { top = a.price; bottom = Math.min(Math.max(bar.open, bar.close), top - minZ); }
      else { bottom = a.price; top = Math.max(Math.min(bar.open, bar.close), bottom + minZ); }

      const q = { dir, pts: [a, b, c, d], level: a.price, top, bottom, status: "active", testI: null, endI: null };
      for (let x = d.i + 1; x < bars.length; x++) {
        const br = bars[x];
        if (dir === -1) {
          if (q.testI == null && br.high >= bottom) { q.testI = x; q.status = "tested"; }
          if (br.close > c.price) { q.status = "invalid"; q.endI = x; break; }
        } else {
          if (q.testI == null && br.low <= top) { q.testI = x; q.status = "tested"; }
          if (br.close < c.price) { q.status = "invalid"; q.endI = x; break; }
        }
      }
      out.push(q);
    }
    return out;
  }

  B.quasimodo = { detect };
})();
