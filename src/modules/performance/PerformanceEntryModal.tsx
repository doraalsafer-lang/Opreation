import React, { useEffect, useState } from 'react';
import { AlertTriangle, Trash2 } from 'lucide-react';
import { Modal } from '../../components/common/Modal';
import { useLanguage } from '../../context/LanguageContext';
import type {
  DriverPerformanceInput, DriverPerformanceRecord, PerformanceContract, PerformanceDriver, PerformancePlatform,
} from '../../types/driverPerformance';
import {
  isPerformanceDate, parsePerformanceInput, performanceNumberFromText, performancePercentageFromText, periodsOverlap,
} from '../../utils/driverPerformance';
import { driverPerformanceAssignment } from '../../utils/performancePlatforms';

interface Props {
  isOpen: boolean;
  editing: DriverPerformanceRecord | null;
  drivers: PerformanceDriver[];
  platforms: PerformancePlatform[];
  contracts: PerformanceContract[];
  records: DriverPerformanceRecord[];
  initialStart: string;
  initialEnd: string;
  initialPlatformId: string;
  initialContractId: string;
  busy: boolean;
  ready: boolean;
  error: string;
  onClose: () => void;
  onSave: (input: DriverPerformanceInput, existing: DriverPerformanceRecord | null) => void;
  onDelete: (record: DriverPerformanceRecord) => void;
}

const fieldClass = 'w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none';
const labelClass = 'block text-xs font-bold text-slate-700 mb-1';

export const PerformanceEntryModal: React.FC<Props> = ({
  isOpen, editing, drivers, platforms, contracts, records, initialStart, initialEnd,
  initialPlatformId, initialContractId, busy, ready, error, onClose, onSave, onDelete,
}) => {
  const { tx } = useLanguage();
  const [driverId, setDriverId] = useState('');
  const [platformId, setPlatformId] = useState('');
  const [contractId, setContractId] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [hours, setHours] = useState('');
  const [orders, setOrders] = useState('');
  const [delay, setDelay] = useState('');
  const [distance, setDistance] = useState('');
  const [violations, setViolations] = useState('');
  const [notes, setNotes] = useState('');
  const [instructions, setInstructions] = useState('');
  const [deliveryRate, setDeliveryRate] = useState('');
  const [acceptanceRate, setAcceptanceRate] = useState('');
  const [validationError, setValidationError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setDriverId(editing?.driverId || '');
    setPlatformId(editing ? editing.platformId || '' : initialPlatformId);
    setContractId(editing ? editing.contractId || '' : initialContractId);
    setStart(editing?.periodStart || initialStart);
    setEnd(editing?.periodEnd || initialEnd);
    setHours(editing ? String(editing.workingHours) : '');
    setOrders(editing ? String(editing.orders) : '');
    setDelay(editing ? String(editing.delayMinutes) : '');
    setDistance(editing ? String(editing.distanceKm) : '');
    setViolations(editing ? String(editing.violations) : '');
    setNotes(editing?.notes || '');
    setInstructions(editing?.improvementInstructions || '');
    setDeliveryRate(editing?.deliveryRate == null ? '' : String(editing.deliveryRate));
    setAcceptanceRate(editing?.acceptanceRate == null ? '' : String(editing.acceptanceRate));
    setValidationError('');
  }, [isOpen, editing?.id]);

  const conflicts = isPerformanceDate(start) && isPerformanceDate(end) && start <= end
    ? records.filter((record) => record.id !== editing?.id && record.driverId === driverId &&
      periodsOverlap(record, { periodStart: start, periodEnd: end }))
    : [];

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const parsedDeliveryRate = deliveryRate.trim() ? performancePercentageFromText(deliveryRate) : null;
    const parsedAcceptanceRate = acceptanceRate.trim() ? performancePercentageFromText(acceptanceRate) : null;
    if ((deliveryRate.trim() && parsedDeliveryRate === null) || (acceptanceRate.trim() && parsedAcceptanceRate === null)) {
      setValidationError(tx('أدخل النسب بأرقام من 0 إلى 100 أو اتركها فارغة.', 'Enter rates from 0 to 100 or leave them blank.'));
      return;
    }
    const parsed = parsePerformanceInput({
      driverId,
      platformId: platformId || null,
      contractId: contractId || null,
      periodStart: start,
      periodEnd: end,
      workingHours: performanceNumberFromText(hours),
      orders: performanceNumberFromText(orders),
      delayMinutes: performanceNumberFromText(delay),
      distanceKm: performanceNumberFromText(distance),
      violations: performanceNumberFromText(violations),
      notes,
      improvementInstructions: instructions,
      deliveryRate: parsedDeliveryRate,
      acceptanceRate: parsedAcceptanceRate,
    });
    if (!parsed.ok) {
      setValidationError(parsed.error);
      return;
    }
    if (!drivers.some((driver) => driver.id === parsed.value.driverId)) {
      setValidationError(tx('المندوب غير موجود حالياً في قاعدة البيانات.', 'The driver is no longer present in the database.'));
      return;
    }
    if (conflicts.length) {
      setValidationError(tx('عدّل الفترة أو احذف السجل المتداخل بعد التأكيد.', 'Change the period or confirm deletion of the overlapping record.'));
      return;
    }
    setValidationError('');
    onSave(parsed.value, editing);
  };

  const input = (id: string, value: string, setValue: (next: string) => void, integer = false) => (
    <input id={id} type="text" inputMode={integer ? 'numeric' : 'decimal'} className={fieldClass}
      value={value} onChange={(event) => setValue(event.target.value)} placeholder="0" required />
  );
  const availableContracts = contracts.filter((contract) => contract.platformId === platformId);
  return (
    <Modal isOpen={isOpen} onClose={onClose}
      title={editing ? tx('تعديل سجل الأداء', 'Edit performance record') : tx('إضافة سجل أداء', 'Add performance record')}
      subtitle={tx('أدخل المؤشرات العددية صراحةً. النسب اختيارية، لكن يلزم استكمالها عند احتسابها في التقييم.', 'Enter the count metrics explicitly. Rates are optional, but must be present when included in scoring.')}
      maxWidth="2xl">
      <form onSubmit={submit} noValidate className="space-y-4">
        <div>
          <label className={labelClass} htmlFor="performance-driver">{tx('المندوب', 'Driver')}</label>
          <select id="performance-driver" className={fieldClass} value={driverId} onChange={(event) => {
            const nextId = event.target.value;
            setDriverId(nextId);
            const driver = drivers.find((item) => item.id === nextId);
            if (driver) {
              const assignment = driverPerformanceAssignment(driver, platforms, contracts);
              setPlatformId(assignment.platformId || initialPlatformId);
              setContractId(assignment.platformId ? assignment.contractId || '' : initialContractId);
            }
          }} required>
            <option value="">{tx('اختر المندوب', 'Select a driver')}</option>
            {drivers.map((driver) => <option value={driver.id} key={driver.id}>{driver.fullName}{driver.iqamaNumber ? ` — ${driver.iqamaNumber}` : ''}</option>)}
          </select>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className={labelClass} htmlFor="performance-platform">{tx('منصة العمل', 'Work platform')}</label>
            <select id="performance-platform" className={fieldClass} value={platformId} onChange={(event) => {
              setPlatformId(event.target.value);
              setContractId('');
            }}>
              <option value="">{tx('غير محددة', 'Unassigned')}</option>
              {platformId && !platforms.some((platform) => platform.id === platformId) &&
                <option value={platformId}>{editing?.platformName || platformId} ({tx('غير متاحة حالياً', 'Unavailable')})</option>}
              {platforms.map((platform) => <option value={platform.id} key={platform.id}>{platform.name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelClass} htmlFor="performance-contract">{tx('عقد المنصة', 'Platform contract')}</label>
            <select id="performance-contract" className={fieldClass} value={contractId}
              onChange={(event) => setContractId(event.target.value)} disabled={!platformId}>
              <option value="">{tx('بدون عقد محدد', 'No specific contract')}</option>
              {contractId && !availableContracts.some((contract) => contract.id === contractId) &&
                <option value={contractId}>{editing?.contractNumber || contractId} ({tx('غير متاح حالياً', 'Unavailable')})</option>}
              {availableContracts.map((contract) => <option value={contract.id} key={contract.id}>
                {contract.contractNumber || contract.name || contract.id}{contract.status ? ` — ${contract.status}` : ''}
              </option>)}
            </select>
          </div>
        </div>
        <p className="text-xs text-slate-500">{tx(
          'يمكن ترك الربط فارغاً للسجلات القديمة أو عند عدم توفر عقد. تُحفظ المنصة والعقد مع الفترة ولا يُفترضان من التعيين الحالي لاحقاً.',
          'The association may be left blank for legacy records or when no contract is available. The saved period keeps its association independently of later assignments.',
        )}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className={labelClass} htmlFor="performance-start">{tx('من تاريخ', 'From date')}</label>
            <input id="performance-start" type="date" className={fieldClass} value={start} onChange={(event) => setStart(event.target.value)} required /></div>
          <div><label className={labelClass} htmlFor="performance-end">{tx('إلى تاريخ', 'To date')}</label>
            <input id="performance-end" type="date" className={fieldClass} value={end} onChange={(event) => setEnd(event.target.value)} required /></div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label className={labelClass} htmlFor="performance-hours">{tx('ساعات العمل', 'Working hours')}</label>{input('performance-hours', hours, setHours)}</div>
          <div><label className={labelClass} htmlFor="performance-orders">{tx('عدد الطلبات', 'Orders')}</label>{input('performance-orders', orders, setOrders, true)}</div>
          <div><label className={labelClass} htmlFor="performance-delay">{tx('التأخير بالدقائق', 'Delay in minutes')}</label>{input('performance-delay', delay, setDelay, true)}</div>
          <div><label className={labelClass} htmlFor="performance-distance">{tx('المسافة المقطوعة (كم)', 'Distance (km)')}</label>{input('performance-distance', distance, setDistance)}</div>
          <div><label className={labelClass} htmlFor="performance-violations">{tx('عدد المخالفات', 'Violation count')}</label>{input('performance-violations', violations, setViolations, true)}</div>
          <div><label className={labelClass} htmlFor="performance-delivery-rate">{tx('نسبة التوصيل %', 'Delivery rate %')}</label>
            <input id="performance-delivery-rate" type="text" inputMode="decimal" className={fieldClass}
              value={deliveryRate} onChange={(event) => setDeliveryRate(event.target.value)} placeholder="0–100" /></div>
          <div><label className={labelClass} htmlFor="performance-acceptance-rate">{tx('نسبة استلام الطلب %', 'Order acceptance rate %')}</label>
            <input id="performance-acceptance-rate" type="text" inputMode="decimal" className={fieldClass}
              value={acceptanceRate} onChange={(event) => setAcceptanceRate(event.target.value)} placeholder="0–100" /></div>
        </div>
        <div>
          <label className={labelClass} htmlFor="performance-notes">{tx('ملاحظات', 'Notes')}</label>
          <textarea id="performance-notes" className={fieldClass} rows={2} maxLength={2000}
            value={notes} onChange={(event) => setNotes(event.target.value)} />
        </div>
        <div>
          <label className={labelClass} htmlFor="performance-instructions">{tx('تعليمات تحسين الأداء', 'Performance improvement instructions')}</label>
          <textarea id="performance-instructions" className={fieldClass} rows={2} maxLength={2000}
            value={instructions} onChange={(event) => setInstructions(event.target.value)} />
        </div>
        {conflicts.length > 0 && <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <div className="flex items-center gap-2 font-bold"><AlertTriangle className="h-4 w-4" />
            {tx('توجد فترة متداخلة؛ عدّل التواريخ أو احذف السجل القديم بعد التأكيد.', 'An existing period overlaps; change the dates or confirm deletion of the old record.')}
          </div>
          <ul className="mt-2 space-y-2">{conflicts.map((record) => <li key={record.id} className="flex flex-wrap items-center justify-between gap-2">
            <span dir="ltr">{record.periodStart} — {record.periodEnd}</span>
            <button type="button" disabled={busy || !ready} onClick={() => onDelete(record)}
              className="inline-flex items-center gap-1 font-bold text-rose-700 hover:text-rose-900">
              <Trash2 className="h-4 w-4" />{tx('حذف السجل القديم', 'Delete old record')}
            </button>
          </li>)}</ul>
        </div>}
        {(validationError || error) && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-bold text-rose-800">{validationError || error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" disabled={busy} onClick={onClose} className="rounded-xl bg-slate-100 px-4 py-2 text-sm font-bold text-slate-700">{tx('إلغاء', 'Cancel')}</button>
          <button type="submit" disabled={busy || !ready || conflicts.length > 0} className="rounded-xl bg-emerald-700 px-5 py-2 text-sm font-bold text-white disabled:opacity-50">
            {busy ? tx('جارٍ الحفظ...', 'Saving...') : tx('حفظ السجل', 'Save record')}
          </button>
        </div>
      </form>
    </Modal>
  );
};
