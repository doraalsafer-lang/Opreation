import type { RentCollectionInput } from './freelancerAccountingService';
import { toHalalas } from '../utils/freelancerAccounting';

const METHODS: ReadonlyArray<RentCollectionInput['paymentMethod']> = [
  'cash', 'bank_transfer', 'pos_network', 'stc_pay',
];

function isPaymentMethod(value: unknown): value is RentCollectionInput['paymentMethod'] {
  return typeof value === 'string' && METHODS.some((method) => method === value);
}

export function pendingFreelancerCollectionKey(userId: string): string {
  return `fleetops_pending_freelancer_collection:${encodeURIComponent(userId)}`;
}

function parsePendingFreelancerCollection(value: unknown): RentCollectionInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Pending rent collection data is invalid');
  }
  const input = value as Record<string, unknown>;
  const amountHalalas = typeof input.amount === 'number' ? toHalalas(input.amount) : null;
  if (typeof input.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(input.id) ||
      typeof input.rentalId !== 'string' || !input.rentalId || input.rentalId.length > 128 ||
      typeof input.amount !== 'number' || amountHalalas === null || amountHalalas <= 0 ||
      typeof input.paymentDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input.paymentDate) ||
      !isPaymentMethod(input.paymentMethod) ||
      typeof input.referenceNumber !== 'string' || typeof input.bankName !== 'string' ||
      typeof input.notes !== 'string' || typeof input.expectedRentDueHalalas !== 'number' ||
      !Number.isSafeInteger(input.expectedRentDueHalalas) || input.expectedRentDueHalalas < 0) {
    throw new Error('Pending rent collection data is invalid');
  }
  return {
    id: input.id,
    rentalId: input.rentalId,
    amount: input.amount,
    paymentDate: input.paymentDate,
    paymentMethod: input.paymentMethod,
    referenceNumber: input.referenceNumber,
    bankName: input.bankName,
    notes: input.notes,
    expectedRentDueHalalas: input.expectedRentDueHalalas,
  };
}

export function readPendingFreelancerCollection(storage: Storage, userId: string): RentCollectionInput | null {
  const raw = storage.getItem(pendingFreelancerCollectionKey(userId));
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error('Pending rent collection data is invalid');
  }
  return parsePendingFreelancerCollection(value);
}

export function savePendingFreelancerCollection(storage: Storage, userId: string, input: RentCollectionInput): void {
  const validated = parsePendingFreelancerCollection(input);
  const current = readPendingFreelancerCollection(storage, userId);
  if (current && (current.id !== validated.id || current.rentalId !== validated.rentalId ||
      current.amount !== validated.amount || current.paymentDate !== validated.paymentDate ||
      current.paymentMethod !== validated.paymentMethod || current.referenceNumber !== validated.referenceNumber ||
      current.bankName !== validated.bankName || current.notes !== validated.notes ||
      current.expectedRentDueHalalas !== validated.expectedRentDueHalalas)) {
    throw new Error('A different rent collection is awaiting confirmation');
  }
  storage.setItem(pendingFreelancerCollectionKey(userId), JSON.stringify(validated));
}

export function clearPendingFreelancerCollection(storage: Storage, userId: string, id: string): void {
  const current = readPendingFreelancerCollection(storage, userId);
  if (current && current.id !== id) throw new Error('A different rent collection is awaiting confirmation');
  if (current) storage.removeItem(pendingFreelancerCollectionKey(userId));
}
