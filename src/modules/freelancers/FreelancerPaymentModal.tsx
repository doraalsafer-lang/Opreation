import React, { useState, useEffect, useRef } from 'react';
import {
  Banknote,
  User,
  Calendar,
  CreditCard,
  Building,
  Receipt,
  ShieldCheck,
  CheckCircle2,
} from 'lucide-react';
import { Modal } from '../../components/common/Modal';
import { FinancialAuditBanner } from '../../components/common/FinancialOperatorBadge';
import {
  FreelancerPayment,
  FreelancerRental,
  SupervisorAccountPackage,
} from '../../types';
import { fetchCollectionStrict } from '../../services/dataService';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { rentalRentBalance, toHalalas } from '../../utils/freelancerAccounting';
import { FreelancerAccountingRequestError, type RentCollectionInput } from '../../services/freelancerAccountingService';
import {
  clearPendingFreelancerCollection,
  readPendingFreelancerCollection,
  savePendingFreelancerCollection,
} from '../../services/pendingFreelancerCollection';

interface FreelancerPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (paymentData: Partial<FreelancerPayment>, expectedRentDueHalalas?: number) => Promise<void>;
  preselectedRentalId?: string;
  preselectedPackageId?: string;
}

export const FreelancerPaymentModal: React.FC<FreelancerPaymentModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
  preselectedRentalId,
  preselectedPackageId,
}) => {
  const { tx } = useLanguage();
  const { currentUser } = useAuth();

  const [rentals, setRentals] = useState<FreelancerRental[]>([]);
  const [packages, setPackages] = useState<SupervisorAccountPackage[]>([]);

  const [payerType, setPayerType] = useState<'freelancer_driver' | 'field_supervisor'>(
    preselectedPackageId ? 'field_supervisor' : 'freelancer_driver'
  );
  const [rentalId, setRentalId] = useState(preselectedRentalId || '');
  const [packageId, setPackageId] = useState(preselectedPackageId || '');
  const [amount, setAmount] = useState<number>(850);
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().slice(0, 10));
  const [paymentMethod, setPaymentMethod] = useState<RentCollectionInput['paymentMethod']>('bank_transfer');
  const [bankName, setBankName] = useState('مصرف الراجحي');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [metadataReady, setMetadataReady] = useState(false);
  const [retryLocked, setRetryLocked] = useState(false);
  const [resolved, setResolved] = useState(false);
  const requestId = useRef('');
  const pendingCollection = useRef<RentCollectionInput | null>(null);
  const uncertainCollection = useRef(false);

  const restorePending = (pending: RentCollectionInput) => {
    pendingCollection.current = pending;
    uncertainCollection.current = true;
    setPayerType('freelancer_driver');
    setRentalId(pending.rentalId);
    setAmount(pending.amount);
    setPaymentDate(pending.paymentDate);
    setPaymentMethod(pending.paymentMethod);
    setBankName(pending.bankName);
    setReferenceNumber(pending.referenceNumber);
    setNotes(pending.notes);
    setRetryLocked(true);
  };

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    let pending: RentCollectionInput | null;
    try {
      if (!currentUser?.id) throw new Error('Missing user');
      pending = readPendingFreelancerCollection(window.localStorage, currentUser.id);
    } catch (error) {
      console.error('Could not read the pending rent collection:', error);
      pendingCollection.current = null;
      setRetryLocked(false);
      setMetadataReady(false);
      setLoadError(tx('تعذر قراءة سجل التحصيل المعلق؛ راجع الإدارة المالية قبل تسجيل تحصيل جديد.',
        'Could not read the pending collection record; consult finance before recording another collection.'));
      return;
    }
    if (pending) {
      restorePending(pending);
    } else {
      pendingCollection.current = null;
      requestId.current = crypto.randomUUID();
      uncertainCollection.current = false;
      setRetryLocked(false);
    }
    setResolved(false);
    setMetadataReady(false);
    setLoadError('');
    setSaveError(pending ? tx('لم يتأكد تسجيل التحصيل السابق؛ تحقق من السند أو أعد المحاولة بالبيانات نفسها.', 'The previous collection was not confirmed; verify the receipt or retry with the same details.') : '');
    async function loadMeta() {
      const [rList, pList] = await Promise.all([
        fetchCollectionStrict<FreelancerRental>('freelancer_rentals'),
        fetchCollectionStrict<SupervisorAccountPackage>('supervisor_account_packages'),
      ]);
      if (!active) return;
      setRentals(rList);
      setPackages(pList);
      setMetadataReady(true);

      if (pending) {
        return;
      } else if (preselectedRentalId) {
        setRentalId(preselectedRentalId);
        setPayerType('freelancer_driver');
        const r = rList.find((item) => item.id === preselectedRentalId);
        if (r) setAmount((rentalRentBalance(r)?.rentDueHalalas ?? 0) / 100);
      } else if (preselectedPackageId) {
        setPackageId(preselectedPackageId);
        setPayerType('field_supervisor');
        const p = pList.find((item) => item.id === preselectedPackageId);
        if (p) setAmount(p.supervisorBalanceDue > 0 ? p.supervisorBalanceDue : p.totalWholesaleDue);
      } else if (rList.length > 0 && !rentalId) {
        setRentalId(rList[0].id);
        setAmount((rentalRentBalance(rList[0])?.rentDueHalalas ?? 0) / 100);
      }
    }
    void loadMeta().catch((error) => {
      if (!active) return;
      console.error('Error loading freelancer rent balances:', error);
      setLoadError(tx('تعذر تحميل أرصدة الإيجار؛ لا يمكن تسجيل التحصيل.', 'Could not load rent balances; collection is unavailable.'));
    });
    return () => { active = false; };
  }, [isOpen, preselectedRentalId, preselectedPackageId, currentUser?.id]);

  const handleRentalSelect = (rId: string) => {
    setRentalId(rId);
    const r = rentals.find((item) => item.id === rId);
    if (r) {
      setAmount((rentalRentBalance(r)?.rentDueHalalas ?? 0) / 100);
    }
  };

  const handlePackageSelect = (pkgId: string) => {
    setPackageId(pkgId);
    const p = packages.find((item) => item.id === pkgId);
    if (p) {
      setAmount(p.supervisorBalanceDue > 0 ? p.supervisorBalanceDue : p.totalWholesaleDue);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError('');
    if (!currentUser?.id) {
      setSaveError(tx('تعذر تحديد المستخدم الحالي.', 'Could not identify the current user.'));
      return;
    }
    try {
      const stored = readPendingFreelancerCollection(window.localStorage, currentUser.id);
      if (stored && stored.id !== pendingCollection.current?.id) {
        restorePending(stored);
        setSaveError(tx('يوجد تحصيل سابق بانتظار التأكيد؛ تحقق من السند أو أعد المحاولة بالبيانات نفسها.',
          'A previous collection is awaiting confirmation; verify its receipt or retry with the same details.'));
        return;
      }
    } catch (error) {
      console.error('Could not read the pending rent collection:', error);
      setSaveError(tx('تعذر قراءة سجل التحصيل المعلق؛ لم يُرسل التحصيل. راجع الإدارة المالية.',
        'Could not read the pending collection record; nothing was submitted. Consult finance.'));
      return;
    }
    const selectedRental = rentals.find((r) => r.id === rentalId);
    const balance = selectedRental ? rentalRentBalance(selectedRental) : null;
    const amountHalalas = toHalalas(amount);
    if (!pendingCollection.current && payerType === 'freelancer_driver' && (!balance || amountHalalas === null ||
        amountHalalas <= 0 || amountHalalas > balance.rentDueHalalas)) {
      setSaveError(tx('تحقق من رصيد العقد والمبلغ؛ قد يحتاج الرصيد القديم إلى مراجعة مالية.',
        'Check the contract balance and amount; a historical balance may require financial review.'));
      return;
    }
    setLoading(true);

    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    const payNum = `RCP-RNT-${new Date().getFullYear()}-${randomSuffix}`;
    const fraudCode = `SEC-RCP-${Math.floor(100000 + Math.random() * 900000)}`;

    let payerName = '';
    let payerId = '';
    let payerPhone = '';
    let payerIqama = '';
    let selectedRentalNumber = '';
    let selectedPackageNumber = '';

    if (payerType === 'freelancer_driver') {
      const selRental = rentals.find((r) => r.id === rentalId);
      payerName = selRental?.driverName || 'كابتن فريلانسر';
      payerId = selRental?.driverId || 'drv';
      payerPhone = selRental?.driverPhone || '';
      payerIqama = selRental?.driverIqama || '';
      selectedRentalNumber = selRental?.rentalNumber || '';
    } else {
      const selPkg = packages.find((p) => p.id === packageId);
      payerName = selPkg?.supervisorName || 'مشرف ميداني';
      payerId = selPkg?.supervisorId || 'sup';
      payerPhone = selPkg?.supervisorPhone || '';
      selectedPackageNumber = selPkg?.packageNumber || '';
    }

    const paymentData: Partial<FreelancerPayment> = {
      id: requestId.current,
      paymentNumber: payNum,
      rentalId: payerType === 'freelancer_driver' ? rentalId : undefined,
      rentalNumber: payerType === 'freelancer_driver' ? selectedRentalNumber : undefined,
      packageId: payerType === 'field_supervisor' ? packageId : undefined,
      packageNumber: payerType === 'field_supervisor' ? selectedPackageNumber : undefined,
      payerType,
      payerId,
      payerName,
      payerPhone,
      payerIqama,
      amount: Number(amount),
      paymentDate,
      paymentMethod,
      bankName: paymentMethod === 'bank_transfer' || paymentMethod === 'pos_network' ? bankName : undefined,
      referenceNumber: referenceNumber || undefined,
      receivedById: currentUser?.id || 'sys',
      receivedByName: currentUser?.fullName || 'المسؤول المالي',
      receivedByRole: currentUser?.role || 'operations_manager',
      fraudVerificationCode: fraudCode,
      notes,
    };
    const attempt: RentCollectionInput | null = pendingCollection.current || (payerType === 'freelancer_driver' && balance
      ? {
          id: requestId.current, rentalId, amount: Number(amount), paymentDate, paymentMethod,
          referenceNumber: referenceNumber || '',
          bankName: paymentMethod === 'bank_transfer' || paymentMethod === 'pos_network' ? bankName : '',
          notes, expectedRentDueHalalas: balance.rentDueHalalas,
        }
      : null);
    if (attempt) {
      try {
        savePendingFreelancerCollection(window.localStorage, currentUser.id, attempt);
      } catch (error) {
        console.error('Could not persist the pending rent collection:', error);
        setSaveError(tx('تعذر حفظ محاولة التحصيل بأمان؛ لم يُرسل التحصيل. تحقق من تخزين المتصفح وراجع الإدارة المالية.',
          'Could not safely save the collection attempt; nothing was submitted. Check browser storage and consult finance.'));
        setLoading(false);
        return;
      }
      pendingCollection.current = attempt;
      setRetryLocked(true);
    }
    let submitted = false;
    try {
      await onSubmit(attempt || paymentData, attempt?.expectedRentDueHalalas);
      submitted = true;
      if (attempt) clearPendingFreelancerCollection(window.localStorage, currentUser.id, attempt.id);
      pendingCollection.current = null;
      uncertainCollection.current = false;
      setRetryLocked(false);
      onClose();
    } catch (error) {
      if (attempt) {
        if (error instanceof FreelancerAccountingRequestError && error.status >= 400 && error.status < 500 && !uncertainCollection.current) {
          try {
            clearPendingFreelancerCollection(window.localStorage, currentUser.id, attempt.id);
            pendingCollection.current = null;
            setRetryLocked(false);
          } catch (storageError) {
            console.error('Could not clear the pending rent collection:', storageError);
            uncertainCollection.current = true;
            setSaveError(tx('تعذر تحديث سجل التحصيل المعلق؛ راجع الإدارة المالية قبل المتابعة.',
              'Could not update the pending collection record; consult finance before continuing.'));
            return;
          }
        } else {
          uncertainCollection.current = true;
        }
      }
      setSaveError(submitted
        ? tx('تم تسجيل التحصيل، لكن تعذر تحديث سجل الانتظار في المتصفح؛ تحقق من السند قبل تحصيل آخر.',
          'The collection was recorded, but the browser could not update the pending record; verify the receipt before another collection.')
        : attempt && uncertainCollection.current
          ? `${tx('لم يتأكد تسجيل التحصيل؛ تحقق من السند أو أعد المحاولة بالبيانات نفسها.', 'The collection was not confirmed; verify the receipt or retry with the same details.')} ${error instanceof Error ? error.message : ''}`
          : error instanceof Error ? error.message : tx('تعذر تسجيل التحصيل.', 'Could not record collection.'));
    } finally {
      setLoading(false);
    }
  };

  const verifyPendingCollection = async () => {
    const attempt = pendingCollection.current;
    if (!attempt) return;
    setLoading(true);
    try {
      const receipts = await fetchCollectionStrict<FreelancerPayment>('freelancer_payments');
      const receipt = receipts.find((item) => item.id === attempt.id);
      if (!receipt) {
        setSaveError(tx('لم يُعثر على السند بعد؛ أعد المحاولة بالبيانات نفسها للتحقق من النتيجة.', 'The receipt was not found yet; retry with the same details to confirm the outcome.'));
      } else if (receipt.rentalId !== attempt.rentalId || receipt.amount !== attempt.amount ||
          receipt.paymentDate !== attempt.paymentDate || receipt.paymentMethod !== attempt.paymentMethod ||
          (receipt.referenceNumber || '').trim() !== attempt.referenceNumber.trim() ||
          (receipt.bankName || '').trim() !== attempt.bankName.trim() ||
          (receipt.notes || '').trim() !== attempt.notes.trim()) {
        setSaveError(tx('معرف السند مرتبط ببيانات مختلفة؛ راجع الإدارة المالية.', 'The receipt ID has different details; consult finance.'));
      } else {
        if (!currentUser?.id) throw new Error('Could not identify the current user');
        clearPendingFreelancerCollection(window.localStorage, currentUser.id, attempt.id);
        pendingCollection.current = null;
        uncertainCollection.current = false;
        setRetryLocked(false);
        setSaveError('');
        setResolved(true);
      }
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : tx('تعذر التحقق من السند.', 'Could not verify the receipt.'));
    } finally {
      setLoading(false);
    }
  };

  const selectedBalance = rentalRentBalance(rentals.find((r) => r.id === rentalId) || {
    totalBilled: null, totalPaid: null, balanceDue: null,
  });

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => { if (!loading) onClose(); }}
      title={tx('تسجيل سند قبض وتحصيل إيجار حساب', 'Record Rent Payment Receipt')}
      subtitle={tx('توثيق استلام رسوم إيجار الحسابات من الكباتن الفريلانسر أو المشرفين الميدانيين', 'Collect and record rented account fees with verified digital audit')}
      maxWidth="2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {(loadError || saveError) && (
          <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-bold text-rose-800">
            {loadError || saveError}
          </div>
        )}
        {resolved && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-bold text-emerald-800">{tx('تم العثور على سند التحصيل وتأكيد تسجيله.', 'The collection receipt was found and confirmed.')}</div>}
        {/* Anti-Fraud Banner */}
        <FinancialAuditBanner
          currentUserFullName={currentUser?.fullName}
          currentUserRole={currentUser?.role}
          actionDescription={tx('يتم ربط سند القبض بهوية المستلم لمنع الاحتيال وضمان إيداع مبالغ الإيجار في حساب الشركة.', 'Rent payment receipt is cryptographically bound to the receiver.')}
        />

        <fieldset disabled={loading || retryLocked || resolved} className="space-y-4">
        {/* Payer Type Toggle */}
        <div className="flex items-center gap-2 p-1 bg-slate-100 rounded-xl">
          <button
            type="button"
            onClick={() => setPayerType('freelancer_driver')}
            className={`flex-1 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              payerType === 'freelancer_driver'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tx('تحصيل من كابتن فريلانسر (تأجير مباشر)', 'Direct Freelance Courier')}
          </button>
          <button
            type="button"
            onClick={() => setPayerType('field_supervisor')}
            className={`flex-1 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              payerType === 'field_supervisor'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {tx('تحصيل من مشرف ميداني (حزمة يوزرات)', 'Field Supervisor (Wholesale Package)')}
          </button>
        </div>

        {payerType === 'freelancer_driver' ? (
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">{tx('عقد تأجير الكابتن *', 'Target Rental Contract *')}</label>
            <select
              required
              value={rentalId}
              onChange={(e) => handleRentalSelect(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold focus:bg-white outline-hidden"
            >
              <option value="">{tx('اختر عقد التأجير...', 'Select rental...')}</option>
              {rentals.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.rentalNumber} • {r.driverName} ({r.platformName} - {r.accountCode}) • {tx('إيجار متبقٍ:', 'Rent due:')} {rentalRentBalance(r) ? (rentalRentBalance(r)!.rentDueHalalas / 100).toFixed(2) : tx('يحتاج مراجعة', 'Review required')}
                </option>
              ))}
            </select>
            {rentalId && !selectedBalance && (
              <p className="mt-1 text-xs text-amber-700">{tx('الرصيد غير متطابق أو يتضمن دفعة زائدة؛ راجعه مالياً قبل التحصيل.', 'The balance is inconsistent or overpaid; review it before collecting.')}</p>
            )}
            {selectedBalance && selectedBalance.depositHalalas > 0 && (
              <p className="mt-1 text-xs text-amber-700">{tx('التأمين التاريخي مستبعد من الإيجار المطلوب ولا يُحصّل تلقائياً.', 'The historical deposit is excluded from rent and is not collected automatically.')}</p>
            )}
          </div>
        ) : (
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">{tx('حزمة المشرف الميداني *', 'Target Supervisor Package *')}</label>
            <select
              required
              value={packageId}
              onChange={(e) => handlePackageSelect(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold focus:bg-white outline-hidden"
            >
              <option value="">{tx('اختر حزمة المشرف...', 'Select package...')}</option>
              {packages.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.packageNumber} • {p.packageName} ({p.supervisorName}) • متبقي: {p.supervisorBalanceDue} ر.س
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* Amount */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">{tx('المبلغ المحصل فعلياً (SAR) *', 'Collected Amount (SAR) *')}</label>
            <input
              type="number"
              required
              min={0.01}
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(Number(e.target.value))}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-black text-emerald-700 focus:bg-white outline-hidden"
            />
          </div>

          {/* Payment Date */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">{tx('تاريخ التحصيل والاستلام *', 'Collection Date *')}</label>
            <input
              type="date"
              required
              value={paymentDate}
              onChange={(e) => setPaymentDate(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold focus:bg-white outline-hidden"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {/* Payment Method */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">{tx('طريقة السداد *', 'Payment Method *')}</label>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as RentCollectionInput['paymentMethod'])}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold focus:bg-white outline-hidden"
            >
              <option value="bank_transfer">{tx('تحويل بنكي إلكتروني', 'Bank Transfer')}</option>
              <option value="pos_network">{tx('شبكة مدى / نقاط البيع', 'Mada POS')}</option>
              <option value="stc_pay">{tx('محفظة STC Pay / Urpay', 'STC Pay / Urpay')}</option>
              <option value="cash">{tx('تسليم نقدي مباشر (كاش)', 'Direct Cash')}</option>
            </select>
          </div>

          {/* Bank Name */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">{tx('البنك المودع فيه', 'Target Bank')}</label>
            <input
              type="text"
              value={bankName}
              onChange={(e) => setBankName(e.target.value)}
              placeholder="e.g. مصرف الراجحي"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:bg-white outline-hidden"
            />
          </div>

          {/* Reference # */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">{tx('رقم الحوالة / الإيصال', 'Transfer Ref #')}</label>
            <input
              type="text"
              value={referenceNumber}
              onChange={(e) => setReferenceNumber(e.target.value)}
              placeholder="e.g. TRX-889102"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono focus:bg-white outline-hidden"
            />
          </div>
        </div>

        {/* Notes */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">{tx('ملاحظات السداد والتسوية', 'Payment Notes')}</label>
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={tx('سداد دفعة إيجار حساب منصة جاهز لشهر أكتوبر...', 'Notes...')}
            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:bg-white outline-hidden resize-none"
          />
        </div>
        </fieldset>

        {/* Actions */}
        <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
          {retryLocked && <button type="button" disabled={loading} onClick={() => void verifyPendingCollection()} className="px-4 py-2 bg-blue-50 text-blue-700 rounded-xl text-xs font-bold disabled:opacity-50">{tx('التحقق من السند', 'Verify receipt')}</button>}
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold cursor-pointer"
          >
            {tx('إلغاء', 'Cancel')}
          </button>
          <button
            type="submit"
            disabled={loading || resolved || (!retryLocked && (!metadataReady || !!loadError || (payerType === 'freelancer_driver' && (!selectedBalance || selectedBalance.rentDueHalalas === 0))))}
            className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-colors cursor-pointer shadow-xs"
          >
            {loading ? tx('جارٍ التوثيق...', 'Processing...') : tx('إصدار سند القبض وتحديث الرصيد', 'Issue Receipt & Update Balance')}
          </button>
        </div>
      </form>
    </Modal>
  );
};
