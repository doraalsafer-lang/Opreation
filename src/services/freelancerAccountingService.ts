import { apiFetch } from './dataService';

export interface FreelancerDraftInput {
  rentalId: string;
  month: string;
  grossAmount: number;
  notes: string;
}

export interface FreelancerPaymentInput {
  operationId: string;
  expectedRevision: number;
  paymentDate: string;
  paymentMethod: 'cash' | 'bank_transfer' | 'cheque';
  paymentReference: string;
}

export interface RentCollectionInput {
  id: string;
  rentalId: string;
  amount: number;
  paymentDate: string;
  paymentMethod: 'cash' | 'bank_transfer' | 'pos_network' | 'stc_pay';
  referenceNumber: string;
  bankName: string;
  notes: string;
  expectedRentDueHalalas: number;
}

export class FreelancerAccountingRequestError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
  }
}

async function send(path: string, method: 'POST' | 'PUT', data: object): Promise<{ id: string }> {
  const response = await apiFetch(`/api/${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  let result: { success?: boolean; id?: string; error?: string; details?: string };
  try {
    result = await response.json() as typeof result;
  } catch {
    throw new Error(`تعذر قراءة استجابة العملية المالية (HTTP ${response.status})`);
  }
  if (!response.ok) throw new FreelancerAccountingRequestError(result.error || result.details || `تعذر تنفيذ العملية المالية (HTTP ${response.status})`, response.status);
  if (!result.success || !result.id) throw new Error('استجابة العملية المالية غير صالحة');
  return { id: result.id };
}

export function createFreelancerDraft(data: FreelancerDraftInput): Promise<{ id: string }> {
  return send('freelancer_entitlements', 'POST', data);
}

export function updateFreelancerDraft(id: string, data: FreelancerDraftInput, expectedRevision: number): Promise<{ id: string }> {
  return send(`freelancer_entitlements/${encodeURIComponent(id)}`, 'PUT', { ...data, expectedRevision });
}

export function transitionFreelancerDraft(
  id: string, action: 'approve' | 'reopen' | 'cancel', expectedRevision: number
): Promise<{ id: string }> {
  return send(`freelancer_entitlements/${encodeURIComponent(id)}/${action}`, 'POST', { expectedRevision });
}

export function recordFreelancerPayment(id: string, data: FreelancerPaymentInput): Promise<{ id: string }> {
  return send(`freelancer_entitlements/${encodeURIComponent(id)}/pay`, 'POST', data);
}

export function collectFreelancerRent(data: RentCollectionInput): Promise<{ id: string }> {
  return send('freelancer_rent_collections', 'POST', data);
}
