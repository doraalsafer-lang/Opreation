import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Users } from 'lucide-react';
import { StatCard } from '../src/components/common/StatCard';
import { LanguageProvider } from '../src/context/LanguageContext';
import { AuthProvider } from '../src/context/AuthContext';

const render = (props: Partial<React.ComponentProps<typeof StatCard>>) =>
  renderToStaticMarkup(
    <LanguageProvider>
      <AuthProvider>
        <StatCard title="Drivers" value={10} icon={Users} {...props} />
      </AuthProvider>
    </LanguageProvider>
  );

test('StatCard renders progress, segments, details and badge', () => {
  const html = render({
    progress: { value: 150, label: 'Active' },
    segments: [
      { label: 'A', value: 3, tone: 'success' },
      { label: 'B', value: 1, tone: 'warning' },
    ],
    details: [{ label: 'Regular', value: 7 }],
    badge: { label: 'OK', tone: 'success' },
  });
  assert.match(html, /stat-progress/);
  assert.match(html, /width:100%/);
  assert.match(html, /stat-segments/);
  assert.match(html, /stat-details/);
  assert.match(html, />OK</);
});

test('StatCard stays plain without the new props', () => {
  const html = render({});
  assert.doesNotMatch(html, /stat-progress|stat-segments|stat-details/);
});
