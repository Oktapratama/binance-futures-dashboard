/* Chart layar penuh: tombol ⛶ di header chart atau tombol F di keyboard.
   Memakai Fullscreen API browser; bila ditolak/tidak didukung, panel chart dibesarkan memenuhi jendela.
   Keluar: klik tombol lagi, tekan F, atau Esc.
   Selama layar penuh, tombol pair di kanan atas (atau tombol P) membuka daftar pair untuk pindah pair. */
(() => {
  "use strict";
  const B = window.BFT;
  const panel = document.querySelector(".panel.chart");
  const btn = document.getElementById("fsBtn");

  const isOn = () => document.fullscreenElement === panel || panel.classList.contains("maximized");

  function update() {
    const on = isOn();
    btn.textContent = on ? "✕ Keluar" : "⛶";
    btn.title = on ? "Keluar layar penuh (F / Esc)" : "Layar penuh (F)";
    btn.classList.toggle("on", on);
    if (typeof syncPicker === "function") syncPicker();
    if (B.overlay) B.overlay.invalidate();
  }

  function toggle() {
    if (isOn()) {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      panel.classList.remove("maximized");
    } else if (panel.requestFullscreen) {
      panel.requestFullscreen().catch(() => { panel.classList.add("maximized"); update(); });
    } else {
      panel.classList.add("maximized");
    }
    update();
  }

  // ---------- pemilih pair (hanya tampil saat layar penuh) ----------
  const app = B.app, fp = document.getElementById("fsPair"), fpBtn = document.getElementById("fsPairBtn");
  const fpPop = document.getElementById("fsPairPop"), fpSearch = document.getElementById("fsPairSearch"), fpList = document.getElementById("fsPairList");
  let hl = 0, shown = [];
  const pickerOpen = () => !fpPop.classList.contains("hidden");
  function renderPicker() {
    const q = fpSearch.value.trim().toUpperCase(), cur = app.getSymbol();
    shown = [...app.getPairs().values()].filter((p) => !q || p.symbol.includes(q)).sort((a, b) => (b.qv || 0) - (a.qv || 0));
    hl = Math.min(hl, Math.max(0, shown.length - 1));
    fpList.innerHTML = shown.length ? shown.map((p, i) =>
      `<div class="fs-pair-row${p.symbol === cur ? " sel" : ""}${i === hl ? " hl" : ""}" data-s="${p.symbol}">` +
      `<span>${p.symbol.replace(/USDT$/, "")}<span class="muted">/USDT</span></span>` +
      `<span class="r">${app.fmtPrice(p.price)}</span><span class="r ${app.cls(p.change)}">${app.fmtPct(p.change)}</span></div>`).join("")
      : `<div class="empty">Tidak ada pair</div>`;
  }
  function openPicker() {
    if (!isOn()) return;
    fpPop.classList.remove("hidden");
    fpSearch.value = ""; hl = 0; renderPicker();
    fpSearch.focus();
  }
  const closePicker = () => { fpPop.classList.add("hidden"); if (document.activeElement === fpSearch) fpSearch.blur(); };
  function pick(sym) { closePicker(); if (sym && sym !== app.getSymbol()) app.open(sym); }
  function syncPicker() {
    fp.classList.toggle("hidden", !isOn());
    fpBtn.textContent = app.getSymbol() + " ▾";
    if (!isOn()) closePicker();
  }
  fpBtn.addEventListener("click", (e) => { e.stopPropagation(); pickerOpen() ? closePicker() : openPicker(); });
  fpSearch.addEventListener("input", () => { hl = 0; renderPicker(); });
  fpSearch.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      hl = Math.max(0, Math.min(shown.length - 1, hl + (e.key === "ArrowDown" ? 1 : -1)));
      renderPicker();
      const el = fpList.querySelector(".hl"); if (el) el.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") { e.preventDefault(); if (shown[hl]) pick(shown[hl].symbol); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePicker(); }
  });
  fpList.addEventListener("click", (e) => { const r = e.target.closest("[data-s]"); if (r) pick(r.dataset.s); });
  document.addEventListener("mousedown", (e) => { if (pickerOpen() && !fp.contains(e.target)) closePicker(); });
  B.on("context", syncPicker);
  setInterval(() => { if (pickerOpen()) renderPicker(); }, 2000); // harga & % ikut bergerak

  btn.addEventListener("click", toggle);
  document.addEventListener("fullscreenchange", update);
  document.addEventListener("keydown", (e) => {
    const tag = (document.activeElement || {}).tagName || "";
    if (/INPUT|SELECT|TEXTAREA/.test(tag) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "f" || e.key === "F") { e.preventDefault(); toggle(); }
    else if ((e.key === "p" || e.key === "P") && isOn()) { e.preventDefault(); openPicker(); }
    else if (e.key === "Escape" && panel.classList.contains("maximized")) { panel.classList.remove("maximized"); update(); }
  });

  update();
  B.fullscreen = { toggle, isOn };
})();
