import { describe, expect, it } from 'vitest';
import { detectSolidBackground } from '../../src/core/background-detector.js';
import { detectBakedCheckerboard } from '../../src/core/checkerboard-detector.js';
import {
  createReportDocument,
  exportReportCsv,
  exportReportJson,
} from '../../src/core/report-exporter.js';
import { analyzePixels, classifyAnalysis } from '../../src/core/pixel-analyzer.js';
import type { AnalysisResult, PngStructure, RgbaImageData } from '../../src/core/types.js';

function result(fileName = 'asset.png'): AnalysisResult {
  const width = 4;
  const height = 4;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 1; y < 3; y += 1) {
    for (let x = 1; x < 3; x += 1) data.set([60, 140, 90, 255], (y * width + x) * 4);
  }
  const image: RgbaImageData = { width, height, data };
  const png: PngStructure = {
    valid: true,
    signatureValid: true,
    width,
    height,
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
  const pixels = analyzePixels(image);
  const solidBackground = detectSolidBackground(image);
  const checkerboard = detectBakedCheckerboard(image);
  return {
    id: 'analysis-1',
    file: { name: fileName, size: 128, type: 'image/png', lastModified: 1234, width, height },
    png,
    pixels,
    labels: classifyAnalysis(png, pixels, { solidBackground, checkerboard }),
    solidBackground,
    checkerboard,
    analyzedAt: '2026-07-15T00:00:00.000Z',
    durationMs: 4.25,
  };
}

describe('report exporter', () => {
  it('creates a versioned report with metadata, PNG structure, stats, and labels', () => {
    const report = createReportDocument([result()], {
      generatedAt: '2026-07-15T01:00:00.000Z',
    });
    expect(report.tool).toEqual({ name: 'TrueAlpha', version: '0.1.0' });
    expect(report.results[0]).toMatchObject({
      file: { name: 'asset.png', width: 4, height: 4 },
      png: { colorType: 6, hasAlphaChannel: true },
      stats: { totalPixels: 16 },
    });
    expect(report.results[0]?.classifications).toContain('REAL_TRANSPARENCY');
  });

  it('never writes source image bytes or browser object URLs into JSON', () => {
    const json = exportReportJson([result()]);
    expect(json).not.toContain('data:image');
    expect(json).not.toContain('blob:');
    expect(json).not.toContain('Uint8ClampedArray');
    expect(JSON.parse(json).results[0].stats.totalPixels).toBe(16);
  });

  it('exports one CSV row per file with spreadsheet-formula hardening', () => {
    const csv = exportReportCsv([result('=SUM(A1:A2).png')], {
      generatedAt: '2026-07-15T01:00:00.000Z',
    });
    const lines = csv.split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('fullyTransparentPercentage');
    expect(lines[1]).toContain("'=SUM(A1:A2).png");
    expect(lines[1]).toContain('REAL_TRANSPARENCY');
  });
});
