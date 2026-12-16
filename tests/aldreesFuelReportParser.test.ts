import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { Driver, FuelChip, Vehicle } from '../src/types';
import {
  ALDREES_TEMPLATE_HEADERS,
  buildAldreesTemplateCsv,
  buildAldreesTemplateWorkbook,
  classifyAldreesPeriod,
  matchAldreesRows,
  matchSaudiPlate,
  normalizeSaudiPlate,
  parseAldreesDate,
  parseAldreesFuelReport,
  parseAldreesPeriod,
} from '../src/utils/aldreesFuelReportParser';

const driver = {
  id: 'd1',
  fullName: 'أحمد محمد',
  iqamaNumber: '2450000001',
  riderId: 'REF-100',
  phone: '0500000000',
  nationality: 'سعودي',
  iqamaExpiryDate: '2030-01-01',
  licenseNumber: '1',
  licenseType: 'خاص',
  licenseExpiryDate: '2030-01-01',
  status: 'active',
} as Driver;

const vehicle = {
  id: 'v1',
  plateNumber: '١٢٣٤ ب ر د',
  currentDriverId: 'd1',
  status: 'active',
} as unknown as Vehicle;

test('parses sparse Aldrees CSV/RDLC metadata, duplicate reference headers and footer totals', async () => {
  const csv = [
    'تقرير حركات الوقود',
    'اسم العميل,شركة درة السفير',
    'الفترة,من 01/11/2026 إلى 30/11/2026',
    '',
    'التاريخ,رقم الحركة,اسم السائق,رقم مرجع العميل,رقم مرجع العميل,نوع الوقود,نوع الخدمة,الكمية,سعر اللتر,المبلغ',
    '01/11/2026,T-1,أحمد محمد,REF-100,ب ر د 1234,بنزين 91,وقود,25.5,2,51',
    '15/11/2026,T-2,أحمد محمد,REF-100,1234 ب ر د,بنزين 91,وقود,12,2.25,27',
    'إجمالي الكمية,,37.5',
    'إجمالي المبلغ,,78',
  ].join('\r\n');

  const parsed = await parseAldreesFuelReport(new TextEncoder().encode(csv), {
    drivers: [driver],
    vehicles: [vehicle],
    fileName: 'aldrees.csv',
  });

  assert.equal(parsed.metadata.customerName, 'شركة درة السفير');
  assert.deepEqual([parsed.periodStart, parsed.periodEnd, parsed.periodType], ['2026-11-01', '2026-11-30', 'monthly']);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].customerReference, 'REF-100');
  assert.equal(parsed.rows[0].vehiclePlate, vehicle.plateNumber);
  assert.equal(parsed.rows[0].vehicleId, 'v1');
  assert.equal(parsed.rows[0].driverId, 'd1');
  assert.deepEqual(parsed.footer, {
    liters: 37.5,
    amountBeforeVat: null,
    vatAmount: null,
    totalWithVat: null,
    totalCost: 78,
  });
  assert.equal(parsed.reconciliation.reconciled, true);
  assert.deepEqual(parsed.errors, []);
});

test('normalizes and matches Saudi plates independent of RTL letter/digit order', () => {
  assert.equal(normalizeSaudiPlate('ب ر د ١٢٣٤'), 'BRD1234');
  assert.equal(normalizeSaudiPlate('3126.أ.ط.ص'), '3126ATX');
  assert.equal(matchSaudiPlate('1234 D R B', [vehicle])?.id, 'v1');
  assert.equal(matchSaudiPlate('ب ر د 9999', [vehicle]), null);

  const matched = matchAldreesRows([{
    date: '2026-11-01', periodStart: '2026-11-01', periodEnd: '2026-11-30',
    periodType: 'monthly', customerReference: 'REF-100', driverId: '', driverName: '',
    vehicleId: '', vehiclePlate: 'ب ر د 1234', transactionNumber: '', invoiceNumber: '',
    gasStation: '', stationCity: '', fuelType: 'بنزين 91', serviceType: 'fuel',
    liters: 1, pricePerLiter: 2, totalCost: 2, totalAmount: 2, odometer: 0,
    sourceRow: 2, sheetName: 'Sheet1', raw: {},
  }], { drivers: [driver], vehicles: [vehicle] });
  assert.equal(matched[0].driverId, 'd1');
  assert.equal(matched[0].vehicleId, 'v1');
});

test('fuel driver matching prioritizes an exact reference and rejects ambiguous names', () => {
  const other = {
    ...driver, id: 'd2', fullName: 'أحمد محمد علي', riderId: 'REF-200', iqamaNumber: '2450000002',
  };
  const chip = {
    id: 'chip-1', chipNumber: 'CARD-99', accountNumber: 'ACCOUNT-99', driverId: 'd1',
  } as FuelChip;
  const source = {
    date: '2026-11-01', customerReference: 'REF-100', driverName: 'أحمد محمد علي',
    vehiclePlate: vehicle.plateNumber, liters: 10, totalCost: 20, referenceName: 'اسم غير مطابق',
  };
  const exactReference = matchAldreesRows([source], { drivers: [other, driver], vehicles: [vehicle] });
  assert.equal(exactReference[0].driverId, 'd1');
  assert.equal(exactReference[0].driverName, 'أحمد محمد');

  const ambiguous = matchAldreesRows([{ ...source, customerReference: 'مرجع مجهول', driverName: 'أحمد محمد' }], {
    drivers: [driver, { ...driver, id: 'd3', iqamaNumber: '2450000003' }], vehicles: [vehicle],
  });
  assert.equal(ambiguous[0].driverId, '');
  assert.equal(ambiguous[0].driverName, '');

  const byChip = matchAldreesRows([{ ...source, customerReference: 'CARD-99', driverName: '' }], {
    drivers: [driver, other], vehicles: [vehicle], chips: [chip],
  });
  assert.equal(byChip[0].driverId, 'd1');
});

test('parses official RDLC sparse duplicate-reference columns and VAT totals', async () => {
  const csv = [
    'أسم العميل,(001129293) DURRAT ALSAFEER OPERATION AND MAINTENANCE COMPANY',
    'الفترة,01/11/2026 To 30/11/2026',
    'تاريخ الطباعة,30/11/2026',
    '',
    ',لوحة / بطاقة,رقم مرجع العميل,نوع الخدمة,رقم مرجع العميل,الكمية,المبلغ,الضريبة,شامل الضريبة',
    ',8584LDA,هجو الحبر,شريحة الكترونية,بنزين 91,40,80,12,92',
    ',3126.أ.ط.ص,احمد عمر هجو,شريحة الكترونية,ديزل,30,60,9,69',
    'إجمالي,,,,,70,140,21,161',
  ].join('\r\n');
  const parsed = await parseAldreesFuelReport(csv, {
    fileName: 'rdlc.csv',
    vehicles: [
      { id: 'v-latin', plateNumber: '8584LDA' } as Vehicle,
      { id: 'v-ar', plateNumber: '3126 أ ط ص', currentDriverId: 'd1' } as Vehicle,
    ],
  });
  assert.equal(parsed.metadata.customerCode, '001129293');
  assert.match(parsed.metadata.customerName || '', /DURRAT ALSAFEER/);
  assert.equal(parsed.rows[0].referenceName, 'هجو الحبر');
  assert.equal(parsed.rows[0].fuelType, 'بنزين 91');
  assert.equal(parsed.rows[0].amountBeforeVat, 80);
  assert.equal(parsed.rows[0].vatAmount, 12);
  assert.equal(parsed.rows[0].totalWithVat, 92);
  assert.equal(parsed.rows[1].vehicleId, 'v-ar');
  assert.deepEqual(parsed.footer, {
    liters: 70, amountBeforeVat: 140, vatAmount: 21, totalWithVat: 161, totalCost: 161,
  });
});

test('auto-detects clean template periods and raw Aldrees XLSX metadata without row dates', async () => {
  const clean = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(clean, XLSX.utils.aoa_to_sheet([
    [...ALDREES_TEMPLATE_HEADERS],
    ['2026-12-01', '2026-12-16', '8584LDA', 'REF-100', 'شريحة الكترونية', 'بنزين 91', 'بنزين 91', 40, 2.5, 100, 15, 115],
  ]), 'template');
  const cleanBytes = new Uint8Array(XLSX.write(clean, { type: 'array', bookType: 'xlsx' }));
  const cleanParsed = await parseAldreesFuelReport(cleanBytes, { fileName: 'aldrees-fuel-import-template.xlsx' });
  assert.equal(cleanParsed.rows.length, 1);
  assert.deepEqual(
    [cleanParsed.rows[0].date, cleanParsed.rows[0].periodStart, cleanParsed.rows[0].periodEnd],
    ['2026-12-16', '2026-12-01', '2026-12-16'],
  );
  assert.equal(cleanParsed.rows[0].pricePerLiter, 2.5);

  const matrix: unknown[][] = Array.from({ length: 16 }, (_, index) => [`metadata-${index + 1}`]);
  matrix[13] = Array.from({ length: 23 }, () => '');
  matrix[13][14] = '01/12/2026 To 16/12/2026';
  matrix[13][22] = 'الفترة';
  matrix[16] = ['', 'لوحة / بطاقة', 'رقم مرجع العميل', 'نوع الخدمة', 'رقم مرجع العميل', 'الكمية', 'المبلغ', 'الضريبة', 'شامل الضريبة'];
  for (let index = 0; index < 19; index++) {
    matrix.push(['', index % 2 ? '3123.أ.ط.ص' : '8584LDA', 'شيخ علي', 'شريحة الكترونية',
      index % 2 ? 'ديزل' : 'بنزين 91', 40, 100, 15, 115]);
  }
  matrix.push(['إجمالي']);
  matrix.push(['استخدام الوقود']);
  const raw = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(raw, XLSX.utils.aoa_to_sheet(matrix), 'rdlcWAIEARFleetWiseFuelUsageVAT');
  const rawBytes = new Uint8Array(XLSX.write(raw, { type: 'array', bookType: 'xlsx' }));
  const rawParsed = await parseAldreesFuelReport(rawBytes, {
    fileName: 'تقرير المركبات مصنف بالوقود المستخدم (1).xlsx',
  });
  assert.equal(rawParsed.rows.length, 19);
  assert.equal(rawParsed.rows[0].sourceRow, 18);
  assert.equal(rawParsed.rows.at(-1)?.sourceRow, 36);
  assert.equal(rawParsed.periodStart, '2026-12-01');
  assert.equal(rawParsed.periodEnd, '2026-12-16');
  assert.ok(rawParsed.rows.every((row) =>
    row.date === '2026-12-16' && row.pricePerLiter === 2.5 &&
    row.driverName === 'شيخ علي' && (row.fuelType === 'بنزين 91' || row.fuelType === 'ديزل')));
  assert.doesNotMatch(rawParsed.warnings.join(' '), /تعذر قراءة تاريخ|استخدام الوقود|رقم المركبة مفقود/);
});

test('classifies parsed date ranges and footer differences', async () => {
  assert.deepEqual(parseAldreesPeriod('01/11/2026 - 07/11/2026'), {
    periodStart: '2026-11-01', periodEnd: '2026-11-07', periodType: 'weekly',
  });
  assert.equal(classifyAldreesPeriod('2026-11-10', '2026-11-10'), 'daily');
  assert.equal(classifyAldreesPeriod('2026-11-01', '2026-11-30'), 'monthly');
  assert.equal(classifyAldreesPeriod('2026-11-02', '2026-11-10'), 'custom');

  const csv = `التاريخ,رقم المركبة,الكمية,المبلغ\n01/11/2026,ب ر د 1234,10,22\nإجمالي الكمية,,11\nإجمالي المبلغ,,23\n`;
  const parsed = await parseAldreesFuelReport(csv, { fileName: 'mismatch.csv' });
  assert.equal(parsed.reconciliation.reconciled, false);
  assert.equal(parsed.reconciliation.litersDelta, -1);
  assert.equal(parsed.reconciliation.costDelta, -1);
  assert.match(parsed.warnings.join(' '), /لا يطابق/);
});

test('reads common Aldrees date variants and ignores non-transaction summary rows', async () => {
  assert.equal(parseAldreesDate('18-Nov-2026 09:30'), '2026-11-18');
  assert.equal(parseAldreesDate('18 نوفمبر 2026'), '2026-11-18');
  assert.equal(parseAldreesDate('11/18/26'), '2026-11-18');
  assert.equal(parseAldreesDate(46000), '2025-12-09');
  const csv = [
    'التاريخ,رقم الحركة,اسم السائق,رقم مرجع العميل,رقم المركبة,الكمية,المبلغ',
    '18-Nov-2026,T-1,أحمد محمد,REF-100,ب ر د 1234,10,20',
    ',,,, ,10,20',
    '19 نوفمبر 2026,T-2,أحمد محمد,REF-100,ب ر د 1234,5,10',
    'التاريخ,رقم الحركة,اسم السائق,رقم مرجع العميل,رقم المركبة,الكمية,المبلغ',
  ].join('\r\n');
  const parsed = await parseAldreesFuelReport(csv, {
    fileName: 'date-variants.csv', drivers: [driver], vehicles: [vehicle],
  });
  assert.equal(parsed.rows.length, 2);
  assert.deepEqual(parsed.rows.map((row) => row.date), ['2026-11-18', '2026-11-19']);
  assert.doesNotMatch(parsed.warnings.join(' '), /تعذر قراءة تاريخ/);
});

test('reads XLS and XLSX and exposes standardized templates', async () => {
  const rows = [
    ['التاريخ', 'اسم السائق', 'رقم مرجع العميل', 'رقم المركبة', 'الكمية', 'المبلغ'],
    ['2026-11-01', 'أحمد محمد', 'REF-100', 'ب ر د 1234', 10, 20],
  ];
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), 'Report');

  for (const bookType of ['xlsx', 'biff8'] as const) {
    const bytes = new Uint8Array(XLSX.write(workbook, { type: 'array', bookType }));
    const parsed = await parseAldreesFuelReport(bytes, {
      drivers: [driver], vehicles: [vehicle],
      fileName: `report.${bookType === 'xlsx' ? 'xlsx' : 'xls'}`,
    });
    assert.equal(parsed.rows.length, 1);
    assert.equal(parsed.rows[0].totalCost, 20);
  }

  assert.equal(ALDREES_TEMPLATE_HEADERS.includes('رقم مرجع العميل'), true);
  const csvTemplate = buildAldreesTemplateCsv();
  assert.match(csvTemplate, /رقم مرجع العميل/);
  const xlsxTemplate = buildAldreesTemplateWorkbook();
  const templateBook = XLSX.read(xlsxTemplate, { type: 'array' });
  const headers = XLSX.utils.sheet_to_json(templateBook.Sheets[templateBook.SheetNames[0]], { header: 1 })[0] as string[];
  assert.deepEqual(headers, [...ALDREES_TEMPLATE_HEADERS]);
});

test('Aldrees D1 deduplication coexists across daily weekly monthly periods', () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE fuel_records (
    id TEXT PRIMARY KEY, vehiclePlate TEXT, periodStart TEXT, periodEnd TEXT, fuelType TEXT,
    totalCost REAL
  );`);
  sqlite.exec(fs.readFileSync('migrations/0005_aldrees_fuel_fields.sql', 'utf8'));
  const upsert = sqlite.prepare(`INSERT INTO fuel_records
    (id, vehiclePlate, periodStart, periodEnd, fuelType, serviceType, providerName, importBatchId, totalCost)
    VALUES (?, ?, ?, ?, ?, ?, 'الدريس', ?, ?)
    ON CONFLICT(vehiclePlate, periodStart, periodEnd, fuelType, serviceType)
    WHERE providerName='الدريس' AND importBatchId IS NOT NULL
      AND vehiclePlate IS NOT NULL AND periodStart IS NOT NULL AND periodEnd IS NOT NULL
    DO UPDATE SET totalCost=excluded.totalCost, importBatchId=excluded.importBatchId`);
  upsert.run('daily', '8584LDA', '2026-11-30', '2026-11-30', 'بنزين 91', 'شريحة الكترونية', 'A', 80);
  upsert.run('weekly', '8584LDA', '2026-11-24', '2026-11-30', 'بنزين 91', 'شريحة الكترونية', 'B', 400);
  upsert.run('monthly', '8584LDA', '2026-11-01', '2026-11-30', 'بنزين 91', 'شريحة الكترونية', 'C', 800);
  upsert.run('daily-again', '8584LDA', '2026-11-30', '2026-11-30', 'بنزين 91', 'شريحة الكترونية', 'A2', 82);
  const rows = sqlite.prepare(`SELECT COUNT(*) AS count FROM fuel_records`).get() as { count: number };
  const daily = sqlite.prepare(`SELECT totalCost FROM fuel_records WHERE periodStart='2026-11-30'`).get() as { totalCost: number };
  assert.equal(rows.count, 3);
  assert.equal(daily.totalCost, 82);
});
