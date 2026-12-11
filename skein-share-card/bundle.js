"use strict";

// One file out of many pages: a PDF that draws each page image, and a ZIP of
// the PNGs. Both are built from what the preview already rendered, so the page
// count and order can never disagree with it.

(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    Object.assign(module.exports, api);
    module.exports.ShareCardBundle = api;
  }
  root.ShareCardBundle = api;
})(typeof globalThis === "object" ? globalThis : this, function () {
  const toBytes = (value) => (value instanceof Uint8Array ? value : new Uint8Array(value));

  const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let index = 0; index < 256; index += 1) {
      let value = index;
      for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
      table[index] = value >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    let value = 0xffffffff;
    for (let index = 0; index < bytes.length; index += 1) value = CRC_TABLE[(value ^ bytes[index]) & 0xff] ^ (value >>> 8);
    return (value ^ 0xffffffff) >>> 0;
  }

  function dosStamp(date) {
    const time = (Math.max(0, date.getHours()) << 11) | (Math.min(59, date.getMinutes()) << 5) | Math.min(59, Math.floor(date.getSeconds() / 2));
    const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
    return { time, day };
  }

  function concat(parts) {
    const length = parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(length);
    let offset = 0;
    for (const part of parts) { out.set(part, offset); offset += part.length; }
    return out;
  }

  function u16(value) {
    const bytes = new Uint8Array(2);
    new DataView(bytes.buffer).setUint16(0, value & 0xffff, true);
    return bytes;
  }

  function u32(value) {
    const bytes = new Uint8Array(4);
    new DataView(bytes.buffer).setUint32(0, value >>> 0, true);
    return bytes;
  }

  /** A store-only ZIP: PNGs are already compressed, so packing them again
   *  buys nothing and the writer stays small. */
  function pngsToZip(entries, date = new Date()) {
    const { time, day } = dosStamp(date);
    const encoder = new TextEncoder();
    const locals = [];
    const central = [];
    let offset = 0;
    for (const entry of entries) {
      const name = encoder.encode(String(entry.name));
      const data = toBytes(entry.bytes);
      const crc = crc32(data);
      locals.push(
        u32(0x04034b50), u16(20), u16(0x0800), u16(0), u16(time), u16(day),
        u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0), name, data,
      );
      central.push(
        u32(0x02014b50), u16(20), u16(20), u16(0x0800), u16(0), u16(time), u16(day),
        u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0), u16(0),
        u16(0), u16(0), u32(0), u32(offset), name,
      );
      offset += 30 + name.length + data.length;
    }
    const directory = concat(central);
    return concat([
      ...locals,
      directory,
      u32(0x06054b50), u16(0), u16(0), u16(entries.length), u16(entries.length),
      u32(directory.length), u32(offset), u16(0),
    ]);
  }

  const compress = async (bytes) => {
    if (typeof CompressionStream === "undefined") return null;
    try {
      const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    } catch {
      return null;
    }
  };

  /** A PDF whose pages are RGB images: one page per card, fitted to the page
   *  box at 96 dpi. No text layer, and transparency is flattened onto white. */
  async function pdfFromRgb(pages) {
    const encoder = new TextEncoder();
    const chunks = [];
    let length = 0;
    const offsets = [];
    const push = (part) => {
      const bytes = typeof part === "string" ? encoder.encode(part) : toBytes(part);
      chunks.push(bytes);
      length += bytes.length;
    };
    const object = (id, body) => { offsets[id] = length; push(`${id} 0 obj\n`); push(body); push("\nendobj\n"); };

    push("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n");
    object(1, "<< /Type /Catalog /Pages 2 0 R >>");
    const kids = pages.map((_, index) => `${3 + index * 3} 0 R`).join(" ");
    object(2, `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);

    for (let index = 0; index < pages.length; index += 1) {
      const page = pages[index];
      const pageId = 3 + index * 3;
      const contentId = pageId + 1;
      const imageId = pageId + 2;
      const width = page.width;
      const height = page.height;
      const media = `${(width * 0.75).toFixed(2)} ${(height * 0.75).toFixed(2)}`;
      object(pageId, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${media}] /Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`);
      const content = `q\n${(width * 0.75).toFixed(2)} 0 0 ${(height * 0.75).toFixed(2)} 0 0 cm\n/Im0 Do\nQ\n`;
      object(contentId, `<< /Length ${encoder.encode(content).length} >>\nstream\n${content}endstream`);
      const compressed = await compress(page.rgb);
      offsets[imageId] = length;
      push(`${imageId} 0 obj\n`);
      push(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8${compressed ? " /Filter /FlateDecode" : ""} /Length ${(compressed ?? page.rgb).length} >>\nstream\n`);
      push(compressed ?? page.rgb);
      push("\nendstream\nendobj\n");
    }

    const size = 3 + pages.length * 3;
    const start = length;
    let table = "xref\n0 " + size + "\n0000000000 65535 f \n";
    for (let id = 1; id < size; id += 1) table += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
    push(table);
    push(`trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
    return concat(chunks);
  }

  async function pngToRgb(bytes) {
    const bitmap = await createImageBitmap(new Blob([toBytes(bytes)], { type: "image/png" }));
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d");
    // White first: PNG alpha (the transparent card setting) has no page
    // background of its own in a PDF.
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0);
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const rgb = new Uint8Array(canvas.width * canvas.height * 3);
    for (let source = 0, target = 0; source < data.length; source += 4, target += 3) {
      rgb[target] = data[source];
      rgb[target + 1] = data[source + 1];
      rgb[target + 2] = data[source + 2];
    }
    return { width: canvas.width, height: canvas.height, rgb };
  }

  /** The preview's rasterized pages, as a PDF. */
  async function pagesToPdf(pages) {
    const rgb = [];
    for (const page of pages) rgb.push(await pngToRgb(page.bytes));
    return pdfFromRgb(rgb);
  }

  return { crc32, pngsToZip, pdfFromRgb, pagesToPdf, pngToRgb };
});
