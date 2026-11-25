import type { FuelRecord } from '../../types';
import { escapeHtml } from '../../utils/exportUtils';
import { buildLetterheadDocument, getDocTitleBarHtml } from '../../utils/letterhead';
import { printHtmlViaIframe } from '../../utils/printDocumentHelpers';
import { getPrintLanguage, preservePrintData, translateKnownPrintPhrase, type PrintLanguage } from '../../utils/printI18n';
import { fuelChipSystemLabel, fuelQuotaStatusLabel, fuelRecordDateLabel, fuelShiftLabel } from './fuelReport';

export function fuelRecordPrintBody(
  record: FuelRecord,
  driverName: string,
  vehiclePlate: string,
  language: PrintLanguage = getPrintLanguage(),
): string {
  const label = (value: string) => translateKnownPrintPhrase(value, language);
  const rows = [
    [record.periodStart ? 'الفترة وتاريخ القيد' : 'التاريخ', fuelRecordDateLabel(record, language)],
    ['المندوب', driverName],
    ['المركبة', vehiclePlate],
    ['الوردية', label(fuelShiftLabel(record.shiftType))],
    ['نظام البطاقة', label(fuelChipSystemLabel(record.chipSystem))],
    ['رقم البطاقة', record.chipNumber || '-'],
    ['طريقة المحاسبة', label(record.historicalRecorded ? 'تاريخي محتسب مسبقاً - لم يخصم من البطاقة' : 'قيد عادي')],
    ['المحطة', record.gasStation],
    ['نوع الوقود', label(record.fuelType)],
    ['الكمية (لتر)', record.liters],
    ['سعر اللتر', record.pricePerLiter],
    ['المبلغ (ر.س)', record.totalCost],
    ['حالة الحصة', label(fuelQuotaStatusLabel(record.quotaStatus))],
    ['قراءة العداد', record.odometer],
    ['رقم الفاتورة', record.invoiceNumber || '-'],
    ['المسؤول المسجل', record.createdByName || '-'],
    ['الاعتماد النهائي', label(record.approvalStatus === 'approved' ? 'معتمد' : 'بانتظار الاعتماد')],
    ['المعتمد', record.approvalStatus === 'approved' ? record.approvedByName || '-' : '-'],
    ['تاريخ الاعتماد', record.approvalStatus === 'approved' ? record.approvedAt || '-' : '-'],
    ['الملاحظات', record.notes || '-'],
  ];
  return `${getDocTitleBarHtml({
    title: 'سجل تعبئة وصرف حصة الوقود',
    subtitle: 'إدارة الوقود والأسطول',
    ref: preservePrintData(escapeHtml(record.transactionNumber || record.id)),
  })}
  <table style="width:100%;border-collapse:collapse">
    ${rows.map(([name, value]) => `<tr><th style="text-align:start;padding:8px;border:1px solid #cbd5e1">${escapeHtml(String(name))}</th><td style="padding:8px;border:1px solid #cbd5e1">${preservePrintData(escapeHtml(String(value ?? '-')))}</td></tr>`).join('')}
  </table>`;
}

export function printFuelRecord(record: FuelRecord, driverName: string, vehiclePlate: string): void {
  printHtmlViaIframe(buildLetterheadDocument({
    title: 'سجل تعبئة وصرف حصة الوقود',
    bodyHtml: fuelRecordPrintBody(record, driverName, vehiclePlate),
  }), 'fuel-record-print-iframe');
}
