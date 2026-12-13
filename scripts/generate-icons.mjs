import { mkdir, writeFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Generate our own PNG icon with native Node APIs (no image or runtime library).
function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const label = Buffer.from(type);
  const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([label, data])));
  return Buffer.concat([length, label, data, crc]);
}

function pixel(x, y) {
  const cornerX = Math.max(.2 - x, x - .8, 0);
  const cornerY = Math.max(.2 - y, y - .8, 0);
  if (Math.hypot(cornerX, cornerY) > .2) return [0, 0, 0, 0];
  const dx = x - .5; const dy = y - .5;
  const ring = Math.hypot(dx, dy) >= .17 && Math.hypot(dx, dy) <= .30;
  const gap = dx > .03 && dy < .015 && dy > -.22;
  const bar = x >= .50 && x <= .80 && y >= .48 && y <= .59;
  const stem = x >= .69 && x <= .80 && y >= .48 && y <= .70;
  if ((ring && !gap) || bar || stem) return [238, 238, 238, 255];
  return [22, 22, 22, 255];
}

const output = fileURLToPath(new URL('../extension/icons/', import.meta.url));
await mkdir(output, { recursive: true });
for (const size of [16, 32, 48, 128]) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const rgba = [0, 0, 0, 0];
      for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
        const color = pixel((x + (sx + .5) / 4) / size, (y + (sy + .5) / 4) / size);
        for (let channel = 0; channel < 4; channel++) rgba[channel] += color[channel] / 16;
      }
      for (let channel = 0; channel < 4; channel++) raw[y * (size * 4 + 1) + 1 + x * 4 + channel] = Math.round(rgba[channel]);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 6;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  await writeFile(path.join(output, `icon${size}.png`), png);
}
console.log(`Generated 4 local icons in ${output}`);