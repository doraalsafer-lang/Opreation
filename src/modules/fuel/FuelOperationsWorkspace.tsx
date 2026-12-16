import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  Fuel,
  History,
  Layers3,
  Printer,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  UploadCloud,
  WalletCards,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { Modal } from '../../components/common/Modal';
import { StatCard } from '../../components/common/StatCard';
import { Table, type Column } from '../../components/common/Table';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { logAuditAction } from '../../services/auditService';
import {
  OperationalSyncError,
  createDocument,
  deleteDocument,
  fetchCollectionStrict,
  subscribeToCollectionStrict,
} from '../../services/dataService';
import type { Driver, FuelChip, FuelRecord, Vehicle } from '../../types';
import { exportToEnterpriseExcel } from '../../utils/excelExport';
import { exportToOfficialPDF } from '../../utils/exportUtils';
import {
  type AldreesFuelReportMetadata,
  type AldreesFuelReconciliation,
  ALDREES_TEMPLATE_HEADERS,
  buildAldreesTemplateCsv,
  buildAldreesTemplateWorkbook,
  matchAldreesRows,
  normalizeSaudiPlate,
  parseAldreesFuelReport,
} from '../../utils/aldreesFuelReportParser';
import { fuelChipSystemLabel, fuelRecordDateLabel, summarizeFuelRecords } from './fuelReport';
import { printFuelRecord } from './printFuelRecord';

type WorkspaceTab = 'records' | 'batches' | 'legacy';

interface AldreesPreviewRow {
  rowKey: string;
  sourceRow?: number;
  date: string;
  periodStart?: string | null;
  periodEnd?: string | null;
  periodType?: string | null;
  customerReference?: string;
  driverId?: string;
  driverName?: string;
  vehicleId?: string;
  vehiclePlate?: string;
  transactionNumber?: string;
  invoiceNumber?: string;
  gasStation?: string;
  stationCity?: string;
  fuelType?: string;
  serviceType?: string;
  liters: number;
  pricePerLiter: number;
  totalCost: number;
  totalAmount?: number;
  referenceName?: string;
  amountBeforeVat?: number;
  vatAmount?: number;
  totalWithVat?: number;
  odometer?: number;
  matchStatus?: 'matched' | 'partial' | 'unmatched' | string;
  errors?: string[];
  warnings?: string[];
}

interface BatchSummary {
  key: string;
  label: string;
  count: number;
  liters: number;
  amount: number;
  drivers: number;
  vehicles: number;
}

const money = (value: number) => `${Number(value || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })} SAR`;
const number = (value: number, digits = 2) => Number(value || 0).toLocaleString('en-US', { maximumFractionDigits: digits });
const cleanString = (value: unknown) => value == null ? '' : String(value).trim();
const finiteNumber = (value: unknown) => {
  const parsed = typeof value === 'number' ? value : Number(String(value ?? '').replace(/,/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
};
const currentMonth = new Date().toISOString().slice(0, 7);

function unwrapMatchedRows(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object' && Array.isArray((value as { rows?: unknown[] }).rows)) {
    return (value as { rows: unknown[] }).rows;
  }
  return [];
}

function normalizePreviewRows(rows: unknown[]): AldreesPreviewRow[] {
  return rows.map((item, index) => {
    const row = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const totalCost = finiteNumber(row.totalCost ?? row.totalAmount ?? row.amount);
    const liters = finiteNumber(row.liters ?? row.quantity);
    return {
      rowKey: cleanString(row.rowKey || row.sourceRow || `${index + 1}`),
      sourceRow: Number.isFinite(Number(row.sourceRow)) ? Number(row.sourceRow) : index + 2,
      date: cleanString(row.date || row.transactionDate || row.periodEnd),
      periodStart: cleanString(row.periodStart) || null,
      periodEnd: cleanString(row.periodEnd) || null,
      periodType: cleanString(row.periodType) || null,
      customerReference: cleanString(row.customerReference || row.customerRef),
      driverId: cleanString(row.driverId),
      driverName: cleanString(row.driverName),
      vehicleId: cleanString(row.vehicleId),
      vehiclePlate: cleanString(row.vehiclePlate || row.plateNumber),
      transactionNumber: cleanString(row.transactionNumber || row.transactionId),
      invoiceNumber: cleanString(row.invoiceNumber || row.invoice),
      gasStation: cleanString(row.gasStation || row.stationName || 'Aldrees'),
      stationCity: cleanString(row.stationCity || row.city),
      fuelType: cleanString(row.fuelType || row.product),
      serviceType: cleanString(row.serviceType),
      liters,
      pricePerLiter: finiteNumber(row.pricePerLiter) || (liters > 0 ? totalCost / liters : 0),
      totalCost,
      totalAmount: finiteNumber(row.totalAmount) || totalCost,
      referenceName: cleanString(row.referenceName || row.driverName),
      amountBeforeVat: finiteNumber(row.amountBeforeVat) || totalCost,
      vatAmount: finiteNumber(row.vatAmount),
      totalWithVat: finiteNumber(row.totalWithVat) || finiteNumber(row.totalAmount) || totalCost,
      odometer: finiteNumber(row.odometer),
      matchStatus: cleanString(row.matchStatus) as AldreesPreviewRow['matchStatus'],
      errors: Array.isArray(row.errors) ? row.errors.map(String) : [],
      warnings: Array.isArray(row.warnings) ? row.warnings.map(String) : [],
    };
  });
}

function resolveRecordDriver(record: FuelRecord, drivers: Driver[]): string {
  return drivers.find((driver) => driver.id === record.driverId)?.fullName || record.driverName || record.driverId || '—';
}

function resolveRecordVehicle(record: FuelRecord, vehicles: Vehicle[]): string {
  return vehicles.find((vehicle) => vehicle.id === record.vehicleId)?.plateNumber || record.vehiclePlate || record.vehicleId || '—';
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

async function workbookBlob(output: unknown): Promise<Blob> {
  if (output instanceof Blob) return output;
  if (output instanceof ArrayBuffer) {
    return new Blob([output], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
  if (ArrayBuffer.isView(output)) {
    return new Blob([output.buffer as ArrayBuffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
  if (output && typeof output === 'object' && 'xlsx' in output) {
    const buffer = await (output as { xlsx: { writeBuffer: () => Promise<ArrayBuffer> } }).xlsx.writeBuffer();
    return new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
  throw new Error('The Aldrees workbook template API returned an unsupported value.');
}

export const FuelOperationsWorkspace: React.FC = () => {
  const { currentUser } = useAuth();
  const { language, direction, tx } = useLanguage();
  const isRtl = direction === 'rtl';
  const canWrite = !!currentUser && currentUser.role !== 'stakeholder' && currentUser.role !== 'freelancer_manager';
  const canDelete = !!currentUser && ['general_manager', 'operations_manager'].includes(currentUser.role);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('records');
  const [records, setRecords] = useState<FuelRecord[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');

  const [search, setSearch] = useState('');
  const [month, setMonth] = useState('all');
  const [datePeriod, setDatePeriod] = useState<'all' | 'week' | 'month' | 'custom'>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [driverFilter, setDriverFilter] = useState('all');
  const [vehicleFilter, setVehicleFilter] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [fuelTypeFilter, setFuelTypeFilter] = useState('all');
  const [matchFilter, setMatchFilter] = useState('all');
  const [periodTypeFilter, setPeriodTypeFilter] = useState('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [fileName, setFileName] = useState('');
  const [previewRows, setPreviewRows] = useState<AldreesPreviewRow[]>([]);
  const [fuelChips, setFuelChips] = useState<FuelChip[]>([]);
  const [previewErrors, setPreviewErrors] = useState<string[]>([]);
  const [previewWarnings, setPreviewWarnings] = useState<string[]>([]);
  const [previewMetadata, setPreviewMetadata] = useState<AldreesFuelReportMetadata>({});
  const [previewReconciliation, setPreviewReconciliation] = useState<AldreesFuelReconciliation | null>(null);
  const [importPeriodType, setImportPeriodType] = useState<'daily' | 'weekly' | 'monthly' | 'custom'>('custom');
  const [importPeriodStart, setImportPeriodStart] = useState('');
  const [importPeriodEnd, setImportPeriodEnd] = useState('');
  const [confirmedRows, setConfirmedRows] = useState<Set<string>>(new Set());
  const [parsing, setParsing] = useState(false);
  const [showTemplateMenu, setShowTemplateMenu] = useState(false);
  const importSequence = useRef(0);

  const refresh = async () => {
    setLoading(true);
    setLoadError('');
    try {
      const [nextRecords, nextDrivers, nextVehicles, nextChips] = await Promise.all([
        fetchCollectionStrict<FuelRecord>('fuel_records'),
        fetchCollectionStrict<Driver>('drivers'),
        fetchCollectionStrict<Vehicle>('vehicles'),
        fetchCollectionStrict<FuelChip>('fuel_chips'),
      ]);
      setRecords(nextRecords);
      setDrivers(nextDrivers);
      setVehicles(nextVehicles);
      setFuelChips(nextChips);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : tx('تعذر تحميل بيانات الوقود.', 'Could not load fuel data.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    void Promise.all([
      fetchCollectionStrict<Driver>('drivers'),
      fetchCollectionStrict<Vehicle>('vehicles'),
      fetchCollectionStrict<FuelChip>('fuel_chips'),
    ]).then(([nextDrivers, nextVehicles, nextChips]) => {
      if (!active) return;
      setDrivers(nextDrivers);
      setVehicles(nextVehicles);
      setFuelChips(nextChips);
    }).catch((error) => {
      if (active) setLoadError(error instanceof Error ? error.message : 'Could not load fuel references.');
    });
    const unsubscribe = subscribeToCollectionStrict<FuelRecord>('fuel_records', (items) => {
      if (!active) return;
      setRecords(items);
      setLoading(false);
    }, (error) => {
      if (!active) return;
      setLoadError(error instanceof Error ? error.message : 'Could not load fuel records.');
      setLoading(false);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const legacyRecords = useMemo(
    () => records.filter((record) => !record.importBatchId),
    [records],
  );

  const filteredRecords = useMemo(() => {
    const query = search.trim().toLocaleLowerCase(language);
    const today = new Date();
    const todayKey = today.toISOString().slice(0, 10);
    const weekStart = new Date(today);
    weekStart.setUTCDate(weekStart.getUTCDate() - 6);
    const weekStartKey = weekStart.toISOString().slice(0, 10);
    return records.filter((record) => {
      if (activeTab === 'legacy' && !legacyRecords.some((item) => item.id === record.id)) return false;
      if (activeTab === 'records' && legacyRecords.some((item) => item.id === record.id)) return false;
      if (month !== 'all' && (record.date || '').slice(0, 7) !== month) return false;
      const recordDay = (record.date || '').slice(0, 10);
      if (datePeriod === 'week' && (recordDay < weekStartKey || recordDay > todayKey)) return false;
      if (datePeriod === 'month' && recordDay.slice(0, 7) !== todayKey.slice(0, 7)) return false;
      if (datePeriod === 'custom' && (!dateFrom || !dateTo || dateFrom > dateTo ||
        (record.periodEnd || recordDay) < dateFrom || (record.periodStart || recordDay) > dateTo)) return false;
      if (periodTypeFilter !== 'all' && record.periodType !== periodTypeFilter) return false;
      if (fuelTypeFilter !== 'all' && (record.fuelType || '') !== fuelTypeFilter) return false;
      const matchStatus = record.vehicleId && record.driverId ? 'matched' : 'unmatched';
      if (matchFilter !== 'all' && matchStatus !== matchFilter) return false;
      if (driverFilter !== 'all' && record.driverId !== driverFilter) return false;
      if (vehicleFilter !== 'all' && record.vehicleId !== vehicleFilter) return false;
      const source = record.chipSystem || 'other';
      if (sourceFilter !== 'all' && source !== sourceFilter) return false;
      if (!query) return true;
      return [
        resolveRecordDriver(record, drivers),
        resolveRecordVehicle(record, vehicles),
        record.invoiceNumber,
        record.transactionNumber,
        record.gasStation,
        record.chipNumber,
        record.notes,
      ].some((value) => cleanString(value).toLocaleLowerCase(language).includes(query));
    });
  }, [records, activeTab, legacyRecords, month, datePeriod, dateFrom, dateTo, periodTypeFilter, fuelTypeFilter, matchFilter, driverFilter, vehicleFilter, sourceFilter, search, drivers, vehicles, language]);

  const totals = useMemo(() => summarizeFuelRecords(filteredRecords), [filteredRecords]);
  const aldreesTotals = useMemo(() => ({
    amountBeforeVat: filteredRecords.reduce((sum, record) => sum + Number(record.amountBeforeVat ?? record.totalCost ?? 0), 0),
    vatAmount: filteredRecords.reduce((sum, record) => sum + Number(record.vatAmount ?? 0), 0),
    totalWithVat: filteredRecords.reduce((sum, record) => sum + Number(record.totalWithVat ?? record.totalAmount ?? record.totalCost ?? 0), 0),
  }), [filteredRecords]);
  const selectedVisible = filteredRecords.filter((record) => selectedIds.has(record.id));
  const uniqueDrivers = new Set(filteredRecords.map((record) => record.driverId).filter(Boolean)).size;
  const uniqueVehicles = new Set(filteredRecords.map((record) => record.vehicleId).filter(Boolean)).size;

  const batchSummaries = useMemo(() => {
    const groups = new Map<string, BatchSummary>();
    for (const record of filteredRecords) {
      const key = record.importBatchId || record.invoiceNumber || (record.gasStation || 'Legacy');
      const label = record.chipSystem === 'aldrees'
        ? `${tx('الدريس', 'Aldrees')} • ${key}`
        : `${fuelChipSystemLabel(record.chipSystem)} • ${record.fuelType || key}`;
      const current = groups.get(key) || {
        key,
        label,
        count: 0,
        liters: 0,
        amount: 0,
        drivers: 0,
        vehicles: 0,
      };
      current.count += 1;
      current.liters += Number(record.liters) || 0;
      current.amount += Number(record.totalCost) || 0;
      groups.set(key, current);
    }
    return [...groups.values()].map((group) => {
      const groupRecords = filteredRecords.filter((record) => {
        const key = record.importBatchId || record.invoiceNumber || (record.gasStation || 'Legacy');
        return key === group.key;
      });
      return {
        ...group,
        drivers: new Set(groupRecords.map((record) => record.driverId)).size,
        vehicles: new Set(groupRecords.map((record) => record.vehicleId)).size,
      };
    }).sort((a, b) => b.amount - a.amount);
  }, [filteredRecords, language]);

  const toggleSelection = (id: string) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllVisible = () => {
    setSelectedIds((current) => {
      const next = new Set(current);
      const allSelected = filteredRecords.every((record) => next.has(record.id));
      filteredRecords.forEach((record) => allSelected ? next.delete(record.id) : next.add(record.id));
      return next;
    });
  };

  const handleDelete = async () => {
    if (!selectedVisible.length || !canDelete) return;
    setBusy(true);
    setNotice('');
    try {
      const count = selectedVisible.length;
      const ids = selectedVisible.map((record) => record.id);
      await Promise.all(ids.map((id) => deleteDocument('fuel_records', id)));
      await logAuditAction(currentUser, 'BATCH_DELETE_FUEL_RECORDS', 'fuel_records', ids.join(','),
        `Batch deleted ${count} fuel records after workspace confirmation. Filters: month=${month}, driver=${driverFilter}, vehicle=${vehicleFilter}, source=${sourceFilter}.`);
      setSelectedIds(new Set());
      setDeleteOpen(false);
      setNotice(tx(`تم حذف ${count} سجل وقود وتوثيق العملية.`, `Deleted and audited ${count} fuel records.`));
      await refresh();
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : tx('تعذر حذف السجلات.', 'Could not delete the records.'));
    } finally {
      setBusy(false);
    }
  };

  const deleteBatch = async (batch: BatchSummary) => {
    if (!canDelete || busy) return;
    const targets = filteredRecords.filter((record) =>
      record.importBatchId === batch.key || (!record.importBatchId && (record.invoiceNumber || record.gasStation) === batch.key));
    if (!targets.length) return;
    setBusy(true);
    try {
      await Promise.all(targets.map((record) => deleteDocument('fuel_records', record.id)));
      await logAuditAction(currentUser, 'DELETE_ALDREES_FUEL_BATCH', 'fuel_records', batch.key,
        `Deleted Aldrees fuel batch ${batch.key} with ${targets.length} records.`);
      setNotice(tx(`تم حذف دفعة الوقود (${targets.length} سجل).`, `Deleted fuel batch (${targets.length} records).`));
      await refresh();
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : tx('تعذر حذف الدفعة.', 'Could not delete the batch.'));
    } finally {
      setBusy(false);
    }
  };

  const loadImportFile = async (file: File) => {
    const sequence = ++importSequence.current;
    setParsing(true);
    setPreviewRows([]);
    setConfirmedRows(new Set());
    setPreviewErrors([]);
    setPreviewWarnings([]);
    setFileName(file.name);
    setNotice('');
    try {
      if (file.size > 15 * 1024 * 1024) throw new Error(tx('حجم الملف يتجاوز 15 MB.', 'The file exceeds 15 MB.'));
      if (!/\.(xlsx|xls|csv)$/i.test(file.name)) {
        throw new Error(tx('اختر ملف Aldrees بصيغة XLSX أو XLS أو CSV.', 'Choose an Aldrees XLSX, XLS, or CSV file.'));
      }
      const parsed = await parseAldreesFuelReport(file, { fileName: file.name, drivers, vehicles, chips: fuelChips });
      if (sequence !== importSequence.current) return;
      const matchResult = matchAldreesRows(parsed.rows, { drivers, vehicles, chips: fuelChips });
      const rows = normalizePreviewRows(unwrapMatchedRows(matchResult));
      setPreviewRows(rows);
      setPreviewErrors(parsed.errors);
      setPreviewWarnings(parsed.warnings);
      setPreviewMetadata(parsed.metadata);
      setPreviewReconciliation(parsed.reconciliation);
      setImportPeriodType(parsed.periodType);
      setImportPeriodStart(parsed.periodStart);
      setImportPeriodEnd(parsed.periodEnd);
      const valid = rows.filter((row) => row.driverId && row.vehicleId &&
        drivers.some((driver) => driver.id === row.driverId && driver.fullName === row.driverName) &&
        row.date && row.totalCost > 0 && !row.errors?.length);
      setConfirmedRows(new Set(valid.map((row) => row.rowKey)));
    } catch (error) {
      if (sequence === importSequence.current) {
        setPreviewErrors([error instanceof Error ? error.message : tx('تعذر قراءة تقرير الدريس.', 'Could not read the Aldrees report.')]);
      }
    } finally {
      if (sequence === importSequence.current) setParsing(false);
    }
  };

  const importConfirmed = async () => {
    const rows = previewRows.filter((row) => confirmedRows.has(row.rowKey));
    if (!rows.length || busy) return;
    setBusy(true);
    setLoadError('');
    try {
      const batchId = `ALD-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}`;
      let imported = 0;
      let syncWarnings = 0;
      for (const row of rows) {
        const transactionDate = importPeriodEnd || row.periodEnd || row.date || '';
        try {
          await createDocument<FuelRecord>('fuel_records', {
            date: transactionDate,
            periodStart: importPeriodStart || row.periodStart || null,
            periodEnd: importPeriodEnd || row.periodEnd || null,
            periodType: importPeriodType,
            providerName: 'الدريس',
            customerAccount: previewMetadata.customerCode || previewMetadata.accountNumber || row.customerReference || '',
            serviceType: row.serviceType || '',
            referenceName: row.customerReference || row.driverName || '',
            amountBeforeVat: finiteNumber((row as unknown as Record<string, unknown>).amountBeforeVat) || row.totalCost,
            vatAmount: finiteNumber((row as unknown as Record<string, unknown>).vatAmount),
            totalWithVat: finiteNumber((row as unknown as Record<string, unknown>).totalWithVat) || row.totalAmount || row.totalCost,
            importBatchId: batchId,
            importFileName: fileName,
            driverId: row.driverId || '',
            driverName: drivers.find((driver) => driver.id === row.driverId)?.fullName || '',
            vehicleId: row.vehicleId || '',
            vehiclePlate: normalizeSaudiPlate(row.vehiclePlate || vehicles.find((vehicle) => vehicle.id === row.vehicleId)?.plateNumber || ''),
            shiftType: '',
            chipSystem: 'aldrees',
            transactionNumber: row.transactionNumber || `ALD-${batchId}-${row.rowKey}`,
            invoiceNumber: row.invoiceNumber || row.customerReference || '',
            gasStation: row.gasStation || 'Aldrees',
            stationCity: row.stationCity || '',
            fuelType: row.fuelType || '',
            liters: row.liters,
            pricePerLiter: row.pricePerLiter,
            totalCost: row.totalCost,
            totalAmount: row.totalAmount || row.totalCost,
            dailyQuotaAllowed: 0,
            odometer: row.odometer || 0,
            isAbnormal: false,
            approvalStatus: 'pending',
            createdById: currentUser?.id,
            createdByName: currentUser?.fullName,
            createdByRole: currentUser?.role,
            notes: `[Aldrees Batch: ${batchId}] ${row.serviceType || row.periodType || 'Fuel report'} • report ${row.periodStart || '?'}–${row.periodEnd || '?'} • source row ${row.sourceRow || '-'}`,
          } as FuelRecord);
          imported += 1;
        } catch (error) {
          if (error instanceof OperationalSyncError && error.collection === 'fuel_records') {
            imported += 1;
            syncWarnings += 1;
            continue;
          }
          throw error;
        }
      }
      await logAuditAction(currentUser, 'IMPORT_ALDREES_FUEL_REPORT', 'fuel_records', batchId,
        `Imported ${imported} confirmed rows from ${fileName}; ${syncWarnings} saved rows require operational sync review; template columns=${ALDREES_TEMPLATE_HEADERS.join(',')}.`);
      setImportOpen(false);
      setPreviewRows([]);
      setConfirmedRows(new Set());
      setFileName('');
      setNotice(tx(
        `تم استيراد ${imported} سجل وقود من تقرير الدريس${syncWarnings ? `؛ ${syncWarnings} سجل يحتاج مراجعة المزامنة` : ''}.`,
        `Imported ${imported} fuel records from the Aldrees report${syncWarnings ? `; ${syncWarnings} require sync review` : ''}.`,
      ));
      await refresh();
    } catch (error) {
      const message = error instanceof OperationalSyncError
        ? tx('حُفظ السجل لكن مزامنة العمليات لم تكتمل.', 'The record was saved but operational synchronization did not complete.')
        : error instanceof Error ? error.message : tx('تعذر استيراد الصفوف.', 'Could not import the rows.');
      setLoadError(message);
    } finally {
      setBusy(false);
    }
  };

  const exportRows = async (print: boolean) => {
    const summary = summarizeFuelRecords(filteredRecords);
    const columns = [
      { header: tx('التاريخ', 'Date'), getValue: (record: FuelRecord) => fuelRecordDateLabel(record, language) },
      { header: tx('المندوب', 'Driver'), getValue: (record: FuelRecord) => resolveRecordDriver(record, drivers) },
      { header: tx('المركبة', 'Vehicle'), getValue: (record: FuelRecord) => resolveRecordVehicle(record, vehicles) },
      { header: tx('المحطة', 'Station'), accessor: 'gasStation' },
      { header: tx('النوع', 'Type'), accessor: 'fuelType' },
      { header: tx('الكمية', 'Liters'), accessor: 'liters' },
      { header: tx('المبلغ', 'Amount'), accessor: 'totalCost' },
      { header: tx('الفاتورة', 'Invoice'), accessor: 'invoiceNumber' },
      { header: tx('الحالة', 'Status'), getValue: (record: FuelRecord) => record.approvalStatus === 'approved' ? tx('معتمد', 'Approved') : tx('قيد المراجعة', 'Pending') },
    ];
    const options = {
      filename: `fuel-operations-${new Date().toISOString().slice(0, 10)}`,
      title: tx('سجل عمليات الوقود', 'Fuel Operations Register'),
      subtitle: tx('سجلات الوقود بعد تطبيق المرشحات الحالية', 'Fuel records after current filters'),
      columns,
      data: filteredRecords,
      user: currentUser || undefined,
      filtersSummary: `${tx('الشهر', 'Month')}: ${month} • ${tx('السجلات', 'Records')}: ${filteredRecords.length}`,
      totalSummary: {
        [tx('الإجمالي', 'Total')]: money(summary.totalCost),
        [tx('اللترات', 'Liters')]: number(summary.totalLiters),
      },
      language,
      includeApprovalSection: false,
    };
    if (print) exportToOfficialPDF(options);
    else await exportToEnterpriseExcel(options);
  };

  const downloadTemplate = async (format: 'csv' | 'xlsx') => {
    setShowTemplateMenu(false);
    try {
      if (format === 'csv') {
        const output = buildAldreesTemplateCsv();
        const content = typeof output === 'string' ? output : String(output ?? '');
        downloadBlob(new Blob([content], { type: 'text/csv;charset=utf-8' }), 'aldrees-fuel-import-template.csv');
      } else {
        const output = buildAldreesTemplateWorkbook();
        downloadBlob(await workbookBlob(output), 'aldrees-fuel-import-template.xlsx');
      }
      await logAuditAction(currentUser, 'DOWNLOAD_ALDREES_FUEL_TEMPLATE', 'fuel_records', 'template',
        `Downloaded Aldrees fuel import template in ${format.toUpperCase()} format.`);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : tx('تعذر تنزيل القالب.', 'Could not download the template.'));
    }
  };

  const recordColumns: Column<FuelRecord>[] = [
    {
      header: tx('تحديد', 'Select'),
      render: (record) => activeTab === 'legacy' ? null : (
        <input type="checkbox" checked={selectedIds.has(record.id)} onChange={() => toggleSelection(record.id)}
          aria-label={`${tx('تحديد', 'Select')} ${record.id}`} />
      ),
      className: 'w-10',
    },
    {
      header: tx('التاريخ والمرجع', 'Date & reference'),
      render: (record) => (
        <div className="min-w-36">
          <div className="font-mono text-xs font-bold text-slate-900" dir="ltr">{fuelRecordDateLabel(record, language)}</div>
          <div className="mt-1 text-[11px] text-slate-500" dir="ltr">{record.invoiceNumber || record.transactionNumber || '—'}</div>
        </div>
      ),
    },
    {
      header: tx('المندوب والمركبة', 'Driver & vehicle'),
      render: (record) => (
        <div className="min-w-40">
          <div className="text-xs font-black text-slate-900">{resolveRecordDriver(record, drivers)}</div>
          <div className="mt-1 font-mono text-[11px] text-slate-500" dir="ltr">{resolveRecordVehicle(record, vehicles)}</div>
        </div>
      ),
    },
    {
      header: tx('النظام والمحطة', 'System & station'),
      render: (record) => (
        <div className="min-w-36 text-xs">
          <span className="inline-flex rounded-full bg-amber-50 px-2 py-1 font-bold text-amber-800">
            {fuelChipSystemLabel(record.chipSystem)}
          </span>
          <div className="mt-1 text-slate-500">{record.gasStation || '—'}</div>
        </div>
      ),
    },
    {
      header: tx('نوع الوقود', 'Fuel type'),
      render: (record) => <div className="text-xs font-semibold text-slate-700">
        <div>{record.fuelType || '—'}</div>
        <div className="mt-1 text-[10px] text-slate-400">{record.serviceType || '—'}</div>
      </div>,
    },
    {
      header: tx('الفترة', 'Period'),
      render: (record) => <div className="min-w-32 text-[11px]">
        <div dir="ltr">{record.periodStart || '—'} — {record.periodEnd || '—'}</div>
        <span className="mt-1 inline-flex rounded-full bg-slate-100 px-2 py-0.5 font-bold text-slate-600">{record.periodType || 'legacy'}</span>
      </div>,
    },
    {
      header: tx('الكمية', 'Liters'),
      render: (record) => <span className="font-mono text-xs font-bold" dir="ltr">{number(record.liters)} L</span>,
    },
    {
      header: tx('قبل الضريبة', 'Before VAT'),
      render: (record) => <span className="whitespace-nowrap font-mono text-xs font-bold text-slate-700" dir="ltr">{money(record.amountBeforeVat ?? record.totalCost)}</span>,
    },
    {
      header: tx('الضريبة', 'VAT'),
      render: (record) => <span className="whitespace-nowrap font-mono text-xs font-bold text-slate-700" dir="ltr">{money(record.vatAmount ?? 0)}</span>,
    },
    {
      header: tx('شامل الضريبة', 'Incl. VAT'),
      render: (record) => <span className="whitespace-nowrap font-mono text-xs font-black text-slate-900" dir="ltr">{money(record.totalWithVat ?? record.totalAmount ?? record.totalCost)}</span>,
    },
    {
      header: tx('الحالة', 'Status'),
      render: (record) => (
        <span className={`inline-flex rounded-full px-2 py-1 text-[11px] font-bold ${
          record.vehicleId && record.driverId ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
        }`}>
          {record.vehicleId && record.driverId ? tx('مرتبط', 'Matched') : tx('غير مرتبط', 'Unmatched')}
        </span>
      ),
    },
    {
      header: tx('الإجراءات', 'Actions'),
      render: (record) => activeTab === 'legacy' ? (
        <span className="text-[11px] font-bold text-slate-400">{tx('للقراءة فقط', 'Read only')}</span>
      ) : (
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => printFuelRecord(record, resolveRecordDriver(record, drivers), resolveRecordVehicle(record, vehicles))}
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" title={tx('طباعة', 'Print')}>
            <Printer className="h-4 w-4" />
          </button>
        </div>
      ),
    },
  ];

  const inputClass = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100';

  return (
    <section dir={direction} className="min-w-0 space-y-5">
      <div className="overflow-hidden rounded-3xl border border-emerald-900/20 bg-gradient-to-br from-slate-950 via-slate-900 to-emerald-950 text-white shadow-sm">
        <div className="relative p-5 md:p-6">
          <div className="absolute -end-12 -top-16 h-44 w-44 rounded-full bg-amber-400/10 blur-2xl" />
          <div className="flex flex-col justify-between gap-5 xl:flex-row xl:items-center">
            <div>
              <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-emerald-400/20 bg-emerald-400/10 px-3 py-1 text-[11px] font-bold text-emerald-200">
                <ShieldCheck className="h-3.5 w-3.5" />
                {tx('مساحة تشغيل الوقود الموحّدة', 'Unified fuel operations workspace')}
              </div>
              <h1 className="text-2xl font-black tracking-tight">{tx('عمليات الوقود والاستيراد الذكي', 'Fuel Operations & Smart Import')}</h1>
              <p className="mt-2 max-w-2xl text-xs leading-6 text-slate-300">
                {tx('مطابقة تقارير الدريس بالمندوب والمركبة، معاينة الصفوف قبل الحفظ، وإدارة الدفعات والتصدير في مساحة واحدة.',
                  'Match Aldrees reports to drivers and vehicles, review rows before saving, and manage batches and exports in one workspace.')}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <button type="button" onClick={() => setShowTemplateMenu((open) => !open)}
                  className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-3 py-2.5 text-xs font-bold backdrop-blur-sm hover:bg-white/15">
                  <Download className="h-4 w-4" />{tx('قالب الاستيراد', 'Import template')}<ChevronDown className="h-3.5 w-3.5" />
                </button>
                {showTemplateMenu && <div className="absolute end-0 top-full z-20 mt-2 w-48 rounded-xl border border-slate-200 bg-white p-1 text-slate-800 shadow-xl">
                  <button type="button" className="w-full rounded-lg px-3 py-2 text-start text-xs font-bold hover:bg-slate-50" onClick={() => void downloadTemplate('csv')}>CSV template</button>
                  <button type="button" className="w-full rounded-lg px-3 py-2 text-start text-xs font-bold hover:bg-slate-50" onClick={() => void downloadTemplate('xlsx')}>Excel workbook</button>
                </div>}
              </div>
              {canWrite && <>
                <button type="button" onClick={() => setImportOpen(true)}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-3 py-2.5 text-xs font-black text-white shadow-sm hover:bg-emerald-400">
                  <UploadCloud className="h-4 w-4" />{tx('استيراد الدريس', 'Import Aldrees')}
                </button>
              </>}
            </div>
          </div>
        </div>
      </div>

      {(loadError || notice) && <div className={`flex items-start justify-between gap-3 rounded-2xl border p-3 text-xs ${
        loadError ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'
      }`} role={loadError ? 'alert' : 'status'}>
        <div className="flex items-start gap-2">
          {loadError ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> : <Check className="mt-0.5 h-4 w-4 shrink-0" />}
          <span className="font-bold">{loadError || notice}</span>
        </div>
        <button type="button" onClick={() => { setLoadError(''); setNotice(''); }}><X className="h-4 w-4" /></button>
      </div>}

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-6">
        <StatCard title={tx('مركبات تم تزويدها', 'Fueled vehicles')} value={uniqueVehicles} subtitle={`${filteredRecords.length} ${tx('سجل', 'records')}`} icon={Layers3} colorScheme="blue" isLiveSync={!loading} />
        <StatCard title={tx('إجمالي الوقود', 'Total volume')} value={`${number(totals.totalLiters)} L`} subtitle={tx('بعد المرشحات الحالية', 'Current filtered volume')} icon={Fuel} colorScheme="amber" isLiveSync={!loading} />
        <StatCard title={tx('قبل الضريبة', 'Before VAT')} value={money(aldreesTotals.amountBeforeVat)} subtitle={tx('قيمة الوقود', 'Fuel amount')} icon={WalletCards} colorScheme="emerald" isLiveSync={!loading} />
        <StatCard title={tx('الضريبة 15%', 'VAT 15%')} value={money(aldreesTotals.vatAmount)} subtitle={tx('قيمة الضريبة', 'Tax value')} icon={FileSpreadsheet} colorScheme="purple" isLiveSync={!loading} />
        <StatCard title={tx('شامل الضريبة', 'Incl. VAT')} value={money(aldreesTotals.totalWithVat)} subtitle={tx('الإجمالي النهائي', 'Grand total')} icon={WalletCards} colorScheme="emerald" isLiveSync={!loading} />
        <StatCard title={tx('متوسط المركبة', 'Vehicle average')} value={uniqueVehicles ? money(aldreesTotals.totalWithVat / uniqueVehicles) : '—'} subtitle={uniqueVehicles ? `${number(totals.totalLiters / uniqueVehicles)} L / vehicle` : '—'} icon={History} colorScheme="slate" isLiveSync={!loading} />
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-xs">
        <div className="grid gap-2 lg:grid-cols-12">
          <label className="relative lg:col-span-3">
            <Search className={`absolute ${isRtl ? 'right-3' : 'left-3'} top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400`} />
            <input className={`${inputClass} ${isRtl ? 'pr-9' : 'pl-9'}`} value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={tx('بحث: مندوب، لوحة، فاتورة، محطة…', 'Search driver, plate, invoice, station…')} />
          </label>
          <label className="lg:col-span-2">
            <select className={inputClass} value={datePeriod} onChange={(event) => setDatePeriod(event.target.value as typeof datePeriod)}>
              <option value="all">{tx('جميع الفترات', 'All date ranges')}</option>
              <option value="week">{tx('آخر 7 أيام حتى اليوم', 'Last 7 days through today')}</option>
              <option value="month">{tx('الشهر الحالي حتى اليوم', 'Current month through today')}</option>
              <option value="custom">{tx('فترة محددة', 'Custom period')}</option>
            </select>
          </label>
          {datePeriod === 'custom' && (
            <>
              <label className="lg:col-span-2"><input type="date" className={inputClass} value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} aria-label={tx('من تاريخ', 'From date')} /></label>
              <label className="lg:col-span-2"><input type="date" className={inputClass} value={dateTo} onChange={(event) => setDateTo(event.target.value)} aria-label={tx('إلى تاريخ', 'To date')} /></label>
            </>
          )}
          <label className="lg:col-span-2">
            <select className={inputClass} value={month} onChange={(event) => setMonth(event.target.value)}>
              <option value="all">{tx('كل الأشهر', 'All months')}</option>
              <option value={currentMonth}>{tx('هذا الشهر', 'This month')}</option>
              {[...new Set(records.map((record) => (record.date || '').slice(0, 7)).filter(Boolean))].sort().reverse()
                .filter((value) => value !== currentMonth).map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label className="lg:col-span-2">
            <select className={inputClass} value={driverFilter} onChange={(event) => setDriverFilter(event.target.value)}>
              <option value="all">{tx('كل المناديب', 'All drivers')}</option>
              {drivers.map((driver) => <option key={driver.id} value={driver.id}>{driver.fullName}</option>)}
            </select>
          </label>
          <label className="lg:col-span-2">
            <select className={inputClass} value={vehicleFilter} onChange={(event) => setVehicleFilter(event.target.value)}>
              <option value="all">{tx('كل المركبات', 'All vehicles')}</option>
              {vehicles.map((vehicle) => <option key={vehicle.id} value={vehicle.id}>{vehicle.plateNumber} • {vehicle.make}</option>)}
            </select>
          </label>
          <label className="lg:col-span-2">
            <select className={inputClass} value={sourceFilter} onChange={(event) => setSourceFilter(event.target.value)}>
              <option value="all">{tx('كل المصادر', 'All sources')}</option>
              <option value="aldrees">Aldrees</option>
              <option value="fleet_plus">Fleet Plus</option>
              <option value="waee">Waee</option>
              <option value="sasco">SASCO</option>
              <option value="petromin">Petromin</option>
              <option value="manual_cash">Cash / manual</option>
              <option value="other">Other</option>
            </select>
          </label>
          <label className="lg:col-span-2">
            <select className={inputClass} value={periodTypeFilter} onChange={(event) => setPeriodTypeFilter(event.target.value)}>
              <option value="all">{tx('كل أنواع الفترات', 'All period types')}</option>
              <option value="daily">{tx('يومي', 'Daily')}</option>
              <option value="weekly">{tx('أسبوعي', 'Weekly')}</option>
              <option value="monthly">{tx('شهري', 'Monthly')}</option>
              <option value="custom">{tx('مخصص', 'Custom')}</option>
            </select>
          </label>
          <label className="lg:col-span-2">
            <select className={inputClass} value={fuelTypeFilter} onChange={(event) => setFuelTypeFilter(event.target.value)}>
              <option value="all">{tx('كل أنواع الوقود', 'All fuel types')}</option>
              <option value="بنزين 91">بنزين 91</option>
              <option value="بنزين 95">بنزين 95</option>
              <option value="ديزل">ديزل</option>
            </select>
          </label>
          <label className="lg:col-span-2">
            <select className={inputClass} value={matchFilter} onChange={(event) => setMatchFilter(event.target.value)}>
              <option value="all">{tx('كل حالات المطابقة', 'All match states')}</option>
              <option value="matched">{tx('مرتبط', 'Matched')}</option>
              <option value="unmatched">{tx('غير مرتبط', 'Unmatched')}</option>
            </select>
          </label>
          <button type="button" onClick={() => {
            setSearch(''); setMonth('all'); setDatePeriod('all'); setDateFrom(''); setDateTo('');
            setPeriodTypeFilter('all'); setFuelTypeFilter('all'); setMatchFilter('all');
            setDriverFilter('all'); setVehicleFilter('all'); setSourceFilter('all');
          }} className="inline-flex items-center justify-center gap-1 rounded-xl bg-slate-100 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-200">
            <Filter className="h-3.5 w-3.5" />{tx('مسح', 'Reset')}
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-1">
            {([
              ['records', FileText, tx('السجلات', 'Records'), records.length - legacyRecords.length],
              ['batches', Layers3, tx('الدفعات وأنواع الوقود', 'Batches & fuel types'), batchSummaries.length],
              ['legacy', History, tx('السجل القديم • قراءة فقط', 'Legacy • read only'), legacyRecords.length],
            ] as const).map(([tab, Icon, label, count]) => (
              <button type="button" key={tab} onClick={() => { setActiveTab(tab); setSelectedIds(new Set()); }}
                className={`inline-flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-bold ${
                  activeTab === tab ? 'bg-slate-900 text-white shadow-sm' : 'text-slate-500 hover:bg-slate-50'
                }`}>
                <Icon className="h-4 w-4" />{label}<span className={`rounded-full px-1.5 py-0.5 text-[10px] ${activeTab === tab ? 'bg-white/15' : 'bg-slate-100'}`}>{count}</span>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {canDelete && activeTab !== 'legacy' && selectedVisible.length > 0 &&
              <button type="button" onClick={() => setDeleteOpen(true)}
                className="inline-flex items-center gap-2 rounded-xl bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100">
                <Trash2 className="h-4 w-4" />{tx(`حذف المحدد (${selectedVisible.length})`, `Delete selected (${selectedVisible.length})`)}
              </button>}
            <button type="button" onClick={() => void exportRows(false)} disabled={!filteredRecords.length}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 disabled:opacity-40 hover:bg-slate-50">
              <Download className="h-4 w-4" />{tx('تصدير إكسيل', 'Export Excel')}
            </button>
            <button type="button" onClick={() => void exportRows(true)} disabled={!filteredRecords.length}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 disabled:opacity-40 hover:bg-slate-50">
              <Printer className="h-4 w-4" />{tx('تصدير / طباعة', 'Export / print')}
            </button>
            <button type="button" onClick={() => void refresh()} className="rounded-xl border border-slate-200 p-2 text-slate-500 hover:bg-slate-50" title={tx('تحديث', 'Refresh')}>
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {activeTab === 'batches' ? (
          <div className="grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-3">
            {batchSummaries.map((batch) => (
              <article key={batch.key} className="rounded-2xl border border-slate-200 bg-gradient-to-br from-white to-slate-50 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wide text-emerald-700">{tx('دفعة / نوع', 'Batch / type')}</p>
                    <h3 className="mt-1 line-clamp-2 text-sm font-black text-slate-900">{batch.label}</h3>
                  </div>
                  <span className="rounded-full bg-slate-900 px-2 py-1 text-[10px] font-bold text-white">{batch.count}</span>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-xl bg-white p-3"><span className="text-slate-400">{tx('المبلغ', 'Amount')}</span><strong className="mt-1 block" dir="ltr">{money(batch.amount)}</strong></div>
                  <div className="rounded-xl bg-white p-3"><span className="text-slate-400">{tx('الكمية', 'Volume')}</span><strong className="mt-1 block" dir="ltr">{number(batch.liters)} L</strong></div>
                  <div className="rounded-xl bg-white p-3"><span className="text-slate-400">{tx('مناديب', 'Drivers')}</span><strong className="mt-1 block">{batch.drivers}</strong></div>
                  <div className="rounded-xl bg-white p-3"><span className="text-slate-400">{tx('مركبات', 'Vehicles')}</span><strong className="mt-1 block">{batch.vehicles}</strong></div>
                </div>
                {canDelete && batch.key.startsWith('ALD-') && <button
                  type="button"
                  disabled={busy}
                  onClick={() => { void deleteBatch(batch); }}
                  className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />{tx('حذف الدفعة', 'Delete batch')}
                </button>}
              </article>
            ))}
            {!batchSummaries.length && <p className="col-span-full rounded-xl bg-slate-50 p-8 text-center text-sm text-slate-500">
              {tx('لا توجد دفعات مطابقة للمرشحات.', 'No batches match the current filters.')}
            </p>}
          </div>
        ) : (
          <div>
            {activeTab !== 'legacy' && filteredRecords.length > 0 && (
              <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-2 text-xs font-bold text-slate-600">
                <input type="checkbox" aria-label={tx('تحديد جميع الصفوف', 'Select all rows')}
                  checked={filteredRecords.every((record) => selectedIds.has(record.id))}
                  onChange={toggleAllVisible} />
                {tx('تحديد كل النتائج', 'Select all results')}
              </div>
            )}
          <Table<FuelRecord>
            data={filteredRecords}
            columns={recordColumns}
            keyExtractor={(record) => record.id}
            pageSize={12}
            searchFilter={() => true}
            title={activeTab === 'legacy' ? tx('سجل الوقود القديم', 'Legacy fuel register') : tx('سجل الوقود', 'Fuel register')}
            subtitle={activeTab === 'legacy' ? tx('بيانات محفوظة للقراءة والتدقيق دون تعديل', 'Preserved data for read-only audit') : undefined}
            emptyTitle={tx('لا توجد سجلات وقود مطابقة', 'No matching fuel records')}
            emptyDescription={tx('غيّر المرشحات أو استورد تقرير الدريس لبدء العمل.', 'Change filters or import an Aldrees report to begin.')}
            includeApprovalSection={false}
            exportFileName="fuel-register"
          />
          </div>
        )}
      </div>


      <ConfirmDialog isOpen={deleteOpen} onClose={() => setDeleteOpen(false)} onConfirm={() => { void handleDelete(); }}
        title={tx('حذف دفعة سجلات الوقود', 'Batch delete fuel records')}
        message={tx(`سيتم حذف ${selectedVisible.length} سجل وتسجيل العملية في سجل التدقيق. لا يمكن تنفيذ هذا الإجراء إلا من صلاحيات الإدارة التشغيلية.`,
          `${selectedVisible.length} records will be deleted and the operation will be audited. This action requires operations management permission.`)}
        confirmLabel={tx('تأكيد الحذف والتدقيق', 'Confirm deletion & audit')} loading={busy} variant="danger" />

      <Modal isOpen={importOpen} onClose={() => { if (!busy) { setImportOpen(false); importSequence.current += 1; } }}
        title={tx('استيراد تقرير الدريس للوقود', 'Import Aldrees fuel report')}
        subtitle={tx('معاينة ومطابقة وتأكيد الصفوف قبل الحفظ في سجل الوقود', 'Preview, match, and confirm rows before saving to fuel records')}
        maxWidth="4xl">
        <div className="space-y-4" dir={direction}>
          <label
            onDragOver={(event) => { event.preventDefault(); setDragActive(true); }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(event) => {
              event.preventDefault(); setDragActive(false);
              const file = event.dataTransfer.files[0];
              if (file) void loadImportFile(file);
            }}
            className={`flex min-h-32 cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-5 text-center transition ${
              dragActive ? 'border-emerald-500 bg-emerald-50' : 'border-slate-300 bg-slate-50 hover:border-emerald-400 hover:bg-emerald-50/40'
            }`}>
            <div className="rounded-2xl bg-white p-3 shadow-sm"><UploadCloud className="h-7 w-7 text-emerald-700" /></div>
            <p className="mt-3 text-sm font-black text-slate-800">
              {fileName || tx('اسحب وأفلت تقرير الدريس هنا أو اختر ملفاً', 'Drag and drop the Aldrees report here, or choose a file')}
            </p>
            <p className="mt-1 text-xs text-slate-500">CSV / XLS / XLSX • {tx('حتى 15 MB', 'up to 15 MB')}</p>
            <input type="file" accept=".csv,.xls,.xlsx" className="sr-only" disabled={busy || parsing}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void loadImportFile(file);
              }} />
          </label>

          {parsing && <div className="flex items-center justify-center gap-2 rounded-xl bg-slate-50 p-4 text-sm font-bold text-slate-600">
            <RefreshCw className="h-4 w-4 animate-spin" />{tx('جارٍ تحليل التقرير ومطابقة اللوحات…', 'Parsing report and matching Saudi plates…')}
          </div>}

          {previewErrors.length > 0 && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
            <strong>{tx('أخطاء التحليل', 'Parsing errors')} ({previewErrors.length})</strong>
            <ul className="mt-2 max-h-28 list-disc space-y-1 overflow-auto ps-5">{previewErrors.slice(0, 30).map((error, index) => <li key={index}>{error}</li>)}</ul>
          </div>}
          {previewWarnings.length > 0 && <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
            <strong>{tx('ملاحظات تحتاج مراجعة', 'Warnings to review')} ({previewWarnings.length})</strong>
            <p className="mt-1">{previewWarnings.slice(0, 3).join(' • ')}</p>
          </div>}

          {previewRows.length > 0 && <div className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="text-xs sm:col-span-2">
              <span className="font-bold text-slate-500">{tx('العميل', 'Customer')}</span>
              <p className="mt-1 font-black text-slate-900">{previewMetadata.customerName || '—'}</p>
              <p className="font-mono text-[11px] text-slate-500">{previewMetadata.customerCode || previewMetadata.accountNumber || '—'}</p>
            </div>
            <label className="text-xs font-bold text-slate-600">{tx('نوع الفترة', 'Period type')}
              <select className={`${inputClass} mt-1`} value={importPeriodType} onChange={(event) => setImportPeriodType(event.target.value as typeof importPeriodType)}>
                <option value="daily">{tx('يومي', 'Daily')}</option><option value="weekly">{tx('أسبوعي', 'Weekly')}</option>
                <option value="monthly">{tx('شهري', 'Monthly')}</option><option value="custom">{tx('مخصص', 'Custom')}</option>
              </select>
            </label>
            <div className={`rounded-xl p-3 text-xs font-black ${previewReconciliation?.reconciled ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>
              {previewReconciliation?.reconciled ? tx('مطابق 100%', '100% reconciled') : tx('فرق في إجمالي التقرير', 'Footer mismatch')}
            </div>
            <label className="text-xs font-bold text-slate-600">{tx('من تاريخ', 'From date')}
              <input type="date" className={`${inputClass} mt-1`} value={importPeriodStart} onChange={(event) => setImportPeriodStart(event.target.value)} />
            </label>
            <label className="text-xs font-bold text-slate-600">{tx('إلى تاريخ', 'To date')}
              <input type="date" className={`${inputClass} mt-1`} value={importPeriodEnd} onChange={(event) => setImportPeriodEnd(event.target.value)} />
            </label>
            <div className="text-xs"><span className="font-bold text-slate-500">{tx('مطابق / غير مرتبط', 'Matched / unmatched')}</span>
              <p className="mt-1 font-black text-slate-900">{previewRows.filter((row) => row.vehicleId).length} / {previewRows.filter((row) => !row.vehicleId).length}</p>
            </div>
            <div className="text-xs"><span className="font-bold text-slate-500">{tx('تاريخ الطباعة', 'Print date')}</span>
              <p className="mt-1 font-black text-slate-900">{previewMetadata.printDate || previewMetadata.generatedAt || '—'}</p>
            </div>
          </div>}

          {previewRows.length > 0 && <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-600">
                {tx('الصفوف المكتشفة', 'Detected rows')}: {previewRows.length} • {tx('المؤكدة للحفظ', 'Confirmed for import')}: {confirmedRows.size}
              </div>
              <div className="flex gap-2">
                <button type="button" className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700"
                  onClick={() => setConfirmedRows(new Set(previewRows.filter((row) => row.driverId && row.vehicleId && row.totalCost > 0 && row.date && !row.errors?.length).map((row) => row.rowKey)))}>
                  {tx('تحديد الصالح', 'Select valid')}
                </button>
                <button type="button" className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700" onClick={() => setConfirmedRows(new Set())}>
                  {tx('إلغاء التحديد', 'Clear selection')}
                </button>
              </div>
            </div>
            <div className="max-h-[430px] overflow-auto rounded-2xl border border-slate-200">
              <table className="w-full min-w-[1250px] text-xs">
                <thead className="sticky top-0 z-10 bg-slate-900 text-white">
                  <tr>
                    <th className="p-3 text-start">{tx('تأكيد', 'Confirm')}</th>
                    <th className="p-3 text-start">{tx('السطر / التاريخ', 'Row / date')}</th>
                    <th className="p-3 text-start">{tx('المطابقة', 'Match')}</th>
                    <th className="p-3 text-start">{tx('المندوب', 'Driver')}</th>
                    <th className="p-3 text-start">{tx('المركبة', 'Vehicle')}</th>
                    <th className="p-3 text-start">{tx('المحطة والوقود', 'Station & fuel')}</th>
                    <th className="p-3 text-start">{tx('الكمية', 'Liters')}</th>
                    <th className="p-3 text-start">{tx('المبلغ', 'Amount')}</th>
                    <th className="p-3 text-start">{tx('المرجع', 'Reference')}</th>
                    <th className="p-3 text-start">{tx('المراجعة', 'Review')}</th>
                  </tr>
                </thead>
                <tbody>
                  {previewRows.map((row) => {
                    const valid = Boolean(row.driverId && row.vehicleId && row.date && row.totalCost > 0 && !row.errors?.length);
                    const matched = row.driverId && row.vehicleId;
                    return <tr key={row.rowKey} className={`border-t border-slate-100 ${valid ? 'bg-white' : 'bg-rose-50/50'}`}>
                      <td className="p-3">
                        <input type="checkbox" disabled={!valid} checked={confirmedRows.has(row.rowKey)}
                          onChange={(event) => setConfirmedRows((current) => {
                            const next = new Set(current);
                            if (event.target.checked) next.add(row.rowKey); else next.delete(row.rowKey);
                            return next;
                          })} />
                      </td>
                      <td className="p-3"><strong dir="ltr">#{row.sourceRow}</strong><div className="font-mono text-slate-500" dir="ltr">{row.date || row.periodEnd || '—'}</div></td>
                      <td className="p-3"><span className={`rounded-full px-2 py-1 font-bold ${matched ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>
                        {matched ? tx('مطابق', 'Matched') : tx('غير مطابق', 'Unmatched')}
                      </span></td>
                      <td className="p-3 font-bold">{row.driverName || '—'}<div className="font-mono text-[10px] text-slate-400">{row.driverId || 'No driver ID'}</div></td>
                      <td className="p-3"><span className="font-mono font-bold" dir="ltr">{normalizeSaudiPlate(row.vehiclePlate || '') || '—'}</span><div className="font-mono text-[10px] text-slate-400">{row.vehicleId || 'No vehicle ID'}</div></td>
                      <td className="p-3">{row.gasStation || 'Aldrees'}<div className="text-slate-500">{row.fuelType || row.serviceType || '—'}</div></td>
                      <td className="p-3 font-mono" dir="ltr">{number(row.liters)} L</td>
                      <td className="p-3 font-mono font-bold" dir="ltr">{money(row.totalCost)}</td>
                      <td className="p-3 font-mono text-[11px]" dir="ltr">{row.invoiceNumber || row.transactionNumber || '—'}</td>
                      <td className="max-w-52 p-3 text-[11px] text-rose-700">{(row.errors || []).join(' • ') || (row.warnings || []).join(' • ') || '—'}</td>
                    </tr>;
                  })}
                </tbody>
              </table>
            </div>
          </>}

          <div className="flex flex-wrap justify-between gap-2 border-t border-slate-100 pt-3">
            <div className="text-[11px] leading-5 text-slate-500">
              <ShieldCheck className="me-1 inline h-4 w-4 text-emerald-600" />
              {tx('لا يُحفظ أي صف غير مؤكد. تنشأ السجلات بحالة قيد المراجعة.',
                'No unconfirmed row is saved. Imported rows are created as pending review.')}
            </div>
            <div className="flex gap-2">
              <button type="button" disabled={busy} onClick={() => setImportOpen(false)} className="rounded-xl bg-slate-100 px-4 py-2 text-xs font-bold text-slate-700">{tx('إغلاق', 'Close')}</button>
              <button type="button" disabled={busy || !confirmedRows.size || parsing} onClick={() => void importConfirmed()}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-black text-white disabled:opacity-40">
                {busy ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                {busy ? tx('جارٍ الحفظ…', 'Saving…') : tx(`اعتماد واستيراد ${confirmedRows.size}`, `Confirm & import ${confirmedRows.size}`)}
              </button>
            </div>
          </div>
        </div>
      </Modal>
    </section>
  );
};
