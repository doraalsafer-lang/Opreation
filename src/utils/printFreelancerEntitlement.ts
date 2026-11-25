import type { FreelancerEntitlement } from '../types';
import { escapeHtml } from './exportUtils';
import { buildLetterheadDocument, getDocTitleBarHtml } from './letterhead';
import { openPrintWindow } from './printDocumentHelpers';
import { getPrintLocale, type PrintLanguage } from './printI18n';

export function buildFreelancerEntitlementPrintHtml(
  entitlement: FreelancerEntitlement,
  language: PrintLanguage,
): string {
  const isEn = language === 'en';
  const label = (ar: string, en: string) => isEn ? en : ar;
  const money = (halalas: number) =>
    `${(halalas / 100).toLocaleString(getPrintLocale(language), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${isEn ? 'SAR' : 'ر.س'}`;
  const statuses = isEn
    ? { draft: 'Draft', approved: 'Approved', paid: 'Recorded as paid', cancelled: 'Cancelled' }
    : { draft: 'مسودة', approved: 'معتمد', paid: 'تم تسجيل الصرف', cancelled: 'ملغي' };
  const methods: Record<string, string> = isEn
    ? { cash: 'Cash', bank_transfer: 'Bank transfer', cheque: 'Cheque', offset_only: 'Rent offset only' }
    : { cash: 'نقدي', bank_transfer: 'تحويل بنكي', cheque: 'شيك', offset_only: 'خصم الإيجار فقط' };
  const rows: [string, string][] = [
    [label('الشهر', 'Month'), entitlement.month],
    [label('رقم العقد', 'Contract number'), entitlement.rentalNumber],
    [label('اسم الفريلانسر', 'Freelancer'), entitlement.driverName],
    [label('رقم الهوية / الإقامة', 'Identity / residence number'), entitlement.driverIqama],
    [label('المنصة', 'Platform'), entitlement.platformName],
    [label('كود الحساب', 'Account code'), entitlement.accountCode],
    [label('الأرباح المدخلة', 'Recorded earnings'), money(entitlement.grossHalalas)],
    [label('الإيجار المستحق قبل الخصم', 'Rent due before offset'), money(entitlement.rentBalanceHalalas)],
    [label('خصم الإيجار غير النقدي', 'Non-cash rent offset'), money(entitlement.rentDeductionHalalas)],
    [label('صافي المستحق', 'Net entitlement'), money(entitlement.netHalalas)],
    [label('رصيد الإيجار بعد الخصم في هذه التسوية', 'Rent remaining after this settlement'), money(entitlement.rentBalanceHalalas - entitlement.rentDeductionHalalas)],
    [label('الحالة', 'Status'), statuses[entitlement.status]],
    [label('أعده', 'Prepared by'), entitlement.preparedByName],
    [label('اعتمده', 'Approved by'), entitlement.approvedByName || '-'],
    [label('تاريخ الاعتماد', 'Approval time'), entitlement.approvedAt || '-'],
    [label('سجل الصرف', 'Payment recorded by'), entitlement.paidByName || '-'],
    [label('تاريخ الصرف', 'Payment date'), entitlement.paymentDate || '-'],
    [label('طريقة الصرف', 'Payment method'), methods[entitlement.paymentMethod || ''] || '-'],
    [label('مرجع الصرف', 'Payment reference'), entitlement.paymentReference || '-'],
    [label('ملاحظات', 'Notes'), entitlement.notes || '-'],
  ];
  const title = label('بيان مستحقات الفريلانسر', 'Freelancer entitlement statement');
  const notice = entitlement.status === 'paid'
    ? label('هذا المستند يسجل الصرف محاسبياً ولا ينفذ أو يثبت تحويلاً بنكياً.', 'This statement records a payment in the ledger; it does not initiate or prove a bank transfer.')
    : label('هذا المستند ليس إثبات صرف. رصيد الإيجار المعروض هو رصيد التسوية وليس بالضرورة الرصيد الحالي.', 'This statement is not proof of payment. The rent balance shown is the settlement snapshot, not necessarily the current balance.');
  const bodyHtml = `${getDocTitleBarHtml({
    title,
    subtitle: label('إدارة الفريلانسر والمستحقات', 'Freelancer management and entitlements'),
    ref: escapeHtml(entitlement.entitlementNumber),
    language,
  })}
  <table style="width:100%;border-collapse:collapse;table-layout:fixed">
    ${rows.map(([name, value]) => `<tr>
      <th style="width:42%;text-align:start;border:1px solid #94a3b8;padding:6px 10px;background:#f1f5f9;font-size:14px;font-weight:800">${escapeHtml(name)}</th>
      <td style="border:1px solid #94a3b8;padding:6px 10px;font-size:15px;font-weight:800;overflow-wrap:anywhere;white-space:pre-wrap">${escapeHtml(value || '-')}</td>
    </tr>`).join('')}
  </table>
  <p style="font-size:13px;font-weight:800">${escapeHtml(notice)}</p>`;

  return buildLetterheadDocument({
    title,
    bodyHtml,
    language,
    toolbarHtml: `<button class="lh-btn" onclick="window.print()">${label('طباعة', 'Print')}</button>
      <button class="lh-btn secondary" onclick="window.close()">${label('إغلاق', 'Close')}</button>`,
  });
}

export function printFreelancerEntitlement(entitlement: FreelancerEntitlement, language: PrintLanguage): void {
  openPrintWindow(buildFreelancerEntitlementPrintHtml(entitlement, language), 'freelancer-entitlement-print');
}
