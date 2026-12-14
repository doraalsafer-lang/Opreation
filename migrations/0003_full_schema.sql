-- Full idempotent FleetOps / Durrat Al-Safeer D1 schema.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, iqamaNumber TEXT, username TEXT, fullName TEXT, email TEXT, jobTitle TEXT,
  phone TEXT, role TEXT DEFAULT 'admin', branchId TEXT, status TEXT DEFAULT 'active', password TEXT,
  isTemporaryPassword INTEGER DEFAULT 1, avatarUrl TEXT, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY, userId TEXT, userName TEXT, userRole TEXT, action TEXT, entityType TEXT,
  recordId TEXT, details TEXT, timestamp TEXT, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY, title TEXT, docType TEXT, documentType TEXT, ownerType TEXT, ownerId TEXT,
  entityId TEXT, entityType TEXT, category TEXT, referenceNumber TEXT, fileUrl TEXT, fileName TEXT,
  fileType TEXT, uploadedAt TEXT, uploadedById TEXT, department TEXT, platformRevenueId TEXT,
  platformName TEXT, amount REAL, issueDate TEXT, expiryDate TEXT, status TEXT, metadata TEXT,
  notes TEXT, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS branches (
  id TEXT PRIMARY KEY, name TEXT, city TEXT, managerName TEXT, phone TEXT,
  status TEXT DEFAULT 'active', createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS drivers (
  id TEXT PRIMARY KEY, fullName TEXT, iqamaNumber TEXT, riderId TEXT, phone TEXT, nationality TEXT, gender TEXT, birthDate TEXT,
  iqamaExpiryDate TEXT, licenseNumber TEXT, licenseType TEXT, licenseExpiryDate TEXT, address TEXT,
  photoUrl TEXT, avatar TEXT, iqamaDocUrl TEXT, licenseDocUrl TEXT, medicalDocUrl TEXT,
  contractDocUrl TEXT, driverCardDocUrl TEXT, operationCardDocUrl TEXT, customDocs TEXT,
  platformId TEXT, branchId TEXT, supervisorId TEXT, assignedVehicleId TEXT, vehiclePlate TEXT,
  dutyStatus TEXT, status TEXT DEFAULT 'active', employmentType TEXT, primaryPlatform TEXT,
  autoGenerateFreelanceAccounts INTEGER, rentedAccountId TEXT, rentedAccountCode TEXT,
  supervisorPackageId TEXT, startDate TEXT, endDate TEXT, rating REAL, totalDeliveries INTEGER,
  basicSalary REAL, orderCommissionRate REAL, bankIban TEXT, bankName TEXT, notes TEXT, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS vehicles (
  id TEXT PRIMARY KEY, plateNumber TEXT, make TEXT, model TEXT, year INTEGER, color TEXT, vin TEXT,
  vehicleType TEXT, photoUrl TEXT, frontPhotoUrl TEXT, rearPhotoUrl TEXT, sidePhotoUrl TEXT,
  istemaraDocUrl TEXT, insuranceDocUrl TEXT, mvpiDocUrl TEXT, operationCardDocUrl TEXT,
  purchaseDate TEXT, operationStartDate TEXT, status TEXT DEFAULT 'active',
  currentDriverId TEXT, assignedDriverId TEXT, currentDriver TEXT, currentMileage REAL,
  currentOdometer REAL DEFAULT 0, lastFuelDate TEXT, nextOilChangeMileage REAL,
  shiftModeEnabled INTEGER, dayShiftStartTime TEXT, currentShiftId TEXT, dayDriverId TEXT,
  nightDriverId TEXT, branchId TEXT, insuranceCompany TEXT, insuranceExpiryDate TEXT,
  istemaraExpiryDate TEXT, fuelType TEXT, notes TEXT, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS vehicle_shifts (
  id TEXT PRIMARY KEY, vehicleId TEXT, driverId TEXT, shiftType TEXT, shiftDate TEXT,
  startTime TEXT, endTime TEXT, plannedHours REAL, startOdometer REAL, endOdometer REAL,
  status TEXT DEFAULT 'active', handoverCheckNotes TEXT, fuelLevel TEXT, handoverToDriverId TEXT,
  notes TEXT, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS attendance (
  id TEXT PRIMARY KEY, userId TEXT, driverId TEXT, date TEXT,
  status TEXT, checkInTime TEXT, checkOutTime TEXT, workingHours REAL, delayMinutes REAL,
  supervisorId TEXT, shiftId TEXT, shiftType TEXT, vehicleId TEXT, leaveId TEXT,
  notes TEXT, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS leaves (
  id TEXT PRIMARY KEY, driverId TEXT, driverName TEXT, driverIqama TEXT, driverPhone TEXT,
  leaveType TEXT, startDate TEXT, endDate TEXT, totalDays REAL, status TEXT DEFAULT 'pending',
  reason TEXT, requestedById TEXT, approvedById TEXT, approvedByName TEXT, approvedAt TEXT,
  rejectionReason TEXT, notes TEXT, attachmentUrl TEXT, isAutoDistributed INTEGER DEFAULT 0,
  autoDistributionBatchId TEXT, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS mileage_logs (
  id TEXT PRIMARY KEY, vehicleId TEXT, plateNumber TEXT, driverId TEXT, driverName TEXT, date TEXT,
  odometer REAL, distanceTraveled REAL, recordedBy TEXT, source TEXT, notes TEXT, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS fuel_chips (
  id TEXT PRIMARY KEY, chipNumber TEXT, system TEXT, chipSystem TEXT, systemNameCustom TEXT,
  driverId TEXT, driverName TEXT, vehicleId TEXT, vehiclePlate TEXT, shiftId TEXT, shiftType TEXT,
  status TEXT DEFAULT 'active', dailyQuota REAL DEFAULT 0, daysPerMonth INTEGER,
  monthlyQuota REAL DEFAULT 0, dailyCap REAL, currentMonthSpent REAL DEFAULT 0,
  currentDaySpent REAL DEFAULT 0, fuelVersion INTEGER NOT NULL DEFAULT 0,
  remainingBalance REAL, balance REAL, lastUsageDate TEXT, fuelType TEXT,
  accountNumber TEXT, cardPin TEXT, issuedDate TEXT, expiryDate TEXT, notes TEXT,
  cycleMonth TEXT, cycleStartDate TEXT, cycleEndDate TEXT, monthlyBudget REAL,
  rolloverAllowed INTEGER DEFAULT 0, rolloverAmount REAL DEFAULT 0,
  monthlyResetMode TEXT DEFAULT 'auto_reset', emergencyAllowance REAL DEFAULT 0,
  allowedDays TEXT DEFAULT 'all_days', monthlyNotes TEXT, fuelSpendMonth TEXT, fuelSpendDay TEXT,
  createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS fuel_contracts (
  id TEXT PRIMARY KEY, platform TEXT, platformNameCustom TEXT, accountNumber TEXT, contractNumber TEXT,
  defaultDailyQuotaPerDriver REAL DEFAULT 0, workDaysPerMonth INTEGER DEFAULT 30,
  defaultFuelType TEXT, notes TEXT, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS fuel_records (
  id TEXT PRIMARY KEY, date TEXT, periodStart TEXT, periodEnd TEXT,
  historicalRecorded INTEGER DEFAULT 0, historicalCardId TEXT, driverId TEXT, driverName TEXT,
  vehicleId TEXT, vehiclePlate TEXT, shiftId TEXT, shiftType TEXT, chipId TEXT, chipSystem TEXT,
  chipNumber TEXT, transactionNumber TEXT, invoiceNumber TEXT, gasStation TEXT, stationCity TEXT,
  fuelType TEXT, liters REAL, pricePerLiter REAL, totalCost REAL, totalAmount REAL,
  dailyQuotaAllowed REAL, quotaStatus TEXT, odometer REAL, receiptUrl TEXT, isAbnormal INTEGER,
  notes TEXT, createdById TEXT, createdByName TEXT, createdByRole TEXT, fraudVerificationCode TEXT,
  approvalStatus TEXT DEFAULT 'approved', approvedById TEXT, approvedByName TEXT,
  approvedByRole TEXT, approvedAt TEXT,
  fuelRevision INTEGER NOT NULL DEFAULT 0, fuelAccountingVersion INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS fuel_reconciliations (
  id TEXT PRIMARY KEY, recordId TEXT NOT NULL UNIQUE, chipId TEXT,
  expectedRecordRevision INTEGER NOT NULL, expectedChipVersion INTEGER,
  monthSpent REAL, daySpent REAL, balance REAL, remainingBalance REAL,
  oldMonthSpent REAL, oldDaySpent REAL, oldBalance REAL, oldRemainingBalance REAL,
  oldMonthPeriod TEXT, oldDayPeriod TEXT, oldRecordChipId TEXT, oldRecordChipNumber TEXT,
  oldRecordChipSystem TEXT, reconciledById TEXT NOT NULL, reconciledByName TEXT NOT NULL,
  reconciledAt TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS maintenance_records (
  id TEXT PRIMARY KEY, vehicleId TEXT, driverId TEXT, driverName TEXT, date TEXT,
  maintenanceType TEXT, description TEXT, priority TEXT, estimatedCost REAL, actualCost REAL,
  cost REAL, workshopName TEXT, status TEXT DEFAULT 'requested', entryDate TEXT, exitDate TEXT,
  completionDate TEXT, invoiceUrl TEXT, notes TEXT, odometerAtService REAL,
  nextServiceOdometer REAL, createdById TEXT, createdByName TEXT, createdByRole TEXT,
  approvedById TEXT, approvedByName TEXT, approvedByRole TEXT, fraudVerificationCode TEXT,
  createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS accidents (
  id TEXT PRIMARY KEY, driverId TEXT, vehicleId TEXT, date TEXT, time TEXT, location TEXT,
  severity TEXT, description TEXT, thirdPartyDetails TEXT, estimatedCost REAL,
  insuranceClaimStatus TEXT, actionsTaken TEXT, photoUrls TEXT, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS violations (
  id TEXT PRIMARY KEY, driverId TEXT, vehicleId TEXT, violationType TEXT, violationNumber TEXT,
  date TEXT, time TEXT, shiftId TEXT, shiftType TEXT, autoMatchedFromShift INTEGER,
  amount REAL, status TEXT DEFAULT 'unpaid', approvalStatus TEXT DEFAULT 'approved',
  approvedById TEXT, approvedByName TEXT, approvedByRole TEXT, approvedAt TEXT,
  deductedFromSalary INTEGER, recordedById TEXT, recordedByName TEXT, recordedByRole TEXT,
  paidById TEXT, paidByName TEXT, paidByRole TEXT, paidDate TEXT, fraudVerificationCode TEXT,
  notes TEXT, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY, date TEXT, amount REAL, category TEXT, relatedType TEXT, relatedId TEXT,
  vehicleId TEXT, description TEXT, invoiceUrl TEXT, createdById TEXT, createdByName TEXT,
  createdByRole TEXT, approvalStatus TEXT DEFAULT 'pending', approvedById TEXT, approvedByName TEXT,
  approvedByRole TEXT, fraudVerificationCode TEXT, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS purchases (
  id TEXT PRIMARY KEY, purchaseNumber TEXT, date TEXT, vendorName TEXT, category TEXT,
  description TEXT, quantity REAL, unitPrice REAL, totalAmount REAL, vehicleId TEXT,
  invoiceUrl TEXT, status TEXT DEFAULT 'pending', createdById TEXT, createdByName TEXT,
  createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS delivery_platforms (
  id TEXT PRIMARY KEY, name TEXT, status TEXT DEFAULT 'active', createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS platform_contracts (
  id TEXT PRIMARY KEY, platformId TEXT, platformName TEXT, contractNumber TEXT, name TEXT,
  contactPerson TEXT, contactPhone TEXT, contactEmail TEXT, contractType TEXT, startDate TEXT,
  endDate TEXT, status TEXT DEFAULT 'active', activeDriversCount INTEGER DEFAULT 0,
  activeVehiclesCount INTEGER DEFAULT 0, commissionRate REAL DEFAULT 0, targetOrders INTEGER DEFAULT 0,
  terms TEXT, contractFileUrl TEXT, notes TEXT, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS platform_invoices (
  id TEXT PRIMARY KEY, platformName TEXT, platformContractId TEXT, invoiceNumber TEXT,
  month TEXT, fileName TEXT, uploadedAt TEXT, totalRows INTEGER DEFAULT 0,
  matchedRowsCount INTEGER DEFAULT 0, unmatchedRowsCount INTEGER DEFAULT 0,
  totalOrdersAll INTEGER DEFAULT 0, totalOrdersMatched INTEGER DEFAULT 0,
  totalAmountAll REAL DEFAULT 0, totalAmountMatched REAL DEFAULT 0, rows TEXT,
  reconciliations TEXT, status TEXT, notes TEXT, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS platform_revenues (
  id TEXT PRIMARY KEY, statementNumber TEXT, platformName TEXT, platformContractId TEXT,
  platformContractName TEXT, month TEXT, fileName TEXT, invoiceDocUrl TEXT,
  totalCouriers INTEGER DEFAULT 0, totalOrders INTEGER DEFAULT 0, totalGrossFee REAL DEFAULT 0,
  totalDeductions REAL DEFAULT 0, totalNetRevenue REAL DEFAULT 0, linkedToPayrollCount INTEGER DEFAULT 0,
  unlinkedCount INTEGER DEFAULT 0, status TEXT, items TEXT, notes TEXT, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS payroll_records (
  id TEXT PRIMARY KEY, payrollNumber TEXT, month TEXT, data TEXT, status TEXT,
  createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS driver_payrolls (
  id TEXT PRIMARY KEY, payrollNumber TEXT, month TEXT, driverId TEXT, driverName TEXT,
  driverIqama TEXT, driverPhone TEXT, platformName TEXT, bankIban TEXT, bankName TEXT,
  basicSalary REAL DEFAULT 0, deliveriesCount INTEGER DEFAULT 0, commissionRatePerOrder REAL DEFAULT 0,
  deliveryCommissions REAL DEFAULT 0, bonuses REAL DEFAULT 0, grossEarnings REAL DEFAULT 0,
  housingAllowance REAL DEFAULT 0, transportAllowance REAL DEFAULT 0,
  advanceDeduction REAL DEFAULT 0, advanceAllocationsRecorded INTEGER DEFAULT 0,
  cashShortageDeduction REAL DEFAULT 0, violationDeduction REAL DEFAULT 0,
  fuelExcessDeduction REAL DEFAULT 0, absenceDeduction REAL DEFAULT 0, otherDeductions REAL DEFAULT 0,
  totalDeductions REAL DEFAULT 0, netSalary REAL DEFAULT 0, status TEXT DEFAULT 'draft',
  paymentMethod TEXT, paymentDate TEXT, paymentReference TEXT, preparedById TEXT,
  preparedByName TEXT, preparedByRole TEXT, approvedById TEXT, approvedByName TEXT,
  approvedByRole TEXT, disbursedById TEXT, disbursedByName TEXT, disbursedByRole TEXT,
  fraudVerificationCode TEXT, notes TEXT, payslipUrl TEXT, paymentReceiptUrl TEXT,
  createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS driver_advances (
  id TEXT PRIMARY KEY, advanceNumber TEXT, driverId TEXT, driverName TEXT, driverIqama TEXT,
  requestDate TEXT, amount REAL, repaidAmount REAL DEFAULT 0, remainingAmount REAL,
  installmentsCount INTEGER, monthlyInstallment REAL, reason TEXT, status TEXT DEFAULT 'active',
  approvalStatus TEXT DEFAULT 'approved', submittedById TEXT, submittedByName TEXT, submittedAt TEXT,
  approvedById TEXT, approvedByName TEXT, approvedByRole TEXT, approvedAt TEXT, approvalNotes TEXT,
  rejectedById TEXT, rejectedByName TEXT, rejectedAt TEXT, rejectionReason TEXT,
  disbursedById TEXT, disbursedByName TEXT, disbursedByRole TEXT, fraudVerificationCode TEXT,
  disbursedDate TEXT, notes TEXT, receiptDocUrl TEXT, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS payroll_advance_allocations (
  payrollId TEXT NOT NULL, advanceId TEXT NOT NULL, driverId TEXT NOT NULL, month TEXT NOT NULL,
  amount REAL NOT NULL CHECK(amount > 0), createdAt TEXT NOT NULL,
  PRIMARY KEY (payrollId, advanceId), UNIQUE (advanceId, month)
);

CREATE TABLE IF NOT EXISTS payroll_deduction_items (
  id TEXT PRIMARY KEY, payrollId TEXT NOT NULL, driverId TEXT NOT NULL, month TEXT NOT NULL,
  kind TEXT NOT NULL, sourceId TEXT NOT NULL, amount REAL NOT NULL,
  paidAmount REAL NOT NULL DEFAULT 0, UNIQUE(payrollId, kind, sourceId)
);

CREATE TABLE IF NOT EXISTS payroll_deduction_payments (
  id TEXT PRIMARY KEY, itemId TEXT NOT NULL, amount REAL NOT NULL,
  confirmedById TEXT NOT NULL, confirmedByName TEXT NOT NULL, confirmedAt TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cash_settlements (
  id TEXT PRIMARY KEY, settlementNumber TEXT, date TEXT, driverId TEXT, driverName TEXT,
  driverIqama TEXT, platformId TEXT, platformName TEXT, shiftPeriod TEXT, periodFrom TEXT,
  periodTo TEXT, ordersCount INTEGER DEFAULT 0, expectedAmount REAL DEFAULT 0,
  collectedAmount REAL DEFAULT 0, difference REAL DEFAULT 0, paymentMethod TEXT,
  referenceNumber TEXT, bankName TEXT, receiptDocUrl TEXT, receiptUrl TEXT,
  receivedById TEXT, receivedByName TEXT, receivedByRole TEXT, status TEXT DEFAULT 'pending',
  reviewedById TEXT, reviewedByName TEXT, reviewedByRole TEXT, recordedById TEXT,
  recordedByName TEXT, recordedByRole TEXT, fraudVerificationCode TEXT, notes TEXT,
  createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS rented_accounts (
  id TEXT PRIMARY KEY, platform TEXT, platformName TEXT, platformId TEXT, platformContractId TEXT,
  accountCode TEXT, appUsername TEXT, registeredPhone TEXT, status TEXT DEFAULT 'available',
  dailyRate REAL, weeklyRate REAL, monthlyRate REAL, securityDeposit REAL DEFAULT 0,
  originDriverId TEXT, originDriverName TEXT, originDriverIqama TEXT, originDriverPhone TEXT,
  isOriginSponsoredDriver INTEGER, originDriverActivePlatform TEXT,
  assignedType TEXT, currentDriverId TEXT, currentFreelancerId TEXT, currentFreelancerName TEXT,
  currentDriverName TEXT, currentDriverPhone TEXT, currentDriverIqama TEXT,
  currentSupervisorId TEXT, currentSupervisorName TEXT, currentPackageId TEXT, currentRentalId TEXT,
  rentedAt TEXT, totalRentalRevenue REAL DEFAULT 0, totalOrdersCompleted INTEGER,
  appPasswordHint TEXT, city TEXT, notes TEXT, createdById TEXT, createdByName TEXT,
  createdByRole TEXT, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS freelancer_rentals (
  id TEXT PRIMARY KEY, rentalNumber TEXT, accountId TEXT, accountCode TEXT, platformName TEXT,
  driverId TEXT, driverName TEXT, driverIqama TEXT, driverPhone TEXT, rentalType TEXT,
  supervisorId TEXT, supervisorName TEXT, startDate TEXT, endDate TEXT, billingCycle TEXT,
  rentAmount REAL, securityDeposit REAL DEFAULT 0, depositStatus TEXT, totalBilled REAL,
  totalPaid REAL, paidAmount REAL, balanceDue REAL, paymentStatus TEXT, paymentMethod TEXT,
  paymentReference TEXT, lastPaymentDate TEXT, nextPaymentDueDate TEXT, status TEXT,
  assignedById TEXT, assignedByName TEXT, assignedByRole TEXT, fraudVerificationCode TEXT,
  notes TEXT, contractDocUrl TEXT, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS freelancer_rent_collections (
  id TEXT PRIMARY KEY, rentalId TEXT, paymentId TEXT, amount REAL, collectionDate TEXT,
  collectedById TEXT, collectedByName TEXT, collectedByRole TEXT, notes TEXT,
  createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS supervisor_account_packages (
  id TEXT PRIMARY KEY, packageNumber TEXT, packageName TEXT, supervisorId TEXT,
  supervisorName TEXT, supervisorPhone TEXT, platform TEXT, platformName TEXT,
  accountsCount INTEGER DEFAULT 0, accountIds TEXT, activeRentedCount INTEGER DEFAULT 0,
  availableInPackageCount INTEGER DEFAULT 0, wholesaleRatePerAccount REAL DEFAULT 0,
  suggestedRetailRate REAL DEFAULT 0, totalWholesaleDue REAL DEFAULT 0,
  totalCollectedFromSupervisor REAL DEFAULT 0, supervisorBalanceDue REAL DEFAULT 0,
  supervisorMarginEstimate REAL DEFAULT 0, startDate TEXT, endDate TEXT, billingCycle TEXT,
  status TEXT, managedById TEXT, managedByName TEXT, managedByRole TEXT,
  fraudVerificationCode TEXT, notes TEXT, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS freelancer_payments (
  id TEXT PRIMARY KEY, paymentNumber TEXT, rentalId TEXT, rentalNumber TEXT, packageId TEXT,
  packageNumber TEXT, payerType TEXT, payerId TEXT, payerName TEXT, payerPhone TEXT, payerIqama TEXT,
  amount REAL, paymentDate TEXT, periodCoveredFrom TEXT, periodCoveredTo TEXT, paymentMethod TEXT,
  bankName TEXT, referenceNumber TEXT, receiptDocUrl TEXT, receivedById TEXT, receivedByName TEXT,
  receivedByRole TEXT, fraudVerificationCode TEXT, notes TEXT, entitlementId TEXT,
  accountingSource TEXT, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS freelancer_entitlements (
  id TEXT PRIMARY KEY, entitlementNumber TEXT NOT NULL UNIQUE, month TEXT NOT NULL,
  rentalId TEXT NOT NULL, rentalNumber TEXT NOT NULL, driverId TEXT NOT NULL, driverName TEXT NOT NULL,
  driverIqama TEXT NOT NULL, platformName TEXT NOT NULL, accountCode TEXT NOT NULL,
  grossHalalas INTEGER NOT NULL, rentBalanceHalalas INTEGER NOT NULL DEFAULT 0,
  rentDeductionHalalas INTEGER NOT NULL DEFAULT 0, netHalalas INTEGER NOT NULL,
  rentalBilledHalalas INTEGER NOT NULL, rentalPaidHalalas INTEGER NOT NULL,
  rentalBalanceHalalas INTEGER NOT NULL, rentalDepositHalalas INTEGER NOT NULL,
  status TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', preparedById TEXT NOT NULL,
  preparedByName TEXT NOT NULL, preparedByRole TEXT NOT NULL, approvedById TEXT,
  approvedByName TEXT, approvedByRole TEXT, approvedAt TEXT, paidById TEXT,
  paidByName TEXT, paidByRole TEXT, paidAt TEXT, paymentDate TEXT, paymentMethod TEXT,
  paymentReference TEXT, paymentOperationId TEXT UNIQUE, revision INTEGER NOT NULL DEFAULT 0,
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS freelancer_entitlement_events (
  id TEXT PRIMARY KEY, entitlementId TEXT NOT NULL, action TEXT NOT NULL,
  actorId TEXT NOT NULL, actorName TEXT NOT NULL, actorRole TEXT NOT NULL,
  details TEXT NOT NULL, timestamp TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS driver_performance_records (
  id TEXT PRIMARY KEY, driverId TEXT NOT NULL, driverName TEXT NOT NULL, platformId TEXT,
  platformName TEXT, contractId TEXT, contractNumber TEXT, periodStart TEXT NOT NULL,
  periodEnd TEXT NOT NULL, workingHours REAL NOT NULL, orders INTEGER NOT NULL,
  delayMinutes INTEGER NOT NULL, distanceKm REAL NOT NULL, violations INTEGER NOT NULL,
  notes TEXT NOT NULL DEFAULT '', improvementInstructions TEXT NOT NULL DEFAULT '',
  deliveryRate REAL, acceptanceRate REAL, source TEXT NOT NULL, importId TEXT,
  createdById TEXT NOT NULL, createdByName TEXT NOT NULL, updatedById TEXT NOT NULL,
  updatedByName TEXT NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS driver_performance_settings (
  id TEXT PRIMARY KEY, periodDays INTEGER NOT NULL, weights TEXT NOT NULL, targets TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0, updatedAt TEXT NOT NULL, updatedById TEXT NOT NULL,
  updatedByName TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS driver_performance_reports (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, periodStart TEXT NOT NULL, periodEnd TEXT NOT NULL,
  platformScope TEXT NOT NULL DEFAULT 'all', platformId TEXT, platformName TEXT,
  contractScope TEXT NOT NULL DEFAULT 'all', contractId TEXT, contractNumber TEXT,
  driverCount INTEGER NOT NULL, language TEXT NOT NULL, generatedAt TEXT NOT NULL,
  createdAt TEXT NOT NULL, createdById TEXT NOT NULL, createdByName TEXT NOT NULL, contentHtml TEXT
);

CREATE TABLE IF NOT EXISTS recycle_bin (
  id TEXT PRIMARY KEY, originalCollection TEXT, originalId TEXT, itemTitle TEXT, payload TEXT,
  deletedByUserId TEXT, deletedByUserName TEXT, deletedByUserRole TEXT, deletedByUserEmail TEXT,
  deletionReason TEXT, deletionMetadata TEXT, deletedAt TEXT, status TEXT,
  createdAt TEXT, updatedAt TEXT, performanceContentHtml TEXT
);

CREATE TABLE IF NOT EXISTS deleted_records (
  id TEXT PRIMARY KEY, originalCollection TEXT, originalId TEXT, itemTitle TEXT, itemSummary TEXT,
  itemData TEXT, payload TEXT, deletionMetadata TEXT, deletedByUserId TEXT, deletedByUserName TEXT,
  deletedByUserRole TEXT, deletedByUserEmail TEXT, deletionReason TEXT, deletedAt TEXT,
  status TEXT, restoredAt TEXT, restoredByUserId TEXT, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS official_letters (
  id TEXT PRIMARY KEY, letterNumber TEXT, referenceNumber TEXT, title TEXT, subject TEXT,
  recipient TEXT, recipientTitle TEXT, content TEXT, contentHtml TEXT, date TEXT, issueDate TEXT,
  status TEXT DEFAULT 'draft', templateId TEXT, letterMode TEXT, language TEXT,
  signerName TEXT, signerTitle TEXT, category TEXT, metadata TEXT, senderName TEXT, senderRole TEXT,
  driverId TEXT, driverName TEXT, platformId TEXT, platformName TEXT, hasStamp INTEGER DEFAULT 0,
  hasSignature INTEGER DEFAULT 0, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY, title TEXT, description TEXT, creatorId TEXT, assignedToId TEXT,
  priority TEXT, dueDate TEXT, status TEXT DEFAULT 'pending', completedAt TEXT,
  notes TEXT, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY, title TEXT, reportType TEXT, content TEXT, periodStart TEXT, periodEnd TEXT,
  createdById TEXT, createdByName TEXT, status TEXT, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY, recipientId TEXT, targetRole TEXT, title TEXT, message TEXT,
  type TEXT, priority TEXT DEFAULT 'normal', isRead INTEGER DEFAULT 0, link TEXT,
  createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS system_settings (
  id TEXT PRIMARY KEY, companyName TEXT, companyNameAr TEXT, companyNameEn TEXT,
  crNumber TEXT, commercialRegistration TEXT, taxNumber TEXT, city TEXT, headquarters TEXT,
  address TEXT, phone TEXT, email TEXT, defaultCurrency TEXT, logoUrl TEXT, logoBase64 TEXT,
  darkLogo TEXT, faviconUrl TEXT, stamp TEXT, stampUrl TEXT, stampBase64 TEXT,
  stampTextAr TEXT, stampTextEn TEXT, stampStatus TEXT, ceoName TEXT, ceoTitle TEXT,
  fuelContractPlatform TEXT, fuelContractPlatformName TEXT, fuelContractNumber TEXT,
  fuelContractAccount TEXT, fuelContractDailyQuota REAL, fuelContractWorkDays INTEGER,
  docExpiryWarningDays INTEGER, dailyFuelCap REAL, maintenanceAlertKm REAL,
  fuelPricePerLiter91 REAL, fuelPricePerLiter95 REAL, fuelPriceDiesel REAL,
  alertExpiryDays INTEGER, systemName TEXT, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS company_settings (
  id TEXT PRIMARY KEY, companyName TEXT, commercialRegistration TEXT, taxNumber TEXT,
  phone TEXT, email TEXT, address TEXT, defaultCurrency TEXT, fuelPricePerLiter91 REAL,
  fuelPricePerLiter95 REAL, fuelPriceDiesel REAL, alertExpiryDays INTEGER,
  createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  id TEXT PRIMARY KEY, autoBackupEnabled INTEGER DEFAULT 0, frequency TEXT DEFAULT 'daily',
  scheduledTime TEXT DEFAULT '03:00', retentionDays INTEGER DEFAULT 30, includedCollections TEXT,
  notifyOnSuccess INTEGER DEFAULT 0, notifyOnFailure INTEGER DEFAULT 1, lastRunAt TEXT,
  lastRunStatus TEXT, isProduction INTEGER DEFAULT 0, demoWiped INTEGER DEFAULT 0,
  wipedAt TEXT, wipedBy TEXT, createdAt TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS system_backups (
  id TEXT PRIMARY KEY, backupName TEXT, backupType TEXT, createdAt TEXT, createdByUserId TEXT,
  createdByUserName TEXT, createdByUserRole TEXT, collectionsIncluded TEXT,
  totalRecordsCount INTEGER DEFAULT 0, totalSizeBytes INTEGER DEFAULT 0, checksum TEXT,
  status TEXT, storageType TEXT, dataPayload TEXT, restoreHistory TEXT, notes TEXT, updatedAt TEXT
);

CREATE TABLE IF NOT EXISTS freelancers (
  id TEXT PRIMARY KEY, fullName TEXT, iqamaNumber TEXT, phone TEXT, status TEXT,
  createdAt TEXT, updatedAt TEXT
);

CREATE INDEX IF NOT EXISTS idx_users_iqama ON users(iqamaNumber);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(createdAt);
CREATE INDEX IF NOT EXISTS idx_documents_owner ON documents(ownerType, ownerId);
CREATE INDEX IF NOT EXISTS idx_drivers_iqama ON drivers(iqamaNumber);
CREATE INDEX IF NOT EXISTS idx_drivers_status ON drivers(status);
CREATE INDEX IF NOT EXISTS idx_vehicles_plate ON vehicles(plateNumber);
CREATE INDEX IF NOT EXISTS idx_vehicles_status ON vehicles(status);
CREATE INDEX IF NOT EXISTS idx_vehicle_shifts_vehicle_date ON vehicle_shifts(vehicleId, shiftDate);
CREATE INDEX IF NOT EXISTS idx_attendance_driver_date ON attendance(driverId, date);
CREATE INDEX IF NOT EXISTS idx_leaves_driver_dates ON leaves(driverId, startDate, endDate);
CREATE INDEX IF NOT EXISTS idx_fuel_records_driver_date ON fuel_records(driverId, date);
CREATE INDEX IF NOT EXISTS idx_fuel_records_chip ON fuel_records(chipId);
CREATE INDEX IF NOT EXISTS idx_fuel_chips_driver ON fuel_chips(driverId);
CREATE INDEX IF NOT EXISTS idx_maintenance_vehicle ON maintenance_records(vehicleId);
CREATE INDEX IF NOT EXISTS idx_violations_driver_date ON violations(driverId, date);
CREATE INDEX IF NOT EXISTS idx_platform_contracts_platform ON platform_contracts(platformId);
CREATE INDEX IF NOT EXISTS idx_platform_invoices_month ON platform_invoices(month);
CREATE INDEX IF NOT EXISTS idx_payrolls_driver_month ON driver_payrolls(driverId, month);
CREATE INDEX IF NOT EXISTS idx_advances_driver ON driver_advances(driverId);
CREATE INDEX IF NOT EXISTS idx_cash_settlements_driver ON cash_settlements(driverId, date);
CREATE INDEX IF NOT EXISTS idx_rentals_driver ON freelancer_rentals(driverId);
CREATE INDEX IF NOT EXISTS idx_rentals_account ON freelancer_rentals(accountId);
CREATE INDEX IF NOT EXISTS idx_payments_rental ON freelancer_payments(rentalId);
CREATE INDEX IF NOT EXISTS idx_entitlements_rental_month ON freelancer_entitlements(rentalId, month);
CREATE INDEX IF NOT EXISTS idx_performance_driver_period ON driver_performance_records(driverId, periodStart, periodEnd);
CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications(recipientId);
CREATE INDEX IF NOT EXISTS idx_tasks_assignee_status ON tasks(assignedToId, status);
