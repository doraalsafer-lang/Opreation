import type {
  DriverPerformanceInput, PerformanceContract, PerformanceDriver, PerformancePlatform,
} from '../types/driverPerformance';
import { parsePerformanceInput } from './driverPerformance';
import { normalizeIdentityNumber } from './identityNumber';
import { driverPerformanceAssignment } from './performancePlatforms';

export const MAX_PERFORMANCE_IMPORT_ROWS = 1000;

const COLUMNS = [
  { key: 'driver', ar: 'معرف المندوب أو الهوية', en: 'driver_id_or_iqama' },
  { key: 'name', ar: 'اسم المندوب', en: 'driver_name' },
  { key: 'start', ar: 'من تاريخ', en: 'period_start' },
  { key: 'end', ar: 'إلى تاريخ', en: 'period_end' },
  { key: 'hours', ar: 'ساعات العمل', en: 'working_hours' },
  { key: 'orders', ar: 'عدد الطلبات', en: 'orders_count' },
  { key: 'delay', ar: 'التأخير بالدقائق', en: 'delay_minutes' },
  { key: 'distance', ar: 'المسافة كم', en: 'distance_km' },
  { key: 'violations', ar: 'عدد المخالفات', en: 'violations_count' },
  { key: 'notes', ar: 'ملاحظات', en: 'notes' },
  { key: 'instructions', ar: 'تعليمات تحسين الأداء', en: 'improvement_instructions' },
  { key: 'deliveryRate', ar: 'نسبة التوصيل', en: 'delivery_rate' },
  { key: 'acceptanceRate', ar: 'نسبة استلام الطلب', en: 'order_acceptance_rate' },
  { key: 'platform', ar: 'معرف أو اسم المنصة', en: 'platform_id_or_name' },
  { key: 'contract', ar: 'معرف أو رقم العقد', en: 'contract_id_or_number' },
  { key: 'recordedDays', ar: 'الأيام المسجلة (يحسبها النظام)', en: 'recorded_days_auto' },
  { key: 'ordersPerHour', ar: 'الطلبات لكل ساعة (يحسبها النظام)', en: 'orders_per_hour_auto' },
  { key: 'kmPerOrder', ar: 'كم لكل طلب (يحسبها النظام)', en: 'km_per_order_auto' },
  { key: 'score', ar: 'التقييم % (يحسبه النظام)', en: 'score_percent_auto' },
  { key: 'priority', ar: 'أولوية الإسناد (يحسبها النظام)', en: 'assignment_priority_auto' },
] as const;

type ColumnKey = typeof COLUMNS[number]['key'];
const CALCULATED_KEYS: readonly ColumnKey[] = ['recordedDays', 'ordersPerHour', 'kmPerOrder', 'score', 'priority'];

export interface PerformanceCsvIssue {
  line: number;
  message: string;
}

export interface PerformanceCsvResult {
  inputs: DriverPerformanceInput[];
  lineNumbers: number[];
  issues: PerformanceCsvIssue[];
  skippedBlankRows: number;
}

function csvCell(value: string): string {
  const safe = /^(?:[ \t\r\n]*[=+\-@]|[\t\r\n])/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildPerformanceCsvTemplate(
  drivers: PerformanceDriver[],
  language: 'ar' | 'en',
  platforms: PerformancePlatform[] = [],
  contracts: PerformanceContract[] = [],
): string {
  const header = COLUMNS.map((column) => csvCell(column[language])).join(',');
  const rows = drivers.map((driver) => {
    const assignment = driverPerformanceAssignment(driver, platforms, contracts);
    return COLUMNS.map((column) => {
      switch (column.key) {
        case 'driver': return driver.id;
        case 'name': return driver.fullName;
        case 'platform': return assignment.platformId || '';
        case 'contract': return assignment.contractId || '';
        default: return '';
      }
    }).map(csvCell).join(',');
  });
  return '\uFEFF' + [header, ...rows].join('\r\n') + '\r\n';
}

function detectDelimiter(text: string): ',' | ';' {
  let quoted = false;
  let commas = 0;
  let semicolons = 0;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (character === '"') {
      if (quoted && text[index + 1] === '"') index++;
      else quoted = !quoted;
    } else if (!quoted && (character === '\n' || character === '\r')) {
      break;
    } else if (!quoted && character === ',') commas++;
    else if (!quoted && character === ';') semicolons++;
  }
  return semicolons > commas ? ';' : ',';
}

function parseCsvRows(text: string, delimiter: ',' | ';'): Array<{ line: number; cells: string[] }> {
  const rows: Array<{ line: number; cells: string[] }> = [];
  let cells: string[] = [];
  let field = '';
  let line = 1;
  let rowLine = 1;
  let quoted = false;
  let closedQuote = false;
  let fieldStarted = false;
  const pushField = () => {
    cells.push(field);
    field = '';
    fieldStarted = false;
    closedQuote = false;
  };
  const pushRow = () => {
    pushField();
    rows.push({ line: rowLine, cells });
    cells = [];
    rowLine = line + 1;
  };
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index++;
        } else {
          quoted = false;
          closedQuote = true;
        }
      } else {
        field += character;
        if (character === '\n') line++;
        else if (character === '\r' && text[index + 1] !== '\n') line++;
      }
      continue;
    }
    if (character === delimiter) {
      pushField();
    } else if (character === '\n' || character === '\r') {
      pushRow();
      if (character === '\r' && text[index + 1] === '\n') index++;
      line++;
    } else if (character === '"' && !fieldStarted && !closedQuote) {
      quoted = true;
      fieldStarted = true;
    } else {
      if (closedQuote && !/\s/.test(character)) throw new Error(`صيغة CSV غير صالحة قرب السطر ${line}`);
      if (character === '"' && fieldStarted) throw new Error(`علامة اقتباس غير صالحة قرب السطر ${line}`);
      if (!closedQuote) {
        field += character;
        fieldStarted = true;
      }
    }
  }
  if (quoted) throw new Error(`علامة اقتباس غير مغلقة قرب السطر ${rowLine}`);
  if (fieldStarted || closedQuote || cells.length || field) pushRow();
  return rows;
}

function parseNumber(raw: string, delimiter: ',' | ';'): number | null {
  let normalized = normalizeIdentityNumber(raw).replace(/٫/g, '.');
  if (delimiter === ';') normalized = normalized.replace(',', '.');
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(normalized)) return null;
  const number = Number(normalized);
  return Number.isFinite(number) ? number : null;
}

export function parsePerformanceCsv(
  text: string,
  drivers: PerformanceDriver[],
  platforms: PerformancePlatform[] = [],
  contracts: PerformanceContract[] = [],
  language: 'ar' | 'en' = 'ar',
): PerformanceCsvResult {
  const result: PerformanceCsvResult = { inputs: [], lineNumbers: [], issues: [], skippedBlankRows: 0 };
  const clean = text.replace(/^\uFEFF/, '');
  const delimiter = detectDelimiter(clean);
  let rows: Array<{ line: number; cells: string[] }>;
  try {
    rows = parseCsvRows(clean, delimiter).filter((row) => row.cells.some((cell) => cell.trim()));
  } catch (error) {
    result.issues.push({ line: 0, message: error instanceof Error ? error.message : 'تعذر قراءة ملف CSV' });
    return result;
  }
  if (!rows.length) {
    result.issues.push({ line: 0, message: 'الملف فارغ' });
    return result;
  }

  const headers = rows[0].cells.map((header) => header.trim().toLowerCase());
  const indexes = new Map<ColumnKey, number>();
  for (const column of COLUMNS) {
    const matches = headers.flatMap((header, index) =>
      header === column.ar.toLowerCase() || header === column.en.toLowerCase() ? [index] : []
    );
    if (matches.length > 1) result.issues.push({ line: rows[0].line, message: `العمود ${column.ar} مكرر` });
    if (matches.length) indexes.set(column.key, matches[0]);
    else if (!['name', 'notes', 'instructions', 'deliveryRate', 'acceptanceRate', 'platform', 'contract'].includes(column.key) &&
      !CALCULATED_KEYS.includes(column.key)) {
      result.issues.push({ line: rows[0].line, message: `العمود ${column.ar} مفقود؛ استخدم القالب المعتمد` });
    }
  }
  const knownIndexes = new Set(indexes.values());
  const unknownHeaders = headers.filter((header, index) => header && !knownIndexes.has(index));
  if (unknownHeaders.length) {
    result.issues.push({ line: rows[0].line, message: 'يحتوي الملف على أعمدة غير معروفة؛ استخدم القالب المعتمد' });
  }
  if (result.issues.length) return result;

  const ids = new Map(drivers.map((driver) => [driver.id, driver]));
  const identities = new Map<string, PerformanceDriver[]>();
  for (const driver of drivers) {
    if (!driver.iqamaNumber) continue;
    const identity = normalizeIdentityNumber(driver.iqamaNumber);
    const group = identities.get(identity) || [];
    group.push(driver);
    identities.set(identity, group);
  }
  const get = (cells: string[], key: ColumnKey) => {
    const index = indexes.get(key);
    return index === undefined ? '' : (cells[index] || '').trim();
  };
  const unescapeCsvIdentifier = (value: string) => /^'[=+\-@\t\r]/.test(value) ? value.slice(1) : value;
  const sameText = (first: string, second: string) => first.trim().toLocaleLowerCase() === second.trim().toLocaleLowerCase();
  for (const row of rows.slice(1)) {
    const rawId = get(row.cells, 'driver');
    const otherValues = (['start', 'end', 'hours', 'orders', 'delay', 'distance', 'violations',
      'notes', 'instructions', 'deliveryRate', 'acceptanceRate'] as const)
      .map((key) => get(row.cells, key));
    if (row.cells.some((cell, index) => !knownIndexes.has(index) && cell.trim())) {
      result.issues.push({ line: row.line, message: 'يحتوي الصف على أعمدة إضافية غير معروفة' });
      continue;
    }
    if (CALCULATED_KEYS.some((key) => get(row.cells, key))) {
      result.issues.push({ line: row.line, message: language === 'ar'
        ? 'اترك أعمدة النتائج المحسوبة فارغة؛ يحسب النظام الأيام والإنتاجية والتقييم والأولوية بعد الحفظ'
        : 'Leave calculated-result columns blank; the system calculates days, productivity, score and priority after saving.' });
      continue;
    }
    if (otherValues.every((value) => !value)) {
      result.skippedBlankRows++;
      continue;
    }
    const id = rawId.startsWith("'") ? rawId.slice(1) : rawId;
    const matches = ids.has(id) ? [ids.get(id)!] : (identities.get(normalizeIdentityNumber(id)) || []);
    if (matches.length !== 1) {
      result.issues.push({
        line: row.line,
        message: matches.length ? 'رقم الهوية مرتبط بأكثر من مندوب؛ استخدم معرف المندوب' : 'المندوب غير موجود؛ استخدم المعرف أو الهوية من النظام',
      });
      continue;
    }
    const numericKeys = ['hours', 'orders', 'delay', 'distance', 'violations'] as const;
    const numbers = numericKeys.map((key) => parseNumber(get(row.cells, key), delimiter));
    if (numbers.some((number) => number === null)) {
      result.issues.push({ line: row.line, message: 'أدخل جميع المؤشرات بأرقام صريحة؛ اكتب 0 عندما تكون القيمة صفراً' });
      continue;
    }
    const rateKeys = ['deliveryRate', 'acceptanceRate'] as const;
    const rates = rateKeys.map((key) => {
      const raw = get(row.cells, key);
      return raw ? parseNumber(raw.replace(/\s*[%٪]$/, ''), delimiter) : null;
    });
    if (rateKeys.some((key, index) => get(row.cells, key) && rates[index] === null)) {
      result.issues.push({ line: row.line, message: 'أدخل النسب بأرقام من 0 إلى 100 أو اتركها فارغة' });
      continue;
    }
    const platformValue = unescapeCsvIdentifier(get(row.cells, 'platform'));
    const contractValue = unescapeCsvIdentifier(get(row.cells, 'contract'));
    let platform: PerformancePlatform | undefined;
    if (platformValue) {
      const byId = platforms.filter((item) => item.id === platformValue);
      const matches = byId.length ? byId : platforms.filter((item) => sameText(item.name, platformValue));
      if (matches.length !== 1) {
        result.issues.push({ line: row.line, message: matches.length
          ? 'اسم المنصة مكرر؛ استخدم معرف المنصة'
          : 'المنصة غير موجودة؛ استخدم معرفاً أو اسماً مسجلاً' });
        continue;
      }
      platform = matches[0];
    }
    let contract: PerformanceContract | undefined;
    if (contractValue) {
      const byId = contracts.filter((item) => item.id === contractValue);
      const candidates = byId.length ? byId : contracts.filter((item) =>
        typeof item.contractNumber === 'string' && sameText(item.contractNumber, contractValue));
      const matches = platform ? candidates.filter((item) => item.platformId === platform?.id) : candidates;
      if (matches.length !== 1) {
        result.issues.push({ line: row.line, message: matches.length
          ? 'رقم العقد مكرر؛ استخدم معرف العقد'
          : 'العقد غير موجود أو لا يتبع المنصة المحددة' });
        continue;
      }
      contract = matches[0];
      platform = platform || platforms.find((item) => item.id === contract?.platformId);
      if (!platform || contract.platformId !== platform.id) {
        result.issues.push({ line: row.line, message: 'العقد غير مرتبط بمنصة مسجلة؛ راجع عقد المنصة' });
        continue;
      }
    }
    const parsed = parsePerformanceInput({
      driverId: matches[0].id,
      platformId: platform?.id || null,
      contractId: contract?.id || null,
      periodStart: normalizeIdentityNumber(get(row.cells, 'start')),
      periodEnd: normalizeIdentityNumber(get(row.cells, 'end')),
      workingHours: numbers[0],
      orders: numbers[1],
      delayMinutes: numbers[2],
      distanceKm: numbers[3],
      violations: numbers[4],
      notes: get(row.cells, 'notes'),
      improvementInstructions: get(row.cells, 'instructions'),
      deliveryRate: rates[0],
      acceptanceRate: rates[1],
    });
    if (!parsed.ok) {
      result.issues.push({ line: row.line, message: parsed.error });
      continue;
    }
    result.inputs.push(parsed.value);
    result.lineNumbers.push(row.line);
  }
  if (result.inputs.length > MAX_PERFORMANCE_IMPORT_ROWS) {
    result.issues.push({ line: 0, message: `الحد الأقصى للملف الواحد ${MAX_PERFORMANCE_IMPORT_ROWS} سجل` });
  }
  if (!result.inputs.length && !result.issues.length) {
    result.issues.push({ line: 0, message: 'لم تُدخل أي بيانات أداء في الملف' });
  }
  return result;
}
