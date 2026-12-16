import type {
  DriverPerformanceConfigInput,
  DriverPerformanceRecord,
  DriverPerformanceSummary,
} from '../types/driverPerformance';
import { PERFORMANCE_RATE_METRICS } from '../types/driverPerformance';
import { BRAND } from './brandAssets';
import { isPerformanceDate } from './driverPerformance';
import { escapeHtml } from './exportUtils';
import { buildLetterheadDocument, getDocTitleBarHtml } from './letterhead';
import { fitPerformancePrintHtml } from './performancePrintFit';
import { openPrintWindow } from './printDocumentHelpers';
import { getPrintLocale, type PrintLanguage } from './printI18n';

export interface PerformancePrintOptions {
  summaries: DriverPerformanceSummary[];
  /** All drivers in the same report period and platform/contract scope, not just the printed selection. */
  comparisonSummaries?: DriverPerformanceSummary[];
  periodStart: string;
  periodEnd: string;
  config: DriverPerformanceConfigInput | null;
  generatedAt: string;
  language: PrintLanguage;
  platformLabel?: string;
  contractLabel?: string;
  archived?: boolean;
}

type Translate = (ar: string, en: string) => string;
type FormatNumber = (value: number | null | undefined, decimals?: number) => string;

function trendChart(records: DriverPerformanceRecord[], tx: Translate): string {
  const recent = records.slice(-7);
  if (!recent.length) {
    return `<div class="perf-chart-empty">${tx('لا توجد سجلات لعرض الرسم.', 'No recorded periods to chart.')}</div>`;
  }
  const ordersMax = Math.max(1, ...recent.map((record) => record.orders));
  const distanceMax = Math.max(1, ...recent.map((record) => record.distanceKm));
  const step = 340 / recent.length;
  const points: string[] = [];
  const bars = recent.map((record, index) => {
    const x = 30 + step * (index + 0.5);
    const height = 66 * record.orders / ordersMax;
    const y = 87 - 66 * record.distanceKm / distanceMax;
    points.push(`${x.toFixed(2)},${y.toFixed(2)}`);
    return `<g data-record-id="${escapeHtml(record.id)}">
      <rect x="${(x - 11).toFixed(2)}" y="${(87 - height).toFixed(2)}" width="22" height="${height.toFixed(2)}" rx="2" fill="${BRAND.navyMid}"/>
      <text x="${x.toFixed(2)}" y="106" text-anchor="middle" direction="ltr">${escapeHtml(record.periodStart)}</text>
    </g>`;
  }).join('');
  const dots = points.map((point) => {
    const [x, y] = point.split(',');
    return `<circle cx="${x}" cy="${y}" r="3" fill="${BRAND.goldDark}" stroke="#fff" stroke-width="1"/>`;
  }).join('');
  return `<svg class="perf-trend-svg" viewBox="0 0 400 112" role="img"
    aria-label="${tx('الطلبات والمسافة لكل فترة مسجلة', 'Orders and distance for each recorded period')}">
    <line x1="20" x2="380" y1="87" y2="87" stroke="#94a3b8" stroke-width="1"/>
    ${bars}<polyline points="${points.join(' ')}" fill="none" stroke="${BRAND.goldDark}" stroke-width="2.5"/>${dots}
  </svg>
  <div class="perf-legend"><span><i class="perf-key perf-key-navy"></i>${tx('الطلبات', 'Orders')}</span>
    <span><i class="perf-key perf-key-gold"></i>${tx('المسافة كم', 'Distance km')}</span></div>
  <div class="perf-chart-caption">${tx('آخر 7 فترات؛ المحور يعرض تاريخ بداية الفترة، ولكل مؤشر مقياسه.', 'Latest 7 periods; dates mark period starts and each metric uses its own scale.')}</div>`;
}

function comparisonChart(
  summary: DriverPerformanceSummary,
  comparisonSummaries: DriverPerformanceSummary[] | undefined,
  tx: Translate,
  number: FormatNumber,
): string {
  const comparable = (comparisonSummaries || []).filter((item) => item.totals && !item.boundaryRecords.length);
  if (!summary.totals || comparable.length < 2) {
    return `<div class="perf-chart-empty">${tx('تحتاج المقارنة إلى بيانات مندوبين اثنين على الأقل ضمن نطاق التقرير.', 'Comparison needs at least two drivers with data in the report scope.')}</div>`;
  }
  const metrics = [
    { label: tx('الطلبات', 'Orders'), read: (item: DriverPerformanceSummary) => item.totals?.orders ?? null },
    { label: tx('الساعات', 'Hours'), read: (item: DriverPerformanceSummary) => item.totals?.workingHours ?? null },
    { label: tx('التقييم %', 'Score %'), read: (item: DriverPerformanceSummary) => item.score },
  ];
  const rows = metrics.map(({ label, read }) => {
    const values = comparable.map(read).filter((value): value is number => value !== null);
    const actual = read(summary);
    if (actual === null || values.length < 2) {
      return `<div class="perf-compare-row"><span>${label}</span><span class="perf-compare-unavailable">—</span></div>`;
    }
    const average = values.reduce((sum, value) => sum + value, 0) / values.length;
    const scale = Math.max(actual, average, 1);
    return `<div class="perf-compare-row">
      <span>${label}</span>
      <svg viewBox="0 0 100 19" preserveAspectRatio="none" aria-hidden="true">
        <rect x="0" y="1" width="${(100 * actual / scale).toFixed(2)}" height="7" fill="${BRAND.navyMid}"/>
        <rect x="0" y="11" width="${(100 * average / scale).toFixed(2)}" height="7" fill="${BRAND.gold}"/>
      </svg>
      <span dir="ltr" class="perf-compare-values">${escapeHtml(number(actual, 2))} / ${escapeHtml(number(average, 2))} (n=${values.length})</span>
    </div>`;
  }).join('');
  return `${rows}<div class="perf-legend"><span><i class="perf-key perf-key-navy"></i>${tx('المندوب', 'Driver')}</span>
    <span><i class="perf-key perf-key-gold"></i>${tx('متوسط النطاق', 'Scope average')}</span></div>
    <div class="perf-chart-caption">${tx('المتوسط لكل مندوب لديه بيانات ضمن الفلاتر؛ العدد n يبيّن القيم المتاحة.', 'Mean per driver with data in the filters; n is the number of available values.')}</div>`;
}

function recordTable(
  records: DriverPerformanceRecord[],
  tx: Translate,
  number: FormatNumber,
  totals?: DriverPerformanceSummary,
): string {
  const rate = (value: number | null) => value === null ? '—' : `${number(value, 2)}%`;
  const rows = records.map((record) => `<tr data-performance-record-id="${escapeHtml(record.id)}">
    <td class="perf-period" dir="ltr">${escapeHtml(record.periodStart)}${record.periodEnd === record.periodStart ? '' : `<br>${escapeHtml(record.periodEnd)}`}</td>
    <td>${number(record.orders, 0)}</td><td>${number(record.workingHours, 2)}</td>
    <td>${number(record.delayMinutes, 0)}</td><td>${number(record.distanceKm, 2)}</td>
    <td>${number(record.violations, 0)}</td><td>${rate(record.deliveryRate)}</td><td>${rate(record.acceptanceRate)}</td>
  </tr>`).join('');
  const totalRow = totals?.totals ? `<tr class="perf-total-row">
    <td>${tx('الإجمالي / المتوسط', 'Total / average')}</td><td>${number(totals.totals.orders, 0)}</td>
    <td>${number(totals.totals.workingHours, 2)}</td><td>${number(totals.totals.delayMinutes, 0)}</td>
    <td>${number(totals.totals.distanceKm, 2)}</td><td>${number(totals.totals.violations, 0)}</td>
    <td>${rate(totals.rates.deliveryRate)}</td><td>${rate(totals.rates.acceptanceRate)}</td>
  </tr>` : '';
  return `<table class="lh-table perf-record-table">
    <thead><tr><th>${tx('الفترة', 'Period')}</th><th>${tx('طلبات', 'Orders')}</th>
      <th>${tx('ساعات', 'Hours')}</th><th>${tx('تأخير د', 'Delay min')}</th>
      <th>${tx('المسافة كم', 'Distance km')}</th><th>${tx('مخالفات', 'Violations')}</th>
      <th>${tx('التوصيل %', 'Delivery %')}</th><th>${tx('الاستلام %', 'Acceptance %')}</th></tr></thead>
    <tbody>${rows || `<tr><td colspan="8">${tx('لا توجد سجلات في الفترة.', 'No records in this period.')}</td></tr>`}${totalRow}</tbody>
  </table>`;
}

export function buildDriverPerformancePrintHtml(options: PerformancePrintOptions): string {
  const { summaries, periodStart, periodEnd, config, generatedAt, language } = options;
  if (!summaries.length || !isPerformanceDate(periodStart) || !isPerformanceDate(periodEnd) || periodStart > periodEnd) {
    throw new Error('حدد المناديب وفترة تقرير صحيحة قبل الطباعة');
  }
  if (summaries.some((summary) => typeof summary.driver.fullName !== 'string' || !summary.driver.fullName.trim())) {
    throw new Error('اسم المندوب غير صالح؛ راجع بيانات المندوب قبل الطباعة');
  }
  if (summaries.some((summary) => summary.boundaryRecords.length)) {
    throw new Error('عدّل فترة التقرير لتشمل السجلات المتقاطعة كاملة قبل الطباعة');
  }
  const tx: Translate = (ar, en) => language === 'en' ? en : ar;
  const number: FormatNumber = (value, decimals = 1) => value == null ? '—'
    : value.toLocaleString(getPrintLocale(language), { maximumFractionDigits: decimals });
  const rate = (value: number | null | undefined) => value == null ? '—' : `${number(value, 2)}%`;
  const title = summaries.length === 1
    ? tx('تقرير أداء المندوب', 'Driver performance report')
    : tx('تقرير أداء المناديب والتشغيل', 'Driver and operations performance report');
  const date = generatedAt.replace('T', ' ').replace(/:\d\d(?:\.\d+)?Z$/, ' UTC');
  const ref = `${escapeHtml(periodStart)} — ${escapeHtml(periodEnd)}`;
  const pages: string[] = [];
  const filterBadge = (key: string, label: string, value: string | undefined) => {
    if (!value) return '';
    return `<span>${label}: <span class="perf-filter-text" data-filter="${key}" dir="auto">${escapeHtml(value)}</span></span>`;
  };
  const filterBadges = [
    filterBadge('platform', tx('المنصة', 'Platform'), options.platformLabel),
    filterBadge('contract', tx('العقد', 'Contract'), options.contractLabel),
  ].join('');
  const titleBar = (subtitle: string, pageRef = ref) => getDocTitleBarHtml({
    title, subtitle, ref: pageRef, language,
  });

  for (const summary of summaries) {
    const records = [...summary.records].sort((a, b) => a.periodStart.localeCompare(b.periodStart) || a.id.localeCompare(b.id));
    const identity = summary.missingDriver ? tx('سجل المندوب غير متاح', 'Driver record unavailable')
      : summary.driver.iqamaNumber || summary.driver.id;
    const platforms = [...new Set(records.map((record) => record.platformName || record.platformId || tx('غير محددة', 'Unassigned')))];
    const contracts = [...new Set(records.map((record) => record.contractNumber || record.contractId || tx('بدون عقد محدد', 'No specific contract')))];
    const context = records.length
      ? `${tx('المنصات', 'Platforms')}: ${platforms.join(' / ')} • ${tx('العقود', 'Contracts')}: ${contracts.join(' / ')}`
      : '';
    const usesThreePlScore = records.length > 0 && records.every((record) => record.source === '3pl');
    const hasMissingRates = !usesThreePlScore && !!config && records.length > 0 &&
      PERFORMANCE_RATE_METRICS.some((metric) => config.weights[metric] > 0 && summary.rates[metric] === null);
    const status = !summary.totals ? tx('لا توجد بيانات أداء للفترة.', 'No performance data for this period.')
      : usesThreePlScore && summary.score === null
        ? tx('قيمة الجودة الجاهزة أو التصنيف غير موجودة في تقرير 3PL.', 'The 3PL quality score or segment is missing from the report.')
      : !usesThreePlScore && !config ? tx('التقييم غير متاح حتى ضبط المعايير.', 'Score unavailable until settings are configured.')
        : hasMissingRates ? tx('التقييم غير متاح لنقص نسبة محتسبة.', 'Score unavailable because a weighted rate is missing.') : '';
    const metricCards = [
      { label: tx('إجمالي الطلبات', 'Total orders'), value: number(summary.totals?.orders, 0),
        sub: `${tx('طلب / ساعة', 'Orders/hour')}: ${number(summary.ordersPerHour, 2)}` },
      { label: tx('ساعات العمل', 'Working hours'), value: number(summary.totals?.workingHours, 2), sub: tx('ساعة', 'hours') },
      { label: tx('المسافة المقطوعة', 'Distance covered'), value: number(summary.totals?.distanceKm, 2),
        sub: `${tx('كم / طلب', 'Km/order')}: ${number(summary.kmPerOrder, 2)}` },
      { label: tx('إجمالي التأخير بالدقائق', 'Total delay (min)'), value: number(summary.totals?.delayMinutes, 0), sub: tx('دقيقة', 'minutes') },
      { label: tx('المخالفات المسجلة', 'Recorded violations'), value: number(summary.totals?.violations, 0), sub: tx('مخالفة', 'violations') },
      { label: tx('نسبة التوصيل', 'Delivery rate'), value: rate(summary.rates.deliveryRate), sub: tx('متوسط مرجّح بالأيام', 'Day-weighted average') },
      { label: tx('نسبة استلام الطلب', 'Order acceptance rate'), value: rate(summary.rates.acceptanceRate), sub: tx('متوسط مرجّح بالأيام', 'Day-weighted average') },
      { label: tx('الأيام المسجلة', 'Recorded days'), value: number(summary.totals ? summary.coveredDays : null, 0), sub: tx('يوم ضمن الفترة', 'days in the period') },
    ];
    const fieldPanel = (field: 'notes' | 'improvementInstructions') => {
      const entries = records.filter((record) => record[field]);
      return entries.length ? entries.map((record) => `<div class="perf-observation-entry">
        <div class="perf-observation-period" dir="ltr">${escapeHtml(record.periodStart)}${record.periodEnd === record.periodStart ? '' : ` — ${escapeHtml(record.periodEnd)}`}</div>
        <div class="perf-detail-text" data-record-id="${escapeHtml(record.id)}" data-field="${field}" dir="auto">${escapeHtml(record[field]).replace(/\r/g, '&#13;')}</div>
      </div>`).join('') : `<div>${tx('لا توجد بيانات مسجلة.', 'None recorded.')}</div>`;
    };
    pages.push(`${titleBar(tx('مؤشرات الأداء وأولوية إسناد العمل', 'Performance indicators and assignment priority'))}
      <div class="perf-hero">
        <div class="perf-driver">
          <div class="perf-kicker">${tx('المندوب', 'Driver')}</div>
          <div class="perf-driver-name"><span class="perf-name-part" data-driver-id="${escapeHtml(summary.driver.id)}" dir="auto">${escapeHtml(summary.driver.fullName)}</span></div>
          <div class="perf-badges"><span>${tx('الهوية / المعرف', 'Identity / ID')}: <span dir="auto">${escapeHtml(identity)}</span></span>${filterBadges}</div>
          ${context ? `<div class="perf-context"><span class="perf-context-part" data-driver-id="${escapeHtml(summary.driver.id)}">${escapeHtml(context)}</span></div>` : ''}
        </div>
        <div class="perf-rank"><span>${tx('أولوية الإسناد', 'Assignment priority')}</span>
          <strong>${number(summary.priority, 0)}</strong><span>${tx('التقييم', 'Score')}: ${rate(summary.score)}${summary.qualitySegment ? ` • ${tx('التصنيف', 'Segment')}: ${escapeHtml(summary.qualitySegment)}` : ''}</span></div>
      </div>
      ${status ? `<div class="perf-status">${status}</div>` : ''}
      <div class="perf-kpis">${metricCards.map((card) => `<div class="perf-kpi">
        <div>${card.label}</div><strong>${card.value}</strong><small>${card.sub}</small></div>`).join('')}</div>
      <div class="perf-charts">
        <div class="perf-chart"><h2>${tx('الأداء حسب الفترات المسجلة', 'Performance by recorded period')}</h2>
          ${trendChart(records, tx)}</div>
        <div class="perf-chart"><h2>${tx('مقارنة المندوب بمتوسط النطاق', 'Driver compared with scope average')}</h2>
          ${comparisonChart(summary, options.comparisonSummaries, tx, number)}</div>
      </div>
      <div class="perf-section-title">${tx('السجل التفصيلي للفترات', 'Detailed period records')}</div>
      ${recordTable(records, tx, number, summary)}
      <div class="perf-observations">
        <div><h2>${tx('الملاحظات', 'Notes')}</h2>${fieldPanel('notes')}</div>
        <div><h2>${tx('تعليمات تحسين الأداء', 'Performance improvement instructions')}</h2>${fieldPanel('improvementInstructions')}</div>
      </div>`);
  }
  const bodyPages = pages.map((page, index) => `<div class="perf-fit-frame"><div class="perf-fit-content">${page}<div class="perf-page-number">
    ${tx('صفحة', 'Page')} ${number(index + 1, 0)} / ${number(pages.length, 0)} • <span dir="ltr">${escapeHtml(date)}</span>
  </div></div></div>`);
  // Measure and archive with the same locally available fonts.
  return buildLetterheadDocument({
    title,
    bodyHtml: bodyPages[0],
    bodyPages,
    language,
    orientation: 'portrait',
    extraCss: `
      .lh-flow > tbody > tr > td.lh-body { padding:1mm 10mm 0; }
      .lh-sheet { font-family:'Segoe UI',Tahoma,sans-serif; }
      .perf-fit-frame { position:relative; width:100%; height:calc(var(--lh-h) - var(--lh-head) - var(--lh-foot) - 2mm); overflow:hidden; }
      .perf-fit-content { position:absolute; top:0; width:100%; }
      html[dir="rtl"] .perf-fit-content { right:0; transform-origin:top right; }
      html[dir="ltr"] .perf-fit-content { left:0; transform-origin:top left; }
      .lh-titlebar { margin-bottom:5px; padding:4px 8px; line-height:1.2; }
      .lh-titlebar h1 { font-size:18px; }
      .lh-titlebar p { margin:1px 0 0; font-size:10.5px; }
      .lh-ref-badge { font-size:10.5px; }
      .perf-hero { display:flex; align-items:start; justify-content:space-between; gap:8px; margin:5px 0; }
      .perf-driver { min-width:0; flex:1; }
      .perf-kicker { color:#64748b; font-size:10.5px; }
      .perf-driver-name { font-size:17px; line-height:1.25; font-weight:900; white-space:pre-wrap; overflow-wrap:anywhere; }
      .perf-badges { display:flex; flex-wrap:wrap; gap:3px; margin-top:3px; }
      .perf-badges > span { min-width:0; max-width:100%; border:1px solid #cbd5e1; border-radius:4px; padding:1px 4px; font-size:10px; overflow-wrap:anywhere; }
      .perf-filter-text, .perf-context { white-space:pre-wrap; overflow-wrap:anywhere; }
      .perf-context { margin-top:2px; font-size:10px; color:#475569; }
      .perf-rank { width:95px; flex:none; border:1px solid ${BRAND.gold}; border-radius:7px; padding:4px; text-align:center; color:${BRAND.goldDark}; line-height:1.2; }
      .perf-rank span { display:block; font-size:10px; }
      .perf-rank strong { display:block; font-size:17px; }
      .perf-status { margin:3px 0; padding:3px 6px; border:1px solid ${BRAND.gold}; border-radius:5px; color:#78350f; font-size:10px; }
      .perf-kpis { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:5px; margin:5px 0; }
      .perf-kpi { min-width:0; border:1px solid #cbd5e1; border-inline-start:3px solid ${BRAND.navyMid}; border-radius:6px; padding:5px 6px; line-height:1.2; }
      .perf-kpi div, .perf-kpi small { display:block; font-size:10px; color:#475569; overflow-wrap:anywhere; }
      .perf-kpi strong { display:block; margin:2px 0; font-size:15px; overflow-wrap:anywhere; }
      .perf-charts { display:grid; grid-template-columns:1.2fr 1fr; gap:6px; margin:6px 0; }
      .perf-chart { min-width:0; border:1px solid #cbd5e1; border-radius:7px; padding:5px 6px; }
      .perf-chart h2, .perf-observations h2 { margin:0 0 3px; color:${BRAND.navyMid}; font-size:12px; }
      .perf-trend-svg { display:block; width:100%; height:110px; }
      .perf-trend-svg text { fill:#475569; font-size:8px; font-family:'Segoe UI',Tahoma,sans-serif; }
      .perf-chart-empty { min-height:65px; padding:12px 3px; color:#64748b; font-size:10px; }
      .perf-legend { display:flex; flex-wrap:wrap; gap:4px 10px; margin-top:2px; font-size:9px; }
      .perf-key { display:inline-block; width:8px; height:8px; margin-inline-end:3px; border:1px solid currentColor; }
      .perf-key-navy { background:${BRAND.navyMid}; color:${BRAND.navyMid}; }
      .perf-key-gold { background:${BRAND.gold}; color:${BRAND.goldDark}; }
      .perf-chart-caption { color:#64748b; font-size:9px; line-height:1.2; margin-top:2px; }
      .perf-compare-row { display:grid; grid-template-columns:48px 1fr 76px; gap:4px; align-items:center; margin:5px 0; font-size:10px; }
      .perf-compare-row svg { width:100%; height:20px; }
      .perf-compare-values { text-align:center; font-size:8.5px; overflow-wrap:anywhere; }
      .perf-compare-unavailable { grid-column:span 2; text-align:center; }
      .perf-section-title { margin-top:5px; padding:4px 7px; background:${BRAND.navyMid}; color:#fff; font-size:12px; font-weight:900; }
      .perf-record-table { table-layout:fixed; margin:0; }
      .perf-record-table th, .perf-record-table td { padding:4px 2px; text-align:center; font-size:11px; line-height:1.2; overflow-wrap:anywhere; }
      .perf-record-table th:first-child { width:18%; }
      .perf-total-row { background:#e2e8f0; font-weight:900; }
      .perf-period { font-family:'Segoe UI',Tahoma,sans-serif; }
      .perf-observations { display:grid; grid-template-columns:1fr 1fr; gap:6px; margin:6px 0; }
      .perf-observations > div { min-width:0; border:1px solid #cbd5e1; border-radius:6px; padding:5px 7px; font-size:10.5px; line-height:1.3; overflow-wrap:anywhere; }
      .perf-observations > div:last-child { border-color:${BRAND.gold}; }
      .perf-observation-entry + .perf-observation-entry { border-top:1px solid #e2e8f0; margin-top:4px; padding-top:4px; }
      .perf-observation-period { color:#64748b; font-size:10px; }
      .perf-detail-text { white-space:pre-wrap; overflow-wrap:anywhere; tab-size:2; font-size:11.5px; line-height:1.4; }
      .perf-page-number { margin-top:5px; font-size:8px; color:#475569; text-align:end; }
    `,
    toolbarHtml: options.archived ? '' : `<button class="lh-btn" onclick="window.print()">${tx('طباعة', 'Print')}</button>
      <button class="lh-btn secondary" onclick="window.close()">${tx('إغلاق', 'Close')}</button>`,
  }).replace(/@import url\([^)]*\);/, '');
}

export function printDriverPerformance(options: PerformancePrintOptions, errorLanguage = options.language): void {
  openPrintWindow(fitPerformancePrintHtml(buildDriverPerformancePrintHtml(options), errorLanguage), 'driver-performance-print');
}
