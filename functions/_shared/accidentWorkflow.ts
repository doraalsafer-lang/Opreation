import type { AuthenticatedUser } from './auth';

export type AccidentWorkflowAction = 'save' | 'post_liability';

interface AccidentRow {
  id: string;
  accidentNumber?: string | null;
  workflowStage?: string | null;
  vehicleId?: string | null;
  vehiclePlate?: string | null;
  driverId?: string | null;
  driverName?: string | null;
  driverIqama?: string | null;
  operationsApproved?: number | null;
  payrollDeductionPosted?: number | null;
  linkedAdvanceOrDeductionId?: string | null;
  vehicleStatusBeforeAccident?: string | null;
  driverLiabilityAmount?: number | null;
  [key: string]: unknown;
}

const STAGES = ['reported', 'estimated', 'estimation_sent', 'in_maintenance', 'approved'] as const;
const STAGE_ACTIONS: Record<string, string> = {
  reported: 'ACCIDENT_REPORTED',
  estimated: 'ACCIDENT_ESTIMATED',
  estimation_sent: 'ACCIDENT_ESTIMATION_SENT',
  in_maintenance: 'ACCIDENT_MAINTENANCE_RECORDED',
  approved: 'ACCIDENT_OPERATIONS_APPROVED',
};

function asNumber(value: unknown, fallback = 0): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function boolInt(value: unknown): number {
  return value === true || value === 1 || value === '1' ? 1 : 0;
}

function asJson(value: unknown): string {
  if (Array.isArray(value)) return JSON.stringify(value.filter((item) => typeof item === 'string' && item));
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return JSON.stringify(parsed.filter((item) => typeof item === 'string' && item));
    } catch { return '[]'; }
  }
  return '[]';
}

function isoDayDistance(start?: unknown, end?: unknown): number {
  if (typeof start !== 'string' || !start || typeof end !== 'string' || !end) return 0;
  const first = Date.parse(start.slice(0, 10));
  const last = Date.parse(end.slice(0, 10));
  return Number.isFinite(first) && Number.isFinite(last) ? Math.max(0, Math.ceil((last - first) / 86400000)) : 0;
}

async function nextAccidentNumber(db: D1Database, year: number): Promise<string> {
  const row = await db.prepare("SELECT MAX(CAST(substr(accidentNumber, -4) AS INTEGER)) AS sequence FROM accidents WHERE accidentNumber LIKE ?")
    .bind(`ACC-${year}-%`).first<{ sequence?: number | null }>();
  return `ACC-${year}-${String(Number(row?.sequence || 0) + 1).padStart(4, '0')}`;
}

function normalizedAccident(
  existing: AccidentRow | null,
  body: Record<string, unknown>,
  id: string,
  accidentNumber: string,
  now: string,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...(existing || {}), ...body, id };
  const liabilityPercentage = Math.min(100, Math.max(0, asNumber(merged.liabilityPercentage, 100)));
  const sparePartsCost = Math.max(0, asNumber(merged.sparePartsCost));
  const maintenanceLaborCost = Math.max(0, asNumber(merged.maintenanceLaborCost));
  const totalRepairCost = sparePartsCost + maintenanceLaborCost;
  const insuranceCompensatedAmount = Math.max(0, asNumber(merged.insuranceCompensatedAmount));
  const workflowStage = STAGES.includes(String(merged.workflowStage) as typeof STAGES[number])
    ? String(merged.workflowStage) : 'reported';
  const operationsApproved = workflowStage === 'approved' || boolInt(merged.operationsApproved) ? 1 : 0;
  const downtimeStartDate = String(merged.downtimeStartDate || merged.attendedAt || merged.date || '').slice(0, 10) || null;
  const downtimeEndDate = operationsApproved
    ? String(merged.downtimeEndDate || now.slice(0, 10))
    : merged.downtimeEndDate ? String(merged.downtimeEndDate) : null;
  return {
    ...merged,
    id,
    accidentNumber: existing?.accidentNumber || accidentNumber,
    workflowStage: operationsApproved ? 'approved' : workflowStage,
    liabilityPercentage,
    insuranceClaimRequired: liabilityPercentage < 100 ? 1 : 0,
    insuranceClaimStatus: liabilityPercentage < 100
      ? (merged.insuranceClaimStatus && String(merged.insuranceClaimStatus) !== 'not_required'
          ? String(merged.insuranceClaimStatus) : 'pending')
      : 'not_required',
    sparePartsCost,
    maintenanceLaborCost,
    totalRepairCost,
    insuranceCompensatedAmount,
    driverLiabilityAmount: Math.round(Math.max(0, totalRepairCost - insuranceCompensatedAmount) * liabilityPercentage) / 100,
    estimationAmount: Math.max(0, asNumber(merged.estimationAmount || merged.estimatedCost)),
    estimationSent: boolInt(merged.estimationSent),
    operationsApproved,
    operationsApprovedById: operationsApproved ? (merged.operationsApprovedById || null) : null,
    operationsApprovedByName: operationsApproved ? (merged.operationsApprovedByName || null) : null,
    operationsApprovedAt: operationsApproved ? (merged.operationsApprovedAt || now) : null,
    payrollDeductionPosted: boolInt(existing?.payrollDeductionPosted),
    payrollInstallmentsCount: Math.max(1, Math.floor(asNumber(merged.payrollInstallmentsCount, 1))),
    accidentPhotoUrls: asJson(merged.accidentPhotoUrls || merged.photoUrls),
    afterRepairPhotoUrls: asJson(merged.afterRepairPhotoUrls),
    downtimeStartDate,
    downtimeEndDate,
    downtimeDays: downtimeEndDate ? isoDayDistance(downtimeStartDate, downtimeEndDate) : Math.max(0, Math.floor(asNumber(merged.downtimeDays))),
    createdAt: String(existing?.createdAt || merged.createdAt || now),
    updatedAt: now,
  };
}

function transitionStatements(db: D1Database, user: AuthenticatedUser, existing: AccidentRow | null, accident: Record<string, unknown>, now: string): D1PreparedStatement[] {
  const oldIndex = existing ? STAGES.indexOf(String(existing.workflowStage || 'reported') as typeof STAGES[number]) : -1;
  const newIndex = STAGES.indexOf(String(accident.workflowStage) as typeof STAGES[number]);
  const statements: D1PreparedStatement[] = [];
  for (const stage of STAGES.slice(Math.max(0, oldIndex + 1), newIndex + 1)) {
    const action = STAGE_ACTIONS[stage];
    if (!action) continue;
    statements.push(db.prepare(`INSERT INTO audit_logs
      (id, userId, userName, userRole, action, entityType, recordId, details, timestamp, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, 'accidents', ?, ?, ?, ?, ?)`)
      .bind(`audit-${String(accident.id)}-${stage}-${now}`, user.id, user.fullName || user.id, user.role, action,
        accident.id, `${stage}: ${String(accident.accidentNumber || accident.id)}`, now, now, now));
  }
  if (!existing && statements.length === 0) {
    statements.push(db.prepare(`INSERT INTO audit_logs
      (id, userId, userName, userRole, action, entityType, recordId, details, timestamp)
      VALUES (?, ?, ?, ?, 'ACCIDENT_REPORTED', 'accidents', ?, ?, ?)`)
      .bind(`audit-${String(accident.id)}-reported-${now}`, user.id, user.fullName || user.id, user.role,
        accident.id, `حادث جديد ${String(accident.accidentNumber || accident.id)}`, now));
  }
  return statements;
}

function attachmentStatements(db: D1Database, user: AuthenticatedUser, accident: Record<string, unknown>, now: string): D1PreparedStatement[] {
  const attachments: Array<{ key: string; title: string; url: unknown }> = [
    { key: 'najm', title: 'تقرير نجم / المرور', url: accident.najmDocUrl },
    { key: 'estimation', title: 'تقدير الأضرار', url: accident.estimationDocUrl },
    { key: 'parts-invoice', title: 'فاتورة قطع الغيار', url: accident.partsInvoiceDocUrl },
    { key: 'workshop-invoice', title: 'فاتورة الورشة', url: accident.workshopInvoiceDocUrl },
  ];
  let photos: string[] = [];
  try { photos = JSON.parse(String(accident.accidentPhotoUrls || '[]')); } catch { photos = []; }
  let afterPhotos: string[] = [];
  try { afterPhotos = JSON.parse(String(accident.afterRepairPhotoUrls || '[]')); } catch { afterPhotos = []; }
  photos.forEach((url, index) => attachments.push({ key: `accident-photo-${index}`, title: `صورة حادث ${index + 1}`, url }));
  afterPhotos.forEach((url, index) => attachments.push({ key: `after-repair-photo-${index}`, title: `صورة بعد الإصلاح ${index + 1}`, url }));
  return attachments.filter((item) => typeof item.url === 'string' && item.url).map((item) => {
    const id = `accident-doc-${String(accident.id)}-${item.key}`;
    const metadata = JSON.stringify({ accidentId: accident.id, accidentNumber: accident.accidentNumber, kind: item.key });
    return db.prepare(`INSERT INTO documents
      (id, title, docType, documentType, ownerType, ownerId, entityType, entityId, category, referenceNumber,
       fileUrl, uploadedAt, uploadedById, status, metadata, notes, createdAt, updatedAt)
      VALUES (?, ?, 'other', 'other', 'vehicle', ?, 'driver', ?, 'حوادث المركبات', ?, ?, ?, ?, 'active', ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET title = excluded.title, ownerId = excluded.ownerId, entityId = excluded.entityId,
       referenceNumber = excluded.referenceNumber, fileUrl = excluded.fileUrl, uploadedAt = excluded.uploadedAt,
       uploadedById = excluded.uploadedById, metadata = excluded.metadata, notes = excluded.notes, updatedAt = excluded.updatedAt`)
      .bind(id, item.title, String(accident.vehicleId || ''), String(accident.driverId || ''),
        String(accident.accidentNumber || accident.id), String(item.url), now, user.id, metadata,
        `مرفق حادث ${String(accident.accidentNumber || accident.id)}`, now, now);
  });
}

export async function ensureAccidentWorkflowSchema(db: D1Database): Promise<void> {
  const columns = (await db.prepare('PRAGMA table_info("accidents")').all<{ name: string }>()).results || [];
  if (!columns.length) {
    await db.prepare(`CREATE TABLE accidents (
      id TEXT PRIMARY KEY, driverId TEXT, vehicleId TEXT, date TEXT, time TEXT, location TEXT,
      severity TEXT, description TEXT, thirdPartyDetails TEXT, estimatedCost REAL,
      insuranceClaimStatus TEXT, actionsTaken TEXT, photoUrls TEXT, createdAt TEXT, updatedAt TEXT
    )`).run();
  }
  const required: Record<string, string> = {
    accidentNumber: 'TEXT', workflowStage: "TEXT DEFAULT 'reported'", attendedAt: 'TEXT', vehiclePlate: 'TEXT',
    driverName: 'TEXT', driverIqama: 'TEXT', najmReportNumber: 'TEXT', downtimeStartDate: 'TEXT', downtimeEndDate: 'TEXT',
    downtimeDays: 'INTEGER DEFAULT 0', liabilityPercentage: 'REAL DEFAULT 100', insuranceClaimRequired: 'INTEGER DEFAULT 0',
    insuranceCompany: 'TEXT', insuranceClaimNumber: 'TEXT', insuranceCompensatedAmount: 'REAL DEFAULT 0',
    insuranceCompensatedDate: 'TEXT', estimationDate: 'TEXT', estimationAmount: 'REAL DEFAULT 0',
    estimationSent: 'INTEGER DEFAULT 0', estimationSentAt: 'TEXT', maintenanceDate: 'TEXT', workshopName: 'TEXT',
    sparePartsDescription: 'TEXT', sparePartsCost: 'REAL DEFAULT 0', sparePartsType: 'TEXT',
    maintenanceLaborCost: 'REAL DEFAULT 0', totalRepairCost: 'REAL DEFAULT 0', linkedMaintenanceRecordId: 'TEXT',
    vehicleStatusBeforeAccident: 'TEXT', driverLiabilityAmount: 'REAL DEFAULT 0',
    payrollDeductionPosted: 'INTEGER DEFAULT 0', payrollDeductionMode: 'TEXT',
    payrollInstallmentsCount: 'INTEGER DEFAULT 1', linkedAdvanceOrDeductionId: 'TEXT', najmDocUrl: 'TEXT',
    accidentPhotoUrls: 'TEXT', estimationDocUrl: 'TEXT', partsInvoiceDocUrl: 'TEXT', workshopInvoiceDocUrl: 'TEXT',
    afterRepairPhotoUrls: 'TEXT', notes: 'TEXT', operationsApproved: 'INTEGER DEFAULT 0', operationsApprovedById: 'TEXT',
    operationsApprovedByName: 'TEXT', operationsApprovedAt: 'TEXT',
  };
  const actual = new Set((await db.prepare('PRAGMA table_info("accidents")').all<{ name: string }>()).results?.map((row) => row.name) || []);
  for (const [column, definition] of Object.entries(required)) {
    if (!actual.has(column)) {
      try { await db.prepare(`ALTER TABLE accidents ADD COLUMN "${column}" ${definition}`).run(); }
      catch (error) {
        const exists = (await db.prepare('PRAGMA table_info("accidents")').all<{ name: string }>()).results?.some((row) => row.name === column);
        if (!exists) throw error;
      }
    }
  }
  const maintenanceColumns = new Set((await db.prepare('PRAGMA table_info("maintenance_records")').all<{ name: string }>()).results?.map((row) => row.name) || []);
  if (maintenanceColumns.size && !maintenanceColumns.has('accidentId')) {
    try { await db.prepare('ALTER TABLE maintenance_records ADD COLUMN "accidentId" TEXT').run(); }
    catch (error) {
      const exists = (await db.prepare('PRAGMA table_info("maintenance_records")').all<{ name: string }>()).results?.some((row) => row.name === 'accidentId');
      if (!exists) throw error;
    }
  }
}

export async function saveAccidentWorkflow(
  db: D1Database,
  user: AuthenticatedUser,
  body: Record<string, unknown>,
  requestedId?: string,
): Promise<Record<string, unknown>> {
  await ensureAccidentWorkflowSchema(db);
  const id = requestedId || (typeof body.id === 'string' && body.id.trim() ? body.id.trim() : crypto.randomUUID());
  const existing = await db.prepare('SELECT * FROM accidents WHERE id = ?').bind(id).first<AccidentRow>();
  if (requestedId && !existing) throw new Error('سجل الحادث غير موجود');
  const approvalRequested = body.workflowStage === 'approved' || boolInt(body.operationsApproved) === 1;
  if (approvalRequested && !['admin', 'general_manager', 'operations_manager'].includes(user.role)) {
    throw new Error('اعتماد الحادث يتطلب صلاحية إدارة التشغيل');
  }
  if (approvalRequested) {
    body.operationsApprovedById = user.id;
    body.operationsApprovedByName = user.fullName || user.id;
    body.operationsApprovedAt = new Date().toISOString();
  }
  const now = new Date().toISOString();
  const year = Number(String(body.date || existing?.date || now.slice(0, 10)).slice(0, 4)) || new Date().getUTCFullYear();
  const accidentNumber = existing?.accidentNumber || await nextAccidentNumber(db, year);
  const accident = normalizedAccident(existing, body, id, accidentNumber, now);
  if (!accident.vehicleId || !accident.driverId) throw new Error('المركبة والمندوب مطلوبان لتسجيل الحادث');

  const vehicle = await db.prepare('SELECT id, plateNumber, status FROM vehicles WHERE id = ?').bind(accident.vehicleId)
    .first<{ id: string; plateNumber?: string; status?: string }>();
  if (!vehicle) throw new Error('المركبة المرتبطة بالحادث غير موجودة');
  if (!existing) {
    const openAccident = await db.prepare(`SELECT id FROM accidents
      WHERE vehicleId = ? AND id <> ? AND workflowStage <> 'approved' AND COALESCE(operationsApproved, 0) = 0 LIMIT 1`)
      .bind(accident.vehicleId, id).first<{ id: string }>();
    if (openAccident) throw new Error(`للمركبة حادث مفتوح بالفعل (${openAccident.id})؛ أكمل مساره قبل تسجيل حادث جديد`);
  }
  const driver = await db.prepare('SELECT id, fullName, iqamaNumber FROM drivers WHERE id = ?').bind(accident.driverId)
    .first<{ id: string; fullName?: string; iqamaNumber?: string }>();
  if (!driver) throw new Error('المندوب المرتبط بالحادث غير موجود');
  accident.vehiclePlate = String(accident.vehiclePlate || vehicle.plateNumber || '');
  accident.driverName = String(accident.driverName || driver.fullName || '');
  accident.driverIqama = String(accident.driverIqama || driver.iqamaNumber || '');
  const wasStoppedForAccident = Boolean(existing?.vehicleStatusBeforeAccident);
  if (!existing && boolInt(body.stopVehicle) === 1) {
    accident.vehicleStatusBeforeAccident = vehicle.status || 'available';
  } else if (!accident.vehicleStatusBeforeAccident && wasStoppedForAccident) {
    accident.vehicleStatusBeforeAccident = existing?.vehicleStatusBeforeAccident;
  }
  const needsMaintenanceRecord = (accident.workflowStage === 'in_maintenance' || accident.workflowStage === 'approved') &&
    Boolean(accident.workshopName) && (Number(accident.sparePartsCost) > 0 || Number(accident.maintenanceLaborCost) > 0);
  if (needsMaintenanceRecord) {
    accident.linkedMaintenanceRecordId = String(existing?.linkedMaintenanceRecordId ||
      accident.linkedMaintenanceRecordId || `maintenance-accident-${id}`);
  }

  const fields = Object.keys(accident).filter((key) => !['stopVehicle', 'restoreVehicleToService', 'postLiability'].includes(key));
  const columns = new Set((await db.prepare('PRAGMA table_info("accidents")').all<{ name: string }>()).results?.map((row) => row.name) || []);
  const safeFields = fields.filter((field) => columns.has(field));
  const safe = safeFields.map((field) => accident[field]);
  const insert = `INSERT INTO accidents (${safeFields.map((field) => `"${field}"`).join(', ')}) VALUES (${safeFields.map(() => '?').join(', ')})`;
  const upsert = `${insert} ON CONFLICT(id) DO UPDATE SET ${safeFields.filter((field) => field !== 'id').map((field) => `"${field}" = excluded."${field}"`).join(', ')}`;
  const statements: D1PreparedStatement[] = [db.prepare(upsert).bind(...safe)];

  const keepVehicleStopped = !approvalRequested && (
    (!existing && boolInt(body.stopVehicle) === 1) ||
    (Boolean(existing) && (wasStoppedForAccident || boolInt(body.stopVehicle) === 1))
  );
  if (keepVehicleStopped) {
    statements.push(db.prepare("UPDATE vehicles SET status = 'accident', updatedAt = ? WHERE id = ?").bind(now, accident.vehicleId));
  }
  if (approvalRequested && boolInt(body.restoreVehicleToService) === 1) {
    const previousStatus = String(accident.vehicleStatusBeforeAccident || 'available');
    const restoredStatus = ['active', 'available', 'assigned', 'in_operation'].includes(previousStatus) ? previousStatus : 'available';
    statements.push(db.prepare('UPDATE vehicles SET status = ?, updatedAt = ? WHERE id = ?')
      .bind(restoredStatus, now, accident.vehicleId));
  }
  if (needsMaintenanceRecord) {
    const maintenanceId = String(accident.linkedMaintenanceRecordId);
    statements.push(db.prepare(`INSERT INTO maintenance_records
      (id, vehicleId, driverId, driverName, date, maintenanceType, description, priority, estimatedCost,
       actualCost, cost, workshopName, status, completionDate, notes, accidentId, createdById, createdByName,
       createdByRole, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, 'صيانة حادث', ?, 'high', ?, ?, ?, ?, 'completed', ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET vehicleId = excluded.vehicleId, driverId = excluded.driverId,
       driverName = excluded.driverName, date = excluded.date, description = excluded.description,
       estimatedCost = excluded.estimatedCost, actualCost = excluded.actualCost, cost = excluded.cost,
       workshopName = excluded.workshopName, completionDate = excluded.completionDate, notes = excluded.notes,
       accidentId = excluded.accidentId, updatedAt = excluded.updatedAt`)
      .bind(maintenanceId, accident.vehicleId, accident.driverId, accident.driverName,
        String(accident.maintenanceDate || now.slice(0, 10)), `صيانة حادث ${accident.accidentNumber}`,
        accident.totalRepairCost, accident.totalRepairCost, accident.totalRepairCost, accident.workshopName,
        accident.maintenanceDate || now.slice(0, 10), accident.sparePartsDescription || accident.notes || '', id,
        user.id, user.fullName || user.id, user.role, String(existing?.createdAt || now), now));
  }
  if (existing?.linkedMaintenanceRecordId && !accident.linkedMaintenanceRecordId) accident.linkedMaintenanceRecordId = existing.linkedMaintenanceRecordId;

  const enteringMaintenance = existing?.workflowStage !== 'in_maintenance' && accident.workflowStage === 'in_maintenance';
  if (enteringMaintenance) {
    statements.push(db.prepare(`INSERT INTO notifications
      (id, targetRole, title, message, type, priority, isRead, link, createdAt, updatedAt)
      VALUES (?, 'operations_manager', ?, ?, 'accident', 'high', 0, 'accidents', ?, ?)
      ON CONFLICT(id) DO NOTHING`)
      .bind(`accident-approval-${id}`, `حادث ${String(accident.accidentNumber)} بانتظار الاعتماد`,
        `اكتملت صيانة المركبة ${String(accident.vehiclePlate)} وتحتاج إلى اعتماد إدارة التشغيل.`, now, now));
  }
  statements.push(...attachmentStatements(db, user, accident, now));
  statements.push(...transitionStatements(db, user, existing, accident, now));

  const hasExistingApprovalAudit = existing?.workflowStage === 'approved';
  if (approvalRequested && !hasExistingApprovalAudit) {
    accident.operationsApproved = 1;
  }
  await db.batch(statements);
  return await db.prepare('SELECT * FROM accidents WHERE id = ?').bind(id).first<Record<string, unknown>>() || accident;
}

export async function postAccidentLiability(
  db: D1Database,
  user: AuthenticatedUser,
  accidentId: string,
  body: Record<string, unknown>,
): Promise<{ id: string; installmentsCount: number }> {
  if (!['admin', 'general_manager', 'operations_manager'].includes(user.role)) {
    throw new Error('ترحيل تحمل الحادث يتطلب صلاحية الإدارة');
  }
  await ensureAccidentWorkflowSchema(db);
  const accident = await db.prepare('SELECT * FROM accidents WHERE id = ?').bind(accidentId).first<AccidentRow>();
  if (!accident) throw new Error('سجل الحادث غير موجود');
  if (Number(accident.operationsApproved) !== 1) throw new Error('يجب اعتماد إدارة التشغيل قبل الترحيل المالي');
  if (Number(accident.payrollDeductionPosted) === 1 && accident.linkedAdvanceOrDeductionId) {
    return { id: accident.linkedAdvanceOrDeductionId, installmentsCount: 0 };
  }
  const amount = Math.max(0, Number(accident.driverLiabilityAmount || 0));
  if (amount <= 0) throw new Error('لا يوجد مبلغ تحمل للترحيل');
  const mode = body.payrollDeductionMode === 'installments' ? 'installments' : 'single_deduction';
  const installmentsCount = mode === 'installments' ? Math.max(1, Math.floor(asNumber(body.payrollInstallmentsCount, 1))) : 1;
  const advanceId = `advance-accident-${accidentId}`;
  const now = new Date().toISOString();
  const monthlyInstallment = Math.round((amount / installmentsCount) * 100) / 100;
  await db.batch([
    db.prepare(`INSERT INTO driver_advances
      (id, advanceNumber, driverId, driverName, driverIqama, requestDate, amount, repaidAmount, remainingAmount,
       installmentsCount, monthlyInstallment, reason, status, approvalStatus, submittedById, submittedByName,
       submittedAt, approvedById, approvedByName, approvedByRole, approvedAt, disbursedDate, notes, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 'active', 'approved', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO NOTHING`)
      .bind(advanceId, `ADV-${String(accident.accidentNumber || accidentId)}`, accident.driverId, accident.driverName || '',
        accident.driverIqama || '', now.slice(0, 10), amount, amount, installmentsCount, monthlyInstallment,
        `تحمل حادث مركبة ${String(accident.vehiclePlate || '')} - ${String(accident.accidentNumber || accidentId)}`,
        user.id, user.fullName || user.id, now, user.id, user.fullName || user.id, user.role, now, now.slice(0, 10),
        mode, now, now),
    db.prepare(`UPDATE accidents SET payrollDeductionPosted = 1, payrollDeductionMode = ?, payrollInstallmentsCount = ?,
      linkedAdvanceOrDeductionId = ?, updatedAt = ? WHERE id = ? AND COALESCE(payrollDeductionPosted, 0) = 0`)
      .bind(mode, installmentsCount, advanceId, now, accidentId),
    db.prepare(`INSERT INTO audit_logs
      (id, userId, userName, userRole, action, entityType, recordId, details, timestamp, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, 'ACCIDENT_LIABILITY_POSTED', 'accidents', ?, ?, ?, ?, ?)`)
      .bind(`audit-${accidentId}-liability-${now}`, user.id, user.fullName || user.id, user.role, accidentId,
        `ترحيل ${amount} ر.س إلى ${advanceId}`, now, now, now),
  ]);
  return { id: advanceId, installmentsCount };
}
