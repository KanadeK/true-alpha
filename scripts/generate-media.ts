import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from '@playwright/test';
import { PNG } from 'pngjs';

type Palette = number[][];

interface GifEncoderInstance {
  writeFrame: (
    index: Uint8Array,
    width: number,
    height: number,
    options: { palette: Palette; delay: number; repeat: number },
  ) => void;
  finish: () => void;
  bytes: () => Uint8Array;
}

interface GifencModule {
  GIFEncoder: () => GifEncoderInstance;
  quantize: (
    rgba: Uint8Array | Uint8ClampedArray,
    maxColors: number,
    options?: { format: 'rgb444' | 'rgb565' },
  ) => Palette;
  applyPalette: (
    rgba: Uint8Array | Uint8ClampedArray,
    palette: Palette,
    format?: 'rgb444' | 'rgb565',
  ) => Uint8Array;
}

interface ServerHandle {
  url: string;
  reused: boolean;
  stop: () => Promise<void>;
}

interface CapturedFrame {
  rgba: Uint8Array;
  width: number;
  height: number;
  delayMs: number;
}

interface GifInfo {
  width: number;
  height: number;
  frameCount: number;
  durationMs: number;
}

interface OutputInfo {
  relativePath: string;
  width: number;
  height: number;
  bytes: number;
  durationMs?: number;
  frameCount?: number;
}

const require = createRequire(import.meta.url);
const { GIFEncoder, quantize, applyPalette } = require('gifenc') as GifencModule;

const projectRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const publicDir = path.join(projectRoot, 'public');
const screenshotsDir = path.join(publicDir, 'screenshots');
const fixturesDir = path.join(projectRoot, 'tests', 'fixtures');
const viteEntry = path.join(projectRoot, 'node_modules', 'vite', 'bin', 'vite.js');

const desktopViewport = { width: 1600, height: 1000 };
const socialViewport = { width: 1280, height: 640 };
const heroViewport = { width: 960, height: 600 };
const maxGifBytes = 5 * 1024 * 1024;
const heroDurationRange = { minimum: 6_000, maximum: 10_000 };

const fixture = (name: string): string => path.join(fixturesDir, name);
const output = (name: string): string => path.join(publicDir, name);
const screenshotOutput = (name: string): string => path.join(screenshotsDir, name);

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

async function probeTrueAlpha(url: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1_500);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) return false;
    const html = await response.text();
    return html.includes('<title>TrueAlpha') && html.includes('id="app"');
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function portIsAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.unref();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}

async function findAvailablePort(start: number): Promise<number> {
  for (let port = start; port < start + 40; port += 1) {
    if (await portIsAvailable(port)) return port;
  }
  throw new Error(`No available local port found in ${start}-${start + 39}.`);
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
  await Promise.race([once(child, 'exit'), delay(2_000)]);
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGKILL');
    await Promise.race([once(child, 'exit'), delay(2_000)]);
  }
}

async function ensureViteServer(): Promise<ServerHandle> {
  const configuredUrl = process.env.TRUEALPHA_MEDIA_URL;
  if (configuredUrl) {
    const normalized = configuredUrl.replace(/\/$/, '');
    if (!(await probeTrueAlpha(normalized))) {
      throw new Error(`TRUEALPHA_MEDIA_URL does not serve TrueAlpha: ${normalized}`);
    }
    return { url: normalized, reused: true, stop: async () => undefined };
  }

  const defaultUrl = 'http://127.0.0.1:4173';
  if (await probeTrueAlpha(defaultUrl)) {
    return { url: defaultUrl, reused: true, stop: async () => undefined };
  }

  const port = await findAvailablePort(4173);
  const url = `http://127.0.0.1:${port}`;
  const child = spawn(
    process.execPath,
    [viteEntry, '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    {
      cwd: projectRoot,
      env: { ...process.env, BROWSER: 'none', NO_COLOR: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    },
  );

  let serverOutput = '';
  const rememberOutput = (chunk: Buffer | string): void => {
    serverOutput = `${serverOutput}${String(chunk)}`.slice(-4_000);
  };
  child.stdout?.on('data', rememberOutput);
  child.stderr?.on('data', rememberOutput);

  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (await probeTrueAlpha(url)) {
      return { url, reused: false, stop: () => stopChild(child) };
    }
    if (child.exitCode !== null) {
      throw new Error(`Vite exited with code ${child.exitCode}.\n${serverOutput}`);
    }
    await delay(150);
  }

  await stopChild(child);
  throw new Error(`Timed out waiting for Vite at ${url}.\n${serverOutput}`);
}

function inspectFixtureAlpha(name: string, bytes: Buffer): { alphaBelow255: number } {
  assert.ok(bytes.length >= 26, `${name} must contain a complete PNG header.`);
  assert.deepEqual(
    [...bytes.subarray(0, 8)],
    [137, 80, 78, 71, 13, 10, 26, 10],
    `${name} must be a PNG.`,
  );
  const decoded = PNG.sync.read(bytes);
  let alphaBelow255 = 0;
  for (let index = 3; index < decoded.data.length; index += 4) {
    if (decoded.data[index] < 255) alphaBelow255 += 1;
  }
  return { alphaBelow255 };
}

async function validateFixtures(): Promise<string> {
  const opaqueBytes = await readFile(fixture('rgb-white-background.png'));
  const transparentBytes = await readFile(fixture('true-transparent-circle.png'));
  const paddingBytes = await readFile(fixture('transparent-padding.png'));
  const opaque = inspectFixtureAlpha('rgb-white-background.png', opaqueBytes);
  const transparent = inspectFixtureAlpha('true-transparent-circle.png', transparentBytes);
  const padding = inspectFixtureAlpha('transparent-padding.png', paddingBytes);

  assert.equal(
    opaqueBytes[25],
    2,
    'The white-background demo must be a color-type 2 PNG without an alpha channel.',
  );
  assert.equal(
    opaque.alphaBelow255,
    0,
    'The white-background demo must contain no transparent pixels.',
  );
  assert.equal(transparentBytes[25], 6, 'The transparent demo must be a color-type 6 PNG.');
  assert.ok(transparent.alphaBelow255 > 0, 'The transparent demo must contain alpha below 255.');
  assert.ok(padding.alphaBelow255 > 0, 'The padding demo must contain transparent pixels.');

  const decoded = PNG.sync.read(paddingBytes);
  let left = decoded.width;
  let top = decoded.height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < decoded.height; y += 1) {
    for (let x = 0; x < decoded.width; x += 1) {
      if (decoded.data[(y * decoded.width + x) * 4 + 3] === 0) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  assert.ok(right >= left && bottom >= top, 'The padding demo must contain visible content.');
  const margins = {
    top,
    right: decoded.width - right - 1,
    bottom: decoded.height - bottom - 1,
    left,
  };
  assert.ok(
    Object.values(margins).every((value) => value > 0),
    'The padding demo must have padding on all sides.',
  );
  return `T ${margins.top} · R ${margins.right} · B ${margins.bottom} · L ${margins.left}`;
}

async function openApp(page: Page, baseUrl: string): Promise<void> {
  await page.addInitScript(() => {
    localStorage.clear();
    localStorage.setItem('truealpha-theme', 'dark');
  });
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.getByTestId('app').waitFor({ state: 'visible' });
  await page.addStyleTag({
    content: `
      html { scroll-behavior: auto !important; }
      *, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }
      .toast-host { display: none !important; }
    `,
  });
  await page.waitForFunction(() => document.fonts.status === 'loaded');
}

async function waitForAnalyzed(page: Page, count: number): Promise<void> {
  await page.waitForFunction(
    (expectedCount) => {
      const rows = [...document.querySelectorAll('[data-testid="result-row"]')];
      const statuses = [...document.querySelectorAll('[data-testid="result-status"]')];
      return (
        rows.length === expectedCount &&
        statuses.length === expectedCount &&
        statuses.every((status) => status.textContent?.trim() === 'Analyzed')
      );
    },
    count,
    { timeout: 30_000 },
  );
  await page.waitForFunction(() => [...document.images].every((image) => image.complete));
  await page.waitForTimeout(100);
}

async function scrollToTestId(page: Page, testId: string, offset = 70): Promise<void> {
  await page.getByTestId(testId).evaluate((element, topOffset) => {
    const top = element.getBoundingClientRect().top + window.scrollY - Number(topOffset);
    window.scrollTo(0, Math.max(0, top));
  }, offset);
  await page.waitForTimeout(80);
}

async function selectRecord(page: Page, name: string): Promise<void> {
  const row = page.getByTestId('result-row').filter({ hasText: name });
  await row.getByTestId('row-file-name').click();
  await page.getByTestId('detail-panel').filter({ hasText: name }).waitFor({ state: 'visible' });
}

async function stageDrop(page: Page, name: string, capture: () => Promise<void>): Promise<void> {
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

  try {
    const zone = page.getByTestId('drop-zone');
    await zone.dispatchEvent('dragenter', { dataTransfer });
    await zone.dispatchEvent('dragover', { dataTransfer });
    await capture();
    await zone.dispatchEvent('drop', { dataTransfer });
  } finally {
    await dataTransfer.dispose();
  }
}

async function capturePng(page: Page): Promise<Buffer> {
  await page.waitForFunction(() => [...document.images].every((image) => image.complete));
  await page.waitForTimeout(80);
  return page.screenshot({
    type: 'png',
    animations: 'disabled',
    caret: 'hide',
    scale: 'css',
  });
}

async function saveViewportScreenshot(page: Page, target: string): Promise<Buffer> {
  const bytes = await capturePng(page);
  await writeFile(target, bytes);
  return bytes;
}

async function installMediaCue(page: Page): Promise<void> {
  await page.addStyleTag({
    content: `
      #truealpha-media-cue {
        position: fixed; left: 22px; bottom: 22px; z-index: 10000;
        width: min(430px, calc(100vw - 44px)); padding: 12px 15px 13px;
        color: #f5faf6; background: rgb(12 17 14 / 0.94);
        border: 1px solid rgb(255 255 255 / 0.16); border-left: 4px solid #5fc984;
        border-radius: 10px; box-shadow: 0 16px 42px rgb(0 0 0 / 0.36);
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        pointer-events: none;
      }
      #truealpha-media-cue[data-tone="warning"] { border-left-color: #e1ad55; }
      #truealpha-media-cue[data-tone="danger"] { border-left-color: #e06d75; }
      #truealpha-media-cue .cue-kicker {
        color: #9daba1; font: 700 10px/1.2 ui-monospace, "Cascadia Code", "Segoe UI Mono", monospace;
        letter-spacing: 0.11em; text-transform: uppercase;
      }
      #truealpha-media-cue .cue-headline {
        margin-top: 4px; font-size: 20px; font-weight: 720; line-height: 1.18; letter-spacing: -0.025em;
      }
    `,
  });
  await page.evaluate(() => {
    const cue = document.createElement('aside');
    cue.id = 'truealpha-media-cue';
    cue.setAttribute('aria-hidden', 'true');
    cue.innerHTML = '<div class="cue-kicker"></div><div class="cue-headline"></div>';
    document.body.append(cue);
  });
}

async function setMediaCue(
  page: Page,
  kicker: string,
  headline: string,
  tone: 'success' | 'warning' | 'danger' = 'success',
): Promise<void> {
  await page.evaluate(
    ({ nextKicker, nextHeadline, nextTone }) => {
      const cue = document.querySelector<HTMLElement>('#truealpha-media-cue');
      if (!cue) throw new Error('The media cue is missing.');
      cue.dataset.tone = nextTone;
      const kickerElement = cue.querySelector<HTMLElement>('.cue-kicker');
      const headlineElement = cue.querySelector<HTMLElement>('.cue-headline');
      if (!kickerElement || !headlineElement) throw new Error('The media cue content is missing.');
      kickerElement.textContent = nextKicker;
      headlineElement.textContent = nextHeadline;
    },
    { nextKicker: kicker, nextHeadline: headline, nextTone: tone },
  );
}

async function captureHeroFrame(page: Page, delayMs: number): Promise<CapturedFrame> {
  const screenshot = await capturePng(page);
  const png = PNG.sync.read(screenshot);
  assert.deepEqual(
    { width: png.width, height: png.height },
    heroViewport,
    'Every hero frame must match the configured viewport.',
  );
  return {
    rgba: Uint8Array.from(png.data),
    width: png.width,
    height: png.height,
    delayMs,
  };
}

function encodeHeroGif(frames: CapturedFrame[], maxColors: number): Uint8Array {
  assert.ok(frames.length > 0, 'At least one frame is required.');
  const encoder = GIFEncoder();
  for (const frame of frames) {
    const palette = quantize(frame.rgba, maxColors, { format: 'rgb444' });
    const indexed = applyPalette(frame.rgba, palette, 'rgb444');
    encoder.writeFrame(indexed, frame.width, frame.height, {
      palette,
      delay: frame.delayMs,
      repeat: 0,
    });
  }
  encoder.finish();
  return encoder.bytes();
}

function readLittleEndian16(bytes: Uint8Array, offset: number): number {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function skipSubBlocks(bytes: Uint8Array, start: number): number {
  let offset = start;
  while (offset < bytes.length) {
    const size = bytes[offset];
    offset += 1;
    if (size === 0) return offset;
    offset += size;
  }
  throw new Error('GIF ended inside an extension or image data block.');
}

function inspectGif(bytes: Uint8Array): GifInfo {
  assert.ok(bytes.length >= 14, 'GIF output is incomplete.');
  const signature = Buffer.from(bytes.subarray(0, 6)).toString('ascii');
  assert.ok(
    signature === 'GIF89a' || signature === 'GIF87a',
    'GIF output has an invalid signature.',
  );
  const width = readLittleEndian16(bytes, 6);
  const height = readLittleEndian16(bytes, 8);
  const globalPacked = bytes[10];
  let offset = 13;
  if ((globalPacked & 0x80) !== 0) offset += 3 * 2 ** ((globalPacked & 0x07) + 1);

  let pendingDelay = 0;
  let durationMs = 0;
  let frameCount = 0;
  while (offset < bytes.length) {
    const marker = bytes[offset];
    offset += 1;
    if (marker === 0x3b) break;
    if (marker === 0x21) {
      const label = bytes[offset];
      offset += 1;
      if (label === 0xf9) {
        const blockSize = bytes[offset];
        offset += 1;
        assert.equal(blockSize, 4, 'GIF graphic control extension must be four bytes.');
        pendingDelay = readLittleEndian16(bytes, offset + 1) * 10;
        offset += blockSize;
        assert.equal(bytes[offset], 0, 'GIF graphic control extension is missing its terminator.');
        offset += 1;
      } else {
        offset = skipSubBlocks(bytes, offset);
      }
      continue;
    }
    if (marker === 0x2c) {
      assert.ok(offset + 9 <= bytes.length, 'GIF image descriptor is incomplete.');
      const localPacked = bytes[offset + 8];
      offset += 9;
      if ((localPacked & 0x80) !== 0) offset += 3 * 2 ** ((localPacked & 0x07) + 1);
      offset += 1;
      offset = skipSubBlocks(bytes, offset);
      frameCount += 1;
      durationMs += pendingDelay;
      pendingDelay = 0;
      continue;
    }
    throw new Error(`Unexpected GIF block marker 0x${marker.toString(16)}.`);
  }
  return { width, height, frameCount, durationMs };
}

async function makeSocialPreview(batchScreenshot: Buffer, target: string): Promise<void> {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: socialViewport, deviceScaleFactor: 1 });
    const appImage = `data:image/png;base64,${batchScreenshot.toString('base64')}`;
    await page.setContent(
      `<!doctype html>
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <style>
            * { box-sizing: border-box; }
            html, body { width: 1280px; height: 640px; margin: 0; overflow: hidden; }
            body {
              position: relative; color: #f5faf6;
              background: radial-gradient(circle at 17% 20%, rgb(73 177 107 / 0.19), transparent 31%), linear-gradient(132deg, #0d1510 0%, #111b14 54%, #0b100d 100%);
              font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
            }
            body::after {
              position: absolute; inset: 0; opacity: 0.14;
              background-image: linear-gradient(rgb(255 255 255 / 0.07) 1px, transparent 1px), linear-gradient(90deg, rgb(255 255 255 / 0.07) 1px, transparent 1px);
              background-size: 32px 32px; content: ""; mask-image: linear-gradient(90deg, #000, transparent 76%);
            }
            .brand {
              position: absolute; top: 44px; left: 54px; z-index: 2;
              display: flex; align-items: center; gap: 12px;
              font-size: 20px; font-weight: 750; letter-spacing: -0.02em;
            }
            .mark {
              display: grid; width: 42px; height: 42px; color: #07130b; background: #63d188;
              border-radius: 11px; box-shadow: 0 10px 30px rgb(43 185 91 / 0.28);
              font: 800 25px/1 ui-monospace, "Cascadia Code", monospace; place-items: center;
            }
            .copy { position: absolute; top: 140px; left: 54px; z-index: 2; width: 525px; }
            .eyebrow {
              color: #7edb9d; font: 750 12px/1.3 ui-monospace, "Cascadia Code", monospace;
              letter-spacing: 0.13em; text-transform: uppercase;
            }
            h1 { margin: 15px 0 18px; font-size: 58px; line-height: 0.99; letter-spacing: -0.055em; }
            h1 span { color: #69d88f; }
            p { width: 475px; margin: 0; color: #b5c2b8; font-size: 19px; line-height: 1.45; }
            .chips { display: flex; margin-top: 27px; gap: 9px; }
            .chip {
              padding: 8px 11px; color: #dce7de; background: rgb(255 255 255 / 0.055);
              border: 1px solid rgb(255 255 255 / 0.12); border-radius: 999px; font-size: 12px; font-weight: 650;
            }
            .privacy {
              position: absolute; left: 54px; bottom: 42px; z-index: 2;
              display: flex; align-items: center; gap: 8px; color: #9fb0a3; font-size: 13px;
            }
            .privacy strong { color: #67d58d; }
            .product {
              position: absolute; top: 54px; right: -116px; z-index: 2;
              width: 690px; height: 532px; overflow: hidden; background: #101411;
              border: 1px solid rgb(255 255 255 / 0.14); border-radius: 18px;
              box-shadow: 0 28px 80px rgb(0 0 0 / 0.55); transform: rotate(-1.6deg);
            }
            .product::before {
              position: absolute; inset: 0; z-index: 1; border: 1px solid rgb(255 255 255 / 0.08);
              border-radius: inherit; content: ""; pointer-events: none;
            }
            .product img {
              width: 852px; height: 532px; object-fit: cover; object-position: 39% 21%;
              filter: saturate(0.96) contrast(1.02);
            }
          </style>
        </head>
        <body>
          <div class="brand"><span class="mark">α</span><span>TrueAlpha</span></div>
          <main class="copy">
            <div class="eyebrow">Local PNG inspection</div>
            <h1>Is your PNG<br /><span>truly transparent?</span></h1>
            <p>Inspect alpha pixels, baked backgrounds, and transparent padding — entirely in your browser.</p>
            <div class="chips"><span class="chip">Batch analysis</span><span class="chip">Multi-background preview</span><span class="chip">No uploads</span></div>
          </main>
          <div class="privacy"><strong>✓</strong> Your image files never leave this device.</div>
          <figure class="product"><img src="${appImage}" alt="TrueAlpha batch analysis interface" /></figure>
        </body>
      </html>`,
      { waitUntil: 'load' },
    );
    await page.waitForFunction(() => [...document.images].every((image) => image.complete));
    const bytes = await page.screenshot({
      type: 'png',
      animations: 'disabled',
      caret: 'hide',
      scale: 'css',
    });
    await writeFile(target, bytes);
  } finally {
    await browser.close();
  }
}

async function generateStillMedia(baseUrl: string): Promise<Buffer> {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: desktopViewport,
      deviceScaleFactor: 1,
      colorScheme: 'dark',
      locale: 'en-US',
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    await openApp(page, baseUrl);
    await page.evaluate(() => window.scrollTo(0, 0));
    await saveViewportScreenshot(page, screenshotOutput('main-interface.png'));

    await page
      .getByTestId('file-input')
      .setInputFiles([
        fixture('true-transparent-circle.png'),
        fixture('antialiased-circle.png'),
        fixture('unused-alpha.png'),
        fixture('rgb-white-background.png'),
        fixture('baked-checkerboard.png'),
        fixture('transparent-padding.png'),
        fixture('soft-shadow.png'),
      ]);
    await waitForAnalyzed(page, 7);
    await scrollToTestId(page, 'batch-summary');
    const batchScreenshot = await saveViewportScreenshot(
      page,
      screenshotOutput('batch-analysis.png'),
    );

    await selectRecord(page, 'transparent-padding.png');
    await page.getByTestId('preview-background-black').click();
    await page.getByTestId('toggle-bbox').check();
    await page.getByTestId('toggle-margins').check();
    await scrollToTestId(page, 'detail-panel');
    await saveViewportScreenshot(page, screenshotOutput('detail-preview.png'));
    await context.close();
    return batchScreenshot;
  } finally {
    await browser.close();
  }
}

async function generateHeroGif(baseUrl: string, paddingLabel: string): Promise<void> {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: heroViewport,
      deviceScaleFactor: 1,
      colorScheme: 'dark',
      locale: 'en-US',
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    await openApp(page, baseUrl);
    await installMediaCue(page);

    const frames: CapturedFrame[] = [];
    await setMediaCue(
      page,
      'Step 1 · RGB PNG · no alpha channel',
      'Drop a PNG that only looks transparent',
      'warning',
    );
    await page.evaluate(() => window.scrollTo(0, 0));
    await stageDrop(page, 'rgb-white-background.png', async () => {
      frames.push(await captureHeroFrame(page, 800));
    });

    await waitForAnalyzed(page, 1);
    await selectRecord(page, 'rgb-white-background.png');
    await scrollToTestId(page, 'detail-panel');
    await setMediaCue(page, 'Analysis complete · fully opaque', 'No real transparency', 'danger');
    frames.push(await captureHeroFrame(page, 1_400));

    await page.evaluate(() => window.scrollTo(0, 0));
    await setMediaCue(
      page,
      'Step 2 · RGBA PNG · real alpha pixels',
      'Now drop a genuinely transparent PNG',
    );
    await stageDrop(page, 'true-transparent-circle.png', async () => {
      frames.push(await captureHeroFrame(page, 700));
    });

    await waitForAnalyzed(page, 2);
    await selectRecord(page, 'true-transparent-circle.png');
    await scrollToTestId(page, 'detail-panel');
    await setMediaCue(page, 'Alpha pixels verified locally', 'Real transparency detected');
    frames.push(await captureHeroFrame(page, 1_300));

    await page.getByTestId('preview-background-black').click();
    await scrollToTestId(page, 'detail-panel');
    await setMediaCue(page, 'Multi-background preview', 'Check the asset on black');
    frames.push(await captureHeroFrame(page, 900));

    await page.getByTestId('preview-background-red').click();
    await scrollToTestId(page, 'detail-panel');
    await setMediaCue(page, 'Multi-background preview', 'Then inspect it on red');
    frames.push(await captureHeroFrame(page, 900));

    await page.evaluate(() => window.scrollTo(0, 0));
    await setMediaCue(
      page,
      'Step 3 · padded transparent asset',
      'Drop an asset with hidden empty space',
      'warning',
    );
    await stageDrop(page, 'transparent-padding.png', async () => {
      frames.push(await captureHeroFrame(page, 700));
    });

    await waitForAnalyzed(page, 3);
    await selectRecord(page, 'transparent-padding.png');
    await page.getByTestId('preview-background-checker').click();
    await page.getByTestId('toggle-bbox').check();
    await page.getByTestId('toggle-margins').check();
    await scrollToTestId(page, 'detail-panel');
    await setMediaCue(
      page,
      `Transparent margins · ${paddingLabel}`,
      'Transparent padding detected',
    );
    frames.push(await captureHeroFrame(page, 1_600));

    const downloadPromise = page.waitForEvent('download');
    await page.getByTestId('export-json').click();
    const download = await downloadPromise;
    assert.match(download.suggestedFilename(), /^truealpha-report-\d{4}-\d{2}-\d{2}\.json$/);
    const downloadPath = await download.path();
    assert.ok(downloadPath, 'The report export must create a local download.');
    const report = JSON.parse(await readFile(downloadPath, 'utf8')) as { results?: unknown[] };
    assert.equal(
      report.results?.length,
      3,
      'The exported report must include all three demo PNGs.',
    );
    await page.getByTestId('export-json').scrollIntoViewIfNeeded();
    await setMediaCue(page, 'Step 4 · local report', 'JSON export complete');
    frames.push(await captureHeroFrame(page, 900));

    assert.equal(
      frames.reduce((total, frame) => total + frame.delayMs, 0),
      9_200,
      'The intended hero timeline changed unexpectedly.',
    );
    let gifBytes = encodeHeroGif(frames, 96);
    if (gifBytes.length >= maxGifBytes) gifBytes = encodeHeroGif(frames, 64);
    if (gifBytes.length >= maxGifBytes) gifBytes = encodeHeroGif(frames, 48);
    assert.ok(
      gifBytes.length < maxGifBytes,
      `Hero GIF is too large: ${formatBytes(gifBytes.length)}.`,
    );
    await writeFile(output('hero.gif'), gifBytes);
    await context.close();
  } finally {
    await browser.close();
  }
}

async function verifyPng(
  relativePath: string,
  expected: { width: number; height: number },
): Promise<OutputInfo> {
  const bytes = await readFile(path.join(projectRoot, relativePath));
  const decoded = PNG.sync.read(bytes);
  assert.deepEqual(
    { width: decoded.width, height: decoded.height },
    expected,
    `${relativePath} has unexpected dimensions.`,
  );
  return { relativePath, width: decoded.width, height: decoded.height, bytes: bytes.length };
}

async function verifyOutputs(): Promise<OutputInfo[]> {
  const pngOutputs = await Promise.all([
    verifyPng('public/screenshots/main-interface.png', desktopViewport),
    verifyPng('public/screenshots/batch-analysis.png', desktopViewport),
    verifyPng('public/screenshots/detail-preview.png', desktopViewport),
    verifyPng('public/social-preview.png', socialViewport),
  ]);
  const heroBytes = await readFile(output('hero.gif'));
  const hero = inspectGif(heroBytes);
  assert.deepEqual(
    { width: hero.width, height: hero.height },
    heroViewport,
    'Hero GIF has unexpected dimensions.',
  );
  assert.ok(
    hero.durationMs >= heroDurationRange.minimum && hero.durationMs <= heroDurationRange.maximum,
    `Hero GIF duration must be 6-10 seconds, received ${hero.durationMs} ms.`,
  );
  assert.equal(hero.frameCount, 9, 'Hero GIF must contain all nine release-demo frames.');
  assert.ok(heroBytes.length < maxGifBytes, 'Hero GIF must remain under 5 MiB.');
  pngOutputs.push({
    relativePath: 'public/hero.gif',
    width: hero.width,
    height: hero.height,
    bytes: heroBytes.length,
    durationMs: hero.durationMs,
    frameCount: hero.frameCount,
  });
  return pngOutputs;
}

async function main(): Promise<void> {
  await Promise.all([
    stat(viteEntry),
    stat(fixture('antialiased-circle.png')),
    stat(fixture('unused-alpha.png')),
    stat(fixture('baked-checkerboard.png')),
    stat(fixture('soft-shadow.png')),
  ]);
  const paddingLabel = await validateFixtures();
  await mkdir(screenshotsDir, { recursive: true });

  const server = await ensureViteServer();
  console.log(`${server.reused ? 'Reusing' : 'Started'} TrueAlpha at ${server.url}`);
  try {
    const batchScreenshot = await generateStillMedia(server.url);
    await makeSocialPreview(batchScreenshot, output('social-preview.png'));
    await generateHeroGif(server.url, paddingLabel);
  } finally {
    await server.stop();
  }

  const outputs = await verifyOutputs();
  console.log('Release media generated and verified:');
  for (const item of outputs) {
    const animation =
      item.durationMs === undefined
        ? ''
        : `, ${item.frameCount} frames, ${(item.durationMs / 1_000).toFixed(1)} s`;
    console.log(
      `- ${item.relativePath}: ${item.width}x${item.height}, ${item.bytes} bytes (${formatBytes(item.bytes)})${animation}`,
    );
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? (error.stack ?? error.message) : error);
  process.exitCode = 1;
}
