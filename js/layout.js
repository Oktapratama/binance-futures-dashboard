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

  // Panel bawah (Riwayat Alert / Whale / Likuidasi / Backtest): ▾ minimize, ▴ buka lagi.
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

  B.layout = { setLeftMin: set, setBottomMin: setBottom, isBottomMin };
})();
