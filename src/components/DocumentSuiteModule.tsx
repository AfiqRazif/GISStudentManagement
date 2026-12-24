import React, { useEffect, useState } from 'react';
import { CheckCircle2, FileCheck2, Hash, Printer } from 'lucide-react';
import { computeFeeLedgerBreakdown } from '../lib/formatters';
import { canApproveAppealsOrQuit } from '../lib/rbac';
import {
  allocateReferenceNumber,
  logAuditAction,
  updateDiplomaStudentPartial,
  updateSkmTraineePartial,
} from '../services/firestoreService';
import {
  DiplomaStudent,
  DocumentTemplateKey,
  InstitutionalSettings,
  PrintSignatureMode,
  QuitInfo,
  RefCounterKey,
  SkmTrainee,
  UserAccount,
} from '../types/gis';
import {
  DiplomaMarksheetDoc,
  QuitFormDoc,
  StudyCompletionDoc,
  VerificationLetterDoc,
  VerificationTemplateVariant,
} from './documents/AcademicAndExitTemplates';
import {
  Dip001SemRegDoc,
  ExamDocketSlipCard,
  ExamEntrySlipCard,
  NotfFeeNoticeDoc,
} from './documents/FinanceAndExamTemplates';
import {
  AkuanBerkanunCashDoc,
  AkuJanjiDoc,
  OfferLetterDiplomaDoc,
  OfferLetterSkmDoc,
} from './documents/OfferAndIntakePackTemplates';

interface DocumentSuiteModuleProps {
  currentUser: UserAccount;
  settings: InstitutionalSettings;
  diplomaStudents: DiplomaStudent[];
  skmTrainees: SkmTrainee[];
  initialSelection?: { track: 'DIPLOMA' | 'SKM'; studentDocId: string; template: DocumentTemplateKey } | null;
  onRefresh: () => Promise<void>;
}

const TEMPLATE_OPTIONS: Array<{ key: DocumentTemplateKey; label: string; track: 'BOTH' | 'DIPLOMA' | 'SKM' }> = [
  { key: 'OFFER_LETTER_DIPLOMA', label: '1a. Offer Letter (Diploma)', track: 'DIPLOMA' },
  { key: 'OFFER_LETTER_SKM', label: '1b. Surat Tawaran (SKM)', track: 'SKM' },
  { key: 'AKUAN_BERKANUN_CASH', label: '2a. Akuan Berkanun (Cash / Installment)', track: 'BOTH' },
  { key: 'AKU_JANJI_CASH', label: '2b. Aku Janji — Cash', track: 'BOTH' },
  { key: 'AKU_JANJI_LOAN', label: '2c. Aku Janji — Loan (PTPTN / PTPK)', track: 'BOTH' },
  { key: 'NOTF_FEE_NOTICE', label: '3. Notice of Tuition & Fees (NOTF)', track: 'BOTH' },
  { key: 'DIP001_SEM_REG', label: '4. Diploma Semester Reg Form (DIP001)', track: 'DIPLOMA' },
  { key: 'EXAM_DOCKET', label: '5. Exam Registration Slip (2-up A4)', track: 'DIPLOMA' },
  { key: 'EXAM_ENTRY_SLIP', label: '6. Exam Entry Slip (Gated)', track: 'DIPLOMA' },
  { key: 'DIPLOMA_MARKSHEET', label: '7. Diploma Performance Marksheet', track: 'DIPLOMA' },
  { key: 'VERIFICATION_LETTER', label: '8. Surat Pengesahan Pelajar (4 Modes)', track: 'BOTH' },
  { key: 'STUDY_COMPLETION', label: '9. Verification of Study Completion', track: 'BOTH' },
  { key: 'QUIT_FORM', label: '10. Student Quit Form (GIS/SR01/QUIT2023)', track: 'BOTH' },
];

export const DocumentSuiteModule: React.FC<DocumentSuiteModuleProps> = ({
  currentUser,
  settings,
  diplomaStudents,
  skmTrainees,
  initialSelection,
  onRefresh,
}) => {
  const canViewDiplomaTrack = ['MASTER_ADMIN', 'DIPLOMA_ADMIN', 'FRONT_OFFICE'].includes(currentUser.role);
  const canViewSkmTrack = ['MASTER_ADMIN', 'SKM_ADMIN', 'SKM_COORDINATOR', 'FRONT_OFFICE'].includes(currentUser.role);
  const defaultTrack: 'DIPLOMA' | 'SKM' =
    initialSelection?.track === 'SKM' && canViewSkmTrack
      ? 'SKM'
      : initialSelection?.track === 'DIPLOMA' && canViewDiplomaTrack
        ? 'DIPLOMA'
        : canViewDiplomaTrack
          ? 'DIPLOMA'
          : 'SKM';
  const [track, setTrack] = useState<'DIPLOMA' | 'SKM'>(defaultTrack);
  const [selectedId, setSelectedId] = useState<string>(
    initialSelection?.studentDocId ||
      (defaultTrack === 'DIPLOMA' ? diplomaStudents[0]?.id || '' : skmTrainees[0]?.id || '')
  );
  const [template, setTemplate] = useState<DocumentTemplateKey>(
    initialSelection?.template ||
      (defaultTrack === 'DIPLOMA' ? 'OFFER_LETTER_DIPLOMA' : 'OFFER_LETTER_SKM')
  );
  const [printMode, setPrintMode] = useState<PrintSignatureMode>(settings.defaultPrintMode);
  const [issueDate, setIssueDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [refNo, setRefNo] = useState<string>('GIS/DRAFT/2026-001');
  const [allocating, setAllocating] = useState(false);

  // Template-specific controls
  const [paymentOption, setPaymentOption] = useState<'FULL' | 'INSTALLMENT'>('INSTALLMENT');
  const [installmentsCount, setInstallmentsCount] = useState<number>(6);
  const [entrySlipLayout, setEntrySlipLayout] = useState<'TWO_PER_PAGE' | 'SINGLE_PAGE'>('TWO_PER_PAGE');
  const [batchIds, setBatchIds] = useState<string[]>([]);
  const [verificationVariant, setVerificationVariant] = useState<VerificationTemplateVariant>('DIP_GENERAL');
  const [skmKursusAsasi, setSkmKursusAsasi] = useState<string>('');
  const [dipFoundationWindow, setDipFoundationWindow] = useState<string>('');
  const [dipEntrySemester, setDipEntrySemester] = useState<string>('');

  // Quit form editable state
  const [quitForm, setQuitForm] = useState<QuitInfo>({
    dateQuit: new Date().toISOString().slice(0, 10),
    reasonToQuit: 'Personal / Financial reasons',
    loanUnitCleared: true,
    loanUnitNotes: 'PTPTN/PTPK cessation verified',
    accountAmount: 0,
    accountDiscount: 0,
    accountGrandTotal: 0,
    hostelMonthsOutstanding: 0,
    hostelOtherCharges: 0,
    hostelDiscount: 0,
    hostelGrandTotal: 0,
    academicApproved: false,
    managementApproved: false,
  });
  const [quitMsg, setQuitMsg] = useState('');

  useEffect(() => {
    if (initialSelection) {
      if (initialSelection.track === 'DIPLOMA' && canViewDiplomaTrack) {
        setTrack('DIPLOMA');
        setSelectedId(initialSelection.studentDocId);
        setTemplate(initialSelection.template);
      } else if (initialSelection.track === 'SKM' && canViewSkmTrack) {
        setTrack('SKM');
        setSelectedId(initialSelection.studentDocId);
        setTemplate(initialSelection.template);
      }
    }
  }, [initialSelection, canViewDiplomaTrack, canViewSkmTrack]);

  useEffect(() => {
    if (track === 'DIPLOMA' && !canViewDiplomaTrack && canViewSkmTrack) {
      setTrack('SKM');
      setSelectedId(skmTrainees[0]?.id || '');
      const selectedOpt = TEMPLATE_OPTIONS.find((opt) => opt.key === template);
      if (selectedOpt?.track === 'DIPLOMA') {
        setTemplate('OFFER_LETTER_SKM');
      }
    } else if (track === 'SKM' && !canViewSkmTrack && canViewDiplomaTrack) {
      setTrack('DIPLOMA');
      setSelectedId(diplomaStudents[0]?.id || '');
      const selectedOpt = TEMPLATE_OPTIONS.find((opt) => opt.key === template);
      if (selectedOpt?.track === 'SKM') {
        setTemplate('OFFER_LETTER_DIPLOMA');
      }
    }
  }, [track, canViewDiplomaTrack, canViewSkmTrack, diplomaStudents, skmTrainees, template]);

  const activeDiploma = track === 'DIPLOMA'
    ? diplomaStudents.find((s) => s.id === selectedId) || diplomaStudents[0] || null
    : null;
  const activeSkm = track === 'SKM'
    ? skmTrainees.find((t) => t.id === selectedId) || skmTrainees[0] || null
    : null;

  useEffect(() => {
    if (track === 'DIPLOMA' && activeDiploma?.quitInfo) {
      setQuitForm(activeDiploma.quitInfo);
    } else if (track === 'SKM' && activeSkm?.quitInfo) {
      setQuitForm(activeSkm.quitInfo);
    }
  }, [track, activeDiploma, activeSkm]);

  const handleAllocateRef = async () => {
    setAllocating(true);
    try {
      let key: RefCounterKey = 'NOTF_DIP';
      if (template === 'OFFER_LETTER_DIPLOMA') key = 'OL_DIPLOMA';
      else if (template === 'OFFER_LETTER_SKM') key = 'OL_SKM';
      else if (template === 'NOTF_FEE_NOTICE') key = track === 'DIPLOMA' ? 'NOTF_DIP' : 'NOTF_SKM';
      else if (template === 'DIP001_SEM_REG') key = 'DIP001';
      else if (template === 'VERIFICATION_LETTER') key = track === 'DIPLOMA' ? 'PENGESAHAN_DIP' : 'PENGESAHAN_SKM';
      else if (template === 'STUDY_COMPLETION') key = track === 'DIPLOMA' ? 'COMPLETION_DIP' : 'COMPLETION_SKM';
      else if (template === 'QUIT_FORM') key = 'QUIT';
      const generated = await allocateReferenceNumber(key);
      setRefNo(generated);
    } finally {
      setAllocating(false);
    }
  };

  const handleApproveQuit = async () => {
    if (!canApproveAppealsOrQuit(currentUser.role, track)) return;
    const finalizedQuit: QuitInfo = {
      ...quitForm,
      academicApproved: true,
      managementApproved: true,
      approvedAt: new Date().toISOString().slice(0, 10),
    };
    setQuitForm(finalizedQuit);
    if (track === 'DIPLOMA' && activeDiploma) {
      await updateDiplomaStudentPartial(activeDiploma.id, {
        academicStatus: 'QUIT',
        quitInfo: finalizedQuit,
        hostel: { ...activeDiploma.hostel, status: 'CHECKED_OUT' },
      });
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'APPROVE_STUDENT_QUIT',
        targetCollection: 'students_diploma',
        targetId: activeDiploma.id,
        summary: `Approved Quit Form for ${activeDiploma.studentId}; transitioned to QUIT & hostel CHECKED_OUT.`,
      });
      setQuitMsg(`Approved Quit Form for ${activeDiploma.fullName}. Status updated to QUIT and hostel checked out.`);
    } else if (track === 'SKM' && activeSkm) {
      await updateSkmTraineePartial(activeSkm.id, {
        trainingStatus: 'QUIT',
        quitInfo: finalizedQuit,
        hostel: { ...activeSkm.hostel, status: 'CHECKED_OUT' },
      });
      await logAuditAction({
        actorUid: currentUser.uid,
        actorEmail: currentUser.email,
        actorRole: currentUser.role,
        action: 'APPROVE_STUDENT_QUIT',
        targetCollection: 'students_skm',
        targetId: activeSkm.id,
        summary: `Approved Quit Form for ${activeSkm.studentId}; transitioned to QUIT & hostel CHECKED_OUT.`,
      });
      setQuitMsg(`Approved Quit Form for ${activeSkm.fullName}. Status updated to QUIT and hostel checked out.`);
    }
    await onRefresh();
  };

  const isBatchSlipMode = template === 'EXAM_DOCKET' || (template === 'EXAM_ENTRY_SLIP' && entrySlipLayout === 'TWO_PER_PAGE');
  const batchStudents = diplomaStudents.filter((s) =>
    batchIds.length > 0 ? batchIds.includes(s.id) : activeDiploma ? s.id === activeDiploma.id : false
  );

  const personName = track === 'DIPLOMA' ? activeDiploma?.fullName || '' : activeSkm?.fullName || '';
  const personId = track === 'DIPLOMA' ? `${activeDiploma?.studentId || ''}${activeDiploma?.idSuffix || ''}` : activeSkm?.studentId || '';
  const personNric = track === 'DIPLOMA' ? activeDiploma?.nricOrPassport || '' : activeSkm?.nricOrPassport || '';
  const personProg = track === 'DIPLOMA' ? activeDiploma?.programmeName || '' : activeSkm?.programmeName || '';
  const personGuardian = track === 'DIPLOMA'
    ? activeDiploma?.guardian || { name: '', nric: '', relationship: '', phone: '', homePhone: '', email: '', address: '' }
    : activeSkm?.guardian || { name: '', nric: '', relationship: '', phone: '', homePhone: '', email: '', address: '' };
  const personBalances = track === 'DIPLOMA' ? activeDiploma?.balances : activeSkm?.balances;
  const personScholarship = track === 'DIPLOMA' ? activeDiploma?.scholarshipAmount || 0 : 0;
  const personLoan = track === 'DIPLOMA' ? activeDiploma?.approvedLoanAmount || 0 : activeSkm?.approvedPtpkAmount || 0;
  const netTuition = personBalances
    ? computeFeeLedgerBreakdown(personBalances, personScholarship, personLoan).netBalanceDue
    : 0;

  return (
    <div className="space-y-6">
      {/* Non-printing Toolbar */}
      <div className="no-print bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">Official A4 Document &amp; PDF Suite</h1>
            <p className="text-sm text-slate-600 mt-0.5">
              Generate offer letters, statutory declarations, fee notices, exam dockets/entry slips, marksheets, and clearance forms.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleAllocateRef}
              disabled={allocating}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <Hash className="w-3.5 h-3.5" /> {allocating ? 'Incrementing...' : 'Assign Next Ref No.'}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" /> Print / Save A4 PDF
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Academic Track</label>
            <select
              value={track}
              onChange={(e) => {
                const nextTrack = e.target.value as 'DIPLOMA' | 'SKM';
                if (nextTrack === 'DIPLOMA' && !canViewDiplomaTrack) return;
                if (nextTrack === 'SKM' && !canViewSkmTrack) return;
                setTrack(nextTrack);
                setSelectedId(nextTrack === 'DIPLOMA' ? diplomaStudents[0]?.id || '' : skmTrainees[0]?.id || '');
                if (nextTrack === 'SKM' && template === 'OFFER_LETTER_DIPLOMA') setTemplate('OFFER_LETTER_SKM');
                if (nextTrack === 'DIPLOMA' && template === 'OFFER_LETTER_SKM') setTemplate('OFFER_LETTER_DIPLOMA');
              }}
              className="w-full px-2.5 py-2 border border-slate-300 rounded bg-white"
            >
              {canViewDiplomaTrack && <option value="DIPLOMA">Diploma Track</option>}
              {canViewSkmTrack && <option value="SKM">SKM Track</option>}
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Select {track === 'DIPLOMA' ? 'Student' : 'Trainee'}</label>
            <select
              value={selectedId}
              onChange={(e) => setSelectedId(e.target.value)}
              className="w-full px-2.5 py-2 border border-slate-300 rounded bg-white"
            >
              {track === 'DIPLOMA'
                ? diplomaStudents.map((s) => <option key={s.id} value={s.id}>{s.studentId} — {s.fullName}</option>)
                : skmTrainees.map((t) => <option key={t.id} value={t.id}>{t.studentId} — {t.fullName}</option>)}
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Document Template</label>
            <select
              value={template}
              onChange={(e) => setTemplate(e.target.value as DocumentTemplateKey)}
              className="w-full px-2.5 py-2 border border-slate-300 rounded bg-white"
            >
              {TEMPLATE_OPTIONS.filter((opt) => opt.track === 'BOTH' || opt.track === track).map((opt) => (
                <option key={opt.key} value={opt.key}>{opt.label}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Signature &amp; Stamp Mode</label>
            <select
              value={printMode}
              onChange={(e) => setPrintMode(e.target.value as PrintSignatureMode)}
              className="w-full px-2.5 py-2 border border-slate-300 rounded bg-white"
            >
              <option value="SIGN_AND_STAMP">Digital Sign + Stamp</option>
              <option value="SIGN_ONLY">Digital Sign Only</option>
              <option value="WET_INK">Blank for Wet-Ink</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs pt-2 border-t border-slate-100">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Reference / Notice No.</label>
            <input value={refNo} onChange={(e) => setRefNo(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Issue Date</label>
            <input type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono" />
          </div>

          {template === 'OFFER_LETTER_DIPLOMA' && (
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <label className="block font-medium text-slate-700 mb-1">Foundation Program (Optional)</label>
                <input
                  type="text"
                  value={dipFoundationWindow}
                  onChange={(e) => setDipFoundationWindow(e.target.value)}
                  placeholder="e.g. May 2026 – July 2026"
                  className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white"
                />
              </div>
              <div className="flex-1">
                <label className="block font-medium text-slate-700 mb-1">Entry Semester (Optional)</label>
                <input
                  type="text"
                  value={dipEntrySemester}
                  onChange={(e) => setDipEntrySemester(e.target.value)}
                  placeholder="e.g. August 2026 intake, 2nd session"
                  className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white"
                />
              </div>
            </div>
          )}

          {template === 'OFFER_LETTER_SKM' && (
            <div>
              <label className="block font-medium text-slate-700 mb-1">Kursus Asasi (Optional)</label>
              <input
                type="text"
                value={skmKursusAsasi}
                onChange={(e) => setSkmKursusAsasi(e.target.value)}
                placeholder="e.g. Oktober hingga November, 2026"
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
              />
            </div>
          )}

          {template === 'AKUAN_BERKANUN_CASH' && (
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <label className="block font-medium text-slate-700 mb-1">Jadual 1 Mode</label>
                <select value={paymentOption} onChange={(e) => setPaymentOption(e.target.value as 'FULL' | 'INSTALLMENT')} className="w-full px-2 py-1.5 border border-slate-300 rounded bg-white">
                  <option value="INSTALLMENT">Ansuran (Installments)</option>
                  <option value="FULL">Tunai Penuh</option>
                </select>
              </div>
              {paymentOption === 'INSTALLMENT' && (
                <div className="w-24">
                  <label className="block font-medium text-slate-700 mb-1">Rows</label>
                  <input type="number" min={2} max={12} value={installmentsCount} onChange={(e) => setInstallmentsCount(Number(e.target.value))} className="w-full px-2 py-1.5 border border-slate-300 rounded font-mono" />
                </div>
              )}
            </div>
          )}

          {template === 'VERIFICATION_LETTER' && (
            <div>
              <label className="block font-medium text-slate-700 mb-1">Verification Template</label>
              <select value={verificationVariant} onChange={(e) => setVerificationVariant(e.target.value as VerificationTemplateVariant)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white">
                <option value="DIP_GENERAL">1. Diploma General</option>
                <option value="SKM_GENERAL">2. SKM General</option>
                <option value="SKM_PTPK">3. SKM PTPK Loan Verification</option>
                <option value="DIP_PTPTN">4. Diploma PTPTN Loan Verification</option>
              </select>
            </div>
          )}

          {template === 'EXAM_ENTRY_SLIP' && (
            <div>
              <label className="block font-medium text-slate-700 mb-1">Entry Slip Layout</label>
              <select value={entrySlipLayout} onChange={(e) => setEntrySlipLayout(e.target.value as 'TWO_PER_PAGE' | 'SINGLE_PAGE')} className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white">
                <option value="TWO_PER_PAGE">2-per-Page Batch Print (A4)</option>
                <option value="SINGLE_PAGE">1-per-Page Single PDF</option>
              </select>
            </div>
          )}
        </div>

        {/* Batch selector for Exam Dockets / Entry Slips */}
        {isBatchSlipMode && diplomaStudents.length > 1 && (
          <div className="pt-2 border-t border-slate-100 text-xs">
            <div className="font-medium text-slate-700 mb-1.5">Batch Slip Selection (2 slips per A4 page):</div>
            <div className="flex flex-wrap gap-3">
              {diplomaStudents.map((s) => {
                const checked = batchIds.includes(s.id);
                return (
                  <label key={s.id} className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        setBatchIds((prev) => (e.target.checked ? [...prev, s.id] : prev.filter((id) => id !== s.id)));
                      }}
                    />
                    <span className="font-mono">{s.studentId}</span> ({s.programmeCode})
                  </label>
                );
              })}
            </div>
          </div>
        )}

        {/* Quit Clearance Controls */}
        {template === 'QUIT_FORM' && (
          <div className="pt-3 border-t border-slate-200 space-y-3 bg-slate-50 p-3 rounded text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-900">Departmental Quit Clearance Inputs</span>
              {canApproveAppealsOrQuit(currentUser.role, track) && (
                <button
                  type="button"
                  onClick={handleApproveQuit}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-rose-700 rounded hover:bg-rose-800 cursor-pointer"
                >
                  <FileCheck2 className="w-3.5 h-3.5" /> Approve Quit &amp; Transition to QUIT
                </button>
              )}
            </div>
            {quitMsg && (
              <div className="p-2 bg-emerald-50 border border-emerald-200 rounded text-emerald-900 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" /> {quitMsg}
              </div>
            )}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div>
                <label className="block text-slate-600 mb-1">Date Quit</label>
                <input type="date" value={quitForm.dateQuit} onChange={(e) => setQuitForm({ ...quitForm, dateQuit: e.target.value })} className="w-full px-2 py-1 border border-slate-300 rounded bg-white font-mono" />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-slate-600 mb-1">Reason to Quit</label>
                <input value={quitForm.reasonToQuit} onChange={(e) => setQuitForm({ ...quitForm, reasonToQuit: e.target.value })} className="w-full px-2 py-1 border border-slate-300 rounded bg-white" />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Account Grand Total (RM)</label>
                <input type="number" value={quitForm.accountGrandTotal} onChange={(e) => setQuitForm({ ...quitForm, accountAmount: Number(e.target.value), accountGrandTotal: Number(e.target.value) - quitForm.accountDiscount })} className="w-full px-2 py-1 border border-slate-300 rounded bg-white font-mono" />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Hostel Months Outst.</label>
                <input type="number" value={quitForm.hostelMonthsOutstanding} onChange={(e) => setQuitForm({ ...quitForm, hostelMonthsOutstanding: Number(e.target.value) })} className="w-full px-2 py-1 border border-slate-300 rounded bg-white font-mono" />
              </div>
              <div>
                <label className="block text-slate-600 mb-1">Hostel Grand Total (RM)</label>
                <input type="number" value={quitForm.hostelGrandTotal} onChange={(e) => setQuitForm({ ...quitForm, hostelOtherCharges: Number(e.target.value), hostelGrandTotal: Number(e.target.value) - quitForm.hostelDiscount })} className="w-full px-2 py-1 border border-slate-300 rounded bg-white font-mono" />
              </div>
              <div className="flex items-end">
                <label className="inline-flex items-center gap-1.5 font-medium text-slate-800 pb-1">
                  <input type="checkbox" checked={quitForm.loanUnitCleared} onChange={(e) => setQuitForm({ ...quitForm, loanUnitCleared: e.target.checked })} />
                  Loan Unit Cleared
                </label>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Print Canvas Preview */}
      <div className="print-container bg-slate-200/70 p-4 sm:p-6 rounded-lg border border-slate-300 overflow-x-auto">
        {template === 'OFFER_LETTER_DIPLOMA' && activeDiploma && (
          <OfferLetterDiplomaDoc
            settings={settings}
            refNo={refNo}
            issueDate={issueDate}
            printMode={printMode}
            student={activeDiploma}
            foundationWindow={dipFoundationWindow}
            entrySemesterLabel={dipEntrySemester}
          />
        )}
        {template === 'OFFER_LETTER_SKM' && activeSkm && (
          <OfferLetterSkmDoc
            settings={settings}
            refNo={refNo}
            issueDate={issueDate}
            printMode={printMode}
            trainee={activeSkm}
            kursusAsasi={skmKursusAsasi}
          />
        )}
        {template === 'AKUAN_BERKANUN_CASH' && (
          <AkuanBerkanunCashDoc
            settings={settings}
            refNo={refNo}
            issueDate={issueDate}
            printMode={printMode}
            track={track}
            studentName={personName}
            studentNric={personNric}
            studentId={personId}
            programmeName={personProg}
            guardian={personGuardian}
            netTuition={netTuition}
            paymentOption={paymentOption}
            installmentsCount={installmentsCount}
          />
        )}
        {template === 'AKU_JANJI_CASH' && (
          <AkuJanjiDoc
            settings={settings}
            refNo={refNo}
            issueDate={issueDate}
            printMode={printMode}
            variant="CASH"
            track={track}
            studentName={personName}
            studentNric={personNric}
            studentId={personId}
            programmeName={personProg}
            guardian={personGuardian}
            tuitionAmount={personBalances?.tuitionFee || 0}
          />
        )}
        {template === 'AKU_JANJI_LOAN' && (
          <AkuJanjiDoc
            settings={settings}
            refNo={refNo}
            issueDate={issueDate}
            printMode={printMode}
            variant="LOAN"
            track={track}
            studentName={personName}
            studentNric={personNric}
            studentId={personId}
            programmeName={personProg}
            guardian={personGuardian}
            tuitionAmount={personBalances?.tuitionFee || 0}
          />
        )}
        {template === 'NOTF_FEE_NOTICE' && personBalances && (
          <NotfFeeNoticeDoc
            settings={settings}
            track={track}
            noticeNo={refNo}
            issueDate={issueDate}
            studentName={personName}
            studentId={personId}
            nric={personNric}
            programmeName={personProg}
            intakeLabel={track === 'DIPLOMA' ? activeDiploma?.intakeSession || '' : `${activeSkm?.intakeYear || ''} · ${activeSkm?.batchNumber || ''}`}
            balances={personBalances}
            scholarshipName={track === 'DIPLOMA' ? activeDiploma?.scholarshipName || 'Biasiswa Sara Hidup' : ''}
            scholarshipAmount={personScholarship}
            approvedLoanAmount={personLoan}
            printMode={printMode}
          />
        )}
        {template === 'DIP001_SEM_REG' && activeDiploma && (
          <Dip001SemRegDoc settings={settings} refNo={refNo} issueDate={issueDate} student={activeDiploma} printMode={printMode} />
        )}
        {template === 'EXAM_DOCKET' && (
          <div className="max-w-[210mm] mx-auto space-y-3">
            {batchStudents.map((s) => (
              <ExamDocketSlipCard key={s.id} settings={settings} student={s} />
            ))}
          </div>
        )}
        {template === 'EXAM_ENTRY_SLIP' && (
          <div className="max-w-[210mm] mx-auto space-y-3">
            {(entrySlipLayout === 'TWO_PER_PAGE' ? batchStudents : activeDiploma ? [activeDiploma] : []).map((s) => (
              <ExamEntrySlipCard
                key={s.id}
                settings={settings}
                student={s}
                printMode={printMode}
                layoutMode={entrySlipLayout}
              />
            ))}
          </div>
        )}
        {template === 'DIPLOMA_MARKSHEET' && activeDiploma && (
          <DiplomaMarksheetDoc settings={settings} issueDate={issueDate} student={activeDiploma} printMode={printMode} />
        )}
        {template === 'VERIFICATION_LETTER' && (
          <VerificationLetterDoc
            settings={settings}
            refNo={refNo}
            issueDate={issueDate}
            variant={verificationVariant}
            diplomaStudent={activeDiploma || diplomaStudents[0]}
            skmTrainee={activeSkm || skmTrainees[0]}
            printMode={printMode}
          />
        )}
        {template === 'STUDY_COMPLETION' && (
          <StudyCompletionDoc
            settings={settings}
            refNo={refNo}
            issueDate={issueDate}
            track={track}
            diplomaStudent={activeDiploma}
            skmTrainee={activeSkm}
            printMode={printMode}
          />
        )}
        {template === 'QUIT_FORM' && (
          <QuitFormDoc
            settings={settings}
            refNo={refNo}
            issueDate={issueDate}
            track={track}
            studentName={personName}
            studentId={personId}
            nric={personNric}
            phone={track === 'DIPLOMA' ? activeDiploma?.phone || '' : activeSkm?.phone || ''}
            programmeCode={track === 'DIPLOMA' ? activeDiploma?.programmeCode || '' : activeSkm?.programmeCode || ''}
            programmeName={personProg}
            dateRegister={track === 'DIPLOMA' ? activeDiploma?.dateStart || '' : activeSkm?.dateStart || ''}
            quitInfo={quitForm}
            hostelStatus={track === 'DIPLOMA' ? activeDiploma?.hostel.status || '-' : activeSkm?.hostel.status || '-'}
          />
        )}
      </div>
    </div>
  );
};
