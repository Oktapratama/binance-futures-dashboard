/* Kombinasi setup (konfluensi) untuk Backtest — fungsi murni, dites dengan node --test.
   Dua setup berkonfluensi bila jenisnya beda, arahnya sama, avail berselisih ≤ window candle,
   dan entry berselisih ≤ tol × ATR[max(avail) − 1].
   Tiap setup jadi jangkar: ambil maksimal satu setup per jenis lain yang berkonfluensi dengan jangkar (entry terdekat).
   Kandidat (≥ minN jenis) dipilih rakus: anggota terbanyak, lalu sebaran entry terkecil, lalu avail;
   setup yang sudah dipakai satu kombinasi tidak dipakai lagi, jadi tidak ada subset (OB+QM+FVG, bukan juga OB+QM). */
(() => {
  "use strict";
  const B = typeof window !== "undefined" ? (window.BFT = window.BFT || {}) : {};

  function combineSetups(setups, atr, o, order) {
    const rank = (t) => { const r = order.indexOf(t); return r < 0 ? order.length : r; };
    const list = setups.map((s, id) => ({ s, id })).sort((a, b) => a.s.avail - b.s.avail);
    const n = list.length, cands = [];
    let lo = 0;
    for (let i = 0; i < n; i++) {
      const a = list[i].s;
      while (list[lo].s.avail < a.avail - o.window) lo++;
      const best = new Map(); // jenis -> { k, d }
      for (let j = lo; j < n && list[j].s.avail <= a.avail + o.window; j++) {
        if (j === i) continue;
        const b = list[j].s;
        if (b.setup === a.setup || b.dir !== a.dir) continue;
        const d = Math.abs(b.entry - a.entry);
        if (d > o.tol * (atr[Math.max(a.avail, b.avail) - 1] || 0)) continue;
        const cur = best.get(b.setup);
        if (!cur || d < cur.d) best.set(b.setup, { k: j, d });
      }
      if (best.size + 1 < o.minN) continue;
      const ks = [i, ...[...best.values()].map((v) => v.k)];
      const es = ks.map((k) => list[k].s.entry);
      cands.push({ ks, spread: Math.max(...es) - Math.min(...es), avail: Math.max(...ks.map((k) => list[k].s.avail)) });
    }
    cands.sort((x, y) => y.ks.length - x.ks.length || x.spread - y.spread || x.avail - y.avail);

    const used = new Set(), out = [];
    for (const c of cands) {
      if (c.ks.some((k) => used.has(k))) continue;
      c.ks.forEach((k) => used.add(k));
      const m = c.ks.map((k) => list[k].s).sort((x, y) => rank(x.setup) - rank(y.setup));
      const dir = m[0].dir, far = (vs) => (dir === 1 ? Math.min(...vs) : Math.max(...vs));
      const invs = m.filter((s) => s.inv != null).map((s) => s.inv);
      const members = m.map((s) => s.setup);
      const combo = {
        setup: members.join("+"), dir, avail: c.avail,
        entry: m.reduce((t, s) => t + s.entry, 0) / m.length,
        sl: far(m.map((s) => s.sl)), tp: null,
        refI: Math.min(...m.map((s) => s.refI)),
        note: m.map((s) => s.note).join(" · "), members,
      };
      if (invs.length) combo.inv = far(invs);
      out.push(combo);
    }
    return out.sort((x, y) => x.avail - y.avail);
  }

  B.btCombo = { combineSetups };
  if (typeof module !== "undefined") module.exports = B.btCombo;
})();
