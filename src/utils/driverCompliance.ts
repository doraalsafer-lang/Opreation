import { Driver } from '../types';

const REQUIRED_DRIVER_DOCUMENTS = [
  { field: 'iqamaDocUrl', labelAr: 'صورة الإقامة', labelEn: 'Iqama copy' },
  { field: 'licenseDocUrl', labelAr: 'رخصة القيادة', labelEn: 'Driving license' },
  { field: 'photoUrl', labelAr: 'الصورة الشخصية', labelEn: 'Profile photo' },
  { field: 'driverCardDocUrl', labelAr: 'بطاقة السائق', labelEn: 'Driver card' },
  { field: 'operationCardDocUrl', labelAr: 'بطاقة التشغيل', labelEn: 'Operation card' },
  { field: 'medicalDocUrl', labelAr: 'الفحص الطبي', labelEn: 'Medical check' },
  { field: 'contractDocUrl', labelAr: 'عقد العمل', labelEn: 'Employment contract' },
] as const;

export function getMissingDriverDocuments(driver: Driver, language: 'ar' | 'en' = 'ar'): string[] {
  return REQUIRED_DRIVER_DOCUMENTS
    .filter(({ field }) => {
      const value = field === 'photoUrl' ? driver.photoUrl || driver.avatar : driver[field];
      return !value;
    })
    .map(({ labelAr, labelEn }) => language === 'ar' ? labelAr : labelEn);
}

export function getDaysUntil(dateValue?: string, now = new Date()): number | null {
  if (!dateValue) return null;
  const datePart = dateValue.slice(0, 10);
  const expiry = new Date(`${datePart}T00:00:00`);
  if (Number.isNaN(expiry.getTime())) return null;

  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const expiryDay = new Date(expiry.getFullYear(), expiry.getMonth(), expiry.getDate());
  return Math.ceil((expiryDay.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

export function isDriverDocumentComplianceRelevant(driver: Driver): boolean {
  return !['inactive', 'suspended', 'terminated'].includes(driver.status);
}
