import React, { useCallback, useState } from 'react';
import { useLanguage } from '../../context/LanguageContext';
import { subscribeToCollectionStrict } from '../../services/dataService';

type SourceState = { status: 'loading' } | { status: 'ready' } | { status: 'error'; message: string };
type SourceStates = Record<string, SourceState>;

export function useDashboardSources(collections: readonly string[]) {
  const [states, setStates] = useState<SourceStates>(() => {
    const initial: SourceStates = {};
    for (const collection of collections) initial[collection] = { status: 'loading' };
    return initial;
  });

  const subscribe = useCallback(<T,>(collection: string, callback: (items: T[]) => void, validate?: (items: T[]) => T[]) =>
    subscribeToCollectionStrict<T>(collection, (items) => {
      callback(validate ? validate(items) : items);
      setStates((previous) => previous[collection]?.status === 'ready'
        ? previous : { ...previous, [collection]: { status: 'ready' } });
    }, (error) => {
      console.error(`Failed to load dashboard ${collection}:`, error);
      const message = error instanceof Error ? error.message : String(error);
      setStates((previous) => ({ ...previous, [collection]: { status: 'error', message } }));
    }), []);

  return {
    states,
    subscribe,
    ready: collections.every((collection) => states[collection]?.status === 'ready'),
  };
}

export const DashboardSourcesNotice: React.FC<{ states: SourceStates }> = ({ states }) => {
  const { tx } = useLanguage();
  const errors = Object.entries(states).flatMap(([collection, state]) =>
    state.status === 'error' ? [{ collection, message: state.message }] : []);

  if (!errors.length) return <p role="status" className="rounded-xl bg-slate-50 p-4 text-xs text-slate-500">
    {tx('جارٍ تحميل تفاصيل لوحة القيادة...', 'Loading dashboard details...')}
  </p>;

  return <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
    <p className="font-bold">{tx('تعذر تحميل بعض تفاصيل لوحة القيادة.', 'Could not load some dashboard details.')}</p>
    <ul className="mt-1 space-y-1">
      {errors.map(({ collection, message }) => <li key={collection} className="break-words">{collection}: {message}</li>)}
    </ul>
  </div>;
};
