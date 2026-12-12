import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { ensurePayrollAdvanceSchema, ensurePayrollGuardSchema } from '../functions/_shared/payrollAdvances';
import { eligibleAdvanceInstallment, hasUntrackedAdvancePayroll } from '../src/utils/advancePayroll';
import { apiFetch, fetchCollection, fetchCollectionStrict, invalidateCache } from '../src/services/dataService';
import { inspectPayrollSchema } from '../src/services/payrollSchemaService';
import type { DriverAdvanceRecord, DriverPayrollRecord, PayrollDeductionItem } from '../src/types';

function sqliteAdapter(sqlite: DatabaseSync, failAfter?: number): D1Database {
  const adapter = {
    prepare(sql: string) {
      return {
        async first() { return sqlite.prepare(sql).get() || null; },
        async all() { return { results: sqlite.prepare(sql).all() }; },
        async run() { sqlite.exec(sql); },
      };
    },
    async batch(statements: { run(): Promise<void> }[]) {
      sqlite.exec('BEGIN');
      try {
        for (let index = 0; index < statements.length; index++) {
          if (index === failAfter) throw new Error('injected migration failure');
          await statements[index].run();
        }
        sqlite.exec('COMMIT');
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return adapter as unknown as D1Database;
}

test('upgrading payroll triggers rolls back the old triggers if installation fails', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE driver_payrolls (id TEXT, driverId TEXT, month TEXT, status TEXT);
    CREATE TABLE payroll_advance_allocations (payrollId TEXT, advanceId TEXT, driverId TEXT, month TEXT, amount REAL, createdAt TEXT);
    CREATE TABLE payroll_deduction_items (id TEXT, payrollId TEXT, driverId TEXT, month TEXT, kind TEXT, sourceId TEXT, amount REAL, paidAmount REAL);
    CREATE TABLE payroll_deduction_payments (id TEXT, itemId TEXT, amount REAL, confirmedById TEXT, confirmedByName TEXT, confirmedAt TEXT);
    CREATE TRIGGER payroll_deductions_v2_insert AFTER INSERT ON driver_payrolls BEGIN SELECT 1; END;
    CREATE TRIGGER payroll_deductions_v2_pay AFTER UPDATE ON driver_payrolls BEGIN SELECT 1; END;
  `);
  await assert.rejects(ensurePayrollAdvanceSchema(sqliteAdapter(sqlite, 5), new Set()), /injected migration failure/);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='trigger' AND name LIKE 'payroll_deductions_v2_%'").get()?.n, 2);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='trigger' AND name LIKE 'payroll_deductions_v3_%'").get()?.n, 0);
  sqlite.close();
});

test('missing historical ledgers are not silently recreated when payroll triggers already exist', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE driver_payrolls (id TEXT, driverId TEXT, month TEXT, status TEXT);
    CREATE TRIGGER payroll_deductions_v3_insert AFTER INSERT ON driver_payrolls BEGIN SELECT 1; END;
  `);
  await assert.rejects(ensurePayrollGuardSchema(sqliteAdapter(sqlite)), /payroll_advance_allocations.*مفقود/);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='payroll_advance_allocations'").get()?.n, 0);
  sqlite.close();
});

test('source guards do not depend on unrelated missing advance ledgers', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE driver_payrolls (id TEXT, driverId TEXT, month TEXT, status TEXT);
    CREATE TABLE payroll_deduction_items (kind TEXT, sourceId TEXT);
    CREATE TRIGGER payroll_deductions_v3_insert AFTER INSERT ON driver_payrolls BEGIN SELECT 1; END;
  `);
  const db = sqliteAdapter(sqlite);
  await ensurePayrollGuardSchema(db, 'source');
  await assert.rejects(ensurePayrollGuardSchema(db), /payroll_advance_allocations.*مفقود/);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='payroll_advance_allocations'").get()?.n, 0);
  sqlite.close();
});

test('new payroll foreign keys reject non-unique legacy parent IDs before creating tables', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('CREATE TABLE driver_payrolls (id TEXT, driverId TEXT, month TEXT, status TEXT)');
  await assert.rejects(ensurePayrollGuardSchema(sqliteAdapter(sqlite)), /driver_payrolls.*فريداً/);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='payroll_deduction_items'").get()?.n, 0);
  sqlite.exec(`
    CREATE UNIQUE INDEX payroll_id_unique ON driver_payrolls(id);
    CREATE TABLE payroll_deduction_items (id TEXT, payrollId TEXT, driverId TEXT, month TEXT, kind TEXT, sourceId TEXT, amount REAL, paidAmount REAL);
  `);
  await assert.rejects(ensurePayrollGuardSchema(sqliteAdapter(sqlite)), /payroll_deduction_items.*فريداً/);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name='payroll_deduction_payments'").get()?.n, 0);
  sqlite.close();
});

test('advance eligibility includes older active loans and caps the final installment', () => {
  const advance = {
    driverId: 'd1', approvalStatus: 'approved', status: 'active', requestDate: '2026-01-01',
    remainingAmount: 30, monthlyInstallment: 50,
  } as DriverAdvanceRecord;
  assert.equal(eligibleAdvanceInstallment(advance, 'd1', '2026-03'), 30);
  assert.equal(eligibleAdvanceInstallment({ ...advance, remainingAmount: 0 }, 'd1', '2026-03'), 0);
  assert.equal(eligibleAdvanceInstallment({ ...advance, status: 'paid' }, 'd1', '2026-03'), 0);
  assert.equal(eligibleAdvanceInstallment({ ...advance, approvalStatus: 'pending' }, 'd1', '2026-03'), 0);
  assert.equal(eligibleAdvanceInstallment({ ...advance, disbursedDate: '2026-04-01' }, 'd1', '2026-03'), 0);
  assert.equal(eligibleAdvanceInstallment(advance, 'd2', '2026-03'), 0);
  assert.equal(eligibleAdvanceInstallment({ ...advance, id: 'a1', remainingAmount: 100 }, 'd1', '2026-03', [
    { kind: 'advance', sourceId: 'a1', amount: 80, paidAmount: 10 } as PayrollDeductionItem,
  ]), 30);
  assert.equal(hasUntrackedAdvancePayroll([{ driverId: 'd1', status: 'paid', advanceDeduction: 20 }] as DriverPayrollRecord[], 'd1'), true);
  assert.equal(hasUntrackedAdvancePayroll([{ driverId: 'd1', status: 'paid', advanceDeduction: 20, advanceAllocationsRecorded: 1 }] as DriverPayrollRecord[], 'd1'), false);
});

test('critical deduction reads reject errors and invalid responses instead of returning zero', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ error: 'database unavailable' }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    });
    await assert.rejects(fetchCollectionStrict('driver_advances'), /database unavailable/);
    globalThis.fetch = async () => new Response(JSON.stringify({ records: [] }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
    await assert.rejects(fetchCollectionStrict('driver_advances'), /غير صالحة/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('a synchronous collection fetch failure does not poison later retries', async () => {
  const originalFetch = globalThis.fetch;
  const originalError = console.error;
  invalidateCache('driver_advances');
  try {
    console.error = () => {};
    globalThis.fetch = () => { throw new Error('network unavailable'); };
    assert.deepEqual(await fetchCollection('driver_advances'), []);
    globalThis.fetch = async () => new Response(JSON.stringify([{ id: 'advance-1' }]), {
      headers: { 'Content-Type': 'application/json' },
    });
    assert.deepEqual(await fetchCollection('driver_advances'), [{ id: 'advance-1' }]);
  } finally {
    globalThis.fetch = originalFetch;
    console.error = originalError;
    invalidateCache('driver_advances');
  }
});

test('financial and shift mutations invalidate related cached collections, including aliases', async () => {
  const originalFetch = globalThis.fetch;
  const counts = new Map<string, number>();
  const cases: Array<[string, string[]]> = [
    ['driver_advances', ['driver_payrolls', 'payroll_deduction_items', 'payroll_advance_allocations']],
    ['violations', ['driver_payrolls', 'payroll_deduction_items']],
    ['fuel', ['driver_payrolls', 'payroll_deduction_items', 'vehicles']],
    ['settlements', ['driver_payrolls', 'payroll_deduction_items']],
    ['shifts', ['vehicles', 'drivers', 'attendance']],
    ['rented_accounts', ['freelancer_rentals', 'freelancer_payments', 'freelancer_entitlements']],
  ];
  try {
    globalThis.fetch = async (input, init) => {
      if (init?.method === 'POST') return new Response('{}', { status: 201 });
      const path = String(input).split('/').pop()!;
      const count = (counts.get(path) || 0) + 1;
      counts.set(path, count);
      return new Response(JSON.stringify([{ id: `${path}-${count}` }]));
    };
    for (const [source, targets] of cases) {
      invalidateCache();
      for (const target of targets) await fetchCollection(target);
      await apiFetch(`/api/${source}`, { method: 'POST' });
      for (const target of targets) {
        const before = counts.get(target)!;
        await fetchCollection(target);
        assert.equal(counts.get(target), before + 1, `${source} must invalidate ${target}`);
      }
    }
  } finally {
    globalThis.fetch = originalFetch;
    invalidateCache();
  }
});

test('payroll schema inspection reports missing fields and rejects invalid responses', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (input) => {
      assert.match(String(input), /payroll_schema_status/);
      return new Response(JSON.stringify({ tables: [
        { name: 'driver_advances', status: 'incomplete', missingColumns: ['monthlyInstallment'] },
      ] }), { headers: { 'Content-Type': 'application/json' } });
    };
    assert.deepEqual(await inspectPayrollSchema(), [
      { name: 'driver_advances', status: 'incomplete', missingColumns: ['monthlyInstallment'] },
    ]);
    globalThis.fetch = async () => new Response(JSON.stringify({ tables: [
      { name: 'driver_advances', status: 'ready', missingColumns: ['monthlyInstallment'] },
    ] }), { headers: { 'Content-Type': 'application/json' } });
    await assert.rejects(inspectPayrollSchema(), /غير صالحة/);
    globalThis.fetch = async () => new Response(JSON.stringify({ error: 'database unavailable' }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    });
    await assert.rejects(inspectPayrollSchema(), /database unavailable/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('payroll reserves deductions without paying them; partial confirmations update only the selected source', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE driver_advances (id TEXT PRIMARY KEY, driverId TEXT, approvalStatus TEXT, status TEXT,
      requestDate TEXT, approvedAt TEXT, disbursedDate TEXT, remainingAmount REAL, repaidAmount REAL, monthlyInstallment REAL);
    CREATE TABLE driver_payrolls (id TEXT PRIMARY KEY, driverId TEXT, month TEXT, status TEXT,
      advanceDeduction REAL, advanceAllocationsRecorded INTEGER DEFAULT 0, fuelExcessDeduction REAL DEFAULT 0);
    CREATE TABLE cash_settlements (id TEXT, driverId TEXT, date TEXT, status TEXT, difference REAL);
    CREATE TABLE violations (id TEXT, driverId TEXT, date TEXT, status TEXT, amount REAL, approvalStatus TEXT DEFAULT 'approved');
    INSERT INTO driver_advances VALUES ('a1', 'd1', 'approved', 'active', '2026-01-01', NULL, NULL, 120, 0, 50);
    INSERT INTO driver_advances VALUES ('a2', 'd1', 'approved', 'active', '2026-02-01', NULL, NULL, 20, 0, 50);
    INSERT INTO driver_advances VALUES ('future', 'd1', 'approved', 'active', '2026-05-01', NULL, NULL, 100, 0, 50);
    INSERT INTO cash_settlements VALUES ('cash', 'd1', '2026-03-05', 'approved', -10);
    INSERT INTO violations (id, driverId, date, status, amount) VALUES ('fine', 'd1', '2026-03-06', 'unpaid', 15);
    INSERT INTO violations VALUES ('pending-fine', 'd1', '2026-03-06', 'unpaid', 500, 'pending');
  `);
  const db = sqliteAdapter(sqlite);
  await ensurePayrollAdvanceSchema(db, new Set(['fuelExcessDeduction']));
  assert.throws(() => sqlite.exec("INSERT INTO driver_payrolls VALUES ('p1','d1','2026-03','paid',50,0,5)"), /تغيرت أقساط/);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM payroll_deduction_items').get()?.n, 0);
  assert.equal(sqlite.prepare("SELECT remainingAmount FROM driver_advances WHERE id='a1'").get()?.remainingAmount, 120);
  sqlite.exec("INSERT INTO driver_payrolls VALUES ('p1','d1','2026-03','approved',70,0,5)");
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM payroll_deduction_items').get()?.n, 0);
  sqlite.exec("UPDATE driver_payrolls SET status='paid' WHERE id='p1'");
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM payroll_deduction_items').get()?.n, 5);
  assert.deepEqual({ ...sqlite.prepare("SELECT remainingAmount, repaidAmount, status FROM driver_advances WHERE id='a1'").get() },
    { remainingAmount: 120, repaidAmount: 0, status: 'active' });
  assert.deepEqual({ ...sqlite.prepare("SELECT remainingAmount, status FROM driver_advances WHERE id='a2'").get() },
    { remainingAmount: 20, status: 'active' });
  sqlite.exec("UPDATE driver_payrolls SET status='paid' WHERE id='p1'");
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM payroll_deduction_items').get()?.n, 5);
  const item = sqlite.prepare("SELECT id FROM payroll_deduction_items WHERE kind='advance' AND sourceId='a1'").get();
  assert.ok(item);
  const pay = sqlite.prepare("INSERT INTO payroll_deduction_payments VALUES (?, ?, ?, 'manager', 'Manager', 'now')");
  pay.run('pay1', item.id, 20);
  assert.deepEqual({ ...sqlite.prepare("SELECT remainingAmount, repaidAmount, status FROM driver_advances WHERE id='a1'").get() },
    { remainingAmount: 100, repaidAmount: 20, status: 'partially_paid' });
  assert.throws(() => pay.run('too-much', item.id, 31), /المبلغ غير صالح/);
  assert.equal(sqlite.prepare("SELECT paidAmount FROM payroll_deduction_items WHERE id=?").get(item.id)?.paidAmount, 20);
  pay.run('pay2', item.id, 30);
  assert.equal(sqlite.prepare("SELECT remainingAmount FROM driver_advances WHERE id='a1'").get()?.remainingAmount, 70);
  assert.equal(sqlite.prepare("SELECT status FROM violations WHERE id='fine'").get()?.status, 'unpaid');
  sqlite.exec("INSERT INTO driver_payrolls VALUES ('p2','d1','2026-04','approved',50,0,0)");
  sqlite.exec("UPDATE driver_payrolls SET status='paid' WHERE id='p2'");
  assert.equal(sqlite.prepare("SELECT remainingAmount FROM driver_advances WHERE id='a1'").get()?.remainingAmount, 70);
  assert.throws(() => sqlite.exec("INSERT INTO driver_payrolls VALUES ('old','d1','2026-02','paid',20,0,0)"), /شهر أقدم/);
  sqlite.exec("INSERT INTO driver_payrolls VALUES ('legacy','d2','2026-01','approved',25,0,0)");
  sqlite.exec('DROP TRIGGER payroll_deductions_v3_pay');
  sqlite.exec("UPDATE driver_payrolls SET status='paid' WHERE id='legacy'");
  sqlite.exec('DROP TRIGGER payroll_deductions_v3_insert');
  await ensurePayrollAdvanceSchema(db, new Set(['fuelExcessDeduction']));
  sqlite.exec("INSERT INTO driver_payrolls VALUES ('no-loans','d2','2026-02','paid',0,0,0)");
  sqlite.exec("INSERT INTO driver_advances VALUES ('a3','d2','approved','active','2026-02-01',NULL,NULL,50,0,50)");
  assert.throws(() => sqlite.exec("INSERT INTO driver_payrolls VALUES ('blocked','d2','2026-03','paid',50,0,0)"), /مراجعة يدوية/);
  assert.equal(sqlite.prepare("SELECT remainingAmount FROM driver_advances WHERE id='a3'").get()?.remainingAmount, 50);
  sqlite.exec("INSERT INTO driver_advances VALUES ('fraction','d3','approved','active','2026-01-01',NULL,NULL,0.3,0,0.3)");
  sqlite.exec("INSERT INTO driver_payrolls VALUES ('p3','d3','2026-03','paid',0.3,0,0)");
  const fraction = sqlite.prepare("SELECT id FROM payroll_deduction_items WHERE sourceId='fraction'").get();
  assert.ok(fraction);
  pay.run('fraction-1', fraction.id, 0.1);
  pay.run('fraction-2', fraction.id, 0.2);
  assert.deepEqual({ ...sqlite.prepare("SELECT remainingAmount, repaidAmount, status FROM driver_advances WHERE id='fraction'").get() },
    { remainingAmount: 0, repaidAmount: 0.3, status: 'paid' });
  sqlite.close();
});

test('legacy migration is atomic and never changes historical balances or treats them as confirmed', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE driver_advances (id TEXT PRIMARY KEY, driverId TEXT, approvalStatus TEXT, status TEXT,
      requestDate TEXT, approvedAt TEXT, disbursedDate TEXT, remainingAmount REAL, repaidAmount REAL, monthlyInstallment REAL);
    CREATE TABLE driver_payrolls (id TEXT PRIMARY KEY, driverId TEXT, month TEXT, status TEXT,
      advanceDeduction REAL, advanceAllocationsRecorded INTEGER DEFAULT 0);
    CREATE TABLE cash_settlements (id TEXT, driverId TEXT, date TEXT, status TEXT, difference REAL);
    CREATE TABLE violations (id TEXT, driverId TEXT, date TEXT, status TEXT, amount REAL, approvalStatus TEXT DEFAULT 'approved');
    CREATE TABLE payroll_advance_allocations (payrollId TEXT, advanceId TEXT, driverId TEXT, month TEXT, amount REAL, createdAt TEXT);
    INSERT INTO driver_advances VALUES ('old-a', 'd1', 'approved', 'partially_paid', '2026-01-01', NULL, NULL, 70, 30, 30);
    INSERT INTO driver_payrolls VALUES ('old-p', 'd1', '2026-01', 'paid', 30, 1);
    INSERT INTO payroll_advance_allocations VALUES ('old-p', 'old-a', 'd1', '2026-01', 30, 'old');
    CREATE TRIGGER payroll_advance_allocation_apply AFTER INSERT ON payroll_advance_allocations BEGIN
      UPDATE driver_advances SET remainingAmount = remainingAmount - NEW.amount WHERE id = NEW.advanceId;
    END;
    CREATE TRIGGER payroll_advance_on_insert AFTER INSERT ON driver_payrolls BEGIN SELECT 1; END;
    CREATE TRIGGER payroll_advance_on_pay AFTER UPDATE ON driver_payrolls BEGIN SELECT 1; END;
  `);
  await assert.rejects(ensurePayrollAdvanceSchema(sqliteAdapter(sqlite, 2), new Set()), /injected/);
  assert.ok(sqlite.prepare("SELECT name FROM sqlite_master WHERE name='payroll_advance_allocation_apply'").get());
  assert.equal(sqlite.prepare("SELECT name FROM sqlite_master WHERE name='payroll_deduction_items'").get(), undefined);
  await ensurePayrollAdvanceSchema(sqliteAdapter(sqlite), new Set());
  assert.equal(sqlite.prepare("SELECT name FROM sqlite_master WHERE name='payroll_advance_allocation_apply'").get(), undefined);
  assert.equal(sqlite.prepare("SELECT remainingAmount FROM driver_advances WHERE id='old-a'").get()?.remainingAmount, 70);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM payroll_deduction_items').get()?.n, 0);
  assert.throws(() => sqlite.exec("INSERT INTO driver_payrolls VALUES ('new-p','d1','2026-02','paid',30,0)"), /مراجعة يدوية/);
  assert.equal(sqlite.prepare("SELECT remainingAmount FROM driver_advances WHERE id='old-a'").get()?.remainingAmount, 70);
  sqlite.close();
});
