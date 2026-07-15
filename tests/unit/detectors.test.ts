import { describe, expect, it } from 'vitest';
import { detectSolidBackground } from '../../src/core/background-detector.js';
import { detectBakedCheckerboard } from '../../src/core/checkerboard-detector.js';
import type { RgbaImageData } from '../../src/core/types.js';

function generated(
  width: number,
  height: number,
  pixelAt: (x: number, y: number) => readonly [number, number, number, number],
): RgbaImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) data.set(pixelAt(x, y), (y * width + x) * 4);
  }
  return { width, height, data };
}

describe('solid background heuristic', () => {
  it('marks a consistent opaque white boundary as suspected', () => {
    const image = generated(48, 40, (x, y) => {
      const center = x > 10 && x < 37 && y > 9 && y < 30;
      return center ? [54, 126, 80, 255] : [248, 248, 248, 255];
    });
    const detection = detectSolidBackground(image);
    expect(detection.suspected).toBe(true);
    expect(detection.category).toBe('white');
    expect(detection.confidence).toBeGreaterThanOrEqual(80);
    expect(detection.reasons.join(' ')).toMatch(/white/i);
  });

  it('does not treat a transparent boundary as a solid background', () => {
    const image = generated(48, 40, (x, y) => {
      const center = x > 10 && x < 37 && y > 9 && y < 30;
      return center ? [54, 126, 80, 255] : [0, 0, 0, 0];
    });
    expect(detectSolidBackground(image).suspected).toBe(false);
  });

  it('does not flag a varied opaque photographic-style boundary', () => {
    const image = generated(48, 40, (x, y) => [
      (x * 29 + y * 17) % 256,
      (x * 11 + y * 41) % 256,
      (x * 47 + y * 7) % 256,
      255,
    ]);
    expect(detectSolidBackground(image).suspected).toBe(false);
  });
});

describe('baked checkerboard heuristic', () => {
  it('finds a repeating two-gray opaque checkerboard', () => {
    const image = generated(96, 80, (x, y) => {
      const tone = (Math.floor(x / 8) + Math.floor(y / 8)) % 2 === 0 ? 224 : 192;
      return [tone, tone, tone, 255];
    });
    const detection = detectBakedCheckerboard(image);
    expect(detection.suspected).toBe(true);
    expect(detection.tileSize).toBe(8);
    expect(detection.confidence).toBeGreaterThanOrEqual(75);
    expect(detection.reasons.join(' ')).toMatch(/heuristic/i);
  });

  it('does not flag alternating stripes without two-axis periodicity', () => {
    const image = generated(96, 80, (x) => {
      const tone = Math.floor(x / 8) % 2 === 0 ? 224 : 192;
      return [tone, tone, tone, 255];
    });
    expect(detectBakedCheckerboard(image).suspected).toBe(false);
  });

  it('does not flag saturated pixel art even when it alternates', () => {
    const image = generated(96, 80, (x, y) =>
      (Math.floor(x / 8) + Math.floor(y / 8)) % 2 === 0 ? [220, 35, 55, 255] : [20, 80, 220, 255],
    );
    expect(detectBakedCheckerboard(image).suspected).toBe(false);
  });
});
