import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MAX_PNG_PIXELS,
  PNG_SIGNATURE,
  PngParseError,
  parsePng,
  pngColorTypeHasAlphaChannel,
  pngColorTypeSupportsTransparency,
} from '../../src/core/png-parser.js';

const fixtureRoot = path.resolve(fileURLToPath(new URL('../fixtures', import.meta.url)));

async function fixture(name: string): Promise<ArrayBuffer> {
  const bytes = await readFile(path.join(fixtureRoot, name));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

function withIhdrDimensions(buffer: ArrayBuffer, width: number, height: number): ArrayBuffer {
  const bytes = new Uint8Array(buffer.slice(0));
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);

  let crc = 0xffffffff;
  for (let offset = 12; offset < 29; offset += 1) {
    crc ^= bytes[offset] ?? 0;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) === 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
  }
  view.setUint32(29, (crc ^ 0xffffffff) >>> 0);
  return bytes.buffer;
}

describe('PNG structure parser', () => {
  it('validates the exact eight-byte PNG signature', async () => {
    const buffer = await fixture('true-transparent-circle.png');
    expect([...new Uint8Array(buffer, 0, 8)]).toEqual([...PNG_SIGNATURE]);
    expect(parsePng(buffer).signatureValid).toBe(true);
  });

  it('reads IHDR dimensions, bit depth, and RGBA color type', async () => {
    const png = parsePng(await fixture('true-transparent-circle.png'));
    expect(png).toMatchObject({
      width: 96,
      height: 96,
      bitDepth: 8,
      colorType: 6,
      colorTypeName: 'truecolor-alpha',
      hasAlphaChannel: true,
      supportsTransparency: true,
    });
  });

  it('distinguishes RGB from an unused RGBA alpha channel', async () => {
    const rgb = parsePng(await fixture('rgb-white-background.png'));
    const rgba = parsePng(await fixture('unused-alpha.png'));
    expect(rgb).toMatchObject({
      colorType: 2,
      hasAlphaChannel: false,
      supportsTransparency: false,
    });
    expect(rgba).toMatchObject({ colorType: 6, hasAlphaChannel: true, supportsTransparency: true });
    expect(pngColorTypeHasAlphaChannel(2)).toBe(false);
    expect(pngColorTypeSupportsTransparency(2, false)).toBe(false);
  });

  it('detects indexed-color tRNS transparency', async () => {
    const png = parsePng(await fixture('palette-trns.png'));
    expect(png).toMatchObject({
      colorType: 3,
      hasTrns: true,
      hasTRNS: true,
      hasAlphaChannel: false,
      supportsTransparency: true,
    });
    expect(png.chunks).toContain('tRNS');
  });

  it('rejects empty, corrupt, and disguised non-PNG files', async () => {
    const corrupt = await fixture('corrupt.png');
    const disguised = await fixture('not-a-png.png');
    expect(() => parsePng(new ArrayBuffer(0))).toThrowError(PngParseError);
    expect(() => parsePng(corrupt)).toThrowError(PngParseError);
    expect(() => parsePng(disguised)).toThrowError(PngParseError);
  });

  it('rejects dimensions beyond a configured safe canvas limit', async () => {
    const buffer = await fixture('ultrawide.png');
    expect(() => parsePng(buffer, { maxDimension: 1024 })).toThrowError(
      expect.objectContaining({ code: 'EXTREME_DIMENSIONS' }),
    );
  });

  it('rejects dimensions beyond the default decoded-memory budget', async () => {
    const source = await fixture('one-by-one.png');
    const width = 8_000;
    const height = Math.floor(DEFAULT_MAX_PNG_PIXELS / width) + 1;
    expect(() => parsePng(withIhdrDimensions(source, width, height))).toThrowError(
      expect.objectContaining({ code: 'EXTREME_DIMENSIONS' }),
    );
  });
});
