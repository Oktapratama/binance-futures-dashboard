# Berdvills Terminal: Rename, Minimize Panel Bawah, Backtest — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ganti nama jadi Berdvills Terminal, buat panel bawah bisa di-minimize, dan tambah tab Backtest yang menghitung winrate tiap kondisi indikator (QM, OB, Golden Pocket, BOS/CHoCH, Bias) beserta kombinasinya di Top 50 pair.

**Architecture:** Vanilla JS tanpa build step; semua modul adalah IIFE yang menempel ke `window.BFT`. Mesin backtest dibuat sebagai modul **murni** (tanpa DOM/fetch): `js/backtest/engine.js` me-*replay* candle satu per satu dan menghasilkan sinyal tanpa lookahead, `js/backtest/stats.js` mensimulasikan trade dan mengagregasi hasil. UI (`js/backtest.js`) mengambil data lewat modul bersama `js/klines.js`, menjalankan mesin per pair secara bertahap (tanpa Web Worker, karena dashboard juga dipakai lewat `file://`), lalu merender tabel.

**Tech Stack:** HTML/CSS/JS vanilla, TradingView Lightweight Charts 4.2 (sudah ada), Binance REST `/fapi/v1/klines`. Test: `node --test` bawaan Node 24 (tanpa dependency, tanpa package.json).

**Spec:** prompt final di percakapan (Tugas 1–3), diringkas di Global Constraints di bawah.

## Global Constraints

- Nama: "Berdvills Terminal"; brand topbar `BERDVILLS` + `<span>TERMINAL</span>` dengan class `.brand` yang sama.
- Prefix localStorage tetap `bft_`. Key baru: `bft_bottom_min`, `bft_bt_cfg`, `bft_bt_last`.
- Pair: Top 50 USDT-M perpetual berdasarkan volume 24 jam (`qv`).
- TF entry yang bisa dipilih: `15m`, `1h`, `4h`. Pemetaan TF atas: `15m→1h`, `1h→4h`, `4h→1d`.
- Histori: 1500 candle per pair per TF (bobot API 10 per request) → jeda antar request `BACKTEST_DELAY_MS = 500`.
- Jendela kombinasi: pilihan 1 / 3 / 5 candle, default 3.
- SL: titik invalidasi ± `0.2 × ATR(14)`; skip jika jarak SL > `3 × ATR(14)`.
- TP: RR 1:2. Expired: tidak kena TP/SL dalam 50 candle. TP dan SL di candle yang sama = LOSS.
- Winrate % = Win / (Win + Loss) × 100. Minimal sampel default 20 (dihitung dari Win + Loss).
- Indikator memakai pengaturan aktif `B.settings.get()` (pivot OB/QM/Fib, mitigasi) — sama dengan chart.
- Semua teks UI berbahasa Indonesia, mengikuti gaya yang ada.
- **Jangan commit** sampai user memeriksa. Setiap akhir Tugas (1, 2, 3) ada checkpoint: berhenti dan minta user cek.

## Keputusan desain (berlaku untuk semua task)

- **Waktu sinyal.** Semua zona dievaluasi pada candle `t` memakai keadaan yang diketahui di akhir candle `t-1`. Entry = `close[t]`.
- **Kapan pola "diketahui".** Pivot pada indeks `i` baru ada di `t ≥ i + pivotLen`. OB diketahui di candle break (`breakI`). QM diketahui saat swing ke-4 (`d`) terkonfirmasi.
- **Sentuhan pertama.** Satu zona (OB/QM) atau satu leg fib (Golden Pocket) menghasilkan **maksimal satu** sinyal per arah: candle pertama setelah zona diketahui yang rentang high–low-nya beririsan dengan zona, dan zona belum ter-mitigasi/invalid di akhir candle itu.
- **Arah.** OB/QM bullish dan fib leg naik (`dir = 1`) = Long; sebaliknya Short. BOS/CHoCH naik = Long. Bias: skor naik melewati `+3` = Long, turun melewati `−3` = Short (transisi, bukan setiap candle).
- **SL per kondisi** (sudah termasuk buffer `0.2 × ATR[t]`): QM → harga head (`pts[2]`); OB → `bottom` (Long) / `top` (Short); GP → level 0.786 fib; BOS & Bias → swing low/high terakhir yang terkonfirmasi.
- **Kombinasi** (`qm+gp`, `ob+gp`, `qm+ob`, `qm+ob+gp`) terpicu pada candle `t` jika salah satu komponen bersinyal di `t` dan semua komponen lain bersinyal **searah** di `[t − W + 1, t]`. Maksimal satu pemicu per (kombinasi, arah, t). SL = SL komponen yang paling jauh dari entry.
- **Filter** `+ema` (Long: `close > EMA200`, Short: `close < EMA200`; gagal bila EMA200 belum ada) dan `+htf` (label bias candle TF atas terakhir yang **sudah close** saat entry close = Bullish untuk Long / Bearish untuk Short) diterapkan ke ke-9 kondisi → total 27 kondisi × 2 arah.
- **Candle terakhir** dari REST belum close → dibuang sebelum backtest.
- **Trade "open"** (data habis sebelum 50 candle dan belum kena TP/SL) dibuang dan tidak dihitung di kolom mana pun.
- **Avg R** = (2·Win − Loss) / (Win + Loss). **Profit factor** = 2·Win / Loss (tampil `∞` bila Loss = 0).
- **Muncul (n)** = Win + Loss + Expired + Skip.

## Review Focus

1. **Candle live yang belum close** ikut terhitung dan memunculkan sinyal palsu → harus dibuang (`closedBars`, test di Task 4).
2. **Close di candle entry sudah melewati SL** (mis. GP disentuh lalu close di bawah 0.786) → harus `skip`, bukan langsung LOSS (test di Task 4).
3. **Trade di ujung data** yang belum selesai → `open`, dibuang dari semua hitungan (test di Task 4).
4. **Pair listing baru** dengan candle sedikit (< 250) → TF itu dilewati tanpa error, dicatat di status (test `replay` dengan 30 candle di Task 3).
5. **Data TF atas belum mencakup waktu entry** (1d pendek, atau entry sebelum candle HTF pertama close) → filter `+htf` gagal (tidak ada trade), bukan crash atau memakai candle HTF yang belum close (test `htfLookup` di Task 4).

---

### Task 1: Rename jadi Berdvills Terminal

**Files:**
- Modify: `index.html:6` (`<title>`), `index.html:13` (`.brand`)
- Modify: `js/app.js:1` (komentar), `js/app.js:234` (`document.title`)
- Modify: `README.md:1`

- [ ] **Step 1:** `<title>Berdvills Terminal</title>`; brand `<div class="brand">BERDVILLS<span>TERMINAL</span></div>`; `document.title = \`${fmtPrice(p.price)} ${state.symbol} | Berdvills Terminal\``; README `# Berdvills Terminal`.
- [ ] **Step 2: Verifikasi.** Run: `grep -rn "Futures Terminal\|FUTURES<span" index.html js README.md` → Expected: tidak ada hasil. Prefix `bft_` di `js/core.js` tidak berubah.

---

### Task 2: Minimize panel bawah

**Files:**
- Modify: `js/layout.js` (tambah minimize bawah, pola sama dengan `left_min`)
- Modify: `js/alerts.js:304-321` (`showBottomTab` jadi generik)
- Modify: `index.html` (atribut `data-bbody` di tab body panel bawah)
- Modify: `css/style.css` (aturan `.grid.bottom-min`)

**Interfaces:**
- Produces: `B.layout.setBottomMin(min: boolean)`, `B.layout.isBottomMin(): boolean`. Event `B.emit("btab", t)` tetap ada. Tab baru cukup menambah `<button data-btab="X">`, `<div class="btab-tools" data-for="X">`, dan `<div class="tab-body" data-bbody="X">` — tanpa mengubah `alerts.js` lagi.

- [ ] **Step 1: Generalisasi tab.** Beri `data-bbody="alerts|whale|liq"` pada `#bAlerts`, `#bWhale`, `#bLiq`. Ubah `showBottomTab(t)` agar mem-toggle semua `.liq [data-bbody]` berdasarkan atributnya, dan validasi tab tersimpan dengan daftar dari tombol `[data-btab]` yang ada di DOM (bukan array hardcode). `showBottomTab` memanggil `B.layout.setBottomMin(false)` bila panel sedang diminimize.
- [ ] **Step 2: Tombol minimize.** Di `layout.js`, tambahkan `<button class="tab-min bottom-min-btn">` di ujung kanan `.liq .panel-head` (setelah `.btab-tools`). Teks `▾` (title "Minimize panel bawah") saat terbuka, `▴` (title "Tampilkan panel bawah") saat diminimize. `set` menyimpan `bft_bottom_min`, toggle class `bottom-min` di `main.grid`, dan memanggil `B.overlay.invalidate()`.
- [ ] **Step 3: CSS.** `.grid.bottom-min{grid-template-rows:minmax(0,1fr) auto}`; saat `bottom-min` sembunyikan `.liq > .tab-body` dan `.liq .btab-tools`, sedangkan baris tab beserta `#histCount` dan `#wLogCount` tetap terlihat. Di media query mobile (`.liq{height:320px}`) set `.grid.bottom-min .liq{height:auto}`.
- [ ] **Step 4: Verifikasi manual** (buka `index.html` via Live Server):
  - Klik ▾ → hanya baris tab tersisa, chart membesar (candle ikut ter-resize karena `autoSize: true`), badge whale & jumlah alert terlihat.
  - Klik tab Whale saat diminimize → panel terbuka di tab Whale.
  - Refresh → status minimize bertahan. Mode layar penuh (F) tidak terpengaruh, karena chart sudah menutupi seluruh layar sehingga minimize tidak relevan di sana.
- [ ] **Step 5: CHECKPOINT** — berhenti, minta user memeriksa Tugas 1 & 2.

---

### Task 3: Mesin replay tanpa lookahead (`engine.js`) + test harness

**Files:**
- Create: `tests/helpers/load.js` — set `globalThis.window = globalThis`, `require` berurutan: `js/core.js`, `js/indicators/structure.js`, `orderblock.js`, `quasimodo.js`, `fibonacci.js`, `js/analysis.js`, `js/backtest/engine.js`, `js/backtest/stats.js` (yang belum ada dilewati). Ekspor `globalThis.BFT`.
- Create: `tests/helpers/bars.js` — `makeBars(n, seed)`: random walk deterministik (LCG) dengan fase tren naik/turun bergantian, `time` mulai `1_700_000_000` step 900 dtk, format sama dengan `app.toBar` (`{time, open, high, low, close, vol}`). Ekspor juga `SETTINGS = { ob:{pivot:5, mitigation:"close"}, qm:{pivot:5}, fib:{pivot:10} }` dan `SETTINGS_QM3` (sama, tapi `qm.pivot: 3`).
- Create: `js/backtest/engine.js`
- Test: `tests/engine.test.js`

**Interfaces:**
- Produces:
  ```
  B.backtest.replay(bars: Bar[], s: Settings) -> {
    score: number[], label: ("Bullish"|"Bearish"|"Netral")[],   // per candle
    ema200: number[], atr: number[],                              // per candle (NaN bila belum ada)
    fib: ({dir:1|-1, start:{i,price}, end:{i,price}, hi:number, lo:number} | null)[],
    signals: Signal[]                                             // urut t naik
  }
  Signal = { t:number, cond:"qm"|"ob"|"gp"|"bos"|"bias", dir:1|-1, sl:number, zone:string }
  ```
  `sl` sudah termasuk buffer `0.2 × atr[t]`. `zone` = id unik zona/leg (`"ob:<i>:<dir>"`, `"qm:<a.i>:<dir>"`, `"gp:<start.i>:<dir>"`, `"bos:<t>"`, `"bias:<t>"`).

- [ ] **Step 1: Tulis test yang gagal** di `tests/engine.test.js`:
  ```js
  const B = require("./helpers/load");
  const { makeBars, SETTINGS, SETTINGS_QM3 } = require("./helpers/bars");

  for (const [name, s] of [["pivot sama", SETTINGS], ["pivot QM beda", SETTINGS_QM3]]) {
    test(`bias tiap candle == analysis.run pada prefix (${name})`, () => {
      const bars = makeBars(400, 7), r = B.backtest.replay(bars, s);
      for (let t = 30; t < bars.length; t++) {
        const ref = B.analysis.run(bars.slice(0, t + 1), s, { fib: false }).bias;
        assert.equal(r.score[t], ref.score, `t=${t}`);
        assert.equal(r.label[t], ref.label, `t=${t}`);
      }
    });
  }
  test("fib tiap candle == fibonacci.compute pada prefix", () => {
    const bars = makeBars(400, 11), r = B.backtest.replay(bars, SETTINGS);
    for (let t = 0; t < bars.length; t++) {
      const ref = B.fibonacci.compute(bars.slice(0, t + 1), SETTINGS.fib.pivot);
      if (!ref) { assert.equal(r.fib[t], null); continue; }
      assert.deepEqual([r.fib[t].dir, r.fib[t].start.i, r.fib[t].end.i, r.fib[t].hi, r.fib[t].lo],
                       [ref.dir, ref.start.i, ref.end.i, ref.hi, ref.lo], `t=${t}`);
    }
  });
  test("tanpa lookahead: sinyal dari prefix == sinyal penuh yang t < k", () => {
    const bars = makeBars(600, 3), full = B.backtest.replay(bars, SETTINGS).signals;
    for (const k of [150, 287, 420, 599]) {
      const pre = B.backtest.replay(bars.slice(0, k), SETTINGS).signals;
      assert.deepEqual(pre, full.filter((x) => x.t < k), `k=${k}`);
    }
  });
  test("setiap zona memberi maksimal satu sinyal", () => {
    const sig = B.backtest.replay(makeBars(1500, 5), SETTINGS).signals;
    const z = sig.filter((x) => /^(ob|qm|gp)$/.test(x.cond)).map((x) => x.zone);
    assert.equal(new Set(z).size, z.length);
    assert.ok(sig.some((x) => x.cond === "qm") && sig.some((x) => x.cond === "ob") && sig.some((x) => x.cond === "gp"));
  });
  test("sinyal valid: arah ±1, SL finite, SL OB di sisi yang benar dari close entry", () => {
    const bars = makeBars(1500, 5);
    for (const x of B.backtest.replay(bars, SETTINGS).signals) {
      assert.ok(x.dir === 1 || x.dir === -1);
      assert.ok(Number.isFinite(x.sl));
      if (x.cond === "ob") assert.ok(x.dir === 1 ? x.sl < bars[x.t].close : x.sl > bars[x.t].close);
    }
  });
  test("candle sedikit (30) tidak error, tanpa sinyal zona", () => {
    const r = B.backtest.replay(makeBars(30, 1), SETTINGS);
    assert.equal(r.score.length, 30);
  });
  ```
- [ ] **Step 2:** Run: `node --test "tests/*.test.js"` → Expected: FAIL (`B.backtest` undefined).
- [ ] **Step 3: Implementasi `replay`** di `js/backtest/engine.js` (IIFE, `B.backtest = Object.assign(B.backtest || {}, { replay })`). Tidak boleh memanggil `analysis.run`/`fibonacci.compute` per candle (terlalu lambat: 150 seri × 1500 candle). Pendekatan:
  - **Bisa dihitung sekali dari data penuh karena sudah kausal:** `TA.ema`, `TA.atr`, `TA.pivots`, `B.structure.analyze(...).events` (event di `i ≤ t` = event prefix), dan `B.orderblock.detect` (OB lahir di `breakI`; "ter-mitigasi pada t" ⇔ `mitI != null && mitI ≤ t`).
  - **Harus inkremental:** daftar swing hasil `TA.alternate` atas pivot yang terkonfirmasi (`p.i + len ≤ t`). Hanya elemen terakhir yang bisa berubah, jadi label HH/HL/LH/LL dan `swingScore` cukup dihitung ulang di ujung. Ada tracker terpisah untuk `qm.pivot` bila berbeda dari `ob.pivot`, dan untuk `fib.pivot`.
  - **QM:** saat daftar swing berubah, hitung ulang kandidat pola untuk jendela 4-swing yang memuat elemen terakhir (jendela lama stabil). Status `tested`/`invalid` dipindai sampai `t`, dengan aturan yang sama seperti `quasimodo.detect`.
  - **Bias QM:** QM terbaru yang tidak invalid dengan `t − pts[3].i ≤ 150` (sama dengan `analysis.js`).
  - **Fib:** dua swing terakhir dari tracker fib, ekstrem `end` dan `opp` diperbarui berjalan, logika pembalikan sama dengan `fibonacci.compute`.
  - **Sinyal** mengikuti "Keputusan desain" (zona dari keadaan `t-1`, sentuhan pertama, SL + buffer). Bila `atr[t]` NaN, tidak ada sinyal di `t`.
- [ ] **Step 4:** Run: `node --test "tests/*.test.js"` → Expected: PASS semua.

---

### Task 4: Simulasi trade, kombinasi, filter, agregasi (`stats.js`)

**Files:**
- Create: `js/backtest/stats.js`
- Test: `tests/stats.test.js`

**Interfaces:**
- Consumes: `Signal`, hasil `replay` (Task 3).
- Produces:
  ```
  B.backtest.CONDITIONS = ["qm","ob","gp","bos","bias","qm+gp","ob+gp","qm+ob","qm+ob+gp"]
  B.backtest.closedBars(bars, tfSec, nowSec) -> Bar[]          // buang candle yang time+tfSec > nowSec
  B.backtest.simulate(bars, t, dir, sl, atrT, opt?) -> {res:"win"|"loss"|"expired"|"skip"|"open", r:number}
      opt default {rr:2, maxBars:50, maxSlAtr:3}
  B.backtest.combos(signals, window) -> Signal[]               // cond = "qm+gp" dst., zone = "combo:<t>"
  B.backtest.htfLookup(htfBars, htfLabels, htfSec) -> (entryCloseSec) => label|null
  B.backtest.evaluate(bars, rep, {window, htfLabelAt?}) -> Trade[]
      Trade = {cond:string /* "qm", "qm+gp+ema", "ob+htf", … 27 jenis */, dir:1|-1, t:number, res, r}
      trade "open" sudah dibuang; tanpa htfLabelAt → kondisi "+htf" tidak dihasilkan
  B.backtest.aggregate(trades) -> Row[]
      Row = {cond, dir, n, win, loss, expired, skip, winrate:number|null, avgR:number|null, pf:number|null}
      pf = Infinity bila loss = 0 dan win > 0; winrate/avgR/pf = null bila win+loss = 0
  ```

- [ ] **Step 1: Tulis test yang gagal** (`tests/stats.test.js`, candle buatan tangan `bar(o,h,l,c)`):
  - `simulate` Long entry 100 (close[t]), SL 95 (risk 5, TP 110): candle berikut `h=111,l=99` → `{res:"win", r:2}`; `h=104,l=94` → `{res:"loss", r:-1}`; satu candle `h=111,l=94` → `"loss"`.
  - 50 candle di dalam 96..109 → `"expired"`; hanya 10 candle tersisa di dalam rentang itu → `"open"`.
  - SL di sisi yang salah (Long dengan `sl ≥ close[t]`) → `"skip"`; jarak SL `> 3 × atrT` → `"skip"`.
  - Short dicerminkan: entry 100, SL 105, `l=89` → win.
  - `combos`: qm Long t=10 + gp Long t=12, window 3 → satu `qm+gp` di t=12 dengan `sl` = yang terjauh dari `close[12]`; window 1 → tidak ada; gp Short t=12 → tidak ada (arah beda). qm+ob+gp butuh ketiganya di dalam jendela.
  - `htfLookup` (htfSec 3600, candle HTF mulai 0, 3600, …): `entryCloseSec = 3599` → `null`; `3600` → label candle ke-0; `7300` → label candle ke-1.
  - `closedBars`: candle terakhir dengan `time + tfSec > nowSec` dibuang, lainnya tetap.
  - `evaluate` pada `makeBars(1500, 5)`: setiap `cond` ada di 27 nama yang valid; tanpa `htfLabelAt` tidak ada yang berakhiran `+htf`; tidak ada `res:"open"`; trade `+ema` adalah subset (t, dir) dari kondisi dasarnya.
  - `aggregate`: 3 win, 1 loss, 1 expired, 1 skip → `n:6, winrate:75, avgR:1.25, pf:6`; 2 win 0 loss → `pf:Infinity`.
- [ ] **Step 2:** Run `node --test "tests/*.test.js"` → Expected: FAIL pada `tests/stats.test.js`.
- [ ] **Step 3: Implementasi** fungsi-fungsi di atas di `js/backtest/stats.js`, dengan aturan dari "Keputusan desain". `simulate` memeriksa candle `t+1 … t+maxBars`; bila keduanya kena di satu candle → loss.
- [ ] **Step 4:** Run `node --test "tests/*.test.js"` → Expected: PASS semua.

---

### Task 5: Modul data bersama (`klines.js`)

**Files:**
- Create: `js/klines.js`
- Modify: `js/screener.js:42-51` (`fetchKlines` memakai modul bersama; perilaku status/jeda bobot tetap)
- Modify: `js/config.js` (tambah `BACKTEST_TOP: 50`, `BACKTEST_KLINES: 1500`, `BACKTEST_DELAY_MS: 500`)
- Modify: `index.html` (script `js/klines.js` setelah `js/app.js`)

**Interfaces:**
- Produces: `B.klines.fetch(sym, tf, limit) -> Promise<Bar[]>`. Melempar `Error` dengan `{rate:true, wait:seconds}` untuk HTTP 429/418 dan `Error("HTTP n")` untuk status lain. Mengembalikan juga `B.klines.lastUsedWeight` (angka dari header `X-MBX-USED-WEIGHT-1M`, atau `NaN`).

- [ ] **Step 1:** Pindahkan logika fetch + deteksi rate limit dari `screener.js` ke `B.klines.fetch`. Screener tetap menampilkan status "Bobot API tinggi…" dan menunggu 15 dtk bila `lastUsedWeight > 1800`.
- [ ] **Step 2: Verifikasi manual:** tab Screener → Pindai berjalan seperti sebelumnya (hasil, status, cache).

---

### Task 6: Tab Backtest (UI + runner) + README

**Files:**
- Create: `js/backtest.js`
- Modify: `index.html` (tombol tab, tools, body, script `js/backtest/engine.js` & `js/backtest/stats.js` setelah `js/analysis.js`, `js/backtest.js` setelah `js/alerts.js` dan `js/klines.js`)
- Modify: `css/style.css` (`.bt-row` grid 11 kolom, form kontrol, progress bar, baris `⚠`)
- Modify: `README.md` (bagian "### 8. Backtest", daftar file di "Struktur", key localStorage baru)

**Interfaces:**
- Consumes: `B.klines.fetch`, `B.backtest.{replay, closedBars, evaluate, htfLookup, aggregate, CONDITIONS}`, `B.settings.get()`, `B.app.getPairs()`, `B.app.open(sym, tf)`, `B.layout` + event `btab` (Task 2).

- [ ] **Step 1: Markup.** `<button data-btab="backtest">Backtest</button>` setelah tab Likuidasi; `.btab-tools[data-for="backtest"]` berisi checkbox TF `15m`/`1h`/`4h` (default ketiganya), select jendela `1/3/5` (default 3), tombol `Mulai`/`Stop`, dan teks progress. `.tab-body[data-bbody="backtest"]` berisi baris filter (TF: TF yang di-run + "Semua TF"; Arah: Semua/Long/Short; input minimal sampel default 20; checkbox "tampilkan sampel kecil"), tabel `Kondisi | Arah | Muncul (n) | Win | Loss | Expired | Skip | Winrate % | Avg R | Profit factor`, dan disclaimer: *"Hasil historis tidak menjamin hasil ke depan. Belum memperhitungkan fee, funding, dan slippage. Bukan saran finansial."*
- [ ] **Step 2: Runner.** `run()`:
  - Ambil Top 50 berdasarkan `qv`. TF yang di-fetch = TF terpilih ∪ TF atasnya.
  - Per pair: fetch tiap TF (cache memori per `sym_tf` dengan TTL seperti screener), jeda `BACKTEST_DELAY_MS`, terapkan `closedBars`. Lewati TF dengan < 250 candle (dihitung di status).
  - `replay` tiap TF, lalu `evaluate` untuk TF terpilih dengan `htfLabelAt` dari `htfLookup` TF atasnya. Akumulasikan `Trade[]` per TF per pair.
  - `await new Promise(r => setTimeout(r, 0))` setelah tiap pair-TF supaya UI tidak beku.
  - Progress `pair x / 50 · SYM · TF · sisa ±m mnt`. Stop/ganti run membatalkan lewat `runId` (pola sama dengan `screener.scan`). Rate limit → berhenti dengan pesan + hasil parsial ditandai "dihentikan".
- [ ] **Step 3: Render & simpan.**
  - `aggregate` sesuai filter; urut per kolom (klik header, default Winrate turun).
  - Baris dengan `win + loss` < minimal sampel disembunyikan, atau ditampilkan dengan `⚠` bila checkbox aktif.
  - Nama kondisi tampil ramah (mis. "QM + Golden Pocket + EMA200", "OB + Bias TF atas").
  - Klik baris → tampilan rincian per pair (Pair | n | Win | Loss | Winrate) + tombol "← Kembali"; klik pair → `B.app.open(sym, tf)`.
  - Simpan `bft_bt_last = {at, params:{tfs, window, top, settings}, perPair}` dengan `perPair[tf][sym] = Row[]` (bukan Trade mentah, supaya muat di localStorage). Saat load, tampilkan hasil tersimpan + tanggal + parameter. `bft_bt_cfg` menyimpan TF & jendela pilihan.
- [ ] **Step 4: README.** Bagian Backtest: cara pakai, definisi kondisi, entry/SL/TP/win/loss/expired/skip/open, arti jendela kombinasi & minimal sampel, keterbatasan (memakai pengaturan indikator aktif, 1500 candle, Top 50, tanpa fee/funding/slippage, lama proses ±3–5 menit).
- [ ] **Step 5: Verifikasi.**
  - `node --test "tests/*.test.js"` → PASS.
  - Manual via Live Server: run dengan TF 1h saja → progress berjalan, UI tetap responsif, tabel terisi 27 × 2 baris (sebagian tersembunyi karena sampel kecil), filter, urutan, drill-down per pair, Stop di tengah proses, refresh menampilkan hasil tersimpan, minimize panel bawah tetap bekerja saat tab Backtest aktif.
  - Konsol tanpa error.
- [ ] **Step 6: CHECKPOINT** — berhenti, minta user memeriksa Tugas 3. Commit hanya setelah user setuju.
