# Bandingkan TOP 5 per strategi + Terapkan 5 sekaligus

**Goal:** Hasil backtest tampil terpisah per strategi (5 kartu), dan kelima strategi bisa diterapkan bersamaan ke Trading dengan visual chart yang tetap bersih.

**Masalah sekarang (dari screenshot user):** semua strategi menyala bersamaan → trade digabung jadi satu angka ($2.314, WR 30%), dan semua dihitung di timeframe form (4h). Padahal Donchian, ADX, dan MACD dirancang untuk 1d. Tombol Terapkan hanya untuk satu strategi.

## Global Constraints
- Tiap strategi selalu dihitung di timeframe-nya sendiri (DON/ADXT/MACD 1d, EMAX/ST 4h), kecuali user mengubahnya di mode lanjutan.
- Modal & risiko sama untuk tiap kartu (dari langkah Modal), disimulasikan terpisah per strategi.
- Sinyal saja, tanpa order otomatis. Push hanya setelah user bilang.

## Task 1: Mode "Bandingkan TOP 5" di Backtest
- Halaman Atur: tombol utama baru **▶ Bandingkan TOP 5** (pair, tanggal, modal sama). Tombol lama tetap untuk satu strategi / setup lanjutan.
- Jalan: unduh arsip 1d dan 4h sekali, lalu hitung 5 strategi masing-masing di timeframe-nya (`B.btInd.trades` + `B.btMoney.equityCurve`).
- Halaman Hasil: baris **5 kartu**, satu per strategi: nama + TF, modal akhir, %/tahun, winrate, max DD, kalah beruntun, garis modal kecil (sparkline), tombol **Detail** (buka hasil lengkap strategi itu, tampilan seperti sekarang) dan **Terapkan**. Kartu terbaik per metrik diberi tanda kecil. Di atasnya baris ringkas buy & hold sebagai pembanding.
- Tes: fungsi murni `compareTop(barsByItv, money, fee) => [{id, itv, final, cagr, wr, dd, streak, n, points}]` di `js/bt-strats.js`; 5 hasil, TF sesuai katalog, hasil sama dengan menjalankan tiap strategi sendiri.

## Task 2: Sinyal Trading untuk beberapa strategi
- `bft_live_strat` menjadi daftar (maks 5). Data lama (satu objek) otomatis jadi daftar berisi satu.
- Tombol **📈 Terapkan semua TOP 5** di kartu Atur & halaman Bandingkan; tombol Terapkan per kartu tetap ada (menambah/ganti satu).
- Candle tiap TF strategi diambil lewat `B.klines.fetch(sym, itv, 500)` untuk pair aktif (bukan hanya TF chart), dihitung ulang saat candle TF itu tutup. Jadi alert kelima strategi tetap jalan walau chart sedang 15m.
- Tes: `state` multi tetap sama dengan satu strategi; konversi data lama.

## Task 3: Visual chart yang simpel
- Satu **chip kecil** di pojok kiri bawah chart: `📈 5 strategi · 2 LONG · 1 SHORT · 2 netral`. Klik untuk membuka daftar ringkas (satu baris per strategi: nama·TF, arah, SL, ukuran posisi, ✕).
- Di chart hanya **satu strategi fokus** yang digambar: garis Entry & SL tipis + panah 10 sinyal terakhir. Default fokus = strategi pertama yang TF-nya sama dengan chart; klik baris di daftar untuk ganti fokus. Strategi lain cukup tampil di daftar (tidak menggambar apa-apa).
- Bila tak ada strategi yang TF-nya sama dengan chart: tidak ada garis/panah, chip tetap menunjukkan status.
- Tombol "Sembunyikan garis" di daftar untuk chart benar-benar bersih (alert tetap jalan).

## Review Focus
1. Pair baru tanpa 1d cukup (< 250 candle) → kartu/baris "Data belum cukup", strategi lain tetap jalan.
2. Rate limit Binance saat mengambil 2 TF tambahan → pakai `B.klines` (sudah menangani 429), coba lagi di candle berikutnya.
3. Ganti pair → semua strategi dihitung ulang untuk pair baru; alert dedupe per pair+TF+strategi.
4. Hapus satu strategi dari daftar tidak mematikan yang lain.
5. Kartu Detail lalu kembali → 5 kartu tetap ada tanpa hitung ulang.

## Di luar cakupan
Sinyal untuk banyak pair sekaligus (screener), order otomatis.
