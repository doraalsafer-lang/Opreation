import * as XLSX from 'xlsx';
import type { Driver, FuelChip, Vehicle } from '../types';

export type AldreesFuelInput = File | ArrayBuffer | Uint8Array | string;
export type AldreesPeriodType = 'daily' | 'weekly' | 'monthly' | 'custom';

export interface AldreesFuelReportMetadata {
  reportTitle?: string;
  customerName?: string;
  accountNumber?: string;
  cardNumber?: string;
  reportPeriod?: string;
  generatedAt?: string;
  customerCode?: string;
  printDate?: string;
  [key: string]: string | undefined;
}

export interface AldreesFuelRow {
  date: string;
  periodStart: string;
  periodEnd: string;
  periodType: AldreesPeriodType;
  customerReference: string;
  driverId: string;
  driverName: string;
  vehicleId: string;
  vehiclePlate: string;
  transactionNumber: string;
  invoiceNumber: string;
  gasStation: string;
  stationCity: string;
  fuelType: string;
  serviceType: string;
  liters: number;
  pricePerLiter: number;
  totalCost: number;
  totalAmount: number;
  referenceName: string;
  amountBeforeVat: number;
  vatAmount: number;
  totalWithVat: number;
  odometer: number;
  sourceRow: number;
  sheetName: string;
  raw: Record<string, unknown>;
}

export interface AldreesFuelParseOptions {
  drivers?: Driver[];
  vehicles?: Vehicle[];
  chips?: FuelChip[];
  periodStart?: string;
  periodEnd?: string;
  fileName?: string;
}

export interface AldreesTemplateOptions {
  drivers?: Driver[];
  vehicles?: Vehicle[];
  language?: string;
}

export interface AldreesFuelReconciliation {
  expectedLiters: number | null;
  actualLiters: number;
  litersDelta: number | null;
  expectedTotalCost: number | null;
  actualTotalCost: number;
  costDelta: number | null;
  reconciled: boolean;
}

export interface AldreesFuelParseResult {
  rows: AldreesFuelRow[];
  headers: string[];
  metadata: AldreesFuelReportMetadata;
  periodStart: string;
  periodEnd: string;
  periodType: AldreesPeriodType;
  totals: { liters: number; totalCost: number; transactions: number };
  footer: { liters: number | null; amountBeforeVat: number | null; vatAmount: number | null; totalWithVat: number | null; totalCost: number | null };
  reconciliation: AldreesFuelReconciliation;
  unmatchedDriverNames: string[];
  unmatchedVehiclePlates: string[];
  errors: string[];
  warnings: string[];
  encoding: 'utf-8' | 'windows-1256' | 'binary';
  fileName: string;
}

const arabicDigits: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
};
const digitNormalize = (value: unknown) => String(value ?? '').replace(/[٠-٩۰-۹]/g, (digit) => arabicDigits[digit] || digit);

export const ALDREES_FUEL_TEMPLATE_HEADERS = [
  'الفترة من',
  'الفترة إلى',
  'لوحة / بطاقة',
  'رقم مرجع العميل',
  'نوع الخدمة',
  'رقم مرجع العميل',
  'نوع الوقود',
  'الكمية',
  'سعر اللتر',
  'المبلغ',
  'الضريبة',
  'شامل الضريبة',
] as const;
export const ALDREES_TEMPLATE_HEADERS = ALDREES_FUEL_TEMPLATE_HEADERS;

function normalizeText(value: unknown): string {
  return digitNormalize(value)
    .replace(/\ufeff/g, '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeHeader(value: unknown): string {
  return normalizeText(value).toLowerCase().replace(/[_-]+/g, ' ').replace(/[():،]/g, '').replace(/\s+/g, ' ');
}

export function parseAldreesDecimal(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  let text = digitNormalize(value).replace(/[\u066B]/g, '.').replace(/[\u066C]/g, ',')
    .replace(/ر\.?س|ريال|sar/gi, '').replace(/\u00a0/g, '').replace(/\s/g, '');
  if (!text) return 0;
  const comma = text.lastIndexOf(',');
  const dot = text.lastIndexOf('.');
  if (comma >= 0 && dot >= 0) {
    text = comma > dot ? text.replace(/\./g, '').replace(',', '.') : text.replace(/,/g, '');
  } else if (comma >= 0) {
    const decimals = text.length - comma - 1;
    text = decimals > 0 && decimals <= 2 ? text.replace(',', '.') : text.replace(/,/g, '');
  }
  const parsed = Number(text.replace(/[^\d.+-]/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

export function normalizeSaudiPlate(value: unknown): string {
  const latin: Record<string, string> = {
    'ا': 'A', 'أ': 'A', 'إ': 'A', 'آ': 'A', 'ب': 'B', 'ح': 'J', 'د': 'D', 'ر': 'R',
    'س': 'S', 'ص': 'X', 'ط': 'T', 'ع': 'E', 'ق': 'G', 'ك': 'K', 'ل': 'L',
    'م': 'Z', 'ن': 'N', 'ه': 'H', 'و': 'U', 'ى': 'V', 'ي': 'Y',
  };
  return normalizeText(value).toUpperCase()
    .replace(/[اأإآبحدرسصطعقكلمنهوىي]/g, (letter) => latin[letter] || letter)
    .replace(/[^A-Z0-9]/g, '');
}

export function matchSaudiPlate(value: unknown, vehicles: Vehicle[]): Vehicle | null {
  const target = normalizeSaudiPlate(value);
  if (!target) return null;
  const exact = vehicles.find((vehicle) => normalizeSaudiPlate(vehicle.plateNumber) === target);
  if (exact) return exact;
  const signature = (plate: string) =>
    `${plate.replace(/[A-Z]/g, '')}|${[...plate.replace(/[0-9]/g, '')].sort().join('')}`;
  const compact = target.replace(/^(?:KSA|SAUDI|SA)/, '');
  return vehicles.find((vehicle) => {
    const plate = normalizeSaudiPlate(vehicle.plateNumber).replace(/^(?:KSA|SAUDI|SA)/, '');
    return signature(plate) === signature(compact) ||
      (target.length >= 5 && plate.length >= 5 && (target.endsWith(plate) || plate.endsWith(target)));
  }) || null;
}

function normalizeIdentity(value: unknown): string {
  return normalizeText(value).toLowerCase().replace(/[\s._()\-:]/g, '');
}

function normalizeDriverName(value: unknown): string {
  return normalizeText(value).toLowerCase()
    .replace(/[\u064b-\u065f\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

function matchDriver(reference: string, name: string, drivers: Driver[], vehicle?: Vehicle | null): Driver | null {
  const referenceKey = normalizeIdentity(reference);
  const nameKey = normalizeDriverName(name);
  const referenceMatches = drivers.filter((driver) =>
    referenceKey && [driver.id, driver.riderId, driver.rentedAccountCode, driver.iqamaNumber, driver.phone]
      .some((value) => normalizeIdentity(value) === referenceKey));
  if (referenceMatches.length === 1) return referenceMatches[0];
  if (referenceMatches.length > 1) return null;
  const exactNameMatches = drivers.filter((driver) => nameKey && normalizeDriverName(driver.fullName) === nameKey);
  if (exactNameMatches.length === 1) return exactNameMatches[0];
  if (exactNameMatches.length > 1) return null;
  const compactNames = drivers.filter((driver) => {
    const driverName = normalizeDriverName(driver.fullName);
    return !!nameKey && nameKey.length >= 5 && driverName.length >= 5 &&
      (driverName.startsWith(nameKey) || driverName.endsWith(nameKey) ||
       nameKey.startsWith(driverName) || nameKey.endsWith(driverName));
  });
  if (compactNames.length === 1) return compactNames[0];
  if (compactNames.length > 1) return null;
  const assignedId = vehicle?.currentDriverId || vehicle?.assignedDriverId || vehicle?.dayDriverId || vehicle?.nightDriverId;
  return assignedId ? drivers.find((driver) => driver.id === assignedId) || null : null;
}

export function parseAldreesDate(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  if (typeof value === 'number' && value > 20_000 && value < 100_000) {
    const parsed = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86_400_000);
    return parsed.toISOString().slice(0, 10);
  }
  const text = digitNormalize(value).trim();
  const compact = text.match(/^(\d{4})(\d{2})(\d{2})(?:\D.*)?$/);
  if (compact) return validDate(compact[1], compact[2], compact[3]);
  const iso = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (iso) return validDate(iso[1], iso[2], iso[3]);
  const dmy = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?!\d)/);
  if (dmy) {
    const year = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    const first = Number(dmy[1]);
    const second = Number(dmy[2]);
    return first > 12 && second <= 12
      ? validDate(year, String(second), String(first))
      : second > 12 && first <= 12
        ? validDate(year, String(first), String(second))
        : validDate(year, dmy[2], dmy[1]);
  }
  const monthNames: Record<string, number> = {
    jan: 1, january: 1, 'يناير': 1, 'كانون الثاني': 1,
    feb: 2, february: 2, 'فبراير': 2, 'شباط': 2,
    mar: 3, march: 3, 'مارس': 3, 'اذار': 3, 'آذار': 3,
    apr: 4, april: 4, 'ابريل': 4, 'أبريل': 4, 'نيسان': 4,
    may: 5, 'مايو': 5, 'ايار': 5, 'أيار': 5,
    jun: 6, june: 6, 'يونيو': 6, 'حزيران': 6,
    jul: 7, july: 7, 'يوليو': 7, 'تموز': 7,
    aug: 8, august: 8, 'اغسطس': 8, 'أغسطس': 8, 'آب': 8,
    sep: 9, sept: 9, september: 9, 'سبتمبر': 9, 'ايلول': 9, 'أيلول': 9,
    oct: 10, october: 10, 'اكتوبر': 10, 'أكتوبر': 10, 'تشرين الاول': 10, 'تشرين الأول': 10,
    nov: 11, november: 11, 'نوفمبر': 11, 'تشرين الثاني': 11,
    dec: 12, december: 12, 'ديسمبر': 12, 'كانون الاول': 12, 'كانون الأول': 12,
  };
  const normalizedMonthText = text.toLowerCase().replace(/[،,]/g, ' ').replace(/\s+/g, ' ').trim();
  const named = normalizedMonthText.match(/^(\d{1,2})[-\s/]+(.+?)[-\s/]+(\d{2}|\d{4})(?:\s+.*)?$/) ||
    normalizedMonthText.match(/^(.+?)[-\s/]+(\d{1,2})[-\s/,]+(\d{2}|\d{4})(?:\s+.*)?$/);
  if (named) {
    const monthFirst = /^[a-z\u0600-\u06ff]/i.test(named[1]);
    const day = monthFirst ? named[2] : named[1];
    const monthText = monthFirst ? named[1] : named[2];
    const yearText = named[3];
    const month = monthNames[monthText.trim()];
    if (month) return validDate(yearText.length === 2 ? `20${yearText}` : yearText, String(month), day);
  }
  return '';
}

function validDate(year: string, month: string, day: string): string {
  const result = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  const date = new Date(`${result}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === result ? result : '';
}

export function classifyAldreesPeriod(periodStart: string, periodEnd: string): AldreesPeriodType {
  if (!periodStart || !periodEnd) return 'custom';
  const span = Math.round((Date.parse(`${periodEnd}T00:00:00Z`) - Date.parse(`${periodStart}T00:00:00Z`)) / 86_400_000) + 1;
  if (span === 1) return 'daily';
  if (span >= 2 && span <= 7) return 'weekly';
  if (span >= 28 && span <= 31 && periodStart.slice(0, 7) === periodEnd.slice(0, 7) &&
      Number(periodEnd.slice(-2)) === new Date(Date.UTC(Number(periodEnd.slice(0, 4)), Number(periodEnd.slice(5, 7)), 0)).getUTCDate() &&
      periodStart.endsWith('-01')) return 'monthly';
  return 'custom';
}

export function parseAldreesPeriod(value: unknown): { periodStart: string; periodEnd: string; periodType: AldreesPeriodType } {
  const text = digitNormalize(value).trim();
  const dates = [...text.matchAll(/\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4}/g)]
    .map((match) => parseAldreesDate(match[0])).filter(Boolean);
  let periodStart = dates[0] || '';
  let periodEnd = dates[1] || dates[0] || '';
  if (!periodStart) {
    const month = text.match(/(\d{4})[-/.](0?[1-9]|1[0-2])(?!\d)/);
    if (month) {
      periodStart = `${month[1]}-${month[2].padStart(2, '0')}-01`;
      periodEnd = `${month[1]}-${month[2].padStart(2, '0')}-${new Date(Date.UTC(+month[1], +month[2], 0)).getUTCDate()}`;
    }
  }
  return { periodStart, periodEnd, periodType: classifyAldreesPeriod(periodStart, periodEnd) };
}

async function inputBuffer(input: AldreesFuelInput): Promise<{ bytes: Uint8Array; fileName: string }> {
  if (typeof input === 'string') return { bytes: new TextEncoder().encode(input), fileName: '' };
  if (typeof File !== 'undefined' && input instanceof File) return { bytes: new Uint8Array(await input.arrayBuffer()), fileName: input.name };
  if (input instanceof Uint8Array) return { bytes: input, fileName: '' };
  return { bytes: new Uint8Array(input as ArrayBuffer), fileName: '' };
}

async function readInput(input: AldreesFuelInput, fileNameHint = ''): Promise<{
  workbook?: XLSX.WorkBook;
  matrices: Array<{ name: string; matrix: unknown[][] }>;
  encoding: AldreesFuelParseResult['encoding'];
  fileName: string;
}> {
  const { bytes, fileName: inputName } = await inputBuffer(input);
  const fileName = fileNameHint || inputName;
  const isCsv = /\.csv$/i.test(fileName) || (!/\.xlsx?$/i.test(fileName) && !looksLikeZip(bytes) && !looksLikeOle(bytes));
  if (!isCsv) {
    const workbook = XLSX.read(bytes, { type: 'array', cellDates: true, raw: false });
    return {
      workbook, fileName, encoding: 'binary',
      matrices: workbook.SheetNames.map((name) => ({
        name,
        matrix: XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, defval: '', raw: false }) as unknown[][],
      })),
    };
  }
  let text = '';
  let encoding: 'utf-8' | 'windows-1256' = 'utf-8';
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    encoding = 'windows-1256';
    try { text = new TextDecoder('windows-1256').decode(bytes); }
    catch { text = new TextDecoder().decode(bytes); }
  }
  const workbook = XLSX.read(text, { type: 'string', raw: true });
  const name = workbook.SheetNames[0] || 'CSV';
  return {
    workbook, fileName, encoding,
    matrices: [{ name, matrix: XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, defval: '', raw: true }) as unknown[][] }],
  };
}

const looksLikeZip = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b;
const looksLikeOle = (bytes: Uint8Array) => bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;

const aliases = {
  periodFrom: ['الفترة من', 'من الفترة', 'period from', 'from date', 'start date'],
  periodTo: ['الفترة إلى', 'الفترة الي', 'إلى الفترة', 'الى الفترة', 'period to', 'to date', 'end date'],
  date: ['التاريخ', 'تاريخ الحركة', 'تاريخ العملية', 'date', 'transaction date'],
  transaction: ['رقم الحركة', 'رقم العملية', 'رقم المعاملة', 'transaction number', 'transaction no'],
  invoice: ['رقم الفاتورة', 'invoice number', 'invoice no'],
  driver: ['اسم السائق', 'السائق', 'اسم المندوب', 'المندوب', 'driver name', 'driver'],
  customerReference: ['رقم مرجع العميل', 'مرجع العميل', 'customer reference', 'customer ref'],
  plate: ['لوحة / بطاقة', 'لوحة بطاقة', 'رقم المركبة', 'رقم اللوحة', 'اللوحة', 'vehicle plate', 'plate number'],
  station: ['المحطة', 'اسم المحطة', 'station', 'station name'],
  city: ['المدينة', 'city'],
  fuelType: ['نوع الوقود', 'الوقود', 'product', 'fuel type'],
  serviceType: ['نوع الخدمة', 'الخدمة', 'service type', 'service'],
  liters: ['الكمية', 'كمية الوقود', 'اللترات', 'quantity', 'liters', 'litres'],
  price: ['سعر اللتر', 'السعر', 'unit price', 'price per liter'],
  total: ['المبلغ', 'القيمة', 'الاجمالي', 'الإجمالي', 'total amount', 'amount'],
  vat: ['الضريبة', 'قيمة الضريبة', 'vat'],
  totalWithVat: ['شامل الضريبة', 'الإجمالي شامل الضريبة', 'incl vat', 'total incl vat'],
  odometer: ['العداد', 'قراءة العداد', 'odometer', 'mileage'],
} as const;

function headerIndex(headers: unknown[], kind: keyof typeof aliases, startAt = 0): number {
  const wanted = aliases[kind].map(normalizeHeader);
  for (let index = startAt; index < headers.length; index++) {
    const candidate = normalizeHeader(headers[index]);
    if (wanted.some((alias) => candidate === alias || (alias.length > 3 && candidate.includes(alias)))) return index;
  }
  return -1;
}

function allHeaderIndexes(headers: unknown[], kind: keyof typeof aliases): number[] {
  const indexes: number[] = [];
  for (let index = 0; index < headers.length; index++) {
    if (headerIndex(headers, kind, index) === index) indexes.push(index);
  }
  return indexes;
}

function findHeaderRow(matrix: unknown[][]): number {
  let best = { index: -1, score: 0 };
  for (let index = 0; index < Math.min(matrix.length, 40); index++) {
    const row = matrix[index] || [];
    const score = (Object.keys(aliases) as Array<keyof typeof aliases>)
      .filter((kind) => headerIndex(row, kind) >= 0).length;
    if (score > best.score && score >= 3) best = { index, score };
  }
  return best.index;
}

function looksLikePlate(value: unknown): boolean {
  const text = normalizeText(value);
  return !/[-_:\/]/.test(text) && /[\u0600-\u06ffA-Za-z]/.test(text) &&
    /\d/.test(digitNormalize(text));
}

function plateCandidateIndexes(rows: unknown[][], indexes: number[]): number[] {
  return [...indexes].sort((a, b) =>
    rows.filter((row) => looksLikePlate(row[b])).length -
    rows.filter((row) => looksLikePlate(row[a])).length);
}

function extractMetadata(matrix: unknown[][], headerRow: number): AldreesFuelReportMetadata {
  const metadata: AldreesFuelReportMetadata = {};
  const keyRules: Array<[keyof AldreesFuelReportMetadata, string[]]> = [
    ['customerName', ['اسم العميل', 'أسم العميل', 'العميل']],
    ['accountNumber', ['رقم الحساب', 'الحساب']],
    ['cardNumber', ['رقم البطاقة']],
    ['reportPeriod', ['الفترة', 'فترة التقرير', 'من تاريخ', 'التقرير للفترة']],
    ['generatedAt', ['تاريخ الطباعة', 'تاريخ الاصدار', 'generated']],
  ];
  matrix.slice(0, headerRow >= 0 ? headerRow : 20).forEach((row, rowIndex) => {
    const cells = row.map((cell) => digitNormalize(cell).replace(/\ufeff/g, '').trim());
    if (rowIndex === 0 && cells.some(Boolean)) metadata.reportTitle = cells.find(Boolean);
    cells.forEach((cell, index) => {
      keyRules.forEach(([key, labels]) => {
        if (labels.some((label) => normalizeHeader(cell).includes(normalizeHeader(label)))) {
          const value = cells.slice(index + 1).find(Boolean);
          if (value) metadata[key] = value;
        }
      });
    });
  });
  const customer = metadata.customerName || '';
  const customerMatch = customer.match(/\(?([0-9]{5,})\)?\s*(.+)/);
  if (customerMatch) {
    metadata.customerCode = customerMatch[1];
    metadata.customerName = customerMatch[2].trim();
  }
  if (metadata.generatedAt) metadata.printDate = parseAldreesDate(metadata.generatedAt);
  return metadata;
}

function extractReportPeriod(matrix: unknown[][], maxRows = 16): {
  reportPeriod: string;
  periodStart: string;
  periodEnd: string;
} {
  const periodPattern = /(\d{2}\/\d{2}\/\d{4})\s*To\s*(\d{2}\/\d{2}\/\d{4})/i;
  for (const row of matrix.slice(0, maxRows)) {
    for (const cell of row) {
      const text = digitNormalize(cell);
      const match = text.match(periodPattern);
      if (!match) continue;
      const reportPeriod = `${match[1]} To ${match[2]}`;
      const parsed = parseAldreesPeriod(reportPeriod);
      return { reportPeriod, periodStart: parsed.periodStart, periodEnd: parsed.periodEnd };
    }
  }
  return { reportPeriod: '', periodStart: '', periodEnd: '' };
}

function findFooter(matrix: unknown[][], dataEnd: number, headers: unknown[] = []): {
  liters: number | null; amountBeforeVat: number | null; vatAmount: number | null;
  totalWithVat: number | null; totalCost: number | null;
} {
  let liters: number | null = null;
  let totalCost: number | null = null;
  let amountBeforeVat: number | null = null;
  let vatAmount: number | null = null;
  let totalWithVat: number | null = null;
  const footerRows = matrix.slice(dataEnd);
  for (const row of footerRows) {
    if (!/اجمالي|إجمالي|grand total|report total/i.test(row.map(normalizeHeader).join(' '))) continue;
    const litersIndex = headerIndex(headers, 'liters');
    const amountIndex = headerIndex(headers, 'total');
    const vatIndex = headerIndex(headers, 'vat');
    const totalWithVatIndex = headerIndex(headers, 'totalWithVat');
    if (litersIndex >= 0 && normalizeText(row[litersIndex])) liters = parseAldreesDecimal(row[litersIndex]);
    if (amountIndex >= 0 && normalizeText(row[amountIndex])) amountBeforeVat = parseAldreesDecimal(row[amountIndex]);
    if (vatIndex >= 0 && normalizeText(row[vatIndex])) vatAmount = parseAldreesDecimal(row[vatIndex]);
    if (totalWithVatIndex >= 0 && normalizeText(row[totalWithVatIndex])) totalWithVat = parseAldreesDecimal(row[totalWithVatIndex]);
  }
  footerRows.forEach((row) => {
    row.forEach((cell, index) => {
      const label = normalizeHeader(cell);
      if (!label) return;
      const value = parseAldreesDecimal(row.slice(index + 1).find((item) => normalizeText(item) !== '') ?? '');
      if (/اجمالي.*(كميه|لتر|كمية)|total.*(lit|qty)/.test(label)) liters = value;
      if (/اجمالي.*(مبلغ|قيمه|قيمة)|grand total|total.*(cost|amount)/.test(label)) totalCost = value;
    });
  });
  if (amountBeforeVat !== null) totalCost = amountBeforeVat;
  return { liters, amountBeforeVat, vatAmount, totalWithVat, totalCost: totalWithVat ?? totalCost };
}

function collectFooterIndexes(matrix: unknown[][], headerRow: number): number[] {
  return matrix.map((row, index) => {
    if (index <= headerRow) return -1;
    const label = row.map(normalizeHeader).join(' ');
    return /اجمالي|إجمالي|grand total|report total|استخدام الوقود|fuel usage|summary/.test(label) ? index : -1;
  }).filter((index) => index >= 0);
}

export function matchAldreesRows(
  rows: unknown[],
  driversOrOptions: Driver[] | { drivers?: Driver[]; vehicles?: Vehicle[]; chips?: FuelChip[] } = [],
  vehiclesArg: Vehicle[] = [],
): AldreesFuelRow[] {
  const drivers = Array.isArray(driversOrOptions) ? driversOrOptions : driversOrOptions.drivers || [];
  const vehicles = Array.isArray(driversOrOptions) ? vehiclesArg : driversOrOptions.vehicles || [];
  const chips = Array.isArray(driversOrOptions) ? [] : driversOrOptions.chips || [];
  return rows.map((value, index) => {
    const source = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    const row: AldreesFuelRow = {
      date: normalizeText(source.date),
      periodStart: normalizeText(source.periodStart),
      periodEnd: normalizeText(source.periodEnd),
      periodType: classifyAldreesPeriod(normalizeText(source.periodStart), normalizeText(source.periodEnd)),
      customerReference: normalizeText(source.customerReference ?? source.customerRef),
      driverId: normalizeText(source.driverId),
      driverName: normalizeText(source.driverName),
      vehicleId: normalizeText(source.vehicleId),
      vehiclePlate: normalizeText(source.vehiclePlate ?? source.plateNumber),
      transactionNumber: normalizeText(source.transactionNumber ?? source.transactionId),
      invoiceNumber: normalizeText(source.invoiceNumber ?? source.invoice),
      gasStation: normalizeText(source.gasStation ?? source.stationName),
      stationCity: normalizeText(source.stationCity ?? source.city),
      fuelType: normalizeText(source.fuelType ?? source.product),
      serviceType: normalizeText(source.serviceType) || 'fuel',
      liters: parseAldreesDecimal(source.liters ?? source.quantity),
      pricePerLiter: parseAldreesDecimal(source.pricePerLiter),
      totalCost: parseAldreesDecimal(source.totalCost ?? source.totalAmount ?? source.amount),
      totalAmount: parseAldreesDecimal(source.totalAmount ?? source.totalCost ?? source.amount),
      referenceName: normalizeText(source.referenceName ?? source.driverName),
      amountBeforeVat: parseAldreesDecimal(source.amountBeforeVat ?? source.totalCost ?? source.amount),
      vatAmount: parseAldreesDecimal(source.vatAmount),
      totalWithVat: parseAldreesDecimal(source.totalWithVat ?? source.totalAmount ?? source.totalCost ?? source.amount),
      odometer: parseAldreesDecimal(source.odometer),
      sourceRow: Number.isFinite(Number(source.sourceRow)) ? Number(source.sourceRow) : index + 2,
      sheetName: normalizeText(source.sheetName),
      raw: source.raw && typeof source.raw === 'object' ? source.raw as Record<string, unknown> : source,
    };
    const vehicle = matchSaudiPlate(row.vehiclePlate, vehicles);
    const chip = chips.find((item) =>
      [item.id, item.chipNumber, item.accountNumber].some((candidate) =>
        normalizeIdentity(candidate) && normalizeIdentity(candidate) === normalizeIdentity(row.customerReference)));
    const driver = matchDriver(row.customerReference, row.driverName, drivers, vehicle) ||
      (chip ? drivers.find((item) => item.id === chip.driverId) || null : null);
    return {
      ...row,
      vehicleId: vehicle?.id || row.vehicleId,
      vehiclePlate: vehicle?.plateNumber || row.vehiclePlate,
      driverId: driver?.id || '',
      driverName: driver?.fullName || (drivers.length ? '' : row.driverName),
    };
  });
}

export async function parseAldreesFuelReport(
  input: AldreesFuelInput,
  options: AldreesFuelParseOptions = {},
): Promise<AldreesFuelParseResult> {
  const read = await readInput(input, options.fileName);
  const errors: string[] = [];
  const warnings: string[] = [];
  let selected: { name: string; matrix: unknown[][]; headerRow: number } | null = null;
  for (const sheet of read.matrices) {
    const headerRow = findHeaderRow(sheet.matrix);
    if (headerRow >= 0 && (!selected || headerRow < selected.headerRow)) selected = { ...sheet, headerRow };
  }
  if (!selected) {
    return {
      rows: [], headers: [], metadata: {}, periodStart: '', periodEnd: '', periodType: 'custom',
      totals: { liters: 0, totalCost: 0, transactions: 0 },
      footer: { liters: null, amountBeforeVat: null, vatAmount: null, totalWithVat: null, totalCost: null },
      reconciliation: { expectedLiters: null, actualLiters: 0, litersDelta: null, expectedTotalCost: null, actualTotalCost: 0, costDelta: null, reconciled: false },
      unmatchedDriverNames: [], unmatchedVehiclePlates: [], errors: ['لم يتم العثور على صف رؤوس صالح لتقرير الدريس.'],
      warnings, encoding: read.encoding, fileName: read.fileName,
    };
  }
  const headers = selected.matrix[selected.headerRow].map((cell) => normalizeText(cell));
  const footerIndexes = collectFooterIndexes(selected.matrix, selected.headerRow);
  const dataEnd = footerIndexes[0] ?? selected.matrix.length;
  const dataRows = selected.matrix.slice(selected.headerRow + 1, dataEnd);
  const metadata = extractMetadata(selected.matrix, selected.headerRow);
  const extractedPeriod = extractReportPeriod(selected.matrix);
  if (extractedPeriod.reportPeriod) metadata.reportPeriod = extractedPeriod.reportPeriod;
  const explicitPeriod = extractedPeriod.reportPeriod
    ? { ...extractedPeriod, periodType: classifyAldreesPeriod(extractedPeriod.periodStart, extractedPeriod.periodEnd) }
    : parseAldreesPeriod(metadata.reportPeriod || '');
  const optionPeriod = {
    periodStart: parseAldreesDate(options.periodStart),
    periodEnd: parseAldreesDate(options.periodEnd),
  };
  const dates = dataRows.map((row) => parseAldreesDate(row[headerIndex(headers, 'date')])).filter(Boolean).sort();
  let periodStart = optionPeriod.periodStart || explicitPeriod.periodStart || dates[0] || '';
  let periodEnd = optionPeriod.periodEnd || explicitPeriod.periodEnd || dates.at(-1) || periodStart;
  const duplicateReferences = allHeaderIndexes(headers, 'customerReference');
  let plateIndex = headerIndex(headers, 'plate');
  const serviceIndex = headerIndex(headers, 'serviceType');
  const plateReferenceIndex = duplicateReferences.find((index) => index > plateIndex && index < serviceIndex)
    ?? duplicateReferences.find((index) => Math.abs(index - plateIndex) === 1);
  const fuelReferenceIndex = duplicateReferences.find((index) => index > serviceIndex)
    ?? duplicateReferences.find((index) => index !== plateReferenceIndex);
  if (plateIndex < 0 && duplicateReferences.length > 1) plateIndex = plateCandidateIndexes(dataRows, duplicateReferences)[0];
  const referenceIndex = plateReferenceIndex ?? duplicateReferences[0] ?? headerIndex(headers, 'customerReference');
  const driverIndex = headerIndex(headers, 'driver');
  const rows = dataRows.map((cells, offset): AldreesFuelRow | null => {
    if (!cells.some((cell) => normalizeText(cell))) return null;
    const value = (kind: keyof typeof aliases) => {
      const index = headerIndex(headers, kind);
      return index >= 0 ? cells[index] : '';
    };
    const rawPlate = plateIndex >= 0 ? cells[plateIndex] : '';
    const normalizedPlate = normalizeText(rawPlate);
    const rowPeriodStart = parseAldreesDate(value('periodFrom'));
    const rowPeriodEnd = parseAldreesDate(value('periodTo'));
    const explicitDate = parseAldreesDate(value('date'));
    const liters = parseAldreesDecimal(value('liters'));
    const totalCost = parseAldreesDecimal(value('total'));
    const reference = referenceIndex >= 0 ? normalizeText(cells[referenceIndex]) : '';
    const driverName = driverIndex >= 0 ? normalizeText(cells[driverIndex]) : reference;
    const repeatedHeader = cells.map(normalizeHeader).some((cell) =>
      /^(التاريخ|date|رقم الحركه|رقم الحركة|transaction)/.test(cell));
    if (repeatedHeader || !normalizedPlate || !Number.isFinite(liters) || liters <= 0) return null;
    const resolvedPeriodStart = rowPeriodStart || periodStart;
    const resolvedPeriodEnd = rowPeriodEnd || periodEnd;
    const date = explicitDate || resolvedPeriodEnd || resolvedPeriodStart;
    const providedUnitPrice = parseAldreesDecimal(value('price'));
    const pricePerLiter = providedUnitPrice > 0
      ? providedUnitPrice
      : liters > 0 && totalCost > 0
        ? Number((totalCost / liters).toFixed(2))
        : 0;
    const row: AldreesFuelRow = {
      date,
      periodStart: resolvedPeriodStart || date,
      periodEnd: resolvedPeriodEnd || date,
      periodType: classifyAldreesPeriod(resolvedPeriodStart || date, resolvedPeriodEnd || date),
      customerReference: reference,
      driverId: '',
      driverName,
      vehicleId: '',
      vehiclePlate: normalizedPlate,
      transactionNumber: normalizeText(value('transaction')),
      invoiceNumber: normalizeText(value('invoice')),
      gasStation: normalizeText(value('station')),
      stationCity: normalizeText(value('city')),
      fuelType: normalizeText(fuelReferenceIndex !== undefined ? cells[fuelReferenceIndex] : value('fuelType')),
      serviceType: normalizeText(value('serviceType')) || 'fuel',
      liters,
      pricePerLiter,
      totalCost: totalCost || +(liters * pricePerLiter).toFixed(2),
      totalAmount: parseAldreesDecimal(value('totalWithVat')) || totalCost || +(liters * pricePerLiter).toFixed(2),
      referenceName: referenceIndex >= 0 ? normalizeText(cells[referenceIndex]) : normalizeText(value('driver')),
      amountBeforeVat: totalCost,
      vatAmount: parseAldreesDecimal(value('vat')),
      totalWithVat: parseAldreesDecimal(value('totalWithVat')) || parseAldreesDecimal(value('total')) || totalCost,
      odometer: parseAldreesDecimal(value('odometer')),
      sourceRow: selected!.headerRow + offset + 2,
      sheetName: selected!.name,
      raw: Object.fromEntries(headers.map((header, index) => [`${header || `column_${index + 1}`}${headers.indexOf(header) !== index ? `_${index + 1}` : ''}`, cells[index] ?? ''])),
    };
    return row;
  }).filter((row): row is AldreesFuelRow => Boolean(row));
  const matched = matchAldreesRows(rows, { drivers: options.drivers, vehicles: options.vehicles, chips: options.chips });
  for (const row of matched) {
    if (!row.date) warnings.push(`الصف ${row.sourceRow}: تعذر قراءة تاريخ الحركة.`);
    if (!row.vehiclePlate) warnings.push(`الصف ${row.sourceRow}: رقم المركبة مفقود.`);
    if (row.totalCost <= 0) warnings.push(`الصف ${row.sourceRow}: قيمة التعبئة غير صالحة.`);
  }
  periodStart = periodStart || matched.map((row) => row.date).filter(Boolean).sort()[0] || '';
  periodEnd = periodEnd || matched.map((row) => row.date).filter(Boolean).sort().at(-1) || periodStart;
  matched.forEach((row) => {
    row.periodStart = row.periodStart || periodStart;
    row.periodEnd = row.periodEnd || periodEnd;
    row.periodType = classifyAldreesPeriod(row.periodStart, row.periodEnd);
  });
  const actualLiters = +matched.reduce((sum, row) => sum + row.liters, 0).toFixed(3);
  const actualTotalCost = +matched.reduce((sum, row) => sum + row.totalWithVat, 0).toFixed(2);
  const footer = findFooter(selected.matrix, dataEnd, headers);
  const litersDelta = footer.liters === null ? null : +(actualLiters - footer.liters).toFixed(3);
  const costDelta = footer.totalCost === null ? null : +(actualTotalCost - footer.totalCost).toFixed(2);
  const reconciled = (litersDelta === null || Math.abs(litersDelta) < 0.001) &&
    (costDelta === null || Math.abs(costDelta) < 0.01);
  if (!reconciled) warnings.push('إجمالي صفوف التقرير لا يطابق الإجمالي في تذييل RDLC.');
  if (!matched.length) errors.push('الملف لا يحتوي على حركات وقود صالحة.');
  return {
    rows: matched,
    headers,
    metadata,
    periodStart,
    periodEnd,
    periodType: classifyAldreesPeriod(periodStart, periodEnd),
    totals: { liters: actualLiters, totalCost: actualTotalCost, transactions: matched.length },
    footer,
    reconciliation: {
      expectedLiters: footer.liters, actualLiters, litersDelta,
      expectedTotalCost: footer.totalCost, actualTotalCost, costDelta, reconciled,
    },
    unmatchedDriverNames: [...new Set(matched.filter((row) => options.drivers && !row.driverId).map((row) => row.driverName || row.customerReference).filter(Boolean))],
    unmatchedVehiclePlates: [...new Set(matched.filter((row) => options.vehicles && !row.vehicleId).map((row) => row.vehiclePlate).filter(Boolean))],
    errors,
    warnings,
    encoding: read.encoding,
    fileName: read.fileName,
  };
}

export function buildAldreesFuelCsvTemplate(_options: AldreesTemplateOptions = {}): string {
  return `\ufeff${ALDREES_FUEL_TEMPLATE_HEADERS.join(',')}\r\n`;
}

export function buildAldreesFuelXlsxTemplate(_options: AldreesTemplateOptions = {}): Uint8Array {
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([ALDREES_FUEL_TEMPLATE_HEADERS as unknown as string[]]);
  sheet['!cols'] = ALDREES_FUEL_TEMPLATE_HEADERS.map((header) => ({ wch: Math.max(14, header.length + 2) }));
  XLSX.utils.book_append_sheet(workbook, sheet, 'Aldrees Fuel');
  return new Uint8Array(XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }));
}

export const ALDREES_FUEL_TEMPLATE_CSV = buildAldreesFuelCsvTemplate();
export const buildAldreesTemplateCsv = buildAldreesFuelCsvTemplate;
export const buildAldreesTemplateWorkbook = buildAldreesFuelXlsxTemplate;
