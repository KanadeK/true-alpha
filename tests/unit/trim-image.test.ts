import { describe, expect, it } from 'vitest';
import {
  assessTrim,
  calculateTrimRect,
  createTrimmedFileName,
  trimPixels,
} from '../../src/core/trim-image.js';
import type { RgbaImageData } from '../../src/core/types.js';

function paddedImage(): RgbaImageData {
  const data = new Uint8ClampedArray(7 * 6 * 4);
  for (let y = 2; y <= 3; y += 1) {
    for (let x = 2; x <= 4; x += 1) data.set([72, 145, 96, 180 + x], (y * 7 + x) * 4);
  }
  return { width: 7, height: 6, data };
}

describe('transparent padding trim', () => {
  it('calculates the exact cropped dimensions with zero retained margin', () => {
    const trimmed = trimPixels(paddedImage(), 0);
    expect(trimmed).toMatchObject({
      width: 3,
      height: 2,
      rect: { x: 2, y: 2, width: 3, height: 2 },
    });
    expect(trimmed?.data[3]).toBe(182);
  });

  it('expands retained padding and clamps it to the source bounds', () => {
    const rect = calculateTrimRect(
      { x: 1, y: 1, width: 2, height: 2, left: 1, top: 1, right: 2, bottom: 2 },
      5,
      4,
      4,
    );
    expect(rect).toEqual({ x: 0, y: 0, width: 5, height: 4 });
  });

  it('disables unsafe fully transparent and no-op trims', () => {
    const transparent: RgbaImageData = {
      width: 2,
      height: 2,
      data: new Uint8ClampedArray(16),
    };
    const opaque: RgbaImageData = {
      width: 2,
      height: 2,
      data: new Uint8ClampedArray([1, 2, 3, 255, 1, 2, 3, 255, 1, 2, 3, 255, 1, 2, 3, 255]),
    };
    expect(assessTrim(transparent)).toMatchObject({ canTrim: false, reason: 'fully-transparent' });
    expect(assessTrim(opaque)).toMatchObject({ canTrim: false, reason: 'no-transparent-padding' });
  });

  it('uses the required non-destructive output filename', () => {
    expect(createTrimmedFileName('sprite.PNG')).toBe('sprite.trimmed.png');
    expect(createTrimmedFileName('button.final.png')).toBe('button.final.trimmed.png');
  });
});
