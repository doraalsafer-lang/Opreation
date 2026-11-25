import React, { useState, useEffect } from 'react';
import {
  Wallet,
  PlusCircle,
  Calendar,
  CreditCard,
  Banknote,
  ShieldAlert,
  Fuel,
  Users,
  CheckCircle2,
  AlertTriangle,
  Receipt,
  Printer,
  Download,
  Filter,
  Eye,
  Trash2,
  Check,
  RefreshCw,
  FileSpreadsheet,
  TrendingDown,
  Layers,
  XCircle,
} from 'lucide-react';
import { Table, Column } from '../../components/common/Table';
import { StatCard } from '../../components/common/StatCard';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { DeleteWithPasswordModal } from '../../components/common/DeleteWithPasswordModal';
import { PayslipModal } from './PayslipModal';
import { DriverAdvanceModal } from './DriverAdvanceModal';
import { PayrollCalculationModal } from './PayrollCalculationModal';
import { FinancialOperatorBadge } from '../../components/common/FinancialOperatorBadge';
import {
  DriverPayrollRecord,
  DriverAdvanceRecord,
  AdvanceApprovalStatus,
  PayrollStatus,
  Driver,
  PlatformContract,
  CashSettlementRecord,
  ViolationRecord,
  PayrollDeductionItem,
  LegacyAdvanceAllocation,
} from '../../types';
import {
  subscribeToCollection,
  createDocument,
  updateDocument,
  deleteDocument,
  softDeleteDocumentWithPassword,
  fetchCollection,
  fetchCollectionStrict,
  apiFetch,
  appendSessionToken,
} from '../../services/dataService';
import { logAuditAction } from '../../services/auditService';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { printPayslipDocument, printFullMonthlyPayrollReport } from '../../utils/printPayslip';
import { syncDocument } from '../../services/documentSyncService';
import { printDriverAdvanceVoucher } from '../../utils/printDocumentHelpers';
import { useNotifications } from '../../context/NotificationContext';
import { hasUntrackedAdvancePayroll } from '../../utils/advancePayroll';
import { inspectPayrollSchema, type PayrollSchemaTable } from '../../services/payrollSchemaService';

interface PendingDeductionConfirmation {
  id: string;
  amount: number;
}

function readPendingDeductionConfirmation(itemId: string): PendingDeductionConfirmation | null {
  const saved = localStorage.getItem(`fleetops_deduction_confirmation_${itemId}`);
  if (!saved) return null;
  const pending: unknown = JSON.parse(saved);
  if (!pending || typeof pending !== 'object' || !('id' in pending) || !('amount' in pending) ||
      typeof pending.id !== 'string' || typeof pending.amount !== 'number' || !Number.isFinite(pending.amount)) {
    throw new Error('بيانات محاولة السداد المحفوظة غير صالحة؛ تجب مراجعتها');
  }
  return { id: pending.id, amount: pending.amount };
}

export const DriverPayrollManagement: React.FC = () => {
  const { currentUser, canAccess } = useAuth();
  const { t, tx, language } = useLanguage();
  const { sendNotification } = useNotifications();

  const [payrolls, setPayrolls] = useState<DriverPayrollRecord[]>([]);
  const [advances, setAdvances] = useState<DriverAdvanceRecord[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [platforms, setPlatforms] = useState<PlatformContract[]>([]);
  const [deductionItems, setDeductionItems] = useState<PayrollDeductionItem[]>([]);
  const [legacyAllocations, setLegacyAllocations] = useState<LegacyAdvanceAllocation[]>([]);
  const [verifiedPayrolls, setVerifiedPayrolls] = useState<DriverPayrollRecord[]>([]);
  const [deductionError, setDeductionError] = useState('');
  const [deductionDataLoaded, setDeductionDataLoaded] = useState(false);
  const [confirmation, setConfirmation] = useState<{ item: PayrollDeductionItem; amount: number; requestId: string } | null>(null);
  const [confirmationLoading, setConfirmationLoading] = useState(false);
  const [paymentInputs, setPaymentInputs] = useState<Record<string, string>>({});
  const [pendingConfirmations, setPendingConfirmations] = useState<Record<string, PendingDeductionConfirmation>>({});
  const [schemaReport, setSchemaReport] = useState<PayrollSchemaTable[] | null>(null);
  const [schemaError, setSchemaError] = useState('');
  const [schemaLoading, setSchemaLoading] = useState(false);

  const checkPayrollSchema = async () => {
    setSchemaLoading(true);
    setSchemaError('');
    setSchemaReport(null);
    try {
      setSchemaReport(await inspectPayrollSchema());
    } catch (error) {
      setSchemaError(error instanceof Error ? error.message : 'تعذر فحص جداول المسير');
    } finally {
      setSchemaLoading(false);
    }
  };

  // Sub-tabs (Clean Payroll Management without invoice filtering clutter)
  const [activeSubTab, setActiveSubTab] = useState<'payroll' | 'advances' | 'advance_reports' | 'deductions_audit'>('payroll');

  // Month selection
  const [selectedMonth, setSelectedMonth] = useState<string>(new Date().toISOString().slice(0, 7));
  const [statusFilter, setStatusFilter] = useState<string>('all');

  // Modals
  const [isPayrollModalOpen, setIsPayrollModalOpen] = useState(false);
  const [editingPayroll, setEditingPayroll] = useState<DriverPayrollRecord | null>(null);
  const [markPayrollPaid, setMarkPayrollPaid] = useState(false);
  const [viewingPayslip, setViewingPayslip] = useState<DriverPayrollRecord | null>(null);
  const [payrollToDelete, setPayrollToDelete] = useState<DriverPayrollRecord | null>(null);

  const [isAdvanceModalOpen, setIsAdvanceModalOpen] = useState(false);
  const [editingAdvance, setEditingAdvance] = useState<DriverAdvanceRecord | null>(null);
  const [advanceToDelete, setAdvanceToDelete] = useState<DriverAdvanceRecord | null>(null);

  useEffect(() => {
    const unsubPayrolls = subscribeToCollection<DriverPayrollRecord>('driver_payrolls', setPayrolls);
    const unsubAdvances = subscribeToCollection<DriverAdvanceRecord>('driver_advances', setAdvances);
    const unsubDrivers = subscribeToCollection<Driver>('drivers', setDrivers);
    const unsubPlatforms = subscribeToCollection<PlatformContract>('platforms', setPlatforms);

    return () => {
      unsubPayrolls();
      unsubAdvances();
      unsubDrivers();
      unsubPlatforms();
    };
  }, []);

  const refreshDeductionItems = async () => {
    const [items, legacy, freshPayrolls] = await Promise.all([
      fetchCollectionStrict<PayrollDeductionItem>('payroll_deduction_items'),
      fetchCollectionStrict<LegacyAdvanceAllocation>('payroll_advance_allocations'),
      fetchCollectionStrict<DriverPayrollRecord>('driver_payrolls'),
    ]);
    const pending: Record<string, PendingDeductionConfirmation> = {};
    for (const item of items) {
      const attempt = readPendingDeductionConfirmation(item.id);
      if (attempt) pending[item.id] = attempt;
    }
    setDeductionItems(items);
    setPendingConfirmations(pending);
    setLegacyAllocations(legacy);
    setVerifiedPayrolls(freshPayrolls);
    setDeductionError('');
    setDeductionDataLoaded(true);
  };

  useEffect(() => {
    void refreshDeductionItems().catch((error: unknown) => {
      setDeductionDataLoaded(false);
      setDeductionError(error instanceof Error ? error.message : 'تعذر تحميل حالة الاستقطاعات');
    });
  }, [activeSubTab, isPayrollModalOpen]);

  const confirmDeductionPayment = async () => {
    if (!confirmation) return;
    setConfirmationLoading(true);
    const storageKey = `fleetops_deduction_confirmation_${confirmation.item.id}`;
    try {
      const priorAttempt = readPendingDeductionConfirmation(confirmation.item.id);
      if (priorAttempt && (priorAttempt.id !== confirmation.requestId || priorAttempt.amount !== confirmation.amount)) {
        throw new Error('توجد محاولة سداد أخرى لنفس السند؛ راجعها أولاً');
      }
      localStorage.setItem(storageKey, JSON.stringify({
        id: confirmation.requestId,
        amount: confirmation.amount,
      }));
      setPendingConfirmations((pending) => ({ ...pending, [confirmation.item.id]: { id: confirmation.requestId, amount: confirmation.amount } }));
      const response = await apiFetch('/api/payroll_deduction_payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: confirmation.requestId, itemId: confirmation.item.id, amount: confirmation.amount }),
      });
      if (!response.ok) {
        const result = await response.json() as { error?: string; details?: string };
        if (response.status >= 400 && response.status < 500) {
          localStorage.removeItem(storageKey);
          setPendingConfirmations((pending) => {
            const next = { ...pending };
            delete next[confirmation.item.id];
            return next;
          });
        }
        throw new Error(result.details || result.error || `تعذر تأكيد السداد (HTTP ${response.status})`);
      }
      localStorage.removeItem(storageKey);
      setPendingConfirmations((pending) => {
        const next = { ...pending };
        delete next[confirmation.item.id];
        return next;
      });
      setConfirmation(null);
      setPaymentInputs((inputs) => ({ ...inputs, [confirmation.item.id]: '' }));
      await refreshDeductionItems();
    } catch (error) {
      setDeductionError(`${error instanceof Error ? error.message : 'تعذر تأكيد سداد الاستقطاع'}. إذا تعذر الاتصال، أعد المحاولة بنفس المبلغ قبل تسجيل سداد آخر.`);
    } finally {
      setConfirmationLoading(false);
    }
  };

  const beginDeductionConfirmation = (item: PayrollDeductionItem, amount: number) => {
    try {
      const pending = readPendingDeductionConfirmation(item.id);
      if (pending && pending.amount !== amount) {
        throw new Error(`توجد محاولة لم يُعرف مصيرها بمبلغ ${pending.amount} ر.س؛ أعد المحاولة بنفس المبلغ أولاً`);
      }
      setDeductionError('');
      setConfirmation({ item, amount, requestId: pending ? pending.id : crypto.randomUUID() });
    } catch (error) {
      setDeductionError(error instanceof Error ? error.message : 'تعذر تجهيز تأكيد السداد');
    }
  };
  // Filtered Payrolls by Month & Status
  const monthPayrolls = payrolls.filter((p) => p.month === selectedMonth);
  const filteredPayrolls = monthPayrolls.filter((p) => {
    if (statusFilter !== 'all' && p.status !== statusFilter) return false;
    return true;
  });

  // KPI Calculations
  const totalNetSalary = monthPayrolls.reduce((acc, p) => acc + (p.netSalary || 0), 0);
  const totalDeductionsAll = monthPayrolls.reduce((acc, p) => acc + (p.totalDeductions || 0), 0);
  const totalGrossAll = monthPayrolls.reduce((acc, p) => acc + (p.grossEarnings || 0), 0);
  const paidCount = monthPayrolls.filter((p) => p.status === 'paid').length;
  const approvedCount = monthPayrolls.filter((p) => p.status === 'approved').length;
  const approvalStatusOf = (advance: DriverAdvanceRecord): AdvanceApprovalStatus =>
    advance.approvalStatus || 'approved';
  const pendingAdvances = advances.filter((advance) => approvalStatusOf(advance) === 'pending');
  const approvedAdvances = advances.filter((advance) => approvalStatusOf(advance) === 'approved');
  const rejectedAdvances = advances.filter((advance) => approvalStatusOf(advance) === 'rejected');
  const needsAdvanceReview = (driverId: string) => !deductionDataLoaded ||
    legacyAllocations.some((item) => item.driverId === driverId) || hasUntrackedAdvancePayroll(verifiedPayrolls, driverId);

  // Total active advances balance
  const activeAdvancesBalance = advances
    .filter((a) =>
      approvalStatusOf(a) === 'approved' &&
      (a.status === 'active' || a.status === 'partially_paid')
    )
    .reduce((acc, a) => acc + (a.remainingAmount || a.amount || 0), 0);

  // Itemized Deductions Totals for Audit
  const totalCashShortagesDeducted = monthPayrolls.reduce((acc, p) => acc + (p.cashShortageDeduction || 0), 0);
  const totalViolationsDeducted = monthPayrolls.reduce((acc, p) => acc + (p.violationDeduction || 0), 0);
  const totalAdvancesDeducted = monthPayrolls.reduce((acc, p) => acc + (p.advanceDeduction || 0), 0);
  const totalFuelDeducted = monthPayrolls.reduce((acc, p) => acc + (p.fuelExcessDeduction || 0), 0);

  // Handle Payroll Create / Edit
  const handleSavePayroll = async (data: Partial<DriverPayrollRecord>) => {
    if (editingPayroll) {
      await updateDocument<DriverPayrollRecord>('driver_payrolls', editingPayroll.id, data);
      const paymentReceiptUrl = data.paymentReceiptUrl || editingPayroll.paymentReceiptUrl;
      await syncDocument({
        entityType: 'payroll',
        entityId: editingPayroll.id,
        ownerId: data.driverId || editingPayroll.driverId,
        title: `مسير راتب ومستحقات: ${data.driverName || editingPayroll.driverName || ''} - ${data.month || editingPayroll.month || ''}`,
        fileUrl: paymentReceiptUrl,
        category: 'financial',
        referenceNumber: data.payrollNumber || editingPayroll.payrollNumber,
        amount: data.netSalary ?? editingPayroll.netSalary,
        issueDate: data.paymentDate || editingPayroll.paymentDate || `${data.month || editingPayroll.month}-01`,
        notes: `الحالة: ${data.status || editingPayroll.status} • شهر الاستحقاق: ${data.month || editingPayroll.month}${data.notes || editingPayroll.notes ? ` • ${data.notes || editingPayroll.notes}` : ''}`,
        archiveWithoutFile: true,
      }, currentUser?.id);
      await logAuditAction(
        currentUser,
        'UPDATE_PAYROLL',
        'driver_payrolls',
        editingPayroll.id,
        `تعديل مسير راتب الكابتن ${data.driverName || editingPayroll.driverName} لشهر ${data.month}`
      );
      if (data.status === 'paid') {
        await logAuditAction(
          currentUser,
          'PAY_PAYROLL',
          'driver_payrolls',
          editingPayroll.id,
          `صرف وتحويل راتب الكابتن ${data.driverName || editingPayroll.driverName} لشهر ${data.month || editingPayroll.month} (${data.netSalary || editingPayroll.netSalary} ر.س)`
        );
      }
      setEditingPayroll(null);
    } else {
      const id = await createDocument<Omit<DriverPayrollRecord, 'id'>>('driver_payrolls', data as any);
      await syncDocument({
        entityType: 'payroll',
        entityId: id,
        ownerId: data.driverId,
        title: `مسير راتب ومستحقات: ${data.driverName || ''} - ${data.month || ''}`,
        fileUrl: data.paymentReceiptUrl,
        category: 'financial',
        referenceNumber: data.payrollNumber,
        amount: data.netSalary,
        issueDate: data.paymentDate || `${data.month || new Date().toISOString().slice(0, 7)}-01`,
        notes: `الحالة: ${data.status || 'draft'} • شهر الاستحقاق: ${data.month || ''}${data.notes ? ` • ${data.notes}` : ''}`,
        archiveWithoutFile: true,
      }, currentUser?.id);
      await logAuditAction(
        currentUser,
        'CREATE_PAYROLL',
        'driver_payrolls',
        id,
        `إعداد مسير راتب الكابتن ${data.driverName} لشهر ${data.month} (صافي: ${data.netSalary} ر.س)`
      );
    }
    setIsPayrollModalOpen(false);
  };

  // Handle Quick Pay
  const handleMarkAsPaid = (payroll: DriverPayrollRecord) => {
    setEditingPayroll(payroll);
    setMarkPayrollPaid(true);
    setIsPayrollModalOpen(true);
  };

  // Handle Delete Payroll with Password
  const handleDeletePayrollConfirm = async (reason: string) => {
    if (!payrollToDelete || !currentUser) return;
    await softDeleteDocumentWithPassword(
      'driver_payrolls',
      payrollToDelete.id,
      `مسير راتب: ${payrollToDelete.driverName} (#${payrollToDelete.payrollNumber})`,
      payrollToDelete,
      currentUser,
      reason,
      `شهر: ${payrollToDelete.month} • صافي الراتب: ${Number(payrollToDelete.netSalary || 0).toLocaleString()} ر.س`
    );
    await logAuditAction(
      currentUser,
      'SOFT_DELETE_PAYROLL',
      'driver_payrolls',
      payrollToDelete.id,
      `حذف ونقل مسير راتب الكابتن ${payrollToDelete.driverName} لشهر ${payrollToDelete.month} لسلة المحذوفات (${reason})`
    );
    setPayrollToDelete(null);
  };

  // Handle Save Advance
  const handleSaveAdvance = async (data: Partial<DriverAdvanceRecord>) => {
    if (editingAdvance) {
      const { approvalStatus, submittedById, submittedByName, submittedAt, ...editableData } = data;
      await updateDocument<DriverAdvanceRecord>('driver_advances', editingAdvance.id, editableData);
      const receiptUrl = data.receiptDocUrl || editingAdvance.receiptDocUrl;
      await syncDocument({
        entityType: 'advance',
        entityId: editingAdvance.id,
        ownerId: data.driverId || editingAdvance.driverId,
        title: `سلفة مالية: ${data.driverName || editingAdvance.driverName || ''} - ${data.advanceNumber || editingAdvance.advanceNumber}`,
        fileUrl: receiptUrl,
        category: 'financial',
        referenceNumber: data.advanceNumber || editingAdvance.advanceNumber,
        amount: data.amount ?? editingAdvance.amount,
        issueDate: data.disbursedDate || data.requestDate || editingAdvance.requestDate,
        notes: `المتبقي المسجل: ${Number(data.remainingAmount ?? editingAdvance.remainingAmount ?? 0).toLocaleString()} ر.س • حالة الاعتماد: ${approvalStatusOf(editingAdvance)} • الحالة المسجلة: ${data.status || editingAdvance.status} • يُراجع السداد في سجل الاستقطاعات${data.reason || editingAdvance.reason ? ` • السبب: ${data.reason || editingAdvance.reason}` : ''}`,
        archiveWithoutFile: true,
      }, currentUser?.id);
      await logAuditAction(
        currentUser,
        'UPDATE_ADVANCE',
        'driver_advances',
        editingAdvance.id,
        `تعديل سلفة الكابتن ${data.driverName || editingAdvance.driverName}`
      );
      setEditingAdvance(null);
    } else {
      const id = await createDocument<Omit<DriverAdvanceRecord, 'id'>>('driver_advances', data as any);
      await syncDocument({
        entityType: 'advance',
        entityId: id,
        ownerId: data.driverId,
        title: `سلفة مالية: ${data.driverName || ''} - ${data.advanceNumber || ''}`,
        fileUrl: data.receiptDocUrl,
        category: 'financial',
        referenceNumber: data.advanceNumber,
        amount: data.amount,
        issueDate: data.disbursedDate || data.requestDate,
        notes: `المتبقي: ${Number(data.remainingAmount || 0).toLocaleString()} ر.س • حالة الاعتماد: بانتظار الاعتماد${data.reason ? ` • السبب: ${data.reason}` : ''}`,
        archiveWithoutFile: true,
      }, currentUser?.id);
      await logAuditAction(
        currentUser,
        'CREATE_ADVANCE_REQUEST',
        'driver_advances',
        id,
        `تسجيل طلب سلفة مالية للكابتن ${data.driverName} بقيمة ${data.amount} ر.س`
      );
      if (data.approvalStatus === 'pending') {
        await sendNotification({
          targetRole: 'general_manager',
          title: 'طلب سلفة مالية جديد بانتظار الاعتماد',
          message: `طلب ${data.submittedByName || currentUser?.fullName || 'مسؤول'} سلفة للكابتن ${data.driverName || ''} بقيمة ${Number(data.amount || 0).toLocaleString()} ر.س.`,
          type: 'system',
          priority: 'high',
          link: 'payroll',
        });
      }
    }
    setIsAdvanceModalOpen(false);
  };

  const handleAdvanceDecision = async (
    advance: DriverAdvanceRecord,
    decision: Extract<AdvanceApprovalStatus, 'approved' | 'rejected'>
  ) => {
    if (!canAccess(['general_manager']) || approvalStatusOf(advance) !== 'pending' || !currentUser) return;
    const rejectionReason = decision === 'rejected'
      ? window.prompt('سبب رفض السلفة (اختياري):')
      : '';
    if (decision === 'rejected' && rejectionReason === null) return;
    const decidedAt = new Date().toISOString();
    const update: Partial<DriverAdvanceRecord> = decision === 'approved'
      ? {
          approvalStatus: 'approved',
          status: 'active',
          approvedById: currentUser.id,
          approvedByName: currentUser.fullName,
          approvedByRole: currentUser.role,
          approvedAt: decidedAt,
          approvalNotes: '',
          disbursedDate: decidedAt.slice(0, 10),
        }
      : {
          approvalStatus: 'rejected',
          status: 'cancelled',
          rejectedById: currentUser.id,
          rejectedByName: currentUser.fullName,
          rejectedAt: decidedAt,
          rejectionReason: rejectionReason.trim(),
        };
    await updateDocument<DriverAdvanceRecord>('driver_advances', advance.id, update);
    await syncDocument({
      entityType: 'advance',
      entityId: advance.id,
      ownerId: advance.driverId,
      title: `سلفة مالية: ${advance.driverName} - ${advance.advanceNumber}`,
      fileUrl: advance.receiptDocUrl,
      category: 'financial',
      referenceNumber: advance.advanceNumber,
      amount: advance.amount,
      issueDate: advance.disbursedDate || advance.requestDate,
      notes: `حالة الاعتماد: ${decision === 'approved' ? 'معتمد' : 'مرفوض'} • المتبقي: ${Number(advance.remainingAmount || 0).toLocaleString()} ر.س${rejectionReason ? ` • سبب الرفض: ${rejectionReason}` : ''}`,
      archiveWithoutFile: true,
    }, currentUser.id);
    await logAuditAction(
      currentUser,
      decision === 'approved' ? 'APPROVE_DRIVER_ADVANCE' : 'REJECT_DRIVER_ADVANCE',
      'driver_advances',
      advance.id,
      `${decision === 'approved' ? 'اعتماد' : 'رفض'} سلفة ${advance.advanceNumber} للكابتن ${advance.driverName} بقيمة ${Number(advance.amount || 0).toLocaleString()} ر.س${rejectionReason ? ` • السبب: ${rejectionReason}` : ''}`
    );
    if (advance.submittedById) {
      await sendNotification({
        recipientId: advance.submittedById,
        title: decision === 'approved' ? 'تم اعتماد طلب السلفة' : 'تم رفض طلب السلفة',
        message: `تم ${decision === 'approved' ? 'اعتماد' : 'رفض'} سلفة ${advance.advanceNumber} للكابتن ${advance.driverName}.${rejectionReason ? ` السبب: ${rejectionReason}` : ''}`,
        type: 'system',
        priority: 'normal',
        link: 'payroll',
      });
    }
  };

  // Handle Delete Advance with Password
  const handleDeleteAdvanceConfirm = async (reason: string) => {
    if (!advanceToDelete || !currentUser) return;
    await softDeleteDocumentWithPassword(
      'driver_advances',
      advanceToDelete.id,
      `سلفة مالية: ${advanceToDelete.driverName} (#${advanceToDelete.advanceNumber})`,
      advanceToDelete,
      currentUser,
      reason,
      `المبلغ الأصلي: ${advanceToDelete.amount} ر.س • المتبقي: ${advanceToDelete.remainingAmount} ر.س`
    );
    await logAuditAction(
      currentUser,
      'SOFT_DELETE_ADVANCE',
      'driver_advances',
      advanceToDelete.id,
      `حذف ونقل سلفة الكابتن ${advanceToDelete.driverName} لسلة المحذوفات (${reason})`
    );
    setAdvanceToDelete(null);
  };

  const statusBadges: Record<PayrollStatus, { label: string; color: string }> = {
    paid: { label: language === 'ar' ? 'تم الصرف والتحويل' : 'Paid & Transferred', color: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
    approved: { label: language === 'ar' ? 'معتمد للصرف' : 'Approved for Pay', color: 'bg-blue-100 text-blue-800 border-blue-200' },
    reviewed: { label: language === 'ar' ? 'تم التدقيق' : 'Audited & Reviewed', color: 'bg-indigo-100 text-indigo-800 border-indigo-200' },
    draft: { label: language === 'ar' ? 'مسودة' : 'Draft', color: 'bg-slate-100 text-slate-700 border-slate-200' },
  };

  const advanceApprovalBadges: Record<AdvanceApprovalStatus, { label: string; color: string }> = {
    pending: { label: language === 'ar' ? 'بانتظار الاعتماد' : 'Pending approval', color: 'bg-amber-100 text-amber-800' },
    approved: { label: language === 'ar' ? 'معتمد' : 'Approved', color: 'bg-emerald-100 text-emerald-800' },
    rejected: { label: language === 'ar' ? 'مرفوض' : 'Rejected', color: 'bg-rose-100 text-rose-800' },
  };

  const advanceReportColumns: Column<DriverAdvanceRecord>[] = [
    {
      header: language === 'ar' ? 'رقم السلفة والكابتن' : 'Advance & Driver',
      accessor: 'advanceNumber',
      sortable: true,
      render: (advance) => (
        <div>
          <span className="block font-mono text-[10px] text-slate-500">{advance.advanceNumber}</span>
          <strong className="text-xs text-slate-900">{advance.driverName}</strong>
        </div>
      ),
    },
    {
      header: language === 'ar' ? 'تاريخ الطلب' : 'Request Date',
      accessor: 'requestDate',
      sortable: true,
      render: (advance) => <span className="font-mono text-xs">{advance.requestDate}</span>,
    },
    {
      header: language === 'ar' ? 'المبلغ / القسط' : 'Amount / Installment',
      accessor: 'amount',
      sortable: true,
      render: (advance) => (
        <div>
          <strong className="block font-mono text-xs">{Number(advance.amount || 0).toLocaleString()} {t('sar')}</strong>
          <span className="text-[10px] text-slate-500">{Number(advance.monthlyInstallment || 0).toLocaleString()} {t('sar')} / {language === 'ar' ? 'شهر' : 'month'}</span>
        </div>
      ),
    },
    {
      header: language === 'ar' ? 'الاعتماد' : 'Approval',
      accessor: 'approvalStatus',
      render: (advance) => {
        const badge = advanceApprovalBadges[approvalStatusOf(advance)];
        return (
          <div>
            <span className={`rounded-md px-2 py-1 text-[10px] font-bold ${badge.color}`}>{badge.label}</span>
            {advance.approvalStatus === 'approved' && advance.approvedByName && (
              <span className="mt-1 block text-[10px] text-slate-500">{advance.approvedByName}</span>
            )}
            {advance.rejectionReason && (
              <span className="mt-1 block text-[10px] text-rose-700">{advance.rejectionReason}</span>
            )}
          </div>
        );
      },
    },
    {
      header: language === 'ar' ? 'حالة السداد' : 'Repayment',
      accessor: 'status',
      render: (advance) => (
        <span className="text-xs text-slate-700">
          {needsAdvanceReview(advance.driverId)
            ? (language === 'ar' ? 'السداد يحتاج مراجعة' : 'Payment requires review')
            : advance.status === 'paid'
            ? (language === 'ar' ? 'مسددة' : 'Repaid')
            : advance.status === 'partially_paid'
              ? (language === 'ar' ? 'سداد جزئي' : 'Partially repaid')
              : advance.status === 'cancelled'
                ? (language === 'ar' ? 'ملغاة' : 'Cancelled')
                : (language === 'ar' ? 'قيد السداد' : 'Repayment active')}
        </span>
      ),
    },
    {
      header: language === 'ar' ? 'الإجراءات' : 'Actions',
      className: 'text-end',
      render: (advance) => (
        <div className="flex items-center justify-end gap-1">
          {approvalStatusOf(advance) === 'pending' && canAccess(['general_manager']) && (
            <>
              <button
                type="button"
                onClick={() => void handleAdvanceDecision(advance, 'approved')}
                className="rounded-lg p-1.5 text-emerald-700 hover:bg-emerald-50"
                title={language === 'ar' ? 'اعتماد السلفة' : 'Approve advance'}
              >
                <CheckCircle2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => void handleAdvanceDecision(advance, 'rejected')}
                className="rounded-lg p-1.5 text-rose-700 hover:bg-rose-50"
                title={language === 'ar' ? 'رفض السلفة' : 'Reject advance'}
              >
                <XCircle className="h-4 w-4" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => printDriverAdvanceVoucher(advance, !needsAdvanceReview(advance.driverId))}
            className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
            title={language === 'ar' ? 'طباعة سند السلفة' : 'Print advance voucher'}
          >
            <Printer className="h-4 w-4" />
          </button>
        </div>
      ),
    },
  ];

  const payrollColumns: Column<DriverPayrollRecord>[] = [
    {
      header: language === 'ar' ? 'الكابتن' : 'Driver',
      accessor: 'driverName',
      sortable: true,
      render: (p) => {
        const d = drivers.find((item) => item.id === p.driverId);
        return (
          <div className="flex items-center gap-2.5">
            {d?.photoUrl ? (
              <img src={appendSessionToken(d.photoUrl)} alt={p.driverName} className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0" />
            ) : (
              <div className="w-8 h-8 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center font-bold text-xs text-slate-700 shrink-0">
                {(p.driverName || 'س').slice(0, 1)}
              </div>
            )}
            <div>
              <p className="font-bold text-slate-900 text-xs leading-tight">{p.driverName}</p>
              <p className="text-[10px] text-slate-400 font-mono mt-0.5">
                {p.driverIqama} • {p.platformName}
              </p>
            </div>
          </div>
        );
      },
    },
    {
      header: language === 'ar' ? 'الراتب الأساسي' : 'Basic Salary',
      accessor: 'basicSalary',
      render: (p) => (
        <span className="font-mono text-slate-900 font-bold text-xs">
          {p.basicSalary.toLocaleString()} {t('sar')}
        </span>
      ),
    },
    {
      header: language === 'ar' ? 'عمولة وعدد الطلبات' : 'Orders & Commission',
      accessor: 'deliveryCommissions',
      render: (p) => (
        <div>
          <span className="font-mono font-bold text-emerald-700 text-xs block">
            +{p.deliveryCommissions.toLocaleString()} {t('sar')}
          </span>
          <span className="text-[10px] text-slate-400 font-mono">
            ({p.deliveriesCount} {language === 'ar' ? 'طلب' : 'orders'} {p.commissionRatePerOrder ? `@ ${p.commissionRatePerOrder}` : ''})
          </span>
        </div>
      ),
    },
    {
      header: language === 'ar' ? 'إجمالي الاستحقاق' : 'Gross Earnings',
      accessor: 'grossEarnings',
      sortable: true,
      render: (p) => (
        <span className="font-mono font-black text-slate-900 text-xs">
          {p.grossEarnings.toLocaleString()} {t('sar')}
        </span>
      ),
    },
    {
      header: language === 'ar' ? 'الاستقطاعات المترابطة' : 'Connected Deductions',
      accessor: 'totalDeductions',
      sortable: true,
      render: (p) => (
        <div>
          <span className={`font-mono font-bold text-xs block ${p.totalDeductions > 0 ? 'text-rose-600' : 'text-slate-400'}`}>
            {p.totalDeductions > 0 ? `-${p.totalDeductions.toLocaleString()} ${t('sar')}` : `0.00 ${t('sar')}`}
          </span>
          {p.totalDeductions > 0 && (
            <span className="text-[9px] text-slate-500 font-medium">
              {[
                p.advanceDeduction > 0 ? (language === 'ar' ? `سلفة: ${p.advanceDeduction}` : `Loan: ${p.advanceDeduction}`) : null,
                p.cashShortageDeduction > 0 ? (language === 'ar' ? `عجز: ${p.cashShortageDeduction}` : `Shortage: ${p.cashShortageDeduction}`) : null,
                p.violationDeduction > 0 ? (language === 'ar' ? `مخالفة: ${p.violationDeduction}` : `Fine: ${p.violationDeduction}`) : null,
              ]
                .filter(Boolean)
                .join(' | ')}
            </span>
          )}
        </div>
      ),
    },
    {
      header: language === 'ar' ? 'صافي الراتب المستحق' : 'Net Salary Due',
      accessor: 'netSalary',
      sortable: true,
      render: (p) => (
        <span className="font-mono font-black text-emerald-700 text-sm">
          {p.netSalary.toLocaleString()} {t('sar')}
        </span>
      ),
    },
    {
      header: language === 'ar' ? 'المسؤول المالي / المسير' : 'Finance Operator',
      accessor: 'preparedByName',
      render: (p) => (
        <FinancialOperatorBadge
          name={p.status === 'paid' && p.disbursedByName ? p.disbursedByName : p.preparedByName}
          role={p.status === 'paid' && p.disbursedByRole ? p.disbursedByRole : p.preparedByRole}
          actionTitle={p.status === 'paid' ? (language === 'ar' ? 'صرف بنكي' : 'Disbursed') : (language === 'ar' ? 'إعداد المسير' : 'Prepared')}
          verificationCode={p.fraudVerificationCode}
          variant="inline"
        />
      ),
    },
    {
      header: language === 'ar' ? 'الحالة' : 'Status',
      accessor: 'status',
      render: (p) => (
        <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${statusBadges[p.status]?.color}`}>
          {statusBadges[p.status]?.label || p.status}
        </span>
      ),
    },
    {
      header: language === 'ar' ? 'الإجراءات' : 'Actions',
      className: 'text-end',
      render: (p) => (
        <div className="flex items-center justify-end gap-1">
          {/* View Payslip */}
          <button
            type="button"
            onClick={() => setViewingPayslip(p)}
            className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer"
            title={language === 'ar' ? 'معاينة مسير الراتب' : 'View Payslip'}
          >
            <Eye className="w-4 h-4" />
          </button>

          {/* Direct Print Payslip */}
          <button
            type="button"
            onClick={() => printPayslipDocument(p)}
            className="p-1.5 text-slate-800 hover:text-emerald-700 hover:bg-emerald-50 rounded-lg cursor-pointer transition-colors"
            title={language === 'ar' ? 'طباعة مسير الراتب فوراً' : 'Print Payslip Instantly'}
          >
            <Printer className="w-4 h-4 text-emerald-600" />
          </button>

          {/* Quick Mark as Paid */}
          {p.status !== 'paid' && canAccess(['general_manager', 'operations_manager']) && (
            <button
              type="button"
              onClick={() => handleMarkAsPaid(p)}
              className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded-lg cursor-pointer"
              title={language === 'ar' ? 'تأكيد الصرف والتحويل البنكي' : 'Confirm Payment & Transfer'}
            >
              <Check className="w-4 h-4" />
            </button>
          )}

          {/* Edit */}
          {currentUser?.role !== 'stakeholder' && p.status !== 'paid' && (
            <button
              type="button"
              onClick={() => {
                setEditingPayroll(p);
                setMarkPayrollPaid(false);
                setIsPayrollModalOpen(true);
              }}
              className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg cursor-pointer"
              title={language === 'ar' ? 'تعديل المسير' : 'Edit Payroll'}
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          )}

          {/* Delete */}
          {canAccess(['general_manager', 'operations_manager']) && (
            <button
              type="button"
              onClick={() => setPayrollToDelete(p)}
              className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
              title={language === 'ar' ? 'حذف المسير' : 'Delete Payroll'}
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      {/* Top Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-bold text-slate-900 tracking-tight">
              {language === 'ar' ? 'إدارة رواتب ومستحقات المناديب' : 'Driver Payroll & Earnings Management'}
            </h2>
            <span className="px-2.5 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] font-bold rounded-full">
              WPS & {language === 'ar' ? 'حماية الأجور' : 'Wage Protection'}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {language === 'ar'
              ? 'نظام مسيرات الرواتب المترابط آلياً مع عجز تصفية الكاش، المخالفات المرورية، السلف المالية، وتجاوز استهلاك الوقود.'
              : 'Payroll ledger interconnected with cash clearance deficits, fines, advances, and fuel overages.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => { void checkPayrollSchema(); }} disabled={schemaLoading}
            className="px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-1.5 disabled:opacity-50">
            <RefreshCw className="w-4 h-4" />
            {schemaLoading ? tx('جار فحص الجداول...', 'Checking tables...') : tx('فحص جداول المسير', 'Check payroll tables')}
          </button>
          <button
            type="button"
            onClick={() => printFullMonthlyPayrollReport(selectedMonth, monthPayrolls)}
            disabled={monthPayrolls.length === 0}
            className="px-3.5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            title={language === 'ar' ? 'طباعة كشف مسير رواتب الشهر بالكامل' : 'Print Full Month Payroll'}
          >
            <Printer className="w-4 h-4 text-emerald-400" />
            <span>{language === 'ar' ? 'طباعة كشف المسير المجمع (WPS)' : 'Print Month Payroll (WPS)'}</span>
          </button>

          {currentUser?.role !== 'stakeholder' && <button
            type="button"
            onClick={() => {
              setEditingPayroll(null);
              setMarkPayrollPaid(false);
              setIsPayrollModalOpen(true);
            }}
            className="px-3.5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <PlusCircle className="w-4 h-4" />
            <span>{language === 'ar' ? 'إعداد مسير فردي للكابتن' : 'Calculate Driver Payroll'}</span>
          </button>}
        </div>
      </div>

      {schemaError && <div role="alert" className="p-3 rounded-xl bg-rose-50 text-rose-700 text-xs">{schemaError}</div>}
      {schemaReport && (
        <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-2" aria-live="polite">
          <h3 className="text-sm font-bold text-slate-900">{tx('فحص جداول ربط المسير', 'Payroll linkage schema check')}</h3>
          <p className="text-xs text-slate-500">{tx('الفحص للقراءة فقط ويتحقق من وجود الجداول وأعمدة الربط الأساسية، ولا يثبت صحة البيانات أو أرصدتها.', 'This read-only check verifies tables and required linkage columns, not data or balances.')}</p>
          {schemaReport.map((table) => (
            <div key={table.name} className="text-xs flex flex-wrap gap-2 items-center">
              <span className="font-mono font-bold" dir="ltr">{table.name}</span>
              <span className={table.status === 'ready' ? 'text-emerald-700' : 'text-rose-700'}>
                {table.status === 'ready' ? tx('موجود', 'Present') : table.status === 'missing' ? tx('الجدول مفقود', 'Table missing') : tx('أعمدة ناقصة', 'Columns missing')}
              </span>
              {table.status === 'incomplete' && <span dir="ltr" className="text-rose-700 font-mono">{table.missingColumns.join(', ')}</span>}
            </div>
          ))}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatCard
          title={language === 'ar' ? 'صافي رواتب الشهر' : 'Total Net Month Payroll'}
          value={`${totalNetSalary.toLocaleString()} ${t('sar')}`}
          subtitle={language === 'ar' ? `إجمالي المستحق لـ ${monthPayrolls.length} كابتن` : `Total due for ${monthPayrolls.length} drivers`}
          icon={Wallet}
          colorScheme="emerald"
        />
        <StatCard
          title={language === 'ar' ? 'الاستقطاعات في المسيرات' : 'Deductions in Payrolls'}
          value={`${totalDeductionsAll.toLocaleString()} ${t('sar')}`}
          subtitle={language === 'ar' ? 'المجموع المسجل، وليس مؤشراً للسداد' : 'Recorded total, not a payment indicator'}
          icon={TrendingDown}
          colorScheme={totalDeductionsAll > 0 ? 'rose' : 'slate'}
        />
        <StatCard
          title={language === 'ar' ? 'مسيرات جاهزة للصرف' : 'Approved for Payment'}
          value={approvedCount}
          subtitle={language === 'ar' ? `تم صرف ${paidCount} من إجمالي ${monthPayrolls.length}` : `Paid ${paidCount} of ${monthPayrolls.length} total`}
          icon={CheckCircle2}
          colorScheme="blue"
        />
        <StatCard
          title={language === 'ar' ? 'رصيد السلف المالية القائمة' : 'Active Advances Balance'}
          value={`${activeAdvancesBalance.toLocaleString()} ${t('sar')}`}
          subtitle={language === 'ar' ? 'عهد وسلف جاري استقطاعها' : 'Loans currently being amortized'}
          icon={CreditCard}
          colorScheme="purple"
        />
      </div>

      {/* Sub-tabs Navigation */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'payroll', label: language === 'ar' ? `مسير الرواتب الشهري (${monthPayrolls.length})` : `Monthly Payroll (${monthPayrolls.length})`, icon: Receipt },
          { id: 'advances', label: language === 'ar' ? `إدارة السلف المالية (${advances.length})` : `Financial Advances (${advances.length})`, icon: CreditCard },
          { id: 'advance_reports', label: language === 'ar' ? `تقارير واعتمادات السلف (${pendingAdvances.length} بانتظار)` : `Advance Reports & Approvals (${pendingAdvances.length} pending)`, icon: FileSpreadsheet },
          { id: 'deductions_audit', label: language === 'ar' ? 'تقرير الربط المالي والاستقطاعات' : 'Interconnection & Audit', icon: Layers },
        ].map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveSubTab(tab.id as any)}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                activeSubTab === tab.id
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* SUB-TAB 1: MONTHLY PAYROLL SHEET */}
      {activeSubTab === 'payroll' && (
        <div className="space-y-4">
          {/* Controls Bar: Month Selector & Status filter */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-white border border-slate-200 rounded-2xl">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-500 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5" />
                <span>{tx('شهر المسير:', 'Payroll Month:')}</span>
              </span>
              <input
                type="month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold outline-hidden"
              />
            </div>

            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-500 font-bold">{tx('الحالة:', 'Status:')}</span>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold outline-hidden"
              >
                <option value="all">{tx(`جميع الحالات (${monthPayrolls.length})`, `All Statuses (${monthPayrolls.length})`)}</option>
                <option value="approved">{tx(`معتمد للصرف (${approvedCount})`, `Approved for Pay (${approvedCount})`)}</option>
                <option value="paid">{tx(`تم الصرف والتحويل (${paidCount})`, `Paid & Transferred (${paidCount})`)}</option>
                <option value="draft">{tx('مسودة', 'Draft')}</option>
              </select>
            </div>
          </div>

          {/* Payroll Table */}
          <Table<DriverPayrollRecord>
            data={filteredPayrolls}
            columns={payrollColumns}
            keyExtractor={(item) => item.id}
            searchPlaceholder={tx('بحث باسم الكابتن، رقم الإقامة، المنصة...', 'Search by driver name, iqama, platform...')}
            searchFilter={(item, query) =>
              item.driverName.toLowerCase().includes(query) ||
              item.driverIqama.includes(query) ||
              Boolean(item.platformName?.toLowerCase().includes(query)) ||
              item.payrollNumber.toLowerCase().includes(query)
            }
            exportFileName={`fleetops-payroll-${selectedMonth}`}
          />
        </div>
      )}

      {/* SUB-TAB 2: DRIVER ADVANCES MANAGEMENT */}
      {activeSubTab === 'advances' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-4 bg-purple-50/60 border border-purple-200 rounded-2xl text-xs">
            <div>
              <h4 className="font-bold text-purple-950">{tx('سجل السلف والقروض المالية للمناديب', 'Driver Financial Advances & Loans Ledger')}</h4>
              <p className="text-purple-800 mt-0.5">
                {tx(
                  'تُجهّز الأقساط في المسير، ويُثبت سداد كل قسط بصورة مستقلة بعد الصرف.',
                  'Installments are prepared in payroll and payment is confirmed separately.'
                )}
              </p>
            </div>

            {currentUser?.role !== 'stakeholder' && <button
              onClick={() => {
                setEditingAdvance(null);
                setIsAdvanceModalOpen(true);
              }}
              className="px-3.5 py-2 bg-purple-700 hover:bg-purple-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-xs"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>{tx('طلب سلفة مالية جديدة', 'Request New Financial Advance')}</span>
            </button>}
          </div>

          {/* Advances Table */}
          {advances.length === 0 ? (
            <div className="p-8 text-center bg-white rounded-2xl border border-slate-200 text-slate-400">
              <CreditCard className="w-10 h-10 mx-auto mb-2 text-slate-300 stroke-1" />
              <p className="text-xs font-bold text-slate-700">{tx('لا توجد سلف مالية مسجلة حالياً', 'No financial advances recorded')}</p>
              <p className="text-[11px] text-slate-400 mt-1">
                {tx('انقر على "طلب سلفة مالية جديدة" لتسجيل طلب سلفة ينتظر الاعتماد', 'Click "Request New Financial Advance" to register an advance pending approval')}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {advances.map((adv) => {
                const isPaid = adv.status === 'paid' || (adv.remainingAmount <= 0 && adv.amount > 0);
                const needsReview = needsAdvanceReview(adv.driverId);

                return (
                  <div
                    key={adv.id}
                    className="p-4 bg-white rounded-2xl border border-slate-200 hover:border-slate-300 shadow-xs space-y-3 transition-all"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                      <div>
                        <span className="font-mono font-bold text-[11px] text-slate-400 block">{adv.advanceNumber}</span>
                        <h4 className="font-bold text-slate-900 text-xs">{adv.driverName}</h4>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${advanceApprovalBadges[approvalStatusOf(adv)].color}`}>
                          {advanceApprovalBadges[approvalStatusOf(adv)].label}
                        </span>
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                          needsReview ? 'bg-amber-100 text-amber-800' : isPaid ? 'bg-emerald-100 text-emerald-800' : 'bg-purple-100 text-purple-800'
                        }`}>
                          {needsReview ? tx('السداد يحتاج مراجعة', 'Payment requires review') : isPaid
                            ? tx('مسددة بالكامل', 'Fully Repaid')
                            : approvalStatusOf(adv) !== 'approved'
                              ? tx('لا خصم قبل الاعتماد', 'No deduction before approval')
                              : Number(adv.repaidAmount) > 0 ? tx('سداد جزئي مؤكد', 'Partially repaid')
                              : tx('لم يؤكد السداد', 'Payment not confirmed')}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs p-2.5 bg-slate-50 rounded-xl">
                      <div>
                        <span className="text-[10px] text-slate-400 block">{tx('مبلغ السلفة', 'Loan Amount')}</span>
                        <strong className="text-slate-900 font-mono font-bold">{adv.amount.toLocaleString()} {t('sar')}</strong>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 block">{tx('القسط الشهري', 'Monthly Installment')}</span>
                        <strong className="text-purple-700 font-mono font-bold">{adv.monthlyInstallment.toLocaleString()} {t('sar')}</strong>
                      </div>
                      <div>
                        <span className="text-[10px] text-slate-400 block">{tx('المسدد حتى الآن', 'Repaid So Far')}</span>
                        <strong className="text-emerald-700 font-mono font-bold">{(adv.repaidAmount || 0).toLocaleString()} {t('sar')}</strong>
                      </div>
                      {needsReview && <p className="text-xs text-amber-700">الأرصدة الظاهرة تاريخية وتحتاج مراجعة قبل اعتمادها.</p>}
                      <div>
                        <span className="text-[10px] text-slate-400 block">{tx('المتبقي', 'Remaining')}</span>
                        <strong className="text-rose-600 font-mono font-black">{(adv.remainingAmount ?? adv.amount).toLocaleString()} {t('sar')}</strong>
                      </div>
                    </div>

                    <div className="text-[11px] text-slate-600">
                      <span className="text-slate-400">{tx('السبب:', 'Reason:')}</span> <strong>{adv.reason}</strong>
                    </div>

                    <div className="pt-2 border-t border-slate-100">
                      <FinancialOperatorBadge
                        name={adv.approvedByName || adv.rejectedByName || adv.submittedByName || 'المسؤول المالي'}
                        role={adv.approvedByRole || 'operations_manager'}
                        actionTitle={approvalStatusOf(adv) === 'pending'
                          ? tx('مقدم الطلب', 'Request Submitted By')
                          : approvalStatusOf(adv) === 'rejected'
                            ? tx('رافض السلفة', 'Advance Rejected By')
                            : tx('اعتماد وصرف السلفة', 'Advance Approver')}
                        verificationCode={adv.fraudVerificationCode}
                        variant="inline"
                      />
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
                      <span className="text-[10px] text-slate-400 font-mono">{tx('تاريخ الصرف:', 'Date:')} {adv.requestDate}</span>
                      <div className="flex items-center gap-1">
                        {approvalStatusOf(adv) === 'pending' && canAccess(['general_manager']) && (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleAdvanceDecision(adv, 'approved')}
                              className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded-md cursor-pointer"
                              title={tx('اعتماد السلفة', 'Approve advance')}
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleAdvanceDecision(adv, 'rejected')}
                              className="p-1.5 text-rose-700 hover:bg-rose-50 rounded-md cursor-pointer"
                              title={tx('رفض السلفة', 'Reject advance')}
                            >
                              <XCircle className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => printDriverAdvanceVoucher(adv, !needsReview)}
                          className="p-1.5 text-slate-700 hover:text-emerald-700 hover:bg-emerald-50 rounded-md cursor-pointer"
                          title={tx('طباعة سند السلفة', 'Print advance voucher')}
                        >
                          <Printer className="w-3.5 h-3.5" />
                        </button>
                        {canAccess(['general_manager', 'operations_manager']) && (
                          <button
                            type="button"
                            onClick={() => setAdvanceToDelete(adv)}
                            className="p-1 text-slate-400 hover:text-rose-600 rounded-md cursor-pointer"
                            title={tx('حذف السلفة', 'Delete Advance')}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {activeSubTab === 'advance_reports' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <StatCard
              title={tx('بانتظار الاعتماد', 'Pending Approval')}
              value={pendingAdvances.length}
              subtitle={tx('طلبات تتطلب قرار المدير العام', 'Requests requiring general manager decision')}
              icon={AlertTriangle}
              colorScheme="amber"
            />
            <StatCard
              title={tx('سلف معتمدة', 'Approved Advances')}
              value={approvedAdvances.length}
              subtitle={`${approvedAdvances.reduce((sum, advance) => sum + Number(advance.amount || 0), 0).toLocaleString()} ${t('sar')}`}
              icon={CheckCircle2}
              colorScheme="emerald"
            />
            <StatCard
              title={tx('سلف مرفوضة', 'Rejected Advances')}
              value={rejectedAdvances.length}
              subtitle={`${rejectedAdvances.reduce((sum, advance) => sum + Number(advance.amount || 0), 0).toLocaleString()} ${t('sar')}`}
              icon={XCircle}
              colorScheme="rose"
            />
          </div>
          <Table<DriverAdvanceRecord>
            data={advances}
            columns={advanceReportColumns}
            keyExtractor={(advance) => advance.id}
            searchPlaceholder={tx('بحث برقم السلفة أو اسم الكابتن...', 'Search advance number or driver...')}
            searchFilter={(advance, query) =>
              advance.advanceNumber.toLowerCase().includes(query) ||
              advance.driverName.toLowerCase().includes(query) ||
              (advance.driverIqama || '').toLowerCase().includes(query)
            }
            filterOptions={[
              { label: tx('بانتظار الاعتماد', 'Pending approval'), filterFn: (advance) => approvalStatusOf(advance) === 'pending' },
              { label: tx('معتمدة', 'Approved'), filterFn: (advance) => approvalStatusOf(advance) === 'approved' },
              { label: tx('مرفوضة', 'Rejected'), filterFn: (advance) => approvalStatusOf(advance) === 'rejected' },
            ]}
            exportFileName="fleetops-driver-advance-report"
          />
        </div>
      )}

      {/* SUB-TAB 3: DEDUCTIONS RECONCILIATION AUDIT */}
      {activeSubTab === 'deductions_audit' && (
        <div className="space-y-4">
          <div className="p-4 bg-white border border-slate-200 rounded-2xl space-y-3">
            <h4 className="font-bold text-slate-900">تأكيد سداد الاستقطاعات لكل سند</h4>
            <p className="text-xs text-slate-600">المسير المعتمد أو المصروف وحده لا يؤكد سداد الاستقطاع. سجّل المبلغ الذي تم سداده فعلياً لكل سند بعد صرف المسير؛ سداد المخالفة للجهة يُؤكد منفصلاً في إدارة المخالفات.</p>
            {deductionError && <p role="alert" className="text-xs text-rose-700">{deductionError}</p>}
            {legacyAllocations.length > 0 && (
              <details className="text-xs text-amber-800">
                <summary>أقساط سلف قديمة تحتاج مراجعة ({legacyAllocations.length})</summary>
                <p>أُوقفت استقطاعات السائقين المعنيين لحين مراجعة أرصدتهم؛ لم تُغيّر الأرصدة القديمة تلقائياً.</p>
                {legacyAllocations.map((entry) => (
                  <p key={`${entry.payrollId}:${entry.advanceId}`}>
                    {drivers.find((d) => d.id === entry.driverId)?.fullName || entry.driverId} • {entry.month} • السلفة {entry.advanceId} • المسير {entry.payrollId} • {Number(entry.amount).toLocaleString()} ر.س
                  </p>
                ))}
              </details>
            )}
            {verifiedPayrolls.filter((p) => p.status === 'paid' && Number(p.advanceDeduction) > 0 && Number(p.advanceAllocationsRecorded || 0) !== 1).map((p) => (
              <p key={p.id} className="text-xs text-amber-800">مسير قديم بأقساط غير موزعة: {p.driverName} • {p.month} • {p.payrollNumber} • {Number(p.advanceDeduction).toLocaleString()} ر.س؛ يحتاج مراجعة.</p>
            ))}
            {monthPayrolls.some((p) => p.status === 'paid' && p.totalDeductions > 0 && !deductionItems.some((item) => item.payrollId === p.id)) && (
              <p className="text-xs text-amber-800">بعض مسيرات هذا الشهر قديمة ولا تحتوي تفاصيل سداد لكل سند؛ تحتاج مراجعة مالية يدوية.</p>
            )}
            {deductionItems.filter((item) => item.month === selectedMonth).length === 0 && (
              <p className="text-xs text-slate-500">لا توجد استقطاعات مفصلة لمسيرات مصروفة في هذا الشهر.</p>
            )}
            {deductionItems.filter((item) => item.month === selectedMonth).map((item) => {
              const payroll = payrolls.find((p) => p.id === item.payrollId);
              const remaining = Math.max(0, Math.round((Number(item.amount) - Number(item.paidAmount)) * 100) / 100);
              const labels: Record<PayrollDeductionItem['kind'], string> = {
                advance: 'قسط سلفة', cash: 'عجز كاش', violation: 'مخالفة',
                fuel: 'تجاوز وقود', absence: 'غياب', other: 'خصم آخر',
              };
              const amount = Number(paymentInputs[item.id] || 0);
              const pending = pendingConfirmations[item.id];
              return (
                <div key={item.id} className="flex flex-wrap items-center gap-2 p-3 border border-slate-200 rounded-xl text-xs">
                  <div className="flex-1 min-w-48">
                    <p className="font-bold">{payroll?.driverName || item.driverId} — {labels[item.kind]}</p>
                    <p className="text-slate-500">السند: {item.sourceId} • المسير: {payroll?.payrollNumber || item.payrollId}</p>
                    <p className="text-slate-700">المبلغ: {Number(item.amount).toLocaleString()} • المؤكد: {Number(item.paidAmount).toLocaleString()} • {remaining <= 0.000001 ? 'سداد كامل' : Number(item.paidAmount) > 0 ? 'سداد جزئي' : 'بانتظار تأكيد السداد'}</p>
                  </div>
                  {pending && canAccess(['general_manager', 'operations_manager']) && (
                    <button type="button" onClick={() => beginDeductionConfirmation(item, pending.amount)}
                      className="px-3 py-1.5 bg-amber-700 text-white rounded-lg">التحقق من محاولة سداد {pending.amount} ر.س</button>
                  )}
                  {!pending && remaining > 0.000001 && canAccess(['general_manager', 'operations_manager']) && (
                    <>
                      <input type="number" min="0.01" max={remaining} step="0.01" value={paymentInputs[item.id] || ''}
                        onChange={(event) => setPaymentInputs((inputs) => ({ ...inputs, [item.id]: event.target.value }))}
                        placeholder="المبلغ المسدد فعلياً" className="w-36 px-2 py-1 border rounded-lg" />
                      <button type="button" disabled={!Number.isFinite(amount) || amount <= 0 || amount > remaining || Math.abs(amount * 100 - Math.round(amount * 100)) > 0.000001}
                        onClick={() => beginDeductionConfirmation(item, amount)}
                        className="px-3 py-1.5 bg-emerald-700 text-white rounded-lg disabled:opacity-40">تأكيد السداد</button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
          <div className="p-4 bg-slate-100/70 border border-slate-200 rounded-2xl text-xs text-slate-700">
            <h4 className="font-bold text-slate-900">
              {tx(`تقرير ترابط الاستقطاعات والرقابة المالية لشهر (${selectedMonth})`, `Financial Deductions Audit & Linkage (${selectedMonth})`)}
            </h4>
            <p className="text-slate-500 mt-0.5">
              {tx(
                'يعرض هذا التقرير مبالغ الاستقطاعات المسجلة في المسيرات، ولا يعتبرها مسددة قبل تأكيدها.',
                'Shows amounts recorded in payrolls, not confirmed payments.'
              )}
            </p>
          </div>
          <ConfirmDialog
            isOpen={!!confirmation}
            onClose={() => setConfirmation(null)}
            onConfirm={() => { void confirmDeductionPayment(); }}
            title="تأكيد السداد الفعلي"
            message={`هل تم سداد مبلغ ${confirmation?.amount || 0} ر.س فعلياً لهذا الاستقطاع؟${deductionError ? ` ${deductionError}` : ''}`}
            confirmLabel="تأكيد السداد"
            variant="warning"
            loading={confirmationLoading}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 bg-white rounded-2xl border border-slate-200 shadow-xs space-y-2">
              <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center">
                <Banknote className="w-5 h-5" />
              </div>
              <span className="text-xs text-slate-500 font-bold block">{tx('عجز الكاش المسجل بالمسيرات', 'Cash Deficit in Payrolls')}</span>
              <p className="text-xl font-black font-mono text-slate-900">{totalCashShortagesDeducted.toLocaleString()} {t('sar')}</p>
              <p className="text-[10px] text-slate-400">{tx('من قسم تصفية عهد تطبيقات التوصيل (COD)', 'From courier cash settlements (COD)')}</p>
            </div>

            <div className="p-4 bg-white rounded-2xl border border-slate-200 shadow-xs space-y-2">
              <div className="w-9 h-9 rounded-xl bg-rose-50 text-rose-700 flex items-center justify-center">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <span className="text-xs text-slate-500 font-bold block">{tx('مخالفات مسجلة بالمسيرات', 'Traffic Fines in Payrolls')}</span>
              <p className="text-xl font-black font-mono text-slate-900">{totalViolationsDeducted.toLocaleString()} {t('sar')}</p>
              <p className="text-[10px] text-slate-400">{tx('من سجل المخالفات المعتمدة غير المسددة للأسطول', 'From approved unpaid fleet violations')}</p>
            </div>

            <div className="p-4 bg-white rounded-2xl border border-slate-200 shadow-xs space-y-2">
              <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-700 flex items-center justify-center">
                <CreditCard className="w-5 h-5" />
              </div>
              <span className="text-xs text-slate-500 font-bold block">{tx('أقساط سلف مسجلة بالمسيرات', 'Advance Installments in Payrolls')}</span>
              <p className="text-xl font-black font-mono text-slate-900">{totalAdvancesDeducted.toLocaleString()} {t('sar')}</p>
              <p className="text-[10px] text-slate-400">{tx('من جدول سلف المناديب المعتمدة', 'From approved courier advance schedule')}</p>
            </div>

            <div className="p-4 bg-white rounded-2xl border border-slate-200 shadow-xs space-y-2">
              <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center">
                <Fuel className="w-5 h-5" />
              </div>
              <span className="text-xs text-slate-500 font-bold block">{tx('خصومات الوقود المسجلة', 'Fuel Deductions in Payrolls')}</span>
              <p className="text-xl font-black font-mono text-slate-900">{totalFuelDeducted.toLocaleString()} {t('sar')}</p>
              <p className="text-[10px] text-slate-400">{tx('تُدخل يدوياً في المسير', 'Entered manually in payroll')}</p>
            </div>
          </div>
        </div>
      )}

      {/* Modals */}
      <PayrollCalculationModal
        isOpen={isPayrollModalOpen}
        onClose={() => setIsPayrollModalOpen(false)}
        onSubmit={handleSavePayroll}
        initialData={editingPayroll}
        markAsPaid={markPayrollPaid}
        selectedMonth={selectedMonth}
      />

      <PayslipModal
        payroll={viewingPayslip}
        isOpen={!!viewingPayslip}
        onClose={() => setViewingPayslip(null)}
      />

      <DriverAdvanceModal
        isOpen={isAdvanceModalOpen}
        onClose={() => setIsAdvanceModalOpen(false)}
        onSubmit={handleSaveAdvance}
        initialData={editingAdvance}
      />

      <DeleteWithPasswordModal
        isOpen={!!payrollToDelete}
        onClose={() => setPayrollToDelete(null)}
        onConfirm={handleDeletePayrollConfirm}
        itemTitle={`مسير راتب: ${payrollToDelete?.driverName || ''} (${payrollToDelete?.payrollNumber || ''})`}
        itemType={language === 'ar' ? 'مسير راتب' : 'Payroll Record'}
        warningNote={language === 'ar' ? 'سيتم نقل المسير إلى إدارة المحذوفات ويمكن استعادته من لوحة تحكم المدير العام' : 'Record will be moved to Recycle Bin and can be restored'}
      />

      <DeleteWithPasswordModal
        isOpen={!!advanceToDelete}
        onClose={() => setAdvanceToDelete(null)}
        onConfirm={handleDeleteAdvanceConfirm}
        itemTitle={`سلفة: ${advanceToDelete?.driverName || ''} (${advanceToDelete?.advanceNumber || ''})`}
        itemType={language === 'ar' ? 'سلفة مالية' : 'Financial Advance'}
        warningNote={language === 'ar' ? 'سيتم نقل السلفة إلى إدارة المحذوفات ويمكن استعادتها من لوحة تحكم المدير العام' : 'Record will be moved to Recycle Bin and can be restored'}
      />
    </div>
  );
};
