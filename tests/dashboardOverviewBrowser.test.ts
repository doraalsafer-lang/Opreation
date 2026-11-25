import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createServer as createViteServer } from 'vite';

const browser = process.env.FLEETOPS_PRINT_BROWSER;
const skip = !browser ? 'Set FLEETOPS_PRINT_BROWSER to a Chromium browser executable'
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
    if (!existsSync(portFile)) throw new Error('The dashboard browser did not expose a debugging port');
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

const drivers = ['Amina Fiction', 'Basil Fiction', 'Cedar Fiction', 'Delta Fiction'].map((fullName, index) => ({
  id: index === 3 ? 'd10' : `d${index + 1}`, fullName, iqamaNumber: `100000000${index + 1}`, phone: '0500000000',
  status: 'active', employmentType: 'on_sponsorship', iqamaExpiryDate: '2099-12-31',
  licenseExpiryDate: '2099-12-31', platformId: 'p1',
  ...(index === 0 ? { photoUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0yQAAAAASUVORK5CYII=' } : {}),
}));
const record = (id: string, driverId: string, periodStart: string, periodEnd: string, orders: number, violations = 0) => ({
  id, driverId, driverName: drivers.find((driver) => driver.id === driverId)!.fullName,
  periodStart, periodEnd, orders, workingHours: 20, delayMinutes: id === 'a' ? 10 : 0,
  distanceKm: 0, violations, notes: '', improvementInstructions: '', deliveryRate: null, acceptanceRate: null,
  platformId: 'p1', platformName: 'Fictional Platform', contractId: null, contractNumber: null,
  source: 'csv', importId: 'batch', createdById: 'u1', createdByName: 'Test',
  updatedById: 'u1', updatedByName: 'Test', createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z', revision: 0,
});
const records = [
  record('a', 'd1', '2026-01-01', '2026-01-10', 100, 1),
  record('b', 'd1', '2026-01-11', '2026-01-20', 80),
  record('c', 'd2', '2026-01-01', '2026-01-10', 50),
  record('d', 'd3', '2026-01-10', '2026-01-20', 200, 2),
];
const config = [{
  id: 'global', revision: 0, updatedAt: '2026-01-01T00:00:00Z', updatedById: 'u1', updatedByName: 'Test',
  periodDays: 30,
  weights: { workingHours: 0, orders: 50, delayMinutes: 0, distanceKm: 0, violations: 50, deliveryRate: 0, acceptanceRate: 0 },
  targets: { workingHours: 0, orders: 300, delayMinutes: 0, distanceKm: 0, violations: 10, deliveryRate: 100, acceptanceRate: 100 },
}];

test('real dashboard links saved performance and operations across roles, languages and screen sizes', { skip, timeout: 150000 }, async () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'fleetops-dashboard-ui-'));
  const vite = await createViteServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error' });
  let scenario: 'normal' | 'extended' | 'no-config' | 'empty' | 'performance-error' | 'tasks-error' | 'attendance-error' | 'admin-error' | 'invalid' | 'invalid-operations' | 'invalid-driver' = 'normal';
  const requests: Array<{ role: string; path: string }> = [];
  const today = new Date().toISOString().slice(0, 10);
  const fixtures: Record<string, unknown> = {
    drivers,
    delivery_platforms: [{ id: 'p1', name: 'Fictional Platform', status: 'active' }],
    platform_contracts: [],
    platforms: [],
    vehicles: [
      { id: 'v1', plateNumber: 'AAA 1', status: 'in_operation' },
      { id: 'v2', plateNumber: 'BBB 2', status: 'available' },
    ],
    tasks: [
      { id: 't1', title: 'Fictional open task', description: 'Review', status: 'in_progress', priority: 'high' },
      { id: 't2', title: 'Fictional completed task', description: 'Done', status: 'completed', priority: 'low' },
    ],
    maintenance_records: [
      { id: 'm1', status: 'approved', vehicleId: 'v1', description: 'Inspection' },
      { id: 'm2', status: 'completed', vehicleId: 'v2', description: 'Repair' },
    ],
    attendance: [
      { id: 'a1', userId: 'd1', date: today, status: 'late' },
      { id: 'a2', userId: 'd2', date: today, status: 'absent' },
      { id: 'a3', userId: 'd3', date: today, status: 'present' },
    ],
    users: [
      { id: 'u1', role: 'admin', status: 'active' },
      { id: 'u2', role: 'supervisor', status: 'active' },
      { id: 'u3', role: 'executive', status: 'suspended' },
    ],
    audit_logs: [
      { id: 'l1', userName: 'Test Manager', action: 'UPDATE', entityType: 'drivers', details: 'Older audit event', timestamp: '2026-01-01T10:00:00Z' },
      { id: 'l2', userName: 'Test Manager', action: 'CREATE', entityType: 'drivers', details: 'Newer audit event', timestamp: '2026-01-02T10:00:00Z' },
    ],
    recycle_bin: [{ id: 'deleted1' }],
  };
  const server = createHttpServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname === '/__dashboard-harness') {
      const role = url.searchParams.get('role') || 'operations_manager';
      const language = url.searchParams.get('lang') === 'ar' ? 'ar' : 'en';
      const user = {
        id: 'u1', fullName: 'Test Manager', iqamaNumber: '1000000000', email: '', jobTitle: '', phone: '',
        role, status: 'active',
      };
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>
        <div id="root"></div><script>
        localStorage.setItem('fleetops_lang', ${JSON.stringify(language)});
        localStorage.setItem('fleetops_session_token', 'fictional-test-token');
        localStorage.setItem('fleetops_current_user', ${JSON.stringify(JSON.stringify(user))});
        </script><script type="module" src="/tests/fixtures/dashboardOverviewHarness.tsx"></script></body></html>`);
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      const role = String(req.headers['x-fleetops-user-role'] || '');
      const collection = url.pathname.slice('/api/'.length).split('/')[0];
      requests.push({ role, path: collection });
      if ((scenario === 'performance-error' && collection === 'driver_performance_settings') ||
          (scenario === 'tasks-error' && collection === 'tasks') ||
          (scenario === 'attendance-error' && collection === 'attendance') ||
          (scenario === 'admin-error' && collection === 'audit_logs')) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `Simulated ${collection} unavailable` }));
        return;
      }
      let payload: unknown = fixtures[collection] || [];
      if (scenario === 'invalid-operations' && collection === 'tasks') payload = [{ id: 'broken', status: null }];
      if (scenario === 'invalid-driver' && collection === 'drivers') payload = [{ id: 'broken', fullName: null }];
      if (collection === 'system_settings' && url.pathname.split('/').length > 3) payload = {};
      if (collection === 'driver_performance_records') {
        payload = scenario === 'empty' ? [] : scenario === 'invalid' ? [{ ...records[0], orders: -1 }]
          : scenario === 'extended' ? [...records, record('e', 'd2', '2026-02-01', '2026-02-10', 10)]
            : records;
      }
      if (collection === 'driver_performance_settings') payload = scenario === 'no-config' || scenario === 'empty' ? [] : config;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }
    vite.middlewares(req, res, () => { res.writeHead(404); res.end(); });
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
    await devtools.send('Runtime.enable', {}, sessionId);
    await devtools.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1100, deviceScaleFactor: 1, mobile: false }, sessionId);

    const evaluate = async <T>(expression: string): Promise<T> => {
      const result = await devtools.send<{
        result: { value?: T };
        exceptionDetails?: { text?: string; exception?: { description?: string } };
      }>('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value as T;
    };
    const waitFor = async (expression: string, label: string) => {
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        if (await evaluate<boolean>(expression)) return;
        await delay(50);
      }
      const body = await evaluate<string>('document.body.innerText.slice(0, 5000)');
      throw new Error(`Timed out waiting for ${label}. Page: ${body}`);
    };
    const navigate = async (role = 'operations_manager', language = 'en') => {
      await devtools.send('Page.navigate', { url: `${base}/__dashboard-harness?role=${role}&lang=${language}` }, sessionId);
    };
    const click = async (text: string) => {
      const selector = `Array.from(document.querySelectorAll('button')).find((button) => button.textContent.trim() === ${JSON.stringify(text)} && !button.disabled)`;
      await waitFor(`!!(${selector})`, `button ${text}`);
      await evaluate(`(${selector}).click()`);
    };
    const setDate = async (index: number, value: string) => {
      await evaluate(`(() => {
        const element = document.querySelectorAll('[data-dashboard-overview] input[type="date"]')[${index}];
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, ${JSON.stringify(value)});
        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
    };
    const hasText = (text: string) => `document.body.innerText.includes(${JSON.stringify(text)})`;
    const metric = (index: number) =>
      `document.querySelector('[aria-label="Performance indicators"]').querySelectorAll('button')[${index}].innerText`;

    scenario = 'no-config';
    await navigate();
    await waitFor(`${hasText('All periods')} && ${hasText('Vehicles in operation')}`, 'operations overview');
    await click('All periods');
    await waitFor(`${hasText('Amina Fiction')} && ${metric(0)}.includes('430')`, 'all saved performance periods');
    assert.match(await evaluate<string>(metric(0)), /430/);
    assert.match(await evaluate<string>(metric(1)), /3/);
    assert.match(await evaluate<string>(metric(2)), /80/);
    assert.match(await evaluate<string>(metric(3)), /10/);
    assert.match(await evaluate<string>(metric(4)), /—/);
    assert.ok(await evaluate<boolean>(hasText('Scores and priorities are unavailable until scoring settings')));
    assert.equal(await evaluate<number>(`document.querySelectorAll('[aria-label="Driver performance summary"] li').length`), 3);
    assert.ok(await evaluate<boolean>(`!!document.querySelector('img[alt="Amina Fiction"]')`));
    assert.match(await evaluate<string>(`document.querySelector('figcaption').textContent`), /2026-01-01 — 2026-01-10: 150/);
    assert.match(await evaluate<string>(`document.querySelector('[aria-label="Operations overview"]').innerText`), /Vehicles in operation[\s\S]*1[\s\S]*Open tasks[\s\S]*1[\s\S]*Open maintenance orders[\s\S]*1[\s\S]*Late or absent attendance records today[\s\S]*2/);

    scenario = 'normal';
    await evaluate(`document.querySelector('[aria-label="Refresh dashboard"]').click()`);
    await waitFor(`${metric(4)}.includes('78.4%')`, 'configured average score');
    assert.match(await evaluate<string>(metric(4)), /78\.4%/);

    scenario = 'extended';
    await evaluate(`window.dispatchEvent(new Event('performance-data-updated'))`);
    await waitFor(`${metric(0)}.includes('440') &&
      document.querySelectorAll('[data-dashboard-overview] input[type="date"]')[1].value === '2026-02-10'`,
    'all periods expands after a performance update');
    scenario = 'normal';
    await evaluate(`window.dispatchEvent(new Event('performance-data-updated'))`);
    await waitFor(`${metric(0)}.includes('430') &&
      document.querySelectorAll('[data-dashboard-overview] input[type="date"]')[1].value === '2026-01-20'`,
    'all periods contracts after a performance update');

    if (process.env.FLEETOPS_DASHBOARD_SCREENSHOT) {
      const image = await devtools.send<{ data: string }>('Page.captureScreenshot', { format: 'png' }, sessionId);
      writeFileSync(process.env.FLEETOPS_DASHBOARD_SCREENSHOT, Buffer.from(image.data, 'base64'));
    }

    await evaluate(`document.querySelector('[aria-label="Operations overview"]').querySelectorAll('button')[1].click()`);
    await waitFor(`!document.querySelector('[data-dashboard-overview]') && ${hasText('المهام التشغيلية')}`, 'operations card navigation');
    await click('Dashboard');
    await waitFor(`!!document.querySelector('[data-dashboard-overview]') && ${hasText('All periods')}`, 'dashboard after operations');
    await click('All periods');
    await waitFor(`${metric(0)}.includes('430')`, 'all periods after operations');

    await setDate(1, '2026-01-15');
    await waitFor(`${metric(0)}.includes('50') && ${hasText('extend beyond this period')}`, 'partially overlapping records');
    assert.match(await evaluate<string>(metric(1)), /1/);
    assert.equal(await evaluate<number>(`document.querySelectorAll('[aria-label="Driver performance summary"] li').length`), 1);
    assert.match(await evaluate<string>(`document.querySelector('figcaption').textContent`), /2026-01-01 — 2026-01-10: 50/);
    await setDate(0, '2026-01-20');
    await waitFor(hasText('Select a valid start and end date'), 'invalid date range');
    assert.ok(await evaluate<boolean>(`document.querySelectorAll('[aria-label="Performance indicators"] button')[0].disabled`));

    await click('All periods');
    await waitFor(`${metric(0)}.includes('430')`, 'restored all periods');
    await evaluate(`document.querySelector('[aria-label="View performance for Amina Fiction"]').click()`);
    await waitFor(`!!document.querySelector('#performance-search') && document.querySelector('#performance-search').value === 'd1'`, 'focused driver performance');
    assert.equal(await evaluate<string>(`document.querySelector('#performance-report-start').value`), '2026-01-01');
    assert.equal(await evaluate<string>(`document.querySelector('#performance-report-end').value`), '2026-01-20');
    assert.equal(await evaluate<number>(`document.querySelectorAll('[data-performance-driver-id]').length`), 1);
    await click('Dashboard');
    await waitFor(`!!document.querySelector('[data-dashboard-overview]')`, 'return to dashboard');
    await click('Driver & Operations Performance');
    await waitFor(`!!document.querySelector('#performance-search')`, 'normal performance navigation');
    assert.equal(await evaluate<string>(`document.querySelector('#performance-search').value`), '');

    scenario = 'tasks-error';
    await navigate();
    await waitFor(hasText('Simulated tasks unavailable'), 'operational error');
    const taskCard = await evaluate<string>(`document.querySelector('[aria-label="Operations overview"]').querySelectorAll('button')[1].innerText`);
    assert.match(taskCard, /—/);
    assert.match(taskCard, /Could not load data: Simulated tasks unavailable/);
    await waitFor(hasText('Could not load some dashboard details.'), 'legacy operations error');
    assert.equal(await evaluate<boolean>(hasText('Priority Operations Tasks')), false);
    assert.ok(await evaluate<boolean>(hasText('Assign operations task')));

    await navigate('supervisor');
    await waitFor(`${hasText('Could not load some dashboard details.')} && ${hasText('Quick Shift Attendance Check')}`,
      'supervisor preserves attendance when tasks are unavailable');
    assert.equal(await evaluate<boolean>(hasText('Assigned Tasks')), false);
    scenario = 'normal';
    await waitFor(hasText('Assigned Tasks'), 'supervisor details recover after a successful refresh');

    scenario = 'attendance-error';
    await navigate('supervisor');
    await waitFor(hasText('Could not load some dashboard details.'), 'supervisor attendance error');
    assert.equal(await evaluate<boolean>(hasText('Quick Shift Attendance Check')), false);
    assert.ok(await evaluate<boolean>(hasText('Submit field report')));

    scenario = 'tasks-error';
    await navigate('executive');
    await waitFor(hasText('Could not load some dashboard details.'), 'executive detail error');
    assert.equal(await evaluate<boolean>(hasText('Fleet Status Distribution')), false);

    scenario = 'invalid-operations';
    await navigate();
    await waitFor(hasText('بيانات الحالة في tasks غير صالحة'), 'invalid operational data');
    assert.match(await evaluate<string>(`document.querySelector('[aria-label="Operations overview"]').querySelectorAll('button')[1].innerText`), /—/);
    await waitFor(hasText('Could not load some dashboard details.'), 'legacy invalid operational data');
    assert.equal(await evaluate<boolean>(hasText('Priority Operations Tasks')), false);

    scenario = 'invalid-driver';
    await navigate('supervisor');
    await waitFor(`${hasText('Could not load performance data.')} && ${hasText('Could not load some dashboard details.')}`,
      'invalid driver data');
    assert.equal(await evaluate<boolean>(hasText('Quick Shift Attendance Check')), false);

    scenario = 'performance-error';
    await navigate('stakeholder');
    await waitFor(hasText('Could not load performance data.'), 'stakeholder schema error');
    assert.ok(await evaluate<boolean>(hasText('Simulated driver_performance_settings unavailable')));
    assert.ok(await evaluate<boolean>(hasText('Vehicles in operation')));
    assert.match(await evaluate<string>(metric(0)), /—/);
    assert.ok(await evaluate<boolean>(hasText('The chart is unavailable because of a data error.')));

    scenario = 'empty';
    await navigate('general_manager');
    await waitFor(hasText('No complete performance records in the selected period.'), 'empty state');
    assert.match(await evaluate<string>(metric(0)), /—/);
    assert.match(await evaluate<string>(metric(1)), /0/);

    scenario = 'invalid';
    await navigate();
    await waitFor(hasText('Could not load performance data.'), 'invalid saved record');
    assert.match(await evaluate<string>(metric(0)), /—/);

    scenario = 'normal';
    for (const role of ['supervisor', 'executive', 'admin'] as const) {
      await navigate(role);
      await waitFor(`!!document.querySelector('[data-dashboard-overview]') && ${hasText('All periods')}`, `${role} overview`);
      if (role === 'supervisor') {
        assert.ok(await evaluate<boolean>(hasText('Submit field report')));
        await waitFor(hasText('Quick Shift Attendance Check'), 'supervisor attendance tools');
      }
      if (role === 'admin') {
        await waitFor(`${hasText('Add New User')} && ${hasText('3 roles in use')} && ${hasText('Newer audit event')}`, 'administrator data');
        assert.ok(await evaluate<boolean>(`document.body.innerText.indexOf('Newer audit event') < document.body.innerText.indexOf('Older audit event')`));
        assert.equal(await evaluate<boolean>(hasText('26 جدولاً نشطاً')), false);
        assert.equal(await evaluate<boolean>(`!!document.querySelector('[aria-label="Operations overview"]')`), false);
        await click('Driver & Operations Performance');
        await waitFor(`!!document.querySelector('#performance-search')`, 'administrator performance access');
        assert.equal(await evaluate<boolean>(hasText('Manual entry')), false);
      }
    }

    scenario = 'admin-error';
    await navigate('admin');
    await waitFor(hasText('Could not load administration and security data.'), 'administrator data error');
    assert.ok(await evaluate<boolean>(hasText('Records unavailable')));
    assert.ok(await evaluate<boolean>(hasText('Data unavailable')));
    assert.equal(await evaluate<boolean>(hasText('No security logs recorded yet')), false);
    assert.ok(await evaluate<boolean>(hasText('Add New User')));

    scenario = 'normal';
    await navigate('freelancer_manager');
    await waitFor(`document.body.innerText.includes('Freelancer')`, 'freelancer page');
    await delay(300);
    assert.equal(await evaluate<boolean>(`!!document.querySelector('[data-dashboard-overview]')`), false);
    assert.equal(requests.filter((request) => request.role === 'freelancer_manager' &&
      request.path.startsWith('driver_performance_')).length, 0);

    await navigate('operations_manager', 'ar');
    await waitFor(`${hasText('لوحة القيادة')} && ${hasText('كل الفترات')}`, 'Arabic overview');
    await click('كل الفترات');
    await waitFor(hasText('Amina Fiction'), 'Arabic driver summary');
    assert.equal(await evaluate<string>('document.documentElement.dir'), 'rtl');
    for (const width of [320, 375, 768, 1024]) {
      await devtools.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 }, sessionId);
      await delay(350);
      const overflow = await evaluate<string>(`JSON.stringify(Array.from(document.querySelectorAll('body *'))
        .filter((element) => !element.closest('aside.fixed'))
        .map((element) => ({ tag: element.tagName, className: String(element.className),
          left: Math.round(element.getBoundingClientRect().left), right: Math.round(element.getBoundingClientRect().right),
          width: element.clientWidth, scroll: element.scrollWidth, text: element.textContent.trim().slice(0, 60) }))
        .filter((element) => (element.right > innerWidth + 1 || element.left < -1 || element.scroll > element.width + 2)
          && element.width > 0).slice(0, 35))`);
      assert.equal(await evaluate<number>('document.documentElement.scrollWidth'),
        await evaluate<number>('document.documentElement.clientWidth'), `dashboard overflows at ${width}px: ${overflow}`);
      assert.equal(await evaluate<number>(`document.querySelector('[data-dashboard-overview]').scrollWidth`),
        await evaluate<number>(`document.querySelector('[data-dashboard-overview]').clientWidth`));
      await waitFor(`(() => {
        const chart = document.querySelector('[aria-label="مخطط الطلبات المسجلة"] svg');
        return chart && chart.getBoundingClientRect().width <= chart.parentElement.getBoundingClientRect().width + 1;
      })()`, `chart sizing at ${width}px`);
      if (width === 375 && process.env.FLEETOPS_DASHBOARD_SCREENSHOT) {
        const image = await devtools.send<{ data: string }>('Page.captureScreenshot', { format: 'png' }, sessionId);
        writeFileSync(process.env.FLEETOPS_DASHBOARD_SCREENSHOT.replace(/\.png$/i, '-mobile.png'), Buffer.from(image.data, 'base64'));
      }
    }
    await click('English');
    await waitFor(`document.documentElement.dir === 'ltr' && ${hasText('Performance reporting period')}`, 'live English language switch');
  } finally {
    if (running) {
      const exited = running.process.exitCode === null && running.process.signalCode === null
        ? once(running.process, 'exit') : Promise.resolve();
      running.devtools.close();
      await Promise.race([exited, delay(5000)]);
      if (running.process.exitCode === null && running.process.signalCode === null) {
        running.process.kill();
        await exited;
      }
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await vite.close();
    rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
