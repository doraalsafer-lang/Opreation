import assert from 'node:assert/strict';
import test from 'node:test';
import { signSessionToken } from '../functions/_shared/auth';
import { onRequestPost } from '../functions/api/[[route]]';
import { renewIqamaExpiryDate } from '../src/utils/iqamaRenewal';

test('renews iqama by three calendar months and clamps month ends', () => {
  assert.equal(renewIqamaExpiryDate('2026-01-15'), '2026-04-15');
  assert.equal(renewIqamaExpiryDate('2026-01-31'), '2026-04-30');
  assert.equal(renewIqamaExpiryDate('2024-11-30'), '2025-02-28');
  assert.equal(renewIqamaExpiryDate('2023-11-30'), '2024-02-29');
  assert.equal(renewIqamaExpiryDate('2026-02-30'), null);
  assert.equal(renewIqamaExpiryDate(''), null);
});

test('bulk iqama renewal updates drivers, archive documents, and audit log together', async () => {
  const driverRows = [
    { id: 'driver-1', fullName: 'سائق أول', iqamaExpiryDate: '2026-01-31' },
    { id: 'driver-2', fullName: 'سائق ثان', iqamaExpiryDate: '2026-02-15' },
  ];
  const driverColumns = [
    'id', 'fullName', 'iqamaNumber', 'riderId', 'phone', 'nationality', 'gender', 'birthDate',
    'iqamaExpiryDate', 'licenseNumber', 'licenseType', 'licenseExpiryDate', 'address', 'photoUrl',
    'avatar', 'iqamaDocUrl', 'licenseDocUrl', 'medicalDocUrl', 'contractDocUrl', 'driverCardDocUrl',
    'operationCardDocUrl', 'customDocs', 'platformId', 'branchId', 'supervisorId', 'assignedVehicleId',
    'vehiclePlate', 'dutyStatus', 'status', 'employmentType', 'primaryPlatform',
    'autoGenerateFreelanceAccounts', 'rentedAccountId', 'rentedAccountCode', 'supervisorPackageId',
    'startDate', 'endDate', 'rating', 'totalDeliveries', 'basicSalary', 'orderCommissionRate',
    'bankIban', 'bankName', 'notes', 'createdAt', 'updatedAt',
  ];
  const batches: Array<Array<{ sql: string; values: unknown[] }>> = [];

  const db = {
    prepare(sql: string) {
      let values: unknown[] = [];
      const statement = {
        bind(...args: unknown[]) {
          values = args;
          return statement;
        },
        async first() {
          if (sql.includes('FROM users WHERE id = ?')) {
            return { id: 'manager', role: 'operations_manager', status: 'active', fullName: 'مدير التشغيل' };
          }
          throw new Error(`Unexpected first query: ${sql}`);
        },
        async all() {
          if (sql === 'PRAGMA table_info("drivers")') {
            return { results: driverColumns.map((name) => ({ name })) };
          }
          if (sql === 'PRAGMA table_info("documents")') {
            return { results: [
              'id', 'title', 'docType', 'documentType', 'ownerType', 'ownerId', 'entityId', 'entityType',
              'category', 'referenceNumber', 'fileUrl', 'fileName', 'fileType', 'uploadedAt', 'uploadedById',
              'department', 'amount', 'issueDate', 'expiryDate', 'status', 'metadata', 'notes',
              'createdAt', 'updatedAt',
            ].map((name) => ({ name })) };
          }
          if (sql === 'PRAGMA table_info("audit_logs")') {
            return { results: ['id', 'userId', 'userName', 'userRole', 'action', 'entityType', 'recordId',
              'details', 'timestamp', 'createdAt', 'updatedAt'].map((name) => ({ name })) };
          }
          if (sql.startsWith('SELECT id, fullName, iqamaExpiryDate FROM drivers')) {
            return { results: driverRows.filter((row) => values.includes(row.id)) };
          }
          throw new Error(`Unexpected all query: ${sql}`);
        },
        async run() {
          throw new Error(`Unexpected standalone run: ${sql}`);
        },
        get sqlText() {
          return sql;
        },
        get boundValues() {
          return values;
        },
      };
      return statement;
    },
    async batch(statements: Array<{ sqlText: string; boundValues: unknown[] }>) {
      batches.push(statements.map((statement) => ({
        sql: statement.sqlText,
        values: statement.boundValues,
      })));
      return [
        { meta: { changes: driverRows.length } },
        { meta: { changes: 2 } },
        { meta: { changes: 1 } },
      ];
    },
  };
  const env = { DB: db as any, AUTH_SECRET: 'test-secret-with-enough-length' };
  const token = await signSessionToken(env, { id: 'manager' });
  const response = await onRequestPost({
    request: new Request('https://example.test/api/drivers/renew-iqama', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ driverIds: ['driver-1', 'driver-2'] }),
    }),
    env,
  });

  assert.equal(response.status, 200);
  const result = await response.json() as {
    count: number;
    renewals: Array<{ id: string; previousExpiryDate: string; newExpiryDate: string }>;
  };
  assert.equal(result.count, 2);
  assert.deepEqual(result.renewals.map(({ id, previousExpiryDate, newExpiryDate }) =>
    ({ id, previousExpiryDate, newExpiryDate })), [
    { id: 'driver-1', previousExpiryDate: '2026-01-31', newExpiryDate: '2026-04-30' },
    { id: 'driver-2', previousExpiryDate: '2026-02-15', newExpiryDate: '2026-05-15' },
  ]);
  assert.equal(batches.length, 1);
  assert.match(batches[0][0].sql, /^UPDATE drivers/);
  assert.match(batches[0][1].sql, /^UPDATE documents/);
  assert.match(batches[0][2].sql, /RENEW_DRIVER_IQAMA/);
});
