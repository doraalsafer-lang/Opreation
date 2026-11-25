import React, { useState, useEffect } from 'react';
import { Modal } from '../../components/common/Modal';
import { FuelRecord, Vehicle, Driver, FuelChip, FuelChipSystem, VehicleShift, VehicleShiftType } from '../../types';
import { fetchCollection } from '../../services/dataService';
import { loadCompanySettings } from '../../services/settingsService';
import { getShiftTimeRange } from '../../services/shiftService';
import { useLanguage } from '../../context/LanguageContext';
import { useAuth } from '../../context/AuthContext';
import { FinancialAuditBanner } from '../../components/common/FinancialOperatorBadge';
import {
  CreditCard,
  User,
  Truck,
  Clock,
  Sun,
  Moon,
  CheckCircle2,
  AlertTriangle,
  Fuel,
  Gauge,
  MapPin,
  Calendar,
  FileText,
  ShieldCheck,
  Zap,
} from 'lucide-react';

interface FuelFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (data: Partial<FuelRecord>) => Promise<void>;
  preselectedDriverId?: string;
  preselectedVehicleId?: string;
  existingFuelRecords?: FuelRecord[];
  editingRecord?: FuelRecord | null;
}

export const FuelFormModal: React.FC<FuelFormModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
  preselectedDriverId,
  preselectedVehicleId,
  existingFuelRecords = [],
  editingRecord,
}) => {
  const { t } = useLanguage();
  const { currentUser } = useAuth();
  const settings = loadCompanySettings();

  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [fuelChips, setFuelChips] = useState<FuelChip[]>([]);
  const [shifts, setShifts] = useState<VehicleShift[]>([]);
  const [allRecords, setAllRecords] = useState<FuelRecord[]>([]);

  // Form states
  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);
  const currentTimeStr = `${todayStr} ${now.toTimeString().slice(0, 5)}`;

  const [date, setDate] = useState(currentTimeStr);
  const [recordMode, setRecordMode] = useState<'single' | 'period'>('single');
  const [periodStart, setPeriodStart] = useState('');
  const [periodEnd, setPeriodEnd] = useState('');
  const [historicalRecorded, setHistoricalRecorded] = useState(false);
  const [driverId, setDriverId] = useState('');
  const [vehicleId, setVehicleId] = useState('');
  const [shiftType, setShiftType] = useState<VehicleShiftType>('day_shift');
  const [chipSystem, setChipSystem] = useState<FuelChipSystem>('fleet_plus');
  const [chipNumber, setChipNumber] = useState('');
  const [chipId, setChipId] = useState<string | undefined>(undefined);
  const [dailyQuotaAllowed, setDailyQuotaAllowed] = useState<number>(40);

  const [gasStation, setGasStation] = useState('محطة فلييت بلس المعتمدة');
  const [stationCity, setStationCity] = useState('الرياض');
  const [fuelType, setFuelType] = useState('بنزين 91');
  const [pricePerLiter, setPricePerLiter] = useState<number>(2.18);
  const [totalCost, setTotalCost] = useState<number>(40);
  const [liters, setLiters] = useState<number>(18.35);
  const [odometer, setOdometer] = useState<number>(45000);
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [receiptUrl, setReceiptUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setError('');
    async function loadMeta() {
      const [dList, vList, cList, sList, rList] = await Promise.all([
        fetchCollection<Driver>('drivers'),
        fetchCollection<Vehicle>('vehicles'),
        fetchCollection<FuelChip>('fuel_chips'),
        fetchCollection<VehicleShift>('vehicle_shifts'),
        fetchCollection<FuelRecord>('fuel_records'),
      ]);

      if (!active) return;
      setDrivers(dList);
      setVehicles(vList);
      setFuelChips(cList);
      setShifts(sList);
      setAllRecords(rList);

      if (editingRecord) {
        setDate(editingRecord.date || '');
        setRecordMode(editingRecord.periodStart && editingRecord.periodEnd ? 'period' : 'single');
        setPeriodStart(editingRecord.periodStart || '');
        setPeriodEnd(editingRecord.periodEnd || '');
        setHistoricalRecorded(Boolean(editingRecord.historicalRecorded));
        setDriverId(editingRecord.driverId);
        setVehicleId(editingRecord.vehicleId);
        setShiftType((['day_shift', 'night_shift', 'custom_shift'].includes(editingRecord.shiftType || '')
          ? editingRecord.shiftType : 'day_shift') as VehicleShiftType);
        setChipId(editingRecord.historicalRecorded ? editingRecord.historicalCardId || undefined : editingRecord.chipId || undefined);
        setChipSystem(editingRecord.chipSystem || 'fleet_plus');
        setChipNumber(editingRecord.chipNumber || '');
        setDailyQuotaAllowed(editingRecord.dailyQuotaAllowed ?? 40);
        setGasStation(editingRecord.gasStation || '');
        setStationCity(editingRecord.stationCity || '');
        setFuelType(editingRecord.fuelType || 'بنزين 91');
        setPricePerLiter(editingRecord.pricePerLiter);
        setTotalCost(editingRecord.totalCost);
        setLiters(editingRecord.liters);
        setOdometer(editingRecord.odometer);
        setInvoiceNumber(editingRecord.invoiceNumber || '');
        setReceiptUrl(editingRecord.receiptUrl || '');
        setNotes(editingRecord.notes || '');
      } else {
        const now = new Date();
        setDate(`${now.toISOString().slice(0, 10)} ${now.toTimeString().slice(0, 5)}`);
        setRecordMode('single');
        setPeriodStart('');
        setPeriodEnd('');
        setHistoricalRecorded(false);
        setDriverId('');
        setVehicleId('');
        setShiftType('day_shift');
        setChipId(undefined);
        setChipNumber('');
        setChipSystem('manual_cash');
        setDailyQuotaAllowed(40);
        setGasStation('محطة فلييت بلس المعتمدة');
        setStationCity('الرياض');
        setFuelType('بنزين 91');
        setPricePerLiter(2.18);
        setTotalCost(40);
        setLiters(18.35);
        setOdometer(45000);
        setReceiptUrl('');
        setNotes('');
        const targetDrvId = preselectedDriverId || (dList.length > 0 ? dList[0].id : '');
        if (targetDrvId) handleDriverSelect(targetDrvId, dList, vList, cList, sList, rList, 2.18);
        if (preselectedVehicleId) setVehicleId(preselectedVehicleId);
        setInvoiceNumber(`INV-FLT-${Math.floor(100000 + Math.random() * 900000)}`);
      }
    }
    void loadMeta().catch((err) => {
      if (active) setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات الوقود');
    });
    return () => { active = false; };
  }, [isOpen, preselectedDriverId, preselectedVehicleId, editingRecord]);

  // When driver is selected, auto-resolve card, vehicle, shift, and today's quota claim status
  const handleDriverSelect = (
    drvId: string,
    dList = drivers,
    vList = vehicles,
    cList = fuelChips,
    sList = shifts,
    rList = allRecords,
    price = pricePerLiter
  ) => {
    setDriverId(drvId);
    const drv = dList.find((d) => d.id === drvId);

    // 1. Resolve Driver's Fuel Card / Chip
    const matchedCard = cList.find((c) => c.driverId === drvId && c.status === 'active');
    if (matchedCard) {
      setChipId(matchedCard.id);
      setChipSystem(matchedCard.system);
      setChipNumber(matchedCard.chipNumber);
      const quota = matchedCard.dailyQuota || 40;
      setDailyQuotaAllowed(quota);
      setTotalCost(quota);
      setLiters(Number((quota / price).toFixed(2)));
      setDefaultStationBySystem(matchedCard.system);
    } else {
      setChipId(undefined);
      setChipNumber('');
      setChipSystem('manual_cash');
      setDailyQuotaAllowed(40);
      setDefaultStationBySystem('manual_cash');
    }

    // 2. Resolve Driver's Vehicle
    let matchedVeh: Vehicle | undefined;
    if (matchedCard?.vehicleId) {
      matchedVeh = vList.find((v) => v.id === matchedCard.vehicleId);
    } else if (drv?.assignedVehicleId) {
      matchedVeh = vList.find((v) => v.id === drv.assignedVehicleId);
    } else {
      matchedVeh = vList.find(
        (v) =>
          v.currentDriverId === drvId ||
          v.dayDriverId === drvId ||
          v.nightDriverId === drvId
      );
    }

    if (matchedVeh) {
      setVehicleId(matchedVeh.id);
      if (matchedVeh.currentOdometer) setOdometer(matchedVeh.currentOdometer);
      if (matchedVeh.fuelType) {
        setFuelType(
          matchedVeh.fuelType === 'gasoline_95'
            ? 'بنزين 95'
            : matchedVeh.fuelType === 'diesel'
            ? 'ديزل'
            : 'بنزين 91'
        );
      }
      if (matchedVeh.nightDriverId === drvId) {
        setShiftType('night_shift');
      } else {
        setShiftType('day_shift');
      }
    } else {
      setVehicleId('');
    }

    // 3. Resolve Driver's Shift
    const activeShift = sList.find((s) => s.driverId === drvId && s.status === 'active');
    if (activeShift) {
      setShiftType(activeShift.shiftType);
      if (!matchedVeh && activeShift.vehicleId) {
        setVehicleId(activeShift.vehicleId);
      }
    }
  };

  const setDefaultStationBySystem = (sys: FuelChipSystem) => {
    switch (sys) {
      case 'fleet_plus':
        setGasStation('محطة فلييت بلس المعتمدة');
        break;
      case 'waee':
        setGasStation('محطة واعي - الدريس حي الياسمين');
        break;
      case 'sasco':
        setGasStation('محطة ساسكو أسطول نخلة - طريق الملك سلمان');
        break;
      case 'aldrees':
        setGasStation('محطة الدريس الذكية - طريق الملك فهد');
        break;
      case 'petromin':
        setGasStation('محطة بترومين إكسبريس - مخرج 5');
        break;
      case 'naft':
        setGasStation('محطة نفط الذكية - طريق خريص');
        break;
      default:
        setGasStation('محطة وقود معتمدة');
    }
  };

  const handleChipSelect = (id: string) => {
    const card = fuelChips.find((item) => item.id === id);
    setChipId(card?.id);
    setChipNumber(card?.chipNumber || '');
    setChipSystem(card?.system || 'manual_cash');
    setDailyQuotaAllowed(card?.dailyQuota ?? 40);
  };

  // Sync Total Cost and Liters
  const handleCostChange = (cost: number) => {
    setTotalCost(cost);
    if (pricePerLiter > 0) {
      setLiters(Number((cost / pricePerLiter).toFixed(2)));
    }
  };

  const handleLitersChange = (l: number) => {
    setLiters(l);
    setTotalCost(Number((l * pricePerLiter).toFixed(2)));
  };

  const handlePriceChange = (price: number) => {
    setPricePerLiter(price);
    if (price > 0 && totalCost > 0) {
      setLiters(Number((totalCost / price).toFixed(2)));
    }
  };

  // Live checks for Today's quota consumption by this driver
  const selectedDriver = drivers.find((d) => d.id === driverId);
  const selectedVehicle = vehicles.find((v) => v.id === vehicleId);
  const dayShiftSchedule = getShiftTimeRange('day_shift', selectedVehicle?.dayShiftStartTime);
  const nightShiftSchedule = getShiftTimeRange('night_shift', selectedVehicle?.dayShiftStartTime);
  const matchedChip = fuelChips.find((c) => c.id === chipId);

  const todayRecords = (existingFuelRecords.length > 0 ? existingFuelRecords : allRecords).filter(
    (r) => !r.periodStart && r.id !== editingRecord?.id && r.driverId === driverId && (r.date || '').slice(0, 10) === date.slice(0, 10)
  );
  const overlappingPeriod = (existingFuelRecords.length > 0 ? existingFuelRecords : allRecords).some(
    (r) => r.id !== editingRecord?.id && r.driverId === driverId && !!r.periodStart && !!r.periodEnd &&
      r.periodStart <= date.slice(0, 10) && r.periodEnd >= date.slice(0, 10)
  );
  const overlappingRecords = recordMode === 'period' && periodStart && periodEnd &&
    (existingFuelRecords.length > 0 ? existingFuelRecords : allRecords).some((r) => {
      const start = r.periodStart || (r.date || '').slice(0, 10);
      const end = r.periodEnd || (r.date || '').slice(0, 10);
      return r.id !== editingRecord?.id && r.driverId === driverId && !!start && !!end &&
        start <= periodEnd && end >= periodStart;
    });

  const spentTodaySoFar = todayRecords.reduce((sum, r) => sum + (r.totalCost || 0), 0);
  const alreadyClaimedToday = todayRecords.length > 0;
  const remainingTodayQuota = Math.max(0, dailyQuotaAllowed - spentTodaySoFar);

  // Quota status computation
  let quotaStatus: 'fully_claimed' | 'partially_claimed' | 'quota_exceeded' = 'fully_claimed';
  if (totalCost + spentTodaySoFar > dailyQuotaAllowed) {
    quotaStatus = 'quota_exceeded';
  } else if (totalCost + spentTodaySoFar < dailyQuotaAllowed) {
    quotaStatus = 'partially_claimed';
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!driverId || !vehicleId) return;
    if (recordMode === 'period' && (!periodStart || !periodEnd || periodStart > periodEnd)) {
      setError('حدد بداية ونهاية صحيحتين للفترة، على أن تكون النهاية بعد البداية أو مساوية لها.');
      return;
    }
    if (historicalRecorded && !chipId) {
      setError('اختر البطاقة الأصلية للسجل المحتسب سابقاً.');
      return;
    }

    setLoading(true);
    try {
      setError('');
      await onSubmit({
        date: recordMode === 'period' ? periodEnd : date,
        periodStart: recordMode === 'period' ? periodStart : null,
        periodEnd: recordMode === 'period' ? periodEnd : null,
        driverId,
        driverName: selectedDriver?.fullName || editingRecord?.driverName || '',
        vehicleId,
        vehiclePlate: selectedVehicle?.plateNumber || editingRecord?.vehiclePlate || '',
        shiftType,
        shiftId: recordMode === 'period' ? '' : editingRecord && editingRecord.driverId === driverId && editingRecord.vehicleId === vehicleId &&
          editingRecord.shiftType === shiftType && editingRecord.date.slice(0, 10) === date.slice(0, 10)
          ? editingRecord.shiftId || ''
          : shifts.find((shift) => shift.driverId === driverId && shift.vehicleId === vehicleId &&
            shift.shiftType === shiftType && shift.shiftDate === date.slice(0, 10))?.id || '',
        chipId: historicalRecorded ? '' : chipId || '',
        historicalRecorded,
        historicalCardId: historicalRecorded ? chipId : null,
        chipSystem,
        chipNumber,
        dailyQuotaAllowed,
        quotaStatus: recordMode === 'period' ? null : quotaStatus,
        invoiceNumber,
        gasStation,
        stationCity,
        fuelType,
        liters: Number(liters),
        pricePerLiter: Number(pricePerLiter),
        totalCost: Number(totalCost),
        odometer: Number(odometer),
        receiptUrl,
        isAbnormal: recordMode === 'single' && (liters > 55 || totalCost > dailyQuotaAllowed * 1.5),
        ...(!editingRecord ? {
          transactionNumber: `TXN-FLT-${Math.floor(1000000 + Math.random() * 9000000)}`,
          createdById: currentUser?.id || 'sys',
          createdByName: currentUser?.fullName || 'مسؤول الحركة والوقود',
          createdByRole: currentUser?.role || 'supervisor',
          fraudVerificationCode: `SEC-FUEL-${Math.floor(100000 + Math.random() * 900000)}`,
        } : {}),
        notes,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ سجل الوقود');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={editingRecord ? 'تعديل سجل تعبئة وصرف حصة الوقود' : 'تسجيل تعبئة وصرف حصة وقود لمندوب'}
      subtitle="ربط سجل الوقود بالمندوب والمركبة والبطاقة"
      maxWidth="2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <div role="alert" className="rounded-xl bg-rose-50 p-3 text-xs text-rose-700">{error}</div>}
        {/* Anti-fraud banner */}
        <FinancialAuditBanner
          currentUserFullName={currentUser?.fullName}
          currentUserRole={currentUser?.role}
          actionDescription="يتم تسجيل صرف الحصة وتوثيقها باسم المسؤول المالي لضبط التوزيع ومنع صرف حصص مكررة للمندوب."
        />

        <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <label className="block text-xs font-bold text-slate-800" htmlFor="fuel-record-mode">نوع السجل</label>
          <select id="fuel-record-mode" value={recordMode} disabled={!!editingRecord && historicalRecorded} onChange={(e) => setRecordMode(e.target.value as 'single' | 'period')}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs">
            <option value="single">تعبئة في يوم واحد</option>
            <option value="period">سجل إجمالي لفترة</option>
          </select>
          {recordMode === 'period' && <>
            <div className="flex flex-wrap gap-3">
              <label className="text-xs font-bold text-slate-700">من تاريخ *
                <input type="date" required value={periodStart} max={periodEnd || undefined}
                  onChange={(e) => setPeriodStart(e.target.value)} className="block rounded-xl border border-slate-300 bg-white px-3 py-2" />
              </label>
              <label className="text-xs font-bold text-slate-700">إلى تاريخ *
                <input type="date" required value={periodEnd} min={periodStart || undefined} disabled={!!editingRecord && historicalRecorded}
                  onChange={(e) => setPeriodEnd(e.target.value)} className="block rounded-xl border border-slate-300 bg-white px-3 py-2" />
              </label>
            </div>
            <p className="text-xs text-amber-800">أدخل إجمالي الفترة مرة واحدة. يُخصم الإجمالي من البطاقة مرة واحدة ويُقيد كاملاً في تاريخ نهاية الفترة، دون توزيعه على أيامها أو أشهرها. لا يثبت هذا السجل استلام حصة كل يوم.</p>
            {overlappingRecords && <p role="alert" className="text-xs font-bold text-rose-700">توجد سجلات لنفس المندوب تتداخل مع هذه الفترة؛ راجعها لتجنب تكرار احتساب الوقود.</p>}
          </>}
        </div>

        {(historicalRecorded || (!editingRecord && ['general_manager', 'operations_manager'].includes(currentUser?.role || ''))) &&
          <label className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
            <input type="checkbox" checked={historicalRecorded} disabled={!!editingRecord}
              onChange={(e) => setHistoricalRecorded(e.target.checked)} />
            <span>سجل تاريخي محتسب مسبقاً: أؤكد أن أثر التعبئة مسجل بالفعل في رصيد البطاقة. يحفظ السجل للرجوع إليه دون خصم أو استرداد المبلغ من البطاقة أو تحديث إجمالياتها.</span>
          </label>}

        {/* Live Today's Quota Check Status Banner */}
        {recordMode === 'single' &&
        <div
          className={`p-3.5 rounded-2xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            alreadyClaimedToday || overlappingPeriod
              ? 'bg-amber-50/90 border-amber-300 text-amber-900'
              : 'bg-emerald-50/90 border-emerald-300 text-emerald-900'
          }`}
        >
          <div className="flex items-center gap-3">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                alreadyClaimedToday || overlappingPeriod ? 'bg-amber-600 text-white' : 'bg-emerald-600 text-white'
              }`}
            >
              {alreadyClaimedToday || overlappingPeriod ? <AlertTriangle className="w-5 h-5" /> : <CheckCircle2 className="w-5 h-5" />}
            </div>
            <div>
              <p className="font-bold text-sm">
                {alreadyClaimedToday
                  ? `تنبيه: سُجل للمندوب صرف في تاريخ العملية (${spentTodaySoFar} ر.س)!`
                  : overlappingPeriod ? 'توجد فترة إجمالية تشمل هذا اليوم؛ راجع تفاصيلها قبل الصرف.'
                  : 'لا يوجد سجل صرف يومي في تاريخ العملية'}
              </p>
              <p className="text-[11px] opacity-90 mt-0.5">
                الحصة اليومية المقررة: <strong>{dailyQuotaAllowed} ر.س</strong> • المصروف في تاريخ العملية:{' '}
                <strong>{spentTodaySoFar} ر.س</strong> • المتبقي:{' '}
                <strong>{remainingTodayQuota} ر.س</strong>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`px-2.5 py-1 rounded-full text-[10px] font-black border ${
                alreadyClaimedToday || overlappingPeriod
                  ? 'bg-amber-100 text-amber-800 border-amber-300'
                  : 'bg-emerald-100 text-emerald-800 border-emerald-300'
              }`}
            >
              {alreadyClaimedToday ? 'حصة مستلمة مسبقاً' : overlappingPeriod ? 'تحتاج مراجعة الفترة' : 'لا يوجد صرف يومي مسجل'}
            </span>
          </div>
        </div>}

        {/* Driver Selection & Auto-linked Information */}
        <div className="bg-slate-50/70 border border-slate-200/80 rounded-2xl p-3.5 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {/* Primary: Driver Selection */}
            <div>
              <label className="block text-xs font-bold text-slate-800 mb-1 flex items-center gap-1">
                <User className="w-3.5 h-3.5 text-emerald-600" />
                <span>المندوب المستلم للحصة *</span>
              </label>
              <select
                value={driverId}
                disabled={!!editingRecord && historicalRecorded}
                onChange={(e) => handleDriverSelect(e.target.value)}
                required
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:ring-2 focus:ring-emerald-500 outline-hidden cursor-pointer"
              >
                <option value="">-- اختر المندوب --</option>
                {drivers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.fullName} ({d.iqamaNumber})
                  </option>
                ))}
              </select>
            </div>

            {/* Auto-resolved Vehicle */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1">
                <Truck className="w-3.5 h-3.5 text-blue-600" />
                <span>المركبة المسندة للمندوب *</span>
              </label>
              <select
                value={vehicleId}
                disabled={!!editingRecord && historicalRecorded}
                onChange={(e) => setVehicleId(e.target.value)}
                required
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:ring-2 focus:ring-emerald-500 outline-hidden cursor-pointer"
              >
                <option value="">-- اختر المركبة --</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.make} {v.model} ({v.plateNumber})
                  </option>
                ))}
              </select>
            </div>

            {/* Auto-resolved Shift */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-indigo-600" />
                <span>الوردية المرتبطة (12 ساعة) *</span>
              </label>
              <select
                value={shiftType}
                onChange={(e) => setShiftType(e.target.value as VehicleShiftType)}
                required
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-900 focus:ring-2 focus:ring-indigo-500 outline-hidden cursor-pointer"
              >
                <option value="day_shift">☀️ الصباحية (12 ساعة: {dayShiftSchedule.startTime} - {dayShiftSchedule.endTime})</option>
                <option value="night_shift">🌙 المسائية (12 ساعة: {nightShiftSchedule.startTime} - {nightShiftSchedule.endTime})</option>
                <option value="custom_shift">⏱️ وردية مخصصة (12 ساعة)</option>
              </select>
            </div>
          </div>

          {/* Linked Card Snapshot */}
          <div className="p-2.5 bg-white rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-emerald-600" />
              <span className="font-bold text-slate-800">
                بطاقة الوقود المخصصة للمندوب:
              </span>
              <select value={chipId || ''} onChange={(event) => handleChipSelect(event.target.value)} disabled={!!editingRecord && historicalRecorded}
                aria-label="بطاقة الوقود" className="rounded border border-slate-300 px-2 py-1 text-slate-900">
                <option value="">بدون بطاقة / نقدي</option>
                {chipId && !fuelChips.some((card) => card.id === chipId) &&
                  <option value={chipId}>البطاقة الأصلية غير موجودة - تتطلب تسوية</option>}
                {fuelChips.filter((card) => (card.driverId === driverId && (historicalRecorded || card.status === 'active')) || card.id === editingRecord?.chipId || card.id === editingRecord?.historicalCardId)
                  .map((card) => <option key={card.id} value={card.id}>{card.chipNumber} - {card.status}</option>)}
              </select>
              <span className="text-[10px] text-slate-500">
                (نظام {chipSystem.toUpperCase()})
              </span>
            </div>

            <div className="text-[11px] text-slate-600">
              الحصة اليومية المقررة:{' '}
              <strong className="text-slate-900 font-mono">{dailyQuotaAllowed} ر.س</strong>
              {matchedChip && (
                <span className="ms-2 text-slate-400">
                  • الرصيد الشهري المتبقي:{' '}
                  <strong className="text-emerald-700 font-mono">
                    {Math.max(0, matchedChip.monthlyQuota - (matchedChip.currentMonthSpent || 0))} ر.س
                  </strong>
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Section 2: Refuel Transaction Details */}
        <div className="bg-slate-50/70 border border-slate-200/80 rounded-2xl p-3.5 space-y-3">
          <h4 className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
            <Fuel className="w-4 h-4 text-emerald-600" />
            <span>بيانات وقيمة التعبئة وصرف الحصة</span>
          </h4>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            {/* Amount / Total Cost */}
            <div>
              <label className="block text-xs font-bold text-slate-800 mb-1">
                {recordMode === 'period' ? 'إجمالي المبلغ للفترة (ر.س) *' : 'المبلغ المصروف (ر.س) *'}
              </label>
              <div className="relative">
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  required
                  value={totalCost}
                  onChange={(e) => handleCostChange(Number(e.target.value))}
                  className="w-full px-3 py-2 bg-white border border-emerald-300 rounded-xl text-sm font-black font-mono text-emerald-700 focus:ring-2 focus:ring-emerald-500 outline-hidden text-center"
                />
                <span className="absolute left-2.5 top-2.5 text-[10px] text-slate-400 font-bold">
                  SAR
                </span>
              </div>
            </div>

            {/* Liters */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                كمية الوقود (لتر)
              </label>
              <div className="relative">
                <input
                  type="number"
                  step="0.01"
                  min="0.1"
                  required
                  value={liters}
                  onChange={(e) => handleLitersChange(Number(e.target.value))}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-mono font-bold text-slate-900 focus:ring-2 focus:ring-emerald-500 outline-hidden text-center"
                />
                <span className="absolute left-2.5 top-2 text-[10px] text-slate-400">L</span>
              </div>
            </div>

            {/* Price Per Liter */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                سعر اللتر (ر.س/لتر)
              </label>
              <input
                type="number"
                step="0.01"
                min="0.5"
                value={pricePerLiter}
                onChange={(e) => handlePriceChange(Number(e.target.value))}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-mono text-slate-700 focus:ring-2 focus:ring-emerald-500 outline-hidden text-center"
              />
            </div>

            {/* Current Odometer */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1">
                <Gauge className="w-3.5 h-3.5 text-slate-400" />
                <span>قراءة العداد (كم) *</span>
              </label>
              <input
                type="number"
                required
                value={odometer}
                disabled={!!editingRecord && historicalRecorded}
                onChange={(e) => setOdometer(Number(e.target.value))}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-mono font-bold text-slate-900 focus:ring-2 focus:ring-emerald-500 outline-hidden text-center"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {/* Date & Time */}
            {recordMode === 'single' && <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                تاريخ ووقت التعبئة *
              </label>
              <input
                type="text"
                required
                value={date}
                disabled={!!editingRecord && historicalRecorded}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-mono text-slate-900 focus:ring-2 focus:ring-emerald-500 outline-hidden"
              />
            </div>}

            {/* Gas Station */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                اسم المحطة / الفرع *
              </label>
              <input
                type="text"
                required
                value={gasStation}
                onChange={(e) => setGasStation(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 focus:ring-2 focus:ring-emerald-500 outline-hidden"
              />
            </div>

            {/* Invoice / Receipt Number */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                رقم الإيصال / الفاتورة
              </label>
              <input
                type="text"
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
                className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-mono text-slate-900 focus:ring-2 focus:ring-emerald-500 outline-hidden"
              />
            </div>
          </div>
        </div>

        {/* Notes */}
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            ملاحظات إضافية على عملية التعبئة
          </label>
          <input
            type="text"
            placeholder="مثال: تعبئة الحصة اليومية المعتمدة قبل انطلاق الوردية الصباحية"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs focus:bg-white outline-hidden"
          />
        </div>

        {/* Modal Actions */}
        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 border border-slate-200 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
          >
            إلغاء
          </button>
          <button
            type="submit"
            disabled={loading || !driverId || !vehicleId}
            className="px-5 py-2 bg-emerald-600 text-white rounded-xl text-xs font-bold hover:bg-emerald-700 disabled:opacity-50 flex items-center gap-1.5 cursor-pointer shadow-xs transition-all"
          >
            {loading ? (
              <span>جاري الحفظ...</span>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4" />
                <span>توثيق وصرف حصة الوقود</span>
              </>
            )}
          </button>
        </div>
      </form>
    </Modal>
  );
};
