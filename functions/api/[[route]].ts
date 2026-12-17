import {
  authenticateRequest,
  hashPassword,
  verifyPassword,
  signSessionToken,
  AuthEnvironment
} from '../_shared/auth';
import { ensurePayrollAdvanceSchema, ensurePayrollGuardSchema, payrollLedgerRequiredColumns } from '../_shared/payrollAdvances';
import { ensureFuelAccounting } from '../_shared/fuelAccounting';
import {
  FreelancerAccountingError, collectFreelancerRent, createFreelancerEntitlement,
  ensureFreelancerAccountingSchema, payFreelancerEntitlement,
  transitionFreelancerEntitlement, updateFreelancerEntitlement,
} from '../_shared/freelancerAccounting';
import {
  freelancerPathAllowed, normalizedIdentityExpression, readFreelancerScoped,
  validFreelancerDriverCreate, validFreelancerDriverUpdate, validateFreelancerDocuments,
} from '../_shared/freelancerAccess';
import {
  canReadDriverPerformance, createDriverPerformanceRecords, deleteDriverPerformanceRecord, deleteDriverPerformanceReport,
  DriverPerformanceError, ensureDriverPerformanceSchema, ensureRecycleBinSchema, restoreDriverPerformanceTrash,
  saveDriverPerformanceConfig, saveDriverPerformanceReport, updateDriverPerformanceRecord,
} from '../_shared/driverPerformance';
import { ensureAccidentWorkflowSchema, postAccidentLiability, saveAccidentWorkflow } from '../_shared/accidentWorkflow';
import { normalizeIdentityNumber } from '../../src/utils/identityNumber';
import { rentalRentBalance, toHalalas } from '../../src/utils/freelancerAccounting';
import { renewIqamaExpiryDate } from '../../src/utils/iqamaRenewal';

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-FleetOps-User-Id',
};

function jsonResponse(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...corsHeaders,
      ...extraHeaders,
    },
  });
}

const TABLE_ALIASES: Record<string, string> = {
  users: 'users',
  drivers: 'drivers',
  driver_leaves: 'leaves',
  driver_advances: 'driver_advances',
  driver_payrolls: 'driver_payrolls',
  payroll_deduction_items: 'payroll_deduction_items',
  payroll_deduction_payments: 'payroll_deduction_payments',
  payroll_advance_allocations: 'payroll_advance_allocations',
  vehicles: 'vehicles',
  fuel: 'fuel_records',
  fuel_records: 'fuel_records',
  fuel_chips: 'fuel_chips',
  fuel_contracts: 'fuel_contracts',
  maintenance: 'maintenance_records',
  maintenance_records: 'maintenance_records',
  accidents: 'accidents',
  violations: 'violations',
  cash_settlements: 'cash_settlements',
  settlements: 'cash_settlements',
  expenses: 'expenses',
  freelancers: 'freelancers',
  payroll: 'payroll_records',
  payroll_records: 'payroll_records',
  leaves: 'leaves',
  attendance: 'attendance',
  vehicle_shifts: 'vehicle_shifts',
  shifts: 'vehicle_shifts',
  mileage_logs: 'mileage_logs',
  driver_performance_records: 'driver_performance_records',
  driver_performance_settings: 'driver_performance_settings',
  driver_performance_reports: 'driver_performance_reports',
  rider_performance_reports_3pl: 'rider_performance_reports_3pl',
  delivery_quality_reports_3pl: 'delivery_quality_reports_3pl',
  rider_distance_reports_3pl: 'rider_distance_reports_3pl',
  rented_accounts: 'rented_accounts',
  freelancer_rentals: 'freelancer_rentals',
  supervisor_account_packages: 'supervisor_account_packages',
  freelancer_payments: 'freelancer_payments',
  freelancer_entitlements: 'freelancer_entitlements',
  freelancer_entitlement_events: 'freelancer_entitlement_events',
  tasks: 'tasks',
  reports: 'reports',
  branches: 'branches',
  recycle_bin: 'recycle_bin',
  notifications: 'notifications',
  official_letters: 'official_letters',
  letters: 'official_letters',
  documents: 'documents',
  system_settings: 'system_settings',
  settings: 'settings',
  system_backups: 'system_backups',
  fuel_reconciliations: 'fuel_reconciliations',
  supervisor_packages: 'supervisor_account_packages',
  deleted_records: 'deleted_records',
  audit_logs: 'audit_logs',
  platform_contracts: 'platform_contracts',
  platforms: 'platform_contracts',
  contracts: 'platform_contracts',
  delivery_platforms: 'delivery_platforms',
  platform_revenues: 'platform_revenues',
  platform_invoices: 'platform_invoices',
  invoices: 'platform_invoices',
};

const stakeholderRestrictedTables = new Set(['users', 'recycle_bin', 'system_backups', 'audit_logs']);

function resolveTableName(rawTable: string): string | null {
  const clean = rawTable.toLowerCase().trim();
  return TABLE_ALIASES[clean] || null;
}

function getSubPath(request: Request): string {
  return new URL(request.url).pathname.replace(/^\/api\/?/, '').replace(/\/$/, '');
}

function apiErrorResponse(subPath: string, err: unknown): Response {
  if (err instanceof FreelancerAccountingError) return jsonResponse({ error: err.message }, err.status);
  if (err instanceof DriverPerformanceError) {
    return jsonResponse({ error: err.message, ...(err.conflicts ? { conflicts: err.conflicts } : {}) }, err.status);
  }
  const error = err instanceof Error ? err.message : String(err);
  if (error.includes('driver_performance_period_overlap')) {
    return jsonResponse({ error: 'توجد فترة متداخلة مع سجل آخر؛ حدّث البيانات وراجع السجلات القديمة' }, 409);
  }
  if (error.includes('UNIQUE constraint failed: freelancer_entitlements.rentalId, freelancer_entitlements.month')) {
    return jsonResponse({ error: 'يوجد مستحق غير ملغى لهذا العقد والشهر بالفعل' }, 409);
  }
  if (error.includes('UNIQUE constraint failed: freelancer_entitlements.paymentOperationId') ||
      error.includes('UNIQUE constraint failed: freelancer_payments.entitlementId') ||
      error.includes('NOT NULL constraint failed: freelancer_entitlement_events.action')) {
    return jsonResponse({ error: 'تغير المستحق أو تم تسجيل العملية مسبقاً؛ حدّث البيانات وراجعها' }, 409);
  }
  const financialConflicts = [
    'أقساط سلف قديمة تحتاج مراجعة يدوية قبل صرف مسير جديد لهذا السائق',
    'لا يمكن صرف أقساط سلف لشهر أقدم من مسير صُرف لاحقاً',
    'تغيرت أقساط السلف؛ أعد سحب الاستقطاعات قبل الصرف',
    'توجد استقطاعات بكسور أصغر من هللة؛ صحح المبلغ قبل الصرف',
    'لا يمكن اعتماد استقطاع بقيمة سالبة',
    'إجمالي الاستقطاعات لا يطابق تفاصيل المسير',
    'تفاصيل المخالفات لا تطابق استقطاع المسير؛ راجع بيانات المخالفات',
    'المبلغ غير صالح أو تغير رصيد الاستقطاع؛ أعد تحميل البيانات',
  ];
  const conflict = financialConflicts.find((message) => error.includes(message));
  if (conflict) return jsonResponse({ error: conflict }, 409);
  if (error.includes('تعذر تعديل الوقود: رصيد البطاقة يحتاج مراجعة قبل التصحيح')) {
    return jsonResponse({ error: 'تعذر تعديل الوقود: رصيد البطاقة يحتاج مراجعة قبل التصحيح' }, 409);
  }
  if (error.includes('بطاقة الوقود') && error.includes('غير موجودة')) {
    return jsonResponse({ error: 'بطاقة الوقود المرتبطة غير موجودة؛ راجع بيانات البطاقة' }, 409);
  }
  if (error.includes('بطاقة الوقود لا تتبع المندوب المحدد')) {
    return jsonResponse({ error: 'بطاقة الوقود لا تتبع المندوب المحدد أو ليست مفعلة' }, 409);
  }
  if (error.includes('تغير سجل الوقود أو تمت تسويته أو اعتماده') ||
      error.includes('تغيرت بطاقة الوقود أو لا تتبع المندوب') ||
      error.includes('يجب تسوية البطاقة الأصلية قبل تغييرها') ||
      error.includes('UNIQUE constraint failed: fuel_reconciliations.recordId')) {
    return jsonResponse({ error: 'تغير السجل أو البطاقة أو تمت التسوية مسبقاً؛ أعد تحميل البيانات' }, 409);
  }
  if (error.startsWith('تعذر حماية المسيرات:') || error.startsWith('تعذر تهيئة المسير:')) {
    return jsonResponse({ error }, 409);
  }
  console.error(`API Error on ${subPath}:`, err);
  return jsonResponse({ error: 'فشل تنفيذ العملية على الخادم', details: error }, 500);
}

const payrollRequiredColumns: Record<string, string[]> = {
  driver_advances: ['id', 'driverId', 'status', 'approvalStatus', 'amount', 'requestDate', 'approvedAt',
    'disbursedDate', 'remainingAmount', 'repaidAmount', 'monthlyInstallment'],
  driver_payrolls: ['id', 'driverId', 'month', 'status', 'advanceDeduction', 'cashShortageDeduction',
    'violationDeduction', 'fuelExcessDeduction', 'absenceDeduction', 'otherDeductions',
    'advanceAllocationsRecorded', 'grossEarnings', 'totalDeductions'],
  cash_settlements: ['id', 'driverId', 'date', 'status', 'difference'],
  violations: ['id', 'driverId', 'date', 'status', 'amount', 'approvalStatus'],
};

async function validatePayrollSourceColumns(db: D1Database, table: string): Promise<void> {
  const columns = await getTableColumns(db, table);
  if (!columns.size) throw new Error(`تعذر تهيئة المسير: جدول ${table} غير موجود؛ يلزم مراجعة قاعدة البيانات والنسخة الاحتياطية`);
  const missing = (payrollRequiredColumns[table] || []).filter((field) => !columns.has(field));
  if (missing.length) throw new Error(`تعذر تهيئة المسير: جدول ${table} تنقصه الأعمدة: ${missing.join(', ')}`);
}

async function ensureRuntimeTables(db: D1Database, table: string, payrollReadOnly = false): Promise<void> {
  if (table === 'accidents') {
    await ensureAccidentWorkflowSchema(db);
    return;
  }
  if (table === 'maintenance_records') {
    const columns = await getTableColumns(db, table);
    if (columns.size && !columns.has('accidentId')) {
      try { await db.prepare('ALTER TABLE maintenance_records ADD COLUMN "accidentId" TEXT').run(); }
      catch (error) {
        if (!(await getTableColumns(db, table)).has('accidentId')) throw error;
      }
    }
  }
  if (table === 'users') {
    await db.prepare(`CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      iqamaNumber TEXT,
      username TEXT,
      fullName TEXT,
      email TEXT,
      jobTitle TEXT,
      phone TEXT,
      role TEXT DEFAULT 'admin',
      branchId TEXT,
      status TEXT DEFAULT 'active',
      password TEXT,
      isTemporaryPassword INTEGER DEFAULT 1,
      avatarUrl TEXT,
      createdAt TEXT,
      updatedAt TEXT
    )`).run();
  }
  if (table === 'system_settings') {
    await db.prepare(`CREATE TABLE IF NOT EXISTS system_settings (
      id TEXT PRIMARY KEY,
      companyNameAr TEXT,
      companyNameEn TEXT,
      crNumber TEXT,
      taxNumber TEXT,
      city TEXT,
      headquarters TEXT,
      phone TEXT,
      email TEXT,
      logoUrl TEXT,
      darkLogo TEXT,
      stampBase64 TEXT,
      stampUrl TEXT,
      stampTextAr TEXT,
      stampTextEn TEXT,
      systemName TEXT,
      createdAt TEXT,
      updatedAt TEXT
    )`).run();
  }
  if (table === 'settings') {
    await db.prepare(`CREATE TABLE IF NOT EXISTS settings (
      id TEXT PRIMARY KEY,
      autoBackupEnabled INTEGER DEFAULT 0,
      frequency TEXT DEFAULT 'daily',
      scheduledTime TEXT DEFAULT '03:00',
      retentionDays INTEGER DEFAULT 30,
      includedCollections TEXT,
      notifyOnSuccess INTEGER DEFAULT 0,
      notifyOnFailure INTEGER DEFAULT 1,
      lastRunAt TEXT,
      lastRunStatus TEXT,
      isProduction INTEGER DEFAULT 0,
      demoWiped INTEGER DEFAULT 0,
      wipedAt TEXT,
      wipedBy TEXT,
      createdAt TEXT,
      updatedAt TEXT
    )`).run();
  }
  const coreTableDefinitions: Record<string, string> = {
    vehicles: `CREATE TABLE IF NOT EXISTS vehicles (
      id TEXT PRIMARY KEY, plateNumber TEXT, make TEXT, model TEXT, year INTEGER, color TEXT, vin TEXT,
      vehicleType TEXT, photoUrl TEXT, frontPhotoUrl TEXT, rearPhotoUrl TEXT, sidePhotoUrl TEXT,
      istemaraDocUrl TEXT, insuranceDocUrl TEXT, mvpiDocUrl TEXT, operationCardDocUrl TEXT,
      purchaseDate TEXT, operationStartDate TEXT, status TEXT DEFAULT 'active',
      currentDriverId TEXT, assignedDriverId TEXT, currentDriver TEXT, currentMileage REAL,
      lastFuelDate TEXT, nextOilChangeMileage REAL, shiftModeEnabled INTEGER,
      dayShiftStartTime TEXT, currentShiftId TEXT, dayDriverId TEXT, nightDriverId TEXT, branchId TEXT,
      insuranceCompany TEXT, insuranceExpiryDate TEXT, istemaraExpiryDate TEXT, currentOdometer REAL,
      fuelType TEXT, notes TEXT, createdAt TEXT, updatedAt TEXT
    )`,
    drivers: `CREATE TABLE IF NOT EXISTS drivers (
      id TEXT PRIMARY KEY, fullName TEXT, iqamaNumber TEXT, riderId TEXT, phone TEXT, nationality TEXT, gender TEXT, birthDate TEXT,
      iqamaExpiryDate TEXT, licenseNumber TEXT, licenseType TEXT, licenseExpiryDate TEXT, address TEXT,
      photoUrl TEXT, avatar TEXT, iqamaDocUrl TEXT, licenseDocUrl TEXT, medicalDocUrl TEXT,
      contractDocUrl TEXT, driverCardDocUrl TEXT, operationCardDocUrl TEXT, customDocs TEXT,
      platformId TEXT, branchId TEXT, supervisorId TEXT, assignedVehicleId TEXT, vehiclePlate TEXT,
      dutyStatus TEXT, status TEXT DEFAULT 'active', employmentType TEXT, primaryPlatform TEXT,
      autoGenerateFreelanceAccounts INTEGER, rentedAccountId TEXT, rentedAccountCode TEXT,
      supervisorPackageId TEXT, startDate TEXT, endDate TEXT, rating REAL, totalDeliveries INTEGER,
      basicSalary REAL, orderCommissionRate REAL, bankIban TEXT, bankName TEXT, notes TEXT, createdAt TEXT, updatedAt TEXT
    )`,
    tasks: 'CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, title TEXT, status TEXT DEFAULT \'pending\', createdAt TEXT, updatedAt TEXT)',
    maintenance_records: 'CREATE TABLE IF NOT EXISTS maintenance_records (id TEXT PRIMARY KEY, vehicleId TEXT, status TEXT DEFAULT \'pending\', createdAt TEXT, updatedAt TEXT)',
    attendance: 'CREATE TABLE IF NOT EXISTS attendance (id TEXT PRIMARY KEY, driverId TEXT, date TEXT, status TEXT, createdAt TEXT, updatedAt TEXT)',
    leaves: `CREATE TABLE IF NOT EXISTS leaves (
      id TEXT PRIMARY KEY, driverId TEXT, driverName TEXT, driverIqama TEXT, driverPhone TEXT,
      leaveType TEXT, startDate TEXT, endDate TEXT, totalDays REAL, status TEXT DEFAULT 'pending',
      reason TEXT, approvedBy TEXT, approvedByName TEXT, approvedAt TEXT, notes TEXT,
      attachmentUrl TEXT, isAutoDistributed INTEGER DEFAULT 0, autoDistributionBatchId TEXT,
      createdAt TEXT, updatedAt TEXT
    )`,
    fuel_contracts: `CREATE TABLE IF NOT EXISTS fuel_contracts (
      id TEXT PRIMARY KEY, platform TEXT, platformNameCustom TEXT, accountNumber TEXT, contractNumber TEXT,
      defaultDailyQuotaPerDriver REAL DEFAULT 0, workDaysPerMonth INTEGER DEFAULT 30,
      defaultFuelType TEXT, notes TEXT, createdAt TEXT, updatedAt TEXT
    )`,
    fuel_reconciliations: `CREATE TABLE IF NOT EXISTS fuel_reconciliations (
      id TEXT PRIMARY KEY, recordId TEXT NOT NULL UNIQUE, chipId TEXT,
      expectedRecordRevision INTEGER NOT NULL, expectedChipVersion INTEGER,
      monthSpent REAL, daySpent REAL, balance REAL, remainingBalance REAL,
      oldMonthSpent REAL, oldDaySpent REAL, oldBalance REAL, oldRemainingBalance REAL,
      oldMonthPeriod TEXT, oldDayPeriod TEXT, oldRecordChipId TEXT,
      oldRecordChipNumber TEXT, oldRecordChipSystem TEXT,
      reconciledById TEXT NOT NULL, reconciledByName TEXT NOT NULL, reconciledAt TEXT NOT NULL
    )`,
    audit_logs: `CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY, userId TEXT, userName TEXT, userRole TEXT, action TEXT,
      entityType TEXT, recordId TEXT, details TEXT, timestamp TEXT, createdAt TEXT, updatedAt TEXT
    )`,
    documents: `CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY, title TEXT, docType TEXT, documentType TEXT, ownerType TEXT, ownerId TEXT,
      entityId TEXT, entityType TEXT, category TEXT, referenceNumber TEXT, fileUrl TEXT, fileName TEXT,
      fileType TEXT, uploadedAt TEXT, uploadedById TEXT, department TEXT, platformRevenueId TEXT,
      platformName TEXT, amount REAL, issueDate TEXT, expiryDate TEXT, status TEXT, metadata TEXT,
      notes TEXT, createdAt TEXT, updatedAt TEXT
    )`,
    rider_performance_reports_3pl: `CREATE TABLE IF NOT EXISTS rider_performance_reports_3pl (
      id TEXT PRIMARY KEY, driverId TEXT, riderId TEXT, driverName TEXT, cityName TEXT, contractName TEXT,
      vehicleName TEXT, batchNumber TEXT, tgaStatus TEXT, errorCodes TEXT, periodType TEXT,
      periodStart TEXT, periodEnd TEXT, shiftsCount REAL, workingDays REAL, plannedWorkingHours REAL,
      actualWorkingHours REAL, avgWorkingHoursPerDay REAL, attendanceRate REAL, breakHours REAL,
      lostHours REAL, acceptanceRate REAL, contactRate REAL, noShows REAL, noShowRate REAL,
      notifiedDeliveries REAL, completedDeliveries REAL, acceptedDeliveries REAL, stackedDeliveries REAL,
      declinedDeliveries REAL, cancelledDeliveries REAL, deductionDeliveries REAL,
      notAcceptedDeliveries REAL, manualUndispatched REAL, chatResponseRate REAL,
      importId TEXT, matchStatus TEXT, createdById TEXT, createdAt TEXT, updatedAt TEXT
    )`,
    delivery_quality_reports_3pl: `CREATE TABLE IF NOT EXISTS delivery_quality_reports_3pl (
      id TEXT PRIMARY KEY, driverId TEXT, riderId TEXT, driverName TEXT, periodType TEXT,
      periodStart TEXT, periodEnd TEXT, monthLabel TEXT, cityName TEXT, contractName TEXT, vehicleType TEXT,
      totalVerificationRequests REAL, successfulVerificationRequests REAL, verificationSuccessRate REAL,
      grossOrders REAL, completedOrders REAL, completedOrdersInTime REAL, failedOrdersByRider REAL,
      onTimeDeliveryScore REAL, failRateScore REAL, finalDeliveryQualityScore REAL, segment TEXT,
      importId TEXT, matchStatus TEXT, createdById TEXT, createdAt TEXT, updatedAt TEXT
    )`,
    rider_distance_reports_3pl: `CREATE TABLE IF NOT EXISTS rider_distance_reports_3pl (
      id TEXT PRIMARY KEY, driverId TEXT, riderId TEXT, driverName TEXT, recordDate TEXT,
      periodType TEXT, periodStart TEXT, periodEnd TEXT, cityName TEXT, contractName TEXT, totalKm REAL, payableKm REAL,
      avgKm REAL, completedDeliveries REAL, importId TEXT, matchStatus TEXT, createdById TEXT,
      createdAt TEXT, updatedAt TEXT
    )`,
  };
  if (coreTableDefinitions[table] && !(await getTableColumns(db, table)).size) {
    await db.prepare(coreTableDefinitions[table]).run();
  }
  if (table === 'rider_performance_reports_3pl') {
    const columns = await getTableColumns(db, table);
    if (columns.size) {
      const required: Record<string, string> = {
        driverId: 'TEXT', riderId: 'TEXT', driverName: 'TEXT', cityName: 'TEXT', contractName: 'TEXT',
        vehicleName: 'TEXT', batchNumber: 'TEXT', tgaStatus: 'TEXT', errorCodes: 'TEXT',
        periodType: 'TEXT', periodStart: 'TEXT', periodEnd: 'TEXT', importId: 'TEXT', matchStatus: 'TEXT', createdById: 'TEXT',
        createdAt: 'TEXT', updatedAt: 'TEXT',
      };
      for (const [column, type] of Object.entries(required)) {
        if (!columns.has(column)) await db.prepare(`ALTER TABLE rider_performance_reports_3pl ADD COLUMN "${column}" ${type}`).run();
      }
    }
    await db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS uq_rider_performance_period_contract ON rider_performance_reports_3pl(riderId, periodStart, periodEnd, contractName)').run();
    await db.prepare('CREATE INDEX IF NOT EXISTS idx_rider_performance_driver_period ON rider_performance_reports_3pl(driverId, periodStart, periodEnd)').run();
    await db.prepare('CREATE INDEX IF NOT EXISTS idx_rider_performance_rider_period ON rider_performance_reports_3pl(riderId, periodStart, periodEnd)').run();
  }
  if (table === 'delivery_quality_reports_3pl') {
    const columns = await getTableColumns(db, table);
    if (columns.size) {
      const required: Record<string, string> = {
        driverId: 'TEXT', riderId: 'TEXT', driverName: 'TEXT', periodType: 'TEXT', periodStart: 'TEXT',
        periodEnd: 'TEXT', monthLabel: 'TEXT', cityName: 'TEXT', contractName: 'TEXT', vehicleType: 'TEXT',
        totalVerificationRequests: 'REAL', successfulVerificationRequests: 'REAL',
        verificationSuccessRate: 'REAL', grossOrders: 'REAL', completedOrders: 'REAL',
        completedOrdersInTime: 'REAL', failedOrdersByRider: 'REAL', onTimeDeliveryScore: 'REAL',
        failRateScore: 'REAL', finalDeliveryQualityScore: 'REAL', segment: 'TEXT',
        importId: 'TEXT', matchStatus: 'TEXT', createdById: 'TEXT', createdAt: 'TEXT', updatedAt: 'TEXT',
      };
      for (const [column, type] of Object.entries(required)) {
        if (!columns.has(column)) await db.prepare(`ALTER TABLE delivery_quality_reports_3pl ADD COLUMN "${column}" ${type}`).run();
      }
    }
    await db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS uq_delivery_quality_period_contract ON delivery_quality_reports_3pl(riderId, periodStart, periodEnd, contractName)').run();
    await db.prepare('CREATE INDEX IF NOT EXISTS idx_delivery_quality_driver_period ON delivery_quality_reports_3pl(driverId, periodStart, periodEnd)').run();
    await db.prepare('CREATE INDEX IF NOT EXISTS idx_delivery_quality_rider_period ON delivery_quality_reports_3pl(riderId, periodStart, periodEnd)').run();
  }
  if (table === 'rider_distance_reports_3pl') {
    const columns = await getTableColumns(db, table);
    if (columns.size) {
      const required: Record<string, string> = {
        driverId: 'TEXT', riderId: 'TEXT', driverName: 'TEXT', recordDate: 'TEXT',
        periodType: 'TEXT', periodStart: 'TEXT', periodEnd: 'TEXT', cityName: 'TEXT',
        contractName: 'TEXT', totalKm: 'REAL', payableKm: 'REAL', avgKm: 'REAL',
        completedDeliveries: 'REAL', importId: 'TEXT', matchStatus: 'TEXT', createdById: 'TEXT',
        createdAt: 'TEXT', updatedAt: 'TEXT',
      };
      for (const [column, type] of Object.entries(required)) {
        if (!columns.has(column)) await db.prepare(`ALTER TABLE rider_distance_reports_3pl ADD COLUMN "${column}" ${type}`).run();
      }
    }
    await db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS uq_rider_distance_date_contract ON rider_distance_reports_3pl(riderId, recordDate, contractName)').run();
    await db.prepare('CREATE INDEX IF NOT EXISTS idx_rider_distance_driver_period ON rider_distance_reports_3pl(driverId, periodStart, periodEnd)').run();
    await db.prepare('CREATE INDEX IF NOT EXISTS idx_rider_distance_rider_period ON rider_distance_reports_3pl(riderId, periodStart, periodEnd)').run();
    await db.prepare('CREATE INDEX IF NOT EXISTS idx_rider_distance_rider_date ON rider_distance_reports_3pl(riderId, recordDate)').run();
  }
  if (table === 'recycle_bin') await ensureRecycleBinSchema(db);
  if (table === 'fuel_records') {
    const columns = await getTableColumns(db, table);
    if (!columns.size) return;
    const required: Record<string, string> = {
      approvalStatus: 'TEXT',
      approvedById: 'TEXT',
      approvedByName: 'TEXT',
      approvedByRole: 'TEXT',
      approvedAt: 'TEXT',
      periodStart: 'TEXT',
      periodEnd: 'TEXT',
      periodType: 'TEXT',
      providerName: "TEXT DEFAULT 'الدريس'",
      customerAccount: 'TEXT',
      serviceType: 'TEXT',
      referenceName: 'TEXT',
      amountBeforeVat: 'REAL',
      vatAmount: 'REAL',
      totalWithVat: 'REAL',
      importBatchId: 'TEXT',
      importFileName: 'TEXT',
      historicalCardId: 'TEXT',
      historicalRecorded: 'INTEGER NOT NULL DEFAULT 0',
      fuelRevision: 'INTEGER NOT NULL DEFAULT 0',
      fuelAccountingVersion: 'INTEGER NOT NULL DEFAULT 0',
      driverName: 'TEXT',
      vehiclePlate: 'TEXT',
      shiftType: 'TEXT',
      shiftId: 'TEXT',
      chipId: 'TEXT',
      chipSystem: 'TEXT',
      chipNumber: 'TEXT',
      transactionNumber: 'TEXT',
      invoiceNumber: 'TEXT',
      gasStation: 'TEXT',
      stationCity: 'TEXT',
      fuelType: 'TEXT',
      liters: 'REAL',
      pricePerLiter: 'REAL',
      totalAmount: 'REAL',
      dailyQuotaAllowed: 'REAL',
      quotaStatus: 'TEXT',
      odometer: 'REAL',
      receiptUrl: 'TEXT',
      isAbnormal: 'INTEGER',
      notes: 'TEXT',
      createdById: 'TEXT',
      createdByName: 'TEXT',
      createdByRole: 'TEXT',
      fraudVerificationCode: 'TEXT',
      createdAt: 'TEXT',
      updatedAt: 'TEXT',
    };
    for (const [column, type] of Object.entries(required)) {
      if (!columns.has(column)) {
        try {
          await db.prepare(`ALTER TABLE fuel_records ADD COLUMN "${column}" ${type}`).run();
        } catch (error) {
          if (!(await getTableColumns(db, table)).has(column)) throw error;
        }
      }
    }
    const actual = await getTableColumns(db, table);
    if (Object.keys(required).some((column) => !actual.has(column))) {
      throw new Error('تعذر تهيئة حقول اعتماد سجل الوقود');
    }
    await db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS uq_aldrees_fuel_report_row
      ON fuel_records(vehiclePlate, periodStart, periodEnd, fuelType, serviceType)
      WHERE providerName = 'الدريس' AND importBatchId IS NOT NULL AND vehiclePlate IS NOT NULL
        AND periodStart IS NOT NULL AND periodEnd IS NOT NULL`).run();
    await db.prepare('CREATE INDEX IF NOT EXISTS idx_fuel_records_import_batch ON fuel_records(importBatchId)').run();
    return;
  }
  if (table === 'users') {
    const columns = await getTableColumns(db, 'users');
    if (columns.size > 0 && !columns.has('isTemporaryPassword')) {
      await db.prepare('ALTER TABLE users ADD COLUMN "isTemporaryPassword" INTEGER DEFAULT 0').run();
    }
    return;
  }
  if (table === 'drivers') {
    const columns = await getTableColumns(db, 'drivers');
    const requiredDriverColumns: Record<string, string> = {
      gender: 'TEXT',
      birthDate: 'TEXT',
      nationality: 'TEXT',
      riderId: 'TEXT',
      iqamaDocUrl: 'TEXT',
      licenseDocUrl: 'TEXT',
      medicalDocUrl: 'TEXT',
      contractDocUrl: 'TEXT',
      driverCardDocUrl: 'TEXT',
      operationCardDocUrl: 'TEXT',
      customDocs: 'TEXT',
      basicSalary: 'REAL',
      orderCommissionRate: 'REAL',
      bankIban: 'TEXT',
      bankName: 'TEXT',
      employmentType: 'TEXT',
    };
    for (const [column, type] of Object.entries(requiredDriverColumns)) {
      if (columns.size > 0 && !columns.has(column)) {
        try {
          await db.prepare(`ALTER TABLE drivers ADD COLUMN "${column}" ${type}`).run();
        } catch (error) {
          if (column === 'employmentType') {
            if (!(await getTableColumns(db, 'drivers')).has('employmentType')) throw error;
          }
          // Optional legacy metadata must not prevent the rest of the driver schema
          // or core profile fields from initializing.
          void error;
        }
      }
    }
    return;
  }
  if (table === 'leaves') {
    const columns = await getTableColumns(db, 'leaves');
    const required: Record<string, string> = {
      totalDays: 'REAL',
      attachmentUrl: 'TEXT',
      isAutoDistributed: 'INTEGER DEFAULT 0',
      autoDistributionBatchId: 'TEXT',
    };
    for (const [column, type] of Object.entries(required)) {
      if (columns.size > 0 && !columns.has(column)) {
        try {
          await db.prepare(`ALTER TABLE leaves ADD COLUMN "${column}" ${type}`).run();
        } catch (error) {
          if (!(await getTableColumns(db, 'leaves')).has(column)) throw error;
        }
      }
    }
    return;
  }
  if (table === 'fuel_chips') {
    const columns = await getTableColumns(db, 'fuel_chips');
    if (columns.size > 0) {
      const chipFields: Record<string, string> = {
        cycleMonth: 'TEXT',
        cycleStartDate: 'TEXT',
        cycleEndDate: 'TEXT',
        monthlyBudget: 'REAL',
        rolloverAllowed: 'INTEGER DEFAULT 0',
        rolloverAmount: 'REAL DEFAULT 0',
        monthlyResetMode: "TEXT DEFAULT 'auto_reset'",
        emergencyAllowance: 'REAL DEFAULT 0',
        allowedDays: "TEXT DEFAULT 'all_days'",
        monthlyNotes: 'TEXT',
      };
      for (const [col, colType] of Object.entries(chipFields)) {
        if (!columns.has(col)) {
          try {
            await db.prepare(`ALTER TABLE fuel_chips ADD COLUMN "${col}" ${colType}`).run();
          } catch (error) {
            if (!(await getTableColumns(db, 'fuel_chips')).has(col)) throw error;
          }
        }
      }
    }
    return;
  }
  if (table === 'vehicles') {
    const columns = await getTableColumns(db, 'vehicles');
    if (columns.size > 0 && !columns.has('dayShiftStartTime')) {
      try {
        await db.prepare('ALTER TABLE vehicles ADD COLUMN "dayShiftStartTime" TEXT').run();
      } catch (error) {
        if (!(await getTableColumns(db, 'vehicles')).has('dayShiftStartTime')) throw error;
      }
    }
    return;
  }
  if (table === 'violations') {
    const columns = await getTableColumns(db, 'violations');
    if (columns.size === 0) return;
    const required: Record<string, string> = {
      approvalStatus: "TEXT DEFAULT 'approved'",
      approvedById: 'TEXT',
      approvedByName: 'TEXT',
      approvedByRole: 'TEXT',
      approvedAt: 'TEXT',
    };
    for (const [column, type] of Object.entries(required)) {
      if (!columns.has(column)) {
        try {
          await db.prepare(`ALTER TABLE violations ADD COLUMN "${column}" ${type}`).run();
        } catch (error) {
          if (!(await getTableColumns(db, 'violations')).has(column)) throw error;
        }
      }
    }
    return;
  }
  if (table === 'driver_payrolls') {
    const columns = await getTableColumns(db, 'driver_payrolls');
    if (columns.size > 0 && !columns.has('violationDeduction')) {
      try {
        await db.prepare('ALTER TABLE driver_payrolls ADD COLUMN "violationDeduction" REAL DEFAULT 0').run();
      } catch (error) {
        if (!(await getTableColumns(db, 'driver_payrolls')).has('violationDeduction')) throw error;
      }
    }
    if (columns.size > 0 && !columns.has('advanceAllocationsRecorded')) {
      try {
        await db.prepare('ALTER TABLE driver_payrolls ADD COLUMN "advanceAllocationsRecorded" INTEGER DEFAULT 0').run();
      } catch (error) {
        if (!(await getTableColumns(db, 'driver_payrolls')).has('advanceAllocationsRecorded')) throw error;
      }
    }
    if (columns.size > 0) {
      for (const column of ['fuelExcessDeduction', 'absenceDeduction', 'otherDeductions']) {
        if (!columns.has(column)) {
          try {
            await db.prepare(`ALTER TABLE driver_payrolls ADD COLUMN "${column}" REAL DEFAULT 0`).run();
          } catch (error) {
            if (!(await getTableColumns(db, 'driver_payrolls')).has(column)) throw error;
          }
        }
        if (columns.size > 0 && payrollReadOnly) return;
      }
    }
    if (columns.size > 0) {
      await ensureRuntimeTables(db, 'driver_advances');
      await ensureRuntimeTables(db, 'violations');
      for (const source of Object.keys(payrollRequiredColumns)) await validatePayrollSourceColumns(db, source);
      await ensurePayrollAdvanceSchema(db, await getTableColumns(db, 'driver_payrolls'));
    }
    return;
  }
  if (table === 'driver_advances') {
    const columns = await getTableColumns(db, 'driver_advances');
    if (columns.size === 0) return;
    const requiredColumns: Record<string, string> = {
      approvalStatus: "TEXT DEFAULT 'approved'",
      submittedById: 'TEXT',
      submittedByName: 'TEXT',
      submittedAt: 'TEXT',
      approvedById: 'TEXT',
      approvedByName: 'TEXT',
      approvedByRole: 'TEXT',
      approvedAt: 'TEXT',
      approvalNotes: 'TEXT',
      rejectedById: 'TEXT',
      rejectedByName: 'TEXT',
      rejectedAt: 'TEXT',
      rejectionReason: 'TEXT',
      disbursedDate: 'TEXT',
    };
    for (const [column, type] of Object.entries(requiredColumns)) {
      if (!columns.has(column)) {
        try {
          await db.prepare(`ALTER TABLE driver_advances ADD COLUMN "${column}" ${type}`).run();
        } catch (error) {
          if (!(await getTableColumns(db, 'driver_advances')).has(column)) throw error;
        }
      }
    }
    return;
  }
  if (table === 'notifications') {
    await db.prepare(`CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      recipientId TEXT,
      targetRole TEXT,
      title TEXT,
      message TEXT,
      type TEXT,
      priority TEXT DEFAULT 'normal',
      isRead INTEGER DEFAULT 0,
      link TEXT,
      createdAt TEXT,
      updatedAt TEXT
    )`).run();
    const existing = await getTableColumns(db, 'notifications');
    const required: Record<string, string> = {
      recipientId: 'TEXT',
      targetRole: 'TEXT',
      title: 'TEXT',
      message: 'TEXT',
      type: 'TEXT',
      priority: "TEXT DEFAULT 'normal'",
      isRead: 'INTEGER DEFAULT 0',
      link: 'TEXT',
      createdAt: 'TEXT',
      updatedAt: 'TEXT',
    };
    for (const [column, type] of Object.entries(required)) {
      if (!existing.has(column)) {
        await db.prepare(`ALTER TABLE notifications ADD COLUMN "${column}" ${type}`).run();
      }
    }
    return;
  }
  if (table === 'documents') {
    const documentColumns = await getTableColumns(db, 'documents');
    if (documentColumns.size === 0) return;
    const requiredColumns: Record<string, string> = {
      docType: 'TEXT',
      documentType: 'TEXT',
      ownerType: 'TEXT',
      ownerId: 'TEXT',
      entityId: 'TEXT',
      entityType: 'TEXT',
      category: 'TEXT',
      referenceNumber: 'TEXT',
      fileUrl: 'TEXT',
      fileName: 'TEXT',
      fileType: 'TEXT',
      uploadedAt: 'TEXT',
      uploadedById: 'TEXT',
      department: 'TEXT',
      amount: 'REAL',
      issueDate: 'TEXT',
      expiryDate: 'TEXT',
      status: 'TEXT',
      metadata: 'TEXT',
      notes: 'TEXT',
      createdAt: 'TEXT',
      updatedAt: 'TEXT',
    };
    for (const [column, type] of Object.entries(requiredColumns)) {
      if (!documentColumns.has(column)) {
        await db.prepare(`ALTER TABLE documents ADD COLUMN "${column}" ${type}`).run();
      }
    }
    return;
  }
  if (table === 'delivery_platforms') {
    await db.prepare(`CREATE TABLE IF NOT EXISTS delivery_platforms (
      id TEXT PRIMARY KEY,
      name TEXT,
      status TEXT DEFAULT 'active',
      createdAt TEXT,
      updatedAt TEXT
    )`).run();
    return;
  }
  if (table !== 'platform_contracts') return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS platform_contracts (
    id TEXT PRIMARY KEY,
    platformId TEXT,
    platformName TEXT,
    contractNumber TEXT,
    name TEXT,
    contactPerson TEXT,
    contactPhone TEXT,
    contactEmail TEXT,
    contractType TEXT,
    startDate TEXT,
    endDate TEXT,
    status TEXT DEFAULT 'active',
    activeDriversCount INTEGER DEFAULT 0,
    activeVehiclesCount INTEGER DEFAULT 0,
    commissionRate REAL DEFAULT 0,
    targetOrders INTEGER DEFAULT 0,
    terms TEXT,
    contractFileUrl TEXT,
    notes TEXT,
    createdAt TEXT,
    updatedAt TEXT
  )`).run();
  const existing = await getTableColumns(db, 'platform_contracts');
  const required: Record<string, string> = {
    platformId: 'TEXT', platformName: 'TEXT', contractNumber: 'TEXT', name: 'TEXT',
    contactPerson: 'TEXT', contactPhone: 'TEXT', contactEmail: 'TEXT', contractType: 'TEXT',
    startDate: 'TEXT', endDate: 'TEXT', status: "TEXT DEFAULT 'active'",
    activeDriversCount: 'INTEGER DEFAULT 0', activeVehiclesCount: 'INTEGER DEFAULT 0',
    commissionRate: 'REAL DEFAULT 0', targetOrders: 'INTEGER DEFAULT 0', terms: 'TEXT',
    contractFileUrl: 'TEXT', notes: 'TEXT', createdAt: 'TEXT', updatedAt: 'TEXT',
  };
  for (const [column, type] of Object.entries(required)) {
    if (!existing.has(column)) {
      try {
        await db.prepare(`ALTER TABLE platform_contracts ADD COLUMN "${column}" ${type}`).run();
      } catch (error) {
        if (!(await getTableColumns(db, 'platform_contracts')).has(column)) throw error;
      }
    }
  }
}

async function ensureOfficialLettersTable(db: D1Database): Promise<void> {
  await db.prepare(`CREATE TABLE IF NOT EXISTS official_letters (
    id TEXT PRIMARY KEY,
    letterNumber TEXT,
    referenceNumber TEXT,
    title TEXT,
    subject TEXT,
    recipient TEXT,
    recipientTitle TEXT,
    content TEXT,
    contentHtml TEXT,
    date TEXT,
    issueDate TEXT,
    status TEXT DEFAULT 'draft',
    templateId TEXT,
    letterMode TEXT,
    language TEXT DEFAULT 'ar',
    category TEXT,
    driverId TEXT,
    driverName TEXT,
    platformId TEXT,
    platformName TEXT,
    hasStamp INTEGER,
    hasSignature INTEGER,
    signerName TEXT,
    signerTitle TEXT,
    senderName TEXT,
    senderRole TEXT,
    attachments TEXT,
    metadata TEXT,
    createdAt TEXT,
    updatedAt TEXT
  )`).run();

  const requiredColumns: Record<string, string> = {
    letterNumber: 'TEXT',
    referenceNumber: 'TEXT',
    title: 'TEXT',
    subject: 'TEXT',
    recipient: 'TEXT',
    recipientTitle: 'TEXT',
    content: 'TEXT',
    contentHtml: 'TEXT',
    date: 'TEXT',
    issueDate: 'TEXT',
    status: "TEXT DEFAULT 'draft'",
    templateId: 'TEXT',
    letterMode: 'TEXT',
    language: "TEXT DEFAULT 'ar'",
    category: 'TEXT',
    driverId: 'TEXT',
    driverName: 'TEXT',
    platformId: 'TEXT',
    platformName: 'TEXT',
    hasStamp: 'INTEGER',
    hasSignature: 'INTEGER',
    signerName: 'TEXT',
    signerTitle: 'TEXT',
    senderName: 'TEXT',
    senderRole: 'TEXT',
    attachments: 'TEXT',
    metadata: 'TEXT',
    createdAt: 'TEXT',
    updatedAt: 'TEXT',
  };
  const existingColumns = await getTableColumns(db, 'official_letters');
  if (!existingColumns.has('id')) throw new Error('جدول official_letters لا يحتوي على عمود id');
  for (const [column, type] of Object.entries(requiredColumns)) {
    if (!existingColumns.has(column)) {
      await db.prepare(`ALTER TABLE official_letters ADD COLUMN "${column}" ${type}`).run();
    }
  }

  // أعمدة مزامنة الخطابات مع جدول الأرشيف
  const documentColumns = await getTableColumns(db, 'documents');
  if (documentColumns.size > 0) {
    const archiveColumns: Record<string, string> = {
      documentType: 'TEXT',
      referenceNumber: 'TEXT',
      entityId: 'TEXT',
      entityType: 'TEXT',
      category: 'TEXT',
      status: 'TEXT',
      metadata: 'TEXT',
      notes: 'TEXT',
      issueDate: 'TEXT',
    };
    for (const [column, type] of Object.entries(archiveColumns)) {
      if (!documentColumns.has(column)) {
        await db.prepare(`ALTER TABLE documents ADD COLUMN "${column}" ${type}`).run();
      }
    }
  }
}

async function getTableColumns(db: D1Database, table: string): Promise<Set<string>> {
  const result = await db.prepare(`PRAGMA table_info("${table}")`).all<{ name: string }>();
  return new Set((result.results || []).map((column) => column.name));
}

async function ensurePayloadColumns(db: D1Database, table: string, payload: Record<string, unknown> | Record<string, unknown>[]): Promise<void> {
  const records = Array.isArray(payload) ? payload : [payload];
  const columns = await getTableColumns(db, table);
  if (columns.size === 0) throw new Error(`جدول ${table} غير موجود أو بلا أعمدة`);

  for (const record of records) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) continue;
    for (const [column, value] of Object.entries(record)) {
      if (
        !/^[A-Za-z_][A-Za-z0-9_]*$/.test(column) ||
        ['id', 'createdAt', 'updatedAt'].includes(column) ||
        columns.has(column) ||
        value === undefined
      ) continue;
      let type = 'TEXT';
      if (typeof value === 'boolean') type = 'INTEGER';
      else if (typeof value === 'number' && Number.isFinite(value)) {
        type = Number.isInteger(value) ? 'INTEGER' : 'REAL';
      }
      await db.prepare(`ALTER TABLE "${table}" ADD COLUMN "${column}" ${type}`).run();
      columns.add(column);
    }
  }
}

function getReadColumnExpression(table: string, column: string): string {
  const isLegacyImage =
    (table === 'drivers' && (column === 'photoUrl' || column === 'avatar')) ||
    (table === 'documents' && column === 'fileUrl');
  if (!isLegacyImage) return `"${column}"`;
  return `CASE WHEN lower(substr("${column}", 1, 11)) = 'data:image/' THEN '' ELSE "${column}" END AS "${column}"`;
}

async function getReadColumnList(db: D1Database, table: string): Promise<string> {
  const columns = await getTableColumns(db, table);
  if (columns.size === 0) throw new Error(`جدول ${table} غير موجود أو بلا أعمدة`);
  const recordColumns = table === 'fuel_chips' && columns.has('fuelSpendMonth')
    ? await getTableColumns(db, 'fuel_records') : new Set<string>();
  const canReadFuelPeriods = recordColumns.has('chipId') && recordColumns.has('date') && recordColumns.has('totalCost');
  const periodTotal = (length: number, format: string) => `COALESCE((SELECT SUM(totalCost) FROM fuel_records
    WHERE chipId = fuel_chips.id AND substr(date, 1, ${length}) = strftime('${format}', 'now')), 0)`;
  const expressions = [...columns].map((column) => {
    if (table === 'fuel_chips' && canReadFuelPeriods) {
      if (column === 'currentMonthSpent') return `CASE WHEN fuelSpendMonth IS NOT NULL AND fuelSpendMonth <> strftime('%Y-%m', 'now') THEN ${periodTotal(7, '%Y-%m')} ELSE currentMonthSpent END AS currentMonthSpent`;
      if (column === 'currentDaySpent' && columns.has('fuelSpendDay')) return `CASE WHEN fuelSpendDay IS NOT NULL AND fuelSpendDay <> strftime('%Y-%m-%d', 'now') THEN ${periodTotal(10, '%Y-%m-%d')} ELSE currentDaySpent END AS currentDaySpent`;
      if (column === 'status' && columns.has('monthlyQuota')) return `CASE WHEN fuelSpendMonth IS NOT NULL AND fuelSpendMonth <> strftime('%Y-%m', 'now')
        AND status IN ('active', 'limit_reached') AND COALESCE(monthlyQuota, 0) > 0
        THEN CASE WHEN ${periodTotal(7, '%Y-%m')} >= monthlyQuota THEN 'limit_reached' ELSE 'active' END ELSE status END AS status`;
    }
    return getReadColumnExpression(table, column);
  });
  if (table === 'drivers') {
    const photoColumns = ['photoUrl', 'avatar'].filter((column) => columns.has(column));
    if (photoColumns.length > 0) {
      expressions.push(
        `CASE WHEN ${photoColumns.map((column) => `lower(substr("${column}", 1, 11)) = 'data:image/'`).join(' OR ')} THEN 1 ELSE 0 END AS "legacyPhotoOmitted"`
      );
    }
  }
  return expressions.join(', ');
}

async function migrateOneLegacyDriverPhoto(db: D1Database, bucket?: R2Bucket): Promise<void> {
  if (!bucket) return;

  const driverColumns = await getTableColumns(db, 'drivers');
  const photoColumns = ['photoUrl', 'avatar'].filter((column) => driverColumns.has(column));
  if (photoColumns.length === 0) return;
  const photoConditions = photoColumns.map((column) =>
    `("${column}" LIKE 'data:image/jpeg;base64,%' OR "${column}" LIKE 'data:image/png;base64,%' OR "${column}" LIKE 'data:image/webp;base64,%')`
  );
  const hasLegacyPhoto = photoConditions.join(' OR ');
  const firstPhotoColumn = photoColumns[0];
  const legacyPhotoExpression = photoColumns.length === 1
    ? `"${firstPhotoColumn}"`
    : `CASE WHEN ${photoConditions[0]} THEN "${firstPhotoColumn}" ELSE "${photoColumns[1]}" END`;
  const driver = await db.prepare(
    `SELECT id, ${legacyPhotoExpression} AS legacyPhoto FROM drivers WHERE ${hasLegacyPhoto} LIMIT 1`
  ).first<Record<string, unknown>>();
  if (!driver) return;

  const dataUrl = driver.legacyPhoto;
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return;

  const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([a-z0-9+/=\s]+)$/i);
  if (!match) return;

  const mimeType = match[1].toLowerCase();
  let binary: string;
  try {
    binary = atob(match[2].replace(/\s/g, ''));
  } catch (error) {
    console.warn('[driver-photo-migration] Skipping invalid legacy image:', error);
    return;
  }
  if (binary.length === 0 || binary.length > 5 * 1024 * 1024) return;
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  const isValidImage =
    (mimeType === 'image/jpeg' && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ||
    (mimeType === 'image/png' && bytes.length >= 8 &&
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) ||
    (mimeType === 'image/webp' && bytes.length >= 12 &&
      String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
      String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP');
  if (!isValidImage) return;
  const extension = mimeType === 'image/jpeg' ? 'jpg' : mimeType.slice('image/'.length);
  const key = `drivers/${Date.now()}-${crypto.randomUUID()}.${extension}`;
  try {
    await bucket.put(key, bytes, {
      httpMetadata: {
        contentType: mimeType,
        contentDisposition: 'inline',
      },
    });

    const fileUrl = `/api/upload?key=${encodeURIComponent(key)}`;
    const assignments = photoColumns
      .map((column) => `"${column}" = CASE WHEN "${column}" = (SELECT image FROM legacy_photo) THEN ? ELSE "${column}" END`)
      .join(', ');
    const statements = [db.prepare(
      `WITH legacy_photo(image) AS (SELECT ?) UPDATE drivers SET ${assignments} WHERE id = ?`
    ).bind(dataUrl, ...photoColumns.map(() => fileUrl), driver.id)];

    const documentColumns = await getTableColumns(db, 'documents');
    if (documentColumns.has('fileUrl')) {
      const documentFilters = ['"fileUrl" = ?'];
      const documentValues: unknown[] = [dataUrl];
      if (documentColumns.has('entityId') && documentColumns.has('ownerId')) {
        documentFilters.push('("entityId" = ? OR "ownerId" = ?)');
        documentValues.push(driver.id, driver.id);
      } else if (documentColumns.has('entityId')) {
        documentFilters.push('"entityId" = ?');
        documentValues.push(driver.id);
      } else if (documentColumns.has('ownerId')) {
        documentFilters.push('"ownerId" = ?');
        documentValues.push(driver.id);
      }
      if (documentColumns.has('category')) {
        documentFilters.push('"category" = \'drivers\'');
      }
      const photoTypeFilters: string[] = [];
      if (documentColumns.has('id')) {
        photoTypeFilters.push('"id" IN (?, ?)');
        documentValues.push(`doc_drv_${driver.id}_personal_photo`, `doc_drv_${driver.id}_photo`);
      }
      if (documentColumns.has('docType')) photoTypeFilters.push('"docType" IN (\'personal_photo\', \'photo\')');
      if (documentColumns.has('documentType')) photoTypeFilters.push('"documentType" IN (\'personal_photo\', \'photo\')');
      if (photoTypeFilters.length > 0) documentFilters.push(`(${photoTypeFilters.join(' OR ')})`);
      statements.push(db.prepare(
        `UPDATE documents SET "fileUrl" = ? WHERE ${documentFilters.join(' AND ')}`
      ).bind(fileUrl, ...documentValues));
    }
    await db.batch(statements);
  } catch (error) {
    console.warn(`[driver-photo-migration] Could not migrate photo for driver ${String(driver.id)}:`, error);
  }
}

function serializeDatabaseValue(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'bigint') return value.toString();
  if (value && typeof value === 'object' && !(value instanceof ArrayBuffer) && !ArrayBuffer.isView(value)) {
    return JSON.stringify(value);
  }
  return value;
}

function filterDatabaseData(data: Record<string, unknown>, columns: Set<string>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(data)
      .filter(([key, value]) => columns.has(key) && value !== undefined)
      .map(([key, value]) => [key, serializeDatabaseValue(value)])
  );
}

async function syncDriverDocumentArchive(
  db: D1Database,
  driverId: string,
  driverData: Record<string, unknown>,
  uploadedById: string,
): Promise<void> {
  await ensureRuntimeTables(db, 'documents');
  const columns = await getTableColumns(db, 'documents');
  if (!columns.has('id') || !columns.has('fileUrl') || !columns.has('ownerId')) {
    throw new Error('تعذر مزامنة مستندات السائق: جدول المستندات غير مكتمل');
  }
  const now = new Date().toISOString();
  const name = typeof driverData.fullName === 'string' ? driverData.fullName : 'كابتن';
  const iqamaNumber = typeof driverData.iqamaNumber === 'string' ? driverData.iqamaNumber : '';
  const licenseNumber = typeof driverData.licenseNumber === 'string' ? driverData.licenseNumber : '';
  const items: Array<{ field: string; type: string; title: string; expiry: unknown }> = [
    { field: 'iqamaDocUrl', type: 'iqama', title: `هوية السائق: ${name}`, expiry: driverData.iqamaExpiryDate || '' },
    { field: 'licenseDocUrl', type: 'driver_license', title: `رخصة قيادة: ${name}`, expiry: driverData.licenseExpiryDate || '' },
    { field: 'medicalDocUrl', type: 'medical_check', title: `فحص طبي: ${name}`, expiry: '' },
    { field: 'contractDocUrl', type: 'contract', title: `عقد عمل: ${name}`, expiry: '' },
    { field: 'photoUrl', type: 'personal_photo', title: `صورة شخصية: ${name}`, expiry: '' },
    { field: 'driverCardDocUrl', type: 'driver_card', title: `بطاقة سائق (الهيئة): ${name}`, expiry: '' },
    { field: 'operationCardDocUrl', type: 'operation_card', title: `بطاقة تشغيل: ${name}`, expiry: '' },
  ];
  const statements: D1PreparedStatement[] = [];

  for (const item of items) {
    const id = `doc_drv_${driverId}_${item.type}`;
    const fileUrl = typeof driverData[item.field] === 'string' ? driverData[item.field] as string : '';
    if (!fileUrl) continue;
    const documentData: Record<string, unknown> = {
      id,
      title: item.title,
      category: 'drivers',
      docType: item.type,
      documentType: item.type,
      ownerType: 'driver',
      ownerId: driverId,
      entityType: 'driver',
      entityId: driverId,
      referenceNumber: item.type === 'driver_license' ? licenseNumber : iqamaNumber,
      fileUrl,
      expiryDate: typeof item.expiry === 'string' ? item.expiry : '',
      status: 'active',
      uploadedById,
      department: 'العمليات الميدانية',
      notes: `أرشفة آلية للكابتن: ${name}`,
      createdAt: now,
      updatedAt: now,
    };
    const safeData = filterDatabaseData(documentData, columns);
    const keys = Object.keys(safeData);
    const updateKeys = keys.filter((key) => key !== 'id' && key !== 'createdAt');
    statements.push(
      db.prepare(
        `INSERT INTO documents (${keys.map((key) => `"${key}"`).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})
         ON CONFLICT("id") DO UPDATE SET ${updateKeys.map((key) => `"${key}" = excluded."${key}"`).join(', ')}`
      ).bind(...keys.map((key) => safeData[key]))
    );
  }

  let customDocs: unknown = driverData.customDocs;
  if (typeof customDocs === 'string') {
    if (customDocs.trim()) customDocs = JSON.parse(customDocs);
    else customDocs = [];
  }
  if (Array.isArray(customDocs)) {
    for (const rawDoc of customDocs) {
      if (!rawDoc || typeof rawDoc !== 'object' || Array.isArray(rawDoc)) continue;
      const doc = rawDoc as Record<string, unknown>;
      const fileUrl = typeof doc.fileUrl === 'string' ? doc.fileUrl : '';
      if (!fileUrl) continue;
      const customId = typeof doc.id === 'string' && doc.id.trim()
        ? doc.id.trim()
        : `custom-${crypto.randomUUID()}`;
      const id = `doc_drv_${driverId}_custom_${customId}`;
      const documentData: Record<string, unknown> = {
        id,
        title: typeof doc.title === 'string' && doc.title.trim() ? doc.title.trim() : 'مستند إضافي',
        category: 'drivers',
        docType: 'other',
        documentType: 'other',
        ownerType: 'driver',
        ownerId: driverId,
        entityType: 'driver',
        entityId: driverId,
        referenceNumber: iqamaNumber,
        fileUrl,
        expiryDate: '',
        status: 'active',
        uploadedById,
        department: 'العمليات الميدانية',
        notes: typeof doc.notes === 'string' ? doc.notes : `مستند إضافي للكابتن: ${name}`,
        createdAt: now,
        updatedAt: now,
      };
      const safeData = filterDatabaseData(documentData, columns);
      const keys = Object.keys(safeData);
      const updateKeys = keys.filter((key) => key !== 'id' && key !== 'createdAt');
      statements.push(
        db.prepare(
          `INSERT INTO documents (${keys.map((key) => `"${key}"`).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})
           ON CONFLICT("id") DO UPDATE SET ${updateKeys.map((key) => `"${key}" = excluded."${key}"`).join(', ')}`
        ).bind(...keys.map((key) => safeData[key]))
      );
    }
  }

  if (statements.length > 0) await db.batch(statements);
}

function validFuelPeriod(record: Record<string, unknown>): boolean {
  const { periodStart, periodEnd, date } = record;
  if (!periodStart && !periodEnd) return true;
  const isDate = (value: unknown): value is string => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  };
  return isDate(periodStart) && isDate(periodEnd) && periodStart <= periodEnd &&
    typeof date === 'string' && date.slice(0, 10) === periodEnd;
}

async function renewFuelChipForCurrentCycle(db: D1Database, chipId: string): Promise<void> {
  const columns = await getTableColumns(db, 'fuel_chips');
  const required = ['id', 'driverId', 'monthlyQuota', 'monthlyBudget', 'currentMonthSpent', 'currentDaySpent'];
  if (!required.every((column) => columns.has(column))) return;

  const chip = await db.prepare('SELECT * FROM fuel_chips WHERE id = ?')
    .bind(chipId).first<Record<string, unknown>>();
  if (!chip) return;

  const currentMonth = new Date().toISOString().slice(0, 7);
  const cycleMonth = String(chip.cycleMonth || chip.fuelSpendMonth || '');
  const spendMonth = String(chip.fuelSpendMonth || '');
  const isPreviousCycle = (cycleMonth && cycleMonth < currentMonth) || (spendMonth && spendMonth < currentMonth);
  if (!isPreviousCycle || String(chip.monthlyResetMode || 'auto_reset') !== 'auto_reset') return;

  // Only cards that have opted into the monthly-cycle model are reset here.
  // Legacy cards without cycle metadata must retain their historical balance.
  if (!chip.cycleMonth && chip.monthlyBudget == null) return;
  const budget = Number(chip.monthlyBudget ?? chip.monthlyQuota ?? 0);
  if (!Number.isFinite(budget) || budget <= 0) return;

  const currentDay = new Date().toISOString().slice(0, 10);
  const periodTotals = await db.prepare(`SELECT
      COALESCE(SUM(CASE WHEN substr(date, 1, 7) = ? THEN totalCost ELSE 0 END), 0) AS monthSpent,
      COALESCE(SUM(CASE WHEN substr(date, 1, 10) = ? THEN totalCost ELSE 0 END), 0) AS daySpent
    FROM fuel_records WHERE chipId = ?`)
    .bind(currentMonth, currentDay, chipId)
    .first<{ monthSpent?: number; daySpent?: number }>();
  const monthSpent = Number(periodTotals?.monthSpent || 0);
  const daySpent = Number(periodTotals?.daySpent || 0);
  const previousSpent = Number(chip.currentMonthSpent || 0);
  const rolloverAllowed = chip.rolloverAllowed === true || chip.rolloverAllowed === 1;
  const rolloverAmount = rolloverAllowed ? Math.max(0, budget - previousSpent) : 0;
  const availableBalance = Math.max(0, budget + rolloverAmount - monthSpent);

  const updates: string[] = [];
  const values: unknown[] = [];
  const set = (column: string, value: unknown) => {
    if (columns.has(column)) {
      updates.push(`"${column}" = ?`);
      values.push(value);
    }
  };
  set('currentMonthSpent', monthSpent);
  set('currentDaySpent', daySpent);
  set('fuelSpendMonth', currentMonth);
  set('fuelSpendDay', currentDay);
  set('cycleMonth', currentMonth);
  if (columns.has('cycleStartDate')) set('cycleStartDate', `${currentMonth}-01`);
  if (columns.has('cycleEndDate')) {
    const [year, month] = currentMonth.split('-').map(Number);
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    set('cycleEndDate', `${currentMonth}-${String(lastDay).padStart(2, '0')}`);
  }
  set('rolloverAmount', rolloverAmount);
  if (columns.has('balance')) {
    updates.push('"balance" = CASE WHEN "balance" IS NULL THEN NULL ELSE ? END');
    values.push(availableBalance);
  }
  if (columns.has('remainingBalance')) {
    updates.push('"remainingBalance" = CASE WHEN "remainingBalance" IS NULL THEN NULL ELSE ? END');
    values.push(availableBalance);
  }
  if (columns.has('status')) set('status', monthSpent >= budget ? 'limit_reached' : 'active');
  if (columns.has('fuelVersion')) updates.push('"fuelVersion" = COALESCE("fuelVersion", 0) + 1');
  if (columns.has('updatedAt')) set('updatedAt', new Date().toISOString());
  if (updates.length > 0) {
    await db.prepare(`UPDATE fuel_chips SET ${updates.join(', ')} WHERE id = ?`)
      .bind(...values, chipId).run();
  }
}

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new Error('بيانات الطلب غير صالحة');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('يجب أن تكون بيانات الطلب كائناً صالحاً');
  }
  return body as Record<string, unknown>;
}

// معالجة تسجيل الدخول الآمن والمتطابق 100% مع مخطط قاعدة البيانات
async function handleLoginRequest(context: any): Promise<Response> {
  try {
    const db = context.env?.DB as D1Database | undefined;
    if (!db) {
      return jsonResponse({ error: 'قاعدة البيانات غير متصلة' }, 503);
    }

    let body: any = {};
    try {
      const rawText = await context.request.text();
      body = rawText ? JSON.parse(rawText) : {};
    } catch {
      return jsonResponse({ error: 'بيانات الطلب غير صالحة' }, 400);
    }

    const rawIdentifier = String(
      body.username ?? body.identifier ?? body.iqamaNumber ?? body.phone ?? ''
    ).trim();
    const rawPassword = String(body.password ?? '').trim();

    if (!rawIdentifier || !rawPassword) {
      return jsonResponse({ error: 'يرجى إدخال رقم الإقامة وكلمة المرور' }, 400);
    }

    // تحويل الأرقام العربية (٠-٩) إلى أرقام لاتينية (0-9)
    const identifier = rawIdentifier.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString());

    // البحث في الأعمدة الفعلية للجدول: iqamaNumber, email, phone, id
    await ensureRuntimeTables(db, 'users');
    const user = await db.prepare(
      `SELECT * FROM users 
       WHERE iqamaNumber = ? 
          OR email = ? 
          OR phone = ? 
          OR id = ? 
       LIMIT 1`
    ).bind(identifier, identifier, identifier, identifier).first<any>();

    if (!user) {
      return jsonResponse({ error: 'رقم الإقامة أو الحساب غير مسجل بالنظام' }, 401);
    }

    if (user.status && user.status !== 'active') {
      return jsonResponse({ error: 'الحساب غير نشط، يرجى مراجعة الإدارة' }, 403);
    }

    const storedPassword = String(user.password || '');
    const isVerified = await verifyPassword(rawPassword, storedPassword);

    if (!isVerified.valid) {
      return jsonResponse({ error: 'كلمة المرور غير صحيحة' }, 401);
    }

    const usesKnownDefaultPassword = ['Password@123', 'TempPassword123'].includes(rawPassword);
    const forcePasswordChange = Boolean(
      user.isTemporaryPassword === true ||
      user.isTemporaryPassword === 1 ||
      user.isTemporaryPassword === '1' ||
      usesKnownDefaultPassword
    );
    if (usesKnownDefaultPassword && user.isTemporaryPassword !== 1 && user.isTemporaryPassword !== '1') {
      await db.prepare('UPDATE users SET isTemporaryPassword = 1 WHERE id = ?').bind(user.id).run();
    }

    // ترقية كلمة المرور آلياً إذا كانت بنص عادي
    if (isVerified.needsUpgrade && user.id) {
      try {
        const upgraded = await hashPassword(rawPassword);
        await db.prepare('UPDATE users SET password = ? WHERE id = ?').bind(upgraded, user.id).run();
      } catch {
        // عدم تعطيل تسجيل الدخول إذا فشل التحديث الخلفي
      }
    }

    // إنشاء توكن الجلسة الآمن
    const token = await signSessionToken(context.env, {
      userId: String(user.id),
      username: String(user.iqamaNumber || user.fullName || 'admin'),
      role: String(user.role || 'admin'),
    });

    const loginResponse = jsonResponse({
      user: {
        id: user.id,
        iqamaNumber: user.iqamaNumber || user.id,
        username: user.iqamaNumber || user.username || user.id,
        fullName: user.fullName || 'مدير النظام',
        name: user.fullName,
        email: user.email || `${user.iqamaNumber || user.id}@durrat-al-safeer.sa`,
        role: user.role || 'admin',
        jobTitle: user.jobTitle || (user.role === 'admin' ? 'مدير النظام' : 'مستخدم النظام'),
        phone: user.phone || '',
        status: user.status || 'active',
        isTemporaryPassword: forcePasswordChange,
      },
      token,
      forcePasswordChange,
    }, 200);
    loginResponse.headers.set('Set-Cookie', `fleetops_session=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=604800`);
    return loginResponse;

  } catch (err: any) {
    console.error('Login Handler Failure:', err);
    return jsonResponse({
      error: 'فشل أثناء معالجة تسجيل الدخول',
      details: err?.message || String(err),
    }, 400);
  }
}

export async function onRequestOptions(): Promise<Response> {
  return new Response(null, { status: 204, headers: corsHeaders });
}

export async function onRequestGet(context: any): Promise<Response> {
  const subPath = getSubPath(context.request);
  try {
    // 1. التحقق من المستخدم الحالي
    if (subPath === 'auth/me' || subPath === 'auth/verify') {
      const authUser = await authenticateRequest(context.request, context.env);
      if (!authUser) return jsonResponse({ error: 'غير مصرح' }, 401);
      return jsonResponse({ user: authUser });
    }

    // 2. إعدادات الهوية العامة والشعار (متاحة دون تسجيل دخول)
    if (subPath === 'system_settings' || subPath.startsWith('system_settings/')) {
      const db = context.env.DB;
      await ensureRuntimeTables(db, 'system_settings');
      const recordId = subPath.startsWith('system_settings/')
        ? decodeURIComponent(subPath.slice('system_settings/'.length))
        : '';
      if (recordId) {
        const row = await db.prepare('SELECT * FROM system_settings WHERE id = ?').bind(recordId).first();
        if (row) return jsonResponse(row);
        const firstRow = await db.prepare('SELECT * FROM system_settings LIMIT 1').first();
        return jsonResponse(firstRow || {});
      }
      const all = await db.prepare('SELECT * FROM system_settings').all();
      return jsonResponse(all.results || []);
    }

    // 3. التحقق من الصلاحية لبقية الجداول
    const authUser = await authenticateRequest(context.request, context.env);
    if (!authUser) {
      return jsonResponse({ error: 'غير مصرح بالدخول' }, 401);
    }

    if (subPath === 'payroll_schema_status') {
      if (authUser.role === 'freelancer_manager') return jsonResponse({ error: 'هذا القسم غير متاح لمسؤول الفريلانسر' }, 403);
      const required = { ...payrollRequiredColumns, ...payrollLedgerRequiredColumns };
      const tables = await Promise.all(Object.entries(required).map(async ([name, fields]) => {
        const columns = await getTableColumns(context.env.DB, name);
        const missingColumns = fields.filter((field) => !columns.has(field));
        return { name, status: !columns.size ? 'missing' : missingColumns.length ? 'incomplete' : 'ready', missingColumns };
      }));
      return jsonResponse({ tables });
    }

    const segments = subPath.split('/');
    const tableAlias = segments[0];
    const recordId = segments[1];
    const realTable = resolveTableName(tableAlias);

    if (authUser.role === 'freelancer_manager' && !freelancerPathAllowed('GET', subPath, realTable)) {
      return jsonResponse({ error: 'هذا القسم غير متاح لمسؤول الفريلانسر' }, 403);
    }
    if (!realTable) {
      return jsonResponse({ error: `الجدول ${tableAlias} غير موجود` }, 404);
    }
    if (realTable === 'recycle_bin' && authUser.role !== 'admin') {
      return jsonResponse({ error: 'سلة المحذوفات متاحة لمدير النظام فقط' }, 403);
    }
    if (['driver_performance_records', 'driver_performance_settings', 'driver_performance_reports'].includes(realTable) &&
        !canReadDriverPerformance(authUser)) {
      return jsonResponse({ error: 'هذا القسم غير متاح لصلاحيتك' }, 403);
    }
    if (authUser.role === 'stakeholder' && stakeholderRestrictedTables.has(realTable)) {
      return jsonResponse({ error: 'هذا القسم غير متاح لصلاحية العرض فقط' }, 403);
    }

    const db = context.env.DB;
    if (authUser.role === 'stakeholder') {
      if (!(await getTableColumns(db, realTable)).size) {
        return jsonResponse({ error: `تعذر عرض البيانات: جدول ${realTable} غير مهيأ، يرجى التواصل مع مدير النظام` }, 503);
      }
    } else {
      if (realTable === 'official_letters') await ensureOfficialLettersTable(db);
      if (['driver_performance_records', 'driver_performance_settings', 'driver_performance_reports'].includes(realTable)) {
        await ensureDriverPerformanceSchema(db);
      }
      if (['payroll_deduction_items', 'payroll_deduction_payments', 'payroll_advance_allocations'].includes(realTable)) await ensurePayrollGuardSchema(db);
      if (['freelancer_entitlements', 'freelancer_entitlement_events'].includes(realTable) ||
          (['freelancer_rentals', 'freelancer_payments'].includes(realTable) && !(await getTableColumns(db, realTable)).size)) {
        await ensureFreelancerAccountingSchema(db);
      }
      if (!(authUser.role === 'freelancer_manager' && ['driver_payrolls', 'drivers'].includes(realTable))) {
        await ensureRuntimeTables(db, realTable, realTable === 'driver_payrolls');
      }
      if (realTable === 'fuel_chips') {
        await ensureRuntimeTables(db, 'fuel_records');
        await ensureFuelAccounting(db);
      }
    }
    if (new URL(context.request.url).searchParams.get('validatePayrollSchema') === '1' && payrollRequiredColumns[realTable]) {
      await validatePayrollSourceColumns(db, realTable);
    }
    if (authUser.role !== 'stakeholder' && authUser.role !== 'freelancer_manager' &&
        (realTable === 'drivers' || realTable === 'documents') && !recordId) {
      await migrateOneLegacyDriverPhoto(db, context.env.BUCKET as R2Bucket | undefined);
    }
    if (authUser.role === 'freelancer_manager') {
      const result = await readFreelancerScoped(db, realTable, recordId, authUser.id);
      return result.found ? jsonResponse(result.data) : jsonResponse({ error: 'العنصر غير موجود' }, 404);
    }
    const includeReportContent = new URL(context.request.url).searchParams.get('includeContent') === '1';
    if (realTable === 'driver_performance_reports' && includeReportContent && authUser.role !== 'admin') {
      return jsonResponse({ error: 'النسخ الاحتياطي للتقارير متاح لمسؤول النظام فقط' }, 403);
    }
    const selectColumns = realTable === 'recycle_bin' && !recordId
      ? [...await getTableColumns(db, realTable)].filter((column) => column !== 'performanceContentHtml')
        .map((column) => `"${column}"`).join(', ')
      : realTable === 'driver_performance_reports' && !recordId && !includeReportContent
      ? 'id, title, periodStart, periodEnd, platformScope, platformId, platformName, contractScope, contractId, contractNumber, driverCount, language, generatedAt, createdAt, createdById, createdByName'
      : realTable === 'drivers' || realTable === 'documents' || realTable === 'fuel_chips'
        ? await getReadColumnList(db, realTable)
        : '*';
    if (authUser.role === 'stakeholder' && realTable === 'notifications') {
      const visibleNotification = `((COALESCE(recipientId, '') = '' AND COALESCE(targetRole, '') = '') OR recipientId = ? OR targetRole = ?)`;
      if (recordId) {
        const item = await db.prepare(`SELECT * FROM notifications WHERE id = ? AND ${visibleNotification}`)
          .bind(recordId, authUser.id, authUser.role).first();
        return item ? jsonResponse(item) : jsonResponse({ error: 'العنصر غير موجود' }, 404);
      }
      const all = await db.prepare(`SELECT * FROM notifications WHERE ${visibleNotification}`)
        .bind(authUser.id, authUser.role).all();
      return jsonResponse(all.results || []);
    }
    if (recordId) {
      const item = await db.prepare(`SELECT ${selectColumns} FROM ${realTable} WHERE id = ?`).bind(recordId).first();
      if (!item) return jsonResponse({ error: 'العنصر غير موجود' }, 404);
      return jsonResponse(item);
    }

    const requestUrl = new URL(context.request.url);
    const ignoredParams = new Set(['validatePayrollSchema', 'includeContent']);
    const tableColumns = await getTableColumns(db, realTable);
    const filters: Array<{ column: string; value: string }> = [];
    for (const [column, value] of requestUrl.searchParams.entries()) {
      if (ignoredParams.has(column)) continue;
      if (!tableColumns.has(column)) {
        return jsonResponse({ error: `عامل التصفية ${column} غير موجود في جدول ${realTable}` }, 400);
      }
      filters.push({ column, value });
    }
    const whereClause = filters.length
      ? ` WHERE ${filters.map(({ column }) => `"${column}" = ?`).join(' AND ')}`
      : '';
    const statement = db.prepare(`SELECT ${selectColumns} FROM ${realTable}${whereClause}`);
    const all = filters.length
      ? await statement.bind(...filters.map(({ value }) => value)).all()
      : await statement.all();
    return jsonResponse(all.results || []);
  } catch (err) {
    return apiErrorResponse(subPath, err);
  }
}

export async function onRequestPost(context: any): Promise<Response> {
  const subPath = getSubPath(context.request);
  try {
    if (subPath === 'auth/login' || subPath === 'login') {
      return await handleLoginRequest(context);
    }

    const authUser = await authenticateRequest(context.request, context.env);
    if (!authUser) return jsonResponse({ error: 'غير مصرح' }, 401);
    if (subPath === 'auth/change-password') {
      const body = await readJsonBody(context.request);
      const newPassword = String(body.newPassword || '');
      if (newPassword.length < 8) {
        return jsonResponse({ error: 'يجب أن تتكون كلمة المرور من 8 خانات على الأقل' }, 400);
      }
      const db = context.env?.DB as D1Database | undefined;
      if (!db) throw new Error('قاعدة البيانات غير متصلة');
      await ensureRuntimeTables(db, 'users');
      const user = await db.prepare('SELECT password FROM users WHERE id = ?').bind(authUser.id).first<{ password?: string }>();
      if (!user) return jsonResponse({ error: 'المستخدم غير موجود' }, 404);
      const existingPassword = await verifyPassword(newPassword, user.password);
      if (existingPassword.valid) {
        return jsonResponse({ error: 'يجب اختيار كلمة مرور مختلفة عن الحالية' }, 400);
      }
      const hashedPassword = await hashPassword(newPassword);
      const userColumns = await getTableColumns(db, 'users');
      if (!userColumns.has('password') || !userColumns.has('isTemporaryPassword')) {
        throw new Error('حقول كلمة المرور غير متاحة في جدول المستخدمين');
      }
      const updates: Record<string, unknown> = {
        password: hashedPassword,
        isTemporaryPassword: 0,
      };
      if (userColumns.has('updatedAt')) updates.updatedAt = new Date().toISOString();
      const updateFields = Object.keys(updates);
      const result = await db.prepare(
        `UPDATE users SET ${updateFields.map((field) => `"${field}" = ?`).join(', ')} WHERE id = ?`
      ).bind(...updateFields.map((field) => updates[field]), authUser.id).run();
      if ((result.meta?.changes || 0) === 0) return jsonResponse({ error: 'المستخدم غير موجود' }, 404);
      return jsonResponse({ success: true });
    }
    if (subPath === 'auth/verify-password') {
      const body = await readJsonBody(context.request);
      const password = String(body.password || '');
      const db: D1Database = context.env.DB;
      const user = await db.prepare('SELECT password FROM users WHERE id = ?')
        .bind(authUser.id)
        .first<{ password?: string }>();
      if (!user) return jsonResponse({ error: 'المستخدم غير موجود' }, 404);
      const result = await verifyPassword(password, user.password);
      return jsonResponse({ valid: result.valid });
    }
    if (subPath === 'auth/logout') return jsonResponse({ success: true });

    if (authUser.role === 'stakeholder') {
      return jsonResponse({ error: 'صلاحية SH للعرض فقط، لا يمكن تنفيذ هذا الإجراء' }, 403);
    }

    const policySegments = subPath.split('/');
    if (authUser.role === 'freelancer_manager' &&
        !freelancerPathAllowed('POST', subPath, resolveTableName(policySegments[0]))) {
      return jsonResponse({ error: 'هذا الإجراء غير متاح لمسؤول الفريلانسر' }, 403);
    }

    if (/^recycle_bin\/[^/]+\/restore-performance$/.test(subPath)) {
      const db = context.env?.DB as D1Database | undefined;
      if (!db) throw new Error('قاعدة البيانات غير متصلة');
      await restoreDriverPerformanceTrash(db, authUser, decodeURIComponent(policySegments[1]));
      return jsonResponse({ success: true });
    }

    if (subPath === 'driver_performance_records/import' || subPath === 'driver_performance_settings' ||
        subPath === 'driver_performance_reports') {
      const db = context.env?.DB as D1Database | undefined;
      if (!db) throw new Error('قاعدة البيانات غير متصلة');
      const body = await readJsonBody(context.request);
      if (subPath === 'driver_performance_reports') {
        const id = await saveDriverPerformanceReport(db, authUser, body);
        return jsonResponse({ success: true, id }, 201);
      }
      if (subPath === 'driver_performance_settings') {
        await saveDriverPerformanceConfig(db, authUser, body);
        return jsonResponse({ success: true });
      }
      if (Array.isArray(body.records) && body.records.some((record) =>
        record && typeof record === 'object' && ('platformId' in record || 'contractId' in record) &&
        (Boolean(record.platformId) || Boolean(record.contractId)))) {
        await ensureRuntimeTables(db, 'delivery_platforms');
        await ensureRuntimeTables(db, 'platform_contracts');
      }
      const result = await createDriverPerformanceRecords(db, authUser, body);
      return jsonResponse({ success: true, ...result }, 201);
    }

    if (subPath === 'freelancer_entitlements' || subPath === 'freelancer_rent_collections' ||
        /^freelancer_entitlements\/[^/]+\/(?:approve|reopen|cancel|pay)$/.test(subPath)) {
      const db = context.env?.DB as D1Database | undefined;
      if (!db) throw new Error('قاعدة البيانات غير متصلة');
      const body = await readJsonBody(context.request);
      if (subPath === 'freelancer_entitlements') {
        const result = await createFreelancerEntitlement(db, authUser, body);
        return jsonResponse({ success: true, ...result }, 201);
      }
      if (subPath === 'freelancer_rent_collections') {
        const result = await collectFreelancerRent(db, authUser, body);
        return jsonResponse({ success: true, ...result }, 201);
      }
      const [, rawId, action] = subPath.split('/');
      const id = decodeURIComponent(rawId);
      if (action === 'pay') {
        const result = await payFreelancerEntitlement(db, authUser, id, body);
        return jsonResponse({ success: true, ...result });
      }
      await transitionFreelancerEntitlement(db, authUser, id, action as 'approve' | 'reopen' | 'cancel', body);
      return jsonResponse({ success: true, id });
    }

    if (subPath === 'drivers/renew-iqama') {
      if (!['general_manager', 'operations_manager', 'supervisor'].includes(authUser.role)) {
        return jsonResponse({ error: 'تجديد الإقامة يتطلب صلاحية الإدارة أو المشرف' }, 403);
      }
      const body = await readJsonBody(context.request);
      if (!Array.isArray(body.driverIds)) {
        return jsonResponse({ error: 'قائمة السائقين المطلوب تجديد إقاماتهم غير صالحة' }, 400);
      }
      const driverIds = [...new Set(body.driverIds.filter(
        (id): id is string => typeof id === 'string' && id.trim().length > 0 && id.length <= 200
      ).map((id) => id.trim()))];
      if (!driverIds.length) return jsonResponse({ error: 'اختر سائقاً واحداً على الأقل للتجديد' }, 400);
      if (driverIds.length > 100) return jsonResponse({ error: 'يمكن تجديد 100 سائق كحد أقصى في العملية الواحدة' }, 400);

      const db = context.env?.DB as D1Database | undefined;
      if (!db) throw new Error('قاعدة البيانات غير متصلة');
      await ensureRuntimeTables(db, 'drivers');
      await ensureRuntimeTables(db, 'documents');
      await ensureRuntimeTables(db, 'audit_logs');

      const placeholders = driverIds.map(() => '?').join(', ');
      const records = await db.prepare(
        `SELECT id, fullName, iqamaExpiryDate FROM drivers WHERE id IN (${placeholders})`
      ).bind(...driverIds).all<{ id: string; fullName?: string; iqamaExpiryDate?: string | null }>();
      const driversById = new Map((records.results || []).map((driver) => [driver.id, driver]));
      const missingDriver = driverIds.find((id) => !driversById.has(id));
      if (missingDriver) return jsonResponse({ error: `السائق المحدد غير موجود: ${missingDriver}` }, 409);

      const renewals = driverIds.map((id) => {
        const driver = driversById.get(id)!;
        const previousExpiryDate = String(driver.iqamaExpiryDate || '').slice(0, 10);
        const newExpiryDate = renewIqamaExpiryDate(previousExpiryDate);
        return {
          id,
          name: String(driver.fullName || id),
          previousExpiryDate,
          newExpiryDate,
        };
      });
      const invalidRenewal = renewals.find((renewal) => !renewal.newExpiryDate);
      if (invalidRenewal) {
        return jsonResponse({
          error: `تعذر تجديد إقامة ${invalidRenewal.name}: تاريخ الانتهاء الحالي غير مسجل أو غير صالح`,
        }, 422);
      }

      const caseAssignments = renewals.map(() => 'WHEN ? THEN ?').join(' ');
      const expectedConditions = renewals.map(() => '(id = ? AND iqamaExpiryDate = ?)').join(' OR ');
      const expectedNewConditions = renewals.map(
        () => '(id = ? AND iqamaExpiryDate = ?)'
      ).join(' OR ');
      const now = new Date().toISOString();
      const updateStatement = db.prepare(
        `UPDATE drivers
         SET iqamaExpiryDate = CASE id ${caseAssignments} ELSE iqamaExpiryDate END,
             updatedAt = ?
         WHERE (SELECT COUNT(*) FROM drivers WHERE ${expectedConditions}) = ?
           AND id IN (${placeholders})`
      ).bind(
        ...renewals.flatMap((renewal) => [renewal.id, renewal.newExpiryDate]),
        now,
        ...renewals.flatMap((renewal) => [renewal.id, renewal.previousExpiryDate]),
        renewals.length,
        ...driverIds,
      );
      const completedGuard = `(SELECT COUNT(*) FROM drivers WHERE ${expectedNewConditions}) = ?`;
      const documentStatement = db.prepare(
        `UPDATE documents
         SET expiryDate = CASE ownerId ${caseAssignments} ELSE expiryDate END, updatedAt = ?
         WHERE ownerType = 'driver'
           AND (docType = 'iqama' OR documentType = 'iqama')
           AND ownerId IN (${placeholders})
           AND ${completedGuard}`
      ).bind(
        ...renewals.flatMap((renewal) => [renewal.id, renewal.newExpiryDate]),
        now,
        ...driverIds,
        ...renewals.flatMap((renewal) => [renewal.id, renewal.newExpiryDate]),
        renewals.length,
      );
      const auditId = crypto.randomUUID();
      const details = JSON.stringify({
        months: 3,
        renewals: renewals.map(({ id, name, previousExpiryDate, newExpiryDate }) =>
          ({ id, name, previousExpiryDate, newExpiryDate })),
      });
      const auditStatement = db.prepare(
        `INSERT INTO audit_logs
         (id, userId, userName, userRole, action, entityType, recordId, details, timestamp, createdAt, updatedAt)
         SELECT ?, ?, ?, ?, 'RENEW_DRIVER_IQAMA', 'drivers', ?, ?, ?, ?, ?
         WHERE ${completedGuard}`
      ).bind(
        auditId,
        authUser.id,
        authUser.fullName || authUser.id,
        authUser.role,
        driverIds.join(','),
        details,
        now,
        now,
        now,
        ...renewals.flatMap((renewal) => [renewal.id, renewal.newExpiryDate]),
        renewals.length,
      );

      const results = await db.batch([updateStatement, documentStatement, auditStatement]);
      if ((results[0]?.meta?.changes || 0) !== renewals.length) {
        return jsonResponse({ error: 'تغير تاريخ إقامة أحد السائقين أثناء التنفيذ؛ حدّث القائمة وأعد المحاولة' }, 409);
      }
      return jsonResponse({
        success: true,
        count: renewals.length,
        renewals,
      });
    }

    const driverStatusChange = subPath.match(/^drivers\/([^/]+)\/availability$/);
    if (driverStatusChange) {
      if (authUser.role !== 'general_manager') return jsonResponse({ error: 'إيقاف أو إعادة تنشيط السائق يتطلب صلاحية المدير العام' }, 403);
      const body = await readJsonBody(context.request);
      if (!['active', 'inactive'].includes(String(body.status))) return jsonResponse({ error: 'حالة السائق غير صالحة' }, 400);
      const db = context.env?.DB as D1Database | undefined;
      if (!db) throw new Error('قاعدة البيانات غير متصلة');
      const id = decodeURIComponent(driverStatusChange[1]);
      const result = await db.prepare("UPDATE drivers SET status = ? WHERE id = ? AND status IN ('active', 'inactive')")
        .bind(body.status, id).run();
      if (!result.meta?.changes) return jsonResponse({ error: 'السائق غير موجود أو حالته لا تسمح بهذا الإجراء؛ راجع ملفه' }, 409);
      return jsonResponse({ success: true });
    }

    const fuelReconciliation = subPath.match(/^(?:fuel|fuel_records)\/([^/]+)\/reconcile$/);
    if (fuelReconciliation) {
      if (!['general_manager', 'operations_manager'].includes(authUser.role)) return jsonResponse({ error: 'تسوية الوقود القديم تتطلب صلاحية المدير العام أو مدير التشغيل' }, 403);
      const db = context.env?.DB as D1Database | undefined;
      if (!db) throw new Error('قاعدة البيانات غير متصلة');
      await ensureRuntimeTables(db, 'fuel_records');
      await ensureFuelAccounting(db);
      const body = await readJsonBody(context.request);
      const recordId = decodeURIComponent(fuelReconciliation[1]);
      if (body.confirmed !== true || typeof body.expectedRecordRevision !== 'number' ||
          !Number.isInteger(body.expectedRecordRevision) || body.expectedRecordRevision < 0 ||
          (body.chipId !== null && (typeof body.chipId !== 'string' || !body.chipId.trim()))) {
        return jsonResponse({ error: 'بيانات تسوية الوقود غير صالحة' }, 400);
      }
      const previous = await db.prepare('SELECT chipId, chipNumber, chipSystem FROM fuel_records WHERE id = ?')
        .bind(recordId).first<{ chipId?: string | null; chipNumber?: string | null; chipSystem?: string | null }>();
      if (!previous) return jsonResponse({ error: 'سجل الوقود غير موجود' }, 404);
      const amountValid = (value: unknown) => typeof value === 'number' && Number.isFinite(value) &&
        value >= 0 && Math.abs(value * 100 - Math.round(value * 100)) < 0.000001;
      let chip: Record<string, unknown> | null = null;
      if (body.chipId !== null) {
        if (typeof body.expectedChipVersion !== 'number' || !Number.isInteger(body.expectedChipVersion) || body.expectedChipVersion < 0 ||
            !amountValid(body.monthSpent) || !amountValid(body.daySpent)) {
          return jsonResponse({ error: 'أدخل الأرصدة الفعلية للبطاقة وقيمة إصدارها بصورة صحيحة' }, 400);
        }
        chip = await db.prepare('SELECT * FROM fuel_chips WHERE id = ?').bind(body.chipId).first<Record<string, unknown>>();
        if (!chip) return jsonResponse({ error: 'بطاقة الوقود غير موجودة' }, 404);
        for (const field of ['balance', 'remainingBalance']) {
          if (chip[field] === null || chip[field] === undefined) {
            if (body[field] !== null) return jsonResponse({ error: 'لا يمكن استحداث رصيد غير مسجل للبطاقة' }, 400);
          } else if (!amountValid(body[field])) {
            return jsonResponse({ error: 'أدخل الرصيد الفعلي للبطاقة' }, 400);
          }
        }
      } else if (body.expectedChipVersion !== null || body.monthSpent !== null || body.daySpent !== null ||
                 body.balance !== null || body.remainingBalance !== null) {
        return jsonResponse({ error: 'لا يجوز إدخال أرصدة دون بطاقة' }, 400);
      }
      const now = new Date().toISOString();
      const id = crypto.randomUUID();
      if (body.expectedRecordRevision === 0) {
        await db.prepare('UPDATE fuel_records SET fuelRevision = 0 WHERE id = ? AND fuelRevision IS NULL')
          .bind(recordId).run();
      }
      await db.prepare(`INSERT INTO fuel_reconciliations
        (id, recordId, chipId, expectedRecordRevision, expectedChipVersion, monthSpent, daySpent, balance,
         remainingBalance, oldMonthSpent, oldDaySpent, oldBalance, oldRemainingBalance, oldMonthPeriod, oldDayPeriod,
         oldRecordChipId, oldRecordChipNumber, oldRecordChipSystem, reconciledById, reconciledByName, reconciledAt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(id, recordId, body.chipId, body.expectedRecordRevision, body.expectedChipVersion,
          body.monthSpent, body.daySpent, body.balance, body.remainingBalance,
          chip?.currentMonthSpent ?? null, chip?.currentDaySpent ?? null, chip?.balance ?? null,
          chip?.remainingBalance ?? null, chip?.fuelSpendMonth ?? null, chip?.fuelSpendDay ?? null,
          previous.chipId ?? null, previous.chipNumber ?? null, previous.chipSystem ?? null,
          authUser.id, authUser.fullName || authUser.id, now).run();
      return jsonResponse({ success: true, id }, 201);
    }

    if (subPath === 'payroll_deduction_payments') {
      if (!['general_manager', 'operations_manager'].includes(authUser.role)) {
        return jsonResponse({ error: 'تأكيد السداد يتطلب صلاحية الإدارة المالية' }, 403);
      }
      const db = context.env?.DB as D1Database | undefined;
      if (!db) throw new Error('قاعدة البيانات غير متصلة');
      await ensureRuntimeTables(db, 'driver_payrolls');
      const body = await readJsonBody(context.request);
      const amount = Number(body.amount);
      if (typeof body.id !== 'string' || !body.id.trim() || body.id.length > 100 ||
          typeof body.itemId !== 'string' || !body.itemId.trim() || body.itemId.length > 100 ||
          typeof body.amount !== 'number' || !Number.isFinite(amount) || amount <= 0 ||
          Math.abs(amount * 100 - Math.round(amount * 100)) > 0.000001) {
        return jsonResponse({ error: 'بيانات تأكيد السداد غير صالحة' }, 400);
      }
      const existing = await db.prepare('SELECT itemId, amount FROM payroll_deduction_payments WHERE id = ?')
        .bind(body.id).first<{ itemId: string; amount: number }>();
      if (existing) {
        if (existing.itemId !== body.itemId || Number(existing.amount) !== amount) {
          return jsonResponse({ error: 'معرف تأكيد السداد مستخدم لعملية أخرى' }, 409);
        }
        return jsonResponse({ success: true, id: body.id });
      }
      await db.prepare(`INSERT INTO payroll_deduction_payments (id, itemId, amount, confirmedById, confirmedByName, confirmedAt)
        VALUES (?, ?, ?, ?, ?, ?)`).bind(body.id, body.itemId, amount, authUser.id,
        authUser.fullName || authUser.id, new Date().toISOString()).run();
      return jsonResponse({ success: true, id: body.id }, 201);
    }

    if (subPath === 'documents/upsert') {
      const db = context.env?.DB as D1Database | undefined;
      if (!db) throw new Error('قاعدة البيانات غير متصلة');
      await ensureRuntimeTables(db, 'documents');
      const body = await readJsonBody(context.request);
      if (!Array.isArray(body.documents) || body.documents.length === 0 || body.documents.length > 32) {
        return jsonResponse({ error: 'قائمة المستندات غير صالحة' }, 400);
      }
      if (authUser.role === 'freelancer_manager' && !(await validateFreelancerDocuments(db, body.documents, authUser.id))) {
        return jsonResponse({ error: 'يسمح بأرشفة مستندات عقود الفريلانسر المرتبطة فقط' }, 403);
      }

      await ensurePayloadColumns(db, 'documents', body.documents as Record<string, unknown>[]);
      const columns = await getTableColumns(db, 'documents');
      if (!columns.has('id')) throw new Error('جدول المستندات لا يحتوي على معرف');
      const now = new Date().toISOString();
      const statements = body.documents.map((document) => {
        if (!document || typeof document !== 'object' || Array.isArray(document)) {
          throw new Error('بيانات أحد المستندات غير صالحة');
        }
        const item = document as Record<string, unknown>;
        if (typeof item.id !== 'string' || !item.id.trim() || item.id.length > 200) {
          throw new Error('معرف أحد المستندات غير صالح');
        }
        const safeData = filterDatabaseData({
          ...item,
          id: item.id.trim(),
          createdAt: typeof item.createdAt === 'string' ? item.createdAt : now,
          updatedAt: now,
        }, columns);
        const keys = Object.keys(safeData);
        const updateKeys = keys.filter((key) => key !== 'id' && key !== 'createdAt');
        const conflictAction = updateKeys.length > 0
          ? `DO UPDATE SET ${updateKeys.map((key) => `"${key}" = excluded."${key}"`).join(', ')}`
          : 'DO NOTHING';
        return db.prepare(
          `INSERT INTO documents (${keys.map((key) => `"${key}"`).join(', ')}) VALUES (${keys.map(() => '?').join(', ')}) ON CONFLICT("id") ${conflictAction}`
        ).bind(...keys.map((key) => safeData[key]));
      });

      await db.batch(statements);
      return jsonResponse({ success: true, count: statements.length });
    }

    const segments = subPath.split('/');
    const realTable = resolveTableName(segments[0]);
    if (!realTable) return jsonResponse({ error: 'جدول غير صالح' }, 400);
    if (['driver_performance_records', 'driver_performance_settings', 'driver_performance_reports'].includes(realTable)) {
      return jsonResponse({ error: 'استخدم عمليات لوحة الأداء المعتمدة لحفظ البيانات' }, 403);
    }
    if (['freelancer_entitlements', 'freelancer_entitlement_events'].includes(realTable)) {
      return jsonResponse({ error: 'لا يمكن تعديل سجلات المستحقات مباشرة' }, 403);
    }
    if (['payroll_deduction_items', 'payroll_deduction_payments', 'payroll_advance_allocations'].includes(realTable)) {
      return jsonResponse({ error: 'لا يمكن تعديل سجلات الاستقطاعات مباشرة' }, 403);
    }

    const db = context.env?.DB as D1Database | undefined;
    if (!db) throw new Error('قاعدة البيانات غير متصلة');
    if (realTable === 'official_letters') await ensureOfficialLettersTable(db);
    if (realTable === 'freelancer_rentals' || realTable === 'freelancer_payments') await ensureFreelancerAccountingSchema(db);
    await ensureRuntimeTables(db, realTable);
    if (realTable === 'fuel_records') await ensureFuelAccounting(db);
    if (['driver_advances', 'cash_settlements', 'violations'].includes(realTable)) {
      await validatePayrollSourceColumns(db, realTable);
    }

    const body = await readJsonBody(context.request);
    const accidentAction = subPath.match(/^accidents\/([^/]+)\/post-liability$/);
    if (accidentAction) {
      const result = await postAccidentLiability(db, authUser, decodeURIComponent(accidentAction[1]), body);
      return jsonResponse({ success: true, ...result });
    }
    if (realTable === 'accidents') {
      const accident = await saveAccidentWorkflow(db, authUser, body);
      return jsonResponse({ success: true, id: accident.id, data: accident }, 201);
    }
    if (realTable === 'recycle_bin' && authUser.role !== 'admin' &&
        ['driver_performance_records', 'driver_performance_reports'].includes(String(body.originalCollection))) {
      return jsonResponse({ error: 'استخدم عمليات لوحة الأداء المعتمدة لنقل السجل إلى المحذوفات' }, 403);
    }
    if (realTable === 'rented_accounts') {
      if (body.securityDeposit !== undefined && toHalalas(body.securityDeposit) !== 0) {
        return jsonResponse({ error: 'لا تتضمن الحسابات الجديدة رسوم تأمين' }, 400);
      }
      if (authUser.role === 'freelancer_manager' && body.originDriverId) {
        return jsonResponse({ error: 'ربط حساب جديد بمندوب مكفول يتطلب مراجعة الإدارة' }, 403);
      }
      body.securityDeposit = 0;
    }
    if (realTable === 'freelancer_payments' &&
        (body.rentalId || body.entitlementId || body.accountingSource || body.paymentMethod === 'entitlement_offset')) {
      return jsonResponse({ error: 'تسجل دفعات عقود الفريلانسر عبر عملية التحصيل المعتمدة فقط' }, 403);
    }
    if (realTable === 'freelancer_rentals') {
      const balance = rentalRentBalance({
        totalBilled: body.totalBilled, totalPaid: body.totalPaid,
        balanceDue: body.balanceDue, securityDeposit: body.securityDeposit ?? 0,
      });
      const rentAmount = toHalalas(body.rentAmount);
      if (!balance || balance.depositHalalas !== 0 || rentAmount === null || rentAmount <= 0 ||
          balance.billedHalalas !== rentAmount || typeof body.driverId !== 'string' || !body.driverId.trim() ||
          typeof body.startDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.startDate) ||
          (balance.paidHalalas > 0 && !['cash', 'bank_transfer', 'pos_network', 'stc_pay'].includes(String(body.paymentMethod)))) {
        return jsonResponse({ error: 'بيانات العقد أو مبالغ الإيجار غير صالحة؛ العقود الجديدة لا تتضمن تأميناً' }, 400);
      }
      if (authUser.role === 'freelancer_manager') {
        const driver = await db.prepare('SELECT employmentType FROM drivers WHERE id = ?').bind(body.driverId)
          .first<{ employmentType?: string }>();
        if (!driver || !['freelancer_rented', 'supervisor_subrent'].includes(String(driver.employmentType))) {
          return jsonResponse({ error: 'يجب ربط العقد بسجل فريلانسر' }, 403);
        }
      }
      body.securityDeposit = 0;
      body.paidAmount = balance.paidHalalas / 100;
      body.paymentStatus = balance.rentDueHalalas === 0 ? 'paid_full' : balance.paidHalalas > 0 ? 'partially_paid' : 'unpaid';
      body.assignedById = authUser.id;
      body.assignedByName = authUser.fullName || authUser.id;
      body.assignedByRole = authUser.role;
    }
    if (authUser.role === 'freelancer_manager' && realTable === 'drivers' && !validFreelancerDriverCreate(body)) {
      return jsonResponse({ error: 'بيانات إنشاء سجل الفريلانسر غير صالحة' }, 403);
    }
    if (authUser.role === 'freelancer_manager' && realTable === 'audit_logs') {
      if (!['auth', 'users', 'rented_accounts', 'freelancer_rentals', 'supervisor_account_packages',
        'freelancer_payments', 'drivers', 'documents'].includes(String(body.entityType)) ||
          (['auth', 'users'].includes(String(body.entityType)) && body.recordId !== authUser.id)) {
        return jsonResponse({ error: 'سجل التدقيق خارج نطاق صلاحية الفريلانسر' }, 403);
      }
      body.userId = authUser.id;
      body.userName = authUser.fullName || authUser.id;
      body.userRole = authUser.role;
    }
    if (realTable === 'fuel_records') {
      if (body.chipId === '') body.chipId = null;
      const historical = body.historicalRecorded === true || body.historicalRecorded === 1;
      if (historical) {
        if (!['general_manager', 'operations_manager'].includes(authUser.role)) return jsonResponse({ error: 'تسجيل وقود محتسب سابقاً يتطلب صلاحية المدير العام أو مدير التشغيل' }, 403);
        if (typeof body.date !== 'string' || body.date.slice(0, 10) >= new Date().toISOString().slice(0, 10)) {
          return jsonResponse({ error: 'التسجيل دون خصم مخصص لعمليات سابقة لتاريخ اليوم فقط' }, 400);
        }
        if (typeof body.historicalCardId !== 'string' || !body.historicalCardId.trim() || body.chipId) {
          return jsonResponse({ error: 'اختر البطاقة الأصلية للسجل القديم دون خصم جديد' }, 400);
        }
        const chip = await db.prepare('SELECT * FROM fuel_chips WHERE id = ?').bind(body.historicalCardId).first<Record<string, unknown>>();
        if (!chip || chip.driverId !== body.driverId) return jsonResponse({ error: 'بطاقة الوقود لا تتبع المندوب المحدد' }, 409);
        body.chipNumber = chip.chipNumber || '';
        body.chipSystem = chip.system || '';
        body.historicalRecorded = 1;
      } else {
        body.historicalRecorded = 0;
        body.historicalCardId = null;
      }
      if (!validFuelPeriod(body)) return jsonResponse({ error: 'فترة الوقود غير صالحة؛ حدد البداية والنهاية ويجب أن يطابق تاريخ القيد نهاية الفترة' }, 400);
      if (body.periodStart && body.periodEnd) {
        body.quotaStatus = null;
        body.shiftId = '';
        body.isAbnormal = false;
      }
      if (typeof body.date !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])/.test(body.date) ||
          typeof body.driverId !== 'string' || !body.driverId.trim() ||
          typeof body.vehicleId !== 'string' || !body.vehicleId.trim() ||
          body.totalCost === null || body.totalCost === '' || !Number.isFinite(Number(body.totalCost)) || Number(body.totalCost) <= 0) {
        return jsonResponse({ error: 'بيانات سجل الوقود غير صالحة' }, 400);
      }
      const driverColumns = await getTableColumns(db, 'drivers');
      if (driverColumns.has('id') && driverColumns.has('fullName')) {
        const fuelDriver = await db.prepare('SELECT fullName FROM drivers WHERE id = ?').bind(body.driverId)
          .first<{ fullName?: string }>();
        if (fuelDriver?.fullName) body.driverName = fuelDriver.fullName;
      }
      body.approvalStatus = 'pending';
      body.fuelRevision = 0;
      body.fuelAccountingVersion = 1;
      if (body.chipId) {
        const chipColumns = await getTableColumns(db, 'fuel_chips');
        if (chipColumns.has('driverId')) {
          const chip = await db.prepare('SELECT driverId FROM fuel_chips WHERE id = ?').bind(body.chipId).first<{ driverId?: string }>();
          if (!chip || chip.driverId !== body.driverId) return jsonResponse({ error: 'بطاقة الوقود لا تتبع المندوب المحدد' }, 409);
        }
        await renewFuelChipForCurrentCycle(db, String(body.chipId));
      }
      body.totalAmount = body.importBatchId && Number.isFinite(Number(body.totalWithVat))
        ? Number(body.totalWithVat)
        : Number(body.totalCost);
      ['approvedById', 'approvedByName', 'approvedByRole', 'approvedAt'].forEach((field) => delete body[field]);
    }
    if (realTable === 'driver_payrolls') delete body.advanceAllocationsRecorded;
    if (realTable === 'violations') {
      if (body.status === undefined) body.status = 'unpaid';
      if (!['unpaid', 'paid', 'under_appeal', 'disputed'].includes(String(body.status)) ||
          typeof body.driverId !== 'string' || !body.driverId.trim() ||
          typeof body.date !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])-\d{2}/.test(body.date) ||
          body.amount === null || body.amount === '' || !Number.isFinite(Number(body.amount)) || Number(body.amount) <= 0) {
        return jsonResponse({ error: 'بيانات المخالفة غير صالحة' }, 400);
      }
      body.approvalStatus = 'pending';
      ['approvedById', 'approvedByName', 'approvedByRole', 'approvedAt'].forEach((field) => delete body[field]);
    }
    if (realTable === 'driver_advances') {
      if (body.approvalStatus && body.approvalStatus !== 'pending') {
        return jsonResponse({ error: 'يجب أن تنتظر طلبات السلف قرار الاعتماد' }, 400);
      }
      body.approvalStatus = 'pending';
      body.submittedById = authUser.id;
      body.submittedByName = authUser.fullName || 'مسؤول الطلب';
      body.submittedAt = new Date().toISOString();
      [
        'approvedById', 'approvedByName', 'approvedByRole', 'approvedAt', 'approvalNotes',
        'rejectedById', 'rejectedByName', 'rejectedAt', 'rejectionReason',
      ].forEach((field) => delete body[field]);
    }
    if (['rider_performance_reports_3pl', 'delivery_quality_reports_3pl', 'rider_distance_reports_3pl'].includes(realTable)) {
      if (typeof body.riderId !== 'string' || !body.riderId.trim()) {
        return jsonResponse({ error: 'معرّف Rider Id مطلوب لحفظ تقرير 3PL' }, 400);
      }
      body.riderId = body.riderId.trim();
      body.contractName = typeof body.contractName === 'string' ? body.contractName.trim() : '';
      body.matchStatus = ['linked', 'stopped', 'unmatched'].includes(String(body.matchStatus))
        ? body.matchStatus : (body.driverId ? 'linked' : 'unmatched');
      if (body.driverId) {
        if (typeof body.driverId !== 'string') return jsonResponse({ error: 'معرّف المندوب غير صالح' }, 400);
        const driver = await db.prepare('SELECT fullName FROM drivers WHERE id = ?').bind(body.driverId).first<{ fullName: string }>();
        if (!driver) return jsonResponse({ error: 'المندوب المرتبط غير موجود' }, 400);
        body.driverName = driver.fullName;
      }
      if (realTable === 'rider_distance_reports_3pl') {
        if (typeof body.recordDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.recordDate)) {
          return jsonResponse({ error: 'تاريخ سجل المسافة غير صالح' }, 400);
        }
        body.periodType = ['daily', 'weekly', 'monthly', 'custom'].includes(String(body.periodType))
          ? body.periodType : 'daily';
        body.periodStart = typeof body.periodStart === 'string' && body.periodStart ? body.periodStart : body.recordDate;
        body.periodEnd = typeof body.periodEnd === 'string' && body.periodEnd ? body.periodEnd : body.recordDate;
      } else {
        if (typeof body.periodStart !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.periodStart) ||
            typeof body.periodEnd !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.periodEnd) ||
            body.periodStart > body.periodEnd) {
          return jsonResponse({ error: 'فترة التقرير غير صالحة؛ أدخل من تاريخ وإلى تاريخ' }, 400);
        }
        body.periodType = ['daily', 'weekly', 'monthly', 'custom'].includes(String(body.periodType))
          ? body.periodType : (body.periodStart === body.periodEnd ? 'daily' : 'custom');
      }
    }
    const now =  new Date().toISOString();
    const rawId = body.id;
    const id = typeof rawId === 'string' && rawId.trim()
      ? rawId.trim()
      : rawId !== undefined && rawId !== null
      ? String(rawId)
      : `rec_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const data = {
      ...body,
      id,
      createdAt: typeof body.createdAt === 'string' ? body.createdAt : now,
      updatedAt: now,
    };
    await ensurePayloadColumns(db, realTable, data);
    const columns = await getTableColumns(db, realTable);
    if (columns.size === 0) throw new Error(`جدول ${realTable} غير موجود أو بلا أعمدة`);
    const safeData = filterDatabaseData(data, columns);
    const keys = Object.keys(safeData);
    if (keys.length === 0) return jsonResponse({ error: 'لا توجد حقول صالحة للحفظ' }, 400);
    const placeholders = keys.map(() => '?').join(', ');
    const values = keys.map((key) => safeData[key]);

    if (realTable === 'fuel_records' && body.providerName === 'الدريس' && body.importBatchId) {
      const updateKeys = keys.filter((key) => key !== 'id');
      await db.prepare(
        `INSERT INTO fuel_records (${keys.map((key) => `"${key}"`).join(', ')}) VALUES (${placeholders})
         ON CONFLICT(vehiclePlate, periodStart, periodEnd, fuelType, serviceType)
         WHERE providerName = 'الدريس' AND importBatchId IS NOT NULL
           AND vehiclePlate IS NOT NULL AND periodStart IS NOT NULL AND periodEnd IS NOT NULL
         DO UPDATE SET ${updateKeys.map((key) => `"${key}" = excluded."${key}"`).join(', ')}`
      ).bind(...values).run();
    } else if (realTable === 'freelancer_rentals') {
      const initialPaid = toHalalas(body.totalPaid);
      if (initialPaid && initialPaid > 0) {
        const details = `دفعة أولى للإيجار ${(initialPaid / 100).toFixed(2)} ر.س للعقد ${String(body.rentalNumber || id)}`;
        await db.batch([
          db.prepare(`INSERT INTO freelancer_rentals (${keys.map((key) => `"${key}"`).join(', ')}) VALUES (${placeholders})`).bind(...values),
          db.prepare(`INSERT INTO freelancer_payments
            (id, paymentNumber, rentalId, rentalNumber, payerType, payerId, payerName, payerPhone, payerIqama,
             amount, paymentDate, paymentMethod, referenceNumber, receivedById, receivedByName, receivedByRole,
             notes, accountingSource, createdAt, updatedAt)
            VALUES (?, ?, ?, ?, 'freelancer_driver', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'initial_rent', ?, ?)`)
            .bind(`initial-${id}`, `RCP-INIT-${id.slice(0, 16)}`, id, String(body.rentalNumber || ''),
              body.driverId, String(body.driverName || ''), String(body.driverPhone || ''), String(body.driverIqama || ''),
              initialPaid / 100, body.startDate, body.paymentMethod, String(body.paymentReference || ''),
              authUser.id, authUser.fullName || authUser.id, authUser.role, details, now, now),
          db.prepare(`INSERT INTO audit_logs (id, userId, userName, userRole, action, entityType, recordId, details, timestamp)
            VALUES (?, ?, ?, ?, 'INITIAL_RENT_COLLECTION', 'freelancer_payments', ?, ?, ?)`)
            .bind(`audit-initial-${id}`, authUser.id, authUser.fullName || authUser.id, authUser.role, `initial-${id}`, details, now),
        ]);
      } else {
        await db.prepare(`INSERT INTO freelancer_rentals (${keys.map((key) => `"${key}"`).join(', ')}) VALUES (${placeholders})`)
          .bind(...values).run();
      }
    } else if (realTable === 'drivers' && authUser.role === 'freelancer_manager') {
      const result = await db.prepare(
        `INSERT INTO drivers (${keys.map((key) => `"${key}"`).join(', ')}) SELECT ${placeholders}
         WHERE NOT EXISTS (SELECT 1 FROM drivers WHERE ${normalizedIdentityExpression('"iqamaNumber"')} = ?)`
      ).bind(...values, normalizeIdentityNumber(String(body.iqamaNumber))).run();
      if (!result.meta?.changes) return jsonResponse({ error: 'رقم الهوية مسجل مسبقاً؛ راجع مسؤول النظام' }, 409);
    } else if (realTable === 'driver_payrolls') {
      if (typeof body.driverId !== 'string' || !body.driverId.trim() ||
          typeof body.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(body.month) ||
          body.cashShortageDeduction === null || body.cashShortageDeduction === '' ||
          !Number.isFinite(Number(body.cashShortageDeduction)) ||
          body.violationDeduction === null || body.violationDeduction === '' ||
          !Number.isFinite(Number(body.violationDeduction)) ||
          body.advanceDeduction === null || body.advanceDeduction === '' ||
          !Number.isFinite(Number(body.advanceDeduction)) || Number(body.advanceDeduction) < 0 ||
          !Number.isFinite(Number(body.grossEarnings)) || !Number.isFinite(Number(body.totalDeductions))) {
        return jsonResponse({ error: 'بيانات السائق أو الشهر أو الاستقطاعات غير صالحة' }, 400);
      }
      if (['approved', 'paid'].includes(String(body.status)) &&
          Number(body.totalDeductions) + 0.001 < Number(body.advanceDeduction) + Number(body.cashShortageDeduction) + Number(body.violationDeduction)) {
        return jsonResponse({ error: 'إجمالي الاستقطاعات أقل من الاستقطاعات المرتبطة بالمسير' }, 409);
      }
      if (['approved', 'paid'].includes(String(body.status)) &&
          (Number(body.advanceDeduction) > 0 || Number(body.cashShortageDeduction) > 0 || Number(body.violationDeduction) > 0) &&
          Number(body.totalDeductions) > Number(body.grossEarnings)) {
        return jsonResponse({ error: 'لا يمكن اعتماد المسير: الاستقطاعات المرتبطة تتجاوز المستحقات. عالج المبلغ يدوياً أولاً.' }, 409);
      }
      const result = await db.prepare(
        `INSERT INTO driver_payrolls (${keys.map((key) => `"${key}"`).join(', ')})
         SELECT ${placeholders}
         WHERE NOT EXISTS (SELECT 1 FROM driver_payrolls WHERE driverId = ? AND month = ?)
           AND ABS(? - COALESCE((SELECT SUM(-difference) FROM cash_settlements
             WHERE driverId = ? AND substr(date, 1, 7) = ? AND status = 'approved' AND difference < 0), 0)) < 0.001
           AND ABS(? - COALESCE((SELECT SUM(amount) FROM violations
             WHERE driverId = ? AND substr(date, 1, 7) = ? AND status = 'unpaid'
               AND COALESCE(NULLIF(approvalStatus, ''), 'approved') = 'approved'), 0)) < 0.001`
      ).bind(...values, body.driverId, body.month, Number(body.cashShortageDeduction), body.driverId, body.month,
        Number(body.violationDeduction), body.driverId, body.month).run();
      if ((result.meta?.changes || 0) === 0) {
        return jsonResponse({ error: 'يوجد مسير لهذا السائق والشهر أو تغير عجز الكاش أو المخالفات. راجع المسير وأعد سحب الاستقطاعات.' }, 409);
      }
    } else if (realTable === 'cash_settlements' && body.status === 'approved' && Number(body.difference) < 0) {
      if (typeof body.driverId !== 'string' || !body.driverId.trim() ||
          typeof body.date !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])-\d{2}/.test(body.date)) {
        return jsonResponse({ error: 'السائق أو تاريخ تسوية الكاش غير صالح' }, 400);
      }
      const result = await db.prepare(
        `INSERT INTO cash_settlements (${keys.map((key) => `"${key}"`).join(', ')})
         SELECT ${placeholders}
         WHERE NOT EXISTS (SELECT 1 FROM driver_payrolls WHERE driverId = ? AND month = ? AND status = 'paid')`
      ).bind(...values, body.driverId, body.date.slice(0, 7)).run();
      if ((result.meta?.changes || 0) === 0) {
        return jsonResponse({ error: 'لا يمكن اعتماد عجز كاش لشهر تم صرف مسيره. تجب المعالجة المالية يدوياً.' }, 409);
      }
    } else if (realTable === 'violations' && body.status === 'unpaid') {
      if (typeof body.driverId !== 'string' || !body.driverId.trim() ||
          typeof body.date !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])-\d{2}/.test(body.date) ||
          !Number.isFinite(Number(body.amount)) || Number(body.amount) <= 0) {
        return jsonResponse({ error: 'بيانات المخالفة غير صالحة' }, 400);
      }
      const result = await db.prepare(
        `INSERT INTO violations (${keys.map((key) => `"${key}"`).join(', ')})
         SELECT ${placeholders}
         WHERE NOT EXISTS (SELECT 1 FROM driver_payrolls WHERE driverId = ? AND month = ? AND status = 'paid')`
      ).bind(...values, body.driverId, body.date.slice(0, 7)).run();
      if ((result.meta?.changes || 0) === 0) {
        return jsonResponse({ error: 'لا يمكن إضافة مخالفة غير مسددة لشهر تم صرف مسيره. تجب المعالجة المالية يدوياً.' }, 409);
      }
    } else if (['rider_performance_reports_3pl', 'delivery_quality_reports_3pl', 'rider_distance_reports_3pl'].includes(realTable)) {
      const conflictTarget = realTable === 'rider_distance_reports_3pl'
        ? 'riderId, recordDate, contractName'
        : 'riderId, periodStart, periodEnd, contractName';
      const updateKeys = keys.filter((key) => key !== 'id');
      const updateClause = updateKeys.map((key) => `"${key}" = excluded."${key}"`).join(', ');
      await db.prepare(
        `INSERT INTO ${realTable} (${keys.map((key) => `"${key}"`).join(', ')}) VALUES (${placeholders})
         ON CONFLICT(${conflictTarget}) DO UPDATE SET ${updateClause}`
      ).bind(...values).run();
    } else if (realTable === 'system_settings' || realTable === 'settings') {
      const updateClause = keys.filter((key) => key !== 'id').map((key) => `"${key}" = excluded."${key}"`).join(', ');
      await db.prepare(
        `INSERT INTO ${realTable} (${keys.map((key) => `"${key}"`).join(', ')}) VALUES (${placeholders})
         ON CONFLICT(id) DO UPDATE SET ${updateClause}`
      ).bind(...values).run();
    } else {
      await db.prepare(
        `INSERT INTO ${realTable} (${keys.map((key) => `"${key}"`).join(', ')}) VALUES (${placeholders})`
      ).bind(...values).run();
    }

    if (realTable === 'drivers' && ['fullName', 'iqamaNumber', 'photoUrl', 'iqamaDocUrl', 'licenseDocUrl',
      'medicalDocUrl', 'contractDocUrl', 'driverCardDocUrl', 'operationCardDocUrl', 'customDocs'].some((field) =>
        Object.prototype.hasOwnProperty.call(body, field))) {
      try {
        await syncDriverDocumentArchive(db, id, body, authUser.id);
      } catch (error) {
        console.error('Driver saved but document archive sync failed:', error);
        throw new Error('تم حفظ السائق لكن تعذرت مزامنة الأرشيف. راجع السجل الموجود قبل إعادة المحاولة.');
      }
    }

    return jsonResponse({ success: true, id, data: safeData }, 201);
  } catch (err) {
    return apiErrorResponse(subPath, err);
  }
}

export async function onRequestPut(context: any): Promise<Response> {
  const subPath = getSubPath(context.request);
  try {
    const authUser = await authenticateRequest(context.request, context.env);
    if (!authUser) return jsonResponse({ error: 'غير مصرح' }, 401);
    if (authUser.role === 'stakeholder') return jsonResponse({ error: 'صلاحية SH للعرض فقط، لا يمكن تنفيذ هذا الإجراء' }, 403);

    const segments = subPath.split('/');
    const realTable = resolveTableName(segments[0]);
    const recordId = segments[1];
    if (authUser.role === 'freelancer_manager' && !freelancerPathAllowed('PUT', subPath, realTable)) {
      return jsonResponse({ error: 'هذا الإجراء غير متاح لمسؤول الفريلانسر' }, 403);
    }
    if (!realTable) return jsonResponse({ error: 'جدول غير صالح' }, 400);
    if (realTable === 'driver_performance_records' && recordId && segments.length === 2) {
      const db = context.env?.DB as D1Database | undefined;
      if (!db) throw new Error('قاعدة البيانات غير متصلة');
      const body = await readJsonBody(context.request);
      if (body.platformId || body.contractId) {
        await ensureRuntimeTables(db, 'delivery_platforms');
        await ensureRuntimeTables(db, 'platform_contracts');
      }
      await updateDriverPerformanceRecord(db, authUser, decodeURIComponent(recordId), body);
      return jsonResponse({ success: true });
    }
    if (['driver_performance_records', 'driver_performance_settings', 'driver_performance_reports'].includes(realTable)) {
      return jsonResponse({ error: 'استخدم عمليات لوحة الأداء المعتمدة لتعديل البيانات' }, 403);
    }
    if (realTable === 'freelancer_entitlements' && recordId && segments.length === 2) {
      const db = context.env?.DB as D1Database | undefined;
      if (!db) throw new Error('قاعدة البيانات غير متصلة');
      const body = await readJsonBody(context.request);
      await updateFreelancerEntitlement(db, authUser, decodeURIComponent(recordId), body);
      return jsonResponse({ success: true, id: recordId });
    }
    if (['freelancer_entitlements', 'freelancer_entitlement_events', 'freelancer_payments'].includes(realTable)) {
      return jsonResponse({ error: 'لا يمكن تعديل السجلات المالية مباشرة' }, 403);
    }
    if (['payroll_deduction_items', 'payroll_deduction_payments', 'payroll_advance_allocations'].includes(realTable)) {
      return jsonResponse({ error: 'لا يمكن تعديل سجلات الاستقطاعات مباشرة' }, 403);
    }

    const db = context.env?.DB as D1Database | undefined;
    if (!db) throw new Error('قاعدة البيانات غير متصلة');
    if (realTable === 'official_letters') await ensureOfficialLettersTable(db);
    await ensureRuntimeTables(db, realTable);
    if (realTable === 'fuel_records') await ensureFuelAccounting(db);
    if (realTable === 'fuel_chips') {
      await ensureRuntimeTables(db, 'fuel_records');
      await ensureFuelAccounting(db);
    }
    if (realTable === 'driver_advances') {
      await ensurePayrollGuardSchema(db, 'advance');
      await validatePayrollSourceColumns(db, 'driver_advances');
    }
    if (realTable === 'violations' || realTable === 'cash_settlements') await ensurePayrollGuardSchema(db, 'source');

    const body = await readJsonBody(context.request);
    if (realTable === 'maintenance_records' && recordId) {
      const linkedMaintenance = await db.prepare('SELECT accidentId FROM maintenance_records WHERE id = ?')
        .bind(decodeURIComponent(recordId)).first<{ accidentId?: string | null }>();
      if (linkedMaintenance?.accidentId) {
        return jsonResponse({ error: 'سجل صيانة الحادث يُعدّل من شاشة الحوادث للحفاظ على تطابق التكاليف والمرحلة' }, 409);
      }
    }
    if (realTable === 'vehicles' && recordId && body.status && body.status !== 'accident') {
      await ensureAccidentWorkflowSchema(db);
      const openAccident = await db.prepare(`SELECT accidentNumber, id FROM accidents
        WHERE vehicleId = ? AND workflowStage <> 'approved' AND COALESCE(operationsApproved, 0) = 0 LIMIT 1`)
        .bind(decodeURIComponent(recordId)).first<{ accidentNumber?: string | null; id: string }>();
      if (openAccident) {
        return jsonResponse({
          error: `لا يمكن تغيير حالة المركبة أثناء الحادث المفتوح ${String(openAccident.accidentNumber || openAccident.id)}؛ أكمل الاعتماد من شاشة الحوادث`,
        }, 409);
      }
    }
    if (realTable === 'accidents') {
      if (!recordId) return jsonResponse({ error: 'معرف الحادث مفقود' }, 400);
      const accident = await saveAccidentWorkflow(db, authUser, body, decodeURIComponent(recordId));
      return jsonResponse({ success: true, id: accident.id, data: accident });
    }
    if (realTable === 'recycle_bin' && authUser.role !== 'admin') {
      return jsonResponse({ error: 'تعديل سلة المحذوفات متاح لمدير النظام فقط' }, 403);
    }
    if (realTable === 'rented_accounts' && (Object.prototype.hasOwnProperty.call(body, 'securityDeposit') ||
        (authUser.role === 'freelancer_manager' && ['originDriverId', 'originDriverName', 'originDriverIqama',
          'originDriverPhone', 'originDriverActivePlatform', 'isOriginSponsoredDriver'].some((key) => key in body)))) {
      const current = await db.prepare('SELECT * FROM rented_accounts WHERE id = ?').bind(recordId).first<Record<string, unknown>>();
      if (!current) return jsonResponse({ error: 'الحساب غير موجود' }, 404);
      if (Object.prototype.hasOwnProperty.call(body, 'securityDeposit') &&
          toHalalas(body.securityDeposit) !== toHalalas(current.securityDeposit ?? 0)) {
        return jsonResponse({ error: 'لا يمكن تغيير تأمين تاريخي من هذه الشاشة' }, 403);
      }
      if (authUser.role === 'freelancer_manager') {
        for (const field of ['originDriverId', 'originDriverName', 'originDriverIqama',
          'originDriverPhone', 'originDriverActivePlatform', 'isOriginSponsoredDriver']) {
          const incoming = typeof body[field] === 'boolean' ? Number(body[field]) : body[field];
          const fallback = field === 'isOriginSponsoredDriver' ? 0 : '';
          if (field in body && String(incoming ?? fallback) !== String(current[field] ?? fallback)) {
            return jsonResponse({ error: 'تعديل بيانات المندوب المكفول يتطلب مراجعة الإدارة' }, 403);
          }
        }
      }
    }
    if (realTable === 'freelancer_rentals' && [
      'id', 'rentalNumber', 'accountId', 'driverId', 'rentalType', 'rentAmount', 'billingCycle',
      'securityDeposit', 'totalBilled', 'totalPaid', 'paidAmount', 'balanceDue', 'paymentStatus', 'lastPaymentDate',
    ].some((field) => Object.prototype.hasOwnProperty.call(body, field))) {
      return jsonResponse({ error: 'لا يمكن تعديل بيانات العقد المالية أو المستفيد مباشرة؛ استخدم التحصيل المعتمد' }, 403);
    }
    if (authUser.role === 'freelancer_manager' && realTable === 'drivers' &&
        (!recordId || !(await validFreelancerDriverUpdate(db, decodeURIComponent(recordId), body)))) {
      return jsonResponse({ error: 'يسمح بتعديل بيانات الفريلانسر المرتبطة فقط' }, 403);
    }
    if (authUser.role === 'freelancer_manager' && realTable === 'notifications') {
      if (!recordId || !Object.keys(body).every((key) => ['isRead', 'updatedAt'].includes(key)) ||
          ![true, false, 0, 1].includes(body.isRead as boolean | number)) {
        return jsonResponse({ error: 'بيانات الإشعار غير صالحة' }, 403);
      }
      const result = await db.prepare(`UPDATE notifications SET isRead = ?
        WHERE id = ? AND (recipientId = ? OR targetRole = ?)`)
        .bind(body.isRead ? 1 : 0, decodeURIComponent(recordId), authUser.id, authUser.role).run();
      return result.meta?.changes ? jsonResponse({ success: true, id: recordId }) : jsonResponse({ error: 'الإشعار غير موجود' }, 404);
    }
    if (realTable === 'driver_payrolls') delete body.advanceAllocationsRecorded;
    if (realTable === 'fuel_chips' &&
        ['currentMonthSpent', 'currentDaySpent', 'fuelSpendMonth', 'fuelSpendDay', 'fuelVersion'].some((field) => Object.prototype.hasOwnProperty.call(body, field))) {
      return jsonResponse({ error: 'يُحدّث استهلاك بطاقة الوقود من سجلات الوقود فقط' }, 403);
    }
    const rawTargetId = recordId || body.id;
    if (rawTargetId === undefined || rawTargetId === null || String(rawTargetId).trim() === '') {
      return jsonResponse({ error: 'معرف السجل مفقود' }, 400);
    }
    const targetId = String(rawTargetId);
    let fuelCurrent: Record<string, unknown> | null = null;
    let guardLegacyFuelChip = false;
    if (realTable === 'fuel_records') {
      fuelCurrent = await db.prepare('SELECT * FROM fuel_records WHERE id = ?')
        .bind(targetId).first<Record<string, unknown>>();
      if (!fuelCurrent) return jsonResponse({ error: 'سجل الوقود غير موجود' }, 404);
      if (Object.prototype.hasOwnProperty.call(body, 'expectedUpdatedAt') &&
          body.expectedUpdatedAt !== (fuelCurrent.updatedAt ?? null)) {
        return jsonResponse({ error: 'تغير سجل الوقود منذ فتحه؛ يرجى تحديث البيانات' }, 409);
      }
      if (Object.prototype.hasOwnProperty.call(body, 'expectedFuelRevision') &&
          body.expectedFuelRevision !== Number(fuelCurrent.fuelRevision || 0)) {
        return jsonResponse({ error: 'تغير سجل الوقود منذ فتحه؛ يرجى تحديث البيانات' }, 409);
      }
      delete body.expectedUpdatedAt;
      delete body.expectedFuelRevision;
      delete body.fuelRevision;
      delete body.fuelAccountingVersion;
      if (Number(fuelCurrent.historicalRecorded || 0) === 1) {
        if (body.chipId || (body.historicalCardId && body.historicalCardId !== fuelCurrent.historicalCardId) ||
            (body.historicalRecorded !== undefined && body.historicalRecorded !== true && body.historicalRecorded !== 1) ||
            (body.driverId !== undefined && body.driverId !== fuelCurrent.driverId) ||
            (body.vehicleId !== undefined && body.vehicleId !== fuelCurrent.vehicleId) ||
            (body.date !== undefined && body.date !== fuelCurrent.date) ||
            (body.odometer !== undefined && Number(body.odometer) !== Number(fuelCurrent.odometer))) {
          return jsonResponse({ error: 'لا يمكن تغيير المندوب أو البطاقة أو المركبة أو يوم القيد أو العداد لسجل محتسب سابقاً؛ راجع السجل قبل إعادة إدخاله' }, 409);
        }
        delete body.historicalCardId;
        delete body.historicalRecorded;
        delete body.chipNumber;
        delete body.chipSystem;
      } else {
        if (body.historicalRecorded || body.historicalCardId) return jsonResponse({ error: 'لا يمكن تحويل سجل قائم إلى سجل محتسب سابقاً' }, 409);
        delete body.historicalRecorded;
        delete body.historicalCardId;
      }
      if (body.chipId === '') body.chipId = null;
      if (fuelCurrent.approvalStatus === 'approved') {
        return jsonResponse({ error: 'لا يمكن تعديل سجل الوقود بعد اعتماده النهائي' }, 409);
      }
      const approvalFields = ['approvalStatus', 'approvedById', 'approvedByName', 'approvedByRole', 'approvedAt'];
      const isApproval = approvalFields.some((field) => Object.prototype.hasOwnProperty.call(body, field));
      if (isApproval) {
        if (!['general_manager', 'operations_manager'].includes(authUser.role)) return jsonResponse({ error: 'اعتماد الوقود يتطلب صلاحية المدير العام أو مدير التشغيل' }, 403);
        if (body.approvalStatus !== 'approved' || Object.keys(body).some((field) => !['approvalStatus', 'updatedAt'].includes(field))) {
          return jsonResponse({ error: 'قرار اعتماد الوقود غير صالح' }, 400);
        }
        body.approvedById = authUser.id;
        body.approvedByName = authUser.fullName || (authUser.role === 'operations_manager' ? 'مدير التشغيل' : 'المدير العام');
        body.approvedByRole = authUser.role;
        body.approvedAt = new Date().toISOString();
      } else {
        ['createdById', 'createdByName', 'createdByRole', 'createdAt', 'fraudVerificationCode', 'transactionNumber', 'id']
          .forEach((field) => delete body[field]);
        const next = { ...fuelCurrent, ...body };
        if (!validFuelPeriod(next)) return jsonResponse({ error: 'فترة الوقود غير صالحة؛ حدد البداية والنهاية ويجب أن يطابق تاريخ القيد نهاية الفترة' }, 400);
        if (Number(fuelCurrent.historicalRecorded || 0) === 1 &&
            (typeof next.date !== 'string' || next.date.slice(0, 10) >= new Date().toISOString().slice(0, 10))) {
          return jsonResponse({ error: 'التسجيل دون خصم مخصص لعمليات سابقة لتاريخ اليوم فقط' }, 400);
        }
        if (next.periodStart && next.periodEnd) {
          body.quotaStatus = null;
          body.shiftId = '';
          body.isAbnormal = false;
        }
        if (typeof next.date !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])/.test(next.date) ||
            typeof next.driverId !== 'string' || !next.driverId.trim() ||
            typeof next.vehicleId !== 'string' || !next.vehicleId.trim() ||
            next.totalCost === null || next.totalCost === '' || !Number.isFinite(Number(next.totalCost)) || Number(next.totalCost) <= 0) {
          return jsonResponse({ error: 'بيانات سجل الوقود غير صالحة' }, 400);
        }
        if (Number(fuelCurrent.fuelAccountingVersion || 0) === 0 && !fuelCurrent.chipId &&
            (next.driverId !== fuelCurrent.driverId || (next.chipId || null) !== (fuelCurrent.chipId || null) ||
             next.date.slice(0, 10) !== String(fuelCurrent.date || '').slice(0, 10) ||
             Number(next.totalCost) !== Number(fuelCurrent.totalCost))) {
          const chipColumns = await getTableColumns(db, 'fuel_chips');
          if (chipColumns.has('driverId')) {
            guardLegacyFuelChip = true;
            const oldChip = await db.prepare('SELECT id FROM fuel_chips WHERE driverId = ? LIMIT 1')
              .bind(fuelCurrent.driverId).first();
            if (oldChip) return jsonResponse({ error: 'السجل قديم ولم تُحفظ بطاقته الأصلية؛ يجب أن يراجع المدير العام أو مدير التشغيل البطاقة والرصيد باستخدام إجراء تسوية السجل القديم قبل تعديل المبلغ أو المندوب أو يوم القيد' }, 409);
          }
        }
        if (next.chipId && (next.chipId !== fuelCurrent.chipId || next.driverId !== fuelCurrent.driverId)) {
          const chipColumns = await getTableColumns(db, 'fuel_chips');
          if (chipColumns.has('driverId')) {
            const chip = await db.prepare('SELECT driverId FROM fuel_chips WHERE id = ?').bind(next.chipId).first<{ driverId?: string }>();
            if (!chip || chip.driverId !== next.driverId) return jsonResponse({ error: 'بطاقة الوقود لا تتبع المندوب المحدد' }, 409);
          }
        }
        if (Object.prototype.hasOwnProperty.call(body, 'totalCost') || Object.prototype.hasOwnProperty.call(body, 'totalAmount')) {
          body.totalAmount = Number(next.totalCost);
        }
      }
    }
    const isAdvanceDecision = realTable === 'driver_advances' &&
      ['approvalStatus', 'approvedById', 'approvedByName', 'approvedByRole', 'approvedAt', 'rejectedById', 'rejectedByName', 'rejectedAt', 'rejectionReason']
        .some((field) => Object.prototype.hasOwnProperty.call(body, field));
    if (isAdvanceDecision) {
      if (authUser.role !== 'general_manager') {
        return jsonResponse({ error: 'اعتماد السلف أو رفضها يتطلب صلاحية المدير العام' }, 403);
      }
      if (body.approvalStatus !== 'approved' && body.approvalStatus !== 'rejected') {
        return jsonResponse({ error: 'قرار اعتماد السلفة غير صالح' }, 400);
      }
      const currentAdvance = await db.prepare(
        'SELECT approvalStatus FROM driver_advances WHERE id = ?'
      ).bind(targetId).first<{ approvalStatus?: string }>();
      if (!currentAdvance) return jsonResponse({ error: 'السلفة غير موجودة' }, 404);
      if ((currentAdvance.approvalStatus || 'approved') !== 'pending') {
        return jsonResponse({ error: 'تم اتخاذ قرار بشأن هذه السلفة مسبقاً' }, 409);
      }
      const decisionAt = new Date().toISOString();
      if (body.approvalStatus === 'approved') {
        body.status = 'active';
        body.disbursedDate = decisionAt.slice(0, 10);
        body.approvedById = authUser.id;
        body.approvedByName = authUser.fullName || 'المدير العام';
        body.approvedByRole = authUser.role;
        body.approvedAt = decisionAt;
        body.approvalNotes = '';
        ['rejectedById', 'rejectedByName', 'rejectedAt', 'rejectionReason'].forEach((field) => delete body[field]);
      } else {
        body.status = 'cancelled';
        body.rejectedById = authUser.id;
        body.rejectedByName = authUser.fullName || 'المدير العام';
        body.rejectedAt = decisionAt;
        body.rejectionReason = String(body.rejectionReason || '').slice(0, 500);
        ['approvedById', 'approvedByName', 'approvedByRole', 'approvedAt', 'approvalNotes'].forEach((field) => delete body[field]);
      }
    }
    let violationCurrent: Record<string, unknown> | null = null;
    let violationDetailsChanged = false;
    const violationDetailFields = ['driverId', 'vehicleId', 'violationType', 'violationNumber', 'date', 'time',
      'shiftId', 'shiftType', 'autoMatchedFromShift', 'amount'];
    if (realTable === 'violations') {
      violationCurrent = await db.prepare('SELECT * FROM violations WHERE id = ?')
        .bind(targetId).first<Record<string, unknown>>();
      if (!violationCurrent) return jsonResponse({ error: 'المخالفة غير موجودة' }, 404);
      violationDetailsChanged = violationDetailFields.some((field) => Object.prototype.hasOwnProperty.call(body, field) &&
        (field === 'amount' || field === 'autoMatchedFromShift'
          ? Number(body[field] ?? 0) !== Number(violationCurrent![field] ?? 0)
          : (body[field] ?? '') !== (violationCurrent![field] ?? '')));
      if (violationDetailsChanged && !['general_manager', 'operations_manager'].includes(authUser.role)) {
        return jsonResponse({ error: 'تعديل المخالفة يتطلب صلاحية الإدارة' }, 403);
      }
      const wantsApproval = Object.prototype.hasOwnProperty.call(body, 'approvalStatus');
      ['approvedById', 'approvedByName', 'approvedByRole', 'approvedAt'].forEach((field) => delete body[field]);
      if (wantsApproval) {
        if (authUser.role !== 'general_manager') return jsonResponse({ error: 'اعتماد المخالفة يتطلب صلاحية المدير العام' }, 403);
        if (body.approvalStatus !== 'approved' || Object.keys(body).some((field) => field !== 'approvalStatus')) {
          return jsonResponse({ error: 'قرار اعتماد المخالفة غير صالح' }, 400);
        }
        if ((violationCurrent.approvalStatus || 'approved') !== 'pending') {
          return jsonResponse({ error: 'المخالفة معتمدة مسبقاً' }, 409);
        }
        body.approvedById = authUser.id;
        body.approvedByName = authUser.fullName || 'المدير العام';
        body.approvedByRole = authUser.role;
        body.approvedAt = new Date().toISOString();
      } else if (violationDetailsChanged) {
        body.approvalStatus = 'pending';
        body.approvedById = null;
        body.approvedByName = null;
        body.approvedByRole = null;
        body.approvedAt = null;
      }
    }
    await ensurePayloadColumns(db, realTable, { ...body, updatedAt: new Date().toISOString() });
    const columns = await getTableColumns(db, realTable);
    if (columns.size === 0) throw new Error(`جدول ${realTable} غير موجود أو بلا أعمدة`);
    const safeData = filterDatabaseData({ ...body, updatedAt: new Date().toISOString() }, columns);
    delete safeData.id;
    if (fuelCurrent) safeData.fuelRevision = Number(fuelCurrent.fuelRevision || 0) + 1;
    const keys = Object.keys(safeData);
    if (keys.length === 0) return jsonResponse({ error: 'لا توجد حقول صالحة للتحديث' }, 400);

    const sets = keys.map((key) => `"${key}" = ?`).join(', ');
    const values = [...keys.map((key) => safeData[key]), targetId];
    let payrollGuard = '';
    if (realTable === 'fuel_chips' && Object.prototype.hasOwnProperty.call(body, 'driverId')) {
      const current = await db.prepare('SELECT driverId FROM fuel_chips WHERE id = ?')
        .bind(targetId).first<{ driverId?: string }>();
      if (!current) return jsonResponse({ error: 'بطاقة الوقود غير موجودة' }, 404);
      if (body.driverId !== current.driverId) {
        payrollGuard = ` AND driverId IS ? AND NOT EXISTS (SELECT 1 FROM fuel_records
          WHERE driverId = fuel_chips.driverId AND COALESCE(chipId, '') = '' AND COALESCE(fuelAccountingVersion, 0) = 0)`;
        values.push(current.driverId ?? null);
      }
    }
    if (fuelCurrent) {
      payrollGuard = " AND COALESCE(NULLIF(approvalStatus, ''), 'pending') = 'pending'";
      payrollGuard += ' AND COALESCE(fuelRevision, 0) = ?';
      values.push(Number(fuelCurrent.fuelRevision || 0));
      if (Object.prototype.hasOwnProperty.call(fuelCurrent, 'updatedAt')) {
        payrollGuard += ' AND updatedAt IS ?';
        values.push(fuelCurrent.updatedAt);
      }
      if (guardLegacyFuelChip) {
        payrollGuard += ' AND NOT EXISTS (SELECT 1 FROM fuel_chips WHERE driverId = fuel_records.driverId)';
      }
    }
    if (realTable === 'driver_advances') {
      const current = await db.prepare(`SELECT driverId, amount, repaidAmount, remainingAmount, status,
        monthlyInstallment, requestDate, disbursedDate, approvedAt, approvalStatus FROM driver_advances WHERE id = ?`)
        .bind(targetId).first<Record<string, unknown>>();
      if (!current) return jsonResponse({ error: 'السلفة غير موجودة' }, 404);
      const fields = ['driverId', 'amount', 'repaidAmount', 'remainingAmount', 'status',
        'monthlyInstallment', 'requestDate', 'disbursedDate', 'approvedAt', 'approvalStatus'];
      const numericFields = new Set(['amount', 'repaidAmount', 'remainingAmount', 'monthlyInstallment']);
      const touched = fields.filter((field) => Object.prototype.hasOwnProperty.call(safeData, field));
      const changed = touched.some((field) => numericFields.has(field)
        ? Number(safeData[field]) !== Number(current[field])
        : safeData[field] !== current[field]);
      if (touched.length > 0) {
        payrollGuard = fields.map((field) => ` AND "${field}" IS ?`).join('');
        values.push(...fields.map((field) => current[field]));
      }
      if (changed) {
        payrollGuard += ` AND NOT EXISTS (SELECT 1 FROM payroll_advance_allocations WHERE advanceId = ?)
          AND NOT EXISTS (SELECT 1 FROM payroll_deduction_items WHERE kind = 'advance' AND sourceId = ?)`;
        values.push(targetId, targetId);
      }
    }
    if (realTable === 'violations') {
      const current = violationCurrent as { driverId: string; date: string; status: string; amount: number; approvalStatus: string | null };
      if (!current) return jsonResponse({ error: 'المخالفة غير موجودة' }, 404);
      if (['driverId', 'date', 'status', 'amount'].some((field) =>
        Object.prototype.hasOwnProperty.call(body, field) && body[field] === null)) {
        return jsonResponse({ error: 'بيانات المخالفة غير صالحة' }, 400);
      }
      const next = {
        driverId: body.driverId ?? current.driverId,
        date: body.date ?? current.date,
        status: body.status ?? current.status,
        amount: body.amount ?? current.amount,
      };
      const changed = violationDetailsChanged || next.driverId !== current.driverId || next.date !== current.date ||
        next.status !== current.status || Number(next.amount) !== Number(current.amount) ||
        Object.prototype.hasOwnProperty.call(body, 'approvalStatus');
      if (changed) {
        if (typeof next.driverId !== 'string' || !next.driverId.trim() || typeof next.date !== 'string' ||
            !/^\d{4}-(0[1-9]|1[0-2])-\d{2}/.test(next.date) ||
            !['unpaid', 'paid', 'under_appeal', 'disputed'].includes(String(next.status)) ||
            !Number.isFinite(Number(next.amount)) || Number(next.amount) <= 0) {
          return jsonResponse({ error: 'بيانات المخالفة غير صالحة' }, 400);
        }
        payrollGuard = ' AND driverId IS ? AND date IS ? AND status IS ? AND amount IS ? AND approvalStatus IS ?';
        values.push(current.driverId, current.date, current.status, current.amount, current.approvalStatus);
        for (const field of violationDetailFields.filter((name) =>
          columns.has(name) && !['driverId', 'date', 'amount'].includes(name))) {
          payrollGuard += ` AND "${field}" IS ?`;
          values.push(violationCurrent![field]);
        }
        const paymentStatusOnly = !violationDetailsChanged && !Object.prototype.hasOwnProperty.call(body, 'approvalStatus') &&
          next.driverId === current.driverId && next.date === current.date &&
          Number(next.amount) === Number(current.amount) &&
          ((current.status === 'unpaid' && next.status === 'paid') ||
           (current.status === 'paid' && next.status === 'unpaid'));
        if (paymentStatusOnly && current.status === 'paid' && authUser.role !== 'general_manager') {
          return jsonResponse({ error: 'تصحيح حالة سداد المخالفة يتطلب صلاحية المدير العام' }, 403);
        }
        if (!paymentStatusOnly) {
          payrollGuard += " AND NOT EXISTS (SELECT 1 FROM payroll_deduction_items WHERE kind = 'violation' AND sourceId = ?)";
          values.push(targetId);
        }
        if (!paymentStatusOnly && current.status === 'unpaid') {
          payrollGuard += " AND NOT EXISTS (SELECT 1 FROM driver_payrolls WHERE driverId = ? AND month = ? AND status = 'paid')";
          values.push(current.driverId, current.date.slice(0, 7));
        }
        if (!paymentStatusOnly && next.status === 'unpaid') {
          payrollGuard += " AND NOT EXISTS (SELECT 1 FROM driver_payrolls WHERE driverId = ? AND month = ? AND status = 'paid')";
          values.push(next.driverId, next.date.slice(0, 7));
        }
      }
    }
    if (realTable === 'cash_settlements') {
      const current = await db.prepare('SELECT driverId, date, status, difference FROM cash_settlements WHERE id = ?')
        .bind(targetId).first<{ driverId: string; date: string; status: string; difference: number }>();
      if (!current) return jsonResponse({ error: 'تصفية الكاش غير موجودة' }, 404);
      const next = {
        driverId: body.driverId ?? current.driverId,
        date: body.date ?? current.date,
        status: body.status ?? current.status,
        difference: body.difference ?? current.difference,
      };
      const changed = next.driverId !== current.driverId || next.date !== current.date ||
        next.status !== current.status || Number(next.difference) !== Number(current.difference);
      if (changed) {
        if (typeof next.driverId !== 'string' || !next.driverId.trim() || typeof next.date !== 'string' ||
            !/^\d{4}-(0[1-9]|1[0-2])-\d{2}/.test(next.date) || !Number.isFinite(Number(next.difference))) {
          return jsonResponse({ error: 'بيانات تصفية الكاش غير صالحة' }, 400);
        }
        payrollGuard = ' AND driverId IS ? AND date IS ? AND status IS ? AND difference IS ?';
        values.push(current.driverId, current.date, current.status, current.difference);
        payrollGuard += " AND NOT EXISTS (SELECT 1 FROM payroll_deduction_items WHERE kind = 'cash' AND sourceId = ?)";
        values.push(targetId);
        if (current.status === 'approved' && Number(current.difference) < 0) {
          payrollGuard += " AND NOT EXISTS (SELECT 1 FROM driver_payrolls WHERE driverId = ? AND month = ? AND status = 'paid')";
          values.push(current.driverId, current.date.slice(0, 7));
        }
        if (next.status === 'approved' && Number(next.difference) < 0) {
          payrollGuard += " AND NOT EXISTS (SELECT 1 FROM driver_payrolls WHERE driverId = ? AND month = ? AND status = 'paid')";
          values.push(next.driverId, next.date.slice(0, 7));
        }
      }
    }
    if (realTable === 'driver_payrolls') {
      const current = await db.prepare('SELECT driverId, month, status, advanceDeduction, cashShortageDeduction, violationDeduction, grossEarnings, totalDeductions FROM driver_payrolls WHERE id = ?')
        .bind(targetId).first<{ driverId: string; month: string; status: string; advanceDeduction: number; cashShortageDeduction: number; violationDeduction: number; grossEarnings: number; totalDeductions: number }>();
      if (!current) return jsonResponse({ error: 'المسير غير موجود' }, 404);
      const driverId = body.driverId ?? current.driverId;
      const month = body.month ?? current.month;
      const shortage = body.cashShortageDeduction ?? current.cashShortageDeduction;
      const advanceDeduction = body.advanceDeduction ?? current.advanceDeduction;
      const violationDeduction = body.violationDeduction ?? current.violationDeduction;
      const status = body.status ?? current.status;
      const gross = body.grossEarnings ?? current.grossEarnings;
      const deductions = body.totalDeductions ?? current.totalDeductions;
      if (typeof driverId !== 'string' || !driverId.trim() || typeof month !== 'string' ||
          !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !Number.isFinite(Number(shortage)) || !Number.isFinite(Number(advanceDeduction)) ||
          Number(advanceDeduction) < 0 || !Number.isFinite(Number(violationDeduction)) ||
          !Number.isFinite(Number(gross)) || !Number.isFinite(Number(deductions))) {
        return jsonResponse({ error: 'بيانات السائق أو الشهر أو عجز الكاش غير صالحة' }, 400);
      }
      if (current.status !== 'paid' && ['approved', 'paid'].includes(String(status)) &&
          Number(deductions) + 0.001 < Number(advanceDeduction) + Number(shortage) + Number(violationDeduction)) {
        return jsonResponse({ error: 'إجمالي الاستقطاعات أقل من الاستقطاعات المرتبطة بالمسير' }, 409);
      }
      if (current.status !== 'paid' && ['approved', 'paid'].includes(String(status)) &&
          (Number(advanceDeduction) > 0 || Number(shortage) > 0 || Number(violationDeduction) > 0) && Number(deductions) > Number(gross)) {
        return jsonResponse({ error: 'لا يمكن اعتماد المسير: الاستقطاعات المرتبطة تتجاوز المستحقات. عالج المبلغ يدوياً أولاً.' }, 409);
      }
      if (current.status === 'paid' && (driverId !== current.driverId || month !== current.month ||
          Number(shortage) !== Number(current.cashShortageDeduction) ||
          Number(advanceDeduction) !== Number(current.advanceDeduction) ||
          Number(violationDeduction) !== Number(current.violationDeduction) ||
          (body.status !== undefined && body.status !== 'paid'))) {
        return jsonResponse({ error: 'لا يمكن تغيير السائق أو الشهر أو الحالة أو استقطاعات السلف والكاش والمخالفات في مسير مدفوع' }, 409);
      }
      payrollGuard = ` AND driverId IS ? AND month IS ? AND status IS ? AND advanceDeduction IS ? AND cashShortageDeduction IS ? AND violationDeduction IS ?
        AND grossEarnings IS ? AND totalDeductions IS ?
        AND NOT EXISTS (SELECT 1 FROM driver_payrolls p WHERE p.driverId = ? AND p.month = ? AND p.id <> ?)`;
      values.push(current.driverId, current.month, current.status, current.advanceDeduction, current.cashShortageDeduction, current.violationDeduction,
        current.grossEarnings, current.totalDeductions, driverId, month, targetId);
      if (current.status !== 'paid') {
        payrollGuard += ` AND ABS(? - COALESCE((SELECT SUM(-difference) FROM cash_settlements
          WHERE driverId = ? AND substr(date, 1, 7) = ? AND status = 'approved' AND difference < 0), 0)) < 0.001`;
        values.push(Number(shortage), driverId, month);
        payrollGuard += ` AND ABS(? - COALESCE((SELECT SUM(amount) FROM violations
          WHERE driverId = ? AND substr(date, 1, 7) = ? AND status = 'unpaid'
            AND COALESCE(NULLIF(approvalStatus, ''), 'approved') = 'approved'), 0)) < 0.001`;
        values.push(Number(violationDeduction), driverId, month);
      }
    }
    const updateResult = await db.prepare(
      `UPDATE ${realTable} SET ${sets} WHERE id = ?${isAdvanceDecision ? " AND approvalStatus = 'pending'" : ''}${payrollGuard}`
    ).bind(...values).run();
    if (isAdvanceDecision && (updateResult.meta?.changes || 0) === 0) {
      return jsonResponse({ error: 'تم اتخاذ قرار بشأن هذه السلفة مسبقاً' }, 409);
    }
    if (realTable === 'driver_payrolls' && (updateResult.meta?.changes || 0) === 0) {
      return jsonResponse({ error: 'يوجد مسير آخر لهذا السائق والشهر أو تغير عجز الكاش أو المخالفات. راجع المسير وأعد سحب الاستقطاعات.' }, 409);
    }
    if (realTable === 'cash_settlements' && (updateResult.meta?.changes || 0) === 0) {
      return jsonResponse({ error: 'تغير السند أو تم صرف مسير هذا الشهر. لا يمكن تعديل العجز المعتمد قبل المعالجة المالية.' }, 409);
    }
    if (realTable === 'violations' && (updateResult.meta?.changes || 0) === 0) {
      return jsonResponse({ error: 'تغيرت المخالفة أو صُرف مسير الشهر. تجب المعالجة المالية قبل تعديلها.' }, 409);
    }
    if (realTable === 'driver_advances' && (updateResult.meta?.changes || 0) === 0) {
      return jsonResponse({ error: 'تغيرت السلفة أو ارتبطت بأقساط مصروفة؛ راجعها قبل تعديل الرصيد أو الجدول.' }, 409);
    }
    if (realTable === 'fuel_records' && (updateResult.meta?.changes || 0) === 0) {
      return jsonResponse({ error: 'تغير السجل أو تم اعتماده؛ يرجى تحديث البيانات' }, 409);
    }
    if (realTable === 'fuel_chips' && (updateResult.meta?.changes || 0) === 0) {
      return jsonResponse({ error: 'تغيرت البطاقة أو توجد سجلات قديمة تتطلب مراجعة رصيدها قبل تغيير المندوب' }, 409);
    }
    if (updateResult.meta?.changes === 0) {
      return jsonResponse({ error: 'السجل المراد تحديثه غير موجود' }, 404);
    }

    if (realTable === 'drivers' && ['fullName', 'iqamaNumber', 'photoUrl', 'iqamaDocUrl', 'licenseDocUrl',
      'medicalDocUrl', 'contractDocUrl', 'driverCardDocUrl', 'operationCardDocUrl', 'customDocs'].some((field) =>
        Object.prototype.hasOwnProperty.call(body, field))) {
      const currentDriver = await db.prepare('SELECT * FROM drivers WHERE id = ?').bind(targetId).first<Record<string, unknown>>();
      try {
        await syncDriverDocumentArchive(db, targetId, { ...currentDriver, ...body }, authUser.id);
      } catch (error) {
        console.error('Driver updated but document archive sync failed:', error);
        throw new Error('تم تحديث السائق لكن تعذرت مزامنة الأرشيف. راجع السجل الموجود قبل إعادة المحاولة.');
      }
    }

    return jsonResponse({ success: true, id: targetId });
  } catch (err) {
    return apiErrorResponse(subPath, err);
  }
}

export async function onRequestDelete(context: any): Promise<Response> {
  const subPath = getSubPath(context.request);
  try {
    const authUser = await authenticateRequest(context.request, context.env);
    if (!authUser) return jsonResponse({ error: 'غير مصرح' }, 401);
    if (authUser.role === 'stakeholder') return jsonResponse({ error: 'صلاحية SH للعرض فقط، لا يمكن تنفيذ هذا الإجراء' }, 403);
    if (authUser.role === 'freelancer_manager') return jsonResponse({ error: 'الحذف غير متاح لمسؤول الفريلانسر' }, 403);

    const segments = subPath.split('/');
    const realTable = resolveTableName(segments[0]);
    const recordId = segments[1];
    if (!realTable || !recordId) return jsonResponse({ error: 'طلب غير صالح' }, 400);
    if (realTable === 'driver_performance_records' && segments.length === 2) {
      const revision = new URL(context.request.url).searchParams.get('expectedRevision');
      if (revision === null || !/^\d+$/.test(revision)) {
        return jsonResponse({ error: 'إصدار السجل غير صالح؛ حدّث البيانات' }, 400);
      }
      const db = context.env?.DB as D1Database | undefined;
      if (!db) throw new Error('قاعدة البيانات غير متصلة');
      await deleteDriverPerformanceRecord(db, authUser, decodeURIComponent(recordId), Number(revision));
      return jsonResponse({ success: true });
    }
    if (realTable === 'driver_performance_reports' && segments.length === 2) {
      const db = context.env?.DB as D1Database | undefined;
      if (!db) throw new Error('قاعدة البيانات غير متصلة');
      await deleteDriverPerformanceReport(db, authUser, decodeURIComponent(recordId));
      return jsonResponse({ success: true });
    }
    if (['driver_performance_records', 'driver_performance_settings', 'driver_performance_reports'].includes(realTable)) {
      return jsonResponse({ error: 'استخدم عمليات لوحة الأداء المعتمدة لحذف البيانات' }, 403);
    }
    if (['freelancer_entitlements', 'freelancer_entitlement_events', 'freelancer_payments'].includes(realTable)) {
      return jsonResponse({ error: 'لا يمكن حذف السجلات المالية؛ تواصل مع الإدارة المالية للمراجعة' }, 403);
    }
    if (['payroll_deduction_items', 'payroll_deduction_payments', 'payroll_advance_allocations'].includes(realTable)) {
      return jsonResponse({ error: 'لا يمكن حذف سجلات الاستقطاعات' }, 403);
    }

    const db = context.env?.DB as D1Database | undefined;
    if (!db) throw new Error('قاعدة البيانات غير متصلة');
    if (realTable === 'maintenance_records') {
      const linkedMaintenance = await db.prepare('SELECT accidentId FROM maintenance_records WHERE id = ?')
        .bind(decodeURIComponent(recordId)).first<{ accidentId?: string | null }>();
      if (linkedMaintenance?.accidentId) {
        return jsonResponse({ error: 'لا يمكن حذف سجل صيانة مرتبط بحادث؛ حدّث أو احذف مسار الحادث نفسه' }, 409);
      }
    }
    if (realTable === 'recycle_bin' && authUser.role !== 'admin') {
      await ensureRecycleBinSchema(db);
      const cleanup = await db.prepare(`DELETE FROM recycle_bin WHERE id = ? AND deletedByUserId = ?
        AND originalCollection NOT IN ('driver_performance_records', 'driver_performance_reports')`)
        .bind(recordId, authUser.id).run();
      if (!cleanup.meta?.changes) return jsonResponse({ error: 'لا يمكن حذف هذا العنصر من سلة المحذوفات' }, 403);
      return jsonResponse({ success: true });
    }
    if (realTable === 'official_letters') await ensureOfficialLettersTable(db);
    await ensureRuntimeTables(db, realTable);
    if (realTable === 'drivers' || realTable === 'vehicles') {
      const referenceFields: Record<string, string[]> = realTable === 'drivers'
        ? {
            vehicles: ['currentDriverId', 'assignedDriverId', 'dayDriverId', 'nightDriverId'],
            vehicle_shifts: ['driverId', 'handoverToDriverId'],
            attendance: ['userId', 'driverId'],
            leaves: ['driverId'],
            fuel_records: ['driverId'],
            fuel_chips: ['driverId'],
            maintenance_records: ['driverId'],
            accidents: ['driverId'],
            violations: ['driverId'],
            driver_payrolls: ['driverId'],
            driver_advances: ['driverId'],
            cash_settlements: ['driverId'],
            freelancer_rentals: ['driverId'],
            documents: ['ownerId', 'entityId'],
          }
        : {
            drivers: ['assignedVehicleId'],
            vehicle_shifts: ['vehicleId'],
            attendance: ['vehicleId'],
            fuel_records: ['vehicleId'],
            fuel_chips: ['vehicleId'],
            maintenance_records: ['vehicleId'],
            accidents: ['vehicleId'],
            violations: ['vehicleId'],
            documents: ['ownerId', 'entityId'],
          };
      const referencedIn: string[] = [];
      for (const [table, fields] of Object.entries(referenceFields)) {
        const columns = await getTableColumns(db, table);
        const present = fields.filter((field) => columns.has(field));
        if (!present.length) continue;
        const exists = await db.prepare(
          `SELECT 1 FROM ${table} WHERE ${present.map((field) => `"${field}" = ?`).join(' OR ')} LIMIT 1`
        ).bind(...present.map(() => recordId)).first();
        if (exists) referencedIn.push(table);
      }
      if (referencedIn.length) {
        return jsonResponse({
          error: `لا يمكن حذف السجل لارتباطه ببيانات في: ${referencedIn.join(', ')}`
        }, 409);
      }
    }
    if (realTable === 'fuel_records') await ensureFuelAccounting(db);
    if (realTable === 'fuel_chips') {
      await ensureRuntimeTables(db, 'fuel_records');
      await ensureFuelAccounting(db);
    }
    if (realTable === 'driver_advances') await ensurePayrollGuardSchema(db, 'advance');
    if (realTable === 'violations' || realTable === 'cash_settlements') await ensurePayrollGuardSchema(db, 'source');
    if (realTable === 'freelancer_rentals') {
      await ensureFreelancerAccountingSchema(db);
      const result = await db.prepare(`DELETE FROM freelancer_rentals WHERE id = ?
        AND NOT EXISTS (SELECT 1 FROM freelancer_entitlements WHERE rentalId = freelancer_rentals.id)
        AND NOT EXISTS (SELECT 1 FROM freelancer_payments WHERE rentalId = freelancer_rentals.id)`).bind(recordId).run();
      if (!result.meta?.changes) return jsonResponse({ error: 'لا يمكن حذف عقد مرتبط بسند تحصيل أو مستحق؛ راجع الإدارة المالية' }, 409);
    } else if (realTable === 'rented_accounts' && (await getTableColumns(db, 'freelancer_rentals')).has('accountId')) {
      const result = await db.prepare(`DELETE FROM rented_accounts WHERE id = ?
        AND NOT EXISTS (SELECT 1 FROM freelancer_rentals WHERE accountId = rented_accounts.id)`).bind(recordId).run();
      if (!result.meta?.changes) return jsonResponse({ error: 'لا يمكن حذف حساب مرتبط بعقد فريلانسر' }, 409);
    } else if (realTable === 'driver_payrolls') {
      const current = await db.prepare('SELECT status FROM driver_payrolls WHERE id = ?')
        .bind(recordId).first<{ status: string }>();
      if (current?.status === 'paid') return jsonResponse({ error: 'لا يمكن حذف مسير مدفوع' }, 409);
      const result = await db.prepare("DELETE FROM driver_payrolls WHERE id = ? AND status <> 'paid'")
        .bind(recordId).run();
      if ((result.meta?.changes || 0) === 0 && current) return jsonResponse({ error: 'تعذر حذف المسير بعد تغيير حالته' }, 409);
    } else if (realTable === 'fuel_records') {
      if (!['general_manager', 'operations_manager'].includes(authUser.role)) return jsonResponse({ error: 'حذف الوقود يتطلب صلاحية المدير العام أو مدير التشغيل' }, 403);
      const current = await db.prepare('SELECT driverId, chipId, fuelAccountingVersion FROM fuel_records WHERE id = ?')
        .bind(recordId).first<{ driverId?: string; chipId?: string; fuelAccountingVersion?: number }>();
      if (current && !current.fuelAccountingVersion && !current.chipId) {
        const chipColumns = await getTableColumns(db, 'fuel_chips');
        if (chipColumns.has('driverId') && await db.prepare('SELECT id FROM fuel_chips WHERE driverId = ? LIMIT 1').bind(current.driverId).first()) {
          return jsonResponse({ error: 'السجل قديم ولم تُحفظ بطاقته الأصلية؛ يلزم مراجعة رصيد البطاقة قبل الحذف' }, 409);
        }
      }
      const chipColumns = await getTableColumns(db, 'fuel_chips');
      const legacyGuard = chipColumns.has('driverId')
        ? " AND (COALESCE(fuelAccountingVersion, 0) <> 0 OR COALESCE(chipId, '') <> '' OR NOT EXISTS (SELECT 1 FROM fuel_chips WHERE driverId = fuel_records.driverId))"
        : '';
      const result = await db.prepare(
        `DELETE FROM fuel_records WHERE id = ?${legacyGuard}`
      ).bind(recordId).run();
      if ((result.meta?.changes || 0) === 0) {
        return jsonResponse({ error: 'السجل غير موجود أو لا يمكن حذفه' }, 404);
      }
    } else if (realTable === 'fuel_chips') {
      if (!['general_manager', 'operations_manager'].includes(authUser.role)) return jsonResponse({ error: 'حذف بطاقة الوقود يتطلب صلاحية المدير العام أو مدير التشغيل' }, 403);
      const result = await db.prepare(
        `DELETE FROM fuel_chips WHERE id = ? AND NOT EXISTS (SELECT 1 FROM fuel_records
          WHERE chipId = fuel_chips.id OR (driverId = fuel_chips.driverId
            AND COALESCE(chipId, '') = '' AND COALESCE(fuelAccountingVersion, 0) = 0))`
      ).bind(recordId).run();
      if ((result.meta?.changes || 0) === 0) {
        return jsonResponse({ error: 'لا يمكن حذف بطاقة مرتبطة بسجلات وقود، أو أن البطاقة غير موجودة' }, 409);
      }
    } else if (realTable === 'driver_advances') {
      const result = await db.prepare(`DELETE FROM driver_advances WHERE id = ?
        AND NOT EXISTS (SELECT 1 FROM payroll_advance_allocations WHERE advanceId = ?)
        AND NOT EXISTS (SELECT 1 FROM payroll_deduction_items WHERE kind = 'advance' AND sourceId = ?)`)
        .bind(recordId, recordId, recordId).run();
      if ((result.meta?.changes || 0) === 0) {
        const current = await db.prepare('SELECT id FROM driver_advances WHERE id = ?').bind(recordId).first();
        if (current) return jsonResponse({ error: 'لا يمكن حذف سلفة مرتبطة بأقساط مصروفة' }, 409);
      }
    } else if (realTable === 'violations') {
      if (authUser.role !== 'general_manager') return jsonResponse({ error: 'حذف المخالفة يتطلب صلاحية المدير العام' }, 403);
      const result = await db.prepare(`DELETE FROM violations WHERE id = ?
        AND NOT EXISTS (SELECT 1 FROM payroll_deduction_items WHERE kind = 'violation' AND sourceId = violations.id)
        AND NOT (status = 'unpaid' AND EXISTS
          (SELECT 1 FROM driver_payrolls WHERE driverId = violations.driverId
            AND month = substr(violations.date, 1, 7) AND status = 'paid'))`).bind(recordId).run();
      if ((result.meta?.changes || 0) === 0) {
        const current = await db.prepare('SELECT id FROM violations WHERE id = ?').bind(recordId).first();
        if (current) return jsonResponse({ error: 'لا يمكن حذف مخالفة مرتبطة بمسير مصروف أو استقطاع مثبت' }, 409);
      }
    } else if (realTable === 'cash_settlements') {
      const result = await db.prepare(`DELETE FROM cash_settlements WHERE id = ?
        AND NOT EXISTS (SELECT 1 FROM payroll_deduction_items WHERE kind = 'cash' AND sourceId = cash_settlements.id)
        AND NOT (status = 'approved' AND difference < 0 AND EXISTS
          (SELECT 1 FROM driver_payrolls WHERE driverId = cash_settlements.driverId
            AND month = substr(cash_settlements.date, 1, 7) AND status = 'paid'))`).bind(recordId).run();
      if ((result.meta?.changes || 0) === 0) {
        const current = await db.prepare('SELECT id FROM cash_settlements WHERE id = ?').bind(recordId).first();
        if (current) return jsonResponse({ error: 'لا يمكن حذف عجز معتمد لشهر تم صرف مسيره' }, 409);
      }
    } else if (realTable === 'drivers') {
      if (!['general_manager', 'operations_manager'].includes(authUser.role)) return jsonResponse({ error: 'حذف السائق يتطلب صلاحية المدير العام أو مدير التشغيل' }, 403);
      const rentalColumns = await getTableColumns(db, 'freelancer_rentals');
      if (rentalColumns.has('driverId')) {
        const result = await db.prepare(`DELETE FROM drivers WHERE id = ?
          AND NOT EXISTS (SELECT 1 FROM freelancer_rentals WHERE driverId = drivers.id)`).bind(recordId).run();
        if (!result.meta?.changes) {
          const current = await db.prepare('SELECT id FROM drivers WHERE id = ?').bind(recordId).first();
          if (current) return jsonResponse({ error: 'لا يمكن حذف سائق مرتبط بعقد فريلانسر؛ راجع العقد أولاً' }, 409);
        }
      } else {
        await db.prepare('DELETE FROM drivers WHERE id = ?').bind(recordId).run();
      }
    } else {
      await db.prepare(`DELETE FROM ${realTable} WHERE id = ?`).bind(recordId).run();
    }

    return jsonResponse({ success: true });
  } catch (err) {
    return apiErrorResponse(subPath, err);
  }
}
