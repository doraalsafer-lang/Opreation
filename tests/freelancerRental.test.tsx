import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AuthProvider } from '../src/context/AuthContext';
import { LanguageProvider } from '../src/context/LanguageContext';
import { FreelancerRentalModal } from '../src/modules/freelancers/FreelancerRentalModal';
import { FreelancerDocumentsModal } from '../src/modules/freelancers/FreelancerDocumentsModal';
import { createFreelancerDocument, saveFreelancerDocument } from '../src/services/freelancerDocumentService';
import { normalizeIdentityNumber } from '../src/utils/identityNumber';

function renderWithProviders(element: React.ReactNode): string {
  return renderToStaticMarkup(
    <LanguageProvider>
      <AuthProvider>{element}</AuthProvider>
    </LanguageProvider>
  );
}

test('normalizes Arabic and Persian identity digits without changing other characters', () => {
  assert.equal(normalizeIdentityNumber('  ٢٣٤٥۶۷۸۹٠١  '), '2345678901');
  assert.equal(normalizeIdentityNumber('  1234567890  '), '1234567890');
  assert.equal(normalizeIdentityNumber('   '), '');
});

test('rental form requires identity without the broken browser pattern', () => {
  const html = renderWithProviders(
    <FreelancerRentalModal isOpen onClose={() => {}} onSubmit={async () => {}} />
  );
  const identityInput = html.match(/<input[^>]*placeholder="10 أرقام"[^>]*>/)?.[0];
  assert.ok(identityInput);
  assert.match(identityInput, /required=""/);
  assert.doesNotMatch(identityInput, /pattern=/);
  assert.match(html, /إضافة مستندات المندوب إلى الأرشيف بعد حفظ العقد/);
});

test('rental document form offers a named file and archive action', () => {
  const html = renderWithProviders(
    <FreelancerDocumentsModal
      rental={{
        id: 'rental-1',
        driverId: 'driver-1',
        driverName: 'أحمد',
        driverIqama: '1234567890',
        rentalNumber: 'RNT-1',
        accountCode: 'ACC-1',
      }}
      onClose={() => {}}
    />
  );
  assert.match(html, /اسم المستند/);
  assert.match(html, /صورة الإقامة/);
  assert.match(html, /type="file"/);
  assert.match(html, /حفظ في الأرشيف/);
});

test('named rental files are upserted with both driver and rental affiliation', async () => {
  const document = createFreelancerDocument(
    { id: 'rental-1', driverId: 'driver-1', driverName: 'أحمد', driverIqama: '1234567890', rentalNumber: 'RNT-1', accountCode: 'ACC-1' },
    { id: 'doc-1', title: ' صورة الإقامة ', fileUrl: '/api/upload?key=file', fileName: 'iqama.pdf', fileType: 'application/pdf', uploadedById: 'user-1' },
    '2026-01-01T00:00:00.000Z'
  );
  assert.equal(document.title, 'صورة الإقامة');
  assert.equal(document.ownerType, 'driver');
  assert.equal(document.ownerId, 'driver-1');
  assert.equal(document.category, 'drivers');
  assert.equal(document.entityType, 'freelancer_rental');
  assert.equal(document.entityId, 'rental-1');

  const originalFetch = globalThis.fetch;
  let requestUrl = '';
  let requestBody = '';
  globalThis.fetch = async (input, init) => {
    requestUrl = String(input);
    requestBody = String(init?.body);
    return Response.json({ success: true, count: 1 });
  };
  try {
    await saveFreelancerDocument(document);
    assert.equal(requestUrl, '/api/documents/upsert');
    assert.deepEqual(JSON.parse(requestBody), { documents: [document] });
    globalThis.fetch = async () => Response.json({ error: 'فشل الأرشيف' }, { status: 500 });
    await assert.rejects(saveFreelancerDocument(document), /فشل الأرشيف/);
    globalThis.fetch = async () => Response.json({ success: false });
    await assert.rejects(saveFreelancerDocument(document), /استجابة الأرشيف غير صالحة/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
