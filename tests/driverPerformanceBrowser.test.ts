import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test from 'node:test';
import { createServer as createViteServer } from 'vite';
import { onRequestDelete, onRequestGet, onRequestPost, onRequestPut } from '../functions/api/[[route]]';
import { signSessionToken } from '../functions/_shared/auth';

const browser = process.env.FLEETOPS_PRINT_BROWSER;
const skip = !browser
  ? 'Set FLEETOPS_PRINT_BROWSER to a Chromium browser executable'
  : typeof WebSocket === 'undefined' ? 'A Node.js runtime with WebSocket support is required' : false;
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

class DevTools {
  private nextId = 0;
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();

  constructor(private socket: WebSocket) {
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as { id?: number; result?: unknown; error?: { message: string } };
      if (message.id === undefined) return;
      const request = this.pending.get(message.id);
      if (!request) return;
      this.pending.delete(message.id);
      if (message.error) request.reject(new Error(message.error.message));
      else request.resolve(message.result);
    });
    socket.addEventListener('close', () => {
      for (const request of this.pending.values()) request.reject(new Error('Browser connection closed'));
      this.pending.clear();
    });
  }

  send<T>(method: string, params: object = {}, sessionId?: string): Promise<T> {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: (value) => resolve(value as T), reject });
      this.socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }

  close(): void {
    if (this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify({ id: ++this.nextId, method: 'Browser.close' }));
    }
  }
}

async function startBrowser(directory: string): Promise<{ process: ChildProcess; devtools: DevTools }> {
  assert.ok(browser);
  const profile = path.join(directory, 'profile');
  const child = spawn(browser, [
    '--headless=new', '--disable-gpu', '--disable-extensions', '--no-first-run',
    '--disable-background-networking', '--disable-spell-checking', '--remote-debugging-port=0',
    `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: 'ignore' });
  let startupError: Error | undefined;
  child.once('error', (error) => { startupError = error; });
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    const deadline = Date.now() + 20000;
    while (!existsSync(portFile) && child.exitCode === null && !startupError && Date.now() < deadline) await delay(50);
    if (startupError) throw startupError;
    if (!existsSync(portFile)) throw new Error('The performance browser did not expose a debugging port');
    const [port, endpoint] = readFileSync(portFile, 'utf8').trim().split(/\r?\n/);
    const socket = new WebSocket(`ws://127.0.0.1:${port}${endpoint}`);
    await once(socket, 'open');
    return { process: child, devtools: new DevTools(socket) };
  } catch (error) {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
    throw error;
  }
}

test('real dashboard supports manual records, CSV conflicts, scoring and individual/group printing', { skip, timeout: 120000 }, async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'fleetops-performance-ui-'));
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, fullName TEXT, role TEXT, status TEXT, isTemporaryPassword INTEGER);
    INSERT INTO users VALUES ('gm','Test manager','general_manager','active',0),
      ('sup','Test supervisor','supervisor','active',0), ('sh','Test reader','stakeholder','active',0),
      ('admin','Test admin','admin','active',0);
    CREATE TABLE drivers (id TEXT PRIMARY KEY, fullName TEXT, iqamaNumber TEXT, status TEXT, employmentType TEXT, platformId TEXT);
    INSERT INTO drivers VALUES ('d1','Amina Fiction','1000000001','active','on_sponsorship','c1'),
      ('d2','Basil Fiction','1000000002','active','on_sponsorship','c2');
    CREATE TABLE delivery_platforms (id TEXT PRIMARY KEY, name TEXT, status TEXT, createdAt TEXT, updatedAt TEXT);
    INSERT INTO delivery_platforms (id,name) VALUES
      ('p1','Platform One'), ('p2','Platform Two'), ('p3','["Platform Three"]');
    CREATE TABLE platform_contracts (id TEXT PRIMARY KEY, platformId TEXT, name TEXT, contractNumber TEXT);
    INSERT INTO platform_contracts (id,platformId,name,contractNumber)
      VALUES ('c1','p1','Platform One','C-1'), ('c2','p2','Platform Two','C-2'),
        ('c3','p3','["Platform Three"]','["C-3"]');
    CREATE TABLE documents (id TEXT PRIMARY KEY, title TEXT);
    CREATE TABLE vehicles (id TEXT PRIMARY KEY, plateNumber TEXT, status TEXT);
    INSERT INTO vehicles VALUES ('v1','FIC 1','in_operation'), ('v2','FIC 2','available');
    CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT, description TEXT, status TEXT, priority TEXT);
    INSERT INTO tasks VALUES ('t1','Open task','Review','in_progress','high'), ('t2','Finished task','Done','completed','low');
    CREATE TABLE maintenance_records (id TEXT PRIMARY KEY, vehicleId TEXT, status TEXT, description TEXT);
    INSERT INTO maintenance_records VALUES ('m1','v1','approved','Inspection'), ('m2','v2','completed','Repair');
    CREATE TABLE attendance (id TEXT PRIMARY KEY, userId TEXT, date TEXT, status TEXT);
    CREATE TABLE fuel_records (id TEXT PRIMARY KEY);
    CREATE TABLE reports (id TEXT PRIMARY KEY);
    CREATE TABLE accidents (id TEXT PRIMARY KEY);
    CREATE TABLE violations (id TEXT PRIMARY KEY);
    CREATE TABLE expenses (id TEXT PRIMARY KEY);
    CREATE TABLE freelancer_rentals (id TEXT PRIMARY KEY);
    CREATE TABLE system_settings (id TEXT PRIMARY KEY);
    CREATE TABLE platform_revenues (id TEXT PRIMARY KEY);
  `);
  const todayKey = new Date().toISOString().slice(0, 10);
  sqlite.prepare('INSERT INTO attendance VALUES (?, ?, ?, ?)').run('a1', 'd1', todayKey, 'late');
  sqlite.prepare('INSERT INTO attendance VALUES (?, ?, ?, ?)').run('a2', 'd2', todayKey, 'absent');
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
  const env = { DB: db, AUTH_SECRET: 'fictional-test-secret-only' };
  const tokens = {
    gm: await signSessionToken(env, { id: 'gm' }),
    sup: await signSessionToken(env, { id: 'sup' }),
    sh: await signSessionToken(env, { id: 'sh' }),
    admin: await signSessionToken(env, { id: 'admin' }),
  };
  const vite = await createViteServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error' });
  const server = createHttpServer(async (req: IncomingMessage, res: ServerResponse) => {
    try {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      if (url.pathname === '/__dashboard-harness' || url.pathname === '/__performance-harness' || url.pathname === '/__performance-archive-harness' ||
          url.pathname === '/__performance-recycle-harness') {
        const dashboard = url.pathname === '/__dashboard-harness';
        const archive = url.pathname === '/__performance-archive-harness';
        const recycle = url.pathname === '/__performance-recycle-harness';
        const admin = url.searchParams.get('role') === 'admin' || recycle;
        const supervisor = url.searchParams.get('role') === 'supervisor';
        const reader = url.searchParams.get('role') === 'reader';
        const language = url.searchParams.get('lang') === 'ar' ? 'ar' : 'en';
        const user = {
          id: admin ? 'admin' : archive || reader ? 'sh' : supervisor ? 'sup' : 'gm',
          fullName: admin ? 'Test admin' : archive || reader ? 'Test reader' : supervisor ? 'Test supervisor' : 'Test manager',
          role: admin ? 'admin' : archive || reader ? 'stakeholder' : supervisor ? 'supervisor' : 'general_manager', status: 'active',
          iqamaNumber: '1000000000', email: '', jobTitle: '', phone: '',
        };
        const token = admin ? tokens.admin : archive || reader ? tokens.sh : supervisor ? tokens.sup : tokens.gm;
        const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head><body>
          <div id="root"></div><script>
            localStorage.setItem('fleetops_lang', ${JSON.stringify(language)});
            localStorage.setItem('fleetops_session_token', ${JSON.stringify(token)});
            localStorage.setItem('fleetops_current_user', ${JSON.stringify(JSON.stringify(user))});
          </script><script type="module" src="/tests/fixtures/${dashboard ? 'dashboardOverviewHarness' : recycle ? 'performanceRecycleHarness' : archive ? 'performanceArchiveHarness' : 'driverPerformanceHarness'}.tsx"></script></body></html>`;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }
      if (url.pathname === '/__performance-snapshot') {
        const row = sqlite.prepare('SELECT contentHtml FROM driver_performance_reports WHERE id = ?')
          .get(url.searchParams.get('id')) as { contentHtml: string } | undefined;
        if (!row) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; font-src 'self' data:; base-uri 'none'; form-action 'none'; frame-src 'none'",
        });
        res.end(row.contentHtml);
        return;
      }
      if (url.pathname.startsWith('/api/')) {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(Buffer.from(chunk));
        const method = req.method || 'GET';
        const headers = new Headers();
        for (const [key, value] of Object.entries(req.headers)) {
          if (value !== undefined && !['host', 'connection', 'content-length'].includes(key)) {
            headers.set(key, Array.isArray(value) ? value.join(', ') : value);
          }
        }
        const request = new Request(`http://127.0.0.1${req.url}`, {
          method, headers, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}),
        });
        const handler = method === 'GET' ? onRequestGet : method === 'POST' ? onRequestPost :
          method === 'PUT' ? onRequestPut : onRequestDelete;
        const response = await handler({ request, env });
        res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
        res.end(Buffer.from(await response.arrayBuffer()));
        return;
      }
      vite.middlewares(req, res, () => { res.writeHead(404); res.end(); });
    } catch (error) {
      console.error('Test API server error:', error);
      if (!res.headersSent) res.writeHead(500);
      res.end('Test server error');
    }
  });
  let running: Awaited<ReturnType<typeof startBrowser>> | undefined;
  try {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}`;
    running = await startBrowser(directory);
    const { devtools } = running;
    const { targetId } = await devtools.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await devtools.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
    await devtools.send('Page.enable', {}, sessionId);
    await devtools.send('DOM.enable', {}, sessionId);
    await devtools.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: directory });
    const evaluate = async <T>(expression: string): Promise<T> => {
      const result = await devtools.send<{
        result: { value?: T; description?: string };
        exceptionDetails?: { text?: string; exception?: { description?: string } };
      }>('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value as T;
    };
    const waitFor = async (expression: string, label: string) => {
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        if (await evaluate<boolean>(expression)) return;
        await delay(50);
      }
      const body = await evaluate<string>('document.body.innerText.slice(0, 5000)');
      throw new Error(`Timed out waiting for ${label}. Page: ${body}`);
    };
    const setValue = async (selector: string, value: string) => {
      await evaluate(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element) throw new Error('Missing input: ' + ${JSON.stringify(selector)});
        const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype :
          element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, ${JSON.stringify(value)});
        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
    };
    const click = async (label: string, startsWith = false) => {
      const find = `Array.from(document.querySelectorAll('button')).find((item) =>
        ${startsWith ? 'item.textContent.trim().startsWith' : 'item.textContent.trim() ==='}${startsWith ? `(${JSON.stringify(label)})` : ` ${JSON.stringify(label)}`} && !item.disabled)`;
      await waitFor(`!!(${find})`, `enabled button ${label}`);
      await evaluate(`(() => {
        const button = ${find};
        if (!button) throw new Error('Missing enabled button: ' + ${JSON.stringify(label)});
        button.click();
      })()`);
    };
    const textPresent = (text: string) => `(!!document.body && document.body.innerText.includes(${JSON.stringify(text)}))`;
    const rowCount = () => Number(sqlite.prepare('SELECT COUNT(*) AS n FROM driver_performance_records').get()?.n);

    await devtools.send('Page.navigate', { url: `${base}/__performance-harness` }, sessionId);
    await waitFor(`${textPresent('Amina Fiction')} && ${textPresent('Basil Fiction')}`, 'fictional drivers');
    assert.equal(await evaluate<number>(`document.querySelectorAll('[data-performance-driver-id]').length`), 2);
    assert.equal(await evaluate<number>(`Array.from(document.querySelectorAll('[data-performance-driver-id]'))
      .filter(card => card.textContent.includes('No performance data for this period.')).length`), 2);
    assert.equal(await evaluate<string>(`document.querySelector('#performance-platform-filter option[value="platform:p3"]').textContent`), '["Platform Three"]');
    await setValue('#performance-platform-filter', 'platform:p3');
    assert.equal(await evaluate<string>(`document.querySelector('#performance-contract-filter option[value="contract:c3"]').textContent`), '["C-3"]');
    await setValue('#performance-platform-filter', 'all');
    await setValue('#performance-report-start', '2026-01-01');
    await setValue('#performance-report-end', '2026-01-30');

    await click('Download CSV template');
    const downloaded = path.join(directory, 'marshal-driver-performance-template.csv');
    const downloadDeadline = Date.now() + 10000;
    while (!existsSync(downloaded) && Date.now() < downloadDeadline) await delay(50);
    assert.ok(existsSync(downloaded), 'CSV template was not downloaded');
    const template = readFileSync(downloaded, 'utf8');
    assert.match(template, /driver_id_or_iqama/);
    assert.match(template, /Amina Fiction/);
    assert.match(template, /Basil Fiction/);
    for (const header of ['notes', 'improvement_instructions', 'delivery_rate', 'order_acceptance_rate', 'platform_id_or_name', 'contract_id_or_number',
      'recorded_days_auto', 'orders_per_hour_auto', 'km_per_order_auto', 'score_percent_auto', 'assignment_priority_auto']) {
      assert.match(template, new RegExp(`"${header}"`));
    }
    assert.match(template, /"p1","c1"/);

    await click('Manual entry');
    await waitFor(textPresent('Add performance record'), 'manual entry modal');
    await setValue('#performance-driver', 'd1');
    assert.equal(await evaluate<string>('document.querySelector("#performance-platform").value'), 'p1');
    assert.equal(await evaluate<string>('document.querySelector("#performance-contract").value'), 'c1');
    for (const [selector, value] of [
      ['#performance-hours', '240'], ['#performance-orders', '300'], ['#performance-delay', '0'],
      ['#performance-distance', '3000'], ['#performance-violations', '1'],
      ['#performance-delivery-rate', '٨٥٫٥٪'], ['#performance-acceptance-rate', '90'],
      ['#performance-notes', '{"manual":"note"}'], ['#performance-instructions', 'Improve accuracy'],
    ]) await setValue(selector, value);
    await setValue('#performance-delivery-rate', '101');
    await click('Save record');
    await waitFor(textPresent('بين 0 و100'), 'out-of-range rate validation');
    assert.equal(rowCount(), 0);
    await setValue('#performance-delivery-rate', '٨٥٫٥٪');
    await click('Save record');
    await waitFor(`${textPresent('The performance record was saved.')} && ${textPresent('Saved performance records (1)')}`, 'manual save');
    assert.equal(rowCount(), 1);
    assert.deepEqual({ ...sqlite.prepare('SELECT notes, improvementInstructions, deliveryRate, acceptanceRate FROM driver_performance_records').get() },
      { notes: '{"manual":"note"}', improvementInstructions: 'Improve accuracy', deliveryRate: 85.5, acceptanceRate: 90 });
    sqlite.prepare(`INSERT INTO driver_performance_settings
      (id,periodDays,weights,targets,revision,updatedAt,updatedById,updatedByName)
      VALUES ('global',30,?,?,0,'now','gm','Manager')`).run(
      JSON.stringify({ workingHours: 20, orders: 40, delayMinutes: 10, distanceKm: 10, violations: 20 }),
      JSON.stringify({ workingHours: 240, orders: 300, delayMinutes: 60, distanceKm: 3000, violations: 2 }),
    );
    await click('Refresh');
    await waitFor(textPresent('zero weight do not affect scoring'), 'legacy settings warning');
    await click('Scoring settings');
    await waitFor(textPresent('Performance scoring settings'), 'legacy scoring settings');
    assert.equal(await evaluate<string>('document.querySelector(\'[aria-label="Delivery rate weight"]\').value'), '0');
    assert.equal(await evaluate<string>('document.querySelector(\'[aria-label="Order acceptance rate target"]\').value'), '100');
    await click('Close');
    sqlite.prepare("DELETE FROM driver_performance_settings WHERE id = 'global'").run();
    await click('Refresh');
    await waitFor(textPresent('Scores and priorities remain unavailable'), 'settings removed');

    const csv = path.join(directory, 'filled.csv');
    writeFileSync(csv, `${template.split(/\r?\n/)[0]}\r\n` +
      'd1,Amina Fiction,2026-01-01,2026-01-30,240,300,0,3000,1,"{""note"":""check""}","Review cadence",85,90,p1,c1\r\n' +
      'd2,Basil Fiction,2026-01-01,2026-01-30,240,300,0,3000,0,"Second note","Keep it up",100,100,p2,c2\r\n', 'utf8');
    await click('Import CSV');
    await waitFor(textPresent('Import driver performance CSV'), 'CSV modal');
    const { root } = await devtools.send<{ root: { nodeId: number } }>('DOM.getDocument', { depth: -1 }, sessionId);
    const { nodeId } = await devtools.send<{ nodeId: number }>('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type="file"]' }, sessionId);
    assert.ok(nodeId);
    const invalidComputed = path.join(directory, 'invalid-computed.csv');
    writeFileSync(invalidComputed, `${template.split(/\r?\n/)[0]}\r\n` +
      'd1,Amina Fiction,2026-01-01,2026-01-30,240,300,0,3000,1,Notes,Improve,85,90,p1,c1,30,,,,\r\n', 'utf8');
    await devtools.send('DOM.setFileInputFiles', { nodeId, files: [invalidComputed] }, sessionId);
    await waitFor(textPresent('Leave calculated-result columns blank'), 'calculated fields are not imported');
    assert.equal(await evaluate<boolean>(`Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === 'Save all records').disabled`), true);
    await devtools.send('DOM.setFileInputFiles', { nodeId, files: [csv] }, sessionId);
    await waitFor(textPresent('Periods overlap saved records'), 'CSV overlap warning');
    await waitFor(`${textPresent('Review cadence')} && ${textPresent('85%')} && ${textPresent('90%')}`, 'new fields in CSV preview');
    assert.equal(await evaluate<boolean>(`Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === 'Save all records').disabled`), true);
    await click('Delete old record');
    await waitFor(textPresent('Delete performance record'), 'deletion confirmation');
    await evaluate(`Array.from(document.querySelectorAll('button')).filter(b => b.textContent.trim() === 'Move to trash').at(-1).click()`);
    await waitFor(`!${textPresent('Periods overlap saved records')}`, 'conflict removal');
    assert.equal(rowCount(), 0);
    await click('Save all records');
    await waitFor(`${textPresent('Imported 2 performance records.')} && ${textPresent('Saved performance records (2)')}`, 'CSV import');
    assert.equal(rowCount(), 2);

    await evaluate(`(() => {
      const row = Array.from(document.querySelectorAll('[data-performance-record-id]')).find(item =>
        item.textContent.includes('Amina Fiction') && Array.from(item.querySelectorAll('button')).some(button => button.textContent.trim() === 'Edit'));
      if (!row) throw new Error('Missing saved record card');
      Array.from(row.querySelectorAll('button')).find(button => button.textContent.trim() === 'Edit').click();
    })()`);
    await waitFor(textPresent('Edit performance record'), 'edit modal');
    await setValue('#performance-orders', '310');
    assert.equal(await evaluate<string>('document.querySelector("#performance-notes").value'), '{"note":"check"}');
    const longInstructions = 'Improve accuracy & safety. '.repeat(8).trim();
    await setValue('#performance-instructions', longInstructions);
    await click('Save record');
    await waitFor(`!${textPresent('Edit performance record')} && ${textPresent('The performance record was saved.')}`, 'edited record');
    assert.deepEqual({ ...sqlite.prepare("SELECT orders, revision, notes, improvementInstructions, deliveryRate, acceptanceRate FROM driver_performance_records WHERE driverId='d1'").get() },
      { orders: 310, revision: 1, notes: '{"note":"check"}', improvementInstructions: longInstructions, deliveryRate: 85, acceptanceRate: 90 });

    await click('Scoring settings');
    await waitFor(textPresent('Performance scoring settings'), 'scoring settings');
    const criteria: Array<[string, string, string]> = [
      ['Working hours', '20', '240'], ['Orders', '20', '300'], ['Delay minutes', '10', '60'],
      ['Distance in km', '10', '3000'], ['Violations', '20', '2'],
      ['Delivery rate', '10', '100'], ['Order acceptance rate', '10', '100'],
    ];
    for (const [label, weight, target] of criteria) {
      await setValue(`[aria-label="${label} weight"]`, weight);
      await setValue(`[aria-label="${label} target"]`, target);
    }
    await click('Save settings');
    await waitFor(textPresent('Scoring settings were saved and the dashboard recalculated.'), 'saved scoring settings');
    await waitFor(`document.querySelector('[data-performance-driver-id="d2"] [data-metric="score"]')?.textContent.includes('100%')`, 'calculated scores');
    const ranking = await evaluate<Array<{ name: string; priority: string; score: string }>>(`Array.from(document.querySelectorAll('[data-performance-driver-id]'))
      .map(card => ({
        name: card.querySelector('h4').innerText,
        priority: card.querySelector('[data-metric="priority"]').innerText,
        score: card.querySelector('[data-metric="score"]').innerText
      }))`);
    assert.match(ranking[0].name, /Basil Fiction/);
    assert.equal(ranking[0].priority, 'Priority: 1');
    assert.equal(ranking[0].score, 'Score: 100%');
    assert.match(ranking[1].name, /Amina Fiction/);
    assert.equal(ranking[1].priority, 'Priority: 2');
    assert.equal(ranking[1].score, 'Score: 87.5%');

    await devtools.send('Page.navigate', { url: `${base}/__dashboard-harness` }, sessionId);
    await waitFor(`!!document.querySelector('[data-dashboard-overview]')`, 'dashboard backed by the real API');
    await click('All periods');
    await waitFor(`document.querySelector('[aria-label="Performance indicators"] button')?.innerText.includes('610')`,
      'saved performance totals in dashboard');
    await waitFor(`/Vehicles in operation[\\s\\S]*1[\\s\\S]*Open tasks[\\s\\S]*1[\\s\\S]*Open maintenance orders[\\s\\S]*1[\\s\\S]*Late or absent attendance records today[\\s\\S]*2/
      .test(document.querySelector('[aria-label="Operations overview"]')?.innerText || '')`, 'real API operations totals');
    assert.match(await evaluate<string>(`document.querySelector('[aria-label="Operations overview"]').innerText`),
      /Vehicles in operation[\s\S]*1[\s\S]*Open tasks[\s\S]*1[\s\S]*Open maintenance orders[\s\S]*1[\s\S]*Late or absent attendance records today[\s\S]*2/);
    assert.match(await evaluate<string>(`document.querySelectorAll('[aria-label="Performance indicators"] button')[4].innerText`), /93\.8%/);
    await evaluate(`document.querySelector('[aria-label="View performance for Amina Fiction"]').click()`);
    await waitFor(`document.querySelector('#performance-search')?.value === 'd1' &&
      document.querySelector('[data-performance-driver-id="d1"] [data-metric="score"]')?.textContent.includes('87.5%')`,
    'real API dashboard opens the selected driver');
    assert.equal(await evaluate<string>('document.querySelector("#performance-report-start").value'), '2026-01-01');
    assert.equal(await evaluate<string>('document.querySelector("#performance-report-end").value'), '2026-01-30');
    assert.equal(await evaluate<number>('document.querySelectorAll("[data-performance-driver-id]").length'), 1);

    await devtools.send('Page.navigate', { url: `${base}/__performance-harness` }, sessionId);
    await waitFor(`!!document.querySelector('#performance-report-start')`, 'return to performance tests');
    await setValue('#performance-report-start', '2026-01-01');
    await setValue('#performance-report-end', '2026-01-30');
    await waitFor(`${textPresent('Amina Fiction')} && ${textPresent('Basil Fiction')}`, 'restored performance scope');

    await setValue('#performance-platform-filter', 'platform:p1');
    await setValue('#performance-contract-filter', 'contract:c1');
    await waitFor(`${textPresent('Amina Fiction')} && !${textPresent('Basil Fiction')}`, 'platform and contract filtering');
    assert.equal(await evaluate<boolean>(textPresent('Export results CSV')), false);
    await evaluate(`document.querySelector('input[aria-label="Select Amina Fiction"]').click()`);
    await evaluate(`(() => {
      window.__archiveFetch = window.fetch;
      window.fetch = (input, init) => String(input).includes('letterhead-header.png')
        ? Promise.resolve(new Response('', { status: 503 })) : window.__archiveFetch(input, init);
    })()`);
    await click('Archive selected report', true);
    await waitFor(textPresent('Could not load the letterhead image (503).'), 'letterhead loading error');
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM driver_performance_reports').get()?.n, 0);
    await evaluate(`window.fetch = window.__archiveFetch`);
    await click('Archive selected report', true);
    await waitFor(textPresent('Save performance report to archive'), 'archive confirmation');
    await setValue('#performance-archive-title', 'January Platform One');
    await click('Save to archive');
    await waitFor(textPresent('A fixed copy was saved'), 'archived report');
    const storedReport = sqlite.prepare('SELECT * FROM driver_performance_reports').get() as {
      id: string; title: string; platformId: string; contractId: string; contentHtml: string;
    };
    assert.equal(storedReport.title, 'January Platform One');
    assert.equal(storedReport.platformId, 'p1');
    assert.equal(storedReport.contractId, 'c1');
    assert.match(storedReport.contentHtml, /Amina Fiction/);
    assert.match(storedReport.contentHtml, /Platform One/);
    assert.doesNotMatch(storedReport.contentHtml, /Basil Fiction/);
    assert.match(storedReport.contentHtml, /Comparison needs at least two drivers/);
    assert.equal((storedReport.contentHtml.match(/class="lh-sheet lh-paged"/g) || []).length, 1);
    assert.match(storedReport.contentHtml, /class="perf-fit-content" style="transform: scale\(/);
    assert.match(storedReport.contentHtml, /Improve accuracy &amp; safety/);
    assert.doesNotMatch(storedReport.contentHtml, /Full details appear on the following pages|Scoring weights and targets/);
    assert.ok(storedReport.contentHtml.includes(readFileSync(path.resolve('public', 'brand', 'letterhead-header.png')).toString('base64')));
    assert.equal((storedReport.contentHtml.match(/data:image\/png;base64,/g) || []).length, 3);
    assert.doesNotMatch(storedReport.contentHtml, /\/brand\//);
    await setValue('#performance-platform-filter', 'platform:p2');
    await waitFor(`${textPresent('Basil Fiction')} && !${textPresent('Amina Fiction')}`, 'second platform filtering');
    await setValue('#performance-platform-filter', 'all');
    await waitFor(`${textPresent('Amina Fiction')} && ${textPresent('Basil Fiction')}`, 'all platform records');
    await evaluate(`document.querySelector('input[aria-label="Select Amina Fiction"]').click()`);
    await setValue('#performance-print-language', 'ar');
    await click('Archive selected report', true);
    await waitFor(textPresent('Save performance report to archive'), 'Arabic archive confirmation');
    await setValue('#performance-archive-title', 'Arabic all platforms');
    await click('Save to archive');
    await waitFor(`!${textPresent('Save performance report to archive')}`, 'Arabic archive saved');
    const arabicReport = sqlite.prepare("SELECT platformName,contractNumber,contentHtml FROM driver_performance_reports WHERE title = 'Arabic all platforms'")
      .get() as { platformName: string; contractNumber: string; contentHtml: string };
    assert.equal(arabicReport.platformName, 'كل المنصات');
    assert.equal(arabicReport.contractNumber, 'كل العقود');
    assert.match(arabicReport.contentHtml, /كل المنصات/);
    assert.doesNotMatch(arabicReport.contentHtml, /All platforms/);
    await setValue('#performance-print-language', 'en');
    await evaluate(`document.querySelector('input[aria-label="Select Amina Fiction"]').click()`);

    await evaluate(`(() => {
      window.__performancePrints = [];
      window.open = () => ({
        document: { readyState: 'complete', images: [], fonts: { ready: Promise.resolve() },
          open() {}, write(html) { window.__performancePrints.push(html); }, close() {} },
        focus() {}, print() {}
      });
      document.querySelector('input[aria-label="Select Amina Fiction"]').click();
    })()`);
    await waitFor(textPresent('Print selected (1)'), 'single selection');
    await click('Print selected', true);
    let printed = await evaluate<string>('window.__performancePrints[0]');
    assert.match(printed, /Driver performance report/);
    assert.match(printed, /Amina Fiction/);
    assert.match(printed, /Improve accuracy &amp; safety/);
    assert.match(printed, /"note":"check"/);
    assert.match(printed, /Delivery %/);
    assert.match(printed, /Acceptance %/);
    assert.match(printed, /Performance by recorded period/);
    assert.match(printed, /n=2/);
    assert.match(printed, /310 \/ 305 \(n=2\)/);
    assert.doesNotMatch(printed, /Basil Fiction/);
    assert.equal((printed.match(/class="lh-sheet lh-paged"/g) || []).length, 1);
    await click('Select visible');
    await waitFor(textPresent('Print selected (2)'), 'group selection');
    await setValue('#performance-print-language', 'ar');
    await click('Print selected', true);
    printed = await evaluate<string>('window.__performancePrints[1]');
    assert.match(printed, /تقرير أداء المناديب والتشغيل/);
    assert.match(printed, /Amina Fiction/);
    assert.match(printed, /Basil Fiction/);
    assert.equal((printed.match(/class="lh-sheet lh-paged"/g) || []).length, 2);
    assert.doesNotMatch(printed, /التفاصيل الكاملة في الصفحات التالية|أوزان ومستهدفات التقييم/);
    await setValue('#performance-report-start', '2026-01-15');
    await waitFor(textPresent('records crossing the report boundary'), 'partial-period warning');
    assert.equal(await evaluate<boolean>(`Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim().startsWith('Print selected')).disabled`), true);

    await setValue('#performance-report-start', '2026-02-01');
    await setValue('#performance-report-end', '2026-02-28');
    await click('Manual entry');
    await waitFor(textPresent('Add performance record'), 'second manual entry');
    await setValue('#performance-driver', 'd2');
    for (const [selector, value] of [
      ['#performance-hours', '200'], ['#performance-orders', '200'], ['#performance-delay', '0'],
      ['#performance-distance', '2000'], ['#performance-violations', '0'],
    ]) await setValue(selector, value);
    await evaluate(`(() => {
      const originalFetch = window.fetch.bind(window);
      window.__performanceFaults = { loseNextSave: true, failReads: false };
      window.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input.url;
        const method = (init?.method || 'GET').toUpperCase();
        if (window.__performanceFaults.failReads && method === 'GET' && url.includes('/api/driver_performance_records')) {
          throw new TypeError('Simulated read failure');
        }
        const response = await originalFetch(input, init);
        if (window.__performanceFaults.loseNextSave && method === 'POST' &&
            url.includes('/api/driver_performance_records/import') && response.ok) {
          window.__performanceFaults.loseNextSave = false;
          throw new TypeError('Simulated lost response');
        }
        return response;
      };
    })()`);
    await click('Save record');
    await waitFor(textPresent('could not be confirmed'), 'uncertain-save warning');
    await waitFor(textPresent('An existing period overlaps'), 'saved record after lost response');
    await waitFor(textPresent('drivers cannot be scored because a weighted rate is missing'), 'missing rate scoring warning');
    assert.equal(rowCount(), 3);

    await setValue('#performance-start', '2026-03-01');
    await setValue('#performance-end', '2026-03-31');
    await evaluate(`window.__performanceFaults.loseNextSave = true; window.__performanceFaults.failReads = true;`);
    await click('Save record');
    await waitFor(textPresent('Data could not be refreshed'), 'failed-refresh warning');
    assert.equal(await evaluate<boolean>(`Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim() === 'Save record').disabled`), true);
    assert.equal(rowCount(), 4);
    await click('Cancel');
    await evaluate('window.__performanceFaults.failReads = false');
    await click('Refresh');
    await waitFor(`!${textPresent('Data could not be loaded')}`, 'successful refresh');

    await devtools.send('Page.navigate', { url: `${base}/__performance-harness?role=supervisor` }, sessionId);
    await waitFor(textPresent('Basil Fiction'), 'supervisor dashboard');
    await click('View scoring settings');
    await waitFor(textPresent('Performance scoring settings'), 'read-only scoring settings');
    assert.equal(await evaluate<boolean>(`Array.from(document.querySelectorAll('button')).some(b => b.textContent.trim() === 'Save settings')`), false);
    assert.equal(await evaluate<boolean>(`document.querySelector('[aria-label="Violations weight"]').disabled`), true);

    sqlite.prepare("UPDATE driver_performance_records SET notes = 'changed after archiving' WHERE driverId = 'd1'").run();
    await devtools.send('Page.navigate', { url: `${base}/__performance-archive-harness` }, sessionId);
    await waitFor(textPresent('Driver & operations performance reports (2)'), 'performance archive tab');
    await evaluate(`(() => {
      const filter = Array.from(document.querySelectorAll('select')).find(s => Array.from(s.options).some(o => o.value === 'expired'));
      filter.value = 'expired'; filter.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await click('Driver & operations performance reports', true);
    await waitFor(textPresent('January Platform One'), 'archived report listing');
    await setValue('#archive-performance-platform', 'platform:p1');
    await setValue('#archive-performance-contract', 'contract:c1');
    await waitFor(textPresent('January Platform One'), 'archive platform and contract filtering');
    assert.equal(await evaluate<boolean>(textPresent('Arabic all platforms')), false);
    await setValue('#archive-performance-from', '2026-02-01');
    await waitFor(`!${textPresent('January Platform One')}`, 'archive date exclusion');
    await setValue('#archive-performance-from', '2026-01-01');
    await waitFor(textPresent('January Platform One'), 'archive date inclusion');
    await click('View / print report');
    await waitFor(`(() => {
      const frame = document.querySelector('iframe[title="Archived performance report preview"]');
      return !!frame && !!frame.contentDocument?.querySelector('.lh-header use') &&
        !!frame.contentDocument.querySelector('#performance-archive-header[href^="data:image/png;base64,"]');
    })()`, 'archived report preview with letterhead');
    const archivedText = await evaluate<string>(`document.querySelector('iframe[title="Archived performance report preview"]').contentDocument.body.innerText`);
    assert.match(archivedText, /Amina Fiction/);
    assert.match(archivedText, /Improve accuracy & safety/);
    assert.doesNotMatch(archivedText, /changed after archiving/);
    assert.equal(await evaluate<string>(`document.querySelector('iframe[title="Archived performance report preview"]').contentDocument.head.firstElementChild.getAttribute('http-equiv')`),
      'Content-Security-Policy');
    assert.equal(await evaluate<boolean>(`document.querySelector('iframe[title="Archived performance report preview"]').sandbox.contains('allow-scripts')`), false);
    await evaluate(`(() => {
      window.__archivePrinted = false;
      document.querySelector('iframe[title="Archived performance report preview"]').contentWindow.print = () => { window.__archivePrinted = true; };
    })()`);
    await click('Print report');
    assert.equal(await evaluate<boolean>('window.__archivePrinted'), true);

    await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
    await waitFor(`!document.querySelector('iframe[title="Archived performance report preview"]')`, 'close archive preview');
    const malicious = storedReport.contentHtml.replace('</body>', '<script>window.parent.__archiveScriptExecuted = true</script></body>');
    sqlite.prepare('UPDATE driver_performance_reports SET contentHtml = ? WHERE id = ?').run(malicious, storedReport.id);
    await click('View / print report');
    await waitFor(`!!document.querySelector('iframe[title="Archived performance report preview"]')?.contentDocument?.querySelector('script')`, 'sandboxed content');
    await delay(100);
    assert.equal(await evaluate<boolean>('window.__archiveScriptExecuted === undefined'), true);

    sqlite.prepare('UPDATE driver_performance_reports SET contentHtml = ? WHERE id = ?').run(storedReport.contentHtml, storedReport.id);
    await devtools.send('Page.navigate', { url: `${base}/__performance-snapshot?id=${encodeURIComponent(storedReport.id)}` }, sessionId);
    await waitFor(`document.readyState === 'complete' && !!document.querySelector('.lh-header use')`, 'archived printable document');
    const archivedPdf = await devtools.send('Page.printToPDF', { printBackground: false, preferCSSPageSize: true }, sessionId) as { data: string };
    const pdf = Buffer.from(archivedPdf.data, 'base64').toString('latin1');
    assert.ok((pdf.match(/\/Subtype\s*\/Image\b/g) || []).length >= 3, 'Archived PDF is missing branded artwork');
    assert.equal((pdf.match(/\/Type\s*\/Page(?=[\s/>])/g) || []).length, 1);

    await devtools.send('Page.navigate', { url: `${base}/__performance-harness?role=admin` }, sessionId);
    await waitFor(textPresent('Basil Fiction'), 'admin dashboard');
    await setValue('#performance-report-start', '2026-01-01');
    await setValue('#performance-report-end', '2026-01-30');
    await waitFor(textPresent('Move to trash'), 'admin deletion action');
    assert.equal(await evaluate<boolean>(`Array.from(document.querySelectorAll('button')).some(b => b.textContent.trim() === 'Edit')`), false);
    await devtools.send('Page.navigate', { url: `${base}/__performance-archive-harness?role=admin` }, sessionId);
    await waitFor(textPresent('Driver & operations performance reports (2)'), 'admin archive');
    await click('Driver & operations performance reports', true);
    await waitFor(textPresent('January Platform One'), 'admin report');
    await evaluate(`document.querySelector('[aria-label="Move report January Platform One to trash"]').click()`);
    await waitFor(textPresent('Move performance report to trash'), 'report deletion confirmation');
    await click('Move to trash');
    await waitFor(`!${textPresent('January Platform One')}`, 'report moved to recycle bin');
    assert.equal(rowCount() > 0, true);
    assert.ok(sqlite.prepare("SELECT id FROM recycle_bin WHERE originalId=?").get(storedReport.id));
    await devtools.send('Page.navigate', { url: `${base}/__performance-recycle-harness` }, sessionId);
    await waitFor(textPresent('January Platform One'), 'report visible in recycle bin');
    await evaluate(`Array.from(document.querySelectorAll('tr')).find(row => row.textContent.includes('January Platform One')).querySelector('button[title="استعادة هذا السجل إلى قاعدة البيانات النشطة"]').click()`);
    await waitFor(textPresent('تأكيد استعادة السجل'), 'restore confirmation');
    await click('نعم، استعادة السجل الآن');
    await waitFor(textPresent('تمت استعادة "January Platform One" بنجاح'), 'report restored');
    assert.equal(sqlite.prepare('SELECT contentHtml FROM driver_performance_reports WHERE id=?').get(storedReport.id)?.contentHtml, storedReport.contentHtml);

    await devtools.send('Page.navigate', { url: `${base}/__performance-harness?role=reader` }, sessionId);
    await waitFor(textPresent('Basil Fiction'), 'read-only dashboard');
    assert.equal(await evaluate<boolean>(`!!document.querySelector('[aria-label^="Select record "]')`), false);
    assert.equal(await evaluate<boolean>(textPresent('Move selected records to trash')), false);

    await devtools.send('Page.navigate', { url: `${base}/__performance-harness?role=admin` }, sessionId);
    await waitFor(textPresent('Basil Fiction'), 'admin bulk selection');
    await setValue('#performance-report-start', '2026-01-01');
    await setValue('#performance-report-end', '2026-01-30');
    await waitFor(textPresent('Saved performance records (2)'), 'records for bulk deletion');
    await click('Select displayed records');
    await waitFor(textPresent('Move selected records to trash (2)'), 'select displayed records');
    await setValue('#performance-search', 'Amina');
    await waitFor(textPresent('Move selected records to trash (0)'), 'selection cleared when filters change');
    await setValue('#performance-search', '');
    await click('Select displayed records');
    await click('Deselect displayed records');
    await waitFor(textPresent('Move selected records to trash (0)'), 'deselect displayed records');
    await evaluate(`document.querySelector('[aria-label^="Select record Amina Fiction"]').click()`);
    await evaluate(`document.querySelector('[aria-label^="Select record Basil Fiction"]').click()`);
    await click('Move selected records to trash (2)');
    await waitFor(textPresent('Move selected performance records'), 'bulk confirmation');
    await click('Cancel');
    assert.equal(Number(sqlite.prepare("SELECT COUNT(*) AS n FROM driver_performance_records WHERE periodStart='2026-01-01'").get()?.n), 2);
    await click('Move selected records to trash (2)');
    sqlite.prepare("UPDATE driver_performance_records SET revision=revision+1 WHERE driverId='d1' AND periodStart='2026-01-01'").run();
    await click('Confirm moving records');
    await waitFor(textPresent('Could not confirm moving 1 records'), 'partial deletion result');
    assert.equal(Number(sqlite.prepare("SELECT COUNT(*) AS n FROM driver_performance_records WHERE periodStart='2026-01-01'").get()?.n), 1);
    assert.equal(Number(sqlite.prepare("SELECT COUNT(*) AS n FROM recycle_bin WHERE originalCollection='driver_performance_records'").get()?.n), 2);
    await waitFor(textPresent('Move selected records to trash (1)'), 'failed record retained for retry');
    await click('Move selected records to trash (1)');
    await click('Confirm moving records');
    await waitFor(textPresent('Moved 1 records to the recycle bin.'), 'retry succeeded');
    assert.equal(Number(sqlite.prepare("SELECT COUNT(*) AS n FROM driver_performance_records WHERE periodStart='2026-01-01'").get()?.n), 0);
    assert.ok(sqlite.prepare('SELECT id FROM driver_performance_reports WHERE id=?').get(storedReport.id));

    const example = sqlite.prepare('SELECT * FROM driver_performance_records LIMIT 1').get() as Record<string, SQLInputValue>;
    assert.ok(example);
    const recordColumns = Object.keys(example);
    const insertRecord = sqlite.prepare(`INSERT INTO driver_performance_records (${recordColumns.map((column) => `"${column}"`).join(',')})
      VALUES (${recordColumns.map(() => '?').join(',')})`);
    for (let day = 1; day <= 26; day++) {
      const date = `2025-01-${String(day).padStart(2, '0')}`;
      const row: Record<string, SQLInputValue> = { ...example, id: `page-${day}`, periodStart: date, periodEnd: date, workingHours: 8, revision: 0 };
      insertRecord.run(...recordColumns.map((column) => row[column]));
    }
    await click('Refresh');
    await waitFor(`!!document.querySelector('#performance-report-start')`, 'refreshed dashboard');
    await setValue('#performance-report-start', '2025-01-01');
    await setValue('#performance-report-end', '2025-01-31');
    await waitFor(textPresent('Saved performance records (26)'), 'paginated records');
    await click('Select displayed records');
    await waitFor(textPresent('Move selected records to trash (25)'), 'only displayed page selected');
    await click('Show more');
    await click('Select displayed records');
    await waitFor(textPresent('Move selected records to trash (26)'), 'selection across displayed pages');
    await click('Clear selected records');

    const longName = `Driver${'LongName'.repeat(35)}`;
    const longText = 'LongUnbrokenNote'.repeat(100);
    sqlite.prepare("INSERT INTO drivers VALUES ('d3', ?, '1000000003', 'active', 'on_sponsorship', NULL)").run(longName);
    sqlite.prepare("UPDATE driver_performance_records SET notes = ?, improvementInstructions = ? WHERE id LIKE 'page-%'").run(longText, longText);
    sqlite.prepare("UPDATE delivery_platforms SET name = ? WHERE id = 'p1'").run('LongPlatformName'.repeat(20));
    for (const language of ['en', 'ar']) {
      await devtools.send('Page.navigate', { url: `${base}/__performance-harness?role=admin&lang=${language}` }, sessionId);
      await waitFor(textPresent(language === 'ar' ? 'مؤشرات المناديب وأولوية الإسناد' : 'Driver indicators and assignment priority'), `${language} dashboard`);
      await setValue('#performance-report-start', '2025-01-01');
      await setValue('#performance-report-end', '2025-01-31');
      await waitFor(textPresent(language === 'ar' ? 'سجلات الأداء المحفوظة (26)' : 'Saved performance records (26)'), `${language} cards`);
      assert.equal(await evaluate<string>('document.documentElement.dir'), language === 'ar' ? 'rtl' : 'ltr');
      assert.equal(await evaluate<number>(`document.querySelectorAll('[data-performance-driver-id]').length`), 3);
      assert.equal(await evaluate<string>(`document.querySelector('[data-performance-driver-id="d3"] h4').textContent`), longName);
      assert.equal(await evaluate<number>(`document.querySelector('[data-performance-driver-id="d3"] dl') ? 1 : 0`), 0);
      assert.equal(await evaluate<number>(`document.querySelector('[data-performance-driver-id] dl').querySelectorAll('dt').length`), 10);
      assert.equal(await evaluate<number>(`document.querySelector('[data-performance-record-id] dl').querySelectorAll('dt').length`), 7);
      await evaluate(`document.querySelectorAll('[data-performance-record-id] details').forEach(item => { item.open = true; })`);
      assert.equal(await evaluate<string>(`document.querySelector('[data-performance-record-id] details p').textContent`), longText);
      for (const width of [1280, 390, 320]) {
        await devtools.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: width < 600 }, sessionId);
        const layout = await evaluate<{ page: number; viewport: number; overflow: string[]; overlaps: number }>(`(() => {
          const cards = Array.from(document.querySelectorAll('[data-performance-driver-id], [data-performance-record-id]'));
          const overflow = cards.flatMap(card => [card, ...card.querySelectorAll('*')]
            .filter(element => element.scrollWidth > element.clientWidth + 1)
            .map(element => element.tagName + ':' + element.className));
          const overlaps = cards.flatMap(card => Array.from(card.querySelectorAll('dl'))).reduce((count, list) => {
            const tiles = Array.from(list.children).map(item => item.getBoundingClientRect());
            return count + tiles.reduce((total, a, i) => total + tiles.slice(i + 1).filter(b =>
              a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1).length, 0);
          }, 0);
          return { page: document.documentElement.scrollWidth, viewport: document.documentElement.clientWidth, overflow, overlaps };
        })()`);
        assert.ok(layout.page <= layout.viewport + 1, `${language} ${width}px page overflows: ${JSON.stringify(layout)}`);
        assert.deepEqual(layout.overflow, [], `${language} ${width}px card content overflows`);
        assert.equal(layout.overlaps, 0, `${language} ${width}px metric tiles overlap`);
      }
      const reportLanguage = language === 'ar' ? 'en' : 'ar';
      await setValue('#performance-print-language', reportLanguage);
      await evaluate(`(() => {
        window.__crossLanguagePrint = '';
        window.open = () => ({
          document: { readyState: 'complete', images: [], fonts: { ready: Promise.resolve() },
            open() {}, write(html) { window.__crossLanguagePrint = html; }, close() {} },
          focus() {}, print() {}
        });
        document.querySelector('[data-performance-driver-id="${example.driverId}"] button').click();
      })()`);
      const crossLanguagePrint = await evaluate<string>('window.__crossLanguagePrint');
      assert.match(crossLanguagePrint, new RegExp(`<html lang="${reportLanguage}" dir="${reportLanguage === 'ar' ? 'rtl' : 'ltr'}">`));
      assert.match(crossLanguagePrint, reportLanguage === 'ar' ? /تعليمات تحسين الأداء/ : /Performance improvement instructions/);
      assert.equal((crossLanguagePrint.match(/class="lh-sheet lh-paged"/g) || []).length, 1);
      assert.equal((crossLanguagePrint.match(/data-performance-record-id=/g) || []).length, 26);
      assert.equal((crossLanguagePrint.match(/data-field="notes"/g) || []).length, 26);
      assert.equal((crossLanguagePrint.match(/data-field="improvementInstructions"/g) || []).length, 26);
      const fitted = await evaluate<{ scale: number; outside: number; intact: boolean }>(`(() => {
        const preview = document.createElement('iframe');
        preview.sandbox = 'allow-same-origin';
        preview.style.cssText = 'position:fixed;left:-100000px;top:0;width:210mm;height:297mm;visibility:hidden';
        document.body.appendChild(preview);
        const doc = preview.contentDocument;
        doc.open(); doc.write(window.__crossLanguagePrint); doc.close();
        const frame = doc.querySelector('.perf-fit-frame');
        const bounds = frame.getBoundingClientRect();
        const items = Array.from(frame.querySelectorAll('tr[data-performance-record-id], .perf-detail-text, .perf-page-number'));
        const outside = items.filter(item => {
          const box = item.getBoundingClientRect();
          return box.top < bounds.top - 1 || box.bottom > bounds.bottom + 1 ||
            box.left < bounds.left - 1 || box.right > bounds.right + 1;
        }).length;
        const details = Array.from(frame.querySelectorAll('.perf-detail-text'));
        const intact = details.length === 52 && details.every(item => item.textContent === ${JSON.stringify(longText)});
        const scale = Number(frame.querySelector('.perf-fit-content').style.transform.match(/scale\\(([^)]+)\\)/)[1]);
        preview.remove();
        return { scale, outside, intact };
      })()`);
      assert.ok(fitted.scale > 0 && fitted.scale < 1, 'Long reports must be scaled down');
      assert.equal(fitted.outside, 0, 'Saved one-page content must remain inside the printable area');
      assert.equal(fitted.intact, true, 'Notes and improvement instructions must remain complete');

      const { targetId: printTarget } = await devtools.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' });
      try {
        const { sessionId: printSession } = await devtools.send<{ sessionId: string }>('Target.attachToTarget', { targetId: printTarget, flatten: true });
        await devtools.send('Page.enable', {}, printSession);
        const { frameTree } = await devtools.send<{ frameTree: { frame: { id: string } } }>('Page.getFrameTree', {}, printSession);
        await devtools.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html: crossLanguagePrint }, printSession);
        await devtools.send('Runtime.evaluate', {
          expression: `Promise.all(Array.from(document.images).map(image => image.decode().catch(() => undefined)))`,
          awaitPromise: true,
        }, printSession);
        const rendered = await devtools.send<{ data: string }>('Page.printToPDF', {
          printBackground: false, preferCSSPageSize: true,
        }, printSession);
        const renderedPdf = Buffer.from(rendered.data, 'base64').toString('latin1');
        assert.equal((renderedPdf.match(/\/Type\s*\/Page(?=[\s/>])/g) || []).length, 1);
        assert.ok((renderedPdf.match(/\/Subtype\s*\/Image\b/g) || []).length >= 3);
      } finally {
        await devtools.send('Target.closeTarget', { targetId: printTarget });
      }
    }
  } finally {
    if (running && running.process.exitCode === null && running.process.signalCode === null) {
      const exited = once(running.process, 'exit');
      running.devtools.close();
      let timeout: ReturnType<typeof setTimeout> | undefined;
      const didExit = await Promise.race([
        exited.then(() => true),
        new Promise<false>((resolve) => { timeout = setTimeout(() => resolve(false), 5000); }),
      ]);
      if (timeout) clearTimeout(timeout);
      if (!didExit) {
        running.process.kill();
        await exited;
      }
    }
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await vite.close();
    sqlite.close();
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
