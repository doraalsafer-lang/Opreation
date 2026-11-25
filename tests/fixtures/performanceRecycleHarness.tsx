import React from 'react';
import { createRoot } from 'react-dom/client';
import { AuthProvider } from '../../src/context/AuthContext';
import { LanguageProvider } from '../../src/context/LanguageContext';
import { RecycleBinManagement } from '../../src/modules/recycleBin/RecycleBinManagement';
import '../../src/index.css';

createRoot(document.getElementById('root')!).render(
  <LanguageProvider>
    <AuthProvider>
      <RecycleBinManagement />
    </AuthProvider>
  </LanguageProvider>,
);
