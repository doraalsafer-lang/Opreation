import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AuthProvider } from '../src/context/AuthContext';
import { LanguageProvider } from '../src/context/LanguageContext';
import { NotificationProvider } from '../src/context/NotificationContext';
import { Sidebar } from '../src/components/common/Sidebar';
import { VehicleShiftManager } from '../src/modules/vehicles/VehicleShiftManager';
import { TaskManagement } from '../src/modules/tasks/TaskManagement';
import { FuelManagement } from '../src/modules/fuel/FuelManagement';
import { ViolationManagement } from '../src/modules/violations/ViolationManagement';
import { FreelancerManagement } from '../src/modules/freelancers/FreelancerManagement';
import { PlatformInvoiceFilterStudio } from '../src/modules/payroll/PlatformInvoiceFilterStudio';

test('SH can navigate operational sections but cannot see administrative or write controls', () => {
  const savedStorage = globalThis.localStorage;
  const values: Record<string, string> = {
    fleetops_session_token: 'test-token',
    fleetops_current_user: JSON.stringify({
      id: 'sh', fullName: 'Stakeholder', iqamaNumber: '123', email: 'sh@example.test',
      jobTitle: 'Stakeholder', phone: '1', role: 'stakeholder', status: 'active',
    }),
  };
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key: string) => values[key] || null },
  });
  try {
    const render = (content: React.ReactNode) => renderToStaticMarkup(
      <LanguageProvider><AuthProvider><NotificationProvider>{content}</NotificationProvider></AuthProvider></LanguageProvider>
    );
    const sidebar = render(<Sidebar activeTab="dashboard" setActiveTab={() => {}} isOpen onClose={() => {}} />);
    assert.match(sidebar, /إدارة السائقين/);
    assert.match(sidebar, /رواتب ومستحقات المناديب/);
    assert.doesNotMatch(sidebar, /المستخدمون والصلاحيات|إعدادات النظام|النسخ الاحتياطي|سجل النشاط والأمان|إدارة المحذوفات/);

    const shifts = render(
      <VehicleShiftManager
        vehicles={[]} drivers={[]} shifts={[]}
        onEditVehicle={() => {}} onOpenCreateShift={() => {}} onEditShift={() => {}}
        onEndShift={() => {}} onDeleteShift={() => {}}
      />
    );
    assert.match(shifts, /طباعة الجدول الدائم/);
    assert.doesNotMatch(shifts, /تسجيل وردية تشغيلية/);
    const tasks = render(<TaskManagement />);
    assert.doesNotMatch(tasks, /إسناد مهمة جديدة/);
    const fuel = render(<FuelManagement />);
    assert.match(fuel, /تصدير إكسيل/);
    assert.match(fuel, /آخر 7 أيام حتى اليوم/);
    assert.match(fuel, /الشهر الحالي حتى اليوم/);
    assert.match(fuel, /فترة محددة/);
    assert.doesNotMatch(fuel, /تسجيل صرف حصة وقود|إصدار بطاقة لمندوب/);
    const violations = render(<ViolationManagement />);
    assert.doesNotMatch(violations, /تسجيل مخالفة جديدة/);
    const freelancers = render(<FreelancerManagement />);
    assert.doesNotMatch(freelancers, /إضافة حساب للمخزون|تأجير لكابتن فريلانسر|تسليم حزمة لمشرف/);
    const invoices = render(<PlatformInvoiceFilterStudio />);
    assert.match(invoices, /سجل الإيرادات/);
    assert.doesNotMatch(invoices, /استوديو رفع واعتماد الفواتير/);
  } finally {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: savedStorage });
  }
});
