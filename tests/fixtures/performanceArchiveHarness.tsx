import React from 'react';
import { createRoot } from 'react-dom/client';
import { AuthProvider } from '../../src/context/AuthContext';
import { LanguageProvider } from '../../src/context/LanguageContext';
import { DocumentArchive } from '../../src/modules/documents/DocumentArchive';
import '../../src/index.css';

createRoot(document.getElementById('root')!).render(
  <LanguageProvider>
    <AuthProvider>
      <DocumentArchive />
    </AuthProvider>
  </LanguageProvider>,
);
