import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AuthProvider } from '../src/context/AuthContext';
import { LanguageProvider } from '../src/context/LanguageContext';
import { DriverList } from '../src/modules/drivers/DriverList';
import type { Driver, FreelancerRental } from '../src/types';
import { getFreelancerDriverIds } from '../src/utils/driverClassification';

test('separates freelance drivers and recovers legacy classifications from linked rentals', () => {
  const drivers = [
    { id: 'regular', iqamaNumber: '100' },
    { id: 'sponsored', employmentType: 'on_sponsorship', iqamaNumber: '200' },
    { id: 'direct', employmentType: 'freelancer_rented' },
    { id: 'subrent', employmentType: 'supervisor_subrent' },
    { id: 'legacy', iqamaNumber: '300' },
    { id: 'legacy-iqama', iqamaNumber: '٢٣٤٥۶۷۸۹٠١' },
    { id: 'unrelated', iqamaNumber: '400' },
  ] as Driver[];
  const rentals = [
    { driverId: 'legacy', driverIqama: '300' },
    { driverId: 'sponsored', driverIqama: '200' },
    { driverId: '', driverIqama: '2345678901' },
    { driverId: 'someone-else', driverIqama: '400' },
  ] as FreelancerRental[];

  assert.deepEqual(
    [...getFreelancerDriverIds(drivers, rentals)].sort(),
    ['direct', 'legacy', 'legacy-iqama', 'subrent']
  );
  assert.deepEqual([...getFreelancerDriverIds(drivers, [])].sort(), ['direct', 'subrent']);
});

test('driver management opens on the regular drivers tab and offers a freelancer tab', () => {
  const html = renderToStaticMarkup(
    <LanguageProvider>
      <AuthProvider><DriverList /></AuthProvider>
    </LanguageProvider>
  );
  assert.match(html, /role="tab" aria-selected="true"[^>]*>السائقون/);
  assert.match(html, /role="tab" aria-selected="false"[^>]*>سائقو الفريلانسر/);
  assert.match(html, /جارٍ تحميل تصنيف السائقين/);
});
