import test from "node:test";
import assert from "node:assert/strict";
import bundle from "../bundle.js";

test("crc32 matches the reference value", () => {
  const bytes = new TextEncoder().encode("123456789");
  assert.equal(bundle.crc32(bytes), 0xcbf43926);
});

test("a store-only zip carries names, sizes and a central directory", () => {
  const zip = bundle.pngsToZip(
    [
      { name: "01.png", bytes: new Uint8Array([1, 2, 3]) },
      { name: "二.png", bytes: new Uint8Array([4, 5]) },
    ],
    new Date(2026, 11, 11, 14, 10, 0),
  );
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  assert.equal(view.getUint32(0, true), 0x04034b50);
  const nameLength = view.getUint16(26, true);
  assert.equal(new TextDecoder().decode(zip.slice(30, 30 + nameLength)), "01.png");
  assert.equal(view.getUint32(14, true), bundle.crc32(new Uint8Array([1, 2, 3])));
  assert.equal(view.getUint32(18, true), 3);
  const eocd = zip.length - 22;
  assert.equal(view.getUint32(eocd, true), 0x06054b50);
  assert.equal(view.getUint16(eocd + 10, true), 2);
  const central = view.getUint32(eocd + 16, true);
  assert.equal(view.getUint32(central, true), 0x02014b50);
  const centralName = view.getUint16(central + 28, true);
  assert.equal(new TextDecoder().decode(zip.slice(central + 46, central + 46 + centralName)), "01.png");
});

test("a pdf has one page per image, valid xref offsets and a compressed stream", async () => {
  const pdf = await bundle.pdfFromRgb([{ width: 2, height: 2, rgb: new Uint8Array(12).fill(255) }]);
  const text = new TextDecoder("latin1").decode(pdf);
  assert.match(text, /^%PDF-1\.4/);
  assert.match(text, /\/Type \/Catalog/);
  assert.match(text, /\/Count 1/);
  assert.match(text, /\/MediaBox \[0 0 1\.50 1\.50\]/);
  assert.match(text, /\/Filter \/FlateDecode/);
  assert.match(text, /\/Width 2 \/Height 2/);
  assert.match(text, /startxref\n\d+\n%%EOF\n$/);
  const start = Number(text.match(/startxref\n(\d+)\n%%EOF\n$/)[1]);
  assert.equal(text.slice(start, start + 4), "xref");
  const lines = text.slice(start).split("\n");
  const count = Number(lines[1].split(" ")[1]);
  assert.equal(count, 6);
  for (let id = 1; id < count; id += 1) {
    const offset = Number(lines[2 + id].slice(0, 10));
    assert.equal(text.slice(offset, offset + `${id} 0 obj`.length), `${id} 0 obj`, `object ${id}`);
  }
});
