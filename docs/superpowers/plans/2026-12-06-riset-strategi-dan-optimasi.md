# Riset Strategi + Laporan Visual + Optimasi di Dashboard — Implementation Plan

> For agentic workers: REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** (A) Claude bertindak sebagai agen riset: mem-backtest indikator/strategi klasik di luar setup user, ditambah setup user (OB, QM, Fib, BOS, Sweep, FVG, preset BOS 4h / FVG 4h), pada data arsip 2020–2026, lalu menyajikan laporan visual: winrate & return per tahun, kurva modal $1.000 → hasil akhir (growth %), drawdown, kalah beruntun. (B) Dashboard Backtest mendapat tiga fitur yang membuat analisis yang sama bisa diulang sendiri: **ringkasan per tahun**, **simulasi modal ($ & risiko %)**, dan **optimasi otomatis** dengan pemisahan periode pilih / periode uji.

**Architecture:**
- Bagian A berjalan di sandbox Claude (Node), memakai harness yang membungkus mesin backtest dashboard (`js/backtest.js` zoneQM..stats, `bt-smc.js`, `bt-combo.js`, `core.js`, `structure.js`) yang sudah dipakai riset 6 Des. Strategi indikator baru ditulis sebagai fungsi `signals(bars) => Signal[]` di `analisa/riset/strategies.js`, dieksekusi oleh simulator portofolio `analisa/riset/portfolio.js` (sizing berbasis risiko, fee, slippage, compounding). Hasil → `analisa/riset/hasil.json` → Artifact laporan interaktif.
- Bagian B di repo dashboard: `js/bt-money.js` (simulasi modal + statistik per tahun, fungsi murni), `js/bt-opt.js` (grid + split periode, fungsi murni, berjalan bertahap supaya UI tidak beku), dan panel baru di tampilan Backtest.

**Tech Stack:** Node 22 + `node --test` (riset dan tes), vanilla JS di dashboard, Artifact HTML untuk laporan (chart SVG/Canvas tanpa CDN berat).

**Spec:** Permintaan user 6 Des 2026 21:20 WIB: (1) optimasi otomatis parameter di dashboard juga direalisasikan; (2) Claude mem-backtest seluruh indikator yang menurut Claude layak, selain indikator user; (3) gambaran visual jelas: WR per tahun (2020, 2021, …), naik/turun, grafik; (4) simulasi modal $1.000 dan growth akhir dalam %. Urutan: plan `2026-12-06-backtest-trend-filter-presets.md` dikerjakan lebih dulu atau bersamaan; Bagian B dibangun di atasnya.

## Global Constraints

- **Data:** arsip data.binance.vision USDⓈ-M Futures, BTCUSDT, ETHUSDT, SOLUSDT (mulai 2020-09), BNBUSDT; 1h, 4h, 1d; 2020-01 s/d bulan terakhir yang lengkap (Nov 2026).
- **Eksekusi strategi indikator:** sinyal dihitung di close candle `i`, entry di **open candle `i+1`**. Fee 0,04% per sisi + slippage 0,02% per sisi. Tanpa lookahead (semua indikator hanya memakai data ≤ `i`).
- **Eksekusi setup user:** mesin dashboard apa adanya (order limit, aturan SL-dulu di candle yang sama), supaya angka sama dengan yang user lihat di dashboard.
- **Simulasi modal:** modal awal **$1.000** per pair-strategi; risiko **1% dari ekuitas** per trade (compounding); ukuran posisi = risiko ÷ jarak SL; notional dibatasi **maks 5× ekuitas** (leverage cap); satu posisi per pair-strategi. Varian tambahan: risiko 2%. Portofolio 4 pair = $250 per pair, dijumlahkan.
- **Metrik wajib per tahun kalender & total:** jumlah trade, winrate, return %, max drawdown %, kalah beruntun maks, profit factor, rata-rata R. Total: ekuitas akhir $, growth %, CAGR %.
- **Anti-overfitting:** tabel utama memakai parameter **standar buku** (tidak dioptimasi). Optimasi hanya di periode pilih **2020–2023**, dicek di periode uji **2024–2026**; keduanya ditampilkan berdampingan.
- Laporan berbahasa Indonesia, dengan catatan "hasil masa lalu tidak menjamin hasil ke depan, bukan saran finansial".

## Daftar strategi indikator (Bagian A)

| Kode | Strategi | Masuk | Keluar | Parameter standar |
|---|---|---|---|---|
| EMAX | EMA cross | EMA20 memotong EMA50 | silang berlawanan, SL awal 2×ATR14 | 20/50 |
| DON | Donchian breakout (Turtle) | close > high 20 candle (short: < low 20) | close menembus channel 10 berlawanan; SL 2×ATR | 20/10 |
| ST | Supertrend | Supertrend berubah arah | Supertrend berbalik | ATR 10, faktor 3 |
| RSI2 | RSI(2) mean reversion + filter EMA200 | long: close > EMA200 & RSI2 < 10 (short mirror > 90) | close > SMA5 (short <), SL 2×ATR, maks 10 candle | 2 / 10 / 90 |
| BB | Bollinger mean reversion | close di luar band 20/2 lalu close kembali ke dalam | sentuh band tengah; SL 1,5×ATR | 20 / 2 |
| MACD | MACD + filter EMA200 | MACD memotong signal searah EMA200 | silang berlawanan; SL 2×ATR | 12/26/9 |
| ADXT | Tren ADX | +DI > −DI & ADX > 25 (short mirror) | ADX < 20 atau DI bersilang; SL 2×ATR | 14 / 25 |
| BH | Buy & hold (pembanding) | beli di candle pertama | tahan sampai akhir, tanpa leverage | – |

Setup user yang ikut: OB, QM, FIB, BOS, SWP, FVG (setting bawaan), preset **BOS 4h – stabil**, preset **FVG 4h – winrate**, dan kombinasi OB+QM.

## Review Focus

1. **Lookahead di indikator** (mis. Donchian memakai high candle `i` sendiri, Supertrend memakai close `i+1`): tes sintetis wajib membuktikan sinyal di `i` tidak berubah bila candle `> i` diubah.
2. **Gap besar / harga melewati SL di open** (crash 12 Mar 2020, Mei 2021, Nov 2022 FTX): keluar di open, bukan di harga SL; kerugian bisa > 1R dan harus terlihat.
3. **Ekuitas mendekati nol / leverage cap tercapai**: ukuran posisi tidak boleh negatif atau tak hingga; trade dilewati bila ukuran < $1 notional dan dicatat.
4. **Tahun dengan 0 trade** atau pair yang belum listing (SOL sebelum Sep 2020): tahun ditampilkan "–", bukan WR 0% atau NaN di grafik.
5. **Dashboard optimasi dengan grid besar** (mis. 6 parameter × 5 nilai): jumlah kombinasi diperkirakan dan dibatasi (maks 2.000) sebelum jalan; UI tetap responsif dan bisa dibatalkan.

---

## Bagian A — Riset & laporan visual (di sandbox Claude)

### Task A1: Indikator & sinyal strategi + tes anti-lookahead

**Files:** Create `analisa/riset/indicators.js`, `analisa/riset/strategies.js`, `analisa/riset/test/strategies.test.js`

**Interfaces (Produces):**
- `indicators.js`: `ema(v, n)`, `sma(v, n)`, `atr(bars, n)`, `rsi(v, n)`, `bollinger(v, n, k) => {mid, up, lo}`, `macd(v, f, s, sig) => {macd, signal}`, `supertrend(bars, n, f) => {dir: (1|-1)[], line}`, `donchian(bars, n) => {hi, lo}` (memakai candle `i−n..i−1`, **tanpa** candle `i`), `adx(bars, n) => {adx, pdi, mdi}`.
- `strategies.js`: `STRATEGIES: { [kode]: { tf: string[], signals(bars) => Array<{ i, dir, sl, exitRule }> } }` untuk EMAX, DON, ST, RSI2, BB, MACD, ADXT, BH, sesuai tabel.

- [ ] Step 1: Tes gagal: (a) untuk tiap strategi, buat 300 bar acak (seed tetap), ambil sinyal; ubah semua bar setelah index 200; sinyal dengan `i ≤ 199` harus identik (Review Focus #1); (b) nilai referensi: `rsi([44.34,44.09,44.15,43.61,44.33,44.83,45.10,45.42,45.84,46.08,45.89,46.03,45.61,46.28,46.28], 14)` terakhir ≈ 70,46 (contoh Wilder klasik, toleransi 0,5); `donchian` di index `i` tidak memakai bar `i`.
- [ ] Step 2: Jalankan → FAIL. Step 3: implementasi. Step 4: Jalankan → PASS.

### Task A2: Simulator portofolio (modal $1.000, risiko %, fee, slippage)

**Files:** Create `analisa/riset/portfolio.js`, `analisa/riset/test/portfolio.test.js`

**Interfaces:** `simulate(bars, signals, opt: { capital: 1000, riskPct: 1, maxLev: 5, fee: 0.0004, slip: 0.0002 }) => { trades: Trade[], equity: Array<{time, value}>, yearly: YearStat[], total: TotalStat }`. `Trade = { entryTime, exitTime, dir, entry, exit, sl, r, pnl, equityAfter }`. `YearStat = { year, n, wr, retPct, ddPct, maxStreak, pf, avgR }`. Juga `fromDashboardTrades(bars, dashTrades, opt)` untuk mengubah trade mesin dashboard (yang sudah punya fill/sl/exit) ke kurva modal yang sama.

- [ ] Step 1: Tes gagal: satu trade long entry 100, SL 98, exit 104, modal 1000, risiko 1% → ukuran 5 unit, pnl = +20 − fee (0,04% × notional masuk+keluar = 0,408) − slippage (0,02% × 1.020 = 0,204), ekuitas ≈ 1019,39; gap melewati SL (open 95) → keluar 95, rugi ≈ −2,5R (Review Focus #2); leverage cap (SL 0,1% dari harga) → notional ≤ 5.000; tahun tanpa trade → `n: 0, wr: null` (Review Focus #4).
- [ ] Step 2–4: FAIL → implementasi → PASS.

### Task A3: Jalankan semua strategi & kumpulkan hasil

**Files:** Create `analisa/riset/run-all.js`; Output `analisa/riset/hasil.json`

- [ ] Step 1: Untuk tiap strategi × pair × TF yang relevan (indikator: 4h & 1d, RSI2/BB juga 1h; setup user: 1h & 4h), jalankan dengan parameter standar dan risiko 1% & 2%. Setup user lewat harness mesin dashboard + `fromDashboardTrades`.
- [ ] Step 2: Optimasi ringan per strategi (maks ±50 kombinasi parameter) di 2020–2023, catat setting terbaik dan hasilnya di 2024–2026.
- [ ] Step 3: Simpan `hasil.json`: per strategi/pair/TF → `yearly[]`, `total`, `equity` (diringkas ke 1 titik per minggu).
- [ ] Step 4: Sanity check: BH BTCUSDT 1d 2020-01-01→2026-11-30 growth % = (close akhir ÷ close awal − 1) × 100 (±0,5%); preset BOS 4h ETHUSDT 2022–2024 tetap 45 trade.

### Task A4: Laporan visual (Artifact)

**Files:** Output Artifact "Riset Strategi Backtest 2020–2026" + ringkasan `analisa/riset/ringkasan.md`

- [ ] Step 1: Halaman berisi: (a) **tabel peringkat** semua strategi (growth % modal $1.000, CAGR, max DD %, WR, kalah beruntun maks, PF) dengan pilihan pair/TF/risiko; (b) **grafik winrate per tahun** 2020–2026 per strategi (garis, bisa pilih strategi); (c) **grafik return % per tahun** (batang, hijau/merah); (d) **kurva modal $1.000** (skala log, bisa bandingkan beberapa strategi + Buy & Hold); (e) **drawdown** di bawah kurva modal; (f) kartu "periode pilih vs periode uji" untuk hasil optimasi; (g) catatan metode & disclaimer.
- [ ] Step 2: Cek tampilan memakai artifact-emulator (tidak ada error console, grafik terisi untuk semua strategi, tahun tanpa trade tampil "–").
- [ ] Step 3: Kirim link Artifact + `ringkasan.md` ke user.

---

## Bagian B — Fitur di dashboard Backtest (dieksekusi di laptop)

### Task B1: Statistik per tahun + simulasi modal (`js/bt-money.js`) + tes

**Files:** Create `js/bt-money.js`, `tests/bt-money.test.js`

**Interfaces:** `B.btMoney.equityCurve(trades, bars, opt: { capital, riskPct, maxLev }) => { points: {time, value}[], final, growthPct, maxDDPct }` (memakai `fill`, `sl`, `exit`, `fee` dari trade mesin dashboard; logika sizing sama dengan `analisa/riset/portfolio.js` Task A2 — salin fungsinya, tes nilai yang sama). `B.btMoney.yearly(trades, bars, equity) => YearStat[]`.

- [ ] Step 1: Tes gagal memakai angka yang sama dengan tes Task A2 (trade 100/98/104 → ekuitas ≈ 1019,4; gap → −2,5R; cap 5×; tahun kosong → `wr: null`).
- [ ] Step 2–4: FAIL → implementasi → PASS. Commit "feat(backtest): simulasi modal & statistik per tahun + tes".

### Task B2: Panel "Per tahun" & "Modal" di tampilan Backtest

**Files:** Modify `js/backtest.js`, `index.html`, `css/style.css`

- [ ] Step 1: Fieldset "Eksekusi" menambah "Modal awal ($)" (default 1000) dan "Risiko per trade (%)" (default 1, 0,1–10) dan "Leverage maks" (default 5).
- [ ] Step 2: Kartu ringkasan menambah **Modal akhir ($)**, **Growth %**, **Max DD %**.
- [ ] Step 3: Kurva ekuitas bisa diganti tampilannya: "R kumulatif" / "Modal ($)".
- [ ] Step 4: Tabel **Per tahun** (di bawah ringkasan, bisa dilipat): Tahun | Trade | Winrate | Return % | Max DD % | Kalah beruntun; baris tahun negatif merah; plus grafik batang kecil Winrate & Return per tahun (SVG sederhana, tanpa library).
- [ ] Step 5: Cek manual: preset BOS 4h ETHUSDT 2022–2024, modal 1000, risiko 1% → modal akhir & growth sama dengan `hasil.json` Bagian A untuk kombinasi yang sama (toleransi 0,5%).
- [ ] Step 6: Commit "feat(backtest): panel per tahun & simulasi modal".

### Task B2a: Lima strategi indikator terbaik sebagai setup Backtest (`js/bt-ind.js`) + tes

Hasil Bagian A (6 Des 2026): lima strategi yang untung di keempat koin di 2020–2023 dan 2024–2026, dipilih user 6 Des 21:45 WIB.

| Kunci | Strategi | Parameter default | TF saran |
|---|---|---|---|
| DON | Donchian breakout | n 55, keluar 20, SL 2×ATR14 | 1d |
| EMAX | EMA cross | cepat 20, lambat 50, SL 2×ATR14 | 4h |
| ST | Supertrend (ATR 10) | k 4, SL 2×ATR14 | 4h |
| ADXT | Tren ADX 14 | ambang 25, SL 2×ATR14 | 1d |
| MACD | MACD 12/26/9 + filter EMA | EMA 200, SL 2×ATR14 | 1d |

**Files:** Create `js/bt-ind.js` (salin `analisa/riset/indicators.js` + `FACT` dan `backtest` dari `analisa/riset/strategies.js`, dibungkus IIFE ke `B.btInd`), `tests/bt-ind.test.js`. Modify `js/backtest.js`, `index.html`.

**Interfaces:**
- Produces: `B.btInd.KEYS = ["DON","EMAX","ST","ADXT","MACD"]`; `B.btInd.trades(bars, key, params, c) => Trade[]` dengan bentuk trade mesin dashboard `{ fi, fill, dir, sl, tp: null, xi, exit, res: "SL"|"EXIT"|"OPEN", r, setup: key }` (`r` dihitung seperti `trade()` di backtest.js, termasuk fee `c.fee`), sehingga `stats()`, kurva ekuitas, `B.btMoney` (B1) dan `B.btOpt` (B3) bisa memakainya tanpa perubahan.
- Model eksekusi berbeda dari setup zona: sinyal di close `i`, entry market di open `i+1`, tanpa TP, keluar karena SL intrabar atau sinyal keluar/arah berlawanan (di open berikutnya). RR, batas tunggu dan kombinasi tidak berlaku untuk setup ini.

- [ ] Step 1: Tes gagal: (a) `trades()` pada bars sintetis sama persis dengan `backtest()` riset untuk kelima kunci; (b) anti-lookahead: mengubah bars setelah indeks 400 tidak mengubah trade yang entry sebelum 400; (c) Donchian `n` tidak menyertakan candle `i` sendiri; (d) gap melewati SL keluar di open.
- [ ] Step 2–4: FAIL → implementasi → PASS (`node --test tests/bt-ind.test.js`).
- [ ] Step 5: Panel setup mendapat grup baru **"Strategi indikator"**: centang per strategi + parameter di tabel di atas (dengan default tersebut) + "SL × ATR". Bila dicentang bersama setup zona, trade digabung lalu aturan "satu posisi sekali waktu" tetap berlaku. Disimpan di `bt_cfg` (konfigurasi lama tanpa field ini tetap terbaca, default semua mati).
- [ ] Step 6: Cek manual terhadap `analisa/riset/hasil.json` (rentang data penuh arsip, risiko 1%): BTCUSDT 1d Donchian 55/20 → 36 trade, winrate 44,4%; BTCUSDT 4h EMA 20/50 → 259 trade, winrate 23,6%. Toleransi ±2 trade karena tepi rentang tanggal.
- [ ] Step 7: Commit "feat(backtest): 5 strategi indikator sebagai setup + tes".

### Task B3: Optimasi otomatis (`js/bt-opt.js`) + tes

**Files:** Create `js/bt-opt.js`, `tests/bt-opt.test.js`

**Interfaces:** `B.btOpt.grid(spec: Array<{ path: string, values: any[] }>) => object[]` (produk kartesius; `path` seperti `"bos.pivot"`, `"rr"`); `B.btOpt.splitTrades(trades, bars, splitTime) => { is, os }`; `B.btOpt.rank(rows, metric: "total"|"wr"|"streak"|"pf"|"dd", minTrades) => rows` (streak & dd diurutkan naik, lainnya turun; baris dengan trade < minTrades di periode pilih dibuang).

- [ ] Step 1: Tes gagal: `grid([{path:"rr",values:[1,2]},{path:"bos.pivot",values:[5,8]}])` → 4 objek; `splitTrades` memisah tepat di `splitTime`; `rank(..., "streak")` mengurutkan kalah beruntun terkecil dulu dan membuang baris kurang trade.
- [ ] Step 2–4: FAIL → implementasi → PASS. Commit "feat(backtest): mesin optimasi grid + tes".

### Task B4: Panel Optimasi di tampilan Backtest

**Files:** Modify `js/backtest.js`, `index.html`, `css/style.css`

- [ ] Step 1: Tombol **⚙ Optimasi** di panel setup membuka panel: untuk setup yang dicentang, daftar parameter dengan kolom "nilai yang dicoba" (teks, mis. `3,5,8`); parameter umum RR, buffer SL, batas tunggu, filter tren; "Tanggal pemisah periode pilih/uji" (default: 70% rentang); "Urutkan menurut" (Total R / Winrate / Kalah beruntun terkecil / Profit factor / Drawdown terkecil); "Minimal trade" (default 30).
- [ ] Step 2: Sebelum jalan tampilkan jumlah kombinasi; tolak bila > 2.000 (Review Focus #5). Jalan bertahap (`setTimeout` per 20 kombinasi) dengan progres dan tombol **Batal**. Data candle diambil sekali dari arsip.
- [ ] Step 3: Tabel hasil: setting | Periode pilih (trade, WR, total R, kalah beruntun) | Periode uji (sama) | tombol **Pakai** (mengisi form dengan setting itu). Peringatan tetap di atas tabel: "Setting terbaik di periode pilih sering gagal di periode uji. Perhatikan kolom periode uji."
- [ ] Step 3b: Tombol **"Isi grid saran"** per strategi indikator (nilai dari riset): Donchian n `20,40,55,80` × keluar `10,20` × SL `2,3` (16); EMA cross cepat `9,20,50` × lambat `21,50,100,200` (hanya cepat < lambat) × SL `2,3`; Supertrend k `2,3,4` × SL `2,3`; ADX ambang `20,25,30` × SL `2,3`; MACD EMA `100,200` × SL `2,3`. Tanggal pemisah otomatis 2024-01-01 saat grid saran dipakai. Kolom tambahan di hasil: **"Untung di periode uji"** (ya/tidak) dan opsi filter "Sembunyikan yang rugi di periode uji".
- [ ] Step 4: Cek manual: BOS 4h, pivot 5/8, RR 1,5/2/3, buffer 0,1/0,6, ETHUSDT 2020–2026 → 12 baris, progres jalan, Batal berhenti, Pakai mengisi form, Jalankan memberi angka yang sama dengan baris itu.
- [ ] Step 5: Semua tes per nama file → PASS. Commit "feat(backtest): panel optimasi otomatis".

---

## Bagian C — Menerapkan hasil ke dashboard Trading (plan terpisah, setelah B)

Atas permintaan user (6 Des 21:45 WIB): strategi dan setting pemenang dari Bagian B dipakai di tampilan Trading. Ditulis sebagai plan sendiri setelah B selesai, karena isinya baru jelas setelah optimasi. Gambaran awal: overlay sinyal di chart (entry/SL dari `B.btInd` pada candle tertutup), daftar sinyal aktif di screener untuk pair favorit, alert saat sinyal baru muncul, dan kalkulator ukuran posisi dari modal + risiko %. Tetap tanpa eksekusi order otomatis.

## Urutan & perkiraan

1. Bagian A (A1–A4) di sandbox Claude: tidak butuh laptop, hasil berupa laporan visual. Perkiraan 1–2 jam kerja.
2. Plan filter tren + preset (sudah ada) di laptop.
3. Bagian B (B1, B2, B2a, B3, B4) di laptop, satu commit per task, push setelah user setuju.
4. Bagian C: plan baru setelah B selesai.

## Di luar cakupan

- Machine learning / AI prediksi harga.
- Data selain kline (funding, open interest, order book) sebagai sinyal.
- Eksekusi order sungguhan / bot trading live.
- Strategi dengan banyak posisi bersamaan per pair (grid, martingale, DCA).
