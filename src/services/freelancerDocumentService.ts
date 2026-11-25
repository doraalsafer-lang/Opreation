import { apiFetch } from './dataService';
import { DocumentRecord, FreelancerRental } from '../types';

export type FreelancerDocumentOwner = Pick<
  FreelancerRental,
  'id' | 'driverId' | 'driverName' | 'driverIqama' | 'rentalNumber' | 'accountCode'
>;

export function createFreelancerDocument(
  rental: FreelancerDocumentOwner,
  input: { id: string; title: string; fileUrl: string; fileName: string; fileType: string; uploadedById: string },
  now: string
): DocumentRecord {
  return {
    id: input.id,
    title: input.title.trim(),
    docType: 'other',
    ownerType: 'driver',
    ownerId: rental.driverId,
    entityType: 'freelancer_rental',
    entityId: rental.id,
    category: 'drivers',
    referenceNumber: rental.driverIqama,
    fileUrl: input.fileUrl,
    fileName: input.fileName,
    fileType: input.fileType || 'application/octet-stream',
    uploadedAt: now,
    uploadedById: input.uploadedById,
    department: 'إدارة الفريلانسر والحسابات المؤجرة',
    notes: `عقد التأجير: ${rental.rentalNumber} • الحساب: ${rental.accountCode}`,
    createdAt: now,
  };
}

export async function saveFreelancerDocument(document: DocumentRecord): Promise<void> {
  const response = await apiFetch('/api/documents/upsert', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ documents: [document] }),
  });
  const result = await response.json().catch(() => null) as
    | { success?: boolean; error?: string; details?: string }
    | null;
  if (!response.ok) {
    throw new Error(result?.details || result?.error || `تعذر حفظ المستند (HTTP ${response.status})`);
  }
  if (!result?.success) throw new Error('استجابة الأرشيف غير صالحة.');
}
