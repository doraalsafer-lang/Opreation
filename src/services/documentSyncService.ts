import { apiFetch, createDocument, fetchCollection, deleteDocument, updateDocument } from './dataService';
import {
  Driver,
  Vehicle,
  DocumentRecord,
  DocumentType,
  DriverAdvanceRecord,
  DriverPayrollRecord,
} from '../types';

const LEGACY_SHARED_DOCUMENT_IDS = [
  'doc_driver_iqama',
  'doc_driver_license',
  'doc_driver_photo',
  'doc_driver_driverCard',
  'doc_driver_operationCard',
  'doc_veh_istemara',
];

function notifyArchiveUpdated(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('documents-archive-updated'));
}

/** Upserts entity attachments in one request without probing each archive ID. */
async function upsertArchiveDocuments(documents: Array<Record<string, unknown>>): Promise<void> {
  if (documents.length === 0) return;
  const now = new Date().toISOString();
  const response = await apiFetch('/api/documents/upsert', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      documents: documents.map((document) => ({
        issueDate: now.slice(0, 10),
        uploadedAt: now,
        ...document,
      })),
    }),
  });
  const result = await response.json().catch(() => null) as { error?: string; details?: string } | null;
  if (!response.ok) {
    throw new Error(result?.details || result?.error || `تعذر مزامنة مستندات الأرشيف (HTTP ${response.status})`);
  }
}

/** Re-links every existing driver/vehicle attachment to its own unique archive record. */
export async function syncAllExistingEntityDocuments(uploadedById = 'sys'): Promise<{ drivers: number; vehicles: number }> {
  const [drivers, vehicles] = await Promise.all([
    fetchCollection<Driver>('drivers'),
    fetchCollection<Vehicle>('vehicles'),
  ]);

  for (const driver of drivers) {
    await syncDriverDocuments(driver.id, driver, uploadedById);
  }
  for (const vehicle of vehicles) {
    await syncVehicleDocuments(vehicle.id, vehicle, uploadedById);
  }

  for (const legacyId of LEGACY_SHARED_DOCUMENT_IDS) {
    try {
      await deleteDocument('documents', legacyId);
    } catch (error) {
      console.warn(`[syncAllExistingEntityDocuments] Could not remove legacy ${legacyId}:`, error);
    }
  }
  notifyArchiveUpdated();
  return { drivers: drivers.length, vehicles: vehicles.length };
}

export async function syncDocument(input: {
  entityType: 'settlement' | 'payroll' | 'advance' | 'leave';
  entityId: string;
  ownerId?: string;
  title: string;
  fileUrl?: string;
  category: string;
  referenceNumber?: string;
  amount?: number;
  notes?: string;
  issueDate?: string;
  archiveWithoutFile?: boolean;
}, uploadedById = 'sys', existingDocuments?: Map<string, DocumentRecord[]>, notifyArchive = true): Promise<void> {
  if (!input.fileUrl && !input.archiveWithoutFile) return;

  const existing = existingDocuments
    ? existingDocuments.get(input.entityId) || []
    : await fetchCollection<DocumentRecord>('documents', { entityId: input.entityId });
  const matchingDocument = existing.find((document) => document.entityType === input.entityType);
  const now = new Date().toISOString();
  const documentData: Partial<DocumentRecord> = {
    title: input.title,
    fileUrl: input.fileUrl,
    category: input.entityType === 'leave' ? input.category : 'financial',
    ownerType: input.entityType === 'leave' ? 'leave' : 'financial',
    ownerId: input.ownerId || input.entityId,
    entityType: input.entityType,
    entityId: input.entityId,
    referenceNumber: input.referenceNumber,
    amount: input.amount,
    notes: input.notes,
    ...(input.issueDate ? { issueDate: input.issueDate } : {}),
    docType: input.entityType === 'settlement'
      ? 'settlement_receipt'
      : input.entityType === 'advance'
        ? 'advance_receipt'
        : input.entityType === 'payroll'
          ? 'payroll_receipt'
          : 'other',
    fileName: !input.fileUrl ? undefined : input.entityType === 'settlement'
      ? `receipt-${input.entityId}.jpg`
      : input.entityType === 'leave'
        ? `leave-attachment-${input.entityId}`
        : `transfer-slip-${input.entityId}.pdf`,
    fileType: !input.fileUrl ? undefined : input.entityType === 'settlement'
      ? 'image/jpeg'
      : input.entityType === 'leave'
        ? 'application/octet-stream'
        : 'application/pdf',
    department: input.entityType === 'leave' ? 'إدارة شؤون الموظفين' : 'الإدارة المالية',
  };

  if (matchingDocument && input.fileUrl && matchingDocument.fileUrl !== input.fileUrl) {
    documentData.uploadedAt = now;
  }

  if (matchingDocument) {
    const hasChanges = Object.entries(documentData).some(([key, value]) =>
      value !== undefined && matchingDocument[key as keyof DocumentRecord] !== value
    );
    if (!hasChanges) return;
    await updateDocument<DocumentRecord>('documents', matchingDocument.id, documentData);
    if (existingDocuments) {
      existingDocuments.set(input.entityId, existing.map((document) =>
        document.id === matchingDocument.id ? { ...document, ...documentData } as DocumentRecord : document
      ));
    }
    if (notifyArchive && typeof window !== 'undefined') window.dispatchEvent(new Event('documents-archive-updated'));
    return;
  }

  const id = await createDocument<DocumentRecord>('documents', {
    ...documentData,
    id: `doc-${input.entityType}-${input.entityId}`,
    issueDate: input.issueDate || now.slice(0, 10),
    uploadedAt: now,
    uploadedById,
    createdAt: now,
  } as DocumentRecord);
  if (existingDocuments) {
    existingDocuments.set(input.entityId, [
      ...existing,
      {
        ...documentData,
        id,
        issueDate: input.issueDate || now.slice(0, 10),
        uploadedAt: now,
        uploadedById,
        createdAt: now,
      } as DocumentRecord,
    ]);
  }
  if (notifyArchive && typeof window !== 'undefined') window.dispatchEvent(new Event('documents-archive-updated'));
}

/** Backfills archive entries for existing payroll and advance records, with receipts when available. */
export async function syncAllPayrollAndAdvanceDocuments(uploadedById = 'sys'): Promise<void> {
  const [payrolls, advances] = await Promise.all([
    fetchCollection<DriverPayrollRecord>('driver_payrolls'),
    fetchCollection<DriverAdvanceRecord>('driver_advances'),
  ]);
  const existingDocuments = new Map<string, DocumentRecord[]>();
  for (const document of await fetchCollection<DocumentRecord>('documents')) {
    if (!document.entityId) continue;
    const linked = existingDocuments.get(document.entityId) || [];
    linked.push(document);
    existingDocuments.set(document.entityId, linked);
  }

  for (const payroll of payrolls) {
    await syncDocument({
      entityType: 'payroll',
      entityId: payroll.id,
      ownerId: payroll.driverId,
      title: `مسير راتب ومستحقات: ${payroll.driverName} - ${payroll.month}`,
      fileUrl: payroll.paymentReceiptUrl,
      category: 'financial',
      referenceNumber: payroll.payrollNumber,
      amount: payroll.netSalary,
      issueDate: payroll.paymentDate || payroll.createdAt?.slice(0, 10) || `${payroll.month}-01`,
      notes: `الحالة: ${payroll.status} • شهر الاستحقاق: ${payroll.month}${payroll.notes ? ` • ${payroll.notes}` : ''}`,
      archiveWithoutFile: true,
    }, uploadedById, existingDocuments, false);
  }

  for (const advance of advances) {
    await syncDocument({
      entityType: 'advance',
      entityId: advance.id,
      ownerId: advance.driverId,
      title: `سلفة مالية: ${advance.driverName} - ${advance.advanceNumber}`,
      fileUrl: advance.receiptDocUrl,
      category: 'financial',
      referenceNumber: advance.advanceNumber,
      amount: advance.amount,
      issueDate: advance.disbursedDate || advance.requestDate,
      notes: `المتبقي المسجل: ${Number(advance.remainingAmount || 0).toLocaleString()} ر.س • الحالة المسجلة: ${advance.status} • يُراجع السداد في سجل الاستقطاعات${advance.reason ? ` • السبب: ${advance.reason}` : ''}`,
      archiveWithoutFile: true,
    }, uploadedById, existingDocuments, false);
  }
  notifyArchiveUpdated();
}

export async function syncDriverDocuments(
  driverId: string,
  driverData: Partial<Driver>,
  uploadedById = 'sys'
) {
  try {
    const docItems: Array<{
      type: DocumentType;
      url?: string;
      title: string;
      expiry?: string;
    }> = [
      {
        type: 'iqama',
        url: driverData.iqamaDocUrl,
        title: `هوية السائق: ${driverData.fullName || 'كابتن'}`,
        expiry: driverData.iqamaExpiryDate,
      },
      {
        type: 'driver_license',
        url: driverData.licenseDocUrl,
        title: `رخصة قيادة: ${driverData.fullName || 'كابتن'}`,
        expiry: driverData.licenseExpiryDate,
      },
      {
        type: 'medical_check',
        url: driverData.medicalDocUrl,
        title: `فحص طبي: ${driverData.fullName || 'كابتن'}`,
        expiry: '',
      },
      {
        type: 'contract',
        url: driverData.contractDocUrl,
        title: `عقد عمل: ${driverData.fullName || 'كابتن'}`,
        expiry: '',
      },
      {
        type: 'personal_photo',
        url: driverData.photoUrl,
        title: `صورة شخصية: ${driverData.fullName || 'كابتن'}`,
        expiry: '',
      },
      {
        type: 'driver_card',
        url: driverData.driverCardDocUrl,
        title: `بطاقة سائق (الهيئة): ${driverData.fullName || 'كابتن'}`,
        expiry: '',
      },
      {
        type: 'operation_card',
        url: driverData.operationCardDocUrl,
        title: `بطاقة تشغيل: ${driverData.fullName || 'كابتن'}`,
        expiry: '',
      },
    ];

    const archiveDocuments = docItems
      .filter((item) => item.url)
      .map((item) => ({
        id: `doc_drv_${driverId}_${item.type}`,
        title: item.title,
        category: 'drivers',
        docType: item.type,
        documentType: item.type,
        ownerType: 'driver',
        ownerId: driverId,
        entityType: 'driver',
        entityId: driverId,
        referenceNumber: item.type === 'driver_license'
          ? driverData.licenseNumber || ''
          : driverData.iqamaNumber || '',
        fileUrl: item.url,
        expiryDate: item.expiry || '',
        status: 'active',
        uploadedById,
        department: 'العمليات الميدانية',
        notes: `أرشفة آلية للكابتن: ${driverData.fullName || ''}`,
      }));
    const customArchiveDocuments = (driverData.customDocs || [])
      .filter((doc) => doc.fileUrl)
      .map((doc) => ({
        id: `doc_drv_${driverId}_custom_${doc.id}`,
        title: doc.title || 'مستند إضافي',
        category: 'drivers',
        docType: 'other',
        documentType: 'other',
        ownerType: 'driver',
        ownerId: driverId,
        entityType: 'driver',
        entityId: driverId,
        referenceNumber: driverData.iqamaNumber || '',
        fileUrl: doc.fileUrl,
        expiryDate: '',
        status: 'active',
        uploadedById,
        department: 'العمليات الميدانية',
        notes: doc.notes || `مستند إضافي للكابتن: ${driverData.fullName || ''}`,
      }));
    await upsertArchiveDocuments([...archiveDocuments, ...customArchiveDocuments]);
    notifyArchiveUpdated();
  } catch (error) {
    console.error('[syncDriverDocuments] Failed to sync driver documents:', error);
    throw error;
  }
}

export async function syncVehicleDocuments(
  vehicleId: string,
  vehicleData: Partial<Vehicle>,
  uploadedById = 'sys'
) {
  try {
    const docItems: Array<{
      type: DocumentType;
      url?: string;
      title: string;
      expiry?: string;
    }> = [
      {
        type: 'istemara',
        url: vehicleData.istemaraDocUrl,
        title: `استمارة مركبة (${vehicleData.plateNumber})`,
        expiry: vehicleData.istemaraExpiryDate,
      },
      {
        type: 'insurance',
        url: vehicleData.insuranceDocUrl,
        title: `وثيقة تأمين (${vehicleData.plateNumber}) - ${vehicleData.insuranceCompany || 'شركة التأمين'}`,
        expiry: vehicleData.insuranceExpiryDate,
      },
      {
        type: 'vehicle_check',
        url: vehicleData.mvpiDocUrl,
        title: `فحص دوري (${vehicleData.plateNumber})`,
        expiry: '',
      },
      {
        type: 'operation_card',
        url: vehicleData.operationCardDocUrl,
        title: `كرت تشغيل (${vehicleData.plateNumber})`,
        expiry: '',
      },
      {
        type: 'vehicle_photo',
        url: vehicleData.photoUrl,
        title: `صورة مركبة (${vehicleData.plateNumber})`,
        expiry: '',
      },
    ];

    const archiveDocuments = docItems
      .filter((item) => item.url)
      .map((item) => ({
        id: `doc_veh_${vehicleId}_${item.type}`,
        title: item.title,
        category: 'vehicles',
        docType: item.type,
        documentType: item.type,
        ownerType: 'vehicle',
        ownerId: vehicleId,
        entityType: 'vehicle',
        entityId: vehicleId,
        referenceNumber: vehicleData.plateNumber || '',
        fileUrl: item.url,
        expiryDate: item.expiry || '',
        status: 'active',
        uploadedById,
        department: 'إدارة الحركة والأسطول',
        notes: `أرشفة آلية لمركبة لوحة: ${vehicleData.plateNumber || ''}`,
      }));
    await upsertArchiveDocuments(archiveDocuments);
    notifyArchiveUpdated();
  } catch (error) {
    console.error('[syncVehicleDocuments] Failed to sync vehicle documents:', error);
    throw error;
  }
}

export async function syncPlatformRevenueDocument(
  statement: {
    id: string;
    statementNumber: string;
    platformName: string;
    month: string;
    fileName: string;
    totalNetRevenue?: number;
    fileUrl?: string;
  },
  uploadedById = 'sys'
) {
  const existing = await fetchCollection<DocumentRecord>('documents', { platformRevenueId: statement.id });
  const title = `فاتورة إيرادات تشغيلية: ${statement.platformName} (${statement.month}) - #${statement.statementNumber}`;
  const now = new Date().toISOString();
  const extension = statement.fileName.split('.').pop()?.toLowerCase();
  const fileType = extension === 'pdf'
    ? 'application/pdf'
    : extension === 'xlsx'
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : extension === 'xls'
        ? 'application/vnd.ms-excel'
        : extension === 'csv'
          ? 'text/csv'
          : undefined;
  const documentData: Partial<DocumentRecord> = {
    title,
    docType: 'platform_revenue_statement',
    ownerType: 'financial',
    ownerId: statement.id,
    entityType: 'financial',
    entityId: statement.id,
    category: 'financial',
    platformRevenueId: statement.id,
    platformName: statement.platformName,
    amount: statement.totalNetRevenue || 0,
    fileUrl: statement.fileUrl || '',
    fileName: statement.fileName,
    fileType,
    uploadedAt: now,
    issueDate: now.slice(0, 10),
    uploadedById,
    department: 'الإدارة المالية',
    notes: `فاتورة إيرادات تشغيلية: ${statement.fileName} (${statement.statementNumber})`,
  };

  if (existing.length > 0) {
    await updateDocument<DocumentRecord>('documents', existing[0].id, documentData);
  } else {
    await createDocument<DocumentRecord>('documents', {
      ...documentData,
      id: `doc-platform-revenue-${statement.id}`,
      createdAt: now,
    } as DocumentRecord);
  }

  if (typeof window !== 'undefined') window.dispatchEvent(new Event('documents-archive-updated'));
}
