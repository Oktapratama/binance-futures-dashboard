# Berdvills Terminal

Dashboard trading-terminal untuk **Binance USDⓈ-M Futures**. Semua data diambil langsung dari Binance (REST `fapi.binance.com` + WebSocket `fstream.binance.com`), data publik, **tanpa API key**.

## Panel
- **Header**: harga terakhir, % 24 jam, mark & index price, funding rate + hitung mundur funding berikutnya, open interest, high/low/volume 24 jam, status koneksi.
- **Daftar pair**: semua perpetual USDT, harga, % 24 jam, funding rate. Bisa dicari dan diurutkan (klik judul kolom). Klik baris untuk ganti pair. Klik ikon **🐳** di depan nama pair untuk menambah/menghapus pair itu dari watchlist whale (ikon menyala = sedang dipantau).
- Panel kiri (**Pair / Screener Bias**) bisa di-minimize dengan tombol **«** di baris tab supaya chart lebih lebar; klik strip **»** untuk membukanya lagi.
- **Chart candlestick** + volume (TradingView Lightweight Charts), interval 1m / 5m / 15m / 1h / 4h / 1d, update live. Tombol **⛶** (atau tombol **F**) membuat chart **layar penuh** beserta indikator, drawing tools, dan pengaturannya. Keluar dengan klik **✕ Keluar**, tekan **F**, atau **Esc**. Selama layar penuh, tombol pair di kanan atas (misalnya **BTCUSDT ▾**, atau tombol **P**) membuka daftar pair: ketik untuk mencari, ↑/↓ lalu **Enter** atau klik untuk pindah pair tanpa keluar dari layar penuh.
- **Panel bawah** dengan empat tab: **Riwayat Alert** (default; klik baris untuk membuka pair-nya), **🐳 Whale** (notifikasi whale), **Likuidasi**, dan **Backtest** (lihat [Backtest](#8-backtest)). Tombol **▾** di kanan header me-minimize panel ini (hanya baris tab yang tersisa, chart membesar; jumlah alert & badge whale tetap terlihat). Klik **▴** atau tab mana pun untuk membukanya lagi. Status diingat setelah refresh.
- **Feed likuidasi** (tab Likuidasi) seluruh pasar secara live (bisa difilter ke pair aktif). Baris kuning = likuidasi ≥ $100K.

- **Screener bias multi-timeframe** (tab di panel kiri), **alert/notifikasi** (tombol 🔔), **indikator Order Block, Quasimodo, Fibonacci otomatis**, dan **drawing tools**. Lihat bagian [Fitur analisis](#fitur-analisis).
- **Whale Tracker** (tombol **🐳 Whale** di kanan atas): feed trade besar, akumulasi/distribusi whale, CVD whale, posisi top trader vs ritel, dan **estimasi** zona likuidasi. Lihat [Whale Tracker](#6-whale-tracker).

Zona waktu dashboard bisa dipindah **WIB ⇄ UTC** lewat tombol di sebelah interval chart (pilihan diingat; nama zona lokal otomatis, mis. WITA/WIT bila komputer di zona lain). Berlaku untuk sumbu waktu chart, feed whale, feed likuidasi, riwayat alert, dan status screener. Label crosshair selalu menampilkan keduanya, misalnya `29 Nov '26 23:00 WIB · 16:00 UTC`. Batas candle tetap mengikuti Binance (UTC), jadi candle 1d dibuka pukul 07:00 WIB dan candle 4h pada 03:00, 07:00, 11:00, … WIB.

Default pair `BTCUSDT`. Pair juga bisa dipilih lewat URL, misalnya `index.html#ETHUSDT`.

> ⚠ Dashboard ini **alat bantu analisis, bukan saran finansial**. Semua sinyal berasal dari aturan mekanis atas data harga dan bisa salah. Trading futures berisiko tinggi.

## Fitur analisis

Semua data tetap dari Binance (REST `fapi.binance.com` + WebSocket `fstream.binance.com`). Indikator dihitung di browser dari candle chart (500 candle terakhir) dan **dihitung ulang otomatis** setiap kali candle live dari WebSocket berubah (maksimal 2x per detik), saat pair atau timeframe diganti, dan saat pengaturan diubah.

### Pengaturan indikator
Tombol **⚙ Indikator** di kanan atas chart. Setiap indikator bisa dinyalakan/dimatikan, dan parameternya bisa diubah. Pengaturan disimpan di browser (localStorage) dan juga dipakai screener.

| Pengaturan | Default | Keterangan |
|---|---|---|
| Order Block: jumlah maksimal | 5 | OB aktif terbaru yang digambar (ditambah OB yang sudah ditembus bila opsinya aktif) |
| Order Block: panjang pivot | 5 | Sensitivitas swing. Kecil = lebih banyak swing/OB, besar = hanya swing besar. Dipakai juga untuk struktur pasar (BOS/CHoCH) |
| Order Block: mitigasi | Close | `Close` = OB dianggap ditembus bila candle **close** melewati zona; `Wick` = cukup **wick** yang melewati |
| Tampilkan OB yang sudah ditembus | aktif | OB mitigated digambar pudar + garis putus-putus, berhenti di candle yang menembusnya |
| Quasimodo: panjang pivot / jumlah pola | 5 / 3 | |
| Fibonacci: panjang pivot | 10 | Lebih besar = swing yang lebih signifikan |
| Garis EMA 50 / 200 | mati | EMA 50 kuning, EMA 200 ungu |
| Garis grid di chart | mati | Grid chart utama & pane CVD whale disembunyikan supaya chart lebih bersih |
| Badge bias pair aktif | aktif | Label Bullish/Bearish/Netral + skor di header chart; arahkan kursor untuk melihat rinciannya |

### 1. Screener bias multi-timeframe
Tab **Screener Bias** di panel kiri. Setiap pair dipindai **sekaligus di 15m, 1h, 4h, dan 1d**.
1. Pilih jumlah pair (Top 30/40/50 berdasarkan volume 24 jam), lalu klik **Pindai**. Hasil muncul bertahap per pair.
2. Kolom 15m/1h/4h/1d berisi skor tiap timeframe dengan warna hijau (Bullish), merah (Bearish), atau abu-abu (Netral).
3. Kolom **Searah** = jumlah TF Bullish dikurangi jumlah TF Bearish. **▲4 ★** berarti keempat TF Bullish, **▼4 ★** berarti keempat TF Bearish (baris ditandai garis hijau/merah di kiri).
4. Filter: **Semua**, **▲ Bullish** (Searah ≥ +3), **▼ Bearish** (Searah ≤ −3), dan **4/4 ★** (keempat TF searah).
5. Klik judul kolom untuk mengurutkan (default: Searah). **Klik angka skor** untuk membuka pair di timeframe itu; klik nama pair untuk membukanya di timeframe chart sekarang.
6. Arahkan kursor ke angka skor untuk melihat rinciannya, atau ke nama pair untuk melihat % 24 jam dan total skor.
7. Centang **auto** untuk memindai ulang otomatis setiap 1 menit. Hanya TF yang cache-nya kedaluwarsa yang diambil ulang.

Satu pemindaian penuh = jumlah pair × 4 request, misalnya Top 30 = 120 request (sekitar 30–40 detik). Bobotnya sekitar 240 dari batas 2400 per menit.

**Cara skor dihitung** (per timeframe, rentang −8 … +8, logika di `js/analysis.js`):

| Komponen | Poin | Aturan |
|---|---|---|
| Struktur pasar | ±2 | Arah break terakhir: BOS/CHoCH naik = +2, turun = −2 |
| Swing | ±1 | Swing high & low terakhir HH + HL = +1, LH + LL = −1 |
| EMA | ±3 | +1/−1 masing-masing untuk: harga vs EMA 50, harga vs EMA 200, EMA 50 vs EMA 200 |
| Order block aktif | ±1 | OB yang sedang disentuh harga, atau OB aktif terbaru: bullish = +1, bearish = −1 |
| Quasimodo | ±1 | Pola QM terbaru yang belum invalid (≤150 candle terakhir) |

Skor **≥ +3 = Bullish** (hijau), **≤ −3 = Bearish** (merah), selain itu **Netral** (abu-abu).

**Menjaga rate limit Binance:**
- Candle diambil **satu pair per request**, dengan jeda `SCREENER_DELAY_MS` (default 250 ms). Satu request 499 candle berbobot 2, jadi 50 pair kira-kira 100 bobot dari batas 2400 per menit.
- Candle di-**cache** di memori per pair+timeframe (15m: 3 menit, 1h: 5 menit, 4h: 15 menit, 1d: 30 menit). Pindai ulang dalam rentang itu tidak memanggil Binance lagi. Mengubah pengaturan indikator menghitung ulang skor dari cache tanpa request baru.
- Kalau Binance membalas HTTP 429/418 (rate limit), pemindaian berhenti sampai waktu `Retry-After` lewat.
- Hasil terakhir disimpan di localStorage, jadi langsung tampil setelah refresh.

### Alert / notifikasi
Tombol **🔔** di kanan atas membuka pengaturan alert dan riwayatnya. Angka merah menunjukkan jumlah alert yang belum dilihat.

| Sumber alert | Cakupan | Kapan berbunyi |
|---|---|---|
| **Garis gambar yang diberi 🔔** | **Semua pair**, termasuk yang tidak sedang dibuka di chart | Harga menembus garis horizontal, trendline, atau ray (keduanya dianggap **diperpanjang ke kanan**); untuk long/short position: target tercapai atau stop tersentuh |
| **Zona OB aktif** | Pair & timeframe yang dibuka di chart | Harga masuk ke kotak order block yang belum ditembus |
| **Zona entry QM** | Pair & timeframe yang dibuka di chart | Harga masuk zona entry pola QM yang belum invalid |
| **Golden pocket** | Pair & timeframe yang dibuka di chart | Harga masuk area 0.618–0.65 fib otomatis |
| **Perubahan bias** | Pair di screener | Label bias suatu TF berubah (mis. Netral → Bullish). Bisa dibatasi mulai TF tertentu (default 1h ke atas) |
| **Semua TF searah** | Pair di screener | Keempat TF menjadi Bullish semua atau Bearish semua |

**Memasang alert di garis:** pilih garis horizontal, trendline, ray, atau long/short dengan alat **Kursor**, lalu klik tombol **🔔** di toolbar chart (atau tekan **A**). Garis yang dipantau diberi ikon 🔔. Klik lagi untuk mematikan.

**Cara pemberitahuan:**
- Toast di pojok kanan bawah. Klik untuk membuka pair-nya di chart.
- Suara: bunyi naik untuk sinyal bullish, bunyi turun untuk bearish. Browser baru mengizinkan suara setelah Anda mengklik atau menekan tombol apa pun di halaman.
- Notifikasi desktop saat tab tidak aktif. Klik **Izinkan notifikasi desktop** di panel alert. Ini hanya bisa jika dashboard dibuka lewat `http://127.0.0.1` / `localhost` (Live Server) atau https, **tidak bisa lewat `file://`**.
- Riwayat 100 alert terakhir di panel 🔔. Klik item untuk membuka pair-nya.

Alert yang sama tidak diulang dalam jeda yang bisa diatur (default 5 menit), supaya tidak berisik saat harga bolak-balik di sekitar level. Alert zona tidak berbunyi untuk zona yang sudah disentuh harga sejak halaman dibuka; alert baru berbunyi ketika harga **masuk dari luar**.

**Penting:** alert hanya berjalan **selama dashboard terbuka di browser**. Tab boleh tidak aktif, tapi kalau browser atau tab ditutup, tidak ada yang memantau.

### 2. Order Block
- **Bullish OB** (hijau): candle **bearish** terakhir sebelum pergerakan naik yang **memecah struktur** (close di atas swing high, yaitu BOS/CHoCH naik).
- **Bearish OB** (merah): candle **bullish** terakhir sebelum pergerakan turun yang memecah swing low.
- Digambar sebagai kotak dari **high sampai low** candle tersebut, diperpanjang ke kanan sampai zonanya ditembus. Setelah ditembus, kotak berhenti di candle penembus dan tampil pudar dengan tanda ✕ (atau disembunyikan bila opsinya dimatikan).

### 3. Quasimodo (QM / Over-and-Under)
Dideteksi dari titik swing (pivot high/low) yang berurutan:
- **QM Bearish** (oranye): High → Low → **Higher High** → **Lower Low** (memecah low sebelumnya). Level QM = high pertama (left shoulder).
- **QM Bullish** (biru muda): Low → High → **Lower Low** → **Higher High**. Level QM = low pertama.

Yang digambar: garis zigzag 4 titik dengan label H/L/HH/LL, garis putus-putus di level QM, **zona entry** (dari level QM sampai badan candle left shoulder), dan label "QM Bullish"/"QM Bearish" beserta status:
- *(tanpa status)* = harga belum kembali ke zona
- **tested** = harga sudah kembali menyentuh zona entry
- **invalid** = close menembus head (HH/LL), sehingga pola gugur dan tampil pudar

Catatan: pivot baru terkonfirmasi setelah *N* candle (panjang pivot) terbentuk di kanannya, jadi pola selalu muncul sedikit terlambat. Ini wajar untuk deteksi berbasis swing.

### 4. Fibonacci otomatis (golden ratio)
- Mengambil dua swing signifikan terakhir (pivot dengan panjang `Fibonacci: panjang pivot`).
- **Leg naik** (low → high): level 0 di high, 1 di low. **Leg turun** (high → low): level 0 di low, 1 di high.
- Level: 0, 0.382, 0.5, 0.618, 0.65, 0.786, 1. **Golden pocket 0.618–0.65** disorot kuning.
- Ujung leg mengikuti harga ekstrem terbaru. Kalau harga menembus titik awal leg, arah otomatis dibalik ke leg baru. Fib diperbarui setiap ada swing baru atau candle baru.

### 5. Drawing tools
Toolbar di sisi kiri chart:

| Alat | Cara pakai |
|---|---|
| ↖ Kursor | Klik objek untuk memilih, geser badan objek untuk memindahkan, geser titik (handle) untuk mengubah. `Delete`/`Backspace` menghapus objek terpilih. Klik dua kali teks untuk mengubah isinya |
| Trendline, Ray, Rectangle, Fibonacci | Klik titik pertama lalu klik titik kedua (atau klik-tahan-geser). Fibonacci manual: titik pertama = level 1, titik kedua = level 0 (seperti TradingView), golden pocket disorot |
| Garis horizontal | Sekali klik |
| Long / Short position | Klik harga entry, lalu klik/geser ke target. Stop otomatis di R:R 2. Geser handle kiri untuk mengubah entry, target, atau stop, dan handle kanan untuk lebar. Label menampilkan %, harga, dan rasio R:R |
| Teks | Klik posisi, lalu ketik teks |
| 🔔 Alert | Pasang/lepas alert pada garis atau posisi yang sedang dipilih (shortcut **A**). Lihat [Alert](#alert--notifikasi) |
| Penghapus | Klik objek untuk menghapusnya |
| 🗑 Hapus semua | Menghapus semua gambar di pair & timeframe aktif (dengan konfirmasi) |

`Esc` membatalkan gambar yang sedang dibuat dan kembali ke kursor. Selama alat gambar aktif, chart tidak bisa digeser dengan mouse (zoom dengan scroll tetap bisa). Pilih Kursor untuk kembali menggeser chart.

Gambar **disimpan otomatis di localStorage per pair dan per timeframe** (misalnya BTCUSDT 15m dan BTCUSDT 1h punya gambar sendiri-sendiri), sehingga tetap ada setelah refresh. Drawing tools dirancang untuk mouse; di layar sentuh chart tetap bisa dipakai, tetapi menggambar belum didukung.

### 6. Whale Tracker
Tombol **🐳 Whale** di kanan atas menampilkan/menyembunyikan panel Whale (kolom kanan). Pengaturannya ada di **⚙ Indikator → Whale Tracker**. Tracker tetap berjalan (marker, CVD, alert) walau panelnya disembunyikan; matikan lewat "Aktifkan" di pengaturan.

> ⚠ **Batasan:** semua data berasal dari **Binance USDⓈ-M Futures saja** (data publik REST & WebSocket). Ini **bukan data on-chain** dan bukan data bursa lain. "Whale" di sini = trade besar di futures Binance, bukan wallet tertentu. Alat bantu analisis, bukan saran finansial.

**Feed trade whale**
- Memakai stream `<pair>@aggTrade` **hanya untuk pair yang sedang dibuka** (tidak subscribe semua pair). Ganti pair = stream lama ditutup.
- Fill dengan waktu dan sisi taker yang sama digabung menjadi satu trade (satu market order besar biasanya terpecah menjadi beberapa aggTrade di beberapa level harga). Harga yang tampil = harga rata-rata.
- Sisi dari field `m`: `m = true` → pembeli adalah maker → **taker SELL** (merah). `m = false` → **taker BUY** (hijau).
- Threshold default **$100K** (⚙ Indikator). Bisa di-override **per pair** lewat kolom *Threshold* di panel Whale (kosongkan untuk kembali ke default).
- Ikon ukuran: 🐟 di bawah $500K · 🐬 $500K–$1M · 🐳 ≥ $1M.
- **Marker kecil di chart**: panah hijau di bawah candle (whale beli) / merah di atas candle (whale jual), satu per candle per sisi; ukurannya mengikuti trade terbesar di candle itu, 🐳 bila ≥ $1M.

**Akumulasi / distribusi whale**
- Kartu **5m / 1h / 4h**: net = total taker beli whale − total taker jual whale. Label **Akumulasi** bila net ≥ +10% dari total volume whale, **Distribusi** bila ≤ −10%, selain itu Netral.
- **Pane CVD whale** di bawah chart: kumulatif net whale per candle (hijau di atas 0, merah di bawah 0), ikut digeser/di-zoom bersama chart utama.
- **Backfill** riwayat dari REST `/fapi/v1/aggTrades` (1000 trade per request, bobot 20). Jumlah request dibatasi pengaturan *Backfill maks. request* (default 10 = bobot 200 dari batas 2400/menit) dengan jeda `WHALE_DELAY_MS` antar request. Karena itu **cakupan data terbatas**: untuk pair sangat ramai seperti BTCUSDT, 10 request bisa hanya mencakup beberapa menit; untuk altcoin bisa berjam-jam. Kartu yang datanya belum penuh ditandai **⚠ data X mnt**, dan label CVD menulis "data sejak …". Cakupan bertambah selama halaman terbuka (disimpan di memori maks. 6 jam / 30.000 trade per pair).
- Data per pair di-cache di memori: kembali ke pair yang sama hanya mengambil celah yang terlewat. Saat WebSocket tersambung ulang, celahnya juga diisi dari REST. Respons 429/418 dari Binance menghentikan request sampai `Retry-After` lewat.

**Posisi top trader** (panel Whale, periode bisa dipilih 5m … 1d, refresh otomatis tiap 5 menit, cache 4,5 menit)

| Mini chart | Endpoint |
|---|---|
| Top posisi L/S | `/futures/data/topLongShortPositionRatio` |
| Top akun L/S | `/futures/data/topLongShortAccountRatio` |
| Ritel akun L/S | `/futures/data/globalLongShortAccountRatio` |
| Taker B/S | `/futures/data/takerlongshortRatio` |
| Open interest (USD) | `/futures/data/openInterestHist` |

Kotak kuning **"Top trader dan ritel berlawanan arah"** muncul bila rasio posisi top trader dan rasio akun ritel berada di sisi berbeda dari 1 (toleransi ±0,03), misalnya top trader condong long sementara ritel condong short. Binance hanya menyediakan data ini untuk 30 hari terakhir. Data top trader hanya diambil saat panel Whale terbuka.

**Notifikasi whale** (toast + suara + notifikasi desktop sesuai pengaturan 🔔). Dicatat di tab **🐳 Whale** di panel bawah, di samping Riwayat Alert (tidak masuk Riwayat Alert), dengan angka merah jumlah notifikasi yang belum dilihat. Klik baris untuk membuka pair-nya; tombol *Bersihkan* menghapus catatan (maks. 200, disimpan di `bft_whale_log`).
- Trade whale ≥ nilai *…mulai nilai (USD)* (default $1M, minimal sama dengan threshold pair).
- **Delta whale 1h berbalik arah** (Akumulasi ↔ Distribusi), setelah minimal 15 menit data terkumpul.
- Keduanya bisa dimatikan di ⚙ Indikator. Suara & notifikasi desktop mengikuti pengaturan di tombol 🔔.

**Nilai alert per pair** (⚙ Indikator → Whale Tracker)
- *Nilai alert otomatis* (default aktif): nilai alert tiap pair = N × 0,01% volume 24 jam pair itu (default N = 2, minimal $25K). Contoh: BTC dengan volume $5,4B → ±$1,1M; altcoin dengan volume $150M → $30K. Jadi $1M di BTC dan $30K di altcoin kecil sama-sama dianggap "besar".
- Bila otomatis dimatikan, semua pair memakai *Nilai alert tetap* (default $1M).
- **Override per pair** lewat kolom input di tab 🐳 Whale: tulis `PAIR:nilai`, misalnya `PEPE:50k, BTC:2m` (k = ribu, m = juta). Berlaku untuk pair watchlist maupun pair yang sedang dibuka di chart.

**Watchlist whale (pair lain)**
- Memantau trade whale di pair lain **selain** pair yang sedang dibuka, lewat **satu koneksi WebSocket terpisah** (stream `<pair>@aggTrade` gabungan) sehingga stream chart pair aktif tidak terganggu.
- Mode (⚙ Indikator → *Watchlist whale*): **Mati**, **Top N volume** (default Top 10, maks. 20; daftar diperbarui tiap menit mengikuti volume 24 jam), **Daftar manual**, atau **Top N + manual**. Daftar manual diisi di kolom input tab 🐳 Whale, misalnya `SOL, DOGE, PEPE`, atau cukup klik ikon 🐳 di daftar pair (maks. 40 pair total). Menambah pair lewat ikon 🐳 otomatis mengubah mode *Mati* → *Daftar manual* dan *Top N volume* → *Top N + manual*.
- Notifikasi masuk ke tab 🐳 Whale (detail berakhiran "watchlist"). Toast, suara, dan notifikasi desktop dibatasi **maks. 1 per 3 detik** (bisa dimatikan); notifikasi lain tetap dicatat di tab.
- Pair aktif di chart dilewati di watchlist (sudah ditangani stream utama) sehingga tidak ada notifikasi ganda.
- **Tanpa backfill** riwayat untuk pair watchlist (menghindari rate limit) dan trade-nya tidak disimpan; notifikasi dimulai sejak halaman dibuka.
- Arahkan kursor ke tulisan "Watchlist N pair ✓" di tab 🐳 Whale untuk melihat daftar pair beserta nilai alert masing-masing.
- Hasil uji dengan data asli (Top 20, termasuk BTC & ETH, ±290 pesan/detik): jeda update candle pair aktif tidak berubah (selisih median ±3 ms), FPS chart tetap ±58, event loop tidak melambat; tambahan data ±50 KB/detik.

### 7. Estimasi zona likuidasi
> ⚠ **ESTIMASI, BUKAN DATA LIKUIDASI ASLI.** Binance tidak mempublikasikan leverage maupun harga entry posisi trader. Zona ini model kasar; label di chart selalu menuliskannya.

- Ambil `/futures/data/openInterestHist` (periode = timeframe chart; chart 1m memakai 5m; cache 5 menit; hanya 30 hari terakhir).
- Periode dengan **kenaikan OI signifikan** (z-score ΔOI ≥ pengaturan *Sensitivitas*, default 2) dianggap periode pembukaan posisi baru, dengan harga entry = rata-rata harga tipikal (H+L+C)/3 candle-nya.
- Untuk leverage **10x / 25x / 50x / 100x** dihitung level likuidasi long ≈ `entry × (1 − 1/L + 0,5%)` dan short ≈ `entry × (1 + 1/L − 0,5%)` (0,5% ≈ maintenance margin).
- Bobot zona = ΔOI × 50% (asumsi separuh long/separuh short) × porsi leverage (10x 40%, 25x 30%, 50x 20%, 100x 10%). Semakin besar bobot, semakin pekat warnanya. Merah muda = likuidasi long (di bawah harga), ungu = likuidasi short (di atas harga). Enam zona terbesar diberi label.
- Zona dihapus setelah harga menyentuhnya. Jumlah zona maksimal bisa diatur.
- **Titik likuidasi asli**: lingkaran dari stream `!forceOrder@arr` (merah = long dilikuidasi, hijau = short dilikuidasi, ukuran mengikuti nilai). Hanya selama halaman terbuka, dan Binance hanya mengirim maksimal satu likuidasi per pair per detik di stream ini, jadi bukan daftar lengkap.

### 8. Backtest
Tab **Backtest** di panel bawah menghitung **winrate (%)** dan **jumlah kemunculan** setiap kondisi indikator beserta kombinasinya pada **Top 50 pair** (volume 24 jam terbesar), memakai logika indikator yang sama persis dengan chart dan pengaturan **⚙ Indikator** yang sedang aktif.

**Cara pakai**
1. Centang timeframe entry yang diuji (**15m**, **1h**, **4h**; default ketiganya) dan pilih **Jendela** kombinasi (1 / 3 / 5 candle, default 3).
2. Klik **Mulai**. Progress, pair yang sedang diproses, dan perkiraan sisa waktu tampil di header. Dashboard tetap bisa dipakai selama proses. Klik **Stop** untuk menghentikan (hasil parsial tetap ditampilkan dan ditandai *DIHENTIKAN*).
3. Atur tampilan: pilih TF hasil (atau **Semua TF**), arah (**Semua / Long / Short**), **Min. sampel**, dan **tampilkan sampel kecil**. Klik judul kolom untuk mengurutkan (default Winrate).
4. Klik baris kondisi untuk melihat **rincian per pair**; klik pair untuk membukanya di chart; **← Kembali** ke daftar kondisi.

Hasil terakhir (beserta tanggal dan parameternya) disimpan di browser dan langsung tampil setelah refresh.

**Kondisi yang diuji** (masing-masing Long dan Short):

| Kondisi | Sinyal | Stop loss (+ buffer 0,2 × ATR14) |
|---|---|---|
| Hit Quasimodo | Harga masuk zona entry QM yang belum invalid | Di luar head (LL untuk Long, HH untuk Short) |
| Hit Order Block | Harga masuk OB aktif yang belum ditembus | Di luar kotak OB |
| Hit Golden Pocket | Harga masuk area 0.618–0.65 fib otomatis | Di luar level 0.786 |
| Break struktur | BOS / CHoCH searah | Di luar swing low/high terakhir yang terkonfirmasi |
| Bias skor ±3 | Skor bias naik melewati +3 (Long) / turun melewati −3 (Short) | Di luar swing low/high terakhir yang terkonfirmasi |
| QM + Golden Pocket, OB + Golden Pocket, QM + OB, QM + OB + Golden Pocket | Semua komponen bersinyal **searah** di dalam jendela kombinasi; entry di candle komponen terakhir | SL komponen yang paling jauh dari entry |
| *(setiap kondisi di atas)* **+ EMA200** | Long hanya bila close > EMA200, Short hanya bila close < EMA200 | sama |
| *(setiap kondisi di atas)* **+ Bias TF atas** | Label bias candle TF atas terakhir yang **sudah close** searah (15m→1h, 1h→4h, 4h→1d) | sama |

Satu zona OB/QM atau satu leg fib hanya dihitung **sekali** (sentuhan pertama setelah zona diketahui).

**Aturan trade**
- **Entry** = close candle sinyal. **Take profit** = RR 1:2 dari jarak SL.
- **Win** = TP tersentuh lebih dulu. **Loss** = SL tersentuh lebih dulu. Bila TP dan SL kena di candle yang sama dihitung **Loss** (konservatif).
- **Expired** = tidak kena TP/SL dalam 50 candle (tidak masuk winrate).
- **Skip** = jarak SL lebih dari 3 × ATR(14), atau close candle entry sudah melewati SL (tidak masuk winrate).
- Trade di ujung data yang belum selesai (< 50 candle tersisa dan belum kena TP/SL) **dibuang** dari semua hitungan.
- **Winrate %** = Win / (Win + Loss) × 100. Dengan RR 1:2, titik impas ada di **33,3%** (hijau di atasnya, merah di bawahnya).
- **Avg R** = (2 × Win − Loss) / (Win + Loss). **Profit factor** = 2 × Win / Loss (∞ bila tanpa Loss).
- **Muncul (n)** = Win + Loss + Expired + Skip.
- **Min. sampel** (default 20): kondisi dengan Win + Loss di bawah angka ini disembunyikan karena terlalu sedikit untuk disimpulkan. Centang **tampilkan sampel kecil** untuk melihatnya (ditandai ⚠).

**Tanpa lookahead.** Mesin backtest memutar ulang candle satu per satu. Pivot baru dipakai setelah terkonfirmasi (sesuai panjang pivot), zona dievaluasi dengan keadaan candle sebelumnya, dan candle yang belum close dibuang. Skor bias dan fib di setiap candle dijamin sama dengan yang tampil di chart pada saat itu (diuji otomatis, lihat `tests/`).

**Data & rate limit.** 1500 candle per pair per TF (bobot API 10 per request), jeda `BACKTEST_DELAY_MS` (default 500 ms ≈ 1200 bobot/menit dari batas 2400). TF atas untuk filter bias ikut diambil otomatis. Satu kali backtest 3 TF ≈ 200 request ≈ **2–4 menit** tergantung koneksi. Bila Binance membalas HTTP 429/418, proses berhenti dengan hasil parsial sampai waktu `Retry-After` lewat. Candle di-cache di memori (TTL sama dengan screener), jadi menjalankan ulang dalam beberapa menit lebih cepat. Pair dengan kurang dari 250 candle di suatu TF dilewati.

**Keterbatasan.** Hasil historis tidak menjamin hasil ke depan. Belum memperhitungkan **fee, funding, dan slippage**. Hanya Top 50 pair dan 1500 candle terakhir (15m ≈ 15 hari, 1h ≈ 62 hari, 4h ≈ 250 hari). Hasil berubah bila pengaturan ⚙ Indikator (pivot, mitigasi) diubah.

## Cara buka di VS Code
1. VS Code → **File → Open Folder…** → pilih folder `binance-futures-dashboard`.
2. Pasang ekstensi **Live Server** (Ritwick Dey) dari tab Extensions.
3. Klik kanan `index.html` → **Open with Live Server**. Browser terbuka di `http://127.0.0.1:5500`.

Alternatif tanpa ekstensi: klik dua kali `index.html` agar terbuka di browser. (Live Server lebih disarankan karena halaman otomatis reload saat file diubah.)

Butuh koneksi internet (library chart dimuat dari CDN unpkg).

## Kalau tidak bisa terhubung
Kalau muncul banner merah **"Gagal terhubung ke Binance"**, biasanya domain Binance diblokir ISP. Pilihan:
- Pakai VPN atau ganti DNS (misalnya 1.1.1.1).
- Ganti alamat di **satu tempat saja**: `js/config.js`
  ```js
  REST_BASE: "https://fapi.binance.com",
  WS_BASE:   "wss://fstream.binance.com",
  ```
  ke relay milik sendiri (misalnya Cloudflare Worker yang meneruskan ke Binance). Path (`/fapi/v1/...`, `/futures/data/...`, dan `/market/stream?streams=...`) harus diteruskan apa adanya.

> **Catatan path WebSocket:** Binance memindahkan stream pasar USDⓈ-M Futures ke `wss://fstream.binance.com/market/stream`. Path lama `/stream` masih bisa tersambung tetapi tidak mengirim data (status bisa terlihat "Live" padahal harga & candle tidak bergerak). Path diatur di `WS_STREAM_PATH` (default `/market/stream`). Bila sebuah stream tersambung tetapi tidak menerima data selama 20 detik, dashboard menampilkan banner peringatan.

Pengaturan lain di file yang sama: pair & interval default, batas baris likuidasi, nilai minimum likuidasi yang ditampilkan, pengaturan screener (`SCREENER_TOP`, `SCREENER_KLINES`, `SCREENER_DELAY_MS`), backtest (`BACKTEST_TOP`, `BACKTEST_KLINES`, `BACKTEST_DELAY_MS`), dan jeda backfill whale (`WHALE_DELAY_MS`). Semua fitur Whale memakai `REST_BASE` / `WS_BASE` yang sama; bila memakai relay, relay juga harus meneruskan path `/futures/data/...`.

## Struktur
```
binance-futures-dashboard/
├── index.html
├── css/style.css
└── js/
    ├── config.js              ← URL & pengaturan
    ├── core.js                ← namespace BFT, event bus, localStorage, util (EMA, ATR, pivot)
    ├── indicators/
    │   ├── structure.js       ← swing HH/HL/LH/LL, BOS & CHoCH
    │   ├── orderblock.js      ← deteksi & mitigasi order block
    │   ├── quasimodo.js       ← deteksi pola QM
    │   └── fibonacci.js       ← fibonacci otomatis
    ├── analysis.js            ← menjalankan semua indikator + skor bias (dipakai chart & screener)
    ├── backtest/
    │   ├── engine.js          ← replay candle tanpa lookahead → sinyal QM/OB/GP/BOS/bias + skor bias per candle
    │   └── stats.js           ← simulasi trade (SL/TP/expired/skip), kombinasi, filter, agregasi winrate
    ├── app.js                 ← dashboard utama (header, pair, chart, likuidasi)
    ├── klines.js              ← pengambil candle bersama (screener & backtest) + deteksi rate limit
    ├── settings.js            ← panel ⚙ Indikator
    ├── overlay.js             ← canvas di atas chart + konversi waktu/harga ↔ piksel
    ├── studies.js             ← menggambar OB, QM, Fib, EMA, badge bias di chart
    ├── drawing.js             ← drawing tools
    ├── alerts.js              ← alert, toast, suara, notifikasi desktop
    ├── screener.js            ← screener bias multi-timeframe
    ├── backtest.js            ← tab Backtest: ambil data, jalankan mesin, tabel hasil
    ├── whale.js               ← whale tracker: feed aggTrade, delta, CVD, top trader, alert whale
    ├── liqzones.js            ← estimasi zona likuidasi + titik likuidasi asli
    ├── layout.js              ← minimize panel kiri & panel bawah
    └── fullscreen.js          ← chart layar penuh
tests/                         ← test mesin backtest (jalankan: node --test "tests/*.test.js", Node 20+)
```

Data yang disimpan di localStorage (prefix `bft_`): pair & interval terakhir, pengaturan indikator (`bft_ind`), gambar (`bft_draw_<PAIR>_<TF>`), hasil screener (`bft_scr_mtf`), pengaturan & riwayat alert (`bft_alert_cfg`, `bft_alert_log`), serta threshold whale per pair (`bft_whale_thr`), watchlist & override nilai alert (`bft_whale_wl`), notifikasi whale (`bft_whale_log`), periode top trader (`bft_whale_period`), status panel Whale (`bft_whale_panel`), status minimize panel bawah (`bft_bottom_min`), serta pilihan & hasil terakhir backtest (`bft_bt_cfg`, `bft_bt_last`). Untuk reset semuanya, hapus data situs di browser.
