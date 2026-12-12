async function columns(db: D1Database, table: string): Promise<Set<string>> {
  const result = await db.prepare(`PRAGMA table_info("${table}")`).all<{ name: string }>();
  return new Set((result.results || []).map((column) => column.name));
}

async function addColumn(db: D1Database, table: string, name: string, type: string, known: Set<string>): Promise<boolean> {
  if (known.has(name)) return false;
  try {
    await db.prepare(`ALTER TABLE "${table}" ADD COLUMN "${name}" ${type}`).run();
    known.add(name);
    return true;
  } catch (error) {
    if (!(await columns(db, table)).has(name)) throw error;
    known.add(name);
    return false;
  }
}

/**
 * Keep each record mutation and its card adjustment in the same SQLite statement.
 * Historical counters are adjusted by the change, never replaced with an inferred balance.
 */
export async function ensureFuelAccounting(db: D1Database): Promise<void> {
  const recordColumns = await columns(db, 'fuel_records');
  const chipColumns = await columns(db, 'fuel_chips');
  if (!recordColumns.size || !chipColumns.size) {
    throw new Error('تعذر ربط الوقود: جدول السجلات أو البطاقات غير موجود');
  }
  for (const column of ['id', 'date', 'totalCost', 'driverId', 'vehicleId']) {
    if (!recordColumns.has(column)) throw new Error(`تعذر ربط الوقود: عمود ${column} غير موجود`);
  }
  if (!chipColumns.has('id') || !chipColumns.has('driverId')) {
    throw new Error('تعذر ربط الوقود: معرف البطاقة أو المندوب غير موجود');
  }
  await addColumn(db, 'fuel_records', 'chipId', 'TEXT', recordColumns);
  await addColumn(db, 'fuel_records', 'updatedAt', 'TEXT', recordColumns);
  const addedMonthSpent = await addColumn(db, 'fuel_chips', 'currentMonthSpent', 'REAL DEFAULT 0', chipColumns);
  const addedDaySpent = await addColumn(db, 'fuel_chips', 'currentDaySpent', 'REAL DEFAULT 0', chipColumns);
  await addColumn(db, 'fuel_chips', 'fuelSpendMonth', 'TEXT', chipColumns);
  await addColumn(db, 'fuel_chips', 'fuelSpendDay', 'TEXT', chipColumns);
  await addColumn(db, 'fuel_chips', 'balance', 'REAL', chipColumns);
  await addColumn(db, 'fuel_chips', 'remainingBalance', 'REAL', chipColumns);
  await addColumn(db, 'fuel_chips', 'fuelVersion', 'INTEGER NOT NULL DEFAULT 0', chipColumns);
  if (addedMonthSpent) {
    await db.prepare(`UPDATE fuel_chips SET currentMonthSpent = COALESCE((SELECT SUM(totalCost) FROM fuel_records
      WHERE chipId = fuel_chips.id AND substr(date, 1, 7) = strftime('%Y-%m', 'now')), 0),
      fuelSpendMonth = strftime('%Y-%m', 'now')`).run();
  }
  if (addedDaySpent) {
    await db.prepare(`UPDATE fuel_chips SET currentDaySpent = COALESCE((SELECT SUM(totalCost) FROM fuel_records
      WHERE chipId = fuel_chips.id AND substr(date, 1, 10) = strftime('%Y-%m-%d', 'now')), 0),
      fuelSpendDay = strftime('%Y-%m-%d', 'now')`).run();
  }

  const currentChipColumns = chipColumns;
  await db.prepare(`CREATE TRIGGER IF NOT EXISTS fuel_chip_version_v1 AFTER UPDATE ON fuel_chips
    WHEN OLD.fuelVersion = NEW.fuelVersion
    BEGIN UPDATE fuel_chips SET fuelVersion = OLD.fuelVersion + 1 WHERE id = NEW.id; END`).run();
  const balanceColumns = ['balance', 'remainingBalance'];
  const activeCardClause = (oldRow: string | null) => currentChipColumns.has('status')
    ? currentChipColumns.has('monthlyQuota')
      ? ` AND (status = 'active' OR (status = 'limit_reached' AND fuelSpendMonth IS NOT NULL
          AND fuelSpendMonth <> strftime('%Y-%m', 'now') AND COALESCE(monthlyQuota, 0) > 0
          AND COALESCE((SELECT SUM(totalCost) FROM fuel_records WHERE chipId = fuel_chips.id
            AND substr(date, 1, 7) = strftime('%Y-%m', 'now')), 0)
            - CASE WHEN NEW.chipId = fuel_chips.id AND substr(NEW.date, 1, 7) = strftime('%Y-%m', 'now') THEN COALESCE(NEW.totalCost, 0) ELSE 0 END
            + ${oldRow ? `CASE WHEN OLD.chipId = fuel_chips.id AND substr(OLD.date, 1, 7) = strftime('%Y-%m', 'now') THEN COALESCE(OLD.totalCost, 0) ELSE 0 END` : '0'}
            < monthlyQuota))`
      : " AND status = 'active'"
    : '';
  const insertOwnerCheck = currentChipColumns.has('driverId') && recordColumns.has('driverId')
    ? `SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM fuel_chips WHERE id = NEW.chipId AND driverId = NEW.driverId${activeCardClause(null)})
      THEN RAISE(ABORT, 'بطاقة الوقود لا تتبع المندوب المحدد أو ليست مفعلة') END;`
    : '';
  const updateOwnerCheck = currentChipColumns.has('driverId') && recordColumns.has('driverId')
    ? `SELECT CASE WHEN (OLD.chipId IS NOT NEW.chipId OR OLD.driverId IS NOT NEW.driverId)
      AND NEW.chipId IS NOT NULL AND NEW.chipId <> ''
      AND NOT EXISTS (SELECT 1 FROM fuel_chips WHERE id = NEW.chipId AND driverId = NEW.driverId${activeCardClause('OLD')})
      THEN RAISE(ABORT, 'بطاقة الوقود لا تتبع المندوب المحدد أو ليست مفعلة') END;`
    : '';
  const render = (oldRow: string | null, newRow: string | null) => {
    const contribution = (row: string | null, period?: 'month' | 'day') => row
      ? `(CASE WHEN ${row}.chipId = id${period ? ` AND substr(${row}.date, 1, ${period === 'month' ? 7 : 10}) = strftime('${period === 'month' ? '%Y-%m' : '%Y-%m-%d'}', 'now')` : ''} THEN COALESCE(${row}.totalCost, 0) ELSE 0 END)`
      : '0';
    const monthDelta = `(${contribution(newRow, 'month')} - ${contribution(oldRow, 'month')})`;
    const dayDelta = `(${contribution(newRow, 'day')} - ${contribution(oldRow, 'day')})`;
    const balanceDelta = `(${contribution(oldRow)} - ${contribution(newRow)})`;
    const periodBase = (period: 'month' | 'day') => {
      const marker = period === 'month' ? 'fuelSpendMonth' : 'fuelSpendDay';
      const spent = period === 'month' ? 'currentMonthSpent' : 'currentDaySpent';
      const format = period === 'month' ? '%Y-%m' : '%Y-%m-%d';
      const length = period === 'month' ? 7 : 10;
      return `(CASE WHEN ${marker} IS NOT NULL AND ${marker} <> strftime('${format}', 'now')
        THEN COALESCE((SELECT SUM(totalCost) FROM fuel_records
          WHERE chipId = fuel_chips.id AND substr(date, 1, ${length}) = strftime('${format}', 'now')), 0)
          - ${contribution(newRow, period)} + ${contribution(oldRow, period)}
        ELSE COALESCE(${spent}, 0) END)`;
    };
    const monthBase = periodBase('month');
    const dayBase = periodBase('day');
    const ids = [oldRow && `${oldRow}.chipId`, newRow && `${newRow}.chipId`].filter(Boolean).join(', ');
    const checks = [
      `${monthBase} + ${monthDelta} < -0.001`,
      `${dayBase} + ${dayDelta} < -0.001`,
      ...balanceColumns.map((column) => `"${column}" IS NOT NULL AND "${column}" + ${balanceDelta} < -0.001`),
      ...(oldRow ? balanceColumns.map((column) =>
        `"${column}" IS NOT NULL AND "${column}" <= 0 AND ${balanceDelta} > 0 AND COALESCE(${oldRow}.fuelAccountingVersion, 0) = 0`) : []),
    ];
    const updates = [
      `currentMonthSpent = ROUND(${monthBase} + ${monthDelta}, 2)`,
      `currentDaySpent = ROUND(${dayBase} + ${dayDelta}, 2)`,
      `fuelSpendMonth = strftime('%Y-%m', 'now')`,
      `fuelSpendDay = strftime('%Y-%m-%d', 'now')`,
      ...balanceColumns.map((column) => `"${column}" = CASE WHEN "${column}" IS NULL THEN NULL ELSE ROUND("${column}" + ${balanceDelta}, 2) END`),
    ];
    if (currentChipColumns.has('status') && currentChipColumns.has('monthlyQuota')) {
      updates.push(`status = CASE WHEN status IN ('active', 'limit_reached') AND COALESCE(monthlyQuota, 0) > 0
        THEN CASE WHEN ${monthBase} + ${monthDelta} >= monthlyQuota THEN 'limit_reached' ELSE 'active' END
        ELSE status END`);
    }
    if (newRow && currentChipColumns.has('lastUsageDate')) {
      updates.push(`lastUsageDate = CASE WHEN ${newRow}.chipId = id AND (lastUsageDate IS NULL OR lastUsageDate < ${newRow}.date) THEN ${newRow}.date ELSE lastUsageDate END`);
    }
    return `
      SELECT CASE WHEN EXISTS (SELECT 1 FROM fuel_chips WHERE id IN (${ids}) AND (${checks.join(' OR ')}))
        THEN RAISE(ABORT, 'تعذر تعديل الوقود: رصيد البطاقة يحتاج مراجعة قبل التصحيح') END;
      UPDATE fuel_chips SET ${updates.join(', ')} WHERE id IN (${ids});
    `;
  };
  await db.prepare(`CREATE TRIGGER IF NOT EXISTS fuel_accounting_insert_v1 AFTER INSERT ON fuel_records
    WHEN NEW.chipId IS NOT NULL AND NEW.chipId <> ''
    BEGIN
      SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM fuel_chips WHERE id = NEW.chipId)
        THEN RAISE(ABORT, 'بطاقة الوقود المرتبطة غير موجودة') END;
      ${insertOwnerCheck}
      ${render(null, 'NEW')}
    END`).run();
  await db.prepare(`CREATE TRIGGER IF NOT EXISTS fuel_accounting_update_v1 AFTER UPDATE OF chipId, driverId, date, totalCost ON fuel_records
    WHEN COALESCE(NEW.fuelAccountingVersion, 0) <> 2
      AND (OLD.chipId IS NOT NEW.chipId OR OLD.driverId IS NOT NEW.driverId OR OLD.date IS NOT NEW.date OR OLD.totalCost IS NOT NEW.totalCost)
    BEGIN
      SELECT CASE WHEN NEW.chipId IS NOT NULL AND NEW.chipId <> '' AND NOT EXISTS (SELECT 1 FROM fuel_chips WHERE id = NEW.chipId)
        THEN RAISE(ABORT, 'بطاقة الوقود المرتبطة غير موجودة') END;
      SELECT CASE WHEN OLD.chipId IS NOT NULL AND OLD.chipId <> '' AND NOT EXISTS (SELECT 1 FROM fuel_chips WHERE id = OLD.chipId)
        THEN RAISE(ABORT, 'بطاقة الوقود الأصلية غير موجودة؛ راجع الرصيد قبل التعديل') END;
      ${updateOwnerCheck}
      ${render('OLD', 'NEW')}
    END`).run();
  await db.prepare(`CREATE TRIGGER IF NOT EXISTS fuel_accounting_delete_v1 AFTER DELETE ON fuel_records
    WHEN OLD.chipId IS NOT NULL AND OLD.chipId <> ''
    BEGIN
      SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM fuel_chips WHERE id = OLD.chipId)
        THEN RAISE(ABORT, 'بطاقة الوقود الأصلية غير موجودة؛ راجع الرصيد قبل الحذف') END;
      ${render('OLD', null)}
    END`).run();
  const vehicleColumns = await columns(db, 'vehicles');
  if (vehicleColumns.has('id') && recordColumns.has('odometer')) {
    const updates = ['currentOdometer', 'currentMileage']
      .filter((column) => vehicleColumns.has(column))
      .map((column) => `"${column}" = MAX(COALESCE("${column}", 0), COALESCE(NEW.odometer, 0))`);
    if (vehicleColumns.has('lastFuelDate')) {
      updates.push(`lastFuelDate = CASE WHEN lastFuelDate IS NULL OR lastFuelDate < NEW.date THEN NEW.date ELSE lastFuelDate END`);
    }
    if (updates.length) {
      await db.prepare(`CREATE TRIGGER IF NOT EXISTS fuel_vehicle_insert_v1 AFTER INSERT ON fuel_records
        WHEN COALESCE(NEW.historicalRecorded, 0) = 0
        BEGIN UPDATE vehicles SET ${updates.join(', ')} WHERE id = NEW.vehicleId; END`).run();
      await db.prepare(`CREATE TRIGGER IF NOT EXISTS fuel_vehicle_update_v1 AFTER UPDATE OF vehicleId, odometer, date ON fuel_records
        WHEN OLD.vehicleId IS NOT NEW.vehicleId OR OLD.odometer IS NOT NEW.odometer OR OLD.date IS NOT NEW.date
        BEGIN UPDATE vehicles SET ${updates.join(', ')} WHERE id = NEW.vehicleId; END`).run();
    }
    await db.prepare(`CREATE TABLE IF NOT EXISTS fuel_reconciliations (
      id TEXT PRIMARY KEY, recordId TEXT NOT NULL UNIQUE, chipId TEXT,
      expectedRecordRevision INTEGER NOT NULL, expectedChipVersion INTEGER,
      monthSpent REAL, daySpent REAL, balance REAL, remainingBalance REAL,
      oldMonthSpent REAL, oldDaySpent REAL, oldBalance REAL, oldRemainingBalance REAL,
      oldMonthPeriod TEXT, oldDayPeriod TEXT,
      oldRecordChipId TEXT, oldRecordChipNumber TEXT, oldRecordChipSystem TEXT,
      reconciledById TEXT NOT NULL, reconciledByName TEXT NOT NULL, reconciledAt TEXT NOT NULL
    )`).run();
    const chipDetails = [
      `chipNumber = CASE WHEN NEW.chipId IS NULL THEN '' ELSE ${currentChipColumns.has('chipNumber') ? '(SELECT chipNumber FROM fuel_chips WHERE id = NEW.chipId)' : 'chipNumber'} END,`,
      `chipSystem = CASE WHEN NEW.chipId IS NULL THEN 'manual_cash' ELSE ${currentChipColumns.has('system') ? '(SELECT system FROM fuel_chips WHERE id = NEW.chipId)' : 'chipSystem'} END,`,
    ].join(' ');
    const statusUpdate = currentChipColumns.has('status') && currentChipColumns.has('monthlyQuota')
      ? `status = CASE WHEN status IN ('active', 'limit_reached') AND COALESCE(monthlyQuota, 0) > 0
        THEN CASE WHEN NEW.monthSpent >= monthlyQuota THEN 'limit_reached' ELSE 'active' END ELSE status END,`
      : '';
    await db.prepare(`CREATE TRIGGER IF NOT EXISTS fuel_reconciliation_apply_v1 AFTER INSERT ON fuel_reconciliations
      BEGIN
        SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM fuel_records WHERE id = NEW.recordId
          AND COALESCE(NULLIF(approvalStatus, ''), 'pending') = 'pending'
          AND COALESCE(fuelAccountingVersion, 0) = 0
          AND fuelRevision = NEW.expectedRecordRevision)
          THEN RAISE(ABORT, 'تغير سجل الوقود أو تمت تسويته أو اعتماده') END;
        SELECT CASE WHEN EXISTS (SELECT 1 FROM fuel_records r JOIN fuel_chips old ON old.id = r.chipId
          WHERE r.id = NEW.recordId AND r.chipId IS NOT NEW.chipId)
          THEN RAISE(ABORT, 'يجب تسوية البطاقة الأصلية قبل تغييرها') END;
        SELECT CASE WHEN NEW.chipId IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM fuel_chips c WHERE c.id = NEW.chipId AND c.fuelVersion = NEW.expectedChipVersion)
          THEN RAISE(ABORT, 'تغيرت بطاقة الوقود أو لا تتبع المندوب') END;
        UPDATE fuel_records SET chipId = NEW.chipId, ${chipDetails}
          fuelAccountingVersion = 2, fuelRevision = fuelRevision + 1, updatedAt = NEW.reconciledAt
          WHERE id = NEW.recordId;
        UPDATE fuel_chips SET currentMonthSpent = NEW.monthSpent, currentDaySpent = NEW.daySpent,
          balance = NEW.balance, remainingBalance = NEW.remainingBalance,
          fuelSpendMonth = strftime('%Y-%m', 'now'), fuelSpendDay = strftime('%Y-%m-%d', 'now'),
          ${statusUpdate} fuelVersion = fuelVersion + 1
          WHERE id = NEW.chipId;
        UPDATE fuel_records SET fuelAccountingVersion = 1 WHERE id = NEW.recordId;
      END`).run();
  }
}
