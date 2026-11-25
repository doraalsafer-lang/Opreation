import assert from 'node:assert/strict';
import test from 'node:test';
import type { DriverPerformanceConfigInput, DriverPerformanceRecord, PerformanceDriver } from '../src/types/driverPerformance';
import { buildDashboardPerformance, dashboardUtcDate } from '../src/utils/dashboardPerformance';
import { currentPerformanceMonth, summarizeDriverPerformance } from '../src/utils/driverPerformance';

const drivers: PerformanceDriver[] = [
  { id: 'd1', fullName: 'Amina Fiction' },
  { id: 'd2', fullName: 'Basil Fiction' },
  { id: 'd3', fullName: 'Cedar Fiction' },
  { id: 'd4', fullName: 'No Records' },
];

const record = (input: Partial<DriverPerformanceRecord> & Pick<DriverPerformanceRecord, 'id' | 'driverId' | 'periodStart' | 'periodEnd'>): DriverPerformanceRecord => ({
  driverName: drivers.find((driver) => driver.id === input.driverId)?.fullName || 'Former Driver',
  workingHours: 20, orders: 0, delayMinutes: 0, distanceKm: 0, violations: 0,
  notes: '', improvementInstructions: '', deliveryRate: null, acceptanceRate: null,
  source: 'csv', importId: 'batch', createdById: 'manager', createdByName: 'Manager',
  updatedById: 'manager', updatedByName: 'Manager', createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z', revision: 0,
  ...input,
});

const records = [
  record({ id: 'a', driverId: 'd1', periodStart: '2026-01-01', periodEnd: '2026-01-10', orders: 100, delayMinutes: 10, violations: 1 }),
  record({ id: 'b', driverId: 'd1', periodStart: '2026-01-11', periodEnd: '2026-01-20', orders: 80 }),
  record({ id: 'c', driverId: 'd2', periodStart: '2026-01-01', periodEnd: '2026-01-10', orders: 50 }),
  record({ id: 'd', driverId: 'd3', periodStart: '2026-01-10', periodEnd: '2026-01-20', orders: 200, violations: 2 }),
];

const config: DriverPerformanceConfigInput = {
  periodDays: 30,
  weights: { workingHours: 0, orders: 50, delayMinutes: 0, distanceKm: 0, violations: 50, deliveryRate: 0, acceptanceRate: 0 },
  targets: { workingHours: 0, orders: 300, delayMinutes: 0, distanceKm: 0, violations: 10, deliveryRate: 100, acceptanceRate: 100 },
};

test('overview uses the performance dashboard calculations and groups only identical recorded periods', () => {
  const result = buildDashboardPerformance(drivers, records, '2026-01-01', '2026-01-20', config);
  const expected = summarizeDriverPerformance(drivers, records, '2026-01-01', '2026-01-20', config)
    .filter((summary) => summary.totals && !summary.boundaryRecords.length);
  assert.deepEqual(result.drivers, expected);
  assert.equal(result.orders, 430);
  assert.equal(result.workingHours, 80);
  assert.equal(result.delayMinutes, 10);
  assert.equal(result.scoredDrivers, 3);
  assert.equal(result.averageScore, expected.reduce((sum, summary) => sum + summary.score!, 0) / 3);
  assert.deepEqual(result.periods, [
    { periodStart: '2026-01-01', periodEnd: '2026-01-10', orders: 150, drivers: 2 },
    { periodStart: '2026-01-10', periodEnd: '2026-01-20', orders: 200, drivers: 1 },
    { periodStart: '2026-01-11', periodEnd: '2026-01-20', orders: 80, drivers: 1 },
  ]);
});

test('partial periods are never prorated and exclude the affected driver from every overview total', () => {
  const result = buildDashboardPerformance(drivers, records, '2026-01-01', '2026-01-15', config);
  assert.equal(result.boundaryRecords, 2);
  assert.equal(result.boundaryDrivers, 2);
  assert.equal(result.orders, 50);
  assert.equal(result.workingHours, 20);
  assert.deepEqual(result.drivers.map((summary) => summary.driver.id), ['d2']);
  assert.deepEqual(result.periods, [{ periodStart: '2026-01-01', periodEnd: '2026-01-10', orders: 50, drivers: 1 }]);
});

test('empty data, explicit zero and unavailable scores remain distinct', () => {
  const empty = buildDashboardPerformance(drivers, [], '2026-01-01', '2026-01-20', null);
  assert.equal(empty.orders, null);
  assert.equal(empty.workingHours, null);
  assert.equal(empty.averageScore, null);
  assert.deepEqual(empty.periods, []);

  const zero = buildDashboardPerformance(drivers, [record({
    id: 'zero', driverId: 'd2', periodStart: '2026-01-01', periodEnd: '2026-01-10',
    workingHours: 0, orders: 0, delayMinutes: 0,
  })], '2026-01-01', '2026-01-10', null);
  assert.equal(zero.orders, 0);
  assert.equal(zero.workingHours, 0);
  assert.equal(zero.delayMinutes, 0);
  assert.equal(zero.averageScore, null);
  assert.equal(zero.drivers[0].priority, null);

  const weightedRate = {
    ...config,
    weights: { ...config.weights, orders: 40, deliveryRate: 10 },
  };
  const missingRate = buildDashboardPerformance(drivers, [records[2]], '2026-01-01', '2026-01-10', weightedRate);
  assert.equal(missingRate.averageScore, null);
  assert.equal(missingRate.scoredDrivers, 0);
});

test('overview rejects invalid, overlapping and reversed data rather than fabricating a result', () => {
  assert.throws(() => buildDashboardPerformance(drivers, records, '2026-01-20', '2026-01-01', config));
  assert.throws(() => buildDashboardPerformance(drivers, [...records, { ...records[0], id: 'overlap' }],
    '2026-01-01', '2026-01-20', config), /متداخلة/);
  assert.throws(() => buildDashboardPerformance(drivers, [{ ...records[0], orders: -1 }],
    '2026-01-01', '2026-01-20', config), /غير صالح/);
  assert.deepEqual(currentPerformanceMonth(new Date(2024, 1, 15)), { start: '2024-02-01', end: '2024-02-29' });
  assert.equal(dashboardUtcDate(new Date('2026-01-01T22:30:00Z')), '2026-01-01');
});
