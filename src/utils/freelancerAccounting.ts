export interface RentalFinancialSnapshot {
  totalBilled: unknown;
  totalPaid: unknown;
  balanceDue: unknown;
  securityDeposit?: unknown;
}

export interface RentalRentBalance {
  billedHalalas: number;
  paidHalalas: number;
  balanceHalalas: number;
  depositHalalas: number;
  rentDueHalalas: number;
}

export function toHalalas(value: unknown): number | null {
  if ((typeof value !== 'number' && typeof value !== 'string') ||
      (typeof value === 'string' && !value.trim())) return null;
  const amount = Number(value);
  const halalas = Math.round(amount * 100);
  if (!Number.isFinite(amount) || amount < 0 || !Number.isSafeInteger(halalas) ||
      Math.abs(amount * 100 - halalas) > 0.000001) return null;
  return halalas;
}

export function rentalRentBalance(rental: RentalFinancialSnapshot): RentalRentBalance | null {
  const billedHalalas = toHalalas(rental.totalBilled);
  const paidHalalas = toHalalas(rental.totalPaid);
  const balanceHalalas = toHalalas(rental.balanceDue);
  const depositHalalas = rental.securityDeposit == null ? 0 : toHalalas(rental.securityDeposit);
  if (billedHalalas === null || paidHalalas === null || balanceHalalas === null ||
      depositHalalas === null || depositHalalas > billedHalalas ||
      paidHalalas > billedHalalas - depositHalalas ||
      balanceHalalas !== billedHalalas - paidHalalas) return null;
  return {
    billedHalalas,
    paidHalalas,
    balanceHalalas,
    depositHalalas,
    rentDueHalalas: billedHalalas - depositHalalas - paidHalalas,
  };
}

export function calculateFreelancerEntitlement(grossHalalas: number, rentDueHalalas: number) {
  const rentDeductionHalalas = Math.min(grossHalalas, rentDueHalalas);
  return {
    rentDeductionHalalas,
    netHalalas: grossHalalas - rentDeductionHalalas,
  };
}

export function summarizeFreelancerEntitlements(records: ReadonlyArray<{
  status: string;
  netHalalas: number;
  rentDeductionHalalas: number;
}>) {
  return records.reduce((summary, record) => {
    if (record.status === 'approved') {
      summary.approvedNetHalalas += record.netHalalas;
      summary.approvedCount++;
    } else if (record.status === 'paid') {
      summary.paidNetHalalas += record.netHalalas;
      summary.paidRentOffsetHalalas += record.rentDeductionHalalas;
      summary.paidCount++;
    }
    return summary;
  }, { approvedNetHalalas: 0, approvedCount: 0, paidNetHalalas: 0, paidRentOffsetHalalas: 0, paidCount: 0 });
}
