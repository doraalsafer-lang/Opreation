import { useEffect, useState } from 'react';
import { fetchCollectionStrict } from '../services/dataService';
import type { PayrollDeductionItem } from '../types';

export function usePayrollDeductionItems() {
  const [items, setItems] = useState<PayrollDeductionItem[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    let requestId = 0;
    const refresh = async () => {
      const current = ++requestId;
      try {
        const result = await fetchCollectionStrict<PayrollDeductionItem>('payroll_deduction_items');
        if (active && current === requestId) {
          setItems(result);
          setError(false);
        }
      } catch {
        if (active && current === requestId) {
          setItems(null);
          setError(true);
        }
      }
    };
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 9000);
    return () => { active = false; clearInterval(timer); };
  }, []);

  return { items, error };
}
