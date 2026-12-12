import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import type { Driver } from '../src/types';
import {
  detectThreePlReportType,
  detectThreePlReportTypeFromHeaders,
  normalizeDate,
  normalizeMonth,
  parseDecimal,
  parseDeliveryQualityCsv,
  parseRiderPerformanceCsv,
  parseRiderDistanceCsv,
  matchRiderToDriver,
  THREE_PL_OFFICIAL_TEMPLATES,
} from '../src/utils/driverPerformance3plCsv';

const utf8 = (text: string) => new TextEncoder().encode(text);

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
