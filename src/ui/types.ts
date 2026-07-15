export type AnalysisStatus = 'queued' | 'analyzing' | 'ready' | 'error';
export type ResultFilter =
  'all' | 'ready' | 'transparent' | 'opaque' | 'suspected' | 'progress' | 'error';
export type ResultSort = 'added' | 'name' | 'transparent-desc' | 'transparent-asc';
export type PreviewBackground = 'white' | 'black' | 'gray' | 'red' | 'green' | 'blue' | 'checker';
export type ZoomMode = 'fit' | 'actual' | 'custom';

export interface UiRecord {
  id: string;
  file: File;
  fingerprint: string;
  objectUrl: string;
  status: AnalysisStatus;
  progress: number;
  analysis?: AnalysisResult;
  error?: string;
  addedAt: number;
}

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Margins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface NormalizedFinding {
  code: string;
  confidence?: number;
  reason?: string;
  suspected: boolean;
}

export interface NormalizedAnalysis {
  width: number;
  height: number;
  totalPixels: number;
  transparentPixels: number;
  semiTransparentPixels: number;
  opaquePixels: number;
  transparentPercentage: number;
  semiTransparentPercentage: number;
  minAlpha?: number;
  maxAlpha?: number;
  averageAlpha?: number;
  edgeCoveragePercentage?: number;
  boundingBox?: BoundingBox;
  margins: Margins;
  realTransparency: boolean;
  fullyOpaque: boolean;
  suspected: boolean;
  safeToTrim: boolean;
  trimDisabledReason: 'pending' | 'no-padding' | 'no-content' | null;
  bitDepth?: number;
  colorType?: number | string;
  hasTrns?: boolean;
  supportsAlpha?: boolean;
  analyzedAt?: string;
  durationMs?: number;
  findings: NormalizedFinding[];
}

export interface SummaryCounts {
  total: number;
  analyzed: number;
  transparent: number;
  opaque: number;
  suspected: number;
  errors: number;
  inProgress: number;
}

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastMessage {
  id: number;
  message: string;
  tone: ToastTone;
}
import type { AnalysisResult } from '../core/types';
