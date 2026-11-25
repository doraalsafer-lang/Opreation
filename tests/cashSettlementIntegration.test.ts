import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { onRequestGet, onRequestPost, onRequestPut, onRequestDelete } from '../functions/api/[[route]]';
import { signSessionToken } from '../functions/_shared/auth';
import { CashSettlementRecord, Driver, FreelancerRental } from '../src/types';
import { approvedCashShortage, resolveRentalDriverId } from '../src/utils/cashSettlementIntegration';

test('only approved shortages for the selected driver and month count', () => {
  const rows = [
    { driverId: 'd1', date: '2026-10-01', status: 'approved', difference: -50 },
    { driverId: 'd1', date: '2026-10-02', status: 'pending', difference: -200 },
    { driverId: 'd1', date: '2026-10-03', status: 'disputed', difference: -300 },
    { driverId: 'd1', date: '2026-10-04', status: 'rejected', difference: -400 },
    { driverId: 'd1', date: '2026-10-05', status: 'approved', difference: 10 },
    { driverId: 'd1', date: '2026-11-01', status: 'approved', difference: -20 },
    { driverId: 'd2', date: '2026-10-01', status: 'approved', difference: -90 },
  ] as CashSettlementRecord[];
  assert.equal(approvedCashShortage(rows, 'd1', '2026-10'), 50);
  assert.equal(approvedCashShortage(rows, 'd1'), 70);
  assert.equal(approvedCashShortage(rows, 'd2', '2026-11'), 0);
});

test('legacy rentals link only by an unambiguous identity when no driver id is stored', () => {
  const drivers = [{ id: 'd1', iqamaNumber: '123' }, { id: 'd2', iqamaNumber: '456' }] as Driver[];
  const rental = { driverId: '', driverIqama: '123' } as FreelancerRental;
  assert.equal(resolveRentalDriverId(rental, drivers), 'd1');
  assert.equal(resolveRentalDriverId({ ...rental, driverId: 'missing' }, drivers), null);
  assert.equal(resolveRentalDriverId(rental, [...drivers, { id: 'd3', iqamaNumber: '123' } as Driver]), null);
});

test('payroll API enforces the monthly shortage and prevents duplicate and paid record deletion', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE users (id TEXT, role TEXT, status TEXT, fullName TEXT, isTemporaryPassword INTEGER);
    INSERT INTO users VALUES ('manager', 'general_manager', 'active', 'Manager', 0);
    INSERT INTO users VALUES ('supervisor', 'supervisor', 'active', 'Supervisor', 0);
    CREATE TABLE driver_payrolls (id TEXT PRIMARY KEY, driverId TEXT, month TEXT, status TEXT, advanceDeduction REAL DEFAULT 0, cashShortageDeduction REAL, grossEarnings REAL, totalDeductions REAL, createdAt TEXT, updatedAt TEXT);
    CREATE TABLE driver_advances (id TEXT PRIMARY KEY, driverId TEXT, status TEXT, requestDate TEXT, disbursedDate TEXT, amount REAL, remainingAmount REAL, repaidAmount REAL, monthlyInstallment REAL);
    CREATE TABLE cash_settlements (id TEXT PRIMARY KEY, driverId TEXT, date TEXT, status TEXT, difference REAL, notes TEXT, createdAt TEXT, updatedAt TEXT);
    CREATE TABLE violations (id TEXT PRIMARY KEY, driverId TEXT, date TEXT, status TEXT, amount REAL, deductedFromSalary INTEGER, notes TEXT, createdAt TEXT, updatedAt TEXT);
    CREATE TABLE payroll_advance_allocations (payrollId TEXT NOT NULL, advanceId TEXT NOT NULL, driverId TEXT NOT NULL, month TEXT NOT NULL, amount REAL NOT NULL, createdAt TEXT NOT NULL, PRIMARY KEY (payrollId, advanceId), UNIQUE (advanceId, month));
    CREATE TABLE payroll_deduction_items (id TEXT PRIMARY KEY, payrollId TEXT NOT NULL, driverId TEXT NOT NULL, month TEXT NOT NULL, kind TEXT NOT NULL, sourceId TEXT NOT NULL, amount REAL NOT NULL, paidAmount REAL NOT NULL DEFAULT 0, UNIQUE(payrollId, kind, sourceId));
    CREATE TABLE payroll_deduction_payments (id TEXT PRIMARY KEY, itemId TEXT NOT NULL, amount REAL NOT NULL, confirmedById TEXT NOT NULL, confirmedByName TEXT NOT NULL, confirmedAt TEXT NOT NULL);
    INSERT INTO violations (id, driverId, date, status, amount) VALUES ('old-fine', 'old-driver', '2025-01-01', 'unpaid', 20);
    CREATE TRIGGER payroll_deductions_v2_insert AFTER INSERT ON driver_payrolls BEGIN SELECT 1; END;
    CREATE TRIGGER payroll_deductions_v2_pay AFTER UPDATE ON driver_payrolls BEGIN SELECT 1; END;
    INSERT INTO cash_settlements (id, driverId, date, status, difference) VALUES ('s1', 'd1', '2026-10-02', 'approved', -50);
    INSERT INTO cash_settlements (id, driverId, date, status, difference) VALUES ('s2', 'd1', '2026-10-03', 'pending', -100);
  `);
  const db = {
    prepare(sql: string) {
      let params: any[] = [];
      return {
        bind(...args: any[]) { params = args; return this; },
        async first() { return sqlite.prepare(sql).get(...params) || null; },
        async all() { return { results: sqlite.prepare(sql).all(...params) }; },
        async run() { return { meta: { changes: Number(sqlite.prepare(sql).run(...params).changes) } }; },
      };
    },
    async batch(statements: { run(): Promise<unknown> }[]) {
      sqlite.exec('BEGIN');
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const env = { DB: db, AUTH_SECRET: 'test-secret-with-enough-length' };
  const token = await signSessionToken(env, { id: 'manager' });
  const migrationResponse = await onRequestGet({
    request: new Request('https://example.test/api/driver_payrolls', { headers: { Authorization: `Bearer ${token}` } }),
    env,
  });
  assert.equal(migrationResponse.status, 200);
  assert.ok(sqlite.prepare('PRAGMA table_info(driver_payrolls)').all().some((column) => column.name === 'violationDeduction'));
  const request = async (method: 'POST' | 'PUT' | 'DELETE', id: string, body?: object, table = 'driver_payrolls') => {
    const context = {
      request: new Request(`https://example.test/api/${table}${id ? `/${id}` : ''}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      env,
    };
    return (method === 'POST' ? onRequestPost : method === 'PUT' ? onRequestPut : onRequestDelete)(context);
  };
  const data = { id: 'p1', driverId: 'd1', month: '2026-10', status: 'draft', advanceDeduction: 0, cashShortageDeduction: 50, violationDeduction: 0, grossEarnings: 200, totalDeductions: 50 };
  assert.equal((await request('POST', '', { ...data, cashShortageDeduction: 150 })).status, 409);
  assert.equal(sqlite.prepare("SELECT approvalStatus FROM violations WHERE id = 'old-fine'").get()?.approvalStatus, 'approved');
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='trigger' AND name LIKE 'payroll_deductions_v2_%'").get()?.n, 0);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='trigger' AND name LIKE 'payroll_deductions_v3_%'").get()?.n, 2);
  assert.equal((await request('POST', '', { ...data, status: 'approved', grossEarnings: 40 })).status, 409);
  assert.equal((await request('POST', '', data)).status, 201);
  assert.equal((await request('POST', '', { ...data, id: 'p2' })).status, 409);
  assert.equal((await request('POST', '', { ...data, id: 'p2', month: '2026-11', cashShortageDeduction: 0 })).status, 201);
  assert.equal((await request('PUT', 'p2', { month: '2026-10', cashShortageDeduction: 50 })).status, 409);
  sqlite.exec("UPDATE cash_settlements SET difference = -75 WHERE status = 'approved'");
  assert.equal((await request('POST', '', { id: 'v1', driverId: 'd1', date: '2026-10-10', status: 'unpaid', amount: 30, deductedFromSalary: false }, 'violations')).status, 201);
  assert.equal(sqlite.prepare("SELECT approvalStatus FROM violations WHERE id = 'v1'").get()?.approvalStatus, 'pending');
  assert.equal((await request('PUT', 'p1', { status: 'approved', cashShortageDeduction: 75, violationDeduction: 30, totalDeductions: 105 })).status, 409);
  assert.equal((await request('PUT', 'p1', { status: 'approved', cashShortageDeduction: 75, violationDeduction: 0, totalDeductions: 75 })).status, 200);
  const supervisorToken = await signSessionToken(env, { id: 'supervisor' });
  const supervisorApproval = await onRequestPut({
    request: new Request('https://example.test/api/violations/v1', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${supervisorToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ approvalStatus: 'approved' }),
    }),
    env,
  });
  assert.equal(supervisorApproval.status, 403);
  const supervisorDelete = await onRequestDelete({
    request: new Request('https://example.test/api/violations/v1', {
      method: 'DELETE', headers: { Authorization: `Bearer ${supervisorToken}` },
    }),
    env,
  });
  assert.equal(supervisorDelete.status, 403);
  assert.equal((await request('PUT', 'v1', { approvalStatus: 'approved', amount: 40 }, 'violations')).status, 400);
  assert.equal((await request('PUT', 'v1', { approvalStatus: 'approved' }, 'violations')).status, 200);
  assert.equal((await request('PUT', 'v1', { approvalStatus: 'approved' }, 'violations')).status, 409);
  assert.equal(sqlite.prepare("SELECT approvedById FROM violations WHERE id = 'v1'").get()?.approvedById, 'manager');
  assert.equal(sqlite.prepare("SELECT status FROM violations WHERE id = 'v1'").get()?.status, 'unpaid');
  assert.equal((await request('PUT', 'v1', { amount: 35 }, 'violations')).status, 200);
  assert.equal(sqlite.prepare("SELECT approvalStatus FROM violations WHERE id = 'v1'").get()?.approvalStatus, 'pending');
  assert.equal(sqlite.prepare("SELECT approvedById FROM violations WHERE id = 'v1'").get()?.approvedById, null);
  assert.equal((await request('PUT', 'v1', { amount: 30 }, 'violations')).status, 200);
  assert.equal((await request('PUT', 'v1', { approvalStatus: 'approved' }, 'violations')).status, 200);
  assert.equal((await request('PUT', 'p1', { status: 'paid', cashShortageDeduction: 75 }, 'driver_payrolls')).status, 409);
  assert.equal((await request('PUT', 'p1', { status: 'paid', cashShortageDeduction: 50 })).status, 409);
  assert.equal((await request('PUT', 'p1', { status: 'approved', cashShortageDeduction: 75, violationDeduction: 30, totalDeductions: 105, grossEarnings: 40 })).status, 409);
  assert.equal((await request('PUT', 'p1', { status: 'paid', cashShortageDeduction: 75, violationDeduction: 30, totalDeductions: 105 })).status, 200);
  const fineItem = sqlite.prepare("SELECT id FROM payroll_deduction_items WHERE payrollId = 'p1' AND kind = 'violation' AND sourceId = 'v1'").get();
  assert.ok(fineItem);
  const unauthorizedPayment = await onRequestPost({
    request: new Request('https://example.test/api/payroll_deduction_payments', {
      method: 'POST',
      headers: { Authorization: `Bearer ${supervisorToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'unauthorized', itemId: fineItem.id, amount: 10 }),
    }),
    env,
  });
  assert.equal(unauthorizedPayment.status, 403);
  assert.equal(sqlite.prepare("SELECT status FROM violations WHERE id = 'v1'").get()?.status, 'unpaid');
  assert.equal((await request('POST', '', { id: 'invalid-payment', itemId: fineItem.id, amount: true }, 'payroll_deduction_payments')).status, 400);
  assert.equal((await request('POST', '', { id: 'fine-partial', itemId: fineItem.id, amount: 10 }, 'payroll_deduction_payments')).status, 201);
  assert.equal(sqlite.prepare('SELECT paidAmount FROM payroll_deduction_items WHERE id = ?').get(fineItem.id)?.paidAmount, 10);
  assert.equal(sqlite.prepare("SELECT status FROM violations WHERE id = 'v1'").get()?.status, 'unpaid');
  assert.equal((await request('PUT', 'p1', { status: 'draft' })).status, 409);
  assert.equal((await request('PUT', 'p1', { violationDeduction: 0 })).status, 409);
  assert.equal((await request('DELETE', 'p1')).status, 409);
  assert.equal((await request('POST', '', { id: 'v2', driverId: 'd1', date: '2026-10-11', status: 'unpaid', amount: 50 }, 'violations')).status, 409);
  assert.equal((await request('POST', '', { id: 'v2', driverId: 'd1', date: '2026-10-11', amount: 50 }, 'violations')).status, 409);
  assert.equal((await request('POST', '', { id: 'v2', driverId: 'd1', date: '2026-10-11', status: 'under_appeal', amount: 50 }, 'violations')).status, 201);
  assert.equal((await request('PUT', 'v2', { status: 'unpaid' }, 'violations')).status, 409);
  assert.equal((await request('PUT', 'v1', { status: 'paid' }, 'violations')).status, 200);
  assert.equal((await request('DELETE', 'v1', undefined, 'violations')).status, 409);
  assert.equal((await request('PUT', 'v1', { approvalStatus: 'pending' }, 'violations')).status, 400);
  assert.equal((await request('PUT', 'v1', { status: 'unpaid' }, 'violations')).status, 200);
  assert.equal((await request('PUT', 'v1', { status: null }, 'violations')).status, 400);
  assert.equal((await request('PUT', 'v1', { amount: 40 }, 'violations')).status, 409);
  assert.equal((await request('PUT', 'v1', { notes: 'reviewed' }, 'violations')).status, 200);
  assert.equal((await request('DELETE', 'v1', undefined, 'violations')).status, 409);
  assert.equal((await request('DELETE', 'v2', undefined, 'violations')).status, 200);
  assert.equal((await request('POST', '', { id: 's3', driverId: 'd1', date: '2026-10-04', status: 'approved', difference: -10 }, 'cash_settlements')).status, 409);
  assert.equal((await request('POST', '', { id: 's3', driverId: 'd1', date: '2026-10-04', status: 'pending', difference: -10 }, 'cash_settlements')).status, 201);
  assert.equal((await request('PUT', 's3', { status: 'approved' }, 'cash_settlements')).status, 409);
  assert.equal((await request('PUT', 's1', { difference: -100 }, 'cash_settlements')).status, 409);
  assert.equal((await request('PUT', 's1', { notes: 'reviewed' }, 'cash_settlements')).status, 200);
  assert.equal((await request('DELETE', 's1', undefined, 'cash_settlements')).status, 409);
  assert.equal((await request('DELETE', 's3', undefined, 'cash_settlements')).status, 200);
  sqlite.exec(`INSERT INTO driver_advances (id, driverId, status, approvalStatus, requestDate, amount, remainingAmount, repaidAmount, monthlyInstallment)
    VALUES ('a1', 'd1', 'active', 'approved', '2026-09-01', 120, 120, 0, 50)`);
  assert.equal((await request('PUT', 'p2', { status: 'paid', advanceDeduction: 40, totalDeductions: 40 })).status, 409);
  assert.equal(sqlite.prepare("SELECT remainingAmount FROM driver_advances WHERE id = 'a1'").get()?.remainingAmount, 120);
  assert.equal((await request('PUT', 'p2', { status: 'paid', advanceDeduction: 50, totalDeductions: 50 })).status, 200);
  assert.equal(sqlite.prepare("SELECT remainingAmount FROM driver_advances WHERE id = 'a1'").get()?.remainingAmount, 120);
  assert.equal((await request('PUT', 'p2', { status: 'paid' })).status, 200);
  assert.equal(sqlite.prepare("SELECT repaidAmount FROM driver_advances WHERE id = 'a1'").get()?.repaidAmount, 0);
  const item = sqlite.prepare("SELECT id FROM payroll_deduction_items WHERE payrollId = 'p2' AND kind = 'advance'").get();
  assert.ok(item);
  assert.equal((await request('POST', '', { id: 'payment-1', itemId: item.id, amount: 20 }, 'payroll_deduction_payments')).status, 201);
  assert.equal(sqlite.prepare("SELECT remainingAmount FROM driver_advances WHERE id = 'a1'").get()?.remainingAmount, 100);
  assert.equal((await request('POST', '', { id: 'payment-1', itemId: item.id, amount: 20 }, 'payroll_deduction_payments')).status, 200);
  assert.equal((await request('POST', '', { id: 'payment-1', itemId: item.id, amount: 21 }, 'payroll_deduction_payments')).status, 409);
  assert.equal(sqlite.prepare("SELECT remainingAmount FROM driver_advances WHERE id = 'a1'").get()?.remainingAmount, 100);
  assert.equal((await request('POST', '', { id: 'payment-2', itemId: item.id, amount: 30 }, 'payroll_deduction_payments')).status, 201);
  assert.equal(sqlite.prepare("SELECT repaidAmount FROM driver_advances WHERE id = 'a1'").get()?.repaidAmount, 50);
  assert.equal((await request('POST', '', { id: 'payment-3', itemId: item.id, amount: 1 }, 'payroll_deduction_payments')).status, 409);
  assert.equal((await request('PUT', String(item.id), { paidAmount: 0 }, 'payroll_deduction_items')).status, 403);
  assert.equal((await request('DELETE', String(item.id), undefined, 'payroll_deduction_items')).status, 403);
  assert.equal((await request('PUT', 'p2', { advanceDeduction: 0 })).status, 409);
  assert.equal((await request('PUT', 'a1', { remainingAmount: 120 }, 'driver_advances')).status, 409);
  assert.equal((await request('DELETE', 'a1', undefined, 'driver_advances')).status, 409);
  sqlite.close();
});

test('violation edits do not depend on advances schema, while payroll reports missing sources safely', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE users (id TEXT, role TEXT, status TEXT, fullName TEXT, isTemporaryPassword INTEGER);
    INSERT INTO users VALUES ('manager', 'general_manager', 'active', 'Manager', 0);
    CREATE TABLE driver_payrolls (id TEXT PRIMARY KEY, driverId TEXT, month TEXT, status TEXT);
    CREATE TABLE violations (id TEXT PRIMARY KEY, driverId TEXT, date TEXT, status TEXT, amount REAL, notes TEXT, updatedAt TEXT);
    INSERT INTO violations VALUES ('v1', 'd1', '2026-10-10', 'unpaid', 30, '', '');
    INSERT INTO violations VALUES ('v2', 'd1', '2026-10-11', 'unpaid', 20, '', '');
    INSERT INTO violations VALUES ('v3', 'd1', '2026-09-11', 'unpaid', 40, '', '');
    INSERT INTO driver_payrolls VALUES ('paid', 'd1', '2026-09', 'paid');
  `);
  const db = {
    prepare(sql: string) {
      let params: any[] = [];
      return {
        bind(...args: any[]) { params = args; return this; },
        async first() { return sqlite.prepare(sql).get(...params) || null; },
        async all() { return { results: sqlite.prepare(sql).all(...params) }; },
        async run() { return { meta: { changes: Number(sqlite.prepare(sql).run(...params).changes) } }; },
      };
    },
    async batch(statements: { run(): Promise<unknown> }[]) {
      sqlite.exec('BEGIN');
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const env = { DB: db, AUTH_SECRET: 'test-secret-with-enough-length' };
  const token = await signSessionToken(env, { id: 'manager' });
  const call = (method: 'GET' | 'PUT' | 'DELETE', path: string, body?: object) => {
    const request = new Request(`https://example.test/api/${path}`, {
      method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const context = { request, env };
    return (method === 'GET' ? onRequestGet : method === 'PUT' ? onRequestPut : onRequestDelete)(context);
  };
  const diagnostic = await call('GET', 'payroll_schema_status');
  assert.equal(diagnostic.status, 200);
  const diagnosticBody: unknown = await diagnostic.json();
  assert.ok(diagnosticBody && typeof diagnosticBody === 'object' && 'tables' in diagnosticBody && Array.isArray(diagnosticBody.tables));
  assert.equal(diagnosticBody.tables.length, 7);
  assert.ok(diagnosticBody.tables.some((table: { name: string; status: string }) => table.name === 'driver_advances' && table.status === 'missing'));
  assert.ok(diagnosticBody.tables.some((table: { name: string; status: string }) => table.name === 'driver_payrolls' && table.status === 'incomplete'));
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name='payroll_deduction_items'").get()?.n, 0);
  assert.equal((await call('PUT', 'violations/v1', { amount: 35 })).status, 200);
  sqlite.exec('CREATE TABLE payroll_advance_allocations (legacy TEXT)');
  assert.equal((await call('PUT', 'violations/v1', { notes: 'تمت المراجعة' })).status, 200);
  assert.equal((await call('DELETE', 'violations/v2')).status, 200);
  assert.equal((await call('DELETE', 'violations/v3')).status, 409);
  assert.equal((await call('GET', 'driver_payrolls')).status, 200);
  const malformedLedger = await call('GET', 'payroll_advance_allocations');
  assert.equal(malformedLedger.status, 409);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name='driver_advances'").get()?.n, 0);
  const missingAdvances = await call('GET', 'driver_advances?validatePayrollSchema=1');
  assert.equal(missingAdvances.status, 409);
  const missingAdvancesBody: unknown = await missingAdvances.json();
  assert.ok(missingAdvancesBody && typeof missingAdvancesBody === 'object' && 'error' in missingAdvancesBody && typeof missingAdvancesBody.error === 'string');
  assert.match(missingAdvancesBody.error, /driver_advances.*غير موجود/);
  const missingCash = await call('GET', 'cash_settlements?validatePayrollSchema=1');
  assert.equal(missingCash.status, 409);
  const missingCashBody: unknown = await missingCash.json();
  assert.ok(missingCashBody && typeof missingCashBody === 'object' && 'error' in missingCashBody && typeof missingCashBody.error === 'string');
  assert.match(missingCashBody.error, /cash_settlements.*غير موجود/);
  sqlite.exec(`
    CREATE TABLE driver_advances (id TEXT, driverId TEXT, status TEXT, requestDate TEXT, amount REAL, remainingAmount REAL, repaidAmount REAL, notes TEXT);
    INSERT INTO driver_advances VALUES ('old-a', 'd1', 'active', '2026-01-01', 100, 80, 20, '');
  `);
  const missingColumn = await call('GET', 'driver_advances?validatePayrollSchema=1');
  assert.equal(missingColumn.status, 409);
  const missingColumnBody: unknown = await missingColumn.json();
  assert.ok(missingColumnBody && typeof missingColumnBody === 'object' && 'error' in missingColumnBody && typeof missingColumnBody.error === 'string');
  assert.match(missingColumnBody.error, /driver_advances.*monthlyInstallment/);
  assert.ok(sqlite.prepare('PRAGMA table_info(driver_advances)').all().some((column) => column.name === 'disbursedDate'));
  assert.equal(sqlite.prepare("SELECT remainingAmount FROM driver_advances WHERE id='old-a'").get()?.remainingAmount, 80);
  assert.equal((await call('GET', 'driver_advances')).status, 200);
  sqlite.exec('ALTER TABLE driver_advances ADD COLUMN monthlyInstallment REAL; UPDATE driver_advances SET monthlyInstallment=40; DROP TABLE payroll_advance_allocations;');
  assert.equal((await call('PUT', 'driver_advances/old-a', { notes: 'مراجعة' })).status, 200);
  assert.equal(sqlite.prepare("SELECT remainingAmount FROM driver_advances WHERE id='old-a'").get()?.remainingAmount, 80);
  assert.equal(sqlite.prepare("SELECT notes FROM driver_advances WHERE id='old-a'").get()?.notes, 'مراجعة');
  sqlite.close();
});
