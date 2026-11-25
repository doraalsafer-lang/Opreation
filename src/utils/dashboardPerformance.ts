import type {
  DriverPerformanceConfigInput, DriverPerformanceRecord, DriverPerformanceSummary, PerformanceDriver,
} from '../types/driverPerformance';
import { summarizeDriverPerformance } from './driverPerformance';

export interface DashboardPerformancePeriod {
  periodStart: string;
  periodEnd: string;
  orders: number;
  drivers: number;
}

export interface DashboardPerformance {
  drivers: DriverPerformanceSummary[];
  boundaryDrivers: number;
  boundaryRecords: number;
  orders: number | null;
  workingHours: number | null;
  delayMinutes: number | null;
  averageScore: number | null;
  scoredDrivers: number;
  periods: DashboardPerformancePeriod[];
}

export function dashboardUtcDate(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function buildDashboardPerformance(
  drivers: PerformanceDriver[],
  records: DriverPerformanceRecord[],
  periodStart: string,
  periodEnd: string,
  config: DriverPerformanceConfigInput | null,
): DashboardPerformance {
  const summaries = summarizeDriverPerformance(drivers, records, periodStart, periodEnd, config);
  const complete = summaries.filter((summary) => summary.totals && !summary.boundaryRecords.length);
  const scores = complete.flatMap((summary) => summary.score === null ? [] : [summary.score]);
  const periods = new Map<string, DashboardPerformancePeriod>();

  for (const summary of complete) {
    for (const record of summary.records) {
      const key = `${record.periodStart}/${record.periodEnd}`;
      const period = periods.get(key) || {
        periodStart: record.periodStart, periodEnd: record.periodEnd, orders: 0, drivers: 0,
      };
      period.orders += record.orders;
      period.drivers += 1;
      periods.set(key, period);
    }
  }

  const total = (metric: 'orders' | 'workingHours' | 'delayMinutes') =>
    complete.length ? complete.reduce((sum, summary) => sum + (summary.totals?.[metric] ?? 0), 0) : null;

  return {
    drivers: complete,
    boundaryDrivers: summaries.filter((summary) => summary.boundaryRecords.length > 0).length,
    boundaryRecords: summaries.reduce((sum, summary) => sum + summary.boundaryRecords.length, 0),
    orders: total('orders'),
    workingHours: total('workingHours'),
    delayMinutes: total('delayMinutes'),
    averageScore: scores.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : null,
    scoredDrivers: scores.length,
    periods: [...periods.values()].sort((a, b) =>
      a.periodEnd.localeCompare(b.periodEnd) || a.periodStart.localeCompare(b.periodStart)),
  };
}
