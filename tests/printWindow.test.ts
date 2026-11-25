import assert from 'node:assert/strict';
import test from 'node:test';
import { openPrintWindow, printCashSettlementVoucher, printDriverAdvanceVoucher, printFreelancerRentalVoucher } from '../src/utils/printDocumentHelpers';

function fakePrintableWindow(onPrint: () => void, onWrite: (html: string) => void = () => {}) {
  const document = {
    readyState: 'complete',
    images: [],
    fonts: { ready: Promise.resolve() },
    open() {},
    write(html: string) { onWrite(html); },
    close() {},
  };
  return { document, focus() {}, print: onPrint };
}

async function withPrintEnvironment(
  open: () => ReturnType<typeof fakePrintableWindow> | null,
  iframeWindow: ReturnType<typeof fakePrintableWindow> | null,
  run: () => Promise<void>,
) {
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const warn = console.warn;
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { open } });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      getElementById: () => null,
      createElement: () => ({ style: {}, contentWindow: iframeWindow, contentDocument: iframeWindow?.document }),
      body: { appendChild() {} },
    },
  });
  console.warn = () => {};
  try {
    await run();
  } finally {
    console.warn = warn;
    if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (oldDocument) Object.defineProperty(globalThis, 'document', oldDocument);
    else Reflect.deleteProperty(globalThis, 'document');
  }
}

const settlePrint = () => new Promise((resolve) => setTimeout(resolve, 500));

test('print window invokes printing once after assets are ready', async () => {
  let prints = 0;
  const popup = fakePrintableWindow(() => { prints++; });
  await withPrintEnvironment(() => popup, null, async () => {
    openPrintWindow('<p>document</p>');
    await settlePrint();
    assert.equal(prints, 1);
  });
});

test('blocked print window falls back to the iframe', async () => {
  let prints = 0;
  const iframe = fakePrintableWindow(() => { prints++; });
  await withPrintEnvironment(() => null, iframe, async () => {
    openPrintWindow('<p>document</p>');
    await settlePrint();
    assert.equal(prints, 1);
  });
});

test('iframe print errors fall back to a second print window', async () => {
  let opens = 0;
  let prints = 0;
  const iframe = fakePrintableWindow(() => { throw new Error('iframe printing failed'); });
  const popup = fakePrintableWindow(() => { prints++; });
  await withPrintEnvironment(() => (++opens === 1 ? null : popup), iframe, async () => {
    openPrintWindow('<p>document</p>');
    await settlePrint();
    assert.equal(opens, 2);
    assert.equal(prints, 1);
  });
});

test('English vouchers preserve names and notes while translating fixed labels', async () => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key: string) => key === 'fleetops_lang' ? 'en' : null },
  });
  const documents: string[] = [];
  const iframe = fakePrintableWindow(() => {}, (html) => documents.push(html));
  try {
    await withPrintEnvironment(() => null, iframe, async () => {
      printCashSettlementVoucher({
        id: 's1', settlementNumber: 'S1', date: '2026-10-25', driverId: 'd1', driverName: 'أحمد معتمد',
        platformId: 'p1', ordersCount: 0, expectedAmount: 0, collectedAmount: 0, difference: 0, receivedById: 'u1',
        status: 'approved', paymentMethod: 'cash_handover', notes: 'المبلغ غير مسددة',
      });
      printDriverAdvanceVoucher({
        id: 'a1', advanceNumber: 'A1', requestDate: '2026-10-25', driverId: 'd1', driverName: 'أحمد معتمد',
        amount: 0, repaidAmount: 0, remainingAmount: 0, installmentsCount: 1, monthlyInstallment: 0,
        status: 'active', reason: 'المبلغ غير مسددة',
      });
      printFreelancerRentalVoucher({
        id: 'r1', rentalNumber: 'R1', accountId: 'a1', accountCode: 'A1', platformName: 'Platform',
        driverId: 'd1', driverName: 'أحمد معتمد', driverIqama: '123', driverPhone: '555',
        rentalType: 'direct_freelancer', startDate: '2026-10-25', nextPaymentDueDate: '2026-11-25',
        billingCycle: 'monthly', rentAmount: 0, securityDeposit: 0, depositStatus: 'held',
        totalBilled: 0, totalPaid: 0, balanceDue: 0, status: 'active', assignedById: 'u1',
      });
      await settlePrint();
    });
    assert.equal(documents.length, 3);
    for (const html of documents) {
      assert.match(html, /أحمد معتمد/);
      assert.doesNotMatch(html, /أحمد Approved|fleetops-print-data/);
    }
    assert.match(documents[0], /Official COD Cash Clearance/);
    assert.match(documents[0], /Cash Deposit to Company Treasury/);
    assert.match(documents[0], /المبلغ غير مسددة/);
    assert.match(documents[1], /Driver Cash Advance Disbursement Voucher/);
    assert.match(documents[1], /المبلغ غير مسددة/);
    assert.match(documents[2], /Freelancer Delivery Platform Account Rental Contract/);
  } finally {
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
