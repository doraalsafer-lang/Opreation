import React, { useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, FileText } from 'lucide-react';
import { Modal } from '../../components/common/Modal';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { appendSessionToken, fetchCollection, invalidateCache } from '../../services/dataService';
import { createFreelancerDocument, FreelancerDocumentOwner, saveFreelancerDocument } from '../../services/freelancerDocumentService';
import { DocumentRecord } from '../../types';
import { downloadFile, uploadFileToR2 } from '../../utils/fileUtils';

interface FreelancerDocumentsModalProps {
  rental: FreelancerDocumentOwner;
  onClose: () => void;
}

export const FreelancerDocumentsModal: React.FC<FreelancerDocumentsModalProps> = ({ rental, onClose }) => {
  const { currentUser } = useAuth();
  const { tx } = useLanguage();
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [title, setTitle] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const pending = useRef<{ id: string; fileUrl?: string } | null>(null);

  const loadDocuments = async () => {
    setFetching(true);
    try {
      const records = await fetchCollection<DocumentRecord>('documents', undefined, { forceRefresh: true });
      setDocuments(records.filter((doc) =>
        doc.ownerType === 'driver' && doc.ownerId === rental.driverId && !!doc.fileUrl
      ));
    } finally {
      setFetching(false);
    }
  };

  useEffect(() => {
    let active = true;
    setFetching(true);
    fetchCollection<DocumentRecord>('documents', undefined, { forceRefresh: true })
      .then((records) => {
        if (active) setDocuments(records.filter((doc) =>
          doc.ownerType === 'driver' && doc.ownerId === rental.driverId && !!doc.fileUrl
        ));
      })
      .catch((err) => {
        console.error('Error loading freelancer documents:', err);
        if (active) setError(tx('تعذر جلب المستندات من الأرشيف.', 'Could not load archived documents.'));
      })
      .finally(() => { if (active) setFetching(false); });
    return () => { active = false; };
  }, [rental.driverId]);

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!title.trim() || !file) {
      setError(tx('أدخل اسم المستند واختر ملفًا.', 'Enter a document name and choose a file.'));
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError(tx('الحد الأقصى لحجم الملف هو 5 ميجابايت.', 'The maximum file size is 5 MB.'));
      return;
    }
    if (!currentUser) {
      setError(tx('يجب تسجيل الدخول لحفظ المستند.', 'Sign in to save the document.'));
      return;
    }
    if (!rental.driverId || !rental.id) {
      setError(tx('لا يمكن الأرشفة لأن العقد غير مرتبط بسجل مندوب.', 'This rental is not linked to a courier record.'));
      return;
    }

    setLoading(true);
    setError('');
    setSuccess('');
    try {
      const item = pending.current || { id: `doc-freelancer-${crypto.randomUUID()}` };
      pending.current = item;
      if (!item.fileUrl) item.fileUrl = (await uploadFileToR2(file, 'freelancer-documents')).fileUrl;
      const now = new Date().toISOString();
      const document = createFreelancerDocument(rental, {
        id: item.id,
        title,
        fileUrl: item.fileUrl,
        fileName: file.name,
        fileType: file.type,
        uploadedById: currentUser.id,
      }, now);
      await saveFreelancerDocument(document);

      pending.current = null;
      setTitle('');
      setFile(null);
      if (fileInput.current) fileInput.current.value = '';
      setDocuments((previous) => [document, ...previous.filter((doc) => doc.id !== document.id)]);
      invalidateCache('documents');
      window.dispatchEvent(new Event('documents-archive-updated'));
      setSuccess(tx('تم حفظ المستند في الأرشيف.', 'The document was saved to the archive.'));
    } catch (err) {
      console.error('Error archiving freelancer document:', err);
      setError(err instanceof Error ? err.message : tx('تعذر حفظ المستند.', 'Could not save the document.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={() => { if (!loading) onClose(); }}
      title={tx('مستندات المندوب المؤرشفة', 'Archived courier documents')}
      subtitle={`${rental.driverName} • ${rental.rentalNumber}`}
      maxWidth="lg"
    >
      {currentUser?.role !== 'stakeholder' && <form onSubmit={handleSave} className="space-y-3">
        <p className="text-xs text-slate-600">
          {tx('تُحفظ الملفات في أرشيف مستندات المناديب وترتبط بالمندوب وعقد التأجير.', 'Files are archived under the courier and linked to this rental.')}
        </p>
        <label className="block text-xs font-semibold text-slate-700">
          {tx('اسم المستند *', 'Document name *')}
          <input
            required
            disabled={loading}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={tx('مثال: صورة الإقامة', 'e.g. Iqama copy')}
            className="mt-1 w-full px-3 py-2 border border-slate-300 rounded-xl text-xs"
          />
        </label>
        <label className="block text-xs font-semibold text-slate-700">
          {tx('الملف * (صورة أو PDF، حتى 5 م.ب)', 'File * (image or PDF, up to 5 MB)')}
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/webp,application/pdf"
            required
            disabled={loading}
            onChange={(e) => {
              setFile(e.target.files?.[0] || null);
              pending.current = null;
              setError('');
            }}
            className="mt-1 block w-full text-xs"
          />
        </label>
        {error && <p role="alert" className="text-xs text-rose-700 font-semibold">{error}</p>}
        {success && <p role="status" className="text-xs text-emerald-700 font-semibold">{success}</p>}
        <button type="submit" disabled={loading || fetching} className="px-4 py-2 bg-emerald-600 text-white rounded-xl text-xs font-bold disabled:opacity-50">
          {loading ? tx('جارٍ الحفظ...', 'Saving...') : tx('حفظ في الأرشيف', 'Save to archive')}
        </button>
      </form>}

      <div className="border-t border-slate-200 pt-4 space-y-2">
        {currentUser?.role === 'stakeholder' && error && <p role="alert" className="text-xs text-rose-700 font-semibold">{error}</p>}
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-bold text-slate-800">{tx('ملفات المندوب المحفوظة', 'Saved courier files')}</h4>
          <button type="button" disabled={loading || fetching} onClick={() => void loadDocuments().catch((err) => {
            console.error('Error refreshing freelancer documents:', err);
            setError(tx('تعذر تحديث قائمة المستندات.', 'Could not refresh documents.'));
          })} className="text-xs font-bold text-emerald-700 disabled:opacity-50">
            {tx('تحديث', 'Refresh')}
          </button>
        </div>
        {fetching ? (
          <p className="text-xs text-slate-500">{tx('جارٍ تحميل المستندات...', 'Loading documents...')}</p>
        ) : documents.length === 0 ? (
          <p className="text-xs text-slate-500">{tx('لا توجد ملفات مؤرشفة لهذا المندوب.', 'No archived files for this courier.')}</p>
        ) : documents.map((doc) => (
          <div key={doc.id} className="flex items-center gap-2 rounded-xl border border-slate-200 p-2 text-xs">
            <FileText className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="flex-1 font-semibold text-slate-800">{doc.title}</span>
            <a href={appendSessionToken(doc.fileUrl || '')} target="_blank" rel="noopener noreferrer" className="text-emerald-700" title={tx('فتح الملف', 'Open file')}>
              <ExternalLink className="w-4 h-4" />
            </a>
            <button type="button" onClick={() => downloadFile(appendSessionToken(doc.fileUrl || ''), doc.fileName || doc.title)} className="text-slate-700" title={tx('تنزيل الملف', 'Download file')}>
              <Download className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>
    </Modal>
  );
};
