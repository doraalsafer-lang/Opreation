import type {
  DriverPerformanceArchiveInput, DriverPerformanceArchivedReport, DriverPerformanceConfig, DriverPerformanceConfigInput,
  DriverPerformanceInput, DriverPerformanceRecord, PerformanceContract, PerformanceDriver, PerformancePlatform,
} from '../types/driverPerformance';
import type { DeliveryQuality3plRecord, RiderDistance3plRecord, RiderPerformance3plRecord } from '../types/driverPerformance';
import { isPerformanceDate, parsePerformanceConfig, parsePerformanceInput } from '../utils/driverPerformance';
import { apiFetch, fetchCollectionStrict, invalidateCache } from './dataService';

export interface DriverPerformanceData {
  drivers: PerformanceDriver[];
  records: DriverPerformanceRecord[];
  config: DriverPerformanceConfig | null;
  platforms: PerformancePlatform[];
  contracts: PerformanceContract[];
  warnings: string[];
  unlinkedThreePl: number;
}

type ThreePlRow = RiderPerformance3plRecord | DeliveryQuality3plRecord | RiderDistance3plRecord;

function normalizeThreePlIdentifier(value: unknown): string {
  return String(value || '').replace(/[\s._()\-:]/g, '').toUpperCase();
}

export function mergeThreePlPerformanceRecords(
  drivers: PerformanceDriver[],
  manualRecords: DriverPerformanceRecord[],
  riderRows: ThreePlRow[],
  qualityRows: ThreePlRow[],
  distanceRows: ThreePlRow[],
  diagnostics: string[] = [],
): DriverPerformanceRecord[] {
  const synthetic: DriverPerformanceRecord[] = [];
  const now = new Date().toISOString();
  const riderRowsTyped = riderRows as RiderPerformance3plRecord[];
  const qualityRowsTyped = qualityRows as DeliveryQuality3plRecord[];
  const distanceRowsTyped = distanceRows as RiderDistance3plRecord[];

  const driverById = new Map(drivers.map((driver) => [driver.id, driver]));
  const driversByIdentifier = new Map<string, PerformanceDriver[]>();
  for (const driver of drivers) {
    for (const identifier of [driver.id, driver.riderId, driver.rentedAccountCode, driver.iqamaNumber]) {
      const key = normalizeThreePlIdentifier(identifier);
      if (key) driversByIdentifier.set(key, [...(driversByIdentifier.get(key) || []), driver]);
    }
  }
  const getDriverId = (row: ThreePlRow) => {
    if (row.driverId && driverById.has(row.driverId)) return row.driverId;
    const matches = driversByIdentifier.get(normalizeThreePlIdentifier(row.riderId)) || [];
    return matches.length === 1 ? matches[0].id : '';
  };
  const overlaps = (row: ThreePlRow, start: string, end: string) => {
    const rowStart = row.periodStart || ('recordDate' in row ? row.recordDate : '');
    const rowEnd = row.periodEnd || rowStart;
    return !!rowStart && !!rowEnd && rowStart <= end && start <= rowEnd;
  };

  const anchors = new Map<string, Array<RiderPerformance3plRecord | DeliveryQuality3plRecord | RiderDistance3plRecord>>();
  for (const row of riderRowsTyped) {
    const driverId = getDriverId(row);
    if (!driverId) continue;
    const key = `${driverId}|${row.periodStart}|${row.periodEnd}`;
    const group = anchors.get(key) || [];
    group.push({ ...row, driverId });
    anchors.set(key, group);
  }
  for (const row of qualityRowsTyped) {
    const driverId = getDriverId(row);
    if (!driverId || [...anchors.values()].some((group) =>
      group[0].driverId === driverId && overlaps(row, group[0].periodStart, group[0].periodEnd))) continue;
    const key = `${driverId}|${row.periodStart}|${row.periodEnd}|quality`;
    anchors.set(key, [{ ...row, driverId }]);
  }
  for (const row of distanceRowsTyped) {
    const driverId = getDriverId(row);
    if (!driverId || [...anchors.values()].some((group) =>
      group[0].driverId === driverId && overlaps(row, group[0].periodStart, group[0].periodEnd))) continue;
    const key = `${driverId}|${row.periodStart || row.recordDate}|${row.periodEnd || row.recordDate}|distance`;
    const group = anchors.get(key) || [];
    group.push({ ...row, driverId });
    anchors.set(key, group);
  }

  for (const rows of anchors.values()) {
    const first = rows[0];
    const value = {
      driverId: first.driverId || '',
      periodStart: first.periodStart,
      periodEnd: first.periodEnd,
      workingHours: 0, orders: 0, delayMinutes: 0, distanceKm: 0, violations: 0,
      acceptanceRate: null as number | null, acceptanceWeight: 0,
      completedOrders: 0, completedInTime: 0, importIds: new Set<string>(),
      qualityScoreTotal: 0, qualityScoreWeight: 0,
      qualitySegment: null as DeliveryQuality3plRecord['segment'] | null,
      qualitySegmentWeight: 0,
    };
    for (const row of rows) {
      if (row.importId) value.importIds.add(row.importId);
      if ('actualWorkingHours' in row) {
        value.workingHours += Number(row.actualWorkingHours) || 0;
        value.orders += Number(row.completedDeliveries) || 0;
        value.delayMinutes += Math.round((Number(row.lostHours) || 0) * 60);
        const weight = Number(row.workingDays) || 1;
        const priorWeight = value.acceptanceWeight;
        value.acceptanceWeight += weight;
        value.acceptanceRate = ((value.acceptanceRate || 0) * priorWeight +
          (Number(row.acceptanceRate) || 0) * weight) / value.acceptanceWeight;
      } else if ('completedOrders' in row) {
        value.orders += Number(row.completedOrders) || 0;
        value.completedOrders += Number(row.completedOrders) || 0;
        value.completedInTime += Number(row.completedOrdersInTime) || 0;
        const qualityWeight = Number(row.completedOrders) || Number(row.grossOrders) || 1;
        const qualityScore = Number(row.finalDeliveryQualityScore);
        if (Number.isFinite(qualityScore)) {
          value.qualityScoreTotal += qualityScore * qualityWeight;
          value.qualityScoreWeight += qualityWeight;
        }
        if (qualityWeight > value.qualitySegmentWeight && ['A', 'B', 'C', 'D', 'E'].includes(row.segment)) {
          value.qualitySegment = row.segment;
          value.qualitySegmentWeight = qualityWeight;
        }
      } else {
        value.orders += Number(row.completedDeliveries) || 0;
        value.distanceKm += Number(row.payableKm) > 0 ? Number(row.payableKm) : (Number(row.totalKm) || 0);
      }
    }
    const primaryIsRider = 'actualWorkingHours' in first;
    const supportingQuality = primaryIsRider ? qualityRowsTyped.filter((row) =>
      getDriverId(row) === value.driverId && overlaps(row, value.periodStart, value.periodEnd)) : [];
    for (const row of supportingQuality) {
      value.completedOrders += Number(row.completedOrders) || 0;
      value.completedInTime += Number(row.completedOrdersInTime) || 0;
      if (row.importId) value.importIds.add(row.importId);
      const qualityWeight = Number(row.completedOrders) || Number(row.grossOrders) || 1;
      const qualityScore = Number(row.finalDeliveryQualityScore);
      if (Number.isFinite(qualityScore)) {
        value.qualityScoreTotal += qualityScore * qualityWeight;
        value.qualityScoreWeight += qualityWeight;
      }
      if (qualityWeight > value.qualitySegmentWeight && ['A', 'B', 'C', 'D', 'E'].includes(row.segment)) {
        value.qualitySegment = row.segment;
        value.qualitySegmentWeight = qualityWeight;
      }
    }
    const primaryIsDistance = 'recordDate' in first;
    const supportingDistance = primaryIsDistance ? [] : distanceRowsTyped.filter((row) =>
      getDriverId(row) === value.driverId && overlaps(row, value.periodStart, value.periodEnd));
    for (const row of supportingDistance) {
      value.distanceKm += Number(row.payableKm) > 0 ? Number(row.payableKm) : (Number(row.totalKm) || 0);
      if (row.importId) value.importIds.add(row.importId);
    }
    const deliveryRate = value.completedOrders > 0
      ? Math.max(0, Math.min(100, value.completedInTime * 100 / value.completedOrders)) : null;
    const driver = drivers.find((item) => item.id === value.driverId);
    if (!driver) continue;
    const importId = [...value.importIds][0] || null;
    const threePlScore = value.qualityScoreWeight > 0
      ? value.qualityScoreTotal / value.qualityScoreWeight
      : null;
    const candidate: DriverPerformanceRecord = {
      id: `3pl-${value.driverId}-${value.periodStart}-${value.periodEnd}`,
      driverId: value.driverId,
      driverName: driver.fullName,
      platformId: driver.platformId || null,
      contractId: null,
      periodStart: value.periodStart,
      periodEnd: value.periodEnd,
      workingHours: Number(value.workingHours.toFixed(4)),
      orders: Math.round(value.orders),
      delayMinutes: Math.round(value.delayMinutes),
      distanceKm: Number(value.distanceKm.toFixed(4)),
      violations: value.violations,
      notes: 'تقرير 3PL موحد للأداء والجودة والمسافة',
      improvementInstructions: '',
      deliveryRate,
      acceptanceRate: value.acceptanceRate,
      threePlScore,
      threePlSegment: value.qualitySegment,
      source: '3pl',
      importId,
      createdById: 'system',
      createdByName: '3PL',
      updatedById: 'system',
      updatedByName: '3PL',
      createdAt: now,
      updatedAt: now,
      revision: 0,
    };
    const parsed = parsePerformanceInput(candidate);
    if (!parsed.ok || (threePlScore !== null && (threePlScore < 0 || threePlScore > 100))) {
      diagnostics.push(`${candidate.id}: ${!parsed.ok ? parsed.error : 'قيمة تقييم الجودة في CSV يجب أن تكون بين 0 و100'}`);
      continue;
    }
    synthetic.push({ ...candidate, ...parsed.value });
  }

  const nonOverlappingManual = manualRecords.filter((manual) =>
    !synthetic.some((record) => record.driverId === manual.driverId &&
      record.periodStart <= manual.periodEnd && manual.periodStart <= record.periodEnd));
  return [...nonOverlappingManual, ...synthetic];
}

export function countUnlinkedThreePlRows(
  drivers: PerformanceDriver[],
  rows: Array<{ driverId?: string | null; riderId?: string; matchStatus?: string }>,
): number {
  const ids = new Set(drivers.map((driver) => driver.id));
  const identifiers = new Map<string, number>();
  for (const driver of drivers) {
    for (const value of new Set([driver.id, driver.riderId, driver.rentedAccountCode, driver.iqamaNumber]
      .map(normalizeThreePlIdentifier).filter(Boolean))) {
      identifiers.set(value, (identifiers.get(value) || 0) + 1);
    }
  }
  return rows.filter((row) => row.matchStatus !== 'stopped' &&
    !(row.driverId && ids.has(row.driverId)) &&
    identifiers.get(normalizeThreePlIdentifier(row.riderId)) !== 1).length;
}

export function validatePerformanceDrivers<T extends { id: string; fullName: string }>(drivers: T[]): T[] {
  if (drivers.some((driver) => !driver || typeof driver.id !== 'string' || !driver.id ||
      typeof driver.fullName !== 'string' || !driver.fullName.trim())) {
    throw new Error('توجد بيانات مندوب غير مكتملة؛ يرجى مراجعة سجل المناديب');
  }
  return drivers;
}

export async function fetchDriverPerformanceData(): Promise<DriverPerformanceData> {
  const [drivers, records, configs, platforms, contracts, riderRows, qualityRows, distanceRows] = await Promise.all([
    fetchCollectionStrict<PerformanceDriver>('drivers', { rawValues: true }),
    fetchCollectionStrict<DriverPerformanceRecord>('driver_performance_records', { rawValues: true }),
    fetchCollectionStrict<DriverPerformanceConfig>('driver_performance_settings'),
    fetchCollectionStrict<PerformancePlatform>('delivery_platforms', { rawValues: true }),
    fetchCollectionStrict<PerformanceContract>('platform_contracts', { rawValues: true }),
    fetchCollectionStrict<RiderPerformance3plRecord>('rider_performance_reports_3pl', { rawValues: true }),
    fetchCollectionStrict<DeliveryQuality3plRecord>('delivery_quality_reports_3pl', { rawValues: true }),
    fetchCollectionStrict<RiderDistance3plRecord>('rider_distance_reports_3pl', { rawValues: true }),
  ]);
  const parsedConfig = configs.length === 1 ? parsePerformanceConfig(configs[0], true) : null;
  if (configs.length > 1 || (configs.length === 1 && (!configs[0] || configs[0].id !== 'global' ||
      !Number.isSafeInteger(configs[0].revision) || !parsedConfig?.ok))) {
    throw new Error('إعدادات تقييم الأداء المحفوظة غير صالحة؛ يرجى مراجعتها');
  }
  validatePerformanceDrivers(drivers);
  if (platforms.some((platform) => !platform || typeof platform.id !== 'string' || !platform.id ||
      typeof platform.name !== 'string' || !platform.name.trim()) ||
      contracts.some((contract) => !contract || typeof contract.id !== 'string' || !contract.id)) {
    throw new Error('توجد منصة أو عقد ببيانات غير مكتملة؛ يرجى مراجعة سجلات المنصات');
  }
  const warnings: string[] = [];
  const normalizedRecords = records.flatMap((record) => {
    const parsed = parsePerformanceInput(record);
    if (!parsed.ok) {
      warnings.push(`سجل الأداء ${record.id || 'غير معروف'}: ${parsed.error}`);
      return [];
    }
    return [{ ...record, ...parsed.value }];
  });
  const linkedRecords = mergeThreePlPerformanceRecords(
    drivers,
    normalizedRecords,
    riderRows,
    qualityRows,
    distanceRows,
    warnings,
  );
  return {
    drivers: drivers.map(({ id, fullName, iqamaNumber, status, platformId, photoUrl, avatar }) =>
      ({ id, fullName, iqamaNumber, status, platformId, photoUrl, avatar })),
    records: linkedRecords,
    config: configs[0] && parsedConfig?.ok ? { ...configs[0], ...parsedConfig.value } : null,
    platforms,
    contracts,
    warnings,
    unlinkedThreePl: countUnlinkedThreePlRows(drivers, [...riderRows, ...qualityRows, ...distanceRows]),
  };
}

function refreshPerformanceViews(notifyDashboard = true): void {
  invalidateCache('recycle_bin');
  invalidateCache('driver_performance_records');
  invalidateCache('driver_performance_reports');
  invalidateCache('rider_performance_reports_3pl');
  invalidateCache('delivery_quality_reports_3pl');
  invalidateCache('rider_distance_reports_3pl');
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('documents-archive-updated'));
    if (notifyDashboard) window.dispatchEvent(new Event('performance-data-updated'));
  }
}

export class DriverPerformanceRequestError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly conflicts: Array<{ id: string; driverId: string; periodStart: string; periodEnd: string }> = [],
  ) {
    super(message);
  }
}

async function send(
  path: string,
  method: 'POST' | 'PUT' | 'DELETE',
  data?: object,
): Promise<{ count?: number; importId?: string | null; id?: string }> {
  const response = await apiFetch(`/api/${path}`, {
    method,
    ...(data ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {}),
  });
  let result: {
    success?: boolean;
    count?: number;
    importId?: string | null;
    id?: string;
    error?: string;
    details?: string;
    conflicts?: Array<{ id: string; driverId: string; periodStart: string; periodEnd: string }>;
  };
  try {
    result = await response.json() as typeof result;
  } catch {
    throw new Error(`تعذر قراءة استجابة لوحة الأداء (HTTP ${response.status})`);
  }
  if (!response.ok) {
    throw new DriverPerformanceRequestError(
      result.error || result.details || `تعذر تنفيذ العملية (HTTP ${response.status})`,
      response.status,
      result.conflicts || [],
    );
  }
  if (result.success !== true) throw new Error('استجابة لوحة الأداء غير صالحة');
  return result;
}

export async function createPerformanceRecords(
  records: DriverPerformanceInput[],
  source: 'manual' | 'csv',
): Promise<number> {
  const result = await send('driver_performance_records/import', 'POST', { records, source });
  if (result.count !== records.length) throw new Error('استجابة استيراد الأداء لا تطابق عدد السجلات');
  return result.count;
}

export async function updatePerformanceRecord(
  id: string,
  record: DriverPerformanceInput,
  expectedRevision: number,
): Promise<void> {
  await send(`driver_performance_records/${encodeURIComponent(id)}`, 'PUT', { ...record, expectedRevision });
}

export async function deletePerformanceRecord(id: string, expectedRevision: number): Promise<void> {
  await send(`driver_performance_records/${encodeURIComponent(id)}?expectedRevision=${expectedRevision}`, 'DELETE');
  refreshPerformanceViews();
}

export async function deletePerformanceRecords(records: Array<{ id: string; revision: number }>): Promise<{
  deletedIds: string[];
  failures: Array<{ id: string; error: unknown }>;
}> {
  const deletedIds: string[] = [];
  const failures: Array<{ id: string; error: unknown }> = [];
  for (let offset = 0; offset < records.length; offset += 4) {
    await Promise.all(records.slice(offset, offset + 4).map(async (record) => {
      try {
        await send(`driver_performance_records/${encodeURIComponent(record.id)}?expectedRevision=${record.revision}`, 'DELETE');
        deletedIds.push(record.id);
      } catch (error) {
        failures.push({ id: record.id, error });
      }
    }));
  }
  refreshPerformanceViews(false);
  return { deletedIds, failures };
}

export async function deletePerformanceReport(id: string): Promise<void> {
  await send(`driver_performance_reports/${encodeURIComponent(id)}`, 'DELETE');
  refreshPerformanceViews();
}

export async function restorePerformanceTrash(id: string): Promise<void> {
  await send(`recycle_bin/${encodeURIComponent(id)}/restore-performance`, 'POST');
  refreshPerformanceViews();
}

export async function savePerformanceConfig(
  config: DriverPerformanceConfigInput,
  expectedRevision: number | null,
): Promise<void> {
  await send('driver_performance_settings', 'POST', { ...config, expectedRevision });
}

export async function archivePerformanceReport(report: DriverPerformanceArchiveInput): Promise<void> {
  const result = await send('driver_performance_reports', 'POST', report);
  if (result.id !== report.id) throw new Error('استجابة أرشفة التقرير لا تطابق التقرير المطلوب');
}

function validArchivedReport(value: unknown): value is DriverPerformanceArchivedReport {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const report = value as Record<string, unknown>;
  const optionalId = (id: unknown) => id === null || (typeof id === 'string' && !!id.trim());
  const scope = (item: unknown) => item === 'all' || item === 'unassigned' || item === 'specific';
  return typeof report.id === 'string' && !!report.id &&
    typeof report.title === 'string' && !!report.title.trim() &&
    isPerformanceDate(report.periodStart) && isPerformanceDate(report.periodEnd) && report.periodStart <= report.periodEnd &&
    scope(report.platformScope) && scope(report.contractScope) &&
    optionalId(report.platformId) && optionalId(report.contractId) &&
    (report.platformScope !== 'specific' || report.platformId !== null) &&
    (report.platformScope !== 'unassigned' || report.platformId === null) &&
    (report.platformScope !== 'all' || report.platformId === null || report.contractId !== null) &&
    (report.contractScope !== 'specific' || report.contractId !== null) &&
    (report.contractScope === 'specific' || report.contractId === null) &&
    (report.contractId === null || report.platformId !== null) &&
    typeof report.platformName === 'string' && typeof report.contractNumber === 'string' &&
    typeof report.driverCount === 'number' && Number.isSafeInteger(report.driverCount) && report.driverCount > 0 &&
    (report.language === 'ar' || report.language === 'en') &&
    typeof report.generatedAt === 'string' && Number.isFinite(Date.parse(report.generatedAt)) &&
    typeof report.createdAt === 'string' && Number.isFinite(Date.parse(report.createdAt)) &&
    typeof report.createdById === 'string' && typeof report.createdByName === 'string';
}

export async function listArchivedPerformanceReports(): Promise<DriverPerformanceArchivedReport[]> {
  const reports = await fetchCollectionStrict<unknown>('driver_performance_reports', { rawValues: true });
  if (!reports.every(validArchivedReport)) {
    throw new Error('بيانات قائمة تقارير الأداء المؤرشفة غير صالحة');
  }
  return reports;
}

export async function getArchivedPerformanceReport(id: string): Promise<DriverPerformanceArchivedReport> {
  const response = await apiFetch(`/api/driver_performance_reports/${encodeURIComponent(id)}`);
  let result: DriverPerformanceArchivedReport & { error?: string; details?: string };
  try {
    result = await response.json() as typeof result;
  } catch {
    throw new Error(`تعذر قراءة التقرير المؤرشف (HTTP ${response.status})`);
  }
  if (!response.ok) {
    throw new DriverPerformanceRequestError(result.error || result.details || 'تعذر تحميل التقرير المؤرشف', response.status);
  }
  if (!validArchivedReport(result) || result.id !== id || typeof result.contentHtml !== 'string' || !result.contentHtml.startsWith('<!DOCTYPE html>') ||
      !/<head(?:\s[^>]*)?>/i.test(result.contentHtml)) {
    throw new Error('بيانات التقرير المؤرشف غير صالحة');
  }
  return result;
}
