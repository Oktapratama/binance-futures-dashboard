/* Pengambil candle bersama (screener & backtest): satu request /fapi/v1/klines.
   - HTTP 429/418 (rate limit Binance) -> Error dengan { rate: true, wait: detik }. Blokir dicatat di sini
     (blockedUntil) dan berlaku untuk semua pemanggil: selama blokir, request langsung ditolak tanpa menghubungi
     Binance (mencegah 429 berulang berubah jadi ban IP 418). Tanpa header Retry-After: 429 = 60 dtk, 418 = 5 mnt.
   - Status lain yang gagal -> Error("HTTP n").
   - lastUsedWeight = header X-MBX-USED-WEIGHT-1M terakhir (NaN bila tidak diekspos CORS). */
(() => {
  "use strict";
  const B = window.BFT, app = B.app;
  const rateError = (wait) => { const e = new Error("rate limit"); e.rate = true; e.wait = wait; return e; };
  const K = {
    lastUsedWeight: NaN,
    blockedUntil: 0,
    async fetch(sym, tf, limit) {
      const left = K.blockedUntil - Date.now();
      if (left > 0) throw rateError(Math.ceil(left / 1000));
      const res = await fetch(`${app.REST}/fapi/v1/klines?symbol=${sym}&interval=${tf}&limit=${limit}`);
      if (res.status === 429 || res.status === 418) {
        const wait = +res.headers.get("Retry-After") || (res.status === 418 ? 300 : 60);
        K.blockedUntil = Math.max(K.blockedUntil, Date.now() + wait * 1000);
        throw rateError(wait);
      }
      if (!res.ok) throw new Error("HTTP " + res.status);
      K.lastUsedWeight = +res.headers.get("X-MBX-USED-WEIGHT-1M");
      return (await res.json()).map(app.toBar);
    },
  };
  B.klines = K;
})();
