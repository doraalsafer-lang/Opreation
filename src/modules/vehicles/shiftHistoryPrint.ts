import type { Driver, ShiftStatus, Vehicle, VehicleShift, VehicleShiftType } from '../../types';
import { getPrintLocale, type PrintLanguage } from '../../utils/printI18n';

type ExportValue = (shift: VehicleShift, language?: PrintLanguage) => string | number;

const shiftLabels: Record<VehicleShiftType, Record<PrintLanguage, string>> = {
  day_shift: { ar: 'الوردية الصباحية', en: 'Morning Shift' },
  night_shift: { ar: 'الوردية المسائية', en: 'Evening Shift' },
  custom_shift: { ar: 'وردية مخصصة', en: 'Custom Shift' },
};

const statusLabels: Record<ShiftStatus, Record<PrintLanguage, string>> = {
  active: { ar: 'قيد التشغيل الميداني', en: 'In Operation' },
  completed: { ar: 'مكتملة ومسلّمة', en: 'Completed and Handed Over' },
  scheduled: { ar: 'مجدولة قادمة', en: 'Scheduled' },
  cancelled: { ar: 'ملغاة', en: 'Cancelled' },
};

const fuelLabels: Record<NonNullable<VehicleShift['fuelLevel']>, Record<PrintLanguage, string>> = {
  full: { ar: 'ممتلئ', en: 'Full' },
  half: { ar: 'نصف', en: 'Half' },
  quarter: { ar: 'ربع', en: 'Quarter' },
  empty: { ar: 'فارغ', en: 'Empty' },
};

export function getShiftHistoryExportFields(
  vehicles: readonly Vehicle[],
  drivers: readonly Driver[],
): Record<'vehicle' | 'shift' | 'driver' | 'handover' | 'odometer' | 'status', ExportValue> {
  const vehicleNames = new Map(vehicles.map((vehicle) => [
    vehicle.id, `${vehicle.make} ${vehicle.model} (${vehicle.plateNumber})`,
  ]));
  const driverNames = new Map(drivers.map((driver) => [driver.id, driver.fullName]));

  return {
    vehicle: (shift, language) => language
      ? `${vehicleNames.get(shift.vehicleId) || shift.vehicleId} • ${shift.shiftDate}`
      : shift.vehicleId,
    shift: (shift, language) => {
      if (!language) return shift.shiftType;
      const label = shiftLabels[shift.shiftType]?.[language] || shift.shiftType;
      const duration = Number.isFinite(shift.plannedHours) && shift.plannedHours > 0
        ? `${shift.plannedHours} ${language === 'en' ? 'h' : 'ساعة'}`
        : (language === 'en' ? 'Duration not recorded' : 'المدة غير مسجلة');
      return `${label} • ${shift.startTime || '-'} - ${shift.endTime || '-'} • ${duration}`;
    },
    driver: (shift, language) => language
      ? (driverNames.get(shift.driverId) || shift.driverId)
      : shift.driverId,
    handover: (shift, language) => {
      if (!language) return shift.handoverToDriverId || '';
      const name = shift.handoverToDriverId
        ? (driverNames.get(shift.handoverToDriverId) || shift.handoverToDriverId)
        : '-';
      return shift.handoverCheckNotes ? `${name} • ${shift.handoverCheckNotes}` : name;
    },
    odometer: (shift, language) => {
      if (!language) return shift.startOdometer ?? '';
      const isEn = language === 'en';
      const unit = isEn ? 'km' : 'كم';
      const number = (value: number | undefined) => typeof value === 'number' && Number.isFinite(value)
        ? value.toLocaleString(getPrintLocale(language))
        : '-';
      const parts = [`${isEn ? 'Start' : 'البدء'}: ${number(shift.startOdometer)} ${unit}`];
      if (typeof shift.endOdometer === 'number' && Number.isFinite(shift.endOdometer)) {
        parts.push(`${isEn ? 'Handover' : 'التسليم'}: ${number(shift.endOdometer)} ${unit}`);
      } else if (shift.fuelLevel) {
        parts.push(`${isEn ? 'Fuel' : 'الوقود'}: ${fuelLabels[shift.fuelLevel]?.[language] || shift.fuelLevel}`);
      }
      return parts.join(' • ');
    },
    status: (shift, language) => language
      ? (statusLabels[shift.status]?.[language] || shift.status)
      : shift.status,
  };
}
