import { ViolationRecord } from '../types';

export function unpaidViolationAmount(violations: ViolationRecord[], driverId: string, month: string): number {
  return violations
    .filter((violation) =>
      violation.driverId === driverId &&
      violation.status === 'unpaid' &&
      (violation.approvalStatus || 'approved') === 'approved' &&
      violation.date?.slice(0, 7) === month
    )
    .reduce((sum, violation) => sum + Number(violation.amount), 0);
}
