import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Sidebar } from '../src/components/common/Sidebar';
import { AuthProvider } from '../src/context/AuthContext';
import { LanguageProvider } from '../src/context/LanguageContext';
import { FreelancerEntitlementManagement } from '../src/modules/freelancers/FreelancerEntitlementManagement';
import { createSystemBackup, restoreFromExternalJson, SYSTEM_COLLECTIONS_REGISTRY } from '../src/services/backupService';
import type { FreelancerEntitlement, UserProfile } from '../src/types';
import { summarizeFreelancerEntitlements } from '../src/utils/freelancerAccounting';
import { buildFreelancerEntitlementPrintHtml } from '../src/utils/printFreelancerEntitlement';

const user: UserProfile = {
  id: 'manager-1', fullName: 'Test Manager', iqamaNumber: '1000000000',
  email: '', jobTitle: '', phone: '', role: 'freelancer_manager', status: 'active',
};

const entitlement: FreelancerEntitlement = {
  id: 'ent-1', entitlementNumber: 'FRE-TEST', month: '2025-01',
  rentalId: 'r1', rentalNumber: 'R-1', driverId: 'd1',
  driverName: '<script>danger()</script>', driverIqama: '123', platformName: 'Platform', accountCode: 'ACC-1',
  grossHalalas: 150025, rentBalanceHalalas: 90000, rentDeductionHalalas: 90000, netHalalas: 60025,
  rentalBilledHalalas: 100000, rentalPaidHalalas: 10000, rentalBalanceHalalas: 90000, rentalDepositHalalas: 0,
  status: 'paid', notes: '<img src=x onerror=alert(1)>', preparedById: 'manager-1', preparedByName: 'Prepared',
  preparedByRole: 'freelancer_manager', approvedByName: 'Approver', approvedAt: '2025-01-02T10:00:00Z',
  paidByName: 'Finance', paymentDate: '2025-01-03', paymentMethod: 'bank_transfer', paymentReference: 'T-1',
  revision: 2, createdAt: '2025-01-01T10:00:00Z', updatedAt: '2025-01-03T10:00:00Z',
};

test('official entitlement statements use explicit Arabic and English with escaped user data', () => {
  const ar = buildFreelancerEntitlementPrintHtml(entitlement, 'ar');
  const en = buildFreelancerEntitlementPrintHtml(entitlement, 'en');
  assert.match(ar, /<html lang="ar" dir="rtl">/);
  assert.match(ar, /بيان مستحقات الفريلانسر/);
  assert.match(ar, /خصم الإيجار غير النقدي/);
  assert.match(en, /<html lang="en" dir="ltr">/);
  assert.match(en, /Freelancer entitlement statement/);
  assert.match(en, /Non-cash rent offset/);
  assert.match(en, /1,500\.25 SAR/);
  assert.match(en, /600\.25 SAR/);
  assert.match(en, /does not initiate or prove a bank transfer/);
  assert.match(en, /&lt;script&gt;danger\(\)&lt;\/script&gt;/);
  assert.match(en, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(en, /<script>danger\(\)<\/script>/);
  const draft = buildFreelancerEntitlementPrintHtml({ ...entitlement, status: 'draft' }, 'en');
  assert.match(draft, /not proof of payment/);
});

test('financial summary separates unpaid approvals, paid net and non-cash offsets', () => {
  assert.deepEqual(summarizeFreelancerEntitlements([
    { status: 'draft', netHalalas: 999, rentDeductionHalalas: 999 },
    { status: 'cancelled', netHalalas: 888, rentDeductionHalalas: 888 },
    { status: 'approved', netHalalas: 50000, rentDeductionHalalas: 10000 },
    { status: 'paid', netHalalas: 60025, rentDeductionHalalas: 90000 },
    { status: 'paid', netHalalas: 0, rentDeductionHalalas: 10000 },
  ]), { approvedNetHalalas: 50000, approvedCount: 1, paidNetHalalas: 60025, paidRentOffsetHalalas: 100000, paidCount: 2 });
});

test('freelancer manager navigation exposes only freelancer screens', () => {
  const oldStorage = globalThis.localStorage;
  const storage: Pick<Storage, 'getItem'> = {
    getItem(key) {
      if (key === 'fleetops_session_token') return 'test-token';
      if (key === 'fleetops_current_user') return JSON.stringify(user);
      return null;
    },
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  try {
    const html = renderToStaticMarkup(<LanguageProvider><AuthProvider>
      <Sidebar activeTab="freelancer_entitlements" setActiveTab={() => {}} isOpen onClose={() => {}} />
      <FreelancerEntitlementManagement />
    </AuthProvider></LanguageProvider>);
    assert.match(html, /إدارة الفريلانسر والحسابات المؤجرة/);
    assert.match(html, /مستحقات الفريلانسر/);
    assert.match(html, /إضافة مستحق/);
    assert.doesNotMatch(html, /إدارة المركبات/);
    assert.doesNotMatch(html, /المستخدمون والصلاحيات/);
    assert.doesNotMatch(html, /المصروفات التشغيلية/);
  } finally {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: oldStorage });
  }
});

test('freelancer accounting is included in backups and cannot be partially restored', async () => {
  for (const key of ['freelancer_entitlements', 'freelancer_entitlement_events', 'freelancer_rentals', 'freelancer_payments']) {
    assert.ok(SYSTEM_COLLECTIONS_REGISTRY.some((collection) => collection.key === key), key);
  }
  const admin: UserProfile = { ...user, role: 'admin' };
  await assert.rejects(restoreFromExternalJson(admin, JSON.stringify({
    data: { freelancer_entitlements: [{ id: 'ent-1' }] },
  })), /استرجاع قاعدة البيانات معاً/);

  const oldFetch = globalThis.fetch;
  const methods: string[] = [];
  globalThis.fetch = async (_input, init) => {
    methods.push(init?.method || 'GET');
    return Response.json({ error: 'financial source unavailable' }, { status: 503 });
  };
  try {
    await assert.rejects(createSystemBackup(admin, {
      selectedCollections: ['freelancer_entitlements'], downloadFile: false,
    }), /financial source unavailable/);
    assert.deepEqual(methods, ['GET']);
  } finally {
    globalThis.fetch = oldFetch;
  }
});
