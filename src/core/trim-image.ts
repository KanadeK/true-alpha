import { assertValidImageData } from './pixel-analyzer.js';
import { ANALYSIS_THRESHOLDS } from './thresholds.js';
import type { BoundingBox, RgbaImageData, TrimmedPixels, TrimRect } from './types.js';

export interface TrimAssessment {
  readonly canTrim: boolean;
  readonly rect: TrimRect | null;
  readonly reason: 'ready' | 'fully-transparent' | 'no-transparent-padding';
}

/**
 * Expands a content bounding box by padding while clamping it to the source.
 * A null box represents a fully transparent image and cannot be safely trimmed.
 */
export function calculateTrimRect(
  boundingBox: BoundingBox | null,
  sourceWidth: number,
  sourceHeight: number,
  padding = 0,
): TrimRect | null {
  assertDimensions(sourceWidth, sourceHeight);
  assertPadding(padding);
  if (!boundingBox) return null;
  assertBoundingBox(boundingBox, sourceWidth, sourceHeight);

  const x = Math.max(0, boundingBox.left - padding);
  const y = Math.max(0, boundingBox.top - padding);
  const right = Math.min(sourceWidth - 1, boundingBox.right + padding);
  const bottom = Math.min(sourceHeight - 1, boundingBox.bottom + padding);
  return { x, y, width: right - x + 1, height: bottom - y + 1 };
}

export function calculateTrimRectFromPixels(
  image: RgbaImageData,
  padding = 0,
  alphaThreshold = ANALYSIS_THRESHOLDS.alpha.transparent,
): TrimRect | null {
  assertValidImageData(image);
  assertPadding(padding);
  assertAlphaThreshold(alphaThreshold);
  const box = findContentBoundingBox(image, alphaThreshold);
  return calculateTrimRect(box, image.width, image.height, padding);
}

export function assessTrim(
  image: RgbaImageData,
  padding = 0,
  alphaThreshold = ANALYSIS_THRESHOLDS.alpha.transparent,
): TrimAssessment {
  assertValidImageData(image);
  const rect = calculateTrimRectFromPixels(image, padding, alphaThreshold);
  if (!rect) return { canTrim: false, rect: null, reason: 'fully-transparent' };
  if (rect.x === 0 && rect.y === 0 && rect.width === image.width && rect.height === image.height) {
    return { canTrim: false, rect, reason: 'no-transparent-padding' };
  }
  return { canTrim: true, rect, reason: 'ready' };
}

export function cropPixels(image: RgbaImageData, rect: TrimRect): TrimmedPixels {
  assertValidImageData(image);
  assertTrimRect(rect, image.width, image.height);
  const data = new Uint8ClampedArray(rect.width * rect.height * 4);
  const sourceRowBytes = image.width * 4;
  const croppedRowBytes = rect.width * 4;
  const sourceXOffset = rect.x * 4;

  for (let row = 0; row < rect.height; row += 1) {
    const sourceStart = (rect.y + row) * sourceRowBytes + sourceXOffset;
    const destinationStart = row * croppedRowBytes;
    data.set(image.data.subarray(sourceStart, sourceStart + croppedRowBytes), destinationStart);
  }

  return { width: rect.width, height: rect.height, data, rect };
}

/** Returns null when trimming would be unsafe or would not change the dimensions. */
export function trimPixels(
  image: RgbaImageData,
  padding = 0,
  alphaThreshold = ANALYSIS_THRESHOLDS.alpha.transparent,
): TrimmedPixels | null {
  const assessment = assessTrim(image, padding, alphaThreshold);
  if (!assessment.canTrim || !assessment.rect) return null;
  return cropPixels(image, assessment.rect);
}

export const trimImageData = trimPixels;

export function findContentBoundingBox(
  image: RgbaImageData,
  alphaThreshold = ANALYSIS_THRESHOLDS.alpha.transparent,
): BoundingBox | null {
  assertValidImageData(image);
  assertAlphaThreshold(alphaThreshold);
  let left = image.width;
  let top = image.height;
  let right = -1;
  let bottom = -1;

  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const alpha = image.data[(y * image.width + x) * 4 + 3] ?? 0;
      if (alpha <= alphaThreshold) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }

  if (right < 0 || bottom < 0) return null;
  return {
    x: left,
    y: top,
    width: right - left + 1,
    height: bottom - top + 1,
    left,
    top,
    right,
    bottom,
  };
}

export function createTrimmedFileName(originalName: string): string {
  const trimmed = originalName.trim();
  const base = trimmed.replace(/\.png$/iu, '') || 'image';
  return `${base}.trimmed.png`;
}

export function isSupportedTrimPadding(
  padding: number,
): padding is (typeof ANALYSIS_THRESHOLDS.trim.allowedPadding)[number] {
  return (ANALYSIS_THRESHOLDS.trim.allowedPadding as readonly number[]).includes(padding);
}

/**
 * Browser-only PNG encoder. The analysis and crop functions above have no DOM
 * dependency and are safe to unit-test in Node.
 */
export async function exportTrimmedPng(
  image: RgbaImageData,
  padding = 0,
  alphaThreshold = ANALYSIS_THRESHOLDS.alpha.transparent,
): Promise<Blob> {
  const trimmed = trimPixels(image, padding, alphaThreshold);
  if (!trimmed) {
    throw new Error('The image has no transparent padding that can be safely trimmed.');
  }

  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(trimmed.width, trimmed.height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('A 2D canvas context is unavailable.');
    const output = context.createImageData(trimmed.width, trimmed.height);
    output.data.set(trimmed.data);
    context.putImageData(output, 0, 0);
    return canvas.convertToBlob({ type: 'image/png' });
  }

  if (typeof document === 'undefined') {
    throw new Error('PNG export requires a browser Canvas implementation.');
  }
  const canvas = document.createElement('canvas');
  canvas.width = trimmed.width;
  canvas.height = trimmed.height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('A 2D canvas context is unavailable.');
  const output = context.createImageData(trimmed.width, trimmed.height);
  output.data.set(trimmed.data);
  context.putImageData(output, 0, 0);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('The browser could not encode the trimmed PNG.'));
    }, 'image/png');
  });
}

function assertDimensions(width: number, height: number): void {
  if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0) {
    throw new RangeError('Source dimensions must be positive safe integers.');
  }
}

function assertPadding(padding: number): void {
  if (!Number.isSafeInteger(padding) || padding < 0) {
    throw new RangeError('Trim padding must be a non-negative integer.');
  }
}

function assertAlphaThreshold(alphaThreshold: number): void {
  if (!Number.isSafeInteger(alphaThreshold) || alphaThreshold < 0 || alphaThreshold > 254) {
    throw new RangeError('Alpha threshold must be an integer from 0 to 254.');
  }
}

function assertBoundingBox(box: BoundingBox, width: number, height: number): void {
  if (
    !Number.isSafeInteger(box.left) ||
    !Number.isSafeInteger(box.top) ||
    !Number.isSafeInteger(box.right) ||
    !Number.isSafeInteger(box.bottom) ||
    box.left < 0 ||
    box.top < 0 ||
    box.right < box.left ||
    box.bottom < box.top ||
    box.right >= width ||
    box.bottom >= height ||
    box.x !== box.left ||
    box.y !== box.top ||
    box.width !== box.right - box.left + 1 ||
    box.height !== box.bottom - box.top + 1
  ) {
    throw new RangeError('Content bounding box is outside the source image.');
  }
}

function assertTrimRect(rect: TrimRect, width: number, height: number): void {
  if (
    !Number.isSafeInteger(rect.x) ||
    !Number.isSafeInteger(rect.y) ||
    !Number.isSafeInteger(rect.width) ||
    !Number.isSafeInteger(rect.height) ||
    rect.x < 0 ||
    rect.y < 0 ||
    rect.width <= 0 ||
    rect.height <= 0 ||
    rect.x + rect.width > width ||
    rect.y + rect.height > height
  ) {
    throw new RangeError('Trim rectangle is outside the source image.');
  }
}
