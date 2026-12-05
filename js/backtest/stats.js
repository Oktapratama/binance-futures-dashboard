/* Simulasi trade + agregasi hasil backtest. Murni (tanpa DOM / fetch), dipakai js/backtest.js dan diuji di tests/stats.test.js.
   Aturan:
     Entry = close candle sinyal. TP = RR 1:2 dari jarak SL. Kena TP & SL di candle yang sama = LOSS.
     Tidak kena dalam 50 candle = expired. SL di sisi yang salah atau jarak SL > 3 x ATR = skip.
     Data habis sebelum 50 candle tanpa hasil = open (dibuang dari semua hitungan).
     Kombinasi: semua komponen bersinyal searah dalam jendela W candle; SL = yang paling jauh dari entry.
     Filter +ema: Long bila close > EMA200, Short bila close < EMA200.
     Filter +htf: label bias candle TF atas terakhir yang sudah close = Bullish (Long) / Bearish (Short). */
(() => {
  "use strict";
  const B = window.BFT;
  const CONDITIONS = ["qm", "ob", "gp", "bos", "bias", "qm+gp", "ob+gp", "qm+ob", "qm+ob+gp"];
  const ALL_CONDITIONS = [...CONDITIONS, ...CONDITIONS.map((c) => c + "+ema"), ...CONDITIONS.map((c) => c + "+htf")];
  const COMBOS = CONDITIONS.filter((c) => c.includes("+")).map((c) => ({ key: c, parts: c.split("+") }));
  const DEF = { rr: 2, maxBars: 50, maxSlAtr: 3 };

  function closedBars(bars, tfSec, nowSec) {
    return bars.filter((b) => b.time + tfSec <= nowSec);
  }

  function simulate(bars, t, dir, sl, atrT, opt = {}) {
    const { rr, maxBars, maxSlAtr } = { ...DEF, ...opt };
    const entry = bars[t].close, risk = dir * (entry - sl);
    if (!(risk > 0) || !(risk <= maxSlAtr * atrT)) return { res: "skip", r: 0 };
    const tp = entry + dir * rr * risk;
    for (let x = t + 1; x <= t + maxBars; x++) {
      if (x >= bars.length) return { res: "open", r: 0 };
      const b = bars[x];
      if (dir === 1 ? b.low <= sl : b.high >= sl) return { res: "loss", r: -1 };
      if (dir === 1 ? b.high >= tp : b.low <= tp) return { res: "win", r: rr };
    }
    return { res: "expired", r: 0 };
  }

  // Pemicu kombinasi: pada candle t ada komponen yang bersinyal, dan semua komponen lain bersinyal searah di [t-W+1, t].
  function combos(signals, window) {
    const out = [], seen = new Set();
    for (const s of signals) {
      for (const cb of COMBOS) {
        if (!cb.parts.includes(s.cond)) continue;
        const key = `${cb.key}|${s.dir}|${s.t}`;
        if (seen.has(key)) continue;
        const inWin = signals.filter((x) => x.dir === s.dir && x.t <= s.t && x.t > s.t - window && cb.parts.includes(x.cond));
        if (!cb.parts.every((p) => inWin.some((x) => x.cond === p))) continue;
        seen.add(key);
        const sl = s.dir === 1 ? Math.min(...inWin.map((x) => x.sl)) : Math.max(...inWin.map((x) => x.sl));
        out.push({ t: s.t, cond: cb.key, dir: s.dir, sl, zone: `combo:${s.t}` });
      }
    }
    return out;
  }

  // Label candle TF atas terakhir yang sudah close pada waktu entryCloseSec (null bila belum ada).
  function htfLookup(htfBars, htfLabels, htfSec) {
    return (entryCloseSec) => {
      let lo = 0, hi = htfBars.length - 1, k = -1;
      while (lo <= hi) {
        const m = (lo + hi) >> 1;
        if (htfBars[m].time + htfSec <= entryCloseSec) { k = m; lo = m + 1; } else hi = m - 1;
      }
      return k < 0 ? null : htfLabels[k];
    };
  }

  // opts: { window, tfSec, htfLabelAt?(entryCloseSec) -> label|null }
  function evaluate(bars, rep, opts) {
    const all = rep.signals.concat(combos(rep.signals, opts.window));
    const trades = [];
    for (const s of all) {
      const sim = simulate(bars, s.t, s.dir, s.sl, rep.atr[s.t]);
      if (sim.res === "open") continue;
      const add = (cond) => trades.push({ cond, dir: s.dir, t: s.t, res: sim.res, r: sim.r });
      add(s.cond);
      const c = bars[s.t].close, e = rep.ema200[s.t];
      if (Number.isFinite(e) && (s.dir === 1 ? c > e : c < e)) add(s.cond + "+ema");
      if (opts.htfLabelAt) {
        const lab = opts.htfLabelAt(bars[s.t].time + opts.tfSec);
        if (lab === (s.dir === 1 ? "Bullish" : "Bearish")) add(s.cond + "+htf");
      }
    }
    return trades;
  }

  // Tambahkan trade ke baris agregat (dipakai juga untuk menjumlahkan per pair / per TF).
  function emptyRow(cond, dir) { return { cond, dir, n: 0, win: 0, loss: 0, expired: 0, skip: 0, winrate: null, avgR: null, pf: null }; }
  function finish(row) {
    const wl = row.win + row.loss;
    row.winrate = wl ? (row.win / wl) * 100 : null;
    row.avgR = wl ? (DEF.rr * row.win - row.loss) / wl : null;
    row.pf = wl ? (row.loss ? (DEF.rr * row.win) / row.loss : Infinity) : null;
    return row;
  }
  function aggregate(trades) {
    const m = new Map();
    for (const x of trades) {
      const k = x.cond + "|" + x.dir;
      if (!m.has(k)) m.set(k, emptyRow(x.cond, x.dir));
      const row = m.get(k);
      row.n++; row[x.res]++;
    }
    const order = (r) => ALL_CONDITIONS.indexOf(r.cond) * 2 + (r.dir === 1 ? 0 : 1);
    return [...m.values()].map(finish).sort((a, b) => order(a) - order(b));
  }
  // Jumlahkan beberapa daftar Row (mis. dari beberapa pair atau TF) menjadi satu daftar Row.
  function mergeRows(lists) {
    const m = new Map();
    for (const rows of lists) for (const r of rows) {
      const k = r.cond + "|" + r.dir;
      if (!m.has(k)) m.set(k, emptyRow(r.cond, r.dir));
      const a = m.get(k);
      for (const f of ["n", "win", "loss", "expired", "skip"]) a[f] += r[f];
    }
    const order = (r) => ALL_CONDITIONS.indexOf(r.cond) * 2 + (r.dir === 1 ? 0 : 1);
    return [...m.values()].map(finish).sort((a, b) => order(a) - order(b));
  }

  B.backtest = Object.assign(B.backtest || {}, {
    CONDITIONS, ALL_CONDITIONS, closedBars, simulate, combos, htfLookup, evaluate, aggregate, mergeRows,
  });
})();
