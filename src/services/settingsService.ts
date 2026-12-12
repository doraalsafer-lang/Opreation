import { FuelChipSystem } from '../types';
import { createDocument, getDocument, safeJsonParse, safeLocalStorageGetItem, safeLocalStorageSetItem } from './dataService';

export interface CompanyProfileSettings {
  companyNameAr: string;
  companyNameEn: string;
  crNumber: string;
  taxNumber: string;
  city: string;
  headquarters: string;
  phone: string;
  email: string;
  docExpiryWarningDays: number;
  dailyFuelCap: number;
  maintenanceAlertKm: number;
  fuelContractPlatform?: FuelChipSystem;
  fuelContractPlatformName?: string;
  fuelContractNumber?: string;
  fuelContractAccount?: string;
  fuelContractDailyQuota?: number; // SAR/day
  fuelContractWorkDays?: number; // days/month (e.g. 30 or 26)
  logoBase64?: string;
  logoUrl?: string;
  darkLogo?: string;
  stamp?: string;
  stampUrl?: string;
  stampBase64?: string;
  ceoName?: string;
  ceoTitle?: string;
  faviconUrl?: string;
  companyName?: string;
  stampTextAr?: string;
  stampTextEn?: string;
  stampStatus?: string;
  systemName?: string;
}

export const DEFAULT_COMPANY_SETTINGS: CompanyProfileSettings = {
  companyNameAr: 'شركة درة السفير للخدمات اللوجستية',
  companyNameEn: 'DURRAT AL-SAFEER',
  crNumber: '',
  taxNumber: '',
  city: 'الرياض / Riyadh',
  headquarters: 'طريق الملك فهد، حي العقيق',
  phone: '+966 11 456 7890',
  email: '',
  docExpiryWarningDays: 30,
  dailyFuelCap: 150,
  maintenanceAlertKm: 5000,
  fuelContractPlatform: 'waee',
  fuelContractPlatformName: 'منصة واعي الذكية (Waee RFID)',
  fuelContractNumber: 'FLT-FUEL-2026/01',
  fuelContractAccount: 'DURRAT-WAEE-9021',
  fuelContractDailyQuota: 50,
  fuelContractWorkDays: 30,
  logoBase64: '',
  logoUrl: '',
  darkLogo: '',
  stamp: '',
  stampUrl: '',
  faviconUrl: '',
  stampTextAr: 'درة السفير',
  stampTextEn: 'DURRAT AL-SAFEER',
  stampStatus: 'معتمد رسمياً',
  systemName: 'منظومة درة السفير السحابية | DURRAT AL-SAFEER ERP',
};

const SETTINGS_STORAGE_KEY = 'fleetops_company_settings';
const LEGACY_SETTINGS_STORAGE_KEY = 'fleetops_settings';
const SETTINGS_COLLECTION = 'system_settings';
const SETTINGS_DOCUMENT_ID = 'global_company_settings';

function readCachedSettings(): Partial<CompanyProfileSettings> | null {
  const saved = safeLocalStorageGetItem(SETTINGS_STORAGE_KEY) || safeLocalStorageGetItem(LEGACY_SETTINGS_STORAGE_KEY);
  return saved ? safeJsonParse<Partial<CompanyProfileSettings> | null>(saved, null) : null;
}

function cacheSettings(settings: CompanyProfileSettings): void {
  safeLocalStorageSetItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
}

function normalizeDurratIdentity(settings: Partial<CompanyProfileSettings>): Partial<CompanyProfileSettings> {
  const normalized = { ...settings };
  if (!normalized.companyNameAr || /مارشال|marshal/i.test(normalized.companyNameAr)) {
    normalized.companyNameAr = DEFAULT_COMPANY_SETTINGS.companyNameAr;
  }
  if (!normalized.companyNameEn || /marshal/i.test(normalized.companyNameEn)) {
    normalized.companyNameEn = DEFAULT_COMPANY_SETTINGS.companyNameEn;
  }
  if (!normalized.stampTextAr || /مارشال|marshal/i.test(normalized.stampTextAr)) {
    normalized.stampTextAr = DEFAULT_COMPANY_SETTINGS.stampTextAr;
  }
  if (!normalized.stampTextEn || /marshal/i.test(normalized.stampTextEn)) {
    normalized.stampTextEn = DEFAULT_COMPANY_SETTINGS.stampTextEn;
  }
  if (!normalized.systemName || /مارشال|marshal/i.test(normalized.systemName)) {
    normalized.systemName = DEFAULT_COMPANY_SETTINGS.systemName;
  }
  if (normalized.companyName && /مارشال|marshal/i.test(normalized.companyName)) {
    normalized.companyName = DEFAULT_COMPANY_SETTINGS.companyNameAr;
  }
  if (normalized.email && /marshal/i.test(normalized.email)) {
    normalized.email = DEFAULT_COMPANY_SETTINGS.email;
  }
  if (normalized.fuelContractAccount && /marshal/i.test(normalized.fuelContractAccount)) {
    normalized.fuelContractAccount = DEFAULT_COMPANY_SETTINGS.fuelContractAccount;
  }
  if (/7054828277|310298471200003/.test(normalized.crNumber || '')) normalized.crNumber = '';
  if (/310298471200003/.test(normalized.taxNumber || '')) normalized.taxNumber = '';
  return normalized;
}

/**
 * Loads company settings from localStorage with fallback to default DURRAT AL-SAFEER identity
 */
export function loadCompanySettings(): CompanyProfileSettings {
  return { ...DEFAULT_COMPANY_SETTINGS, ...normalizeDurratIdentity(readCachedSettings() || {}) };
}

export async function getSettings(): Promise<CompanyProfileSettings> {
  try {
    const cloudSettings = await getDocument<Partial<CompanyProfileSettings>>(SETTINGS_COLLECTION, SETTINGS_DOCUMENT_ID);
    if (cloudSettings) {
      const merged = { ...DEFAULT_COMPANY_SETTINGS, ...normalizeDurratIdentity(readCachedSettings() || {}), ...normalizeDurratIdentity(cloudSettings) } as CompanyProfileSettings;
      cacheSettings(merged);
      return merged;
    }
  } catch (err) {
    console.warn('[SettingsService] Cloud fetch skipped:', err);
  }
  return loadCompanySettings();
}

export async function saveSettings(updates: Partial<CompanyProfileSettings>): Promise<CompanyProfileSettings> {
  const current = loadCompanySettings();
  const updated: CompanyProfileSettings = normalizeDurratIdentity({
    ...current,
    ...updates,
  }) as CompanyProfileSettings;

  try {
    await createDocument(SETTINGS_COLLECTION, {
      id: SETTINGS_DOCUMENT_ID,
      ...updated,
      updatedAt: new Date().toISOString(),
    });
  } finally {
    cacheSettings(updated);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('company-settings-updated', { detail: updates }));
    }
  }

  return updated;
}

export async function saveCompanySettings(settings: Partial<CompanyProfileSettings>): Promise<CompanyProfileSettings> {
  return saveSettings(settings);
}

export async function syncCompanySettingsFromCloud(): Promise<CompanyProfileSettings> {
  return getSettings();
}
