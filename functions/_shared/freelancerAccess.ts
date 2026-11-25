import { normalizeIdentityNumber } from '../../src/utils/identityNumber';

const READ_TABLES = new Set([
  'rented_accounts', 'freelancer_rentals', 'supervisor_account_packages', 'freelancer_payments',
  'freelancer_entitlements', 'freelancer_entitlement_events', 'drivers', 'cash_settlements',
  'driver_payrolls', 'documents', 'platform_contracts', 'delivery_platforms', 'users', 'notifications',
]);
const WRITE_TABLES = new Set([
  'rented_accounts', 'freelancer_rentals', 'supervisor_account_packages', 'freelancer_payments',
  'drivers', 'audit_logs',
]);
const DRIVER_CREATE_FIELDS = new Set([
  'id', 'fullName', 'iqamaNumber', 'phone', 'employmentType', 'status', 'rentedAccountId',
  'rentedAccountCode', 'nationality', 'startDate', 'iqamaExpiryDate', 'licenseNumber',
  'licenseType', 'licenseExpiryDate', 'createdAt', 'updatedAt',
]);
const DRIVER_UPDATE_FIELDS = new Set(['employmentType', 'rentedAccountId', 'rentedAccountCode', 'phone', 'updatedAt']);

export function freelancerPathAllowed(method: string, subPath: string, table: string | null): boolean {
  const segments = subPath.split('/');
  if (method === 'GET') return segments.length <= 2 && !!table && READ_TABLES.has(table);
  if (method === 'POST' && subPath === 'documents/upsert') return true;
  if (method === 'POST' && subPath === 'freelancer_rent_collections') return true;
  if (method === 'POST' && segments[0] === 'freelancer_entitlements') {
    return segments.length === 1 ||
      (segments.length === 3 && ['approve', 'reopen', 'cancel', 'pay'].includes(segments[2]));
  }
  if (method === 'POST') return segments.length === 1 && !!table && WRITE_TABLES.has(table);
  if (method === 'PUT') {
    return segments.length === 2 && !!table &&
      (['rented_accounts', 'freelancer_rentals', 'supervisor_account_packages', 'drivers', 'notifications',
        'freelancer_entitlements'].includes(table));
  }
  return false;
}

async function tableColumns(db: D1Database, table: string): Promise<Set<string>> {
  const result = await db.prepare(`PRAGMA table_info("${table}")`).all<{ name: string }>();
  return new Set((result.results || []).map((column) => column.name));
}

const PROJECTED_COLUMNS: Record<string, string[]> = {
  users: ['id', 'fullName', 'phone', 'role', 'status', 'jobTitle'],
  drivers: ['id', 'fullName', 'iqamaNumber', 'phone', 'employmentType', 'status', 'primaryPlatform',
    'platformId', 'rentedAccountId', 'rentedAccountCode'],
  cash_settlements: ['id', 'driverId', 'date', 'status', 'difference'],
  driver_payrolls: ['id', 'driverId', 'month', 'netSalary'],
  platform_contracts: ['id', 'platformId', 'platformName', 'name', 'contractNumber', 'status'],
  delivery_platforms: ['id', 'name', 'status'],
};

export async function readFreelancerScoped(
  db: D1Database, table: string, recordId: string | undefined, userId: string
): Promise<{ found: boolean; data: unknown }> {
  const available = await tableColumns(db, table);
  if (!available.has('id')) throw new Error(`تعذر عرض ${table}: الجدول غير مهيأ`);
  const requested = PROJECTED_COLUMNS[table];
  const selected = requested
    ? requested.filter((name) => available.has(name)).map((name) => `"${name}"`).join(', ')
    : '*';
  const rentalColumns = await tableColumns(db, 'freelancer_rentals');
  const driverColumns = await tableColumns(db, 'drivers');
  const freelancerIds: string[] = [];
  if (rentalColumns.has('driverId')) {
    freelancerIds.push("SELECT driverId FROM freelancer_rentals WHERE COALESCE(driverId, '') <> ''");
  }
  if (driverColumns.has('employmentType')) {
    freelancerIds.push("SELECT id FROM drivers WHERE employmentType IN ('freelancer_rented', 'supervisor_subrent')");
  }
  const freelancerQuery = freelancerIds.length ? freelancerIds.join(' UNION ') : "SELECT '' WHERE 0";
  let where = '1 = 1';
  const bindings: string[] = [];
  if (table === 'users') {
    where = "role IN ('supervisor', 'operations_manager')";
  } else if (table === 'drivers') {
    where = `id IN (${freelancerQuery})`;
  } else if (table === 'cash_settlements' || table === 'driver_payrolls') {
    where = `driverId IN (${freelancerQuery})`;
  } else if (table === 'documents') {
    where = `ownerType = 'driver' AND ownerId IN (${freelancerQuery})`;
  } else if (table === 'notifications') {
    where = '(recipientId = ? OR targetRole = ?)';
    bindings.push(userId, 'freelancer_manager');
  }
  if (recordId) {
    where = `(${where}) AND id = ?`;
    bindings.push(recordId);
    const item = await db.prepare(`SELECT ${selected} FROM "${table}" WHERE ${where}`)
      .bind(...bindings).first();
    return { found: !!item, data: item };
  }
  const result = await db.prepare(`SELECT ${selected} FROM "${table}" WHERE ${where}`)
    .bind(...bindings).all();
  return { found: true, data: result.results || [] };
}

export function validFreelancerDriverCreate(body: Record<string, unknown>): boolean {
  return Object.keys(body).every((key) => DRIVER_CREATE_FIELDS.has(key)) &&
    body.employmentType === 'freelancer_rented' &&
    typeof body.fullName === 'string' && !!body.fullName.trim() &&
    typeof body.iqamaNumber === 'string' && !!normalizeIdentityNumber(body.iqamaNumber);
}

export async function validFreelancerDriverUpdate(
  db: D1Database, id: string, body: Record<string, unknown>
): Promise<boolean> {
  if (!Object.keys(body).every((key) => DRIVER_UPDATE_FIELDS.has(key)) ||
      (body.employmentType !== undefined && body.employmentType !== 'freelancer_rented')) return false;
  const current = await db.prepare('SELECT employmentType FROM drivers WHERE id = ?')
    .bind(id).first<{ employmentType?: string }>();
  return current?.employmentType === 'freelancer_rented' || current?.employmentType === 'supervisor_subrent';
}

export function normalizedIdentityExpression(column: string): string {
  let expression = `trim(${column})`;
  for (const [digits, start] of [['٠١٢٣٤٥٦٧٨٩', 0], ['۰۱۲۳۴۵۶۷۸۹', 0]] as const) {
    for (let index = 0; index < digits.length; index++) {
      expression = `replace(${expression}, '${digits[index]}', '${start + index}')`;
    }
  }
  return expression;
}

export async function canReadFreelancerAsset(db: D1Database, key: string): Promise<boolean> {
  if (key.startsWith('freelancer-documents/')) return true;
  const documentColumns = await tableColumns(db, 'documents');
  const rentalColumns = await tableColumns(db, 'freelancer_rentals');
  const driverColumns = await tableColumns(db, 'drivers');
  if (!['fileUrl', 'ownerType', 'ownerId'].every((name) => documentColumns.has(name))) return false;
  const freelancerIds: string[] = [];
  if (rentalColumns.has('driverId')) freelancerIds.push('SELECT driverId FROM freelancer_rentals');
  if (driverColumns.has('employmentType')) {
    freelancerIds.push("SELECT id FROM drivers WHERE employmentType IN ('freelancer_rented', 'supervisor_subrent')");
  }
  if (!freelancerIds.length) return false;
  const item = await db.prepare(`SELECT id FROM documents WHERE ownerType = 'driver'
    AND ownerId IN (${freelancerIds.join(' UNION ')}) AND fileUrl IN (?, ?, ?) LIMIT 1`)
    .bind(`/api/upload?key=${encodeURIComponent(key)}`, `/api/files/${key}`, `/api/files/${encodeURIComponent(key)}`)
    .first();
  return !!item;
}

export async function validateFreelancerDocuments(
  db: D1Database, documents: unknown[], userId: string
): Promise<boolean> {
  for (const value of documents) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const document = value as Record<string, unknown>;
    if (typeof document.id !== 'string' || typeof document.entityId !== 'string' ||
        typeof document.ownerId !== 'string' || document.entityType !== 'freelancer_rental' ||
        document.ownerType !== 'driver' || document.uploadedById !== userId ||
        typeof document.fileUrl !== 'string') return false;
    let fileKey: string | null = null;
    try {
      const url = new URL(document.fileUrl, 'https://fleetops.invalid');
      if (url.origin === 'https://fleetops.invalid' && url.pathname === '/api/upload') {
        fileKey = url.searchParams.get('key');
      }
    } catch {
      return false;
    }
    if (!fileKey?.startsWith('freelancer-documents/')) return false;
    const rental = await db.prepare('SELECT driverId FROM freelancer_rentals WHERE id = ?')
      .bind(document.entityId).first<{ driverId?: string }>();
    if (!rental || rental.driverId !== document.ownerId) return false;
    const existing = await db.prepare('SELECT ownerType, ownerId, entityType, entityId FROM documents WHERE id = ?')
      .bind(document.id).first<Record<string, unknown>>();
    if (existing && (existing.ownerType !== 'driver' || existing.ownerId !== document.ownerId ||
        existing.entityType !== 'freelancer_rental' || existing.entityId !== document.entityId)) return false;
  }
  return true;
}
