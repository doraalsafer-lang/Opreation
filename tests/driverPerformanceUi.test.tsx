import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Sidebar } from '../src/components/common/Sidebar';
import { AuthProvider } from '../src/context/AuthContext';
import { LanguageProvider } from '../src/context/LanguageContext';
import { DriverPerformanceDashboard } from '../src/modules/performance/DriverPerformanceDashboard';
import type { UserProfile } from '../src/types';
import type {
  DriverPerformanceConfigInput,
  DriverPerformanceRecord,
  DriverPerformanceSummary,
} from '../src/types/driverPerformance';
import { summarizeDriverPerformance } from '../src/utils/driverPerformance';
import { buildDriverPerformancePrintHtml } from '../src/utils/printDriverPerformance';
import { mergeThreePlPerformanceRecords } from '../src/services/driverPerformanceService';

const config: DriverPerformanceConfigInput = {
  periodDays: 30,
  weights: { workingHours: 20, orders: 40, delayMinutes: 10, distanceKm: 10, violations: 20, deliveryRate: 0, acceptanceRate: 0 },
  targets: { workingHours: 240, orders: 300, delayMinutes: 60, distanceKm: 3000, violations: 2, deliveryRate: 100, acceptanceRate: 100 },
};

function summaryFixtures(): DriverPerformanceSummary[] {
  const drivers = Array.from({ length: 9 }, (_, index) => ({
    id: `driver-${index}`, fullName: index === 0 ? '<script>danger()</script>' : `Driver ${index + 1}`,
  }));
  const records = drivers.map((driver, index): DriverPerformanceRecord => ({
    id: `r${index}`, driverId: driver.id, driverName: driver.fullName,
    periodStart: '2026-01-01', periodEnd: '2026-01-30', workingHours: 240, orders: 300,
    delayMinutes: 0, distanceKm: 3000, violations: index, notes: '', improvementInstructions: '',
    deliveryRate: 85, acceptanceRate: 90, source: 'csv', importId: 'batch',
    createdById: 'gm', createdByName: 'Manager', updatedById: 'gm', updatedByName: 'Manager',
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', revision: 0,
  }));
  return summarizeDriverPerformance(drivers, records, '2026-01-01', '2026-01-30', config);
}

test('individual and group reports are bilingual, escaped, paginated and use the approved letterhead', () => {
  const summaries = summaryFixtures();
  for (const language of ['ar', 'en'] as const) {
    const html = buildDriverPerformancePrintHtml({
      summaries, comparisonSummaries: summaries, config, periodStart: '2026-01-01', periodEnd: '2026-01-30',
      generatedAt: '2026-01-31T12:34:56.000Z', language,
    });
    assert.match(html, new RegExp(`<html lang="${language}" dir="${language === 'en' ? 'ltr' : 'rtl'}">`));
    const pageCount = (html.match(/class="lh-sheet lh-paged"/g) || []).length;
    assert.equal(pageCount, summaries.length);
    assert.equal((html.match(/class="lh-layer lh-header"/g) || []).length, pageCount);
    assert.equal((html.match(/class="lh-layer lh-footer"/g) || []).length, pageCount);
    assert.equal((html.match(/class="perf-kpis"/g) || []).length, summaries.length);
    assert.equal((html.match(/class="perf-charts"/g) || []).length, summaries.length);
    assert.match(html, /n=9/);
    assert.match(html, /&lt;script&gt;danger\(\)&lt;\/script&gt;/);
    assert.doesNotMatch(html, /<script>danger\(\)<\/script>/);
    assert.match(html, language === 'ar' ? /أولوية إسناد العمل/ : /assignment priority/);
    assert.match(html, language === 'ar' ? /طلب \/ ساعة/ : /Orders\/hour/);
    assert.match(html, language === 'ar' ? /التوصيل %/ : /Delivery %/);
    assert.match(html, language === 'ar' ? /الاستلام %/ : /Acceptance %/);
    assert.doesNotMatch(html, /التفاصيل الكاملة في الصفحات التالية|Full details appear on the following pages/);
    assert.doesNotMatch(html, /أوزان ومستهدفات التقييم|Scoring weights and targets|متوسط النسب تقديري|Rate averages are estimated/);
  }
  const one = buildDriverPerformancePrintHtml({
    summaries: [summaries[0]], config: null, periodStart: '2026-01-01', periodEnd: '2026-01-30',
    generatedAt: '2026-01-31T12:34:56.000Z', language: 'en',
  });
  assert.match(one, /Driver performance report/);
  assert.match(one, /Score unavailable until settings are configured/);
  const withNotes = buildDriverPerformancePrintHtml({
    summaries: [{
      ...summaries[0],
      records: [{ ...summaries[0].records[0], notes: '<script>bad()</script>', improvementInstructions: 'Improve <quality>' }],
    }], config, periodStart: '2026-01-01', periodEnd: '2026-01-30',
    generatedAt: '2026-01-31T12:34:56.000Z', language: 'en',
  });
  assert.match(withNotes, /&lt;script&gt;bad\(\)&lt;\/script&gt;/);
  assert.match(withNotes, /Improve &lt;quality&gt;/);
  assert.match(withNotes, /Performance improvement instructions/);
  assert.equal((withNotes.match(/class="lh-sheet lh-paged"/g) || []).length, 1);
  const manyRecords = Array.from({ length: 25 }, (_, index) => ({
    ...summaries[0].records[0],
    id: `period-${index}`,
    periodStart: `2026-01-${String(index + 1).padStart(2, '0')}`,
    periodEnd: `2026-01-${String(index + 1).padStart(2, '0')}`,
    notes: index === 0 ? `ملاحظة بالعربية ${'long note '.repeat(30)}` : '',
    improvementInstructions: index === 24 ? `Improve delivery ${'carefully '.repeat(30)}` : '',
  }));
  for (const language of ['ar', 'en'] as const) {
    const complete = buildDriverPerformancePrintHtml({
      summaries: [{ ...summaries[0], records: manyRecords }],
      config, periodStart: '2026-01-01', periodEnd: '2026-01-30',
      generatedAt: '2026-01-31T12:34:56.000Z', language,
    });
    assert.equal((complete.match(/class="lh-sheet lh-paged"/g) || []).length, 1);
    assert.equal((complete.match(/data-performance-record-id=/g) || []).length, 25);
    assert.match(complete, /ملاحظة بالعربية/);
    assert.match(complete, /Improve delivery/);
    assert.match(complete, language === 'ar' ? /تعليمات تحسين الأداء/ : /Performance improvement instructions/);
    assert.match(complete, language === 'ar' ? /السجل التفصيلي للفترات/ : /Detailed period records/);
    assert.doesNotMatch(complete, /التفاصيل الكاملة في الصفحات التالية|Full details appear on the following pages/);
    assert.doesNotMatch(complete, /أوزان ومستهدفات التقييم|Scoring weights and targets/);
  }
  const noData = buildDriverPerformancePrintHtml({
    summaries: [{ ...summaries[0], records: [], totals: null, coveredDays: 0, score: null, priority: null }],
    config: null, periodStart: '2026-01-01', periodEnd: '2026-01-30',
    generatedAt: '2026-01-31T12:34:56.000Z', language: 'en',
  });
  assert.match(noData, /No performance data for this period/);
  assert.match(noData, /No recorded periods to chart/);
  assert.match(noData, /Comparison needs at least two drivers/);
  const oneWithComparison = buildDriverPerformancePrintHtml({
    summaries: [summaries[0]], comparisonSummaries: summaries, config,
    periodStart: '2026-01-01', periodEnd: '2026-01-30', generatedAt: '', language: 'en',
  });
  assert.match(oneWithComparison, /n=9/);
  assert.doesNotMatch(oneWithComparison, /Driver 2/);
  const missingRate = {
    ...summaries[0], rates: { ...summaries[0].rates, deliveryRate: null }, score: null, priority: null,
  };
  const weightedConfig = { ...config, weights: { ...config.weights, orders: 30, deliveryRate: 10 } };
  const incomplete = buildDriverPerformancePrintHtml({
    summaries: [missingRate], comparisonSummaries: [missingRate, summaries[1]], config: weightedConfig,
    periodStart: '2026-01-01', periodEnd: '2026-01-30', generatedAt: '', language: 'en',
  });
  assert.match(incomplete, /Score unavailable because a weighted rate is missing/);
  assert.match(incomplete, /Delivery rate<\/div><strong>—<\/strong>/);
  assert.doesNotMatch(incomplete, /On-time delivery/);
  assert.throws(() => buildDriverPerformancePrintHtml({
    summaries: [{ ...summaries[0], boundaryRecords: [{} as DriverPerformanceRecord] }],
    config, periodStart: '2026-01-15', periodEnd: '2026-01-30', generatedAt: '', language: 'ar',
  }), /السجلات المتقاطعة/);
});

test('3PL rider, quality and distance reports merge into one dashboard performance record', () => {
  const driver = { id: 'd1', fullName: 'Ahmed', riderId: 'R-100', status: 'active' };
  const merged = mergeThreePlPerformanceRecords(
    [driver],
    [],
    [{ driverId: 'd1', riderId: 'R-100', driverName: 'Ahmed', periodStart: '2026-11-01', periodEnd: '2026-11-30',
      actualWorkingHours: 200, completedDeliveries: 300, lostHours: 2, workingDays: 20, acceptanceRate: 95,
      payableKm: 0, cityName: 'Riyadh', contractName: 'Jahez', importId: 'i1' } as never],
    [{ driverId: 'd1', riderId: 'R-100', periodStart: '2026-11-01', periodEnd: '2026-11-30',
      completedOrders: 100, completedOrdersInTime: 92, finalDeliveryQualityScore: 94, segment: 'B', grossOrders: 100,
      importId: 'i1' } as never],
    [{ driverId: 'd1', riderId: 'R-100', recordDate: '2026-11-30', periodStart: '2026-11-01', periodEnd: '2026-11-30',
      payableKm: 900, totalKm: 950, completedDeliveries: 40, importId: 'i1' } as never],
  );
  assert.equal(merged.length, 1);
  assert.equal(merged[0].driverId, 'd1');
  assert.equal(merged[0].workingHours, 200);
  assert.equal(merged[0].orders, 300);
  assert.equal(merged[0].delayMinutes, 120);
  assert.equal(merged[0].distanceKm, 900);
  assert.equal(merged[0].acceptanceRate, 95);
  assert.equal(merged[0].deliveryRate, 92);
  assert.equal(merged[0].threePlScore, 94);
  assert.equal(merged[0].threePlSegment, 'B');
  const evaluated = summarizeDriverPerformance([driver], merged, '2026-11-01', '2026-11-30', null)[0];
  assert.equal(evaluated.score, 94);
  assert.equal(evaluated.qualitySegment, 'B');
  assert.equal(evaluated.priority, 1);
  const threePlHtml = buildDriverPerformancePrintHtml({
    summaries: [evaluated],
    comparisonSummaries: [evaluated],
    config: null,
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
    generatedAt: '2026-11-30T00:00:00Z',
    language: 'en',
  });
  assert.match(threePlHtml, /Score: 94%/);
  assert.match(threePlHtml, /Segment: B/);
  assert.doesNotMatch(threePlHtml, /Score unavailable until settings are configured/);

  const notDuplicated = mergeThreePlPerformanceRecords(
    [driver],
    [{ id: 'manual', driverId: 'd1', driverName: 'Ahmed', periodStart: '2026-11-10', periodEnd: '2026-11-20',
      workingHours: 100, orders: 100, delayMinutes: 0, distanceKm: 100, violations: 0, notes: '', improvementInstructions: '',
      deliveryRate: null, acceptanceRate: null, source: 'manual', importId: null, createdById: 'u', createdByName: 'u',
      updatedById: 'u', updatedByName: 'u', createdAt: 'now', updatedAt: 'now', revision: 0 }],
    [{ driverId: 'd1', riderId: 'R-100', periodStart: '2026-11-01', periodEnd: '2026-11-30',
      actualWorkingHours: 200, completedDeliveries: 300, lostHours: 2, workingDays: 20, acceptanceRate: 95 } as never],
    [], [],
  );
  assert.equal(notDuplicated.length, 1);
  assert.equal(notDuplicated[0].source, '3pl');
  assert.match(notDuplicated[0].id, /^3pl-/);

  const multiRange = mergeThreePlPerformanceRecords(
    [driver],
    [],
    [
      { driverId: 'd1', riderId: 'R-100', periodStart: '2026-11-01', periodEnd: '2026-11-30',
        actualWorkingHours: 200, completedDeliveries: 300, lostHours: 2, workingDays: 20, acceptanceRate: 95 } as never,
      { driverId: 'd1', riderId: 'R-100', periodStart: '2026-11-30', periodEnd: '2026-11-30',
        actualWorkingHours: 8, completedDeliveries: 12, lostHours: 0, workingDays: 1, acceptanceRate: 96 } as never,
    ],
    [], [],
  );
  const daily = summarizeDriverPerformance([driver], multiRange, '2026-11-30', '2026-11-30', null)[0];
  assert.equal(daily.boundaryRecords.length, 0);
  assert.equal(daily.totals?.orders, 12);

  const diagnostics: string[] = [];
  const invalidHours = mergeThreePlPerformanceRecords(
    [driver],
    [],
    [{ driverId: 'd1', riderId: 'R-100', periodStart: '2026-11-30', periodEnd: '2026-11-30',
      actualWorkingHours: 25, completedDeliveries: 1, lostHours: 0.5, workingDays: 1, acceptanceRate: 95 } as never],
    [], [],
    diagnostics,
  );
  assert.equal(invalidHours.length, 0);
  assert.match(diagnostics[0], /3pl-d1-2026-11-30.*ساعات العمل/);
});

test('performance navigation is available to operations but not the freelancer-only role', () => {
  const oldStorage = globalThis.localStorage;
  const user: UserProfile = {
    id: 'manager', fullName: 'Manager', iqamaNumber: '1000000000', email: '', role: 'general_manager',
    jobTitle: '', phone: '', status: 'active',
  };
  let activeUser = user;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem(key: string) {
        if (key === 'fleetops_session_token') return 'token';
        if (key === 'fleetops_current_user') return JSON.stringify(activeUser);
        return null;
      },
    },
  });
  try {
    const tree = () => <LanguageProvider><AuthProvider>
      <Sidebar activeTab="driver_performance" setActiveTab={() => {}} isOpen onClose={() => {}} />
      <DriverPerformanceDashboard />
    </AuthProvider></LanguageProvider>;
    const managerHtml = renderToStaticMarkup(tree());
    assert.match(managerHtml, /لوحة أداء المناديب والتشغيل/);
    assert.match(managerHtml, /لوحة أداء المناديب/);
    assert.match(managerHtml, /المصدر الرسمي للوحة الأداء/);
    activeUser = { ...user, role: 'freelancer_manager' };
    const freelancerHtml = renderToStaticMarkup(tree());
    assert.doesNotMatch(freelancerHtml, /رفع وإدارة تقارير 3PL/);
    assert.match(freelancerHtml, /لا تتوفر لك صلاحية عرض هذه اللوحة/);
  } finally {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: oldStorage });
  }
});
