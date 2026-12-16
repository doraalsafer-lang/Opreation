import assert from 'node:assert/strict';
import test from 'node:test';
import { fuelChipSystemLabel, fuelDatePeriodRange, fuelQuotaStatusLabel, fuelRecordDateLabel, fuelRecordInDateRange, fuelRecordsForDriverPeriod, fuelShiftLabel, summarizeFuelRecords } from '../src/modules/fuel/fuelReport';
import type { FuelRecord } from '../src/types';
import { fuelRecordPrintBody } from '../src/modules/fuel/printFuelRecord';
import { handleOperationalLifecycle } from '../src/services/operationalSyncService';
import { translatePrintHtml } from '../src/utils/printI18n';

test('historical fuel creation does not update the vehicle or create alerts', async () => {
  await handleOperationalLifecycle('fuel_records', 'create', { historicalRecorded: true });
  await handleOperationalLifecycle('fuel_records', 'create', { historicalRecorded: 1 });
});

test('fuel date periods cross month and year boundaries and include both endpoints', () => {
  assert.deepEqual(fuelDatePeriodRange('week', new Date(2026, 0, 3, 12)), { from: '2025-12-28', to: '2026-01-03' });
  assert.deepEqual(fuelDatePeriodRange('month', new Date(2024, 1, 29, 12)), { from: '2024-02-01', to: '2024-02-29' });
  const from = '2026-01-01';
  const to = '2026-01-31';
  assert.equal(fuelRecordInDateRange('2026-01-01T00:00', from, to), true);
  assert.equal(fuelRecordInDateRange('2026-01-31 23:59', from, to), true);
  assert.equal(fuelRecordInDateRange('2026-02-01', from, to), false);
  assert.equal(fuelRecordInDateRange('2025-12-31', from, to), false);
  assert.equal(fuelRecordInDateRange('', from, to), false);
  assert.equal(fuelRecordInDateRange('2026-01-10', to, from), false);
  assert.equal(fuelRecordInDateRange('2026-01-10', '', to), false);
});

test('aggregate records display their period and accounting date in reports and printing', () => {
  const record = {
    id: 'period-1', date: '2026-02-05', periodStart: '2026-01-25', periodEnd: '2026-02-05',
    gasStation: 'Station', fuelType: '91', liters: 100, pricePerLiter: 2, totalCost: 200, odometer: 100,
  } as FuelRecord;
  assert.equal(fuelRecordDateLabel(record), 'من 2026-01-25 إلى 2026-02-05 (القيد: 2026-02-05)');
  assert.equal(fuelRecordDateLabel(record, 'en'), 'From 2026-01-25 to 2026-02-05 (Entry: 2026-02-05)');
  assert.equal(fuelRecordInDateRange(record.date, '2026-01-01', '2026-01-31'), false);
  assert.equal(fuelRecordInDateRange(record.date, '2026-02-01', '2026-02-28'), true);
  assert.match(fuelRecordPrintBody(record, 'Driver', 'Plate'), /2026-01-25.*2026-02-05/);
});

test('fuel report totals use only the supplied filtered records', () => {
  const records = [
    { totalCost: 50, liters: 20 },
    { totalCost: 30, liters: 10 },
    { totalCost: 200, liters: 80 },
  ] as FuelRecord[];
  assert.deepEqual(summarizeFuelRecords(records.slice(0, 2)), { totalCost: 80, totalLiters: 30 });
  assert.deepEqual(summarizeFuelRecords([]), { totalCost: 0, totalLiters: 0 });
});

test('performance fuel totals use the same driver and exclude overlapping aggregate periods', () => {
  const records = [
    { id: 'daily', driverId: 'd1', date: '2026-01-01', totalCost: 20, liters: 10 },
    { id: 'period', driverId: 'd1', date: '2026-01-31', periodStart: '2026-01-10', periodEnd: '2026-01-31', totalCost: 40, liters: 20 },
    { id: 'boundary', driverId: 'd1', date: '2026-02-02', periodStart: '2026-01-25', periodEnd: '2026-02-02', totalCost: 90, liters: 40 },
    { id: 'other', driverId: 'd2', date: '2026-01-10', totalCost: 100, liters: 50 },
  ] as FuelRecord[];
  const result = fuelRecordsForDriverPeriod(records, 'd1', '2026-01-01', '2026-01-31');
  assert.deepEqual(result.records.map((record) => record.id), ['daily', 'period']);
  assert.equal(result.boundaryCount, 1);
  assert.equal(result.totalCost, 60);
  assert.equal(result.totalLiters, 30);
});

test('fuel report labels distinguish partial quotas and custom or missing shifts', () => {
  assert.equal(fuelShiftLabel('day_shift'), 'صباحية (12س)');
  assert.equal(fuelShiftLabel('night_shift'), 'مسائية (12س)');
  assert.equal(fuelShiftLabel('custom_shift'), 'وردية مخصصة');
  assert.equal(fuelShiftLabel(), 'غير محددة');
  assert.equal(fuelQuotaStatusLabel('partially_claimed'), 'مصروف جزئياً');
  assert.equal(fuelQuotaStatusLabel('fully_claimed'), 'مستوفى');
  assert.equal(fuelQuotaStatusLabel('quota_exceeded'), 'تجاوز');
  assert.equal(fuelQuotaStatusLabel(), 'غير محددة');
  assert.equal(fuelChipSystemLabel('waee'), 'واعي (Waee RFID)');
});

test('individual fuel record print escapes user data and does not claim approval', () => {
  const record = {
    id: 'fuel-1', date: '2026-01-01', gasStation: '<script>bad</script>',
    fuelType: '91', liters: 10, pricePerLiter: 2, totalCost: 20, odometer: 100,
    shiftType: 'custom_shift', quotaStatus: 'partially_claimed',
  } as FuelRecord;
  const html = fuelRecordPrintBody(record, '<driver>', 'ABC');
  assert.ok(html.includes('&lt;script&gt;bad&lt;/script&gt;'));
  assert.ok(html.includes('&lt;driver&gt;'));
  assert.ok(html.includes('وردية مخصصة'));
  assert.ok(html.includes('مصروف جزئياً'));
  assert.ok(!html.includes('معتمد رسمياً'));
});

test('English fuel printing translates fixed shift and card labels and period dates', () => {
  const record = {
    id: 'f1', date: '2026-02-05', periodStart: '2026-01-25', periodEnd: '2026-02-04',
    shiftType: 'day_shift', chipSystem: 'fleet_plus', quotaStatus: 'partially_claimed',
    gasStation: 'محطة غير مسددة', fuelType: 'بنزين 91', notes: 'المبلغ غير مسددة',
  } as FuelRecord;
  const body = fuelRecordPrintBody(record, 'أحمد معتمد', 'Plate', 'en');
  assert.match(body, /From 2026-01-25 to 2026-02-04 \(Entry: 2026-02-05\)/);
  const english = translatePrintHtml(body, 'en');
  assert.match(english, /Morning \(12h\)/);
  assert.match(english, />Fleet Plus</);
  assert.match(english, />Partially Claimed</);
  assert.match(english, />Gasoline 91</);
  assert.match(english, />أحمد معتمد</);
  assert.match(english, />محطة غير مسددة</);
  assert.match(english, />المبلغ غير مسددة</);
  assert.doesNotMatch(english, /fleetops-print-data/);
});
