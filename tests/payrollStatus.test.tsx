import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LanguageProvider } from '../src/context/LanguageContext';
import { PayrollDeductionStatus } from '../src/components/common/PayrollDeductionStatus';
import type { PayrollDeductionItem } from '../src/types';
import { createSystemBackup, restoreFromExternalJson, restoreSystemBackup } from '../src/services/backupService';
import type { SystemBackupRecord, UserProfile } from '../src/types';

test('deductions display waiting, partial, and full only from confirmed amounts', () => {
  const item = { id: 'item', amount: 100, paidAmount: 0 } as PayrollDeductionItem;
  const render = (paidAmount: number) => renderToStaticMarkup(
    <LanguageProvider><PayrollDeductionStatus item={{ ...item, paidAmount }} /></LanguageProvider>
  );
  assert.match(render(0), /بانتظار تأكيد السداد/);
  assert.match(render(40), /سداد جزئي مؤكد/);
  assert.match(render(100), /سداد كامل مؤكد/);
});

test('generic backup restore refuses linked financial collections before making changes', async () => {
  const user = { id: 'admin', role: 'admin' } as UserProfile;
  const backup = { id: 'backup', dataPayload: { driver_payrolls: [] }, collectionsIncluded: ['driver_payrolls'] } as unknown as SystemBackupRecord;
  await assert.rejects(restoreSystemBackup(user, backup), /لا تدعم الاستعادة/);
  await assert.rejects(
    restoreFromExternalJson(user, JSON.stringify({ data: { payroll_deduction_payments: [] } })),
    /لا تدعم الاستعادة/
  );
});

test('backup preserves deduction ledgers and fails if a financial ledger cannot be read', async () => {
  const originalFetch = globalThis.fetch;
  const user = { id: 'admin', role: 'admin', fullName: 'Admin' } as UserProfile;
  try {
    globalThis.fetch = async (input, init) => {
      const path = String(input);
      if (init?.method === 'POST') {
        return new Response(JSON.stringify({ id: path.includes('system_backups') ? 'backup' : 'audit' }), {
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const records = path.includes('payroll_advance_allocations')
        ? [{ payrollId: 'old', advanceId: 'a', amount: 25 }]
        : [{ id: 'item', paidAmount: 10 }];
      return new Response(JSON.stringify(records), { headers: { 'Content-Type': 'application/json' } });
    };
    const backup = await createSystemBackup(user, {
      selectedCollections: ['payroll_deduction_items', 'payroll_advance_allocations'], downloadFile: false,
    });
    assert.equal(backup.dataPayload?.payroll_deduction_items[0].paidAmount, 10);
    assert.equal(backup.dataPayload?.payroll_advance_allocations[0].payrollId, 'old');
    globalThis.fetch = async () => new Response(JSON.stringify({ error: 'ledger unavailable' }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    });
    await assert.rejects(createSystemBackup(user, {
      selectedCollections: ['payroll_deduction_items'], downloadFile: false,
    }), /ledger unavailable/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
