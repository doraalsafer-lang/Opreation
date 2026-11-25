import React, { useEffect, useRef, useState } from 'react';
import { Modal } from '../../components/common/Modal';
import { apiFetch, fetchCollectionStrict } from '../../services/dataService';
import type { FuelChip, FuelRecord } from '../../types';

interface Props {
  record: FuelRecord | null;
  onClose: () => void;
  onReconciled: () => void;
}

export const FuelReconcileModal: React.FC<Props> = ({ record, onClose, onReconciled }) => {
  const [current, setCurrent] = useState<FuelRecord | null>(null);
  const [cards, setCards] = useState<FuelChip[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [month, setMonth] = useState('');
  const [day, setDay] = useState('');
  const [balance, setBalance] = useState('');
  const [remaining, setRemaining] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const loadVersion = useRef(0);

  const load = async (id: string) => {
    const version = ++loadVersion.current;
    setLoading(true);
    setError('');
    setCurrent(null);
    try {
      const [records, chips] = await Promise.all([
        fetchCollectionStrict<FuelRecord>('fuel_records'),
        fetchCollectionStrict<FuelChip>('fuel_chips'),
      ]);
      if (version !== loadVersion.current) return;
      const item = records.find((entry) => entry.id === id);
      if (!item || item.approvalStatus === 'approved' || item.fuelAccountingVersion) {
        throw new Error('السجل غير موجود أو تمت تسويته أو اعتماده؛ يرجى تحديث القائمة');
      }
      setCurrent(item);
      setCards(chips);
      setSelectedId('');
      setMonth('');
      setDay('');
      setBalance('');
      setRemaining('');
      setConfirmed(false);
    } catch (err) {
      if (version === loadVersion.current) {
        setCurrent(null);
        setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات التسوية');
      }
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (record) void load(record.id);
    else setCurrent(null);
    return () => { loadVersion.current += 1; };
  }, [record?.id]);

  const selected = cards.find((card) => card.id === selectedId);
  const originalCard = current?.chipId ? cards.find((card) => card.id === current.chipId) : undefined;
  const availableCards = originalCard ? [originalCard] : cards;
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!current || !selectedId || !confirmed || loading) return;
    setLoading(true);
    setError('');
    try {
      const noCard = selectedId === '__none__';
      if (!noCard && !selected) throw new Error('البطاقة المحددة غير موجودة');
      const value = (input: string) => input.trim() === '' ? null : Number(input);
      const response = await apiFetch(`/api/fuel_records/${encodeURIComponent(current.id)}/reconcile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirmed,
          expectedRecordRevision: current.fuelRevision ?? 0,
          chipId: noCard ? null : selectedId,
          expectedChipVersion: noCard ? null : selected?.fuelVersion,
          monthSpent: noCard ? null : value(month),
          daySpent: noCard ? null : value(day),
          balance: !noCard && selected?.balance != null ? value(balance) : null,
          remainingBalance: !noCard && selected?.remainingBalance != null ? value(remaining) : null,
        }),
      });
      const result = await response.json() as { error?: string; details?: string };
      if (!response.ok) throw new Error(result.error || result.details || `تعذر حفظ التسوية (${response.status})`);
      onReconciled();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ التسوية');
    } finally {
      setLoading(false);
    }
  };

  const inputClass = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm';
  return (
    <Modal isOpen={!!record} onClose={onClose} title="تسوية سجل وقود قديم" maxWidth="md">
      <form onSubmit={submit} className="space-y-4 text-sm">
        <p className="rounded-xl bg-amber-50 p-3 text-amber-900">
          تحقق من البطاقة الأصلية وكشف المزود وأدخل الأرصدة الفعلية الحالية الشاملة لهذه العملية؛ لن يُخصم المبلغ مرة أخرى. إذا كانت البطاقة الأصلية موجودة فتجب تسويتها قبل تغييرها.
        </p>
        {error && <div role="alert" className="rounded-xl bg-rose-50 p-3 text-rose-700">{error}</div>}
        {current && <>
          <label className="block space-y-1">
            <span>البطاقة الأصلية بعد التحقق</span>
            <select className={inputClass} value={selectedId} onChange={(event) => {
              setSelectedId(event.target.value);
              setMonth(''); setDay(''); setBalance(''); setRemaining(''); setConfirmed(false);
            }} required>
              <option value="">اختر بعد مراجعة الإيصال</option>
              {availableCards.map((card) => <option key={card.id} value={card.id}>{card.chipNumber} - {card.driverName || card.driverId} - {card.system}</option>)}
              {!originalCard && <option value="__none__">لم تؤثر العملية على أي بطاقة متاحة حالياً</option>}
            </select>
          </label>
          {selected && <>
            <p className="text-xs text-slate-600">المسجل حالياً: شهري {selected.currentMonthSpent ?? 0}، يومي {selected.currentDaySpent ?? 0} ر.س. أدخل القيم المتحقق منها، لا مجرد الفرق.</p>
            <div className="grid grid-cols-2 gap-3">
              <label>المصروف الشهري الحالي<input className={inputClass} type="number" min="0" step="0.01" value={month} onChange={(e) => setMonth(e.target.value)} required /></label>
              <label>المصروف اليومي الحالي<input className={inputClass} type="number" min="0" step="0.01" value={day} onChange={(e) => setDay(e.target.value)} required /></label>
              {selected.balance != null && <label>الرصيد الفعلي<input className={inputClass} type="number" min="0" step="0.01" value={balance} onChange={(e) => setBalance(e.target.value)} required /></label>}
              {selected.remainingBalance != null && <label>الرصيد المتبقي الفعلي<input className={inputClass} type="number" min="0" step="0.01" value={remaining} onChange={(e) => setRemaining(e.target.value)} required /></label>}
            </div>
          </>}
          {selectedId && <label className="flex items-start gap-2">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} required />
            <span>{selectedId === '__none__' ? 'أؤكد بعد المراجعة عدم وجود بطاقة حالية يلزم تعديل رصيدها بسبب العملية.' : 'أؤكد أن البطاقة والأرصدة المدخلة تحققت منها وتشمل أثر هذه العملية.'}</span>
          </label>}
        </>}
        <div className="flex gap-2">
          <button type="button" className="rounded-lg bg-slate-100 px-4 py-2" onClick={onClose}>إغلاق</button>
          {record && error && <button type="button" className="rounded-lg bg-slate-100 px-4 py-2" disabled={loading} onClick={() => void load(record.id)}>تحديث البيانات</button>}
          <button type="submit" className="rounded-lg bg-emerald-700 px-4 py-2 text-white disabled:opacity-50" disabled={loading || !current || !selectedId || !confirmed}>
            {loading ? 'جارٍ الحفظ...' : 'تأكيد التسوية'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
