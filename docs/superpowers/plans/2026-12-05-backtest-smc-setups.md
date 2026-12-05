# Setup SMC + Kombinasi Setup di Backtest — Implementation Plan

> For agentic workers: REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Menambah tiga setup baru ke tampilan Backtest, di samping OB, QM, dan Fib: **BOS/CHoCH retest**, **Liquidity sweep** (equal high/low), dan **Fair Value Gap**. Ketiganya bisa dinyalakan/dimatikan dan diatur dari fieldset "Setup", lalu muncul di filter, ringkasan, marker chart, dan tabel trade. Selain itu backtest bisa menguji **kombinasi (konfluensi)** dari setup mana pun yang aktif, misalnya OB+QM, QM+FVG, OB+QM+Fib, dan menampilkan hasil tiap kombinasi yang muncul.

**Architecture:** Deteksi tiga setup ditulis sebagai fungsi murni di file baru `js/bt-smc.js` (`B.btSmc`), dengan input yang sudah dihitung (bars, ATR, pivot, event struktur) supaya bisa dites di Node tanpa DOM. `buildSetups()` di `js/backtest.js` hanya memanggil fungsi itu dan meneruskan hasilnya ke `simulate()` yang sudah ada. Kombinasi dibentuk oleh fungsi murni `combineSetups` di `js/bt-combo.js` dari daftar setup tunggal yang sudah dideteksi, lalu disimulasikan dengan `simulate()` yang sama. Mesin simulasi, data arsip, dan aturan eksekusi tidak berubah.

**Tech Stack:** Vanilla JS, `node --test` (sebut nama file di Windows).

**Spec:** Permintaan user 2026-12-05 19:06 WIB, "Struktur dan likuiditas (SMC)": (1) BOS/CHoCH continuation, entry di retest setelah break of structure, memakai deteksi yang sudah ada; (2) Liquidity sweep, wick menembus equal high/low lalu close kembali ke dalam range; (3) FVG, entry saat harga kembali mengisi imbalance. Tambahan 19:12 WIB: kombinasi setup, contoh "Order block + quasimodo, dan semua kombinasi", juga diuji di backtest. Definisi teknis di bawah dipilih Claude dan boleh diubah sebelum eksekusi.

## Global Constraints

- Bentuk setup sama dengan yang dipakai `simulate()`: `{ setup, dir: 1|-1, avail, refI, note, entry, sl, tp?: number|null, inv?: number }`. `avail` = index candle pertama order limit boleh terisi.
- **Tanpa lookahead:** setiap setup hanya memakai candle dengan index lebih kecil dari `avail`. Pivot dianggap ada setelah `pivot.i + len` candle selesai.
- Kode setup (kolom "Setup", filter, ringkasan): `BOS`, `SWP`, `FVG`. Daftar lengkap disimpan sebagai satu konstanta `SETUPS = ["OB","QM","FIB","BOS","SWP","FVG"]` di `js/backtest.js` dan dipakai filter + ringkasan.
- SL buffer memakai `c.slAtr × ATR(14)` yang sama dengan setup lain; TP memakai Risk:Reward form.
- Default `bft_bt_cfg` baru (digabung otomatis oleh `loadCfg`):
  `bos: { on: false, pivot: 5, kinds: "all" }` ("all" | "bos" | "choch"),
  `swp: { on: false, pivot: 5, eqTol: 0.1 }`,
  `fvg: { on: false, minGap: 0.2, entry: "mid" }` ("mid" | "edge"),
  `combo: { mode: "single", minN: 2, window: 10, tol: 0.5 }` (mode: "single" | "combo" | "both").
  Default mati / "single" supaya hasil backtest lama tidak berubah sampai user menyalakannya.
- Label kombinasi = kode setup anggota diurutkan menurut `SETUPS`, digabung `+` (mis. `OB+QM`, `QM+FIB+FVG`). Label ini dipakai di kolom Setup, marker chart, filter, dan ringkasan.
- Teks UI Bahasa Indonesia.
- Script `js/bt-smc.js` dan `js/bt-combo.js` dimuat sebelum `js/backtest.js`.

## Definisi setup

**BOS/CHoCH retest (`BOS`)** — dari tiap event `B.structure.analyze(bars, pivot).events` (`{ i, dir, kind, swingI }`, sama dengan yang dipakai OB):
- Level yang ditembus `L = dir === 1 ? bars[swingI].high : bars[swingI].low`.
- Entry limit di `L` (retest level yang ditembus). SL di ujung leg: low terendah (long) / high tertinggi (short) di `bars[swingI..i]`, plus/minus buffer.
- `avail = max(i + 1, swingI + pivot + 1)`. `inv` = harga SL tanpa buffer (close melewati ujung leg = batal).
- Filter `kinds`: "bos" hanya `kind === "BOS"`, "choch" hanya `kind === "CHoCH"`. `note` = "Retest BOS" / "Retest CHoCH".

**Liquidity sweep (`SWP`)** — dari `TA.pivots(bars, pivot)` (mentah, tidak di-alternate):
- Equal high: dua pivot H berurutan (pivot H ke-k dan ke-k+1) dengan `|p1 − p2| ≤ eqTol × ATR[p2.i]`. Level `L = max(p1, p2)`. Equal low mirror dengan `min`.
- Pasangan aktif mulai candle `p2.i + pivot + 1`. Candle sweep `x` pertama setelah itu dengan `high > L` dan `close < L` → setup short. Bila sebelum itu ada candle `close > L`, pasangan gugur tanpa setup. Satu pasangan = maksimal satu setup.
- Entry limit di `close` candle sweep, `avail = x + 1`, SL = `high` candle sweep + buffer, `inv` = `high` candle sweep. Long mirror (`low < L`, `close > L`).
- `note` = "Sweep EQH" / "Sweep EQL".

**Fair Value Gap (`FVG`)** — tiga candle `a = i−2, b = i−1, c = i`:
- Bullish bila `bars[c].low > bars[a].high`: gap `[bars[a].high, bars[c].low]`. Bearish bila `bars[c].high < bars[a].low`: gap `[bars[c].high, bars[a].low]`.
- Lewati bila tinggi gap lebih kecil dari `minGap × ATR[c]`.
- Entry: "mid" = tengah gap (50%), "edge" = tepi gap yang lebih dekat ke harga (atas untuk bullish, bawah untuk bearish). SL = tepi jauh gap ∓ buffer. `inv` = tepi jauh gap. `avail = i + 1`, `refI = a`.
- `note` = "FVG bullish" / "FVG bearish".

**Kombinasi (`combineSetups`)** — dari semua setup tunggal yang sudah lolos filter arah:
- Dua setup **berkonfluensi** bila: jenis berbeda, `dir` sama, `|avail₁ − avail₂| ≤ window` candle, dan `|entry₁ − entry₂| ≤ tol × ATR[max(avail) − 1]`.
- Untuk tiap setup sebagai jangkar, ambil maksimal satu setup per jenis lain yang berkonfluensi dengan jangkar (pilih yang entry-nya paling dekat). Jangkar + anggota itu = satu kandidat kombinasi bila jumlah jenis ≥ `minN`.
- Pilih kandidat secara rakus: urutkan menurut jumlah anggota (terbanyak dulu), lalu sebaran entry (max − min, terkecil dulu), lalu `avail`. Terima kandidat hanya bila tidak satu pun anggotanya sudah dipakai kombinasi lain. Jadi tiap setup tunggal masuk paling banyak satu kombinasi, dan tiga setup yang saling berdekatan menghasilkan satu `OB+QM+FVG`, bukan juga `OB+QM`.
- Setup kombinasi: `setup` = label, `dir` sama, `avail` = max avail anggota, `entry` = rata-rata entry anggota, `sl` = SL anggota yang paling jauh dari entry (long: terendah, short: tertinggi), `inv` = `inv` anggota yang paling jauh (atau tidak ada bila tidak satu pun punya), `tp: null` (pakai Risk:Reward), `refI` = min `refI` anggota, `note` = gabungan note anggota dipisah " · ", `members` = label setup anggota.
- Tidak membuat semua 57 subset dari 6 setup: label hanya muncul bila kombinasi itu benar-benar terjadi di data. (Fungsi `combos()` di `js/backtest/stats.js` dari PR #1 memakai daftar kondisi tetap dan tidak dipakai di sini.)
- Harus berjalan cepat: urutkan setup by `avail` lalu pakai jendela geser, bukan membandingkan semua pasangan (target: 60rb candle BTCUSDT 1h dengan 6 setup aktif selesai di bawah 2 detik).
- Mode: "single" = hanya setup tunggal (perilaku sekarang), "combo" = hanya kombinasi, "both" = keduanya dijalankan bersama (satu harga bisa jadi trade tunggal dan trade kombinasi).
- "Semua kombinasi" = setiap label yang benar-benar muncul di data otomatis punya baris hasilnya sendiri; user memilih jenis yang ikut dengan mencentang setup di fieldset Setup.

## Review Focus

1. **Satu break struktur menghasilkan OB dan BOS sekaligus**: keduanya dihitung sebagai trade terpisah; bila "Maks. 1 posisi sekaligus" dicentang, yang terisi lebih dulu dipakai dan yang lain masuk hitungan "dilewati". Tidak ada error.
2. **Pivot equal high belum terkonfirmasi saat wick menembus**: tidak boleh jadi setup (cek `x > p2.i + pivot`).
3. **FVG atau sweep di candle terakhir data** (`avail >= bars.length`): dibuang oleh filter yang sudah ada di akhir `buildSetups`, tidak crash.
4. **Ketiga setup baru dimatikan (default)**: hasil backtest BTCUSDT 1h untuk rentang yang sama persis identik dengan sebelum perubahan (jumlah trade, total R).
5. **Setting tersimpan versi lama** (`bft_bt_cfg` tanpa key bos/swp/fvg/combo): form tetap tampil dengan default, tidak ada `undefined` di input.
6. **Mode kombinasi tanpa satu pun konfluensi** (mis. hanya satu setup dicentang, atau toleransi 0): status "0 kombinasi ditemukan", tabel kosong dengan pesan, tidak error.
7. **Label panjang** (`OB+QM+FIB+BOS+SWP+FVG`): kolom Setup tidak merusak layout tabel; teks dipotong dengan "…" dan label lengkap ada di tooltip.

---

## File Structure

- Create `js/bt-smc.js` — `B.btSmc.bosRetest`, `B.btSmc.sweeps`, `B.btSmc.fvgs` (pola IIFE + `module.exports` sama dengan `js/bt-util.js`).
- Create `tests/bt-smc.test.js`.
- Create `js/bt-combo.js` — `B.btCombo.combineSetups`.
- Create `tests/bt-combo.test.js`.
- Modify `index.html` — script tag untuk `js/bt-smc.js` dan `js/bt-combo.js` sebelum `js/backtest.js`; tombol filter BOS, Sweep, FVG, Kombinasi di `#btFilter`.
- Modify `js/backtest.js` — `DEF`, `renderForm`, `readForm`, `buildSetups`, `SETUPS` untuk ringkasan/filter, mode kombinasi, tabel hasil per kombinasi.
- Modify `css/style.css` — lebar kolom Setup, tabel hasil kombinasi.

---

### Task 1: Deteksi FVG, sweep, dan BOS retest (`js/bt-smc.js`) + tes

**Files:** Create `js/bt-smc.js`, `tests/bt-smc.test.js`

**Interfaces (Produces):**
- `fvgs(bars, atr, o: { minGap, entry: "mid"|"edge", slAtr }) => Setup[]`
- `sweeps(bars, atr, pivots, o: { pivot, eqTol, slAtr }) => Setup[]` — `Pivot = { i, type: "H"|"L", price }` (output `TA.pivots`).
- `bosRetest(bars, atr, events, o: { pivot, kinds: "all"|"bos"|"choch", slAtr }) => Setup[]` — `Ev = { i, dir, kind: "BOS"|"CHoCH", swingI }`.
- Buffer SL di semua fungsi = `(atr[avail - 1] || 0) * o.slAtr`, sama dengan setup lama.

- [ ] Step 1: Tulis tes gagal (`tests/bt-smc.test.js`). Helper: `const K = (o, h, l, c) => ({ time: 0, open: o, high: h, low: l, close: c })`, `const ATR1 = (n) => Array(n).fill(1)`.
```js
test("FVG bullish, entry tengah", () => {
  const bars = [K(9.5, 10, 9, 9.8), K(10, 13.5, 9.8, 13), K(13, 14, 11, 13.5)];
  const s = fvgs(bars, ATR1(3), { minGap: 0.2, entry: "mid", slAtr: 0.1 });
  assert.equal(s.length, 1);
  assert.deepEqual({ ...s[0], note: undefined }, { setup: "FVG", dir: 1, avail: 3, refI: 0, entry: 10.5, sl: 9.9, inv: 10, tp: null, note: undefined });
});
test("FVG bearish entry tepi; gap kecil dilewati", () => {
  const bars = [K(14, 14.5, 13, 13.2), K(13.2, 13.3, 10, 10.2), K(10.2, 12, 9.5, 10)];
  const s = fvgs(bars, ATR1(3), { minGap: 0.2, entry: "edge", slAtr: 0 });
  assert.equal(s[0].dir, -1); assert.equal(s[0].entry, 12); assert.equal(s[0].sl, 13);
  assert.equal(fvgs(bars, ATR1(3), { minGap: 1.5, entry: "edge", slAtr: 0 }).length, 0);
});
test("sweep EQH -> short di close candle sweep", () => {
  const bars = Array.from({ length: 14 }, () => K(99, 99.5, 98.5, 99));
  bars[12] = K(99.2, 101, 99, 99.5);
  const piv = [{ i: 2, type: "H", price: 100 }, { i: 8, type: "H", price: 100.05 }];
  const s = sweeps(bars, ATR1(14), piv, { pivot: 2, eqTol: 0.1, slAtr: 0.1 });
  assert.equal(s.length, 1);
  assert.equal(s[0].setup, "SWP"); assert.equal(s[0].dir, -1);
  assert.equal(s[0].avail, 13); assert.equal(s[0].entry, 99.5); assert.equal(s[0].sl, 101.1); assert.equal(s[0].inv, 101);
});
test("sweep gugur bila ada close di atas level dulu, dan tidak sebelum pivot terkonfirmasi", () => {
  const base = () => Array.from({ length: 14 }, () => K(99, 99.5, 98.5, 99));
  const piv = [{ i: 2, type: "H", price: 100 }, { i: 8, type: "H", price: 100.05 }];
  const b1 = base(); b1[11] = K(99, 100.6, 99, 100.5); b1[12] = K(99.2, 101, 99, 99.5);
  assert.equal(sweeps(b1, ATR1(14), piv, { pivot: 2, eqTol: 0.1, slAtr: 0 }).length, 0);
  const b2 = base(); b2[10] = K(99.2, 101, 99, 99.5);           // 10 = 8 + pivot -> belum terkonfirmasi
  assert.equal(sweeps(b2, ATR1(14), piv, { pivot: 2, eqTol: 0.1, slAtr: 0 }).length, 0);
  const far = [{ i: 2, type: "H", price: 100 }, { i: 8, type: "H", price: 100.5 }]; // beda lebih dari 0.1 ATR
  assert.equal(sweeps(base(), ATR1(14), far, { pivot: 2, eqTol: 0.1, slAtr: 0 }).length, 0);
});
test("BOS retest: entry di level yang ditembus, SL di ujung leg, filter jenis", () => {
  const bars = Array.from({ length: 25 }, () => K(45, 46, 44, 45));
  bars[10] = K(48, 50, 47, 49); bars[15] = K(42, 43, 40, 41); bars[20] = K(49, 52, 48, 51);
  const ev = [{ i: 20, dir: 1, kind: "BOS", swingI: 10 }];
  const s = bosRetest(bars, ATR1(25), ev, { pivot: 3, kinds: "all", slAtr: 0.1 });
  assert.deepEqual([s[0].setup, s[0].dir, s[0].avail, s[0].entry, s[0].sl, s[0].inv, s[0].note], ["BOS", 1, 21, 50, 39.9, 40, "Retest BOS"]);
  assert.equal(bosRetest(bars, ATR1(25), ev, { pivot: 3, kinds: "choch", slAtr: 0.1 }).length, 0);
  assert.equal(bosRetest(bars, ATR1(25), [{ i: 11, dir: 1, kind: "BOS", swingI: 10 }], { pivot: 3, kinds: "all", slAtr: 0 })[0].avail, 14);
});
```
- [ ] Step 2: `node --test tests/bt-smc.test.js` → FAIL (module tidak ada).
- [ ] Step 3: Implement `js/bt-smc.js` sesuai "Definisi setup" dan Interfaces.
- [ ] Step 4: `node --test tests/bt-smc.test.js` → 5 PASS; semua tes lain per nama file → PASS.
- [ ] Step 5: commit "feat(backtest): deteksi BOS retest, liquidity sweep, FVG + tes"

---

### Task 2: Pasang ke form, simulasi, filter, dan ringkasan

**Files:** Modify `index.html`, `js/backtest.js`

**Interfaces:** Consumes `B.btSmc.*` (Task 1), `B.structure.analyze`, `TA.pivots`, `TA.atr`. Produces `cfg.bos`, `cfg.swp`, `cfg.fvg`.

- [ ] Step 1: `index.html`: script tag `js/bt-smc.js` sebelum `js/backtest.js`; tambah tiga tombol di `#btFilter` dengan data-f "BOS", "SWP", "FVG" dan teks "BOS", "Sweep", "FVG".
- [ ] Step 2: `DEF` + `renderForm` + `readForm`: di fieldset "Setup", di bawah Fibonacci, tambah:
  - checkbox "BOS/CHoCH retest" → sub: "Panjang pivot" (2–20), "Jenis" (BOS & CHoCH / BOS saja / CHoCH saja).
  - checkbox "Liquidity sweep" → sub: "Panjang pivot" (2–20), "Toleransi equal (× ATR)" (0–1, step 0.05). Tooltip: "Dua swing high/low dianggap sama bila selisihnya ≤ nilai ini × ATR".
  - checkbox "Fair Value Gap" → sub: "Gap minimal (× ATR)" (0–3, step 0.05), "Entry" (Tengah gap (50%) / Tepi gap).
  Pesan validasi "Pilih minimal satu setup." juga menghitung tiga setup baru.
- [ ] Step 3: `buildSetups`: tambah tiga blok `if (c.bos.on)`, `if (c.swp.on)`, `if (c.fvg.on)` yang memanggil `B.btSmc.*` dengan `slAtr: c.slAtr`, sebelum filter avail/arah di akhir (filter itu tetap dipakai untuk semua setup).
- [ ] Step 4: Ganti daftar `["OB", "QM", "FIB"]` di ringkasan per setup dengan `SETUPS`.
- [ ] Step 5: Cek manual (arsip BTCUSDT 1h, 1 tahun):
  - Semua setup baru mati → jumlah trade & total R sama dengan sebelum perubahan (Review Focus #4).
  - Nyalakan satu per satu: masing-masing menghasilkan trade, filter BOS/Sweep/FVG menampilkan hanya setup itu, ringkasan menampilkan baris per setup, marker chart berlabel kode setup, klik baris menampilkan Entry/SL/TP masuk akal (sweep: SL di atas wick untuk short; FVG: entry di dalam gap).
  - Hapus `bft_bt_cfg` lama, reload → form normal (Review Focus #5).
  - Semua setup + "Maks. 1 posisi sekaligus" → tidak ada error, angka "dilewati" naik (Review Focus #1).
- [ ] Step 6: Semua tes per nama file → PASS.
- [ ] Step 7: commit "feat(backtest): setup BOS retest, sweep, FVG di form, filter, ringkasan"

---

### Task 3: Pembentuk kombinasi (`js/bt-combo.js`) + tes

**Files:** Create `js/bt-combo.js`, `tests/bt-combo.test.js`

**Interfaces:** Produces `B.btCombo.combineSetups(setups, atr, o: { window, tol, minN }, order: string[]) => Setup[]` — `order` = `SETUPS`, dipakai untuk urutan label. Setup hasil punya field tambahan `members: string[]`.

- [ ] Step 1: Tulis tes gagal (`tests/bt-combo.test.js`), helper `const S = (setup, dir, avail, entry, sl, extra = {}) => ({ setup, dir, avail, entry, sl, refI: avail - 3, note: setup, tp: null, ...extra })`, `ATR = Array(100).fill(1)`, `ORD = ["OB","QM","FIB","BOS","SWP","FVG"]`, `O = { window: 10, tol: 0.5, minN: 2 }`:
```js
test("OB + QM berkonfluensi", () => {
  const c = combineSetups([S("QM", 1, 14, 100.3, 98.5, { inv: 98.7 }), S("OB", 1, 10, 100, 99)], ATR, O, ORD);
  assert.equal(c.length, 1);
  assert.deepEqual([c[0].setup, c[0].dir, c[0].avail, c[0].sl, c[0].inv, c[0].refI], ["OB+QM", 1, 14, 98.5, 98.7, 7]);
  assert.ok(Math.abs(c[0].entry - 100.15) < 1e-9);
  assert.deepEqual(c[0].members, ["OB", "QM"]);
});
test("tidak berkonfluensi: arah beda, terlalu jauh waktunya, terlalu jauh harganya, jenis sama", () => {
  assert.equal(combineSetups([S("OB", 1, 10, 100, 99), S("QM", -1, 12, 100, 101)], ATR, O, ORD).length, 0);
  assert.equal(combineSetups([S("OB", 1, 10, 100, 99), S("QM", 1, 21, 100, 99)], ATR, O, ORD).length, 0);
  assert.equal(combineSetups([S("OB", 1, 10, 100, 99), S("QM", 1, 12, 100.6, 99)], ATR, O, ORD).length, 0);
  assert.equal(combineSetups([S("OB", 1, 10, 100, 99), S("OB", 1, 12, 100.1, 99)], ATR, O, ORD).length, 0);
});
test("tiga jenis jadi satu kombinasi, tanpa subset", () => {
  const c = combineSetups([S("FVG", -1, 12, 50.2, 51), S("OB", -1, 10, 50, 50.8), S("QM", -1, 11, 50.1, 51.5)], ATR, O, ORD);
  assert.deepEqual(c.map((x) => x.setup), ["OB+QM+FVG"]);
  assert.equal(c[0].sl, 51.5);
});
test("minN 3 membuang pasangan", () => {
  assert.equal(combineSetups([S("OB", 1, 10, 100, 99), S("QM", 1, 12, 100.1, 99)], ATR, { ...O, minN: 3 }, ORD).length, 0);
});
test("per jenis diambil entry terdekat", () => {
  const c = combineSetups([S("OB", 1, 10, 100, 99), S("QM", 1, 11, 100.4, 99), S("QM", 1, 12, 100.1, 98)], ATR, O, ORD);
  assert.equal(c.length, 1); assert.ok(Math.abs(c[0].entry - 100.05) < 1e-9);
});
```
- [ ] Step 2: `node --test tests/bt-combo.test.js` → FAIL.
- [ ] Step 3: Implement `js/bt-combo.js` sesuai "Kombinasi" di Definisi setup.
- [ ] Step 4: `node --test tests/bt-combo.test.js` → 5 PASS; semua tes lain per nama file → PASS.
- [ ] Step 5: commit "feat(backtest): pembentuk kombinasi setup (konfluensi) + tes"

---

### Task 4: Mode kombinasi di form, simulasi, dan hasil per kombinasi

**Files:** Modify `index.html`, `js/backtest.js`, `css/style.css`

**Interfaces:** Consumes `B.btCombo.combineSetups` (Task 3); `buildSetups`, `run`, `stats`, `render`, `renderTable`. Produces `cfg.combo`.

- [ ] Step 1: `index.html`: script tag `js/bt-combo.js` sebelum `js/backtest.js`; tombol filter data-f "COMBO" teks "Kombinasi" di `#btFilter` (menampilkan semua trade yang punya `members`).
- [ ] Step 2: Form: fieldset baru "Kombinasi" setelah "Setup": "Mode" (Tunggal saja / Kombinasi saja / Tunggal + kombinasi), "Minimal setup" (2–6), "Jendela waktu (candle)" (1–200, tooltip "Setup-setup harus muncul dalam rentang candle ini"), "Toleransi entry (× ATR)" (0–3, step 0.05, tooltip "Selisih harga entry maksimal antar setup"). Catatan kecil: "Kombinasi dibentuk dari setup yang dicentang di atas."
- [ ] Step 3: `run()`: setelah `buildSetups`, bila mode bukan "single" panggil `combineSetups(singles, atr, c.combo, SETUPS)`; daftar yang disimulasikan = singles (single), combos (combo), atau keduanya (both). `counts` menambah `combos: n`. Status selesai menyebut "N kombinasi ditemukan" (Review Focus #6).
- [ ] Step 4: Ringkasan: blok baru "Hasil per kombinasi" di bawah baris per setup, hanya saat ada trade kombinasi: tabel Kombinasi | Trade | Winrate | Total R | Rata-rata R, satu baris per label yang muncul, diurutkan Total R turun; klik baris = filter tabel trade ke label itu (filter bisa berupa label apa pun, bukan hanya kode tombol). Tombol filter yang aktif dilepas saat filter label dipakai.
- [ ] Step 5: Tabel trade & chart: kolom Setup dilebarkan ke 96px dengan text-overflow ellipsis + title label lengkap (Review Focus #7); marker chart memakai label kombinasi.
- [ ] Step 6: Cek manual (arsip BTCUSDT 1h, 1 tahun):
  - Mode "Tunggal saja" → hasil identik dengan sebelum Task 3–4.
  - Centang OB + QM saja, mode "Kombinasi saja" → hanya trade OB+QM; tabel "Hasil per kombinasi" satu baris.
  - Centang semua setup, mode "Tunggal + kombinasi" → muncul beberapa label kombinasi berbeda; klik baris kombinasi memfilter tabel; tombol "Kombinasi" menampilkan semua trade kombinasi; waktu hitung di bawah 2 detik setelah data tersimpan.
  - Toleransi 0 → "0 kombinasi ditemukan", tidak error (Review Focus #6).
  - Reload: setting kombinasi tetap.
- [ ] Step 7: Semua tes per nama file → PASS.
- [ ] Step 8: commit "feat(backtest): mode kombinasi setup & hasil per kombinasi"

---

## Di luar cakupan

- Menggambar zona FVG / garis equal high-low / level BOS di chart mode Trading (bisa jadi plan terpisah).
- Alert real-time untuk tiga setup ini.
- Kombinasi berurutan bersyarat (mis. "FVG hanya setelah sweep", "FVG hanya searah BOS terakhir"); kombinasi di plan ini berbasis kedekatan waktu dan harga.
- Optimasi otomatis parameter (mencari window/toleransi terbaik).
