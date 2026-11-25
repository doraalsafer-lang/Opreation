import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { onRequestGet, onRequestPost, onRequestPut, onRequestDelete } from '../functions/api/[[route]]';
import { onRequestGet as readUpload, onRequestPost as upload } from '../functions/api/upload';
import { onRequestGet as readFile } from '../functions/api/files/[[key]]';
import { signSessionToken } from '../functions/_shared/auth';
import { calculateFreelancerEntitlement, rentalRentBalance, toHalalas } from '../src/utils/freelancerAccounting';

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

async function setup() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, fullName TEXT, role TEXT, status TEXT, password TEXT, isTemporaryPassword INTEGER, phone TEXT);
    INSERT INTO users VALUES
      ('gm', 'Manager', 'general_manager', 'active', 'secret', 0, '1'),
      ('op', 'Operator', 'operations_manager', 'active', 'secret', 0, '2'),
      ('fm', 'Freelancer manager', 'freelancer_manager', 'active', 'secret', 0, '3'),
      ('sup', 'Supervisor', 'supervisor', 'active', 'secret', 0, '4'),
      ('sh', 'Reader', 'stakeholder', 'active', 'secret', 0, '5'),
      ('admin', 'Admin', 'admin', 'active', 'secret', 0, '6');
    CREATE TABLE drivers (id TEXT PRIMARY KEY, fullName TEXT, iqamaNumber TEXT, phone TEXT, employmentType TEXT,
      status TEXT, bankIban TEXT, rentedAccountId TEXT, rentedAccountCode TEXT, nationality TEXT,
      startDate TEXT, iqamaExpiryDate TEXT, licenseNumber TEXT, licenseType TEXT, licenseExpiryDate TEXT,
      primaryPlatform TEXT, platformId TEXT, createdAt TEXT, updatedAt TEXT);
    INSERT INTO drivers (id, fullName, iqamaNumber, phone, employmentType, status, bankIban) VALUES
      ('free', 'Freelancer', '1234567890', '111', 'freelancer_rented', 'active', 'FREE-SECRET'),
      ('other', 'Sponsored', '٢٣٤٥٦٧٨٩٠١', '222', 'on_sponsorship', 'active', 'PRIVATE-SECRET');
    CREATE TABLE rented_accounts (id TEXT PRIMARY KEY, accountCode TEXT, originDriverId TEXT, originDriverName TEXT,
      originDriverIqama TEXT, originDriverPhone TEXT, originDriverActivePlatform TEXT, isOriginSponsoredDriver INTEGER,
      securityDeposit REAL, createdAt TEXT, updatedAt TEXT);
    INSERT INTO rented_accounts (id, accountCode, securityDeposit) VALUES ('account', 'A-1', 0);
    CREATE TABLE supervisor_account_packages (id TEXT PRIMARY KEY, supervisorName TEXT);
    CREATE TABLE cash_settlements (id TEXT PRIMARY KEY, driverId TEXT, date TEXT, status TEXT, difference REAL, privateNote TEXT);
    INSERT INTO cash_settlements VALUES ('f-cash', 'free', '2025-01-01', 'approved', -20, 'hidden'),
      ('o-cash', 'other', '2025-01-01', 'approved', -30, 'hidden');
    CREATE TABLE driver_payrolls (id TEXT PRIMARY KEY, driverId TEXT, month TEXT, netSalary REAL, bankIban TEXT);
    INSERT INTO driver_payrolls VALUES ('f-payroll', 'free', '2025-01', 100, 'hidden'),
      ('o-payroll', 'other', '2025-01', 300, 'hidden');
    CREATE TABLE notifications (id TEXT PRIMARY KEY, recipientId TEXT, targetRole TEXT, isRead INTEGER, title TEXT);
    INSERT INTO notifications VALUES ('mine', 'fm', NULL, 0, 'mine'), ('other', 'gm', NULL, 0, 'private');
    CREATE TABLE documents (id TEXT PRIMARY KEY, ownerType TEXT, ownerId TEXT, fileUrl TEXT,
      entityType TEXT, entityId TEXT, title TEXT, uploadedById TEXT, createdAt TEXT, updatedAt TEXT);
    CREATE TABLE vehicles (id TEXT PRIMARY KEY, plate TEXT);
    INSERT INTO vehicles VALUES ('v1', 'secret');
  `);
  let beforeBatch: (() => Promise<void>) | undefined;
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
    async batch(statements: { run(): Promise<unknown> }[]) {
      if (beforeBatch) {
        const runBeforeBatch = beforeBatch;
        beforeBatch = undefined;
        await runBeforeBatch();
      }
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
  const bucket = {
    async put() {},
    async get() {
      return {
        body: new ReadableStream({ start(controller) { controller.close(); } }),
        httpMetadata: { contentType: 'application/pdf' },
        httpEtag: 'test',
        writeHttpMetadata() {},
      };
    },
  };
  const env = { DB: db, BUCKET: bucket, AUTH_SECRET: 'test-secret-with-enough-length' };
  const tokens: Record<string, string> = {};
  for (const id of ['gm', 'op', 'fm', 'sup', 'sh', 'admin']) {
    tokens[id] = await signSessionToken(env, { id, role: 'general_manager' });
  }
  const request = async (method: Method, path: string, user: string, body?: object) => {
    const request = new Request(`https://example.test/api/${path}`, {
      method,
      headers: { Authorization: `Bearer ${tokens[user]}`, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const handler = method === 'GET' ? onRequestGet : method === 'POST' ? onRequestPost :
      method === 'PUT' ? onRequestPut : onRequestDelete;
    return handler({ request, env });
  };
  const row = (id: string) => sqlite.prepare('SELECT * FROM freelancer_entitlements WHERE id = ?').get(id) as Record<string, unknown>;
  const rental = (id: string) => sqlite.prepare('SELECT * FROM freelancer_rentals WHERE id = ?').get(id) as Record<string, unknown>;
  return {
    sqlite, env, tokens, request, row, rental,
    beforeNextBatch(fn: () => Promise<void>) { beforeBatch = fn; },
  };
}

const today = new Date().toISOString().slice(0, 10);
const rentalData = {
  id: 'r1', rentalNumber: 'R-1', accountId: 'account', accountCode: 'A-1', platformName: 'Platform',
  driverId: 'free', driverName: 'Freelancer', driverIqama: '1234567890', driverPhone: '111',
  rentalType: 'direct_freelancer', startDate: '2025-01-01', billingCycle: 'monthly', rentAmount: 1000,
  securityDeposit: 0, totalBilled: 1000, totalPaid: 100, balanceDue: 900, paymentMethod: 'cash', status: 'active',
};

test('money calculations use exact halalas and exclude historical deposits from rent', () => {
  assert.equal(toHalalas(1.23), 123);
  assert.equal(toHalalas(1.234), null);
  assert.equal(toHalalas(-1), null);
  const balance = rentalRentBalance({ totalBilled: 1300, totalPaid: 200, balanceDue: 1100, securityDeposit: 300 });
  assert.equal(balance?.rentDueHalalas, 80000);
  assert.deepEqual(calculateFreelancerEntitlement(30000, 80000), { rentDeductionHalalas: 30000, netHalalas: 0 });
  assert.equal(rentalRentBalance({ totalBilled: 1300, totalPaid: 1100, balanceDue: 200, securityDeposit: 300 }), null);
  assert.equal(rentalRentBalance({ totalBilled: 1300, totalPaid: 200, balanceDue: 1099, securityDeposit: 300 }), null);
});

test('entitlements and initial rent receipts are atomic, guarded and idempotent', async () => {
  const s = await setup();
  const { request, sqlite, row, rental } = s;
  assert.equal((await request('POST', 'freelancer_rentals', 'fm', { ...rentalData, securityDeposit: 300 })).status, 400);
  assert.equal((await request('POST', 'freelancer_rentals', 'fm', rentalData)).status, 201);
  assert.equal(sqlite.prepare("SELECT amount FROM freelancer_payments WHERE id = 'initial-r1'").get()?.amount, 100);
  assert.equal((await request('POST', 'freelancer_payments', 'gm', { rentalId: 'r1', amount: 100 })).status, 403);
  assert.equal((await request('PUT', 'freelancer_rentals/r1', 'gm', { totalPaid: 200, balanceDue: 800 })).status, 403);

  const create = await request('POST', 'freelancer_entitlements', 'fm', { rentalId: 'r1', month: '2025-01', grossAmount: 1500, notes: 'January' });
  assert.equal(create.status, 201);
  const { id } = await create.json() as { id: string };
  assert.equal(row(id).rentBalanceHalalas, 90000);
  assert.equal(row(id).rentDeductionHalalas, 90000);
  assert.equal(row(id).netHalalas, 60000);
  assert.equal((await request('POST', 'freelancer_entitlements', 'fm', { rentalId: 'r1', month: '2025-01', grossAmount: 10 })).status, 409);
  assert.equal((await request('POST', `freelancer_entitlements/${id}/approve`, 'fm', { expectedRevision: 0 })).status, 403);
  assert.equal((await request('POST', `freelancer_entitlements/${id}/approve`, 'gm', { expectedRevision: 0 })).status, 200);
  assert.equal((await request('PUT', `freelancer_entitlements/${id}`, 'fm', { rentalId: 'r1', month: '2025-01', grossAmount: 1, expectedRevision: 0 })).status, 409);
  const payment = { operationId: 'pay-one', expectedRevision: 1, paymentDate: today, paymentMethod: 'bank_transfer', paymentReference: 'T1' };
  assert.equal((await request('POST', `freelancer_entitlements/${id}/pay`, 'fm', payment)).status, 403);
  assert.equal((await request('POST', `freelancer_entitlements/${id}/pay`, 'op', payment)).status, 200);
  assert.equal(rental('r1').totalPaid, 1000);
  assert.equal(rental('r1').balanceDue, 0);
  assert.equal(row(id).status, 'paid');
  assert.equal(sqlite.prepare("SELECT amount FROM freelancer_payments WHERE accountingSource = 'entitlement_offset'").get()?.amount, 900);
  assert.equal((await request('POST', `freelancer_entitlements/${id}/pay`, 'op', payment)).status, 200);
  assert.equal((await request('POST', `freelancer_entitlements/${id}/pay`, 'op', { ...payment, paymentReference: 'DIFFERENT' })).status, 409);
  assert.equal(rental('r1').totalPaid, 1000);
  assert.equal((await request('DELETE', `freelancer_entitlements/${id}`, 'gm')).status, 403);
  assert.equal((await request('DELETE', 'freelancer_payments/initial-r1', 'gm')).status, 403);
  assert.equal((await request('DELETE', 'freelancer_rentals/r1', 'gm')).status, 409);
  assert.equal((await request('DELETE', 'drivers/free', 'gm')).status, 409);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM freelancer_entitlement_events WHERE entitlementId = ?').get(id)?.n, 3);
  sqlite.close();
});

test('legacy balances, stale approvals, retries and audit failures do not double-charge rent', async () => {
  const s = await setup();
  const { request, sqlite, row, rental } = s;
  assert.equal((await request('GET', 'freelancer_entitlements', 'gm')).status, 200);
  sqlite.prepare(`INSERT INTO freelancer_rentals
    (id, rentalNumber, driverId, driverName, driverIqama, totalBilled, totalPaid, balanceDue, securityDeposit)
    VALUES ('legacy', 'L-1', 'free', 'Freelancer', '123', 1300, 200, 1100, 300)`).run();
  const create = await request('POST', 'freelancer_entitlements', 'sup', { rentalId: 'legacy', month: '2025-02', grossAmount: 300 });
  const { id } = await create.json() as { id: string };
  assert.equal(row(id).rentBalanceHalalas, 80000);
  assert.equal(row(id).netHalalas, 0);
  assert.equal((await request('POST', `freelancer_entitlements/${id}/approve`, 'gm', { expectedRevision: 0 })).status, 200);
  const collection = {
    id: 'rent-1', rentalId: 'legacy', amount: 100, paymentDate: today, paymentMethod: 'bank_transfer',
    expectedRentDueHalalas: 80000, referenceNumber: 'A', bankName: 'Test Bank', notes: '',
  };
  assert.equal((await request('POST', 'freelancer_rent_collections', 'fm', collection)).status, 201);
  assert.equal((await request('POST', 'freelancer_rent_collections', 'fm', collection)).status, 201);
  assert.equal((await request('POST', 'freelancer_rent_collections', 'fm', { ...collection, referenceNumber: 'B' })).status, 409);
  assert.equal((await request('POST', 'freelancer_rent_collections', 'fm', { ...collection, bankName: 'Other Bank' })).status, 409);
  assert.equal(sqlite.prepare("SELECT bankName FROM freelancer_payments WHERE id = 'rent-1'").get()?.bankName, 'Test Bank');
  assert.equal(rental('legacy').totalPaid, 300);
  const pay = { operationId: 'pay-legacy', expectedRevision: 1, paymentDate: today, paymentMethod: 'cash', paymentReference: '' };
  assert.equal((await request('POST', `freelancer_entitlements/${id}/pay`, 'gm', pay)).status, 409);
  assert.equal((await request('POST', `freelancer_entitlements/${id}/reopen`, 'gm', { expectedRevision: 1 })).status, 200);
  assert.equal((await request('PUT', `freelancer_entitlements/${id}`, 'sup', {
    rentalId: 'legacy', month: '2025-02', grossAmount: 300, expectedRevision: 2,
  })).status, 200);
  assert.equal((await request('POST', `freelancer_entitlements/${id}/approve`, 'gm', { expectedRevision: 3 })).status, 200);
  const finalPay = { ...pay, expectedRevision: 4 };

  sqlite.exec(`CREATE TRIGGER reject_offset BEFORE INSERT ON freelancer_payments
    WHEN NEW.accountingSource = 'entitlement_offset' BEGIN SELECT RAISE(ABORT, 'test receipt failure'); END`);
  assert.equal((await request('POST', `freelancer_entitlements/${id}/pay`, 'gm', finalPay)).status, 500);
  assert.equal(row(id).status, 'approved');
  assert.equal(rental('legacy').totalPaid, 300);
  sqlite.exec('DROP TRIGGER reject_offset');

  s.beforeNextBatch(async () => {
    assert.equal((await request('POST', `freelancer_entitlements/${id}/pay`, 'gm', finalPay)).status, 200);
  });
  assert.equal((await request('POST', `freelancer_entitlements/${id}/pay`, 'gm', finalPay)).status, 200);
  assert.equal(rental('legacy').totalPaid, 600);
  assert.equal(rental('legacy').balanceDue, 700);
  assert.equal(row(id).paymentMethod, 'offset_only');
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM freelancer_payments WHERE entitlementId = ?").get(id)?.n, 1);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM freelancer_entitlement_events WHERE entitlementId = ? AND action = 'PAY_FREELANCER_ENTITLEMENT'").get(id)?.n, 1);
  sqlite.close();
});

test('concurrent retries of rent collection return the recorded result without charging twice', async () => {
  const s = await setup();
  const { request, sqlite, rental } = s;
  assert.equal((await request('POST', 'freelancer_rentals', 'fm', rentalData)).status, 201);
  const collection = {
    id: 'concurrent-rent', rentalId: 'r1', amount: 100, paymentDate: today, paymentMethod: 'cash',
    expectedRentDueHalalas: 90000, referenceNumber: 'A', bankName: '', notes: '',
  };
  s.beforeNextBatch(async () => {
    assert.equal((await request('POST', 'freelancer_rent_collections', 'fm', collection)).status, 201);
  });
  assert.equal((await request('POST', 'freelancer_rent_collections', 'fm', collection)).status, 201);
  assert.equal(rental('r1').totalPaid, 200);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM freelancer_payments WHERE id = 'concurrent-rent'").get()?.n, 1);

  const conflicting = { ...collection, id: 'concurrent-conflict', expectedRentDueHalalas: 80000 };
  s.beforeNextBatch(async () => {
    assert.equal((await request('POST', 'freelancer_rent_collections', 'fm', { ...conflicting, referenceNumber: 'B' })).status, 201);
  });
  assert.equal((await request('POST', 'freelancer_rent_collections', 'fm', conflicting)).status, 409);
  assert.equal(rental('r1').totalPaid, 300);
  assert.equal(sqlite.prepare("SELECT referenceNumber FROM freelancer_payments WHERE id = 'concurrent-conflict'").get()?.referenceNumber, 'B');
  sqlite.close();
});

test('initial receipt failures roll back the rental and concurrent balance changes reject drafts', async () => {
  const s = await setup();
  const { sqlite, request } = s;
  assert.equal((await request('GET', 'freelancer_entitlements', 'gm')).status, 200);
  sqlite.exec(`CREATE TRIGGER reject_initial BEFORE INSERT ON freelancer_payments
    WHEN NEW.accountingSource = 'initial_rent' BEGIN SELECT RAISE(ABORT, 'test initial receipt failure'); END`);
  assert.equal((await request('POST', 'freelancer_rentals', 'fm', rentalData)).status, 500);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM freelancer_rentals WHERE id = 'r1'").get()?.n, 0);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM freelancer_payments WHERE id = 'initial-r1'").get()?.n, 0);
  sqlite.exec('DROP TRIGGER reject_initial');
  assert.equal((await request('POST', 'freelancer_rentals', 'fm', rentalData)).status, 201);
  s.beforeNextBatch(async () => {
    sqlite.prepare("UPDATE freelancer_rentals SET totalPaid = 200, balanceDue = 800 WHERE id = 'r1'").run();
  });
  assert.equal((await request('POST', 'freelancer_entitlements', 'fm', {
    rentalId: 'r1', month: '2025-03', grossAmount: 500,
  })).status, 409);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM freelancer_entitlements').get()?.n, 0);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM freelancer_entitlement_events').get()?.n, 0);
  sqlite.close();
});

test('freelancer manager access is limited to freelancer records and files', async () => {
  const { sqlite, env, tokens, request } = await setup();
  assert.equal((await request('POST', 'freelancer_rentals', 'fm', rentalData)).status, 201);
  for (const path of ['vehicles', 'vehicles/v1', 'audit_logs', 'payroll_schema_status', 'driver_advances']) {
    assert.equal((await request('GET', path, 'fm')).status, 403, path);
  }
  assert.equal((await request('GET', 'users/admin', 'fm')).status, 404);
  for (const [method, path] of [['PUT', 'users/fm'], ['POST', 'users'], ['DELETE', 'drivers/other'], ['POST', 'documents']] as const) {
    assert.equal((await request(method, path, 'fm', { role: 'admin' })).status, 403, path);
  }
  assert.equal((await request('POST', 'audit_logs', 'fm', {
    entityType: 'auth', recordId: 'fm', action: 'LOGIN_SUCCESS', userId: 'gm',
  })).status, 201);
  assert.equal(sqlite.prepare("SELECT userId FROM audit_logs WHERE entityType = 'auth'").get()?.userId, 'fm');
  assert.equal((await request('POST', 'audit_logs', 'fm', {
    entityType: 'auth', recordId: 'gm', action: 'LOGIN_SUCCESS',
  })).status, 403);
  const users = await (await request('GET', 'users', 'fm')).json() as Record<string, unknown>[];
  assert.deepEqual(users.map((user) => user.id).sort(), ['op', 'sup']);
  assert.ok(users.every((user) => !('password' in user)));
  const drivers = await (await request('GET', 'drivers', 'fm')).json() as Record<string, unknown>[];
  assert.deepEqual(drivers.map((driver) => driver.id), ['free']);
  assert.ok(!('bankIban' in drivers[0]));
  assert.equal((await request('GET', 'drivers/other', 'fm')).status, 404);
  assert.equal((await request('PUT', 'drivers/other', 'fm', { employmentType: 'freelancer_rented' })).status, 403);
  assert.equal((await request('POST', 'drivers', 'fm', {
    id: 'duplicate', fullName: 'Duplicate', iqamaNumber: '2345678901', employmentType: 'freelancer_rented', status: 'active',
  })).status, 409);
  assert.equal((await request('POST', 'drivers', 'fm', {
    id: 'new-free', fullName: 'New', iqamaNumber: '777', employmentType: 'freelancer_rented', status: 'active',
  })).status, 201);
  assert.equal((await request('POST', 'freelancer_rentals', 'fm', { ...rentalData, id: 'bad-rental', driverId: 'other' })).status, 403);
  assert.equal((await request('PUT', 'rented_accounts/account', 'fm', { accountCode: 'A-2' })).status, 200);
  assert.equal((await request('PUT', 'rented_accounts/account', 'fm', { originDriverId: 'other' })).status, 403);
  const payrolls = await (await request('GET', 'driver_payrolls', 'fm')).json() as Record<string, unknown>[];
  assert.deepEqual(payrolls.map((payroll) => payroll.id), ['f-payroll']);
  assert.ok(!('bankIban' in payrolls[0]));
  assert.equal((await request('PUT', 'notifications/other', 'fm', { isRead: 1 })).status, 404);
  assert.equal((await request('PUT', 'notifications/mine', 'fm', { isRead: 1 })).status, 200);

  const unauthorizedDocument = { id: 'doc', ownerType: 'driver', ownerId: 'other', entityType: 'freelancer_rental',
    entityId: 'r1', uploadedById: 'fm', fileUrl: '/api/upload?key=freelancer-documents%2F123-test.pdf' };
  assert.equal((await request('POST', 'documents/upsert', 'fm', { documents: [unauthorizedDocument] })).status, 403);
  const validKey = 'freelancer-documents/123-00000000-0000-0000-0000-000000000000.pdf';
  const unrelatedKey = 'documents/123-00000000-0000-0000-0000-000000000000.pdf';
  const headers = { Authorization: `Bearer ${tokens.fm}` };
  const makeUpload = (folder: string) => {
    const form = new FormData();
    form.set('folder', folder);
    form.set('file', new File(['%PDF-1.4'], 'test.pdf', { type: 'application/pdf' }));
    return new Request('https://example.test/api/upload', { method: 'POST', headers, body: form });
  };
  assert.equal((await upload({ request: makeUpload('drivers'), env } as never)).status, 403);
  assert.equal((await upload({ request: makeUpload('freelancer-documents'), env } as never)).status, 200);
  assert.equal((await readUpload({ request: new Request(`https://example.test/api/upload?key=${encodeURIComponent(validKey)}`, { headers }), env } as never)).status, 200);
  assert.equal((await readUpload({ request: new Request(`https://example.test/api/upload?key=${encodeURIComponent(unrelatedKey)}`, { headers }), env } as never)).status, 403);
  assert.equal((await readFile({ request: new Request('https://example.test/api/files/documents/file', { headers }),
    params: { key: unrelatedKey.split('/') }, env } as never)).status, 403);
  sqlite.close();
});
