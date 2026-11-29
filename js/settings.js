/* Panel pengaturan indikator (tombol "⚙ Indikator"). Disimpan di localStorage (bft_ind).
   Perubahan memicu event "settings" -> chart & screener menghitung ulang. */
(() => {
  "use strict";
  const B = window.BFT;
  const $ = (id) => document.getElementById(id);

  const DEF = {
    ob: { on: true, max: 5, pivot: 5, mitigation: "close", showMitigated: true },
    qm: { on: true, pivot: 5, max: 3 },
    fib: { on: true, pivot: 10 },
    ema: { on: false },
    bias: { on: true },
    grid: { on: false },
    whale: { on: true, threshold: 100000, markers: true, cvd: true, backfill: 10, alert: true, alertMin: 1000000, flipAlert: true,
      alertAuto: true, alertBp: 2, wl: "top", wlTop: 10, wlLoud: true },
    liqz: { on: true, z: 2, max: 40, real: true },
  };
  const clone = (o) => JSON.parse(JSON.stringify(o));
  function merge(base, over) {
    const out = clone(base);
    if (!over || typeof over !== "object") return out;
    for (const g in out) {
      if (!over[g] || typeof over[g] !== "object") continue;
      for (const k in out[g]) if (typeof over[g][k] === typeof out[g][k]) out[g][k] = over[g][k];
    }
    return out;
  }
  let cur = merge(DEF, B.store.get("ind", null));

  // [path, tipe, label, min|opsi, max]
  const FIELDS = [
    ["Order Block", [
      ["ob.on", "check", "Tampilkan di chart"],
      ["ob.max", "num", "Jumlah OB maksimal", 1, 20],
      ["ob.pivot", "num", "Sensitivitas swing (panjang pivot)", 2, 20],
      ["ob.mitigation", "sel", "Mitigasi bila … menembus zona", [["close", "Close"], ["wick", "Wick"]]],
      ["ob.showMitigated", "check", "Tampilkan OB yang sudah ditembus (pudar)"],
    ]],
    ["Quasimodo (QM)", [
      ["qm.on", "check", "Tampilkan di chart"],
      ["qm.pivot", "num", "Panjang pivot", 2, 20],
      ["qm.max", "num", "Jumlah pola maksimal", 1, 10],
    ]],
    ["Fibonacci otomatis", [
      ["fib.on", "check", "Tampilkan di chart"],
      ["fib.pivot", "num", "Panjang pivot swing signifikan", 3, 50],
    ]],
    ["Lainnya", [
      ["ema.on", "check", "Garis EMA 50 (kuning) / 200 (ungu)"],
      ["bias.on", "check", "Badge bias pair aktif di header chart"],
      ["grid.on", "check", "Garis grid di chart"],
    ]],
    ["Whale Tracker", [
      ["whale.on", "check", "Aktifkan (stream aggTrade pair aktif)"],
      ["whale.threshold", "num", "Threshold whale default (USD)", 1000, 100000000],
      ["whale.markers", "check", "Marker trade whale di chart"],
      ["whale.cvd", "check", "Pane CVD whale di bawah chart"],
      ["whale.backfill", "num", "Backfill maks. request (bobot 20/request)", 0, 30],
      ["whale.alert", "check", "Alert trade whale besar"],
      ["whale.alertAuto", "check", "Nilai alert otomatis per pair (dari volume 24 jam)"],
      ["whale.alertBp", "num", "…= N × 0,01% volume 24 jam (min $25K)", 1, 50],
      ["whale.alertMin", "num", "Nilai alert tetap bila otomatis mati (USD)", 10000, 1000000000],
      ["whale.flipAlert", "check", "Alert delta whale 1h berbalik arah"],
      ["whale.wl", "sel", "Watchlist whale (pair lain)", [["off", "Mati"], ["top", "Top N volume"], ["manual", "Daftar manual"], ["both", "Top N + manual"]]],
      ["whale.wlTop", "num", "…jumlah Top N", 3, 20],
      ["whale.wlLoud", "check", "…toast, suara & notifikasi desktop (maks. 1 per 3 dtk)"],
    ]],
    ["Zona likuidasi (estimasi)", [
      ["liqz.on", "check", "Tampilkan estimasi zona likuidasi 10x/25x/50x/100x"],
      ["liqz.z", "num", "Sensitivitas kenaikan OI (z-score, kecil = lebih banyak)", 1, 5],
      ["liqz.max", "num", "Jumlah zona maksimal", 5, 200],
      ["liqz.real", "check", "Titik likuidasi asli (!forceOrder, sesi ini)"],
    ]],
  ];
  const ALL = FIELDS.flatMap((g) => g[1]);
  const getP = (path) => { const [a, b] = path.split("."); return cur[a][b]; };
  const setP = (path, v) => { const [a, b] = path.split("."); cur[a][b] = v; };

  const pop = $("setPop"), btn = $("setBtn");
  function field([path, type, label, a, b]) {
    const v = getP(path);
    if (type === "check") return `<label class="f"><span>${label}</span><input type="checkbox" data-p="${path}"${v ? " checked" : ""}></label>`;
    if (type === "num") return `<label class="f"><span>${label}</span><input type="number" data-p="${path}" min="${a}" max="${b}" step="1" value="${v}"></label>`;
    return `<label class="f"><span>${label}</span><select class="sm" data-p="${path}">` +
      a.map(([val, t]) => `<option value="${val}"${val === v ? " selected" : ""}>${t}</option>`).join("") + `</select></label>`;
  }
  function render() {
    pop.innerHTML =
      `<div class="set-title">Pengaturan indikator <button class="x" data-act="close" title="Tutup">✕</button></div>` +
      FIELDS.map(([t, fs]) => `<fieldset><legend>${t}</legend>${fs.map(field).join("")}</fieldset>`).join("") +
      `<div class="set-actions"><button class="btn" data-act="reset">Reset ke default</button></div>` +
      `<p class="warn-note">Semua indikator dihitung ulang otomatis saat ada candle baru. Pengaturan pivot & mitigasi juga dipakai screener. Threshold whale per pair diatur di panel 🐳 Whale. Alat bantu analisis, bukan saran finansial.</p>`;
  }
  function commit() { B.store.set("ind", cur); applyGrid(); B.emit("settings", cur); }
  // garis grid chart utama (default mati supaya chart lebih bersih); pane CVD whale mengikuti lewat event "settings"
  function applyGrid() {
    const c = cur.grid.on ? "#1c222c" : "transparent";
    B.app.chart.applyOptions({ grid: { vertLines: { color: c, visible: cur.grid.on }, horzLines: { color: c, visible: cur.grid.on } } });
  }

  pop.addEventListener("change", (e) => {
    const el = e.target, path = el.dataset.p; if (!path) return;
    const f = ALL.find((x) => x[0] === path);
    let v;
    if (f[1] === "check") v = el.checked;
    else if (f[1] === "num") {
      v = Math.round(+el.value);
      if (!isFinite(v)) v = getP(path);
      v = Math.min(f[4], Math.max(f[3], v)); el.value = v;
    } else v = el.value;
    setP(path, v); commit();
  });
  pop.addEventListener("click", (e) => {
    const act = e.target.dataset.act;
    if (act === "reset") { cur = clone(DEF); render(); commit(); }
    if (act === "close") pop.classList.add("hidden");
  });
  btn.addEventListener("click", (e) => { e.stopPropagation(); pop.classList.toggle("hidden"); });
  document.addEventListener("mousedown", (e) => {
    if (!pop.classList.contains("hidden") && !pop.contains(e.target) && e.target !== btn) pop.classList.add("hidden");
  });

  render();
  applyGrid();
  B.settings = {
    get: () => cur, defaults: DEF,
    // ubah satu pengaturan dari modul lain (mis. "whale.wl") lalu simpan & pancarkan event "settings"
    set(path, v) { setP(path, v); render(); commit(); },
  };
})();
