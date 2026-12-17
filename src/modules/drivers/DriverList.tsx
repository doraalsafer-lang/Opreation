import React, { useState, useEffect } from 'react';
import {
  Users,
  PlusCircle,
  Eye,
  Edit2,
  Trash2,
  AlertTriangle,
  UserCheck,
  CalendarDays,
  FileWarning,
  RefreshCw,
  CheckSquare2,
} from 'lucide-react';
import { Table, Column } from '../../components/common/Table';
import { StatCard } from '../../components/common/StatCard';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { DeleteWithPasswordModal } from '../../components/common/DeleteWithPasswordModal';
import { DriverDetailModal } from './DriverDetailModal';
import { DriverFormModal } from './DriverFormModal';
import { DriverAvatar } from './DriverAvatar';
import { Driver, DriverStatus, FreelancerRental } from '../../types';
import {
  subscribeToCollection,
  createDocument,
  updateDocument,
  deleteDocument,
  softDeleteDocumentWithPassword,
  fetchCollection,
  apiFetch,
} from '../../services/dataService';
import { syncDriverDocuments } from '../../services/documentSyncService';
import { syncDriverIdlePlatformsToFreelancerPool } from '../../services/freelancerSyncService';
import { logAuditAction } from '../../services/auditService';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { getDaysUntil, getMissingDriverDocuments, isDriverDocumentComplianceRelevant } from '../../utils/driverCompliance';
import { getFreelancerDriverIds } from '../../utils/driverClassification';
import { renewIqamaExpiryDate } from '../../utils/iqamaRenewal';

export const DriverList: React.FC = () => {
  const { currentUser, canAccess } = useAuth();
  const { t, language } = useLanguage();

  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [rentals, setRentals] = useState<FreelancerRental[] | null>(null);
  const [rentalsError, setRentalsError] = useState(false);
  const [driverGroup, setDriverGroup] = useState<'regular' | 'freelancer'>('regular');
  const [selectedDriver, setSelectedDriver] = useState<Driver | null>(null);
  const [editingDriver, setEditingDriver] = useState<Driver | null>(null);
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [driverToDelete, setDriverToDelete] = useState<Driver | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [driverToToggle, setDriverToToggle] = useState<Driver | null>(null);
  const [toggleLoading, setToggleLoading] = useState(false);
  const [driverActionError, setDriverActionError] = useState('');
  const [selectedDriverIds, setSelectedDriverIds] = useState<Set<string>>(new Set());
  const [renewalTargets, setRenewalTargets] = useState<Driver[]>([]);
  const [renewalLoading, setRenewalLoading] = useState(false);
  const [renewalSuccess, setRenewalSuccess] = useState('');

  useEffect(() => {
    const unsub = subscribeToCollection<Driver>('drivers', setDrivers);
    let active = true;
    const loadRentals = async () => {
      try {
        const records = await fetchCollection<FreelancerRental>('freelancer_rentals', undefined, { forceRefresh: true });
        if (active) {
          setRentals(records);
          setRentalsError(false);
        }
      } catch (error) {
        console.error('Unable to load freelancer rentals for driver classification:', error);
        if (active) setRentalsError(true);
      }
    };
    void loadRentals();
    const interval = setInterval(() => void loadRentals(), 9000);
    return () => {
      active = false;
      clearInterval(interval);
      unsub();
    };
  }, []);

  const handleCreateOrUpdate = async (data: Partial<Driver>): Promise<string> => {
    if (editingDriver) {
      await updateDocument<Driver>('drivers', editingDriver.id, data);
      await syncDriverDocuments(editingDriver.id, data, currentUser?.id);

      const mergedDriver: Driver = { ...editingDriver, ...data } as Driver;
      setDrivers((previous) =>
        previous.map((driver) => driver.id === editingDriver.id ? mergedDriver : driver)
      );
      const refreshed = await fetchCollection<Driver>('drivers', undefined, { forceRefresh: true });
      setDrivers(refreshed);
      await syncDriverIdlePlatformsToFreelancerPool(mergedDriver);

      await logAuditAction(
        currentUser,
        'UPDATE_DRIVER',
        'drivers',
        editingDriver.id,
        `تعديل بيانات ومستندات السائق ${data.fullName || editingDriver.fullName}`
      );
      return editingDriver.id;
    } else {
      const id = await createDocument<Omit<Driver, 'id'>>('drivers', data as any);
      await syncDriverDocuments(id, data, currentUser?.id);

      const newDriver: Driver = { id, ...data } as Driver;
      setDrivers((previous) => [newDriver, ...previous.filter((driver) => driver.id !== id)]);
      const refreshed = await fetchCollection<Driver>('drivers', undefined, { forceRefresh: true });
      setDrivers(refreshed);
      await syncDriverIdlePlatformsToFreelancerPool(newDriver);

      await logAuditAction(
        currentUser,
        'CREATE_DRIVER',
        'drivers',
        id,
        `إضافة سائق جديد ومستنداته: ${data.fullName}`
      );
      return id;
    }
  };

  const handleDeleteConfirm = async (reason: string) => {
    if (!driverToDelete || !currentUser) return;
    setDeleteLoading(true);
    try {
      await softDeleteDocumentWithPassword(
        'drivers',
        driverToDelete.id,
        `الكابتن: ${driverToDelete.fullName} (${driverToDelete.iqamaNumber})`,
        driverToDelete,
        currentUser,
        reason,
        `المنصة: ${driverToDelete.primaryPlatform || '-'} • الحالة: ${driverToDelete.status}`
      );
      await logAuditAction(
        currentUser,
        'SOFT_DELETE_DRIVER',
        'drivers',
        driverToDelete.id,
        `حذف ونقل الكابتن ${driverToDelete.fullName} لسلة المحذوفات (${reason})`
      );
      setDriverToDelete(null);
    } finally {
      setDeleteLoading(false);
    }
  };

  const handleToggleDriver = async () => {
    if (!driverToToggle) return;
    setToggleLoading(true);
    setDriverActionError('');
    try {
      const status = driverToToggle.status === 'active' ? 'inactive' : 'active';
      const response = await apiFetch(`/api/drivers/${encodeURIComponent(driverToToggle.id)}/availability`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || 'تعذر تحديث حالة السائق');
      await logAuditAction(currentUser, 'UPDATE_DRIVER_STATUS', 'drivers', driverToToggle.id,
        `${status === 'inactive' ? 'إيقاف' : 'إعادة تنشيط'} السائق ${driverToToggle.fullName} مع الاحتفاظ بسجلاته`);
      setDrivers((items) => items.map((item) => item.id === driverToToggle.id ? { ...item, status } : item));
      setDriverToToggle(null);
    } catch (error) {
      setDriverToToggle(null);
      setDriverActionError(error instanceof Error ? error.message : 'تعذر تحديث حالة السائق');
    } finally {
      setToggleLoading(false);
    }
  };

  const canRenewIqama = canAccess(['general_manager', 'operations_manager', 'supervisor']);

  const handleRenewIqama = async () => {
    if (!renewalTargets.length) return;
    setRenewalLoading(true);
    setDriverActionError('');
    setRenewalSuccess('');
    try {
      const response = await apiFetch('/api/drivers/renew-iqama', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ driverIds: renewalTargets.map((driver) => driver.id) }),
      });
      const result = await response.json() as {
        error?: string;
        renewals?: Array<{ id: string; newExpiryDate: string }>;
      };
      if (!response.ok) throw new Error(result.error || 'تعذر تجديد الإقامات المحددة');

      const renewedDates = new Map((result.renewals || []).map((item) => [item.id, item.newExpiryDate]));
      setDrivers((items) => items.map((driver) => {
        const iqamaExpiryDate = renewedDates.get(driver.id);
        return iqamaExpiryDate ? { ...driver, iqamaExpiryDate } : driver;
      }));
      setSelectedDriverIds(new Set());
      setRenewalTargets([]);
      setRenewalSuccess(language === 'ar'
        ? `تم تجديد إقامة ${renewedDates.size} سائق مدة 3 أشهر من تاريخ الانتهاء السابق.`
        : `Renewed ${renewedDates.size} driver iqamas for 3 months from their previous expiry dates.`);
    } catch (error) {
      setRenewalTargets([]);
      setDriverActionError(error instanceof Error ? error.message : 'تعذر تجديد الإقامات المحددة');
    } finally {
      setRenewalLoading(false);
    }
  };

  const freelancerIds = getFreelancerDriverIds(drivers, rentals || []);
  const regularDrivers = rentals === null ? [] : drivers.filter((driver) => !freelancerIds.has(driver.id));
  const freelancerDrivers = rentals === null ? [] : drivers.filter((driver) => freelancerIds.has(driver.id));
  const visibleDrivers = driverGroup === 'regular' ? regularDrivers : freelancerDrivers;
  const selectableVisibleDrivers = visibleDrivers.filter((driver) => renewIqamaExpiryDate(driver.iqamaExpiryDate));
  const allSelectableDriversSelected = selectableVisibleDrivers.length > 0 &&
    selectableVisibleDrivers.every((driver) => selectedDriverIds.has(driver.id));
  const documentComplianceDrivers = visibleDrivers.filter(isDriverDocumentComplianceRelevant);
  const activeDrivers = visibleDrivers.filter((d) => d.status === 'active').length;
  const vacationDrivers = visibleDrivers.filter((d) => d.status === 'vacation').length;
  const expiringLicenses = documentComplianceDrivers.filter((d) => {
    const days = getDaysUntil(d.licenseExpiryDate);
    return days !== null && days <= 30;
  }).length;
  const iqamaAlerts = documentComplianceDrivers.filter((driver) => {
    const days = getDaysUntil(driver.iqamaExpiryDate);
    return days !== null && days <= 30;
  }).length;
  const driversWithoutIqamaDate = documentComplianceDrivers.filter(
    (driver) => getDaysUntil(driver.iqamaExpiryDate) === null
  ).length;
  const driversWithMissingDocs = documentComplianceDrivers.filter((driver) => getMissingDriverDocuments(driver).length > 0);
  const missingDocsCount = documentComplianceDrivers.reduce(
    (total, driver) => total + getMissingDriverDocuments(driver).length,
    0
  );

  const statusBadges: Record<DriverStatus, { label: string; color: string }> = {
    active: { label: language === 'ar' ? 'نشط' : 'Active', color: 'bg-emerald-100 text-emerald-800' },
    inactive: { label: language === 'ar' ? 'غير نشط' : 'Inactive', color: 'bg-slate-100 text-slate-700' },
    suspended: { label: language === 'ar' ? 'موقوف' : 'Suspended', color: 'bg-rose-100 text-rose-800' },
    vacation: { label: language === 'ar' ? 'إجازة' : 'Vacation', color: 'bg-blue-100 text-blue-800' },
    sick_leave: { label: language === 'ar' ? 'مرضي' : 'Sick Leave', color: 'bg-amber-100 text-amber-800' },
    terminated: { label: language === 'ar' ? 'منتهي' : 'Terminated', color: 'bg-slate-200 text-slate-600' },
  };

  const columns: Column<Driver>[] = [
    ...(canRenewIqama ? [{
      header: language === 'ar' ? 'تحديد' : 'Select',
      exportable: false,
      className: 'w-10',
      render: (driver: Driver) => {
        const selectable = Boolean(renewIqamaExpiryDate(driver.iqamaExpiryDate));
        return (
          <input
            type="checkbox"
            checked={selectedDriverIds.has(driver.id)}
            disabled={!selectable}
            onClick={(event) => event.stopPropagation()}
            onChange={() => setSelectedDriverIds((current) => {
              const next = new Set(current);
              if (next.has(driver.id)) next.delete(driver.id);
              else next.add(driver.id);
              return next;
            })}
            aria-label={language === 'ar'
              ? `تحديد ${driver.fullName} لتجديد الإقامة`
              : `Select ${driver.fullName} for iqama renewal`}
            title={selectable
              ? (language === 'ar' ? 'تحديد للتجديد الجماعي' : 'Select for bulk renewal')
              : (language === 'ar' ? 'أضف تاريخ انتهاء صحيح أولاً' : 'Add a valid expiry date first')}
            className="h-4 w-4 rounded border-slate-300 text-emerald-600 disabled:cursor-not-allowed disabled:opacity-40"
          />
        );
      },
    } satisfies Column<Driver>] : []),
    {
      header: language === 'ar' ? 'اسم الكابتن' : 'Driver Name',
      accessor: 'fullName',
      sortable: true,
      render: (drv) => (
        <div className="flex items-center gap-2.5">
          <DriverAvatar driver={drv} />
          <div>
            <p className="font-bold text-slate-900 leading-tight">{drv.fullName}</p>
            {freelancerIds.has(drv.id) && (
              <span className="text-[10px] font-semibold text-indigo-700">
                {language === 'ar' ? 'سائق فريلانسر' : 'Freelance driver'}
              </span>
            )}
            <p className="text-[10px] text-slate-400 font-mono mt-0.5">{drv.phone}</p>
          </div>
        </div>
      ),
    },
    {
      header: language === 'ar' ? 'رقم الإقامة' : 'Iqama Number',
      accessor: 'iqamaNumber',
      sortable: true,
      render: (drv) => <span className="font-mono text-slate-700">{drv.iqamaNumber}</span>,
    },
    {
      header: 'Rider Id',
      accessor: 'riderId',
      sortable: true,
      render: (drv) => <span className="font-mono text-slate-700">{drv.riderId || '—'}</span>,
    },
    {
      header: language === 'ar' ? 'الجنسية' : 'Nationality',
      accessor: 'nationality',
      render: (drv) => <span className="text-slate-600">{drv.nationality}</span>,
    },
    {
      header: language === 'ar' ? 'انتهاء الإقامة' : 'Iqama Expiry',
      accessor: 'iqamaExpiryDate',
      sortable: true,
      render: (drv) => {
        const diff = getDaysUntil(drv.iqamaExpiryDate);
        const isUrgent = diff !== null && diff <= 15;
        const isWarning = diff !== null && diff <= 30;
        return (
          <div className="flex flex-col items-start gap-1">
            <span className="font-mono text-slate-700">{drv.iqamaExpiryDate || (language === 'ar' ? 'غير مسجل' : 'Not set')}</span>
            {diff === null ? (
              <span className="px-1.5 py-0.5 text-[9px] font-bold bg-slate-100 text-slate-600 rounded-md">
                {language === 'ar' ? 'أضف تاريخ الانتهاء' : 'Add expiry date'}
              </span>
            ) : isUrgent ? (
              <span className="px-1.5 py-0.5 text-[9px] font-bold bg-rose-100 text-rose-700 rounded-md">
                {diff < 0
                  ? (language === 'ar' ? `منتهية منذ ${Math.abs(diff)} يوم` : `Expired ${Math.abs(diff)}d ago`)
                  : (language === 'ar' ? `تنتهي خلال ${diff} يوم` : `Expires in ${diff}d`)}
              </span>
            ) : isWarning ? (
              <span className="px-1.5 py-0.5 text-[9px] font-bold bg-amber-100 text-amber-700 rounded-md">
                {language === 'ar' ? `متبقي ${diff} يوم` : `${diff} days left`}
              </span>
            ) : null}
          </div>
        );
      },
    },
    {
      header: language === 'ar' ? 'انتهاء الرخصة' : 'License Expiry',
      accessor: 'licenseExpiryDate',
      sortable: true,
      render: (drv) => {
        const diff = getDaysUntil(drv.licenseExpiryDate);
        const isUrgent = diff !== null && diff <= 15;
        const isWarning = diff !== null && diff <= 30;
        return (
          <div className="flex items-center gap-1.5">
            <span className="font-mono">{drv.licenseExpiryDate || (language === 'ar' ? 'غير مسجل' : 'Not set')}</span>
            {isUrgent ? (
              <span className="px-1.5 py-0.5 text-[9px] font-bold bg-rose-100 text-rose-700 rounded-md">
                {diff < 0
                  ? (language === 'ar' ? `منتهية منذ ${Math.abs(diff)} يوم` : `Expired ${Math.abs(diff)}d ago`)
                  : (language === 'ar' ? `ينتهي قريباً (${diff} يوم)` : `Expiring soon (${diff}d)`)}
              </span>
            ) : isWarning ? (
              <span className="px-1.5 py-0.5 text-[9px] font-bold bg-amber-100 text-amber-700 rounded-md">
                {language === 'ar' ? `متبقي ${diff} يوم` : `${diff} days left`}
              </span>
            ) : null}
          </div>
        );
      },
    },
    {
      header: language === 'ar' ? 'اكتمال المستندات' : 'Document Status',
      accessor: 'id',
      render: (drv) => {
        const missing = getMissingDriverDocuments(drv, language);
        return missing.length === 0 ? (
          <span className="inline-flex px-2 py-1 rounded-lg text-[10px] font-bold bg-emerald-100 text-emerald-800">
            {language === 'ar' ? 'مكتملة' : 'Complete'}
          </span>
        ) : (
          <span
            title={missing.join('، ')}
            className="inline-flex px-2 py-1 rounded-lg text-[10px] font-bold bg-rose-100 text-rose-800"
          >
            {language === 'ar'
              ? `ناقص ${missing.length}: ${missing.slice(0, 2).join('، ')}${missing.length > 2 ? '…' : ''}`
              : `${missing.length} missing: ${missing.slice(0, 2).join(', ')}${missing.length > 2 ? '…' : ''}`}
          </span>
        );
      },
    },
    {
      header: language === 'ar' ? 'الحالة' : 'Status',
      accessor: 'status',
      render: (drv) => {
        const badge = statusBadges[drv.status] || { label: drv.status, color: 'bg-slate-100' };
        return (
          <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${badge.color}`}>
            {badge.label}
          </span>
        );
      },
    },
    {
      header: language === 'ar' ? 'الإجراءات' : 'Actions',
      className: 'text-end',
      render: (drv) => (
        <div className="flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
          <button
            onClick={() => {
              setSelectedDriver(drv);
              setIsDetailOpen(true);
            }}
            title={language === 'ar' ? 'الملف الشامل' : 'Full Profile'}
            className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
          >
            <Eye className="w-4 h-4" />
          </button>
          {driverGroup === 'regular' && canAccess(['general_manager', 'operations_manager', 'supervisor']) && (
            <button
              onClick={() => {
                setEditingDriver(drv);
                setIsFormOpen(true);
              }}
              title={language === 'ar' ? 'تعديل البيانات' : 'Edit Details'}
              className="p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
            >
              <Edit2 className="w-4 h-4" />
            </button>
          )}
          {canAccess(['general_manager']) && (
            <button
              onClick={() => setDriverToToggle(drv)}
              disabled={!['active', 'inactive'].includes(drv.status)}
              title={drv.status === 'inactive' ? 'إعادة تنشيط السائق' : 'إيقاف السائق مع حفظ سجلاته'}
              className="p-1.5 text-amber-700 hover:bg-amber-50 rounded-lg disabled:opacity-40"
            >
              <UserCheck className="w-4 h-4" />
            </button>
          )}
          {canRenewIqama && (
            <button
              type="button"
              onClick={() => setRenewalTargets([drv])}
              disabled={!renewIqamaExpiryDate(drv.iqamaExpiryDate)}
              title={language === 'ar'
                ? 'تجديد الإقامة 3 أشهر من تاريخ الانتهاء الحالي'
                : 'Renew iqama for 3 months from current expiry'}
              aria-label={language === 'ar'
                ? `تجديد إقامة ${drv.fullName} 3 أشهر`
                : `Renew ${drv.fullName} iqama for 3 months`}
              className="px-1.5 py-1 text-emerald-700 hover:bg-emerald-50 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1"
            >
              <RefreshCw className="w-4 h-4" />
              <span className="text-[10px] font-bold">{language === 'ar' ? '3ش' : '3m'}</span>
            </button>
          )}
          {canAccess(['general_manager', 'operations_manager']) && (
            <button
              onClick={() => setDriverToDelete(drv)}
              title={language === 'ar' ? 'حذف' : 'Delete'}
              className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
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
      {driverActionError && <div role="alert" className="rounded-xl bg-rose-50 p-3 text-xs text-rose-700">{driverActionError}</div>}
      {renewalSuccess && <div role="status" className="rounded-xl bg-emerald-50 p-3 text-xs font-semibold text-emerald-700">{renewalSuccess}</div>}
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">
            {language === 'ar' ? 'إدارة السائقين والكباتن' : 'Drivers & Couriers Management'}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {language === 'ar'
              ? 'متابعة السجلات الرسمية، الرخص والإقامات، إسناد المركبات والمنصات وتتبع الأداء.'
              : 'Track official records, licenses and iqamas, vehicle & platform assignments, and performance.'}
          </p>
        </div>

        {canAccess(['general_manager', 'operations_manager', 'supervisor']) && (
          <button
            onClick={() => {
              setEditingDriver(null);
              setIsFormOpen(true);
            }}
            className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
          >
            <PlusCircle className="w-4 h-4" />
            <span>{language === 'ar' ? 'إضافة كابتن جديد' : 'Add New Driver'}</span>
          </button>
        )}
      </div>

      <div role="tablist" aria-label={language === 'ar' ? 'تصنيف السائقين' : 'Driver groups'} className="flex flex-wrap gap-2">
        <button
          type="button"
          role="tab"
          aria-selected={driverGroup === 'regular'}
          onClick={() => {
            setDriverGroup('regular');
            setSelectedDriverIds(new Set());
          }}
          className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${driverGroup === 'regular' ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 border border-slate-200'}`}
        >
          {language === 'ar' ? 'السائقون' : 'Drivers'} ({regularDrivers.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={driverGroup === 'freelancer'}
          onClick={() => {
            setDriverGroup('freelancer');
            setSelectedDriverIds(new Set());
          }}
          className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${driverGroup === 'freelancer' ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 border border-slate-200'}`}
        >
          {language === 'ar' ? 'سائقو الفريلانسر' : 'Freelance drivers'} ({freelancerDrivers.length})
        </button>
      </div>
      {rentalsError && (
        <p role="alert" className="text-xs font-semibold text-rose-700">
          {language === 'ar'
            ? 'تعذر تحديث عقود الفريلانسر لتصنيف السائقين؛ ستُعاد المحاولة تلقائياً.'
            : 'Could not refresh freelancer rentals for driver classification; retrying automatically.'}
        </p>
      )}
      {rentals === null && !rentalsError && (
        <p role="status" className="text-xs text-slate-500">
          {language === 'ar' ? 'جارٍ تحميل تصنيف السائقين...' : 'Loading driver classifications...'}
        </p>
      )}
      {driverGroup === 'freelancer' && (
        <p className="text-xs text-slate-500">
          {language === 'ar'
            ? 'يُضاف سائقو الفريلانسر من إدارة الفريلانسر والحسابات المؤجرة.'
            : 'Freelance drivers are added through Freelancers & Rented Accounts.'}
        </p>
      )}

      {/* KPI Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-4">
        <StatCard
          title={language === 'ar' ? 'إجمالي الكباتن' : 'Total Drivers'}
          value={visibleDrivers.length}
          subtitle={language === 'ar' ? 'في القسم المحدد' : 'In selected group'}
          icon={Users}
          colorScheme="gold"
          collectionName="drivers"
        />
        <StatCard
          title={language === 'ar' ? 'الكباتن النشطون' : 'Active Drivers'}
          value={activeDrivers}
          subtitle={language === 'ar' ? 'على رأس العمل الميداني' : 'On duty'}
          icon={UserCheck}
          colorScheme="emerald"
          collectionName="drivers"
        />
        <StatCard
          title={language === 'ar' ? 'في إجازة وعطلات' : 'On Leave'}
          value={vacationDrivers}
          subtitle={language === 'ar' ? 'معتمدة بدون تعارض' : 'Approved leave'}
          icon={Users}
          colorScheme="blue"
          collectionName="leaves"
        />
        <StatCard
          title={language === 'ar' ? 'رخص تنتهي قريباً' : 'Expiring Licenses'}
          value={expiringLicenses}
          subtitle={language === 'ar' ? 'أقل من 30 يوم للتجديد' : 'Under 30 days'}
          icon={AlertTriangle}
          colorScheme="rose"
          collectionName="documents"
        />
        <StatCard
          title={language === 'ar' ? 'إقامات منتهية أو قريبة' : 'Iqamas Expired or Expiring'}
          value={iqamaAlerts}
          subtitle={
            language === 'ar'
              ? `${driversWithoutIqamaDate} بدون تاريخ انتهاء`
              : `${driversWithoutIqamaDate} missing expiry date`
          }
          icon={CalendarDays}
          colorScheme="rose"
          collectionName="drivers"
        />
        <StatCard
          title={language === 'ar' ? 'سائقون بمستندات ناقصة' : 'Drivers Missing Documents'}
          value={driversWithMissingDocs.length}
          subtitle={
            language === 'ar'
              ? `${missingDocsCount} مستند ناقص إجمالاً`
              : `${missingDocsCount} missing documents total`
          }
          icon={FileWarning}
          colorScheme="amber"
          collectionName="documents"
        />
      </div>

      {/* Main Table */}
      <Table
        key={driverGroup}
        data={visibleDrivers}
        columns={columns}
        keyExtractor={(item) => item.id}
        searchPlaceholder={
          language === 'ar'
            ? 'بحث باسم الكابتن أو رقم الإقامة أو الجوال...'
            : 'Search by driver name, iqama or phone...'
        }
        searchFilter={(item, query) =>
          item.fullName.toLowerCase().includes(query) ||
          item.iqamaNumber.includes(query) ||
          (item.riderId || '').toLowerCase().includes(query) ||
          item.phone.includes(query)
        }
        filterOptions={[
          { label: language === 'ar' ? 'نشط (Active)' : 'Active', filterFn: (d) => d.status === 'active' },
          { label: language === 'ar' ? 'غير نشط (Inactive)' : 'Inactive', filterFn: (d) => d.status === 'inactive' },
          { label: language === 'ar' ? 'إجازة (Vacation)' : 'Vacation', filterFn: (d) => d.status === 'vacation' },
          { label: language === 'ar' ? 'موقوف (Suspended)' : 'Suspended', filterFn: (d) => d.status === 'suspended' },
        ]}
        actions={canRenewIqama ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSelectedDriverIds(allSelectableDriversSelected
                  ? new Set()
                  : new Set(selectableVisibleDrivers.map((driver) => driver.id)));
              }}
              disabled={selectableVisibleDrivers.length === 0}
              className="px-3 py-2 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold transition-colors disabled:opacity-40 flex items-center gap-1.5"
            >
              <CheckSquare2 className="w-3.5 h-3.5" />
              {allSelectableDriversSelected
                ? (language === 'ar' ? 'إلغاء تحديد الكل' : 'Clear all')
                : (language === 'ar' ? 'تحديد الكل' : 'Select all')}
            </button>
            <button
              type="button"
              onClick={() => setRenewalTargets(visibleDrivers.filter((driver) => selectedDriverIds.has(driver.id)))}
              disabled={selectedDriverIds.size === 0}
              className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-colors disabled:opacity-40 flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {language === 'ar' ? `تجديد المحدد 3 أشهر (${selectedDriverIds.size})` : `Renew selected 3 months (${selectedDriverIds.size})`}
            </button>
          </div>
        ) : undefined}
        onRowClick={(item) => {
          setSelectedDriver(item);
          setIsDetailOpen(true);
        }}
        exportFileName={driverGroup === 'freelancer' ? 'fleetops_freelance_drivers' : 'fleetops_drivers'}
      />

      {/* Modals */}
      <ConfirmDialog
        isOpen={renewalTargets.length > 0}
        onClose={() => {
          if (!renewalLoading) setRenewalTargets([]);
        }}
        onConfirm={() => { void handleRenewIqama(); }}
        title={renewalTargets.length === 1
          ? (language === 'ar' ? 'تجديد إقامة سائق 3 أشهر' : 'Renew Driver Iqama for 3 Months')
          : (language === 'ar' ? 'تجديد إقامات السائقين 3 أشهر' : 'Renew Driver Iqamas for 3 Months')}
        message={renewalTargets.length === 1
          ? (language === 'ar'
            ? `${renewalTargets[0].fullName}: من ${renewalTargets[0].iqamaExpiryDate} إلى ${renewIqamaExpiryDate(renewalTargets[0].iqamaExpiryDate) || ''}. سيتم اعتبار التاريخ الجديد نهاية 3 أشهر تقويمية من تاريخ الانتهاء الحالي.`
            : `${renewalTargets[0].fullName}: ${renewalTargets[0].iqamaExpiryDate} to ${renewIqamaExpiryDate(renewalTargets[0].iqamaExpiryDate) || ''}. The new date is three calendar months after the current expiry date.`)
          : (language === 'ar'
            ? `سيتم تجديد إقامة ${renewalTargets.length} سائقين، بإضافة 3 أشهر تقويمية إلى تاريخ انتهاء كل إقامة. ${renewalTargets.slice(0, 3).map((driver) =>
              `${driver.fullName}: ${renewIqamaExpiryDate(driver.iqamaExpiryDate) || ''}`).join(' • ')}${renewalTargets.length > 3 ? '…' : ''}`
            : `Renew ${renewalTargets.length} driver iqamas by adding three calendar months to each current expiry date. ${renewalTargets.slice(0, 3).map((driver) =>
              `${driver.fullName}: ${renewIqamaExpiryDate(driver.iqamaExpiryDate) || ''}`).join(' • ')}${renewalTargets.length > 3 ? '…' : ''}`)}
        confirmLabel={language === 'ar'
          ? (renewalTargets.length === 1 ? 'تجديد الإقامة' : `تجديد ${renewalTargets.length} إقامات`)
          : (renewalTargets.length === 1 ? 'Renew Iqama' : `Renew ${renewalTargets.length} Iqamas`)}
        variant="primary"
        loading={renewalLoading}
      />
      <ConfirmDialog
        isOpen={!!driverToToggle}
        onClose={() => setDriverToToggle(null)}
        onConfirm={() => { void handleToggleDriver(); }}
        title={driverToToggle?.status === 'inactive' ? 'إعادة تنشيط السائق' : 'إيقاف السائق'}
        message={driverToToggle?.status === 'inactive'
          ? 'ستتم إعادة تنشيط السائق مع الإبقاء على جميع سجلاته وارتباطاته الحالية.'
          : 'سيتغير وضع السائق إلى غير نشط دون حذف سجلاته أو تغيير المركبات والورديات والارتباطات القائمة. راجع الارتباطات التشغيلية بشكل منفصل.'}
        confirmLabel="تأكيد"
        variant="warning"
        loading={toggleLoading}
      />
      <DriverDetailModal
        driver={drivers.find((driver) => driver.id === selectedDriver?.id) || selectedDriver}
        isOpen={isDetailOpen}
        onClose={() => {
          setIsDetailOpen(false);
          setSelectedDriver(null);
        }}
      />

      <DriverFormModal
        isOpen={isFormOpen}
        onClose={() => {
          setIsFormOpen(false);
          setEditingDriver(null);
        }}
        onSubmit={handleCreateOrUpdate}
        initialData={editingDriver}
      />

      <DeleteWithPasswordModal
        isOpen={!!driverToDelete}
        onClose={() => setDriverToDelete(null)}
        onConfirm={handleDeleteConfirm}
        itemTitle={`الكابتن: ${driverToDelete?.fullName || ''} (${driverToDelete?.iqamaNumber || ''})`}
        itemType={language === 'ar' ? 'سجل كابتن' : 'Driver Record'}
        warningNote={
          language === 'ar'
            ? 'قد يمنع النظام حذف السائق المرتبط بسجلات. استخدم زر إيقاف السائق بجانب اسمه للإبقاء على سجلاته بدلاً من الحذف.'
            : 'A driver with linked records may not be deleted. Use the deactivate action beside their name to preserve their history.'
        }
        loading={deleteLoading}
      />
    </div>
  );
};
