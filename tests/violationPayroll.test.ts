import assert from 'node:assert/strict';
import test from 'node:test';
import { PayrollDeductionItem, ViolationRecord } from '../src/types';
import { unpaidViolationAmount } from '../src/utils/violationPayroll';
import { buildViolationPrintHtml, violationPrintBody } from '../src/utils/printViolation';

test('only unpaid violations for the driver and month count, regardless of legacy flag', () => {
  const records = [
    { driverId: 'd1', date: '2026-10-01', status: 'unpaid', amount: 50, deductedFromSalary: false },
    { driverId: 'd1', date: '2026-10-02', status: 'unpaid', amount: 30, deductedFromSalary: true },
    { driverId: 'd1', date: '2026-10-02', status: 'unpaid', amount: 900, approvalStatus: 'pending' },
    { driverId: 'd1', date: '2026-10-02', status: 'unpaid', amount: 10, approvalStatus: 'approved' },
    { driverId: 'd1', date: '2026-10-03', status: 'paid', amount: 100 },
    { driverId: 'd1', date: '2026-10-04', status: 'under_appeal', amount: 200 },
    { driverId: 'd1', date: '2026-10-05', status: 'disputed', amount: 300 },
    { driverId: 'd1', date: '2026-11-01', status: 'unpaid', amount: 400 },
    { driverId: 'd2', date: '2026-10-01', status: 'unpaid', amount: 500 },
  ] as ViolationRecord[];
  assert.equal(unpaidViolationAmount(records, 'd1', '2026-10'), 90);
  assert.equal(unpaidViolationAmount(records, 'd1', '2026-11'), 400);
  assert.equal(unpaidViolationAmount(records, 'd2', '2026-11'), 0);
});

test('printed violation escapes data and distinguishes approval, payment, and payroll deduction', () => {
  const record = {
    id: 'v1', violationNumber: '<script>', violationType: '<img src=x>', date: '2026-10-01',
    status: 'unpaid', approvalStatus: 'pending', amount: 100, notes: '<b>note</b>',
  } as ViolationRecord;
  const html = violationPrintBody(record, '<driver>', 'XYZ', {
    paidAmount: 25, amount: 100,
  } as PayrollDeductionItem);
  assert.match(html, /بانتظار الاعتماد/);
  assert.match(html, /غير مسددة/);
  assert.match(html, /مؤكد جزئياً/);
  assert.match(html, /&lt;driver&gt;/);
  assert.doesNotMatch(html, /<script>|<img src=x>|<b>note<\/b>/);
  assert.match(violationPrintBody(record, 'Driver', 'XYZ', undefined), /لم يتم التحقق/);
});

test('violation PDFs offer explicit languages and keep the recorded date and time', () => {
  const record = {
    id: 'v1', violationNumber: '1234567890', violationType: 'تجاوز السرعة المحددة',
    date: '2026-10-25', time: '14:30', createdAt: '2026-11-01T22:45:00Z',
    status: 'unpaid', approvalStatus: 'pending', amount: 1500, notes: 'ملاحظة يدوية',
  } as ViolationRecord;
  const english = buildViolationPrintHtml(record, 'Driver', 'ABC 123', null, 'en');
  assert.match(english, /<html lang="en" dir="ltr">/);
  assert.match(english, /Traffic Violation Record/);
  assert.match(english, /Exceeding the Speed Limit/);
  assert.match(english, /1234567890/);
  assert.match(english, /2026-10-25/);
  assert.match(english, /02:30 PM/);
  assert.match(english, /1,500 SAR/);
  assert.match(english, /Pending Approval/);
  assert.match(english, /No deduction voucher recorded/);
  assert.match(english, /ملاحظة يدوية/);
  assert.doesNotMatch(english, /2026-11-01|10:45 PM/);
  assert.doesNotMatch(english, /window\.addEventListener\('load'.*window\.print/s);

  const arabic = buildViolationPrintHtml(record, 'Driver', 'ABC 123', null, 'ar');
  assert.match(arabic, /<html lang="ar" dir="rtl">/);
  assert.match(arabic, /سجل مخالفة مرورية/);
  assert.match(arabic, /02:30 مساءً/);

  const customType = buildViolationPrintHtml({ ...record, violationType: 'ملاحظة عن تجاوز السرعة' }, 'Driver', 'ABC', null, 'en');
  assert.match(customType, /ملاحظة عن تجاوز السرعة/);
  assert.doesNotMatch(customType, /ملاحظة عن Speeding/);
});

test('missing violation date and time do not fall back to creation time', () => {
  const record = {
    id: 'v1', violationNumber: '123', violationType: 'Other',
    createdAt: '2026-11-01T22:45:00Z', status: 'paid', amount: 100,
  } as ViolationRecord;
  const html = buildViolationPrintHtml(record, 'Driver', 'ABC', undefined, 'en');
  assert.equal((html.match(/Not recorded/g) || []).length, 4);
  assert.doesNotMatch(html, /2026-11-01|10:45 PM/);
  assert.match(html, /Deduction status not verified/);
});
