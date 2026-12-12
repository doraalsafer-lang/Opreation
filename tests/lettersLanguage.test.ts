import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { onRequestGet, onRequestPost, onRequestPut } from '../functions/api/[[route]]';
import { signSessionToken } from '../functions/_shared/auth';
import { LETTER_TEMPLATES, formatLetterDates, resolvePlaceholders } from '../src/modules/letters/letterTemplates';
import { ENGLISH_LETTER_TEMPLATES, getLetterTemplateForLanguage } from '../src/modules/letters/englishLetterTemplates';
import { buildLetterPrintHtml } from '../src/modules/letters/OfficialLetterStudio';
import type { OfficialLetter } from '../src/types';

const letter: OfficialLetter = {
  id: 'one', referenceNumber: 'ML-1', title: 'Employment', recipient: 'Bank',
  subject: 'Employment certificate', contentHtml: '<p>Hello</p>', category: 'general',
  language: 'en', hasStamp: false, hasSignature: true, signerName: 'Manager',
  signerTitle: 'General Manager', status: 'draft', createdAt: '2026-11-02T00:00:00Z', updatedAt: '2026-11-02T00:00:00Z',
};

test('English templates cover the library and preserve smart placeholders', () => {
  assert.deepEqual(Object.keys(ENGLISH_LETTER_TEMPLATES).sort(), LETTER_TEMPLATES.map((item) => item.id).sort());
  for (const template of LETTER_TEMPLATES) {
    const translated = getLetterTemplateForLanguage(template, 'en');
    assert.match(translated.name, /[A-Za-z]/);
    assert.equal(getLetterTemplateForLanguage(template, 'ar'), template);
  }
  const salary = getLetterTemplateForLanguage(LETTER_TEMPLATES[0], 'en');
  assert.match(resolvePlaceholders(salary.contentHtml, { driver_name: 'Jane Doe' }), /Jane Doe/);
  assert.match(formatLetterDates('2026-11-02', 'en').gregorian, /November 2026/);
});

test('printed letters use their saved language and old records remain Arabic', () => {
  const english = buildLetterPrintHtml(letter, null);
  assert.match(english, /<html lang="en" dir="ltr">/);
  assert.match(english, /<header class="letter-header">/);
  assert.match(english, /class="letter-company-ar">/);
  assert.match(english, /top:68mm/);
  assert.doesNotMatch(english, /lh-page-margins|lh-header/);
  assert.match(english, /Subject: Employment certificate/);
  assert.doesNotMatch(english, /Dear Sir or Madam,/);
  assert.match(english, /Yours sincerely,/);
  assert.doesNotMatch(english, /السلام عليكم/);
  assert.doesNotMatch(english, /letter-qr|Verification code|data:image\/png;base64/);
  assert.doesNotMatch(english, /letter-sign \.stamp|<img class="stamp"|الختم الرسمي/);
  const arabic = buildLetterPrintHtml({ ...letter, language: undefined }, null);
  assert.match(arabic, /<html lang="ar" dir="rtl">/);
  assert.match(arabic, /السلام عليكم/);
  assert.doesNotMatch(arabic, /letter-qr|رمز التحقق|data:image\/png;base64/);
});

test('letter language survives creation, update, reload and legacy schema migration', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, fullName TEXT, role TEXT, status TEXT, isTemporaryPassword INTEGER);
    INSERT INTO users VALUES ('gm', 'Manager', 'general_manager', 'active', 0);
    CREATE TABLE official_letters (id TEXT PRIMARY KEY, title TEXT);
    INSERT INTO official_letters VALUES ('legacy', 'خطاب قديم');`);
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
  const token = await signSessionToken(env, { id: 'gm', role: 'general_manager' });
  const request = (method: 'GET' | 'POST' | 'PUT', path: string, body?: object) => {
    const context = {
      request: new Request(`https://example.test/api/${path}`, {
        method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      env,
    };
    return (method === 'GET' ? onRequestGet : method === 'POST' ? onRequestPost : onRequestPut)(context);
  };
  assert.equal((await request('POST', 'official_letters', letter)).status, 201);
  assert.equal((await request('GET', 'official_letters/one')).status, 200);
  assert.equal(((await (await request('GET', 'official_letters/one')).json()) as OfficialLetter).language, 'en');
  assert.equal((await request('PUT', 'official_letters/one', { language: 'ar' })).status, 200);
  assert.equal(((await (await request('GET', 'official_letters/one')).json()) as OfficialLetter).language, 'ar');
  assert.equal(((await (await request('GET', 'official_letters/legacy')).json()) as OfficialLetter).language, 'ar');
  sqlite.close();
});
