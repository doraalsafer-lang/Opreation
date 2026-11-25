import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, FileSpreadsheet, Trash2 } from 'lucide-react';
import { Modal } from '../../components/common/Modal';
import { useLanguage } from '../../context/LanguageContext';
import type {
  DriverPerformanceInput, DriverPerformanceRecord, PerformanceContract, PerformanceDriver, PerformancePlatform,
} from '../../types/driverPerformance';
import { findExistingPerformanceOverlaps, findInputPerformanceOverlaps } from '../../utils/driverPerformance';
import {
  MAX_PERFORMANCE_IMPORT_ROWS,
  parsePerformanceCsv,
  type PerformanceCsvResult,
} from '../../utils/driverPerformanceCsv';

interface Props {
  isOpen: boolean;
  drivers: PerformanceDriver[];
  platforms: PerformancePlatform[];
  contracts: PerformanceContract[];
  records: DriverPerformanceRecord[];
  busy: boolean;
  ready: boolean;
  error: string;
  onClose: () => void;
  onImport: (records: DriverPerformanceInput[]) => void;
  onDelete: (record: DriverPerformanceRecord) => void;
}

export const PerformanceImportModal: React.FC<Props> = ({
  isOpen, drivers, platforms, contracts, records, busy, ready, error, onClose, onImport, onDelete,
}) => {
  const { tx, language } = useLanguage();
  const [fileName, setFileName] = useState('');
  const [preview, setPreview] = useState<PerformanceCsvResult | null>(null);
  const [fileError, setFileError] = useState('');
  const readSequence = useRef(0);

  useEffect(() => {
    if (!isOpen) return;
    setFileName('');
    setPreview(null);
    setFileError('');
    return () => { readSequence.current++; };
  }, [isOpen]);

  const loadFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const sequence = ++readSequence.current;
    setFileName(file.name);
    setPreview(null);
    setFileError('');
    if (file.size > 5 * 1024 * 1024) {
      setFileError(tx('حجم الملف يتجاوز 5 ميجابايت.', 'The file exceeds 5 MB.'));
      return;
    }
    if (!file.name.toLowerCase().endsWith('.csv')) {
      setFileError(tx('اختر ملف CSV محفوظاً بترميز UTF-8.', 'Choose a UTF-8 CSV file.'));
      return;
    }
    try {
      const text = await file.text();
      if (sequence !== readSequence.current) return;
      if (text.includes('\uFFFD')) {
        setFileError(tx('تعذر قراءة النص؛ احفظ الملف بترميز UTF-8.', 'Could not decode the file; save it as UTF-8.'));
        return;
      }
      setPreview(parsePerformanceCsv(text, drivers, platforms, contracts, language));
    } catch (readError) {
      if (sequence !== readSequence.current) return;
      setFileError(readError instanceof Error ? readError.message : tx('تعذر قراءة الملف.', 'Could not read the file.'));
    }
  };

  const inputs = preview?.inputs || [];
  const internal = findInputPerformanceOverlaps(inputs);
  const conflicts = findExistingPerformanceOverlaps(inputs, records);
  const missingDrivers = inputs.filter((input) => !drivers.some((driver) => driver.id === input.driverId));
  const missingAssociations = inputs.filter((input) =>
    (input.platformId && !platforms.some((platform) => platform.id === input.platformId)) ||
    (input.contractId && !contracts.some((contract) => contract.id === input.contractId && contract.platformId === input.platformId)));
  const uniqueConflicts = [...new Map(conflicts.map((conflict) => [conflict.existing.id, conflict])).values()];
  const canImport = !!preview && !preview.issues.length && inputs.length > 0 &&
    inputs.length <= MAX_PERFORMANCE_IMPORT_ROWS && !internal.length && !conflicts.length &&
    !missingDrivers.length && !missingAssociations.length && !busy && ready;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={tx('استيراد أداء المناديب من CSV', 'Import driver performance CSV')} maxWidth="4xl">
      <div className="space-y-4">
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm leading-6 text-blue-900">
          {tx(
            'استخدم القالب الموحّد للإدخال الجديد. أدخل مؤشرات الفترة والتواريخ بصيغة YYYY-MM-DD، واكتب 0 للقيمة الصفرية. حدد المنصة والعقد بالمعرف أو الاسم أو الرقم. اترك أعمدة «يحسبها النظام» فارغة؛ تظهر النتائج في اللوحة بعد الحفظ. النسب الفارغة غير متاحة وقد تمنع التقييم، وتُمنع الفترات المتداخلة.',
            'Use the unified template for new records. Enter period metrics and YYYY-MM-DD dates, using 0 for zero. Identify platforms and contracts by ID, name or number. Leave the automatic-result columns blank; results appear on the dashboard after saving. Blank rates are unavailable and may prevent scoring; overlapping periods are rejected.',
          )}
          <div className="mt-1 text-xs">{tx(`الحد الأقصى ${MAX_PERFORMANCE_IMPORT_ROWS} سجل في الملف، بترميز UTF-8.`, `Up to ${MAX_PERFORMANCE_IMPORT_ROWS} records per UTF-8 file.`)}</div>
        </div>
        <label className="flex cursor-pointer flex-wrap items-center gap-3 rounded-xl border-2 border-dashed border-slate-300 p-4 text-sm font-bold text-slate-700 hover:border-emerald-500">
          <FileSpreadsheet className="h-6 w-6 text-emerald-700" />
          <span>{fileName || tx('اختر ملف CSV للمعاينة', 'Choose a CSV file to preview')}</span>
          <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(event) => { void loadFile(event); }} disabled={busy} />
        </label>
        {fileError && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm font-bold text-rose-800">{fileError}</p>}
        {preview && <div className="space-y-3">
          <p className="text-sm font-bold text-slate-700">
            {tx('سجلات صالحة للمعاينة', 'Valid preview rows')}: {inputs.length}
            {' • '}{tx('صفوف فارغة متجاوزة', 'Empty rows skipped')}: {preview.skippedBlankRows}
          </p>
          {preview.issues.length > 0 && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">
            <p className="font-bold">{tx('صحح أخطاء الملف قبل الحفظ؛ لن يُحفظ أي صف جزئياً.', 'Fix the file errors before saving; no rows will be partially saved.')} ({preview.issues.length})</p>
            <ul className="mt-2 max-h-40 list-inside list-disc overflow-auto">
              {preview.issues.slice(0, 50).map((issue, index) => <li key={`${issue.line}-${index}`}>
                {issue.line ? `${tx('السطر', 'Line')} ${issue.line}: ` : ''}{issue.message}
              </li>)}
            </ul>
            {preview.issues.length > 50 && <p>{tx('توجد أخطاء إضافية؛ صحح الظاهر ثم أعد رفع الملف.', 'There are more errors; fix those shown and upload again.')}</p>}
          </div>}
          {internal.length > 0 && <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            <p className="font-bold">{tx('تداخل بين فترات داخل الملف؛ صحح الملف ثم أعد رفعه.', 'Periods overlap within the file; correct it and upload again.')}</p>
            <p>{internal.slice(0, 20).map(([first, second]) => `${preview.lineNumbers[first]} / ${preview.lineNumbers[second]}`).join(' • ')}</p>
          </div>}
          {uniqueConflicts.length > 0 && <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            <p className="flex items-center gap-2 font-bold"><AlertTriangle className="h-4 w-4" />
              {tx('فترات متداخلة مع سجلات محفوظة؛ يمكنك حذف السجل القديم بعد التأكيد.', 'Periods overlap saved records; you may confirm deletion of the old records.')}
            </p>
            <ul className="mt-2 max-h-44 space-y-2 overflow-auto">{uniqueConflicts.map(({ existing, inputIndex }) => <li key={existing.id} className="flex flex-wrap items-center justify-between gap-2">
              <span>{existing.driverName} • <span dir="ltr">{existing.periodStart} — {existing.periodEnd}</span> • {tx('سطر الملف', 'File line')} {preview.lineNumbers[inputIndex]}</span>
              <button type="button" disabled={busy || !ready} onClick={() => onDelete(existing)} className="inline-flex items-center gap-1 font-bold text-rose-700">
                <Trash2 className="h-4 w-4" />{tx('حذف السجل القديم', 'Delete old record')}
              </button>
            </li>)}</ul>
          </div>}
          {missingDrivers.length > 0 && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm font-bold text-rose-800">
            {tx('أحد المناديب لم يعد موجوداً؛ حدّث القالب والملف.', 'A driver no longer exists; update the template and file.')}
          </p>}
          {missingAssociations.length > 0 && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm font-bold text-rose-800">
            {tx('تغيرت منصة أو عقد في الملف؛ حدّث البيانات وأعد رفع الملف.', 'A platform or contract in the file changed; refresh and upload the file again.')}
          </p>}
          {inputs.length > 0 && <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[1400px] text-xs">
              <thead className="bg-slate-50 text-slate-700"><tr>
                {[tx('السطر', 'Line'), tx('المندوب', 'Driver'), tx('المنصة', 'Platform'), tx('العقد', 'Contract'),
                  tx('الفترة', 'Period'), tx('الساعات', 'Hours'),
                  tx('الطلبات', 'Orders'), tx('التأخير', 'Delay'), tx('كم', 'Km'), tx('المخالفات', 'Violations'),
                  tx('التوصيل %', 'Delivery %'), tx('الاستلام %', 'Acceptance %'),
                  tx('ملاحظات', 'Notes'), tx('تعليمات التحسين', 'Improvement instructions')]
                  .map((label) => <th className="p-2 text-start" key={label}>{label}</th>)}
              </tr></thead>
              <tbody>{inputs.slice(0, 10).map((item, index) => <tr key={`${preview.lineNumbers[index]}-${item.driverId}`} className="border-t border-slate-100">
                <td className="p-2">{preview.lineNumbers[index]}</td>
                <td className="p-2 font-bold">{drivers.find((driver) => driver.id === item.driverId)?.fullName || item.driverId}</td>
                <td className="p-2">{platforms.find((platform) => platform.id === item.platformId)?.name || '—'}</td>
                <td className="p-2">{contracts.find((contract) => contract.id === item.contractId)?.contractNumber || (item.contractId || '—')}</td>
                <td className="p-2" dir="ltr">{item.periodStart} — {item.periodEnd}</td>
                <td className="p-2">{item.workingHours}</td><td className="p-2">{item.orders}</td>
                <td className="p-2">{item.delayMinutes}</td><td className="p-2">{item.distanceKm}</td><td className="p-2">{item.violations}</td>
                <td className="p-2">{item.deliveryRate === null ? '—' : `${item.deliveryRate}%`}</td>
                <td className="p-2">{item.acceptanceRate === null ? '—' : `${item.acceptanceRate}%`}</td>
                <td className="max-w-56 whitespace-pre-wrap break-words p-2">{item.notes || '—'}</td>
                <td className="max-w-56 whitespace-pre-wrap break-words p-2">{item.improvementInstructions || '—'}</td>
              </tr>)}</tbody>
            </table>
            {inputs.length > 10 && <p className="p-2 text-xs text-slate-500">{tx('المعاينة تعرض أول 10 سجلات.', 'The preview shows the first 10 records.')}</p>}
          </div>}
        </div>}
        {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm font-bold text-rose-800">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" disabled={busy} onClick={onClose} className="rounded-xl bg-slate-100 px-4 py-2 text-sm font-bold text-slate-700">{tx('إغلاق', 'Close')}</button>
          <button type="button" disabled={!canImport} onClick={() => onImport(inputs)} className="rounded-xl bg-emerald-700 px-5 py-2 text-sm font-bold text-white disabled:opacity-50">
            {busy ? tx('جارٍ الاستيراد...', 'Importing...') : tx('حفظ جميع السجلات', 'Save all records')}
          </button>
        </div>
      </div>
    </Modal>
  );
};
