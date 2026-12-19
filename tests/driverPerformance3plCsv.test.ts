import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import type { Driver } from '../src/types';
import { countUnlinkedThreePlRows } from '../src/services/driverPerformanceService';
import {
  detectThreePlReportType,
  detectThreePlPeriodFromFileName,
  detectThreePlReportTypeFromHeaders,
  normalizeDate,
  normalizeMonth,
  inferThreePlPeriodFromContent,
  parseDecimal,
  parseDeliveryQualityCsv,
  parseRiderPerformanceCsv,
  parseRiderDistanceCsv,
  matchRiderToDriver,
  resolveThreePlDriver,
  THREE_PL_OFFICIAL_TEMPLATES,
} from '../src/utils/driverPerformance3plCsv';

const utf8 = (text: string) => new TextEncoder().encode(text);

test('3PL period inference recognizes filenames and report date values', () => {
  assert.deepEqual(inferThreePlPeriodFromContent('Rider Id,Rider Name\nR-100,Ahmed', 'Rider_Performance_2026-11.csv'), {
    periodType: 'monthly', periodStart: '2026-11-01', periodEnd: '2026-11-30', source: 'filename',
  });
  assert.deepEqual(inferThreePlPeriodFromContent('Created Date,Rider Id,Payable KM\n2026-12-01,R-100,10\n2026-12-07,R-100,12'), {
    periodType: 'weekly', periodStart: '2026-12-01', periodEnd: '2026-12-07', source: 'content',
  });
  assert.deepEqual(inferThreePlPeriodFromContent('Month,Rider Id\nNovember 2026,R-100'), {
    periodType: 'monthly', periodStart: '2026-11-01', periodEnd: '2026-11-30', source: 'content',
  });
});

test('3PL period inference reads filename ranges and month names but ignores unrelated numbers', () => {
  assert.deepEqual(detectThreePlPeriodFromFileName('rider_report_2026-10-01_2026-10-31.csv'), {
    periodType: 'monthly', periodStart: '2026-10-01', periodEnd: '2026-10-31', source: 'filename',
  });
  assert.deepEqual(detectThreePlPeriodFromFileName('Rider Performance 05-10-2026.csv'), {
    periodType: 'daily', periodStart: '2026-10-05', periodEnd: '2026-10-05', source: 'filename',
  });
  assert.deepEqual(detectThreePlPeriodFromFileName('تقرير أداء أكتوبر 2026.csv'), {
    periodType: 'monthly', periodStart: '2026-10-01', periodEnd: '2026-10-31', source: 'filename',
  });
  assert.equal(detectThreePlPeriodFromFileName('rider_performance_export.csv'), null);
  const unrelated = 'Rider Id,Batch Number,Notes\nR-100,2026-13-45,see 2026-11-01 memo';
  assert.equal(inferThreePlPeriodFromContent(unrelated, 'export.csv'), null);
});

test('manual period override beats the quality Month column and unlinked rows are counted', async () => {
  const csv = 'Month,Rider Id,City Name,Verification Success Rate\nNovember-26,R-100,Riyadh,95\n';
  const auto = await parseDeliveryQualityCsv(utf8(csv), { periodType: 'monthly', periodStart: '2026-10-01', periodEnd: '2026-10-31' });
  assert.equal(auto.rows[0].periodStart, '2026-11-01');
  const forced = await parseDeliveryQualityCsv(utf8(csv), {
    periodType: 'monthly', periodStart: '2026-10-01', periodEnd: '2026-10-31', forcePeriod: true,
  });
  assert.equal(forced.rows[0].periodStart, '2026-10-01');
  assert.equal(forced.rows[0].periodEnd, '2026-10-31');

  const drivers = [
    { id: 'd1', fullName: 'A', riderId: 'R-100' },
    { id: 'd2', fullName: 'B', riderId: 'R-200' },
  ];
  assert.equal(countUnlinkedThreePlRows(drivers, [
    { riderId: 'R-100' }, { riderId: 'r 200' }, { riderId: 'R-999' }, { riderId: 'R-998', matchStatus: 'stopped' },
    { riderId: 'X', driverId: 'd2' },
  ]), 1);
});

test('3PL CSV engine detects the three official formats and validates mismatches', async () => {
  const rider = `${THREE_PL_OFFICIAL_TEMPLATES.rider}R-100,Ahmed,RIYADH,Jahez,Van,B1,Compliant,,6,24,288,280,11٫7,96,8,2,92٫5,88,1,1,120,118,110,8,2,1,3,0,0,95\n`;
  const quality = `Month;Rider Id;Rider Name;City Name;Contract Name;Vehicle Type;Total Verification Requests;Successful Verification Requests;Verification Success Rate;Gross Orders;Completed Orders;Completed Orders In Time;Failed Orders By Rider;On Time Delivery Score;Fail Rate Score;Final Delivery Quality Score;Segment\nنوفمبر-26;R-100;Ahmed;RIYADH;Jahez;Motorcycle;100;92;92٫0;500;470;455;15;95;3;94;A\n`;
  const distance = `Created Date,Rider Id,Rider Name,City Name,Contract Name,Total KM,Payable KM,AVG KM,Completed Deliveries\n"Nov 30, 2026",R-100,Ahmed,RIYADH,Jahez,120٫5,115,40,12\n`;

  assert.equal(detectThreePlReportType(rider), 'rider');
  assert.equal(detectThreePlReportType(quality), 'quality');
  assert.equal(detectThreePlReportType(distance), 'distance');
  assert.equal(detectThreePlReportTypeFromHeaders(['Created Date', 'Rider Id', 'Total KM']), 'distance');

  const wrongRider = await parseRiderPerformanceCsv(utf8(distance), {
    periodType: 'monthly',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
  });
  assert.match(wrongRider.errors.join(' '), /لا يطابق|غير صالحة/);

  const wrongQuality = await parseDeliveryQualityCsv(utf8(rider), {
    periodType: 'monthly',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
  });
  assert.match(wrongQuality.errors.join(' '), /لا يطابق|غير صالحة/);
});

test('3PL CSV parser normalizes Arabic months, dates and decimal variants', async () => {
  assert.equal(normalizeMonth('نوفمبر-26'), '2026-11');
  assert.equal(normalizeMonth('November-26'), '2026-11');
  assert.equal(normalizeMonth('2026-11'), '2026-11');
  assert.equal(normalizeDate('Nov 30, 2026'), '2026-11-30');
  assert.equal(normalizeDate('30/11/2026'), '2026-11-30');
  assert.equal(parseDecimal('11٫5'), 11.5);
  assert.equal(parseDecimal('ظ«5'), 0.5);
  assert.equal(parseDecimal('1,250.50'), 1250.5);

  const qualityCsv = `Month;Rider Id;Rider Name;City Name;Contract Name;Vehicle Type;Total Verification Requests;Successful Verification Requests;Verification Success Rate;Gross Orders;Completed Orders;Completed Orders In Time;Failed Orders By Rider;On Time Delivery Score;Fail Rate Score;Final Delivery Quality Score;Segment\nنوفمبر-26;R-100;Ahmed;RIYADH;Jahez;Motorcycle;100;92;92٫0;500;470;455;15;95;3;94;A\n`;
  const quality = await parseDeliveryQualityCsv(utf8(qualityCsv), {
    periodType: 'monthly',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
  });
  assert.equal(quality.delimiter, ';');
  assert.equal(quality.rows.length, 1);
  assert.equal(quality.rows[0].monthLabel, 'نوفمبر-26');
  assert.equal(quality.rows[0].periodType, 'monthly');
  assert.equal(quality.rows[0].periodStart, '2026-11-01');
  assert.equal(quality.rows[0].periodEnd, '2026-11-30');
  assert.equal(quality.rows[0].segment, 'A');
});

test('3PL CSV parser detects windows-1256 encoded Arabic exports', async () => {
  const ascii = new TextEncoder();
  const prefix = ascii.encode('Month;Rider Id;Rider Name;City Name;Contract Name;Vehicle Type;Total Verification Requests;Successful Verification Requests;Verification Success Rate;Gross Orders;Completed Orders;Completed Orders In Time;Failed Orders By Rider;On Time Delivery Score;Fail Rate Score;Final Delivery Quality Score;Segment\nNovember-26;R-100;Ahmed;');
  const suffix = ascii.encode(';Jahez;Motorcycle;100;92;92.0;500;470;455;15;95;3;94;A\n');
  const bytes = new Uint8Array(prefix.length + 1 + suffix.length);
  bytes.set(prefix, 0);
  bytes[prefix.length] = 0xc7;
  bytes.set(suffix, prefix.length + 1);
  const parsed = await parseDeliveryQualityCsv(bytes, {
    periodType: 'monthly',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
  });
  assert.equal(parsed.encoding, 'windows-1256');
  assert.equal(parsed.rows.length, 1);
});

test('rider and quality reports preserve a daily period instead of changing it to monthly', async () => {
  const riderCsv = `${THREE_PL_OFFICIAL_TEMPLATES.rider}R-100,Ahmed,RIYADH,Jahez,Van,B1,Compliant,,6,1,12,11,11,92,1,0,95,90,0,0,10,9,9,0,0,0,0,0,0,98\n`;
  const qualityCsv = `Month,Rider Id,Rider Name,City Name,Contract Name,Vehicle Type,Total Verification Requests,Successful Verification Requests,Verification Success Rate,Gross Orders,Completed Orders,Completed Orders In Time,Failed Orders By Rider,On Time Delivery Score,Fail Rate Score,Final Delivery Quality Score,Segment\n2026-11-30,R-100,Ahmed,RIYADH,Jahez,Motorcycle,10,9,90,100,95,92,3,95,3,94,A\n`;
  const options = { periodType: 'daily' as const, periodStart: '2026-11-30', periodEnd: '2026-11-30' };
  const rider = await parseRiderPerformanceCsv(utf8(riderCsv), options);
  const quality = await parseDeliveryQualityCsv(utf8(qualityCsv), options);
  assert.equal(rider.periodType, 'daily');
  assert.equal(rider.rows[0].periodStart, '2026-11-30');
  assert.equal(rider.rows[0].periodEnd, '2026-11-30');
  assert.equal(quality.periodType, 'daily');
  assert.equal(quality.rows[0].periodStart, '2026-11-30');
  assert.equal(quality.rows[0].periodEnd, '2026-11-30');
});

test('distance CSV supports one-day, weekly, monthly and custom periods', async () => {
  const makeDistance = (dates: string[]) =>
    `Created Date,Rider Id,Rider Name,City Name,Contract Name,Total KM,Payable KM,AVG KM,Completed Deliveries\n${dates.map((date) =>
      `"${date}",R-100,Ahmed,RIYADH,Jahez,10٫5,9,10,4`).join('\n')}\n`;

  const daily = await parseRiderDistanceCsv(utf8(makeDistance(['Nov 30, 2026'])), {});
  assert.equal(daily.rows[0].periodType, 'daily');
  assert.equal(daily.rows[0].periodStart, '2026-11-30');
  assert.equal(daily.rows[0].periodEnd, '2026-11-30');

  const weeklyDates = ['Nov 24, 2026', 'Nov 25, 2026', 'Nov 26, 2026', 'Nov 27, 2026', 'Nov 28, 2026'];
  const weekly = await parseRiderDistanceCsv(utf8(makeDistance(weeklyDates)), {});
  assert.equal(weekly.periodType, 'weekly');
  assert.equal(weekly.periodStart, '2026-11-24');
  assert.equal(weekly.periodEnd, '2026-11-28');

  const monthlyDates = Array.from({ length: 30 }, (_, index) => `Nov ${index + 1}, 2026`);
  const monthly = await parseRiderDistanceCsv(utf8(makeDistance(monthlyDates)), {});
  assert.equal(monthly.periodType, 'monthly');

  const customDates = ['Nov 1, 2026', 'Nov 2, 2026', 'Nov 10, 2026', 'Dec 2, 2026', 'Dec 20, 2026'];
  const custom = await parseRiderDistanceCsv(utf8(makeDistance(customDates)), {});
  assert.equal(custom.periodType, 'custom');
  assert.equal(custom.periodStart, '2026-11-01');
  assert.equal(custom.periodEnd, '2026-12-20');
});

test('Rider IDs match actual drivers and unmatched IDs are reported', async () => {
  const drivers: Driver[] = [
    { id: 'd1', fullName: 'Ahmed', iqamaNumber: '1234567890', riderId: 'R-100', phone: '5', nationality: 'سعودي', iqamaExpiryDate: '2027-01-01', licenseNumber: '1', licenseType: 'خصوصي', licenseExpiryDate: '2027-01-01', status: 'active', startDate: '2026-01-01' },
  ];
  assert.equal(matchRiderToDriver('R-100', drivers)?.id, 'd1');
  assert.equal(matchRiderToDriver('R-999', drivers), null);

  const csv = `${THREE_PL_OFFICIAL_TEMPLATES.rider}R-100,Ahmed,RIYADH,Jahez,Van,B1,Compliant,,6,24,288,280,11.7,96,8,2,92.5,88,1,1,120,118,110,8,2,1,3,0,0,95\nR-999,Unknown,RIYADH,Jahez,Van,B1,Pending,,6,24,288,280,11.7,96,8,2,92.5,88,1,1,120,118,110,8,2,1,3,0,0,95\n`;
  const parsed = await parseRiderPerformanceCsv(utf8(csv), {
    periodType: 'monthly',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
  }, drivers);
  assert.deepEqual(parsed.unmatchedRiderIds, ['R-999']);
  assert.equal(parsed.rows.find((row) => row.riderId === 'R-100')?.driverId, 'd1');
});

test('all 3PL formats use the database name and never mistake city for a missing rider name', async () => {
  const driver = { id: 'd1', fullName: 'Database Name', riderId: 'R-100', iqamaNumber: '1' } as Driver;
  const period = { periodType: 'monthly' as const, periodStart: '2026-11-01', periodEnd: '2026-11-30' };
  const rider = await parseRiderPerformanceCsv(utf8('Rider Id,City Name,Contract Name,Vehicle Name\nR-100,Riyadh,Contract,Van\n'), period, [driver]);
  const quality = await parseDeliveryQualityCsv(utf8('Month,Rider Id,City Name,Verification Success Rate\nNovember-26,R-100,Riyadh,95\n'), period, [driver]);
  const distance = await parseRiderDistanceCsv(utf8('Date,Rider Id,City Name,Total KM\n2026-11-01,R-100,Riyadh,10\n'), period, [driver]);
  for (const result of [rider, quality, distance]) {
    assert.deepEqual(result.errors, []);
    assert.equal(result.rows[0].driverName, 'Database Name');
    assert.equal(result.rows[0].cityName, 'Riyadh');
    assert.equal(result.rows[0].driverId, 'd1');
  }
  const unmatched = await parseRiderPerformanceCsv(utf8('Rider Id,City Name,Contract Name,Vehicle Name\nR-999,Riyadh,Contract,Van\n'), period, [driver]);
  assert.equal(unmatched.rows[0].driverName, '');
  assert.deepEqual(unmatched.unmatchedRiderIds, ['R-999']);
  const ambiguous = { ...driver, id: 'd2' };
  assert.equal(matchRiderToDriver('r 100', [driver, ambiguous]), null);
  assert.deepEqual(resolveThreePlDriver({ riderId: 'R-100', driverName: 'Riyadh' }, [driver]),
    { riderId: 'R-100', driverId: 'd1', driverName: 'Database Name' });
  assert.deepEqual(resolveThreePlDriver({ riderId: 'R-100', driverName: 'Riyadh' }, [driver, ambiguous]),
    { riderId: 'R-100', driverName: 'Riyadh' });
  assert.equal(resolveThreePlDriver({ riderId: 'R-100', driverId: 'd2', driverName: 'Riyadh' }, [driver, { ...ambiguous, fullName: 'Other' }]).driverName, 'Other');
  const missingId = await parseRiderPerformanceCsv(utf8('Rider Id,City Name,Contract Name,Vehicle Name\n,Riyadh,Contract,Van\n'), period, [driver]);
  assert.match(missingId.errors.join(' '), /Rider Id/);
});

test('the 3 D1 report tables keep separate upsert keys and flexible periods coexist', () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync('migrations/0004_3pl_performance_tables.sql', 'utf8'));
  sqlite.exec(`CREATE TABLE drivers (id TEXT PRIMARY KEY, riderId TEXT);`);

  const rider = sqlite.prepare(`INSERT INTO rider_performance_reports_3pl
    (id, riderId, driverName, contractName, periodType, periodStart, periodEnd)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(riderId, periodStart, periodEnd, contractName)
    DO UPDATE SET driverName=excluded.driverName`);
  rider.run('r-daily', 'R-100', 'Ahmed Daily', 'Jahez', 'daily', '2026-11-30', '2026-11-30');
  rider.run('r-weekly', 'R-100', 'Ahmed Weekly', 'Jahez', 'weekly', '2026-11-24', '2026-11-30');
  rider.run('r-monthly', 'R-100', 'Ahmed Monthly', 'Jahez', 'monthly', '2026-11-01', '2026-11-30');
  rider.run('r-daily', 'R-100', 'Ahmed Updated', 'Jahez', 'daily', '2026-11-30', '2026-11-30');
  const riderCount = sqlite.prepare(`SELECT COUNT(*) AS count FROM rider_performance_reports_3pl`).get() as { count: number } | undefined;
  assert(riderCount);
  assert.equal(riderCount.count, 3);
  const dailyRow = sqlite.prepare(`SELECT driverName FROM rider_performance_reports_3pl WHERE periodType='daily'`).get() as { driverName: string } | undefined;
  assert(dailyRow);
  assert.equal(dailyRow.driverName, 'Ahmed Updated');

  sqlite.prepare(`INSERT INTO delivery_quality_reports_3pl
    (id, riderId, driverName, contractName, periodType, periodStart, periodEnd, segment)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(riderId, periodStart, periodEnd, contractName)
    DO UPDATE SET segment=excluded.segment`)
    .run('q-1', 'R-100', 'Ahmed', 'Jahez', 'monthly', '2026-11-01', '2026-11-30', 'A');
  sqlite.prepare(`INSERT INTO rider_distance_reports_3pl
    (id, riderId, driverName, recordDate, periodType, periodStart, periodEnd, contractName, totalKm)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(riderId, recordDate, contractName)
    DO UPDATE SET totalKm=excluded.totalKm`)
    .run('d-1', 'R-100', 'Ahmed', '2026-11-30', 'daily', '2026-11-30', '2026-11-30', 'Jahez', 120);

  const qualityCount = sqlite.prepare(`SELECT COUNT(*) AS count FROM delivery_quality_reports_3pl`).get() as { count: number } | undefined;
  const distanceCount = sqlite.prepare(`SELECT COUNT(*) AS count FROM rider_distance_reports_3pl`).get() as { count: number } | undefined;
  const riderFinalCount = sqlite.prepare(`SELECT COUNT(*) AS count FROM rider_performance_reports_3pl`).get() as { count: number } | undefined;
  assert(qualityCount && distanceCount && riderFinalCount);
  assert.equal(qualityCount.count, 1);
  assert.equal(distanceCount.count, 1);
  assert.equal(riderFinalCount.count, 3);
});
