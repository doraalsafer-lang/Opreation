import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { signSessionToken } from '../functions/_shared/auth';
import { ensurePayrollGuardSchema } from '../functions/_shared/payrollAdvances';
import type { DriverPerformanceInput } from '../src/types/driverPerformance';

const miniflareModule = process.env.FLEETOPS_MINIFLARE_MODULE || fileURLToPath(import.meta.resolve('miniflare'));

test('D1 rolls back duplicate payroll items while allowing advance installments across months', { timeout: 120000 }, async () => {
  const { Miniflare, convertV4MiniflareOptions } = await import(pathToFileURL(miniflareModule).href);
  const options = {
    modules: true, script: 'export default { fetch() { return new Response("ok"); } }',
    d1Databases: ['DB'], compatibilityDate: '2025-01-01',
  };
  const miniflare = new Miniflare(convertV4MiniflareOptions ? convertV4MiniflareOptions(options) : options);
  try {
    const db: D1Database = await miniflare.getD1Database('DB');
    await db.prepare('CREATE TABLE driver_payrolls (id TEXT PRIMARY KEY, driverId TEXT, month TEXT, status TEXT)').run();
    await ensurePayrollGuardSchema(db);
    await db.batch([
      db.prepare("INSERT INTO driver_payrolls VALUES ('payroll-1', 'driver', '2026-01', 'paid')"),
      db.prepare("INSERT INTO driver_payrolls VALUES ('payroll-2', 'driver', '2026-02', 'paid')"),
    ]);
    const insert = (id: string, payroll: string, month: string) => db.prepare(
      'INSERT INTO payroll_deduction_items (id, payrollId, driverId, month, kind, sourceId, amount) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(id, payroll, 'driver', month, 'advance', 'advance-1', 50);
    await assert.rejects(insert('orphan', 'missing', '2026-01').run(), /FOREIGN KEY/i);
    await assert.rejects(db.prepare(`INSERT INTO payroll_deduction_payments
      (id, itemId, amount, confirmedById, confirmedByName, confirmedAt)
      VALUES ('orphan-payment', 'missing', 1, 'user', 'User', '2026-01-01')`).run(), /FOREIGN KEY/i);
    await assert.rejects(db.batch([insert('one', 'payroll-1', '2026-01'), insert('duplicate', 'payroll-1', '2026-01')]));
    assert.equal((await db.prepare('SELECT COUNT(*) AS count FROM payroll_deduction_items').first<{ count: number }>())?.count, 0);
    await db.batch([insert('one', 'payroll-1', '2026-01'), insert('two', 'payroll-2', '2026-02')]);
    assert.equal((await db.prepare('SELECT COUNT(*) AS count FROM payroll_deduction_items').first<{ count: number }>())?.count, 2);
    await db.prepare(`INSERT INTO payroll_deduction_payments
      (id, itemId, amount, confirmedById, confirmedByName, confirmedAt)
      VALUES ('payment', 'one', 1, 'user', 'User', '2026-01-01')`).run();
    await assert.rejects(db.prepare("DELETE FROM driver_payrolls WHERE id = 'payroll-1'").run(), /FOREIGN KEY/i);
    await assert.rejects(db.prepare("DELETE FROM payroll_deduction_items WHERE id = 'one'").run(), /FOREIGN KEY/i);
  } finally {
    await miniflare.dispose();
  }
});

test('Cloudflare D1 preserves atomic imports, concurrent overlap guards and revision audits', { timeout: 120000 }, async () => {
  assert.ok(miniflareModule);
  const { Miniflare, convertV4MiniflareOptions } = await import(pathToFileURL(miniflareModule).href);
  const route = path.join(process.cwd(), 'functions', 'api', '[[route]].ts');
  const bundle = await build({
    stdin: {
      contents: `import { onRequestGet, onRequestPost, onRequestPut, onRequestDelete } from ${JSON.stringify(route)};
        export default { fetch(request, env) {
          const handler = request.method === 'GET' ? onRequestGet : request.method === 'POST' ? onRequestPost :
            request.method === 'PUT' ? onRequestPut : onRequestDelete;
          return handler({ request, env });
        } };`,
      resolveDir: process.cwd(), loader: 'ts',
    },
    bundle: true, format: 'esm', platform: 'browser', target: 'es2022', write: false, logLevel: 'silent',
  });
  const secret = 'fictional-miniflare-test-secret';
  const options = {
    modules: true, script: bundle.outputFiles[0].text, d1Databases: ['DB'],
    bindings: { AUTH_SECRET: secret }, compatibilityDate: '2025-01-01',
  };
  const miniflare = new Miniflare(convertV4MiniflareOptions ? convertV4MiniflareOptions(options) : options);
  try {
    const db = await miniflare.getD1Database('DB');
    await db.batch([
      db.prepare('CREATE TABLE users (id TEXT PRIMARY KEY, fullName TEXT, role TEXT, status TEXT, isTemporaryPassword INTEGER)'),
      db.prepare("INSERT INTO users VALUES ('gm','Test manager','general_manager','active',0)"),
      db.prepare("INSERT INTO users VALUES ('admin','Test admin','admin','active',0)"),
      db.prepare('CREATE TABLE drivers (id TEXT PRIMARY KEY, fullName TEXT, iqamaNumber TEXT, employmentType TEXT)'),
      db.prepare("INSERT INTO drivers VALUES ('d1','Amina Fiction','1000000001','on_sponsorship'), ('d2','Basil Fiction','1000000002','on_sponsorship')"),
      db.prepare('CREATE TABLE vehicles (id TEXT PRIMARY KEY, status TEXT)'),
      db.prepare("INSERT INTO vehicles VALUES ('v1','in_operation')"),
      db.prepare('CREATE TABLE platform_contracts (id TEXT PRIMARY KEY, platformId TEXT, name TEXT, contractNumber TEXT)'),
    ]);
    const token = await signSessionToken({ AUTH_SECRET: secret }, { id: 'gm' });
    const adminToken = await signSessionToken({ AUTH_SECRET: secret }, { id: 'admin' });
    const request = (method: string, endpoint: string, body?: object, admin = false): Promise<Response> => {
      const headers = { 'Content-Type': 'application/json', Authorization: ['Bearer', admin ? adminToken : token].join(' ') };
      return miniflare.dispatchFetch(`http://local.test/api/${endpoint}`, {
        method, headers, ...(body ? { body: JSON.stringify(body) } : {}),
      });
    };
    const selectCount = async (table: string, condition = '1'): Promise<number> => {
      const row = await db.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE ${condition}`).first();
      return Number(row.count);
    };
    const threePl = await request('POST', 'rider_performance_reports_3pl', {
      riderId: ' R-100 ', driverId: 'd1', driverName: 'Riyadh', cityName: 'Riyadh',
      periodStart: '2026-01-01', periodEnd: '2026-01-31',
    });
    assert.equal(threePl.status, 201);
    const stored3pl = await db.prepare('SELECT riderId, driverId, driverName, contractName FROM rider_performance_reports_3pl').first();
    assert.deepEqual(stored3pl, { riderId: 'R-100', driverId: 'd1', driverName: 'Amina Fiction', contractName: '' });
    const missingDriver = await request('POST', 'rider_performance_reports_3pl', {
      riderId: 'R-101', driverId: 'missing', periodStart: '2026-01-01', periodEnd: '2026-01-31',
    });
    assert.equal(missingDriver.status, 400);
    const vehicles = await Promise.all([request('GET', 'vehicles'), request('GET', 'vehicles'), request('GET', 'vehicles')]);
    assert.deepEqual(vehicles.map((response) => response.status), [200, 200, 200]);
    assert.deepEqual(await vehicles[0].json(), [{ id: 'v1', status: 'in_operation', dayShiftStartTime: null }]);
    const config = {
      periodDays: 30,
      weights: { workingHours: 20, orders: 40, delayMinutes: 10, distanceKm: 10, violations: 20, deliveryRate: 0, acceptanceRate: 0 },
      targets: { workingHours: 240, orders: 300, delayMinutes: 60, distanceKm: 3000, violations: 2, deliveryRate: 100, acceptanceRate: 100 },
    };
    const input: DriverPerformanceInput = {
      driverId: 'd1', periodStart: '2026-01-01', periodEnd: '2026-01-30', workingHours: 240,
      orders: 300, delayMinutes: 0, distanceKm: 3000, violations: 1, notes: '',
      improvementInstructions: 'Improve on-time delivery', deliveryRate: 88.5, acceptanceRate: 95,
    };

    await db.batch([
      db.prepare(`CREATE TABLE driver_performance_records (
        id TEXT PRIMARY KEY, driverId TEXT NOT NULL, driverName TEXT NOT NULL, periodStart TEXT NOT NULL,
        periodEnd TEXT NOT NULL, workingHours REAL NOT NULL, orders INTEGER NOT NULL, delayMinutes INTEGER NOT NULL,
        distanceKm REAL NOT NULL, violations INTEGER NOT NULL, notes TEXT NOT NULL DEFAULT '', source TEXT NOT NULL,
        importId TEXT, createdById TEXT NOT NULL, createdByName TEXT NOT NULL, updatedById TEXT NOT NULL,
        updatedByName TEXT NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0
      )`),
      db.prepare(`INSERT INTO driver_performance_records VALUES
        ('old','d1','Amina Fiction','2019-01-01','2019-01-01',8,1,0,10,0,'legacy','manual',
         NULL,'gm','Manager','gm','Manager','now','now',0)`),
      db.prepare(`CREATE TABLE driver_performance_settings (
        id TEXT PRIMARY KEY, periodDays INTEGER NOT NULL, weights TEXT NOT NULL, targets TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 0, updatedAt TEXT NOT NULL, updatedById TEXT NOT NULL, updatedByName TEXT NOT NULL
      )`),
      db.prepare(`INSERT INTO driver_performance_settings VALUES
        ('global', 30, '{"workingHours":20,"orders":40,"delayMinutes":10,"distanceKm":10,"violations":20}',
         '{"workingHours":240,"orders":300,"delayMinutes":60,"distanceKm":3000,"violations":2}', 0, 'now', 'gm', 'Manager')`),
      db.prepare(`CREATE TABLE driver_performance_reports (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, periodStart TEXT NOT NULL, periodEnd TEXT NOT NULL,
        platformId TEXT, platformName TEXT NOT NULL, contractId TEXT, contractNumber TEXT NOT NULL,
        driverCount INTEGER NOT NULL, language TEXT NOT NULL, generatedAt TEXT NOT NULL, createdAt TEXT NOT NULL,
        createdById TEXT NOT NULL, createdByName TEXT NOT NULL, contentHtml TEXT NOT NULL
      )`),
      db.prepare(`INSERT INTO driver_performance_reports VALUES
        ('legacy-specific','Specific','2019-01-01','2019-01-01','p1','Platform One','c1','C-1',1,'en','now','now','gm','Manager','<html></html>'),
        ('legacy-all','All','2019-01-01','2019-01-01',NULL,'All platforms',NULL,'All contracts',1,'en','now','now','gm','Manager','<html></html>')`),
    ]);
    const reads = await Promise.all([
      request('GET', 'driver_performance_records'), request('GET', 'driver_performance_settings'),
      request('GET', 'driver_performance_reports'),
    ]);
    assert.deepEqual(reads.map((response) => response.status), [200, 200, 200]);
    const migrated = await db.prepare('SELECT notes, improvementInstructions, deliveryRate, acceptanceRate, platformId, contractId FROM driver_performance_records WHERE id = ?')
      .bind('old').first();
    assert.deepEqual({ ...migrated }, { notes: 'legacy', improvementInstructions: '', deliveryRate: null,
      acceptanceRate: null, platformId: null, contractId: null });
    const legacy = await db.prepare('SELECT weights, targets FROM driver_performance_settings WHERE id = ?').bind('global').first();
    assert.equal(JSON.parse(String(legacy.weights)).orders, 40);
    assert.equal(Object.hasOwn(JSON.parse(String(legacy.weights)), 'deliveryRate'), false);
    const migratedReports = await db.prepare('SELECT id, platformScope, contractScope FROM driver_performance_reports ORDER BY id').all();
    assert.deepEqual(migratedReports.results.map((row: object) => ({ ...row })), [
      { id: 'legacy-all', platformScope: 'all', contractScope: 'all' },
      { id: 'legacy-specific', platformScope: 'specific', contractScope: 'specific' },
    ]);
    await db.batch([
      db.prepare("DELETE FROM driver_performance_records WHERE id = 'old'"),
      db.prepare("DELETE FROM driver_performance_settings WHERE id = 'global'"),
      db.prepare("DELETE FROM driver_performance_reports WHERE id IN ('legacy-all', 'legacy-specific')"),
    ]);
    const settings = await Promise.all([
      request('POST', 'driver_performance_settings', { ...config, expectedRevision: null }),
      request('POST', 'driver_performance_settings', { ...config, expectedRevision: null }),
    ]);
    assert.deepEqual(settings.map((response) => response.status).sort(), [200, 409]);
    assert.equal(await selectCount('audit_logs', "action = 'UPDATE_DRIVER_PERFORMANCE_SETTINGS'"), 1);
    const settingsUpdates = await Promise.all([
      request('POST', 'driver_performance_settings', { ...config, expectedRevision: 0 }),
      request('POST', 'driver_performance_settings', { ...config, expectedRevision: 0 }),
    ]);
    assert.deepEqual(settingsUpdates.map((response) => response.status).sort(), [200, 409]);
    assert.equal(await selectCount('audit_logs', "action = 'UPDATE_DRIVER_PERFORMANCE_SETTINGS'"), 2);

    assert.equal((await request('GET', 'delivery_platforms')).status, 200);
    const contractReads = await Promise.all([request('GET', 'platform_contracts'), request('GET', 'platforms')]);
    assert.deepEqual(contractReads.map((response) => response.status), [200, 200]);
    await db.batch([
      db.prepare("INSERT INTO delivery_platforms (id,name) VALUES ('p1','Platform One'), ('p2','Platform Two')"),
      db.prepare("INSERT INTO platform_contracts (id,platformId,name,contractNumber) VALUES ('c1','p1','Platform One','C-1'), ('c2','p2','Platform Two','C-2')"),
    ]);
    const linked = { ...input, platformId: 'p1', contractId: 'c1' };
    assert.equal((await request('POST', 'driver_performance_records/import', {
      records: [{ ...linked, contractId: 'c2' }], source: 'manual',
    })).status, 400);
    const imports = await Promise.all([
      request('POST', 'driver_performance_records/import', { records: [linked], source: 'manual' }),
      request('POST', 'driver_performance_records/import', { records: [linked], source: 'manual' }),
    ]);
    assert.deepEqual(imports.map((response) => response.status).sort(), [201, 409]);
    assert.equal(await selectCount('driver_performance_records'), 1);
    const stored = await db.prepare('SELECT improvementInstructions, deliveryRate, acceptanceRate, platformId, platformName, contractId, contractNumber FROM driver_performance_records').first();
    assert.deepEqual({ ...stored }, { improvementInstructions: 'Improve on-time delivery', deliveryRate: 88.5, acceptanceRate: 95,
      platformId: 'p1', platformName: 'Platform One', contractId: 'c1', contractNumber: 'C-1' });
    assert.equal((await request('POST', 'driver_performance_records/import', {
      records: [{ ...linked, platformId: 'p2', contractId: 'c2' }], source: 'manual',
    })).status, 409);

    const archive = {
      id: 'performance-abcdef01', title: 'January performance', periodStart: '2026-01-01', periodEnd: '2026-01-30',
      platformScope: 'specific', platformId: 'p1', platformName: 'Platform One',
      contractScope: 'specific', contractId: 'c1', contractNumber: 'C-1', driverCount: 1, language: 'en',
      generatedAt: '2026-01-31T12:00:00.000Z',
      contentHtml: '<!DOCTYPE html><html><head><title>Fixed report</title></head><body>Original score</body></html>',
    };
    const archived = await Promise.all([
      request('POST', 'driver_performance_reports', archive),
      request('POST', 'driver_performance_reports', archive),
    ]);
    assert.deepEqual(archived.map((response) => response.status), [201, 201]);
    assert.equal(await selectCount('driver_performance_reports'), 1);
    assert.equal(await selectCount('audit_logs', "action = 'ARCHIVE_DRIVER_PERFORMANCE_REPORT'"), 1);
    assert.equal((await request('POST', 'driver_performance_reports', { ...archive, title: 'Changed' })).status, 409);
    const listing = await request('GET', 'driver_performance_reports');
    assert.equal(Object.hasOwn((await listing.json() as Array<Record<string, unknown>>)[0], 'contentHtml'), false);
    const archivedCopy = await request('GET', `driver_performance_reports/${archive.id}`);
    assert.equal((await archivedCopy.json() as { contentHtml: string }).contentHtml, archive.contentHtml);
    const reportDeletes = await Promise.all([
      request('DELETE', `driver_performance_reports/${archive.id}`),
      request('DELETE', `driver_performance_reports/${archive.id}`),
    ]);
    assert.equal(reportDeletes.filter((response) => response.status === 200).length, 1);
    assert.ok(reportDeletes.some((response) => response.status === 404 || response.status === 409));
    const trashedReport = await db.prepare("SELECT id FROM recycle_bin WHERE originalCollection='driver_performance_reports'").first();
    assert.equal(await selectCount('recycle_bin', "originalCollection='driver_performance_reports'"), 1);
    assert.equal((await request('POST', `recycle_bin/${trashedReport.id}/restore-performance`, undefined, true)).status, 200);
    assert.equal((await db.prepare('SELECT contentHtml FROM driver_performance_reports WHERE id=?').bind(archive.id).first()).contentHtml, archive.contentHtml);
    assert.equal(await selectCount('audit_logs', "action = 'CREATE_DRIVER_PERFORMANCE'"), 1);
    const saved = await db.prepare("SELECT id, revision FROM driver_performance_records WHERE driverId = 'd1'").first();
    assert.equal((await request('PUT', `driver_performance_records/${saved.id}`, { ...input, notes: 'updated', expectedRevision: 0 })).status, 200);
    assert.equal(await selectCount('audit_logs', "action = 'UPDATE_DRIVER_PERFORMANCE'"), 1);
    assert.equal((await request('DELETE', `driver_performance_records/${saved.id}?expectedRevision=0`)).status, 409);
    const deletes = await Promise.all([
      request('DELETE', `driver_performance_records/${saved.id}?expectedRevision=1`),
      request('DELETE', `driver_performance_records/${saved.id}?expectedRevision=1`),
    ]);
    assert.equal(deletes.filter((response) => response.status === 200).length, 1);
    assert.ok(deletes.some((response) => response.status === 404 || response.status === 409));
    assert.equal(await selectCount('audit_logs', "action = 'DELETE_DRIVER_PERFORMANCE'"), 1);
    const trash = await db.prepare("SELECT id FROM recycle_bin WHERE originalCollection='driver_performance_records'").first();
    const restores = await Promise.all([
      request('POST', `recycle_bin/${trash.id}/restore-performance`, undefined, true),
      request('POST', `recycle_bin/${trash.id}/restore-performance`, undefined, true),
    ]);
    assert.equal(restores.filter((response) => response.status === 200).length, 1);
    assert.ok(restores.some((response) => response.status === 404 || response.status === 409));
    assert.equal(await selectCount('driver_performance_records'), 1);
    assert.equal(await selectCount('recycle_bin', "originalCollection='driver_performance_records'"), 0);
    assert.equal(await selectCount('audit_logs', "action = 'RESTORE_DRIVER_PERFORMANCE'"), 2);
    await db.prepare('DELETE FROM driver_performance_records WHERE id=?').bind(saved.id).run();

    const largeArchive = { ...archive, id: 'performance-abcdef02', contentHtml:
      '<!DOCTYPE html><html><head></head><body>' + '"'.repeat(1_490_000) + '</body></html>' };
    assert.equal((await request('POST', 'driver_performance_reports', largeArchive)).status, 201);
    assert.equal((await request('DELETE', `driver_performance_reports/${largeArchive.id}`)).status, 200);
    const largeTrash = await db.prepare("SELECT id FROM recycle_bin WHERE originalId=?").bind(largeArchive.id).first();
    const trashList = await request('GET', 'recycle_bin', undefined, true);
    assert.equal(trashList.status, 200);
    assert.equal(Object.hasOwn((await trashList.json() as Array<Record<string, unknown>>)[0], 'performanceContentHtml'), false);
    assert.equal((await request('POST', `recycle_bin/${largeTrash.id}/restore-performance`, undefined, true)).status, 200);
    assert.equal((await db.prepare('SELECT contentHtml FROM driver_performance_reports WHERE id=?').bind(largeArchive.id).first()).contentHtml, largeArchive.contentHtml);

    await db.prepare(`CREATE TRIGGER reject_test BEFORE INSERT ON driver_performance_records
      WHEN NEW.driverId = 'd2' BEGIN SELECT RAISE(ABORT, 'test failure'); END`).run();
    const failed = await request('POST', 'driver_performance_records/import', {
      records: [input, { ...input, driverId: 'd2' }], source: 'csv',
    });
    assert.equal(failed.status, 500);
    assert.equal(await selectCount('driver_performance_records'), 0);
    assert.equal(await selectCount('audit_logs', "action = 'IMPORT_DRIVER_PERFORMANCE'"), 0);
    await db.prepare('DROP TRIGGER reject_test').run();

    const records = Array.from({ length: 1000 }, (_, index): DriverPerformanceInput => {
      const day = new Date(Date.UTC(2020, 0, 1 + index)).toISOString().slice(0, 10);
      return { ...input, periodStart: day, periodEnd: day, workingHours: 8, orders: 1, distanceKm: 10, violations: 0 };
    });
    const largeImport = await request('POST', 'driver_performance_records/import', { records, source: 'csv' });
    assert.equal(largeImport.status, 201, await largeImport.text());
    assert.equal(await selectCount('driver_performance_records'), 1000);
    assert.equal(await selectCount('audit_logs', "action = 'IMPORT_DRIVER_PERFORMANCE'"), 1);
    const excessive = await request('POST', 'driver_performance_records/import', {
      records: [...records, records[0]], source: 'csv',
    });
    assert.equal(excessive.status, 400);
    assert.equal(await selectCount('driver_performance_records'), 1000);
  } finally {
    await miniflare.dispose();
  }
});
