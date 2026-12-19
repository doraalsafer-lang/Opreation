import React, { useState } from 'react';
import { CheckCircle2, FileSpreadsheet, Upload, X } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import type { ThreePlPeriodType } from '../../utils/driverPerformance3plCsv';
import { formatBytes } from '../../utils/fileUtils';

export type ThreePlPeriodSource = 'content' | 'filename' | 'manual' | 'fallback' | '';

export interface ThreePlPeriodPatch {
  periodType?: ThreePlPeriodType;
  date?: string;
  month?: string;
  start?: string;
  end?: string;
}

interface Props {
  busy: boolean;
  file: { name: string; size: number } | null;
  onFile: (file: File) => void;
  onClear: () => void;
  period: { type: ThreePlPeriodType; date: string; start: string; end: string };
  onPeriodChange: (patch: ThreePlPeriodPatch) => void;
  periodSource: ThreePlPeriodSource;
  periodConfirmed: boolean;
  onConfirmPeriod: () => void;
  summary: { rows: number; unlinkedRows: number; unmatchedIds: number; encoding: string; delimiter: string } | null;
  step: 1 | 2 | 3 | 4;
}

const inputClass = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm';

export const ThreePlUploadCard: React.FC<Props> = ({
  busy, file, onFile, onClear, period, onPeriodChange, periodSource, periodConfirmed, onConfirmPeriod, summary, step,
}) => {
  const { tx } = useLanguage();
  const [dragging, setDragging] = useState(false);
  const [fileError, setFileError] = useState('');

  const accept = (candidate: File | undefined) => {
    if (!candidate || busy) return;
    if (!/\.csv$/i.test(candidate.name)) {
      setFileError(tx('الملف يجب أن يكون بصيغة CSV.', 'The file must be a CSV file.'));
      return;
    }
    setFileError('');
    onFile(candidate);
  };

  const steps = [
    tx('رفع الملف', 'Upload'),
    tx('مراجعة الفترة', 'Review period'),
    tx('ربط المناديب', 'Link riders'),
    tx('الحفظ', 'Save'),
  ];
  const needsConfirmation = periodSource === 'fallback' && !periodConfirmed;
  const sourceLabel: Record<Exclude<ThreePlPeriodSource, ''>, string> = {
    content: tx('من محتوى الملف', 'From file content'),
    filename: tx('من اسم الملف', 'From file name'),
    manual: tx('معدّلة يدوياً', 'Edited manually'),
    fallback: tx('لم تُكتشف', 'Not detected'),
  };

  return (
    <div className="space-y-4 rounded-2xl border border-slate-200 bg-slate-50 p-4">
      <ol className="flex flex-wrap items-center gap-2 text-xs font-bold" aria-label={tx('خطوات رفع التقرير', 'Report upload steps')}>
        {steps.map((label, index) => {
          const number = index + 1;
          const done = number < step;
          const active = number === step;
          return <li key={label} aria-current={active ? 'step' : undefined}
            className={`inline-flex items-center gap-2 rounded-full px-3 py-1 ${active ? 'bg-emerald-700 text-white' : done ? 'bg-emerald-100 text-emerald-800' : 'bg-white text-slate-500 ring-1 ring-slate-200'}`}>
            {done ? <CheckCircle2 className="h-4 w-4" /> : <span className="font-mono">{number}</span>}{label}
          </li>;
        })}
      </ol>

      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <label
            onDragOver={(event) => { event.preventDefault(); if (!busy) setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => { event.preventDefault(); setDragging(false); accept(event.dataTransfer.files?.[0]); }}
            className={`flex min-h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed p-4 text-center transition-colors ${dragging ? 'border-emerald-500 bg-emerald-50' : 'border-slate-300 bg-white hover:border-emerald-500'} ${busy ? 'cursor-not-allowed opacity-60' : ''}`}>
            {file ? <FileSpreadsheet className="h-8 w-8 text-emerald-700" /> : <Upload className="h-8 w-8 text-emerald-700" />}
            <span className="text-sm font-bold text-slate-800">
              {file ? file.name : tx('اسحب ملف CSV هنا أو اضغط للاختيار', 'Drag a CSV file here or click to browse')}
            </span>
            <span className="text-xs text-slate-500">
              {file ? formatBytes(file.size) : tx('يتعرف النظام تلقائياً على نوع التقرير وفترته (حتى 10 ميجابايت)', 'The report type and period are detected automatically (up to 10 MB)')}
            </span>
            <input type="file" accept=".csv,text/csv" className="sr-only" disabled={busy}
              onChange={(event) => { const picked = event.target.files?.[0]; event.target.value = ''; accept(picked); }} />
          </label>
          {file && <button type="button" onClick={() => { setFileError(''); onClear(); }} disabled={busy}
            className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-slate-600 hover:text-rose-700 disabled:opacity-50">
            <X className="h-4 w-4" />{tx('إزالة الملف', 'Remove file')}
          </button>}
          {fileError && <p role="alert" className="mt-2 text-xs font-bold text-rose-700">{fileError}</p>}
        </div>

        <div className={`rounded-2xl border bg-white p-3 ${needsConfirmation ? 'border-amber-300' : 'border-slate-200'}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-bold text-slate-900">{tx('فترة التقرير', 'Report period')}</h4>
            {periodSource && <span role="status" className={`rounded-full px-2 py-1 text-[11px] font-bold ${needsConfirmation ? 'bg-amber-100 text-amber-900' : 'bg-emerald-100 text-emerald-800'}`}>
              {sourceLabel[periodSource]}
            </span>}
          </div>
          <p className="mt-1 text-xs text-slate-600">
            <span dir="ltr" className="font-mono font-bold">{period.start || '—'} — {period.end || '—'}</span>
          </p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <label className="text-xs font-bold text-slate-600">{tx('نوع الفترة', 'Period type')}
              <select value={period.type} onChange={(event) => onPeriodChange({ periodType: event.target.value as ThreePlPeriodType })} className={inputClass}>
                <option value="daily">{tx('يومي', 'Daily')}</option>
                <option value="weekly">{tx('أسبوعي', 'Weekly')}</option>
                <option value="monthly">{tx('شهري', 'Monthly')}</option>
                <option value="custom">{tx('فترة مخصصة', 'Custom range')}</option>
              </select>
            </label>
            {period.type === 'daily' && <label className="text-xs font-bold text-slate-600">{tx('التاريخ', 'Date')}
              <input type="date" value={period.date} onChange={(event) => onPeriodChange({ date: event.target.value })} className={inputClass} />
            </label>}
            {period.type === 'monthly' && <label className="text-xs font-bold text-slate-600">{tx('الشهر', 'Month')}
              <input type="month" value={period.start.slice(0, 7)} onChange={(event) => onPeriodChange({ month: event.target.value })} className={inputClass} />
            </label>}
            {(period.type === 'weekly' || period.type === 'custom') && <>
              <label className="text-xs font-bold text-slate-600">{tx('من', 'From')}
                <input type="date" value={period.start} onChange={(event) => onPeriodChange({ start: event.target.value })} className={inputClass} />
              </label>
              <label className="text-xs font-bold text-slate-600">{tx('إلى', 'To')}
                <input type="date" value={period.end} onChange={(event) => onPeriodChange({ end: event.target.value })} className={inputClass} />
              </label>
            </>}
          </div>
          {needsConfirmation && <div className="mt-3 rounded-xl bg-amber-50 p-2 text-xs text-amber-900">
            <p>{tx('لم يُعثر على تاريخ في الملف أو اسمه؛ ستُسجّل البيانات على هذه الفترة. عدّلها أو اعتمدها قبل الحفظ.',
              'No date was found in the file or its name; data will be saved to this period. Edit it or confirm it before saving.')}</p>
            <button type="button" onClick={onConfirmPeriod} className="mt-2 rounded-lg bg-amber-600 px-3 py-1 font-bold text-white">
              {tx('اعتماد هذه الفترة', 'Confirm this period')}
            </button>
          </div>}
        </div>
      </div>

      {summary && <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {[
          [tx('صفوف الملف', 'File rows'), summary.rows.toLocaleString()],
          [tx('مرتبطة بمناديب', 'Linked to drivers'), Math.max(summary.rows - summary.unlinkedRows, 0).toLocaleString()],
          [tx('معرّفات غير مرتبطة', 'Unlinked rider IDs'), summary.unmatchedIds.toLocaleString()],
          [tx('الترميز والفاصل', 'Encoding / delimiter'), `${summary.encoding} • ${summary.delimiter === ';' ? 'semicolon' : 'comma'}`],
        ].map(([label, value]) => <div key={label} className="rounded-xl border border-slate-200 bg-white px-3 py-2">
          <dt className="text-[11px] font-bold text-slate-500">{label}</dt>
          <dd className="mt-1 text-sm font-black text-slate-900">{value}</dd>
        </div>)}
      </dl>}
    </div>
  );
};
