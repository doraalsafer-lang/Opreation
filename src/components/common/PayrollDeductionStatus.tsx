import React from 'react';
import type { PayrollDeductionItem } from '../../types';
import { useLanguage } from '../../context/LanguageContext';

export function PayrollDeductionStatus({ item }: { item: PayrollDeductionItem }) {
  const { t, tx } = useLanguage();
  const amount = Number(item.amount);
  const paid = Number(item.paidAmount);
  const status = paid >= amount ? tx('سداد كامل مؤكد', 'Full payment confirmed')
    : paid > 0 ? tx('سداد جزئي مؤكد', 'Partial payment confirmed')
    : tx('بانتظار تأكيد السداد', 'Awaiting payment confirmation');
  return (
    <span className="text-xs text-slate-700">
      {status} ({paid.toLocaleString()} / {amount.toLocaleString()} {t('sar')})
    </span>
  );
}
