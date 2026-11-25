import { apiFetch } from './dataService';

export interface PayrollSchemaTable {
  name: string;
  status: 'ready' | 'missing' | 'incomplete';
  missingColumns: string[];
}

export async function inspectPayrollSchema(): Promise<PayrollSchemaTable[]> {
  const response = await apiFetch('/api/payroll_schema_status');
  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error('استجابة فحص جداول المسير غير صالحة');
    throw error;
  }
  if (!response.ok) {
    if (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string') {
      throw new Error(body.error);
    }
    throw new Error(`تعذر فحص جداول المسير (HTTP ${response.status})`);
  }
  if (!body || typeof body !== 'object' || !('tables' in body) || !Array.isArray(body.tables) || body.tables.length === 0) {
    throw new Error('استجابة فحص جداول المسير غير صالحة');
  }
  return body.tables.map((row: unknown) => {
    if (!row || typeof row !== 'object' || !('name' in row) || typeof row.name !== 'string' ||
        !('status' in row) || !['ready', 'missing', 'incomplete'].includes(String(row.status)) ||
        !('missingColumns' in row) || !Array.isArray(row.missingColumns) ||
        !row.missingColumns.every((column: unknown) => typeof column === 'string') ||
        (row.status === 'ready') !== (row.missingColumns.length === 0)) {
      throw new Error('استجابة فحص جداول المسير غير صالحة');
    }
    if (row.status !== 'ready' && row.status !== 'missing' && row.status !== 'incomplete') {
      throw new Error('استجابة فحص جداول المسير غير صالحة');
    }
    return { name: row.name, status: row.status, missingColumns: row.missingColumns };
  });
}
