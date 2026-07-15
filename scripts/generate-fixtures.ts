import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

type Rgba = readonly [number, number, number, number];
type Rgb = readonly [number, number, number];

const projectRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const fixturesDir = path.join(projectRoot, 'tests', 'fixtures');
const samplesDir = path.join(projectRoot, 'public', 'samples');
const signature = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function uint32(value: number): Uint8Array {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value);
  return bytes;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function chunk(type: string, data = new Uint8Array()): Uint8Array {
  const typeBytes = new TextEncoder().encode(type);
  const body = concat(typeBytes, data);
  return concat(uint32(data.length), body, uint32(crc32(body)));
}

function makePng(
  width: number,
  height: number,
  colorType: 2 | 6,
  pixelAt: (x: number, y: number) => Rgb | Rgba,
): Uint8Array {
  const channels = colorType === 6 ? 4 : 3;
  const raw = new Uint8Array(height * (width * channels + 1));
  let offset = 0;

  for (let y = 0; y < height; y += 1) {
    raw[offset] = 0;
    offset += 1;
    for (let x = 0; x < width; x += 1) {
      const pixel = pixelAt(x, y);
      raw[offset] = pixel[0];
      raw[offset + 1] = pixel[1];
      raw[offset + 2] = pixel[2];
      if (colorType === 6) raw[offset + 3] = pixel[3] ?? 255;
      offset += channels;
    }
  }

  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = colorType;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return concat(signature, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND'));
}

function makePaletteTrnsPng(): Uint8Array {
  const width = 8;
  const height = 8;
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 3;

  const palette = Uint8Array.from([43, 122, 75, 225, 231, 226]);
  const transparency = Uint8Array.from([255, 0]);
  const raw = new Uint8Array(height * (width + 1));
  let offset = 0;
  for (let y = 0; y < height; y += 1) {
    raw[offset] = 0;
    offset += 1;
    for (let x = 0; x < width; x += 1) raw[offset++] = (x + y) % 2;
  }
  return concat(
    signature,
    chunk('IHDR', ihdr),
    chunk('PLTE', palette),
    chunk('tRNS', transparency),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND'),
  );
}

function circleAlpha(x: number, y: number, cx: number, cy: number, radius: number): number {
  const distance = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
  if (distance <= radius - 1) return 255;
  if (distance >= radius + 1) return 0;
  return Math.round(((radius + 1 - distance) / 2) * 255);
}

function hardCircleAlpha(x: number, y: number, cx: number, cy: number, radius: number): number {
  return Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= radius ? 255 : 0;
}

async function emit(name: string, bytes: Uint8Array, sample = false): Promise<void> {
  await writeFile(path.join(fixturesDir, name), bytes);
  if (sample) await writeFile(path.join(samplesDir, name), bytes);
}

async function main(): Promise<void> {
  await mkdir(fixturesDir, { recursive: true });
  await mkdir(samplesDir, { recursive: true });

  await emit(
    'true-transparent-circle.png',
    makePng(96, 96, 6, (x, y) => [67, 157, 98, hardCircleAlpha(x, y, 48, 48, 31)]),
    true,
  );
  await emit(
    'antialiased-circle.png',
    makePng(96, 96, 6, (x, y) => [67, 157, 98, circleAlpha(x, y, 48, 48, 31)]),
  );
  await emit(
    'unused-alpha.png',
    makePng(96, 72, 6, (x, y) => [45 + (x % 40), 90 + (y % 70), 128, 255]),
  );
  await emit(
    'rgb-white-background.png',
    makePng(96, 72, 2, (x, y) =>
      x >= 26 && x < 70 && y >= 14 && y < 58 ? [58, 128, 82] : [248, 248, 246],
    ),
    true,
  );
  await emit(
    'rgb-gray-background.png',
    makePng(96, 72, 2, (x, y) =>
      x >= 24 && x < 72 && y >= 13 && y < 59 ? [176, 79, 70] : [126, 130, 127],
    ),
  );
  await emit(
    'baked-checkerboard.png',
    makePng(128, 96, 2, (x, y) => {
      const base = (Math.floor(x / 8) + Math.floor(y / 8)) % 2 === 0 ? 224 : 196;
      const inMark = Math.hypot(x - 64, y - 48) < 24;
      return inMark ? [56, 125, 82] : [base, base, base];
    }),
    true,
  );
  await emit(
    'transparent-padding.png',
    makePng(160, 120, 6, (x, y) => {
      const inside = x >= 54 && x < 106 && y >= 34 && y < 86;
      return inside ? [61, 137, 89, 255] : [0, 0, 0, 0];
    }),
    true,
  );
  await emit(
    'edge-content.png',
    makePng(96, 72, 6, (x, y) => {
      const inside = x < 39 && y >= 13 && y < 60;
      return inside ? [64, 133, 184, 255] : [0, 0, 0, 0];
    }),
  );
  await emit(
    'soft-shadow.png',
    makePng(128, 96, 6, (x, y) => {
      const object = x >= 38 && x < 90 && y >= 25 && y < 67;
      if (object) return [63, 139, 91, 255];
      const dx = Math.max(38 - x, 0, x - 89);
      const dy = Math.max(25 - y, 0, y - 66);
      const distance = Math.hypot(dx, dy);
      const alpha = distance < 14 ? Math.round(82 * (1 - distance / 14)) : 0;
      return [24, 29, 25, alpha];
    }),
  );
  await emit(
    'fully-transparent.png',
    makePng(64, 64, 6, () => [0, 0, 0, 0]),
  );
  await emit(
    'one-by-one.png',
    makePng(1, 1, 6, () => [67, 157, 98, 128]),
  );
  await emit(
    'ultrawide.png',
    makePng(2048, 8, 6, (x, y) => [69, 142, 94, (x + y) % 17 === 0 ? 0 : 255]),
  );
  await emit(
    'ultratall.png',
    makePng(8, 2048, 6, (x, y) => [69, 142, 94, (x + y) % 19 === 0 ? 0 : 255]),
  );
  await emit('palette-trns.png', makePaletteTrnsPng());
  await emit('corrupt.png', concat(signature, new TextEncoder().encode('truncated PNG payload')));
  await emit('not-a-png.png', new TextEncoder().encode('This file is not a PNG image.'));

  console.log(`Generated fixtures in ${fixturesDir}`);
  console.log(`Generated browser samples in ${samplesDir}`);
}

await main();
