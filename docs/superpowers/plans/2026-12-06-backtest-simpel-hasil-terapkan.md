# Backtest Sederhana, Halaman Hasil, dan "Terapkan ke Trading" — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tampilan Backtest jadi dua halaman yang mudah: **Atur** (pilih satu dari TOP 5 strategi dengan kartu, lalu Jalankan) dan **Hasil** (halaman lebar khusus visual hasil). Setiap strategi TOP 5 punya tombol **Terapkan ke Trading** yang menampilkan sinyal strategi itu langsung di chart Trading.

**Architecture:** Mode header tetap `Trading | Backtest`. Di dalam Backtest ada dua sub-halaman (`#btPageSet`, `#btPageRes`) yang bergantian tampil di area penuh. Form lama tetap ada di balik tombol "Mode lanjutan". Katalog strategi (`js/bt-strats.js`) dipakai oleh kartu Backtest dan fitur Trading. Fitur Trading baru `js/live-signal.js` memakai mesin yang sama (`B.btInd.positions`) pada candle chart Trading, jadi sinyal di Trading = sinyal di backtest.

**Tech Stack:** vanilla JS, lightweight-charts 4.2.0, SVG sederhana untuk grafik batang, `node --test`.

**Spec:** Permintaan user 6 Des 2026 22:12 WIB: (1) tampilan backtest masih membingungkan, buat lebih simpel; (2) tombol untuk menerapkan hasil backtest TOP 5 indikator langsung ke dashboard Trading; (3) hasil backtest di halaman terpisah supaya visualnya lega. Dasar: Bagian B (commit 59118da..0782a1f) dan TOP 5 dari riset Bagian A.

## Global Constraints

- Bahasa UI Indonesia. Tidak ada eksekusi order otomatis; "Terapkan" hanya menampilkan sinyal, SL, ukuran posisi, dan alert.
- TOP 5 (urutan kartu): Donchian 55/20 **1d**, EMA cross 20/50 **4h**, Supertrend 10/4 **4h**, ADX 14/25 **1d**, MACD + EMA200 **1d**; SL 2×ATR(14) semua.
- Angka riset di kartu (gabungan 4 koin, $1.000, risiko 1%, 2020–Nov 2026) diambil dari `analisa/riset/laporan/ringkasan.csv`: Donchian $1.961 / WR 42% / beruntun 7 / DD 4%; EMA $2.978 / 26% / 14 / 9%; Supertrend $2.875 / 28% / 12 / 8%; ADX $1.605 / 37% / 10 / 4%; MACD $1.361 / 37% / 8 / 2%.
- Data Backtest tetap hanya dari arsip data.binance.vision; Trading tetap API/WS.
- Pengaturan lama (`bft_bt_cfg`) tetap terbaca; strategi aktif Trading disimpan di `bft_live_strat`.

## Review Focus

1. **Timeframe chart ≠ timeframe strategi** (mis. Donchian 1d tapi chart 15m): badge harus bilang begitu dan menawarkan "Pindah ke 1d", bukan diam-diam menghitung di 15m.
2. **Candle Trading terlalu sedikit** untuk indikator panjang (EMA200, Donchian 55): bila < 250 candle, badge "Data belum cukup" dan tidak ada sinyal palsu.
3. **Reload / ganti pair:** strategi aktif tetap aktif setelah reload dan dihitung ulang untuk pair baru; alert yang sama tidak berbunyi dua kali (simpan waktu candle terakhir yang sudah di-alert per pair).
4. **Marker whale & marker sinyal** tidak saling menghapus (sekarang `whale.js` memanggil `setMarkers` sendiri).
5. **Hasil kosong / tanpa trade:** halaman Hasil menampilkan pesan jelas, bukan grafik rusak.

---

### Task 1: Katalog strategi (`js/bt-strats.js`) + tes

**Files:** Create `js/bt-strats.js`, `tests/bt-strats.test.js`

**Interfaces (Produces):** `B.btStrats.TOP = [{ id: "DON", key: "DON", name: "Donchian breakout 55/20", itv: "1d", params: {n:55,x:20,sl:2}, riset: { final: 1961, wr: 42, streak: 7, dd: 4 }, why: "kalah beruntun paling kecil" }, ...]` (5 entri, nilai dari Global Constraints); `B.btStrats.toCfg(strat, baseCfg) => cfg` (semua setup zona & indikator lain dimatikan, `ind[key] = {on:true, ...params}`, `itv = strat.itv`); `B.btStrats.label(key, params) => "Donchian 55/20"`.

- [ ] Step 1: Tes: 5 entri dengan urutan & itv di atas; `toCfg` mematikan OB/QM/FIB/BOS/SWP/FVG dan indikator lain, menyalakan satu; `baseCfg` tidak berubah; `label("EMAX",{f:9,s:21})` → `"EMA cross 9/21"`.
- [ ] Step 2–4: FAIL → implementasi → PASS. Commit "feat(backtest): katalog TOP 5 strategi + tes".

### Task 2: Halaman "Atur" sederhana

**Files:** Modify `index.html`, `js/backtest.js`, `css/style.css`

- [ ] Step 1: Bar atas Backtest: tab `1 · Atur` | `2 · Hasil` (Hasil nonaktif sampai ada hasil). Area di bawahnya selebar layar.
- [ ] Step 2: Halaman Atur, tiga langkah bertingkat:
  1. **Pilih strategi:** 5 kartu TOP (nama, timeframe, angka riset: "$1.000 → $1.961 · WR 42% · kalah beruntun maks 7 · DD 4%", satu kalimat "kenapa"), tombol **Pilih** dan **Terapkan ke Trading** di tiap kartu. Kartu ke-6 "Setup saya (OB/QM/Fib/SMC)" membuka form lama.
  2. **Pair & periode:** pemilih pair yang ada, timeframe (terisi otomatis dari kartu, bisa diubah), chip periode `1 tahun | 3 tahun | Sejak 2020` (+ tanggal manual di "lanjutan").
  3. **Modal:** modal awal ($), risiko per trade (%). Leverage, biaya, data arsip (unduh/impor) pindah ke "Mode lanjutan".
  Tombol besar **▶ Jalankan backtest** → setelah selesai otomatis pindah ke halaman Hasil.
- [ ] Step 3: Link "Mode lanjutan" menampilkan form lengkap yang sekarang (setup zona, kombinasi, parameter indikator, eksekusi, data arsip) tanpa perubahan perilaku. Pilihan disimpan di `bft_bt_adv`.
- [ ] Step 4: Cek manual: pilih kartu EMA cross → timeframe jadi 4h, jalankan BTCUSDT "Sejak 2020" → pindah ke Hasil, 259 trade, growth ≈ +146,6%.
- [ ] Step 5: Commit "feat(backtest): halaman Atur sederhana dengan kartu TOP 5".

### Task 3: Halaman "Hasil" yang lega

**Files:** Modify `js/backtest.js`, `js/bt-money.js` (+ `buyHold`), `tests/bt-money.test.js`, `index.html`, `css/style.css`

**Interfaces:** `B.btMoney.buyHold(bars, capital, fee) => { points, final, growthPct, maxDDPct }` (beli di open candle pertama, tanpa leverage).

- [ ] Step 1: Tes `buyHold`: open 100 → close terakhir 150, modal 1000, fee 0,04% → final ≈ 1499,4; DD dari puncak 200 ke 100 = 50%.
- [ ] Step 2: Judul hasil: "BTCUSDT · 4h · EMA cross 20/50 · 01/01/2020 – 30/11/2026" + tombol `← Ubah pengaturan`, `⚙ Optimasi`, `Terapkan ke Trading` (aktif bila hasil berasal dari satu strategi indikator).
- [ ] Step 3: Baris kartu besar: **Modal akhir** (+growth %), **Winrate**, **Max drawdown %**, **Kalah beruntun maks**; di bawahnya baris kecil: jumlah trade, profit factor, rata-rata R, CAGR.
- [ ] Step 4: **Grafik modal** besar (tinggi ≥ 320px): garis strategi vs garis putus-putus buy & hold, sumbu $.
- [ ] Step 5: **Per tahun:** dua grafik batang SVG berdampingan, "Return per tahun" (hijau/merah, label nilai di atas batang) dan "Winrate per tahun" (garis 50% sebagai acuan); tabel per tahun di bawahnya.
- [ ] Step 6: Bagian yang bisa dilipat: "Chart harga & trade" (chart candle + marker, tertutup bawaan) dan "Daftar trade" (tabel lama, tertutup bawaan). Panel Optimasi muncul di atas halaman Hasil.
- [ ] Step 7: Tanpa trade: satu pesan "Tidak ada trade dengan pengaturan ini" + tombol Ubah pengaturan (Review Focus #5).
- [ ] Step 8: Commit "feat(backtest): halaman Hasil dengan grafik modal & per tahun".

### Task 4: Pengelola marker bersama (`js/markers.js`) + tes

**Files:** Create `js/markers.js`, `tests/markers.test.js`; Modify `js/whale.js`, `index.html`

**Interfaces:** `B.markers.set(owner: string, list: Marker[])` dan `B.markers.clear(owner)`; menggabung semua owner, mengurutkan menurut `time`, lalu satu kali `app.candles.setMarkers`. Fungsi murni `merge(map) => Marker[]` diekspor untuk tes.

- [ ] Step 1: Tes `merge`: dua owner digabung urut waktu; `clear` satu owner tidak menghapus owner lain.
- [ ] Step 2–4: FAIL → implementasi → `whale.js` memakai `B.markers.set("whale", …)` → PASS. Commit "refactor(chart): marker bersama untuk whale & sinyal".

### Task 5: Sinyal strategi di Trading (`js/live-signal.js`) + tes

**Files:** Create `js/live-signal.js`, `tests/live-signal.test.js`; Modify `index.html`, `css/style.css`, `js/backtest.js` (tombol Terapkan)

**Interfaces:**
- `B.liveSignal.state(bars, key, params) => { status: "ok"|"few", pos: { dir, entryTime, entry, sl } | null, last: Position[] }` (fungsi murni; candle terakhir yang belum tutup tidak dipakai; `few` bila < 250 candle).
- `B.liveSignal.apply({ key, params, itv })` menyimpan ke `bft_live_strat`, pindah ke mode Trading, dan mengganti timeframe chart ke `itv`. `B.liveSignal.off()`.

- [ ] Step 1: Tes `state`: posisi terbuka sama dengan trade OPEN dari `B.btInd.positions` pada bars tanpa candle terakhir; < 250 candle → `few`; candle terakhir yang berubah tidak mengubah hasil.
- [ ] Step 2–4: FAIL → implementasi → PASS.
- [ ] Step 5: Tampilan Trading saat strategi aktif: badge di pojok chart "📈 EMA cross 20/50 · 4h — LONG sejak 03/12 14:00 · SL 91.200 · posisi $X (risiko 1% dari modal $1.000)" + tombol ✕ Matikan. Garis harga Entry & SL untuk posisi terbuka; marker entry/exit 20 sinyal terakhir lewat `B.markers.set("signal", …)`.
- [ ] Step 6: Timeframe chart berbeda → badge "Strategi ini untuk 4h, chart sedang 15m" + tombol "Pindah ke 4h" (Review Focus #1). Data kurang → "Data belum cukup (butuh ≥ 250 candle)" (Review Focus #2).
- [ ] Step 7: Saat candle tertutup memunculkan entry/exit baru → `B.alerts.fire({ kind, title: "Sinyal EMA cross 4h", body: "BTCUSDT LONG di 93.100, SL 91.200", sym, tf })`; waktu candle yang sudah di-alert disimpan per pair di `bft_live_alerted` (Review Focus #3).
- [ ] Step 8: Tombol **Terapkan ke Trading** di kartu Atur dan halaman Hasil memanggil `apply` dengan parameter yang sedang dipakai (termasuk hasil "Pakai" dari Optimasi).
- [ ] Step 9: Cek manual: Terapkan Donchian di BTCUSDT → mode Trading, chart 1d, badge & garis SL tampil, reload tetap aktif, ganti pair ETHUSDT → dihitung ulang, whale marker tetap muncul bila diaktifkan.
- [ ] Step 10: Commit "feat(trading): terapkan strategi backtest sebagai sinyal di chart".

---

## Urutan

Task 1 → 2 → 3 (Backtest), lalu 4 → 5 (Trading). Semua tes dijalankan per nama file. Push hanya setelah user bilang.

## Di luar cakupan

Order otomatis / bot, sinyal untuk banyak pair sekaligus di screener (bisa jadi plan berikutnya), mengubah mesin backtest.
