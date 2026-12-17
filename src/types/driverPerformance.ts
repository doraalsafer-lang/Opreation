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
  source: 'manual' | 'csv' | '3pl';
  threePlScore?: number | null;
  threePlSegment?: 'A' | 'B' | 'C' | 'D' | 'E' | null;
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
  riderId?: string;
  rentedAccountCode?: string;
  status?: string;
  platformId?: string;
  photoUrl?: string;
  avatar?: string;
}

export type ThreePlReportType = 'rider' | 'quality' | 'distance';
export type ThreePlPeriodType = 'daily' | 'weekly' | 'monthly' | 'custom';

export interface ThreePlBaseRecord {
  id: string;
  riderId: string;
  driverId?: string;
  driverName: string;
  periodType: ThreePlPeriodType;
  periodStart: string;
  periodEnd: string;
  cityName?: string;
  contractName?: string;
  importId: string | null;
  matchStatus?: 'linked' | 'stopped' | 'unmatched';
  createdById: string;
  createdAt: string;
  updatedAt: string;
}

export interface RiderPerformance3plRecord extends ThreePlBaseRecord {
  vehicleName: string;
  batchNumber: string;
  tgaStatus: string;
  errorCodes: string;
  shiftsCount: number;
  workingDays: number;
  plannedWorkingHours: number;
  actualWorkingHours: number;
  avgWorkingHoursPerDay: number;
  attendanceRate: number;
  breakHours: number;
  lostHours: number;
  acceptanceRate: number;
  contactRate: number;
  noShows: number;
  noShowRate: number;
  notifiedDeliveries: number;
  completedDeliveries: number;
  acceptedDeliveries: number;
  stackedDeliveries: number;
  declinedDeliveries: number;
  cancelledDeliveries: number;
  deductionDeliveries: number;
  notAcceptedDeliveries: number;
  manualUndispatched: number;
  chatResponseRate: number;
}

export interface DeliveryQuality3plRecord extends ThreePlBaseRecord {
  monthLabel: string;
  vehicleType: string;
  totalVerificationRequests: number;
  successfulVerificationRequests: number;
  verificationSuccessRate: number;
  grossOrders: number;
  completedOrders: number;
  completedOrdersInTime: number;
  failedOrdersByRider: number;
  onTimeDeliveryScore: number;
  failRateScore: number;
  finalDeliveryQualityScore: number;
  segment: 'A' | 'B' | 'C' | 'D' | 'E';
}

export interface RiderDistance3plRecord extends ThreePlBaseRecord {
  recordDate: string;
  totalKm: number;
  payableKm: number;
  avgKm: number;
  completedDeliveries: number;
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
  qualitySegment?: 'A' | 'B' | 'C' | 'D' | 'E' | null;
  priority: number | null;
  missingDriver: boolean;
}
