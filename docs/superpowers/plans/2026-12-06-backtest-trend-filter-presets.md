# Filter Tren + Preset Setting di Backtest — Implementation Plan

> For agentic workers: REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Backtest punya (1) **filter tren** opsional yang hanya mengizinkan setup searah tren, dan (2) **tombol preset** yang mengisi form dengan setting hasil riset 6 Des 2026 ("BOS 4h – stabil", "FVG 4h – winrate", "Bawaan").

**Architecture:** Filter tren adalah fungsi murni `trendFilter(bars, setups, opt)` di file baru `js/bt-trend.js` (`B.btTrend`), dipanggil di `run()` setelah daftar setup final (tunggal/kombinasi) dibentuk dan sebelum `simulate()`. Untuk "EMA TF besar" candle di-resample dari data yang sama (tanpa unduhan tambahan) dan hanya candle TF besar yang sudah close yang dipakai. Preset adalah objek konstanta di `js/backtest.js` yang ditimpakan ke `cfg` lalu form di-render ulang.

**Tech Stack:** Vanilla JS, `node --test` (sebut nama file di Windows).

**Spec:** Permintaan user 6 Des 2026: winrate masih rendah dan kalah beruntun masih banyak; pilihan "Filter tren + preset setting". Sumber angka preset: `analisa/2026-12-06-optimasi-setting-backtest.md` (sweep 2.880 setting, BTC/ETH/SOL/BNB, pilih 2022–2024, uji 2025–2026).

## Global Constraints

- Default `bft_bt_cfg` baru: `trend: { mode: "off", len: 200, htf: "1d" }`. `mode`: `"off" | "ema" | "cross" | "htf"`. Default `"off"` supaya hasil lama tidak berubah.
- Filter dievaluasi di candle `i = avail − 1` (candle terakhir yang sudah close saat setup tersedia). Tanpa lookahead.
- Setup yang dibuang filter dihitung di `counts.trendSkip` dan disebut di ringkasan ("N setup dibuang filter tren").
- Preset tidak mengubah Pair, Dari, Sampai, Data arsip, dan Biaya per sisi.
- Teks UI Bahasa Indonesia. Tanpa library baru. `js/bt-trend.js` dimuat sebelum `js/backtest.js`.

## Definisi filter tren

- `"ema"`: long hanya bila `close[i] > EMA(len)[i]`, short hanya bila `close[i] < EMA(len)[i]`. EMA pakai `TA.ema` (SMA sebagai nilai awal). Bila EMA belum ada (`NaN`, candle awal) → setup dibuang.
- `"cross"`: long hanya bila `EMA50[i] > EMA200[i]`, short sebaliknya. (`len` tidak dipakai.)
- `"htf"`: data di-resample ke TF besar `htf` (`"4h"` atau `"1d"`, harus lebih besar dari TF form; kalau tidak, form menampilkan pesan dan filter dianggap `"off"`). Candle HTF dikelompokkan dengan `Math.floor(time / TA.SEC[htf])`. Di candle `i`, yang dipakai hanya candle HTF yang **sudah close** (grup sebelum grup candle `i`). Long hanya bila close HTF terakhir yang sudah close > EMA(len) HTF di candle itu; short sebaliknya.

## Preset

| Tombol | Isi (selain field yang tidak disentuh) | Keterangan (tooltip) |
|---|---|---|
| **BOS 4h – stabil** | TF `4h`; hanya `bos` aktif: pivot 8, kinds `"bos"`; RR 2; buffer SL 0,6; tunggu 24; trend `off`; combo `single`; Maks. 1 posisi = true; side `all` | "Riset 6 Des 2026, 4 pair: WR ±38%, +0,11–0,14R/trade, kalah beruntun maks 8–10" |
| **FVG 4h – winrate** | TF `4h`; hanya `fvg` aktif: minGap 1,0, entry `"edge"`; RR 1,5; buffer SL 0,6; tunggu 12; trend `ema` len 200; combo `single`; Maks. 1 posisi = true; side `all` | "Riset 6 Des 2026, 4 pair: WR ±44%, kalah beruntun maks ±7–11, untung tipis" |
| **Bawaan** | Semua field = `DEF` | "Kembali ke setting awal" |

## Review Focus

1. **Filter `htf` memakai candle HTF yang belum close** (lookahead): di candle jam 05:00 pada TF 1h, bias 1d harus berasal dari candle harian kemarin, bukan hari ini.
2. **`htf` lebih kecil/sama dengan TF form** (mis. form 4h, htf 4h): tidak crash; pesan "TF filter harus lebih besar dari TF backtest" dan filter dianggap off.
3. **Data pendek** (< len candle, mis. 30 hari di 1d dengan EMA200): semua setup dibuang, status menyebut "N setup dibuang filter tren", tidak error.
4. **Preset lalu reload**: setting preset tersimpan di `bft_bt_cfg`; Pair & tanggal tidak berubah.
5. **Mode Kombinasi + filter tren**: filter diterapkan ke setup kombinasi juga (berdasarkan `dir` dan `avail` kombinasi).

---

## File Structure

- Create `js/bt-trend.js` — `B.btTrend.trendFilter`, `B.btTrend.resampleCloses` (pola IIFE + `module.exports` seperti `js/bt-util.js`; di Node pakai `require("../js/core.js")`-style shim atau salin `TA.ema` bila `B.ta` tidak ada).
- Create `tests/bt-trend.test.js`.
- Modify `index.html` — script tag `js/bt-trend.js` sebelum `js/backtest.js`.
- Modify `js/backtest.js` — `DEF.trend`, fieldset "Filter tren", fieldset/baris "Preset", `run()`, status/ringkasan.
- Modify `css/style.css` — baris tombol preset (pakai ulang `.bt-quick`).

---

### Task 1: Fungsi filter tren + tes

**Files:** Create `js/bt-trend.js`, `tests/bt-trend.test.js`

**Interfaces (Produces):**
- `resampleCloses(bars, htfSec) => { groupOf: number[], closes: number[] }` — `groupOf[i]` = index grup HTF candle `i`; `closes[g]` = close candle terakhir grup `g`.
- `trendFilter(bars, setups, opt: { mode, len, htf, itvSec }) => { kept: Setup[], skipped: number }`. `mode "off"` → `{ kept: setups, skipped: 0 }` (array yang sama).

- [ ] Step 1: Tulis tes gagal. Helper `const K = (t, c) => ({ time: t, open: c, high: c, low: c, close: c })`, `const S = (dir, avail) => ({ setup: "OB", dir, avail, entry: 1, sl: 0 })`.
```js
test("ema: long di atas EMA, short di bawah, NaN dibuang", () => {
  const bars = Array.from({ length: 10 }, (_, i) => K(i * 3600, i < 5 ? 10 : 20)); // naik di candle 5
  const r = trendFilter(bars, [S(1, 8), S(-1, 8), S(1, 2)], { mode: "ema", len: 3, itvSec: 3600 });
  assert.deepEqual(r.kept.map((s) => [s.dir, s.avail]), [[1, 8]]);
  assert.equal(r.skipped, 2);
});
test("cross memakai EMA50 vs EMA200", () => {
  const up = Array.from({ length: 260 }, (_, i) => K(i * 3600, 100 + i));
  const r = trendFilter(up, [S(1, 250), S(-1, 250)], { mode: "cross", len: 200, itvSec: 3600 });
  assert.deepEqual(r.kept.map((s) => s.dir), [1]);
});
test("htf hanya memakai candle HTF yang sudah close", () => {
  // 1h bars, htf 1d (86400). Hari 0..2 close 10, hari 3 close 30 (naik), hari 4 jam pertama.
  const bars = [];
  for (let d = 0; d < 5; d++) for (let h = 0; h < 24; h++) bars.push(K(d * 86400 + h * 3600, d < 3 ? 10 : d === 3 ? 30 : 5));
  const { groupOf, closes } = resampleCloses(bars, 86400);
  assert.equal(groupOf[3 * 24 + 5], 3); assert.deepEqual(closes, [10, 10, 10, 30, 5]);
  // setup di hari 3 jam 06 (avail-1 = 3*24+5): HTF close terakhir yang sudah close = hari 2 (10), EMA(2) = 10 -> long dibuang (tidak > EMA)
  const r1 = trendFilter(bars, [S(1, 3 * 24 + 6)], { mode: "htf", len: 2, htf: "1d", itvSec: 3600 });
  assert.equal(r1.kept.length, 0);
  // setup di hari 4 jam 01: HTF terakhir close = hari 3 (30) > EMA(2) hari 0..3 -> long lolos
  const r2 = trendFilter(bars, [S(1, 4 * 24 + 1)], { mode: "htf", len: 2, htf: "1d", itvSec: 3600 });
  assert.equal(r2.kept.length, 1);
});
test("off mengembalikan array yang sama", () => {
  const s = [S(1, 3)]; const r = trendFilter([], s, { mode: "off" });
  assert.equal(r.kept, s); assert.equal(r.skipped, 0);
});
```
- [ ] Step 2: `node --test tests/bt-trend.test.js` → FAIL.
- [ ] Step 3: Implement `js/bt-trend.js` sesuai "Definisi filter tren". Untuk `"htf"`, EMA dihitung atas `closes` HTF; nilai di candle `i` = EMA grup `groupOf[i] − 1` dan close grup `groupOf[i] − 1`.
- [ ] Step 4: `node --test tests/bt-trend.test.js` → 4 PASS; semua tes lain per nama file → PASS.
- [ ] Step 5: commit "feat(backtest): filter tren (EMA, EMA50/200, EMA TF besar) + tes"

---

### Task 2: Filter tren di form dan di `run()`

**Files:** Modify `index.html`, `js/backtest.js`

**Interfaces:** Consumes `B.btTrend.trendFilter` (Task 1). Produces `cfg.trend`.

- [ ] Step 1: Script tag `js/bt-trend.js` sebelum `js/backtest.js`.
- [ ] Step 2: Fieldset baru **"Filter tren"** setelah "Kombinasi": "Mode" (Tanpa filter / Harga vs EMA / EMA50 vs EMA200 / EMA TF besar), "Panjang EMA" (10–400, default 200; disembunyikan saat mode EMA50/200), "TF besar" (4h / 1d; hanya tampil di mode EMA TF besar). Tooltip mode: "Hanya ambil long saat tren naik dan short saat tren turun".
- [ ] Step 3: `run()`: setelah `setups` final dibentuk, `const tf = B.btTrend.trendFilter(bars, setups, { ...c.trend, itvSec: TA.SEC[c.itv] })`; simulasikan `tf.kept`; `counts.trendSkip = tf.skipped`. Bila `mode === "htf"` dan `TA.SEC[htf] <= TA.SEC[itv]` → status peringatan "TF filter harus lebih besar dari TF backtest", filter dianggap off (Review Focus #2).
- [ ] Step 4: Ringkasan: baris info setup menambah "· N dibuang filter tren" bila > 0.
- [ ] Step 5: Cek manual (arsip):
  - Mode "Tanpa filter" → hasil identik dengan sebelum perubahan (BTCUSDT 1h, rentang sama).
  - BTCUSDT 4h, 01/01/2022–31/12/2024, setting preset FVG 4h (isi manual dulu bila Task 3 belum ada) dengan "Harga vs EMA" 200 → **74 trade, WR 39,2%, total −3,42R, kalah beruntun maks 9** (angka dari harness riset; selisih ±1 trade masih wajar karena batas tanggal).
  - TF 1h + "EMA TF besar" 1d → jalan, jumlah trade turun, tidak error. TF 1d + htf 1d → pesan Review Focus #2.
  - Rentang 30 hari di 1d dengan EMA 200 → semua dibuang, pesan jelas (Review Focus #3).
- [ ] Step 6: Semua tes per nama file → PASS.
- [ ] Step 7: commit "feat(backtest): filter tren di form dan simulasi"

---

### Task 3: Tombol preset

**Files:** Modify `js/backtest.js`, `css/style.css`

**Interfaces:** Consumes `DEF`, `cfg`, `renderForm`, `readForm`, `B.store`.

- [ ] Step 1: Konstanta `PRESETS = { bos4h: {...}, fvg4h: {...}, def: null }` persis seperti tabel Preset. Fungsi `applyPreset(id)`: `readForm()` dulu, simpan `sym, from, to, autoDl, fee`, lalu `cfg = id === "def" ? clone(DEF) : deepMerge(clone(DEF), PRESETS[id])`, kembalikan field yang disimpan, `B.store.set("bt_cfg", cfg)`, `renderForm()`, isi ulang pair picker, status "Preset <nama> dipakai. Klik Jalankan."
- [ ] Step 2: Baris preset di paling atas form (sebelum fieldset "Data"): label "Preset", tiga tombol `.btn` di `.bt-quick` dengan tooltip dari tabel.
- [ ] Step 3: Cek manual:
  - BTCUSDT 4h, 01/01/2022–31/12/2024, klik **BOS 4h – stabil** → Jalankan → **45 trade, WR 33,3%, total −0,72R, kalah beruntun maks 10**. ETHUSDT rentang sama → **45 trade, WR 44,4%, +14,47R, kalah beruntun 4**.
  - Klik **FVG 4h – winrate** → form: hanya FVG tercentang, gap 1, Tepi gap, RR 1,5, filter "Harga vs EMA" 200; Pair & tanggal tidak berubah (Review Focus #4). Reload → tetap.
  - Klik **Bawaan** → form kembali ke default.
- [ ] Step 4: Semua tes per nama file → PASS.
- [ ] Step 5: commit "feat(backtest): tombol preset BOS 4h, FVG 4h, bawaan"

---

## Di luar cakupan

- Optimasi otomatis parameter di dashboard.
- Filter sesi (jam trading), volatilitas, atau volume.
- Bias dari struktur (BOS/CHoCH) di TF besar; plan ini memakai EMA.
