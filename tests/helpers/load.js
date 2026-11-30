// Memuat modul analisis (IIFE yang menempel ke window.BFT) ke Node tanpa browser.
const fs = require("fs");
const path = require("path");

globalThis.window = globalThis;
const ROOT = path.resolve(__dirname, "..", "..");
const FILES = [
  "js/core.js",
  "js/indicators/structure.js",
  "js/indicators/orderblock.js",
  "js/indicators/quasimodo.js",
  "js/indicators/fibonacci.js",
  "js/analysis.js",
  "js/backtest/engine.js",
  "js/backtest/stats.js",
];
for (const f of FILES) {
  const p = path.join(ROOT, f);
  if (fs.existsSync(p)) require(p);
}
module.exports = globalThis.BFT;
