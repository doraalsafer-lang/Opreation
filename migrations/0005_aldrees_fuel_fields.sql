ALTER TABLE fuel_records ADD COLUMN periodType TEXT;
ALTER TABLE fuel_records ADD COLUMN providerName TEXT DEFAULT 'الدريس';
ALTER TABLE fuel_records ADD COLUMN customerAccount TEXT;
ALTER TABLE fuel_records ADD COLUMN serviceType TEXT;
ALTER TABLE fuel_records ADD COLUMN referenceName TEXT;
ALTER TABLE fuel_records ADD COLUMN amountBeforeVat REAL;
ALTER TABLE fuel_records ADD COLUMN vatAmount REAL;
ALTER TABLE fuel_records ADD COLUMN totalWithVat REAL;
ALTER TABLE fuel_records ADD COLUMN importBatchId TEXT;
ALTER TABLE fuel_records ADD COLUMN importFileName TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_aldrees_fuel_report_row
  ON fuel_records(vehiclePlate, periodStart, periodEnd, fuelType, serviceType)
  WHERE providerName = 'الدريس'
    AND importBatchId IS NOT NULL
    AND vehiclePlate IS NOT NULL
    AND periodStart IS NOT NULL
    AND periodEnd IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_fuel_records_import_batch
  ON fuel_records(importBatchId);
