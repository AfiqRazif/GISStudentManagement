import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  FileDown,
  FileText,
  FolderCheck,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { SECTION_I_CHECKLIST_ITEMS } from '../data/seedDefaults';
import { compressDocumentFile, formatBytesReadable } from '../lib/fileCompressor';
import {
  ExtractDocPayload,
  ExtractedStudentDocData,
  extractStudentDetailsFromDocs,
  fileToExtractPayload,
  resolveSupportedDocMime,
} from '../services/documentExtractService';
import {
  resolveStudentAttachmentUrl,
  syncStoredDocsSubcollection,
  updateDiplomaStudentPartial,
  updateSkmTraineePartial,
  uploadStudentDocumentFiles,
} from '../services/firestoreService';
import {
  buildStudentDossierPdf,
  exportSingleAttachmentAsPdf,
  triggerPdfBytesDownload,
} from '../services/pdfDossierService';
import {
  DocumentChecklist,
  DocumentChecklistKey,
  StudentDocumentAttachment,
} from '../types/gis';

interface SectionOneVaultPanelProps {
  studentDocId: string;
  track: 'DIPLOMA' | 'SKM';
  checklist: DocumentChecklist;
  actorEmail: string;
  canEdit: boolean;
  canFillProfileFields: boolean;
  studentName?: string;
  studentId?: string;
  nricOrPassport?: string;
  programmeLabel?: string;
  intakeLabel?: string;
  isNewRecord?: boolean;
  syncingParentRecord?: boolean;
  onChangeChecklist: (next: DocumentChecklist) => void;
  onApplyExtractedData: (data: ExtractedStudentDocData) => string[];
  onAfterReconcile?: () => Promise<void> | void;
}

function isSupportedAttachmentUrl(url: string): boolean {
  return url.startsWith('https://') || url.startsWith('firestore-doc://');
}

function isSafeResolvedUrl(url: string): boolean {
  return (
    url.startsWith('https://') ||
    /^data:(image\/(jpeg|jpg|png|webp)|application\/pdf);base64,/i.test(url)
  );
}

export const SectionOneVaultPanel: React.FC<SectionOneVaultPanelProps> = ({
  studentDocId,
  track,
  checklist,
  actorEmail,
  canEdit,
  canFillProfileFields,
  studentName,
  studentId,
  nricOrPassport,
  programmeLabel,
  intakeLabel,
  isNewRecord = false,
  syncingParentRecord = false,
  onChangeChecklist,
  onApplyExtractedData,
  onAfterReconcile,
}) => {
  const [selectedDocKey, setSelectedDocKey] = useState<DocumentChecklistKey | 'OTHER'>('studentIc3');
  const [uploading, setUploading] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [exportingDossier, setExportingDossier] = useState(false);
  const [exportingPdfUrl, setExportingPdfUrl] = useState<string | null>(null);
  const [syncingVault, setSyncingVault] = useState(false);
  const [reconcilingVault, setReconcilingVault] = useState(false);
  const [orphanedDocs, setOrphanedDocs] = useState<StudentDocumentAttachment[]>([]);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [previewAttachment, setPreviewAttachment] = useState<StudentDocumentAttachment | null>(null);
  const [previewResolvedUrl, setPreviewResolvedUrl] = useState<string>('');
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [downloadingUrl, setDownloadingUrl] = useState<string | null>(null);

  const resolvedStudentId = (studentId || studentDocId).trim() || 'GIS';
  const resolvedStudentName = (studentName || 'STUDENT').trim() || 'STUDENT';

  // Cache freshly uploaded File objects and resolved Firestore data URLs
  const localFileCacheRef = useRef<Map<string, File>>(new Map());
  const resolvedUrlCacheRef = useRef<Map<string, string>>(new Map());
  const checklistRef = useRef<DocumentChecklist>(checklist);
  checklistRef.current = checklist;

  const checkedCount = SECTION_I_CHECKLIST_ITEMS.filter((item) => Boolean(checklist[item.key])).length;

  const runVaultSync = useCallback(
    async (showCleanMessage: boolean) => {
      if (isNewRecord || !studentDocId) {
        setOrphanedDocs([]);
        return;
      }
      setSyncingVault(true);
      if (showCleanMessage) {
        setErrorMsg('');
        setStatusMsg('');
      }
      try {
        const result = await syncStoredDocsSubcollection(
          track,
          studentDocId,
          checklistRef.current.attachments
        );
        setOrphanedDocs(result.missingAttachments);
        if (showCleanMessage) {
          if (result.missingAttachments.length > 0) {
            setStatusMsg(
              `Found ${result.missingAttachments.length} vault file(s) not yet linked in Section I attachments.`
            );
          } else {
            setStatusMsg(
              `Vault synced — all ${result.storedDocs.length} stored file(s) are up to date.`
            );
          }
        }
      } catch (err) {
        if (showCleanMessage) {
          setErrorMsg(
            err instanceof Error ? err.message : 'Failed to check stored vault documents.'
          );
        } else {
          console.warn('Background storedDocs sync failed:', err);
        }
      } finally {
        setSyncingVault(false);
      }
    },
    [isNewRecord, studentDocId, track]
  );

  useEffect(() => {
    setOrphanedDocs([]);
    if (isNewRecord || !studentDocId) return;
    let cancelled = false;
    void (async () => {
      try {
        setSyncingVault(true);
        const result = await syncStoredDocsSubcollection(
          track,
          studentDocId,
          checklistRef.current.attachments
        );
        if (!cancelled) {
          setOrphanedDocs(result.missingAttachments);
        }
      } catch (err) {
        if (!cancelled) {
          console.warn('Initial storedDocs sync failed:', err);
        }
      } finally {
        if (!cancelled) {
          setSyncingVault(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isNewRecord, studentDocId, track]);

  // Drop any orphaned entries once they appear in checklist.attachments (e.g., after parent live refresh)
  useEffect(() => {
    if (orphanedDocs.length === 0) return;
    const currentUrls = new Set(checklist.attachments.map((att) => att.url));
    const stillMissing = orphanedDocs.filter((doc) => !currentUrls.has(doc.url));
    if (stillMissing.length !== orphanedDocs.length) {
      setOrphanedDocs(stillMissing);
    }
  }, [checklist.attachments, orphanedDocs]);

  const handleReconcileOrphanedDocs = async () => {
    if (!canEdit || orphanedDocs.length === 0 || isNewRecord) return;
    setErrorMsg('');
    setStatusMsg('');
    const current = checklistRef.current;
    const currentUrls = new Set(current.attachments.map((att) => att.url));
    const toAdd = orphanedDocs.filter((doc) => !currentUrls.has(doc.url));
    if (toAdd.length === 0) {
      setOrphanedDocs([]);
      return;
    }
    const availableSlots = Math.max(0, 30 - current.attachments.length);
    if (availableSlots <= 0) {
      setErrorMsg('Cannot restore missing files because the 30-attachment limit is reached.');
      return;
    }
    const added = toAdd.slice(0, availableSlots);
    const nextChecklist: DocumentChecklist = {
      ...current,
      attachments: [...current.attachments, ...added],
    };

    setReconcilingVault(true);
    try {
      if (track === 'SKM') {
        await updateSkmTraineePartial(studentDocId, { documentChecklist: nextChecklist });
      } else {
        await updateDiplomaStudentPartial(studentDocId, { documentChecklist: nextChecklist });
      }
      onChangeChecklist(nextChecklist);
      setOrphanedDocs(toAdd.slice(added.length));
      setStatusMsg(
        `Recovered ${added.length} missing vault file(s) and saved to this student's Section I checklist.`
      );
      await onAfterReconcile?.();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to save recovered vault files to checklist.'
      );
    } finally {
      setReconcilingVault(false);
    }
  };

  const getResolvedAttachmentUrl = async (att: StudentDocumentAttachment): Promise<string> => {
    if (att.url.startsWith('https://')) {
      return att.url;
    }
    const cached = resolvedUrlCacheRef.current.get(att.url);
    if (cached && isSafeResolvedUrl(cached)) {
      return cached;
    }
    const resolved = await resolveStudentAttachmentUrl(att.url);
    if (!isSafeResolvedUrl(resolved)) {
      throw new Error('Resolved attachment URL uses an unsupported or unsafe format.');
    }
    resolvedUrlCacheRef.current.set(att.url, resolved);
    return resolved;
  };

  const handleToggleItem = (key: DocumentChecklistKey) => {
    if (!canEdit) return;
    onChangeChecklist({
      ...checklist,
      [key]: !checklist[key],
    });
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0 || !canEdit) return;

    setErrorMsg('');
    setStatusMsg('');

    const availableSlots = 30 - checklist.attachments.length;
    if (availableSlots <= 0) {
      setErrorMsg('Maximum of 30 attachments per student record reached.');
      return;
    }

    const filesToUpload = files.slice(0, availableSlots);
    setUploading(true);
    try {
      const matchedMeta = SECTION_I_CHECKLIST_ITEMS.find((i) => i.key === selectedDocKey);
      const addedAttachments: StudentDocumentAttachment[] = [];
      let totalOriginal = 0;
      let totalCompressed = 0;
      let anyCompressed = false;

      for (const rawFile of filesToUpload) {
        const remainingSlots = 30 - (checklist.attachments.length + addedAttachments.length);
        if (remainingSlots <= 0) break;

        const compressed = await compressDocumentFile(rawFile);
        totalOriginal += compressed.originalSize;
        totalCompressed += compressed.compressedSize;
        if (compressed.wasCompressed) anyCompressed = true;

        const uploadedResults = await uploadStudentDocumentFiles(
          studentDocId,
          compressed.file,
          track,
          Math.min(12, remainingSlots)
        );
        for (const uploaded of uploadedResults) {
          const mimeType = uploaded.mimeType || resolveSupportedDocMime(uploaded.file);
          localFileCacheRef.current.set(uploaded.url, uploaded.file);
          if (uploaded.wasSplitFromPdf) anyCompressed = true;
          addedAttachments.push({
            key: selectedDocKey,
            label: matchedMeta ? matchedMeta.label : 'Supporting Document',
            fileName: uploaded.fileName,
            url: uploaded.url,
            mimeType,
            uploadedAt: new Date().toISOString(),
            uploadedBy: actorEmail,
          });
        }
      }

      const updated: DocumentChecklist = {
        ...checklist,
        attachments: [...checklist.attachments, ...addedAttachments],
      };
      if (selectedDocKey !== 'OTHER') {
        updated[selectedDocKey] = true;
      }

      onChangeChecklist(updated);
      const savingsNote = anyCompressed
        ? ` (${formatBytesReadable(totalOriginal)} → ${formatBytesReadable(totalCompressed)})`
        : '';
      setStatusMsg(
        addedAttachments.length === 1
          ? `Uploaded "${addedAttachments[0].fileName}"${savingsNote} to student vault. Remember to save the record.`
          : `Archived ${addedAttachments.length} scan file(s)${savingsNote} to student vault. Remember to save the record.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to upload document.');
    } finally {
      setUploading(false);
    }
  };

  const handlePreviewAttachment = async (att: StudentDocumentAttachment) => {
    if (!isSupportedAttachmentUrl(att.url)) return;
    setErrorMsg('');
    setPreviewAttachment(att);
    setPreviewResolvedUrl('');
    setLoadingPreview(true);
    try {
      const resolved = await getResolvedAttachmentUrl(att);
      setPreviewResolvedUrl(resolved);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load document preview.');
      setPreviewAttachment(null);
      setPreviewResolvedUrl('');
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleDownloadAttachment = async (att: StudentDocumentAttachment) => {
    if (!isSupportedAttachmentUrl(att.url)) return;
    setErrorMsg('');
    setDownloadingUrl(att.url);
    try {
      const resolved = await getResolvedAttachmentUrl(att);
      const anchor = document.createElement('a');
      anchor.href = resolved;
      anchor.download = att.fileName || 'student-document';
      if (resolved.startsWith('https://')) {
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer';
      }
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to download document.');
    } finally {
      setDownloadingUrl(null);
    }
  };

  const handleDownloadCompiledDossier = async () => {
    if (checklist.attachments.length === 0) return;
    setErrorMsg('');
    setStatusMsg('');
    setExportingDossier(true);
    try {
      const pdfBytes = await buildStudentDossierPdf({
        studentName: resolvedStudentName,
        studentId: resolvedStudentId,
        nricOrPassport: nricOrPassport || '-',
        track,
        programmeLabel: programmeLabel || '-',
        intakeLabel: intakeLabel || '-',
        checklist,
        includeCoverChecklist: true,
      });
      const safeId = resolvedStudentId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const safeName = resolvedStudentName.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
      triggerPdfBytesDownload(pdfBytes, `${safeId}_${safeName || 'Student'}_Dossier.pdf`);
      setStatusMsg(
        `Compiled PDF dossier (${checklist.attachments.length} attachment(s) + Section I checklist cover sheet) downloaded.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to compile student PDF dossier.');
    } finally {
      setExportingDossier(false);
    }
  };

  const handleSaveAttachmentAsPdf = async (att: StudentDocumentAttachment) => {
    if (!isSupportedAttachmentUrl(att.url)) return;
    setErrorMsg('');
    setExportingPdfUrl(att.url);
    try {
      await exportSingleAttachmentAsPdf(att, {
        studentId: resolvedStudentId,
        studentName: resolvedStudentName,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to export attachment as PDF.');
    } finally {
      setExportingPdfUrl(null);
    }
  };

  const handleRemoveAttachment = (idx: number) => {
    if (!canEdit) return;
    const nextAttachments = checklist.attachments.filter((_, i) => i !== idx);
    onChangeChecklist({
      ...checklist,
      attachments: nextAttachments,
    });
  };

  const handleExtractFromUploaded = async () => {
    if (!canFillProfileFields || checklist.attachments.length === 0) return;

    setExtracting(true);
    setErrorMsg('');
    setStatusMsg('');

    try {
      // Prioritize IC, academic cert, and birth cert attachments (max 4 docs)
      const priorityKeys = new Set<string>([
        'studentIc3',
        'parentIc2',
        'guarantorIc2',
        'academicCert2',
        'birthCert2',
      ]);
      const sorted = [...checklist.attachments].sort((a, b) => {
        const ap = priorityKeys.has(a.key) ? 0 : 1;
        const bp = priorityKeys.has(b.key) ? 0 : 1;
        return ap - bp;
      });
      const chosen = sorted.slice(0, 4);

      const files: ExtractDocPayload[] = [];
      const fileUrls: string[] = [];

      for (const att of chosen) {
        const cachedFile = localFileCacheRef.current.get(att.url);
        if (cachedFile) {
          files.push(await fileToExtractPayload(cachedFile));
        } else if (att.url.startsWith('https://firebasestorage.googleapis.com/')) {
          fileUrls.push(att.url);
        } else if (att.url.startsWith('firestore-doc://')) {
          const dataUrl = await getResolvedAttachmentUrl(att);
          const match = /^data:([^;]+);base64,(.+)$/i.exec(dataUrl);
          if (match) {
            files.push({
              mimeType: match[1],
              base64: match[2],
              fileName: att.fileName,
            });
          }
        }
      }

      if (files.length + fileUrls.length === 0) {
        setErrorMsg('No supported PDF/JPG/PNG/WEBP documents found in attachments to extract.');
        return;
      }

      const extracted = await extractStudentDetailsFromDocs({ files, fileUrls });
      const appliedFields = onApplyExtractedData(extracted);

      if (appliedFields.length > 0) {
        setStatusMsg(
          `Extracted from ${chosen.length} document(s) and filled blank fields: ${appliedFields.join(', ')}. Review and click Save.`
        );
      } else {
        setStatusMsg(
          `Scanned ${chosen.length} document(s). All detectable profile fields are already filled or not visible.`
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to extract details from uploaded docs.');
    } finally {
      setExtracting(false);
    }
  };

  const isPreviewImage = Boolean(
    previewAttachment &&
      ((previewAttachment.mimeType || '').startsWith('image/') ||
        /\.(jpg|jpeg|png|webp)$/i.test(previewAttachment.fileName))
  );

  return (
    <div className="border-t border-slate-200 pt-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FolderCheck className="w-4 h-4 text-slate-800" />
          <div>
            <h3 className="text-xs font-semibold text-slate-900">
              Section I Checklist &amp; Scanned Files (GIS/SR08/APP24)
            </h3>
            <p className="text-[11px] text-slate-500">
              Track physical hardcopy submission and view/download archived PDF/JPG/PNG files ({checkedCount}/{SECTION_I_CHECKLIST_ITEMS.length} checked · {checklist.attachments.length} files).
              {syncingParentRecord && (
                <span className="ml-2 text-blue-700 font-medium">Refreshing record...</span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isNewRecord && Boolean(studentDocId) && (
            <button
              type="button"
              disabled={syncingVault}
              onClick={() => void runVaultSync(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingVault ? 'animate-spin' : ''}`} />
              <span>{syncingVault ? 'Syncing...' : 'Sync Vault'}</span>
            </button>
          )}

          {checklist.attachments.length > 0 && (
            <>
              <button
                type="button"
                disabled={exportingDossier}
                onClick={handleDownloadCompiledDossier}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
              >
                <FileDown className="w-3.5 h-3.5" />
                <span>{exportingDossier ? 'Compiling Dossier...' : 'Download Compiled PDF Dossier'}</span>
              </button>

              {canFillProfileFields && (
                <button
                  type="button"
                  disabled={extracting}
                  onClick={handleExtractFromUploaded}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{extracting ? 'Extracting...' : 'Extract Details from Uploaded Docs'}</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {statusMsg && (
        <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded flex items-center gap-2 text-xs text-emerald-900">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}
      {errorMsg && (
        <div className="p-2.5 bg-rose-50 border border-rose-200 rounded flex items-center gap-2 text-xs text-rose-900">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {orphanedDocs.length > 0 && (
        <div className="p-3 bg-amber-50 border border-amber-300 rounded space-y-2 text-xs text-amber-950">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
              <span className="font-semibold">
                Found {orphanedDocs.length} unlinked file(s) in this student&apos;s storage vault
              </span>
            </div>
            {canEdit && (
              <button
                type="button"
                disabled={reconcilingVault}
                onClick={() => void handleReconcileOrphanedDocs()}
                className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-white bg-amber-800 rounded hover:bg-amber-900 disabled:opacity-60 cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${reconcilingVault ? 'animate-spin' : ''}`} />
                <span>{reconcilingVault ? 'Restoring...' : `Restore ${orphanedDocs.length} to Checklist`}</span>
              </button>
            )}
          </div>
          <div className="divide-y divide-amber-200/80 border border-amber-200 rounded bg-white">
            {orphanedDocs.map((att, idx) => (
              <div key={`${att.url}_orphan_${idx}`} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-mono text-slate-900 truncate">{att.fileName}</div>
                  <div className="text-[11px] text-slate-500">
                    Stored on {att.uploadedAt.slice(0, 10)} · {att.mimeType || 'document'}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handlePreviewAttachment(att)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-800 bg-slate-50 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                  >
                    <Eye className="w-3 h-3" /> View
                  </button>
                  <button
                    type="button"
                    disabled={downloadingUrl === att.url}
                    onClick={() => handleDownloadAttachment(att)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
                  >
                    <Download className="w-3 h-3" /> {downloadingUrl === att.url ? 'Loading...' : 'Download'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 13 Section I Checklist Items */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs bg-slate-50 border border-slate-200 rounded p-3">
        {SECTION_I_CHECKLIST_ITEMS.map((item) => {
          const isTrackHighlighted = item.trackNote === 'ALL' || item.trackNote === track;
          return (
            <label
              key={item.key}
              className={`flex items-start gap-2 p-1.5 rounded border ${
                checklist[item.key]
                  ? 'bg-emerald-50/70 border-emerald-200'
                  : isTrackHighlighted
                    ? 'bg-white border-slate-200'
                    : 'bg-slate-100/60 border-slate-200 opacity-75'
              } ${canEdit ? 'cursor-pointer' : 'cursor-not-allowed'}`}
            >
              <input
                type="checkbox"
                checked={Boolean(checklist[item.key])}
                disabled={!canEdit}
                onChange={() => handleToggleItem(item.key)}
                className="mt-0.5 shrink-0"
              />
              <div className="min-w-0 leading-tight">
                <div className="font-medium text-slate-900">
                  {item.label}{' '}
                  {item.trackNote !== 'ALL' && (
                    <span className="text-[10px] font-mono text-slate-500">[{item.trackNote}]</span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">{item.bmLabel}</div>
              </div>
            </label>
          );
        })}
      </div>

      {/* Upload Control */}
      {canEdit && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs bg-white border border-slate-200 rounded p-3">
          <select
            value={selectedDocKey}
            onChange={(e) => setSelectedDocKey(e.target.value as DocumentChecklistKey | 'OTHER')}
            className="px-2.5 py-1.5 border border-slate-300 rounded bg-white sm:w-72"
          >
            {SECTION_I_CHECKLIST_ITEMS.map((item) => (
              <option key={item.key} value={item.key}>
                {item.label}
              </option>
            ))}
            <option value="OTHER">Other Supporting Document</option>
          </select>

          <label className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 font-medium text-slate-800 bg-slate-100 border border-slate-300 rounded hover:bg-slate-200 cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>{uploading ? 'Uploading Scan(s)...' : 'Upload Additional Scanned PDF / JPG / PNG'}</span>
            <input
              type="file"
              multiple
              accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
              disabled={uploading}
              onChange={handleFileUpload}
              className="hidden"
            />
          </label>
        </div>
      )}

      {/* Archived Files List */}
      {checklist.attachments.length > 0 ? (
        <div className="border border-slate-200 rounded divide-y divide-slate-100 text-xs bg-white">
          {checklist.attachments.map((att, idx) => {
            const isSupportedUrl = isSupportedAttachmentUrl(att.url);
            const isDownloading = downloadingUrl === att.url;
            return (
              <div key={`${att.url}_${idx}`} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 truncate">
                      {att.label} — <span className="font-mono text-slate-600">{att.fileName}</span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Archived by {att.uploadedBy} on {att.uploadedAt.slice(0, 10)}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {isSupportedUrl && (
                    <>
                      <button
                        type="button"
                        onClick={() => handlePreviewAttachment(att)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-800 bg-slate-50 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                      >
                        <Eye className="w-3 h-3" /> View
                      </button>
                      <button
                        type="button"
                        disabled={isDownloading}
                        onClick={() => handleDownloadAttachment(att)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
                      >
                        <Download className="w-3 h-3" /> {isDownloading ? 'Loading...' : 'Download'}
                      </button>
                      <button
                        type="button"
                        disabled={exportingPdfUrl === att.url}
                        onClick={() => handleSaveAttachmentAsPdf(att)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-800 bg-white border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
                      >
                        <FileDown className="w-3 h-3" /> {exportingPdfUrl === att.url ? 'PDF...' : 'Save as PDF'}
                      </button>
                    </>
                  )}
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => handleRemoveAttachment(idx)}
                      className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                      title="Remove attachment"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="text-[11px] text-slate-500 italic px-1">
          No scanned documents archived yet. Use the uploader above or &ldquo;Scan Student Folder (AI)&rdquo; to archive documents online.
        </div>
      )}

      {/* Online Document Preview Modal */}
      {previewAttachment && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 flex items-center justify-center p-4">
          <div className="bg-white rounded-lg border border-slate-200 w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 truncate">
                  {previewAttachment.label}
                </div>
                <div className="text-[11px] font-mono text-slate-500 truncate">
                  {previewAttachment.fileName}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {previewResolvedUrl && isSafeResolvedUrl(previewResolvedUrl) && (
                  <button
                    type="button"
                    onClick={() => handleDownloadAttachment(previewAttachment)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> Download
                  </button>
                )}
                {previewResolvedUrl.startsWith('https://') && (
                  <a
                    href={previewResolvedUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> Open Tab
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setPreviewAttachment(null);
                    setPreviewResolvedUrl('');
                  }}
                  className="p-1.5 text-slate-600 hover:bg-slate-200 rounded cursor-pointer"
                  aria-label="Close document preview"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto bg-slate-100 p-4 flex items-center justify-center min-h-[60vh]">
              {loadingPreview || !previewResolvedUrl ? (
                <div className="text-xs text-slate-600 font-medium">Loading archived document...</div>
              ) : !isSafeResolvedUrl(previewResolvedUrl) ? (
                <div className="text-xs text-rose-700 font-medium">Unsupported document format.</div>
              ) : isPreviewImage ? (
                <img
                  src={previewResolvedUrl}
                  alt={previewAttachment.fileName}
                  className="max-w-full max-h-[75vh] object-contain rounded border border-slate-300 bg-white"
                />
              ) : (
                <iframe
                  title={previewAttachment.fileName}
                  src={previewResolvedUrl}
                  className="w-full h-[75vh] rounded border border-slate-300 bg-white"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

