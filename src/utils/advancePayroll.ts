import { DriverAdvanceRecord, DriverPayrollRecord, PayrollDeductionItem } from '../types';

export function eligibleAdvanceInstallment(advance: DriverAdvanceRecord, driverId: string, month: string, items: PayrollDeductionItem[] = []): number {
  const approval = advance.approvalStatus || 'approved';
  const start = advance.disbursedDate || advance.approvedAt || advance.requestDate;
  const reserved = items.filter((item) => item.kind === 'advance' && item.sourceId === advance.id)
    .reduce((sum, item) => sum + Number(item.amount) - Number(item.paidAmount), 0);
  const remaining = Math.round((Number(advance.remainingAmount) - reserved) * 100) / 100;
  const installment = Number(advance.monthlyInstallment);
  if (advance.driverId !== driverId || approval !== 'approved' ||
      !['active', 'partially_paid', 'approved'].includes(advance.status) ||
      !start || start.slice(0, 7) > month || !Number.isFinite(remaining) ||
      !Number.isFinite(installment) || remaining <= 0 || installment <= 0) return 0;
  return Math.min(remaining, installment);
}

export function hasUntrackedAdvancePayroll(payrolls: DriverPayrollRecord[], driverId: string): boolean {
  return payrolls.some((payroll) =>
    payroll.driverId === driverId && payroll.status === 'paid' &&
    Number(payroll.advanceDeduction) > 0 && Number(payroll.advanceAllocationsRecorded || 0) !== 1
  );
}
