import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { onRequestGet, onRequestPost, onRequestPut, onRequestDelete } from '../functions/api/[[route]]';
import { signSessionToken } from '../functions/_shared/auth';

test('fuel records adjust cards atomically and allow final approval by authorized managers', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, fullName TEXT, role TEXT, status TEXT, isTemporaryPassword INTEGER);
    INSERT INTO users VALUES ('gm', 'Manager', 'general_manager', 'active', 0),
      ('op', 'Operator', 'operations_manager', 'active', 0),
      ('sup', 'Supervisor', 'supervisor', 'active', 0),
      ('sh', 'Reader', 'stakeholder', 'active', 0);
    CREATE TABLE fuel_records (id TEXT PRIMARY KEY, driverId TEXT, vehicleId TEXT, date TEXT,
      chipId TEXT, totalCost REAL, totalAmount REAL, gasStation TEXT, odometer REAL, createdAt TEXT, updatedAt TEXT,
      fuelRevision INTEGER DEFAULT 0);
    CREATE TABLE fuel_chips (id TEXT PRIMARY KEY, driverId TEXT, currentMonthSpent REAL, currentDaySpent REAL,
      monthlyQuota REAL, status TEXT, balance REAL CHECK (balance <= 1000), remainingBalance REAL);
    INSERT INTO fuel_chips VALUES ('c1', 'd1', 0, 0, 100, 'active', 500, 500),
      ('c2', 'd1', 0, 0, 100, 'active', 500, 500),
      ('c3', 'd2', 0, 0, 100, 'active', 500, 500),
      ('c4', 'd1', 0, 0, 100, 'active', 500, 500),
      ('c5', 'd3', 0, 0, 100, 'active', 500, 500);
    CREATE TABLE vehicles (id TEXT PRIMARY KEY, currentOdometer REAL, currentMileage REAL, lastFuelDate TEXT);
    CREATE TABLE drivers (id TEXT PRIMARY KEY, fullName TEXT, status TEXT);
    INSERT INTO drivers VALUES ('d1', 'Driver', 'active');
    INSERT INTO vehicles VALUES ('v1', 100, 100, NULL), ('v2', 50, 50, NULL);
    INSERT INTO fuel_records (id, driverId, vehicleId, date, totalCost, gasStation)
      VALUES ('old', 'd1', 'v1', '2020-01-01', 12, 'Old station'),
             ('old-cash', 'd2', 'v1', '2020-01-01', 15, 'Cash'),
             ('old-race', 'd2', 'v1', '2020-01-01', 15, 'Cash'),
             ('old-reassigned', 'd1', 'v1', '2020-01-01', 10, 'Station');
    INSERT INTO fuel_records (id, driverId, vehicleId, date, chipId, totalCost, gasStation)
      VALUES ('old-linked', 'd1', 'v1', '2020-01-01', 'c4', 15, 'Station');
  `);
  const db = {
    prepare(sql: string) {
      let params: SQLInputValue[] = [];
      return {
        bind(...args: SQLInputValue[]) { params = args; return this; },
        async first() { return sqlite.prepare(sql).get(...params) || null; },
        async all() { return { results: sqlite.prepare(sql).all(...params) }; },
        async run() { return { meta: { changes: Number(sqlite.prepare(sql).run(...params).changes) } }; },
      };
    },
  };
  const env = { DB: db, AUTH_SECRET: 'test-secret-with-enough-length' };
  const tokens: Record<string, string> = {};
  for (const id of ['gm', 'op', 'sup', 'sh']) tokens[id] = await signSessionToken(env, { id, role: 'general_manager' });
  const request = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, user: string, body?: object) => {
    const request = new Request(`https://example.test/api/${path}`, {
      method,
      headers: { Authorization: `Bearer ${tokens[user]}`, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const handler = method === 'GET' ? onRequestGet : method === 'POST' ? onRequestPost : method === 'PUT' ? onRequestPut : onRequestDelete;
    return handler({ request, env });
  };
  const card = (id: string) => sqlite.prepare('SELECT * FROM fuel_chips WHERE id = ?').get(id) as Record<string, number | string>;
  const record = (id: string) => sqlite.prepare('SELECT * FROM fuel_records WHERE id = ?').get(id) as Record<string, string | number | null>;
  const today = new Date().toISOString().slice(0, 10);
  const newRecord = { id: 'r1', date: `${today} 12:00`, driverId: 'd1', vehicleId: 'v1', chipId: 'c1', totalCost: 40, gasStation: 'A', odometer: 120 };

  assert.equal((await request('POST', 'drivers/d1/availability', 'op', { status: 'inactive' })).status, 403);
  assert.equal((await request('POST', 'drivers/d1/availability', 'gm', { status: 'inactive' })).status, 200);
  assert.equal((sqlite.prepare("SELECT status FROM drivers WHERE id = 'd1'").get() as { status: string }).status, 'inactive');
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM fuel_records WHERE driverId = 'd1'").get() as { n: number }).n, 3);
  assert.equal((await request('POST', 'drivers/d1/availability', 'gm', { status: 'active' })).status, 200);

  const c1BeforeLegacyEdit = card('c1').balance;
  sqlite.prepare(`INSERT INTO fuel_records (id, driverId, vehicleId, date, chipId, totalCost, fuelRevision)
    VALUES ('legacy-empty-chip', 'd1', 'v1', '2020-01-01 09:00', '', 10, NULL)`).run();
  assert.equal((await request('PUT', 'fuel_records/legacy-empty-chip', 'op', {
    gasStation: 'Updated', chipId: '', date: '2020-01-01',
    periodStart: '2019-12-25', periodEnd: '2020-01-01',
    expectedFuelRevision: 0, expectedUpdatedAt: null,
  })).status, 200);
  assert.equal(record('legacy-empty-chip').fuelRevision, 1);
  assert.equal(record('legacy-empty-chip').gasStation, 'Updated');
  assert.equal(record('legacy-empty-chip').periodStart, '2019-12-25');
  assert.equal(card('c1').balance, c1BeforeLegacyEdit);
  assert.equal((await request('PUT', 'fuel_records/legacy-empty-chip', 'op', {
    date: '2020-01-02', periodStart: '2020-01-01', periodEnd: '2020-01-02', chipId: '', expectedFuelRevision: 1,
  })).status, 409);

  assert.equal((await request('PUT', 'fuel_records/old', 'op', { gasStation: 'New station', chipId: '' })).status, 200);
  assert.equal((await request('PUT', 'fuel_records/old', 'op', { totalCost: 10 })).status, 409);
  assert.equal((await request('DELETE', 'fuel_records/old', 'gm')).status, 409);
  assert.equal((await request('PUT', 'fuel_chips/c1', 'op', { driverId: 'd2' })).status, 409);
  assert.equal((await request('DELETE', 'fuel_chips/c1', 'gm')).status, 409);
  assert.equal(record('old').approvalStatus, null);
  const reconciliation = {
    confirmed: true, expectedRecordRevision: record('old').fuelRevision, chipId: 'c4',
    expectedChipVersion: card('c4').fuelVersion, monthSpent: 0, daySpent: 0, balance: 488, remainingBalance: 488,
  };
  assert.equal((await request('POST', 'fuel_records/old/reconcile', 'sup', reconciliation)).status, 403);
  assert.equal((await request('POST', 'fuel_records/old/reconcile', 'sh', reconciliation)).status, 403);
  assert.equal((await request('POST', 'fuel_records/old/reconcile', 'gm', { ...reconciliation, confirmed: false })).status, 400);
  assert.equal((await request('POST', 'fuel_records/old/reconcile', 'gm', { ...reconciliation, balance: -1 })).status, 400);
  assert.equal((await request('POST', 'fuel_records/old/reconcile', 'gm', { ...reconciliation, expectedChipVersion: 999 })).status, 409);
  assert.equal(record('old').chipId, null);
  assert.equal(card('c4').balance, 500);
  assert.equal((await request('POST', 'fuel_records/old/reconcile', 'op', reconciliation)).status, 201);
  assert.equal(record('old').chipId, 'c4');
  assert.equal(record('old').fuelAccountingVersion, 1);
  assert.equal(card('c4').balance, 488);
  assert.equal((sqlite.prepare("SELECT reconciledById FROM fuel_reconciliations WHERE recordId = 'old'").get() as { reconciledById: string }).reconciledById, 'op');
  assert.equal((await request('PUT', 'fuel_records/old', 'op', { totalCost: 10 })).status, 200);
  assert.equal(card('c4').balance, 490);
  assert.equal((await request('PUT', 'fuel_records/old', 'op', {
    date: '2020-01-03', periodStart: '2020-01-01', periodEnd: '2020-01-03', totalCost: 10,
    expectedFuelRevision: record('old').fuelRevision,
  })).status, 200);
  assert.equal(record('old').periodEnd, '2020-01-03');
  assert.equal(card('c4').balance, 490);
  assert.equal((await request('POST', 'fuel_records/old/reconcile', 'gm', reconciliation)).status, 409);
  const linkedReconciliation = {
    ...reconciliation, expectedRecordRevision: 0, expectedChipVersion: card('c4').fuelVersion,
    balance: 475, remainingBalance: 475,
  };
  assert.equal((await request('PUT', 'fuel_chips/c4', 'op', { status: 'suspended' })).status, 200);
  assert.equal((await request('POST', 'fuel_records/old-linked/reconcile', 'gm', linkedReconciliation)).status, 409);
  assert.equal(card('c4').balance, 490);
  linkedReconciliation.expectedChipVersion = card('c4').fuelVersion;
  assert.equal((await request('POST', 'fuel_records/old-linked/reconcile', 'gm', { ...linkedReconciliation, chipId: null, expectedChipVersion: null, monthSpent: null, daySpent: null, balance: null, remainingBalance: null })).status, 409);
  assert.equal((await request('POST', 'fuel_records/old-linked/reconcile', 'gm', linkedReconciliation)).status, 201);
  assert.equal((await request('PUT', 'fuel_records/old-linked', 'op', { totalCost: 10 })).status, 200);
  assert.equal(card('c4').balance, 480);
  const cashReconciliation = {
    confirmed: true, expectedRecordRevision: 0, chipId: null, expectedChipVersion: null,
    monthSpent: null, daySpent: null, balance: null, remainingBalance: null,
  };
  assert.equal((await request('POST', 'fuel_records/old-race/reconcile', 'gm', {
    ...cashReconciliation, chipId: 'c3', expectedChipVersion: card('c3').fuelVersion,
    monthSpent: 0, daySpent: 0, balance: 1200, remainingBalance: 500,
  })).status, 500);
  assert.equal(record('old-race').fuelAccountingVersion, 0);
  assert.equal(record('old-race').chipId, null);
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS count FROM fuel_reconciliations WHERE recordId = 'old-race'").get() as { count: number }).count, 0);
  sqlite.prepare("UPDATE fuel_records SET fuelRevision = NULL WHERE id = 'old-cash'").run();
  assert.equal((await request('POST', 'fuel_records/old-cash/reconcile', 'gm', cashReconciliation)).status, 201);
  assert.equal((await request('PUT', 'fuel_records/old-cash', 'op', { totalCost: 12 })).status, 200);
  const race = await Promise.all([
    request('POST', 'fuel_records/old-race/reconcile', 'gm', cashReconciliation),
    request('POST', 'fuel_records/old-race/reconcile', 'gm', cashReconciliation),
  ]);
  assert.deepEqual(race.map((response) => response.status).sort(), [201, 409]);
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS count FROM fuel_reconciliations WHERE recordId = 'old-race'").get() as { count: number }).count, 1);
  assert.equal((await request('POST', 'fuel_records/old-reassigned/reconcile', 'gm', {
    ...cashReconciliation, chipId: 'c3', expectedChipVersion: card('c3').fuelVersion,
    monthSpent: 0, daySpent: 0, balance: 500, remainingBalance: 500,
  })).status, 201);
  assert.equal(record('old-reassigned').chipId, 'c3');

  const historical = { ...newRecord, id: 'historical', date: '2000-01-01', chipId: '', historicalRecorded: true, historicalCardId: 'c1', totalCost: 600 };
  assert.equal((await request('POST', 'fuel_records', 'sup', historical)).status, 403);
  assert.equal((await request('POST', 'fuel_records', 'op', { ...historical, date: today })).status, 400);
  assert.equal((await request('POST', 'fuel_records', 'op', { ...historical, historicalCardId: 'c3' })).status, 409);
  assert.equal((await request('POST', 'fuel_records', 'op', historical)).status, 201);
  assert.equal(record('historical').historicalRecorded, 1);
  assert.equal(record('historical').historicalCardId, 'c1');
  assert.equal(record('historical').chipId, null);
  assert.equal(card('c1').balance, 500);
  assert.equal((await request('PUT', 'fuel_records/historical', 'op', { totalCost: 700, chipId: '', historicalRecorded: true, historicalCardId: 'c1' })).status, 200);
  assert.equal(card('c1').balance, 500);
  assert.equal((await request('PUT', 'fuel_records/historical', 'op', { chipId: 'c1' })).status, 409);
  assert.equal((await request('PUT', 'fuel_records/historical', 'op', { driverId: 'd2' })).status, 409);
  assert.equal((await request('PUT', 'fuel_records/historical', 'op', { date: today })).status, 409);
  assert.equal((await request('PUT', 'fuel_records/historical', 'op', { vehicleId: 'v2' })).status, 409);
  assert.equal((await request('DELETE', 'fuel_records/historical', 'op')).status, 200);
  assert.equal(card('c1').balance, 500);

  const period = {
    ...newRecord, id: 'period', periodStart: '2020-01-01', periodEnd: today, date: today,
    totalCost: 30, quotaStatus: 'fully_claimed', shiftId: 'shift', isAbnormal: true,
  };
  assert.equal((await request('POST', 'fuel_records', 'op', { ...period, periodStart: '2020-02-30' })).status, 400);
  assert.equal((await request('POST', 'fuel_records', 'op', { ...period, periodStart: '9999-01-01' })).status, 400);
  assert.equal((await request('POST', 'fuel_records', 'op', { ...period, periodEnd: '2020-01-02' })).status, 400);
  assert.equal((await request('POST', 'fuel_records', 'op', { ...period, periodEnd: null })).status, 400);
  assert.equal((await request('POST', 'fuel_records', 'op', period)).status, 201);
  assert.equal(record('period').periodStart, '2020-01-01');
  assert.equal(record('period').periodEnd, today);
  assert.equal(record('period').quotaStatus, null);
  assert.equal(record('period').shiftId, '');
  assert.equal(card('c1').balance, 470);
  assert.equal(card('c1').currentMonthSpent, 30);
  assert.equal(card('c1').currentDaySpent, 30);
  assert.equal((await request('PUT', 'fuel_records/period', 'op', { periodEnd: '2020-01-02' })).status, 400);
  assert.equal((await request('PUT', 'fuel_records/period', 'op', { totalCost: 50, periodStart: '2020-01-02' })).status, 200);
  assert.equal(card('c1').balance, 450);
  assert.equal(card('c1').currentMonthSpent, 50);
  assert.equal(card('c1').currentDaySpent, 50);
  assert.equal((await request('PUT', 'fuel_records/period', 'op', {
    periodStart: '2020-01-02', periodEnd: '2020-01-31', date: '2020-01-31',
  })).status, 200);
  assert.equal(card('c1').balance, 450);
  assert.equal(card('c1').currentMonthSpent, 0);
  assert.equal(card('c1').currentDaySpent, 0);
  assert.equal((await request('DELETE', 'fuel_records/period', 'gm')).status, 200);
  assert.equal(card('c1').balance, 500);
  assert.equal(card('c1').currentMonthSpent, 0);
  assert.equal(card('c1').currentDaySpent, 0);

  sqlite.exec(`CREATE TRIGGER reject_test_odometer BEFORE UPDATE ON vehicles
    WHEN NEW.currentOdometer = 999 BEGIN SELECT RAISE(ABORT, 'odometer failure'); END`);
  assert.equal((await request('POST', 'fuel_records', 'op', { ...newRecord, id: 'failed', odometer: 999 })).status, 500);
  assert.equal(record('failed'), undefined);
  assert.equal(card('c1').balance, 500);
  sqlite.exec('DROP TRIGGER reject_test_odometer');
  assert.equal((await request('POST', 'fuel_records', 'op', { ...newRecord, approvalStatus: 'approved', approvedByName: 'forged' })).status, 201);
  assert.equal((sqlite.prepare("SELECT currentOdometer FROM vehicles WHERE id = 'v1'").get() as { currentOdometer: number }).currentOdometer, 120);
  assert.equal(record('r1').approvalStatus, 'pending');
  assert.equal(record('r1').approvedByName, null);
  assert.equal(card('c1').currentMonthSpent, 40);
  assert.equal(card('c1').currentDaySpent, 40);
  assert.equal(card('c1').balance, 460);
  assert.equal(card('c1').fuelVersion, 5);

  const version = record('r1').updatedAt;
  assert.equal((await request('PUT', 'fuel_records/r1', 'op', { totalCost: 60, chipId: 'c2', expectedUpdatedAt: version })).status, 200);
  assert.equal(card('c1').currentMonthSpent, 0);
  assert.equal(card('c1').balance, 500);
  assert.equal(card('c2').currentMonthSpent, 60);
  assert.equal(card('c2').currentDaySpent, 60);
  assert.equal(card('c2').balance, 440);
  assert.equal(record('r1').totalAmount, 60);
  assert.equal((await request('PUT', 'fuel_records/r1', 'op', { gasStation: 'stale', expectedFuelRevision: 0 })).status, 409);
  assert.equal((await request('PUT', 'fuel_records/r1', 'op', { chipId: 'c3' })).status, 409);
  assert.equal((await request('PUT', 'fuel_chips/c1', 'op', { currentMonthSpent: 0 })).status, 403);
  assert.equal((await request('PUT', 'fuel_records/r1', 'op', { vehicleId: 'v2', odometer: 200 })).status, 200);
  assert.equal((sqlite.prepare("SELECT currentOdometer FROM vehicles WHERE id = 'v2'").get() as { currentOdometer: number }).currentOdometer, 200);
  assert.equal((await request('PUT', 'fuel_records/r1', 'op', { odometer: 190 })).status, 200);
  assert.equal((sqlite.prepare("SELECT currentOdometer FROM vehicles WHERE id = 'v2'").get() as { currentOdometer: number }).currentOdometer, 200);
  assert.equal((await request('PUT', 'fuel_records/r1', 'sh', { gasStation: 'B' })).status, 403);
  assert.equal((await request('PUT', 'fuel_records/r1', 'sup', { approvalStatus: 'approved' })).status, 403);
  assert.equal((await request('PUT', 'fuel_records/r1', 'sh', { approvalStatus: 'approved' })).status, 403);
  assert.equal((await request('PUT', 'fuel_records/r1', 'gm', { approvalStatus: 'approved', expectedUpdatedAt: 'stale' })).status, 409);

  const afterEdit = record('r1').updatedAt;
  assert.equal((await request('PUT', 'fuel_records/r1', 'gm', { approvalStatus: 'approved', expectedUpdatedAt: afterEdit })).status, 200);
  assert.equal(record('r1').approvedById, 'gm');
  assert.equal(record('r1').approvedByName, 'Manager');
  assert.equal(record('r1').approvedByRole, 'general_manager');
  assert.ok(record('r1').approvedAt);
  assert.equal((await request('PUT', 'fuel_records/r1', 'gm', { totalCost: 70 })).status, 409);
  assert.equal((await request('DELETE', 'fuel_records/r1', 'sup')).status, 403);
  assert.equal((await request('DELETE', 'fuel_records/r1', 'sh')).status, 403);
  assert.equal((await request('DELETE', 'fuel_records/r1', 'gm')).status, 200);
  assert.equal(card('c2').currentMonthSpent, 0);
  assert.equal(card('c2').balance, 500);
  assert.equal((await request('DELETE', 'fuel_chips/c2', 'gm')).status, 409);
  assert.equal((await request('DELETE', 'fuel_chips/c2', 'op')).status, 409);

  assert.equal((await request('POST', 'fuel_records', 'op', { ...newRecord, id: 'ops-approved', chipId: null })).status, 201);
  assert.equal((await request('PUT', 'fuel_records/ops-approved', 'op', { approvalStatus: 'approved', approvedByName: 'Forged' })).status, 400);
  assert.equal((await request('PUT', 'fuel_records/ops-approved', 'op', { approvalStatus: 'approved', expectedFuelRevision: 999 })).status, 409);
  assert.equal((await request('PUT', 'fuel_records/ops-approved', 'op', {
    approvalStatus: 'approved', expectedFuelRevision: record('ops-approved').fuelRevision,
  })).status, 200);
  assert.equal(record('ops-approved').approvedById, 'op');
  assert.equal(record('ops-approved').approvedByName, 'Operator');
  assert.equal(record('ops-approved').approvedByRole, 'operations_manager');
  assert.ok(record('ops-approved').approvedAt);
  assert.equal((await request('PUT', 'fuel_records/ops-approved', 'op', { totalCost: 70 })).status, 409);
  assert.equal((await request('DELETE', 'fuel_records/ops-approved', 'op')).status, 200);

  assert.equal((await request('POST', 'fuel_records', 'op', { ...newRecord, id: 'r2', totalCost: 20 })).status, 201);
  assert.equal((await request('DELETE', 'fuel_records/r2', 'sup')).status, 403);
  assert.equal((await request('DELETE', 'fuel_records/r2', 'op')).status, 200);
  assert.equal(card('c1').currentMonthSpent, 0);
  assert.equal(card('c1').balance, 500);
  assert.equal((await request('DELETE', 'fuel_chips/c5', 'sup')).status, 403);
  assert.equal((await request('DELETE', 'fuel_chips/c5', 'op')).status, 200);

  sqlite.prepare(`UPDATE fuel_chips SET monthlyBudget = 100, cycleMonth = '2020-01',
    fuelSpendMonth = '2020-01', currentMonthSpent = 100, currentDaySpent = 100,
    balance = 0, remainingBalance = 0, monthlyResetMode = 'auto_reset',
    rolloverAllowed = 0 WHERE id = 'c4'`).run();
  assert.equal((await request('POST', 'fuel_records', 'op', {
    ...newRecord, id: 'new-cycle', chipId: 'c4', totalCost: 20,
  })).status, 201);
  assert.equal(card('c4').currentMonthSpent, 20);
  assert.equal(card('c4').currentDaySpent, 20);
  assert.equal(card('c4').balance, 80);

  sqlite.prepare("UPDATE fuel_chips SET fuelSpendMonth = '2000-01', fuelSpendDay = '2000-01-01', currentMonthSpent = 99, currentDaySpent = 99, status = 'limit_reached' WHERE id = 'c1'").run();
  const cards = await (await request('GET', 'fuel_chips', 'op')).json() as Array<{ id: string; currentMonthSpent: number }>;
  assert.equal(cards.find((item) => item.id === 'c1')?.currentMonthSpent, 0);
  assert.equal((await request('POST', 'fuel_records', 'op', { ...newRecord, id: 'r3', totalCost: 20 })).status, 201);
  assert.equal(card('c1').currentMonthSpent, 20);
  assert.equal(card('c1').currentDaySpent, 20);
  assert.equal(card('c1').status, 'active');
  assert.equal((await request('POST', 'fuel_records', 'op', { ...newRecord, id: 'r4', date: '2000-01-01', totalCost: 10 })).status, 201);
  assert.equal((await request('PUT', 'fuel_records/r4', 'op', { date: '2000-01-31 23:59', totalCost: 15 })).status, 200);
  assert.equal(record('r4').date, '2000-01-31 23:59');
  assert.equal(card('c1').currentMonthSpent, 20);
  assert.equal(card('c1').currentDaySpent, 20);
  assert.equal(card('c1').balance, 465);

  sqlite.prepare("UPDATE fuel_chips SET currentMonthSpent = 1 WHERE id = 'c1'").run();
  assert.equal((await request('PUT', 'fuel_records/r3', 'op', { totalCost: 10 })).status, 409);
  assert.equal(record('r3').totalCost, 20);
  assert.equal(card('c1').currentMonthSpent, 1);
  assert.equal(card('c1').balance, 465);

  const concurrent = await Promise.all(Array.from({ length: 10 }, (_, index) =>
    request('POST', 'fuel_records', 'op', { ...newRecord, id: `parallel-${index}`, driverId: 'd2', chipId: 'c3', totalCost: 10 })));
  assert.ok(concurrent.every((response) => response.status === 201));
  assert.equal(card('c3').currentMonthSpent, 100);
  assert.equal(card('c3').currentDaySpent, 100);
  assert.equal(card('c3').balance, 400);
  assert.equal(card('c3').status, 'limit_reached');

  sqlite.close();
});

test('newly added consumption fields initialize from existing linked records without replacing existing balances', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, fullName TEXT, role TEXT, status TEXT, isTemporaryPassword INTEGER);
    INSERT INTO users VALUES ('op', 'Operator', 'operations_manager', 'active', 0);
    CREATE TABLE fuel_records (id TEXT PRIMARY KEY, driverId TEXT, vehicleId TEXT, date TEXT, chipId TEXT, totalCost REAL);
    CREATE TABLE fuel_chips (id TEXT PRIMARY KEY, driverId TEXT, currentMonthSpent REAL);
    INSERT INTO fuel_chips VALUES ('c', 'd', 45);
  `);
  const today = new Date().toISOString().slice(0, 10);
  sqlite.prepare('INSERT INTO fuel_records VALUES (?, ?, ?, ?, ?, ?)').run('old', 'd', 'v', today, 'c', 25);
  const db = {
    prepare(sql: string) {
      let params: SQLInputValue[] = [];
      return {
        bind(...args: SQLInputValue[]) { params = args; return this; },
        async first() { return sqlite.prepare(sql).get(...params) || null; },
        async all() { return { results: sqlite.prepare(sql).all(...params) }; },
        async run() { return { meta: { changes: Number(sqlite.prepare(sql).run(...params).changes) } }; },
      };
    },
  };
  const env = { DB: db, AUTH_SECRET: 'test-secret-with-enough-length' };
  const token = await signSessionToken(env, { id: 'op', role: 'operations_manager' });
  const response = await onRequestPost({
    env,
    request: new Request('https://example.test/api/fuel_records', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'new', driverId: 'd', vehicleId: 'v', chipId: 'c', date: today, totalCost: 10 }),
    }),
  });
  assert.equal(response.status, 201);
  const chip = sqlite.prepare("SELECT currentMonthSpent, currentDaySpent FROM fuel_chips WHERE id = 'c'").get() as { currentMonthSpent: number; currentDaySpent: number };
  assert.equal(chip.currentMonthSpent, 55);
  assert.equal(chip.currentDaySpent, 35);
  sqlite.close();
});
