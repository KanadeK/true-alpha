import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';

const fixtureRoot = path.resolve(fileURLToPath(new URL('../fixtures', import.meta.url)));
const fixture = (name: string): string => path.join(fixtureRoot, name);

async function openApp(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await expect(page.getByTestId('app')).toBeVisible();
}

async function waitForReady(page: Page, count: number): Promise<void> {
  await expect(page.getByTestId('result-row')).toHaveCount(count);
  await expect(page.getByTestId('result-status')).toHaveCount(count);
  await expect(page.getByTestId('result-status')).toHaveText(
    Array.from({ length: count }, () => /Analyzed/),
    { timeout: 20_000 },
  );
}

async function dropFixture(page: Page, name: string): Promise<void> {
  const bytes = [...(await readFile(fixture(name)))];
  const dataTransfer = await page.evaluateHandle(
    ({ fileName, fileBytes }) => {
      const transfer = new DataTransfer();
      transfer.items.add(
        new File([Uint8Array.from(fileBytes)], fileName, {
          type: 'image/png',
          lastModified: 1_784_080_000_000,
        }),
      );
      return transfer;
    },
    { fileName: name, fileBytes: bytes },
  );
  await page.getByTestId('drop-zone').dispatchEvent('dragenter', { dataTransfer });
  await page.getByTestId('drop-zone').dispatchEvent('dragover', { dataTransfer });
  await page.getByTestId('drop-zone').dispatchEvent('drop', { dataTransfer });
  await dataTransfer.dispose();
}

test('drags in one PNG and analyzes real transparency', async ({ page }) => {
  await openApp(page);
  await dropFixture(page, 'true-transparent-circle.png');
  await waitForReady(page, 1);
  await expect(page.getByTestId('row-file-name')).toHaveText('true-transparent-circle.png');
  await expect(page.getByTestId('summary-transparent')).toContainText('1');
  await expect(page.getByTestId('detail-panel')).toContainText('Real transparency');
});

test('imports a batch, filters by status, searches, and sorts by transparency', async ({
  page,
}) => {
  await openApp(page);
  await page
    .getByTestId('file-input')
    .setInputFiles([
      fixture('true-transparent-circle.png'),
      fixture('rgb-white-background.png'),
      fixture('baked-checkerboard.png'),
    ]);
  await waitForReady(page, 3);
  await page.getByTestId('status-filter').selectOption('opaque');
  await expect(page.getByTestId('result-row')).toHaveCount(2);
  await page.getByTestId('search-input').fill('white');
  await expect(page.getByTestId('result-row')).toHaveCount(1);
  await expect(page.getByTestId('row-file-name')).toHaveText('rgb-white-background.png');
  await page.getByTestId('search-input').fill('');
  await page.getByTestId('status-filter').selectOption('all');
  await page.getByTestId('sort-select').selectOption('transparent-desc');
  await expect(page.getByTestId('row-file-name').first()).toHaveText('true-transparent-circle.png');
});

test('switches preview backgrounds and overlay controls', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('file-input').setInputFiles(fixture('transparent-padding.png'));
  await waitForReady(page, 1);
  await page.getByTestId('preview-background-black').click();
  await expect(page.getByTestId('preview-stage')).toHaveClass(/preview-background--black/);
  await page.getByTestId('preview-background-red').click();
  await expect(page.getByTestId('preview-stage')).toHaveClass(/preview-background--red/);
  await page.getByTestId('toggle-bbox').check();
  await page.getByTestId('toggle-margins').check();
  await expect(page.getByTestId('bbox-guide')).not.toHaveClass(/is-hidden/);
  await expect(page.getByTestId('margin-guides')).not.toHaveClass(/is-hidden/);
});

test('switches language and theme', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('file-input').setInputFiles(fixture('true-transparent-circle.png'));
  await waitForReady(page, 1);
  const initialTheme = await page.locator('html').getAttribute('data-theme');
  await page.getByTestId('theme-toggle').click();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', initialTheme ?? '');
  await page.getByTestId('language-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('你的 PNG 真的透明吗？');
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible();
  await expect(page.getByTestId('detail-panel')).toContainText('存在真实透明度');
});

test('exports a complete image-free JSON report', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('file-input').setInputFiles(fixture('true-transparent-circle.png'));
  await waitForReady(page, 1);
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('export-json').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^truealpha-report-\d{4}-\d{2}-\d{2}\.json$/);
  const downloadPath = await download.path();
  expect(downloadPath).not.toBeNull();
  const text = await readFile(downloadPath!, 'utf8');
  const report = JSON.parse(text);
  expect(report.tool).toEqual({ name: 'TrueAlpha', version: '0.1.0' });
  expect(report.results).toHaveLength(1);
  expect(report.results[0].png.colorType).toBe(6);
  expect(report.results[0].stats.totalPixels).toBe(96 * 96);
  expect(text).not.toContain('data:image');
  expect(text).not.toContain('blob:');
});

test('clears the batch and restores the empty state', async ({ page }) => {
  await openApp(page);
  await page
    .getByTestId('file-input')
    .setInputFiles([fixture('true-transparent-circle.png'), fixture('rgb-white-background.png')]);
  await waitForReady(page, 2);
  await page.getByTestId('clear-all').click();
  await expect(page.getByTestId('result-row')).toHaveCount(0);
  await expect(page.getByTestId('results-empty-state')).toBeVisible();
  await expect(page.getByTestId('summary-total')).toContainText('0');
});

test('shows clear errors for invalid and corrupt files', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('file-input').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('not a PNG'),
  });
  await expect(page.getByTestId('toast-error')).toContainText('notes.txt is not a PNG file.');
  await page.getByTestId('file-input').setInputFiles(fixture('corrupt.png'));
  await expect(page.getByTestId('result-status')).toContainText('Error', { timeout: 20_000 });
  await expect(page.getByTestId('analysis-error')).toBeVisible();
});

test('falls back to main-thread analysis when worker decoding is unavailable', async ({ page }) => {
  await page.addInitScript(() => {
    const messageListeners: EventListenerOrEventListenerObject[] = [];
    class DecodeUnavailableWorker {
      addEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
        if (type === 'message') messageListeners.push(listener);
      }

      postMessage(message: { requestId: string }): void {
        queueMicrotask(() => {
          const event = new MessageEvent('message', {
            data: {
              type: 'error',
              requestId: message.requestId,
              error: {
                name: 'WorkerDecodeUnavailableError',
                message: 'Worker PNG decoding is unavailable in this browser.',
              },
            },
          });
          for (const listener of messageListeners) {
            if (typeof listener === 'function') listener(event);
            else listener.handleEvent(event);
          }
        });
      }

      terminate(): void {}
    }
    Object.defineProperty(window, 'Worker', {
      configurable: true,
      value: DecodeUnavailableWorker,
    });
  });

  await openApp(page);
  await expect(page.getByTestId('file-input')).toBeHidden();
  await expect(page.getByTestId('choose-files')).toHaveAttribute('aria-describedby', 'drop-hint');
  await page.getByTestId('file-input').setInputFiles(fixture('true-transparent-circle.png'));
  await waitForReady(page, 1);
  await expect(page.getByTestId('result-status')).toHaveText('Analyzed');
});

test('downloads an alpha-preserving trimmed PNG without changing the source record', async ({
  page,
}) => {
  await openApp(page);
  const source = PNG.sync.read(await readFile(fixture('soft-shadow.png')));
  let minX = source.width;
  let minY = source.height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < source.height; y += 1) {
    for (let x = 0; x < source.width; x += 1) {
      if (source.data[(y * source.width + x) * 4 + 3] === 0) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }

  await page.getByTestId('file-input').setInputFiles(fixture('soft-shadow.png'));
  await waitForReady(page, 1);
  await page.getByTestId('trim-margin').selectOption('0');
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('trim-button').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('soft-shadow.trimmed.png');
  const downloadPath = await download.path();
  expect(downloadPath).not.toBeNull();
  const png = PNG.sync.read(await readFile(downloadPath!));
  expect({ width: png.width, height: png.height }).toEqual({
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  });

  const expectedAlpha: number[] = [];
  const actualAlpha: number[] = [];
  for (let y = 0; y < png.height; y += 1) {
    for (let x = 0; x < png.width; x += 1) {
      expectedAlpha.push(source.data[((y + minY) * source.width + x + minX) * 4 + 3]);
      actualAlpha.push(png.data[(y * png.width + x) * 4 + 3]);
    }
  }
  expect(actualAlpha.some((alpha) => alpha > 0 && alpha < 255)).toBe(true);
  expect(actualAlpha).toEqual(expectedAlpha);
  await expect(page.getByTestId('row-file-name')).toHaveText('soft-shadow.png');
});
