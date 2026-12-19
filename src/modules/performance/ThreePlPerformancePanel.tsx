import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Link2, Trash2, Upload } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { logAuditAction } from '../../services/auditService';
import { createDocument, deleteDocument, fetchCollectionStrict, updateDocument } from '../../services/dataService';
import type { Driver, FuelRecord } from '../../types';
import { fuelRecordsForDriverPeriod } from '../fuel/fuelReport';
import {
  THREE_PL_OFFICIAL_TEMPLATES,
  detectThreePlReportTypeFromInput,
  inferThreePlPeriodFromInput,
  normalizeIdentifier,
  resolveThreePlDriver,
  parseRiderPerformanceCsv,
  parseDeliveryQualityCsv,
  parseRiderDistanceCsv,
  type DeliveryQuality3plRow,
  type RiderPerformance3plRow,
  type RiderDistance3plRow,
  type ThreePlReportType,
  type ThreePlPeriodType,
} from '../../utils/driverPerformance3plCsv';

interface Props {
  periodStart?: string;
  periodEnd?: string;
}

type RiderStored = RiderPerformance3plRow & {
  id: string;
  importId?: string | null;
  createdById?: string;
  createdAt?: string;
  updatedAt?: string;
};
type QualityStored = DeliveryQuality3plRow & {
  id: string;
  importId?: string | null;
  createdById?: string;
  createdAt?: string;
  updatedAt?: string;
};
type DistanceStored = RiderDistance3plRow & {
  id: string;
  importId?: string | null;
  createdById?: string;
  createdAt?: string;
  updatedAt?: string;
};

type PreviewRow = RiderPerformance3plRow | DeliveryQuality3plRow | RiderDistance3plRow;

const COLLECTIONS: Record<ThreePlReportType, string> = {
  rider: 'rider_performance_reports_3pl',
  quality: 'delivery_quality_reports_3pl',
  distance: 'rider_distance_reports_3pl',
};

export const ThreePlPerformancePanel: React.FC<Props> = ({ periodStart = '', periodEnd = '' }) => {
  const { currentUser, canAccess } = useAuth();
  const { tx } = useLanguage();
  const [tab, setTab] = useState<'overview' | 'rider' | 'quality' | 'distance'>('overview');
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [riderRecords, setRiderRecords] = useState<RiderStored[]>([]);
  const [qualityRecords, setQualityRecords] = useState<QualityStored[]>([]);
  const [distanceRecords, setDistanceRecords] = useState<DistanceStored[]>([]);
  const [fuelRecords, setFuelRecords] = useState<FuelRecord[]>([]);
  const [fuelError, setFuelError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState<PreviewRow[]>([]);
  const [previewHeaders, setPreviewHeaders] = useState<string[]>([]);
  const [previewErrors, setPreviewErrors] = useState<string[]>([]);
  const [previewEncoding, setPreviewEncoding] = useState('');
  const [previewDelimiter, setPreviewDelimiter] = useState('');
  const [previewUnmatched, setPreviewUnmatched] = useState<string[]>([]);
  const [periodType, setPeriodType] = useState<ThreePlPeriodType>('monthly');
  const [rangeStart, setRangeStart] = useState(periodStart);
  const [rangeEnd, setRangeEnd] = useState(periodEnd);
  const [recordDate, setRecordDate] = useState(periodStart || new Date().toISOString().slice(0, 10));
  const [filterText, setFilterText] = useState('');
  const [cityFilter, setCityFilter] = useState('all');
  const [contractFilter, setContractFilter] = useState('all');
  const [driverFilter, setDriverFilter] = useState('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [linkSelections, setLinkSelections] = useState<Record<string, string>>({});
  const [stoppedRiderIds, setStoppedRiderIds] = useState<Set<string>>(new Set());
  const [periodSource, setPeriodSource] = useState<'content' | 'filename' | 'manual' | 'fallback' | ''>('');
  const [periodConfirmed, setPeriodConfirmed] = useState(false);
  const [manualEdits, setManualEdits] = useState(0);
  const uploadedFile = useRef<File | null>(null);
  const readSequence = useRef(0);

  const canRead = canAccess(['admin', 'executive', 'general_manager', 'operations_manager', 'supervisor', 'stakeholder']);
  const canWrite = canAccess(['general_manager', 'operations_manager', 'supervisor']);
  const canDelete = canAccess(['admin', 'general_manager', 'operations_manager', 'supervisor']);

  const refresh = async () => {
    const [driverRows, riderRows, qualityRows, distanceRows, fuelRows] = await Promise.all([
      fetchCollectionStrict<Driver>('drivers', { rawValues: true }),
      fetchCollectionStrict<RiderStored>(COLLECTIONS.rider, { rawValues: true }),
      fetchCollectionStrict<QualityStored>(COLLECTIONS.quality, { rawValues: true }),
      fetchCollectionStrict<DistanceStored>(COLLECTIONS.distance, { rawValues: true }),
      fetchCollectionStrict<FuelRecord>('fuel_records', { rawValues: true }).then(
        (rows) => ({ rows, error: '' }),
        (reason: unknown) => ({ rows: [] as FuelRecord[], error: reason instanceof Error ? reason.message : tx('تعذر تحميل بيانات الوقود.', 'Could not load fuel data.') }),
      ),
    ]);
    setDrivers(driverRows);
    const resolve = <T extends PreviewRow>(row: T): T => resolveThreePlDriver(row, driverRows);
    setRiderRecords(riderRows.map(resolve));
    setQualityRecords(qualityRows.map(resolve));
    setDistanceRecords(distanceRows.map(resolve));
    setFuelRecords(fuelRows.rows);
    setFuelError(fuelRows.error);
  };

  useEffect(() => {
    if (!canRead) {
      setLoading(false);
      return;
    }
    void refresh().catch((reason) => {
      setError(reason instanceof Error ? reason.message : tx('تعذر تحميل بيانات 3PL.', 'Could not load 3PL data.'));
    }).finally(() => setLoading(false));
  }, [canRead]);

  useEffect(() => {
    setRangeStart(periodStart);
    setRangeEnd(periodEnd);
    setRecordDate(periodStart || new Date().toISOString().slice(0, 10));
  }, [periodStart, periodEnd]);

  const downloadCsv = (csv: string, fileName: string) => {
    const blob = new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const clearPreview = () => {
    setPreview([]);
    setPreviewHeaders([]);
    setPreviewErrors([]);
    setPreviewEncoding('');
    setPreviewDelimiter('');
    setPreviewUnmatched([]);
    setLinkSelections({});
    setStoppedRiderIds(new Set());
  };

  const parseUpload = async (file: File, mode: 'auto' | 'manual') => {
    const sequence = ++readSequence.current;
    setError('');
    setNotice('');
    clearPreview();
    if (file.size > 10 * 1024 * 1024) {
      setPreviewErrors([tx('حجم الملف يتجاوز 10 ميجابايت.', 'The file exceeds 10 MB.')]);
      return;
    }
    try {
      const detected = await detectThreePlReportTypeFromInput(file);
      if (sequence !== readSequence.current) return;
      if (detected) setTab(detected);
      const effectiveTab = detected || (tab === 'overview' ? 'rider' : tab);
      const inferred = mode === 'auto' && effectiveTab !== 'distance' ? await inferThreePlPeriodFromInput(file) : null;
      if (sequence !== readSequence.current) return;
      const manualPeriod = {
        periodType,
        periodStart: periodType === 'daily' ? recordDate : rangeStart,
        periodEnd: periodType === 'daily' ? recordDate : rangeEnd,
        forcePeriod: mode === 'manual',
      };
      const periodOptions = effectiveTab === 'distance' ? {}
        : inferred ? { periodType: inferred.periodType, periodStart: inferred.periodStart, periodEnd: inferred.periodEnd }
          : manualPeriod;
      const result = effectiveTab === 'quality'
        ? await parseDeliveryQualityCsv(file, periodOptions, drivers)
        : effectiveTab === 'distance'
          ? await parseRiderDistanceCsv(file, periodOptions, drivers)
          : await parseRiderPerformanceCsv(file, periodOptions, drivers);
      if (sequence !== readSequence.current) return;
      setPreview(result.rows as PreviewRow[]);
      setPreviewHeaders(result.headers);
      setPreviewErrors(result.errors);
      setPreviewEncoding(result.encoding);
      setPreviewDelimiter(result.delimiter);
      setPreviewUnmatched(result.unmatchedRiderIds);
      if (result.periodType) setPeriodType(result.periodType);
      if (result.periodStart) setRangeStart(result.periodStart);
      if (result.periodEnd) setRangeEnd(result.periodEnd);
      if (result.periodType === 'daily' && result.periodStart) setRecordDate(result.periodStart);
      if (mode === 'manual' && effectiveTab !== 'distance') {
        setPeriodSource('manual');
        setPeriodConfirmed(true);
      } else {
        setPeriodSource(effectiveTab === 'distance' ? 'content' : inferred?.source || 'fallback');
        setPeriodConfirmed(false);
      }
    } catch (reason) {
      if (sequence !== readSequence.current) return;
      setPreviewErrors([reason instanceof Error ? reason.message : tx('تعذر قراءة الملف.', 'Could not read the file.')]);
    }
  };

  const loadFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    uploadedFile.current = file;
    setFileName(file.name);
    setPeriodSource('');
    await parseUpload(file, 'auto');
  };

  useEffect(() => {
    if (manualEdits && uploadedFile.current) void parseUpload(uploadedFile.current, 'manual');
  }, [manualEdits]);

  const currentRecords = tab === 'rider' ? riderRecords : tab === 'quality' ? qualityRecords : tab === 'distance' ? distanceRecords : [];
  const filteredRecords = useMemo(() => {
    const term = filterText.trim().toLocaleLowerCase();
    return (currentRecords as unknown as Array<Record<string, unknown> & { id: string }>).filter((record) => {
      if (cityFilter !== 'all' && String(record.cityName || '') !== cityFilter) return false;
      if (contractFilter !== 'all' && String(record.contractName || '') !== contractFilter) return false;
      if (driverFilter !== 'all' && String(record.driverId || '') !== driverFilter) return false;
      if (tab === 'rider' || tab === 'quality') {
        if (periodType === 'daily' && rangeStart) {
          const rowStart = String(record.periodStart || '');
          const rowEnd = String(record.periodEnd || rowStart);
          if (rowEnd < rangeStart || rowStart > rangeStart) return false;
        } else if (periodType === 'monthly' && rangeStart) {
          const rowMonth = String(record.periodStart || '').slice(0, 7);
          if (rowMonth !== rangeStart.slice(0, 7)) return false;
        } else if (periodType === 'weekly' || periodType === 'custom') {
          const rowStart = String(record.periodStart || '');
          const rowEnd = String(record.periodEnd || rowStart);
          if (rangeStart && rowEnd && rowEnd < rangeStart) return false;
          if (rangeEnd && rowStart && rowStart > rangeEnd) return false;
        }
      }
      if (tab === 'distance' && periodType === 'daily' && recordDate) {
        if (String(record.recordDate || '') !== recordDate) return false;
      }
      if (tab === 'distance' && (periodType === 'weekly' || periodType === 'custom')) {
        const rowDate = String(record.recordDate || '');
        if (rangeStart && rowDate && rowDate < rangeStart) return false;
        if (rangeEnd && rowDate && rowDate > rangeEnd) return false;
      }
      if (tab === 'distance' && periodType === 'monthly') {
        const rowDate = String(record.recordDate || '');
        if (rangeStart && rowDate && rowDate < rangeStart) return false;
        if (rangeEnd && rowDate && rowDate > rangeEnd) return false;
      }
      if (!term) return true;
      return `${record.riderId || ''} ${record.driverName || ''} ${record.cityName || ''} ${record.contractName || ''} ${record.recordDate || ''} ${record.periodStart || ''} ${record.periodEnd || ''}`
        .toLocaleLowerCase().includes(term);
    });
  }, [currentRecords, filterText, cityFilter, contractFilter, driverFilter, tab, periodType, rangeStart, rangeEnd, recordDate]);

  const cityOptions = useMemo(() => [...new Set([
    ...riderRecords.map((row) => row.cityName),
    ...qualityRecords.map((row) => row.cityName),
    ...distanceRecords.map((row) => row.cityName),
  ].filter((value): value is string => !!value))].sort(), [riderRecords, qualityRecords, distanceRecords]);
  const contractOptions = useMemo(() => [...new Set([
    ...riderRecords.map((row) => row.contractName),
    ...qualityRecords.map((row) => row.contractName),
    ...distanceRecords.map((row) => row.contractName),
  ].filter((value): value is string => !!value))].sort(), [riderRecords, qualityRecords, distanceRecords]);

  const overviewStats = useMemo(() => {
    const overlaps = (rowStart: string, rowEnd: string) =>
      (!periodStart || !rowEnd || rowEnd >= periodStart) &&
      (!periodEnd || !rowStart || rowStart <= periodEnd);
    const scope = (row: { driverId?: string; cityName?: string; contractName?: string }) =>
      (cityFilter === 'all' || row.cityName === cityFilter) &&
      (contractFilter === 'all' || row.contractName === contractFilter) &&
      (driverFilter === 'all' || row.driverId === driverFilter);
    const riders = riderRecords.filter((row) => overlaps(row.periodStart, row.periodEnd) && scope(row));
    const quality = qualityRecords.filter((row) => overlaps(row.periodStart, row.periodEnd) && scope(row));
    const distance = distanceRecords.filter((row) => overlaps(row.periodStart || row.recordDate, row.periodEnd || row.recordDate) && scope(row));
    const linkedIds = new Set([
      ...riders.map((row) => row.driverId || row.riderId),
      ...quality.map((row) => row.driverId || row.riderId),
      ...distance.map((row) => row.driverId || row.riderId),
    ].filter(Boolean));
    return {
      riders: linkedIds.size,
      riderRows: riders.length,
      qualityRows: quality.length,
      distanceRows: distance.length,
      distanceKm: distance.reduce((sum, row) => sum + (Number(row.totalKm) || 0), 0),
      completedDeliveries: riders.reduce((sum, row) => sum + (Number(row.completedDeliveries) || 0), 0),
      actualHours: riders.reduce((sum, row) => sum + (Number(row.actualWorkingHours) || 0), 0),
      payableKm: distance.reduce((sum, row) => sum + (Number(row.payableKm) || 0), 0),
      attendanceRate: riders.length
        ? riders.reduce((sum, row) => sum + (Number(row.attendanceRate) || 0), 0) / riders.length
        : 0,
      acceptanceRate: riders.length
        ? riders.reduce((sum, row) => sum + (Number(row.acceptanceRate) || 0), 0) / riders.length
        : 0,
      tgaCompliant: riders.filter((row) => /compliant|معتمد|passed|ok/i.test(row.tgaStatus || '')).length,
      qualityScore: quality.length
        ? quality.reduce((sum, row) => sum + (Number(row.finalDeliveryQualityScore) || 0), 0) / quality.length
        : 0,
      qualitySegments: ['A', 'B', 'C', 'D', 'E'].map((segment) => ({
        segment,
        count: quality.filter((row) => row.segment === segment).length,
      })),
    };
  }, [riderRecords, qualityRecords, distanceRecords, periodStart, periodEnd, cityFilter, contractFilter, driverFilter]);

  const savePreview = async () => {
    if (!preview.length || busy) return;
    if (previewErrors.length) {
      setError(tx('صحح أخطاء الملف أو ارفع قالباً رسمياً قبل الحفظ.', 'Fix file errors or upload an official template before saving.'));
      return;
    }
    if (preview.some((row) => !row.driverId && !stoppedRiderIds.has(row.riderId))) {
      setError(tx('اربط جميع المعرفات بالمندوبين أو حدّد المندوبين المتوقفين قبل الحفظ.', 'Link all rider IDs to drivers or mark them as stopped before saving.'));
      return;
    }
    if (preview.some((row) => !row.periodStart || !row.periodEnd || row.periodStart > row.periodEnd)) {
      setError(tx('فترة أحد الصفوف غير صالحة؛ صحح الملف قبل الحفظ.', 'A row has an invalid period; correct the file before saving.'));
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    let saved = 0;
    try {
      const importId = `3pl-${crypto.randomUUID()}`;
      let collection = '';
      let reportType: ThreePlReportType = 'rider';
      if (tab === 'quality') { collection = COLLECTIONS.quality; reportType = 'quality'; }
      else if (tab === 'distance') { collection = COLLECTIONS.distance; reportType = 'distance'; }
      else { collection = COLLECTIONS.rider; reportType = 'rider'; }
      for (const row of preview) {
        const linkedDriverId = row.driverId;
        await createDocument(collection, {
          ...row,
          driverId: linkedDriverId || null,
          matchStatus: stoppedRiderIds.has(row.riderId) ? 'stopped' : (linkedDriverId ? 'linked' : 'unmatched'),
          importId,
          createdById: currentUser?.id || 'system',
        } as object);
        saved++;
      }
      const auditAction = reportType === 'quality'
        ? 'IMPORT_3PL_QUALITY'
        : reportType === 'distance'
          ? 'IMPORT_3PL_DISTANCE'
          : 'IMPORT_3PL_PERFORMANCE';
      await logAuditAction(currentUser, auditAction, collection, importId,
        `${tx('استيراد تقرير 3PL', 'Imported 3PL report')}: ${reportType}, ${preview.length} ${tx('صفاً', 'rows')}`);
      const savedStart = preview.reduce((min, row) => (row.periodStart < min ? row.periodStart : min), preview[0].periodStart);
      const savedEnd = preview.reduce((max, row) => (row.periodEnd > max ? row.periodEnd : max), preview[0].periodEnd);
      setNotice(tx(`تم حفظ ${preview.length} سجلاً من تقرير 3PL وعرض فترتها في لوحة الأداء.`, `Saved ${preview.length} 3PL report rows and moved the dashboard to their period.`));
      clearPreview();
      setFileName('');
      setPeriodSource('');
      uploadedFile.current = null;
      await refresh();
      window.dispatchEvent(new CustomEvent('performance-data-updated', { detail: { periodStart: savedStart, periodEnd: savedEnd } }));
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : tx('تعذر حفظ بيانات 3PL.', 'Could not save 3PL data.');
      setError(saved ? `${message} ${tx(`حُفظ ${saved} صفاً قبل الخطأ؛ راجع السجلات قبل إعادة المحاولة.`, `${saved} rows were saved before the error; review them before retrying.`)}` : message);
    } finally {
      setBusy(false);
    }
  };

  const deleteSelected = async () => {
    if (!selectedIds.size || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const collection = tab === 'rider' ? COLLECTIONS.rider : tab === 'quality' ? COLLECTIONS.quality : COLLECTIONS.distance;
      await Promise.all([...selectedIds].map((id) => deleteDocument(collection, id)));
      await logAuditAction(currentUser, 'BATCH_DELETE_3PL_PERFORMANCE', collection, [...selectedIds].join(','),
        `${tx('حذف دفعة من سجلات 3PL', 'Batch deleted 3PL records')}: ${selectedIds.size}`);
      setSelectedIds(new Set());
      setNotice(tx(`تم حذف ${selectedIds.size} سجلاً.`, `Deleted ${selectedIds.size} rows.`));
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : tx('تعذر حذف السجلات.', 'Could not delete the records.'));
    } finally {
      setBusy(false);
    }
  };

  const linkRider = async (riderId: string) => {
    const driverId = linkSelections[riderId];
    if (!driverId) return;
    const driver = drivers.find((item) => item.id === driverId);
    const identifier = normalizeIdentifier(riderId);
    const conflict = drivers.some((item) => item.id !== driverId &&
      [item.riderId, item.rentedAccountCode, item.iqamaNumber, item.id].some((value) => normalizeIdentifier(value) === identifier));
    if (!driver || conflict || (driver.riderId && normalizeIdentifier(driver.riderId) !== identifier)) {
      setError(tx('تعذر الربط: المعرّف مستخدم أو للمندوب معرّف آخر. راجع بيانات المندوبين أولاً.', 'Cannot link: the ID is in use or the driver has another rider ID. Review driver records first.'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      await updateDocument<Driver>('drivers', driverId, { riderId });
      await logAuditAction(currentUser, 'LINK_3PL_RIDER', 'drivers', driverId,
        `${tx('ربط Rider Id', 'Linked Rider Id')} ${riderId} ${tx('بالكابتن', 'to driver')} ${driverId}`);
      setNotice(tx('تم ربط معرّف الراكب بالمندوب.', 'The rider ID was linked to the driver.'));
      setPreviewUnmatched((current) => current.filter((item) => item !== riderId));
      setPreview((rows) => rows.map((row) => row.riderId === riderId ? { ...row, driverId, driverName: driver.fullName } : row));
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : tx('تعذر ربط المندوب.', 'Could not link the rider.'));
    } finally {
      setBusy(false);
    }
  };

  const unmatched = useMemo(() => {
    const union = new Set<string>(previewUnmatched);
    for (const row of preview) {
      if (!row.driverId && row.riderId) union.add(row.riderId);
    }
    return [...union];
  }, [preview, previewUnmatched]);
  const hasUnresolvedUnmatched = unmatched.some((riderId) => !stoppedRiderIds.has(riderId));
  const fuelSummary = useMemo(() => fuelRecordsForDriverPeriod(fuelRecords, driverFilter, periodStart, periodEnd),
    [fuelRecords, driverFilter, periodStart, periodEnd]);

  if (!canRead) {
    return <p role="alert" className="rounded-xl bg-rose-50 p-4 text-sm font-bold text-rose-800">
      {tx('لا تتوفر لك صلاحية عرض بيانات 3PL.', 'You do not have permission to view 3PL performance data.')}
    </p>;
  }

  const tabs: Array<{ id: 'overview' | 'rider' | 'quality' | 'distance'; label: string }> = [
    { id: 'overview', label: tx('الملخص الموحد', 'Unified Overview') },
    { id: 'rider', label: tx('أداء المناديب', 'Rider Performance') },
    { id: 'quality', label: tx('جودة التوصيل والتصنيف', 'Delivery Quality') },
    { id: 'distance', label: tx('المسافات اليومية', 'Riders Distance') },
  ];

  return (
    <section className="min-w-0 space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-bold text-slate-900">{tx('دعم تقارير منصات 3PL', '3PL performance reports')}</h3>
          <p className="mt-1 text-xs text-slate-500">{tx('أداء المناديب والجودة والمسافات مع المطابقة والمعاينة والتدقيق.', 'Rider, quality and distance reports with matching, preview and audit.')}</p>
        </div>
        {canWrite && <div className="flex flex-wrap gap-2">
          <button type="button" className="inline-flex items-center gap-2 rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700"
            onClick={() => downloadCsv(THREE_PL_OFFICIAL_TEMPLATES[tab === 'quality' ? 'quality' : tab === 'distance' ? 'distance' : 'rider'],
              `durrat-3pl-${tab === 'overview' ? 'rider' : tab}-template.csv`)}>
            <Download className="h-4 w-4" />{tx('تحميل القالب', 'Download template')}
          </button>
        </div>}
      </div>

      <div className="flex flex-wrap gap-2 border-b border-slate-200">
        {tabs.map((item) => <button type="button" key={item.id} onClick={() => {
          if (item.id !== tab) { readSequence.current++; clearPreview(); setFileName(''); }
          setTab(item.id);
        }}
          className={`border-b-2 px-3 py-2 text-sm font-bold ${tab === item.id ? 'border-emerald-700 text-emerald-700' : 'border-transparent text-slate-500'}`}>
          {item.label}
        </button>)}
      </div>

      <div className="grid gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-3">
        <label className="text-xs font-bold text-slate-600">{tx('المدينة', 'City')}
          <select value={cityFilter} onChange={(event) => setCityFilter(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm">
            <option value="all">{tx('كل المدن', 'All cities')}</option>
            {cityOptions.map((city) => <option key={city} value={city}>{city}</option>)}
          </select>
        </label>
        <label className="text-xs font-bold text-slate-600">{tx('العقد', 'Contract')}
          <select value={contractFilter} onChange={(event) => setContractFilter(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm">
            <option value="all">{tx('كل العقود', 'All contracts')}</option>
            {contractOptions.map((contract) => <option key={contract} value={contract}>{contract}</option>)}
          </select>
        </label>
        <label className="text-xs font-bold text-slate-600">{tx('المندوب', 'Driver')}
          <select value={driverFilter} onChange={(event) => setDriverFilter(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm">
            <option value="all">{tx('كل المناديب', 'All drivers')}</option>
            {drivers.map((driver) => <option key={driver.id} value={driver.id}>{driver.fullName}</option>)}
          </select>
        </label>
      </div>

      {loading && <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600">{tx('جارٍ تحميل بيانات 3PL...', 'Loading 3PL data...')}</p>}
      {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm font-bold text-rose-800">{error}</p>}
      {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-bold text-emerald-800">{notice}</p>}

      {!loading && tab === 'overview' && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {([
          [tx('مناديب مرتبطون', 'Linked riders'), overviewStats.riders] as [React.ReactNode, React.ReactNode],
          [tx('التوصيلات المكتملة', 'Completed deliveries'), overviewStats.completedDeliveries.toLocaleString()] as [React.ReactNode, React.ReactNode],
          [tx('ساعات العمل الفعلية', 'Actual hours'), overviewStats.actualHours.toLocaleString()] as [React.ReactNode, React.ReactNode],
          [tx('إجمالي المسافة كم', 'Total distance km'), overviewStats.distanceKm.toLocaleString()] as [React.ReactNode, React.ReactNode],
          [tx('المسافة المستحقّة كم', 'Payable distance km'), overviewStats.payableKm.toLocaleString()] as [React.ReactNode, React.ReactNode],
          [tx('نسبة الحضور', 'Attendance'), overviewStats.attendanceRate ? `${overviewStats.attendanceRate.toFixed(1)}%` : '—'] as [React.ReactNode, React.ReactNode],
          [tx('نسبة القبول', 'Acceptance'), overviewStats.acceptanceRate ? `${overviewStats.acceptanceRate.toFixed(1)}%` : '—'] as [React.ReactNode, React.ReactNode],
          [tx('امتثال TGA', 'TGA compliance'), overviewStats.tgaCompliant] as [React.ReactNode, React.ReactNode],
          [tx('جودة التوصيل', 'Delivery quality'), overviewStats.qualityScore ? `${overviewStats.qualityScore.toFixed(1)}%` : '—'] as [React.ReactNode, React.ReactNode],
          [tx('تصنيف الجودة', 'Quality segment'), overviewStats.qualitySegments.filter((item) => item.count).map((item) => `${item.segment}:${item.count}`).join(' • ') || '—'] as [React.ReactNode, React.ReactNode],
          [tx('صفوف الأداء', 'Rider rows'), overviewStats.riderRows] as [React.ReactNode, React.ReactNode],
          [tx('صفوف الجودة والمسافات', 'Quality & distance rows'), `${overviewStats.qualityRows} / ${overviewStats.distanceRows}`] as [React.ReactNode, React.ReactNode],
        ] as Array<[React.ReactNode, React.ReactNode]>).map(([label, value]) => <div key={String(label)} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
          <div className="text-xs font-bold text-slate-500">{label}</div>
          <div className="mt-1 text-xl font-black text-slate-900">{value}</div>
        </div>)}
      </div>}
      {!loading && tab === 'overview' && driverFilter !== 'all' && <div className="rounded-xl border border-slate-200 p-3 text-sm">
        <h4 className="font-bold">{tx('وقود المندوب خلال فترة اللوحة', 'Driver fuel during dashboard period')}</h4>
        <p className="mt-1 text-xs text-slate-600">{tx('مرتبط بالمندوب فقط، ولا يُنسب لمدينة أو عقد التقرير. يشمل السجلات المعلقة والمعتمدة.', 'Linked by driver only, not attributed to the report city or contract. Includes pending and approved records.')}</p>
        {fuelError ? <p role="alert" className="mt-2 text-rose-700">{fuelError}</p>
          : !periodStart || !periodEnd || periodStart > periodEnd ? <p role="alert" className="mt-2 text-rose-700">{tx('حدد فترة لوحة صحيحة لعرض الوقود.', 'Select a valid dashboard period to view fuel.')}</p>
            : <>
              <p className="mt-2">{tx('السجلات', 'Records')}: {fuelSummary.records.length} • {tx('اللترات', 'Liters')}: {fuelSummary.totalLiters.toLocaleString()} • {tx('التكلفة', 'Cost')}: {fuelSummary.totalCost.toLocaleString()} SAR</p>
              {fuelSummary.boundaryCount > 0 && <p role="status" className="mt-2 text-amber-700">{tx(`استُبعد ${fuelSummary.boundaryCount} سجل وقود تتجاوز فترته حدود التقرير.`, `${fuelSummary.boundaryCount} fuel records crossing the report boundaries were excluded.`)}</p>}
            </>}
      </div>}

      {!loading && tab !== 'overview' && <>
        {canWrite && <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 md:grid-cols-4">
          <label className="text-xs font-bold text-slate-600">{tx('نوع الفترة', 'Period type')}
            <select value={periodType} onChange={(event) => { setPeriodType(event.target.value as ThreePlPeriodType); setManualEdits((count) => count + 1); }} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              <option value="daily">{tx('يومي', 'Daily')}</option>
              <option value="weekly">{tx('أسبوعي', 'Weekly')}</option>
              <option value="monthly">{tx('شهري', 'Monthly')}</option>
              <option value="custom">{tx('فترة مخصصة', 'Custom range')}</option>
            </select>
          </label>
          {periodType === 'daily' && <label className="text-xs font-bold text-slate-600">{tx('التاريخ', 'Date')}
            <input type="date" value={recordDate} onChange={(event) => {
              setRecordDate(event.target.value);
              setRangeStart(event.target.value);
              setRangeEnd(event.target.value);
              setManualEdits((count) => count + 1);
            }} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" />
          </label>}
          {periodType === 'monthly' && <label className="text-xs font-bold text-slate-600">{tx('الشهر', 'Month')}
            <input type="month" value={rangeStart.slice(0, 7)} onChange={(event) => {
              const month = event.target.value;
              if (!month) return;
              const year = Number(month.slice(0, 4));
              const monthNumber = Number(month.slice(5, 7));
              const lastDay = new Date(year, monthNumber, 0).getDate();
              setRangeStart(`${month}-01`);
              setRangeEnd(`${month}-${String(lastDay).padStart(2, '0')}`);
              setManualEdits((count) => count + 1);
            }} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" />
          </label>}
          {(periodType === 'weekly' || periodType === 'custom') && <>
            <label className="text-xs font-bold text-slate-600">{tx('من', 'From')}
              <input type="date" value={rangeStart} onChange={(event) => { setRangeStart(event.target.value); setManualEdits((count) => count + 1); }} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" />
            </label>
            <label className="text-xs font-bold text-slate-600">{tx('إلى', 'To')}
              <input type="date" value={rangeEnd} onChange={(event) => { setRangeEnd(event.target.value); setManualEdits((count) => count + 1); }} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm" />
            </label>
          </>}
          <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 bg-white px-3 py-3 text-sm font-bold text-slate-700 md:col-span-1">
            <Upload className="h-5 w-5 text-emerald-700" />
            {fileName || tx('رفع CSV ذكي / Smart upload', 'Smart CSV upload')}
            <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(event) => { void loadFile(event); }} disabled={busy} />
          </label>
        </div>}

        {previewErrors.length > 0 && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">
          {previewErrors.map((item, index) => <p key={index}>{item}</p>)}
        </div>}
        {preview.length > 0 && periodSource && <div role="status" className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-sm ${periodSource === 'fallback' && !periodConfirmed ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>
          <span>
            {periodSource === 'content' && tx('تم التعرف تلقائياً على فترة التقرير من محتوى الملف', 'Report period detected automatically from the file content')}
            {periodSource === 'filename' && tx('تم التعرف تلقائياً على فترة التقرير من اسم الملف', 'Report period detected automatically from the file name')}
            {periodSource === 'manual' && tx('فترة معدّلة يدوياً', 'Period edited manually')}
            {periodSource === 'fallback' && tx('لم يُعثر على تاريخ في الملف أو اسمه؛ ستُسجّل البيانات على الفترة المحددة أعلاه. عدّلها أو اعتمدها قبل الحفظ', 'No date was found in the file or its name; data will be saved to the period selected above. Edit it or confirm it before saving')}
            {': '}<span dir="ltr" className="font-mono font-bold">{rangeStart} — {rangeEnd}</span>
          </span>
          {periodSource === 'fallback' && !periodConfirmed && <button type="button" onClick={() => setPeriodConfirmed(true)} className="rounded-lg bg-amber-600 px-3 py-1 text-xs font-bold text-white">{tx('اعتماد هذه الفترة', 'Confirm this period')}</button>}
        </div>}
        {preview.length > 0 && <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span>{tx('معاينة', 'Preview')}: {preview.length} • {previewEncoding} • {previewDelimiter === ';' ? 'semicolon' : 'comma'}</span>
            {previewHeaders.length > 0 && <span>{previewHeaders.length} {tx('عموداً', 'columns')}</span>}
          </div>
          {unmatched.length > 0 && <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <p className="font-bold">{tx('معرّفات غير مرتبطة أو مكررة؛ اربطها بالمندوب أو حدّدها كمندوب متوقف.', 'Unlinked or ambiguous rider IDs; link them to a driver or mark them as stopped.')}</p>
            <div className="mt-2 space-y-2">
              {unmatched.map((riderId) => <div key={riderId} className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs">{riderId}</span>
                {stoppedRiderIds.has(riderId) && <span className="rounded-full bg-rose-100 px-2 py-1 text-xs font-bold text-rose-800">
                  {tx('محدد كمندوب متوقف', 'Marked as stopped')}
                </span>}
                <select value={linkSelections[riderId] || ''} onChange={(event) => setLinkSelections((current) => ({ ...current, [riderId]: event.target.value }))} className="rounded-lg border border-amber-300 bg-white px-2 py-1 text-xs">
                  <option value="">{tx('اختر مندوباً', 'Select driver')}</option>
                  {drivers.map((driver) => <option value={driver.id} key={driver.id}>{driver.fullName}</option>)}
                </select>
                <button type="button" disabled={busy || !linkSelections[riderId]} onClick={() => { void linkRider(riderId); }} className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 disabled:opacity-50">
                  <Link2 className="h-3 w-3" />{tx('ربط', 'Link')}
                </button>
                <button type="button" disabled={busy} onClick={() => setStoppedRiderIds((current) => {
                  const next = new Set(current);
                  if (next.has(riderId)) next.delete(riderId);
                  else next.add(riderId);
                  return next;
                })} className="rounded-lg border border-rose-300 px-2 py-1 text-xs font-bold text-rose-700">
                  {stoppedRiderIds.has(riderId) ? tx('إلغاء تحديد المتوقف', 'Unmark stopped') : tx('مندوب متوقف', 'Stopped driver')}
                </button>
              </div>)}
            </div>
          </div>}
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[900px] text-xs">
              <thead className="bg-slate-50"><tr>
                {[tx('Rider Id', 'Rider Id'), tx('المندوب', 'Driver'), tx('المدينة', 'City'), tx('العقد', 'Contract'), tx('الفترة', 'Period'), tx('المؤشر الرئيسي', 'Main metric')]
                  .map((label) => <th key={label} className="p-2 text-start">{label}</th>)}
              </tr></thead>
              <tbody>{preview.slice(0, 50).map((row, index) => {
                const raw = row as unknown as Record<string, unknown>;
                const city = row.cityName || '—';
                const contract = row.contractName || '—';
                const period = row.periodStart && row.periodEnd ? `${row.periodStart} — ${row.periodEnd}` : String(raw.recordDate || '—');
                const metric = (tab === 'rider' ? raw.completedDeliveries
                  : tab === 'quality' ? raw.finalDeliveryQualityScore
                    : raw.totalKm) as React.ReactNode;
                return <tr key={`${row.riderId}-${index}`} className="border-t border-slate-100">
                  <td className="p-2 font-mono">{row.riderId}</td>
                  <td className="p-2">{row.driverId ? row.driverName : tx('غير مرتبط', 'Unlinked')}</td>
                  <td className="p-2">{city}</td><td className="p-2">{contract}</td>
                  <td className="p-2" dir="ltr">{period}</td><td className="p-2">{metric ?? '—'}</td>
                </tr>;
              })}</tbody>
            </table>
          </div>
          {preview.length > 50 && <p className="text-xs text-slate-500">{tx('تُعرض أول 50 صفاً فقط.', 'Only the first 50 rows are shown.')}</p>}
          <div className="flex justify-end">
            <button type="button" disabled={busy || !preview.length || !!previewErrors.length || hasUnresolvedUnmatched || (periodSource === 'fallback' && !periodConfirmed)} onClick={() => { void savePreview(); }} className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
              {busy ? tx('جارٍ الحفظ...', 'Saving...') : tx(`حفظ ${preview.length} صفاً`, `Save ${preview.length} rows`)}
            </button>
          </div>
        </div>}

        <div className="flex flex-wrap items-end justify-between gap-3">
          <label className="min-w-[220px] flex-1 text-xs font-bold text-slate-600">{tx('تصفية السجلات', 'Filter records')}
            <input value={filterText} onChange={(event) => setFilterText(event.target.value)} placeholder={tx('المندوب أو Rider Id أو المدينة أو العقد', 'Driver, Rider Id, city or contract')}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </label>
          {canDelete && <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={!filteredRecords.length || busy} onClick={() => {
              const visibleIds = filteredRecords.slice(0, 100).map((record) => record.id);
              const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));
              setSelectedIds((current) => {
                const next = new Set(current);
                visibleIds.forEach((id) => {
                  if (allVisibleSelected) next.delete(id);
                  else next.add(id);
                });
                return next;
              });
            }} className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 disabled:opacity-50">
              {filteredRecords.slice(0, 100).length > 0 && filteredRecords.slice(0, 100).every((record) => selectedIds.has(record.id))
                ? tx('إلغاء تحديد الكل', 'Deselect all')
                : tx('تحديد الكل', 'Select all')}
            </button>
            <button type="button" disabled={!selectedIds.size || busy} onClick={() => { void deleteSelected(); }}
              className="inline-flex items-center gap-2 rounded-xl bg-rose-700 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">
              <Trash2 className="h-4 w-4" />{tx('حذف المحدد', 'Delete selected')} ({selectedIds.size})
            </button>
          </div>}
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[900px] text-xs">
            <thead className="bg-slate-50 text-slate-700"><tr>
              {canDelete && <th className="p-2"><span className="sr-only">{tx('تحديد', 'Select')}</span></th>}
              {[tx('Rider Id', 'Rider Id'), tx('المندوب', 'Driver'), tx('الفترة', 'Period'), tx('المدينة', 'City'), tx('العقد', 'Contract'), tx('القيمة', 'Value')].map((label) => <th key={label} className="p-2 text-start">{label}</th>)}
            </tr></thead>
            <tbody>{filteredRecords.slice(0, 100).map((record) => {
              const value = tab === 'rider' ? (record.completedDeliveries as number)
                : tab === 'quality' ? `${record.finalDeliveryQualityScore as number ?? '—'}% • ${record.segment as string || '—'}`
                  : (record.totalKm as number);
              const period = record.periodStart && record.periodEnd
                ? `${String(record.periodType || '')} • ${String(record.periodStart)} — ${String(record.periodEnd)}`
                : String(record.recordDate || '—');
              return <tr key={record.id} className="border-t border-slate-100">
                {canDelete && <td className="p-2"><input type="checkbox" checked={selectedIds.has(record.id)} onChange={(event) => setSelectedIds((current) => {
                  const next = new Set(current);
                  if (event.target.checked) next.add(record.id); else next.delete(record.id);
                  return next;
                })} /></td>}
                <td className="p-2 font-mono">{record.riderId as string}</td>
                <td className="p-2 font-bold">{drivers.find((driver) => driver.id === record.driverId)?.fullName || tx('غير مرتبط', 'Unlinked')}</td>
                <td className="p-2" dir="ltr">{period}</td>
                <td className="p-2">{record.cityName as string || '—'}</td>
                <td className="p-2">{record.contractName as string || '—'}</td>
                <td className="p-2">{value ?? '—'}</td>
              </tr>;
            })}</tbody>
          </table>
          {!filteredRecords.length && <p className="p-4 text-sm text-slate-500">{tx('لا توجد سجلات محفوظة مطابقة.', 'No matching saved records.')}</p>}
        </div>
      </>}
    </section>
  );
};
