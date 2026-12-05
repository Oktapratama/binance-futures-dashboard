/* Ekstrak ZIP satu-file (arsip data.binance.vision) tanpa library.
   Membaca End Of Central Directory -> entri .csv pertama di central directory -> local header -> data.
   Metode 0 (stored) disalin, metode 8 (deflate) didekompres dengan DecompressionStream("deflate-raw") bawaan browser/Node. */
(() => {
  "use strict";
  const B = typeof window !== "undefined" ? (window.BFT = window.BFT || {}) : {};
  const fail = () => { throw new Error("ZIP tidak didukung"); };

  async function inflateRaw(data) {
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Response(stream).arrayBuffer();
  }

  async function unzipFirst(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (u8.length < 22) fail();
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    // EOCD: minimal 22 byte, komentar maks 65535 byte -> cari mundur dari akhir
    let eocd = -1;
    for (let i = u8.length - 22, stop = Math.max(0, u8.length - 22 - 65535); i >= stop; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) fail();
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const dec = new TextDecoder();
    for (let n = 0; n < count; n++) {
      if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014b50) fail();
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), comLen = dv.getUint16(p + 32, true);
      const local = dv.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nameLen));
      p += 46 + nameLen + extraLen + comLen;
      if (!/\.csv$/i.test(name)) continue;
      if (local + 30 > u8.length || dv.getUint32(local, true) !== 0x04034b50) fail();
      const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
      const data = u8.subarray(start, start + csize);
      if (method === 0) return { name, text: dec.decode(data) };
      if (method === 8) return { name, text: dec.decode(new Uint8Array(await inflateRaw(data))) };
      fail();
    }
    fail();
  }

  B.btZip = { unzipFirst };
  if (typeof module !== "undefined") module.exports = B.btZip;
})();
