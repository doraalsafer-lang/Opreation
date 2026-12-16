import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon, AlertTriangle, ArrowLeft, ArrowRight, Car, Check, CheckCircle2, ClipboardCheck,
  Clock3, Copy, DollarSign, FileUp, Plus, Search, ShieldCheck, Wrench,
} from 'lucide-react';
import { Modal } from '../../components/common/Modal';
import { StatCard } from '../../components/common/StatCard';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { fetchCollection, subscribeToCollection } from '../../services/dataService';
import { postAccidentLiability, saveAccidentWorkflow, type AccidentSavePayload } from '../../services/accidentWorkflowService';
import type {
  AccidentPayrollDeductionMode, AccidentRecord, AccidentSparePartsType, AccidentWorkflowStage, Driver, Vehicle,
} from '../../types';
import { uploadFileToR2 } from '../../utils/fileUtils';

const STAGE_LABELS: Record<AccidentWorkflowStage, { ar: string; en: string }> = {
  reported: { ar: 'تم مباشرة الحادث', en: 'Reported' },
  estimated: { ar: 'تقدير الأضرار', en: 'Estimated' },
  estimation_sent: { ar: 'تم إرسال التقدير', en: 'Estimation sent' },
  in_maintenance: { ar: 'الصيانة والاعتماد', en: 'Maintenance & approval' },
  approved: { ar: 'معتمد', en: 'Approved' },
};

const PART_LABELS: Record<string, { ar: string; en: string }> = {
  original: { ar: 'أصلي', en: 'Original' }, commercial: { ar: 'تجاري', en: 'Commercial' },
  used: { ar: 'تشليح', en: 'Used' }, other: { ar: 'أخرى', en: 'Other' },
  'أصلي': { ar: 'أصلي', en: 'Original' }, 'تجاري': { ar: 'تجاري', en: 'Commercial' },
  'تشليح': { ar: 'تشليح', en: 'Used' }, 'أخرى': { ar: 'أخرى', en: 'Other' },
};

const emptyForm = (): AccidentSavePayload => ({
  workflowStage: 'reported', date: new Date().toISOString().slice(0, 10), attendedAt: new Date().toISOString().slice(0, 16),
  time: new Date().toISOString().slice(11, 16), driverId: '', vehicleId: '', severity: 'minor', estimatedCost: 0,
  downtimeDays: 0, liabilityPercentage: 100, insuranceClaimRequired: 0, insuranceClaimStatus: 'not_required',
  insuranceCompensatedAmount: 0, estimationAmount: 0, estimationSent: 0, sparePartsCost: 0,
  maintenanceLaborCost: 0, totalRepairCost: 0, driverLiabilityAmount: 0, payrollDeductionPosted: 0,
  payrollInstallmentsCount: 1, operationsApproved: 0, stopVehicle: true, restoreVehicleToService: true,
  accidentPhotoUrls: [], afterRepairPhotoUrls: [],
});

function numberValue(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function stringArray(value: string | string[] | undefined): string[] {
  if (Array.isArray(value)) return value;
  if (!value) return [];
  try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : []; }
  catch { return []; }
}

function stageIndex(stage: AccidentWorkflowStage | undefined): number {
  return Math.max(0, Object.keys(STAGE_LABELS).indexOf(stage || 'reported'));
}

function driverName(record: AccidentRecord, drivers: Driver[]): string {
  return record.driverName || drivers.find((driver) => driver.id === record.driverId)?.fullName || record.driverId;
}

function vehiclePlate(record: AccidentRecord, vehicles: Vehicle[]): string {
  return record.vehiclePlate || vehicles.find((vehicle) => vehicle.id === record.vehicleId)?.plateNumber || record.vehicleId;
}

function sla(record: AccidentRecord): { textAr: string; textEn: string } | null {
  const now = Date.now();
  const reported = Date.parse(record.attendedAt || `${record.date}T${record.time || '00:00'}:00`);
  if (record.workflowStage === 'reported' && Number.isFinite(reported) && now - reported > 48 * 60 * 60 * 1000) {
    return { textAr: 'تأخر التقدير (> 48 ساعة)', textEn: 'Estimation delayed (> 48h)' };
  }
  const maintenance = Date.parse(record.maintenanceDate || '');
  if (record.workflowStage === 'in_maintenance' && Number.isFinite(maintenance) && now - maintenance > 5 * 86400000) {
    return { textAr: 'تأخر الورشة (> 5 أيام)', textEn: 'Workshop delayed (> 5 days)' };
  }
  return null;
}

export const AccidentManagement: React.FC = () => {
  const { currentUser } = useAuth();
  const { language, tx } = useLanguage();
  const [accidents, setAccidents] = useState<AccidentRecord[]>([]);
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [selectedId, setSelectedId] = useState<string | undefined>();
  const [form, setForm] = useState<AccidentSavePayload>(emptyForm);
  const [step, setStep] = useState(0);
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [pendingFiles, setPendingFiles] = useState<Record<string, File | File[] | null>>({});
  const [stageFilter, setStageFilter] = useState('all');
  const [vehicleFilter, setVehicleFilter] = useState('all');
  const [driverFilter, setDriverFilter] = useState('all');
  const [claimFilter, setClaimFilter] = useState('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [search, setSearch] = useState('');
  const [postMode, setPostMode] = useState<AccidentPayrollDeductionMode>('single_deduction');
  const [installments, setInstallments] = useState(1);

  const canApprove = currentUser ? ['admin', 'general_manager', 'operations_manager'].includes(currentUser.role) : false;
  const canEdit = currentUser?.role !== 'stakeholder';

  useEffect(() => {
    const unsubscribe = subscribeToCollection<AccidentRecord>('accidents', (rows) => setAccidents(rows));
    void Promise.all([fetchCollection<Driver>('drivers'), fetchCollection<Vehicle>('vehicles')])
      .then(([driverRows, vehicleRows]) => { setDrivers(driverRows); setVehicles(vehicleRows); })
      .catch((loadError) => setError(loadError instanceof Error ? loadError.message : String(loadError)));
    return unsubscribe;
  }, []);

  const update = <K extends keyof AccidentSavePayload>(key: K, value: AccidentSavePayload[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const openNew = () => {
    setSelectedId(undefined);
    setForm(emptyForm());
    setPendingFiles({});
    setStep(0);
    setError('');
    setSuccess('');
    setModalOpen(true);
  };

  const openRecord = (record: AccidentRecord) => {
    const restored = { ...record, accidentPhotoUrls: stringArray(record.accidentPhotoUrls), afterRepairPhotoUrls: stringArray(record.afterRepairPhotoUrls),
      stopVehicle: false, restoreVehicleToService: false };
    setSelectedId(record.id);
    setForm(restored);
    setPendingFiles({});
    setStep(Math.min(4, stageIndex(record.workflowStage)));
    setPostMode(record.payrollDeductionMode || 'single_deduction');
    setInstallments(record.payrollInstallmentsCount || 1);
    setError('');
    setSuccess('');
    setModalOpen(true);
  };

  const uploadPending = async (payload: AccidentSavePayload): Promise<AccidentSavePayload> => {
    const next = { ...payload };
    const singleKeys = ['najmDocUrl', 'estimationDocUrl', 'partsInvoiceDocUrl', 'workshopInvoiceDocUrl'] as const;
    for (const key of singleKeys) {
      const file = pendingFiles[key];
      if (file && !Array.isArray(file)) next[key] = (await uploadFileToR2(file, 'accident-documents')).fileUrl;
    }
    const accidentFiles = pendingFiles.accidentPhotoUrls;
    if (Array.isArray(accidentFiles) && accidentFiles.length) {
      const uploaded = await Promise.all(accidentFiles.map((file) => uploadFileToR2(file, 'accident-photos')));
      next.accidentPhotoUrls = [...stringArray(next.accidentPhotoUrls), ...uploaded.map((item) => item.fileUrl)];
    }
    const afterFiles = pendingFiles.afterRepairPhotoUrls;
    if (Array.isArray(afterFiles) && afterFiles.length) {
      const uploaded = await Promise.all(afterFiles.map((file) => uploadFileToR2(file, 'accident-repairs')));
      next.afterRepairPhotoUrls = [...stringArray(next.afterRepairPhotoUrls), ...uploaded.map((item) => item.fileUrl)];
    }
    return next;
  };

  const save = async (close: boolean, approved = false) => {
    if (!form.vehicleId || !form.driverId) {
      setError(tx('اختر المركبة والمندوب قبل الحفظ.', 'Select a vehicle and driver before saving.'));
      return false;
    }
    setSaving(true);
    setError('');
    try {
      const stepStages: AccidentWorkflowStage[] = ['reported', 'estimated', 'estimation_sent', 'in_maintenance', 'in_maintenance'];
      const stage: AccidentWorkflowStage = approved ? 'approved' : stepStages[step];
      const uploaded = await uploadPending(form);
      const attendedAt = String(uploaded.attendedAt || `${uploaded.date || new Date().toISOString().slice(0, 10)}T${uploaded.time || '00:00'}`);
      const saved = await saveAccidentWorkflow({
        ...uploaded, date: attendedAt.slice(0, 10), time: attendedAt.slice(11, 16), attendedAt, workflowStage: stage,
        operationsApproved: approved ? 1 : uploaded.operationsApproved,
        estimatedCost: numberValue(uploaded.estimationAmount),
      }, selectedId);
      setSelectedId(saved.id);
      setForm({ ...saved, accidentPhotoUrls: stringArray(saved.accidentPhotoUrls), afterRepairPhotoUrls: stringArray(saved.afterRepairPhotoUrls),
        stopVehicle: false, restoreVehicleToService: close ? true : Boolean(form.restoreVehicleToService) });
      setPendingFiles({});
      setAccidents((rows) => [saved, ...rows.filter((row) => row.id !== saved.id)]);
      setSuccess(tx('تم حفظ مرحلة الحادث ومزامنة الجداول المرتبطة.', 'The accident stage and linked records were saved.'));
      if (close) setModalOpen(false);
      return true;
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : String(saveError));
      return false;
    } finally { setSaving(false); }
  };

  const saveNext = async () => {
    if (await save(false)) setStep((current) => Math.min(4, current + 1));
  };

  const postLiability = async () => {
    if (!selectedId || !canApprove) return;
    setSaving(true);
    setError('');
    try {
      await postAccidentLiability(selectedId, postMode, installments);
      setForm((current) => ({ ...current, payrollDeductionPosted: 1, payrollDeductionMode: postMode, payrollInstallmentsCount: installments }));
      setAccidents((rows) => rows.map((row) => row.id === selectedId ? { ...row, payrollDeductionPosted: 1 } : row));
      setSuccess(tx('تم ترحيل تحمل الحادث إلى استقطاعات المندوب.', 'The driver liability was posted.'));
    } catch (postError) { setError(postError instanceof Error ? postError.message : String(postError)); }
    finally { setSaving(false); }
  };

  const filtered = useMemo(() => accidents.filter((record) => {
    const haystack = `${record.accidentNumber || ''} ${vehiclePlate(record, vehicles)} ${driverName(record, drivers)} ${record.najmReportNumber || ''} ${record.location || ''}`.toLowerCase();
    return (stageFilter === 'all' || record.workflowStage === stageFilter) &&
      (vehicleFilter === 'all' || record.vehicleId === vehicleFilter) &&
      (driverFilter === 'all' || record.driverId === driverFilter) &&
      (claimFilter === 'all' || record.insuranceClaimStatus === claimFilter) &&
      (!fromDate || record.date >= fromDate) && (!toDate || record.date <= toDate) &&
      (!search || haystack.includes(search.toLowerCase()));
  }).sort((left, right) => String(right.updatedAt || right.createdAt).localeCompare(String(left.updatedAt || left.createdAt))),
  [accidents, claimFilter, driverFilter, drivers, fromDate, search, stageFilter, toDate, vehicleFilter, vehicles]);

  const totalRepair = accidents.reduce((total, record) => total + numberValue(record.totalRepairCost), 0);
  const totalLiability = accidents.reduce((total, record) => total + numberValue(record.driverLiabilityAmount), 0);
  const totalDowntime = accidents.reduce((total, record) => total + numberValue(record.downtimeDays), 0);
  const openCount = accidents.filter((record) => record.workflowStage !== 'approved').length;
  const awaiting = accidents.filter((record) => record.workflowStage === 'in_maintenance' && !record.operationsApproved).length;
  const pendingClaims = accidents.filter((record) => ['pending', 'submitted'].includes(record.insuranceClaimStatus)).length;
  const currentRepair = numberValue(form.sparePartsCost) + numberValue(form.maintenanceLaborCost);
  const currentLiability = Math.max(0, currentRepair - numberValue(form.insuranceCompensatedAmount)) * numberValue(form.liabilityPercentage || 100) / 100;

  const copyWhatsapp = async (record: AccidentRecord = form as AccidentRecord) => {
    const partType = PART_LABELS[String(record.sparePartsType || 'other')];
    const message = [
      'تم مباشرة الحادث',
      `المركبة / ${vehiclePlate(record, vehicles)}`,
      `المندوب / ${driverName(record, drivers)}`,
      `نسبة التحمل (${driverName(record, drivers)}) ${numberValue(record.liabilityPercentage)}%`,
      `تقدير الأضرار - تاريخ / ${record.estimationDate || '—'} المبلغ ${numberValue(record.estimationAmount).toLocaleString('ar-SA')} ريال`,
      `تم إرسال التقدير والتفاصيل: ${record.estimationSent ? 'نعم' : 'لا'}`,
      `تم عمل صيانة للسيارة تاريخ ${record.maintenanceDate || '—'} الورشة ${record.workshopName || '—'}`,
      `قطع الغيار ${record.sparePartsDescription || '—'} بتكلفة ${numberValue(record.sparePartsCost).toLocaleString('ar-SA')} ريال - النوع ${partType?.ar || 'أخرى'}`,
      `تكلفة الصيانة ${numberValue(record.maintenanceLaborCost).toLocaleString('ar-SA')} ريال (الإجمالي: ${numberValue(record.totalRepairCost || currentRepair).toLocaleString('ar-SA')} ريال)`,
      `ملاحظات: ${record.notes || '—'}`,
      `الحالة: ${record.operationsApproved ? 'تم اعتماد إدارة التشغيل' : 'قيد المتابعة'}`,
    ].join('\n');
    await navigator.clipboard.writeText(message);
    setSuccess(tx('تم نسخ ملخص واتساب.', 'WhatsApp summary copied.'));
  };

  const fileInput = (label: string, key: keyof typeof pendingFiles, accept: string, multiple = false) => (
    <label className="block rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3 text-xs font-bold text-slate-700">
      <span className="flex items-center gap-2"><FileUp className="h-4 w-4 text-rose-600" />{label}</span>
      <input type="file" accept={accept} multiple={multiple} className="mt-2 block w-full text-[11px] text-slate-500"
        onChange={(event) => {
          const files = Array.from(event.target.files || []);
          setPendingFiles((current) => ({ ...current, [key]: multiple ? files : files[0] || null }));
        }} />
      {pendingFiles[key] && <span className="mt-1 block text-[10px] text-emerald-700">{tx('تم اختيار الملف وسيُرفع عند الحفظ', 'Selected for upload on save')}</span>}
    </label>
  );

  const inputClass = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-rose-400';
  const labelClass = 'block space-y-1 text-[11px] font-bold text-slate-600';

  return <div className="space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div><h1 className="text-xl font-black text-slate-900">{tx('تشغيل حوادث المركبات', 'Vehicle accidents operations')}</h1>
        <p className="mt-1 text-xs text-slate-500">{tx('متابعة الحادث من المباشرة حتى الاعتماد والترحيل المالي.', 'Track accidents through approval and payroll posting.')}</p></div>
      {canEdit && <button type="button" onClick={openNew} className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-rose-700">
        <Plus className="h-4 w-4" />{tx('تسجيل حادث', 'Report accident')}</button>}
    </header>

    <section className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
      <StatCard title={tx('إجمالي الحوادث', 'Total accidents')} value={accidents.length} icon={AlertOctagon} colorScheme="rose" />
      <StatCard title={tx('قيد المتابعة', 'Open')} value={openCount} icon={Clock3} colorScheme="blue" />
      <StatCard title={tx('بانتظار الاعتماد', 'Awaiting approval')} value={awaiting} icon={ClipboardCheck} colorScheme="amber" />
      <StatCard title={tx('تكلفة الإصلاح', 'Repair cost')} value={`${totalRepair.toLocaleString()} ر.س`} icon={Wrench} colorScheme="slate" />
      <StatCard title={tx('تحمل المناديب', 'Driver liability')} value={`${totalLiability.toLocaleString()} ر.س`} icon={DollarSign} colorScheme="gold" />
      <StatCard title={tx('مطالبات معلقة', 'Pending claims')} value={pendingClaims} icon={ShieldCheck} colorScheme="purple" />
      <StatCard title={tx('أيام توقف المركبات', 'Downtime days')} value={totalDowntime} icon={Car} colorScheme="emerald" />
    </section>

    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-7">
        <label className="relative xl:col-span-2"><Search className="absolute start-3 top-2.5 h-4 w-4 text-slate-400" />
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={tx('بحث فوري...', 'Instant search...')} className={`${inputClass} ps-9`} /></label>
        <select value={stageFilter} onChange={(event) => setStageFilter(event.target.value)} className={inputClass}>
          <option value="all">{tx('كل المراحل', 'All stages')}</option>{Object.entries(STAGE_LABELS).map(([key, label]) => <option key={key} value={key}>{language === 'ar' ? label.ar : label.en}</option>)}
        </select>
        <select value={vehicleFilter} onChange={(event) => setVehicleFilter(event.target.value)} className={inputClass}><option value="all">{tx('كل المركبات', 'All vehicles')}</option>{vehicles.map((item) => <option key={item.id} value={item.id}>{item.plateNumber}</option>)}</select>
        <select value={driverFilter} onChange={(event) => setDriverFilter(event.target.value)} className={inputClass}><option value="all">{tx('كل المناديب', 'All drivers')}</option>{drivers.map((item) => <option key={item.id} value={item.id}>{item.fullName}</option>)}</select>
        <select value={claimFilter} onChange={(event) => setClaimFilter(event.target.value)} className={inputClass}><option value="all">{tx('كل المطالبات', 'All claims')}</option>{['not_required', 'pending', 'submitted', 'compensated', 'rejected'].map((item) => <option key={item} value={item}>{item}</option>)}</select>
        <div className="grid grid-cols-2 gap-2"><input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} className={inputClass} aria-label={tx('من', 'From')} /><input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} className={inputClass} aria-label={tx('إلى', 'To')} /></div>
      </div>
    </section>

    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm" aria-label={tx('سجل الحوادث', 'Accidents list')}>
      <div className="overflow-x-auto"><table className="w-full min-w-[940px] text-start text-xs">
        <thead className="bg-slate-50 text-[10px] font-bold text-slate-500"><tr>
          {[
            ['الحادث', 'Accident'], ['المركبة والمندوب', 'Vehicle & driver'], ['المرحلة', 'Stage'],
            ['الإصلاح', 'Repair'], ['التحمل', 'Liability'], ['التأمين', 'Insurance'], ['التوقف', 'Downtime'], ['', ''],
          ].map(([ar, en]) => <th key={`${ar}-${en}`} className="px-4 py-3 text-start">{tx(ar, en)}</th>)}
        </tr></thead><tbody className="divide-y divide-slate-100">{filtered.map((record) => {
          const warning = sla(record); const stage = STAGE_LABELS[record.workflowStage] || STAGE_LABELS.reported;
          return <tr key={record.id} className="hover:bg-slate-50/70"><td className="px-4 py-3"><p className="font-black text-slate-900">{record.accidentNumber || record.id}</p><p className="mt-1 text-[10px] text-slate-500">{record.attendedAt?.replace('T', ' ') || `${record.date} ${record.time || ''}`}</p></td>
            <td className="px-4 py-3"><p className="font-bold text-slate-800">{vehiclePlate(record, vehicles)}</p><p className="mt-1 text-[10px] text-slate-500">{driverName(record, drivers)}</p></td>
            <td className="px-4 py-3"><span className="rounded-lg bg-blue-50 px-2 py-1 font-bold text-blue-700">{language === 'ar' ? stage.ar : stage.en}</span>{warning && <span className="mt-2 flex items-center gap-1 text-[10px] font-bold text-amber-700"><AlertTriangle className="h-3 w-3" />{language === 'ar' ? warning.textAr : warning.textEn}</span>}</td>
            <td className="px-4 py-3 font-bold">{numberValue(record.totalRepairCost).toLocaleString()} ر.س</td><td className="px-4 py-3 font-bold text-rose-700">{numberValue(record.driverLiabilityAmount).toLocaleString()} ر.س</td>
            <td className="px-4 py-3">{record.insuranceClaimStatus}</td><td className="px-4 py-3">{numberValue(record.downtimeDays)} {tx('يوم', 'days')}</td>
            <td className="px-4 py-3"><div className="flex justify-end gap-2"><button onClick={() => void copyWhatsapp(record)} className="p-2 text-slate-500 hover:bg-slate-100" title={tx('نسخ ملخص الواتساب', 'Copy WhatsApp summary')}><Copy className="h-4 w-4" /></button><button onClick={() => openRecord(record)} className="rounded-lg border border-slate-200 px-3 py-1.5 font-bold text-rose-700 hover:bg-rose-50">{tx('متابعة', 'Continue')}</button></div></td></tr>;
        })}</tbody></table></div>
      {!filtered.length && <p className="py-12 text-center text-sm text-slate-400">{tx('لا توجد حوادث مطابقة للفلاتر.', 'No matching accidents.')}</p>}
    </section>

    <Modal isOpen={modalOpen} onClose={() => { if (!saving) setModalOpen(false); }} title={selectedId ? tx('متابعة سير الحادث', 'Continue accident workflow') : tx('تسجيل بلاغ حادث', 'Report accident')}
      subtitle={tx('يمكنك حفظ المرحلة الحالية والعودة لاحقًا.', 'Save the current stage and return later.')} maxWidth="4xl">
      <div className="flex gap-2 overflow-x-auto border-b border-slate-100 pb-4">{Object.values(STAGE_LABELS).map((item, index) => {
        const complete = index < step || (index === 4 && form.operationsApproved);
        return <button key={item.en} type="button" onClick={() => setStep(index)} className={`min-w-36 flex-1 rounded-xl border p-3 text-start ${step === index ? 'border-rose-300 bg-rose-50' : complete ? 'border-emerald-200 bg-emerald-50' : 'border-slate-200'}`}><span className={`flex h-6 w-6 items-center justify-center rounded-full text-[10px] ${complete ? 'bg-emerald-600 text-white' : step === index ? 'bg-rose-600 text-white' : 'bg-slate-200 text-slate-500'}`}>{complete ? <Check className="h-3.5 w-3.5" /> : index + 1}</span><span className="mt-2 block text-[11px] font-black">{language === 'ar' ? item.ar : item.en}</span></button>;
      })}</div>

      {step === 0 && <div className="grid gap-4 pt-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className={labelClass}>{tx('المركبة *', 'Vehicle *')}<select required value={String(form.vehicleId || '')} onChange={(event) => update('vehicleId', event.target.value)} className={inputClass}><option value="">{tx('اختر المركبة', 'Select vehicle')}</option>{vehicles.map((item) => <option key={item.id} value={item.id}>{item.plateNumber} • {item.make}</option>)}</select></label>
        <label className={labelClass}>{tx('المندوب *', 'Driver *')}<select required value={String(form.driverId || '')} onChange={(event) => update('driverId', event.target.value)} className={inputClass}><option value="">{tx('اختر المندوب', 'Select driver')}</option>{drivers.map((item) => <option key={item.id} value={item.id}>{item.fullName}</option>)}</select></label>
        <label className={labelClass}>{tx('تاريخ ووقت المباشرة', 'Attended at')}<input type="datetime-local" value={String(form.attendedAt || '')} onChange={(event) => update('attendedAt', event.target.value)} className={inputClass} /></label>
        <label className={labelClass}>{tx('رقم تقرير نجم / المرور', 'Najm / traffic report')}<input value={String(form.najmReportNumber || '')} onChange={(event) => update('najmReportNumber', event.target.value)} className={inputClass} /></label>
        <label className={labelClass}>{tx('موقع الحادث', 'Accident location')}<input value={String(form.location || '')} onChange={(event) => update('location', event.target.value)} className={inputClass} /></label>
        <label className={labelClass}>{tx('درجة الحادث', 'Severity')}<select value={form.severity || 'minor'} onChange={(event) => update('severity', event.target.value as AccidentRecord['severity'])} className={inputClass}><option value="minor">بسيط / Minor</option><option value="moderate">متوسط / Moderate</option><option value="severe">جسيم / Severe</option><option value="total_loss">خسارة كلية / Total loss</option></select></label>
        <label className={labelClass}>{tx('نسبة تحمل المندوب %', 'Driver liability %')}<input type="number" min={0} max={100} value={numberValue(form.liabilityPercentage)} onChange={(event) => update('liabilityPercentage', Number(event.target.value))} className={inputClass} /></label>
        <label className="flex items-center gap-2 self-end rounded-xl bg-rose-50 p-3 text-xs font-bold text-rose-800"><input type="checkbox" checked={Boolean(form.stopVehicle)} onChange={(event) => update('stopVehicle', event.target.checked)} />{tx('إيقاف المركبة عن التشغيل بسبب الحادث', 'Stop vehicle after accident')}</label>
        <div className="sm:col-span-2 lg:col-span-3 grid gap-3 md:grid-cols-2">{fileInput(tx('تقرير نجم', 'Najm report'), 'najmDocUrl', 'application/pdf,image/*')}{fileInput(tx('صور الحادث', 'Accident photos'), 'accidentPhotoUrls', 'image/*', true)}</div>
        <label className={`${labelClass} sm:col-span-2 lg:col-span-3`}>{tx('وصف الحادث', 'Accident description')}<textarea rows={2} value={String(form.description || '')} onChange={(event) => update('description', event.target.value)} className={inputClass} /></label>
      </div>}

      {step === 1 && <div className="grid gap-4 pt-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className={labelClass}>{tx('تاريخ تقدير الأضرار', 'Estimation date')}<input type="date" value={String(form.estimationDate || '')} onChange={(event) => update('estimationDate', event.target.value)} className={inputClass} /></label>
        <label className={labelClass}>{tx('مبلغ التقدير', 'Estimation amount')}<input type="number" min={0} value={numberValue(form.estimationAmount)} onChange={(event) => update('estimationAmount', Number(event.target.value))} className={inputClass} /></label>
        <div className="self-end">{fileInput(tx('مرفق تقدير الأضرار', 'Estimation document'), 'estimationDocUrl', 'application/pdf,image/*')}</div>
        {numberValue(form.liabilityPercentage) < 100 && <><label className={labelClass}>{tx('شركة التأمين', 'Insurance company')}<input value={String(form.insuranceCompany || '')} onChange={(event) => update('insuranceCompany', event.target.value)} className={inputClass} /></label><label className={labelClass}>{tx('رقم المطالبة', 'Claim number')}<input value={String(form.insuranceClaimNumber || '')} onChange={(event) => update('insuranceClaimNumber', event.target.value)} className={inputClass} /></label><label className={labelClass}>{tx('حالة المطالبة', 'Claim status')}<select value={form.insuranceClaimStatus || 'pending'} onChange={(event) => update('insuranceClaimStatus', event.target.value as AccidentRecord['insuranceClaimStatus'])} className={inputClass}><option value="pending">Pending</option><option value="submitted">Submitted</option><option value="compensated">Compensated</option><option value="rejected">Rejected</option></select></label><label className={labelClass}>{tx('مبلغ التعويض', 'Compensated amount')}<input type="number" min={0} value={numberValue(form.insuranceCompensatedAmount)} onChange={(event) => update('insuranceCompensatedAmount', Number(event.target.value))} className={inputClass} /></label><label className={labelClass}>{tx('تاريخ التعويض', 'Compensation date')}<input type="date" value={String(form.insuranceCompensatedDate || '')} onChange={(event) => update('insuranceCompensatedDate', event.target.value)} className={inputClass} /></label></>}
      </div>}

      {step === 2 && <div className="pt-3"><div className="rounded-xl border border-blue-200 bg-blue-50 p-5"><label className="flex items-center gap-2 text-sm font-black text-blue-900"><input type="checkbox" checked={Boolean(form.estimationSent)} onChange={(event) => update('estimationSent', event.target.checked ? 1 : 0)} />{tx('تم إرسال التقدير والتفاصيل', 'Estimation and details sent')}</label><label className={`${labelClass} mt-4 max-w-sm`}>{tx('تاريخ ووقت الإرسال', 'Sent at')}<input type="datetime-local" value={String(form.estimationSentAt || '')} onChange={(event) => update('estimationSentAt', event.target.value)} className={inputClass} /></label></div></div>}

      {step === 3 && <div className="grid gap-4 pt-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className={labelClass}>{tx('تاريخ الصيانة', 'Maintenance date')}<input type="date" value={String(form.maintenanceDate || '')} onChange={(event) => update('maintenanceDate', event.target.value)} className={inputClass} /></label>
        <label className={`${labelClass} sm:col-span-2`}>{tx('اسم الورشة', 'Workshop')}<input value={String(form.workshopName || '')} onChange={(event) => update('workshopName', event.target.value)} className={inputClass} /></label>
        <label className={`${labelClass} sm:col-span-2 lg:col-span-3`}>{tx('قطع الغيار', 'Spare parts')}<textarea rows={2} value={String(form.sparePartsDescription || '')} onChange={(event) => update('sparePartsDescription', event.target.value)} className={inputClass} /></label>
        <label className={labelClass}>{tx('تكلفة القطع', 'Parts cost')}<input type="number" min={0} value={numberValue(form.sparePartsCost)} onChange={(event) => update('sparePartsCost', Number(event.target.value))} className={inputClass} /></label>
        <label className={labelClass}>{tx('نوع القطع', 'Parts type')}<select value={String(form.sparePartsType || 'original')} onChange={(event) => update('sparePartsType', event.target.value as AccidentSparePartsType)} className={inputClass}><option value="original">أصلي</option><option value="commercial">تجاري</option><option value="used">تشليح</option><option value="other">أخرى</option></select></label>
        <label className={labelClass}>{tx('شغل اليد', 'Labor cost')}<input type="number" min={0} value={numberValue(form.maintenanceLaborCost)} onChange={(event) => update('maintenanceLaborCost', Number(event.target.value))} className={inputClass} /></label>
        <div className="rounded-xl bg-emerald-50 p-3"><p className="text-[10px] font-bold text-emerald-700">{tx('إجمالي الإصلاح المحسوب', 'Calculated repair total')}</p><p className="mt-1 text-xl font-black text-emerald-900">{currentRepair.toLocaleString()} ر.س</p></div>
        <div className="sm:col-span-2 lg:col-span-3 grid gap-3 md:grid-cols-3">{fileInput(tx('فاتورة القطع', 'Parts invoice'), 'partsInvoiceDocUrl', 'application/pdf,image/*')}{fileInput(tx('فاتورة الورشة', 'Workshop invoice'), 'workshopInvoiceDocUrl', 'application/pdf,image/*')}{fileInput(tx('صور بعد الإصلاح', 'After-repair photos'), 'afterRepairPhotoUrls', 'image/*', true)}</div>
        <p className="sm:col-span-2 lg:col-span-3 rounded-lg bg-slate-50 p-3 text-[11px] text-slate-600">{tx('عند حفظ هذه المرحلة يُنشأ أو يُحدّث سجل صيانة واحد مرتبط بالحادث تلقائيًا.', 'Saving this stage creates or updates one linked maintenance record.')}</p>
      </div>}

      {step === 4 && <div className="space-y-4 pt-3">
        <div className="grid gap-3 sm:grid-cols-3"><div className="rounded-xl bg-slate-50 p-4"><p className="text-[10px] font-bold text-slate-500">{tx('إجمالي الإصلاح', 'Repair total')}</p><p className="mt-1 text-xl font-black">{currentRepair.toLocaleString()} ر.س</p></div><div className="rounded-xl bg-blue-50 p-4"><p className="text-[10px] font-bold text-blue-600">{tx('تعويض التأمين', 'Insurance')}</p><p className="mt-1 text-xl font-black text-blue-900">{numberValue(form.insuranceCompensatedAmount).toLocaleString()} ر.س</p></div><div className="rounded-xl bg-rose-50 p-4"><p className="text-[10px] font-bold text-rose-600">{tx('تحمل المندوب', 'Driver liability')}</p><p className="mt-1 text-xl font-black text-rose-900">{currentLiability.toLocaleString()} ر.س</p></div></div>
        <label className={labelClass}>{tx('ملاحظات الاعتماد', 'Approval notes')}<textarea rows={3} value={String(form.notes || '')} onChange={(event) => update('notes', event.target.value)} className={inputClass} /></label>
        <label className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-bold text-emerald-900"><input type="checkbox" checked={Boolean(form.restoreVehicleToService)} onChange={(event) => update('restoreVehicleToService', event.target.checked)} />{tx('إعادة المركبة للخدمة عند اعتماد الحادث', 'Restore vehicle to service on approval')}</label>
        <div className="flex flex-wrap gap-2">{canApprove && !form.operationsApproved && <button type="button" disabled={saving} onClick={() => void save(false, true)} className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-xs font-black text-white disabled:opacity-50"><CheckCircle2 className="h-4 w-4" />{tx('اعتماد إدارة التشغيل', 'Approve accident')}</button>}{Boolean(form.operationsApproved) && <span className="rounded-xl bg-emerald-100 px-3 py-2 text-xs font-black text-emerald-800">{tx(`تم الاعتماد بواسطة ${form.operationsApprovedByName || ''}`, `Approved by ${form.operationsApprovedByName || ''}`)}</span>}</div>
        {Boolean(form.operationsApproved) && currentLiability > 0 && <div className="rounded-xl border border-rose-200 bg-rose-50 p-4"><h4 className="text-xs font-black text-rose-900">{tx('ترحيل التحمل إلى استقطاعات المندوب', 'Post liability to driver deductions')}</h4><div className="mt-3 grid gap-3 sm:grid-cols-3"><select value={postMode} onChange={(event) => setPostMode(event.target.value as AccidentPayrollDeductionMode)} className={inputClass}><option value="single_deduction">{tx('استقطاع واحد', 'Single deduction')}</option><option value="installments">{tx('أقساط شهرية', 'Monthly installments')}</option></select><input type="number" min={1} value={installments} disabled={postMode !== 'installments'} onChange={(event) => setInstallments(Math.max(1, Number(event.target.value)))} className={inputClass} /><button type="button" disabled={saving || Boolean(form.payrollDeductionPosted)} onClick={() => void postLiability()} className="rounded-xl bg-rose-700 px-4 py-2 text-xs font-black text-white disabled:opacity-50">{form.payrollDeductionPosted ? tx('تم الترحيل', 'Posted') : tx('ترحيل التحمل', 'Post liability')}</button></div></div>}
      </div>}

      {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-xs font-bold text-rose-800">{error}</p>}
      {success && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-xs font-bold text-emerald-800">{success}</p>}
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
        <button type="button" onClick={() => void copyWhatsapp()} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700"><Copy className="h-4 w-4" />{tx('نسخ ملخص واتساب', 'Copy WhatsApp summary')}</button>
        <div className="flex gap-2"><button type="button" disabled={step === 0 || saving} onClick={() => setStep((current) => current - 1)} className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold disabled:opacity-40">{language === 'ar' ? <ArrowRight className="h-4 w-4" /> : <ArrowLeft className="h-4 w-4" />}{tx('السابق', 'Previous')}</button><button type="button" disabled={saving} onClick={() => void save(true)} className="rounded-xl border border-rose-200 px-4 py-2 text-xs font-black text-rose-700 disabled:opacity-50">{tx('حفظ والخروج', 'Save & close')}</button>{step < 4 && <button type="button" disabled={saving} onClick={() => void saveNext()} className="rounded-xl bg-rose-700 px-4 py-2 text-xs font-black text-white disabled:opacity-50">{tx('حفظ والمرحلة التالية', 'Save & next')}</button>}</div>
      </footer>
    </Modal>
  </div>;
};
