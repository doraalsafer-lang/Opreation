import { Driver, FreelancerRental } from '../types';
import { normalizeIdentityNumber } from './identityNumber';

export function getFreelancerDriverIds(
  drivers: Driver[],
  rentals: FreelancerRental[]
): Set<string> {
  const rentalDriverIds = new Set(rentals.map((rental) => rental.driverId).filter(Boolean));
  const unlinkedRentalIqamas = new Set(
    rentals
      .filter((rental) => !rental.driverId && rental.driverIqama)
      .map((rental) => normalizeIdentityNumber(rental.driverIqama))
      .filter(Boolean)
  );

  return new Set(
    drivers
      .filter((driver) => {
        if (driver.employmentType === 'freelancer_rented' || driver.employmentType === 'supervisor_subrent') {
          return true;
        }
        if (driver.employmentType) return false;
        return rentalDriverIds.has(driver.id) ||
          Boolean(driver.iqamaNumber && unlinkedRentalIqamas.has(normalizeIdentityNumber(driver.iqamaNumber)));
      })
      .map((driver) => driver.id)
  );
}
