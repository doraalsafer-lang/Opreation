import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { onRequestDelete, onRequestGet, onRequestPost, onRequestPut } from '../functions/api/[[route]]';
import { signSessionToken } from '../functions/_shared/auth';
import type {
  DriverPerformanceConfigInput,
  DriverPerformanceInput,
  DriverPerformanceRecord,
  PerformanceDriver,
} from '../src/types/driverPerformance';
import {
  findInputPerformanceOverlaps,
  calculatePerformanceScore,
  parsePerformanceConfig,
  parsePerformanceInput,
  performancePercentageFromText,
  summarizeDriverPerformance,
} from '../src/utils/driverPerformance';
import { buildPerformanceCsvTemplate, parsePerformanceCsv } from '../src/utils/driverPerformanceCsv';
import { packPerformanceArchiveAssets, unpackPerformanceArchiveAssets } from '../src/utils/performanceBackup';
import { SYSTEM_COLLECTIONS_REGISTRY, computeChecksum, createSystemBackup, downloadBackupFile, restoreFromExternalJson } from '../src/services/backupService';
import type { UserProfile } from '../src/types';

const config: DriverPerformanceConfigInput = {
  periodDays: 30,
  weights: { workingHours: 20, orders: 40, delayMinutes: 10, distanceKm: 10, violations: 20, deliveryRate: 0, acceptanceRate: 0 },
  targets: { workingHours: 240, orders: 300, delayMinutes: 60, distanceKm: 3000, violations: 2, deliveryRate: 100, acceptanceRate: 100 },
};

const input: DriverPerformanceInput = {
  driverId: 'd1', periodStart: '2026-01-01', periodEnd: '2026-01-30',
  workingHours: 240, orders: 300, delayMinutes: 0, distanceKm: 3000, violations: 1, notes: '',
  improvementInstructions: 'Improve accuracy', deliveryRate: 85, acceptanceRate: 90,
};

const drivers: PerformanceDriver[] = [
  { id: 'd1', fullName: 'أحمد', iqamaNumber: '1000000001', status: 'active' },
  { id: 'd2', fullName: '=malicious', iqamaNumber: '١٠٠٠٠٠٠٠٠٢', status: 'active' },
];

function record(data: DriverPerformanceInput, id: string): DriverPerformanceRecord {
  return {
    ...data, id, driverName: data.driverId === 'd1' ? 'أحمد' : '=malicious',
    source: 'csv', importId: 'batch', createdById: 'gm', createdByName: 'Manager',
    updatedById: 'gm', updatedByName: 'Manager', createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z', revision: 0,
  };
}

test('period validation and overlap detection preserve explicit zero and prevent double counting', () => {
  assert.equal(parsePerformanceInput(input).ok, true);
  assert.equal(parsePerformanceInput({ ...input, workingHours: null }).ok, false);
  assert.equal(parsePerformanceInput({ ...input, periodStart: '2026-02-30' }).ok, false);
  assert.equal(parsePerformanceInput({ ...input, workingHours: 721 }).ok, false);
  assert.equal(parsePerformanceInput({ ...input, orders: 2.5 }).ok, false);
  assert.equal(parsePerformanceInput({ ...input, delayMinutes: -1 }).ok, false);
  assert.equal(parsePerformanceInput({ ...input, deliveryRate: -1 }).ok, false);
  assert.equal(parsePerformanceInput({ ...input, acceptanceRate: 100.01 }).ok, false);
  assert.equal(parsePerformanceInput({ ...input, improvementInstructions: 'x'.repeat(2001) }).ok, false);
  assert.equal(parsePerformanceInput({ ...input, deliveryRate: 0, acceptanceRate: null }).ok, true);
  const storedStrings = {
    ...input,
    workingHours: '240',
    orders: '300',
    delayMinutes: '60',
    distanceKm: '3000',
    violations: '2',
    deliveryRate: '88.5',
    acceptanceRate: '95',
  };
  assert.equal(parsePerformanceInput(storedStrings).ok, true);
  assert.equal(parsePerformanceInput({ ...storedStrings, orders: '300.5' }).ok, false);
  assert.equal(performancePercentageFromText('٨٥٫٥٪'), 85.5);
  assert.deepEqual(findInputPerformanceOverlaps([
    input,
    { ...input, periodStart: '2026-01-30', periodEnd: '2026-02-01' },
    { ...input, driverId: 'd2' },
    { ...input, periodStart: '2026-02-01', periodEnd: '2026-02-28' },
  ]), [[0, 1], [1, 3]]);
});

test('scores use configured targets, violations reduce priority and partial periods are not prorated', () => {
  const records = [
    record(input, 'r1'),
    record({ ...input, driverId: 'd2', violations: 0 }, 'r2'),
  ];
  assert.equal(parsePerformanceConfig({ ...config, weights: { ...config.weights, violations: 0 } }).ok, false);
  const summaries = summarizeDriverPerformance(drivers, records, '2026-01-01', '2026-01-30', config);
  assert.equal(summaries[0].driver.id, 'd2');
  assert.equal(summaries[0].score, 100);
  assert.equal(summaries[0].priority, 1);
  assert.equal(summaries[1].score, 90);
  assert.equal(summaries[1].priority, 2);
  assert.equal(summaries[1].ordersPerHour, 1.25);
  assert.equal(summaries[1].kmPerOrder, 10);
  const partial = summarizeDriverPerformance(drivers, records, '2026-01-15', '2026-01-30', config);
  assert.ok(partial.every((summary) => summary.score === null && summary.totals === null));
  assert.ok(partial.every((summary) => summary.boundaryRecords.length === 1));
  assert.ok(summarizeDriverPerformance(drivers, records, '2026-01-01', '2026-01-30', null)
    .every((summary) => summary.score === null));
  assert.throws(() => summarizeDriverPerformance(drivers, [records[0], { ...records[0], id: 'duplicate' }],
    '2026-01-01', '2026-01-30', config), /متداخلة/);
  const tinyTarget: DriverPerformanceConfigInput = {
    periodDays: 3660,
    weights: { workingHours: 80, orders: 0, delayMinutes: 0, distanceKm: 0, violations: 20, deliveryRate: 0, acceptanceRate: 0 },
    targets: { workingHours: Number.MIN_VALUE, orders: 0, delayMinutes: 0, distanceKm: 0, violations: 0, deliveryRate: 100, acceptanceRate: 100 },
  };
  const zeroes = { workingHours: 0, orders: 0, delayMinutes: 0, distanceKm: 0, violations: 0 };
  assert.equal(calculatePerformanceScore(zeroes, 1, tinyTarget), 20);
  assert.equal(calculatePerformanceScore({ ...zeroes, workingHours: Number.MIN_VALUE }, 1, tinyTarget), 100);
});

test('rates use day-weighted averages, influence ranking and never treat missing values as zero', () => {
  const rateConfig: DriverPerformanceConfigInput = {
    ...config,
    weights: { ...config.weights, orders: 20, deliveryRate: 10, acceptanceRate: 10 },
  };
  const periods = [
    record({ ...input, periodEnd: '2026-01-10', workingHours: 80, orders: 100, distanceKm: 1000,
      violations: 0, deliveryRate: 80, acceptanceRate: 90 }, 'p1'),
    record({ ...input, periodStart: '2026-01-11', workingHours: 160, orders: 200, distanceKm: 2000,
      violations: 0, deliveryRate: 50, acceptanceRate: 60 }, 'p2'),
    record({ ...input, driverId: 'd2', violations: 0, deliveryRate: 70, acceptanceRate: 70 }, 'p3'),
  ];
  const summaries = summarizeDriverPerformance(drivers, periods, '2026-01-01', '2026-01-30', rateConfig);
  const first = summaries.find((summary) => summary.driver.id === 'd1')!;
  assert.deepEqual(first.rates, { deliveryRate: 60, acceptanceRate: 70 });
  assert.equal(first.score, 93);
  assert.equal(first.priority, 2);
  assert.equal(summaries[0].driver.id, 'd2');
  assert.equal(summaries[0].score, 94);
  const missing = summarizeDriverPerformance(drivers, [
    periods[0], { ...periods[1], deliveryRate: null },
  ], '2026-01-01', '2026-01-30', rateConfig).find((summary) => summary.driver.id === 'd1')!;
  assert.equal(missing.rates.deliveryRate, null);
  assert.equal(missing.rates.acceptanceRate, 70);
  assert.equal(missing.score, null);
  assert.equal(missing.priority, null);
  const legacyScore = summarizeDriverPerformance(drivers, [
    periods[0], { ...periods[1], deliveryRate: null, acceptanceRate: null },
  ], '2026-01-01', '2026-01-30', config).find((summary) => summary.driver.id === 'd1')!;
  assert.equal(legacyScore.score, 100);
  const shortPeriod = summarizeDriverPerformance(drivers, [periods[0]], '2026-01-01', '2026-01-10', rateConfig)
    .find((summary) => summary.driver.id === 'd1')!;
  assert.equal(shortPeriod.score, 97);
  assert.equal(parsePerformanceConfig({ ...rateConfig, targets: { ...rateConfig.targets, deliveryRate: 101 } }).ok, false);
  assert.equal(parsePerformanceConfig({ ...rateConfig, targets: { ...rateConfig.targets, acceptanceRate: 0 } }).ok, false);
});

test('legacy settings retain existing weights until the manager configures the new rates', () => {
  const legacy = {
    periodDays: 30,
    weights: { workingHours: 20, orders: 40, delayMinutes: 10, distanceKm: 10, violations: 20 },
    targets: { workingHours: 240, orders: 300, delayMinutes: 60, distanceKm: 3000, violations: 2 },
  };
  assert.equal(parsePerformanceConfig(legacy).ok, false);
  const parsed = parsePerformanceConfig(legacy, true);
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.value, config);
  assert.equal(parsePerformanceConfig({
    ...legacy, weights: { ...legacy.weights, deliveryRate: 10 },
  }, true).ok, false);
});

test('CSV template and import support Arabic digits, quoted fields, semicolons and explicit zero', () => {
  const template = buildPerformanceCsvTemplate(drivers, 'ar');
  assert.ok(template.startsWith('\uFEFF'));
  assert.match(template, /"'=malicious"/);
  for (const header of ['ملاحظات', 'تعليمات تحسين الأداء', 'نسبة التوصيل', 'نسبة استلام الطلب',
    'الأيام المسجلة (يحسبها النظام)', 'الطلبات لكل ساعة (يحسبها النظام)', 'كم لكل طلب (يحسبها النظام)',
    'التقييم % (يحسبه النظام)', 'أولوية الإسناد (يحسبها النظام)']) {
    assert.ok(template.includes(header));
  }
  const englishTemplate = buildPerformanceCsvTemplate(drivers, 'en');
  for (const header of ['notes', 'improvement_instructions', 'delivery_rate', 'order_acceptance_rate',
    'recorded_days_auto', 'orders_per_hour_auto', 'km_per_order_auto', 'score_percent_auto', 'assignment_priority_auto']) {
    assert.ok(englishTemplate.includes(`"${header}"`));
  }
  const header = 'driver_id_or_iqama;driver_name;period_start;period_end;working_hours;orders_count;delay_minutes;distance_km;violations_count;notes';
  const content = `${header}\r\n١٠٠٠٠٠٠٠٠٢;"Name; quoted";٢٠٢٦-٠١-٠١;٢٠٢٦-٠١-٣٠;٢٤٠;٣٠٠;٠;٣٠٠٠,٥;١;"line one\nline two"\r\n` +
    'd1;أحمد;;;;;;;;\r\n';
  const result = parsePerformanceCsv(content, drivers);
  assert.deepEqual(result.issues, []);
  assert.equal(result.inputs.length, 1);
  assert.equal(result.inputs[0].driverId, 'd2');
  assert.equal(result.inputs[0].distanceKm, 3000.5);
  assert.equal(result.inputs[0].delayMinutes, 0);
  assert.equal(result.inputs[0].notes, 'line one\nline two');
  assert.equal(result.inputs[0].improvementInstructions, '');
  assert.equal(result.inputs[0].deliveryRate, null);
  assert.equal(result.inputs[0].acceptanceRate, null);
  assert.equal(result.skippedBlankRows, 1);
  const missing = parsePerformanceCsv(`${header}\nd1;Name;2026-01-01;2026-01-02;8;;0;10;0;`, drivers);
  assert.equal(missing.inputs.length, 0);
  assert.match(missing.issues[0].message, /اكتب 0/);
  assert.match(parsePerformanceCsv(`${header}\nd1;"broken`, drivers).issues[0].message, /اقتباس/);
  assert.match(parsePerformanceCsv(`${header};other\nd1;Name;;;;;;;;;42`, drivers).issues[0].message, /أعمدة غير معروفة/);
  assert.match(parsePerformanceCsv(`${header}\nd1;Name;;;;;;;;;42`, drivers).issues[0].message, /أعمدة إضافية غير معروفة/);
  const newHeader = `${header};improvement_instructions;delivery_rate;order_acceptance_rate`;
  const enriched = parsePerformanceCsv(`${newHeader}\nd1;Name;2026-01-01;2026-01-02;8;2;0;10;0;"ملاحظة";"تحسين؛ الأداء";٨٥٫٥٪;٠%`, drivers);
  assert.deepEqual(enriched.issues, []);
  assert.equal(enriched.inputs[0].notes, 'ملاحظة');
  assert.equal(enriched.inputs[0].improvementInstructions, 'تحسين؛ الأداء');
  assert.equal(enriched.inputs[0].deliveryRate, 85.5);
  assert.equal(enriched.inputs[0].acceptanceRate, 0);
  const arabicHeader = template.split(/\r?\n/)[0];
  const arabic = parsePerformanceCsv(`${arabicHeader}\nd1,أحمد,2026-01-01,2026-01-02,8,2,0,10,0,ملاحظة,توجيه,0%,١٠٠٪`, drivers);
  assert.deepEqual(arabic.issues, []);
  assert.deepEqual(
    [arabic.inputs[0].notes, arabic.inputs[0].improvementInstructions, arabic.inputs[0].deliveryRate, arabic.inputs[0].acceptanceRate],
    ['ملاحظة', 'توجيه', 0, 100],
  );
  assert.ok(parsePerformanceCsv(`${newHeader}\nd1;Name;2026-01-01;2026-01-02;8;2;0;10;0;;;101;90`, drivers).issues.length);
  assert.ok(parsePerformanceCsv(`${newHeader}\nd1;Name;2026-01-01;2026-01-02;8;2;0;10;0;;;abc;90`, drivers).issues.length);
  assert.ok(parsePerformanceCsv(`${newHeader}\nd1;Name;;;;;;;;;instructions;;`, drivers).issues.length);
});

test('one CSV template links platforms and contracts and reserves calculated indicators', () => {
  const platforms = [{ id: 'p1', name: 'Platform One' }, { id: 'p2', name: 'Platform Two' }];
  const contracts = [
    { id: 'c1', platformId: 'p1', contractNumber: 'C-1' },
    { id: 'c2', platformId: 'p2', contractNumber: 'C-2' },
  ];
  const assignedDrivers = [{ ...drivers[0], platformId: 'c1' }, { ...drivers[1], platformId: 'p2' }];
  const template = buildPerformanceCsvTemplate(assignedDrivers, 'en', platforms, contracts);
  assert.match(template, /"platform_id_or_name","contract_id_or_number"/);
  assert.match(template, /"p1","c1"/);
  assert.match(template, /"p2",""/);
  const header = template.split(/\r?\n/)[0];
  const csv = `${header}\n` +
    'd1,أحمد,2026-01-01,2026-01-30,240,300,0,3000,1,Notes,Improve,85,90,Platform One,C-1\n';
  const parsed = parsePerformanceCsv(csv, assignedDrivers, platforms, contracts);
  assert.deepEqual(parsed.issues, []);
  assert.equal(parsed.inputs[0].platformId, 'p1');
  assert.equal(parsed.inputs[0].contractId, 'c1');
  assert.equal(parsePerformanceCsv(csv.replace('Platform One,C-1', 'Platform One,C-2'),
    assignedDrivers, platforms, contracts).issues.length, 1);
  assert.match(parsePerformanceCsv(csv, assignedDrivers,
    [...platforms, { id: 'p3', name: 'Platform One' }], contracts).issues[0].message, /مكرر/);
  const duplicateContracts = [...contracts, { id: 'c3', platformId: 'p1', contractNumber: 'C-1' }];
  assert.match(parsePerformanceCsv(csv, assignedDrivers, platforms, duplicateContracts).issues[0].message, /مكرر/);
  assert.equal(parsePerformanceCsv(csv.replace('Platform One,C-1', 'p1,c1'),
    assignedDrivers, platforms, duplicateContracts).inputs[0].contractId, 'c1');
  assert.match(parsePerformanceCsv(csv, assignedDrivers, platforms, contracts.slice(1)).issues[0].message, /غير موجود/);
  const contractOnly = parsePerformanceCsv(csv.replace('Platform One,C-1', ',c1'), assignedDrivers, platforms, contracts);
  assert.equal(contractOnly.inputs[0].platformId, 'p1');
  assert.equal(contractOnly.inputs[0].contractId, 'c1');
  assert.equal(parsePerformanceCsv(template, assignedDrivers, platforms, contracts).skippedBlankRows, 2);

  const withCalculatedValues = csv.replace('Platform One,C-1\n', 'Platform One,C-1,30,1.25,10,90,1\n');
  const rejected = parsePerformanceCsv(withCalculatedValues, assignedDrivers, platforms, contracts);
  assert.equal(rejected.inputs.length, 0);
  assert.match(rejected.issues[0].message, /اترك أعمدة النتائج المحسوبة فارغة/);
  const englishError = parsePerformanceCsv(withCalculatedValues, assignedDrivers, platforms, contracts, 'en');
  assert.match(englishError.issues[0].message, /Leave calculated-result columns blank/);
  const onlyCalculated = parsePerformanceCsv(`${header}\nd1,أحمد,,,,,,,,,,,,,,30`, assignedDrivers, platforms, contracts);
  assert.match(onlyCalculated.issues[0].message, /اترك أعمدة النتائج المحسوبة فارغة/);
  const spacedFormula = buildPerformanceCsvTemplate([{ ...assignedDrivers[0], fullName: '  =malicious' }],
    'en', platforms, contracts);
  assert.match(spacedFormula, /"'  =malicious"/);
});

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

async function setup() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, fullName TEXT, role TEXT, status TEXT, isTemporaryPassword INTEGER);
    INSERT INTO users VALUES ('gm','Manager','general_manager','active',0),
      ('op','Operator','operations_manager','active',0), ('sup','Supervisor','supervisor','active',0),
      ('sh','Reader','stakeholder','active',0), ('fm','Freelancer','freelancer_manager','active',0),
      ('admin','Administrator','admin','active',0), ('exec','Executive','executive','active',0);
    CREATE TABLE drivers (id TEXT PRIMARY KEY, fullName TEXT, iqamaNumber TEXT, employmentType TEXT);
    INSERT INTO drivers VALUES ('d1','أحمد','1000000001','on_sponsorship'),
      ('d2','Ali','1000000002','on_sponsorship');
  `);
  let beforeBatch: (() => void) | undefined;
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
        const callback = beforeBatch;
        beforeBatch = undefined;
        callback();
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
  const env = { DB: db, AUTH_SECRET: 'test-secret-with-enough-length' };
  const tokens: Record<string, string> = {};
  for (const id of ['gm', 'op', 'sup', 'sh', 'fm', 'admin', 'exec']) {
    tokens[id] = await signSessionToken(env, { id });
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
  return { sqlite, db, request, beforeNextBatch(callback: () => void) { beforeBatch = callback; } };
}

test('simultaneous dashboard vehicle reads tolerate an already completed schema migration', { timeout: 10000 }, async () => {
  const { sqlite, db, request } = await setup();
  sqlite.exec("CREATE TABLE vehicles (id TEXT PRIMARY KEY, status TEXT); INSERT INTO vehicles VALUES ('v1', 'in_operation')");
  const prepare = db.prepare.bind(db);
  let reads = 0;
  let alterations = 0;
  let releaseReads = () => {};
  const bothReads = new Promise<void>((resolve) => { releaseReads = resolve; });
  db.prepare = (sql: string) => {
    const statement = prepare(sql);
    if (sql === 'PRAGMA table_info("vehicles")' && reads < 2) {
      const read = statement.all.bind(statement);
      statement.all = async () => {
        const result = await read();
        if (++reads === 2) releaseReads();
        await bothReads;
        return result;
      };
    }
    if (sql.startsWith('ALTER TABLE vehicles ADD COLUMN')) alterations++;
    return statement;
  };
  const responses = await Promise.all([request('GET', 'vehicles', 'op'), request('GET', 'vehicles', 'op')]);
  assert.equal(alterations, 2);
  assert.deepEqual(responses.map((response) => response.status), [200, 200]);
  assert.deepEqual(await responses[0].json(), [{ id: 'v1', status: 'in_operation', dayShiftStartTime: null }]);
  assert.ok(sqlite.prepare("PRAGMA table_info('vehicles')").all().some((column) => column.name === 'dayShiftStartTime'));
});

test('a vehicle migration failure remains an explicit API error', async () => {
  const { sqlite, request } = await setup();
  sqlite.exec("CREATE TABLE vehicles (id TEXT PRIMARY KEY, status TEXT); PRAGMA query_only = ON");
  assert.equal((await request('GET', 'vehicles', 'op')).status, 500);
});

test('existing databases migrate without changing records or legacy scoring settings', async () => {
  const { sqlite, request } = await setup();
  sqlite.exec(`
    CREATE TABLE driver_performance_records (
      id TEXT PRIMARY KEY, driverId TEXT NOT NULL, driverName TEXT NOT NULL, periodStart TEXT NOT NULL,
      periodEnd TEXT NOT NULL, workingHours REAL NOT NULL, orders INTEGER NOT NULL, delayMinutes INTEGER NOT NULL,
      distanceKm REAL NOT NULL, violations INTEGER NOT NULL, notes TEXT NOT NULL DEFAULT '', source TEXT NOT NULL,
      importId TEXT, createdById TEXT NOT NULL, createdByName TEXT NOT NULL, updatedById TEXT NOT NULL,
      updatedByName TEXT NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE driver_performance_settings (
      id TEXT PRIMARY KEY, periodDays INTEGER NOT NULL, weights TEXT NOT NULL, targets TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 0, updatedAt TEXT NOT NULL, updatedById TEXT NOT NULL, updatedByName TEXT NOT NULL
    );
    INSERT INTO driver_performance_records VALUES
      ('old','d1','أحمد','2026-01-01','2026-01-30',240,300,0,3000,1,'legacy note','csv',
       NULL,'gm','Manager','gm','Manager','now','now',0);
  `);
  const oldWeights = { workingHours: 20, orders: 40, delayMinutes: 10, distanceKm: 10, violations: 20 };
  const oldTargets = { workingHours: 240, orders: 300, delayMinutes: 60, distanceKm: 3000, violations: 2 };
  sqlite.prepare(`INSERT INTO driver_performance_settings VALUES ('global', 30, ?, ?, 0, 'now', 'gm', 'Manager')`)
    .run(JSON.stringify(oldWeights), JSON.stringify(oldTargets));
  const stakeholderRead = await request('GET', 'driver_performance_records', 'sh');
  assert.equal(stakeholderRead.status, 200);
  const [unmigrated] = await stakeholderRead.json() as object[];
  const parsed = parsePerformanceInput(unmigrated);
  assert.ok(parsed.ok);
  assert.equal(parsed.value.deliveryRate, null);
  assert.equal(parsed.value.improvementInstructions, '');
  const reads = await Promise.all([
    request('GET', 'driver_performance_records', 'gm'),
    request('GET', 'driver_performance_settings', 'gm'),
  ]);
  assert.deepEqual(reads.map((response) => response.status), [200, 200]);
  assert.deepEqual({ ...sqlite.prepare('SELECT notes, improvementInstructions, deliveryRate, acceptanceRate FROM driver_performance_records').get() },
    { notes: 'legacy note', improvementInstructions: '', deliveryRate: null, acceptanceRate: null });
  assert.deepEqual({ ...sqlite.prepare('SELECT weights, targets FROM driver_performance_settings').get() },
    { weights: JSON.stringify(oldWeights), targets: JSON.stringify(oldTargets) });
  assert.throws(() => sqlite.prepare('UPDATE driver_performance_records SET deliveryRate = 101 WHERE id = ?').run('old'));
  assert.equal((await request('POST', 'driver_performance_settings', 'gm', {
    periodDays: 30, weights: oldWeights, targets: oldTargets, expectedRevision: 0,
  })).status, 400);
  assert.equal((await request('PUT', 'driver_performance_records/old', 'gm', {
    ...input, deliveryRate: 101, expectedRevision: 0,
  })).status, 400);
  sqlite.close();
});

test('performance API enforces roles, atomic imports, overlaps, revisions and audit', async () => {
  const { sqlite, request } = await setup();
  assert.equal((await request('GET', 'driver_performance_records', 'sup')).status, 200);
  assert.equal((await request('GET', 'driver_performance_records', 'fm')).status, 403);
  assert.equal((await request('GET', 'driver_performance_records', 'sh')).status, 200);
  assert.equal((await request('GET', 'driver_performance_settings', 'admin')).status, 200);
  assert.equal((await request('POST', 'driver_performance_settings', 'sup', { ...config, expectedRevision: null })).status, 403);
  assert.equal((await request('POST', 'driver_performance_settings', 'gm', { ...config, expectedRevision: null })).status, 200);
  assert.equal((await request('POST', 'driver_performance_settings', 'gm', { ...config, expectedRevision: null })).status, 409);
  assert.equal((await request('POST', 'driver_performance_settings', 'op', { ...config, expectedRevision: 0 })).status, 200);

  const second = { ...input, driverId: 'd2' };
  assert.equal((await request('POST', 'driver_performance_records/import', 'sh', { records: [input], source: 'manual' })).status, 403);
  assert.equal((await request('POST', 'driver_performance_records/import', 'exec', { records: [input], source: 'manual' })).status, 403);
  assert.equal((await request('POST', 'driver_performance_records/import', 'sup', {
    records: [input, second], source: 'csv',
  })).status, 201);
  const conflict = await request('POST', 'driver_performance_records/import', 'gm', {
    records: [{ ...input, periodStart: '2026-01-30', periodEnd: '2026-01-31', workingHours: 2 }], source: 'manual',
  });
  assert.equal(conflict.status, 409);
  assert.equal(((await conflict.json()) as { conflicts: unknown[] }).conflicts.length, 1);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM driver_performance_records').get()?.n, 2);
  assert.deepEqual({ ...sqlite.prepare("SELECT improvementInstructions, deliveryRate, acceptanceRate FROM driver_performance_records WHERE driverId = 'd1'").get() },
    { improvementInstructions: 'Improve accuracy', deliveryRate: 85, acceptanceRate: 90 });
  const saved = sqlite.prepare("SELECT id, revision FROM driver_performance_records WHERE driverId = 'd1'").get() as { id: string; revision: number };
  assert.equal((await request('PUT', `driver_performance_records/${saved.id}`, 'sup', { ...input, expectedRevision: 1 })).status, 409);
  const { improvementInstructions, deliveryRate, acceptanceRate, ...legacyInput } = input;
  assert.equal((await request('PUT', `driver_performance_records/${saved.id}`, 'sup', { ...legacyInput, notes: 'updated', expectedRevision: 0 })).status, 200);
  assert.deepEqual({ ...sqlite.prepare("SELECT notes, improvementInstructions, deliveryRate, acceptanceRate FROM driver_performance_records WHERE driverId = 'd1'").get() },
    { notes: 'updated', improvementInstructions, deliveryRate, acceptanceRate });
  assert.equal((await request('DELETE', `driver_performance_records/${saved.id}?expectedRevision=0`, 'gm')).status, 409);
  assert.equal((await request('DELETE', `driver_performance_records/${saved.id}?expectedRevision=1`, 'gm')).status, 200);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'DELETE_DRIVER_PERFORMANCE'").get()?.n, 1);
  assert.equal((await request('POST', 'driver_performance_records', 'gm', input)).status, 403);
  assert.equal((await request('PUT', 'driver_performance_settings/global', 'gm', config)).status, 403);
  assert.equal((await request('DELETE', 'driver_performance_settings/global', 'gm')).status, 403);
  sqlite.close();
});

test('performance API validates platform-contract links and preserves historical associations', async () => {
  const { sqlite, request } = await setup();
  assert.equal((await request('GET', 'delivery_platforms', 'gm')).status, 200);
  assert.equal((await request('GET', 'platform_contracts', 'gm')).status, 200);
  sqlite.exec(`
    INSERT INTO delivery_platforms (id, name) VALUES ('p1','Platform One'), ('p2','Platform Two');
    INSERT INTO platform_contracts (id, platformId, name, contractNumber)
      VALUES ('c1','p1','Platform One','C-1'), ('c2','p2','Platform Two','C-2');
  `);
  const linked = { ...input, platformId: 'p1', contractId: 'c1' };
  assert.equal((await request('POST', 'driver_performance_records/import', 'gm',
    { records: [{ ...linked, contractId: 'c2' }], source: 'manual' })).status, 400);
  assert.equal((await request('POST', 'driver_performance_records/import', 'gm',
    { records: [{ ...linked, platformId: 'missing' }], source: 'manual' })).status, 400);
  assert.equal((await request('POST', 'driver_performance_records/import', 'gm',
    { records: [linked], source: 'manual' })).status, 201);
  const saved = sqlite.prepare("SELECT id, platformId, platformName, contractId, contractNumber FROM driver_performance_records WHERE driverId = 'd1'")
    .get() as { id: string; platformId: string; platformName: string; contractId: string; contractNumber: string };
  assert.deepEqual({ ...saved }, {
    id: saved.id, platformId: 'p1', platformName: 'Platform One', contractId: 'c1', contractNumber: 'C-1',
  });
  assert.equal((await request('POST', 'driver_performance_records/import', 'gm', {
    records: [{ ...linked, platformId: 'p2', contractId: 'c2' }], source: 'manual',
  })).status, 409);
  sqlite.exec("DELETE FROM platform_contracts WHERE id = 'c1'; DELETE FROM delivery_platforms WHERE id = 'p1'");
  assert.equal((await request('PUT', `driver_performance_records/${saved.id}`, 'gm', {
    ...input, notes: 'updated by old client', expectedRevision: 0,
  })).status, 200);
  assert.deepEqual({ ...sqlite.prepare('SELECT platformId, platformName, contractId, contractNumber FROM driver_performance_records WHERE id = ?').get(saved.id) },
    { platformId: 'p1', platformName: 'Platform One', contractId: 'c1', contractNumber: 'C-1' });
  assert.equal((await request('PUT', `driver_performance_records/${saved.id}`, 'gm', {
    ...input, platformId: 'p2', contractId: 'c2', expectedRevision: 1,
  })).status, 200);
  assert.deepEqual({ ...sqlite.prepare('SELECT platformId, platformName, contractId, contractNumber FROM driver_performance_records WHERE id = ?').get(saved.id) },
    { platformId: 'p2', platformName: 'Platform Two', contractId: 'c2', contractNumber: 'C-2' });
  sqlite.close();
});

test('archived reports are fixed, access-controlled, idempotent and available to backups', async () => {
  const { sqlite, request } = await setup();
  await request('GET', 'driver_performance_records', 'gm');
  const payload = {
    id: 'performance-abcdef01', title: 'January performance', periodStart: '2026-01-01', periodEnd: '2026-01-30',
    platformScope: 'specific', platformId: 'p1', platformName: 'Platform One',
    contractScope: 'specific', contractId: 'c1', contractNumber: 'C-1',
    driverCount: 1, language: 'en', generatedAt: '2026-01-31T12:00:00.000Z',
    contentHtml: '<!DOCTYPE html><html><head><title>Fixed report</title></head><body>Original score: 90%</body></html>',
  };
  assert.equal((await request('POST', 'driver_performance_reports', 'sh', payload)).status, 403);
  assert.equal((await request('POST', 'driver_performance_reports', 'exec', payload)).status, 403);
  assert.equal((await request('POST', 'driver_performance_reports', 'gm', payload)).status, 201);
  assert.equal((await request('POST', 'driver_performance_reports', 'gm', payload)).status, 201);
  assert.equal((await request('POST', 'driver_performance_reports', 'gm', { ...payload, title: 'Changed' })).status, 409);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'ARCHIVE_DRIVER_PERFORMANCE_REPORT'").get()?.n, 1);
  assert.equal((await request('GET', 'driver_performance_reports', 'fm')).status, 403);
  const list = await request('GET', 'driver_performance_reports', 'sh');
  assert.equal(list.status, 200);
  const reports = await list.json() as Array<Record<string, unknown>>;
  assert.equal(reports[0].title, payload.title);
  assert.equal(Object.hasOwn(reports[0], 'contentHtml'), false);
  const archived = await request('GET', `driver_performance_reports/${payload.id}`, 'sup');
  assert.equal(archived.status, 200);
  assert.equal((await archived.json() as { contentHtml: string }).contentHtml, payload.contentHtml);
  assert.equal((await request('GET', 'driver_performance_reports?includeContent=1', 'sup')).status, 403);
  const backup = await request('GET', 'driver_performance_reports?includeContent=1', 'admin');
  assert.equal(backup.status, 200);
  assert.equal(((await backup.json()) as Array<{ contentHtml: string }>)[0].contentHtml, payload.contentHtml);
  assert.equal((await request('PUT', `driver_performance_reports/${payload.id}`, 'gm', payload)).status, 403);
  assert.equal((await request('DELETE', `driver_performance_reports/${payload.id}`, 'exec')).status, 403);
  assert.equal((await request('POST', 'driver_performance_reports', 'gm', {
    ...payload, id: 'performance-abcdef02', contentHtml: '<!DOCTYPE html><html></html>',
  })).status, 400);
  assert.equal((await request('POST', 'driver_performance_reports', 'gm', {
    ...payload, id: 'performance-abcdef03', contractScope: 'specific', contractId: null,
  })).status, 400);
  assert.equal((await request('POST', 'driver_performance_reports', 'gm', {
    ...payload, id: 'performance-abcdef04', contentHtml: payload.contentHtml + 'x'.repeat(1_500_001),
  })).status, 400);
  sqlite.close();
});

test('performance trash is atomic, role-restricted, recoverable and preserves archived snapshots', async () => {
  const { sqlite, request } = await setup();
  assert.equal((await request('POST', 'driver_performance_records/import', 'gm', { records: [input], source: 'manual' })).status, 201);
  const original = sqlite.prepare('SELECT * FROM driver_performance_records').get() as Record<string, unknown>;
  const report = {
    id: 'performance-aaaaaaaa', title: 'Snapshot', periodStart: input.periodStart, periodEnd: input.periodEnd,
    platformScope: 'all', platformId: null, platformName: 'All', contractScope: 'all', contractId: null,
    contractNumber: 'All', driverCount: 1, language: 'en', generatedAt: '2026-01-31T12:00:00.000Z',
    contentHtml: '<!DOCTYPE html><html><head><title>Original</title></head><body>Fixed snapshot</body></html>',
  };
  assert.equal((await request('POST', 'driver_performance_reports', 'gm', report)).status, 201);
  const savedReport = { ...sqlite.prepare('SELECT * FROM driver_performance_reports').get() };
  for (const role of ['exec', 'sh', 'fm']) {
    assert.equal((await request('DELETE', `driver_performance_records/${original.id}?expectedRevision=0`, role)).status, 403);
    assert.equal((await request('DELETE', `driver_performance_reports/${report.id}`, role)).status, 403);
  }
  assert.equal((await request('DELETE', `driver_performance_records/${original.id}?expectedRevision=0`, 'admin')).status, 200);
  assert.deepEqual({ ...sqlite.prepare('SELECT * FROM driver_performance_reports').get() }, savedReport);
  const trashedRecord = sqlite.prepare("SELECT * FROM recycle_bin WHERE originalCollection='driver_performance_records'").get() as { id: string; payload: string };
  assert.deepEqual(JSON.parse(trashedRecord.payload), { ...original });
  assert.equal((await request('GET', 'recycle_bin', 'sup')).status, 403);
  assert.equal((await request('POST', `recycle_bin/${trashedRecord.id}/restore-performance`, 'gm')).status, 403);
  assert.equal((await request('PUT', `recycle_bin/${trashedRecord.id}`, 'sup', { payload: '{}' })).status, 403);
  assert.equal((await request('DELETE', `recycle_bin/${trashedRecord.id}`, 'sup')).status, 403);
  assert.equal((await request('POST', 'recycle_bin', 'sup', { originalCollection: 'driver_performance_records' })).status, 403);

  assert.equal((await request('POST', 'driver_performance_records/import', 'sup', { records: [input], source: 'manual' })).status, 201);
  assert.equal((await request('POST', `recycle_bin/${trashedRecord.id}/restore-performance`, 'admin')).status, 409);
  assert.ok(sqlite.prepare('SELECT id FROM recycle_bin WHERE id=?').get(trashedRecord.id));
  const replacement = sqlite.prepare('SELECT id FROM driver_performance_records').get() as { id: string };
  assert.equal((await request('DELETE', `driver_performance_records/${replacement.id}?expectedRevision=0`, 'op')).status, 200);
  assert.equal((await request('POST', `recycle_bin/${trashedRecord.id}/restore-performance`, 'admin')).status, 200);
  const restored = sqlite.prepare('SELECT * FROM driver_performance_records WHERE id=?').get(original.id as string) as Record<string, unknown>;
  assert.equal(restored.revision, 1);
  assert.equal(restored.createdAt, original.createdAt);
  assert.equal(restored.notes, original.notes);
  assert.equal(restored.updatedById, 'admin');
  assert.equal((await request('POST', `recycle_bin/${trashedRecord.id}/restore-performance`, 'admin')).status, 404);
  assert.equal((await request('DELETE', `driver_performance_reports/${report.id}`, 'sup')).status, 200);
  assert.ok(sqlite.prepare('SELECT id FROM driver_performance_records WHERE id=?').get(original.id as string));
  const trashedReport = sqlite.prepare("SELECT * FROM recycle_bin WHERE originalCollection='driver_performance_reports'").get() as { id: string };
  assert.equal((await request('POST', `recycle_bin/${trashedReport.id}/restore-performance`, 'admin')).status, 200);
  assert.deepEqual({ ...sqlite.prepare('SELECT * FROM driver_performance_reports').get() }, savedReport);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action='RESTORE_DRIVER_PERFORMANCE'").get()?.n, 2);

  sqlite.exec(`CREATE TRIGGER reject_trash_audit BEFORE INSERT ON audit_logs
    WHEN NEW.action = 'DELETE_DRIVER_PERFORMANCE' BEGIN SELECT RAISE(ABORT, 'audit failure'); END`);
  assert.equal((await request('DELETE', `driver_performance_records/${original.id}?expectedRevision=1`, 'gm')).status, 500);
  assert.ok(sqlite.prepare('SELECT id FROM driver_performance_records WHERE id=?').get(original.id as string));
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM recycle_bin WHERE originalId=?').get(original.id as string)?.n, 0);
  sqlite.close();
});

test('backup deduplicates deleted report artwork and restores the exact recycle-bin payload', () => {
  const image = `data:image/png;base64,${'A'.repeat(16000)}`;
  const html = `<!DOCTYPE html><html><head></head><body><svg><image id="performance-archive-header" href="${image}"></image></svg></body></html>`;
  const data = {
    driver_performance_reports: [{ id: 'report', contentHtml: html }],
    recycle_bin: [
      { id: 'trash', originalCollection: 'driver_performance_reports', payload: JSON.stringify({ id: 'old' }), performanceContentHtml: html },
      { id: 'old-trash', originalCollection: 'driver_performance_reports', payload: JSON.stringify({ id: 'older', contentHtml: html }) },
    ],
  };
  const packed = packPerformanceArchiveAssets(data);
  assert.ok(JSON.stringify(packed).length < JSON.stringify(data).length - 10000);
  assert.deepEqual(unpackPerformanceArchiveAssets(packed), data);
  const onlyTrash = { recycle_bin: data.recycle_bin };
  assert.deepEqual(unpackPerformanceArchiveAssets(packPerformanceArchiveAssets(onlyTrash)), onlyTrash);
});

test('trash migration, stale deletes, duplicate IDs and restore failures preserve recoverable data', async () => {
  const { sqlite, request, beforeNextBatch } = await setup();
  sqlite.exec('CREATE TABLE recycle_bin (id TEXT PRIMARY KEY, originalCollection TEXT, payload TEXT)');
  assert.equal((await request('POST', 'driver_performance_records/import', 'gm', { records: [input], source: 'manual' })).status, 201);
  const id = (sqlite.prepare('SELECT id FROM driver_performance_records').get() as { id: string }).id;
  beforeNextBatch(() => sqlite.prepare('UPDATE driver_performance_records SET revision=revision+1 WHERE id=?').run(id));
  assert.equal((await request('DELETE', `driver_performance_records/${id}?expectedRevision=0`, 'gm')).status, 409);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM recycle_bin').get()?.n, 0);
  assert.equal((await request('DELETE', `driver_performance_records/${id}?expectedRevision=1`, 'sup')).status, 200);
  const trash = sqlite.prepare('SELECT id, payload FROM recycle_bin').get() as { id: string; payload: string };
  const old = JSON.parse(trash.payload) as Record<string, unknown>;
  const cols = Object.keys(old);
  sqlite.prepare(`INSERT INTO driver_performance_records (${cols.map((column) => `"${column}"`).join(',')})
    VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((column) => old[column] as SQLInputValue));
  assert.equal((await request('POST', `recycle_bin/${trash.id}/restore-performance`, 'admin')).status, 409);
  assert.ok(sqlite.prepare('SELECT id FROM recycle_bin WHERE id=?').get(trash.id));
  sqlite.prepare('DELETE FROM driver_performance_records WHERE id=?').run(id);
  sqlite.exec(`CREATE TRIGGER reject_restore_audit BEFORE INSERT ON audit_logs
    WHEN NEW.action = 'RESTORE_DRIVER_PERFORMANCE' BEGIN SELECT RAISE(ABORT, 'audit failure'); END`);
  assert.equal((await request('POST', `recycle_bin/${trash.id}/restore-performance`, 'admin')).status, 500);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM driver_performance_records').get()?.n, 0);
  assert.ok(sqlite.prepare('SELECT id FROM recycle_bin WHERE id=?').get(trash.id));
  sqlite.exec('DROP TRIGGER reject_restore_audit');
  assert.equal((await request('POST', `recycle_bin/${trash.id}/restore-performance`, 'admin')).status, 200);
  assert.equal((await request('POST', 'recycle_bin', 'gm', {
    id: 'temporary', originalCollection: 'documents', deletedByUserId: 'gm',
  })).status, 201);
  assert.equal((await request('DELETE', 'recycle_bin/temporary', 'gm')).status, 200);
  sqlite.close();
});

test('archive scope columns migrate independently from fully migrated performance records', async () => {
  const { sqlite, request } = await setup();
  await request('GET', 'driver_performance_records', 'gm');
  sqlite.exec(`DROP TABLE driver_performance_reports;
    CREATE TABLE driver_performance_reports (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, periodStart TEXT NOT NULL, periodEnd TEXT NOT NULL,
      platformId TEXT, platformName TEXT NOT NULL, contractId TEXT, contractNumber TEXT NOT NULL,
      driverCount INTEGER NOT NULL, language TEXT NOT NULL, generatedAt TEXT NOT NULL, createdAt TEXT NOT NULL,
      createdById TEXT NOT NULL, createdByName TEXT NOT NULL, contentHtml TEXT NOT NULL
    );
    INSERT INTO driver_performance_reports VALUES (
      'performance-abcdef01','Legacy','2026-01-01','2026-01-30','p1','Platform One',
      'c1','C-1',1,'en','2026-01-31','2026-01-31','gm','Manager','<!DOCTYPE html><html><head></head></html>'
    );`);
  const response = await request('GET', 'driver_performance_reports', 'gm');
  assert.equal(response.status, 200);
  const [report] = await response.json() as Array<{ platformScope: string; contractScope: string; title: string }>;
  assert.equal(report.title, 'Legacy');
  assert.equal(report.platformScope, 'specific');
  assert.equal(report.contractScope, 'specific');
  sqlite.close();
});

test('database trigger prevents concurrent overlap and import rolls back on any row failure', async () => {
  const { sqlite, request, beforeNextBatch } = await setup();
  assert.equal((await request('GET', 'driver_performance_records', 'gm')).status, 200);
  beforeNextBatch(() => {
    sqlite.prepare(`INSERT INTO driver_performance_records
      (id,driverId,driverName,periodStart,periodEnd,workingHours,orders,delayMinutes,distanceKm,violations,
       notes,source,createdById,createdByName,updatedById,updatedByName,createdAt,updatedAt,revision)
      VALUES ('race','d1','أحمد','2026-01-01','2026-01-30',1,1,0,1,0,'','manual','gm','Manager','gm','Manager','now','now',0)`).run();
  });
  assert.equal((await request('POST', 'driver_performance_records/import', 'gm', { records: [input], source: 'manual' })).status, 409);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM driver_performance_records').get()?.n, 1);
  sqlite.exec(`CREATE TRIGGER reject_test BEFORE INSERT ON driver_performance_records
    WHEN NEW.driverId = 'd2' BEGIN SELECT RAISE(ABORT, 'test failure'); END`);
  const first = { ...input, periodStart: '2026-02-01', periodEnd: '2026-02-28', workingHours: 200 };
  const second = { ...first, driverId: 'd2' };
  assert.equal((await request('POST', 'driver_performance_records/import', 'gm', { records: [first, second], source: 'csv' })).status, 500);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM driver_performance_records').get()?.n, 1);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'IMPORT_DRIVER_PERFORMANCE'").get()?.n, 0);
  sqlite.close();
});

test('performance data participates in strict backups and cannot be restored around the overlap guards', async () => {
  for (const key of ['driver_performance_records', 'driver_performance_settings', 'driver_performance_reports']) {
    assert.ok(SYSTEM_COLLECTIONS_REGISTRY.some((collection) => collection.key === key));
  }
  const admin: UserProfile = {
    id: 'admin', fullName: 'Admin', iqamaNumber: '1', email: '', role: 'admin',
    jobTitle: '', phone: '', status: 'active',
  };
  await assert.rejects(restoreFromExternalJson(admin, JSON.stringify({
    data: { driver_performance_records: [record(input, 'r1')] },
  })), /استرجاع قاعدة البيانات معاً/);
});

test('performance backups preserve JSON-like notes and instructions as literal text', async () => {
  const admin: UserProfile = {
    id: 'admin', fullName: 'Admin', iqamaNumber: '1', email: '', role: 'admin',
    jobTitle: '', phone: '', status: 'active',
  };
  const originalFetch = globalThis.fetch;
  const source = record({
    ...input, notes: '{"note":"literal"}', improvementInstructions: '[{"step":"literal"}]',
  }, 'r1');
  let saved: { dataPayload?: Record<string, unknown[]> } | undefined;
  globalThis.fetch = async (url, init) => {
    if (String(url) === '/api/driver_performance_records') return Response.json([source]);
    if (String(url) === '/api/system_backups') saved = JSON.parse(String(init?.body));
    return Response.json({ success: true, id: 'created' });
  };
  try {
    const backup = await createSystemBackup(admin, { selectedCollections: ['driver_performance_records'], downloadFile: false });
    assert.deepEqual(backup.dataPayload?.driver_performance_records, [source]);
    assert.deepEqual(saved?.dataPayload?.driver_performance_records, [source]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('cloud backups deduplicate archived letterhead artwork and exports restore exact report content', async () => {
  const admin: UserProfile = {
    id: 'admin', fullName: 'Admin', iqamaNumber: '1', email: '', role: 'admin',
    jobTitle: '', phone: '', status: 'active',
  };
  const originalFetch = globalThis.fetch;
  const image = `data:image/png;base64,${'YQ=='.repeat(10000)}`;
  const reportHtml = `<!DOCTYPE html><html><head></head><body><svg><defs>` +
    `<image id="performance-archive-header" width="1" height="1" href="${image}"></image>` +
    `<image id="performance-archive-footer" width="1" height="1" href="${image}"></image>` +
    `<image id="performance-archive-watermark" width="1" height="1" href="${image}"></image>` +
    `</defs></svg><p>Fixed data</p></body></html>`;
  const reports = [{ id: 'one', contentHtml: reportHtml }, { id: 'two', contentHtml: reportHtml }];
  const payload = { driver_performance_reports: reports };
  const packed = packPerformanceArchiveAssets(payload);
  assert.ok(JSON.stringify(packed).length < JSON.stringify(payload).length / 4);
  assert.deepEqual(unpackPerformanceArchiveAssets(packed), payload);
  assert.equal(JSON.stringify(unpackPerformanceArchiveAssets(packed)), JSON.stringify(payload));
  assert.throws(() => unpackPerformanceArchiveAssets({ ...packed, __driver_performance_report_assets: [] }), /مفقودة/);
  let saved: { dataPayload?: Record<string, unknown[]> } | undefined;
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalCreateObjectUrl = URL.createObjectURL;
  const originalRevokeObjectUrl = URL.revokeObjectURL;
  let downloaded: Blob | undefined;
  globalThis.fetch = async (url, init) => {
    if (String(url) === '/api/driver_performance_reports?includeContent=1') return Response.json(reports);
    if (String(url) === '/api/system_backups') saved = JSON.parse(String(init?.body));
    return Response.json({ success: true, id: 'created' });
  };
  try {
    const backup = await createSystemBackup(admin, { selectedCollections: ['driver_performance_reports'], downloadFile: false });
    assert.deepEqual(backup.dataPayload, payload);
    assert.ok(saved?.dataPayload);
    assert.deepEqual(unpackPerformanceArchiveAssets(saved.dataPayload), payload);
    Object.defineProperty(globalThis, 'document', { configurable: true, value: {
      body: { appendChild() {}, removeChild() {} },
      createElement: () => ({ click() {}, remove() {} }),
    } });
    URL.createObjectURL = (blob) => { downloaded = blob as Blob; return 'blob:backup-test'; };
    URL.revokeObjectURL = () => {};
    downloadBackupFile({ ...backup, dataPayload: saved.dataPayload });
    assert.ok(downloaded);
    const exported = JSON.parse(await downloaded.text()) as { data: typeof payload; snapshot: { checksum: string } };
    assert.deepEqual(exported.data, payload);
    assert.equal(await computeChecksum(JSON.stringify(exported.data)), exported.snapshot.checksum);
  } finally {
    globalThis.fetch = originalFetch;
    URL.createObjectURL = originalCreateObjectUrl;
    URL.revokeObjectURL = originalRevokeObjectUrl;
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument);
    else Reflect.deleteProperty(globalThis, 'document');
  }
});
