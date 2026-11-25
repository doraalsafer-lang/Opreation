import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Clock, DollarSign, FilePlus2, RefreshCw, Wallet } from 'lucide-react';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { Modal } from '../../components/common/Modal';
import { StatCard } from '../../components/common/StatCard';
import { Table, type Column } from '../../components/common/Table';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { fetchCollectionStrict } from '../../services/dataService';
import {
  createFreelancerDraft,
  FreelancerAccountingRequestError,
  recordFreelancerPayment,
  transitionFreelancerDraft,
  updateFreelancerDraft,
  type FreelancerPaymentInput,
} from '../../services/freelancerAccountingService';
import type { FreelancerEntitlement, FreelancerRental } from '../../types';
import { calculateFreelancerEntitlement, rentalRentBalance, toHalalas } from '../../utils/freelancerAccounting';
import { printFreelancerEntitlement } from '../../utils/printFreelancerEntitlement';

type Transition = 'approve' | 'reopen' | 'cancel';
type PaymentMethod = FreelancerPaymentInput['paymentMethod'];

export const FreelancerEntitlementManagement: React.FC = () => {
  const { currentUser, canAccess } = useAuth();
  const { tx, language, t } = useLanguage();
  const [records, setRecords] = useState<FreelancerEntitlement[]>([]);
  const [rentals, setRentals] = useState<FreelancerRental[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [draftOpen, setDraftOpen] = useState(false);
  const [editing, setEditing] = useState<FreelancerEntitlement | null>(null);
  const [rentalId, setRentalId] = useState('');
  const [draftMonth, setDraftMonth] = useState('');
  const [gross, setGross] = useState('');
  const [notes, setNotes] = useState('');
  const [decision, setDecision] = useState<{ record: FreelancerEntitlement; action: Transition } | null>(null);
  const [payment, setPayment] = useState<FreelancerEntitlement | null>(null);
  const [paymentDate, setPaymentDate] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('bank_transfer');
  const [paymentReference, setPaymentReference] = useState('');
  const [paymentFrozen, setPaymentFrozen] = useState(false);
  const attempts = useRef(new Map<string, FreelancerPaymentInput>());
  const uncertainAttempts = useRef(new Set<string>());
  const requestSequence = useRef(0);

  const canPrepare = canAccess(['general_manager', 'operations_manager', 'supervisor', 'freelancer_manager']);
  const canApprove = canAccess(['general_manager', 'operations_manager']);
  const refresh = useCallback(async () => {
    const sequence = ++requestSequence.current;
    try {
      const [nextRecords, nextRentals] = await Promise.all([
        fetchCollectionStrict<FreelancerEntitlement>('freelancer_entitlements'),
        fetchCollectionStrict<FreelancerRental>('freelancer_rentals'),
      ]);
      if (sequence !== requestSequence.current) return;
      setRecords(nextRecords);
      setRentals(nextRentals);
      setLoadError('');
    } catch (error) {
      if (sequence !== requestSequence.current) return;
      console.error('Error loading freelancer entitlements:', error);
      setLoadError(error instanceof Error ? error.message : 'تعذر تحميل بيانات المستحقات');
    } finally {
      if (sequence === requestSequence.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const interval = window.setInterval(() => { void refresh(); }, 9000);
    return () => { requestSequence.current++; window.clearInterval(interval); };
  }, [refresh]);

  const money = (halalas: number) => `${(halalas / 100).toLocaleString(language === 'en' ? 'en-US' : 'ar-SA', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  })} ${t('sar')}`;
  const monthRecords = records.filter((record) => !month || record.month === month);
  const sum = (items: FreelancerEntitlement[], field: 'grossHalalas' | 'netHalalas' | 'rentDeductionHalalas') =>
    items.reduce((total, item) => total + item[field], 0);
  const approved = monthRecords.filter((record) => record.status === 'approved');
  const paid = monthRecords.filter((record) => record.status === 'paid');
  const financialDataAvailable = !loading && !loadError;
  const selectedRental = rentals.find((rental) => rental.id === rentalId);
  const selectedBalance = selectedRental ? rentalRentBalance(selectedRental) : null;
  const grossHalalas = toHalalas(gross);
  const preview = selectedBalance && grossHalalas !== null && grossHalalas > 0
    ? calculateFreelancerEntitlement(grossHalalas, selectedBalance.rentDueHalalas)
    : null;

  const stale = (record: FreelancerEntitlement): boolean => {
    if (record.status !== 'draft' && record.status !== 'approved') return false;
    const rental = rentals.find((item) => item.id === record.rentalId);
    const balance = rental ? rentalRentBalance(rental) : null;
    return !rental || !balance || rental.driverId !== record.driverId ||
      balance.billedHalalas !== record.rentalBilledHalalas ||
      balance.paidHalalas !== record.rentalPaidHalalas ||
      balance.balanceHalalas !== record.rentalBalanceHalalas ||
      balance.depositHalalas !== record.rentalDepositHalalas ||
      balance.rentDueHalalas !== record.rentBalanceHalalas;
  };

  const openDraft = (record?: FreelancerEntitlement) => {
    setActionError('');
    setNotice('');
    setEditing(record || null);
    setRentalId(record?.rentalId || '');
    setDraftMonth(record?.month || month || new Date().toISOString().slice(0, 7));
    setGross(record ? (record.grossHalalas / 100).toFixed(2) : '');
    setNotes(record?.notes || '');
    setDraftOpen(true);
  };

  const saveDraft = async (event: React.FormEvent) => {
    event.preventDefault();
    setActionError('');
    if (!selectedRental?.driverId || !selectedBalance || !preview || grossHalalas === null) {
      setActionError(tx('تحقق من ارتباط السائق وصحة الأرباح ورصيد العقد؛ قد يحتاج الرصيد القديم إلى مراجعة مالية.',
        'Check the linked driver, earnings and contract balance; a historical balance may require financial review.'));
      return;
    }
    if (!financialDataAvailable) {
      setActionError(tx('حدّث البيانات قبل حفظ المستحق.', 'Refresh the data before saving.'));
      return;
    }
    setBusy(true);
    try {
      const input = { rentalId, month: draftMonth, grossAmount: grossHalalas / 100, notes };
      if (editing) await updateFreelancerDraft(editing.id, input, editing.revision);
      else await createFreelancerDraft(input);
      setDraftOpen(false);
      setNotice(tx('تم حفظ مسودة المستحق.', 'The entitlement draft was saved.'));
      await refresh();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : tx('تعذر حفظ المسودة.', 'Could not save the draft.'));
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const decide = async () => {
    if (!decision || !financialDataAvailable) return;
    setBusy(true);
    setActionError('');
    try {
      await transitionFreelancerDraft(decision.record.id, decision.action, decision.record.revision);
      setNotice(tx('تم تحديث حالة المستحق.', 'The entitlement status was updated.'));
    } catch (error) {
      setActionError(error instanceof Error ? error.message : tx('تعذر تحديث حالة المستحق.', 'Could not update the entitlement.'));
    } finally {
      setDecision(null);
      await refresh();
      setBusy(false);
    }
  };

  const openPayment = (record: FreelancerEntitlement) => {
    let previous = attempts.current.get(record.id);
    if (previous && previous.expectedRevision !== record.revision) {
      attempts.current.delete(record.id);
      uncertainAttempts.current.delete(record.id);
      previous = undefined;
    }
    setActionError('');
    setNotice('');
    setPayment(record);
    setPaymentDate(previous?.paymentDate || new Date().toISOString().slice(0, 10));
    setPaymentMethod(previous?.paymentMethod || 'bank_transfer');
    setPaymentReference(previous?.paymentReference || '');
    setPaymentFrozen(!!previous);
  };

  const submitPayment = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!payment || !financialDataAvailable) return;
    setActionError('');
    const input = attempts.current.get(payment.id) || {
      operationId: crypto.randomUUID(),
      expectedRevision: payment.revision,
      paymentDate,
      paymentMethod,
      paymentReference,
    };
    attempts.current.set(payment.id, input);
    setPaymentFrozen(true);
    setBusy(true);
    try {
      await recordFreelancerPayment(payment.id, input);
      attempts.current.delete(payment.id);
      uncertainAttempts.current.delete(payment.id);
      setPayment(null);
      setNotice(tx('تم تسجيل الصرف والخصم؛ لم يُنفذ تحويل بنكي من النظام.',
        'The payment and offset were recorded; no bank transfer was initiated.'));
      await refresh();
    } catch (error) {
      if (error instanceof FreelancerAccountingRequestError && error.status >= 400 && error.status < 500 &&
          !uncertainAttempts.current.has(payment.id)) {
        attempts.current.delete(payment.id);
        setPaymentFrozen(false);
      } else {
        uncertainAttempts.current.add(payment.id);
      }
      setActionError(error instanceof Error ? error.message : tx('تعذر تأكيد الصرف.', 'Could not confirm payment.'));
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const statusLabels = {
    draft: tx('مسودة', 'Draft'),
    approved: tx('معتمد للصرف', 'Approved'),
    paid: tx('تم تسجيل الصرف', 'Payment recorded'),
    cancelled: tx('ملغي', 'Cancelled'),
  };
  const columns: Column<FreelancerEntitlement>[] = [
    {
      header: tx('الشهر والمستند', 'Month and statement'),
      accessor: 'month',
      sortable: true,
      render: (record) => <div><strong>{record.month}</strong><div className="font-mono text-[10px] text-slate-500">{record.entitlementNumber}</div></div>,
    },
    {
      header: tx('الفريلانسر والعقد', 'Freelancer and contract'),
      accessor: 'driverName',
      render: (record) => <div><strong>{record.driverName}</strong><div className="text-[10px] text-slate-500">{record.rentalNumber} · {record.accountCode}</div></div>,
    },
    { header: tx('الأرباح', 'Earnings'), accessor: 'grossHalalas', render: (record) => money(record.grossHalalas) },
    { header: tx('خصم الإيجار', 'Rent offset'), accessor: 'rentDeductionHalalas', render: (record) => money(record.rentDeductionHalalas) },
    { header: tx('الصافي', 'Net'), accessor: 'netHalalas', render: (record) => <strong>{money(record.netHalalas)}</strong> },
    {
      header: tx('الحالة', 'Status'),
      accessor: 'status',
      render: (record) => <div>
        <span className="rounded-lg bg-slate-100 px-2 py-1 text-[10px] font-bold text-slate-700">{statusLabels[record.status]}</span>
        {stale(record) && <div className="mt-1 text-[10px] font-bold text-rose-700">{tx('تغير رصيد العقد؛ يلزم تحديث المسودة', 'Rent balance changed; refresh the draft')}</div>}
      </div>,
    },
    {
      header: tx('الإجراءات والطباعة', 'Actions and print'),
      className: 'text-end',
      render: (record) => <div className="flex flex-wrap justify-end gap-1">
        <button type="button" className="rounded-lg bg-slate-100 px-2 py-1 text-[10px] font-bold text-slate-700" onClick={() => printFreelancerEntitlement(record, 'ar')}>{tx('طباعة عربي', 'Print Arabic')}</button>
        <button type="button" className="rounded-lg bg-slate-100 px-2 py-1 text-[10px] font-bold text-slate-700" onClick={() => printFreelancerEntitlement(record, 'en')}>{tx('طباعة English', 'Print English')}</button>
        {record.status === 'draft' && canPrepare && <>
          <button type="button" disabled={busy || !financialDataAvailable} className="rounded-lg bg-blue-50 px-2 py-1 text-[10px] font-bold text-blue-700 disabled:opacity-50" onClick={() => openDraft(record)}>{tx('تعديل', 'Edit')}</button>
          <button type="button" disabled={busy || !financialDataAvailable} className="rounded-lg bg-rose-50 px-2 py-1 text-[10px] font-bold text-rose-700 disabled:opacity-50" onClick={() => setDecision({ record, action: 'cancel' })}>{tx('إلغاء', 'Cancel')}</button>
          {canApprove && <button type="button" disabled={busy || !financialDataAvailable || stale(record)} className="rounded-lg bg-emerald-50 px-2 py-1 text-[10px] font-bold text-emerald-700 disabled:opacity-50" onClick={() => setDecision({ record, action: 'approve' })}>{tx('اعتماد', 'Approve')}</button>}
        </>}
        {record.status === 'approved' && canApprove && <>
          <button type="button" disabled={busy || !financialDataAvailable} className="rounded-lg bg-amber-50 px-2 py-1 text-[10px] font-bold text-amber-700 disabled:opacity-50" onClick={() => setDecision({ record, action: 'reopen' })}>{tx('إعادة لمسودة', 'Reopen')}</button>
          <button type="button" disabled={busy || !financialDataAvailable || stale(record)} className="rounded-lg bg-emerald-600 px-2 py-1 text-[10px] font-bold text-white disabled:opacity-50" onClick={() => openPayment(record)}>{tx('تسجيل الصرف', 'Record payment')}</button>
        </>}
      </div>,
    },
  ];

  return <div className="space-y-6">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-xl font-bold text-slate-900">{tx('مستحقات الفريلانسر', 'Freelancer entitlements')}</h2>
        <p className="mt-1 text-xs text-slate-500">{tx('أرباح شهرية لكل عقد مع استقطاع الإيجار المستحق، دون رسوم تأمين.', 'Monthly earnings per contract, less rent due, with no account insurance charge.')}</p>
        <p className="mt-1 text-xs font-semibold text-slate-600">{tx('الاعتماد وتسجيل الصرف للمدير العام أو مدير التشغيل.', 'Approval and payment recording are restricted to the general or operations manager.')}</p>
      </div>
      <div className="flex gap-2">
        <button type="button" onClick={() => void refresh()} className="flex items-center gap-1 rounded-xl bg-slate-100 px-3 py-2 text-xs font-bold text-slate-700"><RefreshCw className="h-4 w-4" />{t('refresh')}</button>
        {canPrepare && <button type="button" disabled={!financialDataAvailable || busy} onClick={() => openDraft()} className="flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50"><FilePlus2 className="h-4 w-4" />{tx('إضافة مستحق', 'New entitlement')}</button>}
      </div>
    </div>
    {loadError && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-bold text-rose-800">{tx('تعذر تحديث البيانات؛ العمليات المالية متوقفة حتى نجاح التحميل.', 'Data could not be refreshed; financial actions are disabled until loading succeeds.')} {loadError}</div>}
    {actionError && !draftOpen && !payment && <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-bold text-rose-800">{actionError}</div>}
    {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-bold text-emerald-800">{notice}</div>}
    <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
      <label htmlFor="freelancer-entitlements-month">{tx('الشهر', 'Month')}</label>
      <input id="freelancer-entitlements-month" type="month" value={month} onChange={(event) => setMonth(event.target.value)} className="rounded-lg border border-slate-300 px-2 py-1" />
      <button type="button" onClick={() => setMonth('')} className="text-emerald-700 underline">{tx('كل الأشهر', 'All months')}</button>
    </div>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatCard title={tx('الأرباح المسجلة', 'Recorded earnings')} value={financialDataAvailable ? money(sum(monthRecords.filter((item) => item.status !== 'cancelled'), 'grossHalalas')) : loading ? t('loading') : tx('غير متاح', 'Unavailable')} subtitle={tx('تشمل المسودات والمعتمد والمصروف', 'Includes drafts, approved and paid')} icon={Wallet} colorScheme="blue" />
      <StatCard title={tx('معتمد ينتظر الصرف', 'Approved, awaiting payment')} value={financialDataAvailable ? money(sum(approved, 'netHalalas')) : loading ? t('loading') : tx('غير متاح', 'Unavailable')} subtitle={financialDataAvailable ? `${approved.length} ${tx('سجل', 'records')}` : ''} icon={Clock} colorScheme="amber" />
      <StatCard title={tx('الصافي المسجل صرفه', 'Net payments recorded')} value={financialDataAvailable ? money(sum(paid, 'netHalalas')) : loading ? t('loading') : tx('غير متاح', 'Unavailable')} subtitle={tx('وفق السجلات للفترة المحددة', 'Recorded for the selected period')} icon={CheckCircle2} colorScheme="emerald" />
      <StatCard title={tx('خصم الإيجار غير النقدي', 'Non-cash rent offsets')} value={financialDataAvailable ? money(sum(paid, 'rentDeductionHalalas')) : loading ? t('loading') : tx('غير متاح', 'Unavailable')} subtitle={tx('للمستحقات المسجلة صرفها فقط', 'Paid entitlements only')} icon={DollarSign} colorScheme="slate" />
    </div>
    <Table<FreelancerEntitlement>
      data={monthRecords}
      columns={columns}
      keyExtractor={(item) => item.id}
      searchPlaceholder={tx('بحث باسم الفريلانسر أو رقم العقد...', 'Search freelancer or contract...')}
      searchFilter={(item, query) => [item.driverName, item.rentalNumber, item.entitlementNumber, item.accountCode].some((value) => value.toLowerCase().includes(query))}
      exportFileName="freelancer_entitlements"
      title={tx('مستحقات الفريلانسر', 'Freelancer entitlements')}
    />

    <Modal isOpen={draftOpen} onClose={() => { if (!busy) { setDraftOpen(false); setActionError(''); } }} title={editing ? tx('تعديل مسودة المستحق', 'Edit entitlement draft') : tx('إضافة مستحق شهري', 'New monthly entitlement')} maxWidth="2xl">
      <form onSubmit={saveDraft} className="space-y-4">
        {actionError && <div role="alert" className="rounded-xl bg-rose-50 p-3 text-xs font-bold text-rose-800">{actionError}</div>}
        <label className="block text-xs font-bold text-slate-700">{tx('عقد الفريلانسر', 'Freelancer contract')} *
          <select required disabled={busy} value={rentalId} onChange={(event) => setRentalId(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 p-2 text-sm">
            <option value="">{tx('اختر العقد', 'Select contract')}</option>
            {rentals.map((rental) => <option key={rental.id} value={rental.id}>{rental.driverName} · {rental.rentalNumber} · {rental.accountCode}</option>)}
          </select>
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-xs font-bold text-slate-700">{tx('شهر الاستحقاق', 'Entitlement month')} *
            <input required disabled={busy} type="month" value={draftMonth} onChange={(event) => setDraftMonth(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 p-2 text-sm" />
          </label>
          <label className="block text-xs font-bold text-slate-700">{tx('الأرباح الشهرية (ر.س)', 'Monthly earnings (SAR)')} *
            <input required disabled={busy} type="number" min="0.01" step="0.01" value={gross} onChange={(event) => setGross(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 p-2 text-sm" />
          </label>
        </div>
        {selectedRental && (!selectedBalance || !selectedRental.driverId) && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-xs font-bold text-amber-800">{tx('العقد غير مرتبط بسائق أو رصيده غير متطابق؛ يلزم مراجعة البيانات أولاً.', 'The contract has no linked driver or has an inconsistent balance; review it first.')}</p>}
        {preview && selectedBalance && <div className="grid grid-cols-1 gap-2 rounded-xl bg-slate-50 p-3 text-xs sm:grid-cols-3">
          <div>{tx('الإيجار المستحق', 'Rent due')}<strong className="mt-1 block">{money(selectedBalance.rentDueHalalas)}</strong></div>
          <div>{tx('الخصم المتوقع', 'Expected offset')}<strong className="mt-1 block">{money(preview.rentDeductionHalalas)}</strong></div>
          <div>{tx('الصافي المتوقع', 'Expected net')}<strong className="mt-1 block">{money(preview.netHalalas)}</strong></div>
        </div>}
        <p className="text-xs text-slate-500">{tx('يحسب الحفظ الرصيد الحالي؛ يستقطع الإيجار عند تسجيل الصرف فقط.', 'Saving snapshots the current balance; rent is offset only when payment is recorded.')}</p>
        <label className="block text-xs font-bold text-slate-700">{tx('ملاحظات', 'Notes')}
          <textarea disabled={busy} maxLength={2000} value={notes} onChange={(event) => setNotes(event.target.value)} rows={2} className="mt-1 w-full rounded-xl border border-slate-300 p-2 text-sm" />
        </label>
        <div className="flex justify-end gap-2 border-t pt-3">
          <button type="button" disabled={busy} onClick={() => { setDraftOpen(false); setActionError(''); }} className="rounded-xl bg-slate-100 px-4 py-2 text-xs font-bold">{t('cancel')}</button>
          <button type="submit" disabled={busy || !financialDataAvailable || !preview || !selectedRental?.driverId} className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">{busy ? t('loading') : tx('حفظ المسودة', 'Save draft')}</button>
        </div>
      </form>
    </Modal>

    <ConfirmDialog
      isOpen={!!decision}
      onClose={() => { if (!busy) setDecision(null); }}
      onConfirm={() => { void decide(); }}
      loading={busy}
      variant={decision?.action === 'cancel' ? 'danger' : 'primary'}
      title={decision?.action === 'approve' ? tx('اعتماد المستحق', 'Approve entitlement') : decision?.action === 'reopen' ? tx('إعادة المستحق لمسودة', 'Reopen entitlement') : tx('إلغاء المسودة', 'Cancel draft')}
      message={decision?.action === 'approve'
        ? tx('سيُعتمد المستحق دون تسجيل صرف أو خصم حتى تنفيذ خطوة الصرف.', 'Approval does not record payment or offset rent until the payment step.')
        : decision?.action === 'reopen'
          ? tx('ستعود المسودة للتعديل، ويلزم اعتمادها مجدداً قبل الصرف.', 'The record will become editable and must be approved again before payment.')
          : tx('سيُلغى السجل وتبقى بياناته للتدقيق.', 'The draft will be cancelled and retained for audit.')}
    />

    <Modal isOpen={!!payment} onClose={() => { if (!busy) { setPayment(null); setActionError(''); } }} title={tx('تسجيل صرف مستحق الفريلانسر', 'Record freelancer entitlement payment')} maxWidth="md">
      {payment && <form onSubmit={submitPayment} className="space-y-4">
        {actionError && <div role="alert" className="rounded-xl bg-rose-50 p-3 text-xs font-bold text-rose-800">{actionError}<p className="mt-1">{paymentFrozen
          ? tx('يمكن إعادة المحاولة بنفس البيانات أو إغلاق النافذة وتحديث حالة السجل.', 'Retry with the same details, or close and refresh the record status.')
          : tx('صحح البيانات أو أغلق النافذة وحدّث حالة السجل.', 'Correct the details, or close and refresh the record status.')}</p></div>}
        <p className="rounded-xl bg-amber-50 p-3 text-xs font-bold text-amber-800">{tx('تسجيل محاسبي فقط؛ لا ينفذ النظام تحويلاً بنكياً. تحقق من دفع الصافي قبل التأكيد.', 'Ledger entry only; the system does not initiate a bank transfer. Verify the net payment before confirming.')}</p>
        <div className="rounded-xl bg-slate-50 p-3 text-xs font-bold">{payment.entitlementNumber}<br />{tx('خصم الإيجار', 'Rent offset')}: {money(payment.rentDeductionHalalas)}<br />{tx('الصافي', 'Net')}: {money(payment.netHalalas)}</div>
        <label className="block text-xs font-bold">{tx('تاريخ الصرف', 'Payment date')} *
          <input required disabled={busy || paymentFrozen} type="date" max={new Date().toISOString().slice(0, 10)} value={paymentDate} onChange={(event) => setPaymentDate(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 p-2" />
        </label>
        {payment.netHalalas > 0 ? <label className="block text-xs font-bold">{tx('طريقة الصرف', 'Payment method')} *
          <select disabled={busy || paymentFrozen} value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value as PaymentMethod)} className="mt-1 w-full rounded-xl border border-slate-300 p-2">
            <option value="bank_transfer">{tx('تحويل بنكي', 'Bank transfer')}</option><option value="cash">{tx('نقدي', 'Cash')}</option><option value="cheque">{tx('شيك', 'Cheque')}</option>
          </select>
        </label> : <p className="text-xs text-slate-600">{tx('لا يوجد مبلغ نقدي للصرف؛ ستسجل العملية كخصم إيجار فقط.', 'There is no net cash payment; this will be recorded as a rent offset only.')}</p>}
        <label className="block text-xs font-bold">{tx('مرجع الصرف', 'Payment reference')}
          <input disabled={busy || paymentFrozen} maxLength={200} value={paymentReference} onChange={(event) => setPaymentReference(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 p-2" />
        </label>
        <div className="flex justify-end gap-2 border-t pt-3">
          <button type="button" disabled={busy} onClick={() => { setPayment(null); setActionError(''); void refresh(); }} className="rounded-xl bg-slate-100 px-4 py-2 text-xs font-bold">{t('cancel')}</button>
          <button type="submit" disabled={busy || !financialDataAvailable} className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">{busy ? t('loading') : tx('تأكيد تسجيل الصرف', 'Confirm payment entry')}</button>
        </div>
      </form>}
    </Modal>
  </div>;
};
