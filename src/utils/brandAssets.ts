/**
 * Durrat Al-Safeer visual identity and asset resolution,
 * the palette sampled from it, and resolution of the logo / stamp images configured in system settings.
 */
import { CompanyProfileSettings, loadCompanySettings } from '../services/settingsService';

/** Colors sampled from the approved letterhead. */
export const BRAND = {
  navy: '#111827',
  navyMid: '#0B0F14',
  gold: '#0F6B26',
  goldLight: '#BBF7D0',
  goldDark: '#094A19',
  goldBand: '#16A34A',
} as const;

const toArgb = (hex: string) => `FF${hex.slice(1).toUpperCase()}`;

/** Same palette in the ARGB form used by ExcelJS. */
export const BRAND_ARGB = {
  navy: toArgb(BRAND.navy),
  navyMid: toArgb(BRAND.navyMid),
  gold: toArgb(BRAND.gold),
  goldLight: toArgb(BRAND.goldLight),
  goldDark: toArgb(BRAND.goldDark),
  goldBand: toArgb(BRAND.goldBand),
} as const;

const BASE_URL = (import.meta.env?.BASE_URL ?? '/').replace(/\/?$/, '/');
const brandFile = (file: string) => `${BASE_URL}brand/${file}`;

export const BRAND_ASSETS = {
  emblem: brandFile('durrat-al-safeer-logo.svg'),
  logo: brandFile('durrat-al-safeer-logo.svg'),
  favicon: brandFile('favicon.svg'),
} as const;

const MONOGRAM = `<path fill="#111827" fill-rule="evenodd" d="M20 20h225c163 0 249 89 249 277S408 575 245 575H20V20zm145 125v305h72c77 0 111-45 111-153s-34-152-111-152h-72z"/><path fill="#0F6B26" fill-rule="evenodd" d="M210 220h280c115 0 176 55 176 145 0 70-36 115-100 135 34 15 56 41 75 78l49 122H525l-40-97c-14-35-32-53-62-53h-66v150H210V220zm147 106v119h115c31 0 48-21 48-60s-17-59-48-59H357z"/>`;
const xml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const svgUrl = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`;

/** Repeated print artwork is self-contained so it also works in print windows and page margins. */
export function getLetterheadArtwork(orientation: 'portrait' | 'landscape' = 'portrait', settings = loadCompanySettings()) {
  const width = orientation === 'portrait' ? 2480 : 3508;
  const nameAr = xml(settings.companyNameAr || 'شركة درة السفير للخدمات اللوجستية');
  const nameEn = xml(settings.companyNameEn || 'DURRAT AL-SAFEER');
  const cr = xml(settings.crNumber || '—');
  const vat = xml(settings.taxNumber || '—');
  const contact = xml([settings.headquarters, settings.city, settings.phone, settings.email].filter(Boolean).join('  •  '));
  const header = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="744" viewBox="0 0 ${width} 744">
    <rect width="100%" height="100%" fill="white"/>
    <g transform="translate(110 58) scale(.58)">${MONOGRAM}</g>
    <line x1="${width - 1050}" y1="90" x2="${width - 1050}" y2="530" stroke="#BBF7D0" stroke-width="3"/>
    <text x="${width - 130}" y="210" text-anchor="end" direction="rtl" font-family="Arial, sans-serif" font-size="68" font-weight="bold" fill="#111827">${nameAr}</text>
    <text x="${width - 130}" y="330" text-anchor="end" font-family="Arial, sans-serif" font-size="${orientation === 'landscape' ? 58 : 62}" font-weight="bold" fill="#0F6B26">${nameEn}</text>
    <text x="${width - 130}" y="430" text-anchor="end" font-family="Arial, sans-serif" font-size="38" fill="#111827">CR: ${cr}   •   VAT: ${vat}</text>
    <rect x="100" y="630" width="${width - 200}" height="20" fill="#0F6B26"/><rect x="100" y="664" width="${width - 200}" height="8" fill="#111827"/>
  </svg>`;
  const footer = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="208" viewBox="0 0 ${width} 208">
    <rect width="100%" height="100%" fill="white"/>
    <rect x="100" y="20" width="${width - 200}" height="9" fill="#0F6B26"/>
    <text x="${width / 2}" y="112" text-anchor="middle" font-family="Arial, sans-serif" font-size="38" fill="#111827">${contact}</text>
    <text x="${width / 2}" y="170" text-anchor="middle" font-family="Arial, sans-serif" font-size="32" font-weight="bold" fill="#0F6B26">${nameEn}</text>
  </svg>`;
  return { header: svgUrl(header), footer: svgUrl(footer), watermark: svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="700" height="720" viewBox="0 0 700 720">${MONOGRAM}</svg>`) };
}

/** Print windows and iframes are written with document.write, so every URL must be absolute. */
export function toAbsoluteUrl(url: string): string {
  if (!url || /^(?:data:|blob:|https?:)/i.test(url) || typeof window === 'undefined') return url;
  try {
    return new URL(url, window.location.href).href;
  } catch {
    return url;
  }
}

/** Logo uploaded in settings (dark-surface variant first when requested), or '' to use the official artwork. */
export function getCustomLogo(settings: CompanyProfileSettings = loadCompanySettings(), dark = false): string {
  return (dark ? settings.darkLogo : '') || settings.logoUrl || settings.logoBase64 || '';
}

/** Stamp image uploaded in settings, or '' when none was uploaded. */
export function getCompanyStamp(settings: CompanyProfileSettings = loadCompanySettings()): string {
  return settings.stampBase64 || settings.stampUrl || settings.stamp || '';
}

export interface LoadedImage {
  dataUrl: string;
  width: number;
  height: number;
}

export function loadHtmlImage(src: string): Promise<HTMLImageElement | null> {
  if (!src || typeof window === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const image = new Image();
    try {
      const target = new URL(src, window.location.href);
      if (/^https?:$/.test(target.protocol) && target.origin !== window.location.origin) image.crossOrigin = 'anonymous';
    } catch {
      // Keep the default (same-origin) behaviour for malformed URLs.
    }
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

const loadedImages = new Map<string, Promise<LoadedImage | null>>();

/** Rasterizes any browser-decodable image (PNG, JPEG, WebP...) to a PNG data URL that Excel can embed. */
export function loadImageAsset(src: string, limits: { maxWidth?: number; maxHeight?: number } = {}): Promise<LoadedImage | null> {
  if (!src || typeof document === 'undefined') return Promise.resolve(null);
  const cacheKey = `${src}|${limits.maxWidth ?? 0}|${limits.maxHeight ?? 0}`;
  const cached = loadedImages.get(cacheKey);
  if (cached) return cached;

  const pending = loadHtmlImage(toAbsoluteUrl(src)).then((image) => {
    if (!image || !image.naturalWidth || !image.naturalHeight) return null;
    const scale = Math.min(1, (limits.maxWidth ?? Infinity) / image.naturalWidth, (limits.maxHeight ?? Infinity) / image.naturalHeight);
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    try {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d');
      if (!context) return null;
      context.drawImage(image, 0, 0, width, height);
      return { dataUrl: canvas.toDataURL('image/png'), width, height };
    } catch {
      return null;
    }
  });

  loadedImages.set(cacheKey, pending);
  void pending.then((result) => {
    if (!result) loadedImages.delete(cacheKey);
  });
  if (loadedImages.size > 16) loadedImages.delete(loadedImages.keys().next().value as string);
  return pending;
}
