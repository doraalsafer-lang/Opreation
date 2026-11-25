import React from 'react';
import { createRoot } from 'react-dom/client';
import { AuthProvider } from '../../src/context/AuthContext';
import { LanguageProvider } from '../../src/context/LanguageContext';
import { DriverPerformanceDashboard } from '../../src/modules/performance/DriverPerformanceDashboard';
import '../../src/index.css';

createRoot(document.getElementById('root')!).render(
  <LanguageProvider>
    <AuthProvider>
      <DriverPerformanceDashboard />
    </AuthProvider>
  </LanguageProvider>,
);
