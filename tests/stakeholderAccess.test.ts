import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { onRequestGet, onRequestPost, onRequestPut, onRequestDelete } from '../functions/api/[[route]]';
import { onRequestPost as upload } from '../functions/api/upload';
import { signSessionToken, verifyPassword } from '../functions/_shared/auth';

test('stakeholder has read-only access enforced using the current database role', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, iqamaNumber TEXT, email TEXT, phone TEXT, fullName TEXT, role TEXT, status TEXT, password TEXT, isTemporaryPassword INTEGER);
    INSERT INTO users VALUES ('sh', '123', 'sh@example.test', '1', 'Stakeholder', 'stakeholder', 'active', 'old-password', 0);
    INSERT INTO users VALUES ('gm', '456', 'gm@example.test', '2', 'Manager', 'general_manager', 'active', 'old-password', 0);
    CREATE TABLE vehicles (id TEXT PRIMARY KEY, plate TEXT);
    INSERT INTO vehicles VALUES ('v1', 'ABC');
    CREATE TABLE notifications (id TEXT PRIMARY KEY, recipientId TEXT, targetRole TEXT);
    INSERT INTO notifications VALUES ('public', NULL, NULL), ('mine', 'sh', NULL), ('role', NULL, 'stakeholder'), ('other', 'gm', 'general_manager');
    CREATE TABLE system_settings (companyName TEXT);
    INSERT INTO system_settings VALUES ('Company');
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
  const token = await signSessionToken(env, { id: 'sh', role: 'general_manager' });
  const request = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: object, tokenValue = token) => {
    const context = {
      request: new Request(`https://example.test/api/${path}`, {
        method,
        headers: { Authorization: `Bearer ${tokenValue}`, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      env,
    };
    return (method === 'GET' ? onRequestGet : method === 'POST' ? onRequestPost : method === 'PUT' ? onRequestPut : onRequestDelete)(context);
  };

  assert.equal((await request('GET', 'auth/me')).status, 200);
  assert.deepEqual(await (await request('GET', 'vehicles')).json(), [{ id: 'v1', plate: 'ABC' }]);
  assert.equal(sqlite.prepare('PRAGMA table_info(vehicles)').all().some((column) => column.name === 'dayShiftStartTime'), false);
  for (const table of ['users', 'users/sh', 'recycle_bin', 'system_backups', 'audit_logs']) {
    assert.equal((await request('GET', table)).status, 403, table);
  }
  const notifications = await (await request('GET', 'notifications')).json() as { id: string }[];
  assert.deepEqual(notifications.map((item) => item.id), ['public', 'mine', 'role']);
  assert.equal((await request('GET', 'notifications/other')).status, 404);
  assert.equal((await request('GET', 'system_settings')).status, 200);
  const missingTable = await request('GET', 'platform_contracts');
  assert.equal(missingTable.status, 503);
  assert.match((await missingTable.json() as { error: string }).error, /platform_contracts/);
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='platform_contracts'").get()?.n, 0);
  for (const path of ['vehicles', 'documents/upsert', 'payroll_deduction_payments', 'users', 'unknown']) {
    assert.equal((await request('POST', path, { id: 'v2' })).status, 403, path);
    assert.equal((await request('PUT', `${path}/v1`, { plate: 'changed' })).status, 403, path);
    assert.equal((await request('DELETE', `${path}/v1`)).status, 403, path);
  }
  const uploadResponse = await upload({
    request: new Request('https://example.test/api/upload', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }),
    env,
  } as never);
  assert.equal(uploadResponse.status, 403);
  assert.equal(sqlite.prepare('SELECT plate FROM vehicles WHERE id = ?').get('v1')?.plate, 'ABC');

  assert.deepEqual(await (await request('POST', 'auth/verify-password', { password: 'old-password' })).json(), { valid: true });
  assert.equal((await request('POST', 'auth/change-password', { newPassword: 'new-password' })).status, 200);
  assert.equal((await verifyPassword('new-password', sqlite.prepare('SELECT password FROM users WHERE id = ?').get('sh')?.password)).valid, true);
  assert.equal((await request('POST', 'auth/logout')).status, 200);
  assert.equal((await request('POST', 'auth/login', { username: '123', password: 'new-password' })).status, 200);

  sqlite.exec("UPDATE users SET role='stakeholder' WHERE id='gm'");
  const oldManagerToken = await signSessionToken(env, { id: 'gm', role: 'general_manager' });
  assert.equal((await request('PUT', 'vehicles/v1', { plate: 'changed' }, oldManagerToken)).status, 403);
  sqlite.exec("UPDATE users SET role='general_manager' WHERE id='sh'");
  assert.equal((await request('PUT', 'vehicles/v1', { plate: 'changed' })).status, 200);
  sqlite.close();
});
