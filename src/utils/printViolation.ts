import type { PayrollDeductionItem, ViolationRecord } from '../types';
import { escapeHtml } from './exportUtils';
import { buildLetterheadDocument, getDocTitleBarHtml } from './letterhead';
import { openPrintWindow } from './printDocumentHelpers';
import { getPrintLanguage, getPrintLocale, translateKnownPrintPhrase, type PrintLanguage } from './printI18n';

export function violationPrintBody(
  violation: ViolationRecord,
  driverName: string,
  vehiclePlate: string,
  deduction: PayrollDeductionItem | null | undefined,
  language: PrintLanguage = getPrintLanguage(),
): string {
  const isEn = language === 'en';
  const paymentLabels: Record<ViolationRecord['status'], string> = isEn ? {
    unpaid: 'Unpaid', paid: 'Paid to Authority', under_appeal: 'Under Appeal', disputed: 'Disputed',
  } : {
    unpaid: 'غير مسددة', paid: 'مسددة للجهة', under_appeal: 'قيد الاعتراض', disputed: 'نزاع',
  };
  const deductionLabel = isEn ? (
    deduction === undefined ? 'Deduction status not verified'
    : deduction === null ? 'No deduction voucher recorded'
    : Number(deduction.paidAmount) >= Number(deduction.amount) ? 'Fully confirmed'
    : Number(deduction.paidAmount) > 0 ? 'Partially confirmed' : 'Awaiting payment confirmation'
  ) : (
    deduction === undefined ? 'لم يتم التحقق من حالة الاستقطاع'
    : deduction === null ? 'لا يوجد سند استقطاع مسجل'
    : Number(deduction.paidAmount) >= Number(deduction.amount) ? 'مؤكد بالكامل'
    : Number(deduction.paidAmount) > 0 ? 'مؤكد جزئياً' : 'بانتظار تأكيد السداد'
  );

  const time12 = (value?: string) => {
    const m = /^([01]?\d|2[0-3]):([0-5]\d)/.exec(value || '');
    if (!m) return value || '-';
    const h = Number(m[1]);
    const period = isEn ? (h < 12 ? 'AM' : 'PM') : (h < 12 ? 'صباحاً' : 'مساءً');
    return `${String(h % 12 || 12).padStart(2, '0')}:${m[2]} ${period}`;
  };

  const dateText = violation.date || (isEn ? 'Not recorded' : 'غير مسجل');
  const timeText = violation.time ? time12(violation.time) : (isEn ? 'Not recorded' : 'غير مسجل');
  const violationNum = violation.violationNumber || violation.id;

  const rows = [
    [isEn ? 'Violation Number' : 'رقم المخالفة', violationNum],
    [isEn ? 'Driver' : 'السائق', driverName],
    [isEn ? 'Vehicle' : 'المركبة', vehiclePlate],
    [isEn ? 'Violation Type' : 'نوع المخالفة', translateKnownPrintPhrase(violation.violationType, language)],
    [isEn ? 'Date' : 'التاريخ', dateText],
    [isEn ? 'Time' : 'الوقت', timeText],
    [isEn ? 'Amount' : 'المبلغ', `${Number(violation.amount).toLocaleString(getPrintLocale(language))} ${isEn ? 'SAR' : 'ر.س'}`],
    [isEn ? 'Approval' : 'الاعتماد', violation.approvalStatus === 'pending' ? (isEn ? 'Pending Approval' : 'بانتظار الاعتماد') : (isEn ? 'Approved' : 'معتمدة')],
    [isEn ? 'Approved By' : 'المعتمد', violation.approvedByName || '-'],
    [isEn ? 'Payment Status to Authority' : 'حالة السداد للجهة', paymentLabels[violation.status] || violation.status],
    [isEn ? 'Payroll Deduction Status' : 'حالة استقطاع المسير', deductionLabel],
    [isEn ? 'Notes' : 'الملاحظات', violation.notes || '-'],
  ];

  return `${getDocTitleBarHtml({
    title: isEn ? 'Traffic Violation Record' : 'سجل مخالفة مرورية',
    subtitle: isEn ? 'Violations & Fleet Management' : 'إدارة المخالفات والأسطول',
    ref: escapeHtml(violationNum),
    language,
  })}
  <div style="display:flex;gap:12px;margin-bottom:14px">
    <div style="flex:1;border:2px solid #111827;border-radius:8px;padding:10px 14px;background:#f8fafc">
      <div style="font-size:14px;font-weight:800;color:#334155">${isEn ? 'Date' : 'التاريخ'}</div>
      <div class="num" style="font-size:21px;font-weight:900;direction:ltr;text-align:start">${escapeHtml(dateText)}</div>
    </div>
    <div style="flex:1;border:2px solid #111827;border-radius:8px;padding:10px 14px;background:#f8fafc">
      <div style="font-size:14px;font-weight:800;color:#334155">${isEn ? 'Time' : 'الوقت'}</div>
      <div style="font-size:21px;font-weight:900">${escapeHtml(timeText)}</div>
    </div>
    <div style="flex:1;border:2px solid #111827;border-radius:8px;padding:10px 14px;background:#f8fafc">
      <div style="font-size:14px;font-weight:800;color:#334155">${isEn ? 'Violation Number' : 'رقم المخالفة'}</div>
      <div class="num" style="font-size:21px;font-weight:900;direction:ltr;text-align:start;overflow-wrap:anywhere">${escapeHtml(violationNum)}</div>
    </div>
  </div>
  <table style="width:100%;border-collapse:collapse">
    ${rows.map(([label, value], i) => {
      const big = i === 0 || label === 'السائق' || label === 'Driver' || label === 'المركبة' || label === 'Vehicle' || label === 'المبلغ' || label === 'Amount';
      return `<tr><th style="text-align:start;padding:8px 12px;border:1px solid #94a3b8;background:#f1f5f9;width:32%;font-size:15px;font-weight:800">${escapeHtml(label)}</th><td style="padding:8px 12px;border:1px solid #94a3b8;overflow-wrap:anywhere;font-size:${big ? 17 : 15}px;font-weight:${big ? 900 : 700}">${escapeHtml(String(value))}</td></tr>`;
    }).join('')}
  </table>
  <p style="font-size:14px;font-weight:700">${isEn ? 'Paying the violation to the authority is separate from confirming the payroll deduction.' : 'سداد المخالفة للجهة منفصل عن تأكيد استقطاع المسير.'}</p>`;
}

export function buildViolationPrintHtml(
  violation: ViolationRecord,
  driverName: string,
  vehiclePlate: string,
  deduction: PayrollDeductionItem | null | undefined,
  language: PrintLanguage = getPrintLanguage(),
): string {
  const isEn = language === 'en';
  return buildLetterheadDocument({
    title: isEn ? 'Traffic Violation Record' : 'سجل مخالفة مرورية',
    language,
    toolbarHtml: `
      <button class="lh-btn" onclick="window.print()">🖨️ ${isEn ? 'Print Violation' : 'طباعة المخالفة'} (Ctrl + P)</button>
      <button class="lh-btn secondary" onclick="window.close()">${isEn ? 'Close Window' : 'إغلاق النافذة'}</button>
    `,
    bodyHtml: violationPrintBody(violation, driverName, vehiclePlate, deduction, language),
  });
}

export function printViolation(
  violation: ViolationRecord,
  driverName: string,
  vehiclePlate: string,
  deduction: PayrollDeductionItem | null | undefined,
  language: PrintLanguage = getPrintLanguage(),
): void {
  openPrintWindow(buildViolationPrintHtml(violation, driverName, vehiclePlate, deduction, language), 'violation-print-iframe');
}
