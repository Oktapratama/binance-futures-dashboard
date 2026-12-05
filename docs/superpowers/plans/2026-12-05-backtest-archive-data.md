# Data Arsip data.binance.vision untuk Backtest — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Backtest **hanya** memakai data arsip data.binance.vision (API Binance tidak dipakai lagi untuk backtest): tombol untuk mengunduh otomatis kline USDⓈ-M Futures dari data.binance.vision (mis. BTCUSDT, bertahun-tahun, tanpa rate limit) dan tombol untuk mengimpor file CSV/ZIP sendiri; data disimpan di browser lalu dipakai backtest.

**Architecture:** Dua file baru tanpa library: `js/bt-zip.js` (ekstrak ZIP satu-file pakai `DecompressionStream("deflate-raw")` bawaan browser) dan `js/bt-data.js` (parse CSV, susun URL arsip, simpan per bulan di IndexedDB, unduh, impor). `js/backtest.js` mengganti `fetchKlines` (API `/fapi/v1/klines`) dengan `loadArchive`, dan menambah fieldset "Data arsip" untuk unduh/impor. Mode Trading tetap memakai API/WebSocket seperti sekarang. Fungsi murni dites dengan `node --test` (Node ≥ 18 punya `DecompressionStream`).

**Tech Stack:** Vanilla JS, IndexedDB, Fetch, DecompressionStream, `node --test` untuk tes.

**Spec:** Permintaan user 2026-12-05 18:09 WIB: backtest memakai data.binance.vision; di tampilan Backtest ada menu impor CSV dan tombol unduh otomatis (contoh: pair BTC). Fakta hasil cek 2026-12-05:
- Unduh lewat `https://s3-ap-northeast-1.amazonaws.com/data.binance.vision/<key>` — membalas `Access-Control-Allow-Origin: *`, jadi bisa di-`fetch` langsung dari halaman (domain amazonaws, bukan binance, sehingga tidak kena blokir DNS ISP).
- Key: `data/futures/um/monthly/klines/{SYM}/{ITV}/{SYM}-{ITV}-{YYYY-MM}.zip` dan `data/futures/um/daily/klines/{SYM}/{ITV}/{SYM}-{ITV}-{YYYY-MM-DD}.zip`. Bulanan tersedia s/d bulan lalu, harian s/d kemarin (UTC).
- Isi ZIP: satu file `.csv`, metode deflate (8). Kolom: `open_time,open,high,low,close,volume,close_time,quote_volume,count,taker_buy_volume,taker_buy_quote_volume,ignore`. File baru punya baris header, file lama (2020) tidak. Waktu dalam milidetik.

**Urutan dengan plan lain:** Kerjakan plan ini dulu, baru `2026-12-05-backtest-view-polish.md`. Keduanya menambah script sebelum `js/backtest.js`; urutan akhirnya `bt-zip.js`, `bt-data.js`, `bt-util.js`, `backtest.js`.

## Global Constraints

- Teks UI Bahasa Indonesia, gaya sama dengan form Backtest yang ada (fieldset + `label.f`).
- Tanpa library/CDN baru. Script baru dimuat sebelum `js/backtest.js`.
- Base URL arsip disimpan di `js/config.js` sebagai `ARCHIVE_BASE: "https://s3-ap-northeast-1.amazonaws.com/data.binance.vision"`.
- IndexedDB: database `bft_bt`, versi 1, object store `chunks` dengan `keyPath: "key"`, key = `${sym}|${itv}|${period}` (period `YYYY-MM`, `YYYY-MM-DD`, atau `imp-<detik open candle pertama>`).
- Bentuk Bar sama dengan `fetchKlines` lama: `{ time: detik, open, high, low, close, vol, closeT: ms }`.
- Backtest tidak memanggil API Binance sama sekali (tidak ada request ke `fapi.binance.com` dari `js/backtest.js`). Batas per backtest `MAX_BARS = 2_000_000` candle.
- Data arsip paling baru = kemarin (UTC). Tanggal "Sampai" di atas kemarin otomatis dipotong ke kemarin, dan status menyebut "data arsip s/d <tanggal>".
- Unduhan paralel maksimal 3 file.
- Logika simulasi (`buildSetups`, `simulate`, `run`, `stats`) tidak diubah.

## Review Focus

1. **Bulan baru saja berganti** (mis. tanggal 1–3): ZIP bulanan bulan lalu belum terbit (404) → otomatis ambil file harian bulan itu, bukan error.
2. **Pair belum listing di awal rentang** (mis. koin baru, rentang 2020–2026): file yang 404/403 dilewati, status menyebut "N file tidak tersedia", backtest jalan dengan data yang ada; error hanya bila tidak ada data sama sekali.
3. **Impor file dengan TF berbeda dari pilihan form** (mis. file 15m, form 1h): ditolak dengan pesan yang menyebut TF file vs TF form; tidak ada yang disimpan.
4. **Waktu mikrodetik** (arsip spot sejak 2025 memakai µs; user bisa mengimpor file seperti itu): `open_time > 1e14` dibagi 1000.
5. **IndexedDB penuh / mode private** (`QuotaExceededError` atau `indexedDB` tidak ada): pesan jelas di status; unduhan yang sudah berhasil tetap bisa dipakai di memori untuk run itu.

---

## File Structure

- Create `js/bt-zip.js` — `B.btZip.unzipFirst(buf)`.
- Create `js/bt-data.js` — parse CSV, URL arsip, IndexedDB, unduh, impor. `B.btData`.
- Create `tests/bt-zip.test.js`, `tests/bt-data.test.js`.
- Modify `js/config.js` — `ARCHIVE_BASE`.
- Modify `index.html` — load script baru.
- Modify `js/backtest.js` — hapus `fetchKlines`, `cache`, `PAGE`, `MAX_REQ`, `REST`; fieldset "Data arsip"; `start()` memakai `loadArchive`.
- Modify `css/style.css` — daftar data tersimpan, progress.

Pola modul (sama untuk kedua file baru): IIFE, `const B = typeof window !== "undefined" ? (window.BFT = window.BFT || {}) : {};`, di akhir `if (typeof module !== "undefined") module.exports = B.btXxx;`.

---

### Task 1: Ekstrak ZIP di browser (`js/bt-zip.js`)

**Files:**
- Create: `js/bt-zip.js`, `tests/bt-zip.test.js`

**Interfaces:**
- Produces: `B.btZip.unzipFirst(buf: ArrayBuffer | Uint8Array) => Promise<{ name: string, text: string }>` — baca End Of Central Directory (signature `0x06054b50`, cari mundur dari akhir), ambil entri pertama yang berakhiran `.csv` dari central directory (`0x02014b50`), lompat ke local header (`0x04034b50`) untuk offset data. Metode 0 = salin, 8 = `new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text()`. Metode lain / signature salah → `throw new Error("ZIP tidak didukung")`.

- [ ] **Step 1: Tulis tes gagal.** Fixture ZIP asli (3 baris BTCUSDT-1h-2024-01 + header, dibuat dengan Python `zipfile`, deflate):
```js
const FIX = "UEsDBBQAAAAIAEhZhV2rMUqV/gAAAN8BAAAWAAAAQlRDVVNEVC0xaC0yMDI0LTAxLmNzdlWQW04DMQxF/7sWK3L8zmoqQKO2ojRQZkDsHk8nI4S/bq4fx05/n27H+fI2QU8F58vpDNf+DS/X/jnBV78umXo8tqqPpc/Tcff7cpthfnqd7sfn5We3/4x/1ZfTrd+nQ3UUNCdcA4S4SnkIQy60CopWbBWajiKEaCviDo9WR29rAGurzVi0YHg1iCAPEAsvzQ1qa8gcaCVIUAEPoz128hgvFEzbCmJDmOQQhIbCRWodZOFBDm2OaK0QEVuWsVYQDy7BAYRSAzWoOHGutJNFdvIYn8JtE8o4yIRFUphyyW8a5O3klkcFEZrUwkK1gZLmBVTTIG3QambdNcHBmOBfUEsBAhQDFAAAAAgASFmFXasxSpX+AAAA3wEAABYAAAAAAAAAAAAAAIABAAAAAEJUQ1VTRFQtMWgtMjAyNC0wMS5jc3ZQSwUGAAAAAAEAAQBEAAAAMgEAAAAA";
test("unzip fixture arsip", async () => {
  const { name, text } = await unzipFirst(Buffer.from(FIX, "base64"));
  assert.equal(name, "BTCUSDT-1h-2024-01.csv");
  const lines = text.trim().split("\n");
  assert.equal(lines.length, 4);
  assert.ok(lines[0].startsWith("open_time,open,high"));
  assert.ok(lines[3].startsWith("1704074400000,42647.90,42676.90,42530.00,42620.40"));
});
test("bukan zip", async () => { await assert.rejects(unzipFirst(new Uint8Array([1, 2, 3])), /ZIP tidak didukung/); });
```
- [ ] **Step 2:** `node --test tests/bt-zip.test.js` → FAIL (module tidak ada).
- [ ] **Step 3:** Implement `js/bt-zip.js`.
- [ ] **Step 4:** `node --test tests/bt-zip.test.js` → 2 PASS.
- [ ] **Step 5:** `git add js/bt-zip.js tests/bt-zip.test.js && git commit -m "feat(backtest): ekstrak ZIP arsip tanpa library"`

---

### Task 2: Parse CSV, URL arsip, deteksi TF (`js/bt-data.js`, bagian murni)

**Files:**
- Create: `js/bt-data.js`, `tests/bt-data.test.js`

**Interfaces:**
- Consumes: `TA.SEC` dari `js/core.js` (di Node tes, salin peta `{ "1m":60,"5m":300,"15m":900,"1h":3600,"4h":14400,"1d":86400 }` sebagai default bila `B.ta` tidak ada).
- Produces (`B.btData.*`):
  - `parseKlineCsv(text: string) => { bars: Bar[], bad: number }` — lewati baris pertama bila kolom 1 bukan angka; baris kosong diabaikan; baris dengan < 6 kolom atau angka tidak valid → `bad++`; `open_time > 1e14` → /1000; `time = Math.floor(ms/1000)`; `closeT` dari kolom 7 (juga dinormalisasi); hasil diurutkan by `time`, duplikat dibuang.
  - `inferInterval(bars: Bar[]) => string | null` — median selisih `time` berurutan dicocokkan ke `TA.SEC`; `null` bila < 2 bar atau tidak cocok.
  - `parseArchiveName(name: string) => { sym, itv, period } | null` — regex `^([A-Z0-9]+)-(\d+[mhdw])-(\d{4}-\d{2}(?:-\d{2})?)\.(csv|zip)$`.
  - `archivePlan(sym, itv, fromMs, toMs, nowMs) => Array<{ period, url, kind: "monthly"|"daily" }>` — semua waktu UTC. Bulan yang selesai sebelum bulan berjalan → 1 item `monthly`; bulan berjalan → item `daily` per hari dari max(awal bulan, hari `fromMs`) s/d min(kemarin, hari `toMs`). URL = `${ARCHIVE_BASE}/data/futures/um/${kind}/klines/${sym}/${itv}/${sym}-${itv}-${period}.zip`. `ARCHIVE_BASE` dari `window.DASH_CONFIG` bila ada, default konstanta di Global Constraints.
  - `dailyPlanForMonth(sym, itv, period: "YYYY-MM", fromMs, toMs, nowMs)` — dipakai untuk fallback Review Focus #1; bentuk item sama.
  - `mergeBars(chunks: Bar[][], fromMs, toMs) => Bar[]` — gabung, urut, buang duplikat `time`, saring `time*1000` di `[fromMs, toMs)`.

- [ ] **Step 1: Tulis tes gagal** (`tests/bt-data.test.js`):
```js
const H = "open_time,open,high,low,close,volume,close_time,quote_volume,count,taker_buy_volume,taker_buy_quote_volume,ignore";
const R = (ms) => `${ms},1,2,0.5,1.5,10,${ms + 3599999},0,0,0,0,0`;
test("csv dengan & tanpa header sama", () => {
  const a = parseKlineCsv([H, R(1704067200000), R(1704070800000)].join("\n"));
  const b = parseKlineCsv([R(1704067200000), R(1704070800000)].join("\r\n"));
  assert.deepEqual(a, b);
  assert.deepEqual(a.bars[0], { time: 1704067200, open: 1, high: 2, low: 0.5, close: 1.5, vol: 10, closeT: 1704070799999 });
});
test("mikrodetik dinormalisasi, baris rusak dihitung", () => {
  const r = parseKlineCsv([`1704067200000000,1,2,0.5,1.5,10,1704070799999999`, "x,y", ""].join("\n"));
  assert.equal(r.bars[0].time, 1704067200); assert.equal(r.bad, 1);
});
test("inferInterval", () => {
  const { bars } = parseKlineCsv([0, 1, 2, 3].map((i) => R(1704067200000 + i * 3600000)).join("\n"));
  assert.equal(inferInterval(bars), "1h"); assert.equal(inferInterval(bars.slice(0, 1)), null);
});
test("parseArchiveName", () => {
  assert.deepEqual(parseArchiveName("BTCUSDT-1h-2024-01.zip"), { sym: "BTCUSDT", itv: "1h", period: "2024-01" });
  assert.deepEqual(parseArchiveName("ETHUSDT-15m-2026-12-03.csv"), { sym: "ETHUSDT", itv: "15m", period: "2026-12-03" });
  assert.equal(parseArchiveName("data saya.csv"), null);
});
test("archivePlan: bulan lalu bulanan, bulan berjalan harian s/d kemarin", () => {
  const now = Date.UTC(2026, 11, 5, 11);   // 5 Des 2026
  const p = archivePlan("BTCUSDT", "1h", Date.UTC(2026, 9, 15), now, now);
  assert.deepEqual(p.map((x) => x.period), ["2026-10", "2026-11", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]);
  assert.equal(p[0].url, "https://s3-ap-northeast-1.amazonaws.com/data.binance.vision/data/futures/um/monthly/klines/BTCUSDT/1h/BTCUSDT-1h-2026-10.zip");
  assert.equal(p[2].kind, "daily");
});
test("mergeBars buang duplikat & saring rentang", () => {
  const b = (t) => ({ time: t, open: 1, high: 1, low: 1, close: 1, vol: 1, closeT: 0 });
  assert.deepEqual(mergeBars([[b(3), b(1)], [b(2), b(3)], [b(9)]], 1000, 4000).map((x) => x.time), [1, 2, 3]);
});
```
- [ ] **Step 2:** `node --test tests/bt-data.test.js` → FAIL.
- [ ] **Step 3:** Implement fungsi murni di `js/bt-data.js`.
- [ ] **Step 4:** `node --test tests/` → semua PASS.
- [ ] **Step 5:** `git add js/bt-data.js tests/bt-data.test.js && git commit -m "feat(backtest): parser CSV arsip & rencana URL data.binance.vision"`

---

### Task 3: Penyimpanan IndexedDB, unduh arsip, impor file

**Files:**
- Modify: `js/bt-data.js`, `js/config.js`, `index.html`

**Interfaces:**
- Consumes: Task 1 `unzipFirst`; Task 2 semua fungsi.
- Produces (`B.btData.*`, semuanya async):
  - `db.get(key) => chunk | undefined`, `db.put(chunk)`, `db.list() => Array<{ sym, itv, chunks, bars, from: detik, to: detik }>` (dikelompokkan per sym|itv), `db.remove(sym, itv)`. Chunk = `{ key, sym, itv, period, bars: number[][] }` dengan baris `[time, open, high, low, close, vol]` (hemat ruang; `closeT` dihitung ulang = `(time + TA.SEC[itv]) * 1000 - 1`).
  - `loadArchive(sym, itv, fromMs, toMs, { download: boolean, onProg(done, total, info) }) => Promise<{ bars: Bar[], missing: string[], fetched: number }>` — untuk tiap item `archivePlan`: ada di DB → pakai; tidak ada & `download` → fetch (3 paralel), status 404/403 → `missing`; item `monthly` milik bulan tepat sebelum bulan berjalan yang 404 → ganti dengan `dailyPlanForMonth` (Review Focus #1); hasil unzip → `parseKlineCsv` → `db.put`. Gagal `db.put` (quota) → tetap dipakai di memori, `info.warn = "Penyimpanan browser penuh…"` (Review Focus #5). Fetch error jaringan → throw `"Arsip Binance tidak bisa diakses (<pesan>)."`. Tanpa data sama sekali → throw `"Tidak ada data arsip untuk ${sym} ${itv} di rentang ini."`. Estimasi `(toMs - fromMs) / (TA.SEC[itv]*1000)` lebih dari `MAX_BARS` → throw **sebelum** mengunduh apa pun, dengan saran memperpendek rentang / TF lebih besar. Chunk yang ditambahkan juga mencakup import (`imp-*`) dengan sym|itv sama.
  - `importFiles(files: File[], fallback: { sym, itv }) => Promise<{ sym, itv, files: number, bars: number, bad: number }>` — `.zip` → `unzipFirst`, `.csv` → `file.text()`. sym/itv dari `parseArchiveName` nama file bila cocok, selain itu `fallback`. `inferInterval` ≠ itv → throw `"File <nama> berisi data ${tfFile}, sedangkan TF yang dipilih ${itv}."` sebelum apa pun disimpan (Review Focus #3). Semua file harus satu sym|itv, kalau tidak throw. Period = dari nama file, atau `imp-<time bar pertama>`.

- [ ] **Step 1:** Tambah `ARCHIVE_BASE` ke `js/config.js`; tambah `<script src="js/bt-zip.js">` dan `<script src="js/bt-data.js">` sebelum `js/backtest.js`.
- [ ] **Step 2:** Implement `db`, `loadArchive`, `importFiles`. IndexedDB dibuka malas (pertama kali dipakai); `indexedDB` tidak ada → semua `db.*` jadi no-op dan `loadArchive` tetap jalan di memori.
- [ ] **Step 3:** `node --test tests/` → masih PASS (fungsi murni tidak berubah).
- [ ] **Step 4: Cek manual di console browser** (halaman dashboard terbuka, Secure DNS/WARP tidak diperlukan untuk amazonaws):
  - `await BFT.btData.loadArchive("BTCUSDT","1h",Date.UTC(2024,0,1),Date.UTC(2024,3,1),{download:true,onProg:console.log})` → `bars.length` = 2184, `missing` = [], `fetched` = 3.
  - Ulangi baris yang sama → `fetched` = 0 (dari IndexedDB), tab Network kosong.
  - `await BFT.btData.loadArchive("BTCUSDT","1h",Date.UTC(2018,0,1),Date.UTC(2020,1,1),{download:true})` → `missing` berisi 2018-01 … 2019-12 (arsip bulanan BTCUSDT 1h dimulai 2020-01, dicek 2026-12-05), bars hanya Januari 2020, tidak throw (Review Focus #2).
  - `await BFT.btData.db.list()` menampilkan BTCUSDT 1h.
- [ ] **Step 5:** `git add -A js index.html && git commit -m "feat(backtest): unduh arsip data.binance.vision & impor CSV/ZIP ke IndexedDB"`

---

### Task 4: Backtest pindah ke arsip + menu "Data arsip"

**Files:**
- Modify: `js/backtest.js` (`DEF`, `loadCfg`, `renderForm`, `readForm`, `init`, `start`), `css/style.css`

**Interfaces:**
- Consumes: `B.btData.loadArchive`, `importFiles`, `db.list`, `db.remove` (Task 3).
- Produces: `cfg.autoDl: boolean` (default `true`), tersimpan di `bft_bt_cfg`. Tidak ada `cfg.src`.

- [ ] **Step 1:** Hapus `fetchKlines`, `cache`, `sleep` (bila tak terpakai lagi), `PAGE`, `MAX_REQ`, `REST` dari `js/backtest.js`. Ubah teks `.warn-note` panel Backtest di `index.html`: tambahkan "Data: arsip resmi data.binance.vision (USDⓈ-M Futures), tersedia s/d kemarin (UTC)."
- [ ] **Step 2:** `renderForm()`: fieldset baru **"Data arsip"** tepat setelah fieldset "Data":
  - Checkbox `#btAutoDl` "Unduh otomatis yang belum ada"; tombol `#btDl` "⭳ Unduh data" (unduh rentang/pair/TF di form tanpa menjalankan backtest); tombol `#btImp` "📂 Impor CSV/ZIP" yang membuka `<input type="file" id="btImpFile" accept=".csv,.zip" multiple hidden>`; div `#btStore` berisi daftar data tersimpan, satu baris per sym|itv: `BTCUSDT 1h · 52.584 candle · 01/01/20–04/12/26` + tombol ✕ (hapus) — klik baris mengisi Pair & TF form.
  - Tombol quick range menjadi `30h, 90h, 1th, 3th, Maks` (`Maks` = dari 2020-01-01); "Sampai" diisi kemarin.
- [ ] **Step 3:** `start()`: `to` dipotong ke akhir kemarin UTC; `loadArchive(c.sym, c.itv, from, to, { download: c.autoDl, onProg })`; status progres `"Mengunduh arsip… 12/36 file (BTCUSDT-1h-2023-01)"`; setelah selesai status menambah `· N file tidak tersedia` bila `missing.length` dan `info.warn` bila ada.
- [ ] **Step 4:** `#btDl` memanggil `loadArchive(..., { download: true })` lalu refresh `#btStore`; `#btImpFile` `change` → `importFiles([...files], { sym: form pair, itv: form TF })` → status `"Impor 3 file BTCUSDT 1h: 2.184 candle (0 baris rusak)."`, refresh `#btStore`, set form pair/TF ke hasil impor. Error apa pun → `status('<span class="down">…</span>')`. Tombol dinonaktifkan selama `running`.
- [ ] **Step 5:** CSS untuk `#btStore` (baris kecil 11px, hover `--panel2`, ✕ warna `--muted` → `down` saat hover) dan baris tombol data arsip (`.bt-quick` dipakai ulang).
- [ ] **Step 6: Cek manual.**
  - BTCUSDT 1h, tombol **Maks** → Jalankan: progres per file tampil, backtest selesai dengan ±60rb candle; kurva ekuitas & tabel terisi. Jalankan lagi → langsung (dari cache).
  - BTCUSDT 1m rentang **Maks** (≈3,6 juta candle) → pesan batas `MAX_BARS` langsung, tanpa unduhan di tab Network.
  - Unduh 5 file 15m dari situs data.binance.vision secara manual, Impor dengan form TF 1h → ditolak dengan pesan TF (Review Focus #3). Ganti form ke 15m (atau biarkan nama file menentukan) → impor sukses, muncul di daftar data tersimpan, backtest jalan.
  - Klik ✕ di daftar → data hilang dari daftar; Jalankan dengan "Unduh otomatis" dimatikan → pesan "Tidak ada data arsip…".
  - Tab Network selama backtest: tidak ada request ke `fapi.binance.com` dari backtest, hanya ke `s3-ap-northeast-1.amazonaws.com`.
  - "Sampai" diisi hari ini → status menyebut data s/d kemarin, tidak error.
  - Reload: centang auto-unduh tetap. Kembali ke mode Trading: chart live, harga, WebSocket tetap jalan.
- [ ] **Step 7:** `node --test tests/` → PASS.
- [ ] **Step 8:** `git commit -am "feat(backtest): backtest pakai arsip data.binance.vision, unduh otomatis & impor CSV"`

---

## Di luar cakupan

- Verifikasi file `.CHECKSUM` (SHA-256) dari arsip.
- Data spot / COIN-M, dan data selain kline (aggTrades, funding, OI).
- Daftar pair dari listing S3 (pair diambil dari daftar pair dashboard yang sudah ada).
