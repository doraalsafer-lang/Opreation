const available = `ROUND(a.remainingAmount - COALESCE((
  SELECT SUM(i.amount - i.paidAmount) FROM payroll_deduction_items i
  WHERE i.kind = 'advance' AND i.sourceId = a.id
), 0), 2)`;

const eligibleAdvance = `
  a.driverId = NEW.driverId
  AND COALESCE(NULLIF(a.approvalStatus, ''), 'approved') = 'approved'
  AND a.status IN ('active', 'partially_paid', 'approved')
  AND COALESCE(NULLIF(a.disbursedDate, ''), NULLIF(a.approvedAt, ''), a.requestDate) IS NOT NULL
  AND substr(COALESCE(NULLIF(a.disbursedDate, ''), NULLIF(a.approvedAt, ''), a.requestDate), 1, 7) <= NEW.month
  AND ${available} > 0 AND a.monthlyInstallment > 0`;

function payrollItems(payrollColumns: Set<string>): string {
  const manualColumns = [
    ['fuel', 'fuelExcessDeduction'],
    ['absence', 'absenceDeduction'],
    ['other', 'otherDeductions'],
  ].filter(([, column]) => payrollColumns.has(column));
  const manual = manualColumns.map(([kind, column]) => `
    INSERT INTO payroll_deduction_items (id, payrollId, driverId, month, kind, sourceId, amount)
      SELECT lower(hex(randomblob(16))), NEW.id, NEW.driverId, NEW.month, '${kind}', NEW.id, NEW.${column}
      WHERE COALESCE(NEW.${column}, 0) > 0;`).join('');
  const manualPrecision = manualColumns
    .map(([, column]) => ` OR ABS(COALESCE(NEW.${column}, 0) * 100 - ROUND(COALESCE(NEW.${column}, 0) * 100)) > 0.000001`)
    .join('');
  const manualNegative = manualColumns.map(([, column]) => ` OR COALESCE(NEW.${column}, 0) < 0`).join('');
  const componentColumns = ['advanceDeduction', 'cashShortageDeduction', 'violationDeduction',
    ...manualColumns.map(([, column]) => column)];
  const totalCheck = payrollColumns.has('totalDeductions') && componentColumns.every((column) => payrollColumns.has(column))
    ? `SELECT CASE WHEN ABS(COALESCE(NEW.totalDeductions, 0) - (${componentColumns.map((column) => `COALESCE(NEW.${column}, 0)`).join(' + ')})) >= 0.001
        THEN RAISE(ABORT, 'إجمالي الاستقطاعات لا يطابق تفاصيل المسير') END;`
    : '';
  const violationCheck = payrollColumns.has('violationDeduction')
    ? `SELECT CASE WHEN ABS(COALESCE(NEW.violationDeduction, 0) - COALESCE((
        SELECT SUM(v.amount) FROM violations v WHERE v.driverId = NEW.driverId AND substr(v.date, 1, 7) = NEW.month
          AND v.status = 'unpaid' AND COALESCE(NULLIF(v.approvalStatus, ''), 'approved') = 'approved' AND v.amount > 0), 0)) >= 0.001
        THEN RAISE(ABORT, 'تفاصيل المخالفات لا تطابق استقطاع المسير؛ راجع بيانات المخالفات') END;`
    : '';
  return `
    SELECT CASE WHEN (COALESCE(NEW.advanceDeduction, 0) > 0 OR EXISTS (
      SELECT 1 FROM driver_advances a WHERE ${eligibleAdvance}
    )) AND (EXISTS (
      SELECT 1 FROM payroll_advance_allocations x WHERE x.driverId = NEW.driverId
    ) OR EXISTS (
      SELECT 1 FROM driver_payrolls p WHERE p.driverId = NEW.driverId AND p.status = 'paid'
        AND p.id <> NEW.id AND COALESCE(p.advanceDeduction, 0) > 0
        AND COALESCE(p.advanceAllocationsRecorded, 0) <> 1
    )) THEN RAISE(ABORT, 'أقساط سلف قديمة تحتاج مراجعة يدوية قبل صرف مسير جديد لهذا السائق') END;
    SELECT CASE WHEN EXISTS (
      SELECT 1 FROM driver_advances a WHERE ${eligibleAdvance} AND (
        ABS(a.remainingAmount * 100 - ROUND(a.remainingAmount * 100)) > 0.000001 OR
        ABS(a.monthlyInstallment * 100 - ROUND(a.monthlyInstallment * 100)) > 0.000001 OR
        ABS(COALESCE(a.repaidAmount, 0) * 100 - ROUND(COALESCE(a.repaidAmount, 0) * 100)) > 0.000001)
    ) OR EXISTS (
      SELECT 1 FROM cash_settlements s WHERE s.driverId = NEW.driverId AND substr(s.date, 1, 7) = NEW.month
        AND s.status = 'approved' AND s.difference < 0
        AND ABS(s.difference * 100 - ROUND(s.difference * 100)) > 0.000001
    ) OR EXISTS (
      SELECT 1 FROM violations v WHERE v.driverId = NEW.driverId AND substr(v.date, 1, 7) = NEW.month
        AND v.status = 'unpaid' AND COALESCE(NULLIF(v.approvalStatus, ''), 'approved') = 'approved' AND v.amount > 0
        AND ABS(v.amount * 100 - ROUND(v.amount * 100)) > 0.000001
    ) ${manualPrecision} THEN RAISE(ABORT, 'توجد استقطاعات بكسور أصغر من هللة؛ صحح المبلغ قبل الصرف') END;
    SELECT CASE WHEN 0 ${manualNegative}
      THEN RAISE(ABORT, 'لا يمكن اعتماد استقطاع بقيمة سالبة') END;
    SELECT CASE WHEN EXISTS (
      SELECT 1 FROM payroll_deduction_items i JOIN driver_advances a ON a.id = i.sourceId
      WHERE i.driverId = NEW.driverId AND i.kind = 'advance' AND i.month > NEW.month
        AND substr(COALESCE(NULLIF(a.disbursedDate, ''), NULLIF(a.approvedAt, ''), a.requestDate), 1, 7) <= NEW.month
    ) THEN RAISE(ABORT, 'لا يمكن صرف أقساط سلف لشهر أقدم من مسير صُرف لاحقاً') END;
    SELECT CASE WHEN ABS(COALESCE(NEW.advanceDeduction, 0) - COALESCE((
      SELECT SUM(MIN(a.monthlyInstallment, ${available})) FROM driver_advances a WHERE ${eligibleAdvance}
    ), 0)) >= 0.001 THEN RAISE(ABORT, 'تغيرت أقساط السلف؛ أعد سحب الاستقطاعات قبل الصرف') END;
    ${totalCheck}
    ${violationCheck}
    INSERT INTO payroll_deduction_items (id, payrollId, driverId, month, kind, sourceId, amount)
      SELECT lower(hex(randomblob(16))), NEW.id, NEW.driverId, NEW.month, 'advance', a.id,
        MIN(a.monthlyInstallment, ${available})
      FROM driver_advances a WHERE ${eligibleAdvance};
    INSERT INTO payroll_deduction_items (id, payrollId, driverId, month, kind, sourceId, amount)
      SELECT lower(hex(randomblob(16))), NEW.id, NEW.driverId, NEW.month, 'cash', s.id, -s.difference
      FROM cash_settlements s WHERE s.driverId = NEW.driverId AND substr(s.date, 1, 7) = NEW.month
        AND s.status = 'approved' AND s.difference < 0;
    INSERT INTO payroll_deduction_items (id, payrollId, driverId, month, kind, sourceId, amount)
      SELECT lower(hex(randomblob(16))), NEW.id, NEW.driverId, NEW.month, 'violation', v.id, v.amount
      FROM violations v WHERE v.driverId = NEW.driverId AND substr(v.date, 1, 7) = NEW.month
        AND v.status = 'unpaid' AND COALESCE(NULLIF(v.approvalStatus, ''), 'approved') = 'approved' AND v.amount > 0;
    ${manual}
    UPDATE driver_payrolls SET advanceAllocationsRecorded = 1 WHERE id = NEW.id;
  `;
}

const ledgerSchema = [
    `CREATE TABLE IF NOT EXISTS payroll_advance_allocations (
      payrollId TEXT NOT NULL, advanceId TEXT NOT NULL, driverId TEXT NOT NULL, month TEXT NOT NULL,
      amount REAL NOT NULL CHECK(amount > 0), createdAt TEXT NOT NULL,
      PRIMARY KEY (payrollId, advanceId), UNIQUE (advanceId, month))`,
    `CREATE TABLE IF NOT EXISTS payroll_deduction_items (
      id TEXT PRIMARY KEY, payrollId TEXT NOT NULL REFERENCES driver_payrolls(id) ON DELETE RESTRICT, driverId TEXT NOT NULL, month TEXT NOT NULL,
      kind TEXT NOT NULL, sourceId TEXT NOT NULL, amount REAL NOT NULL CHECK(amount > 0),
      paidAmount REAL NOT NULL DEFAULT 0 CHECK(paidAmount >= 0 AND paidAmount <= amount),
      UNIQUE(payrollId, kind, sourceId))`,
    `CREATE TABLE IF NOT EXISTS payroll_deduction_payments (
      id TEXT PRIMARY KEY, itemId TEXT NOT NULL REFERENCES payroll_deduction_items(id) ON DELETE RESTRICT, amount REAL NOT NULL CHECK(amount > 0),
      confirmedById TEXT NOT NULL, confirmedByName TEXT NOT NULL, confirmedAt TEXT NOT NULL)`,
    'CREATE INDEX IF NOT EXISTS payroll_deduction_items_source ON payroll_deduction_items(kind, sourceId)',
    'CREATE INDEX IF NOT EXISTS payroll_deduction_items_driver_month ON payroll_deduction_items(driverId, month)',
    'CREATE INDEX IF NOT EXISTS payroll_deduction_payments_item ON payroll_deduction_payments(itemId)',
];

export const payrollLedgerRequiredColumns: Record<string, string[]> = {
  payroll_advance_allocations: ['payrollId', 'advanceId', 'driverId', 'month', 'amount', 'createdAt'],
  payroll_deduction_items: ['id', 'payrollId', 'driverId', 'month', 'kind', 'sourceId', 'amount', 'paidAmount'],
  payroll_deduction_payments: ['id', 'itemId', 'amount', 'confirmedById', 'confirmedByName', 'confirmedAt'],
};

async function requireUniqueId(db: D1Database, table: string): Promise<void> {
  const info = await db.prepare(`PRAGMA table_info("${table}")`).all<{ name: string; pk: number }>();
  const primaryKey = (info.results || []).filter((column) => column.pk > 0);
  if (primaryKey.length === 1 && primaryKey[0].name === 'id') return;

  const indexes = await db.prepare(`PRAGMA index_list("${table}")`).all<{ name: string; unique: number; partial: number }>();
  for (const index of indexes.results || []) {
    if (!index.unique || index.partial) continue;
    const name = index.name.replace(/"/g, '""');
    const columns = await db.prepare(`PRAGMA index_info("${name}")`).all<{ name: string | null }>();
    if (columns.results?.length === 1 && columns.results[0].name === 'id') return;
  }
  throw new Error(`تعذر حماية المسيرات: يجب أن يكون معرف جدول ${table} مفتاحاً فريداً قبل إنشاء الروابط؛ راجع قاعدة البيانات`);
}

export async function ensurePayrollGuardSchema(db: D1Database, scope: 'all' | 'source' | 'advance' = 'all'): Promise<void> {
  const payrollColumns = await db.prepare('PRAGMA table_info("driver_payrolls")').all<{ name: string }>();
  const columns = new Set((payrollColumns.results || []).map((column) => column.name));
  const missing = ['id', 'driverId', 'month', 'status'].filter((column) => !columns.has(column));
  if (missing.length) {
    throw new Error(`تعذر حماية المسيرات: جدول driver_payrolls مفقود أو تنقصه الأعمدة: ${missing.join(', ')}`);
  }
  const marker = await db.prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger'
    AND name IN ('payroll_deductions_v2_insert', 'payroll_deductions_v3_insert') LIMIT 1`).first();
  const required = scope === 'all' ? payrollLedgerRequiredColumns
    : scope === 'advance'
      ? { payroll_advance_allocations: ['advanceId'], payroll_deduction_items: ['kind', 'sourceId'] }
      : { payroll_deduction_items: ['kind', 'sourceId'] };
  let allExist = true;
  const existingTables = new Set<string>();
  for (const [table, fields] of Object.entries(required)) {
    const info = await db.prepare(`PRAGMA table_info("${table}")`).all<{ name: string }>();
    const present = new Set((info.results || []).map((column) => column.name));
    if (!present.size && marker) throw new Error(`تعذر حماية المسيرات: جدول ${table} مفقود رغم وجود سجل استقطاعات سابق؛ راجع النسخة الاحتياطية`);
    if (!present.size) allExist = false;
    else existingTables.add(table);
    const missingFields = fields.filter((field) => !present.has(field));
    if (present.size && missingFields.length) throw new Error(`تعذر حماية المسيرات: جدول ${table} تنقصه الأعمدة: ${missingFields.join(', ')}`);
  }
  if (allExist) return;
  if (!existingTables.has('payroll_deduction_items')) await requireUniqueId(db, 'driver_payrolls');
  if (scope === 'all' && !existingTables.has('payroll_deduction_payments') && existingTables.has('payroll_deduction_items')) {
    await requireUniqueId(db, 'payroll_deduction_items');
  }
  const statements = scope === 'all' ? ledgerSchema
    : scope === 'advance' ? [ledgerSchema[0], ledgerSchema[1], ledgerSchema[3]]
    : [ledgerSchema[1], ledgerSchema[3]];
  await db.batch(statements.map((sql) => db.prepare(sql)));
}

/**
 * Replace the old immediately-applied allocation triggers in one D1 batch.
 * The marker trigger is created last, so a failed migration is retried.
 */
export async function ensurePayrollAdvanceSchema(db: D1Database, payrollColumns: Set<string>): Promise<void> {
  await ensurePayrollGuardSchema(db);
  const marker = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = 'payroll_deductions_v3_insert'").first();
  if (marker) return;
  const items = payrollItems(payrollColumns);
  const statements = [
    'DROP TRIGGER IF EXISTS payroll_advance_allocation_apply',
    'DROP TRIGGER IF EXISTS payroll_advance_on_insert',
    'DROP TRIGGER IF EXISTS payroll_advance_on_pay',
    'DROP TRIGGER IF EXISTS payroll_deductions_v2_pay',
    'DROP TRIGGER IF EXISTS payroll_deductions_v2_insert',
    `CREATE TRIGGER IF NOT EXISTS payroll_deduction_payment_validate BEFORE INSERT ON payroll_deduction_payments BEGIN
      SELECT CASE WHEN NOT EXISTS (
        SELECT 1 FROM payroll_deduction_items i JOIN driver_payrolls p ON p.id = i.payrollId
        WHERE i.id = NEW.itemId AND p.status = 'paid' AND NEW.amount > 0
          AND NEW.amount <= ROUND(i.amount - i.paidAmount, 2)
          AND (i.kind <> 'advance' OR EXISTS (
            SELECT 1 FROM driver_advances a WHERE a.id = i.sourceId AND a.driverId = i.driverId
              AND a.remainingAmount + 0.000001 >= NEW.amount))
      ) THEN RAISE(ABORT, 'المبلغ غير صالح أو تغير رصيد الاستقطاع؛ أعد تحميل البيانات') END;
    END`,
    `CREATE TRIGGER IF NOT EXISTS payroll_deduction_payment_apply AFTER INSERT ON payroll_deduction_payments BEGIN
      UPDATE driver_advances SET repaidAmount = ROUND(COALESCE(repaidAmount, 0) + NEW.amount, 2),
        remainingAmount = ROUND(remainingAmount - NEW.amount, 2),
        status = CASE WHEN ROUND(remainingAmount - NEW.amount, 2) = 0 THEN 'paid' ELSE 'partially_paid' END
      WHERE id = (SELECT sourceId FROM payroll_deduction_items WHERE id = NEW.itemId AND kind = 'advance');
      UPDATE payroll_deduction_items SET paidAmount = ROUND(paidAmount + NEW.amount, 2) WHERE id = NEW.itemId;
    END`,
    `CREATE TRIGGER IF NOT EXISTS payroll_deductions_v3_pay AFTER UPDATE OF status ON driver_payrolls
      WHEN NEW.status = 'paid' AND OLD.status IS NOT 'paid' BEGIN ${items} END`,
    `CREATE TRIGGER IF NOT EXISTS payroll_deductions_v3_insert AFTER INSERT ON driver_payrolls
      WHEN NEW.status = 'paid' BEGIN ${items} END`,
  ];
  await db.batch(statements.map((sql) => db.prepare(sql)));
}
