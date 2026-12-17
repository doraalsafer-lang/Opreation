import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowUpRight, BarChart3, CheckSquare, Clock3, Gauge, RefreshCw, ShoppingBag,
  Timer, Truck, Users, Wrench,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { ActiveTab } from '../../components/common/Sidebar';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { fetchCollectionStrict } from '../../services/dataService';
import { fetchDriverPerformanceData, type DriverPerformanceData } from '../../services/driverPerformanceService';
import type { AttendanceRecord, MaintenanceRecord, TaskRecord, Vehicle } from '../../types';
import type { DriverPerformanceRecord, PerformanceDashboardFocus } from '../../types/driverPerformance';
import {
  validateDashboardAttendance, validateDashboardMaintenance, validateDashboardTasks, validateDashboardVehicles,
} from '../../utils/dashboardOperations';
import { buildDashboardPerformance, dashboardUtcDate, type DashboardPerformance } from '../../utils/dashboardPerformance';
import { currentPerformanceMonth, isPerformanceDate } from '../../utils/driverPerformance';
import { performancePlatformName } from '../../utils/performancePlatforms';
import { DriverAvatar } from '../drivers/DriverAvatar';

type DataState<T> =
  | { status: 'loading' }
  | { status: 'ready'; data: T }
  | { status: 'error'; message: string };

interface OperationsState {
  vehicles: DataState<Vehicle[]>;
  tasks: DataState<TaskRecord[]>;
  maintenance: DataState<MaintenanceRecord[]>;
  attendance: DataState<AttendanceRecord[]>;
}

interface DashboardOverviewProps {
  onNavigate: (tab: ActiveTab) => void;
  onOpenPerformance: (focus: PerformanceDashboardFocus) => void;
  showOperations?: boolean;
  quickAction?: { label: string; onClick: () => void };
}

const loadingOperations = (): OperationsState => ({
  vehicles: { status: 'loading' },
  tasks: { status: 'loading' },
  maintenance: { status: 'loading' },
  attendance: { status: 'loading' },
});

function settledState<T>(result: PromiseSettledResult<T>, collection: string): DataState<T> {
  if (result.status === 'fulfilled') return { status: 'ready', data: result.value };
  console.error(`Failed to load dashboard ${collection}:`, result.reason);
  return {
    status: 'error',
    message: result.reason instanceof Error ? result.reason.message : String(result.reason),
  };
}

function countState<T>(state: DataState<T[]>, predicate: (item: T) => boolean): DataState<number> {
  if (state.status !== 'ready') return state;
  return { status: 'ready', data: state.data.filter(predicate).length };
}

function recordedBounds(records: DriverPerformanceRecord[]): { start: string; end: string } | null {
  if (!records.length) return null;
  return {
    start: records.reduce((first, record) => record.periodStart < first ? record.periodStart : first, records[0].periodStart),
    end: records.reduce((last, record) => record.periodEnd > last ? record.periodEnd : last, records[0].periodEnd),
  };
}

function monthForPreset(preset: 'month' | 'previous'): { start: string; end: string } {
  const now = new Date();
  return currentPerformanceMonth(preset === 'previous' ? new Date(now.getFullYear(), now.getMonth() - 1, 1) : now);
}

const dashboardCard = 'min-w-0 rounded-2xl border border-slate-200 bg-white shadow-sm';

export const DashboardOverview: React.FC<DashboardOverviewProps> = ({
  onNavigate, onOpenPerformance, showOperations = true, quickAction,
}) => {
  const { currentUser, canAccess } = useAuth();
  const { language, tx } = useLanguage();
  const canRead = canAccess(['admin', 'executive', 'general_manager', 'operations_manager', 'supervisor', 'stakeholder']);
  const [performance, setPerformance] = useState<DataState<DriverPerformanceData>>({ status: 'loading' });
  const [operations, setOperations] = useState<OperationsState>(loadingOperations);
  const [initialMonth] = useState(currentPerformanceMonth);
  const [periodStart, setPeriodStart] = useState(initialMonth.start);
  const [periodEnd, setPeriodEnd] = useState(initialMonth.end);
  const [preset, setPreset] = useState<'month' | 'previous' | 'all' | 'custom'>('all');
  const performanceSequence = useRef(0);
  const operationsSequence = useRef(0);

  const refreshPerformance = useCallback(async (showLoading = false) => {
    const request = ++performanceSequence.current;
    if (showLoading) setPerformance({ status: 'loading' });
    try {
      const data = await fetchDriverPerformanceData();
      if (request === performanceSequence.current) setPerformance({ status: 'ready', data });
    } catch (error) {
      if (request !== performanceSequence.current) return;
      console.error('Failed to load dashboard performance:', error);
      setPerformance({ status: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  }, []);

  const refreshOperations = useCallback(async (showLoading = false) => {
    const request = ++operationsSequence.current;
    if (showLoading) setOperations(loadingOperations());
    const [vehicles, tasks, maintenance, attendance] = await Promise.allSettled([
      fetchCollectionStrict<Vehicle>('vehicles', { rawValues: true }).then(validateDashboardVehicles),
      fetchCollectionStrict<TaskRecord>('tasks', { rawValues: true }).then(validateDashboardTasks),
      fetchCollectionStrict<MaintenanceRecord>('maintenance_records', { rawValues: true }).then(validateDashboardMaintenance),
      fetchCollectionStrict<AttendanceRecord>('attendance', { rawValues: true }).then(validateDashboardAttendance),
    ]);
    if (request !== operationsSequence.current) return;
    setOperations({
      vehicles: settledState(vehicles, 'vehicles'),
      tasks: settledState(tasks, 'tasks'),
      maintenance: settledState(maintenance, 'maintenance'),
      attendance: settledState(attendance, 'attendance'),
    });
  }, []);

  useEffect(() => {
    if (!canRead) return;
    let active = true;
    let timer: number | undefined;
    const poll = async (initial = false) => {
      await refreshPerformance(initial);
      if (active) timer = window.setTimeout(() => { void poll(); }, 30000);
    };
    void poll(true);
    const handleUpdate = () => { void refreshPerformance(); };
    window.addEventListener('performance-data-updated', handleUpdate);
    return () => {
      active = false;
      performanceSequence.current++;
      window.removeEventListener('performance-data-updated', handleUpdate);
      window.clearTimeout(timer);
    };
  }, [canRead, refreshPerformance]);

  useEffect(() => {
    if (!canRead || !showOperations) return;
    let active = true;
    let timer: number | undefined;
    const poll = async (initial = false) => {
      await refreshOperations(initial);
      if (active) timer = window.setTimeout(() => { void poll(); }, 9000);
    };
    void poll(true);
    return () => {
      active = false;
      operationsSequence.current++;
      window.clearTimeout(timer);
    };
  }, [canRead, showOperations, refreshOperations]);

  useEffect(() => {
    if (performance.status !== 'ready' || preset === 'custom') return;
    const bounds = preset === 'all' ? recordedBounds(performance.data.records) : monthForPreset(preset);
    if (bounds) {
      setPeriodStart(bounds.start);
      setPeriodEnd(bounds.end);
    } else {
      setPreset('month');
    }
  }, [performance, preset]);

  const validPeriod = isPerformanceDate(periodStart) && isPerformanceDate(periodEnd) && periodStart <= periodEnd;
  const calculated = useMemo((): { data: DashboardPerformance | null; error: string } => {
    if (performance.status !== 'ready' || !validPeriod) return { data: null, error: '' };
    try {
      return {
        data: buildDashboardPerformance(
          performance.data.drivers, performance.data.records, periodStart, periodEnd, performance.data.config,
        ),
        error: '',
      };
    } catch (error) {
      console.error('Failed to calculate dashboard performance:', error);
      return { data: null, error: error instanceof Error ? error.message : String(error) };
    }
  }, [performance, periodStart, periodEnd, validPeriod]);

  if (!canRead) return null;

  const locale = language === 'ar' ? 'ar-SA' : 'en-US';
  const format = (value: number | null | undefined, decimals = 1) =>
    value == null ? '—' : value.toLocaleString(locale, { maximumFractionDigits: decimals });
  const formatScore = (value: number | null | undefined) => value == null ? '—' : `${format(value)}%`;
  const report = calculated.data;
  const performanceData = performance.status === 'ready' ? performance.data : null;
  const chartPeriods = report?.periods.slice(-8) || [];
  const chartData = chartPeriods.map((period) => ({
    ...period,
    label: `${period.periodStart} — ${period.periodEnd}`,
  }));
  const dateFocus = (driverId?: string): PerformanceDashboardFocus => ({ periodStart, periodEnd, driverId });
  const openPerformance = (driverId?: string) => {
    if (validPeriod) onOpenPerformance(dateFocus(driverId));
  };
  const selectPreset = (selected: 'month' | 'previous' | 'all') => {
    const dates = selected === 'all' ? recordedBounds(performanceData?.records || []) : monthForPreset(selected);
    if (!dates) return;
    setPeriodStart(dates.start);
    setPeriodEnd(dates.end);
    setPreset(selected);
  };
  const refreshAll = () => {
    void refreshPerformance(true);
    if (showOperations) void refreshOperations(true);
  };
  const today = dashboardUtcDate();
  const operationItems = [
    {
      label: tx('مركبات قيد التشغيل', 'Vehicles in operation'),
      detail: tx('بحسب حالة المركبة', 'Based on vehicle status'),
      state: countState(operations.vehicles, (vehicle) => vehicle.status === 'in_operation'),
      icon: Truck, tone: 'bg-blue-50 text-blue-700', tab: 'vehicles' as ActiveTab,
    },
    {
      label: tx('مهام مفتوحة', 'Open tasks'),
      detail: tx('المهام التي تتطلب المتابعة', 'Tasks requiring follow-up'),
      state: countState(operations.tasks, (task) => ['new', 'assigned', 'in_progress', 'pending', 'overdue'].includes(task.status)),
      icon: CheckSquare, tone: 'bg-violet-50 text-violet-700', tab: 'tasks' as ActiveTab,
    },
    {
      label: tx('أوامر صيانة مفتوحة', 'Open maintenance orders'),
      detail: tx('مطلوبة أو معتمدة أو قيد التنفيذ', 'Requested, approved or in progress'),
      state: countState(operations.maintenance, (item) => ['requested', 'approved', 'in_progress'].includes(item.status)),
      icon: Wrench, tone: 'bg-amber-50 text-amber-800', tab: 'maintenance' as ActiveTab,
    },
    {
      label: tx('سجلات تأخر أو غياب اليوم (UTC)', 'Late or absent attendance records today (UTC)'),
      detail: tx('بحسب تاريخ اليوم بتوقيت UTC', 'Based on today’s date in UTC'),
      state: countState(operations.attendance, (item) => item.date === today && ['late', 'absent'].includes(item.status)),
      icon: Clock3, tone: 'bg-rose-50 text-rose-700', tab: 'attendance' as ActiveTab,
    },
  ];

  const metrics = [
    {
      label: tx('الطلبات المسجلة', 'Recorded orders'),
      value: format(report?.orders, 0), hint: tx('ضمن السجلات الكاملة', 'In complete records'),
      icon: ShoppingBag, tone: 'bg-blue-50 text-blue-700',
    },
    {
      label: tx('مندوبون لديهم بيانات', 'Drivers with records'),
      value: report ? format(report.drivers.length, 0) : '—', hint: tx('سجلات كاملة في الفترة', 'Complete records in period'),
      icon: Users, tone: 'bg-emerald-50 text-emerald-700',
    },
    {
      label: tx('ساعات العمل', 'Working hours'),
      value: format(report?.workingHours), hint: tx('إجمالي الساعات المسجلة', 'Total recorded hours'),
      icon: Clock3, tone: 'bg-cyan-50 text-cyan-700',
    },
    {
      label: tx('دقائق التأخير', 'Delay minutes'),
      value: format(report?.delayMinutes, 0), hint: tx('إجمالي التأخير المسجل', 'Total recorded delay'),
      icon: Timer, tone: 'bg-amber-50 text-amber-700',
    },
    {
      label: tx('متوسط التقييم', 'Average score'),
      value: formatScore(report?.averageScore),
      hint: report && report.scoredDrivers
        ? tx(`${format(report.scoredDrivers, 0)} مندوب بتقييم متاح`, `${format(report.scoredDrivers, 0)} scored drivers`)
        : tx('التقييم غير متاح', 'Score unavailable'),
      icon: Gauge, tone: 'bg-violet-50 text-violet-700',
    },
  ];

  return (
    <div className="space-y-5" data-dashboard-overview>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">DURRAT AL-SAFEER · FLEETOPS</p>
          <h1 className="mt-1 text-2xl font-black text-slate-900">{tx('لوحة القيادة', 'Dashboard')}</h1>
          <p className="mt-1 text-sm leading-6 text-slate-500">
            {tx(`مرحباً ${currentUser?.fullName || ''}، تابع الأداء والتشغيل من السجلات المحفوظة.`,
              `Welcome ${currentUser?.fullName || ''}. Follow performance and operations from saved records.`)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={refreshAll} aria-label={tx('تحديث لوحة القيادة', 'Refresh dashboard')}
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50">
            <RefreshCw className="h-4 w-4" />
          </button>
          {quickAction && (
            <button type="button" onClick={quickAction.onClick}
              className="inline-flex min-h-10 items-center justify-center rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-50">
              {quickAction.label}
            </button>
          )}
          <button type="button" onClick={() => openPerformance()} disabled={!validPeriod}
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50">
            <BarChart3 className="h-4 w-4" />
            {tx('لوحة أداء المناديب', 'Driver performance')}
            <ArrowUpRight className="h-3.5 w-3.5 rtl:rotate-[-90deg]" />
          </button>
        </div>
      </header>

      <section className={`${dashboardCard} flex flex-wrap items-end justify-between gap-3 p-4`} aria-label={tx('فترة الأداء', 'Performance period')}>
        <div className="min-w-0">
          <h2 className="text-xs font-bold text-slate-800">{tx('الفترة المحتسبة للأداء', 'Performance reporting period')}</h2>
          <div className="mt-2 flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1">
            {([
              ['month', tx('هذا الشهر', 'This month')],
              ['previous', tx('الشهر السابق', 'Previous month')],
              ['all', tx('كل الفترات', 'All periods')],
            ] as const).map(([id, label]) => (
              <button key={id} type="button" onClick={() => selectPreset(id)}
                disabled={id === 'all' && !performanceData?.records.length}
                aria-pressed={preset === id}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold disabled:opacity-40 ${
                  preset === id ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                }`}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex min-w-0 flex-wrap gap-2">
          <label className="flex min-w-0 flex-col gap-1 text-[11px] font-bold text-slate-500">
            {tx('من', 'From')}
            <input type="date" dir="ltr" value={periodStart} aria-invalid={!validPeriod}
              onChange={(event) => { setPeriodStart(event.target.value); setPreset('custom'); }}
              className="w-36 max-w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs text-slate-700" />
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-[11px] font-bold text-slate-500">
            {tx('إلى', 'To')}
            <input type="date" dir="ltr" value={periodEnd} aria-invalid={!validPeriod}
              onChange={(event) => { setPeriodEnd(event.target.value); setPreset('custom'); }}
              className="w-36 max-w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-xs text-slate-700" />
          </label>
        </div>
      </section>

      {!validPeriod && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-xs font-semibold text-rose-800">
        {tx('حدد تاريخ بداية ونهاية صحيحين لفترة الأداء.', 'Select a valid start and end date for the performance period.')}
      </p>}
      {performance.status === 'error' && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
        <p className="font-bold">{tx('تعذر تحميل بيانات الأداء. راجع الاتصال أو تواصل مع مدير النظام.', 'Could not load performance data. Check the connection or contact an administrator.')}</p>
        <p className="mt-1 break-words">{performance.message}</p>
      </div>}
      {performance.status === 'ready' && performance.data.warnings.length > 0 && <details className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
        <summary className="cursor-pointer font-bold">{tx(`تحذير: استُبعد ${performance.data.warnings.length} سجل أداء غير صالح`, `Warning: ${performance.data.warnings.length} invalid performance records were excluded`)}</summary>
        <ul className="mt-2 list-disc space-y-1 ps-5">
          {performance.data.warnings.map((warning, index) => <li key={`${warning}-${index}`} className="break-words">{warning}</li>)}
        </ul>
      </details>}
      {calculated.error && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
        <p className="font-bold">{tx('تعذر احتساب مؤشرات الأداء؛ راجع السجلات والإعدادات.', 'Could not calculate performance. Review the records and settings.')}</p>
        <p className="mt-1 break-words">{calculated.error}</p>
      </div>}
      {report && report.boundaryRecords > 0 && <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">
        {tx(
          `${format(report.boundaryRecords, 0)} سجل لدى ${format(report.boundaryDrivers, 0)} مندوب يمتد خارج الفترة؛ استُبعدت بيانات هؤلاء المناديب من المؤشرات لتجنب تقسيم السجلات.`,
          `${format(report.boundaryRecords, 0)} record(s) for ${format(report.boundaryDrivers, 0)} driver(s) extend beyond this period. Those drivers are excluded to avoid splitting records.`,
        )}
      </p>}

      <section aria-label={tx('مؤشرات الأداء', 'Performance indicators')} className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        {metrics.map((metric) => {
          const Icon = metric.icon;
          return (
            <button key={metric.label} type="button" onClick={() => openPerformance()} disabled={!validPeriod}
              className={`${dashboardCard} p-4 text-start transition hover:border-emerald-300 disabled:opacity-60`}>
              <div className="flex items-start justify-between gap-2">
                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${metric.tone}`}><Icon className="h-5 w-5" /></span>
                <ArrowUpRight className="h-4 w-4 text-slate-300" />
              </div>
              <p className="mt-3 text-xs font-bold text-slate-500">{metric.label}</p>
              <p className="mt-1 break-words text-2xl font-black text-slate-900" dir="auto">{metric.value}</p>
              <p className="mt-1 text-[11px] leading-5 text-slate-400">{metric.hint}</p>
            </button>
          );
        })}
      </section>

      <div className={`grid min-w-0 gap-5 ${showOperations ? 'xl:grid-cols-[minmax(0,1fr)_19rem]' : ''}`}>
        <div className="min-w-0 space-y-5">
          <section className={`${dashboardCard} p-4 sm:p-5`} aria-label={tx('ملخص أداء المناديب', 'Driver performance summary')}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-black text-slate-900">{tx('أداء المناديب', 'Driver performance')}</h2>
                <p className="mt-1 text-xs leading-5 text-slate-500">
                  {tx('ملخص السجلات المكتملة، مرتب وفق أولوية الإسناد المتاحة.', 'Complete records, ordered by available assignment priority.')}
                </p>
              </div>
              <button type="button" onClick={() => openPerformance()} disabled={!validPeriod}
                className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 hover:text-emerald-900 disabled:opacity-50">
                {tx('عرض لوحة الأداء', 'Open performance')} <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            </div>
            {performance.status === 'loading' && <p role="status" className="py-8 text-center text-sm text-slate-400">
              {tx('جارٍ تحميل سجلات الأداء...', 'Loading performance records...')}
            </p>}
            {(performance.status === 'error' || calculated.error) && <p className="py-8 text-center text-sm text-slate-400">
              {tx('سجلات الأداء غير متاحة حالياً.', 'Performance records are currently unavailable.')}
            </p>}
            {performance.status === 'ready' && !report && !calculated.error && !validPeriod && <p className="py-8 text-center text-sm text-slate-400">
              {tx('حدد فترة صحيحة لعرض السجلات.', 'Select a valid period to view records.')}
            </p>}
            {report && report.drivers.length === 0 && <p className="py-8 text-center text-sm text-slate-400">
              {tx('لا توجد سجلات أداء مكتملة ضمن الفترة المحددة.', 'No complete performance records in the selected period.')}
            </p>}
            {report && report.drivers.length > 0 && (
              <>
                {!performanceData?.config && <p className="mt-4 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                  {tx('التقييم والأولوية غير متاحين حتى ضبط معايير التقييم في لوحة الأداء.',
                    'Scores and priorities are unavailable until scoring settings are configured in the performance dashboard.')}
                </p>}
                {performanceData?.config && report.scoredDrivers < report.drivers.length && <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  {tx('بعض التقييمات غير متاحة لنقص البيانات المطلوبة في السجلات.',
                    'Some scores are unavailable because required record data is missing.')}
                </p>}
                <ul className="mt-4 space-y-2">
                  {report.drivers.slice(0, 6).map((summary) => {
                    const platforms = [...new Set(summary.records.map((record) =>
                      performancePlatformName(record, performanceData?.platforms || [], tx('منصة غير محددة', 'Unassigned platform'))))];
                    return (
                      <li key={summary.driver.id} className="grid min-w-0 gap-3 rounded-xl border border-slate-100 bg-slate-50/60 p-3 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,2.4fr)_auto] xl:items-center">
                        <div className="flex min-w-0 items-center gap-3">
                          <DriverAvatar driver={summary.driver} className="h-10 w-10" />
                          <div className="min-w-0">
                            <p className="break-words text-xs font-bold text-slate-900">{summary.driver.fullName}</p>
                            <p className="mt-1 break-words text-[11px] text-slate-500">{platforms.join(language === 'ar' ? '، ' : ', ')}</p>
                            {summary.missingDriver && <p className="mt-1 text-[11px] text-amber-700">{tx('المندوب غير موجود حالياً', 'Driver no longer exists')}</p>}
                          </div>
                        </div>
                        <dl className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-4">
                          {[
                            [tx('الطلبات', 'Orders'), format(summary.totals?.orders, 0)],
                            [tx('الساعات', 'Hours'), format(summary.totals?.workingHours)],
                            [tx('التأخير (د)', 'Delay (min)'), format(summary.totals?.delayMinutes, 0)],
                            [tx('التقييم', 'Score'), formatScore(summary.score)],
                          ].map(([label, value]) => (
                            <div key={label} className="flex min-w-0 flex-col items-center justify-start rounded-lg bg-white/70 px-1 py-1 text-center">
                              <dt className="min-h-4 break-words text-[10px] font-semibold leading-4 text-slate-400">{label}</dt>
                              <dd className="mt-1 w-full whitespace-nowrap font-mono text-xs font-extrabold tabular-nums text-slate-800">{value}</dd>
                            </div>
                          ))}
                        </dl>
                        <button type="button" onClick={() => openPerformance(summary.driver.id)}
                          aria-label={tx(`عرض أداء ${summary.driver.fullName}`, `View performance for ${summary.driver.fullName}`)}
                          className="rounded-lg border border-emerald-200 bg-white px-3 py-2 text-xs font-bold text-emerald-700 hover:bg-emerald-50">
                          {tx('التفاصيل', 'Details')}
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {report.drivers.length > 6 && <p className="mt-3 text-xs text-slate-500">
                  {tx(`عرض ٦ من ${format(report.drivers.length, 0)} مناديب.`, `Showing 6 of ${format(report.drivers.length, 0)} drivers.`)}
                </p>}
              </>
            )}
          </section>

          <section className={`${dashboardCard} p-4 sm:p-5`} aria-label={tx('الطلبات حسب الفترات المسجلة', 'Orders by recorded period')}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-black text-slate-900">{tx('الطلبات حسب الفترات المسجلة', 'Orders by recorded period')}</h2>
                <p className="mt-1 text-xs leading-5 text-slate-500">
                  {tx('كل عمود يجمع السجلات ذات بداية ونهاية الفترة نفسها؛ أحدث ٨ فترات.',
                    'Each bar combines records with the same start and end dates; latest 8 periods.')}
                </p>
              </div>
              <span className="rounded-lg bg-blue-50 px-2 py-1 text-[11px] font-bold text-blue-700">
                {tx('الطلبات', 'Orders')}
              </span>
            </div>
            {chartData.length ? (
              <figure className="mt-4 min-w-0" aria-label={tx('مخطط الطلبات المسجلة', 'Recorded orders chart')}>
                <div dir="ltr" className="h-56 w-full min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
                      <CartesianGrid stroke="#e2e8f0" strokeDasharray="3 4" vertical={false} />
                      <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={24}
                        tick={{ fontSize: 10, fill: '#64748b' }}
                        tickFormatter={(value: string) => `${value.slice(5, 10)}–${value.slice(-5)}`} />
                      <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={46}
                        tick={{ fontSize: 10, fill: '#64748b' }} />
                      <Tooltip formatter={(value) => [format(typeof value === 'number' ? value : null, 0), tx('الطلبات', 'Orders')]}
                        contentStyle={{ borderRadius: 12, borderColor: '#e2e8f0', fontSize: 12 }} />
                      <Bar dataKey="orders" fill="#10b981" radius={[6, 6, 0, 0]} maxBarSize={42} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <figcaption className="sr-only">
                  {chartPeriods.map((period) => `${period.periodStart} — ${period.periodEnd}: ${format(period.orders, 0)} ${tx('طلب', 'orders')}`).join('; ')}
                </figcaption>
              </figure>
            ) : <p className="py-12 text-center text-sm text-slate-400">
              {performance.status === 'loading' ? tx('جارٍ تحميل البيانات...', 'Loading data...')
                : performance.status === 'error' || calculated.error ? tx('المخطط غير متاح بسبب خطأ في البيانات.', 'The chart is unavailable because of a data error.')
                  : !validPeriod ? tx('حدد فترة صحيحة لعرض المخطط.', 'Select a valid period to display the chart.')
                    : tx('لا توجد بيانات كافية لعرض المخطط.', 'No data available for the chart.')}
            </p>}
          </section>
        </div>

        {showOperations && <aside className={`${dashboardCard} min-w-0 self-start p-4 sm:p-5`} aria-label={tx('متابعة التشغيل', 'Operations overview')}>
          <div className="flex items-center gap-2">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white"><AlertTriangle className="h-4 w-4" /></span>
            <div>
              <h2 className="text-sm font-black text-slate-900">{tx('متابعة التشغيل', 'Operations overview')}</h2>
              <p className="mt-0.5 text-[11px] text-slate-500">{tx('الحالة الحالية للسجلات التشغيلية', 'Current status of operations records')}</p>
            </div>
          </div>
          <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-1">
            {operationItems.map((item) => {
              const Icon = item.icon;
              return (
                <button key={item.tab} type="button" onClick={() => onNavigate(item.tab)}
                  className={`min-w-0 rounded-xl p-3 text-start transition hover:opacity-90 ${item.tone}`}>
                  <div className="flex items-start justify-between gap-2">
                    <Icon className="h-5 w-5 shrink-0" />
                    <ArrowUpRight className="h-3.5 w-3.5 shrink-0 opacity-60" />
                  </div>
                  <p className="mt-2 text-xs font-bold">{item.label}</p>
                  <p className="mt-1 text-xl font-black">{item.state.status === 'ready' ? format(item.state.data, 0) : '—'}</p>
                  <p className="mt-1 text-[11px] leading-4 opacity-80">{item.detail}</p>
                  {item.state.status === 'error' && <p role="alert" className="mt-2 break-words text-[11px] font-semibold">
                    {tx('تعذر تحميل البيانات:', 'Could not load data:')} {item.state.message}
                  </p>}
                  {item.state.status === 'loading' && <p role="status" className="mt-2 text-[11px]">{tx('جارٍ التحميل...', 'Loading...')}</p>}
                </button>
              );
            })}
          </div>
        </aside>}
      </div>
    </div>
  );
};
