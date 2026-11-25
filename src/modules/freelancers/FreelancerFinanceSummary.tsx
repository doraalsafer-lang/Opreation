import React, { useEffect, useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { subscribeToCollectionStrict } from '../../services/dataService';
import type { FreelancerEntitlement } from '../../types';
import { summarizeFreelancerEntitlements } from '../../utils/freelancerAccounting';

export const FreelancerFinanceSummary: React.FC<{ onOpen: () => void }> = ({ onOpen }) => {
  const { tx, language, t } = useLanguage();
  const [records, setRecords] = useState<FreelancerEntitlement[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => subscribeToCollectionStrict<FreelancerEntitlement>(
    'freelancer_entitlements',
    (items) => { setRecords(items); setError(false); },
    (cause) => { console.error('Error loading freelancer financial summary:', cause); setError(true); },
  ), []);

  const summary = records ? summarizeFreelancerEntitlements(records) : null;
  const money = (halalas: number) => `${(halalas / 100).toLocaleString(language === 'en' ? 'en-US' : 'ar-SA', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  })} ${t('sar')}`;
  const metrics = summary && !error ? [
    { label: tx('صافي معتمد بانتظار الصرف', 'Approved net awaiting payment'), value: money(summary.approvedNetHalalas), count: summary.approvedCount },
    { label: tx('صافي مسجل صرفه', 'Net payments recorded'), value: money(summary.paidNetHalalas), count: summary.paidCount },
    { label: tx('خصم إيجار غير نقدي', 'Non-cash rent offsets'), value: money(summary.paidRentOffsetHalalas), count: summary.paidCount },
  ] : null;

  return <section aria-label={tx('ملخص مستحقات الفريلانسر المالي', 'Freelancer financial summary')} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 className="text-sm font-bold text-slate-900">{tx('ملخص مستحقات الفريلانسر', 'Freelancer entitlement summary')}</h3>
        <p className="mt-1 text-xs text-slate-500">{tx('كل الفترات؛ عرض منفصل غير مضاف إلى إجمالي المصروفات أعلاه لتجنب الازدواج. تسجيل الصرف لا ينفذ تحويلاً بنكياً.', 'All periods; shown separately and not added to the expenses total above to avoid double counting. Recording payment does not initiate a bank transfer.')}</p>
      </div>
      <button type="button" onClick={onOpen} className="rounded-lg bg-slate-100 px-3 py-2 text-xs font-bold text-slate-700">{tx('فتح المستحقات', 'Open entitlements')}</button>
    </div>
    {error ? <p role="alert" className="text-xs font-bold text-rose-700">{tx('تعذر تحميل الملخص المالي للفريلانسر.', 'Could not load the freelancer financial summary.')}</p>
      : metrics ? <div className="grid gap-3 sm:grid-cols-3">{metrics.map((metric) => <div key={metric.label} className="rounded-xl bg-slate-50 p-3">
        <div className="text-xs font-bold text-slate-600">{metric.label}</div>
        <div className="mt-1 text-base font-black text-slate-900">{metric.value}</div>
        <div className="text-[10px] text-slate-500">{metric.count} {tx('سجل', 'records')}</div>
      </div>)}</div> : <p className="text-xs text-slate-500">{t('loading')}</p>}
  </section>;
};
