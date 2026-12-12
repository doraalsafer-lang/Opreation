import React, { useState, useEffect, useMemo } from 'react';
import {
  Fuel,
  PlusCircle,
  AlertTriangle,
  FileText,
  Trash2,
  TrendingUp,
  Truck,
  CheckCircle2,
  Cpu,
  CreditCard,
  Edit2,
  ShieldCheck,
  Ban,
  Activity,
  Layers,
  Calendar,
  Clock,
  Sun,
  Moon,
  Search,
  Filter,
  User,
  Download,
  Wallet,
  Gauge,
  Sparkles,
  Settings,
  RefreshCw,
  Zap,
  Printer,
  BarChart3,
  PieChart as PieChartIcon,
  Eye,
  Repeat,
  Info,
  CalendarRange,
  ArrowUpRight,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip as RechartsTooltip,
  Legend as RechartsLegend,
} from 'recharts';
import { Modal } from '../../components/common/Modal';
import { Table, Column } from '../../components/common/Table';
import { StatCard } from '../../components/common/StatCard';
import { FuelFormModal } from './FuelFormModal';
import { FuelChipModal } from './FuelChipModal';
import { FuelContractModal } from './FuelContractModal';
import { FuelReconcileModal } from './FuelReconcileModal';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import { DeleteWithPasswordModal } from '../../components/common/DeleteWithPasswordModal';
import { FinancialOperatorBadge } from '../../components/common/FinancialOperatorBadge';
import {
  FuelRecord,
  FuelChip,
  FuelChipSystem,
  Vehicle,
  Driver,
  VehicleShift,
  VehicleShiftType,
} from '../../types';
import {
  subscribeToCollection,
  createDocument,
  deleteDocument,
  softDeleteDocumentWithPassword,
  updateDocument,
  fetchCollection,
  fetchCollectionStrict,
  OperationalSyncError,
} from '../../services/dataService';
import { loadCompanySettings, CompanyProfileSettings } from '../../services/settingsService';
import { logAuditAction } from '../../services/auditService';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { exportToEnterpriseExcel } from '../../utils/excelExport';
import { translateKnownPrintPhrase } from '../../utils/printI18n';
import { fuelChipSystemLabel, fuelDatePeriodRange, fuelQuotaStatusLabel, fuelRecordDateLabel, fuelRecordInDateRange, fuelShiftLabel, summarizeFuelRecords, type FuelDatePeriod } from './fuelReport';
import { printFuelRecord } from './printFuelRecord';

export const FuelManagement: React.FC = () => {
  const { currentUser, canAccess } = useAuth();
  const { t, language } = useLanguage();
  const [companySettings, setCompanySettings] = useState<CompanyProfileSettings>(loadCompanySettings());

  // Sub-tabs
  const [activeTab, setActiveTab] = useState<'dispenses' | 'today_monitor' | 'cards' | 'analytics' | 'contracts'>('dispenses');
  const [selectedCardForDetails, setSelectedCardForDetails] = useState<FuelChip | null>(null);
  const [cardCycleFilter, setCardCycleFilter] = useState<string>('all');
  const [renewingCard, setRenewingCard] = useState<FuelChip | null>(null);

  // D1 data collections
  const [fuelRecords, setFuelRecords] = useState<FuelRecord[]>([]);
  const [fuelChips, setFuelChips] = useState<FuelChip[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [shifts, setShifts] = useState<VehicleShift[]>([]);

  // Modals
  const [isRecordModalOpen, setIsRecordModalOpen] = useState(false);
  const [isChipModalOpen, setIsChipModalOpen] = useState(false);
  const [isContractModalOpen, setIsContractModalOpen] = useState(false);
  const [editingChip, setEditingChip] = useState<FuelChip | null>(null);
  const [editingRecord, setEditingRecord] = useState<FuelRecord | null>(null);
  const [recordToApprove, setRecordToApprove] = useState<FuelRecord | null>(null);
  const [recordToReconcile, setRecordToReconcile] = useState<FuelRecord | null>(null);
  const [approving, setApproving] = useState(false);
  const [recordError, setRecordError] = useState('');
  const [preselectedDriverId, setPreselectedDriverId] = useState<string | undefined>(undefined);

  const [recordToDelete, setRecordToDelete] = useState<FuelRecord | null>(null);
  const [chipToDelete, setChipToDelete] = useState<FuelChip | null>(null);

  // Search & Filter States
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedSystemFilter, setSelectedSystemFilter] = useState<string>('all');
  const [selectedShiftFilter, setSelectedShiftFilter] = useState<string>('all');
  const [todayStatusFilter, setTodayStatusFilter] = useState<'all' | 'claimed' | 'pending'>('all');
  const [datePeriod, setDatePeriod] = useState<FuelDatePeriod>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const todayStr = new Date().toISOString().slice(0, 10);

  useEffect(() => {
    const unsubRecords = subscribeToCollection<FuelRecord>('fuel_records', setFuelRecords);
    const unsubChips = subscribeToCollection<FuelChip>('fuel_chips', setFuelChips);
    const unsubShifts = subscribeToCollection<VehicleShift>('vehicle_shifts', setShifts);

    async function loadMeta() {
      const [v, d] = await Promise.all([
        fetchCollection<Vehicle>('vehicles'),
        fetchCollection<Driver>('drivers'),
      ]);
      setVehicles(v);
      setDrivers(d);
    }
    loadMeta();

    return () => {
      unsubRecords();
      unsubChips();
      unsubShifts();
    };
  }, []);

  // Save new refuel / quota dispense record
  const handleCreateFuelRecord = async (data: Partial<FuelRecord>) => {
    if (editingRecord) {
      await updateDocument<FuelRecord & { expectedUpdatedAt?: string | null; expectedFuelRevision?: number }>('fuel_records', editingRecord.id, {
        ...data,
        expectedUpdatedAt: editingRecord.updatedAt ?? null,
        expectedFuelRevision: editingRecord.fuelRevision ?? 0,
      });
      await logAuditAction(currentUser, 'UPDATE_FUEL_RECORD', 'fuel_records', editingRecord.id, 'تعديل سجل تعبئة وصرف حصة الوقود');
      setFuelRecords(await fetchCollection<FuelRecord>('fuel_records'));
      return;
    }
    let id: string;
    try {
      id = await createDocument('fuel_records', data);
    } catch (error) {
      if (error instanceof OperationalSyncError && error.collection === 'fuel_records') {
        setRecordError(`تم حفظ سجل الوقود ${error.recordId} وتحديث البطاقة المرتبطة إن وجدت، لكن تعذرت مزامنة المركبة أو التنبيه: ${error.message}`);
        return;
      }
      throw error;
    }

    await logAuditAction(
      currentUser,
      'LOG_FUEL',
      'fuel_records',
      id,
      `تسجيل صرف حصة وقود للمندوب بمبلغ ${data.totalCost} ر.س عبر نظام (${data.chipSystem || 'شريحة'})`
    );
  };

  const handleApproveFuelRecord = async () => {
    if (!recordToApprove) return;
    setApproving(true);
    setRecordError('');
    try {
      await updateDocument<FuelRecord & { expectedUpdatedAt?: string | null; expectedFuelRevision?: number }>('fuel_records', recordToApprove.id, {
        approvalStatus: 'approved',
        expectedUpdatedAt: recordToApprove.updatedAt ?? null,
        expectedFuelRevision: recordToApprove.fuelRevision ?? 0,
      });
      await logAuditAction(currentUser, 'APPROVE_FUEL_RECORD', 'fuel_records', recordToApprove.id, 'الاعتماد النهائي لسجل الوقود');
      setRecordToApprove(null);
      setFuelRecords(await fetchCollection<FuelRecord>('fuel_records'));
    } catch (err) {
      setRecordError(err instanceof Error ? err.message : 'تعذر اعتماد سجل الوقود');
      setRecordToApprove(null);
    } finally {
      setApproving(false);
    }
  };

  // Create / Update Driver Fuel Card
  const handleSaveFuelChip = async (chipData: Partial<FuelChip>) => {
    if (editingChip) {
      await updateDocument<FuelChip>('fuel_chips', editingChip.id, {
        ...chipData,
        updatedAt: new Date().toISOString(),
      });
      await logAuditAction(
        currentUser,
        'UPDATE_FUEL_CHIP',
        'fuel_chips',
        editingChip.id,
        `تعديل بيانات بطاقة الوقود للمندوب: ${chipData.chipNumber} (${chipData.system})`
      );
    } else {
      const newId = `chip-${Date.now()}`;
      await createDocument<FuelChip>('fuel_chips', {
        ...chipData,
        currentMonthSpent: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      } as any);
      await logAuditAction(
        currentUser,
        'ISSUE_FUEL_CHIP',
        'fuel_chips',
        newId,
        `إصدار وتسليم بطاقة وقود جديدة للمندوب: ${chipData.chipNumber} (${chipData.system})`
      );
    }
    setEditingChip(null);
  };

  const handleToggleChipStatus = async (chip: FuelChip) => {
    const nextStatus = chip.status === 'active' ? 'suspended' : 'active';
    await updateDocument<FuelChip>('fuel_chips', chip.id, {
      status: nextStatus,
      updatedAt: new Date().toISOString(),
    });
    await logAuditAction(
      currentUser,
      'TOGGLE_CHIP_STATUS',
      'fuel_chips',
      chip.id,
      `تغيير حالة بطاقة الوقود ${chip.chipNumber} إلى (${nextStatus})`
    );
  };

  const handleRenewChipCycle = async (chip: FuelChip) => {
    const currentMonthStr = chip.cycleMonth || new Date().toISOString().slice(0, 7);
    const [yearStr, monthStr] = currentMonthStr.split('-');
    const y = parseInt(yearStr, 10);
    const m = parseInt(monthStr, 10);
    const nextDate = new Date(Date.UTC(y, m, 1)); // month index in Date is 0-11, so m = next month
    const nextMonthStr = `${nextDate.getUTCFullYear()}-${String(nextDate.getUTCMonth() + 1).padStart(2, '0')}`;

    const lastDay = new Date(Date.UTC(nextDate.getUTCFullYear(), nextDate.getUTCMonth() + 1, 0)).getUTCDate();
    const nextStart = `${nextMonthStr}-01`;
    const nextEnd = `${nextMonthStr}-${String(lastDay).padStart(2, '0')}`;

    const budget = chip.monthlyBudget || chip.monthlyQuota || 1200;
    const spent = chip.currentMonthSpent || 0;
    const unused = Math.max(0, budget - spent);
    const rolloverToAdd = chip.rolloverAllowed ? unused : 0;

    await updateDocument<FuelChip>('fuel_chips', chip.id, {
      cycleMonth: nextMonthStr,
      cycleStartDate: nextStart,
      cycleEndDate: nextEnd,
      currentMonthSpent: 0,
      currentDaySpent: 0,
      status: 'active',
      rolloverAmount: rolloverToAdd,
      remainingBalance: budget + rolloverToAdd,
      updatedAt: new Date().toISOString(),
    });

    await logAuditAction(
      currentUser,
      'RENEW_FUEL_CHIP_CYCLE',
      'fuel_chips',
      chip.id,
      `تجديد الدورة الشهرية لبطاقة الوقود (${chip.chipNumber}) إلى شهر ${nextMonthStr} وترحيل ${rolloverToAdd} ر.س`
    );
    setRenewingCard(null);
  };

  const handleDeleteRecord = async (reason: string) => {
    if (!recordToDelete || !currentUser) return;
    const driverName = getDriverName(recordToDelete.driverId);
    const isApproved = recordToDelete.approvalStatus === 'approved';
    await softDeleteDocumentWithPassword(
      'fuel_records',
      recordToDelete.id,
      `سجل صرف وقود: للمندوب ${driverName} بمبلغ ${recordToDelete.totalCost} ر.س (${recordToDelete.liters || 0} لتر)${isApproved ? ' [معتمد نهائياً]' : ''}`,
      recordToDelete,
      currentUser,
      reason,
      `تاريخ: ${recordToDelete.date} • المحطة: ${recordToDelete.gasStation || '-'} • النظام: ${recordToDelete.chipSystem} • الحالة: ${isApproved ? 'معتمد نهائياً' : 'قيد الانتظار'}`
    );
    await logAuditAction(
      currentUser,
      'SOFT_DELETE_FUEL_RECORD',
      'fuel_records',
      recordToDelete.id,
      `حذف سجل وقود ${isApproved ? 'معتمد نهائياً ' : ''}للمندوب ${driverName} بمبلغ ${recordToDelete.totalCost} ر.س (${reason})`
    );
    setRecordToDelete(null);
  };

  const handleDeleteChip = async (reason: string) => {
    if (!chipToDelete || !currentUser) return;
    const driverName = getDriverName(chipToDelete.driverId);
    await softDeleteDocumentWithPassword(
      'fuel_chips',
      chipToDelete.id,
      `بطاقة وقود: ${chipToDelete.chipNumber} (${chipToDelete.system}) - المندوب: ${driverName}`,
      chipToDelete,
      currentUser,
      reason,
      `النظام: ${chipToDelete.system} • الحصة اليومية: ${chipToDelete.dailyQuota} ر.س`
    );
    await logAuditAction(
      currentUser,
      'SOFT_DELETE_FUEL_CHIP',
      'fuel_chips',
      chipToDelete.id,
      `حذف بطاقة وقود للمندوب ${driverName} (${chipToDelete.chipNumber})`
    );
    setChipToDelete(null);
  };

  // Helper getters
  const getVehiclePlate = (vId?: string) => {
    if (!vId) return 'غير محدد';
    const v = vehicles.find((item) => item.id === vId);
    return v ? `${v.make} (${v.plateNumber})` : vId;
  };

  const getDriverName = (dId?: string) => {
    if (!dId) return 'غير محدد';
    const d = drivers.find((item) => item.id === dId);
    return d ? d.fullName : dId;
  };

  const getChipSystemBadge = (sys?: FuelChipSystem) => {
    switch (sys) {
      case 'fleet_plus':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800 border border-blue-300">
            فلييت بلس (Fleet Plus)
          </span>
        );
      case 'waee':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
            واعي (Waee RFID)
          </span>
        );
      case 'sasco':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-800 border border-indigo-300">
            ساسكو أسطول (SASCO)
          </span>
        );
      case 'aldrees':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
            الدريس الذكية (Aldrees)
          </span>
        );
      case 'petromin':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-300">
            بترومين أسطول (Petromin)
          </span>
        );
      case 'naft':
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-300">
            شريحة نفط (Naft)
          </span>
        );
      default:
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-300">
            نقدي / مزود آخر
          </span>
        );
    }
  };

  const getShiftBadge = (shiftType?: VehicleShiftType | string) => {
    if (shiftType !== 'day_shift' && shiftType !== 'night_shift') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
          {fuelShiftLabel(shiftType)}
        </span>
      );
    }
    if (shiftType === 'night_shift') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-100 text-indigo-800 border border-indigo-200">
          <Moon className="w-3 h-3 text-indigo-600" />
          <span>المسائية (12س)</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
        <Sun className="w-3 h-3 text-amber-600" />
        <span>الصباحية (12س)</span>
      </span>
    );
  };

  const getChipStatusBadge = (status: FuelChip['status']) => {
    switch (status) {
      case 'active':
        return (
          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
            مفعلة وتعمل
          </span>
        );
      case 'suspended':
        return (
          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
            موقوفة مؤقتاً
          </span>
        );
      case 'limit_reached':
        return (
          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
            تجاوزت الحد الشهري
          </span>
        );
      case 'replacement_needed':
        return (
          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-200">
            تحتاج استبدال
          </span>
        );
    }
  };

  // Calculations for KPIs
  const totalCost = fuelRecords.reduce((acc, f) => acc + (f.totalCost || 0), 0);
  const totalLiters = fuelRecords.reduce((acc, f) => acc + (f.liters || 0), 0);

  // Today's stats
  const todayDispenses = fuelRecords.filter((f) => (f.date || '').startsWith(todayStr));
  const todayDailyDispenses = todayDispenses.filter((f) => !f.periodStart);
  const todayDispensedDrivers = new Set(todayDailyDispenses.map((f) => f.driverId));
  const todaySpentTotal = todayDispenses.reduce((acc, f) => acc + (f.totalCost || 0), 0);

  const totalRegisteredCards = fuelChips.length;
  const activeCardsCount = fuelChips.filter((c) => c.status === 'active').length;

  const totalMonthlyBudget = fuelChips.reduce((acc, c) => acc + (c.monthlyQuota || 0), 0);
  const totalMonthlySpent = fuelChips.reduce((acc, c) => acc + (c.currentMonthSpent || 0), 0);
  const budgetUtilization = totalMonthlyBudget > 0 ? Math.round((totalMonthlySpent / totalMonthlyBudget) * 100) : 0;

  // Breakdown by system
  const fleetPlusSpent = fuelRecords
    .filter((f) => f.chipSystem === 'fleet_plus')
    .reduce((acc, f) => acc + (f.totalCost || 0), 0);

  const waeeSpent = fuelRecords
    .filter((f) => f.chipSystem === 'waee')
    .reduce((acc, f) => acc + (f.totalCost || 0), 0);

  const sascoSpent = fuelRecords
    .filter((f) => f.chipSystem === 'sasco')
    .reduce((acc, f) => acc + (f.totalCost || 0), 0);

  // Filtered Fuel Records
  const filteredRecords = useMemo(() => {
    return fuelRecords.filter((rec) => {
      const dName = getDriverName(rec.driverId).toLowerCase();
      const vPlate = getVehiclePlate(rec.vehicleId).toLowerCase();
      const station = (rec.gasStation || '').toLowerCase();
      const chip = (rec.chipNumber || '').toLowerCase();
      const s = searchTerm.toLowerCase();

      const matchesSearch =
        !s || dName.includes(s) || vPlate.includes(s) || station.includes(s) || chip.includes(s);

      const matchesSystem =
        selectedSystemFilter === 'all' || rec.chipSystem === selectedSystemFilter;

      const matchesShift =
        selectedShiftFilter === 'all' || rec.shiftType === selectedShiftFilter;

      const matchesDate = datePeriod === 'all' || fuelRecordInDateRange(rec.date, dateFrom, dateTo);
      return matchesSearch && matchesSystem && matchesShift && matchesDate;
    });
  }, [fuelRecords, searchTerm, selectedSystemFilter, selectedShiftFilter, datePeriod, dateFrom, dateTo, drivers, vehicles]);

  // Today's Quota Monitor Items (Drivers on duty and their cards)
  const todayMonitorItems = useMemo(() => {
    // Collect all active drivers who have assigned vehicles or cards
    return drivers
      .filter((d) => d.status === 'active')
      .map((driver) => {
        const card = fuelChips.find((c) => c.driverId === driver.id);
        const vehicle =
          vehicles.find(
            (v) =>
              v.id === card?.vehicleId ||
              v.id === driver.assignedVehicleId ||
              v.currentDriverId === driver.id ||
              v.dayDriverId === driver.id ||
              v.nightDriverId === driver.id
          ) || null;

        const isNightShift = vehicle?.nightDriverId === driver.id || card?.shiftType === 'night_shift';
        const shiftType: VehicleShiftType = isNightShift ? 'night_shift' : 'day_shift';

        const todayFuel = todayDailyDispenses.filter((f) => f.driverId === driver.id);
        const hasClaimedToday = todayFuel.length > 0;
        const hasOverlappingPeriod = fuelRecords.some((f) => f.driverId === driver.id && !!f.periodStart &&
          !!f.periodEnd && f.periodStart <= todayStr && f.periodEnd >= todayStr);
        const todaySpent = todayFuel.reduce((sum, f) => sum + (f.totalCost || 0), 0);
        const dailyQuota = card?.dailyQuota || 40;

        let status: 'claimed' | 'pending' | 'exceeded' = 'pending';
        if (hasClaimedToday) {
          status = todaySpent > dailyQuota ? 'exceeded' : 'claimed';
        }

        return {
          driver,
          card,
          vehicle,
          shiftType,
          hasClaimedToday,
          hasOverlappingPeriod,
          todaySpent,
          dailyQuota,
          status,
          todayFuelRecord: todayFuel[0] || null,
        };
      })
      .filter((item) => {
        if (todayStatusFilter === 'claimed') return item.hasClaimedToday;
        if (todayStatusFilter === 'pending') return !item.hasClaimedToday;
        return true;
      });
  }, [drivers, fuelChips, vehicles, fuelRecords, todayDailyDispenses, todayStatusFilter, todayStr]);

  // Monthly Cards Filter & Metrics
  const availableCardCycles = useMemo(() => {
    const set = new Set<string>();
    fuelChips.forEach((c) => {
      if (c.cycleMonth) set.add(c.cycleMonth);
    });
    return Array.from(set).sort().reverse();
  }, [fuelChips]);

  const filteredChips = useMemo(() => {
    if (cardCycleFilter === 'all') return fuelChips;
    return fuelChips.filter((c) => c.cycleMonth === cardCycleFilter);
  }, [fuelChips, cardCycleFilter]);

  const cardsSummary = useMemo(() => {
    const targetChips = filteredChips;
    const totalBudgets = targetChips.reduce((sum, c) => sum + (c.monthlyBudget || c.monthlyQuota || 1200), 0);
    const totalSpent = targetChips.reduce((sum, c) => sum + (c.currentMonthSpent || 0), 0);
    const totalRollover = targetChips.reduce((sum, c) => sum + (c.rolloverAmount || 0), 0);
    const totalEmergency = targetChips.reduce((sum, c) => sum + (c.emergencyAllowance || 0), 0);
    const nearLimitCount = targetChips.filter((c) => {
      const budget = c.monthlyBudget || c.monthlyQuota || 1200;
      const spent = c.currentMonthSpent || 0;
      return budget > 0 && (spent / budget) >= 0.85;
    }).length;
    return {
      totalBudgets,
      totalSpent,
      remaining: Math.max(0, totalBudgets - totalSpent),
      totalRollover,
      totalEmergency,
      nearLimitCount,
      count: targetChips.length,
    };
  }, [filteredChips]);

  // Analytics Chart Data
  const analyticsData = useMemo(() => {
    // 1. Time-series (Spend & Liters)
    const dateMap = new Map<string, { date: string; cost: number; liters: number; count: number }>();
    fuelRecords.forEach((r) => {
      const d = (r.date || '').slice(0, 10) || 'غير محدد';
      const cur = dateMap.get(d) || { date: d, cost: 0, liters: 0, count: 0 };
      cur.cost += r.totalCost || 0;
      cur.liters += r.liters || 0;
      cur.count += 1;
      dateMap.set(d, cur);
    });
    const timeSeries = Array.from(dateMap.values())
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-14);

    // 2. Systems breakdown
    const sysMap = new Map<string, number>();
    fuelRecords.forEach((r) => {
      const s = r.chipSystem || 'fleet_plus';
      sysMap.set(s, (sysMap.get(s) || 0) + (r.totalCost || 0));
    });
    const systemColors: Record<string, string> = {
      fleet_plus: '#3b82f6',
      waee: '#10b981',
      sasco: '#f59e0b',
      aldrees: '#8b5cf6',
      petromin: '#ec4899',
      naft: '#06b6d4',
    };
    const systems = Array.from(sysMap.entries()).map(([sys, total]) => ({
      name: fuelChipSystemLabel(sys as FuelChipSystem),
      rawSystem: sys,
      value: total,
      color: systemColors[sys] || '#64748b',
    }));

    // 3. Top Consuming Drivers
    const driverMap = new Map<string, { name: string; cost: number; liters: number }>();
    fuelRecords.forEach((r) => {
      const name = getDriverName(r.driverId);
      const cur = driverMap.get(r.driverId) || { name, cost: 0, liters: 0 };
      cur.cost += r.totalCost || 0;
      cur.liters += r.liters || 0;
      driverMap.set(r.driverId, cur);
    });
    const topDrivers = Array.from(driverMap.values())
      .sort((a, b) => b.cost - a.cost)
      .slice(0, 6);

    // 4. Fuel Types
    const fuelMap = new Map<string, { type: string; cost: number; liters: number }>();
    fuelRecords.forEach((r) => {
      const t = r.fuelType || 'بنزين 91';
      const cur = fuelMap.get(t) || { type: t, cost: 0, liters: 0 };
      cur.cost += r.totalCost || 0;
      cur.liters += r.liters || 0;
      fuelMap.set(t, cur);
    });
    const fuelTypes = Array.from(fuelMap.values());

    // 5. Shift Distribution
    let dayCost = 0;
    let nightCost = 0;
    fuelRecords.forEach((r) => {
      if (r.shiftType === 'night_shift') {
        nightCost += r.totalCost || 0;
      } else {
        dayCost += r.totalCost || 0;
      }
    });
    const shiftsComparison = [
      { name: 'الوردية الصباحية (12س)', value: dayCost, color: '#f59e0b' },
      { name: 'الوردية المسائية (12س)', value: nightCost, color: '#6366f1' },
    ];

    // 6. Card Health
    let safe = 0;
    let warning = 0;
    let exceeded = 0;
    let suspended = 0;
    fuelChips.forEach((c) => {
      if (c.status === 'suspended') {
        suspended++;
        return;
      }
      const budget = c.monthlyBudget || c.monthlyQuota || 1200;
      const spent = c.currentMonthSpent || 0;
      const pct = budget > 0 ? (spent / budget) * 100 : 0;
      if (pct >= 95 || c.status === 'limit_reached') {
        exceeded++;
      } else if (pct >= 80) {
        warning++;
      } else {
        safe++;
      }
    });
    const cardHealth = [
      { name: 'ضمن الميزانية (<80%)', value: safe, color: '#10b981' },
      { name: 'اقترب من الحد (80%-95%)', value: warning, color: '#f59e0b' },
      { name: 'تجاوز الحد (≥95%)', value: exceeded, color: '#ef4444' },
      { name: 'بطاقات مجمدة', value: suspended, color: '#94a3b8' },
    ];

    return {
      timeSeries,
      systems,
      topDrivers,
      fuelTypes,
      shiftsComparison,
      cardHealth,
    };
  }, [fuelRecords, fuelChips, drivers]);

  // Quick Open Refuel Modal for a specific driver
  const handleQuickRefuel = (driverId: string) => {
    setEditingRecord(null);
    setPreselectedDriverId(driverId);
    setIsRecordModalOpen(true);
  };

  // Quick Issue Card for a driver
  const handleQuickIssueCard = (driverId: string) => {
    setPreselectedDriverId(driverId);
    setEditingChip(null);
    setIsChipModalOpen(true);
  };

  // Export to Excel
  const handleExportExcel = async () => {
    const filteredTotals = summarizeFuelRecords(filteredRecords);
    await exportToEnterpriseExcel({
      filename: `تقرير_صرف_حصص_الوقود_${todayStr}`,
      title: 'تقرير سجلات تعبئة وصرف حصص الوقود للأسطول والمناديب',
      subtitle: `تاريخ التصدير: ${todayStr} • منصة التعاقد: ${companySettings.fuelContractPlatformName || 'فلييت بلس/واعي'}`,
      columns: [
        { header: 'الفترة / تاريخ القيد', getValue: (f) => fuelRecordDateLabel(f) },
        { header: 'اسم المندوب', getValue: (f) => getDriverName(f.driverId) },
        { header: 'المركبة واللوحة', getValue: (f) => getVehiclePlate(f.vehicleId) },
        {
          header: 'الوردية (12 ساعة)',
          getValue: (f) => fuelShiftLabel(f.shiftType),
        },
        { header: 'نظام الشريحة', getValue: (f) => fuelChipSystemLabel(f.chipSystem) },
        { header: 'رقم البطاقة', accessor: 'chipNumber' },
        { header: 'طريقة المحاسبة', getValue: (f) => f.historicalRecorded ? 'تاريخي محتسب مسبقاً - دون خصم' : 'قيد عادي' },
        { header: 'الحصة اليومية (ر.س)', getValue: (f) => f.dailyQuotaAllowed || '-' },
        { header: 'المبلغ المصروف (ر.س)', accessor: 'totalCost' },
        { header: 'الكمية (لتر)', accessor: 'liters' },
        { header: 'سعر اللتر', accessor: 'pricePerLiter' },
        { header: 'محطة الوقود', accessor: 'gasStation' },
        { header: 'قراءة العداد (كم)', accessor: 'odometer' },
        { header: 'رقم الإيصال', accessor: 'invoiceNumber' },
        { header: 'المسؤول المسجل', accessor: 'createdByName' },
        { header: 'الاعتماد', getValue: (f) => f.approvalStatus === 'approved' ? `معتمد - ${f.approvedByName || '-'}` : 'بانتظار الاعتماد' },
      ],
      data: filteredRecords,
      user: currentUser,
      totalSummary: {
        'إجمالي المنصرف (ر.س)': `${filteredTotals.totalCost.toLocaleString()} ر.س`,
        'إجمالي اللترات': `${filteredTotals.totalLiters.toLocaleString()} لتر`,
        'عدد العمليات': `${filteredRecords.length} عملية`,
      },
    });
  };

  // Columns for Dispensing Log
  const recordColumns: Column<FuelRecord>[] = [
    {
      header: 'التاريخ والوقت',
      accessor: 'date',
      sortable: true,
      exportValue: (f, printLanguage = 'ar') => fuelRecordDateLabel(f, printLanguage),
      render: (f) => (
        <div>
          <span className="font-mono text-xs text-slate-900 font-bold block">{fuelRecordDateLabel(f)}</span>
          {f.invoiceNumber && (
            <span className="text-[10px] text-slate-400 font-mono">#{f.invoiceNumber}</span>
          )}
        </div>
      ),
    },
    {
      header: 'المندوب المستلم للحصة',
      accessor: 'driverId',
      sortable: true,
      exportValue: (f) => getDriverName(f.driverId),
      render: (f) => (
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold text-xs shrink-0">
            <User className="w-4 h-4" />
          </div>
          <div>
            <span className="font-bold text-slate-900 block text-xs">{getDriverName(f.driverId)}</span>
            <span className="text-[10px] text-slate-400 font-mono">ID: {f.driverId}</span>
          </div>
        </div>
      ),
    },
    {
      header: 'المركبة والوردية',
      accessor: 'vehicleId',
      exportValue: (f, printLanguage = 'ar') => `${getVehiclePlate(f.vehicleId)} - ${translateKnownPrintPhrase(fuelShiftLabel(f.shiftType), printLanguage)}`,
      render: (f) => (
        <div className="space-y-1">
          <span className="font-bold text-slate-900 block text-xs">{getVehiclePlate(f.vehicleId)}</span>
          <div className="flex items-center gap-1">{getShiftBadge(f.shiftType)}</div>
        </div>
      ),
    },
    {
      header: 'نظام ورقم الشريحة',
      accessor: 'chipSystem',
      sortable: true,
      exportValue: (f, printLanguage = 'ar') => `${translateKnownPrintPhrase(fuelChipSystemLabel(f.chipSystem), printLanguage)}${f.chipNumber ? ` - ${f.chipNumber}` : ''}`,
      render: (f) => (
        <div className="space-y-1">
          <div>{getChipSystemBadge(f.chipSystem)}</div>
          {f.chipNumber && (
            <span className="font-mono text-[10px] text-slate-600 block bg-slate-100 px-1.5 py-0.5 rounded w-fit">
              {f.chipNumber}
            </span>
          )}
          {Boolean(f.historicalRecorded) && <span className="block text-[10px] text-amber-700">تاريخي محتسب مسبقاً - دون خصم</span>}
        </div>
      ),
    },
    {
      header: 'الحصة والمصروف',
      accessor: 'totalCost',
      sortable: true,
      exportValue: (f, printLanguage = 'ar') => `${f.totalCost} ${printLanguage === 'en' ? 'SAR' : 'ر.س'} - ${f.liters} ${printLanguage === 'en' ? 'L' : 'لتر'} - ${translateKnownPrintPhrase(fuelQuotaStatusLabel(f.quotaStatus), printLanguage)}`,
      render: (f) => (
        <div>
          <div className="flex items-center gap-1.5">
            <span className="font-black text-emerald-700 font-mono text-sm">
              {f.totalCost.toLocaleString()} ر.س
            </span>
            <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
              f.quotaStatus === 'quota_exceeded' ? 'bg-rose-100 text-rose-700' :
              f.quotaStatus === 'fully_claimed' ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-700'
            }`}>
              {fuelQuotaStatusLabel(f.quotaStatus)}
            </span>
          </div>
          <span className="text-[10px] text-slate-400 block font-mono">
            {f.liters} لتر ({f.fuelType || 'بنزين 91'})
          </span>
        </div>
      ),
    },
    {
      header: 'المحطة وقراءة العداد',
      accessor: 'gasStation',
      exportValue: (f, printLanguage = 'ar') => `${f.gasStation || '-'} - ${printLanguage === 'en' ? 'Odometer' : 'عداد'}: ${(f.odometer || 0).toLocaleString()} ${printLanguage === 'en' ? 'km' : 'كم'}`,
      render: (f) => (
        <div>
          <span className="font-semibold text-slate-800 block text-xs">{f.gasStation}</span>
          <span className="text-[10px] text-slate-500 font-mono">
            عداد: {(f.odometer || 0).toLocaleString()} كم
          </span>
        </div>
      ),
    },
    {
      header: 'المسؤول المالي',
      accessor: 'createdByName',
      render: (f) => (
        <FinancialOperatorBadge
          name={f.createdByName}
          role={f.createdByRole}
          actionTitle="مسجل الصرف"
          verificationCode={f.fraudVerificationCode}
          variant="inline"
        />
      ),
    },
    {
      header: 'الاعتماد النهائي',
      accessor: 'approvalStatus',
      exportValue: (f, printLanguage = 'ar') => f.approvalStatus === 'approved'
        ? `${translateKnownPrintPhrase('معتمد', printLanguage)} - ${f.approvedByName || '-'}`
        : translateKnownPrintPhrase('بانتظار الاعتماد', printLanguage),
      render: (f) => f.approvalStatus === 'approved'
        ? <span className="text-xs text-emerald-700">معتمد: {f.approvedByName || '-'}</span>
        : <span className="text-xs text-amber-700">بانتظار الاعتماد</span>,
    },
    {
      header: 'الإجراءات',
      className: 'text-end',
      render: (f) => (
        <div className="flex items-center justify-end gap-1">
          <button
            onClick={() => printFuelRecord(f, getDriverName(f.driverId), getVehiclePlate(f.vehicleId))}
            title="طباعة السجل"
            className="p-1.5 text-blue-700 hover:bg-blue-50 rounded-lg cursor-pointer transition-colors"
          >
            <Printer className="w-4 h-4" />
          </button>
          {currentUser?.role !== 'stakeholder' && f.approvalStatus !== 'approved' && (
            <button
              onClick={() => { setEditingRecord(f); setIsRecordModalOpen(true); }}
              title="تعديل السجل"
              className="p-1.5 text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
            >
              <Edit2 className="w-4 h-4" />
            </button>
          )}
          {canAccess(['general_manager', 'operations_manager']) && f.approvalStatus !== 'approved' &&
            !f.fuelAccountingVersion && (
            <button
              onClick={() => setRecordToReconcile(f)}
              title="تسوية رصيد السجل القديم"
              className="p-1.5 text-amber-700 hover:bg-amber-50 rounded-lg cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          )}
          {canAccess(['general_manager', 'operations_manager']) && f.approvalStatus !== 'approved' && (
            <button
              onClick={() => setRecordToApprove(f)}
              title="اعتماد نهائي"
              className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded-lg cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" />
            </button>
          )}
          {canAccess(['general_manager', 'operations_manager']) && (
            <button
              onClick={() => setRecordToDelete(f)}
              title={f.approvalStatus === 'approved' ? 'حذف السجل (معتمد نهائياً)' : 'حذف السجل'}
              className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer transition-colors"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      ),
    },
  ];

  // Columns for Driver Fuel Cards
  const cardColumns: Column<FuelChip>[] = [
    {
      header: 'المندوب المسلمة له البطاقة',
      accessor: 'driverId',
      sortable: true,
      exportValue: (c) => getDriverName(c.driverId),
      render: (c) => (
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-blue-100 text-blue-800 flex items-center justify-center font-bold text-xs shrink-0">
            <User className="w-4 h-4" />
          </div>
          <div>
            <span className="font-bold text-slate-900 block text-xs">{getDriverName(c.driverId)}</span>
            <span className="text-[10px] text-slate-400 font-mono">المعرف: {c.driverId}</span>
          </div>
        </div>
      ),
    },
    {
      header: 'الدورة وقواعد الشهر',
      accessor: 'cycleMonth',
      sortable: true,
      exportValue: (c, printLanguage = 'ar') => `${c.cycleMonth || (printLanguage === 'en' ? 'Not specified' : 'غير محدد')} (${c.cycleStartDate || '-'} ${printLanguage === 'en' ? 'to' : 'إلى'} ${c.cycleEndDate || '-'})`,
      render: (c) => (
        <div className="space-y-1">
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-xs font-bold text-slate-900 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
              {c.cycleMonth || 'دورة دورية'}
            </span>
            {c.monthlyResetMode === 'auto_reset' && (
              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-blue-100 text-blue-700">تجديد آلي</span>
            )}
            {c.monthlyResetMode === 'strict_limit' && (
              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-rose-100 text-rose-700">سقف صارم</span>
            )}
            {c.monthlyResetMode === 'manual_review' && (
              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-700">مراجعة دورية</span>
            )}
          </div>
          <div className="flex items-center gap-2 text-[10px] text-slate-500">
            {c.cycleStartDate && c.cycleEndDate ? (
              <span>{c.cycleStartDate} ➔ {c.cycleEndDate}</span>
            ) : (
              <span>30 يوماً متجددة</span>
            )}
          </div>
          {(Boolean(c.rolloverAllowed) || Boolean(c.emergencyAllowance)) && (
            <div className="flex items-center gap-1 text-[9px]">
              {Boolean(c.rolloverAllowed) && (
                <span className="text-emerald-700 font-semibold bg-emerald-50 px-1 rounded">
                  ترحيل: {c.rolloverAmount || 0} ر.س
                </span>
              )}
              {Boolean(c.emergencyAllowance) && (
                <span className="text-purple-700 font-semibold bg-purple-50 px-1 rounded">
                  طوارئ: {c.emergencyAllowance} ر.س
                </span>
              )}
            </div>
          )}
        </div>
      ),
    },
    {
      header: 'نظام ومزود الشريحة',
      accessor: 'system',
      sortable: true,
      exportValue: (c, printLanguage = 'ar') => `${translateKnownPrintPhrase(fuelChipSystemLabel(c.system), printLanguage)} - ${c.chipNumber || '-'}`,
      render: (c) => (
        <div className="space-y-1">
          <div>{getChipSystemBadge(c.system)}</div>
          <div className="flex items-center gap-1.5">
            <CreditCard className="w-3 h-3 text-slate-400" />
            <span className="font-mono font-bold text-xs text-slate-900 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
              {c.chipNumber}
            </span>
          </div>
        </div>
      ),
    },
    {
      header: 'المركبة والوردية (12س)',
      accessor: 'vehicleId',
      exportValue: (c, printLanguage = 'ar') => `${getVehiclePlate(c.vehicleId)} - ${translateKnownPrintPhrase(fuelShiftLabel(c.shiftType), printLanguage)}`,
      render: (c) => (
        <div className="space-y-1">
          <span className="font-bold text-slate-900 block text-xs">{getVehiclePlate(c.vehicleId)}</span>
          <div>{getShiftBadge(c.shiftType)}</div>
        </div>
      ),
    },
    {
      header: 'الحصة اليومية والشهرية',
      accessor: 'dailyQuota',
      sortable: true,
      exportValue: (c, printLanguage = 'ar') => printLanguage === 'en'
        ? `${c.dailyQuota || 40} SAR / day - ${c.monthlyBudget || c.monthlyQuota || 1200} SAR / month`
        : `${c.dailyQuota || 40} ر.س / يوم - ${c.monthlyBudget || c.monthlyQuota || 1200} ر.س / شهر`,
      render: (c) => {
        const budget = c.monthlyBudget || c.monthlyQuota || 1200;
        return (
          <div>
            <div className="flex items-center gap-1">
              <span className="font-bold text-emerald-800 text-xs font-mono">
                {c.dailyQuota || 40} ر.س / يوم
              </span>
            </div>
            <span className="text-[10px] text-slate-500 block font-mono">
              الميزانية: {budget.toLocaleString()} ر.س
            </span>
          </div>
        );
      },
    },
    {
      header: 'المستهلك والرصيد الشهري',
      accessor: 'currentMonthSpent',
      sortable: true,
      exportValue: (c, printLanguage = 'ar') => {
        const quota = c.monthlyBudget || c.monthlyQuota || 1200;
        const remaining = Math.max(0, quota - (c.currentMonthSpent || 0));
        return printLanguage === 'en'
          ? `${c.currentMonthSpent || 0} SAR - Remaining ${remaining} SAR`
          : `${c.currentMonthSpent || 0} ر.س - متبقي ${remaining} ر.س`;
      },
      render: (c) => {
        const spent = c.currentMonthSpent || 0;
        const quota = c.monthlyBudget || c.monthlyQuota || 1200;
        const pct = Math.min(100, Math.round((spent / (quota || 1)) * 100));
        const remaining = Math.max(0, quota - spent);
        const isNearLimit = pct >= 85;

        return (
          <div className="w-36 space-y-1">
            <div className="flex justify-between text-[11px] font-semibold">
              <span className={isNearLimit ? 'text-rose-600 font-bold' : 'text-slate-700'}>
                {spent.toLocaleString()} ر.س
              </span>
              <span className="text-slate-400 text-[10px]">متبقي {remaining} ر.س</span>
            </div>
            <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${
                  pct >= 95 ? 'bg-rose-500' : pct >= 80 ? 'bg-amber-500' : 'bg-emerald-500'
                }`}
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        );
      },
    },
    {
      header: 'حالة البطاقة',
      accessor: 'status',
      sortable: true,
      exportValue: (c, printLanguage = 'ar') => (printLanguage === 'en' ? {
        active: 'Active',
        suspended: 'Suspended',
        limit_reached: 'Monthly Limit Reached',
        replacement_needed: 'Replacement Needed',
      } : {
        active: 'مفعلة وتعمل',
        suspended: 'موقوفة مؤقتاً',
        limit_reached: 'تجاوزت الحد الشهري',
        replacement_needed: 'تحتاج استبدال',
      })[c.status],
      render: (c) => getChipStatusBadge(c.status),
    },
    {
      header: 'الإجراءات',
      className: 'text-end',
      render: (c) => (
        <div className="flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
          <button
            onClick={() => setSelectedCardForDetails(c)}
            title="عرض تفاصيل وقواعد الدورة الشهرية"
            className="p-1.5 text-blue-700 hover:bg-blue-50 rounded-lg cursor-pointer transition-colors"
          >
            <Eye className="w-4 h-4" />
          </button>
          {canAccess(['general_manager', 'operations_manager']) && (
            <button
              onClick={() => setRenewingCard(c)}
              title="تجديد الدورة للشهر القادم"
              className="p-1.5 text-indigo-700 hover:bg-indigo-50 rounded-lg cursor-pointer transition-colors"
            >
              <Repeat className="w-4 h-4" />
            </button>
          )}
          {currentUser?.role !== 'stakeholder' && <button
            onClick={() => handleQuickRefuel(c.driverId)}
            title="تسجيل صرف حصة للمندوب"
            className="p-1.5 text-emerald-700 hover:bg-emerald-50 rounded-lg cursor-pointer transition-colors"
          >
            <Fuel className="w-4 h-4" />
          </button>}
          {currentUser?.role !== 'stakeholder' && <button
            onClick={() => handleToggleChipStatus(c)}
            title={c.status === 'active' ? 'تجميد البطاقة مؤقتاً' : 'تفعيل البطاقة'}
            className={`p-1.5 rounded-lg cursor-pointer transition-colors ${
              c.status === 'active'
                ? 'text-amber-600 hover:bg-amber-50'
                : 'text-emerald-600 hover:bg-emerald-50'
            }`}
          >
            {c.status === 'active' ? <Ban className="w-4 h-4" /> : <ShieldCheck className="w-4 h-4" />}
          </button>}
          {currentUser?.role !== 'stakeholder' && <button
            onClick={() => {
              setEditingChip(c);
              setIsChipModalOpen(true);
            }}
            title="تعديل بيانات البطاقة"
            className="p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer transition-colors"
          >
            <Edit2 className="w-4 h-4" />
          </button>}
          {canAccess(['general_manager', 'operations_manager']) && (
            <button
              onClick={() => setChipToDelete(c)}
              title="إلغاء وحذف البطاقة"
              className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer transition-colors"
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
      {/* Top Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs">
        <div>
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-emerald-600 to-teal-500 text-white flex items-center justify-center shadow-md">
              <Fuel className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-black text-slate-900">
                  إدارة وقود المناديب والشرائح الذكية
                </h1>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                  نظام المناديب والورديات
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                ربط كل مندوب ببطاقة وقود مخصصة (واعي، فلييت بلس، ساسكو) مع تتبع الحصة اليومية والمبلغ الشهري وورديته (12 ساعة)
              </p>
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={handleExportExcel}
            className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all border border-slate-200"
          >
            <Download className="w-4 h-4" />
            <span>تصدير إكسيل (Excel)</span>
          </button>

          {currentUser?.role !== 'stakeholder' && <button
            onClick={() => setIsContractModalOpen(true)}
            className="px-3.5 py-2 bg-amber-50 hover:bg-amber-100 text-amber-900 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all border border-amber-200"
          >
            <Settings className="w-4 h-4 text-amber-600" />
            <span>عقد المنصة الموحدة</span>
          </button>}

          {currentUser?.role !== 'stakeholder' && <button
            onClick={() => {
              setEditingChip(null);
              setPreselectedDriverId(undefined);
              setIsChipModalOpen(true);
            }}
            className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs transition-all"
          >
            <PlusCircle className="w-4 h-4" />
            <span>إصدار بطاقة لمندوب</span>
          </button>}

          {currentUser?.role !== 'stakeholder' && <button
            onClick={() => {
              setEditingRecord(null);
              setPreselectedDriverId(undefined);
              setIsRecordModalOpen(true);
            }}
            className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs transition-all"
          >
            <Fuel className="w-4 h-4" />
            <span>تسجيل صرف حصة وقود</span>
          </button>}
        </div>
      </div>

      {recordError && <div role="alert" className="rounded-xl bg-rose-50 p-3 text-xs text-rose-700">{recordError}</div>}

      {/* KPI Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        <StatCard
          title="مناديب ببطاقات وقود"
          value={`${activeCardsCount} / ${totalRegisteredCards}`}
          subtitle={`${Math.max(0, drivers.length - totalRegisteredCards)} مندوب بانتظار بطاقة`}
          icon={CreditCard}
          colorScheme="blue"
          trend={{ value: `${Math.round((activeCardsCount / (totalRegisteredCards || 1)) * 100)}% مفعلة`, isPositive: true }}
        />

        <StatCard
          title="حصص اليوم المستلمة"
          value={`${todayDispensedDrivers.size} مندوب`}
          subtitle={`المقيد اليوم: ${todaySpentTotal.toLocaleString()} ر.س (يشمل إجماليات الفترات)`}
          icon={CheckCircle2}
          colorScheme="emerald"
          trend={{ value: `${todayDispenses.length} سجل مقيد اليوم`, isPositive: true }}
        />

        <StatCard
          title="استهلاك الميزانية الشهرية"
          value={`${budgetUtilization}%`}
          subtitle={`${totalMonthlySpent.toLocaleString()} من ${totalMonthlyBudget.toLocaleString()} ر.س`}
          icon={Wallet}
          colorScheme="indigo"
          trend={{
            value: budgetUtilization > 90 ? 'تجاوز وشيك' : 'ضمن الحد',
            isPositive: budgetUtilization <= 90,
          }}
        />

        <StatCard
          title="إجمالي منصرف الوقود"
          value={`${totalCost.toLocaleString()} ر.س`}
          subtitle={`${totalLiters.toLocaleString()} لتر كلي`}
          icon={TrendingUp}
          colorScheme="amber"
        />

        <StatCard
          title="منصة فلييت بلس وواعي"
          value={`${fleetPlusSpent.toLocaleString()} ر.س`}
          subtitle={`واعي: ${waeeSpent.toLocaleString()} • ساسكو: ${sascoSpent.toLocaleString()}`}
          icon={Cpu}
          colorScheme="purple"
        />
      </div>

      {/* Sub-tabs Navigation */}
      <div className="flex items-center gap-2 border-b border-slate-200">
        <button
          onClick={() => setActiveTab('dispenses')}
          className={`flex items-center gap-2 px-4 py-3 text-xs font-bold border-b-2 cursor-pointer transition-all ${
            activeTab === 'dispenses'
              ? 'border-emerald-600 text-emerald-700 bg-emerald-50/40'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <Fuel className="w-4 h-4" />
          <span>سجل تعبئة وصرف الحصص</span>
          <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-slate-100 text-slate-700">
            {fuelRecords.length}
          </span>
        </button>

        <button
          onClick={() => setActiveTab('today_monitor')}
          className={`flex items-center gap-2 px-4 py-3 text-xs font-bold border-b-2 cursor-pointer transition-all ${
            activeTab === 'today_monitor'
              ? 'border-emerald-600 text-emerald-700 bg-emerald-50/40'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <Calendar className="w-4 h-4" />
          <span>كشف متابعة حصص اليوم الحية</span>
          <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-emerald-100 text-emerald-800 font-black">
            {todayDispensedDrivers.size} استلموا
          </span>
        </button>

        <button
          onClick={() => setActiveTab('cards')}
          className={`flex items-center gap-2 px-4 py-3 text-xs font-bold border-b-2 cursor-pointer transition-all ${
            activeTab === 'cards'
              ? 'border-emerald-600 text-emerald-700 bg-emerald-50/40'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <CreditCard className="w-4 h-4" />
          <span>بطاقات وشرائح الوقود للمناديب</span>
          <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-slate-100 text-slate-700">
            {fuelChips.length}
          </span>
        </button>

        <button
          onClick={() => setActiveTab('analytics')}
          className={`flex items-center gap-2 px-4 py-3 text-xs font-bold border-b-2 cursor-pointer transition-all ${
            activeTab === 'analytics'
              ? 'border-emerald-600 text-emerald-700 bg-emerald-50/40'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <BarChart3 className="w-4 h-4 text-emerald-600" />
          <span>مخططات التحليل والرؤى البيانية</span>
          <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-emerald-100 text-emerald-800 font-bold">
            تحليل شامل
          </span>
        </button>

        <button
          onClick={() => setActiveTab('contracts')}
          className={`flex items-center gap-2 px-4 py-3 text-xs font-bold border-b-2 cursor-pointer transition-all ${
            activeTab === 'contracts'
              ? 'border-emerald-600 text-emerald-700 bg-emerald-50/40'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <Settings className="w-4 h-4" />
          <span>عقود وأنظمة الوقود</span>
        </button>
      </div>

      {/* TAB 1: Sijill Ta'bi'ah (Refueling Log) */}
      {activeTab === 'dispenses' && (
        <div className="space-y-4">
          {/* Filters Bar */}
          <div className="flex flex-col md:flex-row items-center justify-between gap-3 bg-white p-3.5 rounded-xl border border-slate-200">
            <div className="flex flex-1 items-center gap-2 w-full md:w-auto">
              <div className="relative flex-1 md:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
                <input
                  type="text"
                  placeholder="بحث باسم المندوب، رقم اللوحة، الشريحة، المحطة..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full pl-3 pr-9 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:bg-white outline-hidden"
                />
              </div>

              {/* System Filter */}
              <select
                value={selectedSystemFilter}
                onChange={(e) => setSelectedSystemFilter(e.target.value)}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 outline-hidden cursor-pointer"
              >
                <option value="all">كافة الأنظمة</option>
                <option value="fleet_plus">فلييت بلس</option>
                <option value="waee">واعي RFID</option>
                <option value="sasco">ساسكو أسطول</option>
                <option value="aldrees">الدريس الذكية</option>
                <option value="petromin">بترومين</option>
                <option value="naft">نفط</option>
              </select>

              {/* Shift Filter */}
              <select
                value={selectedShiftFilter}
                onChange={(e) => setSelectedShiftFilter(e.target.value)}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 outline-hidden cursor-pointer"
              >
                <option value="all">كافة الورديات</option>
                <option value="day_shift">الوردية الصباحية (12س)</option>
                <option value="night_shift">الوردية المسائية (12س)</option>
              </select>
            </div>

            <div className="text-xs text-slate-500">
              إجمالي النتائج: <strong>{filteredRecords.length}</strong> سجل
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-3 bg-white p-3.5 rounded-xl border border-slate-200">
            <label className="flex flex-col gap-1 text-xs font-bold text-slate-700">
              فترة السجلات
              <select
                value={datePeriod}
                onChange={(e) => {
                  const period = e.target.value as FuelDatePeriod;
                  setDatePeriod(period);
                  if (period === 'week' || period === 'month') {
                    const range = fuelDatePeriodRange(period, new Date());
                    setDateFrom(range.from);
                    setDateTo(range.to);
                  }
                }}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
              >
                <option value="all">جميع التواريخ</option>
                <option value="week">آخر 7 أيام حتى اليوم</option>
                <option value="month">الشهر الحالي حتى اليوم</option>
                <option value="custom">فترة محددة</option>
              </select>
            </label>
            {datePeriod !== 'all' && <>
              <label className="flex flex-col gap-1 text-xs font-bold text-slate-700">
                من تاريخ
                <input type="date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setDatePeriod('custom'); }}
                  className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs" />
              </label>
              <label className="flex flex-col gap-1 text-xs font-bold text-slate-700">
                إلى تاريخ
                <input type="date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); setDatePeriod('custom'); }}
                  className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs" />
              </label>
              {(!dateFrom || !dateTo || dateFrom > dateTo) &&
                <span role="alert" className="text-xs text-rose-700">حدد تاريخ البداية والنهاية، على أن تكون النهاية بعد البداية أو مساوية لها.</span>}
            </>}
            <span className="text-xs text-slate-500">التصفية حسب تاريخ القيد؛ يُقيد إجمالي سجل الفترة في تاريخ نهايتها. يمكن تعديل كل سجل غير معتمد.</span>
          </div>

          {/* Table */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
            <Table
              data={filteredRecords}
              columns={recordColumns}
              includeApprovalSection={false}
              keyExtractor={(f) => f.id}
              emptyTitle="لا توجد عمليات صرف وقود مسجلة مطابقة للبحث"
            />
          </div>
        </div>
      )}

      {/* TAB 2: Today's Quota Monitor (كشف استلام حصص اليوم) */}
      {activeTab === 'today_monitor' && (
        <div className="space-y-4">
          {/* Header guidance & quick filters */}
          <div className="p-4 bg-gradient-to-r from-blue-50 via-teal-50 to-emerald-50 border border-blue-200 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Calendar className="w-4 h-4 text-emerald-600" />
                <span>كشف متابعة حصص اليوم الحية - تاريخ: {todayStr}</span>
              </h3>
              <p className="text-xs text-slate-600 mt-1">
                تتبع فوري لكافة المناديب على رأس العمل لمعرفة من استلم حصته اليومية ومن لم يستلم بعد، مع إمكانية تسجيل الصرف بنقرة واحدة
              </p>
            </div>

            {/* Filter Buttons */}
            <div className="flex items-center gap-1.5 bg-white/80 p-1 rounded-xl border border-blue-100">
              <button
                onClick={() => setTodayStatusFilter('all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all ${
                  todayStatusFilter === 'all'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                الكل ({drivers.length})
              </button>
              <button
                onClick={() => setTodayStatusFilter('claimed')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all ${
                  todayStatusFilter === 'claimed'
                    ? 'bg-emerald-600 text-white'
                    : 'text-emerald-700 hover:bg-emerald-50'
                }`}
              >
                استلموا الحصة ({todayDispensedDrivers.size})
              </button>
              <button
                onClick={() => setTodayStatusFilter('pending')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all ${
                  todayStatusFilter === 'pending'
                    ? 'bg-amber-600 text-white'
                    : 'text-amber-800 hover:bg-amber-50'
                }`}
              >
                لا يوجد سجل يومي ({Math.max(0, drivers.length - todayDispensedDrivers.size)})
              </button>
            </div>
          </div>

          {/* Cards Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {todayMonitorItems.map((item) => (
              <div
                key={item.driver.id}
                className={`p-4 rounded-2xl border transition-all ${
                  item.hasClaimedToday
                    ? 'bg-white border-emerald-200 hover:border-emerald-300 shadow-xs'
                    : 'bg-white border-amber-200 hover:border-amber-300 shadow-xs'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center font-bold text-xs shrink-0 ${
                        item.hasClaimedToday
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      <User className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="font-bold text-slate-900 text-xs">{item.driver.fullName}</h4>
                      <p className="text-[11px] text-slate-400 font-mono">
                        إقامة: {item.driver.iqamaNumber} • {item.driver.phone}
                      </p>
                    </div>
                  </div>

                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${
                      item.hasClaimedToday
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                        : 'bg-amber-100 text-amber-800 border-amber-300'
                    }`}
                  >
                    {item.hasClaimedToday ? '✅ تم الاستلام' : item.hasOverlappingPeriod ? '⚠️ راجع سجل الفترة' : '⏳ لا يوجد سجل يومي'}
                  </span>
                </div>

                {/* Details */}
                <div className="mt-3 pt-3 border-t border-slate-100 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">الوردية المرتبطة:</span>
                    <div>{getShiftBadge(item.shiftType)}</div>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">المركبة المسندة:</span>
                    <span className="font-bold text-slate-800">
                      {item.vehicle ? `${item.vehicle.make} (${item.vehicle.plateNumber})` : 'غير مسندة'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">بطاقة الوقود:</span>
                    <span className="font-mono font-bold text-slate-700">
                      {item.card ? (
                        <>
                          {item.card.chipNumber} ({item.card.system})
                        </>
                      ) : (
                        <span className="text-rose-500">لا توجد بطاقة</span>
                      )}
                    </span>
                  </div>

                  <div className="flex items-center justify-between pt-1 border-t border-slate-100">
                    <span className="text-slate-500">الحصة المقررة اليوم:</span>
                    <span className="font-mono font-black text-slate-900">
                      {item.dailyQuota} ر.س
                    </span>
                  </div>

                  {item.hasClaimedToday && item.todayFuelRecord && (
                    <div className="p-2 bg-emerald-50 rounded-xl text-[11px] text-emerald-900 space-y-0.5">
                      <div className="flex justify-between font-bold">
                        <span>المصروف الفعلي: {item.todaySpent} ر.س</span>
                        <span>{item.todayFuelRecord.liters} لتر</span>
                      </div>
                      <div className="flex justify-between text-[10px] text-emerald-700">
                        <span>المحطة: {item.todayFuelRecord.gasStation}</span>
                        <span>الوقت: {item.todayFuelRecord.date.split(' ')[1] || '-'}</span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Action button */}
                {currentUser?.role !== 'stakeholder' && <div className="mt-3 pt-2">
                  {item.card ? (
                    <button
                      onClick={() => handleQuickRefuel(item.driver.id)}
                      className={`w-full py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                        item.hasClaimedToday
                          ? 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                          : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs'
                      }`}
                    >
                      <Fuel className="w-3.5 h-3.5" />
                      <span>{item.hasClaimedToday ? 'تسجيل تعبئة إضافية' : item.hasOverlappingPeriod ? 'تسجيل بعد مراجعة الفترة' : 'صرف حصة اليوم للمندوب'}</span>
                    </button>
                  ) : (
                    <button
                      onClick={() => handleQuickIssueCard(item.driver.id)}
                      className="w-full py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white flex items-center justify-center gap-1.5 cursor-pointer transition-all"
                    >
                      <PlusCircle className="w-3.5 h-3.5" />
                      <span>إصدار بطاقة وقود لهذا المندوب</span>
                    </button>
                  )}
                </div>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: Driver Dedicated Fuel Cards */}
      {activeTab === 'cards' && (
        <div className="space-y-4">
          <div className="flex flex-col md:flex-row items-center justify-between gap-3 bg-white p-3.5 rounded-xl border border-slate-200">
            <div className="flex flex-wrap items-center gap-3 flex-1">
              <div className="flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-emerald-600" />
                <span className="text-xs font-bold text-slate-800">
                  بطاقات وشرائح الوقود ({filteredChips.length} بطاقة)
                </span>
              </div>

              {/* Cycle Filter Dropdown */}
              <div className="flex items-center gap-1.5 mr-auto sm:mr-4">
                <CalendarRange className="w-3.5 h-3.5 text-slate-400" />
                <select
                  value={cardCycleFilter}
                  onChange={(e) => setCardCycleFilter(e.target.value)}
                  className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 font-mono outline-hidden cursor-pointer"
                >
                  <option value="all">كافة الدورات التشغيلية</option>
                  {availableCardCycles.map((cycle) => (
                    <option key={cycle} value={cycle}>
                      دورة شهر {cycle}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {currentUser?.role !== 'stakeholder' && (
              <button
                onClick={() => {
                  setEditingChip(null);
                  setPreselectedDriverId(undefined);
                  setIsChipModalOpen(true);
                }}
                className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs transition-all"
              >
                <PlusCircle className="w-4 h-4" />
                <span>إصدار بطاقة وقود جديدة لمندوب</span>
              </button>
            )}
          </div>

          {/* Cards Monthly Summary Banner */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3.5 bg-white rounded-xl border border-slate-200 shadow-xs">
              <span className="text-slate-400 text-[10px] block">ميزانيات الدورة المعتمدة</span>
              <span className="text-base font-bold text-slate-900 font-mono mt-0.5 block">
                {cardsSummary.totalBudgets.toLocaleString()} ر.س
              </span>
              <span className="text-[10px] text-slate-500">لكافة بطاقات الدورة المحددة</span>
            </div>

            <div className="p-3.5 bg-white rounded-xl border border-slate-200 shadow-xs">
              <span className="text-slate-400 text-[10px] block">المنصرف الفعلي للدورة</span>
              <span className="text-base font-bold text-rose-600 font-mono mt-0.5 block">
                {cardsSummary.totalSpent.toLocaleString()} ر.س
              </span>
              <span className="text-[10px] text-slate-500">
                نسبة الاستهلاك: {cardsSummary.totalBudgets > 0 ? Math.round((cardsSummary.totalSpent / cardsSummary.totalBudgets) * 100) : 0}%
              </span>
            </div>

            <div className="p-3.5 bg-white rounded-xl border border-slate-200 shadow-xs">
              <span className="text-slate-400 text-[10px] block">الرصيد المتاح المتبقي</span>
              <span className="text-base font-bold text-emerald-600 font-mono mt-0.5 block">
                {cardsSummary.remaining.toLocaleString()} ر.س
              </span>
              <span className="text-[10px] text-emerald-700">رصيد آمن ومتاح للاستهلاك</span>
            </div>

            <div className="p-3.5 bg-white rounded-xl border border-slate-200 shadow-xs">
              <span className="text-slate-400 text-[10px] block">الفائض المرحل ومخصص الطوارئ</span>
              <span className="text-sm font-bold text-indigo-700 font-mono mt-0.5 block">
                {cardsSummary.totalRollover.toLocaleString()} ر.س مرحل
              </span>
              <span className="text-[10px] text-purple-700 font-semibold block">
                +{cardsSummary.totalEmergency.toLocaleString()} ر.س مخصص طوارئ
              </span>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
            <Table
              data={filteredChips}
              columns={cardColumns}
              includeApprovalSection={false}
              keyExtractor={(c) => c.id}
              emptyTitle="لا توجد بطاقات وقود مسجلة للمناديب حالياً"
            />
          </div>
        </div>
      )}

      {/* TAB 4: Visual Analytics & Charts */}
      {activeTab === 'analytics' && (
        <div className="space-y-5">
          {/* Top Analytics Banner */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="p-4 bg-gradient-to-br from-blue-500 to-indigo-600 text-white rounded-2xl shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-blue-100 text-xs font-semibold">إجمالي استهلاك الوقود</span>
                <Fuel className="w-5 h-5 text-blue-200" />
              </div>
              <p className="text-2xl font-black font-mono mt-2">{totalCost.toLocaleString()} ر.س</p>
              <span className="text-[10px] text-blue-100 mt-1 block">{fuelRecords.length} عملية تعبئة مسجلة</span>
            </div>

            <div className="p-4 bg-gradient-to-br from-emerald-500 to-teal-600 text-white rounded-2xl shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-emerald-100 text-xs font-semibold">إجمالي الكمية المستهلكة</span>
                <Gauge className="w-5 h-5 text-emerald-200" />
              </div>
              <p className="text-2xl font-black font-mono mt-2">{totalLiters.toLocaleString()} لتر</p>
              <span className="text-[10px] text-emerald-100 mt-1 block">
                متوسط سعر اللتر: {totalLiters > 0 ? (totalCost / totalLiters).toFixed(2) : '2.18'} ر.س
              </span>
            </div>

            <div className="p-4 bg-gradient-to-br from-amber-500 to-orange-600 text-white rounded-2xl shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-amber-100 text-xs font-semibold">معدل الصرف اليومي</span>
                <Calendar className="w-5 h-5 text-amber-200" />
              </div>
              <p className="text-2xl font-black font-mono mt-2">
                {analyticsData.timeSeries.length > 0
                  ? Math.round(totalCost / Math.max(1, analyticsData.timeSeries.length)).toLocaleString()
                  : totalCost.toLocaleString()}{' '}
                ر.س
              </p>
              <span className="text-[10px] text-amber-100 mt-1 block">متوسط الصرف لكل يوم تشغيلي</span>
            </div>

            <div className="p-4 bg-gradient-to-br from-purple-500 to-pink-600 text-white rounded-2xl shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-purple-100 text-xs font-semibold">صحة الميزانيات الشهرية</span>
                <ShieldCheck className="w-5 h-5 text-purple-200" />
              </div>
              <p className="text-2xl font-black font-mono mt-2">
                {fuelChips.length > 0 ? `${100 - Math.round((cardsSummary.nearLimitCount / fuelChips.length) * 100)}%` : '100%'}
              </p>
              <span className="text-[10px] text-purple-100 mt-1 block">
                {cardsSummary.nearLimitCount} بطاقة اقتربت من أو تجاوزت الحد
              </span>
            </div>
          </div>

          {/* Chart 1: Time Series of Spend & Liters */}
          <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-xs space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-emerald-600" />
                  <span>الاتجاه الزمني لصرف مبالغ الوقود والكميات (لتر)</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">تتبع تطور التكاليف اليومية والكميات المستلمة</p>
              </div>
            </div>

            <div className="h-72 w-full pt-2">
              {analyticsData.timeSeries.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={analyticsData.timeSeries} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="costGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#10b981" stopOpacity={0.4} />
                        <stop offset="95%" stopColor="#10b981" stopOpacity={0.0} />
                      </linearGradient>
                      <linearGradient id="literGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.3} />
                        <stop offset="95%" stopColor="#3b82f6" stopOpacity={0.0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                    <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#64748b' }} tickLine={false} />
                    <YAxis yAxisId="left" tick={{ fontSize: 10, fill: '#64748b' }} tickLine={false} axisLine={false} />
                    <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 10, fill: '#64748b' }} tickLine={false} axisLine={false} />
                    <RechartsTooltip
                      contentStyle={{
                        backgroundColor: '#ffffff',
                        borderRadius: '12px',
                        border: '1px solid #e2e8f0',
                        fontSize: '12px',
                        direction: 'rtl',
                      }}
                      formatter={(val: any, name: any) => [
                        `${Number(val || 0).toLocaleString()} ${name === 'المبلغ المصروف' ? 'ر.س' : 'لتر'}`,
                        name,
                      ]}
                    />
                    <RechartsLegend wrapperStyle={{ fontSize: '11px', paddingTop: '10px' }} />
                    <Area
                      yAxisId="left"
                      type="monotone"
                      dataKey="cost"
                      name="المبلغ المصروف"
                      stroke="#10b981"
                      strokeWidth={2.5}
                      fillOpacity={1}
                      fill="url(#costGrad)"
                    />
                    <Area
                      yAxisId="right"
                      type="monotone"
                      dataKey="liters"
                      name="الكمية باللتر"
                      stroke="#3b82f6"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#literGrad)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-full flex items-center justify-center text-xs text-slate-400">
                  لا توجد سجلات كافية لعرض الرسم البياني
                </div>
              )}
            </div>
          </div>

          {/* Grid of 2 Charts: Systems Breakdown & Top Consuming Drivers */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Chart 2: System breakdown */}
            <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-xs space-y-4">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <PieChartIcon className="w-4 h-4 text-blue-600" />
                <span>توزيع الصرف حسب منصات ومزودي البطاقات</span>
              </h3>

              <div className="h-64 w-full">
                {analyticsData.systems.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={analyticsData.systems}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius={55}
                        outerRadius={85}
                        paddingAngle={3}
                      >
                        {analyticsData.systems.map((entry, index) => (
                          <Cell key={`cell-${index}`} fill={entry.color} />
                        ))}
                      </Pie>
                      <RechartsTooltip
                        formatter={(val: any) => [`${Number(val || 0).toLocaleString()} ر.س`, 'المصروف']}
                        contentStyle={{
                          backgroundColor: '#ffffff',
                          borderRadius: '12px',
                          border: '1px solid #e2e8f0',
                          fontSize: '12px',
                          direction: 'rtl',
                        }}
                      />
                      <RechartsLegend wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }} />
                    </PieChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-xs text-slate-400">
                    لا توجد بيانات منصات لعرضها
                  </div>
                )}
              </div>
            </div>

            {/* Chart 3: Top Drivers */}
            <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-xs space-y-4">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-emerald-600" />
                <span>أعلى المناديب استهلاكاً لميزانية الوقود</span>
              </h3>

              <div className="h-64 w-full">
                {analyticsData.topDrivers.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={analyticsData.topDrivers} layout="vertical" margin={{ top: 5, right: 20, left: 40, bottom: 5 }}>
                      <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#f1f5f9" />
                      <XAxis type="number" tick={{ fontSize: 10, fill: '#64748b' }} tickLine={false} />
                      <YAxis type="category" dataKey="name" tick={{ fontSize: 10, fill: '#334155' }} tickLine={false} width={100} />
                      <RechartsTooltip
                        formatter={(val: any) => [`${Number(val || 0).toLocaleString()} ر.س`, 'إجمالي المصروف']}
                        contentStyle={{
                          backgroundColor: '#ffffff',
                          borderRadius: '12px',
                          border: '1px solid #e2e8f0',
                          fontSize: '12px',
                          direction: 'rtl',
                        }}
                      />
                      <Bar dataKey="cost" name="المصروف (ر.س)" fill="#3b82f6" radius={[0, 6, 6, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-xs text-slate-400">
                    لا توجد بيانات مناديب كافية
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Grid of 2 Charts: Fuel Types & Card Health Status */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Chart 4: Fuel Types */}
            <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-xs space-y-4">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Fuel className="w-4 h-4 text-amber-600" />
                <span>توزيع الاستهلاك حسب نوع الوقود</span>
              </h3>

              <div className="h-56 w-full">
                {analyticsData.fuelTypes.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={analyticsData.fuelTypes} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                      <XAxis dataKey="type" tick={{ fontSize: 10, fill: '#64748b' }} tickLine={false} />
                      <YAxis tick={{ fontSize: 10, fill: '#64748b' }} tickLine={false} axisLine={false} />
                      <RechartsTooltip
                        formatter={(val: any) => [`${Number(val || 0).toLocaleString()} ر.س`, 'المصروف']}
                        contentStyle={{
                          backgroundColor: '#ffffff',
                          borderRadius: '12px',
                          border: '1px solid #e2e8f0',
                          fontSize: '12px',
                          direction: 'rtl',
                        }}
                      />
                      <Bar dataKey="cost" name="المبلغ (ر.س)" fill="#10b981" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-xs text-slate-400">
                    لا توجد بيانات لأنواع الوقود
                  </div>
                )}
              </div>
            </div>

            {/* Chart 5: Shifts Comparison & Card Health Status */}
            <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-xs space-y-4">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Activity className="w-4 h-4 text-purple-600" />
                <span>مؤشرات صحة ميزانيات بطاقات الوقود والورديات</span>
              </h3>

              <div className="grid grid-cols-2 gap-3 pt-2">
                {analyticsData.cardHealth.map((item, idx) => (
                  <div key={idx} className="p-3 bg-slate-50 rounded-xl border border-slate-200/80">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: item.color }} />
                      <span className="text-[11px] font-semibold text-slate-700">{item.name}</span>
                    </div>
                    <span className="text-lg font-black text-slate-900 block mt-1">{item.value} بطاقة</span>
                  </div>
                ))}
              </div>

              <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200 flex items-center justify-between text-xs">
                <span className="font-semibold text-emerald-900">توزيع الصرف حسب الوردية (12س):</span>
                <div className="flex items-center gap-3">
                  <span className="text-amber-700 font-bold">
                    الصباحية: {analyticsData.shiftsComparison[0]?.value.toLocaleString()} ر.س
                  </span>
                  <span className="text-indigo-700 font-bold">
                    المسائية: {analyticsData.shiftsComparison[1]?.value.toLocaleString()} ر.س
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: Central Contract Platform */}
      {activeTab === 'contracts' && (
        <div className="max-w-4xl space-y-4">
          <div className="p-5 bg-white rounded-2xl border border-slate-200 shadow-xs space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Settings className="w-4 h-4 text-amber-600" />
                  <span>منظومة التعاقد المركزية مع مزودي الوقود</span>
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  إعداد المنصة المعتمدة في الشركة وحساب الحصص الافتراضية للمناديب
                </p>
              </div>

              {currentUser?.role !== 'stakeholder' && <button
                onClick={() => setIsContractModalOpen(true)}
                className="px-4 py-2 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all shadow-xs"
              >
                <Edit2 className="w-3.5 h-3.5" />
                <span>تعديل إعدادات العقد</span>
              </button>}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 pt-3 border-t border-slate-100 text-xs">
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200/80">
                <span className="text-slate-400 block text-[10px]">المنصة الرسمية المعتمدة</span>
                <span className="font-bold text-slate-900 text-sm block mt-0.5">
                  {companySettings.fuelContractPlatformName || 'فلييت بلس / واعي'}
                </span>
                <span className="text-[10px] text-slate-500 font-mono">
                  كود المزود: {(companySettings.fuelContractPlatform || 'fleet_plus').toUpperCase()}
                </span>
              </div>

              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200/80">
                <span className="text-slate-400 block text-[10px]">الحصة اليومية الافتراضية</span>
                <span className="font-bold text-emerald-800 text-sm block mt-0.5">
                  {companySettings.fuelContractDailyQuota || 40} ر.س / يوم
                </span>
                <span className="text-[10px] text-slate-500">
                  تحتسب آلياً لكافة مناديب الأسطول الجدد
                </span>
              </div>

              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200/80">
                <span className="text-slate-400 block text-[10px]">أيام العمل والحساب الشهري</span>
                <span className="font-bold text-blue-900 text-sm block mt-0.5">
                  {companySettings.fuelContractWorkDays || 30} يوماً (
                  {(companySettings.fuelContractDailyQuota || 40) * (companySettings.fuelContractWorkDays || 30)} ر.س / شهر)
                </span>
                <span className="text-[10px] text-slate-500">
                  الحساب الشهري التلقائي
                </span>
              </div>
            </div>

            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-900 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                رقم الحساب لدى مزود الخدمة:{' '}
                <strong>{companySettings.fuelContractAccount || 'DURRAT-FLEETPLUS-9901'}</strong> • رقم العقد:{' '}
                <strong>{companySettings.fuelContractNumber || 'FLT-FUEL-2026/01'}</strong>
              </span>
            </div>
          </div>
        </div>
      )}

      {/* MODALS */}
      <FuelFormModal
        isOpen={isRecordModalOpen}
        onClose={() => { setIsRecordModalOpen(false); setEditingRecord(null); }}
        onSubmit={handleCreateFuelRecord}
        editingRecord={editingRecord}
        preselectedDriverId={preselectedDriverId}
        existingFuelRecords={fuelRecords}
      />

      <FuelReconcileModal
        record={recordToReconcile}
        onClose={() => setRecordToReconcile(null)}
        onReconciled={() => {
          if (recordToReconcile) {
            void logAuditAction(currentUser, 'RECONCILE_FUEL_RECORD', 'fuel_records', recordToReconcile.id, 'تسوية الرصيد والبطاقة لسجل وقود قديم');
          }
          void Promise.all([fetchCollectionStrict<FuelRecord>('fuel_records'), fetchCollectionStrict<FuelChip>('fuel_chips')])
            .then(([records, chips]) => { setFuelRecords(records); setFuelChips(chips); })
            .catch((error) => setRecordError(`تمت التسوية، لكن تعذر تحديث العرض: ${error instanceof Error ? error.message : String(error)}`));
        }}
      />

      <ConfirmDialog
        isOpen={!!recordToApprove}
        onClose={() => setRecordToApprove(null)}
        onConfirm={() => { void handleApproveFuelRecord(); }}
        title="الاعتماد النهائي لسجل الوقود"
        message="اعتماد السجل يثبته في التقارير المحاسبية المعتمدة ويؤكد استحقاقه المالي. هل تريد الاعتماد؟"
        confirmLabel="اعتماد نهائي"
        variant="primary"
        loading={approving}
      />

      <ConfirmDialog
        isOpen={!!renewingCard}
        onClose={() => setRenewingCard(null)}
        onConfirm={() => {
          if (renewingCard) {
            void handleRenewChipCycle(renewingCard);
          }
        }}
        title="تجديد الدورة الشهرية لبطاقة الوقود"
        message={`هل تريد تجديد الدورة التشغيلية لبطاقة الوقود (${renewingCard?.chipNumber}) إلى الشهر القادم وتصفير الاستهلاك الشهري وترحيل الفائض المتبقي إن وجد؟`}
        confirmLabel="تجديد الدورة للشهر الجديد"
        variant="primary"
      />

      {/* Card Monthly Details & Rules Modal */}
      {selectedCardForDetails && (
        <Modal
          isOpen={!!selectedCardForDetails}
          onClose={() => setSelectedCardForDetails(null)}
          title="تفاصيل وقواعد الدورة الشهرية لبطاقة الوقود"
          subtitle={`بطاقة ${selectedCardForDetails.chipNumber} • المندوب: ${getDriverName(selectedCardForDetails.driverId)}`}
          maxWidth="2xl"
        >
          <div className="space-y-4 text-xs">
            {/* Header badges */}
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 bg-slate-50 rounded-xl border border-slate-200">
              <div className="flex items-center gap-2">
                <CreditCard className="w-5 h-5 text-blue-600" />
                <div>
                  <span className="font-bold text-slate-900 block text-sm">{selectedCardForDetails.chipNumber}</span>
                  <span className="text-[10px] text-slate-500 font-mono">
                    النظام: {fuelChipSystemLabel(selectedCardForDetails.system)}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {getChipStatusBadge(selectedCardForDetails.status)}
                {getShiftBadge(selectedCardForDetails.shiftType)}
              </div>
            </div>

            {/* Monthly Cycle Rules Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                <span className="text-slate-400 block text-[10px]">شهر الدورة والفترة</span>
                <span className="font-bold text-slate-900 text-sm block mt-0.5 font-mono">
                  {selectedCardForDetails.cycleMonth || 'غير محدد'}
                </span>
                <span className="text-[10px] text-slate-500">
                  {selectedCardForDetails.cycleStartDate && selectedCardForDetails.cycleEndDate
                    ? `${selectedCardForDetails.cycleStartDate} ➔ ${selectedCardForDetails.cycleEndDate}`
                    : 'شهر تقويمي كامل'}
                </span>
              </div>

              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                <span className="text-slate-400 block text-[10px]">الميزانية الشهرية المعتمدة</span>
                <span className="font-bold text-emerald-800 text-sm block mt-0.5 font-mono">
                  {(selectedCardForDetails.monthlyBudget || selectedCardForDetails.monthlyQuota || 1200).toLocaleString()} ر.س
                </span>
                <span className="text-[10px] text-slate-500">
                  الحصة اليومية: {selectedCardForDetails.dailyQuota || 40} ر.س / يوم
                </span>
              </div>

              <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                <span className="text-slate-400 block text-[10px]">نمط الإدارة والتجديد</span>
                <span className="font-bold text-slate-900 text-xs block mt-1">
                  {selectedCardForDetails.monthlyResetMode === 'auto_reset'
                    ? 'تجديد شهري تلقائي'
                    : selectedCardForDetails.monthlyResetMode === 'strict_limit'
                    ? 'سقف صارم وإيقاف فوري'
                    : 'مراجعة واعتماد دوري'}
                </span>
                <span className="text-[10px] text-slate-500">
                  أيام الصرف: {selectedCardForDetails.allowedDays === 'workdays_only' ? 'أيام العمل' : selectedCardForDetails.allowedDays === 'exclude_fridays' ? 'استثناء الجمعة' : 'كافة الأيام'}
                </span>
              </div>
            </div>

            {/* Allowances & Balance Progress */}
            <div className="p-4 bg-white rounded-xl border border-slate-200 space-y-3">
              <div className="flex justify-between items-center text-xs">
                <span className="font-bold text-slate-800">مؤشر استهلاك ميزانية الشهر</span>
                <span className="font-mono text-emerald-700 font-bold">
                  {(selectedCardForDetails.currentMonthSpent || 0).toLocaleString()} ر.س / {(selectedCardForDetails.monthlyBudget || selectedCardForDetails.monthlyQuota || 1200).toLocaleString()} ر.س
                </span>
              </div>

              {/* Progress bar */}
              {(() => {
                const budget = selectedCardForDetails.monthlyBudget || selectedCardForDetails.monthlyQuota || 1200;
                const spent = selectedCardForDetails.currentMonthSpent || 0;
                const pct = Math.min(100, Math.round((spent / (budget || 1)) * 100));
                return (
                  <div>
                    <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          pct >= 95 ? 'bg-rose-500' : pct >= 80 ? 'bg-amber-500' : 'bg-emerald-500'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="flex justify-between text-[10px] text-slate-400 mt-1">
                      <span>نسبة الاستهلاك: {pct}%</span>
                      <span>المتبقي: {Math.max(0, budget - spent).toLocaleString()} ر.س</span>
                    </div>
                  </div>
                );
              })()}

              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100 text-[11px]">
                <div className="flex items-center justify-between p-2 bg-slate-50 rounded-lg">
                  <span className="text-slate-500">الفائض المرحل:</span>
                  <span className="font-bold text-emerald-700 font-mono">
                    {selectedCardForDetails.rolloverAllowed ? `${selectedCardForDetails.rolloverAmount || 0} ر.س` : 'غير مفعل'}
                  </span>
                </div>
                <div className="flex items-center justify-between p-2 bg-slate-50 rounded-lg">
                  <span className="text-slate-500">مخصص الطوارئ:</span>
                  <span className="font-bold text-purple-700 font-mono">
                    {selectedCardForDetails.emergencyAllowance ? `${selectedCardForDetails.emergencyAllowance} ر.س` : 'لا يوجد'}
                  </span>
                </div>
              </div>

              {selectedCardForDetails.monthlyNotes && (
                <div className="p-2.5 bg-amber-50/70 border border-amber-200 rounded-lg text-amber-900 text-[11px]">
                  <strong>ملاحظات وقواعد الشهر:</strong> {selectedCardForDetails.monthlyNotes}
                </div>
              )}
            </div>

            {/* Quick Actions Footer inside modal */}
            <div className="flex items-center justify-end gap-2 pt-2">
              {canAccess(['general_manager', 'operations_manager']) && (
                <button
                  onClick={() => {
                    const c = selectedCardForDetails;
                    setSelectedCardForDetails(null);
                    setRenewingCard(c);
                  }}
                  className="px-3.5 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-xl font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Repeat className="w-3.5 h-3.5" />
                  <span>تجديد الدورة للشهر القادم</span>
                </button>
              )}
              <button
                onClick={() => {
                  const c = selectedCardForDetails;
                  setSelectedCardForDetails(null);
                  setEditingChip(c);
                  setIsChipModalOpen(true);
                }}
                className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Edit2 className="w-3.5 h-3.5" />
                <span>تعديل بيانات وقواعد البطاقة</span>
              </button>
              <button
                onClick={() => setSelectedCardForDetails(null)}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold cursor-pointer"
              >
                إغلاق
              </button>
            </div>
          </div>
        </Modal>
      )}

      <FuelChipModal
        isOpen={isChipModalOpen}
        onClose={() => {
          setIsChipModalOpen(false);
          setEditingChip(null);
        }}
        onSubmit={handleSaveFuelChip}
        editingChip={editingChip}
        preselectedDriverId={preselectedDriverId}
      />

      <FuelContractModal
        isOpen={isContractModalOpen}
        onClose={() => setIsContractModalOpen(false)}
        currentSettings={companySettings}
        onSaved={(updated) => setCompanySettings(updated)}
      />

      <DeleteWithPasswordModal
        isOpen={!!recordToDelete}
        onClose={() => setRecordToDelete(null)}
        onConfirm={handleDeleteRecord}
        itemTitle={recordToDelete ? `سجل وقود بمبلغ ${recordToDelete.totalCost} ر.س للمندوب ${getDriverName(recordToDelete.driverId)}${recordToDelete.approvalStatus === 'approved' ? ' (معتمد نهائياً)' : ''}` : ''}
        itemType={recordToDelete?.approvalStatus === 'approved' ? 'سجل وقود معتمد' : 'سجل وقود'}
      />

      <DeleteWithPasswordModal
        isOpen={!!chipToDelete}
        onClose={() => setChipToDelete(null)}
        onConfirm={handleDeleteChip}
        itemTitle={chipToDelete ? `بطاقة وقود رقم ${chipToDelete.chipNumber} (${chipToDelete.system}) للمندوب ${getDriverName(chipToDelete.driverId)}` : ''}
        itemType="بطاقة وقود"
      />
    </div>
  );
};
