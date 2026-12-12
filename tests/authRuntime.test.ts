import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { normalizeUserProfile } from '../src/context/AuthContext';
import { onRequestGet, onRequestPost } from '../functions/api/[[route]]';

test('login profile normalization accepts a minimal seeded account', () => {
  const normalized = normalizeUserProfile({
    id: 'usr-admin-1000000001',
    iqamaNumber: '1000000001',
    role: 'admin',
  });

  assert.ok(normalized);
  assert.equal(normalized.fullName, 'مدير النظام');
  assert.equal(normalized.status, 'active');
  assert.equal(normalized.role, 'admin');
  assert.equal(normalized.phone, '');
});

test('fresh D1 login and collection reads initialize users and core tables safely', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      iqamaNumber TEXT,
      username TEXT,
      fullName TEXT,
      email TEXT,
      jobTitle TEXT,
      phone TEXT,
      role TEXT,
      status TEXT,
      password TEXT,
      isTemporaryPassword INTEGER,
      createdAt TEXT,
      updatedAt TEXT
    );
    INSERT INTO users (
      id, iqamaNumber, username, fullName, email, jobTitle, phone, role, status, password, isTemporaryPassword
    ) VALUES (
      'usr-admin-1000000001', '1000000001', '1000000001', 'مدير النظام',
      'admin@durrat-al-safeer.sa', 'مدير النظام', '', 'admin', 'active', 'Password@123', 1
    );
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

  const login = await onRequestPost({
    request: new Request('https://example.test/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ iqamaNumber: '1000000001', password: 'Password@123' }),
    }),
    env,
  });
  assert.equal(login.status, 200);
  const loginBody = await login.json() as { token: string; user: { id: string; role: string }; forcePasswordChange: boolean };
  assert.equal(loginBody.user.id, 'usr-admin-1000000001');
  assert.equal(loginBody.forcePasswordChange, true);
  assert.match(login.headers.get('Set-Cookie') || '', /fleetops_session=/);

  const vehicles = await onRequestGet({
    request: new Request('https://example.test/api/vehicles', {
      headers: { Authorization: `Bearer ${loginBody.token}` },
    }),
    env,
  });
  assert.equal(vehicles.status, 200);
  assert.deepEqual(await vehicles.json(), []);

  const tasks = await onRequestGet({
    request: new Request('https://example.test/api/tasks', {
      headers: { Authorization: `Bearer ${loginBody.token}` },
    }),
    env,
  });
  assert.equal(tasks.status, 200);
  assert.deepEqual(await tasks.json(), []);

  for (const collection of ['audit_logs', 'documents', 'fuel_contracts', 'system_settings']) {
    const response = await onRequestGet({
      request: new Request(`https://example.test/api/${collection}`, {
        headers: { Authorization: `Bearer ${loginBody.token}` },
      }),
      env,
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), []);
  }
});
