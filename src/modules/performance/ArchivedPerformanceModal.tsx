import React, { useEffect, useRef, useState } from 'react';
import { Printer } from 'lucide-react';
import { Modal } from '../../components/common/Modal';
import { useLanguage } from '../../context/LanguageContext';
import type { DriverPerformanceArchivedReport } from '../../types/driverPerformance';
import { fitPerformancePrintPages } from '../../utils/performancePrintFit';

interface Props {
  report: DriverPerformanceArchivedReport;
  onClose: () => void;
}

export const ArchivedPerformanceModal: React.FC<Props> = ({ report, onClose }) => {
  const { tx, language } = useLanguage();
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    setReady(false);
    setError('');
  }, [report.id]);
  const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; font-src 'self' data:; base-uri 'none'; form-action 'none'; frame-src 'none'">`;
  const content = (report.contentHtml || '').replace(/^<!DOCTYPE html>/i, (doctype) => `${doctype}${policy}`);
  const preparePreview = () => {
    try {
      const document = frame.current?.contentDocument;
      if (!document) throw new Error(tx('التقرير غير جاهز للطباعة.', 'The report is not ready to print.'));
      fitPerformancePrintPages(document, language);
      setError('');
      setReady(true);
    } catch (previewError) {
      setReady(false);
      setError(previewError instanceof Error ? previewError.message : tx('تعذرت معاينة التقرير.', 'Could not preview the report.'));
    }
  };
  const print = () => {
    try {
      if (!frame.current?.contentWindow) throw new Error(tx('التقرير غير جاهز للطباعة.', 'The report is not ready to print.'));
      frame.current.contentWindow.focus();
      frame.current.contentWindow.print();
    } catch (printError) {
      setError(printError instanceof Error ? printError.message : tx('تعذرت طباعة التقرير.', 'Could not print the report.'));
    }
  };
  return (
    <Modal isOpen onClose={onClose} title={report.title}
      subtitle={tx('نسخة ثابتة محفوظة في الأرشيف', 'Fixed archived report')} maxWidth="4xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-500">{tx('تاريخ الحفظ', 'Saved')}: {report.createdAt}</p>
        <button type="button" onClick={print} disabled={!ready}
          className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
          <Printer className="h-4 w-4" />{tx('طباعة التقرير', 'Print report')}
        </button>
      </div>
      {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
      <iframe ref={frame} title={tx('معاينة تقرير الأداء المؤرشف', 'Archived performance report preview')}
        sandbox="allow-same-origin allow-modals" srcDoc={content} onLoad={preparePreview}
        className="h-[65vh] w-full rounded-xl border border-slate-200 bg-slate-100" />
    </Modal>
  );
};
