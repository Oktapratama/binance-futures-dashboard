# Perbaikan Tampilan Backtest — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Membuat mode Backtest (yang sudah terpisah lewat switch "Trading | Backtest") lebih lega dan lebih enak dipakai: header ringkas, panel setup bisa diciutkan, tabel trade bisa diperbesar, diurutkan, dinavigasi pakai keyboard, dan diekspor ke CSV.

**Architecture:** Dashboard vanilla JS tanpa build step; tiap fitur adalah IIFE yang menempel ke `window.BFT`. Logika murni (urut trade, CSV) dipindah ke file baru `js/bt-util.js` supaya bisa dites dengan `node --test` lewat shim `window`. Sisanya (DOM, CSS) diubah di `js/backtest.js`, `index.html`, `css/style.css` dan dicek manual di browser.

**Tech Stack:** HTML/CSS/JS biasa, lightweight-charts 4.2.0 (CDN), Node 18+ hanya untuk tes (`node --test`), tanpa dependency npm.

**Spec:** Tidak ada dokumen spec. Sumber kebutuhan: permintaan user 2026-12-05 ("backtest jangan menuhin tampilan, dibuat tampilan sendiri tapi masih dalam dashboard") + pilihan "Tulis plan perbaikan tampilan". Tampilan terpisah sudah ada di kode (`main#btView`, `js/backtest.js`); plan ini hanya merapikan tampilan itu. Daftar perbaikan di bawah adalah pilihan Claude dari review kode, user boleh mencoret/menambah sebelum eksekusi.

## Global Constraints

- Semua teks UI berbahasa Indonesia, gaya sama dengan yang ada (mis. "Bersihkan", "Belum ada hasil.").
- Tidak menambah library/CDN baru; tidak ada bundler. Urutan `<script>` di `index.html`: `js/bt-util.js` dimuat tepat sebelum `js/backtest.js`.
- Semua state tampilan disimpan via `B.store` (prefix `bft_`); key baru: `bt_side_min` (boolean), `bt_list_h` (number, px), `bt_sort` (`{ key: string, dir: 1|-1 }`).
- Warna pakai variabel CSS yang ada (`--panel`, `--panel2`, `--line`, `--accent`, `--muted`, `--text`) dan kelas `up`/`down`.
- Mode Trading tidak boleh berubah perilakunya; semua perubahan hanya aktif saat `mode === "bt"`.
- Logika simulasi (`buildSetups`, `simulate`, `trade`, `run`, `stats`) tidak diubah.

## Review Focus

1. **Belum ada hasil backtest** (`last === null`): tombol Export, sort header, dan tombol ↑/↓ harus diam tanpa error di console.
2. **Filter aktif (OB/QM/Fib) lalu sort/navigasi/export**: semuanya bekerja pada `visibleTrades()` yang sudah difilter, bukan seluruh `last.trades`; nomor baris (#) tetap 1..n sesuai urutan tampil.
3. **Trade masih terbuka (`res === "OPEN"`, `xi === -1`)**: sort by "Keluar" menaruhnya di paling akhir (naik) / paling awal (turun); CSV menulis kolom keluar kosong, bukan error.
4. **Tinggi tabel tersimpan di luar batas** (mis. `bft_bt_list_h` = 5000 dari layar lain): saat load di-clamp ke 120..(tinggi jendela − 260) px.
5. **Pindah Trading → Backtest → Trading**: elemen header yang disembunyikan muncul lagi, dan shortcut keyboard Trading (F, P, A, Delete, Esc) tetap jalan di mode Trading.

---

## File Structure

- Create `js/bt-util.js` — fungsi murni untuk tabel trade: `sortTrades`, `tradesToCsv`. Menempel ke `window.BFT.btUtil`; juga `module.exports` bila ada (untuk tes).
- Create `tests/bt-util.test.js` — tes `node --test` untuk `bt-util.js`.
- Modify `index.html` — tandai stat header sebagai `trade-only`, tombol ciutkan panel, handle resize, tombol Export, atribut `data-sort` di header tabel trade, load `js/bt-util.js`.
- Modify `js/backtest.js` — wiring UI: ciut panel, resize, sort, keyboard, export.
- Modify `css/style.css` — gaya untuk panel ciut, handle resize, header sort.

---

### Task 1: Header ringkas di mode Backtest

**Files:**
- Modify: `index.html` (blok `<header class="topbar">`)

**Interfaces:**
- Consumes: `setMode()` di `js/backtest.js` sudah men-toggle kelas `bt-hide` pada semua `.trade-only` (dibaca sekali saat load lewat `document.querySelectorAll(".trade-only")`).
- Produces: tidak ada.

- [ ] **Step 1:** Tambah kelas `trade-only` ke `.sym-box` dan ke delapan `div.stat` (Harga, 24j %, Mark, Index, Funding, Open Interest, High 24j, Low 24j, Vol 24j). `.conn`, `#modeSw`, `#alertBtn` tetap tampil.
- [ ] **Step 2: Cek manual.** Buka `index.html`, klik **Backtest**: header hanya berisi brand, switch mode, status koneksi, 🔔. Klik **Trading**: semua stat dan pemilih pair muncul lagi dan harga tetap update live. Tidak ada error di console.
- [ ] **Step 3: Commit**
```bash
git add index.html
git commit -m "feat(backtest): sembunyikan stat live di header saat mode Backtest"
```

---

### Task 2: Util tabel trade (`sortTrades`, `tradesToCsv`) + tes

**Files:**
- Create: `js/bt-util.js`
- Create: `tests/bt-util.test.js`

**Interfaces:**
- Consumes: bentuk objek trade dari `trade()` di `js/backtest.js`: `{ setup: "OB"|"QM"|"FIB", dir: 1|-1, fi: number, fill, sl, tp, xi: number (−1 bila terbuka), exit, res: "TP"|"SL"|"OPEN", r: number, note: string }`, plus `bars[i].time` (detik unix).
- Produces:
  - `B.btUtil.sortTrades(list: Trade[], key: "no"|"setup"|"dir"|"entry"|"fill"|"sl"|"tp"|"exit"|"res"|"r", dir: 1|-1) => Trade[]` — array baru, input tidak dimutasi; stabil (seri → urutan `fi` naik). `"no"` dan `"entry"` = by `fi`; `"exit"` = by `xi` dengan `xi === -1` dianggap +∞; `"dir"` by angka `dir`; string dibanding `localeCompare`.
  - `B.btUtil.tradesToCsv(list: Trade[], bars: Bar[], fmtTime: (sec) => string) => string` — header tetap `No,Setup,Arah,Entry,Harga,SL,TP,Keluar,Hasil,R,Catatan`, pemisah `,`, baris dipisah `\r\n`, angka harga apa adanya (`String(n)`), R dengan 4 desimal, Arah `Long`/`Short`, Keluar kosong bila `xi === -1`, field yang mengandung `,` `"` atau baris baru di-quote dengan `"` digandakan.
  - Pola file: IIFE yang memakai `const B = (typeof window !== "undefined" ? (window.BFT = window.BFT || {}) : {})`, lalu `if (typeof module !== "undefined") module.exports = B.btUtil;`.

- [ ] **Step 1: Tulis tes yang gagal** di `tests/bt-util.test.js` (pakai `node:test` + `node:assert/strict`, `require("../js/bt-util.js")`):
```js
const T = (o) => ({ setup: "OB", dir: 1, fi: 0, fill: 100, sl: 95, tp: 110, xi: 5, exit: 110, res: "TP", r: 1.9, note: "", ...o });
test("sort by r turun, input tidak berubah", () => {
  const a = [T({ fi: 1, r: 1 }), T({ fi: 2, r: -1 }), T({ fi: 3, r: 2 })];
  assert.deepEqual(sortTrades(a, "r", -1).map((t) => t.r), [2, 1, -1]);
  assert.deepEqual(a.map((t) => t.fi), [1, 2, 3]);
});
test("exit: trade terbuka paling akhir saat naik", () => {
  const a = [T({ fi: 1, xi: -1, res: "OPEN" }), T({ fi: 2, xi: 9 })];
  assert.deepEqual(sortTrades(a, "exit", 1).map((t) => t.fi), [2, 1]);
  assert.deepEqual(sortTrades(a, "exit", -1).map((t) => t.fi), [1, 2]);
});
test("seri diurutkan stabil by fi", () => {
  const a = [T({ fi: 5, setup: "QM" }), T({ fi: 2, setup: "QM" })];
  assert.deepEqual(sortTrades(a, "setup", 1).map((t) => t.fi), [2, 5]);
});
test("csv header, open trade, quoting", () => {
  const bars = Array.from({ length: 10 }, (_, i) => ({ time: i * 60 }));
  const csv = tradesToCsv([T({ dir: -1, xi: -1, res: "OPEN", r: -0.5, note: 'zona "a", b' })], bars, (s) => "t" + s);
  const [h, row] = csv.split("\r\n");
  assert.equal(h, "No,Setup,Arah,Entry,Harga,SL,TP,Keluar,Hasil,R,Catatan");
  assert.equal(row, '1,OB,Short,t0,100,95,110,,OPEN,-0.5000,"zona ""a"", b"');
});
test("csv kosong hanya header", () => {
  assert.equal(tradesToCsv([], [], String), "No,Setup,Arah,Entry,Harga,SL,TP,Keluar,Hasil,R,Catatan");
});
```
- [ ] **Step 2:** Run `node --test tests/` → FAIL (`Cannot find module '../js/bt-util.js'`).
- [ ] **Step 3:** Implement `js/bt-util.js` sesuai Interfaces.
- [ ] **Step 4:** Run `node --test tests/` → semua 5 tes PASS.
- [ ] **Step 5:** Tambah `<script src="js/bt-util.js"></script>` tepat sebelum `js/backtest.js` di `index.html`; buka halaman, console bersih, `BFT.btUtil.sortTrades` ada.
- [ ] **Step 6: Commit**
```bash
git add js/bt-util.js tests/bt-util.test.js index.html
git commit -m "feat(backtest): util sort & export CSV untuk tabel trade + tes"
```

---

### Task 3: Panel setup bisa diciutkan

**Files:**
- Modify: `index.html` (`section.bt-side` → `.panel-head`), `js/backtest.js` (bagian mode switch / `init`), `css/style.css` (blok `tampilan Backtest`)

**Interfaces:**
- Consumes: `B.store`, pola yang sama dengan `js/layout.js` (tombol « / strip »).
- Produces: kelas `bt-side-min` pada `#btView`.

- [ ] **Step 1:** Di `.panel-head` panel Backtest tambah `<button id="btSideMin" class="tab-min" title="Sembunyikan panel setup">«</button>`; di akhir `section.bt-side` tambah `<button id="btSideStrip" class="left-strip" title="Tampilkan panel setup"><span>»</span><span class="v">SETUP</span></button>`.
- [ ] **Step 2:** Di `js/backtest.js` buat `setSideMin(min: boolean): void` → toggle `bt-side-min` di `#btView`, simpan `bt_side_min`. Pasang klik kedua tombol; terapkan nilai tersimpan saat `init()`.
- [ ] **Step 3:** CSS: `#btView.bt-side-min` mengubah `grid-template-columns` menjadi `28px minmax(0,1fr)`; dalam keadaan ciut, isi `.bt-side` selain `#btSideStrip` disembunyikan dan strip tampil (samakan tampilan dengan `.left-strip` yang sudah ada untuk panel Pair).
- [ ] **Step 4: Cek manual.** Klik «: panel setup jadi strip 28px, chart & tabel melebar, chart ikut resize (autoSize). Klik strip »: kembali. Reload: keadaan terakhir dipertahankan. Tombol ▶ Jalankan tetap bisa dipakai setelah dibuka lagi.
- [ ] **Step 5: Commit** — `git commit -am "feat(backtest): panel setup bisa diciutkan"`

---

### Task 4: Tinggi tabel trade bisa diubah (drag)

**Files:**
- Modify: `index.html` (antara `section.bt-chart` dan `section.bt-list`), `js/backtest.js`, `css/style.css`

**Interfaces:**
- Consumes: `B.store`.
- Produces: custom property `--bt-list-h` di `#btView`; `.bt-view` memakai `grid-template-rows: auto minmax(0,1fr) var(--bt-list-h, 230px)`.

- [ ] **Step 1:** Tambah `<div id="btResize" class="bt-resize" title="Geser untuk mengubah tinggi tabel"></div>` dengan `grid-area: resize`; ubah `grid-template-areas` menjadi `"side sum" "side chart" "side resize" "side list"` dan baris ke-3 setinggi 5px (`cursor: row-resize`, hover pakai `--accent`). Hapus `gap` vertikal di sekitar handle bila perlu supaya total tinggi tetap `calc(100vh - 58px - 22px)`.
- [ ] **Step 2:** Di `js/backtest.js` buat `setListH(px: number): void` → clamp ke `[120, window.innerHeight - 260]`, set `--bt-list-h`, simpan `bt_list_h`. Drag pakai `pointerdown` + `setPointerCapture` di handle, `pointermove` hitung tinggi = `view.getBoundingClientRect().bottom - e.clientY - 4`. Terapkan nilai tersimpan (di-clamp) saat `init()` dan clamp ulang di `window` `resize`. Double-click handle → reset 230.
- [ ] **Step 3: Cek manual.** Seret handle ke atas/bawah: tabel membesar/mengecil, chart dan kurva ekuitas ikut resize, tidak bisa lebih kecil dari 120px atau menutupi ringkasan. Reload: tinggi dipertahankan. Set `localStorage.bft_bt_list_h = "5000"` lalu reload: tinggi ter-clamp, layout tidak rusak (Review Focus #4). Double-click: kembali 230px.
- [ ] **Step 4: Commit** — `git commit -am "feat(backtest): tinggi tabel trade bisa diseret"`

---

### Task 5: Sort kolom, navigasi ↑/↓, dan Export CSV

**Files:**
- Modify: `index.html` (`section.bt-list`), `js/backtest.js` (`renderTable`, `focusTrade`, listener keydown mode Backtest, `init`), `css/style.css`

**Interfaces:**
- Consumes: `B.btUtil.sortTrades`, `B.btUtil.tradesToCsv` (Task 2); `visibleTrades()`, `focusTrade(k)`, `fmtDT`, `last` di `js/backtest.js`.
- Produces: tidak ada.

- [ ] **Step 1:** Di `.table-head.bt-row` beri `data-sort` per kolom, urut: `no, setup, dir, entry, fill, sl, tp, exit, res, r`. Di `.panel-head` `bt-list` tambah `<button id="btExport" class="btn" title="Unduh trade yang tampil sebagai CSV">⭳ CSV</button>` setelah `#btCount`.
- [ ] **Step 2:** State `sort = B.store.get("bt_sort", { key: "no", dir: 1 })`. Klik header: kolom sama → balik arah, kolom lain → arah 1; simpan `bt_sort`; `renderTable()`. Header aktif diberi kelas `sorted` + `▲`/`▼` (CSS `cursor:pointer`, warna `--accent`).
- [ ] **Step 3:** `renderTable()` memakai `B.btUtil.sortTrades(visibleTrades(), sort.key, sort.dir)`; kolom # tetap nomor urut tampil (1..n); `data-k` tetap index di `last.trades` supaya `focusTrade` tidak berubah. Pertahankan kelas `sel` pada trade yang sedang dipilih setelah re-render.
- [ ] **Step 4:** Di listener `keydown` capture yang sudah ada (mode Backtest, bukan di input): `ArrowDown`/`ArrowUp` pilih baris berikut/sebelumnya dalam urutan tampil (tanpa pilihan → baris pertama), panggil `focusTrade`, `scrollIntoView({ block: "nearest" })`, `preventDefault()`. Tidak melakukan apa-apa bila `last` null atau tabel kosong (Review Focus #1).
- [ ] **Step 5:** Klik `#btExport`: bila `last` null atau tidak ada trade tampil → `status("Belum ada trade untuk diekspor.")`. Selain itu buat Blob `text/csv;charset=utf-8` dengan BOM `﻿` (supaya Excel membaca UTF-8) dari `tradesToCsv(sortedVisible, last.bars, fmtDT)`, unduh via `<a download>` bernama `backtest_${sym}_${itv}_${from}_${to}.csv`, lalu `URL.revokeObjectURL`.
- [ ] **Step 6: Cek manual.** Jalankan backtest BTCUSDT 1h 30 hari. Klik header R dua kali: urutan turun lalu naik, panah berganti, reload mempertahankan sort. Filter "QM" lalu sort & ↑/↓: hanya trade QM, # = 1..n (Review Focus #2). ↑/↓ memindah baris terpilih dan chart ikut zoom ke trade itu. Export: file terbuka di Excel dengan kolom benar, trade terbuka kolom Keluar kosong (Review Focus #3). Sebelum menjalankan backtest: Export/↑/↓/klik header tanpa error di console. Pindah ke Trading: F, P, A, Esc berfungsi seperti biasa (Review Focus #5).
- [ ] **Step 7:** Run `node --test tests/` → PASS (regresi Task 2).
- [ ] **Step 8: Commit** — `git commit -am "feat(backtest): sort kolom, navigasi keyboard, export CSV"`

---

## Di luar cakupan (sengaja tidak dikerjakan)

- Menggambar kotak zona OB/QM atau garis fib untuk trade terpilih di chart.
- Menyimpan/membandingkan beberapa hasil run.
- Layout khusus layar sempit / HP.
Bisa dijadikan plan terpisah kalau dibutuhkan.
