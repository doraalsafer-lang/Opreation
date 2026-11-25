import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { buildRecurringShiftPrintHtml, getRecurringShiftRows } from '../src/modules/vehicles/recurringShiftSchedule';
import type { Driver, Vehicle } from '../src/types';

const browser = process.env.FLEETOPS_PRINT_BROWSER;
const skip = browser ? false : 'Set FLEETOPS_PRINT_BROWSER to a Chromium browser executable';

interface PageResult {
  title: string;
  number: string;
  headerLoaded: boolean;
  footerLoaded: boolean;
  tableVisible: boolean;
  noteBottom: number | null;
  titleTop: number;
  rows: { vehicle: string; vehicleName: string; vehicleReference: string | null; day: string; night: string; bottom: number }[];
}

const inspectScript = `
<script>
window.addEventListener('error', function (event) { document.body.setAttribute('data-probe-error', event.error && event.error.stack || event.message); });
window.addEventListener('load', function () {
    document.body.setAttribute('data-probe-stage', 'loaded');
    window.dispatchEvent(new Event('beforeprint'));
    document.body.setAttribute('data-probe-stage', 'paginated');
    var pages = Array.from(document.querySelectorAll('.lh-sheet.lh-paged')).map(function (sheet) {
      var top = sheet.getBoundingClientRect().top;
      var note = sheet.querySelector('.shift-note');
      var table = sheet.querySelector('.shift-table');
      var header = sheet.querySelector('.lh-header');
      var footer = sheet.querySelector('.lh-footer');
      return {
        title: sheet.querySelector('.lh-titlebar h1').textContent,
        number: sheet.querySelector('.lh-ref-badge').textContent,
        headerLoaded: header.complete && header.naturalWidth > 0,
        footerLoaded: footer.complete && footer.naturalWidth > 0,
        tableVisible: getComputedStyle(table).display !== 'none',
        noteBottom: note ? note.getBoundingClientRect().bottom - top : null,
        titleTop: sheet.querySelector('.lh-titlebar').getBoundingClientRect().top - top,
        rows: Array.from(table.tBodies[0].rows).map(function (row) {
          return {
            vehicle: row.querySelector('.vehicle-cell').textContent,
            vehicleName: row.querySelector('.shift-vehicle-name').textContent,
            vehicleReference: row.querySelector('.shift-vehicle-reference')?.textContent || null,
            day: row.querySelector('.day-cell .shift-name').textContent,
            night: row.querySelector('.night-cell .shift-name').textContent,
            bottom: row.getBoundingClientRect().bottom - top
          };
        })
      };
    });
    var result = document.createElement('pre');
    result.id = 'print-layout-result';
    result.textContent = JSON.stringify(pages);
    document.body.appendChild(result);
});
</script>`;

function withBrowserLayout(html: string, check: (pages: PageResult[]) => void) {
  assert.ok(browser);
  const directory = mkdtempSync(path.join(tmpdir(), 'fleetops-print-'));
  try {
    const materialized = html
      .replace(/@import url\([^)]*\);/, '')
      .replace(/\/brand\/([\w.-]+)/g, (_match, name: string) => pathToFileURL(path.resolve('public', 'brand', name)).href);
    const input = path.join(directory, 'schedule.html');
    const inspect = path.join(directory, 'inspect.html');
    const output = path.join(directory, 'schedule.pdf');
    writeFileSync(input, materialized);
    writeFileSync(inspect, materialized.replace('</body>', `${inspectScript}</body>`));
    const flags = [
      '--headless=new', '--disable-gpu', '--disable-extensions', '--allow-file-access-from-files',
      '--disable-background-networking', '--no-pdf-header-footer', `--user-data-dir=${path.join(directory, 'profile')}`,
    ];
    const dom = execFileSync(browser, [...flags, '--virtual-time-budget=5000', '--dump-dom', pathToFileURL(inspect).href], {
      encoding: 'utf8', timeout: 60000, maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
    });
    const match = /<pre id="print-layout-result">([\s\S]*?)<\/pre>/.exec(dom);
    assert.ok(match, `Browser did not finish paginating the schedule: ${dom.match(/<body[^>]*>/)?.[0]}`);
    const pages = JSON.parse(match[1]) as PageResult[];
    check(pages);

    execFileSync(browser, [...flags, `--print-to-pdf=${output}`, pathToFileURL(input).href], {
      timeout: 60000, stdio: 'ignore',
    });
    const pdf = readFileSync(output).toString('latin1');
    assert.equal((pdf.match(/\/Type\s*\/Page(?=[\s/>])/g) || []).length, pages.length);
  } finally {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

function assertSafePageLayout(pages: PageResult[], language: 'ar' | 'en') {
  const mm = 96 / 25.4;
  assert.ok(pages.length > 1);
  for (const [index, page] of pages.entries()) {
    assert.ok(page.headerLoaded && page.footerLoaded);
    assert.ok(page.titleTop >= 65 * mm, `Page ${index + 1} overlaps the header`);
    assert.equal(page.number, language === 'en'
      ? `Page ${index + 1} of ${pages.length}`
      : `صفحة ${index + 1} من ${pages.length}`);
    assert.ok(page.rows.length <= 4);
    assert.equal(page.tableVisible, page.rows.length > 0);
    for (const row of page.rows) {
      assert.ok(row.bottom <= 188 * mm + 1, `Page ${index + 1} overlaps the footer`);
    }
    if (page.noteBottom !== null) assert.ok(page.noteBottom <= 188 * mm + 1);
  }
  assert.equal(pages.filter((page) => page.noteBottom !== null).length, 1);
  assert.notEqual(pages[pages.length - 1].noteBottom, null);
}

test('real PDFs keep every recurring shift within its numbered page', { skip }, () => {
  const vehicles = Array.from({ length: 12 }, (_, i) => ({
    id: `v${i}`, make: 'Vehicle', model: 'Van', plateNumber: `PLATE-${String(i + 1).padStart(2, '0')}`,
    shiftModeEnabled: true, dayDriverId: `d${i}`, nightDriverId: `n${i}`,
  })) as Vehicle[];
  const drivers = vehicles.flatMap((_, i) => [
    { id: `d${i}`, fullName: `Day Driver ${i + 1}` },
    { id: `n${i}`, fullName: `Night Driver ${i + 1}` },
  ]) as Driver[];
  for (const language of ['ar', 'en'] as const) {
    withBrowserLayout(buildRecurringShiftPrintHtml(getRecurringShiftRows(vehicles, drivers), language), (pages) => {
      assertSafePageLayout(pages, language);
      assert.ok(pages.length >= 4);
      const actual = pages.flatMap((page) => page.rows.map((row) => row.vehicle));
      for (const vehicle of vehicles) {
        assert.equal(actual.filter((name) => name.includes(vehicle.plateNumber)).length, 1);
      }
    });
  }
});

test('oversized shift rows preserve their full contents across PDF pages', { skip }, () => {
  const longName = Array.from({ length: 180 }, (_, i) => `word${i}`).join(' ');
  const vehicle = {
    id: 'v1', make: 'Vehicle', model: 'Van', plateNumber: 'LONG-PLATE',
    shiftModeEnabled: true, dayDriverId: 'd1',
  } as Vehicle;
  const rows = getRecurringShiftRows([vehicle], [{ id: 'd1', fullName: longName } as Driver]);
  withBrowserLayout(buildRecurringShiftPrintHtml(rows, 'en'), (pages) => {
    assertSafePageLayout(pages, 'en');
    const printedRows = pages.flatMap((page) => page.rows);
    const parts = printedRows.map((row) => row.day).filter((part) => part !== '—');
    assert.equal(parts.join(''), longName);
    assert.ok(parts.length > 1);
    assert.equal(printedRows[0].vehicleReference, null);
    assert.ok(printedRows.slice(1).every((row) => row.vehicleReference === 'LONG-PLATE'));
  });
});

test('continuations identify the vehicle while preserving oversized vehicle names', { skip }, () => {
  const longMake = Array.from({ length: 180 }, (_, i) => `vehicle${i}`).join(' ');
  const longDriver = Array.from({ length: 120 }, (_, i) => `driver${i}`).join(' ');
  const vehicle = {
    id: 'v1', make: longMake, model: 'Van', plateNumber: 'MATCH-PLATE',
    shiftModeEnabled: true, dayDriverId: 'd1',
  } as Vehicle;
  const rows = getRecurringShiftRows([vehicle], [{ id: 'd1', fullName: longDriver } as Driver]);
  withBrowserLayout(buildRecurringShiftPrintHtml(rows, 'ar'), (pages) => {
    assertSafePageLayout(pages, 'ar');
    const printedRows = pages.flatMap((page) => page.rows);
    assert.equal(printedRows.map((row) => row.vehicleName).filter((part) => part !== '—').join(''), rows[0].vehicleName);
    assert.equal(printedRows.map((row) => row.day).filter((part) => part !== '—').join(''), longDriver);
    assert.equal(printedRows[0].vehicleReference, null);
    assert.ok(printedRows.slice(1).every((row) => row.vehicleReference === 'MATCH-PLATE'));
  });
});

test('long schedules keep numbering and every vehicle beyond ten pages', { skip }, () => {
  const vehicles = Array.from({ length: 45 }, (_, i) => ({
    id: `v${i}`, make: 'Vehicle', model: 'Van', plateNumber: `PLATE-${String(i + 1).padStart(2, '0')}`,
    shiftModeEnabled: true,
  })) as Vehicle[];
  withBrowserLayout(buildRecurringShiftPrintHtml(getRecurringShiftRows(vehicles, []), 'en'), (pages) => {
    assertSafePageLayout(pages, 'en');
    assert.ok(pages.length > 10);
    const actual = pages.flatMap((page) => page.rows.map((row) => row.vehicle));
    for (const vehicle of vehicles) {
      assert.equal(actual.filter((name) => name.includes(vehicle.plateNumber)).length, 1);
    }
  });
});
