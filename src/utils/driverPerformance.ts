import {
  PERFORMANCE_METRICS,
  PERFORMANCE_RATE_METRICS,
  PERFORMANCE_TOTAL_METRICS,
  type DriverPerformanceConfigInput,
  type DriverPerformanceInput,
  type DriverPerformanceRecord,
  type DriverPerformanceSummary,
  type PerformanceDriver,
  type PerformanceMetric,
  type PerformanceMetricValues,
  type PerformanceRateValues,
  type PerformanceTotalValues,
} from '../types/driverPerformance';
import { normalizeIdentityNumber } from './identityNumber';

type Validation<T> = { ok: true; value: T } | { ok: false; error: string };

export function currentPerformanceMonth(now = new Date()): { start: string; end: string } {
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const lastDay = new Date(year, month, 0).getDate();
  const prefix = `${year}-${String(month).padStart(2, '0')}`;
  return { start: `${prefix}-01`, end: `${prefix}-${String(lastDay).padStart(2, '0')}` };
}

export function isPerformanceDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function performancePeriodDays(start: string, end: string): number {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function nonnegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1_000_000_000;
}

function storedNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !value.trim()) return null;
  const normalized = normalizeIdentityNumber(value)
    .replace(/[\u066b\u002e]/g, '.')
    .replace(/,/g, '');
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(normalized)) return null;
  const number = Number(normalized);
  return Number.isFinite(number) ? number : null;
}

export function performanceNumberFromText(value: string): number | null {
  const normalized = normalizeIdentityNumber(value).replace(/٫/g, '.').replace(',', '.');
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(normalized)) return null;
  const number = Number(normalized);
  return Number.isFinite(number) ? number : null;
}

export function performancePercentageFromText(value: string): number | null {
  return performanceNumberFromText(value.trim().replace(/\s*[%٪]$/, ''));
}

export function parsePerformanceInput(value: unknown): Validation<DriverPerformanceInput> {
  if (!isObject(value)) return { ok: false, error: 'بيانات سجل الأداء غير صالحة' };
  if (typeof value.driverId !== 'string' || !value.driverId.trim() || value.driverId.length > 200) {
    return { ok: false, error: 'حدد مندوباً مسجلاً في النظام' };
  }
  const platformId = value.platformId == null || value.platformId === '' ? null : value.platformId;
  const contractId = value.contractId == null || value.contractId === '' ? null : value.contractId;
  if ((platformId !== null && (typeof platformId !== 'string' || !platformId.trim() || platformId.length > 200)) ||
      (contractId !== null && (typeof contractId !== 'string' || !contractId.trim() || contractId.length > 200))) {
    return { ok: false, error: 'معرف المنصة أو العقد غير صالح' };
  }
  if (contractId !== null && platformId === null) {
    return { ok: false, error: 'حدد المنصة المرتبطة بالعقد' };
  }
  if (!isPerformanceDate(value.periodStart) || !isPerformanceDate(value.periodEnd) || value.periodStart > value.periodEnd) {
    return { ok: false, error: 'أدخل فترة صحيحة من وإلى بالتنسيق YYYY-MM-DD' };
  }
  const days = performancePeriodDays(value.periodStart, value.periodEnd);
  const workingHours = storedNumber(value.workingHours);
  const orders = storedNumber(value.orders);
  const delayMinutes = storedNumber(value.delayMinutes);
  const distanceKm = storedNumber(value.distanceKm);
  const violations = storedNumber(value.violations);
  if (workingHours === null || workingHours < 0 || workingHours > 1_000_000_000 || workingHours > days * 24) {
    return { ok: false, error: 'ساعات العمل غير صالحة أو تتجاوز ساعات الفترة' };
  }
  if (orders === null || !Number.isSafeInteger(orders) || orders < 0) {
    return { ok: false, error: 'عدد الطلبات يجب أن يكون عدداً صحيحاً غير سالب' };
  }
  if (delayMinutes === null || !Number.isSafeInteger(delayMinutes) || delayMinutes < 0 || delayMinutes > days * 1440) {
    return { ok: false, error: 'دقائق التأخير يجب أن تكون عدداً صحيحاً ضمن مدة الفترة' };
  }
  if (distanceKm === null || distanceKm < 0) {
    return { ok: false, error: 'المسافة يجب أن تكون رقماً غير سالب' };
  }
  if (violations === null || !Number.isSafeInteger(violations) || violations < 0) {
    return { ok: false, error: 'عدد المخالفات يجب أن يكون عدداً صحيحاً غير سالب' };
  }
  const notes = value.notes == null ? '' : value.notes;
  if (typeof notes !== 'string' || notes.length > 2000) {
    return { ok: false, error: 'الملاحظات غير صالحة أو تتجاوز 2000 حرف' };
  }
  const improvementInstructions = value.improvementInstructions == null ? '' : value.improvementInstructions;
  if (typeof improvementInstructions !== 'string' || improvementInstructions.length > 2000) {
    return { ok: false, error: 'تعليمات تحسين الأداء غير صالحة أو تتجاوز 2000 حرف' };
  }
  const deliveryRate = value.deliveryRate == null || value.deliveryRate === '' ? null : storedNumber(value.deliveryRate);
  const acceptanceRate = value.acceptanceRate == null || value.acceptanceRate === '' ? null : storedNumber(value.acceptanceRate);
  if ((deliveryRate !== null && (deliveryRate < 0 || deliveryRate > 100)) ||
      (acceptanceRate !== null && (acceptanceRate < 0 || acceptanceRate > 100)) ||
      (value.deliveryRate != null && value.deliveryRate !== '' && deliveryRate === null) ||
      (value.acceptanceRate != null && value.acceptanceRate !== '' && acceptanceRate === null)) {
    return { ok: false, error: 'نسبتا التوصيل واستلام الطلب يجب أن تكونا بين 0 و100٪ أو فارغتين' };
  }
  return {
    ok: true,
    value: {
      driverId: value.driverId.trim(),
      platformId: platformId === null ? null : platformId.trim(),
      contractId: contractId === null ? null : contractId.trim(),
      periodStart: value.periodStart,
      periodEnd: value.periodEnd,
      workingHours,
      orders,
      delayMinutes,
      distanceKm,
      violations,
      notes: notes.trim(),
      improvementInstructions: improvementInstructions.trim(),
      deliveryRate,
      acceptanceRate,
    },
  };
}

export function parsePerformanceConfig(value: unknown, allowLegacy = false): Validation<DriverPerformanceConfigInput> {
  if (!isObject(value) || !Number.isSafeInteger(value.periodDays) ||
      typeof value.periodDays !== 'number' || value.periodDays < 1 || value.periodDays > 3660 ||
      !isObject(value.weights) || !isObject(value.targets)) {
    return { ok: false, error: 'إعدادات التقييم أو عدد أيام المستهدف غير صالحة' };
  }
  const weights = {} as PerformanceMetricValues;
  const targets = {} as PerformanceMetricValues;
  const sourceWeights = value.weights;
  const sourceTargets = value.targets;
  const legacyRates = allowLegacy && PERFORMANCE_RATE_METRICS.every((metric) =>
    !(metric in sourceWeights) && !(metric in sourceTargets)
  );
  for (const metric of PERFORMANCE_METRICS) {
    const isRate = metric === 'deliveryRate' || metric === 'acceptanceRate';
    const weight = legacyRates && isRate ? 0 : sourceWeights[metric];
    const target = legacyRates && isRate ? 100 : sourceTargets[metric];
    if (!nonnegativeNumber(weight) || weight > 100 || !nonnegativeNumber(target)) {
      return { ok: false, error: 'أدخل أوزاناً ومستهدفات رقمية غير سالبة لكل المؤشرات' };
    }
    if (isRate && target > 100) {
      return { ok: false, error: 'مستهدف نسبتي التوصيل واستلام الطلب يجب ألا يتجاوز 100٪' };
    }
    if (weight > 0 && ['workingHours', 'orders', 'distanceKm', 'deliveryRate', 'acceptanceRate'].includes(metric) && target <= 0) {
      return { ok: false, error: 'مستهدف المؤشرات الإيجابية يجب أن يكون أكبر من صفر عند احتسابها' };
    }
    weights[metric] = weight;
    targets[metric] = target;
  }
  if (Math.abs(PERFORMANCE_METRICS.reduce((sum, metric) => sum + weights[metric], 0) - 100) > 0.000001) {
    return { ok: false, error: 'يجب أن يساوي مجموع أوزان المؤشرات 100٪' };
  }
  if (weights.violations <= 0) {
    return { ok: false, error: 'يجب إعطاء المخالفات وزناً أكبر من صفر لتؤثر في أولوية الإسناد' };
  }
  if (targets.workingHours > value.periodDays * 24 || targets.delayMinutes > value.periodDays * 1440) {
    return { ok: false, error: 'مستهدف الساعات أو حد التأخير يتجاوز مدة فترة المستهدف' };
  }
  return { ok: true, value: { periodDays: value.periodDays, weights, targets } };
}

export function periodsOverlap(
  first: Pick<DriverPerformanceInput, 'periodStart' | 'periodEnd'>,
  second: Pick<DriverPerformanceInput, 'periodStart' | 'periodEnd'>,
): boolean {
  return first.periodStart <= second.periodEnd && second.periodStart <= first.periodEnd;
}

export interface PerformanceOverlap {
  inputIndex: number;
  existing: DriverPerformanceRecord;
}

export function findExistingPerformanceOverlaps(
  inputs: DriverPerformanceInput[],
  records: DriverPerformanceRecord[],
  excludeId?: string,
): PerformanceOverlap[] {
  const byDriver = new Map<string, DriverPerformanceRecord[]>();
  for (const record of records) {
    if (record.id === excludeId) continue;
    const group = byDriver.get(record.driverId) || [];
    group.push(record);
    byDriver.set(record.driverId, group);
  }
  return inputs.flatMap((input, inputIndex) =>
    (byDriver.get(input.driverId) || [])
      .filter((record) => periodsOverlap(input, record))
      .map((existing) => ({ inputIndex, existing }))
  );
}

export function findInputPerformanceOverlaps(inputs: DriverPerformanceInput[]): Array<[number, number]> {
  const grouped = new Map<string, Array<{ input: DriverPerformanceInput; index: number }>>();
  inputs.forEach((input, index) => {
    const group = grouped.get(input.driverId) || [];
    group.push({ input, index });
    grouped.set(input.driverId, group);
  });
  const overlaps: Array<[number, number]> = [];
  for (const group of grouped.values()) {
    group.sort((a, b) => a.input.periodStart.localeCompare(b.input.periodStart));
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length && group[j].input.periodStart <= group[i].input.periodEnd; j++) {
        overlaps.push([group[i].index, group[j].index]);
      }
    }
  }
  return overlaps;
}

function componentScore(
  metric: PerformanceMetric,
  actual: number,
  target: number,
  coveredDays: number,
  targetDays: number,
): number {
  const expected = metric === 'deliveryRate' || metric === 'acceptanceRate'
    ? target
    : target * coveredDays / targetDays;
  if (metric === 'delayMinutes' || metric === 'violations') {
    return expected === 0 ? (actual === 0 ? 1 : 0) : Math.max(0, 1 - actual / expected);
  }
  // A positive target can underflow when scaled to a short period.
  if (expected === 0) return actual === 0 ? 0 : 1;
  return Math.min(1, actual / expected);
}

export function calculatePerformanceScore(
  totals: PerformanceTotalValues,
  coveredDays: number,
  config: DriverPerformanceConfigInput,
  rates: PerformanceRateValues = { deliveryRate: null, acceptanceRate: null },
): number | null {
  if (coveredDays <= 0 || !parsePerformanceConfig(config).ok) return null;
  let score = 0;
  for (const metric of PERFORMANCE_TOTAL_METRICS) {
    if (!config.weights[metric]) continue;
    score += config.weights[metric] * componentScore(
      metric, totals[metric], config.targets[metric], coveredDays, config.periodDays,
    );
  }
  for (const metric of PERFORMANCE_RATE_METRICS) {
    if (!config.weights[metric]) continue;
    const actual = rates[metric];
    if (actual === null) return null;
    score += config.weights[metric] * componentScore(
      metric, actual, config.targets[metric], coveredDays, config.periodDays,
    );
  }
  return Math.round(score * 10) / 10;
}

export function summarizeDriverPerformance(
  drivers: PerformanceDriver[],
  records: DriverPerformanceRecord[],
  periodStart: string,
  periodEnd: string,
  config: DriverPerformanceConfigInput | null,
): DriverPerformanceSummary[] {
  if (!isPerformanceDate(periodStart) || !isPerformanceDate(periodEnd) || periodStart > periodEnd) {
    throw new Error('فترة التقرير غير صالحة');
  }
  if (config && !parsePerformanceConfig(config).ok) throw new Error('إعدادات تقييم الأداء المحفوظة غير صالحة');
  const byDriver = new Map<string, DriverPerformanceRecord[]>();
  const knownDrivers = new Map(drivers.map((driver) => [driver.id, driver]));
  for (const record of records) {
    const parsed = parsePerformanceInput(record);
    if (!parsed.ok || typeof record.id !== 'string' || !record.id.trim() ||
        typeof record.driverName !== 'string' || !record.driverName.trim()) {
      throw new Error(`يوجد سجل أداء غير صالح في قاعدة البيانات (${typeof record.id === 'string' && record.id ? record.id : 'unknown'}): ${parsed.ok ? 'اسم المندوب غير صالح' : parsed.error}`);
    }
    const group = byDriver.get(record.driverId) || [];
    group.push({ ...record, ...parsed.value });
    byDriver.set(record.driverId, group);
    if (!knownDrivers.has(record.driverId)) {
      knownDrivers.set(record.driverId, { id: record.driverId, fullName: record.driverName });
    }
  }
  const existingDriverIds = new Set(drivers.map((driver) => driver.id));
  const summaries = [...knownDrivers.values()].map((driver): DriverPerformanceSummary => {
    const driverRecords = (byDriver.get(driver.id) || [])
      .sort((a, b) => a.periodStart.localeCompare(b.periodStart));
    for (let index = 1; index < driverRecords.length; index++) {
      if (periodsOverlap(driverRecords[index - 1], driverRecords[index]) &&
          (driverRecords[index - 1].source !== '3pl' || driverRecords[index].source !== '3pl')) {
        throw new Error('توجد فترات أداء متداخلة محفوظة في قاعدة البيانات؛ يلزم مراجعتها');
      }
    }
    const overlapping = driverRecords.filter((record) =>
      periodsOverlap(record, { periodStart, periodEnd })
    );
    const completeRecords = overlapping.filter((record) => record.periodStart >= periodStart && record.periodEnd <= periodEnd);
    const included: DriverPerformanceRecord[] = [];
    for (const record of [...completeRecords].sort((a, b) =>
      performancePeriodDays(b.periodStart, b.periodEnd) - performancePeriodDays(a.periodStart, a.periodEnd) ||
      b.periodEnd.localeCompare(a.periodEnd))) {
      if (record.source === '3pl' && included.some((existing) => periodsOverlap(existing, record))) continue;
      included.push(record);
    }
    const boundaryRecords = overlapping
      .filter((record) => record.periodStart < periodStart || record.periodEnd > periodEnd)
      .filter((record) => record.source !== '3pl' ||
        !included.some((includedRecord) => includedRecord.source === '3pl' && periodsOverlap(includedRecord, record)));
    const coveredDays = included.reduce((sum, record) => sum + performancePeriodDays(record.periodStart, record.periodEnd), 0);
    const totals = included.length ? included.reduce((sum, record) => {
      for (const metric of PERFORMANCE_TOTAL_METRICS) sum[metric] += record[metric];
      return sum;
    }, { workingHours: 0, orders: 0, delayMinutes: 0, distanceKm: 0, violations: 0 }) : null;
    const rates: PerformanceRateValues = { deliveryRate: null, acceptanceRate: null };
    for (const metric of PERFORMANCE_RATE_METRICS) {
      if (coveredDays && included.every((record) => record[metric] !== null)) {
        rates[metric] = included.reduce((sum, record) =>
          sum + (record[metric] ?? 0) * performancePeriodDays(record.periodStart, record.periodEnd), 0) / coveredDays;
      }
    }
    const threePlRecords = included.filter((record) => record.source === '3pl');
    const hasCompleteThreePlScore = threePlRecords.length > 0 && threePlRecords.every((record) =>
      typeof record.threePlScore === 'number' && Number.isFinite(record.threePlScore));
    const threePlScore = hasCompleteThreePlScore
      ? threePlRecords.reduce((sum, record) =>
        sum + (record.threePlScore || 0) * performancePeriodDays(record.periodStart, record.periodEnd), 0) /
        threePlRecords.reduce((sum, record) => sum + performancePeriodDays(record.periodStart, record.periodEnd), 0)
      : null;
    const threePlSegmentCounts = threePlRecords.reduce<Record<string, number>>((counts, record) => {
      if (record.threePlSegment) counts[record.threePlSegment] = (counts[record.threePlSegment] || 0) + 1;
      return counts;
    }, {});
    const qualitySegment = (Object.entries(threePlSegmentCounts)
      .sort((left, right) => right[1] - left[1] || right[0].localeCompare(left[0]))[0]?.[0] ||
      null) as DriverPerformanceSummary['qualitySegment'];
    const usesThreePlScore = threePlRecords.length > 0 && included.length === threePlRecords.length;
    return {
      driver,
      records: included,
      boundaryRecords,
      coveredDays,
      totals,
      rates,
      ordersPerHour: totals && totals.workingHours > 0 ? totals.orders / totals.workingHours : null,
      kmPerOrder: totals && totals.orders > 0 ? totals.distanceKm / totals.orders : null,
      score: usesThreePlScore
        ? threePlScore
        : totals && config && !boundaryRecords.length
          ? calculatePerformanceScore(totals, coveredDays, config, rates)
          : null,
      qualitySegment,
      priority: null,
      missingDriver: !existingDriverIds.has(driver.id),
    };
  });
  summaries.sort((a, b) => {
    if (a.score === null && b.score !== null) return 1;
    if (a.score !== null && b.score === null) return -1;
    if (a.score !== null && b.score !== null && a.score !== b.score) return b.score - a.score;
    const aViolationRate = a.totals && a.coveredDays ? a.totals.violations / a.coveredDays : Infinity;
    const bViolationRate = b.totals && b.coveredDays ? b.totals.violations / b.coveredDays : Infinity;
    return aViolationRate - bViolationRate || a.driver.fullName.localeCompare(b.driver.fullName, 'ar');
  });
  let priority = 0;
  for (const summary of summaries) {
    if (summary.score !== null) summary.priority = ++priority;
  }
  return summaries;
}
