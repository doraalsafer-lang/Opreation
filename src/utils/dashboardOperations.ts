import type { AttendanceRecord, MaintenanceRecord, TaskRecord, Vehicle } from '../types';
import { isPerformanceDate } from './driverPerformance';

function validateStatuses<T extends { status: string }>(records: T[], statuses: readonly string[], collection: string): T[] {
  if (records.some((record) => !record || typeof record.status !== 'string' || !statuses.includes(record.status))) {
    throw new Error(`بيانات الحالة في ${collection} غير صالحة؛ يرجى مراجعة السجلات`);
  }
  return records;
}

export const validateDashboardVehicles = (records: Vehicle[]) =>
  validateStatuses(records, ['available', 'assigned', 'in_operation', 'maintenance', 'accident', 'inactive', 'sold'], 'vehicles');

export const validateDashboardTasks = (records: TaskRecord[]) =>
  validateStatuses(records, ['new', 'assigned', 'in_progress', 'pending', 'completed', 'rejected', 'overdue'], 'tasks');

export const validateDashboardMaintenance = (records: MaintenanceRecord[]) =>
  validateStatuses(records, ['requested', 'approved', 'in_progress', 'completed', 'cancelled'], 'maintenance_records');

export function validateDashboardAttendance(records: AttendanceRecord[]): AttendanceRecord[] {
  validateStatuses(records, ['present', 'absent', 'late', 'vacation', 'sick', 'emergency_leave'], 'attendance');
  if (records.some((record) => !isPerformanceDate(record.date))) {
    throw new Error('تاريخ سجل حضور غير صالح؛ يرجى مراجعة السجلات');
  }
  return records;
}
