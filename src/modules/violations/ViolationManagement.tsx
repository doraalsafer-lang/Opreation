import React, { useState, useEffect } from 'react';
import {
  ShieldAlert,
  PlusCircle,
  CreditCard,
  CheckCircle2,
  Trash2,
  Calendar,
  AlertTriangle,
  Pencil,
  Printer,
} from 'lucide-react';
import { Table, Column } from '../../components/common/Table';
import { StatCard } from '../../components/common/StatCard';
import { Modal } from '../../components/common/Modal';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { DeleteWithPasswordModal } from '../../components/common/DeleteWithPasswordModal';
import { FinancialOperatorBadge, FinancialAuditBanner } from '../../components/common/FinancialOperatorBadge';
import { ViolationRecord, ViolationStatus, Driver, DriverPayrollRecord, Vehicle, VehicleShift } from '../../types';
import {
  subscribeToCollection,
  createDocument,
  updateDocument,
  softDeleteDocumentWithPassword,
  fetchCollection,
} from '../../services/dataService';
import { logAuditAction } from '../../services/auditService';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { hasRecurringShiftSchedule, matchDriverForViolation, ShiftMatchResult } from '../../services/shiftService';
import { Clock, Sun, Moon, Sparkles, Check, Info } from 'lucide-react';
import { usePayrollDeductionItems } from '../../hooks/usePayrollDeductionItems';
import { PayrollDeductionStatus } from '../../components/common/PayrollDeductionStatus';
import { printViolation } from '../../utils/printViolation';
import { translateKnownPrintPhrase } from '../../utils/printI18n';

export const ViolationManagement: React.FC = () => {
  const { currentUser, canAccess } = useAuth();
  const { t, tx } = useLanguage();
  const deductionLedger = usePayrollDeductionItems();

  const [violations, setViolations] = useState<ViolationRecord[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [shifts, setShifts] = useState<VehicleShift[]>([]);
  const [payrolls, setPayrolls] = useState<DriverPayrollRecord[] | null>(null);
  const [payrollError, setPayrollError] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingViolation, setEditingViolation] = useState<ViolationRecord | null>(null);
  const [autoMatchEnabled, setAutoMatchEnabled] = useState(true);
  const [violationToApprove, setViolationToApprove] = useState<ViolationRecord | null>(null);
  const [approvalLoading, setApprovalLoading] = useState(false);
  const [violationToDelete, setViolationToDelete] = useState<ViolationRecord | null>(null);
  const [violationPaymentChange, setViolationPaymentChange] = useState<ViolationRecord | null>(null);
  const [paymentChangeLoading, setPaymentChangeLoading] = useState(false);

  // Form State
  const [driverId, setDriverId] = useState('');
  const [vehicleId, setVehicleId] = useState('');
  const [violationType, setViolationType] = useState('تجاوز السرعة المحددة');
  const [violationNumber, setViolationNumber] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [time, setTime] = useState('14:30'); // وقت المخالفة بالساعة والدقيقة للربط اللحظي بالوردية
  const [amount, setAmount] = useState<number>(300);
  const [notes, setNotes] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);

  // Auto match state
  const [matchResult, setMatchResult] = useState<ShiftMatchResult | null>(null);

  useEffect(() => {
    const unsub = subscribeToCollection<ViolationRecord>('violations', setViolations);
    const unsubShifts = subscribeToCollection<VehicleShift>('vehicle_shifts', setShifts);
    const unsubPayrolls = subscribeToCollection<DriverPayrollRecord>('driver_payrolls', (items) => {
      setPayrolls(items);
      setPayrollError(false);
    }, undefined, () => {
      setPayrolls(null);
      setPayrollError(true);
    });

    async function loadMeta() {
      const d = await fetchCollection<Driver>('drivers');
      setDrivers(d);
      if (d.length > 0 && !driverId) setDriverId(d[0].id);
      const v = await fetchCollection<Vehicle>('vehicles');
      setVehicles(v);
      if (v.length > 0 && !vehicleId) setVehicleId(v[0].id);
    }
    loadMeta();

    return () => {
      unsub();
      unsubShifts();
      unsubPayrolls();
    };
  }, []);

  // Automatically match driver when vehicle, date, or time changes
  useEffect(() => {
    if (!vehicleId || !date) {
      setMatchResult(null);
      return;
    }
    const currentV = vehicles.find((v) => v.id === vehicleId);
    const result = matchDriverForViolation(vehicleId, date, time, shifts, currentV);
    setMatchResult(result);
    if (autoMatchEnabled && result.matchedDriverId) {
      setDriverId(result.matchedDriverId);
    }
  }, [vehicleId, date, time, shifts, vehicles, autoMatchEnabled]);

  const openNewViolation = () => {
    setEditingViolation(null);
    setDriverId(drivers[0]?.id || '');
    setVehicleId(vehicles[0]?.id || '');
    setViolationType('تجاوز السرعة المحددة');
    setViolationNumber('');
    setDate(new Date().toISOString().slice(0, 10));
    setTime('14:30');
    setAmount(300);
    setNotes('');
    setAutoMatchEnabled(true);
    setSaveError('');
    setIsModalOpen(true);
  };

  const openEditViolation = (v: ViolationRecord) => {
    setEditingViolation(v);
    setDriverId(v.driverId);
    setVehicleId(v.vehicleId);
    setViolationType(v.violationType);
    setViolationNumber(v.violationNumber || '');
    setDate(v.date);
    setTime(v.time || '14:30');
    setAmount(v.amount);
    setNotes(v.notes || '');
    setAutoMatchEnabled(false);
    setSaveError('');
    setIsModalOpen(true);
  };

  const handleSaveViolation = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveError('');
    try {
      const matched = autoMatchEnabled && matchResult?.matchedDriverId === driverId;
      const preserveShift = !autoMatchEnabled && editingViolation?.driverId === driverId;
      const details = {
        driverId,
        vehicleId,
        violationType,
        violationNumber: violationNumber || editingViolation?.violationNumber || Math.floor(1000000000 + Math.random() * 9000000000).toString(),
        date,
        time,
        shiftId: autoMatchEnabled ? (matched ? matchResult?.matchedShift?.id : null) : preserveShift ? editingViolation?.shiftId || null : null,
        shiftType: autoMatchEnabled ? (matched ? matchResult?.shiftType : null) : preserveShift ? editingViolation?.shiftType || null : null,
        autoMatchedFromShift: autoMatchEnabled ? Boolean(matched && (
          matchResult?.confidence === 'exact' ||
          matchResult?.confidence === 'date_only' ||
          matchResult?.confidence === 'recurring_schedule')) : Boolean(preserveShift && editingViolation?.autoMatchedFromShift),
        amount: Number(amount),
        notes,
      };
      let id: string;
      if (editingViolation) {
        await updateDocument('violations', editingViolation.id, details);
        id = editingViolation.id;
      } else {
        id = await createDocument('violations', {
          ...details,
          status: 'unpaid',
          deductedFromSalary: false,
          recordedById: currentUser?.id || 'sys',
          recordedByName: currentUser?.fullName || 'مسؤول الحركة والمخالفات',
          recordedByRole: currentUser?.role || 'supervisor',
          fraudVerificationCode: `SEC-VIOL-${Math.floor(100000 + Math.random() * 900000)}`,
        });
      }
      await logAuditAction(
        currentUser,
        editingViolation ? 'UPDATE_VIOLATION' : 'RECORD_VIOLATION',
        'violations',
        id,
        `تسجيل مخالفة مرورية: ${violationType} بمبلغ ${amount} ر.س على المندوب ${driverId} (ربط وردية: ${matchResult?.shiftType || 'عادي'}) بواسطة ${currentUser?.fullName}`
      );

      setViolationNumber('');
      setNotes('');
      setIsModalOpen(false);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'تعذر حفظ المخالفة');
    } finally {
      setSaving(false);
    }
  };

  const handleApproveViolation = async () => {
    if (!violationToApprove || !currentUser) return;
    setApprovalLoading(true);
    try {
      await updateDocument('violations', violationToApprove.id, { approvalStatus: 'approved' });
      await logAuditAction(currentUser, 'APPROVE_VIOLATION', 'violations', violationToApprove.id,
        `اعتماد المخالفة المرورية رقم ${violationToApprove.violationNumber} دون تسجيل سداد`);
      setViolationToApprove(null);
    } catch (error) {
      alert(error instanceof Error ? error.message : 'تعذر اعتماد المخالفة');
    } finally {
      setApprovalLoading(false);
    }
  };

  const handleMarkPaid = async (v: ViolationRecord) => {
    await updateDocument<ViolationRecord>('violations', v.id, {
      status: 'paid',
      paidById: currentUser?.id || 'sys',
      paidByName: currentUser?.fullName || 'مسؤول السداد المالي',
      paidByRole: currentUser?.role || 'general_manager',
      paidDate: new Date().toISOString().slice(0, 10),
    });
    await logAuditAction(
      currentUser,
      'PAY_VIOLATION',
      'violations',
      v.id,
      `سداد المخالفة المرورية رقم ${v.violationNumber} بقيمة ${v.amount} ر.س بواسطة ${currentUser?.fullName}`
    );
  };

  const handlePaymentChange = async () => {
    if (!violationPaymentChange) return;
    setPaymentChangeLoading(true);
    try {
      if (violationPaymentChange.status === 'paid') {
        await updateDocument<ViolationRecord>('violations', violationPaymentChange.id, {
          status: 'unpaid',
          paidById: '',
          paidByName: '',
          paidByRole: '',
          paidDate: '',
        });
        await logAuditAction(currentUser, 'CORRECT_VIOLATION_PAYMENT', 'violations', violationPaymentChange.id,
          `تصحيح حالة سداد المخالفة رقم ${violationPaymentChange.violationNumber} إلى غير مسددة`);
      } else {
        await handleMarkPaid(violationPaymentChange);
      }
      setViolationPaymentChange(null);
    } catch (error) {
      alert(error instanceof Error ? error.message : 'تعذر تحديث حالة السداد');
    } finally {
      setPaymentChangeLoading(false);
    }
  };

  const handleDeleteConfirm = async (reason: string) => {
    if (!violationToDelete || !currentUser) return;
    const driverName = getDriverName(violationToDelete.driverId);
    await softDeleteDocumentWithPassword(
      'violations',
      violationToDelete.id,
      `مخالفة مرورية: #${violationToDelete.violationNumber || violationToDelete.id} (${driverName})`,
      violationToDelete,
      currentUser,
      reason,
      `المبلغ: ${violationToDelete.amount} ر.س • النوع: ${violationToDelete.violationType}`
    );
    await logAuditAction(
      currentUser,
      'SOFT_DELETE_VIOLATION',
      'violations',
      violationToDelete.id,
      `حذف ونقل المخالفة المرورية رقم ${violationToDelete.violationNumber} لسلة المحذوفات (${reason})`
    );
    setViolationToDelete(null);
  };

  const totalAmount = violations.reduce((acc, v) => acc + (v.amount || 0), 0);
  const unpaidAmount = violations
    .filter((v) => v.status === 'unpaid')
    .reduce((acc, v) => acc + (v.amount || 0), 0);
  const unpaidCount = violations.filter((v) => v.status === 'unpaid').length;

  const getDriverName = (dId: string) => {
    const d = drivers.find((item) => item.id === dId);
    return d ? d.fullName : dId;
  };

  const getVehiclePlate = (vId: string) => {
    const v = vehicles.find((item) => item.id === vId);
    return v ? `${v.make} (${v.plateNumber})` : vId;
  };

  const statusBadges: Record<ViolationStatus, { label: string; color: string }> = {
    unpaid: { label: 'غير مسددة', color: 'bg-rose-100 text-rose-800' },
    paid: { label: 'مسددة', color: 'bg-emerald-100 text-emerald-800' },
    under_appeal: { label: 'قيد الاعتراض', color: 'bg-amber-100 text-amber-800' },
    disputed: { label: 'نزاع', color: 'bg-purple-100 text-purple-800' },
  };

  const columns: Column<ViolationRecord>[] = [
    {
      header: 'نوع المخالفة',
      accessor: 'violationType',
      sortable: true,
      exportValue: (v, language = 'ar') => `${translateKnownPrintPhrase(v.violationType, language)} • ${v.violationNumber || v.id}`,
      render: (v) => (
        <div>
          <span className="font-extrabold text-slate-900 block text-sm">{v.violationType}</span>
          <span className="text-xs text-slate-700 font-mono font-bold tracking-wide">رقم: {v.violationNumber}</span>
        </div>
      ),
    },
    {
      header: 'الكابتن المسؤول والوردية',
      accessor: 'driverId',
      exportValue: (v) => `${getDriverName(v.driverId)} • ${getVehiclePlate(v.vehicleId)}`,
      render: (v) => (
        <div>
          <span className="font-extrabold text-slate-900 block text-sm">{getDriverName(v.driverId)}</span>
          <span className="text-xs font-semibold text-slate-700 block">{getVehiclePlate(v.vehicleId)}</span>
          {v.autoMatchedFromShift ? (
            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300 inline-flex items-center gap-1 mt-0.5">
              <Clock className="w-2.5 h-2.5 text-emerald-700" />
              <span>
                {v.shiftType === 'day_shift'
                  ? 'مقيدة بوردية صباحية (12h)'
                  : v.shiftType === 'night_shift'
                  ? 'مقيدة بوردية مسائية (12h)'
                  : 'مقيدة بوردية المركبة'}
              </span>
            </span>
          ) : v.shiftType ? (
            <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-slate-100 text-slate-700 block mt-0.5">
              وردية: {v.shiftType === 'day_shift' ? 'صباحية' : 'مسائية'}
            </span>
          ) : null}
        </div>
      ),
    },
    {
      header: 'التاريخ والوقت',
      accessor: 'date',
      sortable: true,
      exportValue: (v) => `${v.date}${v.time ? ` • ${v.time}` : ''}`,
      render: (v) => (
        <div>
          <span className="font-mono text-sm text-slate-900 font-extrabold block">{v.date}</span>
          {v.time && (
            <span className="font-mono text-xs text-slate-600 font-semibold block">
              الساعة: {v.time}
            </span>
          )}
        </div>
      ),
    },
    {
      header: 'المبلغ',
      accessor: 'amount',
      sortable: true,
      render: (v) => <span className="font-black text-slate-900 font-mono text-base">{v.amount} ر.س</span>,
    },
    {
      header: 'المسؤول المالي / المسدد',
      accessor: 'recordedByName',
      exportValue: (v) => (v.status === 'paid' && v.paidByName ? v.paidByName : v.recordedByName) || '-',
      render: (v) => (
        <FinancialOperatorBadge
          name={v.status === 'paid' && v.paidByName ? v.paidByName : v.recordedByName}
          role={v.status === 'paid' && v.paidByRole ? v.paidByRole : v.recordedByRole}
          actionTitle={v.status === 'paid' ? 'سداد مالي معتمد' : 'مسجل المخالفة'}
          verificationCode={v.fraudVerificationCode}
          variant="inline"
        />
      ),
    },
    {
      header: 'الحالة',
      accessor: 'status',
      exportValue: (v, language = 'ar') => translateKnownPrintPhrase(statusBadges[v.status]?.label || v.status, language),
      render: (v) => {
        const badge = statusBadges[v.status];
        return <span className={`px-2 py-0.5 rounded-md text-xs font-bold ${badge.color}`}>{badge.label}</span>;
      },
    },
    {
      header: 'الاعتماد',
      exportValue: (v, language = 'ar') => v.approvalStatus === 'pending'
        ? translateKnownPrintPhrase('بانتظار الاعتماد', language)
        : `${translateKnownPrintPhrase('معتمدة', language)}${v.approvedByName ? ` — ${v.approvedByName}` : ''}`,
      render: (v) => v.approvalStatus === 'pending'
        ? <span className="text-xs font-bold text-amber-700">بانتظار الاعتماد</span>
        : <span className="text-xs font-bold text-emerald-700">معتمدة{v.approvedByName ? ` — ${v.approvedByName}` : ''}</span>,
    },
    {
      header: 'الارتباط بالمسير',
      exportValue: (v, language = 'ar') => {
        if (!deductionLedger.items) return translateKnownPrintPhrase('لم يتم التحقق من حالة الاستقطاع', language);
        const item = deductionLedger.items.find((row) => row.kind === 'violation' && row.sourceId === v.id);
        if (!item) return translateKnownPrintPhrase('لا يوجد سند استقطاع مسجل', language);
        const paid = Number(item.paidAmount);
        const amount = Number(item.amount);
        const status = paid >= amount ? 'مؤكد بالكامل' : paid > 0 ? 'مؤكد جزئياً' : 'بانتظار تأكيد السداد';
        return `${translateKnownPrintPhrase(status, language)} (${paid} / ${amount} ${language === 'en' ? 'SAR' : 'ر.س'})`;
      },
      render: (v) => {
        if (!deductionLedger.items) return <span className="text-xs text-amber-700">{deductionLedger.error ? tx('تعذر تحميل حالة الاستقطاع', 'Could not load deduction status') : tx('جار تحميل حالة الاستقطاع...', 'Loading deduction status...')}</span>;
        const item = deductionLedger.items.find((row) => row.kind === 'violation' && row.sourceId === v.id);
        if (item) return <div><PayrollDeductionStatus item={item} /><span className="block text-[10px] text-slate-500">{tx('سداد المخالفة للجهة مستقل عن الاستقطاع', 'Payment to the authority is separate from the deduction')}</span></div>;
        if (v.approvalStatus === 'pending') return <span className="text-xs text-amber-700">لا تدخل المسير قبل الاعتماد</span>;
        if (v.status !== 'unpaid') return <span className="text-xs text-slate-500">لا تدخل في الخصم حالياً</span>;
        if (!payrolls) return <span className="text-xs text-amber-700">{payrollError ? 'تعذر تحميل بيانات المسير' : 'جار تحميل بيانات المسير...'}</span>;
        const matching = payrolls.filter((payroll) => payroll.driverId === v.driverId && payroll.month === v.date?.slice(0, 7));
        if (matching.length > 1) return <span className="text-xs text-amber-700">عدة مسيرات للشهر؛ راجعها</span>;
        if (matching[0]?.status === 'paid') {
          return (
            <div className="text-xs text-slate-600">
              <span className="block font-bold">مسير الشهر مصروف؛ تفاصيل السداد تحتاج مراجعة</span>
              <span>إجمالي خصم مخالفات الشهر: {Number(matching[0].violationDeduction || 0).toLocaleString()} {t('sar')}</span>
            </div>
          );
        }
        return <span className="text-xs text-amber-700">يُحسب في مسير شهر المخالفة</span>;
      },
    },
    {
      header: 'الإجراءات',
      className: 'text-end',
      render: (v) => (
        <div className="flex flex-wrap items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
          {v.approvalStatus === 'pending' && canAccess(['general_manager']) && (
            <button type="button" onClick={() => setViolationToApprove(v)}
              className="px-2 py-1 text-[10px] font-bold bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-lg">
              اعتماد
            </button>
          )}
          {canAccess(['general_manager', 'operations_manager']) && (
            <button type="button" onClick={() => openEditViolation(v)} title="تعديل المخالفة" aria-label="تعديل المخالفة"
              className="flex items-center gap-1 px-2 py-1 text-[10px] font-bold text-blue-600 hover:bg-blue-50 rounded-lg">
              <Pencil className="w-4 h-4" />
              تعديل
            </button>
          )}
          <button type="button" title="طباعة المخالفة" aria-label="طباعة المخالفة"
            onClick={() => printViolation(v, getDriverName(v.driverId), getVehiclePlate(v.vehicleId),
              deductionLedger.items ? deductionLedger.items.find((item) => item.kind === 'violation' && item.sourceId === v.id) || null : undefined, 'ar')}
            className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold text-slate-700 border border-slate-300 hover:bg-slate-100 rounded-lg">
            <Printer className="w-4 h-4" />
            طباعة (عربي)
          </button>
          <button type="button" title="Print in English" aria-label="Print in English"
            onClick={() => printViolation(v, getDriverName(v.driverId), getVehiclePlate(v.vehicleId),
              deductionLedger.items ? deductionLedger.items.find((item) => item.kind === 'violation' && item.sourceId === v.id) || null : undefined, 'en')}
            className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold text-blue-700 border border-blue-300 hover:bg-blue-50 rounded-lg">
            <Printer className="w-4 h-4" />
            Print (English)
          </button>
          {currentUser?.role !== 'stakeholder' && v.status === 'unpaid' && (
            <button
              onClick={() => setViolationPaymentChange(v)}
              className="px-2 py-1 text-[10px] font-bold bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded-lg cursor-pointer flex items-center gap-1"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>سداد</span>
            </button>
          )}
          {v.status === 'paid' && canAccess(['general_manager']) && (
            <button type="button" onClick={() => setViolationPaymentChange(v)}
              className="px-2 py-1 text-[10px] font-bold bg-amber-50 hover:bg-amber-100 text-amber-700 rounded-lg cursor-pointer">
              تصحيح السداد
            </button>
          )}
          {canAccess(['general_manager']) && (
            <button
              onClick={() => setViolationToDelete(v)}
              title="حذف المخالفة"
              aria-label="حذف المخالفة"
              className="flex items-center gap-1 px-2 py-1 text-[10px] font-bold text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
              حذف
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">المخالفات المرورية</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            تتبع المخالفات المسجلة عبر منصة إيفاء وأبشر، مبالغ السداد، والخصم من مستحقات السائقين.
          </p>
        </div>

        {currentUser?.role !== 'stakeholder' && <button
          onClick={openNewViolation}
          className="px-4 py-2.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
        >
          <PlusCircle className="w-4 h-4" />
          <span>تسجيل مخالفة جديدة</span>
        </button>}
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatCard
          title="مخالفات غير مسددة"
          value={unpaidCount}
          subtitle="تتطلب متابعة وسداد"
          icon={AlertTriangle}
          colorScheme={unpaidCount > 0 ? 'rose' : 'slate'}
        />
        <StatCard
          title="المبلغ المستحق للسداد"
          value={`${unpaidAmount.toLocaleString()} ر.س`}
          subtitle="إجمالي الغرامات المعلقة"
          icon={CreditCard}
          colorScheme="amber"
        />
        <StatCard
          title="إجمالي المخالفات"
          value={violations.length}
          subtitle="سجل المخالفات الكلي"
          icon={ShieldAlert}
          colorScheme="blue"
        />
        <StatCard
          title="إجمالي مبالغ الغرامات"
          value={`${totalAmount.toLocaleString()} ر.س`}
          subtitle="منذ بداية التشغيل"
          icon={CreditCard}
          colorScheme="slate"
        />
      </div>

      {/* Table */}
      <Table
        data={violations}
        columns={columns}
        keyExtractor={(item) => item.id}
        searchPlaceholder="بحث بنوع المخالفة أو الكابتن أو رقم المخالفة..."
        searchFilter={(item, query) =>
          item.violationType.toLowerCase().includes(query) ||
          item.violationNumber.includes(query) ||
          getDriverName(item.driverId).toLowerCase().includes(query)
        }
        filterOptions={[
          { label: 'غير مسددة (Unpaid)', filterFn: (v) => v.status === 'unpaid' },
          { label: 'مسددة (Paid)', filterFn: (v) => v.status === 'paid' },
        ]}
        exportFileName="fleetops_violations"
        title="المخالفات المرورية"
      />

      {/* Modal */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editingViolation ? 'تعديل مخالفة مرورية' : 'تسجيل مخالفة مرورية جديدة'}
        subtitle="توثيق المخالفة المسجلة عبر سداد أو أبشر"
        maxWidth="lg"
      >
        <form onSubmit={handleSaveViolation} className="space-y-4">
          {saveError && <div role="alert" className="p-3 bg-rose-50 text-rose-700 text-xs rounded-xl">{saveError}</div>}
          {editingViolation && <p className="text-xs text-amber-700">تعديل بيانات المخالفة الأساسية يعيدها لانتظار الاعتماد. لا يمكن تعديل بيانات مخالفة مرتبطة بمسير مصروف.</p>}
          <FinancialAuditBanner
            currentUserFullName={currentUser?.fullName}
            currentUserRole={currentUser?.role}
            actionDescription="يتم تسجيل وتتبع سداد المخالفات المرورية بهوية المسؤول لضمان عدم التهرب المالي أو تسجيل مخالفات كيدية."
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">المركبة المخالفة *</label>
              <select
                value={vehicleId}
                onChange={(e) => { setAutoMatchEnabled(true); setVehicleId(e.target.value); }}
                required
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-900 focus:bg-white outline-hidden cursor-pointer"
              >
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.make} {v.model} ({v.plateNumber}) {hasRecurringShiftSchedule(v) ? '⚡ [ورديات مزدوجة]' : ''}
                  </option>
                ))}
              </select>
            </div>

            <p className="flex items-center text-xs text-slate-600">
              تُسحب المخالفات المعتمدة غير المسددة يدوياً في مسير السائق لشهر المخالفة. الاعتماد لا يعني السداد.
            </p>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">تاريخ المخالفة *</label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => { setAutoMatchEnabled(true); setDate(e.target.value); }}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold focus:bg-white outline-hidden"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center justify-between">
                <span>وقت رصد المخالفة (ساعة:دقيقة) *</span>
                <span className="text-[10px] text-emerald-600 font-bold">ربط آلي بالوردية</span>
              </label>
              <input
                type="time"
                required
                value={time}
                onChange={(e) => { setAutoMatchEnabled(true); setTime(e.target.value); }}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-emerald-700 focus:bg-white outline-hidden"
              />
            </div>

            {/* Smart Shift Match Attribution Banner */}
            <div className="sm:col-span-2 p-3 bg-gradient-to-r from-emerald-50 to-teal-50 border border-emerald-300 rounded-xl">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <Sparkles className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <h5 className="text-xs font-bold text-emerald-900">
                      نتيجة المطابقة الآلية مع سجل الورديات أو الجدول الدائم
                    </h5>
                    <p className="text-[11px] text-emerald-700 mt-0.5 leading-relaxed">
                      {matchResult ? matchResult.explanationAr : 'اختر المركبة والتاريخ والوقت لتحديد المندوب المسؤول تلقائياً.'}
                    </p>
                  </div>
                </div>
                {(matchResult?.confidence === 'exact' || matchResult?.confidence === 'recurring_schedule') && (
                  <span className="px-2 py-0.5 bg-emerald-600 text-white rounded-full text-[10px] font-bold shrink-0 flex items-center gap-1">
                    <Check className="w-3 h-3" />
                    <span>{matchResult.confidence === 'exact' ? 'مطابقة سجل وردية' : 'مطابقة الجدول الدائم'}</span>
                  </span>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                الكابتن المنسوبة إليه المخالفة *
              </label>
              <select
                value={driverId}
                onChange={(e) => setDriverId(e.target.value)}
                required
                className="w-full px-3 py-2 bg-white border border-emerald-400 rounded-xl text-xs font-bold text-slate-900 shadow-2xs outline-hidden cursor-pointer"
              >
                {drivers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.fullName} ({d.phone || d.iqamaNumber})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">نوع المخالفة *</label>
              <input
                type="text"
                required
                value={violationType}
                onChange={(e) => setViolationType(e.target.value)}
                placeholder="تجاوز سرعة، حزام أمان، استخدام جوال..."
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:bg-white outline-hidden"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">رقم المخالفة (سداد/إيفاء)</label>
              <input
                type="text"
                value={violationNumber}
                onChange={(e) => setViolationNumber(e.target.value)}
                placeholder="رقم السداد"
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono focus:bg-white outline-hidden"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">مبلغ المخالفة (ر.س) *</label>
              <input
                type="number"
                required
                min={0.01}
                step={0.01}
                value={amount}
                onChange={(e) => setAmount(Number(e.target.value))}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold focus:bg-white outline-hidden"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">ملاحظات وإجراء الخصم</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="هل تم الإشعار والخصم من المستحقات؟"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:bg-white outline-hidden"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setIsModalOpen(false)}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold cursor-pointer"
            >
              {t('cancel')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              {saving ? 'جار الحفظ...' : editingViolation ? 'حفظ التعديل' : 'تسجيل المخالفة'}
            </button>
          </div>
        </form>
      </Modal>

      <DeleteWithPasswordModal
        isOpen={!!violationToDelete}
        onClose={() => setViolationToDelete(null)}
        onConfirm={handleDeleteConfirm}
        itemTitle={violationToDelete ? `المخالفة رقم ${violationToDelete.violationNumber} (${getDriverName(violationToDelete.driverId)}) بمبلغ ${violationToDelete.amount} ر.س` : ''}
        itemType="مخالفة مرورية"
        warningNote="سيتم حفظ بيانات المخالفة وتفاصيلها في سلة المحذوفات الخاصة بالإدارة العامة."
      />
      <ConfirmDialog
        isOpen={!!violationToApprove}
        onClose={() => setViolationToApprove(null)}
        onConfirm={() => { void handleApproveViolation(); }}
        title="اعتماد المخالفة"
        message="اعتماد المخالفة يجعلها مؤهلة للسحب في مسير شهرها إذا كانت غير مسددة، ولا يعني سدادها."
        confirmLabel="اعتماد"
        variant="primary"
        loading={approvalLoading}
      />
      <ConfirmDialog
        isOpen={!!violationPaymentChange}
        onClose={() => setViolationPaymentChange(null)}
        onConfirm={() => { void handlePaymentChange(); }}
        title={violationPaymentChange?.status === 'paid' ? 'تصحيح حالة السداد' : 'تأكيد السداد الفعلي'}
        message={violationPaymentChange?.status === 'paid'
          ? 'أكد أن المخالفة لم تُسدد فعلياً. سيبقى المسير المصروف دون تعديل.'
          : 'أكد أن المخالفة سُددت فعلياً، وليس فقط أنها أُدرجت في المسير.'}
        confirmLabel={violationPaymentChange?.status === 'paid' ? 'إعادة إلى غير مسددة' : 'تأكيد السداد'}
        variant="warning"
        loading={paymentChangeLoading}
      />
    </div>
  );
};
