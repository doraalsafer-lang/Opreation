import assert from 'node:assert/strict';
import test from 'node:test';
import { getShiftHistoryExportFields } from '../src/modules/vehicles/shiftHistoryPrint';
import { buildOfficialPDFHtml } from '../src/utils/exportUtils';
import type { Driver, Vehicle, VehicleShift } from '../src/types';

const vehicles = [{ id: 'v1', make: 'Toyota', model: 'Van', plateNumber: 'ABC 123' }] as Vehicle[];
const drivers = [
  { id: 'd1', fullName: 'أحمد معتمد' },
  { id: 'd2', fullName: 'Colleague' },
] as Driver[];
const shift = {
  id: 's1', vehicleId: 'v1', driverId: 'd1', shiftType: 'day_shift', shiftDate: '2026-10-25',
  startTime: '07:00', endTime: '19:00', plannedHours: 12, status: 'completed',
  handoverToDriverId: 'd2', handoverCheckNotes: 'المبلغ غير مسددة',
  startOdometer: 1000, endOdometer: 1200,
} as VehicleShift;

test('English shift history PDF shows names, recorded details and localized statuses', () => {
  const fields = getShiftHistoryExportFields(vehicles, drivers);
  const html = buildOfficialPDFHtml({
    filename: 'shifts',
    title: 'سجل التشغيل اليومي للورديات',
    columns: [
      { header: 'المركبة ولوحة التسجيل', getValue: fields.vehicle },
      { header: 'نوع الوردية ومدتها المسجلة', getValue: fields.shift },
      { header: 'المندوب المستلم (قائد المركبة)', getValue: fields.driver },
      { header: 'التسليم للمندوب الزميل', getValue: fields.handover },
      { header: 'قراءات العداد والوقود', getValue: fields.odometer },
      { header: 'حالة الوردية', getValue: fields.status },
    ],
    data: [shift],
    language: 'en',
  });
  assert.match(html, /Toyota Van \(ABC 123\) • 2026-10-25/);
  assert.match(html, /Morning Shift • 07:00 - 19:00 • 12 h/);
  assert.match(html, /أحمد معتمد/);
  assert.match(html, /Colleague • المبلغ غير مسددة/);
  assert.match(html, /Start: 1,000 km • Handover: 1,200 km/);
  assert.match(html, /Completed and Handed Over/);
  assert.doesNotMatch(html, />v1<|>d1<|أحمد Approved/);
});

test('shift history fields preserve other export formats and missing recorded values', () => {
  const fields = getShiftHistoryExportFields(vehicles, drivers);
  assert.equal(fields.vehicle(shift), 'v1');
  assert.equal(fields.shift(shift), 'day_shift');
  assert.equal(fields.driver(shift), 'd1');
  assert.equal(fields.handover(shift), 'd2');
  assert.equal(fields.odometer(shift), 1000);
  assert.equal(fields.status(shift), 'completed');

  const missing = {
    ...shift, driverId: 'unknown', handoverToDriverId: undefined, handoverCheckNotes: undefined,
    plannedHours: 0, startOdometer: undefined, endOdometer: undefined, fuelLevel: 'half',
  } as VehicleShift;
  assert.equal(fields.driver(missing, 'en'), 'unknown');
  assert.equal(fields.handover(missing, 'en'), '-');
  assert.match(String(fields.shift(missing, 'en')), /Duration not recorded/);
  assert.equal(fields.odometer(missing, 'en'), 'Start: - km • Fuel: Half');
  assert.equal(fields.status(missing, 'ar'), 'مكتملة ومسلّمة');
});

test('all supported shift, status and fuel labels follow the selected print language', () => {
  const fields = getShiftHistoryExportFields(vehicles, drivers);
  const shiftLabels = [
    ['day_shift', 'Morning Shift', 'الوردية الصباحية'],
    ['night_shift', 'Evening Shift', 'الوردية المسائية'],
    ['custom_shift', 'Custom Shift', 'وردية مخصصة'],
  ] as const;
  for (const [shiftType, english, arabic] of shiftLabels) {
    const record = { ...shift, shiftType };
    assert.ok(String(fields.shift(record, 'en')).startsWith(english));
    assert.ok(String(fields.shift(record, 'ar')).startsWith(arabic));
  }
  const statuses = [
    ['active', 'In Operation', 'قيد التشغيل الميداني'],
    ['completed', 'Completed and Handed Over', 'مكتملة ومسلّمة'],
    ['scheduled', 'Scheduled', 'مجدولة قادمة'],
    ['cancelled', 'Cancelled', 'ملغاة'],
  ] as const;
  for (const [status, english, arabic] of statuses) {
    const record = { ...shift, status };
    assert.equal(fields.status(record, 'en'), english);
    assert.equal(fields.status(record, 'ar'), arabic);
  }
  const fuelLevels = [
    ['full', 'Full', 'ممتلئ'],
    ['half', 'Half', 'نصف'],
    ['quarter', 'Quarter', 'ربع'],
    ['empty', 'Empty', 'فارغ'],
  ] as const;
  for (const [fuelLevel, english, arabic] of fuelLevels) {
    const record = { ...shift, endOdometer: undefined, fuelLevel };
    assert.ok(String(fields.odometer(record, 'en')).endsWith(`Fuel: ${english}`));
    assert.ok(String(fields.odometer(record, 'ar')).endsWith(`الوقود: ${arabic}`));
  }
});
