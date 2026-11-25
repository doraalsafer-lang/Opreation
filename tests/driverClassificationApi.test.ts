import assert from 'node:assert/strict';
import test from 'node:test';
import { onRequestPut } from '../functions/api/[[route]]';
import { signSessionToken } from '../functions/_shared/auth';

function createDatabase(alterBehavior: 'normal' | 'concurrent' | 'failure') {
  const columns = new Set(['id', 'fullName']);
  const updates: Array<{ sql: string; values: unknown[] }> = [];
  let alterations = 0;
  return {
    columns,
    updates,
    get alterations() { return alterations; },
    prepare(sql: string) {
      let values: unknown[] = [];
      const statement = {
        bind(...args: unknown[]) {
          values = args;
          return statement;
        },
        async first() {
          if (sql.includes('FROM users')) return { id: 'manager', role: 'general_manager', status: 'active' };
          throw new Error(`Unexpected query: ${sql}`);
        },
        async all() {
          if (sql === 'PRAGMA table_info("drivers")') {
            return { results: [...columns].map((name) => ({ name })) };
          }
          throw new Error(`Unexpected query: ${sql}`);
        },
        async run() {
          if (sql === 'ALTER TABLE drivers ADD COLUMN "employmentType" TEXT') {
            alterations++;
            if (alterBehavior !== 'failure') columns.add('employmentType');
            if (alterBehavior !== 'normal') throw new Error('schema alteration failed');
            return { meta: { changes: 0 } };
          }
          if (sql.startsWith('UPDATE drivers SET ')) {
            updates.push({ sql, values });
            return { meta: { changes: 1 } };
          }
          throw new Error(`Unexpected query: ${sql}`);
        },
      };
      return statement;
    },
  };
}

for (const behavior of ['normal', 'concurrent', 'failure'] as const) {
  test(`driver update handles employment type schema: ${behavior}`, async () => {
    const db = createDatabase(behavior);
    const env = { DB: db, AUTH_SECRET: 'test-secret-with-enough-length' };
    const token = await signSessionToken(env, { id: 'manager' });
    const response = await onRequestPut({
      request: new Request('https://example.test/api/drivers/driver-1', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ employmentType: 'freelancer_rented' }),
      }),
      env,
    });

    assert.equal(db.alterations, 1);
    if (behavior === 'failure') {
      assert.equal(response.status, 500);
      assert.equal(db.updates.length, 0);
    } else {
      assert.equal(response.status, 200);
      assert.match(db.updates[0].sql, /"employmentType" = \?/);
      assert.deepEqual(db.updates[0].values, ['freelancer_rented', 'driver-1']);
    }
  });
}
