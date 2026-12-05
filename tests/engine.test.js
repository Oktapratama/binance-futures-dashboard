const test = require("node:test");
const assert = require("node:assert/strict");
const B = require("./helpers/load");
const { makeBars, SETTINGS, SETTINGS_QM3 } = require("./helpers/bars");

for (const [name, s] of [["pivot sama", SETTINGS], ["pivot QM beda", SETTINGS_QM3]]) {
  test(`bias tiap candle == analysis.run pada prefix (${name})`, () => {
    for (const seed of [7, 1, 2, 3, 4, 5, 6, 8]) {
      const bars = makeBars(700, seed), r = B.backtest.replay(bars, s);
      for (let t = 30; t < bars.length; t++) {
        const ref = B.analysis.run(bars.slice(0, t + 1), s, { fib: false }).bias;
        assert.equal(r.score[t], ref.score, `seed=${seed} t=${t}`);
        assert.equal(r.label[t], ref.label, `seed=${seed} t=${t}`);
      }
    }
  });
}

test("fib tiap candle == fibonacci.compute pada prefix", () => {
  for (const seed of [11, 1, 2, 3, 4, 5, 6, 7]) {
    const bars = makeBars(700, seed), r = B.backtest.replay(bars, SETTINGS);
    for (let t = 0; t < bars.length; t++) {
      const ref = B.fibonacci.compute(bars.slice(0, t + 1), SETTINGS.fib.pivot);
      if (!ref) { assert.equal(r.fib[t], null, `seed=${seed} t=${t}`); continue; }
      assert.deepEqual([r.fib[t].dir, r.fib[t].start.i, r.fib[t].end.i, r.fib[t].hi, r.fib[t].lo],
        [ref.dir, ref.start.i, ref.end.i, ref.hi, ref.lo], `seed=${seed} t=${t}`);
    }
  }
});

test("tanpa lookahead: sinyal dari prefix == sinyal penuh yang t < k", () => {
  const bars = makeBars(600, 3), full = B.backtest.replay(bars, SETTINGS).signals;
  for (const k of [150, 287, 420, 599]) {
    const pre = B.backtest.replay(bars.slice(0, k), SETTINGS).signals;
    assert.deepEqual(pre, full.filter((x) => x.t < k), `k=${k}`);
  }
});

test("setiap zona memberi maksimal satu sinyal, dan kelima jenis sinyal muncul", () => {
  const sig = B.backtest.replay(makeBars(1500, 5), SETTINGS).signals;
  const z = sig.filter((x) => /^(ob|qm|gp)$/.test(x.cond)).map((x) => x.zone);
  assert.equal(new Set(z).size, z.length);
  for (const c of ["qm", "ob", "gp", "bos", "bias"]) assert.ok(sig.some((x) => x.cond === c), c);
});

test("sinyal valid: arah ±1, SL finite, SL OB di sisi yang benar dari close entry", () => {
  const bars = makeBars(1500, 5);
  for (const x of B.backtest.replay(bars, SETTINGS).signals) {
    assert.ok(x.dir === 1 || x.dir === -1);
    assert.ok(Number.isFinite(x.sl));
    if (x.cond === "ob") assert.ok(x.dir === 1 ? x.sl < bars[x.t].close : x.sl > bars[x.t].close);
  }
});

test("sinyal OB tidak muncul di candle yang close-nya sudah menembus zona (mitigasi close)", () => {
  for (let seed = 1; seed <= 30; seed++) {
    const bars = makeBars(1500, seed), r = B.backtest.replay(bars, SETTINGS);
    for (const x of r.signals.filter((y) => y.cond === "ob")) {
      const edge = x.sl + (x.dir === 1 ? 1 : -1) * 0.2 * r.atr[x.t]; // bottom (Long) / top (Short)
      assert.ok(x.dir === 1 ? bars[x.t].close >= edge - 1e-9 : bars[x.t].close <= edge + 1e-9, `seed=${seed} t=${x.t}`);
    }
  }
});

test("sinyal QM tidak muncul di candle yang close-nya sudah menembus head (pola invalid)", () => {
  for (let seed = 1; seed <= 30; seed++) {
    const bars = makeBars(1500, seed), r = B.backtest.replay(bars, SETTINGS);
    for (const x of r.signals.filter((y) => y.cond === "qm")) {
      const head = x.sl + (x.dir === 1 ? 1 : -1) * 0.2 * r.atr[x.t];
      assert.ok(x.dir === 1 ? bars[x.t].close >= head - 1e-9 : bars[x.t].close <= head + 1e-9, `seed=${seed} t=${x.t}`);
    }
  }
});

test("sinyal urut berdasarkan t", () => {
  const sig = B.backtest.replay(makeBars(1500, 9), SETTINGS).signals;
  for (let i = 1; i < sig.length; i++) assert.ok(sig[i].t >= sig[i - 1].t);
});

test("candle sedikit (30) tidak error", () => {
  const r = B.backtest.replay(makeBars(30, 1), SETTINGS);
  assert.equal(r.score.length, 30);
  assert.equal(r.fib.length, 30);
});
