import type { AccidentRecord, AccidentPayrollDeductionMode } from '../types';
import { apiFetch, invalidateCache } from './dataService';

async function parseResponse<T>(response: Response, message: string): Promise<T> {
  const data = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok || !data) throw new Error(data?.error || message);
  return data;
}

export type AccidentSavePayload = Partial<AccidentRecord> & {
  stopVehicle?: boolean;
  restoreVehicleToService?: boolean;
};

export async function saveAccidentWorkflow(
  payload: AccidentSavePayload,
  accidentId?: string,
): Promise<AccidentRecord> {
  const endpoint = accidentId ? `accidents/${encodeURIComponent(accidentId)}` : 'accidents';
  const response = await apiFetch(`/api/${endpoint}`, {
    method: accidentId ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const result = await parseResponse<{ data?: AccidentRecord; id?: string }>(response, 'تعذر حفظ سير الحادث');
  invalidateCache('accidents');
  if (!result.data) throw new Error('استجابة حفظ الحادث غير مكتملة');
  return result.data;
}

export async function postAccidentLiability(
  accidentId: string,
  mode: AccidentPayrollDeductionMode,
  installmentsCount: number,
): Promise<string> {
  const response = await apiFetch(`/api/accidents/${encodeURIComponent(accidentId)}/post-liability`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ payrollDeductionMode: mode, payrollInstallmentsCount: installmentsCount }),
  });
  const result = await parseResponse<{ id?: string }>(response, 'تعذر ترحيل تحمل الحادث');
  invalidateCache('accidents');
  return result.id || '';
}
