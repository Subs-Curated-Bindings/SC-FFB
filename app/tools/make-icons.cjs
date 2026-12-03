"use strict";
// Draws the placeholder app and tray icons (a stick on a base, in a ring) as PNGs, with no image library.
// usage: node app/tools/make-icons.cjs   -> app/assets/icon.png (256), tray.png (32), tray-active.png (32)
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (buf) => {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, pixel) {
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 4);
    for (let x = 0; x < size; x++) {
      // 4x4 supersampling for smooth edges
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
        const p = pixel((x + (sx + 0.5) / 4) / size, (y + (sy + 0.5) / 4) / size);
        if (p) { r += p[0] * p[3]; g += p[1] * p[3]; b += p[2] * p[3]; a += p[3]; }
      }
      const o = 1 + x * 4;
      if (a) { row[o] = r / a; row[o + 1] = g / a; row[o + 2] = b / a; row[o + 3] = (a / 16) * 255; }
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

function icon(accent) {
  return (u, v) => {
    const dx = u - 0.5, dy = v - 0.5, r = Math.hypot(dx, dy);
    if (r > 0.48) return null;
    if (r > 0.40) return [...accent, 1];                                    // ring
    if (Math.abs(dx) < 0.045 && v > 0.22 && v < 0.66) return [235, 235, 240, 1];   // stick
    if (Math.hypot(dx, v - 0.24) < 0.085) return [235, 235, 240, 1];                // grip
    if (Math.abs(dx) < 0.2 && v > 0.64 && v < 0.74) return [...accent, 1];          // base
    return [24, 26, 32, 1];
  };
}

const out = path.join(__dirname, "..", "assets");
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "icon.png"), png(256, icon([255, 140, 40])));
fs.writeFileSync(path.join(out, "tray.png"), png(32, icon([140, 140, 150])));
fs.writeFileSync(path.join(out, "tray-active.png"), png(32, icon([255, 140, 40])));
console.log("icons written to", out);
