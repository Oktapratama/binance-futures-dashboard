/* Fungsi murni untuk tabel trade Backtest (bisa dites dengan node --test). */
(() => {
  "use strict";
  const B = typeof window !== "undefined" ? (window.BFT = window.BFT || {}) : {};

  // Nilai urut per kolom. "exit": trade terbuka (xi = -1) dianggap paling akhir.
  const VAL = {
    no: (t) => t.fi, entry: (t) => t.fi, setup: (t) => t.setup, dir: (t) => t.dir,
    fill: (t) => t.fill, sl: (t) => t.sl, tp: (t) => t.tp,
    exit: (t) => (t.xi === -1 ? Infinity : t.xi), res: (t) => t.res, r: (t) => t.r,
  };

  // Array baru (input tidak diubah); seri diurutkan by fi naik.
  function sortTrades(list, key, dir) {
    const get = VAL[key] || VAL.no, d = dir === -1 ? -1 : 1;
    return list.slice().sort((a, b) => {
      const x = get(a), y = get(b);
      let c = 0;
      if (typeof x === "string" || typeof y === "string") c = String(x).localeCompare(String(y));
      else if (x !== y) c = x < y ? -1 : 1;
      return c * d || a.fi - b.fi;
    });
  }

  B.btUtil = { sortTrades };
  if (typeof module !== "undefined") module.exports = B.btUtil;
})();
