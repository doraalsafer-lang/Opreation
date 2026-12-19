import type { Driver } from '../types';

export type CsvInput = ArrayBuffer | Uint8Array | File;
export type ThreePlReportType = 'rider' | 'quality' | 'distance';
export type ThreePlPeriodType = 'daily' | 'weekly' | 'monthly' | 'custom';

export interface ThreePlParseResult<T> {
  rows: T[];
  headers: string[];
  delimiter: ',' | ';';
  encoding: 'utf-8' | 'windows-1256';
  unmatchedRiderIds: string[];
  errors: string[];
  reportType?: ThreePlReportType;
  periodType?: ThreePlPeriodType;
  periodStart?: string;
  periodEnd?: string;
}

export interface ThreePlPeriodOptions {
  periodType?: ThreePlPeriodType;
  periodStart?: string;
  periodEnd?: string;
  forcePeriod?: boolean;
}

export interface RiderPerformance3plRow {
  riderId: string;
  driverName: string;
  cityName: string;
  contractName: string;
  vehicleName: string;
  batchNumber: string;
  tgaStatus: string;
  errorCodes: string;
  periodType: ThreePlPeriodType;
  periodStart: string;
  periodEnd: string;
  shiftsCount: number;
  workingDays: number;
  plannedWorkingHours: number;
  actualWorkingHours: number;
  avgWorkingHoursPerDay: number;
  attendanceRate: number;
  breakHours: number;
  lostHours: number;
  acceptanceRate: number;
  contactRate: number;
  noShows: number;
  noShowRate: number;
  notifiedDeliveries: number;
  completedDeliveries: number;
  acceptedDeliveries: number;
  stackedDeliveries: number;
  declinedDeliveries: number;
  cancelledDeliveries: number;
  deductionDeliveries: number;
  notAcceptedDeliveries: number;
  manualUndispatched: number;
  chatResponseRate: number;
  driverId?: string;
}

export interface DeliveryQuality3plRow {
  riderId: string;
  driverName: string;
  monthLabel: string;
  periodType: ThreePlPeriodType;
  periodStart: string;
  periodEnd: string;
  cityName: string;
  contractName: string;
  vehicleType: string;
  totalVerificationRequests: number;
  successfulVerificationRequests: number;
  verificationSuccessRate: number;
  grossOrders: number;
  completedOrders: number;
  completedOrdersInTime: number;
  failedOrdersByRider: number;
  onTimeDeliveryScore: number;
  failRateScore: number;
  finalDeliveryQualityScore: number;
  segment: 'A' | 'B' | 'C' | 'D' | 'E';
  driverId?: string;
}

export interface RiderDistance3plRow {
  riderId: string;
  driverName: string;
  recordDate: string;
  periodType: ThreePlPeriodType;
  periodStart: string;
  periodEnd: string;
  cityName: string;
  contractName: string;
  totalKm: number;
  payableKm: number;
  avgKm: number;
  completedDeliveries: number;
  driverId?: string;
}

export function normalizeIdentifier(value: unknown): string {
  return String(value ?? '')
    .replace(/^\ufeff/, '')
    .replace(/[\u0660-\u0669]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[\u06f0-\u06f9]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/\s+/g, '')
    .replace(/[-_:]/g, '')
    .trim()
    .toUpperCase();
}

function normalizeHeader(value: string): string {
  return value
    .replace(/^\ufeff/, '')
    .replace(/[\u0660-\u0669]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[\u06f0-\u06f9]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .toLowerCase()
    .replace(/[_\-]+/g, ' ')
    .replace(/[()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function headerAliases(headers: string[]): Record<string, string> {
  const map: Record<string, string> = {};
  headers.forEach((header) => { map[normalizeHeader(header)] = header; });
  return map;
}

function findHeader(headers: string[], aliases: string[]): string | null {
  const map = headerAliases(headers);
  for (const alias of aliases) {
    const key = normalizeHeader(alias);
    if (map[key]) return map[key];
  }
  for (const alias of aliases) {
    const key = normalizeHeader(alias);
    const found = headers.find((header) => {
      const normalized = normalizeHeader(header);
      return normalized === key || normalized.includes(key) || key.includes(normalized);
    });
    if (found) return found;
  }
  return null;
}

export function parseDecimal(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  let text = String(value ?? '').trim()
    .replace(/ظ«/g, '.')
    .replace(/[\u066B]/g, '.')
    .replace(/\u066C/g, ',')
    .replace(/%/g, '')
    .replace(/[\u0660-\u0669]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[\u06f0-\u06f9]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/\u00a0/g, '')
    .replace(/\s/g, '');
  if (!text) return 0;
  const comma = text.lastIndexOf(',');
  const dot = text.lastIndexOf('.');
  if (comma >= 0 && dot >= 0) {
    text = comma > dot
      ? text.replace(/\./g, '').replace(/,/g, '.')
      : text.replace(/,/g, '');
  } else if (comma >= 0) {
    const fraction = text.length - comma - 1;
    text = fraction > 0 && fraction <= 2 ? text.replace(/,/g, '.') : text.replace(/,/g, '');
  }
  const result = Number(text.replace(/[^\d.+-]/g, ''));
  return Number.isFinite(result) ? result : 0;
}

export function normalizeMonthName(value: string): string {
  const key = value.toLowerCase().trim();
  const months: Record<string, string> = {
    jan: '01', january: '01', 'يناير': '01',
    feb: '02', february: '02', 'فبراير': '02',
    mar: '03', march: '03', 'مارس': '03',
    apr: '04', april: '04', 'ابريل': '04', 'أبريل': '04',
    may: '05', 'مايو': '05',
    jun: '06', june: '06', 'يونيو': '06',
    jul: '07', july: '07', 'يوليو': '07',
    aug: '08', august: '08', 'اغسطس': '08', 'أغسطس': '08',
    sep: '09', sept: '09', september: '09', 'سبتمبر': '09',
    oct: '10', october: '10', 'اكتوبر': '10', 'أكتوبر': '10',
    nov: '11', november: '11', 'نوفمبر': '11',
    dec: '12', december: '12', 'ديسمبر': '12',
  };
  return months[key] || '';
}

export function normalizeMonth(value: unknown): string {
  const text = String(value ?? '').trim();
  if (!text) return '';
  const ymd = text.match(/^(\d{4})[-/.](\d{1,2})(?:[-/.]\d{1,2})?/);
  if (ymd) return `${ymd[1]}-${ymd[2].padStart(2, '0')}`;
  const dmy = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmy) {
    const first = Number(dmy[1]);
    const second = Number(dmy[2]);
    const month = first > 12 ? second : (second <= 12 ? second : first);
    if (month >= 1 && month <= 12) return `${dmy[3]}-${String(month).padStart(2, '0')}`;
  }
  const monthYear = text.match(/^([A-Za-z\u0600-\u06ff]+)[,\s/-]+(\d{2}|\d{4})$/);
  if (monthYear) {
    const month = normalizeMonthName(monthYear[1]);
    const year = monthYear[2].length === 2 ? `20${monthYear[2]}` : monthYear[2];
    if (month) return `${year}-${month}`;
  }
  const yearMonthName = text.match(/^(\d{4})[,\s/-]+([A-Za-z\u0600-\u06ff]+)$/);
  if (yearMonthName) {
    const month = normalizeMonthName(yearMonthName[2]);
    if (month) return `${yearMonthName[1]}-${month}`;
  }
  return '';
}

export function normalizeDate(value: unknown): string {
  const text = String(value ?? '').trim();
  if (!text) return '';
  const iso = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  const english = text.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/);
  if (english) {
    const month = normalizeMonthName(english[1]);
    if (month) return `${english[3]}-${month}-${english[2].padStart(2, '0')}`;
  }
  const arabicText = text.match(/^(\d{1,2})\s+([A-Za-z\u0600-\u06ff]+)\s+(\d{4})$/);
  if (arabicText) {
    const month = normalizeMonthName(arabicText[2]);
    if (month) return `${arabicText[3]}-${month}-${arabicText[1].padStart(2, '0')}`;
  }
  const numeric = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (numeric) {
    const first = Number(numeric[1]);
    const second = Number(numeric[2]);
    // Saudi/European official reports use DD/MM/YYYY. Use MM/DD/YYYY only when
    // the second value is the unambiguous day (for example 12/31/2024).
    const dayFirst = first > 12 || (second <= 12);
    const day = dayFirst ? first : second;
    const month = dayFirst ? second : first;
    if (month < 1 || month > 12 || day < 1 || day > 31) return '';
    return `${numeric[3]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  return '';
}

export interface ThreePlDetectedPeriod {
  periodType: ThreePlPeriodType;
  periodStart: string;
  periodEnd: string;
  source: 'content' | 'filename';
}

function isRealDate(value: string): boolean {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value;
}

function classifyPeriod(start: string, end: string): ThreePlPeriodType {
  if (start === end) return 'daily';
  if (start.slice(0, 7) === end.slice(0, 7) && start.endsWith('-01') && end === monthEnd(start.slice(0, 7))) return 'monthly';
  const days = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
  return days <= 7 ? 'weekly' : 'custom';
}

function monthPeriod(month: string, source: ThreePlDetectedPeriod['source']): ThreePlDetectedPeriod | null {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null;
  return { periodType: 'monthly', periodStart: `${month}-01`, periodEnd: monthEnd(month), source };
}

function rangePeriod(dates: string[], source: ThreePlDetectedPeriod['source']): ThreePlDetectedPeriod | null {
  const valid = dates.filter(isRealDate).sort();
  if (!valid.length) return null;
  const periodStart = valid[0];
  const periodEnd = valid[valid.length - 1];
  return { periodType: classifyPeriod(periodStart, periodEnd), periodStart, periodEnd, source };
}

export function detectThreePlPeriodFromFileName(fileName: string): ThreePlDetectedPeriod | null {
  const name = fileName.replace(/\.[A-Za-z0-9]+$/, '').replace(/[_\s]+/g, ' ');
  const dates = [
    ...[...name.matchAll(/(?<!\d)\d{4}[-/.]\d{1,2}[-/.]\d{1,2}(?!\d)/g)].map((match) => normalizeDate(match[0])),
    ...[...name.matchAll(/(?<!\d)\d{1,2}[-/.]\d{1,2}[-/.]\d{4}(?!\d)/g)].map((match) => normalizeDate(match[0])),
  ].filter(Boolean);
  const fromDates = rangePeriod(dates, 'filename');
  if (fromDates) return fromDates;

  const yearMonth = name.match(/(?<!\d)(20\d{2})[-/.](\d{1,2})(?![\d-])/);
  const monthYear = name.match(/(?<![\d-])(\d{1,2})[-/.](20\d{2})(?!\d)/);
  const numericMonth = yearMonth
    ? `${yearMonth[1]}-${yearMonth[2].padStart(2, '0')}`
    : monthYear ? `${monthYear[2]}-${monthYear[1].padStart(2, '0')}` : '';
  const fromNumeric = monthPeriod(numericMonth, 'filename');
  if (fromNumeric) return fromNumeric;

  for (const match of name.matchAll(/([A-Za-z\u0600-\u06ff]+)[\s,.\-]*(20\d{2}|\d{2})(?!\d)/g)) {
    const month = normalizeMonthName(match[1]);
    if (!month) continue;
    const year = match[2].length === 2 ? `20${match[2]}` : match[2];
    const found = monthPeriod(`${year}-${month}`, 'filename');
    if (found) return found;
  }
  for (const match of name.matchAll(/(20\d{2})[\s,.\-]*([A-Za-z\u0600-\u06ff]+)/g)) {
    const month = normalizeMonthName(match[2]);
    const found = month ? monthPeriod(`${match[1]}-${month}`, 'filename') : null;
    if (found) return found;
  }
  return null;
}

// Content wins over the filename; only date/month columns are read so unrelated numbers never count.
export function inferThreePlPeriodFromContent(text: string, fileName = ''): ThreePlDetectedPeriod | null {
  const { headers, records } = mapRows(text);
  const dateHeaders = headers.filter((header) =>
    /(^|\s)(date|month|period|from|to|start|end)(\s|$)|تاريخ|شهر|فترة/.test(normalizeHeader(header)));
  const dates: string[] = [];
  const months: string[] = [];
  for (const record of records) {
    for (const header of dateHeaders) {
      const value = record[header];
      if (!value) continue;
      const date = normalizeDate(value);
      if (date) dates.push(date);
      else {
        const month = normalizeMonth(value);
        if (month) months.push(month);
      }
    }
  }
  const fromDates = rangePeriod([...new Set(dates)], 'content');
  if (fromDates) return fromDates;
  const sortedMonths = [...new Set(months)].filter((month) => monthPeriod(month, 'content')).sort();
  if (sortedMonths.length) {
    const first = monthPeriod(sortedMonths[0], 'content')!;
    const last = monthPeriod(sortedMonths[sortedMonths.length - 1], 'content')!;
    return { ...first, periodEnd: last.periodEnd, periodType: classifyPeriod(first.periodStart, last.periodEnd) };
  }
  return detectThreePlPeriodFromFileName(fileName);
}

export async function inferThreePlPeriodFromInput(input: File): Promise<ThreePlDetectedPeriod | null> {
  const decoded = await decodeCsvInput(input);
  return inferThreePlPeriodFromContent(decoded.text, input.name);
}

function monthEnd(month: string): string {
  if (!/^\d{4}-\d{2}$/.test(month)) return '';
  const year = Number(month.slice(0, 4));
  const monthNumber = Number(month.slice(5, 7));
  return `${month}-${String(new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()).padStart(2, '0')}`;
}

async function decodeCsvInput(input: CsvInput): Promise<{ text: string; encoding: 'utf-8' | 'windows-1256' }> {
  let buffer: ArrayBuffer;
  if (input instanceof File) buffer = await input.arrayBuffer();
  else if (input instanceof Uint8Array) buffer = input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength) as ArrayBuffer;
  else buffer = input;
  const bytes = new Uint8Array(buffer);
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { text, encoding: 'utf-8' };
  } catch {
    try {
      const text = new TextDecoder('windows-1256', { fatal: false }).decode(bytes);
      return { text, encoding: 'windows-1256' };
    } catch {
      return { text: new TextDecoder('utf-8', { fatal: false }).decode(bytes), encoding: 'utf-8' };
    }
  }
}

function detectDelimiter(text: string): ',' | ';' {
  const lines = text.replace(/^\ufeff/, '').split(/\r?\n/).slice(0, 20);
  let commaCount = 0;
  let semicolonCount = 0;
  for (const line of lines) {
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '"') {
        if (quoted && line[i + 1] === '"') i++;
        else quoted = !quoted;
      } else if (!quoted && line[i] === ',') commaCount++;
      else if (!quoted && line[i] === ';') semicolonCount++;
    }
  }
  return semicolonCount > commaCount ? ';' : ',';
}

function parseCsvRows(text: string, delimiter: ',' | ';'): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = !quoted;
    } else if (char === delimiter && !quoted) {
      row.push(cell.trim());
      cell = '';
    } else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && text[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((value) => value.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += char;
    }
  }
  row.push(cell.trim());
  if (row.some((value) => value.length > 0)) rows.push(row);
  return rows;
}

function recordValue(record: Record<string, string>, headers: string[], aliases: string[]): string {
  const header = findHeader(headers, aliases);
  return header ? record[header] || '' : '';
}

function identityValue(record: Record<string, string>, headers: string[], aliases: string[]): string {
  const map = headerAliases(headers);
  const header = aliases.map(normalizeHeader).map((alias) => map[alias]).find(Boolean);
  return header ? record[header] || '' : '';
}

function mapRows(text: string): { headers: string[]; records: Record<string, string>[]; delimiter: ',' | ';' } {
  const delimiter = detectDelimiter(text);
  const matrix = parseCsvRows(text.replace(/^\ufeff/, ''), delimiter);
  const headers = matrix.shift()?.map((header) => header.trim()) || [];
  const records = matrix.map((cells) => Object.fromEntries(headers.map((header, index) => [header, cells[index]?.trim() || ''])));
  return { headers, records, delimiter };
}

export function matchRiderToDriver(riderId: string, drivers: Driver[]): Driver | null {
  const normalized = normalizeIdentifier(riderId);
  if (!normalized) return null;
  const matches = drivers.filter((driver) =>
    normalizeIdentifier(driver.riderId) === normalized ||
    normalizeIdentifier(driver.rentedAccountCode) === normalized ||
    normalizeIdentifier(driver.iqamaNumber) === normalized ||
    normalizeIdentifier(driver.id) === normalized
  );
  return matches.length === 1 ? matches[0] : null;
}

export function resolveThreePlDriver<T extends { riderId: string; driverId?: string; driverName: string }>(row: T, drivers: Driver[]): T {
  const driver = row.driverId
    ? drivers.find((item) => item.id === row.driverId)
    : matchRiderToDriver(row.riderId, drivers);
  return driver ? { ...row, driverId: driver.id, driverName: driver.fullName } : row;
}

export function getUnmatchedRiderIds(riderIds: string[], drivers: Driver[]): string[] {
  return [...new Set(riderIds.map((riderId) => riderId.trim()).filter((riderId) =>
    !!riderId && !matchRiderToDriver(riderId, drivers)))];
}

export function detectThreePlReportTypeFromHeaders(headers: string[]): ThreePlReportType | null {
  const text = headers.map(normalizeHeader).join(' | ');
  if (/(verification requests|verification success|delivery quality|final quality|gross orders|failed orders)/.test(text)) return 'quality';
  if (/(total km|payable km|avg km|riders distance|record date)/.test(text)) return 'distance';
  if (/(rider id|rider name|working hours|acceptance rate|completed deliveries|shifts count)/.test(text)) return 'rider';
  return null;
}

export function detectThreePlReportType(text: string): ThreePlReportType | null;
export function detectThreePlReportType(input: CsvInput): Promise<ThreePlReportType | null>;
export function detectThreePlReportType(input: string | CsvInput): ThreePlReportType | null | Promise<ThreePlReportType | null> {
  if (typeof input === 'string') {
    const { headers } = mapRows(input);
    return detectThreePlReportTypeFromHeaders(headers);
  }
  return (async () => {
    const decoded = await decodeCsvInput(input);
    return detectThreePlReportType(decoded.text);
  })();
}

export async function detectThreePlReportTypeFromInput(input: CsvInput): Promise<ThreePlReportType | null> {
  const decoded = await decodeCsvInput(input);
  return detectThreePlReportType(decoded.text);
}

function periodFromOptions(options: ThreePlPeriodOptions | string | undefined, fallbackMonth = '') {
  const raw = typeof options === 'string' ? { periodStart: options, periodEnd: options } : (options || {});
  const start = normalizeDate(raw.periodStart) || (raw.periodStart?.match(/^\d{4}-\d{2}-\d{2}$/) ? raw.periodStart : '');
  const end = normalizeDate(raw.periodEnd) || (raw.periodEnd?.match(/^\d{4}-\d{2}-\d{2}$/) ? raw.periodEnd : '');
  if (start && end) {
    return {
      periodType: (raw.periodType || (start === end ? 'daily' : 'custom')) as ThreePlPeriodType,
      periodStart: start,
      periodEnd: end,
    };
  }
  const month = normalizeMonth(typeof options === 'string' ? options : fallbackMonth);
  if (/^\d{4}-\d{2}$/.test(month)) {
    return { periodType: (raw.periodType || 'monthly') as ThreePlPeriodType, periodStart: `${month}-01`, periodEnd: monthEnd(month) };
  }
  return { periodType: (raw.periodType || 'custom') as ThreePlPeriodType, periodStart: '', periodEnd: '' };
}

export async function parseRiderPerformanceCsv(
  input: CsvInput,
  periodOptions?: ThreePlPeriodOptions | string | Driver[],
  driversArg?: Driver[],
): Promise<ThreePlParseResult<RiderPerformance3plRow>> {
  const drivers = Array.isArray(periodOptions) ? periodOptions : driversArg;
  const normalizedOptions = Array.isArray(periodOptions) ? undefined : periodOptions;
  const decoded = await decodeCsvInput(input);
  const { headers, records, delimiter } = mapRows(decoded.text);
  const detected = detectThreePlReportTypeFromHeaders(headers);
  const signature = ['rider id', 'rider name', 'city', 'contract', 'vehicle'];
  const hasSignature = signature.filter((alias) => findHeader(headers, [alias])).length >= 3;
  const period = periodFromOptions(normalizedOptions);
  const errors: string[] = [];
  if (detected && detected !== 'rider') errors.push('نوع الملف لا يطابق أداء المناديب. استخدم التبويب الصحيح للتقرير.');
  if (!period.periodStart || !period.periodEnd) errors.push('يجب تحديد فترة التقرير الشهرية أو فترة البداية والنهاية.');
  if (!hasSignature) errors.push('صيغة CSV غير صالحة. استخدم تبويب أداء المناديب / Rider Performance.');
  if (!records.length) errors.push('الملف لا يحتوي على صفوف بيانات.');
  const rows = records.map((record) => {
    const riderId = identityValue(record, headers, ['Rider Id', 'rider_id', 'rider']);
    const match = drivers ? matchRiderToDriver(riderId, drivers) : null;
    return {
      riderId,
      driverName: match?.fullName || identityValue(record, headers, ['Rider Name', 'driver name', 'name']),
      cityName: identityValue(record, headers, ['City Name', 'city']),
      contractName: identityValue(record, headers, ['Contract Name', 'contract']),
      vehicleName: recordValue(record, headers, ['Vehicle Name', 'vehicle']),
      batchNumber: recordValue(record, headers, ['Batch Number', 'batch']),
      tgaStatus: recordValue(record, headers, ['TGA Status', 'status']),
      errorCodes: recordValue(record, headers, ['Error Codes', 'error codes']),
      periodType: period.periodType,
      periodStart: period.periodStart,
      periodEnd: period.periodEnd,
      shiftsCount: parseDecimal(recordValue(record, headers, ['Shifts Count', 'shifts'])),
      workingDays: parseDecimal(recordValue(record, headers, ['Working Days', 'working days'])),
      plannedWorkingHours: parseDecimal(recordValue(record, headers, ['Planned Working Hours', 'planned hours'])),
      actualWorkingHours: parseDecimal(recordValue(record, headers, ['Actual Working Hours', 'actual hours'])),
      avgWorkingHoursPerDay: parseDecimal(recordValue(record, headers, ['Avg Working Hours Per Day', 'average working hours'])),
      attendanceRate: parseDecimal(recordValue(record, headers, ['Attendance Rate', 'attendance'])),
      breakHours: parseDecimal(recordValue(record, headers, ['Break Hours', 'break'])),
      lostHours: parseDecimal(recordValue(record, headers, ['Lost Hours', 'lost'])),
      acceptanceRate: parseDecimal(recordValue(record, headers, ['Acceptance Rate', 'acceptance'])),
      contactRate: parseDecimal(recordValue(record, headers, ['Contact Rate', 'contact'])),
      noShows: parseDecimal(recordValue(record, headers, ['No Shows', 'no shows'])),
      noShowRate: parseDecimal(recordValue(record, headers, ['No Show Rate', 'no show rate'])),
      notifiedDeliveries: parseDecimal(recordValue(record, headers, ['Notified Deliveries', 'notified'])),
      completedDeliveries: parseDecimal(recordValue(record, headers, ['Completed Deliveries', 'completed'])),
      acceptedDeliveries: parseDecimal(recordValue(record, headers, ['Accepted Deliveries', 'accepted'])),
      stackedDeliveries: parseDecimal(recordValue(record, headers, ['Stacked Deliveries', 'stacked'])),
      declinedDeliveries: parseDecimal(recordValue(record, headers, ['Declined Deliveries', 'declined'])),
      cancelledDeliveries: parseDecimal(recordValue(record, headers, ['Cancelled Deliveries', 'cancelled'])),
      deductionDeliveries: parseDecimal(recordValue(record, headers, ['Deduction Deliveries', 'deduction'])),
      notAcceptedDeliveries: parseDecimal(recordValue(record, headers, ['Not Accepted Deliveries', 'not accepted'])),
      manualUndispatched: parseDecimal(recordValue(record, headers, ['Manual Undispatched', 'manual undispatched'])),
      chatResponseRate: parseDecimal(recordValue(record, headers, ['Chat Response Rate', 'chat response'])),
      ...(match ? { driverId: match.id } : {}),
    };
  }).filter((row) => row.riderId);
  if (rows.length !== records.length) errors.push('يوجد صف بدون Rider Id؛ صحح الملف قبل الحفظ.');
  return {
    rows, headers, delimiter, encoding: decoded.encoding,
    unmatchedRiderIds: drivers ? getUnmatchedRiderIds(rows.map((row) => row.riderId), drivers) : [],
    errors, reportType: 'rider', periodType: period.periodType, periodStart: period.periodStart, periodEnd: period.periodEnd,
  };
}

export async function parseDeliveryQualityCsv(
  input: CsvInput,
  periodOptions?: ThreePlPeriodOptions | Driver[],
  driversArg?: Driver[],
): Promise<ThreePlParseResult<DeliveryQuality3plRow>> {
  const drivers = Array.isArray(periodOptions) ? periodOptions : driversArg;
  const options = Array.isArray(periodOptions) ? undefined : periodOptions;
  const decoded = await decodeCsvInput(input);
  const { headers, records, delimiter } = mapRows(decoded.text);
  const detected = detectThreePlReportTypeFromHeaders(headers);
  const signature = ['month', 'rider id', 'rider name', 'verification', 'quality'];
  const matches = signature.filter((alias) => findHeader(headers, [alias])).length;
  const errors: string[] = [];
  if (detected && detected !== 'quality') errors.push('نوع الملف لا يطابق جودة التوصيل. استخدم تبويب الجودة / Delivery Quality.');
  if (matches < 3) errors.push('صيغة CSV غير صالحة. استخدم تبويب جودة التوصيل / Delivery Quality.');
  if (!records.length) errors.push('الملف لا يحتوي على صفوف بيانات.');
  const rows = records.map((record) => {
    const monthLabel = recordValue(record, headers, ['Month', 'month label']);
    const periodMonth = normalizeMonth(monthLabel);
    const periodType: ThreePlPeriodType = options?.periodType || (periodMonth ? 'monthly' : 'custom');
    const forced = !!options?.forcePeriod && !!normalizeDate(options.periodStart) && !!normalizeDate(options.periodEnd);
    const periodStart = forced ? normalizeDate(options?.periodStart)
      : (!options?.periodType || options.periodType === 'monthly') && periodMonth
        ? `${periodMonth}-01`
        : normalizeDate(options?.periodStart) || (periodMonth ? `${periodMonth}-01` : '');
    const periodEnd = forced ? normalizeDate(options?.periodEnd)
      : (!options?.periodType || options.periodType === 'monthly') && periodMonth
        ? monthEnd(periodMonth)
        : normalizeDate(options?.periodEnd) || (periodMonth ? monthEnd(periodMonth) : '');
    const riderId = identityValue(record, headers, ['Rider Id', 'rider_id', 'rider']);
    const match = drivers ? matchRiderToDriver(riderId, drivers) : null;
    const rawSegment = recordValue(record, headers, ['Segment', 'classification', 'quality segment']).trim().toUpperCase();
    const segment = (['A', 'B', 'C', 'D', 'E'].includes(rawSegment) ? rawSegment : 'E') as DeliveryQuality3plRow['segment'];
    return {
      riderId,
      driverName: match?.fullName || identityValue(record, headers, ['Rider Name', 'driver name', 'name']),
      monthLabel,
      periodType,
      periodStart,
      periodEnd,
      cityName: identityValue(record, headers, ['City Name', 'city']),
      contractName: identityValue(record, headers, ['Contract Name', 'contract']),
      vehicleType: recordValue(record, headers, ['Vehicle Type', 'vehicle']),
      totalVerificationRequests: parseDecimal(recordValue(record, headers, ['Total Verification Requests', 'verification requests'])),
      successfulVerificationRequests: parseDecimal(recordValue(record, headers, ['Successful Verification Requests', 'successful verification'])),
      verificationSuccessRate: parseDecimal(recordValue(record, headers, ['Verification Success Rate', 'verification success'])),
      grossOrders: parseDecimal(recordValue(record, headers, ['Gross Orders', 'gross'])),
      completedOrders: parseDecimal(recordValue(record, headers, ['Completed Orders', 'completed'])),
      completedOrdersInTime: parseDecimal(recordValue(record, headers, ['Completed Orders In Time', 'on time'])),
      failedOrdersByRider: parseDecimal(recordValue(record, headers, ['Failed Orders By Rider', 'failed'])),
      onTimeDeliveryScore: parseDecimal(recordValue(record, headers, ['On Time Delivery Score', 'on time score'])),
      failRateScore: parseDecimal(recordValue(record, headers, ['Fail Rate Score', 'fail score'])),
      finalDeliveryQualityScore: parseDecimal(recordValue(record, headers, ['Final Delivery Quality Score', 'final quality'])),
      segment,
      ...(match ? { driverId: match.id } : {}),
    };
  }).filter((row) => row.riderId);
  if (rows.length !== records.length) errors.push('يوجد صف بدون Rider Id؛ صحح الملف قبل الحفظ.');
  return {
    rows, headers, delimiter, encoding: decoded.encoding,
    unmatchedRiderIds: drivers ? getUnmatchedRiderIds(rows.map((row) => row.riderId), drivers) : [],
    errors, reportType: 'quality', periodType: options?.periodType || (rows[0]?.periodStart ? 'monthly' : 'custom'),
    periodStart: rows[0]?.periodStart || options?.periodStart || '', periodEnd: rows[0]?.periodEnd || options?.periodEnd || '',
  };
}

export async function parseRiderDistanceCsv(
  input: CsvInput,
  periodOptions?: ThreePlPeriodOptions | Driver[],
  driversArg?: Driver[],
): Promise<ThreePlParseResult<RiderDistance3plRow>> {
  const drivers = Array.isArray(periodOptions) ? periodOptions : driversArg;
  const options = Array.isArray(periodOptions) ? undefined : periodOptions;
  const decoded = await decodeCsvInput(input);
  const { headers, records, delimiter } = mapRows(decoded.text);
  const detected = detectThreePlReportTypeFromHeaders(headers);
  const hasDate = findHeader(headers, ['Created Date', 'Date', 'record date', 'created date']);
  const hasRider = findHeader(headers, ['Rider Id', 'rider_id', 'rider']);
  const hasDistance = findHeader(headers, ['Total KM', 'total km', 'payable km']);
  const errors: string[] = [];
  if (detected && detected !== 'distance') errors.push('نوع الملف لا يطابق مسافات المناديب. استخدم تبويب المسافات / Riders Distance.');
  if (!hasDate || !hasRider || !hasDistance) errors.push('صيغة CSV غير صالحة. استخدم تبويب المسافات اليومية / Riders Distance.');
  if (!records.length) errors.push('الملف لا يحتوي على صفوف بيانات.');
  const rows = records.map((record) => {
    const recordDate = normalizeDate(recordValue(record, headers, ['Created Date', 'Date', 'record date', 'created date']));
    const riderId = identityValue(record, headers, ['Rider Id', 'rider_id', 'rider']);
    const match = drivers ? matchRiderToDriver(riderId, drivers) : null;
    return {
      riderId,
      driverName: match?.fullName || identityValue(record, headers, ['Rider Name', 'driver name', 'name']),
      recordDate,
      periodType: 'daily' as ThreePlPeriodType,
      periodStart: recordDate,
      periodEnd: recordDate,
      cityName: identityValue(record, headers, ['City Name', 'city']),
      contractName: identityValue(record, headers, ['Contract Name', 'contract']),
      totalKm: parseDecimal(recordValue(record, headers, ['Total KM', 'total km'])),
      payableKm: parseDecimal(recordValue(record, headers, ['Payable KM', 'payable km'])),
      avgKm: parseDecimal(recordValue(record, headers, ['AVG KM', 'avg km', 'average km'])),
      completedDeliveries: parseDecimal(recordValue(record, headers, ['Completed Deliveries', 'completed'])),
      ...(match ? { driverId: match.id } : {}),
    };
  }).filter((row) => row.riderId && row.recordDate);
  if (rows.length !== records.length) errors.push('يوجد صف بدون Rider Id أو تاريخ صالح؛ صحح الملف قبل الحفظ.');
  const uniqueDates = [...new Set(rows.map((row) => row.recordDate).filter(Boolean))].sort();
  const periodStart = uniqueDates[0] || normalizeDate(options?.periodStart) || '';
  const periodEnd = uniqueDates[uniqueDates.length - 1] || normalizeDate(options?.periodEnd) || periodStart;
  let inferredType: ThreePlPeriodType = 'custom';
  if (uniqueDates.length === 1) inferredType = 'daily';
  else if (uniqueDates.length >= 2 && uniqueDates.length <= 7) {
    const startTime = Date.parse(`${periodStart}T00:00:00Z`);
    const endTime = Date.parse(`${periodEnd}T00:00:00Z`);
    const spanDays = Number.isFinite(startTime) && Number.isFinite(endTime)
      ? Math.round((endTime - startTime) / 86_400_000) + 1
      : 0;
    const consecutive = spanDays === uniqueDates.length;
    if (consecutive) inferredType = 'weekly';
  }
  else if (periodStart.slice(0, 7) === periodEnd.slice(0, 7) && uniqueDates.length >= 28 && uniqueDates.length <= 31) inferredType = 'monthly';
  for (const row of rows) {
    row.periodType = (options?.periodType || inferredType) as ThreePlPeriodType;
    row.periodStart = periodStart;
    row.periodEnd = periodEnd;
  }
  return {
    rows, headers, delimiter, encoding: decoded.encoding,
    unmatchedRiderIds: drivers ? getUnmatchedRiderIds(rows.map((row) => row.riderId), drivers) : [],
    errors, reportType: 'distance', periodType: options?.periodType || inferredType,
    periodStart, periodEnd,
  };
}

export async function parseThreePlCsv(
  input: CsvInput,
  reportTypeHint?: ThreePlReportType,
  periodOptions?: ThreePlPeriodOptions,
  drivers?: Driver[],
): Promise<ThreePlParseResult<RiderPerformance3plRow | DeliveryQuality3plRow | RiderDistance3plRow>> {
  const decoded = await decodeCsvInput(input);
  const reportType = reportTypeHint || detectThreePlReportType(decoded.text);
  if (reportType === 'quality') return parseDeliveryQualityCsv(input, periodOptions, drivers);
  if (reportType === 'distance') return parseRiderDistanceCsv(input, periodOptions, drivers);
  if (reportType === 'rider') return parseRiderPerformanceCsv(input, periodOptions, drivers);
  const { headers, delimiter } = mapRows(decoded.text);
  return { rows: [], headers, delimiter, encoding: decoded.encoding, unmatchedRiderIds: [], errors: ['تعذر تحديد نوع تقرير 3PL. اختر التبويب أو حدد القالب الرسمي.'], reportType: undefined };
}

export const THREE_PL_TEMPLATES = {
  rider: `Rider Id,Rider Name,City Name,Contract Name,Vehicle Name,Batch Number,TGA Status,Error Codes,Shifts Count,Working Days,Planned Working Hours,Actual Working Hours,Avg Working Hours Per Day,Attendance Rate,Break Hours,Lost Hours,Acceptance Rate,Contact Rate,No Shows,No Show Rate,Notified Deliveries,Completed Deliveries,Accepted Deliveries,Stacked Deliveries,Declined Deliveries,Cancelled Deliveries,Deduction Deliveries,Not Accepted Deliveries,Manual Undispatched,Chat Response Rate\r\n`,
  quality: `Month,Rider Id,Rider Name,City Name,Contract Name,Vehicle Type,Total Verification Requests,Successful Verification Requests,Verification Success Rate,Gross Orders,Completed Orders,Completed Orders In Time,Failed Orders By Rider,On Time Delivery Score,Fail Rate Score,Final Delivery Quality Score,Segment\r\n`,
  distance: `Date,Rider Id,Rider Name,City Name,Contract Name,Total KM,Payable KM,AVG KM,Completed Deliveries\r\n`,
} as const;

export const THREE_PL_OFFICIAL_TEMPLATES = THREE_PL_TEMPLATES;

export function buildThreePlCsvTemplate(reportType: ThreePlReportType): string {
  return THREE_PL_TEMPLATES[reportType];
}
