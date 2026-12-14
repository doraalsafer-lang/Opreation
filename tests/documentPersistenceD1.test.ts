import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { signSessionToken } from '../functions/_shared/auth';
import { syncDriverDocuments } from '../src/services/documentSyncService';

test('driver and vehicle attachments survive API round trips and partial driver edits', { timeout: 120000 }, async () => {
  const modulePath = process.env.FLEETOPS_MINIFLARE_MODULE || fileURLToPath(import.meta.resolve('miniflare'));
  const { Miniflare, convertV4MiniflareOptions } = await import(pathToFileURL(modulePath).href);
  const route = path.join(process.cwd(), 'functions', 'api', '[[route]].ts');
  const bundle = await build({
    stdin: {
      contents: `import { onRequestGet, onRequestPost, onRequestPut } from ${JSON.stringify(route)};
        import { onRequestGet as getFile, onRequestPost as uploadFile } from ${JSON.stringify(path.join(process.cwd(), 'functions', 'api', 'upload.ts'))};
        export default { fetch(request, env) {
          if (new URL(request.url).pathname === '/api/upload') {
            return (request.method === 'POST' ? uploadFile : getFile)({ request, env });
          }
          const handler = request.method === 'GET' ? onRequestGet : request.method === 'POST' ? onRequestPost : onRequestPut;
          return handler({ request, env });
        } };`,
      resolveDir: process.cwd(), loader: 'ts',
    },
    bundle: true, format: 'esm', platform: 'browser', target: 'es2022', write: false, logLevel: 'silent',
  });

  const secret = 'fictional-document-test-secret';
  const options = {
    modules: true, script: bundle.outputFiles[0].text, d1Databases: ['DB'], r2Buckets: ['BUCKET'],
    bindings: { AUTH_SECRET: secret }, compatibilityDate: '2025-01-01',
  };
  const miniflare = new Miniflare(convertV4MiniflareOptions ? convertV4MiniflareOptions(options) : options);
  try {
    const db = await miniflare.getD1Database('DB');
    await db.batch([
      db.prepare('CREATE TABLE users (id TEXT PRIMARY KEY, fullName TEXT, role TEXT, status TEXT, isTemporaryPassword INTEGER)'),
      db.prepare("INSERT INTO users VALUES ('manager', 'Test manager', 'general_manager', 'active', 0)"),
    ]);
    const token = await signSessionToken({ AUTH_SECRET: secret }, { id: 'manager' });
    const request = (method: string, endpoint: string, body?: object): Promise<Response> =>
      miniflare.dispatchFetch(`http://local.test/api/${endpoint}`, {
        method,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });

    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: 'image/png' }), 'identity.png');
    const uploadRequest = new Request('http://local.test/api/upload', { method: 'POST', body: form });
    const upload = await miniflare.dispatchFetch('http://local.test/api/upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': uploadRequest.headers.get('content-type')! },
      body: await uploadRequest.arrayBuffer(),
    });
    assert.equal(upload.status, 200, await upload.clone().text());
    const { fileUrl: iqama } = await upload.json() as { fileUrl: string };
    const downloaded = await miniflare.dispatchFetch(`http://local.test${iqama}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(downloaded.status, 200);
    assert.deepEqual(new Uint8Array(await downloaded.arrayBuffer()), bytes);
    const custom = '/api/upload?key=123-custom.pdf';
    const created = await request('POST', 'drivers', {
      id: 'driver-1', fullName: 'Test driver', iqamaNumber: '1000000000',
      nationality: 'Test nationality', birthDate: '1990-04-03', iqamaDocUrl: iqama,
      customDocs: [{ id: 'extra', title: 'Extra', fileUrl: custom }],
    });
    assert.equal(created.status, 201, await created.text());
    const driverResponse = await request('GET', 'drivers/driver-1');
    assert.equal(driverResponse.status, 200);
    const driver = await driverResponse.json() as Record<string, unknown>;
    assert.equal(driver.nationality, 'Test nationality');
    assert.equal(driver.birthDate, '1990-04-03');
    assert.equal(driver.iqamaDocUrl, iqama);
    assert.deepEqual(JSON.parse(String(driver.customDocs)), [{ id: 'extra', title: 'Extra', fileUrl: custom }]);

    const independent = await request('POST', 'documents', {
      id: 'doc_drv_driver-1_driver_license', title: 'Archived license',
      ownerId: 'driver-1', ownerType: 'driver', docType: 'driver_license', fileUrl: custom,
    });
    assert.equal(independent.status, 201, await independent.text());
    const edited = await request('PUT', 'drivers/driver-1', { fullName: 'Renamed' });
    assert.equal(edited.status, 200, await edited.text());
    const documents = await (await request('GET', 'documents?ownerId=driver-1')).json() as Array<Record<string, unknown>>;
    assert.equal(documents.find((doc) => doc.docType === 'iqama')?.fileUrl, iqama);
    assert.equal(documents.find((doc) => doc.title === 'Extra')?.fileUrl, custom);
    assert.equal(documents.find((doc) => doc.title === 'Archived license')?.fileUrl, custom);

    const vehiclePhoto = '/api/upload?key=123-vehicle.jpg';
    const vehicle = await request('POST', 'vehicles', { id: 'vehicle-1', plateNumber: 'TEST', photoUrl: vehiclePhoto });
    assert.equal(vehicle.status, 201, await vehicle.text());
    const savedVehicle = await (await request('GET', 'vehicles/vehicle-1')).json() as Record<string, unknown>;
    assert.equal(savedVehicle.photoUrl, vehiclePhoto);

    for (const [collection, id, fields] of [
      ['leaves', 'leave-1', { driverId: 'driver-1', reason: 'Annual leave', attachmentUrl: iqama }],
      ['maintenance_records', 'maintenance-1', { vehicleId: 'vehicle-1', description: 'Inspection', invoiceUrl: custom }],
      ['tasks', 'task-1', { title: 'Follow up', description: 'Check the document' }],
    ] as const) {
      const saved = await request('POST', collection, { id, ...fields });
      assert.equal(saved.status, 201, await saved.text());
      const loaded = await request('GET', `${collection}/${id}`);
      assert.equal(loaded.status, 200);
      const record = await loaded.json() as Record<string, unknown>;
      for (const [key, value] of Object.entries(fields)) assert.equal(record[key], value, `${collection}.${key}`);
    }

    const missing = await request('PUT', 'vehicles/nonexistent', { photoUrl: vehiclePhoto });
    assert.equal(missing.status, 404);

    await db.prepare(`CREATE TRIGGER fail_archive BEFORE INSERT ON documents
      BEGIN SELECT RAISE(ABORT, 'archive unavailable'); END`).run();
    const failedArchive = await request('PUT', 'drivers/driver-1', { fullName: 'Saved despite archive failure' });
    assert.equal(failedArchive.status, 500);
    assert.match(await failedArchive.text(), /تم تحديث السائق لكن تعذرت مزامنة الأرشيف/);
    const savedAfterFailure = await (await request('GET', 'drivers/driver-1')).json() as Record<string, unknown>;
    assert.equal(savedAfterFailure.fullName, 'Saved despite archive failure');
  } finally {
    await miniflare.dispose();
  }
});

test('archive sync sends all custom attachments in supported batch sizes', async () => {
  const originalFetch = globalThis.fetch;
  const batches: Array<Array<{ id: string }>> = [];
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as { documents: Array<{ id: string }> };
    batches.push(body.documents);
    return Response.json({ success: true });
  };
  try {
    await syncDriverDocuments('driver-1', {
      customDocs: Array.from({ length: 35 }, (_, index) => ({
        id: `extra-${index}`, title: `Extra ${index}`, fileUrl: `/file-${index}.pdf`,
      })),
    });
    assert.deepEqual(batches.map((batch) => batch.length), [32, 3]);
    assert.equal(new Set(batches.flat().map((document) => document.id)).size, 35);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
