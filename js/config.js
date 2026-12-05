// ============================================================
//  KONFIGURASI — ubah di sini saja kalau Binance diblokir ISP
// ============================================================
// Contoh alternatif:
//   - Relay Cloudflare Worker milik sendiri:
//       REST_BASE: "https://nama-worker.akun.workers.dev"
//       WS_BASE:   "wss://nama-worker.akun.workers.dev"
//   - Atau tetap pakai domain resmi tapi lewat VPN / DNS lain.
window.DASH_CONFIG = {
  REST_BASE: "https://fapi.binance.com",   // REST USDⓈ-M Futures
  WS_BASE: "wss://fstream.binance.com",    // WebSocket USDⓈ-M Futures
  // Path stream gabungan. Binance memindahkan stream pasar ke /market/stream; path lama /stream
  // masih bisa tersambung tetapi TIDAK mengirim data lagi.
  WS_STREAM_PATH: "/market/stream",
  // Arsip resmi Binance (dipakai Backtest). Lewat domain amazonaws, membalas CORS *.
  ARCHIVE_BASE: "https://s3-ap-northeast-1.amazonaws.com/data.binance.vision",

  DEFAULT_SYMBOL: "BTCUSDT",
  DEFAULT_INTERVAL: "15m",
  KLINE_LIMIT: 500,           // jumlah candle awal
  LIQ_MAX_ROWS: 150,          // baris maksimum feed likuidasi
  LIQ_MIN_USD: 0,             // sembunyikan likuidasi di bawah nilai USD ini
  OI_REFRESH_MS: 30000,       // refresh open interest

  // Screener bias
  SCREENER_TOP: 30,           // default jumlah pair (volume 24 jam terbesar)
  SCREENER_KLINES: 499,       // candle per pair (<500 = bobot API 2 per request)
  SCREENER_DELAY_MS: 250,     // jeda antar request (menjaga rate limit Binance)

  // Backtest (1500 candle = bobot API 10 per request; jeda 500 ms ≈ 1200 bobot/menit dari batas 2400)
  BACKTEST_TOP: 50,           // jumlah pair (volume 24 jam terbesar)
  BACKTEST_KLINES: 1500,      // candle per pair per TF
  BACKTEST_DELAY_MS: 500,     // jeda antar request

  // Whale tracker
  WHALE_DELAY_MS: 300         // jeda antar request backfill /fapi/v1/aggTrades (bobot 20 per request)
};
