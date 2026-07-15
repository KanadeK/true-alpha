import { describe, expect, it } from 'vitest';
import { analyzePixels, classifyAnalysis } from '../../src/core/pixel-analyzer.js';
import type { PngStructure, RgbaImageData } from '../../src/core/types.js';

function image(width: number, height: number, pixels: number[]): RgbaImageData {
  return { width, height, data: new Uint8ClampedArray(pixels) };
}

const rgbaStructure: PngStructure = {
  valid: true,
  signatureValid: true,
  width: 2,
  height: 2,
  bitDepth: 8,
  colorType: 6,
  colorTypeName: 'truecolor-alpha',
  compressionMethod: 0,
  filterMethod: 0,
  interlaceMethod: 0,
  hasTrns: false,
  hasAlphaChannel: true,
  supportsTransparency: true,
  chunks: ['IHDR', 'IDAT', 'IEND'],
};

describe('pixel analyzer', () => {
  it('computes exact alpha counts, percentages, and extrema', () => {
    const stats = analyzePixels(
      image(2, 2, [10, 20, 30, 0, 10, 20, 30, 1, 10, 20, 30, 254, 10, 20, 30, 255]),
    );
    expect(stats).toMatchObject({
      totalPixels: 4,
      fullyTransparentPixels: 1,
      semiTransparentPixels: 2,
      fullyOpaquePixels: 1,
      nonOpaquePixels: 3,
      minAlpha: 0,
      maxAlpha: 255,
      averageAlpha: 127.5,
      transparentPercentage: 25,
      semiTransparentPercentage: 50,
      nonOpaquePercentage: 75,
    });
  });

  it('calculates the visible bounding box and transparent margins', () => {
    const data = new Uint8ClampedArray(5 * 4 * 4);
    for (const [x, y] of [
      [1, 1],
      [2, 1],
      [3, 2],
    ]) {
      const offset = (y * 5 + x) * 4;
      data.set([80, 140, 100, 255], offset);
    }
    const stats = analyzePixels({ width: 5, height: 4, data });
    expect(stats.contentBoundingBox).toEqual({
      x: 1,
      y: 1,
      width: 3,
      height: 2,
      left: 1,
      top: 1,
      right: 3,
      bottom: 2,
    });
    expect(stats.transparentMargins).toEqual({ top: 1, right: 1, bottom: 1, left: 1 });
  });

  it('handles a fully transparent image without inventing visible content', () => {
    const stats = analyzePixels(image(3, 2, new Array(24).fill(0)));
    expect(stats.contentBoundingBox).toBeNull();
    expect(stats.transparentMargins).toEqual({ top: 2, right: 3, bottom: 2, left: 3 });
    expect(stats.edgeNonTransparentRatio).toBe(0);
  });

  it('samples unique perimeter pixels, corners, and a dominant edge color', () => {
    const stats = analyzePixels(
      image(2, 2, [248, 248, 248, 255, 248, 248, 248, 255, 248, 248, 248, 255, 20, 30, 40, 0]),
    );
    expect(stats.edgePixelCount).toBe(4);
    expect(stats.edgeNonTransparentRatio).toBe(0.75);
    expect(stats.corners.bottomRight.a).toBe(0);
    expect(stats.boundaryDominantColor?.percentage).toBe(75);
  });

  it('assigns independent transparency, padding, and clean labels', () => {
    const data = new Uint8ClampedArray(6 * 6 * 4);
    for (let y = 2; y < 4; y += 1) {
      for (let x = 2; x < 4; x += 1) data.set([50, 130, 80, 255], (y * 6 + x) * 4);
    }
    const stats = analyzePixels({ width: 6, height: 6, data });
    const labels = classifyAnalysis(rgbaStructure, stats, {
      solidBackground: { suspected: false },
      checkerboard: { suspected: false },
    });
    expect(labels).toEqual(
      expect.arrayContaining([
        'REAL_TRANSPARENCY',
        'FULL_TRANSPARENCY_PRESENT',
        'TRANSPARENT_PADDING',
        'CLEAN_ASSET',
      ]),
    );
    expect(labels).not.toContain('FULLY_OPAQUE');
  });

  it('separates an unused alpha channel from a file without transparency data', () => {
    const stats = analyzePixels(image(1, 1, [10, 20, 30, 255]));
    const unused = classifyAnalysis(rgbaStructure, stats);
    const rgb = classifyAnalysis(
      {
        ...rgbaStructure,
        colorType: 2,
        colorTypeName: 'truecolor',
        hasAlphaChannel: false,
        supportsTransparency: false,
      },
      stats,
    );
    expect(unused).toEqual(expect.arrayContaining(['ALPHA_CHANNEL_UNUSED', 'FULLY_OPAQUE']));
    expect(rgb).toContain('FULLY_OPAQUE');
    expect(rgb).not.toContain('ALPHA_CHANNEL_UNUSED');
  });

  it('rejects mismatched and extreme image buffers', () => {
    expect(() => analyzePixels(image(2, 2, [0, 0, 0, 0]))).toThrow(/length mismatch/i);
    expect(() => analyzePixels(image(Number.MAX_SAFE_INTEGER, 2, []))).toThrow(
      /supported pixel range/i,
    );
  });
});
