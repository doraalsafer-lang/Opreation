import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AuthProvider } from '../src/context/AuthContext';
import { LanguageProvider } from '../src/context/LanguageContext';
import { VehicleShiftManager } from '../src/modules/vehicles/VehicleShiftManager';
import { buildRecurringShiftPrintHtml, formatShiftTime12, getRecurringShiftRows } from '../src/modules/vehicles/recurringShiftSchedule';
import type { Driver, Vehicle, VehicleShift } from '../src/types';

const vehicles = [
  { id: 'v1', make: 'Toyota', model: 'Hiace', plateNumber: 'A <1>', shiftModeEnabled: true, dayShiftStartTime: '08:30', dayDriverId: 'd1', nightDriverId: 'd2' },
  { id: 'v2', make: 'Ford', model: 'Van', plateNumber: 'B 2', shiftModeEnabled: true },
  { id: 'v3', make: 'Other', model: 'Car', plateNumber: 'C 3', shiftModeEnabled: false },
] as Vehicle[];
const drivers = [
  { id: 'd1', fullName: 'أحمد & محمد', photoUrl: '/api/files/photo.png?x=1&y=2' },
  { id: 'd2', fullName: 'علي', avatar: '/api/files/avatar.png' },
] as Driver[];

test('recurring rows use the saved start time, default times and assigned drivers', () => {
  const rows = getRecurringShiftRows(vehicles, drivers);
  assert.equal(rows.length, 2);
  assert.deepEqual(
    rows.map(({ dayDriverName, nightDriverName, dayTime, nightTime }) => ({ dayDriverName, nightDriverName, dayTime, nightTime })),
    [
      { dayDriverName: 'أحمد & محمد', nightDriverName: 'علي', dayTime: '08:30 - 20:30', nightTime: '20:30 - 08:30' },
      { dayDriverName: 'غير معين', nightDriverName: 'غير معين', dayTime: '07:00 - 19:00', nightTime: '19:00 - 07:00' },
    ]
  );
});

test('print document contains all recurring rows safely, without operational history', () => {
  const rows = getRecurringShiftRows(vehicles, drivers);
  const html = buildRecurringShiftPrintHtml(rows);
  assert.match(html, /A &lt;1&gt;/);
  assert.match(html, /أحمد &amp; محمد/);
  assert.match(html, /08:30 صباحاً — 08:30 مساءً/);
  assert.match(html, /08:30 مساءً — 08:30 صباحاً/);
  assert.match(html, /دوام صباحي/);
  assert.match(html, /دوام مسائي/);
  assert.doesNotMatch(html, /السائق الصباحي|السائق المسائي/);
  assert.match(html, /src="\/api\/files\/photo\.png\?x=1&amp;y=2"/);
  assert.match(html, /src="\/api\/files\/avatar\.png"/);
  assert.match(html, /class="shift-avatar"/);
  assert.match(html, /onerror="this\.style\.display='none'"/);
  assert.match(html, /display:table-header-group/);
  assert.match(html, /page-break-inside:avoid/);
  assert.match(html, /@page \{ size:A4 landscape; margin:0; \}/);
  assert.doesNotMatch(html, /style\.textContent = '@page\{@top-center/);
  assert.match(html, /B 2/);
  assert.match(html, /غير معين/);
  assert.match(html, /class="shift-avatar"><span>؟<\/span>/);
  assert.doesNotMatch(html, /C 3/);
  assert.match(html, /size:A4 landscape/);
  assert.match(html, /سجلات التشغيل اليومية منفصلة/);
});

test('print splits any number of rows into letterhead pages with a repeated table header', () => {
  const many = Array.from({ length: 16 }, (_, i) => ({ ...vehicles[1], id: `m${i}`, plateNumber: `P${i}` })) as Vehicle[];
  const html = buildRecurringShiftPrintHtml(getRecurringShiftRows(many, drivers));
  assert.equal((html.match(/class="lh-sheet lh-paged"/g) || []).length, 4);
  assert.equal((html.match(/<th class="vehicle-heading">/g) || []).length, 4);
  assert.equal((html.match(/سجلات التشغيل اليومية منفصلة/g) || []).length, 1);
  assert.equal((html.match(/class="doc-title/g) || []).length <= 1, true);
  for (let i = 0; i < 16; i++) assert.match(html, new RegExp(`P${i}\\b`));
});

test('print times distinguish midnight, noon and 12-hour boundaries', () => {
  assert.equal(formatShiftTime12('00:00'), '12:00 صباحاً');
  assert.equal(formatShiftTime12('11:59'), '11:59 صباحاً');
  assert.equal(formatShiftTime12('12:00'), '12:00 مساءً');
  assert.equal(formatShiftTime12('23:59'), '11:59 مساءً');
  assert.equal(formatShiftTime12('invalid'), 'invalid');
  const rows = getRecurringShiftRows([{ ...vehicles[0], dayShiftStartTime: '00:00' }], drivers);
  const html = buildRecurringShiftPrintHtml(rows);
  assert.match(html, /12:00 صباحاً — 12:00 مساءً/);
  assert.match(html, /12:00 مساءً — 12:00 صباحاً/);
});

test('English schedule uses English labels and times without translating driver names', () => {
  const html = buildRecurringShiftPrintHtml(getRecurringShiftRows(vehicles, drivers), 'en');
  assert.match(html, /<html lang="en" dir="ltr">/);
  assert.match(html, /Permanent Recurring Shift Schedule/);
  assert.match(html, /Morning Shift/);
  assert.match(html, /Evening Shift/);
  assert.match(html, /08:30 AM — 08:30 PM/);
  assert.match(html, /Page 1 of 1/);
  assert.match(html, /أحمد &amp; محمد/);
  assert.match(html, /Unassigned/);
  assert.match(html, /class="shift-avatar"><span>\?<\/span>/);
  assert.doesNotMatch(html, /class="shift-avatar"><span>؟<\/span>/);
  assert.doesNotMatch(html, /الجدول الدائم المتكرر للورديات<\/h1>/);
});

test('print ignores unsafe photo URLs and escapes names', () => {
  const rows = getRecurringShiftRows([{ ...vehicles[0], plateNumber: 'A" <1>' }], [
    { id: 'd1', fullName: '<script>', photoUrl: 'javascript:alert(1)' } as Driver,
    { id: 'd2', fullName: 'Driver', avatar: 'https://example.test/a.png?x="quoted"' } as Driver,
  ]);
  const html = buildRecurringShiftPrintHtml(rows);
  assert.doesNotMatch(html, /javascript:alert/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /a\.png\?x=&quot;quoted&quot;/);
  assert.match(html, /data-vehicle-reference="A&quot; &lt;1&gt;"/);
});

test('shift management prints the permanent schedule separately from old operation records', () => {
  const shifts = [{
    id: 'legacy', vehicleId: 'v1', driverId: 'd1', shiftType: 'day_shift',
    shiftDate: '2025-01-01', startTime: '07:00', endTime: '18:00', plannedHours: 11,
    status: 'completed',
  }] as VehicleShift[];
  const html = renderToStaticMarkup(
    <LanguageProvider><AuthProvider>
      <VehicleShiftManager
        vehicles={vehicles} drivers={drivers} shifts={shifts}
        onEditVehicle={() => {}} onOpenCreateShift={() => {}} onEditShift={() => {}}
        onEndShift={() => {}} onDeleteShift={() => {}}
      />
    </AuthProvider></LanguageProvider>
  );
  assert.match(html, /طباعة الجدول الدائم/);
  assert.match(html, /طباعة الجدول الدائم \(عربي\)/);
  assert.match(html, /طباعة الجدول الدائم \(إنجليزي\)/);
  assert.match(html, /08:30 - 20:30/);
  assert.match(html, /نوع الوردية ومدتها المسجلة/);
  assert.match(html, /11h/);
  assert.match(html, /07:00.*18:00/);
  assert.doesNotMatch(html, /الورديات الصباحية 12h/);
});

test('the permanent schedule print button is disabled when there is no schedule', () => {
  const html = renderToStaticMarkup(
    <LanguageProvider><AuthProvider>
      <VehicleShiftManager
        vehicles={[]} drivers={[]} shifts={[]}
        onEditVehicle={() => {}} onOpenCreateShift={() => {}} onEditShift={() => {}}
        onEndShift={() => {}} onDeleteShift={() => {}}
      />
    </AuthProvider></LanguageProvider>
  );
  assert.match(html, /<button[^>]*disabled=""[^>]*>[\s\S]*?طباعة الجدول الدائم/);
});
