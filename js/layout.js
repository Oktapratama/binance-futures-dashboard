/* Panel kiri (Pair / Screener Bias) bisa di-minimize supaya chart lebih lebar.
   Tombol « di baris tab untuk menyembunyikan, tombol » di strip sempit untuk membuka lagi. Status disimpan (bft_left_min). */
(() => {
  "use strict";
  const B = window.BFT;
  const grid = document.querySelector("main.grid");
  const panel = document.querySelector(".panel.pairs");

  const minBtn = document.createElement("button");
  minBtn.className = "tab-min";
  minBtn.title = "Sembunyikan panel Pair / Screener";
  minBtn.textContent = "«";
  panel.querySelector(".tabs").appendChild(minBtn);

  const strip = document.createElement("button");
  strip.className = "left-strip";
  strip.title = "Tampilkan panel Pair / Screener";
  strip.innerHTML = "<span>»</span><span class=\"v\">PAIR · SCREENER</span>";
  panel.appendChild(strip);

  function set(min) {
    grid.classList.toggle("left-min", min);
    B.store.set("left_min", min);
    if (B.overlay) B.overlay.invalidate();
  }
  minBtn.addEventListener("click", () => set(true));
  strip.addEventListener("click", () => set(false));
  set(B.store.get("left_min", false) === true);

  // Panel bawah (Riwayat Alert / Whale / Likuidasi): ▾ minimize, ▴ buka lagi.
  // Saat diminimize hanya baris tab yang tersisa; klik tab mana pun juga membukanya (lihat showBottomTab di alerts.js).
  const bottomBtn = document.createElement("button");
  bottomBtn.className = "tab-min bottom-min-btn";
  document.querySelector(".liq .panel-head").appendChild(bottomBtn);
  const isBottomMin = () => grid.classList.contains("bottom-min");
  function setBottom(min) {
    grid.classList.toggle("bottom-min", min);
    bottomBtn.textContent = min ? "▴" : "▾";
    bottomBtn.title = min ? "Tampilkan panel bawah" : "Minimize panel bawah";
    B.store.set("bottom_min", min);
    if (B.overlay) B.overlay.invalidate();
    B.emit("bottom-min", min);
  }
  bottomBtn.addEventListener("click", () => setBottom(!isBottomMin()));
  setBottom(B.store.get("bottom_min", false) === true);

  // Tinggi panel bawah bisa diatur: tarik garis di tepi atas panel (klik dua kali = ukuran awal). Disimpan di bft_bottom_h.
  const liq = document.querySelector(".liq"), DEF_H = 240, MIN_H = 110;
  const grip = document.createElement("div");
  grip.className = "bottom-grip";
  grip.title = "Tarik ke atas / bawah untuk mengubah tinggi panel · klik dua kali untuk ukuran awal";
  liq.appendChild(grip);
  const maxH = () => Math.max(MIN_H, grid.clientHeight - 160);
  function setH(h, save) {
    h = Math.round(Math.min(Math.max(h, MIN_H), maxH()));
    grid.style.setProperty("--bottom-h", h + "px");
    if (save) B.store.set("bottom_h", h);
    if (B.overlay) B.overlay.invalidate();
    return h;
  }
  grip.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    if (isBottomMin()) setBottom(false);
    grip.setPointerCapture(e.pointerId);
    document.body.classList.add("resizing-v");
    const bottom = liq.getBoundingClientRect().bottom;
    const move = (ev) => setH(bottom - ev.clientY, false);
    const up = (ev) => {
      setH(bottom - ev.clientY, true);
      document.body.classList.remove("resizing-v");
      grip.removeEventListener("pointermove", move); grip.removeEventListener("pointerup", up); grip.removeEventListener("pointercancel", up);
    };
    grip.addEventListener("pointermove", move); grip.addEventListener("pointerup", up); grip.addEventListener("pointercancel", up);
  });
  grip.addEventListener("dblclick", () => setH(DEF_H, true));
  const savedH = Number(B.store.get("bottom_h", DEF_H)) || DEF_H;
  setH(savedH, false);
  window.addEventListener("resize", () => setH(Number(B.store.get("bottom_h", DEF_H)) || DEF_H, false));

  B.layout = { setLeftMin: set, setBottomMin: setBottom, isBottomMin, setBottomHeight: (h) => setH(h, true) };
})();
