import type { FuelChipSystem, FuelRecord } from '../../types';
import type { PrintLanguage } from '../../utils/printI18n';

export type FuelDatePeriod = 'all' | 'week' | 'month' | 'custom';

function localDateString(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function fuelDatePeriodRange(period: 'week' | 'month', today: Date): { from: string; to: string } {
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (period === 'week') start.setDate(start.getDate() - 6);
  else start.setDate(1);
  return { from: localDateString(start), to: localDateString(today) };
}

export function fuelRecordInDateRange(date: string | undefined, from: string, to: string): boolean {
  if (!from || !to || from > to) return false;
  const recordDay = (date || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(recordDay) && recordDay >= from && recordDay <= to;
}

export function fuelRecordDateLabel(record: Pick<FuelRecord, 'date' | 'periodStart' | 'periodEnd'>, language: PrintLanguage = 'ar'): string {
  return record.periodStart && record.periodEnd
    ? language === 'en'
      ? `From ${record.periodStart} to ${record.periodEnd} (Entry: ${record.date})`
      : `من ${record.periodStart} إلى ${record.periodEnd} (القيد: ${record.date})`
    : record.date;
}

export function fuelShiftLabel(shift?: string): string {
  if (shift === 'day_shift') return 'صباحية (12س)';
  if (shift === 'night_shift') return 'مسائية (12س)';
  if (shift === 'custom_shift') return 'وردية مخصصة';
  return 'غير محددة';
}

export function fuelChipSystemLabel(system?: FuelChipSystem): string {
  switch (system) {
    case 'fleet_plus': return 'فلييت بلس (Fleet Plus)';
    case 'waee': return 'واعي (Waee RFID)';
    case 'sasco': return 'ساسكو أسطول (SASCO)';
    case 'aldrees': return 'الدريس الذكية (Aldrees)';
    case 'petromin': return 'بترومين أسطول (Petromin)';
    case 'naft': return 'شريحة نفط (Naft)';
    default: return 'نقدي / مزود آخر';
  }
}

export function fuelQuotaStatusLabel(status?: FuelRecord['quotaStatus']): string {
  if (status === 'quota_exceeded') return 'تجاوز';
  if (status === 'fully_claimed') return 'مستوفى';
  if (status === 'partially_claimed') return 'مصروف جزئياً';
  return 'غير محددة';
}

export function summarizeFuelRecords(records: FuelRecord[]): { totalCost: number; totalLiters: number } {
  return records.reduce(
    (totals, record) => ({
      totalCost: totals.totalCost + (Number(record.totalCost) || 0),
      totalLiters: totals.totalLiters + (Number(record.liters) || 0),
    }),
    { totalCost: 0, totalLiters: 0 },
  );
}

export function fuelRecordsForDriverPeriod(records: FuelRecord[], driverId: string, from: string, to: string) {
  const included: FuelRecord[] = [];
  let boundaryCount = 0;
  for (const record of records) {
    if (record.driverId !== driverId) continue;
    const start = (record.periodStart || record.date || '').slice(0, 10);
    const end = (record.periodEnd || record.date || '').slice(0, 10);
    if (!from || !to || from > to || !/^\d{4}-\d{2}-\d{2}$/.test(start) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(end) || start > end || end < from || start > to) continue;
    if (start < from || end > to) boundaryCount++;
    else included.push(record);
  }
  return { records: included, boundaryCount, ...summarizeFuelRecords(included) };
}
