import type { AuthenticatedUser } from './auth';
import {
  calculateFreelancerEntitlement,
  rentalRentBalance,
  toHalalas,
  type RentalRentBalance,
} from '../../src/utils/freelancerAccounting';

export class FreelancerAccountingError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
  }
}

interface RentalRow extends Record<string, unknown> {
  id: string;
  rentalNumber?: string;
  driverId?: string;
  driverName?: string;
  driverIqama?: string;
  driverPhone?: string;
  accountCode?: string;
  platformName?: string;
  totalBilled: number;
  totalPaid: number;
  balanceDue: number;
  securityDeposit?: number | null;
}

interface EntitlementRow extends Record<string, unknown> {
  id: string;
  entitlementNumber: string;
  rentalId: string;
  rentalNumber: string;
  driverId: string;
  driverName: string;
  driverIqama: string;
  month: string;
  grossHalalas: number;
  rentBalanceHalalas: number;
  rentDeductionHalalas: number;
  netHalalas: number;
  rentalBilledHalalas: number;
  rentalPaidHalalas: number;
  rentalBalanceHalalas: number;
  rentalDepositHalalas: number;
  status: string;
  revision: number;
  paymentDate?: string | null;
  paymentMethod?: string | null;
  paymentReference?: string | null;
  paymentOperationId?: string | null;
}

const PREPARER_ROLES = new Set(['general_manager', 'operations_manager', 'supervisor', 'freelancer_manager']);
const FINANCE_ROLES = new Set(['general_manager', 'operations_manager']);
const MONEY_ERROR = 'رصيد عقد الفريلانسر غير متطابق أو يتضمن دفعة زائدة؛ يلزم مراجعته مالياً قبل المتابعة';
const STALE_ERROR = 'تغير رصيد عقد الإيجار أو حالة المستحق؛ حدّث البيانات وراجع الاستقطاع قبل المتابعة';

async function columns(db: D1Database, table: string): Promise<Set<string>> {
  const result = await db.prepare(`PRAGMA table_info("${table}")`).all<{ name: string }>();
  return new Set((result.results || []).map((column) => column.name));
}

async function addMissingColumns(db: D1Database, table: string, required: Record<string, string>): Promise<void> {
  const existing = await columns(db, table);
  for (const [name, type] of Object.entries(required)) {
    if (existing.has(name)) continue;
    try {
      await db.prepare(`ALTER TABLE "${table}" ADD COLUMN "${name}" ${type}`).run();
    } catch (error) {
      if (!(await columns(db, table)).has(name)) throw error;
    }
  }
}

export async function ensureFreelancerAccountingSchema(db: D1Database): Promise<void> {
  await db.prepare(`CREATE TABLE IF NOT EXISTS freelancer_rentals (
    id TEXT PRIMARY KEY, rentalNumber TEXT, accountId TEXT, accountCode TEXT, platformName TEXT,
    driverId TEXT, driverName TEXT, driverIqama TEXT, driverPhone TEXT, rentalType TEXT,
    supervisorId TEXT, supervisorName TEXT, startDate TEXT, endDate TEXT, billingCycle TEXT,
    rentAmount REAL, securityDeposit REAL DEFAULT 0, depositStatus TEXT, totalBilled REAL,
    totalPaid REAL, paidAmount REAL, balanceDue REAL, paymentStatus TEXT, paymentMethod TEXT,
    paymentReference TEXT, lastPaymentDate TEXT, nextPaymentDueDate TEXT, status TEXT,
    assignedById TEXT, assignedByName TEXT, assignedByRole TEXT, fraudVerificationCode TEXT,
    notes TEXT, contractDocUrl TEXT, createdAt TEXT, updatedAt TEXT
  )`).run();
  const rentalColumns = await columns(db, 'freelancer_rentals');
  const requiredRentalColumns = ['id', 'driverId', 'totalBilled', 'totalPaid', 'balanceDue'];
  const missingRentalColumns = requiredRentalColumns.filter((column) => !rentalColumns.has(column));
  if (missingRentalColumns.length) {
    throw new FreelancerAccountingError(
      `تعذر تهيئة مستحقات الفريلانسر: جدول العقود غير مهيأ أو تنقصه الأعمدة ${missingRentalColumns.join(', ')}`,
      503
    );
  }
  await addMissingColumns(db, 'freelancer_rentals', {
    securityDeposit: 'REAL DEFAULT 0',
    paidAmount: 'REAL',
    paymentStatus: 'TEXT',
    lastPaymentDate: 'TEXT',
    updatedAt: 'TEXT',
  });

  await db.prepare(`CREATE TABLE IF NOT EXISTS freelancer_payments (
    id TEXT PRIMARY KEY, paymentNumber TEXT, rentalId TEXT, rentalNumber TEXT,
    packageId TEXT, packageNumber TEXT, payerType TEXT, payerId TEXT, payerName TEXT,
    payerPhone TEXT, payerIqama TEXT, amount REAL, paymentDate TEXT, periodCoveredFrom TEXT,
    periodCoveredTo TEXT, paymentMethod TEXT, bankName TEXT, referenceNumber TEXT,
    receiptDocUrl TEXT, receivedById TEXT, receivedByName TEXT, receivedByRole TEXT,
    fraudVerificationCode TEXT, notes TEXT, entitlementId TEXT, accountingSource TEXT,
    createdAt TEXT, updatedAt TEXT
  )`).run();
  const paymentColumns = await columns(db, 'freelancer_payments');
  if (!paymentColumns.has('id')) {
    throw new FreelancerAccountingError('تعذر تهيئة سجل تحصيلات الفريلانسر: معرف السند غير موجود', 503);
  }
  await addMissingColumns(db, 'freelancer_payments', {
    paymentNumber: 'TEXT', rentalId: 'TEXT', rentalNumber: 'TEXT', packageId: 'TEXT', packageNumber: 'TEXT', payerType: 'TEXT',
    payerId: 'TEXT', payerName: 'TEXT', payerPhone: 'TEXT', payerIqama: 'TEXT',
    amount: 'REAL', paymentDate: 'TEXT', paymentMethod: 'TEXT', referenceNumber: 'TEXT',
    periodCoveredFrom: 'TEXT', periodCoveredTo: 'TEXT', bankName: 'TEXT', receiptDocUrl: 'TEXT',
    receivedById: 'TEXT', receivedByName: 'TEXT', receivedByRole: 'TEXT', fraudVerificationCode: 'TEXT', notes: 'TEXT',
    entitlementId: 'TEXT', accountingSource: 'TEXT', createdAt: 'TEXT', updatedAt: 'TEXT',
  });

  await db.prepare(`CREATE TABLE IF NOT EXISTS freelancer_entitlements (
    id TEXT PRIMARY KEY,
    entitlementNumber TEXT NOT NULL UNIQUE,
    month TEXT NOT NULL,
    rentalId TEXT NOT NULL,
    rentalNumber TEXT NOT NULL,
    driverId TEXT NOT NULL,
    driverName TEXT NOT NULL,
    driverIqama TEXT NOT NULL,
    platformName TEXT NOT NULL,
    accountCode TEXT NOT NULL,
    grossHalalas INTEGER NOT NULL CHECK(grossHalalas > 0),
    rentBalanceHalalas INTEGER NOT NULL CHECK(rentBalanceHalalas >= 0),
    rentDeductionHalalas INTEGER NOT NULL CHECK(rentDeductionHalalas >= 0),
    netHalalas INTEGER NOT NULL CHECK(netHalalas >= 0),
    rentalBilledHalalas INTEGER NOT NULL,
    rentalPaidHalalas INTEGER NOT NULL,
    rentalBalanceHalalas INTEGER NOT NULL,
    rentalDepositHalalas INTEGER NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('draft', 'approved', 'paid', 'cancelled')),
    notes TEXT NOT NULL DEFAULT '',
    preparedById TEXT NOT NULL,
    preparedByName TEXT NOT NULL,
    preparedByRole TEXT NOT NULL,
    approvedById TEXT,
    approvedByName TEXT,
    approvedByRole TEXT,
    approvedAt TEXT,
    paidById TEXT,
    paidByName TEXT,
    paidByRole TEXT,
    paidAt TEXT,
    paymentDate TEXT,
    paymentMethod TEXT,
    paymentReference TEXT,
    paymentOperationId TEXT UNIQUE,
    revision INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL,
    CHECK(grossHalalas = rentDeductionHalalas + netHalalas)
  )`).run();
  await addMissingColumns(db, 'freelancer_entitlements', { revision: 'INTEGER NOT NULL DEFAULT 0' });
  await db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS freelancer_entitlement_active_month
    ON freelancer_entitlements(rentalId, month) WHERE status <> 'cancelled'`).run();
  await db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS freelancer_payment_entitlement
    ON freelancer_payments(entitlementId) WHERE entitlementId IS NOT NULL AND entitlementId <> ''`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS freelancer_entitlement_events (
    id TEXT PRIMARY KEY, entitlementId TEXT NOT NULL, action TEXT NOT NULL,
    actorId TEXT NOT NULL, actorName TEXT NOT NULL, actorRole TEXT NOT NULL,
    details TEXT NOT NULL, timestamp TEXT NOT NULL
  )`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY, userId TEXT, userName TEXT, userRole TEXT, action TEXT,
    entityType TEXT, recordId TEXT, details TEXT, timestamp TEXT, createdAt TEXT, updatedAt TEXT
  )`).run();
  const auditColumns = await columns(db, 'audit_logs');
  if (['id', 'userId', 'userName', 'userRole', 'action', 'entityType', 'recordId', 'details', 'timestamp']
    .some((column) => !auditColumns.has(column))) {
    throw new FreelancerAccountingError('تعذر تهيئة سجل التدقيق المالي؛ يلزم مراجعة قاعدة البيانات', 503);
  }
}

function assertRole(user: AuthenticatedUser, allowed: Set<string>): void {
  if (!allowed.has(user.role)) {
    throw new FreelancerAccountingError('ليست لديك صلاحية تنفيذ هذا الإجراء المالي', 403);
  }
}

function userName(user: AuthenticatedUser): string {
  return typeof user.fullName === 'string' && user.fullName.trim() ? user.fullName : user.id;
}

function text(value: unknown, maxLength: number): string | null {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.length > maxLength) return null;
  return value.trim();
}

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value &&
    value <= new Date().toISOString().slice(0, 10);
}

async function readRental(db: D1Database, id: string): Promise<{ rental: RentalRow; balance: RentalRentBalance }> {
  const rental = await db.prepare('SELECT * FROM freelancer_rentals WHERE id = ?')
    .bind(id).first<RentalRow>();
  if (!rental) throw new FreelancerAccountingError('عقد الفريلانسر غير موجود', 404);
  if (typeof rental.driverId !== 'string' || !rental.driverId.trim()) {
    throw new FreelancerAccountingError('العقد غير مرتبط بسجل فريلانسر؛ راجع العقد أولاً', 409);
  }
  const balance = rentalRentBalance(rental);
  if (!balance) throw new FreelancerAccountingError(MONEY_ERROR, 409);
  return { rental, balance };
}

async function readEntitlement(db: D1Database, id: string): Promise<EntitlementRow> {
  const row = await db.prepare('SELECT * FROM freelancer_entitlements WHERE id = ?')
    .bind(id).first<EntitlementRow>();
  if (!row) throw new FreelancerAccountingError('سجل مستحقات الفريلانسر غير موجود', 404);
  return row;
}

function assertSnapshot(row: EntitlementRow, balance: RentalRentBalance): void {
  const calculation = calculateFreelancerEntitlement(row.grossHalalas, balance.rentDueHalalas);
  if (row.rentalBilledHalalas !== balance.billedHalalas ||
      row.rentalPaidHalalas !== balance.paidHalalas ||
      row.rentalBalanceHalalas !== balance.balanceHalalas ||
      row.rentalDepositHalalas !== balance.depositHalalas ||
      row.rentBalanceHalalas !== balance.rentDueHalalas ||
      row.rentDeductionHalalas !== calculation.rentDeductionHalalas ||
      row.netHalalas !== calculation.netHalalas) {
    throw new FreelancerAccountingError(STALE_ERROR, 409);
  }
}

function expectedRevision(body: Record<string, unknown>, row: EntitlementRow): number {
  if (!Number.isSafeInteger(body.expectedRevision) || Number(body.expectedRevision) < 0 ||
      Number(body.expectedRevision) !== Number(row.revision)) {
    throw new FreelancerAccountingError(STALE_ERROR, 409);
  }
  return Number(body.expectedRevision);
}

const rentalSnapshotWhere = `EXISTS (
  SELECT 1 FROM freelancer_rentals r WHERE r.id = ?
  AND r.driverId = ? AND r.totalBilled = ? AND r.totalPaid = ? AND r.balanceDue = ?
  AND COALESCE(r.securityDeposit, 0) = ?
)`;

function snapshotBindings(rental: RentalRow, balance: RentalRentBalance): (string | number)[] {
  return [rental.id, String(rental.driverId), balance.billedHalalas / 100, balance.paidHalalas / 100,
    balance.balanceHalalas / 100, balance.depositHalalas / 100];
}

function eventStatement(
  db: D1Database,
  eventId: string,
  entitlementId: string,
  action: string,
  user: AuthenticatedUser,
  details: string,
  timestamp: string,
  condition: string,
  conditionBindings: string[]
): D1PreparedStatement {
  return db.prepare(`INSERT INTO freelancer_entitlement_events
    (id, entitlementId, action, actorId, actorName, actorRole, details, timestamp)
    SELECT ?, ?, CASE WHEN changes() = 1 THEN ? ELSE NULL END, ?, ?, ?, ?, ?
    WHERE ${condition}`)
    .bind(eventId, entitlementId, action, user.id, userName(user), user.role, details, timestamp, ...conditionBindings);
}

function auditStatement(
  db: D1Database,
  eventId: string,
  entitlementId: string,
  action: string,
  user: AuthenticatedUser,
  details: string,
  timestamp: string
): D1PreparedStatement {
  return db.prepare(`INSERT INTO audit_logs (id, userId, userName, userRole, action, entityType, recordId, details, timestamp)
    SELECT ?, ?, ?, ?, ?, 'freelancer_entitlements', ?, ?, ?
    WHERE EXISTS (SELECT 1 FROM freelancer_entitlement_events WHERE id = ?)`)
    .bind(`audit-${eventId}`, user.id, userName(user), user.role, action, entitlementId, details, timestamp, eventId);
}

function parseDraft(body: Record<string, unknown>): {
  rentalId: string; month: string; grossHalalas: number; notes: string;
} {
  const rentalId = text(body.rentalId, 128);
  const notes = text(body.notes, 2000);
  const grossHalalas = typeof body.grossAmount === 'number' ? toHalalas(body.grossAmount) : null;
  if (!rentalId || typeof body.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(body.month) ||
      grossHalalas === null || grossHalalas <= 0 || notes === null) {
    throw new FreelancerAccountingError('أدخل عقداً وشهراً ومبلغ أرباح صالحاً بحد أقصى منزلتين عشريتين', 400);
  }
  return { rentalId, month: body.month, grossHalalas, notes };
}

function draftValues(rental: RentalRow, balance: RentalRentBalance, grossHalalas: number) {
  const calculation = calculateFreelancerEntitlement(grossHalalas, balance.rentDueHalalas);
  return [
    rental.id, String(rental.rentalNumber || ''), String(rental.driverId),
    String(rental.driverName || ''), String(rental.driverIqama || ''),
    String(rental.platformName || ''), String(rental.accountCode || ''),
    grossHalalas, balance.rentDueHalalas, calculation.rentDeductionHalalas, calculation.netHalalas,
    balance.billedHalalas, balance.paidHalalas, balance.balanceHalalas, balance.depositHalalas,
  ];
}

export async function createFreelancerEntitlement(
  db: D1Database, user: AuthenticatedUser, body: Record<string, unknown>
): Promise<{ id: string }> {
  assertRole(user, PREPARER_ROLES);
  await ensureFreelancerAccountingSchema(db);
  const draft = parseDraft(body);
  const { rental, balance } = await readRental(db, draft.rentalId);
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const eventId = crypto.randomUUID();
  const number = `FRE-${draft.month.replace('-', '')}-${id.slice(0, 8).toUpperCase()}`;
  const details = `إعداد مستحق الفريلانسر ${number} لشهر ${draft.month}`;
  const results = await db.batch([
    db.prepare(`INSERT INTO freelancer_entitlements
      (id, entitlementNumber, month, rentalId, rentalNumber, driverId, driverName, driverIqama,
       platformName, accountCode, grossHalalas, rentBalanceHalalas, rentDeductionHalalas, netHalalas,
       rentalBilledHalalas, rentalPaidHalalas, rentalBalanceHalalas, rentalDepositHalalas,
       status, notes, preparedById, preparedByName, preparedByRole, createdAt, updatedAt)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?
      WHERE ${rentalSnapshotWhere}`)
      .bind(id, number, draft.month, ...draftValues(rental, balance, draft.grossHalalas),
        draft.notes, user.id, userName(user), user.role, now, now, ...snapshotBindings(rental, balance)),
    eventStatement(db, eventId, id, 'CREATE_FREELANCER_ENTITLEMENT', user, details, now,
      'EXISTS (SELECT 1 FROM freelancer_entitlements WHERE id = ?)', [id]),
    auditStatement(db, eventId, id, 'CREATE_FREELANCER_ENTITLEMENT', user, details, now),
  ]);
  if (!results[0].meta?.changes) throw new FreelancerAccountingError(STALE_ERROR, 409);
  return { id };
}

export async function updateFreelancerEntitlement(
  db: D1Database, user: AuthenticatedUser, id: string, body: Record<string, unknown>
): Promise<void> {
  assertRole(user, PREPARER_ROLES);
  await ensureFreelancerAccountingSchema(db);
  const existing = await readEntitlement(db, id);
  if (existing.status !== 'draft') throw new FreelancerAccountingError('لا يمكن تعديل المستحق بعد اعتماده', 409);
  const revision = expectedRevision(body, existing);
  const draft = parseDraft(body);
  const { rental, balance } = await readRental(db, draft.rentalId);
  const now = new Date().toISOString();
  const eventId = crypto.randomUUID();
  const details = `تعديل مستحق الفريلانسر ${existing.entitlementNumber} لشهر ${draft.month}`;
  const results = await db.batch([
    db.prepare(`UPDATE freelancer_entitlements SET month = ?, rentalId = ?, rentalNumber = ?, driverId = ?,
      driverName = ?, driverIqama = ?, platformName = ?, accountCode = ?, grossHalalas = ?,
      rentBalanceHalalas = ?, rentDeductionHalalas = ?, netHalalas = ?, rentalBilledHalalas = ?,
      rentalPaidHalalas = ?, rentalBalanceHalalas = ?, rentalDepositHalalas = ?, notes = ?, updatedAt = ?, revision = revision + 1
      WHERE id = ? AND status = 'draft' AND revision = ? AND ${rentalSnapshotWhere}`)
      .bind(draft.month, ...draftValues(rental, balance, draft.grossHalalas), draft.notes, now, id, revision,
        ...snapshotBindings(rental, balance)),
    eventStatement(db, eventId, id, 'UPDATE_FREELANCER_ENTITLEMENT', user, details, now,
      "EXISTS (SELECT 1 FROM freelancer_entitlements WHERE id = ? AND status = 'draft')", [id]),
    auditStatement(db, eventId, id, 'UPDATE_FREELANCER_ENTITLEMENT', user, details, now),
  ]);
  if (!results[0].meta?.changes) throw new FreelancerAccountingError(STALE_ERROR, 409);
}

export async function transitionFreelancerEntitlement(
  db: D1Database, user: AuthenticatedUser, id: string, action: 'approve' | 'reopen' | 'cancel',
  body: Record<string, unknown>
): Promise<void> {
  assertRole(user, action === 'cancel' ? PREPARER_ROLES : FINANCE_ROLES);
  await ensureFreelancerAccountingSchema(db);
  const existing = await readEntitlement(db, id);
  const oldStatus = action === 'reopen' ? 'approved' : 'draft';
  const newStatus = action === 'approve' ? 'approved' : action === 'reopen' ? 'draft' : 'cancelled';
  if (existing.status !== oldStatus) throw new FreelancerAccountingError(STALE_ERROR, 409);
  const revision = expectedRevision(body, existing);
  const now = new Date().toISOString();
  const eventId = crypto.randomUUID();
  const auditAction = `${action.toUpperCase()}_FREELANCER_ENTITLEMENT`;
  const details = `${auditAction}: ${existing.entitlementNumber}`;
  let guard = '';
  let guardBindings: (string | number)[] = [];
  if (action === 'approve') {
    const { rental, balance } = await readRental(db, existing.rentalId);
    if (rental.driverId !== existing.driverId) throw new FreelancerAccountingError(STALE_ERROR, 409);
    assertSnapshot(existing, balance);
    guard = ` AND ${rentalSnapshotWhere}`;
    guardBindings = snapshotBindings(rental, balance);
  }
  const results = await db.batch([
    db.prepare(`UPDATE freelancer_entitlements SET status = ?, approvedById = ?, approvedByName = ?,
      approvedByRole = ?, approvedAt = ?, updatedAt = ?, revision = revision + 1 WHERE id = ? AND status = ? AND revision = ?${guard}`)
      .bind(newStatus, action === 'approve' ? user.id : null, action === 'approve' ? userName(user) : null,
        action === 'approve' ? user.role : null, action === 'approve' ? now : null, now, id, oldStatus, revision, ...guardBindings),
    eventStatement(db, eventId, id, auditAction, user, details, now,
      'EXISTS (SELECT 1 FROM freelancer_entitlements WHERE id = ? AND status = ?)', [id, newStatus]),
    auditStatement(db, eventId, id, auditAction, user, details, now),
  ]);
  if (!results[0].meta?.changes) throw new FreelancerAccountingError(STALE_ERROR, 409);
}

export async function payFreelancerEntitlement(
  db: D1Database, user: AuthenticatedUser, id: string, body: Record<string, unknown>
): Promise<{ id: string }> {
  assertRole(user, FINANCE_ROLES);
  await ensureFreelancerAccountingSchema(db);
  const operationId = text(body.operationId, 128);
  const reference = text(body.paymentReference, 200);
  if (!operationId || !/^[a-zA-Z0-9_-]+$/.test(operationId) || !validDate(body.paymentDate) || reference === null) {
    throw new FreelancerAccountingError('أدخل تاريخ الصرف ومعرف العملية والمرجع بصورة صحيحة', 400);
  }
  const existing = await readEntitlement(db, id);
  const paymentMethod = existing.netHalalas === 0 ? 'offset_only' : body.paymentMethod;
  if (!['cash', 'bank_transfer', 'cheque', 'offset_only'].includes(String(paymentMethod))) {
    throw new FreelancerAccountingError('اختر طريقة صرف صالحة', 400);
  }
  if (existing.netHalalas > 0 && paymentMethod === 'offset_only') {
    throw new FreelancerAccountingError('اختر طريقة صرف للمبلغ المتبقي', 400);
  }
  const matchesPayment = (row: EntitlementRow) => row.status === 'paid' &&
    row.paymentOperationId === operationId && row.paymentDate === body.paymentDate &&
    row.paymentMethod === paymentMethod && (row.paymentReference || '') === reference;
  if (matchesPayment(existing)) return { id };
  if (existing.status !== 'approved') throw new FreelancerAccountingError('يجب اعتماد المستحق قبل تسجيل صرفه', 409);
  const revision = expectedRevision(body, existing);
  const { rental, balance } = await readRental(db, existing.rentalId);
  if (rental.driverId !== existing.driverId) throw new FreelancerAccountingError(STALE_ERROR, 409);
  assertSnapshot(existing, balance);
  const now = new Date().toISOString();
  const eventId = crypto.randomUUID();
  const details = `صرف ${existing.entitlementNumber}: أرباح ${(existing.grossHalalas / 100).toFixed(2)}، خصم إيجار ${(existing.rentDeductionHalalas / 100).toFixed(2)}، صافي ${(existing.netHalalas / 100).toFixed(2)} ر.س`;
  const deducted = existing.rentDeductionHalalas / 100;
  let results: D1Result[];
  try {
    results = await db.batch([
    db.prepare(`UPDATE freelancer_entitlements SET status = 'paid', paidById = ?, paidByName = ?, paidByRole = ?,
      paidAt = ?, paymentDate = ?, paymentMethod = ?, paymentReference = ?, paymentOperationId = ?, updatedAt = ?, revision = revision + 1
      WHERE id = ? AND status = 'approved' AND revision = ? AND ${rentalSnapshotWhere}`)
      .bind(user.id, userName(user), user.role, now, body.paymentDate, paymentMethod, reference, operationId,
        now, id, revision, ...snapshotBindings(rental, balance)),
    db.prepare(`UPDATE freelancer_rentals SET
      totalPaid = ROUND(totalPaid + ?, 2),
      paidAmount = CASE WHEN ? > 0 THEN ROUND(totalPaid + ?, 2) ELSE paidAmount END,
      balanceDue = ROUND(balanceDue - ?, 2),
      paymentStatus = CASE WHEN ? = 0 THEN paymentStatus
        WHEN ROUND(totalBilled - COALESCE(securityDeposit, 0) - totalPaid - ?, 2) <= 0
        THEN 'paid_full' ELSE 'partially_paid' END,
      lastPaymentDate = CASE WHEN ? > 0 THEN ? ELSE lastPaymentDate END,
      updatedAt = CASE WHEN ? > 0 THEN ? ELSE updatedAt END
      WHERE id = ? AND changes() = 1 AND EXISTS (
        SELECT 1 FROM freelancer_entitlements WHERE id = ? AND status = 'paid' AND paymentOperationId = ?
      )`)
      .bind(deducted, deducted, deducted, deducted, deducted, deducted, deducted, body.paymentDate,
        deducted, now, rental.id, id, operationId),
    eventStatement(db, eventId, id, 'PAY_FREELANCER_ENTITLEMENT', user, details, now,
      "EXISTS (SELECT 1 FROM freelancer_entitlements WHERE id = ? AND status = 'paid' AND paymentOperationId = ?)",
      [id, operationId]),
    auditStatement(db, eventId, id, 'PAY_FREELANCER_ENTITLEMENT', user, details, now),
    db.prepare(`INSERT INTO freelancer_payments
      (id, paymentNumber, rentalId, rentalNumber, payerType, payerId, payerName, payerPhone, payerIqama,
       amount, paymentDate, paymentMethod, referenceNumber, receivedById, receivedByName, receivedByRole,
       notes, entitlementId, accountingSource, createdAt, updatedAt)
      SELECT ?, ?, ?, ?, 'freelancer_driver', ?, ?, ?, ?, ?, ?, 'entitlement_offset', ?, ?, ?, ?, ?, ?,
        'entitlement_offset', ?, ?
      WHERE EXISTS (SELECT 1 FROM freelancer_entitlements WHERE id = ? AND status = 'paid'
        AND paymentOperationId = ? AND rentDeductionHalalas > 0)`)
      .bind(`offset-${id}`, `RCP-${existing.entitlementNumber}`, rental.id, String(rental.rentalNumber || ''),
        existing.driverId, existing.driverName, String(rental.driverPhone || ''), existing.driverIqama,
        deducted, body.paymentDate, existing.entitlementNumber, user.id, userName(user), user.role,
        `خصم الإيجار من مستحق ${existing.entitlementNumber}`, id, now, now, id, operationId),
    ]);
  } catch (error) {
    if (matchesPayment(await readEntitlement(db, id))) return { id };
    throw error;
  }
  if (!results[0].meta?.changes) throw new FreelancerAccountingError(STALE_ERROR, 409);
  return { id };
}

export async function collectFreelancerRent(
  db: D1Database, user: AuthenticatedUser, body: Record<string, unknown>
): Promise<{ id: string }> {
  assertRole(user, PREPARER_ROLES);
  await ensureFreelancerAccountingSchema(db);
  const id = text(body.id, 128);
  const rentalId = text(body.rentalId, 128);
  const reference = text(body.referenceNumber, 200);
  const notes = text(body.notes, 2000);
  const bankName = text(body.bankName, 120);
  const amountHalalas = typeof body.amount === 'number' ? toHalalas(body.amount) : null;
  if (!id || !/^[a-zA-Z0-9_-]+$/.test(id) || !rentalId || !validDate(body.paymentDate) ||
      amountHalalas === null || amountHalalas <= 0 || reference === null || notes === null || bankName === null ||
      !Number.isSafeInteger(body.expectedRentDueHalalas) || Number(body.expectedRentDueHalalas) < 0 ||
      !['cash', 'bank_transfer', 'pos_network', 'stc_pay'].includes(String(body.paymentMethod))) {
    throw new FreelancerAccountingError('بيانات تحصيل الإيجار غير صالحة', 400);
  }
  const alreadyRecorded = async (): Promise<boolean> => {
    const previous = await db.prepare('SELECT rentalId, amount, accountingSource, paymentDate, paymentMethod, referenceNumber, notes, bankName FROM freelancer_payments WHERE id = ?')
      .bind(id).first<{ rentalId: string; amount: number; accountingSource?: string; paymentDate?: string;
        paymentMethod?: string; referenceNumber?: string; notes?: string; bankName?: string }>();
    if (!previous) return false;
    if (previous.rentalId === rentalId && toHalalas(previous.amount) === amountHalalas &&
        previous.accountingSource === 'rent_collection' && previous.paymentDate === body.paymentDate &&
        previous.paymentMethod === body.paymentMethod && (previous.referenceNumber || '') === reference &&
        (previous.notes || '') === notes && (previous.bankName || '') === bankName) return true;
    throw new FreelancerAccountingError('معرف سند التحصيل مستخدم لعملية أخرى', 409);
  };
  if (await alreadyRecorded()) return { id };
  const { rental, balance } = await readRental(db, rentalId);
  if (balance.rentDueHalalas !== body.expectedRentDueHalalas || amountHalalas > balance.rentDueHalalas) {
    throw new FreelancerAccountingError(STALE_ERROR, 409);
  }
  const now = new Date().toISOString();
  const amount = amountHalalas / 100;
  const paymentNumber = `RCP-${id.slice(0, 12).toUpperCase()}`;
  const details = `تحصيل إيجار ${amount.toFixed(2)} ر.س للعقد ${String(rental.rentalNumber || rentalId)}`;
  let results: D1Result[];
  try {
    results = await db.batch([
    db.prepare(`UPDATE freelancer_rentals SET totalPaid = ROUND(totalPaid + ?, 2),
      paidAmount = ROUND(totalPaid + ?, 2), balanceDue = ROUND(balanceDue - ?, 2),
      paymentStatus = CASE WHEN ROUND(totalBilled - COALESCE(securityDeposit, 0) - totalPaid - ?, 2) <= 0
        THEN 'paid_full' ELSE 'partially_paid' END,
      lastPaymentDate = ?, updatedAt = ?
      WHERE id = ? AND ${rentalSnapshotWhere}`)
      .bind(amount, amount, amount, amount, body.paymentDate, now, rentalId,
        ...snapshotBindings(rental, balance)),
    db.prepare(`INSERT INTO freelancer_payments
      (id, paymentNumber, rentalId, rentalNumber, payerType, payerId, payerName, payerPhone, payerIqama,
       amount, paymentDate, paymentMethod, referenceNumber, bankName, receivedById, receivedByName, receivedByRole,
       fraudVerificationCode, notes, accountingSource, createdAt, updatedAt)
      SELECT ?, ?, ?, ?, 'freelancer_driver', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'rent_collection', ?, ?
      WHERE changes() = 1`)
      .bind(id, paymentNumber, rentalId, String(rental.rentalNumber || ''), rental.driverId,
        String(rental.driverName || ''), String(rental.driverPhone || ''), String(rental.driverIqama || ''),
        amount, body.paymentDate, body.paymentMethod, reference, bankName, user.id, userName(user), user.role,
        `SEC-RCP-${id.slice(0, 8).toUpperCase()}`, notes, now, now),
    db.prepare(`INSERT INTO audit_logs (id, userId, userName, userRole, action, entityType, recordId, details, timestamp)
      SELECT ?, ?, ?, ?, 'COLLECT_RENT_PAYMENT', 'freelancer_payments', ?, ?, ?
      WHERE changes() = 1 AND EXISTS (SELECT 1 FROM freelancer_payments WHERE id = ?)`)
      .bind(`audit-${id}`, user.id, userName(user), user.role, id, details, now, id),
    ]);
  } catch (error) {
    if (await alreadyRecorded()) return { id };
    throw error;
  }
  if (!results[0].meta?.changes) {
    if (await alreadyRecorded()) return { id };
    throw new FreelancerAccountingError(STALE_ERROR, 409);
  }
  return { id };
}
