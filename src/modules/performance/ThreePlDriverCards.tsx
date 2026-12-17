import React from 'react';
import { Printer } from 'lucide-react';
import type { DriverPerformanceSummary } from '../../types/driverPerformance';

interface Props {
  summaries: DriverPerformanceSummary[];
  selectedIds: Set<string>;
  selectedDays: number;
  busy: boolean;
  tx: (ar: string, en: string) => string;
  format: (value: number | null | undefined, decimals?: number) => string;
  formatRate: (value: number | null | undefined) => string;
  missingWeightedRates: (summary: DriverPerformanceSummary) => boolean;
  onToggle: (driverId: string, selected: boolean) => void;
  onPrint: (summary: DriverPerformanceSummary) => void;
}

const Metric: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div className="flex min-w-0 flex-col items-center rounded-xl bg-white/80 px-3 py-2 text-center">
    <div className="min-h-4 text-[11px] font-bold leading-4 text-slate-500">{label}</div>
    <div className="mt-1 w-full whitespace-nowrap font-mono text-sm font-extrabold tabular-nums text-slate-900">{value}</div>
  </div>
);

export const ThreePlDriverCards: React.FC<Props> = ({
  summaries, selectedIds, selectedDays, busy, tx, format, formatRate, missingWeightedRates, onToggle, onPrint,
}) => (
  <div role="region" aria-label={tx('بطاقات أداء المناديب المرتبطة بتقارير 3PL', '3PL-linked driver performance cards')}
    className="grid min-w-0 items-start gap-4 bg-slate-100/70 p-3 sm:p-4 xl:grid-cols-2">
    {summaries.map((summary) => {
      const threePlSources = summary.records.filter((record) => record.source === '3pl');
      const recordCount = threePlSources.length;
      return <article key={summary.driver.id} data-performance-driver-id={summary.driver.id}
        className="overflow-hidden rounded-2xl border border-emerald-100 bg-gradient-to-br from-white to-emerald-50/40 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 p-4">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-emerald-700"
              checked={selectedIds.has(summary.driver.id)}
              aria-label={`${tx('تحديد', 'Select')} ${summary.driver.fullName}`}
              onChange={(event) => onToggle(summary.driver.id, event.currentTarget.checked)} />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="break-words text-base font-black text-slate-900">{summary.driver.fullName}</h4>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-black ${
                  recordCount ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                }`}>{recordCount ? `3PL • ${recordCount}` : tx('بلا تقرير 3PL', 'No 3PL report')}</span>
              </div>
              <p className="mt-1 break-all text-xs text-slate-500">{summary.driver.riderId || summary.driver.iqamaNumber || summary.driver.id}</p>
            </div>
          </div>
          <button type="button" disabled={busy || summary.boundaryRecords.length > 0}
            onClick={() => onPrint(summary)}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 disabled:opacity-50">
            <Printer className="h-4 w-4" />{tx('طباعة', 'Print')}
          </button>
        </div>
        <div className="p-4">
          <div className="flex flex-wrap gap-2 text-xs font-bold text-emerald-900">
            <span data-metric="priority" className="rounded-lg bg-emerald-100 px-3 py-1.5">{tx('الأولوية', 'Priority')}: {format(summary.priority, 0)}</span>
            <span data-metric="score" className="rounded-lg bg-emerald-100 px-3 py-1.5">{tx('التقييم', 'Score')}: {summary.score === null ? '—' : `${format(summary.score)}%`}</span>
            <span className="rounded-lg bg-violet-100 px-3 py-1.5 text-violet-900">{tx('التصنيف', 'Segment')}: {summary.qualitySegment || '—'}</span>
          </div>
          {summary.boundaryRecords.length > 0 && <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">
            {tx('توجد فترة 3PL تتجاوز حدود الفلتر؛ وسّع الفترة لإكمال التقرير.', 'A 3PL period crosses the filter boundary; expand the range to complete the report.')}
          </p>}
          {!summary.boundaryRecords.length && missingWeightedRates(summary) && <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">
            {tx('هناك مؤشر نسبة ناقص في أحد تقارير 3PL.', 'A rate is missing from one of the 3PL reports.')}
          </p>}
          {summary.records.length ? <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Metric label={tx('أيام مرتبطة', 'Linked days')} value={<span dir="ltr">{format(summary.coveredDays, 0)} / {format(selectedDays, 0)}</span>} />
            <Metric label={tx('الساعات الفعلية', 'Actual hours')} value={format(summary.totals?.workingHours)} />
            <Metric label={tx('الطلبات', 'Orders')} value={format(summary.totals?.orders, 0)} />
            <Metric label={tx('التأخير دقيقة', 'Delay minutes')} value={format(summary.totals?.delayMinutes, 0)} />
            <Metric label={tx('المسافة كم', 'Distance km')} value={format(summary.totals?.distanceKm)} />
            <Metric label={tx('المخالفات', 'Violations')} value={format(summary.totals?.violations, 0)} />
            <Metric label={tx('جودة التوصيل', 'Delivery quality')} value={formatRate(summary.rates.deliveryRate)} />
            <Metric label={tx('نسبة الاستلام', 'Acceptance rate')} value={formatRate(summary.rates.acceptanceRate)} />
            <Metric label={tx('طلب / ساعة', 'Orders/hour')} value={format(summary.ordersPerHour, 2)} />
            <Metric label={tx('كم / طلب', 'Km/order')} value={format(summary.kmPerOrder, 2)} />
          </dl> : <p className="mt-4 rounded-xl bg-slate-50 px-3 py-3 text-xs font-bold text-slate-500">
            {tx('لا توجد فترة 3PL كاملة داخل النطاق المحدد.', 'No complete 3PL period falls within the selected range.')}
          </p>}
        </div>
      </article>;
    })}
  </div>
);
