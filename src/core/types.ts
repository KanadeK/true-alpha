/** Shared, serializable contracts for the TrueAlpha analysis engine. */

export type PngColorType = 0 | 2 | 3 | 4 | 6;

export type PngColorTypeName =
  'grayscale' | 'truecolor' | 'indexed-color' | 'grayscale-alpha' | 'truecolor-alpha';

export interface PngStructure {
  readonly valid: true;
  readonly signatureValid: true;
  readonly width: number;
  readonly height: number;
  readonly bitDepth: number;
  readonly colorType: PngColorType;
  readonly colorTypeName: PngColorTypeName;
  readonly compressionMethod: number;
  readonly filterMethod: number;
  readonly interlaceMethod: number;
  readonly hasTrns: boolean;
  /** Compatibility spelling used by some consumers. */
  readonly hasTRNS?: boolean;
  /** True for color types 4 and 6. */
  readonly hasAlphaChannel: boolean;
  /** True when this file has an alpha channel or a tRNS chunk. */
  readonly supportsTransparency: boolean;
  readonly chunks: readonly string[];
}

export interface RgbaImageData {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

export interface PixelColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

export interface BoundingBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface TransparentMargins {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface CornerPixels {
  readonly topLeft: PixelColor;
  readonly topRight: PixelColor;
  readonly bottomRight: PixelColor;
  readonly bottomLeft: PixelColor;
}

export interface BoundaryDominantColor {
  readonly color: PixelColor;
  readonly quantizedColor: PixelColor;
  readonly hex: string;
  readonly count: number;
  readonly total: number;
  /** A value between 0 and 1. */
  readonly ratio: number;
  /** A value between 0 and 100. */
  readonly percentage: number;
}

export interface PixelStatistics {
  readonly totalPixels: number;
  readonly fullyTransparentPixels: number;
  readonly semiTransparentPixels: number;
  readonly fullyOpaquePixels: number;
  /** All pixels whose alpha is below 255. */
  readonly nonOpaquePixels: number;
  /** Alpha=0 pixels as a percentage from 0 to 100. */
  readonly transparentPercentage: number;
  /** Alias that makes the denominator explicit. */
  readonly fullyTransparentPercentage: number;
  /** Alpha=1..254 pixels as a percentage from 0 to 100. */
  readonly semiTransparentPercentage: number;
  /** Alpha<255 pixels as a percentage from 0 to 100. */
  readonly nonOpaquePercentage: number;
  readonly minAlpha: number;
  readonly maxAlpha: number;
  readonly averageAlpha: number;
  /** Bounding box of pixels with alpha greater than zero. */
  readonly contentBoundingBox: BoundingBox | null;
  /** Compatibility alias for contentBoundingBox. */
  readonly boundingBox: BoundingBox | null;
  readonly transparentMargins: TransparentMargins;
  /** Compatibility alias for transparentMargins. */
  readonly margins: TransparentMargins;
  readonly edgePixelCount: number;
  /** Unique perimeter pixels with alpha greater than zero. */
  readonly edgeNonTransparentPixels: number;
  /** A value between 0 and 1. */
  readonly edgeNonTransparentRatio: number;
  /** Compatibility alias; "opaque" here means visibly non-transparent. */
  readonly edgeOpaqueRatio: number;
  readonly corners: CornerPixels;
  readonly boundaryDominantColor: BoundaryDominantColor | null;
}

export interface PixelAnalysisOptions {
  readonly boundaryQuantizationStep?: number;
}

export interface AsyncPixelAnalysisOptions extends PixelAnalysisOptions {
  readonly rowsPerChunk?: number;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: number) => void;
  readonly yieldToMainThread?: () => void | Promise<void>;
}

export type DetectionLabel =
  | 'REAL_TRANSPARENCY'
  | 'FULL_TRANSPARENCY_PRESENT'
  | 'ALPHA_CHANNEL_UNUSED'
  | 'FULLY_OPAQUE'
  | 'SEMI_TRANSPARENT_PIXELS'
  | 'EDGE_CONTENT'
  | 'TRANSPARENT_PADDING'
  | 'SUSPECTED_SOLID_BACKGROUND'
  | 'SUSPECTED_BAKED_CHECKERBOARD'
  | 'CLEAN_ASSET';

export interface HeuristicDetection {
  readonly suspected: boolean;
  /** Integer confidence from 0 to 100. */
  readonly confidence: number;
  readonly reasons: readonly string[];
}

export type SolidBackgroundCategory =
  'white' | 'light-gray' | 'dark-gray' | 'black' | 'other' | 'none';

export interface SolidBackgroundDetection extends HeuristicDetection {
  readonly kind: 'solid-background';
  readonly category: SolidBackgroundCategory;
  readonly dominantColor: PixelColor | null;
  readonly dominantColorHex: string | null;
  readonly dominantRatio: number;
  readonly opaqueRatio: number;
  readonly colorVariance: number;
  readonly sampleCount: number;
}

export interface CheckerboardDetection extends HeuristicDetection {
  readonly kind: 'baked-checkerboard';
  readonly palette: readonly [PixelColor, PixelColor] | null;
  readonly paletteCoverage: number;
  readonly opaqueRatio: number;
  readonly horizontalPeriodicity: number;
  readonly verticalPeriodicity: number;
  readonly tileSize: number | null;
  readonly sampleCount: number;
}

export interface FileMetadata {
  readonly name: string;
  readonly size: number;
  readonly type: string;
  readonly lastModified?: number;
  readonly width?: number;
  readonly height?: number;
}

export interface AnalysisResult {
  readonly id: string;
  readonly file: FileMetadata;
  readonly png: PngStructure;
  readonly pixels: PixelStatistics;
  readonly labels: readonly DetectionLabel[];
  readonly solidBackground: SolidBackgroundDetection;
  readonly checkerboard: CheckerboardDetection;
  readonly analyzedAt: string;
  readonly durationMs?: number;
}

export interface TrimRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface TrimmedPixels extends RgbaImageData {
  readonly rect: TrimRect;
}

export interface ReportDocument {
  readonly tool: {
    readonly name: 'TrueAlpha';
    readonly version: string;
  };
  readonly generatedAt: string;
  readonly results: readonly unknown[];
}
