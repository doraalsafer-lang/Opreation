import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LanguageProvider } from '../src/context/LanguageContext';
import { ThreePlUploadCard } from '../src/modules/performance/ThreePlUploadCard';

const noop = () => undefined;
const render = (props: Partial<React.ComponentProps<typeof ThreePlUploadCard>>) => renderToStaticMarkup(
  <LanguageProvider>
    <ThreePlUploadCard busy={false} file={null} onFile={noop} onClear={noop}
      period={{ type: 'monthly', date: '2026-10-01', start: '2026-10-01', end: '2026-10-31' }} onPeriodChange={noop}
      periodSource="" periodConfirmed={false} onConfirmPeriod={noop} summary={null} step={1} {...props} />
  </LanguageProvider>,
);

test('upload card starts at step one with an empty drop zone and no summary', () => {
  const html = render({});
  assert.match(html, /aria-current="step"/);
  assert.match(html, /type="file"/);
  assert.doesNotMatch(html, /<dl/);
  assert.doesNotMatch(html, /Confirm this period|اعتماد هذه الفترة/);
});

test('an undetected period asks for confirmation and a detected one shows its source', () => {
  const fallback = render({
    file: { name: 'rider.csv', size: 2048 }, periodSource: 'fallback', step: 2,
    summary: { rows: 12, unlinkedRows: 2, unmatchedIds: 1, encoding: 'utf-8', delimiter: ',' },
  });
  assert.match(fallback, /rider\.csv/);
  assert.match(fallback, /اعتماد هذه الفترة/);
  assert.match(fallback, /<dl/);

  const detected = render({ file: { name: 'rider_2026-10.csv', size: 10 }, periodSource: 'filename', step: 4 });
  assert.doesNotMatch(detected, /اعتماد هذه الفترة/);
  assert.match(detected, /2026-10-01/);
});
