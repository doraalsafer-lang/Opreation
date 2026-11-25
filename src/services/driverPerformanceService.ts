import type {
  DriverPerformanceArchiveInput, DriverPerformanceArchivedReport, DriverPerformanceConfig, DriverPerformanceConfigInput,
  DriverPerformanceInput, DriverPerformanceRecord, PerformanceContract, PerformanceDriver, PerformancePlatform,
} from '../types/driverPerformance';
import { isPerformanceDate, parsePerformanceConfig, parsePerformanceInput } from '../utils/driverPerformance';
import { apiFetch, fetchCollectionStrict, invalidateCache } from './dataService';

export interface DriverPerformanceData {
  drivers: PerformanceDriver[];
  records: DriverPerformanceRecord[];
  config: DriverPerformanceConfig | null;
  platforms: PerformancePlatform[];
  contracts: PerformanceContract[];
}

export function validatePerformanceDrivers<T extends { id: string; fullName: string }>(drivers: T[]): T[] {
  if (drivers.some((driver) => !driver || typeof driver.id !== 'string' || !driver.id ||
      typeof driver.fullName !== 'string' || !driver.fullName.trim())) {
    throw new Error('توجد بيانات مندوب غير مكتملة؛ يرجى مراجعة سجل المناديب');
  }
  return drivers;
}

export async function fetchDriverPerformanceData(): Promise<DriverPerformanceData> {
  const [drivers, records, configs, platforms, contracts] = await Promise.all([
    fetchCollectionStrict<PerformanceDriver>('drivers', { rawValues: true }),
    fetchCollectionStrict<DriverPerformanceRecord>('driver_performance_records', { rawValues: true }),
    fetchCollectionStrict<DriverPerformanceConfig>('driver_performance_settings'),
    fetchCollectionStrict<PerformancePlatform>('delivery_platforms', { rawValues: true }),
    fetchCollectionStrict<PerformanceContract>('platform_contracts', { rawValues: true }),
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
  const normalizedRecords = records.map((record) => {
    const parsed = parsePerformanceInput(record);
    if (!parsed.ok) throw new Error('يوجد سجل أداء غير صالح في قاعدة البيانات؛ يلزم مراجعته');
    return { ...record, ...parsed.value };
  });
  return {
    drivers: drivers.map(({ id, fullName, iqamaNumber, status, platformId, photoUrl, avatar }) =>
      ({ id, fullName, iqamaNumber, status, platformId, photoUrl, avatar })),
    records: normalizedRecords,
    config: configs[0] && parsedConfig?.ok ? { ...configs[0], ...parsedConfig.value } : null,
    platforms,
    contracts,
  };
}

function refreshPerformanceViews(notifyDashboard = true): void {
  invalidateCache('recycle_bin');
  invalidateCache('driver_performance_records');
  invalidateCache('driver_performance_reports');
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
