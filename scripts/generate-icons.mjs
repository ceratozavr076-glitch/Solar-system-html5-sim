import { mkdir, writeFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (data) => { let c = 0xffffffff; for (const b of data) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (name, data) => { const type = Buffer.from(name); const size = Buffer.alloc(4); size.writeUInt32BE(data.length); const checksum = Buffer.alloc(4); checksum.writeUInt32BE(crc(Buffer.concat([type, data]))); return Buffer.concat([size, type, data, checksum]); };
const blend = (a, b, t) => a.map((v, i) => Math.round(v * (1 - t) + b[i] * t));
const rgba = (x, y) => {
  const dx = x - 256; const dy = y - 256; const r = Math.hypot(dx, dy);
  const a = -36 * Math.PI / 180; const rx = dx * Math.cos(a) + dy * Math.sin(a); const ry = -dx * Math.sin(a) + dy * Math.cos(a);
  const ring = Math.abs(Math.hypot(rx / 205, ry / 82) - 1) * 82;
  const globe = Math.abs(r - 100);
  const dot = Math.hypot(x - 402, y - 147);
  let color = [7, 11, 18];
  if (r < 100) color = [16, 31, 44];
  if (globe < 6.5) color = blend(color, [112, 228, 224], Math.min(1, 7.5 - globe));
  if (r < 98 && Math.abs(y - (252 + 29 * (1 - (dx / 76) ** 2))) < 4 && Math.abs(dx) < 76) color = blend(color, [112, 228, 224], 0.45);
  if (ring < 6.5) color = blend(color, [112, 228, 224], Math.min(1, 7.5 - ring));
  if (dot < 33) color = blend(color, [255, 184, 107], dot < 24 ? 1 : 0.15);
  return color;
};

async function png(size) {
  const raw = Buffer.alloc((size * 3 + 1) * size); let p = 0;
  for (let y = 0; y < size; y++) { raw[p++] = 0; for (let x = 0; x < size; x++) { const color = rgba((x + 0.5) * 512 / size, (y + 0.5) * 512 / size); for (const v of color) raw[p++] = v; } }
  const header = Buffer.alloc(13); header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

await mkdir('public/icons', { recursive: true });
for (const size of [192, 512]) await writeFile(`public/icons/icon-${size}.png`, await png(size));
