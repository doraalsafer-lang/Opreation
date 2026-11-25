import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import type { DriverPerformanceSummary } from '../src/types/driverPerformance';
import { buildDriverPerformancePrintHtml } from '../src/utils/printDriverPerformance';
import { fitPerformancePrintPages } from '../src/utils/performancePrintFit';

const browser = process.env.FLEETOPS_PRINT_BROWSER;
const skip = browser ? false : 'Set FLEETOPS_PRINT_BROWSER to a Chromium browser executable';

interface PageResult {
  headerLoaded: boolean;
  footerLoaded: boolean;
  titleTop: number;
  contentBottom: number;
  contentLeft: number;
  contentRight: number;
  names: { id: string; part: string }[];
  contexts: { id: string; part: string }[];
  filters: { key: string; part: string }[];
  details: { id: string; field: string; part: string }[];
  recordIds: string[];
  trendIds: string[];
  scale: number;
  overflow: string[];
  overlaps: number;
}

const inspectScript = `
<script>
window.addEventListener('load', function () {
  var pages = Array.from(document.querySelectorAll('.lh-sheet.lh-paged')).map(function (sheet) {
    var sheetBounds = sheet.getBoundingClientRect();
    var top = sheetBounds.top;
    var header = sheet.querySelector('.lh-header');
    var footer = sheet.querySelector('.lh-footer');
    var content = sheet.querySelectorAll('.lh-titlebar, .perf-hero, .perf-status, .perf-kpis, .perf-charts, .perf-section-title, .perf-record-table, .perf-observations, .perf-detail-text, .perf-filter-text, .perf-page-number');
    var overflow = Array.from(sheet.querySelectorAll('.lh-body *')).filter(function (item) {
      var display = getComputedStyle(item).display;
      return item instanceof HTMLElement && display !== 'inline' && item.clientWidth > 0 && item.scrollWidth > item.clientWidth + 1;
    }).map(function (item) { return item.tagName + ':' + item.className; });
    var kpis = Array.from(sheet.querySelectorAll('.perf-kpi')).map(function (item) { return item.getBoundingClientRect(); });
    var overlaps = kpis.reduce(function (count, a, i) {
      return count + kpis.slice(i + 1).filter(function (b) {
        return a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
      }).length;
    }, 0);
    return {
      headerLoaded: header.complete && header.naturalWidth > 0,
      footerLoaded: footer.complete && footer.naturalWidth > 0,
      titleTop: sheet.querySelector('.lh-titlebar').getBoundingClientRect().top - top,
      contentBottom: Math.max.apply(null, Array.from(content).map(function (item) { return item.getBoundingClientRect().bottom - top; })),
      contentLeft: Math.min.apply(null, Array.from(content).map(function (item) { return item.getBoundingClientRect().left - sheetBounds.left; })),
      contentRight: Math.max.apply(null, Array.from(content).map(function (item) { return item.getBoundingClientRect().right - sheetBounds.left; })),
      names: Array.from(sheet.querySelectorAll('.perf-name-part')).map(function (name) {
        return { id: name.getAttribute('data-driver-id'), part: name.textContent };
      }),
      contexts: Array.from(sheet.querySelectorAll('.perf-context-part')).map(function (item) {
        return { id: item.getAttribute('data-driver-id'), part: item.textContent };
      }),
      filters: Array.from(sheet.querySelectorAll('.perf-filter-text')).map(function (item) {
        return { key: item.getAttribute('data-filter'), part: item.textContent };
      }),
      details: Array.from(sheet.querySelectorAll('.perf-inline-detail, .perf-detail-text[data-record-id]')).map(function (item) {
        return { id: item.getAttribute('data-record-id'), field: item.getAttribute('data-field'), part: item.textContent };
      }),
      recordIds: Array.from(sheet.querySelectorAll('tr[data-performance-record-id]')).map(function (item) {
        return item.getAttribute('data-performance-record-id');
      }),
      trendIds: Array.from(sheet.querySelectorAll('.perf-trend-svg g[data-record-id]')).map(function (item) {
        return item.getAttribute('data-record-id');
      }),
      scale: Number(sheet.querySelector('.perf-fit-content').style.transform.match(/scale\\(([^)]+)\\)/)[1]),
      overflow: overflow, overlaps: overlaps
    };
  });
  var result = document.createElement('pre');
  result.id = 'performance-layout-result';
  result.textContent = encodeURIComponent(JSON.stringify(pages));
  document.body.appendChild(result);
});
</script>`;

test('individual and grouped performance PDFs keep content inside the branded pages', { skip, timeout: 120000 }, () => {
  assert.ok(browser);
  const directory = mkdtempSync(path.join(tmpdir(), 'fleetops-performance-print-'));
  try {
    const summaries: DriverPerformanceSummary[] = Array.from({ length: 10 }, (_, index) => ({
      driver: {
        id: `d${index}`,
        fullName: index === 3 ? 'W'.repeat(180) : `Driver ${index + 1}`,
      },
      records: [], boundaryRecords: [], coveredDays: 30,
      totals: { workingHours: 1_000_000_000, orders: 1_000_000_000, delayMinutes: 1_000_000_000, distanceKm: 1_000_000_000, violations: 1_000_000_000 },
      rates: { deliveryRate: 85.5, acceptanceRate: 92.5 },
      ordersPerHour: 1.25, kmPerOrder: 10, score: 85, priority: index + 1, missingDriver: index === 3,
    }));
    const longNotes = `${'W'.repeat(1650)}\n${'x\n'.repeat(20)}last note`;
    const instructions = `Improve <quality>.\n${'\t'.repeat(90)}${'Follow up every day. '.repeat(25)}${'\u2028Next\u2029'.repeat(12)}`;
    const platformName = 'Platform ' + 'W'.repeat(180);
    const contractNumber = 'Contract ' + 'C'.repeat(180);
    summaries[0].records = Array.from({ length: 25 }, (_, index) => ({
      id: `r${index}`, driverId: 'd0', driverName: summaries[0].driver.fullName,
      periodStart: `2026-01-${String(index + 1).padStart(2, '0')}`,
      periodEnd: `2026-01-${String(index + 1).padStart(2, '0')}`,
      workingHours: 8, orders: 300 + index, delayMinutes: 10, distanceKm: 3000 + index,
      violations: 1, notes: index === 0 ? longNotes : '', improvementInstructions: index === 0 ? instructions : '',
      deliveryRate: 85.5, acceptanceRate: 92.5,
      source: 'csv', importId: 'batch', createdById: 'gm', createdByName: 'Manager', updatedById: 'gm',
      updatedByName: 'Manager', createdAt: '2026-01-01', updatedAt: '2026-01-01', revision: 0,
      platformId: 'p1', platformName, contractId: 'c1', contractNumber,
    }));
    const config = {
      periodDays: 30,
      weights: {
        workingHours: 20.12345678901234, orders: 19.87654321098766,
        delayMinutes: 10.12345678901234, distanceKm: 9.87654321098766,
        violations: 20, deliveryRate: 10.12345678901234, acceptanceRate: 9.87654321098766,
      },
      targets: {
        workingHours: 720, orders: 999_999_999.123456, delayMinutes: 43200,
        distanceKm: 999_999_999.123456, violations: 999_999_999.123456,
        deliveryRate: 99.99999999999999, acceptanceRate: 99.99999999999999,
      },
    };
    for (const language of ['ar', 'en'] as const) {
      const html = buildDriverPerformancePrintHtml({
        summaries, comparisonSummaries: summaries, language, periodStart: '2026-01-01', periodEnd: '2026-01-30',
        generatedAt: '2026-01-31T12:34:56.000Z',
        platformLabel: platformName, contractLabel: contractNumber,
        config,
      }).replace(/\/brand\/([\w.-]+)/g, (_match, name: string) => pathToFileURL(path.resolve('public', 'brand', name)).href)
        .replace('</body>', `<script>(${fitPerformancePrintPages.toString()})(document);</script></body>`);
      const input = path.join(directory, `performance-${language}.html`);
      const inspect = path.join(directory, `inspect-${language}.html`);
      const pdf = path.join(directory, `performance-${language}.pdf`);
      writeFileSync(input, html);
      writeFileSync(inspect, html.replace('</body>', `${inspectScript}</body>`));
      const flags = [
        '--headless=new', '--disable-gpu', '--disable-extensions', '--allow-file-access-from-files',
        '--disable-background-networking', '--no-pdf-header-footer', `--user-data-dir=${path.join(directory, `profile-${language}`)}`,
      ];
      const dom = execFileSync(browser, [...flags, '--virtual-time-budget=5000', '--dump-dom', pathToFileURL(inspect).href], {
        encoding: 'utf8', timeout: 60000, maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
      });
      const match = /<pre id="performance-layout-result">([\s\S]*?)<\/pre>/.exec(dom);
      assert.ok(match, 'Browser did not inspect the report');
      const pages = JSON.parse(decodeURIComponent(match[1])) as PageResult[];
      const mm = 96 / 25.4;
      assert.equal(pages.length, summaries.length);
      for (const [index, page] of pages.entries()) {
        assert.ok(page.headerLoaded && page.footerLoaded);
        assert.ok(page.titleTop >= 65 * mm, `Page ${index + 1} overlaps the header`);
        assert.ok(page.contentBottom <= 277 * mm, `Page ${index + 1} overlaps the footer: ${page.contentBottom / mm} mm`);
        assert.ok(page.contentLeft >= 0 && page.contentRight <= 210 * mm,
          `Page ${index + 1} overflows horizontally: ${page.contentLeft / mm}–${page.contentRight / mm} mm`);
        assert.deepEqual(page.overflow, [], `Page ${index + 1} has overflowing content`);
        assert.equal(page.overlaps, 0, `Page ${index + 1} has overlapping KPI cards`);
      }
      const names = pages.flatMap((page) => page.names);
      for (const summary of summaries) {
        assert.equal(names.filter((name) => name.id === summary.driver.id).map((name) => name.part).join(''), summary.driver.fullName);
      }
      const details = pages.flatMap((page) => page.details);
      const context = pages.flatMap((page) => page.contexts).filter((item) => item.id === 'd0').map((item) => item.part).join('');
      assert.ok(context.includes(platformName));
      assert.ok(context.includes(contractNumber));
      const filterParts = pages.flatMap((page) => page.filters);
      assert.deepEqual(filterParts.filter((item) => item.key === 'platform').map((item) => item.part), summaries.map(() => platformName));
      assert.deepEqual(filterParts.filter((item) => item.key === 'contract').map((item) => item.part), summaries.map(() => contractNumber));
      assert.equal(details.filter((item) => item.id === 'r0' && item.field === 'notes').map((item) => item.part).join(''), longNotes);
      assert.equal(details.filter((item) => item.id === 'r0' && item.field === 'improvementInstructions').map((item) => item.part).join(''), instructions);
      assert.ok(pages[0].scale < 1, 'The long report should be scaled to fit one page');
      assert.deepEqual(pages[0].details.map((item) => item.field), ['notes', 'improvementInstructions']);
      assert.equal(pages[0].recordIds.length, 25);
      assert.deepEqual(pages.flatMap((page) => page.recordIds), Array.from({ length: 25 }, (_, index) => `r${index}`));
      assert.deepEqual(pages.flatMap((page) => page.trendIds), Array.from({ length: 7 }, (_, index) => `r${index + 18}`));
      execFileSync(browser, [...flags, `--print-to-pdf=${pdf}`, pathToFileURL(input).href], {
        timeout: 60000, stdio: 'ignore',
      });
      const document = readFileSync(pdf).toString('latin1');
      assert.equal((document.match(/\/Type\s*\/Page(?=[\s/>])/g) || []).length, pages.length);

      const inlineHtml = buildDriverPerformancePrintHtml({
        summaries, comparisonSummaries: summaries, language, periodStart: '2026-01-01', periodEnd: '2026-01-30',
        generatedAt: '2026-01-31T12:34:56.000Z', config,
        platformLabel: '\u{1F7E5}'.repeat(24), contractLabel: '\u{1F7E5}'.repeat(24),
      }).replace(/\/brand\/([\w.-]+)/g, (_match, name: string) => pathToFileURL(path.resolve('public', 'brand', name)).href)
        .replace('</body>', `<script>(${fitPerformancePrintPages.toString()})(document);</script></body>`);
      const inlineInspect = path.join(directory, `inline-${language}.html`);
      writeFileSync(inlineInspect, inlineHtml.replace('</body>', `${inspectScript}</body>`));
      const inlineDom = execFileSync(browser, [...flags, '--virtual-time-budget=5000', '--dump-dom', pathToFileURL(inlineInspect).href], {
        encoding: 'utf8', timeout: 60000, maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
      });
      const inlineMatch = /<pre id="performance-layout-result">([\s\S]*?)<\/pre>/.exec(inlineDom);
      assert.ok(inlineMatch, 'Browser did not inspect inline filters');
      const inlinePages = JSON.parse(decodeURIComponent(inlineMatch[1])) as PageResult[];
      for (const [index, page] of inlinePages.entries()) {
        assert.ok(page.contentBottom <= 277 * mm && page.contentLeft >= 0 && page.contentRight <= 210 * mm,
          `Inline filters overflow page ${index + 1}: ${page.contentBottom / mm} mm`);
        assert.deepEqual(page.overflow, [], `Inline filters overflow their containers on page ${index + 1}`);
      }

      const stressRecords = Array.from({ length: 5 }, (_, index) => ({
        ...summaries[0].records[index], id: `stress-${index}`, driverId: 'stress',
        periodStart: `2026-01-${String(index * 6 + 1).padStart(2, '0')}`,
        periodEnd: `2026-01-${String(index * 6 + 6).padStart(2, '0')}`,
        workingHours: 144, orders: 1_000_000_000, delayMinutes: 8640, distanceKm: 1_000_000_000,
        violations: 1_000_000_000, notes: index === 0 ? 'W'.repeat(60) : '',
        improvementInstructions: index === 0 ? 'Y'.repeat(60) : '',
        platformName: '\u{1F7E5}'.repeat(20), contractNumber: '\u{1F7E5}'.repeat(20),
      }));
      const stress: DriverPerformanceSummary = {
        ...summaries[0], driver: { id: 'stress', fullName: 'W'.repeat(40), iqamaNumber: '2'.repeat(30) },
        records: stressRecords, coveredDays: 30,
        totals: { workingHours: 720, orders: 5_000_000_000, delayMinutes: 43200, distanceKm: 5_000_000_000, violations: 5_000_000_000 },
        rates: { deliveryRate: 85.5, acceptanceRate: 92.5 },
      };
      const stressConfig = {
        periodDays: 30,
        weights: { workingHours: 20, orders: 20, delayMinutes: 10, distanceKm: 10, violations: 20, deliveryRate: 10, acceptanceRate: 10 },
        targets: { workingHours: 720, orders: 300, delayMinutes: 60, distanceKm: 3000, violations: 2, deliveryRate: 100, acceptanceRate: 100 },
      };
      const stressHtml = buildDriverPerformancePrintHtml({
        summaries: [stress], comparisonSummaries: [stress, { ...stress, driver: { id: 'other', fullName: 'Other' } }],
        language, periodStart: '2026-01-01', periodEnd: '2026-01-30',
        generatedAt: '2026-01-31T12:34:56.000Z', config: stressConfig,
        platformLabel: '\u{1F7E5}'.repeat(24), contractLabel: '\u{1F7E5}'.repeat(24),
      }).replace(/\/brand\/([\w.-]+)/g, (_match, name: string) => pathToFileURL(path.resolve('public', 'brand', name)).href)
        .replace('</body>', `<script>(${fitPerformancePrintPages.toString()})(document);</script></body>`);
      const stressInspect = path.join(directory, `stress-${language}.html`);
      writeFileSync(stressInspect, stressHtml.replace('</body>', `${inspectScript}</body>`));
      const stressDom = execFileSync(browser, [...flags, '--virtual-time-budget=5000', '--dump-dom', pathToFileURL(stressInspect).href], {
        encoding: 'utf8', timeout: 60000, maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
      });
      const stressMatch = /<pre id="performance-layout-result">([\s\S]*?)<\/pre>/.exec(stressDom);
      assert.ok(stressMatch, 'Browser did not inspect the dense report');
      const stressPages = JSON.parse(decodeURIComponent(stressMatch[1])) as PageResult[];
      for (const [index, page] of stressPages.entries()) {
        assert.ok(page.contentBottom <= 277 * mm && page.contentLeft >= 0 && page.contentRight <= 210 * mm,
          `Dense report page ${index + 1} overflows: ${page.contentBottom / mm} mm`);
        assert.deepEqual(page.overflow, [], `Dense report has overflowing content on page ${index + 1}`);
        assert.equal(page.overlaps, 0, `Dense report has overlapping KPI cards on page ${index + 1}`);
      }
      assert.deepEqual(stressPages.flatMap((page) => page.recordIds), stressRecords.map((record) => record.id));
      assert.equal(stressPages.flatMap((page) => page.details).filter((item) => item.field === 'notes')
        .map((item) => item.part).join(''), 'W'.repeat(60));
    }
  } finally {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
