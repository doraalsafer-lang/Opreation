CREATE TABLE IF NOT EXISTS rider_performance_reports_3pl (
  id TEXT PRIMARY KEY,
  driverId TEXT,
  riderId TEXT,
  driverName TEXT,
  cityName TEXT,
  contractName TEXT,
  vehicleName TEXT,
  batchNumber TEXT,
  tgaStatus TEXT,
  errorCodes TEXT,
  periodType TEXT,
  periodStart TEXT,
  periodEnd TEXT,
  shiftsCount REAL,
  workingDays REAL,
  plannedWorkingHours REAL,
  actualWorkingHours REAL,
  avgWorkingHoursPerDay REAL,
  attendanceRate REAL,
  breakHours REAL,
  lostHours REAL,
  acceptanceRate REAL,
  contactRate REAL,
  noShows REAL,
  noShowRate REAL,
  notifiedDeliveries REAL,
  completedDeliveries REAL,
  acceptedDeliveries REAL,
  stackedDeliveries REAL,
  declinedDeliveries REAL,
  cancelledDeliveries REAL,
  deductionDeliveries REAL,
  notAcceptedDeliveries REAL,
  manualUndispatched REAL,
  chatResponseRate REAL,
  importId TEXT,
  matchStatus TEXT DEFAULT 'linked',
  createdById TEXT,
  createdAt TEXT,
  updatedAt TEXT,
  FOREIGN KEY (driverId) REFERENCES drivers(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_rider_performance_period_contract
  ON rider_performance_reports_3pl(riderId, periodStart, periodEnd, contractName);
CREATE INDEX IF NOT EXISTS idx_rider_performance_driver_period
  ON rider_performance_reports_3pl(driverId, periodStart, periodEnd);
CREATE INDEX IF NOT EXISTS idx_rider_performance_rider_period
  ON rider_performance_reports_3pl(riderId, periodStart, periodEnd);

CREATE TABLE IF NOT EXISTS delivery_quality_reports_3pl (
  id TEXT PRIMARY KEY,
  driverId TEXT,
  riderId TEXT,
  driverName TEXT,
  periodType TEXT,
  periodStart TEXT,
  periodEnd TEXT,
  monthLabel TEXT,
  cityName TEXT,
  contractName TEXT,
  vehicleType TEXT,
  totalVerificationRequests REAL,
  successfulVerificationRequests REAL,
  verificationSuccessRate REAL,
  grossOrders REAL,
  completedOrders REAL,
  completedOrdersInTime REAL,
  failedOrdersByRider REAL,
  onTimeDeliveryScore REAL,
  failRateScore REAL,
  finalDeliveryQualityScore REAL,
  segment TEXT,
  importId TEXT,
  matchStatus TEXT DEFAULT 'linked',
  createdById TEXT,
  createdAt TEXT,
  updatedAt TEXT,
  FOREIGN KEY (driverId) REFERENCES drivers(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_delivery_quality_period_contract
  ON delivery_quality_reports_3pl(riderId, periodStart, periodEnd, contractName);
CREATE INDEX IF NOT EXISTS idx_delivery_quality_driver_period
  ON delivery_quality_reports_3pl(driverId, periodStart, periodEnd);
CREATE INDEX IF NOT EXISTS idx_delivery_quality_rider_period
  ON delivery_quality_reports_3pl(riderId, periodStart, periodEnd);

CREATE TABLE IF NOT EXISTS rider_distance_reports_3pl (
  id TEXT PRIMARY KEY,
  driverId TEXT,
  riderId TEXT,
  driverName TEXT,
  recordDate TEXT,
  periodType TEXT,
  periodStart TEXT,
  periodEnd TEXT,
  cityName TEXT,
  contractName TEXT,
  totalKm REAL,
  payableKm REAL,
  avgKm REAL,
  completedDeliveries REAL,
  importId TEXT,
  matchStatus TEXT DEFAULT 'linked',
  createdById TEXT,
  createdAt TEXT,
  updatedAt TEXT,
  FOREIGN KEY (driverId) REFERENCES drivers(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_rider_distance_date_contract
  ON rider_distance_reports_3pl(riderId, recordDate, contractName);
CREATE INDEX IF NOT EXISTS idx_rider_distance_driver_period
  ON rider_distance_reports_3pl(driverId, periodStart, periodEnd);
CREATE INDEX IF NOT EXISTS idx_rider_distance_rider_period
  ON rider_distance_reports_3pl(riderId, periodStart, periodEnd);
CREATE INDEX IF NOT EXISTS idx_rider_distance_rider_date
  ON rider_distance_reports_3pl(riderId, recordDate);
