/// <reference lib="webworker" />

import { detectSolidBackground } from '../core/background-detector.js';
import { detectBakedCheckerboard } from '../core/checkerboard-detector.js';
import { parsePng } from '../core/png-parser.js';
import { analyzePixels, classifyAnalysis } from '../core/pixel-analyzer.js';
import type { AnalysisResult } from '../core/types.js';

interface AnalyzeRequest {
  readonly type: 'analyze';
  readonly requestId: string;
  readonly analysisId: string;
  readonly buffer: ArrayBuffer;
  readonly file: {
    readonly name: string;
    readonly size: number;
    readonly type: string;
    readonly lastModified: number;
  };
}

type WorkerResponse =
  | { readonly type: 'progress'; readonly requestId: string; readonly progress: number }
  | { readonly type: 'result'; readonly requestId: string; readonly result: AnalysisResult }
  | {
      readonly type: 'error';
      readonly requestId: string;
      readonly error: { readonly name: string; readonly message: string; readonly code?: string };
    };

const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.addEventListener('message', (event: MessageEvent<AnalyzeRequest>) => {
  if (event.data.type !== 'analyze') return;
  void analyze(event.data);
});

async function analyze(request: AnalyzeRequest): Promise<void> {
  const started = performance.now();
  try {
    post({ type: 'progress', requestId: request.requestId, progress: 0.08 });
    const png = parsePng(request.buffer);
    post({ type: 'progress', requestId: request.requestId, progress: 0.2 });

    if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') {
      const error = new Error('This browser cannot decode PNG pixels inside a worker.');
      error.name = 'WorkerDecodeUnavailableError';
      throw error;
    }

    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(new Blob([request.buffer], { type: 'image/png' }));
    } catch (cause) {
      const name = cause instanceof Error ? cause.name : '';
      if (name === 'NotSupportedError' || name === 'TypeError') {
        throw workerDecodeUnavailable(
          'This browser cannot decode PNG pixels inside a worker.',
          cause,
        );
      }
      throw cause;
    }
    post({ type: 'progress', requestId: request.requestId, progress: 0.48 });
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) {
      bitmap.close();
      throw workerDecodeUnavailable(
        'This browser cannot create an analysis canvas inside a worker.',
      );
    }
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const decoded = context.getImageData(0, 0, canvas.width, canvas.height);
    post({ type: 'progress', requestId: request.requestId, progress: 0.62 });

    const image = { width: decoded.width, height: decoded.height, data: decoded.data };
    const pixels = analyzePixels(image);
    post({ type: 'progress', requestId: request.requestId, progress: 0.78 });
    const solidBackground = detectSolidBackground(image);
    const checkerboard = detectBakedCheckerboard(image);
    const labels = classifyAnalysis(png, pixels, { solidBackground, checkerboard });

    const result: AnalysisResult = {
      id: request.analysisId,
      file: {
        ...request.file,
        width: png.width,
        height: png.height,
      },
      png,
      pixels,
      labels,
      solidBackground,
      checkerboard,
      analyzedAt: new Date().toISOString(),
      durationMs: performance.now() - started,
    };

    post({ type: 'progress', requestId: request.requestId, progress: 1 });
    post({ type: 'result', requestId: request.requestId, result });
  } catch (cause) {
    const error = cause instanceof Error ? cause : new Error(String(cause));
    post({
      type: 'error',
      requestId: request.requestId,
      error: {
        name: error.name,
        message: error.message,
        code: 'code' in error && typeof error.code === 'string' ? error.code : undefined,
      },
    });
  }
}

function post(response: WorkerResponse): void {
  scope.postMessage(response);
}

function workerDecodeUnavailable(message: string, cause?: unknown): Error {
  const error = new Error(message, { cause });
  error.name = 'WorkerDecodeUnavailableError';
  return error;
}

export {};
