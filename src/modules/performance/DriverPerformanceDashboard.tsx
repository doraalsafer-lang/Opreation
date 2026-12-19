import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, Archive, BarChart3, Clock, Gauge, ListChecks,
  Printer, RefreshCw, Settings2, ShieldAlert, Trash2, Users,
} from 'lucide-react';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { Modal } from '../../components/common/Modal';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import {
  archivePerformanceReport, createPerformanceRecords, deletePerformanceRecord, deletePerformanceRecords, DriverPerformanceRequestError,
  fetchDriverPerformanceData, savePerformanceConfig, updatePerformanceRecord,
} from '../../services/driverPerformanceService';
import { PERFORMANCE_RATE_METRICS } from '../../types/driverPerformance';
import type {
  DriverPerformanceArchiveInput, DriverPerformanceConfig, DriverPerformanceConfigInput, DriverPerformanceInput,
  DriverPerformanceRecord, DriverPerformanceSummary, PerformanceContract, PerformanceDashboardFocus, PerformanceDriver,
  PerformancePlatform, PerformanceTotalMetric,
} from '../../types/driverPerformance';
import {
  currentPerformanceMonth, isPerformanceDate, performancePeriodDays, periodsOverlap, summarizeDriverPerformance,
} from '../../utils/driverPerformance';
import { embedPerformanceArchiveAssets } from '../../utils/performanceArchive';
import { fitPerformancePrintHtml } from '../../utils/performancePrintFit';
import { performanceContractName, performancePlatformName } from '../../utils/performancePlatforms';
import { buildDriverPerformancePrintHtml, printDriverPerformance } from '../../utils/printDriverPerformance';
import type { PrintLanguage } from '../../utils/printI18n';
import { PerformanceConfigModal } from './PerformanceConfigModal';
import { PerformanceEntryModal } from './PerformanceEntryModal';
import { ThreePlPerformancePanel } from './ThreePlPerformancePanel';
import { ThreePlDriverCards } from './ThreePlDriverCards';

const buttonClass = 'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50';
const primaryButtonClass = 'inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-700 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50';

const PerformanceMetric: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div className="flex min-w-0 flex-col items-center rounded-xl bg-slate-50 px-3 py-2 text-center">
    <dt className="min-h-4 break-words text-xs font-medium leading-4 text-slate-500">{label}</dt>
    <dd className="mt-1 w-full whitespace-nowrap font-mono text-sm font-bold tabular-nums text-slate-900">{value}</dd>
  </div>
);

export const DriverPerformanceDashboard: React.FC<{ initialFocus?: PerformanceDashboardFocus }> = ({ initialFocus }) => {
  const { currentUser, canAccess } = useAuth();
  const { tx, language } = useLanguage();
  const [drivers, setDrivers] = useState<PerformanceDriver[]>([]);
  const [platforms, setPlatforms] = useState<PerformancePlatform[]>([]);
  const [contracts, setContracts] = useState<PerformanceContract[]>([]);
  const [records, setRecords] = useState<DriverPerformanceRecord[]>([]);
  const [config, setConfig] = useState<DriverPerformanceConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [dataWarnings, setDataWarnings] = useState<string[]>([]);
  const [unlinkedThreePl, setUnlinkedThreePl] = useState(0);
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [initialDates] = useState(() => initialFocus
    ? { start: initialFocus.periodStart, end: initialFocus.periodEnd }
    : currentPerformanceMonth());
  const [periodStart, setPeriodStart] = useState(initialDates.start);
  const [periodEnd, setPeriodEnd] = useState(initialDates.end);
  const [search, setSearch] = useState(initialFocus?.driverId || '');
  const [focusedDriverId, setFocusedDriverId] = useState(initialFocus?.driverId || '');
  const [platformFilter, setPlatformFilter] = useState('all');
  const [contractFilter, setContractFilter] = useState('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [printLanguage, setPrintLanguage] = useState<PrintLanguage>(language);
  const [entryOpen, setEntryOpen] = useState(false);
  const [editing, setEditing] = useState<DriverPerformanceRecord | null>(null);
  const [configOpen, setConfigOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DriverPerformanceRecord | null>(null);
  const [selectedRecordIds, setSelectedRecordIds] = useState<Set<string>>(new Set());
  const [bulkDeleteTargets, setBulkDeleteTargets] = useState<DriverPerformanceRecord[] | null>(null);
  const [oldCleanupOpen, setOldCleanupOpen] = useState(false);
  const [cleanupMode, setCleanupMode] = useState<'month' | 'range' | 'all'>('all');
  const [cleanupMonth, setCleanupMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [cleanupStart, setCleanupStart] = useState('');
  const [cleanupEnd, setCleanupEnd] = useState('');
  const [archiveDraft, setArchiveDraft] = useState<DriverPerformanceArchiveInput | null>(null);
  const [archiveError, setArchiveError] = useState('');
  const [recordLimit, setRecordLimit] = useState(25);
  const [viewMode, setViewMode] = useState<'manual' | '3pl'>('manual');
  const sequence = useRef(0);

  const canWrite = canAccess(['general_manager', 'operations_manager', 'supervisor']);
  const canDelete = canAccess(['admin', 'general_manager', 'operations_manager', 'supervisor']);
  const canConfigure = canAccess(['general_manager', 'operations_manager']);
  const canRead = canAccess(['admin', 'executive', 'general_manager', 'operations_manager', 'supervisor', 'stakeholder']);
  const refresh = useCallback(async () => {
    const request = ++sequence.current;
    try {
      const data = await fetchDriverPerformanceData();
      if (request !== sequence.current) return false;
      setDrivers(data.drivers);
      setPlatforms(data.platforms);
      setContracts(data.contracts);
      setRecords(data.records);
      setConfig(data.config);
      setDataWarnings(data.warnings);
      setUnlinkedThreePl(data.unlinkedThreePl);
      setLoadError('');
      return true;
    } catch (error) {
      if (request !== sequence.current) return false;
      console.error('Failed to load driver performance:', error);
      setLoadError(error instanceof Error ? error.message : 'تعذر تحميل بيانات لوحة الأداء');
      return false;
    } finally {
      if (request === sequence.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (canRead) void refresh();
    else setLoading(false);
    return () => { sequence.current++; };
  }, [canRead, refresh]);
  useEffect(() => { setPrintLanguage(language); }, [language]);
  useEffect(() => {
    const handleUpdate = (event: Event) => {
      const detail = (event as CustomEvent<{ periodStart?: string; periodEnd?: string } | undefined>).detail;
      if (detail?.periodStart && detail.periodEnd && isPerformanceDate(detail.periodStart) && isPerformanceDate(detail.periodEnd)) {
        setPeriodStart(detail.periodStart);
        setPeriodEnd(detail.periodEnd);
        setFocusedDriverId('');
        setSearch('');
      }
      if (canRead) void refresh();
    };
    window.addEventListener('performance-data-updated', handleUpdate);
    return () => window.removeEventListener('performance-data-updated', handleUpdate);
  }, [canRead, refresh]);
  useEffect(() => { setRecordLimit(25); }, [periodStart, periodEnd, search, platformFilter, contractFilter]);
  useEffect(() => { setSelectedRecordIds(new Set()); }, [periodStart, periodEnd, search, platformFilter, contractFilter]);
  useEffect(() => {
    const available = new Set(records.map((record) => record.id));
    setSelectedRecordIds((previous) => {
      const next = new Set([...previous].filter((id) => available.has(id)));
      return next.size === previous.size ? previous : next;
    });
  }, [records]);

  const scopedRecords = useMemo(() => records.filter((record) => {
    const matchesPlatform = platformFilter === 'all' ||
      (platformFilter === 'unassigned' ? !record.platformId : `platform:${record.platformId}` === platformFilter);
    const matchesContract = contractFilter === 'all' ||
      (contractFilter === 'unassigned' ? !record.contractId : `contract:${record.contractId}` === contractFilter);
    return matchesPlatform && matchesContract;
  }), [records, platformFilter, contractFilter]);

  const platformOptions = useMemo(() => {
    const options = new Map(platforms.map((platform) => [platform.id, platform.name]));
    for (const record of records) {
      if (record.platformId && !options.has(record.platformId)) options.set(record.platformId, record.platformName || record.platformId);
    }
    return [...options].sort((a, b) => a[1].localeCompare(b[1]));
  }, [platforms, records]);
  const contractOptions = useMemo(() => {
    const selectedPlatform = platformFilter.startsWith('platform:') ? platformFilter.slice('platform:'.length) : null;
    const options = new Map<string, string>();
    for (const contract of contracts) {
      if (platformFilter === 'unassigned' || (selectedPlatform && contract.platformId !== selectedPlatform)) continue;
      options.set(contract.id, contract.contractNumber || contract.name || contract.id);
    }
    for (const record of records) {
      if (!record.contractId || (selectedPlatform && record.platformId !== selectedPlatform) || platformFilter === 'unassigned') continue;
      if (!options.has(record.contractId)) options.set(record.contractId, record.contractNumber || record.contractId);
    }
    return [...options].sort((a, b) => a[1].localeCompare(b[1]));
  }, [contracts, platformFilter, records]);
  const platformLabel = platformFilter === 'all' ? tx('كل المنصات', 'All platforms')
    : platformFilter === 'unassigned' ? tx('منصة غير محددة', 'Unassigned platform')
      : platformOptions.find(([id]) => `platform:${id}` === platformFilter)?.[1] || platformFilter.slice('platform:'.length);
  const contractLabel = contractFilter === 'all' ? tx('كل العقود', 'All contracts')
    : contractFilter === 'unassigned' ? tx('بدون عقد محدد', 'No specific contract')
      : contractOptions.find(([id]) => `contract:${id}` === contractFilter)?.[1] || contractFilter.slice('contract:'.length);
  const printPlatformLabel = platformFilter === 'all' ? (printLanguage === 'ar' ? 'كل المنصات' : 'All platforms')
    : platformFilter === 'unassigned' ? (printLanguage === 'ar' ? 'منصة غير محددة' : 'Unassigned platform') : platformLabel;
  const printContractLabel = contractFilter === 'all' ? (printLanguage === 'ar' ? 'كل العقود' : 'All contracts')
    : contractFilter === 'unassigned' ? (printLanguage === 'ar' ? 'بدون عقد محدد' : 'No specific contract') : contractLabel;

  const report = useMemo((): { summaries: DriverPerformanceSummary[]; error: string } => {
    if (!isPerformanceDate(periodStart) || !isPerformanceDate(periodEnd) || periodStart > periodEnd) {
      return { summaries: [], error: tx('حدد فترة تقرير صحيحة.', 'Select a valid reporting period.') };
    }
    try {
      const filteredByAssociation = platformFilter !== 'all' || contractFilter !== 'all';
      const reportRecords = filteredByAssociation
        ? scopedRecords.filter((record) => periodsOverlap(record, { periodStart, periodEnd }))
        : scopedRecords;
      const matchingIds = new Set(reportRecords.map((record) => record.driverId));
      const reportDrivers = filteredByAssociation ? drivers.filter((driver) => matchingIds.has(driver.id)) : drivers;
      return { summaries: summarizeDriverPerformance(reportDrivers, reportRecords, periodStart, periodEnd, config), error: '' };
    } catch (error) {
      return { summaries: [], error: error instanceof Error ? error.message : tx('تعذر حساب المؤشرات.', 'Could not calculate the indicators.') };
    }
  }, [drivers, scopedRecords, periodStart, periodEnd, config, platformFilter, contractFilter, tx]);

  const filtered = report.summaries.filter((summary) => {
    if (focusedDriverId) return summary.driver.id === focusedDriverId;
    const term = search.trim().toLocaleLowerCase();
    return !term || summary.driver.fullName.toLocaleLowerCase().includes(term) ||
      (summary.driver.iqamaNumber || '').toLocaleLowerCase().includes(term) ||
      summary.driver.id.toLocaleLowerCase().includes(term);
  });
  const selected = report.summaries.filter((summary) => selectedIds.has(summary.driver.id));
  const selectedHasBoundary = selected.some((summary) => summary.boundaryRecords.length);
  const affected = report.summaries.filter((summary) => summary.boundaryRecords.length);
  const complete = report.summaries.filter((summary) => summary.totals && !summary.boundaryRecords.length);
  const total = (metric: PerformanceTotalMetric) => complete.reduce((sum, summary) => sum + (summary.totals?.[metric] ?? 0), 0);
  const format = (value: number | null | undefined, decimals = 1) => value === null || value === undefined
    ? '—'
    : value.toLocaleString(language === 'ar' ? 'ar-SA' : 'en-US', { maximumFractionDigits: decimals });
  const formatRate = (value: number | null | undefined) => value == null ? '—' : `${format(value)}%`;
  const missingWeightedRates = (summary: DriverPerformanceSummary) =>
    !!config && summary.records.length > 0 && !summary.records.some((record) => record.source === '3pl') &&
    PERFORMANCE_RATE_METRICS.some((metric) => config.weights[metric] > 0 && summary.rates[metric] === null);
  const incompleteRates = report.summaries.filter((summary) => !summary.boundaryRecords.length && missingWeightedRates(summary));
  const selectedDays = report.error ? 0 : performancePeriodDays(periodStart, periodEnd);
  const ready = !loading && !loadError && !report.error;
  const matchingRecords = report.error ? [] : scopedRecords
    .filter((record) => periodsOverlap(record, { periodStart, periodEnd }) &&
      (focusedDriverId ? record.driverId === focusedDriverId :
        !search.trim() || `${record.driverName} ${record.driverId}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())))
    .sort((a, b) => b.periodEnd.localeCompare(a.periodEnd) || a.driverName.localeCompare(b.driverName));
  const allVisibleSelected = filtered.length > 0 && filtered.every((summary) => selectedIds.has(summary.driver.id));
  const periodHasRecords = !report.error && scopedRecords.some((record) => periodsOverlap(record, { periodStart, periodEnd }));
  const latestThreePl = useMemo(() => records.filter((record) => record.source === '3pl')
    .reduce<DriverPerformanceRecord | null>((latest, record) => (!latest || record.periodEnd > latest.periodEnd ? record : latest), null), [records]);
  const visibleRecords = matchingRecords.slice(0, recordLimit);
  const selectableVisibleRecords = visibleRecords.filter((record) => record.source !== '3pl');
  const selectedRecords = matchingRecords.filter((record) => record.source !== '3pl' && selectedRecordIds.has(record.id));
  const allVisibleRecordsSelected = selectableVisibleRecords.length > 0 &&
    selectableVisibleRecords.every((record) => selectedRecordIds.has(record.id));
  const oldCleanupRecords = useMemo(() => {
    const storedRecords = records.filter((record) => record.source !== '3pl');
    if (cleanupMode === 'all') return storedRecords;
    if (cleanupMode === 'month') {
      if (!/^\d{4}-\d{2}$/.test(cleanupMonth)) return [];
      const [year, month] = cleanupMonth.split('-').map(Number);
      const monthEnd = new Date(year, month, 0).toISOString().slice(0, 10);
      const monthStart = `${cleanupMonth}-01`;
      return storedRecords.filter((record) => record.periodStart <= monthEnd && record.periodEnd >= monthStart);
    }
    if (!isPerformanceDate(cleanupStart) || !isPerformanceDate(cleanupEnd) || cleanupStart > cleanupEnd) return [];
    return storedRecords.filter((record) => record.periodStart <= cleanupEnd && record.periodEnd >= cleanupStart);
  }, [records, cleanupMode, cleanupMonth, cleanupStart, cleanupEnd]);
  const oldCleanupManualCount = useMemo(() => oldCleanupRecords.filter((record) => record.source === 'manual').length, [oldCleanupRecords]);
  const oldCleanupCsvCount = useMemo(() => oldCleanupRecords.filter((record) => record.source === 'csv').length, [oldCleanupRecords]);

  const openEntry = (record: DriverPerformanceRecord | null = null) => {
    setActionError('');
    setEditing(record);
    setEntryOpen(true);
  };
  const recordFailure = async (error: unknown) => {
    const detail = error instanceof Error ? error.message : tx('تعذر تنفيذ العملية.', 'The operation failed.');
    const uncertain = !(error instanceof DriverPerformanceRequestError) ||
      error.status >= 500 || error.status === 408;
    const advice = uncertain
      ? tx('لم يتأكد نجاح العملية. راجع السجلات والمعايير بعد التحديث قبل إعادة المحاولة.',
        'The operation could not be confirmed. Review the refreshed records and settings before retrying.')
      : error.status === 409
        ? tx('راجع البيانات المحدّثة قبل إعادة المحاولة؛ عند تعديل سجل أو المعايير أغلق النافذة وأعد فتحها.',
          'Review the refreshed data before retrying; when editing a record or settings, close and reopen the window.')
        : '';
    const message = [advice, detail].filter(Boolean).join(' ');
    setActionError(message);
    if (!(await refresh())) {
      setActionError(`${message} ${tx('تعذر تحديث البيانات؛ أغلق النافذة واضغط تحديث قبل المتابعة.',
        'Data could not be refreshed; close the window and refresh before continuing.')}`);
    }
  };
  const saveEntry = async (input: DriverPerformanceInput, existing: DriverPerformanceRecord | null) => {
    if (!ready || busy) return;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      if (existing) await updatePerformanceRecord(existing.id, input, existing.revision);
      else await createPerformanceRecords([input], 'manual');
      setEntryOpen(false);
      setNotice(tx('تم حفظ سجل الأداء.', 'The performance record was saved.'));
      await refresh();
    } catch (error) {
      await recordFailure(error);
    } finally {
      setBusy(false);
    }
  };
  const updateConfig = async (next: DriverPerformanceConfigInput, revision: number | null) => {
    if (!ready || busy) return;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      await savePerformanceConfig(next, revision);
      setConfigOpen(false);
      setNotice(tx('تم حفظ معايير التقييم وإعادة احتساب اللوحة.', 'Scoring settings were saved and the dashboard recalculated.'));
      await refresh();
    } catch (error) {
      await recordFailure(error);
    } finally {
      setBusy(false);
    }
  };
  const deleteRecord = async () => {
    if (!deleteTarget || !ready || busy) return;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      await deletePerformanceRecord(deleteTarget.id, deleteTarget.revision);
      setNotice(tx('تم نقل السجل إلى سلة المحذوفات.', 'The record was moved to the recycle bin.'));
      setDeleteTarget(null);
      await refresh();
    } catch (error) {
      setDeleteTarget(null);
      await recordFailure(error);
    } finally {
      setBusy(false);
    }
  };
  const deleteOldCleanupRecords = async () => {
    if (!oldCleanupRecords.length || !ready || busy) return;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      const result = await deletePerformanceRecords(oldCleanupRecords);
      setOldCleanupOpen(false);
      if (result.deletedIds.length) {
        setNotice(tx(`تم نقل ${result.deletedIds.length} سجل قديم إلى سلة المحذوفات.`, `Moved ${result.deletedIds.length} old records to the recycle bin.`));
      }
      if (result.failures.length) {
        setActionError(tx(`تعذر تأكيد نقل ${result.failures.length} سجل قديم. راجع البيانات بعد التحديث.`,
          `Could not confirm moving ${result.failures.length} old records. Review the refreshed data.`));
      }
      await refresh();
    } catch (error) {
      setOldCleanupOpen(false);
      await recordFailure(error);
    } finally {
      setBusy(false);
    }
  };
  const deleteSelectedRecords = async () => {
    if (!bulkDeleteTargets?.length || !ready || busy) return;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      const result = await deletePerformanceRecords(bulkDeleteTargets);
      const deleted = new Set(result.deletedIds);
      setSelectedRecordIds((previous) => new Set([...previous].filter((id) => !deleted.has(id))));
      setBulkDeleteTargets(null);
      if (result.deletedIds.length) {
        setNotice(tx(`تم نقل ${result.deletedIds.length} سجل إلى سلة المحذوفات.`, `Moved ${result.deletedIds.length} records to the recycle bin.`));
      }
      if (result.failures.length) {
        const failures = result.failures.slice(0, 5).map(({ id, error }) => {
          const record = bulkDeleteTargets.find((item) => item.id === id);
          const detail = error instanceof Error ? error.message : tx('خطأ غير معروف', 'Unknown error');
          return `${record?.driverName || id} (${record?.periodStart || ''} - ${record?.periodEnd || ''}): ${detail}`;
        }).join('؛ ');
        const remaining = result.failures.length - Math.min(result.failures.length, 5);
        const more = remaining ? tx(`؛ و${remaining} سجل آخر`, `; and ${remaining} more records`) : '';
        setActionError(tx(`تعذر تأكيد نقل ${result.failures.length} سجل: ${failures}${more}. راجع البيانات بعد التحديث قبل إعادة المحاولة.`,
          `Could not confirm moving ${result.failures.length} records: ${failures}${more}. Review the refreshed data before retrying.`));
      }
      if (!(await refresh())) {
        setActionError((previous) => `${previous} ${tx('تعذر تحديث البيانات؛ اضغط تحديث قبل المتابعة.', 'Could not refresh data; refresh before continuing.')}`.trim());
      }
    } catch (error) {
      setBulkDeleteTargets(null);
      await recordFailure(error);
    } finally {
      setBusy(false);
    }
  };
  const print = (summaries: DriverPerformanceSummary[]) => {
    try {
      setActionError('');
      printDriverPerformance({
        summaries, comparisonSummaries: report.summaries, periodStart, periodEnd, config, generatedAt: new Date().toISOString(), language: printLanguage,
        platformLabel: printPlatformLabel, contractLabel: printContractLabel,
      }, language);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : tx('تعذر إعداد التقرير للطباعة.', 'Could not prepare the report.'));
    }
  };
  const openArchive = async (summaries: DriverPerformanceSummary[]) => {
    if (busy) return;
    setBusy(true);
    try {
      setArchiveError('');
      setActionError('');
      const generatedAt = new Date().toISOString();
      const contractId = contractFilter.startsWith('contract:') ? contractFilter.slice('contract:'.length) : null;
      const platformId = platformFilter.startsWith('platform:') ? platformFilter.slice('platform:'.length)
        : contractId ? contracts.find((contract) => contract.id === contractId)?.platformId ||
          scopedRecords.find((record) => record.contractId === contractId)?.platformId || null : null;
      const html = buildDriverPerformancePrintHtml({
        summaries, comparisonSummaries: report.summaries, periodStart, periodEnd, config, generatedAt, language: printLanguage,
        platformLabel: printPlatformLabel, contractLabel: printContractLabel, archived: true,
      });
      const contentHtml = fitPerformancePrintHtml(await embedPerformanceArchiveAssets(html, language), language);
      setArchiveDraft({
        id: `performance-${crypto.randomUUID()}`,
        title: tx(`تقرير أداء المناديب ${periodStart} - ${periodEnd}`, `Driver performance report ${periodStart} - ${periodEnd}`),
        periodStart, periodEnd,
        platformScope: platformFilter === 'all' ? 'all' : platformFilter === 'unassigned' ? 'unassigned' : 'specific',
        platformId,
        platformName: platformId ? platformOptions.find(([id]) => id === platformId)?.[1] || platformId : printPlatformLabel,
        contractScope: contractFilter === 'all' ? 'all' : contractFilter === 'unassigned' ? 'unassigned' : 'specific',
        contractId, contractNumber: printContractLabel,
        driverCount: summaries.length, language: printLanguage, generatedAt, contentHtml,
      });
    } catch (error) {
      setActionError(error instanceof Error ? error.message : tx('تعذر إعداد التقرير للأرشفة.', 'Could not prepare the report for the archive.'));
    } finally {
      setBusy(false);
    }
  };
  const saveArchive = async () => {
    if (!archiveDraft || busy) return;
    if (!archiveDraft.title.trim()) {
      setArchiveError(tx('أدخل عنواناً للتقرير.', 'Enter a report title.'));
      return;
    }
    setBusy(true);
    setArchiveError('');
    try {
      await archivePerformanceReport(archiveDraft);
      setArchiveDraft(null);
      setNotice(tx('حُفظت نسخة ثابتة في قسم تقارير الأداء داخل الأرشيف.', 'A fixed copy was saved in the performance reports section of the archive.'));
      window.dispatchEvent(new Event('documents-archive-updated'));
    } catch (error) {
      const detail = error instanceof Error ? error.message : tx('تعذر حفظ التقرير.', 'Could not save the report.');
      const uncertain = !(error instanceof DriverPerformanceRequestError) || error.status >= 500 || error.status === 408;
      setArchiveError(uncertain
        ? `${detail} ${tx('لم يتأكد الحفظ؛ أعد المحاولة من هذه النافذة نفسها أو راجع الأرشيف.', 'The save could not be confirmed; retry in this window or check the archive.')}`
        : detail);
    } finally {
      setBusy(false);
    }
  };
  const toggleVisible = () => setSelectedIds((previous) => {
    const next = new Set(previous);
    for (const summary of filtered) {
      if (allVisibleSelected) next.delete(summary.driver.id);
      else next.add(summary.driver.id);
    }
    return next;
  });

  if (!canRead) return <p role="alert" className="rounded-xl bg-rose-50 p-4 text-sm text-rose-800">{tx('لا تتوفر لك صلاحية عرض هذه اللوحة.', 'You do not have permission to view this dashboard.')}</p>;

  const cards = [
    { label: tx('مناديب لديهم بيانات', 'Drivers with data'), value: format(complete.length, 0), icon: Users },
    { label: tx('ساعات العمل', 'Working hours'), value: complete.length ? format(total('workingHours')) : '—', icon: Clock },
    { label: tx('الطلبات', 'Orders'), value: complete.length ? format(total('orders'), 0) : '—', icon: ListChecks },
    { label: tx('دقائق التأخير', 'Delay minutes'), value: complete.length ? format(total('delayMinutes'), 0) : '—', icon: AlertTriangle },
    { label: tx('المسافة كم', 'Distance km'), value: complete.length ? format(total('distanceKm')) : '—', icon: Gauge },
    { label: tx('المخالفات', 'Violations'), value: complete.length ? format(total('violations'), 0) : '—', icon: ShieldAlert },
  ];

  return (
    <div className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-emerald-100 bg-gradient-to-l from-emerald-50 via-white to-white p-5 shadow-sm">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold text-slate-900"><BarChart3 className="h-6 w-6 text-emerald-700" />
            {tx('لوحة أداء المناديب والتشغيل', 'Driver & operations performance')}
          </h2>
          <div className="mt-3 inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1">
            <button type="button" onClick={() => setViewMode('manual')}
              className={`rounded-lg px-3 py-2 text-xs font-bold ${viewMode === 'manual' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-500'}`}>
              {tx('لوحة أداء المناديب', 'Driver performance dashboard')}
            </button>
            <button type="button" onClick={() => setViewMode('3pl')}
              className={`rounded-lg px-3 py-2 text-xs font-bold ${viewMode === '3pl' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-500'}`}>
              {tx('رفع وإدارة تقارير 3PL', 'Import and manage 3PL reports')}
            </button>
          </div>
          <p className="mt-2 text-xs font-bold text-emerald-800">
            {tx(`${records.filter((record) => record.source === '3pl').length} سجل 3PL موحد مرتبط بقاعدة المناديب`, `${records.filter((record) => record.source === '3pl').length} unified 3PL records linked to drivers`)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass} onClick={() => { setLoading(true); void refresh(); }} disabled={busy}>
            <RefreshCw className="h-4 w-4" />{tx('تحديث', 'Refresh')}
          </button>
          {canDelete && <button type="button" className="inline-flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800 hover:bg-rose-100 disabled:opacity-50"
            disabled={!ready || busy} onClick={() => { setActionError(''); setOldCleanupOpen(true); }}>
            <Trash2 className="h-4 w-4" />{tx('إدارة حذف السجلات', 'Manage record deletion')}
          </button>}
          {viewMode === 'manual' && <button type="button" className={buttonClass} disabled={!ready || busy} onClick={() => { setActionError(''); setConfigOpen(true); }}>
            <Settings2 className="h-4 w-4" />{canConfigure ? tx('معايير التقييم', 'Scoring settings') : tx('عرض معايير التقييم', 'View scoring settings')}
          </button>}
        </div>
      </div>
      {viewMode === 'manual' && <>
      <details className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs text-slate-600">
        <summary className="cursor-pointer font-bold text-slate-700">{tx('المصدر الرسمي للوحة الأداء', 'Official performance source')}</summary>
        <p className="mt-2">{tx('تعتمد اللوحة على تقارير أداء المناديب والجودة والمسافات من 3PL بعد ربط Rider Id بسجل المندوب. عند وجود تقارير متداخلة تُستخدم الفئة الأوسع دون تكرار أو تقسيم تقديري.',
          'The dashboard uses rider performance, quality and distance 3PL reports after linking Rider Id to the driver. Overlapping reports use the widest complete range without duplication or estimates.')}</p>
        <p className="mt-1">{tx('تُحسب النتائج من السجلات الكاملة المطابقة للفلاتر، ومتوسط النسب تقديري ومرجّح بأيام الفترات. يتقدم الأقل مخالفات لكل يوم عند تعادل التقييم.',
          'Results use complete records matching the filters; rate averages are estimates weighted by period days. Score ties favor fewer violations per recorded day.')}</p>
      </details>
      {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-bold text-emerald-800">{notice}</p>}
      {actionError && !entryOpen && !configOpen && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm font-bold text-rose-800">{actionError}</p>}
      {loading && <p className="rounded-xl bg-white p-5 text-sm text-slate-600">{tx('جارٍ تحميل بيانات الأداء...', 'Loading performance data...')}</p>}
      {!loading && loadError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm font-bold text-rose-800">
        {tx('تعذر تحميل البيانات؛ لا يمكن الاعتماد على التقرير حتى ينجح التحديث.', 'Data could not be loaded; refresh successfully before using the report.')} {loadError}
      </p>}
      {!loading && dataWarnings.length > 0 && <details open className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
        <summary className="cursor-pointer font-bold">{tx(`تم استبعاد ${dataWarnings.length} سجل غير صالح؛ عرض اللوحة مستمر`, `${dataWarnings.length} invalid records were excluded; the dashboard remains available`)}</summary>
        <ul className="mt-2 list-disc space-y-1 ps-5 text-xs">
          {dataWarnings.map((warning, index) => <li key={`${warning}-${index}`} className="break-words">{warning}</li>)}
        </ul>
      </details>}
      {!loading && !loadError && <>
        <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4">
          <div><label htmlFor="performance-report-start" className="mb-1 block text-xs font-bold text-slate-600">{tx('فترة التقرير من', 'Report from')}</label>
            <input id="performance-report-start" type="date" value={periodStart} onChange={(event) => setPeriodStart(event.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" /></div>
          <div><label htmlFor="performance-report-end" className="mb-1 block text-xs font-bold text-slate-600">{tx('إلى', 'To')}</label>
            <input id="performance-report-end" type="date" value={periodEnd} onChange={(event) => setPeriodEnd(event.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" /></div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => {
              const today = new Date().toISOString().slice(0, 10);
              setPeriodStart(today);
              setPeriodEnd(today);
            }} className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">
              {tx('اليوم', 'Today')}
            </button>
            <button type="button" onClick={() => {
              const month = new Date().toISOString().slice(0, 7);
              setPeriodStart(`${month}-01`);
              setPeriodEnd(`${month}-${String(new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate()).padStart(2, '0')}`);
            }} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700">
              {tx('الشهر الحالي', 'Current month')}
            </button>
          </div>
          <div className="min-w-0 max-w-full"><label htmlFor="performance-platform-filter" className="mb-1 block text-xs font-bold text-slate-600">{tx('المنصة', 'Platform')}</label>
            <select id="performance-platform-filter" value={platformFilter} onChange={(event) => {
              setPlatformFilter(event.target.value);
              setContractFilter('all');
              setSelectedIds(new Set());
            }} className="max-w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
              <option value="all">{tx('كل المنصات', 'All platforms')}</option>
              <option value="unassigned">{tx('غير محددة', 'Unassigned')}</option>
              {platformOptions.map(([id, name]) => <option value={`platform:${id}`} key={id}>{name}</option>)}
            </select></div>
          <div className="min-w-0 max-w-full"><label htmlFor="performance-contract-filter" className="mb-1 block text-xs font-bold text-slate-600">{tx('العقد', 'Contract')}</label>
            <select id="performance-contract-filter" value={contractFilter} onChange={(event) => {
              setContractFilter(event.target.value);
              setSelectedIds(new Set());
            }} className="max-w-full rounded-lg border border-slate-300 px-3 py-2 text-sm">
              <option value="all">{tx('كل العقود', 'All contracts')}</option>
              <option value="unassigned">{tx('بدون عقد محدد', 'No specific contract')}</option>
              {contractOptions.map(([id, name]) => <option value={`contract:${id}`} key={id}>{name}</option>)}
            </select></div>
          <div className="min-w-[220px] flex-1"><label htmlFor="performance-search" className="mb-1 block text-xs font-bold text-slate-600">{tx('بحث عن مندوب', 'Find a driver')}</label>
            <input id="performance-search" value={search} onChange={(event) => { setSearch(event.target.value); setFocusedDriverId(''); }} placeholder={tx('الاسم أو الهوية أو المعرف', 'Name, identity or ID')} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" /></div>
          <div><label htmlFor="performance-print-language" className="mb-1 block text-xs font-bold text-slate-600">{tx('لغة التقرير للطباعة والأرشفة', 'Report language for print and archive')}</label>
            <select id="performance-print-language" value={printLanguage} onChange={(event) => setPrintLanguage(event.target.value as PrintLanguage)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">
              <option value="ar">العربية</option><option value="en">English</option>
            </select></div>
          <button type="button" className={primaryButtonClass} disabled={!ready || !selected.length || selectedHasBoundary || busy}
            onClick={() => print(selected)} title={selectedHasBoundary ? tx('وسّع الفترة لتشمل السجلات المتقاطعة كاملة.', 'Expand the period to include boundary records.') : ''}>
            <Printer className="h-4 w-4" />{tx('طباعة المحددين', 'Print selected')} ({selected.length})
          </button>
          {canWrite && <button type="button" className={buttonClass} disabled={!ready || !selected.length || selectedHasBoundary || busy}
            onClick={() => { void openArchive(selected); }} title={selectedHasBoundary ? tx('وسّع الفترة لتشمل السجلات المتقاطعة كاملة.', 'Expand the period to include boundary records.') : ''}>
            <Archive className="h-4 w-4" />{tx('أرشفة تقرير المحددين', 'Archive selected report')} ({selected.length})
          </button>}
        </div>
        {unlinkedThreePl > 0 && <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <span>{tx(`${unlinkedThreePl} سجل من تقارير 3PL غير مرتبط بمندوب، لذلك لا تظهر بياناته في اللوحة. أضف Rider Id للمندوب أو اربطه عند رفع التقرير.`,
            `${unlinkedThreePl} 3PL report rows are not linked to a driver, so they are missing from the dashboard. Add the driver's Rider Id or link it when uploading.`)}</span>
          <button type="button" className={buttonClass} onClick={() => setViewMode('3pl')}>{tx('فتح تقارير 3PL', 'Open 3PL reports')}</button>
        </div>}
        {!report.error && !periodHasRecords && latestThreePl && <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">
          <span>{tx('لا توجد بيانات أداء في الفترة المختارة. آخر فترة متاحة من تقارير 3PL:', 'No performance data in the selected period. Latest available 3PL period:')} <span dir="ltr" className="font-mono font-bold">{latestThreePl.periodStart} — {latestThreePl.periodEnd}</span></span>
          <button type="button" className={primaryButtonClass} onClick={() => { setPeriodStart(latestThreePl.periodStart); setPeriodEnd(latestThreePl.periodEnd); }}>{tx('عرض هذه الفترة', 'Show this period')}</button>
        </div>}
        {report.error ? <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm font-bold text-rose-800">{report.error}</p> : <>
          {!config && report.summaries.some((summary) => summary.records.some((record) => record.source !== '3pl')) && <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-bold text-amber-900">
            {tx('لن يظهر التقييم أو ترتيب الأولوية حتى يحدد المدير الأوزان والمستهدفات.', 'Scores and priorities remain unavailable until a manager configures weights and targets.')}
          </div>}
          {config && report.summaries.some((summary) => summary.records.some((record) => record.source !== '3pl')) &&
            PERFORMANCE_RATE_METRICS.some((metric) => config.weights[metric] === 0) &&
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-bold text-amber-900">
              {tx('نسبة التوصيل أو استلام الطلب ذات الوزن الصفري لا تدخل في التقييم. عدّل المعايير لإعطائهما أوزاناً مناسبة.',
                'Delivery or acceptance rates with zero weight do not affect scoring. Update the settings to assign suitable weights.')}
            </div>}
          {incompleteRates.length > 0 && <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            {tx(`تعذر تقييم ${incompleteRates.length} مندوب لعدم تسجيل نسبة محتسبة في كل فترة. أدخل النسب الناقصة في السجلات المعنية.`,
              `${incompleteRates.length} drivers cannot be scored because a weighted rate is missing from one or more periods. Complete the affected records.`)}
          </div>}
          {affected.length > 0 && <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            {tx(`يوجد ${affected.length} مندوب له سجل يتقاطع جزئياً مع فترة التقرير. لم تُقسّم السجلات أو تُحسب في التقييم؛ وسّع الفترة لتشملها كاملة قبل طباعة هؤلاء المناديب.`,
              `${affected.length} drivers have records crossing the report boundary. Those records are not prorated or scored; expand the period before printing those drivers.`)}
          </div>}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            {cards.map(({ label, value, icon: Icon }) => <div key={label} className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between gap-2 text-xs font-bold text-slate-500"><span>{label}</span><Icon className="h-4 w-4 text-emerald-600" /></div>
              <div className="mt-2 text-xl font-extrabold text-slate-900">{value}</div>
            </div>)}
          </div>
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 p-4">
              <h3 className="font-bold text-slate-900">{tx('مؤشرات المناديب وأولوية الإسناد', 'Driver indicators and assignment priority')}</h3>
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <button type="button" className="font-bold text-emerald-700" onClick={toggleVisible}>{allVisibleSelected ? tx('إلغاء تحديد الظاهر', 'Deselect visible') : tx('تحديد الظاهر', 'Select visible')}</button>
                {selected.length > 0 && <button type="button" className="font-bold text-slate-600" onClick={() => setSelectedIds(new Set())}>{tx('إلغاء كل التحديد', 'Clear all')}</button>}
              </div>
            </div>
            <ThreePlDriverCards summaries={filtered} selectedIds={selectedIds} selectedDays={selectedDays}
              busy={busy} tx={tx} format={format} formatRate={formatRate} missingWeightedRates={missingWeightedRates}
              onToggle={(driverId, checked) => setSelectedIds((previous) => {
                const next = new Set(previous);
                if (checked) next.add(driverId); else next.delete(driverId);
                return next;
              })} onPrint={(summary) => print([summary])} />
            {!filtered.length && <p className="p-5 text-sm text-slate-500">{tx('لا يوجد مندوبون مطابقون للبحث.', 'No drivers match the search.')}</p>}
          </div>
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4">
              <h3 className="font-bold text-slate-900">{tx('سجلات الأداء المحفوظة', 'Saved performance records')} ({matchingRecords.length})</h3>
              {canDelete && <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={buttonClass} disabled={!selectableVisibleRecords.length || busy} onClick={() => {
                  setSelectedRecordIds((previous) => {
                    const next = new Set(previous);
                    selectableVisibleRecords.forEach((record) => { if (allVisibleRecordsSelected) next.delete(record.id); else next.add(record.id); });
                    return next;
                  });
                }}>{allVisibleRecordsSelected ? tx('إلغاء تحديد السجلات المعروضة', 'Deselect displayed records') : tx('تحديد السجلات المعروضة', 'Select displayed records')}</button>
                {selectedRecords.length > 0 && <button type="button" className={buttonClass} disabled={busy}
                  onClick={() => setSelectedRecordIds(new Set())}>{tx('إلغاء تحديد السجلات', 'Clear selected records')}</button>}
                <button type="button" className="inline-flex items-center gap-2 rounded-xl bg-rose-700 px-3 py-2 text-xs font-bold text-white hover:bg-rose-800 disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={!selectedRecords.length || busy} onClick={() => { setActionError(''); setBulkDeleteTargets(selectedRecords); }}>
                  <Trash2 className="h-4 w-4" />{tx('نقل السجلات المحددة للمحذوفات', 'Move selected records to trash')} ({selectedRecords.length})
                </button>
              </div>}
            </div>
            <div role="region" aria-label={tx('بطاقات سجلات الأداء المحفوظة', 'Saved performance record cards')}
              className="grid min-w-0 items-start gap-3 bg-slate-50/60 p-3 sm:p-4 xl:grid-cols-2">
              {visibleRecords.map((record) => <article key={record.id} data-performance-record-id={record.id}
                className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex min-w-0 items-start gap-3">
                  {canDelete && record.source !== '3pl' && <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-emerald-700"
                    disabled={busy} checked={selectedRecordIds.has(record.id)}
                    aria-label={tx(`تحديد سجل ${record.driverName} ${record.periodStart} إلى ${record.periodEnd}`,
                      `Select record ${record.driverName} ${record.periodStart} to ${record.periodEnd}`)}
                    onChange={(event) => {
                      const checked = event.currentTarget.checked;
                      setSelectedRecordIds((previous) => {
                        const next = new Set(previous);
                        if (checked) next.add(record.id); else next.delete(record.id);
                        return next;
                      });
                    }} />}
                  <div className="min-w-0">
                    <h4 className="break-words font-bold text-slate-900">{record.driverName}</h4>
                    <p className="mt-1 break-words text-xs text-slate-500">
                      <span dir="ltr">{record.periodStart}</span> <span aria-hidden="true">–</span> <span dir="ltr">{record.periodEnd}</span>
                    </p>
                  </div>
                </div>
                <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <PerformanceMetric label={tx('المنصة', 'Platform')} value={performancePlatformName(record, platforms, tx('غير محددة', 'Unassigned'))} />
                  <PerformanceMetric label={tx('العقد', 'Contract')} value={performanceContractName(record, contracts, tx('بدون عقد محدد', 'No specific contract'))} />
                  <PerformanceMetric label={tx('الطلبات', 'Orders')} value={format(record.orders, 0)} />
                  <PerformanceMetric label={tx('التوصيل', 'Delivery')} value={formatRate(record.deliveryRate)} />
                  <PerformanceMetric label={tx('الاستلام', 'Acceptance')} value={formatRate(record.acceptanceRate)} />
                  <PerformanceMetric label={tx('المصدر', 'Source')} value={record.source === '3pl' ? '3PL' : record.source === 'csv' ? 'CSV' : tx('يدوي', 'Manual')} />
                  <PerformanceMetric label={tx('آخر تعديل', 'Last updated')} value={record.updatedByName} />
                </dl>
                {(record.notes || record.improvementInstructions) && <div className="mt-3 space-y-2 text-sm">
                  {record.notes && <details><summary className="cursor-pointer font-bold text-emerald-700">{tx('ملاحظات', 'Notes')}</summary>
                    <p className="mt-1 whitespace-pre-wrap break-words text-slate-600">{record.notes}</p></details>}
                  {record.improvementInstructions && <details><summary className="cursor-pointer font-bold text-emerald-700">{tx('تعليمات التحسين', 'Improvement instructions')}</summary>
                    <p className="mt-1 whitespace-pre-wrap break-words text-slate-600">{record.improvementInstructions}</p></details>}
                </div>}
                {record.source !== '3pl' && (canWrite || canDelete) && <div className="mt-4 flex flex-wrap gap-3 border-t border-slate-100 pt-3 text-sm">
                  {canWrite && <button type="button" disabled={busy} onClick={() => openEntry(record)} className="font-bold text-emerald-700 disabled:opacity-50">{tx('تعديل', 'Edit')}</button>}
                  {canDelete && <button type="button" disabled={busy} onClick={() => { setActionError(''); setDeleteTarget(record); }} className="inline-flex items-center gap-1 font-bold text-rose-700 disabled:opacity-50"><Trash2 className="h-4 w-4" />{tx('نقل للمحذوفات', 'Move to trash')}</button>}
                </div>}
              </article>)}
            </div>
            {!matchingRecords.length && <p className="p-4 text-sm text-slate-500">{tx('لا توجد سجلات في الفترة المحددة.', 'No records in the selected period.')}</p>}
            {matchingRecords.length > recordLimit && <button type="button" onClick={() => setRecordLimit((current) => current + 25)}
              className="m-4 text-sm font-bold text-emerald-700">{tx('عرض المزيد', 'Show more')}</button>}
          </div>
        </>}
      </>}
      </>}
      {viewMode === '3pl' && <ThreePlPerformancePanel periodStart={periodStart} periodEnd={periodEnd} />}
      <PerformanceEntryModal isOpen={entryOpen} editing={editing} drivers={drivers} platforms={platforms} contracts={contracts}
        records={records} initialStart={periodStart} initialEnd={periodEnd}
        initialPlatformId={platformFilter.startsWith('platform:') ? platformFilter.slice('platform:'.length) : ''}
        initialContractId={contractFilter.startsWith('contract:') && platformFilter.startsWith('platform:') ? contractFilter.slice('contract:'.length) : ''}
        busy={busy} ready={ready} error={actionError} onClose={() => { if (!busy) setEntryOpen(false); }}
        onSave={(input, existing) => { void saveEntry(input, existing); }} onDelete={(record) => { setActionError(''); setDeleteTarget(record); }} />
      <PerformanceConfigModal isOpen={configOpen} config={config} canEdit={canConfigure} busy={busy} ready={ready} error={actionError}
        onClose={() => { if (!busy) setConfigOpen(false); }} onSave={(next, revision) => { void updateConfig(next, revision); }} />
      <Modal isOpen={!!archiveDraft} onClose={() => { if (!busy) setArchiveDraft(null); }}
        title={tx('حفظ تقرير الأداء في الأرشيف', 'Save performance report to archive')} maxWidth="lg">
        {archiveDraft && <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void saveArchive(); }}>
          <p className="text-sm text-slate-600">{tx(
            'تُحفظ نسخة ثابتة من التقرير والمرشحات ولغة الطباعة والمعايير الحالية، ويمكن عرضها وطباعتها من قسم تقارير الأداء في الأرشيف.',
            'A fixed copy of the report, filters, print language and current scoring settings is saved for viewing and printing from the performance reports archive.',
          )}</p>
          <div><label htmlFor="performance-archive-title" className="mb-1 block text-xs font-bold text-slate-700">{tx('عنوان التقرير', 'Report title')}</label>
            <input id="performance-archive-title" maxLength={240} value={archiveDraft.title}
              onChange={(event) => setArchiveDraft({ ...archiveDraft, title: event.target.value })}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" required /></div>
          <p className="text-xs text-slate-500">{archiveDraft.platformName} • {archiveDraft.contractNumber} • {archiveDraft.driverCount} {tx('مندوب', 'drivers')}</p>
          {archiveError && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm font-bold text-rose-800">{archiveError}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className={buttonClass} disabled={busy} onClick={() => setArchiveDraft(null)}>{tx('إلغاء', 'Cancel')}</button>
            <button type="submit" className={primaryButtonClass} disabled={busy}>{busy ? tx('جارٍ الحفظ...', 'Saving...') : tx('حفظ في الأرشيف', 'Save to archive')}</button>
          </div>
        </form>}
      </Modal>
      <Modal isOpen={oldCleanupOpen} onClose={() => { if (!busy) setOldCleanupOpen(false); }}
        title={tx('إدارة حذف سجلات الأداء', 'Manage performance record deletion')} maxWidth="lg">
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            {tx('حدّد نطاقًا دقيقًا للمعاينة والحذف، ثم راجع العدد قبل نقل السجلات إلى سلة المحذوفات.',
              'Select a precise scope for preview and deletion, then review the count before moving records to the recycle bin.')}
          </p>
          <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-3">
            <label className="text-xs font-bold text-slate-700">{tx('طريقة النطاق', 'Scope')}
              <select value={cleanupMode} onChange={(event) => setCleanupMode(event.target.value as 'month' | 'range' | 'all')}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
                <option value="month">{tx('شهر محدد', 'Specific month')}</option>
                <option value="range">{tx('فترة مخصصة', 'Custom range')}</option>
                <option value="all">{tx('كل السجلات المحفوظة', 'All saved records')}</option>
              </select>
            </label>
            {cleanupMode === 'month' && <label className="text-xs font-bold text-slate-700">{tx('الشهر', 'Month')}
              <input type="month" value={cleanupMonth} onChange={(event) => setCleanupMonth(event.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" />
            </label>}
            {cleanupMode === 'range' && <><label className="text-xs font-bold text-slate-700">{tx('من تاريخ', 'From date')}
              <input type="date" value={cleanupStart} onChange={(event) => setCleanupStart(event.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" />
            </label><label className="text-xs font-bold text-slate-700">{tx('إلى تاريخ', 'To date')}
              <input type="date" value={cleanupEnd} onChange={(event) => setCleanupEnd(event.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" />
            </label></>}
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
            <p className="font-bold">{tx(`معاينة: ${oldCleanupRecords.length} سجل قابل للنقل`, `Preview: ${oldCleanupRecords.length} records can be moved`)}</p>
            {!!oldCleanupRecords.length && <p className="mt-1 text-xs">{tx(`التقسيم: ${oldCleanupManualCount} يدوي، ${oldCleanupCsvCount} مستورد`, `Breakdown: ${oldCleanupManualCount} manual, ${oldCleanupCsvCount} imported`)}</p>}
            {!oldCleanupRecords.length && <p className="mt-1 text-xs">{tx('لا توجد سجلات يدوية أو مستوردة داخل النطاق المحدد. سجلات 3PL تُحذف من تبويب 3PL عبر تحديد السجلات.',
              'There are no manual or imported records in the selected scope. 3PL records are deleted from the 3PL tab by selecting rows.')}</p>}
            <p className="mt-1 text-xs">{tx('تشمل المعاينة السجلات اليدوية والمستوردة فقط، ولا تشمل سجلات 3PL المشتقة أو التقارير المؤرشفة الثابتة.',
              'Preview includes manual and imported records only. Derived 3PL records and fixed archived reports are excluded.')}</p>
          </div>
          {actionError && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm font-bold text-rose-800">{actionError}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className={buttonClass} disabled={busy} onClick={() => setOldCleanupOpen(false)}>{tx('إلغاء', 'Cancel')}</button>
            <button type="button" className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-700 px-3 py-2 text-xs font-bold text-white hover:bg-rose-800 disabled:opacity-50"
              disabled={!ready || busy || !oldCleanupRecords.length} onClick={() => { void deleteOldCleanupRecords(); }}>
              <Trash2 className="h-4 w-4" />{busy ? tx('جارٍ النقل...', 'Moving...') : tx(`نقل ${oldCleanupRecords.length} سجل للمحذوفات`, `Move ${oldCleanupRecords.length} records to trash`)}
            </button>
          </div>
        </div>
      </Modal>
      <ConfirmDialog isOpen={!!deleteTarget} loading={busy} onClose={() => { if (!busy) setDeleteTarget(null); }}
        onConfirm={() => { void deleteRecord(); }} title={tx('حذف سجل الأداء', 'Delete performance record')}
        message={deleteTarget ? tx(`سينتقل سجل ${deleteTarget.driverName} للفترة ${deleteTarget.periodStart} إلى ${deleteTarget.periodEnd} إلى سلة المحذوفات ويمكن لمدير النظام استعادته. ستتغير مؤشرات اللوحة، لكن التقارير المؤرشفة لن تتغير.`,
          `The record for ${deleteTarget.driverName} from ${deleteTarget.periodStart} to ${deleteTarget.periodEnd} will move to the recycle bin for admin recovery. Dashboard indicators will change; archived reports will not.`) : ''}
        confirmLabel={tx('نقل للمحذوفات', 'Move to trash')} variant="danger" />
      <ConfirmDialog isOpen={!!bulkDeleteTargets} loading={busy} onClose={() => { if (!busy) setBulkDeleteTargets(null); }}
        onConfirm={() => { void deleteSelectedRecords(); }} title={tx('نقل سجلات الأداء المحددة', 'Move selected performance records')}
        message={tx(`سيُنقل ${bulkDeleteTargets?.length || 0} سجل إلى سلة المحذوفات، ويمكن لمدير النظام استعادتها. تُعالج السجلات كلٌ على حدة؛ قد يُنقل بعضها فقط عند حدوث تعارض. ستتغير مؤشرات اللوحة ولن تتغير التقارير المؤرشفة.`,
          `${bulkDeleteTargets?.length || 0} records will be moved to the recycle bin for admin recovery. Records are processed individually, so conflicts can result in a partial move. Dashboard indicators will change; archived reports will not.`)}
        confirmLabel={tx('تأكيد نقل السجلات', 'Confirm moving records')} variant="danger" />
    </div>
  );
};
