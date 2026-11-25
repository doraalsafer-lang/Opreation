import type { AuthenticatedUser } from './auth';
import type {
  DriverPerformanceArchiveInput,
  DriverPerformanceArchivedReport,
  DriverPerformanceConfig,
  DriverPerformanceInput,
  DriverPerformanceRecord,
} from '../../src/types/driverPerformance';
import {
  findExistingPerformanceOverlaps,
  findInputPerformanceOverlaps,
  isPerformanceDate,
  parsePerformanceConfig,
  parsePerformanceInput,
} from '../../src/utils/driverPerformance';
import { MAX_PERFORMANCE_IMPORT_ROWS } from '../../src/utils/driverPerformanceCsv';

export class DriverPerformanceError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly conflicts?: Array<{ id: string; driverId: string; periodStart: string; periodEnd: string }>,
  ) {
    super(message);
  }
}

const READ_ROLES = new Set(['admin', 'executive', 'general_manager', 'operations_manager', 'supervisor', 'stakeholder']);
const WRITE_ROLES = new Set(['general_manager', 'operations_manager', 'supervisor']);
const DELETE_ROLES = new Set(['admin', 'general_manager', 'operations_manager', 'supervisor']);
const CONFIG_ROLES = new Set(['general_manager', 'operations_manager']);
const OVERLAP_ERROR = 'توجد فترة متداخلة مع سجل محفوظ؛ راجع السجل القديم واحذفه بعد التأكيد أو عدّل الفترة';
const STALE_ERROR = 'تغير السجل أو إعدادات التقييم؛ حدّث البيانات قبل المحاولة مجدداً';

export function canReadDriverPerformance(user: AuthenticatedUser): boolean {
  return READ_ROLES.has(user.role);
}

export const MAX_PERFORMANCE_ARCHIVE_BYTES = 1_500_000;

function assertRole(user: AuthenticatedUser, allowed: Set<string>): void {
  if (!allowed.has(user.role)) throw new DriverPerformanceError('ليست لديك صلاحية تنفيذ هذا الإجراء في لوحة الأداء', 403);
}

function actorName(user: AuthenticatedUser): string {
  return typeof user.fullName === 'string' && user.fullName.trim() ? user.fullName.trim() : user.id;
}

async function tableColumns(db: D1Database, table: string): Promise<Set<string>> {
  const result = await db.prepare(`PRAGMA table_info("${table}")`).all<{ name: string }>();
  return new Set((result.results || []).map((column) => column.name));
}

export async function ensureRecycleBinSchema(db: D1Database): Promise<void> {
  await db.prepare(`CREATE TABLE IF NOT EXISTS recycle_bin (
    id TEXT PRIMARY KEY, originalCollection TEXT, originalId TEXT, itemTitle TEXT, payload TEXT,
    deletedByUserId TEXT, deletedByUserName TEXT, deletedByUserRole TEXT, deletedByUserEmail TEXT,
    deletionReason TEXT, deletionMetadata TEXT, deletedAt TEXT, status TEXT, createdAt TEXT, updatedAt TEXT,
    performanceContentHtml TEXT
  )`).run();
  const columns = await tableColumns(db, 'recycle_bin');
  if (!columns.has('id')) throw new DriverPerformanceError('جدول سلة المحذوفات غير مكتمل؛ راجع قاعدة البيانات', 503);
  for (const column of ['originalCollection', 'originalId', 'itemTitle', 'payload', 'deletedByUserId',
    'deletedByUserName', 'deletedByUserRole', 'deletedByUserEmail', 'deletionReason', 'deletionMetadata',
    'deletedAt', 'status', 'createdAt', 'updatedAt', 'performanceContentHtml']) {
    if (columns.has(column)) continue;
    try {
      await db.prepare(`ALTER TABLE recycle_bin ADD COLUMN "${column}" TEXT`).run();
    } catch (error) {
      if (!(await tableColumns(db, 'recycle_bin')).has(column)) throw error;
    }
  }
}

export async function ensureDriverPerformanceSchema(db: D1Database): Promise<void> {
  await db.prepare(`CREATE TABLE IF NOT EXISTS driver_performance_records (
    id TEXT PRIMARY KEY, driverId TEXT NOT NULL, driverName TEXT NOT NULL,
    platformId TEXT, platformName TEXT, contractId TEXT, contractNumber TEXT,
    periodStart TEXT NOT NULL, periodEnd TEXT NOT NULL CHECK(periodStart <= periodEnd),
    workingHours REAL NOT NULL CHECK(workingHours >= 0),
    orders INTEGER NOT NULL CHECK(orders >= 0),
    delayMinutes INTEGER NOT NULL CHECK(delayMinutes >= 0),
    distanceKm REAL NOT NULL CHECK(distanceKm >= 0),
    violations INTEGER NOT NULL CHECK(violations >= 0),
    notes TEXT NOT NULL DEFAULT '', improvementInstructions TEXT NOT NULL DEFAULT '',
    deliveryRate REAL CHECK(deliveryRate >= 0 AND deliveryRate <= 100),
    acceptanceRate REAL CHECK(acceptanceRate >= 0 AND acceptanceRate <= 100),
    source TEXT NOT NULL CHECK(source IN ('manual', 'csv')),
    importId TEXT, createdById TEXT NOT NULL, createdByName TEXT NOT NULL,
    updatedById TEXT NOT NULL, updatedByName TEXT NOT NULL,
    createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0
  )`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS driver_performance_settings (
    id TEXT PRIMARY KEY, periodDays INTEGER NOT NULL, weights TEXT NOT NULL, targets TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0, updatedAt TEXT NOT NULL, updatedById TEXT NOT NULL, updatedByName TEXT NOT NULL
  )`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS driver_performance_reports (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, periodStart TEXT NOT NULL, periodEnd TEXT NOT NULL,
    platformScope TEXT NOT NULL DEFAULT 'all', platformId TEXT, platformName TEXT NOT NULL,
    contractScope TEXT NOT NULL DEFAULT 'all', contractId TEXT, contractNumber TEXT NOT NULL,
    driverCount INTEGER NOT NULL, language TEXT NOT NULL, generatedAt TEXT NOT NULL,
    createdAt TEXT NOT NULL, createdById TEXT NOT NULL, createdByName TEXT NOT NULL,
    contentHtml TEXT NOT NULL
  )`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY, userId TEXT, userName TEXT, userRole TEXT, action TEXT,
    entityType TEXT, recordId TEXT, details TEXT, timestamp TEXT, createdAt TEXT, updatedAt TEXT
  )`).run();
  const recordColumns = await tableColumns(db, 'driver_performance_records');
  const additions: Record<string, string> = {
    improvementInstructions: "TEXT NOT NULL DEFAULT ''",
    deliveryRate: 'REAL CHECK(deliveryRate >= 0 AND deliveryRate <= 100)',
    acceptanceRate: 'REAL CHECK(acceptanceRate >= 0 AND acceptanceRate <= 100)',
    platformId: 'TEXT',
    platformName: 'TEXT',
    contractId: 'TEXT',
    contractNumber: 'TEXT',
  };
  for (const [column, definition] of Object.entries(additions)) {
    if (recordColumns.has(column)) continue;
    try {
      await db.prepare(`ALTER TABLE driver_performance_records ADD COLUMN "${column}" ${definition}`).run();
    } catch (error) {
      if (!(await tableColumns(db, 'driver_performance_records')).has(column)) throw error;
    }
  }
  const reportColumns = await tableColumns(db, 'driver_performance_reports');
  for (const column of ['platformScope', 'contractScope']) {
    if (reportColumns.has(column)) continue;
    const idColumn = column === 'platformScope' ? 'platformId' : 'contractId';
    try {
      await db.batch([
        db.prepare(`ALTER TABLE driver_performance_reports ADD COLUMN "${column}" TEXT NOT NULL DEFAULT 'all'`),
        db.prepare(`UPDATE driver_performance_reports SET "${column}" = 'specific'
          WHERE "${idColumn}" IS NOT NULL AND TRIM("${idColumn}") <> ''`),
      ]);
    } catch (error) {
      if (!(await tableColumns(db, 'driver_performance_reports')).has(column)) throw error;
    }
  }
  const expected: Record<string, string[]> = {
    driver_performance_records: [
      'id', 'driverId', 'driverName', 'periodStart', 'periodEnd', 'workingHours', 'orders',
      'delayMinutes', 'distanceKm', 'violations', 'notes', 'improvementInstructions', 'deliveryRate',
      'acceptanceRate', 'platformId', 'platformName', 'contractId', 'contractNumber', 'source', 'importId', 'createdById',
      'createdByName', 'updatedById', 'updatedByName', 'createdAt', 'updatedAt', 'revision',
    ],
    driver_performance_settings: ['id', 'periodDays', 'weights', 'targets', 'revision', 'updatedAt', 'updatedById', 'updatedByName'],
    driver_performance_reports: ['id', 'title', 'periodStart', 'periodEnd', 'platformScope', 'platformId', 'platformName',
      'contractScope', 'contractId', 'contractNumber', 'driverCount', 'language', 'generatedAt', 'createdAt',
      'createdById', 'createdByName', 'contentHtml'],
    audit_logs: ['id', 'userId', 'userName', 'userRole', 'action', 'entityType', 'recordId', 'details', 'timestamp'],
  };
  for (const [table, required] of Object.entries(expected)) {
    const columns = await tableColumns(db, table);
    if (required.some((name) => !columns.has(name))) {
      throw new DriverPerformanceError(`تعذر تهيئة لوحة الأداء: جدول ${table} غير مكتمل؛ راجع قاعدة البيانات`, 503);
    }
  }
  await db.prepare(`CREATE INDEX IF NOT EXISTS driver_performance_periods
    ON driver_performance_records(driverId, periodStart, periodEnd)`).run();
  await db.prepare(`CREATE TRIGGER IF NOT EXISTS driver_performance_no_overlap_insert
    BEFORE INSERT ON driver_performance_records
    WHEN EXISTS (
      SELECT 1 FROM driver_performance_records r
      WHERE r.driverId = NEW.driverId AND r.periodStart <= NEW.periodEnd AND r.periodEnd >= NEW.periodStart
    )
    BEGIN SELECT RAISE(ABORT, 'driver_performance_period_overlap'); END`).run();
  await db.prepare(`CREATE TRIGGER IF NOT EXISTS driver_performance_no_overlap_update
    BEFORE UPDATE OF driverId, periodStart, periodEnd ON driver_performance_records
    WHEN EXISTS (
      SELECT 1 FROM driver_performance_records r
      WHERE r.driverId = NEW.driverId AND r.id <> OLD.id
        AND r.periodStart <= NEW.periodEnd AND r.periodEnd >= NEW.periodStart
    )
    BEGIN SELECT RAISE(ABORT, 'driver_performance_period_overlap'); END`).run();
}

function auditStatement(
  db: D1Database,
  user: AuthenticatedUser,
  action: string,
  entityType: string,
  recordId: string,
  details: object,
  timestamp: string,
  onlyIfPreviousChanged = false,
): D1PreparedStatement {
  const insert = `INSERT INTO audit_logs
    (id, userId, userName, userRole, action, entityType, recordId, details, timestamp)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?`;
  return db.prepare(`${insert}${onlyIfPreviousChanged ? ' WHERE changes() = 1' : ''}`).bind(
    crypto.randomUUID(), user.id, actorName(user), user.role, action, entityType,
    recordId, JSON.stringify(details), timestamp,
  );
}

function conflictError(overlaps: ReturnType<typeof findExistingPerformanceOverlaps>): DriverPerformanceError {
  const seen = new Set<string>();
  const conflicts = overlaps.flatMap(({ existing }) => {
    if (seen.has(existing.id)) return [];
    seen.add(existing.id);
    return [{
      id: existing.id, driverId: existing.driverId,
      periodStart: existing.periodStart, periodEnd: existing.periodEnd,
    }];
  });
  return new DriverPerformanceError(OVERLAP_ERROR, 409, conflicts);
}

async function findConflicts(
  db: D1Database,
  inputs: DriverPerformanceInput[],
  excludeId?: string,
): Promise<void> {
  const starts = inputs.map((input) => input.periodStart).sort();
  const ends = inputs.map((input) => input.periodEnd).sort();
  const result = await db.prepare(`SELECT * FROM driver_performance_records
    WHERE periodEnd >= ? AND periodStart <= ?`).bind(starts[0], ends[ends.length - 1])
    .all<DriverPerformanceRecord>();
  const overlaps = findExistingPerformanceOverlaps(inputs, result.results || [], excludeId);
  if (overlaps.length) throw conflictError(overlaps);
}

async function loadDriverNames(db: D1Database, inputs: DriverPerformanceInput[]): Promise<Map<string, string>> {
  const result = await db.prepare('SELECT id, fullName FROM drivers').all<{ id: string; fullName: string }>();
  const names = new Map((result.results || []).map((driver) => [driver.id, driver.fullName]));
  for (const input of inputs) {
    if (!names.has(input.driverId) || typeof names.get(input.driverId) !== 'string' || !names.get(input.driverId)?.trim()) {
      throw new DriverPerformanceError('أحد المناديب غير موجود أو اسمه غير مكتمل؛ حدّث البيانات وراجع الملف', 400);
    }
  }
  return names;
}

interface AssociationLabels {
  platformName: string | null;
  contractNumber: string | null;
}

async function loadAssociationLabels(
  db: D1Database,
  inputs: DriverPerformanceInput[],
): Promise<Map<string, AssociationLabels>> {
  const pairs = new Map<string, AssociationLabels>();
  const linked = inputs.filter((input) => input.platformId);
  if (!linked.length) return pairs;
  const platforms = await db.prepare('SELECT id, name FROM delivery_platforms')
    .all<{ id: string; name: string | null }>();
  const contracts = await db.prepare('SELECT id, platformId, contractNumber, name FROM platform_contracts')
    .all<{ id: string; platformId: string | null; contractNumber: string | null; name: string | null }>();
  for (const input of linked) {
    const platform = (platforms.results || []).find((item) => item.id === input.platformId);
    if (!platform || typeof platform.name !== 'string' || !platform.name.trim()) {
      throw new DriverPerformanceError('المنصة غير موجودة أو اسمها غير مكتمل؛ حدّث البيانات وراجع السجل', 400);
    }
    const contract = input.contractId
      ? (contracts.results || []).find((item) => item.id === input.contractId)
      : undefined;
    if (input.contractId && (!contract || contract.platformId !== platform.id)) {
      throw new DriverPerformanceError('العقد غير موجود أو لا يتبع المنصة المحددة', 400);
    }
    pairs.set(`${input.platformId}\u0000${input.contractId || ''}`, {
      platformName: platform.name,
      contractNumber: contract ? contract.contractNumber?.trim() || contract.name?.trim() || contract.id : null,
    });
  }
  return pairs;
}

function associationLabels(
  input: DriverPerformanceInput,
  pairs: Map<string, AssociationLabels>,
): AssociationLabels {
  return pairs.get(`${input.platformId}\u0000${input.contractId || ''}`) ||
    { platformName: null, contractNumber: null };
}

export async function createDriverPerformanceRecords(
  db: D1Database,
  user: AuthenticatedUser,
  body: Record<string, unknown>,
): Promise<{ count: number; importId: string | null }> {
  assertRole(user, WRITE_ROLES);
  if (!Array.isArray(body.records) || body.records.length === 0 || body.records.length > MAX_PERFORMANCE_IMPORT_ROWS ||
      !['manual', 'csv'].includes(String(body.source)) || (body.source === 'manual' && body.records.length !== 1)) {
    throw new DriverPerformanceError(`قائمة السجلات غير صالحة؛ الحد الأقصى ${MAX_PERFORMANCE_IMPORT_ROWS} سجل`, 400);
  }
  const inputs = body.records.map((value, index) => {
    const parsed = parsePerformanceInput(value);
    if (!parsed.ok) throw new DriverPerformanceError(`السجل ${index + 1}: ${parsed.error}`, 400);
    return parsed.value;
  });
  const internal = findInputPerformanceOverlaps(inputs);
  if (internal.length) {
    throw new DriverPerformanceError(`توجد فترات متداخلة داخل الملف في السجلين ${internal[0][0] + 1} و${internal[0][1] + 1}`, 409);
  }
  await ensureDriverPerformanceSchema(db);
  const names = await loadDriverNames(db, inputs);
  const associations = await loadAssociationLabels(db, inputs);
  await findConflicts(db, inputs);
  const now = new Date().toISOString();
  const source = body.source as 'manual' | 'csv';
  const importId = source === 'csv' ? crypto.randomUUID() : null;
  const ids = inputs.map(() => crypto.randomUUID());
  const statements = inputs.map((input, index) => db.prepare(`INSERT INTO driver_performance_records
    (id, driverId, driverName, platformId, platformName, contractId, contractNumber,
     periodStart, periodEnd, workingHours, orders, delayMinutes, distanceKm,
     violations, notes, improvementInstructions, deliveryRate, acceptanceRate, source, importId, createdById,
     createdByName, updatedById, updatedByName, createdAt, updatedAt, revision)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`).bind(
    ids[index], input.driverId, names.get(input.driverId), input.platformId, associationLabels(input, associations).platformName,
    input.contractId, associationLabels(input, associations).contractNumber, input.periodStart, input.periodEnd,
    input.workingHours, input.orders, input.delayMinutes, input.distanceKm, input.violations,
    input.notes, input.improvementInstructions, input.deliveryRate, input.acceptanceRate,
    source, importId, user.id, actorName(user), user.id, actorName(user), now, now,
  ));
  statements.push(auditStatement(db, user, source === 'csv' ? 'IMPORT_DRIVER_PERFORMANCE' : 'CREATE_DRIVER_PERFORMANCE',
    'driver_performance_records', importId || ids[0], { count: inputs.length, recordIds: ids }, now));
  await db.batch(statements);
  return { count: inputs.length, importId };
}

function parseRevision(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new DriverPerformanceError('إصدار السجل غير صالح؛ حدّث البيانات', 400);
  }
  return value;
}

export async function updateDriverPerformanceRecord(
  db: D1Database,
  user: AuthenticatedUser,
  id: string,
  body: Record<string, unknown>,
): Promise<void> {
  assertRole(user, WRITE_ROLES);
  const revision = parseRevision(body.expectedRevision);
  await ensureDriverPerformanceSchema(db);
  const current = await db.prepare('SELECT * FROM driver_performance_records WHERE id = ?')
    .bind(id).first<DriverPerformanceRecord>();
  if (!current) throw new DriverPerformanceError('سجل الأداء غير موجود', 404);
  if (current.revision !== revision) throw new DriverPerformanceError(STALE_ERROR, 409);
  const parsed = parsePerformanceInput({
    ...body,
    improvementInstructions: Object.hasOwn(body, 'improvementInstructions') ? body.improvementInstructions : current.improvementInstructions,
    deliveryRate: Object.hasOwn(body, 'deliveryRate') ? body.deliveryRate : current.deliveryRate,
    acceptanceRate: Object.hasOwn(body, 'acceptanceRate') ? body.acceptanceRate : current.acceptanceRate,
    platformId: Object.hasOwn(body, 'platformId') ? body.platformId : current.platformId,
    contractId: Object.hasOwn(body, 'contractId') ? body.contractId : current.contractId,
  });
  if (!parsed.ok) throw new DriverPerformanceError(parsed.error, 400);
  const names = await loadDriverNames(db, [parsed.value]);
  const unchangedAssociation = (parsed.value.platformId || null) === (current.platformId || null) &&
    (parsed.value.contractId || null) === (current.contractId || null);
  const labels = unchangedAssociation
    ? { platformName: current.platformName || null, contractNumber: current.contractNumber || null }
    : associationLabels(parsed.value, await loadAssociationLabels(db, [parsed.value]));
  await findConflicts(db, [parsed.value], id);
  const input = parsed.value;
  const now = new Date().toISOString();
  const results = await db.batch([
    db.prepare(`UPDATE driver_performance_records SET driverId = ?, driverName = ?,
      platformId = ?, platformName = ?, contractId = ?, contractNumber = ?, periodStart = ?, periodEnd = ?,
      workingHours = ?, orders = ?, delayMinutes = ?, distanceKm = ?, violations = ?, notes = ?,
      improvementInstructions = ?, deliveryRate = ?, acceptanceRate = ?,
      updatedById = ?, updatedByName = ?, updatedAt = ?, revision = revision + 1
      WHERE id = ? AND revision = ?`).bind(
      input.driverId, names.get(input.driverId), input.platformId, labels.platformName, input.contractId,
      labels.contractNumber, input.periodStart, input.periodEnd, input.workingHours,
      input.orders, input.delayMinutes, input.distanceKm, input.violations, input.notes,
      input.improvementInstructions, input.deliveryRate, input.acceptanceRate,
      user.id, actorName(user), now, id, revision,
    ),
    auditStatement(db, user, 'UPDATE_DRIVER_PERFORMANCE', 'driver_performance_records', id,
      { previous: current, updated: input }, now, true),
  ]);
  if (!results[0].meta?.changes) throw new DriverPerformanceError(STALE_ERROR, 409);
}

export async function saveDriverPerformanceReport(
  db: D1Database,
  user: AuthenticatedUser,
  body: Record<string, unknown>,
): Promise<string> {
  assertRole(user, WRITE_ROLES);
  const shortText = (value: unknown, maximum: number): value is string =>
    typeof value === 'string' && value.length <= maximum;
  const optionalId = (value: unknown): value is string | null =>
    value === null || (shortText(value, 200) && !!value.trim());
  const isScope = (value: unknown): value is DriverPerformanceArchiveInput['platformScope'] =>
    value === 'all' || value === 'unassigned' || value === 'specific';
  if (!shortText(body.id, 100) || !/^performance-[a-f0-9-]+$/i.test(body.id) ||
      !shortText(body.title, 240) || !body.title.trim() ||
      !isPerformanceDate(body.periodStart) || !isPerformanceDate(body.periodEnd) || body.periodStart > body.periodEnd ||
      !isScope(body.platformScope) || !isScope(body.contractScope) ||
      !optionalId(body.platformId) || !optionalId(body.contractId) ||
      (body.platformScope === 'specific' && body.platformId === null) ||
      (body.platformScope === 'unassigned' && body.platformId !== null) ||
      (body.platformScope === 'all' && body.platformId !== null && body.contractId === null) ||
      (body.contractScope === 'specific' && body.contractId === null) ||
      (body.contractScope !== 'specific' && body.contractId !== null) ||
      (body.contractId !== null && body.platformId === null) ||
      !shortText(body.platformName, 300) || !shortText(body.contractNumber, 300) ||
      typeof body.driverCount !== 'number' || !Number.isSafeInteger(body.driverCount) || body.driverCount < 1 || body.driverCount > 10_000 ||
      (body.language !== 'ar' && body.language !== 'en') ||
      !shortText(body.generatedAt, 40) || !Number.isFinite(Date.parse(body.generatedAt)) ||
      typeof body.contentHtml !== 'string' || !body.contentHtml.startsWith('<!DOCTYPE html>') ||
      !/<head(?:\s[^>]*)?>/i.test(body.contentHtml)) {
    throw new DriverPerformanceError('بيانات التقرير المراد أرشفته غير صالحة', 400);
  }
  if (new TextEncoder().encode(body.contentHtml).byteLength > MAX_PERFORMANCE_ARCHIVE_BYTES) {
    throw new DriverPerformanceError('التقرير أكبر من حد الأرشفة؛ قسّم المناديب إلى تقارير أصغر', 400);
  }
  const input: DriverPerformanceArchiveInput = {
    id: body.id, title: body.title.trim(), periodStart: body.periodStart, periodEnd: body.periodEnd,
    platformScope: body.platformScope,
    platformId: body.platformId, platformName: body.platformName,
    contractScope: body.contractScope, contractId: body.contractId,
    contractNumber: body.contractNumber, driverCount: body.driverCount, language: body.language,
    generatedAt: body.generatedAt, contentHtml: body.contentHtml,
  };
  await ensureDriverPerformanceSchema(db);
  const now = new Date().toISOString();
  const results = await db.batch([
    db.prepare(`INSERT INTO driver_performance_reports
      (id, title, periodStart, periodEnd, platformScope, platformId, platformName, contractScope, contractId, contractNumber,
       driverCount, language, generatedAt, createdAt, createdById, createdByName, contentHtml)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO NOTHING`).bind(
      input.id, input.title, input.periodStart, input.periodEnd, input.platformScope, input.platformId, input.platformName,
      input.contractScope, input.contractId, input.contractNumber, input.driverCount, input.language, input.generatedAt,
      now, user.id, actorName(user), input.contentHtml,
    ),
    auditStatement(db, user, 'ARCHIVE_DRIVER_PERFORMANCE_REPORT', 'driver_performance_reports', input.id,
      { title: input.title, periodStart: input.periodStart, periodEnd: input.periodEnd,
        platformId: input.platformId, contractId: input.contractId, driverCount: input.driverCount }, now, true),
  ]);
  if (!results[0].meta?.changes) {
    const existing = await db.prepare('SELECT * FROM driver_performance_reports WHERE id = ?')
      .bind(input.id).first<DriverPerformanceArchivedReport>();
    const matches = existing && existing.createdById === user.id &&
      (Object.keys(input) as Array<keyof DriverPerformanceArchiveInput>).every((key) => existing[key] === input[key]);
    if (!matches) throw new DriverPerformanceError('معرّف التقرير مستخدم لتقرير آخر؛ أعد فتح نافذة الأرشفة', 409);
  }
  return input.id;
}

export async function deleteDriverPerformanceRecord(
  db: D1Database,
  user: AuthenticatedUser,
  id: string,
  expectedRevision: number,
): Promise<void> {
  assertRole(user, DELETE_ROLES);
  const revision = parseRevision(expectedRevision);
  await ensureDriverPerformanceSchema(db);
  await ensureRecycleBinSchema(db);
  const current = await db.prepare('SELECT * FROM driver_performance_records WHERE id = ?')
    .bind(id).first<DriverPerformanceRecord>();
  if (!current) throw new DriverPerformanceError('سجل الأداء غير موجود', 404);
  if (current.revision !== revision) throw new DriverPerformanceError(STALE_ERROR, 409);
  const now = new Date().toISOString();
  const trashId = crypto.randomUUID();
  const results = await db.batch([
    db.prepare(`INSERT INTO recycle_bin
      (id, originalCollection, originalId, itemTitle, payload, deletedByUserId, deletedByUserName,
       deletedByUserRole, deletionMetadata, deletedAt, status, createdAt, updatedAt)
      SELECT ?, 'driver_performance_records', id, ?, ?, ?, ?, ?, ?, ?, 'trashed', ?, ?
      FROM driver_performance_records WHERE id = ? AND revision = ?`).bind(
      trashId, `سجل أداء ${current.driverName}`, JSON.stringify(current), user.id, actorName(user), user.role,
      `${current.periodStart} - ${current.periodEnd}`, now, now, now, id, revision,
    ),
    db.prepare(`DELETE FROM driver_performance_records WHERE id = ? AND revision = ?
      AND EXISTS (SELECT 1 FROM recycle_bin WHERE id = ?)`).bind(id, revision, trashId),
    auditStatement(db, user, 'DELETE_DRIVER_PERFORMANCE', 'driver_performance_records', id, { previous: current }, now, true),
  ]);
  if (!results[0].meta?.changes) throw new DriverPerformanceError(STALE_ERROR, 409);
}

export async function deleteDriverPerformanceReport(db: D1Database, user: AuthenticatedUser, id: string): Promise<void> {
  assertRole(user, DELETE_ROLES);
  await ensureDriverPerformanceSchema(db);
  await ensureRecycleBinSchema(db);
  const current = await db.prepare('SELECT * FROM driver_performance_reports WHERE id = ?')
    .bind(id).first<DriverPerformanceArchivedReport>();
  if (!current) throw new DriverPerformanceError('التقرير المؤرشف غير موجود', 404);
  const now = new Date().toISOString();
  const trashId = crypto.randomUUID();
  const { contentHtml, ...metadata } = current;
  const results = await db.batch([
    db.prepare(`INSERT INTO recycle_bin
      (id, originalCollection, originalId, itemTitle, payload, deletedByUserId, deletedByUserName,
       deletedByUserRole, deletionMetadata, deletedAt, status, createdAt, updatedAt, performanceContentHtml)
      SELECT ?, 'driver_performance_reports', id, ?, ?, ?, ?, ?, ?, ?, 'trashed', ?, ?, contentHtml
      FROM driver_performance_reports WHERE id = ? AND createdAt = ? AND contentHtml = ?`).bind(
      trashId, current.title, JSON.stringify(metadata), user.id, actorName(user), user.role,
      `${current.periodStart} - ${current.periodEnd}`, now, now, now, id, current.createdAt, contentHtml,
    ),
    db.prepare(`DELETE FROM driver_performance_reports WHERE id = ?
      AND EXISTS (SELECT 1 FROM recycle_bin WHERE id = ?)`).bind(id, trashId),
    auditStatement(db, user, 'DELETE_DRIVER_PERFORMANCE_REPORT', 'driver_performance_reports', id,
      { title: current.title, trashId }, now, true),
  ]);
  if (!results[0].meta?.changes) throw new DriverPerformanceError(STALE_ERROR, 409);
}

const PERFORMANCE_TRASH_COLUMNS: Record<string, string[]> = {
  driver_performance_records: [
    'id', 'driverId', 'driverName', 'platformId', 'platformName', 'contractId', 'contractNumber',
    'periodStart', 'periodEnd', 'workingHours', 'orders', 'delayMinutes', 'distanceKm', 'violations',
    'notes', 'improvementInstructions', 'deliveryRate', 'acceptanceRate', 'source', 'importId',
    'createdById', 'createdByName', 'updatedById', 'updatedByName', 'createdAt', 'updatedAt', 'revision',
  ],
  driver_performance_reports: [
    'id', 'title', 'periodStart', 'periodEnd', 'platformScope', 'platformId', 'platformName',
    'contractScope', 'contractId', 'contractNumber', 'driverCount', 'language', 'generatedAt',
    'createdAt', 'createdById', 'createdByName', 'contentHtml',
  ],
};

export async function restoreDriverPerformanceTrash(db: D1Database, user: AuthenticatedUser, trashId: string): Promise<void> {
  assertRole(user, new Set(['admin']));
  await ensureDriverPerformanceSchema(db);
  await ensureRecycleBinSchema(db);
  const trash = await db.prepare('SELECT * FROM recycle_bin WHERE id = ?').bind(trashId)
    .first<{ originalCollection: string; originalId: string; payload: string; status: string | null; performanceContentHtml: string | null }>();
  if (!trash) throw new DriverPerformanceError('السجل غير موجود في سلة المحذوفات', 404);
  const columns = PERFORMANCE_TRASH_COLUMNS[trash.originalCollection];
  if (!columns || (trash.status && trash.status !== 'trashed')) {
    throw new DriverPerformanceError('هذا العنصر غير قابل للاستعادة عبر لوحة الأداء', 400);
  }
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(trash.payload) as Record<string, unknown>;
  } catch {
    throw new DriverPerformanceError('بيانات العنصر المحذوف غير صالحة؛ لم تتم الاستعادة', 400);
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new DriverPerformanceError('بيانات العنصر المحذوف غير صالحة؛ لم تتم الاستعادة', 400);
  }
  if (trash.originalCollection === 'driver_performance_reports' && typeof trash.performanceContentHtml === 'string') {
    payload.contentHtml = trash.performanceContentHtml;
  }
  if (payload.id !== trash.originalId ||
      columns.some((column) => !(column in payload))) {
    throw new DriverPerformanceError('بيانات العنصر المحذوف غير مكتملة؛ لم تتم الاستعادة', 400);
  }
  if (trash.originalCollection === 'driver_performance_records') {
    if (!parsePerformanceInput(payload).ok || !Number.isSafeInteger(payload.revision) || Number(payload.revision) < 0 ||
        Number(payload.revision) >= Number.MAX_SAFE_INTEGER) {
      throw new DriverPerformanceError('بيانات سجل الأداء المحذوف غير صالحة؛ لم تتم الاستعادة', 400);
    }
    payload.revision = Number(payload.revision) + 1;
    payload.updatedAt = new Date().toISOString();
    payload.updatedById = user.id;
    payload.updatedByName = actorName(user);
  } else if (typeof payload.contentHtml !== 'string') {
    throw new DriverPerformanceError('بيانات التقرير المحذوف غير صالحة؛ لم تتم الاستعادة', 400);
  }
  const now = new Date().toISOString();
  const table = trash.originalCollection;
  const separateHtml = table === 'driver_performance_reports' && typeof trash.performanceContentHtml === 'string';
  const valueColumns = columns.filter((column) => !separateHtml || column !== 'contentHtml');
  const result = await db.batch([
    db.prepare(`INSERT INTO ${table} (${columns.map((column) => `"${column}"`).join(', ')})
      SELECT ${columns.map((column) => separateHtml && column === 'contentHtml' ? 'performanceContentHtml' : '?').join(', ')} FROM recycle_bin
      WHERE id = ? AND originalCollection = ? AND originalId = ? AND payload = ?
        AND (status IS NULL OR status = 'trashed')
        ${separateHtml ? 'AND performanceContentHtml = ?' : ''}
        AND NOT EXISTS (SELECT 1 FROM ${table} WHERE id = ?)`).bind(
      ...valueColumns.map((column) => payload[column] as string | number | null),
      trashId, table, trash.originalId, trash.payload,
      ...(separateHtml ? [trash.performanceContentHtml] : []), trash.originalId,
    ),
    db.prepare('DELETE FROM recycle_bin WHERE id = ? AND changes() = 1').bind(trashId),
    auditStatement(db, user, 'RESTORE_DRIVER_PERFORMANCE', table, trash.originalId, { trashId }, now, true),
  ]);
  if (!result[0].meta?.changes) {
    throw new DriverPerformanceError('تعذرت الاستعادة: المعرّف مستخدم أو تغير العنصر؛ ما زال في سلة المحذوفات', 409);
  }
}

export async function saveDriverPerformanceConfig(
  db: D1Database,
  user: AuthenticatedUser,
  body: Record<string, unknown>,
): Promise<void> {
  assertRole(user, CONFIG_ROLES);
  const parsed = parsePerformanceConfig(body);
  if (!parsed.ok) throw new DriverPerformanceError(parsed.error, 400);
  const expectedRevision = body.expectedRevision === null ? null : parseRevision(body.expectedRevision);
  await ensureDriverPerformanceSchema(db);
  const current = await db.prepare("SELECT * FROM driver_performance_settings WHERE id = 'global'")
    .first<DriverPerformanceConfig>();
  if ((current && current.revision !== expectedRevision) || (!current && expectedRevision !== null)) {
    throw new DriverPerformanceError(STALE_ERROR, 409);
  }
  const { periodDays, weights, targets } = parsed.value;
  const now = new Date().toISOString();
  const statement = current
    ? db.prepare(`UPDATE driver_performance_settings SET periodDays = ?, weights = ?, targets = ?,
        revision = revision + 1, updatedAt = ?, updatedById = ?, updatedByName = ?
        WHERE id = 'global' AND revision = ?`).bind(
        periodDays, JSON.stringify(weights), JSON.stringify(targets), now, user.id, actorName(user), expectedRevision,
      )
    : db.prepare(`INSERT INTO driver_performance_settings
        (id, periodDays, weights, targets, revision, updatedAt, updatedById, updatedByName)
        SELECT 'global', ?, ?, ?, 0, ?, ?, ?
        WHERE NOT EXISTS (SELECT 1 FROM driver_performance_settings WHERE id = 'global')`).bind(
        periodDays, JSON.stringify(weights), JSON.stringify(targets), now, user.id, actorName(user),
      );
  const results = await db.batch([
    statement,
    auditStatement(db, user, 'UPDATE_DRIVER_PERFORMANCE_SETTINGS', 'driver_performance_settings', 'global',
      { previous: current, updated: parsed.value }, now, true),
  ]);
  if (!results[0].meta?.changes) throw new DriverPerformanceError(STALE_ERROR, 409);
}
