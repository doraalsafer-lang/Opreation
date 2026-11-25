export const PERFORMANCE_TOTAL_METRICS = [
  'workingHours',
  'orders',
  'delayMinutes',
  'distanceKm',
  'violations',
] as const;

export const PERFORMANCE_RATE_METRICS = ['deliveryRate', 'acceptanceRate'] as const;
export const PERFORMANCE_METRICS = [...PERFORMANCE_TOTAL_METRICS, ...PERFORMANCE_RATE_METRICS] as const;

export type PerformanceMetric = typeof PERFORMANCE_METRICS[number];
export type PerformanceTotalMetric = typeof PERFORMANCE_TOTAL_METRICS[number];
export type PerformanceRateMetric = typeof PERFORMANCE_RATE_METRICS[number];
export type PerformanceMetricValues = Record<PerformanceMetric, number>;
export type PerformanceTotalValues = Record<PerformanceTotalMetric, number>;
export type PerformanceRateValues = Record<PerformanceRateMetric, number | null>;

export interface DriverPerformanceInput {
  driverId: string;
  platformId?: string | null;
  contractId?: string | null;
  periodStart: string;
  periodEnd: string;
  workingHours: number;
  orders: number;
  delayMinutes: number;
  distanceKm: number;
  violations: number;
  notes: string;
  improvementInstructions: string;
  deliveryRate: number | null;
  acceptanceRate: number | null;
}

export interface DriverPerformanceRecord extends DriverPerformanceInput {
  id: string;
  driverName: string;
  platformName?: string | null;
  contractNumber?: string | null;
  source: 'manual' | 'csv';
  importId: string | null;
  createdById: string;
  createdByName: string;
  updatedById: string;
  updatedByName: string;
  createdAt: string;
  updatedAt: string;
  revision: number;
}

export interface DriverPerformanceConfigInput {
  periodDays: number;
  weights: PerformanceMetricValues;
  targets: PerformanceMetricValues;
}

export interface DriverPerformanceConfig extends DriverPerformanceConfigInput {
  id: string;
  revision: number;
  updatedAt: string;
  updatedById: string;
  updatedByName: string;
}

export interface PerformanceDriver {
  id: string;
  fullName: string;
  iqamaNumber?: string;
  status?: string;
  platformId?: string;
  photoUrl?: string;
  avatar?: string;
}

export interface PerformanceDashboardFocus {
  periodStart: string;
  periodEnd: string;
  driverId?: string;
}

export interface PerformancePlatform {
  id: string;
  name: string;
  status?: string;
}

export interface PerformanceContract {
  id: string;
  platformId?: string | null;
  platformName?: string | null;
  name?: string | null;
  contractNumber?: string | null;
  status?: string;
}

export interface DriverPerformanceArchivedReport {
  id: string;
  title: string;
  periodStart: string;
  periodEnd: string;
  platformScope: 'all' | 'unassigned' | 'specific';
  platformId: string | null;
  platformName: string;
  contractScope: 'all' | 'unassigned' | 'specific';
  contractId: string | null;
  contractNumber: string;
  driverCount: number;
  language: 'ar' | 'en';
  generatedAt: string;
  createdAt: string;
  createdById: string;
  createdByName: string;
  contentHtml?: string;
}

export type DriverPerformanceArchiveInput = Omit<
  DriverPerformanceArchivedReport, 'createdAt' | 'createdById' | 'createdByName' | 'contentHtml'
> & { contentHtml: string };

export interface DriverPerformanceSummary {
  driver: PerformanceDriver;
  records: DriverPerformanceRecord[];
  boundaryRecords: DriverPerformanceRecord[];
  coveredDays: number;
  totals: PerformanceTotalValues | null;
  rates: PerformanceRateValues;
  ordersPerHour: number | null;
  kmPerOrder: number | null;
  score: number | null;
  priority: number | null;
  missingDriver: boolean;
}
