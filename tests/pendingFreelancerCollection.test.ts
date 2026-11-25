import assert from 'node:assert/strict';
import test from 'node:test';
import type { RentCollectionInput } from '../src/services/freelancerAccountingService';
import {
  clearPendingFreelancerCollection,
  pendingFreelancerCollectionKey,
  readPendingFreelancerCollection,
  savePendingFreelancerCollection,
} from '../src/services/pendingFreelancerCollection';

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();
  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  getItem(key: string) { return this.values.get(key) ?? null; }
  key(index: number) { return Array.from(this.values.keys())[index] ?? null; }
  removeItem(key: string) { this.values.delete(key); }
  setItem(key: string, value: string) { this.values.set(key, value); }
}

const collection: RentCollectionInput = {
  id: 'receipt-1', rentalId: 'rental-1', amount: 125.5, paymentDate: '2025-01-03',
  paymentMethod: 'bank_transfer', referenceNumber: 'ref', bankName: 'Bank', notes: 'note',
  expectedRentDueHalalas: 50000,
};

test('unconfirmed rent collection survives reload and can only be cleared by its owner and id', () => {
  const storage = new MemoryStorage();
  savePendingFreelancerCollection(storage, 'user-1', collection);
  assert.deepEqual(readPendingFreelancerCollection(storage, 'user-1'), collection);
  assert.equal(readPendingFreelancerCollection(storage, 'user-2'), null);
  assert.throws(() => savePendingFreelancerCollection(storage, 'user-1', { ...collection, amount: 10 }), /different rent collection/);
  assert.throws(() => clearPendingFreelancerCollection(storage, 'user-1', 'other'), /different rent collection/);
  assert.deepEqual(readPendingFreelancerCollection(storage, 'user-1'), collection);
  savePendingFreelancerCollection(storage, 'user-1', collection);
  clearPendingFreelancerCollection(storage, 'user-1', collection.id);
  assert.equal(readPendingFreelancerCollection(storage, 'user-1'), null);
});

test('corrupt or unavailable pending collection storage fails closed', () => {
  const storage = new MemoryStorage();
  storage.setItem(pendingFreelancerCollectionKey('user-1'), '{broken');
  assert.throws(() => readPendingFreelancerCollection(storage, 'user-1'), /invalid/);
  assert.throws(() => savePendingFreelancerCollection(storage, 'user-1', collection), /invalid/);
  storage.setItem(pendingFreelancerCollectionKey('user-1'), JSON.stringify({ ...collection, amount: -1 }));
  assert.throws(() => readPendingFreelancerCollection(storage, 'user-1'), /invalid/);

  const unavailable = new MemoryStorage();
  unavailable.setItem = () => { throw new Error('storage unavailable'); };
  assert.throws(() => savePendingFreelancerCollection(unavailable, 'user-1', collection), /storage unavailable/);

  const empty = new MemoryStorage();
  assert.throws(() => savePendingFreelancerCollection(empty, 'user-1', { ...collection, rentalId: 'x'.repeat(129) }), /invalid/);
  assert.equal(readPendingFreelancerCollection(empty, 'user-1'), null);
});
