import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { inflateSync } from 'node:zlib';
import { buildOfficialPDFHtml } from '../src/utils/exportUtils';
import { getLetterheadCss } from '../src/utils/letterhead';
import { getLetterheadArtwork } from '../src/utils/brandAssets';
import { DEFAULT_COMPANY_SETTINGS } from '../src/services/settingsService';
import { buildViolationPrintHtml } from '../src/utils/printViolation';
import { buildRecurringShiftPrintHtml, getRecurringShiftRows } from '../src/modules/vehicles/recurringShiftSchedule';
import { buildDriverPerformancePrintHtml } from '../src/utils/printDriverPerformance';
import { fitPerformancePrintPages } from '../src/utils/performancePrintFit';
import type { DriverPerformanceSummary } from '../src/types/driverPerformance';
import type { Vehicle, ViolationRecord } from '../src/types';

const browser = process.env.FLEETOPS_PRINT_BROWSER;
const skip = !browser
  ? 'Set FLEETOPS_PRINT_BROWSER to a Chromium browser executable'
  : typeof WebSocket === 'undefined' ? 'A Node.js runtime with WebSocket support is required' : false;
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Timed out waiting for the print browser')), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

class DevTools {
  private nextId = 0;
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();

  constructor(private socket: WebSocket) {
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as { id?: number; result?: unknown; error?: { message: string } };
      if (message.id === undefined) return;
      const request = this.pending.get(message.id);
      if (!request) return;
      this.pending.delete(message.id);
      if (message.error) request.reject(new Error(message.error.message));
      else request.resolve(message.result);
    });
    socket.addEventListener('close', () => {
      for (const request of this.pending.values()) request.reject(new Error('Browser connection closed'));
      this.pending.clear();
    });
  }

  send<T>(method: string, params: object = {}, sessionId?: string): Promise<T> {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: (value) => resolve(value as T), reject });
      this.socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }

  closeBrowser(): boolean {
    if (this.socket.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify({ id: ++this.nextId, method: 'Browser.close' }));
    return true;
  }
}

async function startBrowser(directory: string): Promise<{ process: ChildProcess; devtools: DevTools }> {
  assert.ok(browser);
  const profile = path.join(directory, 'profile');
  const child = spawn(browser, [
    '--headless=new', '--disable-gpu', '--disable-extensions', '--no-first-run',
    '--disable-background-networking', '--allow-file-access-from-files',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: 'ignore' });
  const activePort = path.join(profile, 'DevToolsActivePort');
  const deadline = Date.now() + 20000;
  let startupError: Error | undefined;
  child.once('error', (error) => { startupError = error; });
  try {
    while (!existsSync(activePort) && child.exitCode === null && !startupError && Date.now() < deadline) await delay(50);
    if (startupError) throw startupError;
    if (!existsSync(activePort)) throw new Error('The print browser did not expose its debugging port');
    const [port, endpoint] = readFileSync(activePort, 'utf8').trim().split(/\r?\n/);
    const socket = new WebSocket(`ws://127.0.0.1:${port}${endpoint}`);
    await withTimeout(once(socket, 'open'), 10000);
    return { process: child, devtools: new DevTools(socket) };
  } catch (error) {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
    throw error;
  }
}

function objectDictionary(pdf: string, id: string): string {
  const match = new RegExp(`(?:^|[\\r\\n])${id}\\s+0\\s+obj\\s*<<([\\s\\S]*?)>>`).exec(pdf);
  assert.ok(match, `Missing PDF object ${id}`);
  return match[1];
}

function contentStream(pdf: Buffer, id: string): string {
  const text = pdf.toString('latin1');
  const match = new RegExp(`(?:^|[\\r\\n])${id}\\s+0\\s+obj\\s*<<([\\s\\S]*?)>>\\s*stream\\r?\\n`).exec(text);
  assert.ok(match, `Missing PDF content stream ${id}`);
  const length = /\/Length\s+(\d+)/.exec(match[1]);
  assert.ok(length, `Missing length for PDF stream ${id}`);
  const start = match.index + match[0].length;
  const bytes = pdf.subarray(start, start + Number(length[1]));
  return (match[1].includes('/FlateDecode') ? inflateSync(bytes) : bytes).toString('latin1');
}

type Matrix = [number, number, number, number, number, number];

function paintedImageBounds(stream: string, name: string): [number, number, number, number][] {
  let current: Matrix = [1, 0, 0, 1, 0, 0];
  const stack: Matrix[] = [];
  const bounds: [number, number, number, number][] = [];
  for (const rawLine of stream.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === 'q') stack.push([...current]);
    else if (line === 'Q') {
      const previous = stack.pop();
      assert.ok(previous, 'Unbalanced PDF graphics state');
      current = previous;
    } else if (line.endsWith(' cm')) {
      const values = line.slice(0, -3).trim().split(/\s+/).map(Number);
      if (values.length !== 6 || !values.every(Number.isFinite)) continue;
      const [a, b, c, d, e, f] = current;
      const [g, h, i, j, k, l] = values;
      current = [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
    } else if (line === `/${name} Do`) {
      const [a, b, c, d, e, f] = current;
      const xs = [e, a + e, c + e, a + c + e];
      const ys = [f, b + f, d + f, b + d + f];
      bounds.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
    }
  }
  return bounds;
}

function assertLetterheadOnEveryPage(pdf: Buffer, orientation: 'portrait' | 'landscape', minimumPages: number) {
  const text = pdf.toString('latin1');
  const pages = Array.from(text.matchAll(/(?:^|[\r\n])\d+\s+0\s+obj\s*<<\/Type\s+\/Page(?=[\s/>])([\s\S]*?)endobj/g));
  assert.ok(pages.length >= minimumPages, `Expected at least ${minimumPages} PDF pages, got ${pages.length}`);
  const width = orientation === 'portrait' ? 2480 : 3508;
  for (const [index, page] of pages.entries()) {
    const resources = /\/XObject\s*<<([\s\S]*?)>>/.exec(page[1]);
    const contents = /\/Contents\s+(\d+)\s+0\s+R/.exec(page[1]);
    const mediaBox = /\/MediaBox\s+\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(page[1]);
    assert.ok(resources && contents && mediaBox, `Missing image resources, page size or content on page ${index + 1}`);
    const [, pageWidth, pageHeight] = mediaBox.map(Number);
    const stream = contentStream(pdf, contents[1]);
    const images = Array.from(resources[1].matchAll(/\/(\w+)\s+(\d+)\s+0\s+R/g)).map((entry) => ({
      name: entry[1],
      dictionary: objectDictionary(text, entry[2]),
    }));
    for (const [label, height] of [['header', 744], ['footer', 208]] as const) {
      const image = images.find(({ dictionary }) => (
        /\/Subtype\s+\/Image\b/.test(dictionary)
        && new RegExp(`/Width\\s+${width}\\b`).test(dictionary)
        && new RegExp(`/Height\\s+${height}\\b`).test(dictionary)
      ));
      assert.ok(image, `Missing ${label} image on page ${index + 1}`);
      const bounds = paintedImageBounds(stream, image.name);
      assert.equal(bounds.length, 1, `${label} is not painted once on page ${index + 1}`);
      const [left, bottom, right, top] = bounds[0];
      const heightPoints = (label === 'header' ? 63 : 17.6) * 72 / 25.4;
      assert.ok(Math.abs(left) < 3 && Math.abs(right - pageWidth) < 3, `${label} has the wrong width on page ${index + 1}`);
      assert.ok(Math.abs(top - bottom - heightPoints) < 3, `${label} has the wrong height on page ${index + 1}`);
      assert.ok(Math.abs(label === 'header' ? top - pageHeight : bottom) < 3, `${label} is outside the page margin on page ${index + 1}`);
    }
  }
}

test('page-margin letterhead artwork is foreground content', () => {
  for (const orientation of ['portrait', 'landscape'] as const) {
    const css = getLetterheadCss(orientation);
    for (const margin of ['top', 'bottom']) {
      const rule = new RegExp(`@${margin}-center\\s*\\{([^}]*)\\}`).exec(css);
      assert.ok(rule);
      assert.match(rule[1], /content:image-set\(url\(.+\)\s+3\.125x\)/);
      assert.doesNotMatch(rule[1], /background\s*:/);
    }
  }
});

test('letterhead artwork reflects company settings and escapes XML', () => {
  const settings = { ...DEFAULT_COMPANY_SETTINGS, companyNameAr: 'شركة <اختبار>', companyNameEn: 'TEST & CO', crNumber: '12345', taxNumber: '67890' };
  for (const orientation of ['portrait', 'landscape'] as const) {
    const artwork = getLetterheadArtwork(orientation, settings);
    const header = decodeURIComponent(artwork.header);
    assert.match(header, /شركة &lt;اختبار&gt;/);
    assert.match(header, /TEST &amp; CO/);
    assert.match(header, /CR: 12345.*VAT: 67890/);
    assert.match(header, /#0F6B26/);
    assert.match(decodeURIComponent(artwork.watermark), /#111827/);
    assert.match(getLetterheadCss(orientation), /opacity:0\.05/);
  }
  assert.match(decodeURIComponent(getLetterheadArtwork('portrait', DEFAULT_COMPANY_SETTINGS).header), /CR: —.*VAT: —/);
});

test('print PDFs retain the letterhead with background graphics disabled', { skip, timeout: 90000 }, async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'fleetops-letterhead-'));
  let running: Awaited<ReturnType<typeof startBrowser>> | undefined;
  try {
    running = await startBrowser(directory);
    const { devtools } = running;
    const { targetId } = await devtools.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await devtools.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
    await devtools.send('Page.enable', {}, sessionId);

    const violation = {
      id: 'v1', violationNumber: '1234567890', date: '2026-10-13', time: '14:30',
      violationType: 'تجاوز السرعة المحددة', status: 'unpaid', approvalStatus: 'pending', amount: 113,
    } as ViolationRecord;
    const vehicles = Array.from({ length: 9 }, (_, i) => ({
      id: `v${i}`, make: 'Vehicle', model: 'Van', plateNumber: `PLATE-${i}`, shiftModeEnabled: true,
    })) as Vehicle[];
    const report = buildOfficialPDFHtml({
      filename: 'report', title: 'Test report', language: 'en', orientation: 'landscape',
      columns: [{ header: 'Vehicle', accessor: 'name' }],
      data: Array.from({ length: 50 }, (_, i) => ({ name: `Vehicle ${i}` })),
    });
    const longViolation = buildViolationPrintHtml({
      ...violation,
      notes: Array.from({ length: 400 }, (_, i) => `Additional note ${i}`).join(' '),
    }, 'Driver', 'PLATE-1', null, 'en');
    const performanceSummaries: DriverPerformanceSummary[] = Array.from({ length: 9 }, (_, index) => ({
      driver: { id: `driver-${index}`, fullName: `Driver ${index + 1}` },
      records: [], boundaryRecords: [], coveredDays: 30,
      totals: { workingHours: 240, orders: 300, delayMinutes: 10, distanceKm: 3000, violations: 1 },
      rates: { deliveryRate: 85, acceptanceRate: 90 },
      ordersPerHour: 1.25, kmPerOrder: 10, score: 85, priority: index + 1, missingDriver: false,
    }));
    const performance = (language: 'ar' | 'en') => buildDriverPerformancePrintHtml({
      summaries: performanceSummaries, periodStart: '2026-01-01', periodEnd: '2026-01-30',
      generatedAt: '2026-01-31T12:34:56.000Z', language,
      config: {
        periodDays: 30,
        weights: { workingHours: 20, orders: 40, delayMinutes: 10, distanceKm: 10, violations: 20, deliveryRate: 0, acceptanceRate: 0 },
        targets: { workingHours: 240, orders: 300, delayMinutes: 60, distanceKm: 3000, violations: 2, deliveryRate: 100, acceptanceRate: 100 },
      },
    }).replace('</body>', `<script>(${fitPerformancePrintPages.toString()})(document);</script></body>`);
    const cases = [
      { name: 'violation', html: buildViolationPrintHtml(violation, 'Driver', 'PLATE-1', null, 'ar'), orientation: 'portrait' as const, pages: 1 },
      { name: 'long-violation', html: longViolation, orientation: 'portrait' as const, pages: 2 },
      { name: 'fallback-violation', html: longViolation.replace('<head>', '<head><script>CSS.supports = function () { return false; };</script>'), orientation: 'portrait' as const, pages: 2 },
      { name: 'report', html: report, orientation: 'landscape' as const, pages: 2 },
      { name: 'schedule', html: buildRecurringShiftPrintHtml(getRecurringShiftRows(vehicles, []), 'en'), orientation: 'landscape' as const, pages: 2 },
      { name: 'performance-ar', html: performance('ar'), orientation: 'portrait' as const, pages: 9 },
      { name: 'performance-en', html: performance('en'), orientation: 'portrait' as const, pages: 9 },
    ];

    for (const fixture of cases) {
      const file = path.join(directory, `${fixture.name}.html`);
      const html = fixture.html
        .replace(/@import url\([^)]*\);/, '')
        .replace(/\/brand\/([\w.-]+)/g, (_match, name: string) => pathToFileURL(path.resolve('public', 'brand', name)).href);
      writeFileSync(file, html);
      await devtools.send('Page.navigate', { url: pathToFileURL(file).href }, sessionId);
      const deadline = Date.now() + 15000;
      let ready = false;
      while (!ready && Date.now() < deadline) {
        const result = await devtools.send<{ result: { value?: boolean } }>('Runtime.evaluate', {
          expression: `location.href === ${JSON.stringify(pathToFileURL(file).href)} && document.readyState === 'complete' && Array.from(document.images).every(image => image.complete && image.naturalWidth > 0)`,
          returnByValue: true,
        }, sessionId);
        ready = result.result.value === true;
        if (!ready) await delay(50);
      }
      assert.ok(ready, `${fixture.name} did not finish loading its artwork`);
      if (fixture.name === 'fallback-violation') {
        const mode = await devtools.send<{ result: { value?: boolean } }>('Runtime.evaluate', {
          expression: "document.documentElement.classList.contains('lh-page-margins')",
          returnByValue: true,
        }, sessionId);
        assert.equal(mode.result.value, false, 'The fallback print layout should not use page-margin boxes');
      }
      for (const printBackground of [false, true]) {
        const result = await devtools.send<{ data: string }>('Page.printToPDF', {
          printBackground, preferCSSPageSize: true, displayHeaderFooter: false,
        }, sessionId);
        const pdf = Buffer.from(result.data, 'base64');
        assertLetterheadOnEveryPage(pdf, fixture.orientation, fixture.pages);
        if (process.env.FLEETOPS_PRINT_OUTPUT_DIR) {
          writeFileSync(path.join(process.env.FLEETOPS_PRINT_OUTPUT_DIR, `${fixture.name}-${printBackground ? 'background' : 'no-background'}.pdf`), pdf);
        }
      }
    }
  } finally {
    try {
      if (running && running.process.exitCode === null && running.process.signalCode === null) {
        const exited = once(running.process, 'exit');
        if (!running.devtools.closeBrowser()) running.process.kill();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const didExit = await Promise.race([
          exited.then(() => true),
          new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), 5000); }),
        ]);
        if (timer) clearTimeout(timer);
        if (!didExit) {
          running.process.kill();
          await exited;
        }
      }
    } finally {
      rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }
});
