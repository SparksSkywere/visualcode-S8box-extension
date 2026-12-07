import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";

const size = 128;

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (~crc) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function pixel(x, y) {
  const inBox = x >= 8 && x < 120 && y >= 8 && y < 120;
  const topLeft = x >= 18 && x < 60 && y >= 18 && y < 58;
  const topRight = x >= 68 && x < 110 && y >= 18 && y < 58;
  const bottomLeft = x >= 18 && x < 60 && y >= 68 && y < 110;
  const bar1 = x >= 68 && x < 110 && y >= 72 && y < 86;
  const bar2 = x >= 68 && x < 110 && y >= 94 && y < 108;
  if (topLeft || topRight || bottomLeft || bar1 || bar2) {
    return [255, 140, 0, 255];
  }
  if (inBox) {
    return [32, 32, 32, 255];
  }
  return [0, 0, 0, 0];
}

const raw = Buffer.alloc(size * (1 + size * 4));
for (let y = 0; y < size; y++) {
  const row = y * (1 + size * 4);
  raw[row] = 0;
  for (let x = 0; x < size; x++) {
    const [r, g, b, a] = pixel(x, y);
    const offset = row + 1 + x * 4;
    raw[offset] = r;
    raw[offset + 1] = g;
    raw[offset + 2] = b;
    raw[offset + 3] = a;
  }
}

const header = Buffer.alloc(13);
header.writeUInt32BE(size, 0);
header.writeUInt32BE(size, 4);
header[8] = 8;
header[9] = 6;
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", header),
  chunk("IDAT", deflateSync(raw)),
  chunk("IEND", Buffer.alloc(0)),
]);

writeFileSync(new URL("./icon.png", import.meta.url), png);
