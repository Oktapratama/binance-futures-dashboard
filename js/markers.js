/* Marker bersama untuk chart Trading.
   lightweight-charts hanya punya satu daftar marker per series, jadi setiap modul (whale, sinyal strategi, ...)
   menyerahkan daftarnya sendiri lewat B.markers.set(owner, list) dan modul ini menggabungkan semuanya. */
(() => {
  "use strict";
  const B = typeof window !== "undefined" ? (window.BFT = window.BFT || {}) : {};

  // Gabung semua daftar marker, urut waktu (syarat lightweight-charts). Fungsi murni.
  function merge(map) {
    const out = [];
    for (const k of Object.keys(map)) for (const m of map[k] || []) out.push(m);
    return out.sort((a, b) => a.time - b.time || (a.position < b.position ? -1 : a.position > b.position ? 1 : 0));
  }

  const owners = {};
  let shown = false;
  function flush() {
    const s = B.app && B.app.candles;
    if (!s) return;
    const all = merge(owners);
    if (!all.length && !shown) return;
    s.setMarkers(all);
    shown = all.length > 0;
  }
  function set(owner, list) { owners[owner] = Array.isArray(list) ? list.slice() : []; flush(); }
  function clear(owner) { if (!(owner in owners)) return; delete owners[owner]; flush(); }

  B.markers = { set, clear, merge, get: (owner) => owners[owner] || [] };
  if (typeof module !== "undefined") module.exports = B.markers;
})();
