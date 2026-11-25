import React, { useEffect, useState } from 'react';
import { Modal } from '../../components/common/Modal';
import { useLanguage } from '../../context/LanguageContext';
import {
  PERFORMANCE_METRICS,
  type DriverPerformanceConfig,
  type DriverPerformanceConfigInput,
  type PerformanceMetric,
} from '../../types/driverPerformance';
import { parsePerformanceConfig, performanceNumberFromText } from '../../utils/driverPerformance';

interface Props {
  isOpen: boolean;
  config: DriverPerformanceConfig | null;
  canEdit: boolean;
  busy: boolean;
  ready: boolean;
  error: string;
  onClose: () => void;
  onSave: (config: DriverPerformanceConfigInput, revision: number | null) => void;
}

type MetricStrings = Record<PerformanceMetric, string>;
const blankMetrics = (): MetricStrings => ({
  workingHours: '', orders: '', delayMinutes: '', distanceKm: '', violations: '',
  deliveryRate: '', acceptanceRate: '',
});
const inputClass = 'w-full rounded-lg border border-slate-300 px-2 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none disabled:bg-slate-100';

export const PerformanceConfigModal: React.FC<Props> = ({ isOpen, config, canEdit, busy, ready, error, onClose, onSave }) => {
  const { tx } = useLanguage();
  const [periodDays, setPeriodDays] = useState('30');
  const [weights, setWeights] = useState<MetricStrings>(blankMetrics);
  const [targets, setTargets] = useState<MetricStrings>(blankMetrics);
  const [baseRevision, setBaseRevision] = useState<number | null>(null);
  const [validationError, setValidationError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setPeriodDays(config ? String(config.periodDays) : '30');
    const nextWeights = blankMetrics();
    const nextTargets = blankMetrics();
    if (config) for (const metric of PERFORMANCE_METRICS) {
      nextWeights[metric] = String(config.weights[metric]);
      nextTargets[metric] = String(config.targets[metric]);
    }
    setWeights(nextWeights);
    setTargets(nextTargets);
    setBaseRevision(config?.revision ?? null);
    setValidationError('');
  }, [isOpen]);

  const labels: Record<PerformanceMetric, string> = {
    workingHours: tx('ساعات العمل', 'Working hours'),
    orders: tx('الطلبات', 'Orders'),
    delayMinutes: tx('التأخير بالدقائق', 'Delay minutes'),
    distanceKm: tx('المسافة بالكيلومتر', 'Distance in km'),
    violations: tx('عدد المخالفات', 'Violations'),
    deliveryRate: tx('نسبة التوصيل', 'Delivery rate'),
    acceptanceRate: tx('نسبة استلام الطلب', 'Order acceptance rate'),
  };
  const values = PERFORMANCE_METRICS.map((metric) => performanceNumberFromText(weights[metric]));
  const total = values.every((value) => value !== null)
    ? values.reduce<number>((sum, value) => sum + (value || 0), 0)
    : null;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const parsedWeights = {} as Record<PerformanceMetric, number>;
    const parsedTargets = {} as Record<PerformanceMetric, number>;
    for (const metric of PERFORMANCE_METRICS) {
      const weight = performanceNumberFromText(weights[metric]);
      const target = performanceNumberFromText(targets[metric]);
      if (weight === null || (weight > 0 && target === null) || (targets[metric].trim() && target === null)) {
        setValidationError(tx('أدخل كل الأوزان ومستهدفات المؤشرات المحتسبة؛ اكتب 0 للقيمة الصفرية.',
          'Enter every weight and target for scored metrics; use 0 for zero.'));
        return;
      }
      parsedWeights[metric] = weight;
      parsedTargets[metric] = target ?? 0;
    }
    const parsed = parsePerformanceConfig({
      periodDays: performanceNumberFromText(periodDays),
      weights: parsedWeights,
      targets: parsedTargets,
    });
    if (!parsed.ok) {
      setValidationError(parsed.error);
      return;
    }
    setValidationError('');
    onSave(parsed.value, baseRevision);
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={tx('إعدادات تقييم الأداء', 'Performance scoring settings')} maxWidth="2xl">
      <form className="space-y-4" onSubmit={submit} noValidate>
        <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-700">
          {tx(
            'تُطبّق الإعدادات الحالية على جميع التقارير، بما فيها الفترات السابقة. لا يظهر تقييم أو ترتيب قبل حفظها.',
            'The current settings apply to all reports, including past periods. No score or ranking appears until they are saved.',
          )}
        </p>
        <div>
          <label htmlFor="performance-target-days" className="mb-1 block text-xs font-bold text-slate-700">
            {tx('فترة المستهدف بالأيام', 'Target period in days')}
          </label>
          <input id="performance-target-days" type="text" inputMode="numeric" value={periodDays}
            onChange={(event) => setPeriodDays(event.target.value)} disabled={!canEdit || busy} className={`${inputClass} max-w-36`} />
          <p className="mt-1 text-xs text-slate-500">{tx('مثال: 30 يعني أن الأهداف العددية تخص 30 يوماً وتُعدل حسب الأيام المسجلة؛ مستهدفات النسب لا تتغير حسب الأيام.', 'For example, 30 means count targets are scaled to recorded days; percentage targets are not scaled.')}</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[450px] text-sm">
            <thead className="text-start text-xs text-slate-600"><tr>
              <th className="p-2 text-start">{tx('المؤشر', 'Metric')}</th>
              <th className="w-32 p-2 text-start">{tx('الوزن %', 'Weight %')}</th>
              <th className="w-40 p-2 text-start">{tx('المستهدف / الحد', 'Target / limit')}</th>
            </tr></thead>
            <tbody>{PERFORMANCE_METRICS.map((metric) => <tr key={metric} className="border-t border-slate-100">
              <th className="p-2 text-start text-slate-800">{labels[metric]}</th>
              <td className="p-2"><input aria-label={`${labels[metric]} ${tx('الوزن', 'weight')}`} type="text" inputMode="decimal"
                value={weights[metric]} disabled={!canEdit || busy} className={inputClass}
                onChange={(event) => setWeights((current) => ({ ...current, [metric]: event.target.value }))} /></td>
              <td className="p-2"><input aria-label={`${labels[metric]} ${tx('المستهدف', 'target')}`} type="text" inputMode="decimal"
                value={targets[metric]} disabled={!canEdit || busy} className={inputClass}
                onChange={(event) => setTargets((current) => ({ ...current, [metric]: event.target.value }))} /></td>
            </tr>)}</tbody>
          </table>
        </div>
        <p className="text-sm font-bold text-slate-700">{tx('مجموع الأوزان', 'Total weight')}: {total === null ? '—' : `${total.toLocaleString()}%`} / 100%</p>
        <div className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-950">
          <p>{tx('الساعات والطلبات والمسافة: تزداد النقاط حتى بلوغ المستهدف ولا تتجاوزه. يمكنك إعطاء أي منها وزناً صفرياً.', 'Hours, orders and distance earn points up to their targets. You may set any of their weights to zero.')}</p>
          <p>{tx('نسبتا التوصيل والاستلام: المستهدف من 0 إلى 100٪، وتزداد النقاط حتى بلوغه. النسبة ذات الوزن صفر لا تدخل في التقييم.', 'Delivery and acceptance targets are percentages from 0 to 100. Points increase up to the target; a zero-weight rate is not scored.')}</p>
          <p>{tx('عند تعدد الفترات يُحسب متوسط النسب مرجحاً بأيام كل فترة. إذا نقصت نسبة ذات وزن، لا يظهر تقييم المندوب حتى تُستكمل.', 'For multiple periods, rates are averaged by recorded days. A score is unavailable until every weighted rate is recorded for each period.')}</p>
          <p>{tx('التأخير والمخالفات: تنخفض نقاطهما تدريجياً حتى الصفر عند بلوغ الحد. إذا كان الحد صفراً، فأي قيمة غير صفرية تسقط نقاط المؤشر كاملة.', 'Delay and violations progressively lose points until their limits. With a zero limit, any nonzero value loses the entire component.')}</p>
          <p>{tx('يجب أن يكون وزن المخالفات أكبر من صفر حتى تؤثر على أولوية إسناد العمل.', 'The violations weight must be positive so it affects assignment priority.')}</p>
        </div>
        {(validationError || error) && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm font-bold text-rose-800">{validationError || error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" disabled={busy} onClick={onClose} className="rounded-xl bg-slate-100 px-4 py-2 text-sm font-bold text-slate-700">{tx('إغلاق', 'Close')}</button>
          {canEdit && <button type="submit" disabled={busy || !ready} className="rounded-xl bg-emerald-700 px-5 py-2 text-sm font-bold text-white disabled:opacity-50">
            {busy ? tx('جارٍ الحفظ...', 'Saving...') : tx('حفظ المعايير', 'Save settings')}
          </button>}
        </div>
      </form>
    </Modal>
  );
};
