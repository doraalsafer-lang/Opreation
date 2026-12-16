import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { postAccidentLiability, saveAccidentWorkflow } from '../functions/_shared/accidentWorkflow';
import type { AuthenticatedUser } from '../functions/_shared/auth';

function sqliteAdapter(sqlite: DatabaseSync): D1Database {
  function statement(sql: string, params: any[] = []): any {
    const run = async () => {
      const result = sqlite.prepare(sql).run(...params);
      return { success: true, meta: { changes: result.changes } };
    };
    return {
      bind: (...values: any[]) => statement(sql, values),
      first: async () => sqlite.prepare(sql).get(...params) || null,
      all: async () => ({ results: sqlite.prepare(sql).all(...params) }),
      run,
    };
  }
  return {
    prepare: (sql: string) => statement(sql),
    async batch(statements: Array<{ run(): Promise<unknown> }>) {
      sqlite.exec('BEGIN');
      try {
        const results = [];
        for (const item of statements) results.push(await item.run());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  } as unknown as D1Database;
}

function setup() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE vehicles (id TEXT PRIMARY KEY, plateNumber TEXT, status TEXT, updatedAt TEXT);
    CREATE TABLE drivers (id TEXT PRIMARY KEY, fullName TEXT, iqamaNumber TEXT);
    CREATE TABLE accidents (
      id TEXT PRIMARY KEY, driverId TEXT, vehicleId TEXT, date TEXT, time TEXT, location TEXT,
      severity TEXT, description TEXT, thirdPartyDetails TEXT, estimatedCost REAL,
      insuranceClaimStatus TEXT, actionsTaken TEXT, photoUrls TEXT, createdAt TEXT, updatedAt TEXT
    );
    CREATE TABLE maintenance_records (
      id TEXT PRIMARY KEY, vehicleId TEXT, driverId TEXT, driverName TEXT, date TEXT,
      maintenanceType TEXT, description TEXT, priority TEXT, estimatedCost REAL, actualCost REAL,
      cost REAL, workshopName TEXT, status TEXT, completionDate TEXT, notes TEXT, accidentId TEXT,
      createdById TEXT, createdByName TEXT, createdByRole TEXT, createdAt TEXT, updatedAt TEXT
    );
    CREATE TABLE documents (
      id TEXT PRIMARY KEY, title TEXT, docType TEXT, documentType TEXT, ownerType TEXT, ownerId TEXT,
      entityType TEXT, entityId TEXT, category TEXT, referenceNumber TEXT, fileUrl TEXT, uploadedAt TEXT,
      uploadedById TEXT, status TEXT, metadata TEXT, notes TEXT, createdAt TEXT, updatedAt TEXT
    );
    CREATE TABLE notifications (
      id TEXT PRIMARY KEY, targetRole TEXT, title TEXT, message TEXT, type TEXT, priority TEXT,
      isRead INTEGER, link TEXT, createdAt TEXT, updatedAt TEXT
    );
    CREATE TABLE audit_logs (
      id TEXT PRIMARY KEY, userId TEXT, userName TEXT, userRole TEXT, action TEXT,
      entityType TEXT, recordId TEXT, details TEXT, timestamp TEXT, createdAt TEXT, updatedAt TEXT
    );
    CREATE TABLE driver_advances (
      id TEXT PRIMARY KEY, advanceNumber TEXT, driverId TEXT, driverName TEXT, driverIqama TEXT,
      requestDate TEXT, amount REAL, repaidAmount REAL, remainingAmount REAL, installmentsCount INTEGER,
      monthlyInstallment REAL, reason TEXT, status TEXT, approvalStatus TEXT, submittedById TEXT,
      submittedByName TEXT, submittedAt TEXT, approvedById TEXT, approvedByName TEXT, approvedByRole TEXT,
      approvedAt TEXT, disbursedDate TEXT, notes TEXT, createdAt TEXT, updatedAt TEXT
    );
    INSERT INTO vehicles (id, plateNumber, status) VALUES ('v1', 'ABC-123', 'active');
    INSERT INTO drivers (id, fullName, iqamaNumber) VALUES ('d1', 'مندوب اختبار', '1000000000');
  `);
  return { sqlite, db: sqliteAdapter(sqlite) };
}

const manager = {
  id: 'u1', role: 'operations_manager', fullName: 'مدير التشغيل', status: 'active',
} as AuthenticatedUser;

test('accident workflow synchronizes vehicle, maintenance, documents, approval and liability idempotently', async () => {
  const { sqlite, db } = setup();
  try {
    const reported = await saveAccidentWorkflow(db, manager, {
      id: 'a1', workflowStage: 'reported', vehicleId: 'v1', driverId: 'd1', date: '2026-12-01',
      attendedAt: '2026-12-01T10:00', severity: 'moderate', liabilityPercentage: 50,
      insuranceClaimStatus: 'pending', stopVehicle: true,
    });
    assert.equal(reported.accidentNumber, 'ACC-2026-0001');
    assert.equal(reported.vehicleStatusBeforeAccident, 'active');
    assert.equal(sqlite.prepare('SELECT status FROM vehicles WHERE id = ?').get('v1')?.status, 'accident');
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action = 'ACCIDENT_REPORTED'").get()?.count, 1);

    await saveAccidentWorkflow(db, manager, {
      workflowStage: 'in_maintenance', maintenanceDate: '2026-12-03', workshopName: 'ورشة الاختبار',
      sparePartsDescription: 'صدام أمامي', sparePartsCost: 600, maintenanceLaborCost: 400,
      partsInvoiceDocUrl: 'https://files.example/parts.pdf', estimationAmount: 1000,
      estimationDate: '2026-12-02', estimationSent: 1,
    }, 'a1');
    const linked = sqlite.prepare('SELECT linkedMaintenanceRecordId, totalRepairCost, driverLiabilityAmount FROM accidents WHERE id = ?').get('a1');
    assert.equal(linked?.totalRepairCost, 1000);
    assert.equal(linked?.driverLiabilityAmount, 500);
    assert.ok(linked?.linkedMaintenanceRecordId);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM maintenance_records WHERE accidentId = 'a1'").get()?.count, 1);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM documents WHERE category = 'حوادث المركبات'").get()?.count, 1);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM notifications WHERE targetRole = 'operations_manager'").get()?.count, 1);

    await saveAccidentWorkflow(db, manager, {
      workflowStage: 'in_maintenance', maintenanceDate: '2026-12-03', workshopName: 'ورشة الاختبار',
      sparePartsDescription: 'صدام أمامي محدث', sparePartsCost: 650, maintenanceLaborCost: 400,
    }, 'a1');
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM maintenance_records WHERE accidentId = 'a1'").get()?.count, 1);
    assert.equal(sqlite.prepare("SELECT maintenanceType, workshopName FROM maintenance_records WHERE accidentId = 'a1'").get()?.maintenanceType, 'صيانة حادث');
    assert.equal(sqlite.prepare("SELECT maintenanceType, workshopName FROM maintenance_records WHERE accidentId = 'a1'").get()?.workshopName, 'ورشة الاختبار');

    await saveAccidentWorkflow(db, manager, {
      workflowStage: 'approved', operationsApproved: 1, restoreVehicleToService: true,
      insuranceCompensatedAmount: 50, notes: 'تم الإصلاح',
    }, 'a1');
    assert.equal(sqlite.prepare('SELECT status FROM vehicles WHERE id = ?').get('v1')?.status, 'active');
    assert.equal(sqlite.prepare('SELECT operationsApproved FROM accidents WHERE id = ?').get('a1')?.operationsApproved, 1);
    assert.ok(Number(sqlite.prepare('SELECT downtimeDays FROM accidents WHERE id = ?').get('a1')?.downtimeDays) > 0);

    const first = await postAccidentLiability(db, manager, 'a1', {
      payrollDeductionMode: 'installments', payrollInstallmentsCount: 2,
    });
    const second = await postAccidentLiability(db, manager, 'a1', {
      payrollDeductionMode: 'installments', payrollInstallmentsCount: 2,
    });
    assert.equal(first.id, second.id);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM driver_advances WHERE id = ?").get(first.id)?.count, 1);
    assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action = 'ACCIDENT_LIABILITY_POSTED'").get()?.count, 1);
    assert.equal(sqlite.prepare('SELECT payrollDeductionPosted FROM accidents WHERE id = ?').get('a1')?.payrollDeductionPosted, 1);
  } finally { sqlite.close(); }
});
