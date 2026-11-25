import { CashSettlementRecord, Driver, FreelancerRental } from '../types';
import { normalizeIdentityNumber } from './identityNumber';

export function approvedCashShortage(
  settlements: CashSettlementRecord[],
  driverId: string,
  month?: string
): number {
  return settlements
    .filter((settlement) =>
      settlement.driverId === driverId &&
      settlement.status === 'approved' &&
      (!month || settlement.date?.slice(0, 7) === month) &&
      Number(settlement.difference) < 0
    )
    .reduce((sum, settlement) => sum + Math.abs(Number(settlement.difference)), 0);
}

export function resolveRentalDriverId(rental: FreelancerRental, drivers: Driver[]): string | null {
  if (rental.driverId) return drivers.some((driver) => driver.id === rental.driverId) ? rental.driverId : null;
  const iqama = normalizeIdentityNumber(rental.driverIqama || '');
  if (!iqama) return null;
  const matches = drivers.filter((driver) => normalizeIdentityNumber(driver.iqamaNumber || '') === iqama);
  return matches.length === 1 ? matches[0].id : null;
}
