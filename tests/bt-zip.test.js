const test = require("node:test");
const assert = require("node:assert/strict");
const { unzipFirst } = require("../js/bt-zip.js");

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
