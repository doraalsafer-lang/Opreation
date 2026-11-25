import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLetterheadDocument } from '../src/utils/letterhead';
import { buildOfficialPDFHtml, buildReportMemoHtml } from '../src/utils/exportUtils';
import { generatePayslipHtml } from '../src/utils/printPayslip';
import { preservePrintData, translateKnownPrintPhrase, translatePrintHeader, translatePrintHtml, translatePrintText } from '../src/utils/printI18n';
import type { DriverPayrollRecord } from '../src/types';

test('print text is translated only for whole known phrases', () => {
  assert.equal(translatePrintText('07:00 صباحاً — 07:00 مساءً', 'en'), '07:00 AM — 07:00 PM');
  assert.equal(translatePrintText('1,500 ر.س', 'en'), '1,500 SAR');
  assert.equal(translatePrintText('أحمد محمد', 'en'), 'أحمد محمد');
  assert.equal(translatePrintText('المبلغ', 'ar'), 'المبلغ');
});

test('html translation skips tags, styles and scripts', () => {
  const out = translatePrintHtml('<style>.a{content:"المبلغ"}</style><td class="المبلغ">المبلغ</td>', 'en');
  assert.match(out, /content:"المبلغ"/);
  assert.match(out, />Amount</);
});

test('print translation preserves marked user data in both languages', () => {
  const html = `<p>المبلغ</p><p>${preservePrintData('أحمد معتمد &lt;name&gt;')}</p><p>التاريخ</p>`;
  const english = translatePrintHtml(html, 'en');
  assert.match(english, /<p>Amount<\/p>/);
  assert.match(english, /<p>أحمد معتمد &lt;name&gt;<\/p>/);
  assert.match(english, /<p>Date<\/p>/);
  assert.doesNotMatch(english, /fleetops-print-data/);
  const arabic = translatePrintHtml(html, 'ar');
  assert.match(arabic, /<p>أحمد معتمد &lt;name&gt;<\/p>/);
  assert.doesNotMatch(arabic, /fleetops-print-data/);
});

test('letterhead document follows the English print language', () => {
  const html = buildLetterheadDocument({ title: 'سجل مخالفة مرورية', bodyHtml: '<p>اسم الكابتن</p>', language: 'en' });
  assert.match(html, /dir="ltr"/);
  const explicit = buildLetterheadDocument({
    title: 'x', bodyHtml: `<p>${preservePrintData('أحمد معتمد')}</p>`, language: 'en',
  });
  assert.match(explicit, /<p>أحمد معتمد<\/p>/);
  assert.doesNotMatch(explicit, /fleetops-print-data/);
  const auto = buildLetterheadDocument({ title: 'x', bodyHtml: '<p>اسم الكابتن</p>' });
  assert.match(auto, /dir="rtl"/);
  const fromStorage = (globalThis as any).localStorage;
  (globalThis as any).localStorage = { getItem: () => 'en' };
  try {
    const en = buildLetterheadDocument({ title: 'سجل مخالفة مرورية', bodyHtml: '<p>اسم الكابتن</p>' });
    assert.match(en, /dir="ltr"/);
    assert.match(en, /Driver Name/);
    assert.match(en, /Traffic Violation Record/);
  } finally {
    (globalThis as any).localStorage = fromStorage;
  }
});

test('English table PDF translates fixed report labels and preserves supplied data', () => {
  const html = buildOfficialPDFHtml({
    filename: 'violations',
    title: 'المخالفات المرورية',
    columns: [
      { header: 'نوع المخالفة', getValue: (item, language) => `${translateKnownPrintPhrase(item.type, language)} • 123` },
      { header: 'الاعتماد', getValue: (item, language) => translateKnownPrintPhrase(item.approval, language) },
      { header: 'اسم الكابتن', accessor: 'driver' },
    ],
    data: [{ type: 'تجاوز السرعة المحددة', approval: 'بانتظار الاعتماد', driver: 'أحمد معتمد' }],
    language: 'en',
  });
  assert.match(html, /Traffic Violations/);
  assert.match(html, /Violation Type/);
  assert.match(html, /Exceeding the Speed Limit • 123/);
  assert.match(html, /Pending Approval/);
  assert.match(html, />أحمد معتمد</);
  assert.doesNotMatch(html, /أحمد Approved|fleetops-print-data/);
  assert.match(html, /CR: /);
  assert.match(html, /VAT No\.: /);
  assert.doesNotMatch(html, /window\.addEventListener\('load'.*window\.print/s);
});

test('report PDF headers follow the chosen language independently of the app language', () => {
  const examples = [
    ['اسم المستند والملف', 'Document Name & File'],
    ['نوع الصيانة والورشة', 'Maintenance Type & Workshop'],
    ['المندوب المسلمة له البطاقة', 'Driver Issued Card'],
    ['المركبة ولوحة التسجيل', 'Vehicle & Registration Plate'],
    ['النوع والموديل', 'Make & Model'],
  ] as const;
  for (const [arabic, english] of examples) {
    assert.equal(translatePrintHeader(arabic, 'en'), english);
    assert.equal(translatePrintHeader(english, 'ar'), arabic);
  }
  const html = buildOfficialPDFHtml({
    filename: 'vehicles',
    title: 'Vehicles',
    columns: [{ header: 'Make & Model', accessor: 'name' }],
    data: [{ name: 'Toyota' }],
    language: 'ar',
  });
  assert.match(html, /<th>النوع والموديل<\/th>/);
  assert.match(html, />Toyota</);
});

test('English shift history reports translate their title and description', () => {
  const html = buildOfficialPDFHtml({
    filename: 'shifts',
    title: 'سجل التشغيل اليومي للورديات',
    subtitle: 'توثيق العداد والتسليم والورديات التي تم تسجيلها فعليًا؛ لا يغيّر هذا السجل الجدول الدائم للمركبة',
    columns: [],
    data: [],
    language: 'en',
  });
  assert.match(html, /Daily Shift Operations Log/);
  assert.match(html, /Recorded odometer readings, handovers, and shifts/);
  assert.doesNotMatch(html, /التشغيل اليومي للورديات|توثيق العداد والتسليم/);
});

test('English payslips use English number formatting', () => {
  const originalStorage = (globalThis as any).localStorage;
  (globalThis as any).localStorage = { getItem: () => 'en' };
  try {
    const html = generatePayslipHtml({
      payrollNumber: 'P1', driverName: 'أحمد معتمد', driverIqama: '123', month: '2026-10',
      status: 'approved', basicSalary: 1500, netSalary: 1500, notes: 'المبلغ غير مسددة',
    } as DriverPayrollRecord);
    assert.match(html, /1,500 SAR/);
    assert.match(html, /Delivery Driver Payroll Slip/);
    assert.match(html, /أحمد معتمد/);
    assert.match(html, /المبلغ غير مسددة/);
    assert.doesNotMatch(html, /أحمد Approved|fleetops-print-data/);
  } finally {
    (globalThis as any).localStorage = originalStorage;
  }
});

test('English report memos preserve typed names and notes while translating labels', () => {
  const originalStorage = (globalThis as any).localStorage;
  (globalThis as any).localStorage = { getItem: () => 'en' };
  try {
    const html = buildReportMemoHtml({
      id: 'm1',
      title: 'المبلغ غير مسددة',
      authorName: 'أحمد معتمد',
      summary: 'المبلغ غير مسددة <script>',
    });
    assert.match(html, /Official Administrative Memo/);
    assert.match(html, /أحمد معتمد/);
    assert.match(html, /المبلغ غير مسددة &lt;script&gt;/);
    assert.doesNotMatch(html, /أحمد Approved|<script><\/div>|fleetops-print-data/);
  } finally {
    (globalThis as any).localStorage = originalStorage;
  }
});
