import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  FileText,
  FolderUp,
  GraduationCap,
  Link2,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  createDefaultDocumentChecklist,
  SECTION_I_CHECKLIST_ITEMS,
} from '../data/seedDefaults';
import {
  compressDocumentFile,
  formatBytesReadable,
  MAX_RAW_UPLOAD_BYTES,
} from '../lib/fileCompressor';
import {
  addMonthsISO,
  computeAge,
  formatRM,
  inferDobFromNric,
  inferGenderFromNric,
} from '../lib/formatters';
import { auth } from '../lib/firebase';
import {
  canEditDiplomaCore,
  canEditSkmCore,
  canUploadSectionOneDocs,
} from '../lib/rbac';
import {
  ExtractedStudentFolderData,
  FOLDER_DOC_CATEGORY_OPTIONS,
  FolderDocCategory,
  extractStudentFolderFromDocs,
  fileToFolderExtractPayloads,
  resolveSupportedDocMime,
} from '../services/documentExtractService';
import { matchDiplomaProgramme, matchSkmProgramme } from '../services/excelService';
import {
  checkStudentDocExists,
  fetchLiveUserProfile,
  logAuditAction,
  updateDiplomaStudentPartial,
  updateSkmTraineePartial,
  uploadStudentDocumentFiles,
  upsertDiplomaStudent,
  upsertSkmTrainee,
} from '../services/firestoreService';
import {
  DiplomaProgrammeRule,
  DiplomaStudent,
  DocumentChecklistKey,
  DocumentTemplateKey,
  HostelInfo,
  SkmCohortBatch,
  SkmProgrammeRule,
  SkmTrainee,
  StudentDocumentAttachment,
  UserAccount,
  UserRole,
} from '../types/gis';
import { countBatchEnrolled } from './SkmBatchCohortsPanel';

const FIRESTORE_DB_ID = 'ai-studio-e4c57944-4a78-430d-9320-c5fc74a9396d';
const BOOTSTRAPPED_ADMIN_EMAIL = 'afiqjacksonmusic@gmail.com';
const DIPLOMA_CREATE_ROLES: UserRole[] = ['MASTER_ADMIN', 'DIPLOMA_ADMIN', 'FRONT_OFFICE'];
const SKM_CREATE_ROLES: UserRole[] = ['MASTER_ADMIN', 'SKM_ADMIN', 'SKM_COORDINATOR', 'FRONT_OFFICE'];

function normalizeGender(raw: unknown): 'MALE' | 'FEMALE' {
  const v = String(raw ?? '').trim().toUpperCase();
  if (v === 'FEMALE' || v === 'F' || v === 'PEREMPUAN') return 'FEMALE';
  return 'MALE';
}

function normalizeOkuStatus(raw: unknown): 'YES' | 'NO' {
  const v = String(raw ?? '').trim().toUpperCase();
  if (v === 'YES' || v === 'Y' || v === 'YA') return 'YES';
  return 'NO';
}

function sanitizeDocumentChecklist(
  raw: ReturnType<typeof createDefaultDocumentChecklist>
) {
  const base = createDefaultDocumentChecklist(raw);
  const cleanAttachments: StudentDocumentAttachment[] = (Array.isArray(base.attachments) ? base.attachments : [])
    .slice(0, 30)
    .map((att) => {
      const cleaned: StudentDocumentAttachment = {
        key: att.key,
        label: String(att.label ?? '').slice(0, 200),
        fileName: String(att.fileName ?? '').slice(0, 200),
        url: String(att.url ?? ''),
        uploadedAt: String(att.uploadedAt ?? new Date().toISOString()),
        uploadedBy: String(att.uploadedBy ?? ''),
      };
      if (typeof att.mimeType === 'string' && att.mimeType.trim()) {
        cleaned.mimeType = att.mimeType.trim().slice(0, 80);
      }
      return cleaned;
    });

  return {
    passportPhotos3: Boolean(base.passportPhotos3),
    studentIc3: Boolean(base.studentIc3),
    parentIc2: Boolean(base.parentIc2),
    guarantorIc2: Boolean(base.guarantorIc2),
    birthCert2: Boolean(base.birthCert2),
    academicCert2: Boolean(base.academicCert2),
    schoolLeavingCert2: Boolean(base.schoolLeavingCert2),
    kokurikulumCert1: Boolean(base.kokurikulumCert1),
    parentGuarantorPayslip1: Boolean(base.parentGuarantorPayslip1),
    utilityBillSkm1: Boolean(base.utilityBillSkm1),
    sspnStatementDip1: Boolean(base.sspnStatementDip1),
    cimbStatementPtpk1: Boolean(base.cimbStatementPtpk1),
    cimbStatementPtptn1: Boolean(base.cimbStatementPtptn1),
    attachments: cleanAttachments,
  };
}

async function formatStudentCreateError(
  err: unknown,
  fallback: string,
  fallbackUser?: UserAccount
): Promise<string> {
  const raw = err instanceof Error ? err.message : fallback;
  let coreMessage = raw;
  try {
    const parsed = JSON.parse(raw) as { error?: unknown; path?: unknown };
    if (typeof parsed.error === 'string' && parsed.error.trim()) {
      coreMessage = parsed.path ? `${parsed.error} (path: ${String(parsed.path)})` : parsed.error;
    }
  } catch {
    // Plain error message string
  }

  const lower = `${raw} ${coreMessage}`.toLowerCase();
  if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
    const authUser = auth.currentUser;
    const authUid = authUser?.uid || fallbackUser?.uid || 'NONE';
    let liveEmail = authUser?.email || fallbackUser?.email || 'UNKNOWN';
    let liveRole = 'NOT_FOUND';
    let liveStatus = 'NOT_FOUND';

    if (authUser?.uid) {
      try {
        const liveProfile = await fetchLiveUserProfile(authUser.uid);
        if (liveProfile) {
          liveEmail = String(liveProfile.email ?? liveEmail);
          liveRole = JSON.stringify(liveProfile.role ?? 'MISSING');
          liveStatus = JSON.stringify(liveProfile.status ?? 'MISSING');
        }
      } catch {
        liveRole = 'READ_ERROR';
        liveStatus = 'READ_ERROR';
      }
    }

    return `${coreMessage} [Auth UID: ${authUid}, Email: ${liveEmail}, Live Role: ${liveRole}, Live Status: ${liveStatus}] — If this is a brand-new Student ID and your staff account is ACTIVE with an allowed role, ask a Master Admin to publish firestore.rules to Firestore database "${FIRESTORE_DB_ID}".`;
  }
  return coreMessage;
}

interface FolderQueuedFile {
  localId: string;
  file: File;
  originalSize: number;
  compressedSize: number;
  wasCompressed: boolean;
  mimeType: string;
  category: FolderDocCategory;
  suggestedLabel: string;
}

type MatchedExistingStudent =
  | {
      track: 'DIPLOMA';
      student: DiplomaStudent;
      matchReason: string;
      confidenceLabel: string;
    }
  | {
      track: 'SKM';
      student: SkmTrainee;
      matchReason: string;
      confidenceLabel: string;
    };

interface StudentFolderImportTabProps {
  currentUser: UserAccount;
  diplomaStudents: DiplomaStudent[];
  skmTrainees: SkmTrainee[];
  skmBatches: SkmCohortBatch[];
  staffUsers: UserAccount[];
  dipProgrammes: DiplomaProgrammeRule[];
  skmProgrammes: SkmProgrammeRule[];
  dipRegFee: number;
  dipIncentiveName: string;
  dipIncentiveAmt: number;
  dipScheduleVer: string;
  skmRegFee: number;
  skmScheduleVer: string;
  intakeSuggestions: string[];
  canRegisterDiploma: boolean;
  canRegisterSkm: boolean;
  canManageDipLoan: boolean;
  onRefresh: () => Promise<void>;
  onOpenDocument: (track: 'DIPLOMA' | 'SKM', studentDocId: string, template: DocumentTemplateKey) => void;
  onOpenStudentProfile?: (track: 'DIPLOMA' | 'SKM', studentDocId: string) => void;
}

function generateFolderStudentId(track: 'DIPLOMA' | 'SKM', progCode: string): string {
  const yy = new Date().getFullYear().toString().slice(-2);
  if (track === 'DIPLOMA') {
    return `${yy}04D${Math.floor(1000 + Math.random() * 8999)}`;
  }
  const cleanCode = progCode && progCode !== 'UNASSIGNED' ? progCode : 'SKM';
  return `${yy}08${cleanCode}${Math.floor(100 + Math.random() * 899)}`;
}

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

function normalizeIdentity(val: string | undefined): string {
  return (val || '').replace(/[\s-]+/g, '').toUpperCase().trim();
}

function isEmptyOrPlaceholder(val: string | undefined): boolean {
  const trimmed = (val || '').trim();
  if (!trimmed) return true;
  const upper = trimmed.toUpperCase();
  return upper === 'PARENT / GUARDIAN' || upper === '-' || upper === 'N/A';
}

function findMatchingExistingStudent(
  extracted: ExtractedStudentFolderData,
  diplomaStudents: DiplomaStudent[],
  skmTrainees: SkmTrainee[]
): MatchedExistingStudent | null {
  const normNric = normalizeIdentity(extracted.nricOrPassport);
  const normSid = (extracted.studentId || '').trim().toUpperCase();
  const normName = (extracted.fullName || '').trim().toUpperCase();

  // Order search based on detectedTrack if available
  const searchDiplomaFirst = extracted.detectedTrack !== 'SKM';

  const checkDiplomaByNric = () =>
    normNric.length >= 5
      ? diplomaStudents.find((s) => normalizeIdentity(s.nricOrPassport) === normNric)
      : undefined;
  const checkSkmByNric = () =>
    normNric.length >= 5
      ? skmTrainees.find((t) => normalizeIdentity(t.nricOrPassport) === normNric)
      : undefined;

  // (a) Highest confidence: Normalized NRIC / Passport
  if (searchDiplomaFirst) {
    const dipNric = checkDiplomaByNric();
    if (dipNric) {
      return {
        track: 'DIPLOMA',
        student: dipNric,
        matchReason: `NRIC / Passport (${dipNric.nricOrPassport})`,
        confidenceLabel: 'Exact NRIC / Passport Match',
      };
    }
    const skmNric = checkSkmByNric();
    if (skmNric) {
      return {
        track: 'SKM',
        student: skmNric,
        matchReason: `NRIC / Passport (${skmNric.nricOrPassport})`,
        confidenceLabel: 'Exact NRIC / Passport Match',
      };
    }
  } else {
    const skmNric = checkSkmByNric();
    if (skmNric) {
      return {
        track: 'SKM',
        student: skmNric,
        matchReason: `NRIC / Passport (${skmNric.nricOrPassport})`,
        confidenceLabel: 'Exact NRIC / Passport Match',
      };
    }
    const dipNric = checkDiplomaByNric();
    if (dipNric) {
      return {
        track: 'DIPLOMA',
        student: dipNric,
        matchReason: `NRIC / Passport (${dipNric.nricOrPassport})`,
        confidenceLabel: 'Exact NRIC / Passport Match',
      };
    }
  }

  // (b) Exact Student ID (case-insensitive)
  if (normSid) {
    const dipSid = diplomaStudents.find((s) => s.studentId.trim().toUpperCase() === normSid);
    const skmSid = skmTrainees.find((t) => t.studentId.trim().toUpperCase() === normSid);
    if (searchDiplomaFirst && dipSid) {
      return {
        track: 'DIPLOMA',
        student: dipSid,
        matchReason: `Student ID (${dipSid.studentId})`,
        confidenceLabel: 'Exact Student ID Match',
      };
    }
    if (skmSid) {
      return {
        track: 'SKM',
        student: skmSid,
        matchReason: `Student ID (${skmSid.studentId})`,
        confidenceLabel: 'Exact Student ID Match',
      };
    }
    if (dipSid) {
      return {
        track: 'DIPLOMA',
        student: dipSid,
        matchReason: `Student ID (${dipSid.studentId})`,
        confidenceLabel: 'Exact Student ID Match',
      };
    }
  }

  // (c) Exact Full Name (uppercase trimmed)
  if (normName.length >= 3) {
    const dipName = diplomaStudents.find((s) => s.fullName.trim().toUpperCase() === normName);
    const skmName = skmTrainees.find((t) => t.fullName.trim().toUpperCase() === normName);
    if (searchDiplomaFirst && dipName) {
      return {
        track: 'DIPLOMA',
        student: dipName,
        matchReason: `Full Name (${dipName.fullName})`,
        confidenceLabel: 'Exact Name Match',
      };
    }
    if (skmName) {
      return {
        track: 'SKM',
        student: skmName,
        matchReason: `Full Name (${skmName.fullName})`,
        confidenceLabel: 'Exact Name Match',
      };
    }
    if (dipName) {
      return {
        track: 'DIPLOMA',
        student: dipName,
        matchReason: `Full Name (${dipName.fullName})`,
        confidenceLabel: 'Exact Name Match',
      };
    }
  }

  return null;
}

export const StudentFolderImportTab: React.FC<StudentFolderImportTabProps> = ({
  currentUser,
  diplomaStudents,
  skmTrainees,
  skmBatches,
  staffUsers,
  dipProgrammes,
  skmProgrammes,
  dipRegFee,
  dipIncentiveName,
  dipIncentiveAmt,
  dipScheduleVer,
  skmRegFee,
  skmScheduleVer,
  intakeSuggestions,
  canRegisterDiploma,
  canRegisterSkm,
  canManageDipLoan,
  onRefresh,
  onOpenDocument,
  onOpenStudentProfile,
}) => {
  const ppCandidates = staffUsers
    .filter((u) => u.status === 'ACTIVE' && (u.role === 'PP' || u.role === 'SKM_COORDINATOR'))
    .sort((a, b) => {
      if (a.role !== b.role) return a.role === 'PP' ? -1 : 1;
      return a.displayName.localeCompare(b.displayName);
    });

  const [queuedFiles, setQueuedFiles] = useState<FolderQueuedFile[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [compressing, setCompressing] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzedOnce, setAnalyzedOnce] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadProgressText, setUploadProgressText] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [aiSummaryMsg, setAiSummaryMsg] = useState('');
  const [missingNotice, setMissingNotice] = useState('');

  // Auto-matched existing student state
  const [lastExtracted, setLastExtracted] = useState<ExtractedStudentFolderData | null>(null);
  const [matchedExisting, setMatchedExisting] = useState<MatchedExistingStudent | null>(null);
  const [matchDismissed, setMatchDismissed] = useState(false);

  // Extracted & Editable Student Review State (for creating new student)
  const [track, setTrack] = useState<'DIPLOMA' | 'SKM'>(canRegisterDiploma ? 'DIPLOMA' : 'SKM');
  const [studentId, setStudentId] = useState(() =>
    generateFolderStudentId(
      canRegisterDiploma ? 'DIPLOMA' : 'SKM',
      canRegisterDiploma ? dipProgrammes[0]?.shortCode || 'DBA' : skmProgrammes[0]?.code || 'S1'
    )
  );
  const [fullName, setFullName] = useState('');
  const [nricOrPassport, setNricOrPassport] = useState('');
  const [dob, setDob] = useState('');
  const [gender, setGender] = useState<'MALE' | 'FEMALE'>('MALE');
  const [nationality, setNationality] = useState('Malaysian');
  const [race, setRace] = useState('Melayu');
  const [religion, setReligion] = useState('Islam');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [homeAddress, setHomeAddress] = useState('');
  const [hostelStatus, setHostelStatus] = useState<HostelInfo['status']>('OWN_ACCOMMODATION');

  // Guardian State
  const [guardianName, setGuardianName] = useState('');
  const [guardianNric, setGuardianNric] = useState('');
  const [guardianRel, setGuardianRel] = useState('Parent');
  const [guardianPhone, setGuardianPhone] = useState('');
  const [guardianAddress, setGuardianAddress] = useState('');

  const activeDipProgrammes = dipProgrammes.filter((p) => !p.isLegacy);
  const activeSkmProgrammes = skmProgrammes.filter((p) => !p.isLegacy);
  const folderDipOptions = activeDipProgrammes.length > 0 ? activeDipProgrammes : dipProgrammes;
  const folderSkmOptions = activeSkmProgrammes.length > 0 ? activeSkmProgrammes : skmProgrammes;

  // Programme & Track Fields
  const [dipProgCode, setDipProgCode] = useState(folderDipOptions[0]?.shortCode || 'DBA');
  const [skmProgCode, setSkmProgCode] = useState(folderSkmOptions[0]?.code || 'S1');
  const [programmeNeedsReview, setProgrammeNeedsReview] = useState(false);
  const [programmeReviewNote, setProgrammeReviewNote] = useState('');

  const [idSuffix, setIdSuffix] = useState('/31');
  const [intakeSession, setIntakeSession] = useState('APRIL 2026');
  const [dipDateStart, setDipDateStart] = useState(todayISO);
  const [spmCredits, setSpmCredits] = useState<number>(3);
  const [dipFundingMode, setDipFundingMode] = useState<DiplomaStudent['fundingMode']>('PTPTN');
  const [approvedLoanAmount, setApprovedLoanAmount] = useState<number>(0);

  const [batchNumber, setBatchNumber] = useState(() => skmBatches[0]?.batchLabel || 'Batch 1');
  const [customSkmBatch, setCustomSkmBatch] = useState(false);
  const [assignedPpUid, setAssignedPpUid] = useState(() => skmBatches[0]?.leadPpUid || '');
  const [assignedPpName, setAssignedPpName] = useState(() => skmBatches[0]?.leadPpName || '');
  const [skmDateStart, setSkmDateStart] = useState(todayISO);
  const [academicQual, setAcademicQual] = useState('SPM');
  const [myspikeId, setMyspikeId] = useState('');
  const [okuStatus, setOkuStatus] = useState<'NO' | 'YES'>('NO');
  const [okuDetails, setOkuDetails] = useState('');
  const [ptpkStatus, setPtpkStatus] = useState<'PTPK' | 'CASH'>('PTPK');

  const [savedBanner, setSavedBanner] = useState<{
    mode: 'NEW' | 'ATTACHED';
    track: 'DIPLOMA' | 'SKM';
    docId: string;
    studentId: string;
    fullName: string;
    isLoanFunding: boolean;
    archivedCount: number;
    checkedCount: number;
    filledFields: string[];
  } | null>(null);

  const selectedDipProg = dipProgrammes.find((p) => p.shortCode === dipProgCode) || null;
  const selectedSkmProg = skmProgrammes.find((p) => p.code === skmProgCode) || null;

  const computedDipEnd = addMonthsISO(dipDateStart, (selectedDipProg?.semesters ?? 9) * 4);
  const computedLiStart = addMonthsISO(skmDateStart, selectedSkmProg?.classroomMonths ?? 0);
  const computedSkmEnd = addMonthsISO(
    skmDateStart,
    (selectedSkmProg?.classroomMonths ?? 0) + (selectedSkmProg?.liMonths ?? 0)
  );
  const applicantAge = computeAge(dob, nricOrPassport);

  const applyProgrammeMatching = (targetTrack: 'DIPLOMA' | 'SKM', hint: string) => {
    if (targetTrack === 'DIPLOMA') {
      const m = matchDiplomaProgramme('', hint, dipProgrammes);
      if (m.prog) {
        setDipProgCode(m.prog.shortCode);
        setProgrammeNeedsReview(m.needsReview);
        setProgrammeReviewNote(m.reviewNote);
      } else {
        setDipProgCode('UNASSIGNED');
        setProgrammeNeedsReview(true);
        setProgrammeReviewNote(m.reviewNote || 'Unassigned programme from folder scan');
      }
    } else {
      const m = matchSkmProgramme('', hint, skmProgrammes);
      if (m.prog) {
        setSkmProgCode(m.prog.code);
        setProgrammeNeedsReview(m.needsReview);
        setProgrammeReviewNote(m.reviewNote);
      } else {
        setSkmProgCode('UNASSIGNED');
        setProgrammeNeedsReview(true);
        setProgrammeReviewNote(m.reviewNote || 'Unassigned programme from folder scan');
      }
    }
  };

  const runFolderAnalysis = async (filesToAnalyze: FolderQueuedFile[]) => {
    if (filesToAnalyze.length === 0) return;

    setAnalyzing(true);
    setErrorMsg('');
    setAiSummaryMsg('');
    setMissingNotice('');

    try {
      setUploadProgressText('Preparing compressed scans for Gemini AI...');
      const nestedPayloads = await Promise.all(
        filesToAnalyze.map((q, idx) => fileToFolderExtractPayloads(q.file, idx, 6))
      );
      const flatPayloads = nestedPayloads.flat();
      setUploadProgressText('Analyzing folder documents with Gemini AI...');

      const extracted = await extractStudentFolderFromDocs(flatPayloads, filesToAnalyze.length);
      setLastExtracted(extracted);

      // Update file classifications
      setQueuedFiles((prev) =>
        prev.map((item, idx) => {
          const hit = extracted.classifiedFiles.find((c) => c.fileIndex === idx);
          if (!hit) return item;
          return {
            ...item,
            category: hit.category,
            suggestedLabel: hit.suggestedLabel,
          };
        })
      );

      // Auto-match existing student by NRIC, Student ID, or Full Name
      const existingMatch = findMatchingExistingStudent(extracted, diplomaStudents, skmTrainees);
      setMatchedExisting(existingMatch);
      setMatchDismissed(false);

      // Resolve target track respecting RBAC
      let nextTrack: 'DIPLOMA' | 'SKM' = track;
      let trackPermissionNote = '';
      if (extracted.detectedTrack === 'DIPLOMA') {
        if (canRegisterDiploma) nextTrack = 'DIPLOMA';
        else trackPermissionNote = 'AI detected a Diploma folder, but your role is restricted to SKM intake.';
      } else if (extracted.detectedTrack === 'SKM') {
        if (canRegisterSkm) nextTrack = 'SKM';
        else trackPermissionNote = 'AI detected an SKM folder, but your role is restricted to Diploma intake.';
      }
      setTrack(nextTrack);

      // Populate core & demographic fields
      if (extracted.fullName) setFullName(extracted.fullName);
      if (extracted.nricOrPassport) {
        setNricOrPassport(extracted.nricOrPassport);
        const inferredDob = inferDobFromNric(extracted.nricOrPassport);
        const inferredGen = inferGenderFromNric(extracted.nricOrPassport);
        if (extracted.dob) setDob(extracted.dob);
        else if (inferredDob) setDob(inferredDob);
        if (extracted.gender) setGender(normalizeGender(extracted.gender));
        else if (inferredGen) setGender(normalizeGender(inferredGen));
      } else {
        if (extracted.dob) setDob(extracted.dob);
        if (extracted.gender) setGender(normalizeGender(extracted.gender));
      }

      if (extracted.nationality) setNationality(extracted.nationality);
      if (extracted.race) setRace(extracted.race);
      if (extracted.religion) setReligion(extracted.religion);
      if (extracted.phone) setPhone(extracted.phone);
      if (extracted.email) setEmail(extracted.email);
      if (extracted.homeAddress) setHomeAddress(extracted.homeAddress);
      if (extracted.hostelNeeded !== null) {
        setHostelStatus(extracted.hostelNeeded ? 'IN_HOSTEL' : 'OWN_ACCOMMODATION');
      }

      if (extracted.guardianName) setGuardianName(extracted.guardianName);
      if (extracted.guardianNric) setGuardianNric(extracted.guardianNric);
      if (extracted.guardianRelationship) setGuardianRel(extracted.guardianRelationship);
      if (extracted.guardianPhone) setGuardianPhone(extracted.guardianPhone);
      if (extracted.guardianAddress) setGuardianAddress(extracted.guardianAddress);

      if (extracted.academicQual) setAcademicQual(extracted.academicQual);
      if (extracted.spmCredits > 0) setSpmCredits(extracted.spmCredits);
      setOkuStatus(normalizeOkuStatus(extracted.okuStatus));
      setOkuDetails(extracted.okuDetails);

      if (extracted.fundingMode) {
        if (nextTrack === 'DIPLOMA') {
          if (extracted.fundingMode === 'PTPK') setDipFundingMode('PTPTN');
          else setDipFundingMode(extracted.fundingMode);
        } else {
          setPtpkStatus(
            extracted.fundingMode === 'CASH_FULL' || extracted.fundingMode === 'CASH_INSTALLMENT'
              ? 'CASH'
              : 'PTPK'
          );
        }
      }

      if (extracted.intakeSession) {
        if (nextTrack === 'DIPLOMA') {
          setIntakeSession(extracted.intakeSession);
        } else {
          setBatchNumber(extracted.intakeSession);
          const matchedBatch = skmBatches.find(
            (b) => b.batchLabel.trim().toLowerCase() === extracted.intakeSession.trim().toLowerCase()
          );
          if (matchedBatch) {
            setAssignedPpUid(matchedBatch.leadPpUid || '');
            setAssignedPpName(matchedBatch.leadPpName || '');
            setCustomSkmBatch(false);
          } else {
            setCustomSkmBatch(true);
          }
        }
      }

      if (extracted.dateStart && /^\d{4}-\d{2}-\d{2}$/.test(extracted.dateStart)) {
        if (nextTrack === 'DIPLOMA') setDipDateStart(extracted.dateStart);
        else setSkmDateStart(extracted.dateStart);
      }

      applyProgrammeMatching(nextTrack, extracted.programmeHint);

      if (extracted.studentId) {
        setStudentId(extracted.studentId);
      } else {
        const hintProg =
          nextTrack === 'DIPLOMA'
            ? matchDiplomaProgramme('', extracted.programmeHint, dipProgrammes).prog?.shortCode || 'DBA'
            : matchSkmProgramme('', extracted.programmeHint, skmProgrammes).prog?.code || 'S1';
        setStudentId(generateFolderStudentId(nextTrack, hintProg));
      }

      const checklistHits = extracted.classifiedFiles.filter(
        (c) => c.category !== 'applicationForm' && c.category !== 'other'
      ).length;

      setAnalyzedOnce(true);
      setAiSummaryMsg(
        `AI analyzed ${filesToAnalyze.length} document(s), classified ${checklistHits} Section I checklist item(s)${
          existingMatch ? `, and matched existing student ${existingMatch.student.fullName}` : ' and populated the intake form'
        }.${trackPermissionNote ? ` ${trackPermissionNote}` : ''}`
      );
      if (extracted.missingFieldsSummary) {
        setMissingNotice(extracted.missingFieldsSummary);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to analyze student folder.');
    } finally {
      setAnalyzing(false);
      setUploadProgressText('');
    }
  };

  const addFilesToQueue = async (incoming: File[]) => {
    setErrorMsg('');
    if (incoming.length === 0) return;

    setCompressing(true);
    const merged: FolderQueuedFile[] = [...queuedFiles];

    try {
      for (const rawFile of incoming) {
        if (merged.length >= 15) {
          setErrorMsg('Maximum of 15 files per student folder allowed.');
          break;
        }
        if (rawFile.size > MAX_RAW_UPLOAD_BYTES) {
          setErrorMsg(`File "${rawFile.name}" exceeds the 50MB limit and was skipped.`);
          continue;
        }
        try {
          const compressed = await compressDocumentFile(rawFile);
          const mimeType = resolveSupportedDocMime(compressed.file);
          const dup = merged.some(
            (m) =>
              (m.file.name === compressed.file.name || m.file.name === rawFile.name) &&
              m.originalSize === compressed.originalSize
          );
          if (dup) continue;

          merged.push({
            localId: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            file: compressed.file,
            originalSize: compressed.originalSize,
            compressedSize: compressed.compressedSize,
            wasCompressed: compressed.wasCompressed,
            mimeType,
            category: 'other',
            suggestedLabel: rawFile.name.replace(/\.[^.]+$/, ''),
          });
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : `Failed to process "${rawFile.name}".`);
        }
      }

      setQueuedFiles(merged);
    } finally {
      setCompressing(false);
    }

    if (!analyzedOnce && merged.length > 0) {
      await runFolderAnalysis(merged);
    }
  };

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    await addFilesToQueue(files);
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer.files || []);
    await addFilesToQueue(files);
  };

  const handleTrackSwitch = (nextTrack: 'DIPLOMA' | 'SKM') => {
    if (nextTrack === 'DIPLOMA' && !canRegisterDiploma) return;
    if (nextTrack === 'SKM' && !canRegisterSkm) return;
    setTrack(nextTrack);
    setErrorMsg('');
  };

  const handleNricChange = (val: string) => {
    setNricOrPassport(val);
    const inferredDob = inferDobFromNric(val);
    const inferredGender = inferGenderFromNric(val);
    if (inferredDob) setDob(inferredDob);
    if (inferredGender) setGender(inferredGender);
  };

  const resetWorkspace = () => {
    setQueuedFiles([]);
    setAnalyzedOnce(false);
    setAiSummaryMsg('');
    setMissingNotice('');
    setErrorMsg('');
    setLastExtracted(null);
    setMatchedExisting(null);
    setMatchDismissed(false);
    setFullName('');
    setNricOrPassport('');
    setDob('');
    setPhone('');
    setEmail('');
    setHomeAddress('');
    setGuardianName('');
    setGuardianNric('');
    setGuardianPhone('');
    setGuardianAddress('');
    setProgrammeNeedsReview(false);
    setProgrammeReviewNote('');
    setSpmCredits(3);
    setAcademicQual('SPM');
    setMyspikeId('');
    setOkuStatus('NO');
    setOkuDetails('');
    setStudentId(
      generateFolderStudentId(track, track === 'DIPLOMA' ? dipProgCode : skmProgCode)
    );
  };

  const uploadQueuedFilesForDoc = async (
    docId: string,
    targetTrack: 'DIPLOMA' | 'SKM',
    startingChecklist = createDefaultDocumentChecklist()
  ): Promise<{
    checklist: ReturnType<typeof createDefaultDocumentChecklist>;
    newAttachments: StudentDocumentAttachment[];
    checkedCount: number;
  }> => {
    const checklist = createDefaultDocumentChecklist(startingChecklist);
    const mergedAttachments = [...checklist.attachments];
    const newAttachments: StudentDocumentAttachment[] = [];

    for (let i = 0; i < queuedFiles.length; i++) {
      const item = queuedFiles[i];
      const remainingSlots = 30 - mergedAttachments.length;
      if (remainingSlots <= 0) {
        throw new Error(
          'Maximum of 30 attachments per student record reached while archiving folder pages.'
        );
      }
      setUploadProgressText(
        `Uploading file ${i + 1} of ${queuedFiles.length}: ${item.file.name} (${formatBytesReadable(item.compressedSize)})...`
      );
      const uploadedPages = await uploadStudentDocumentFiles(
        docId,
        item.file,
        targetTrack,
        Math.min(12, remainingSlots)
      );

      const isChecklistKey = item.category !== 'applicationForm' && item.category !== 'other';
      const checklistKey: DocumentChecklistKey | 'OTHER' = isChecklistKey
        ? (item.category as DocumentChecklistKey)
        : 'OTHER';

      if (isChecklistKey) {
        checklist[item.category as DocumentChecklistKey] = true;
      }

      const metaLabel = FOLDER_DOC_CATEGORY_OPTIONS.find((o) => o.value === item.category)?.label;
      const baseLabel =
        item.category === 'applicationForm'
          ? 'Application Form / Offer Letter (GIS/SR08/APP24)'
          : item.suggestedLabel.trim() || metaLabel || item.file.name;

      for (let p = 0; p < uploadedPages.length; p++) {
        const uploaded = uploadedPages[p];
        const att: StudentDocumentAttachment = {
          key: checklistKey,
          label:
            uploadedPages.length > 1
              ? `${baseLabel} (Page ${p + 1}/${uploadedPages.length})`
              : baseLabel,
          fileName: uploaded.fileName,
          url: uploaded.url,
          mimeType: uploaded.mimeType,
          uploadedAt: new Date().toISOString(),
          uploadedBy: currentUser.email,
        };
        mergedAttachments.push(att);
        newAttachments.push(att);
      }
    }

    checklist.attachments = mergedAttachments;
    const sanitizedChecklist = sanitizeDocumentChecklist(checklist);
    const checkedCount = SECTION_I_CHECKLIST_ITEMS.filter((i) => sanitizedChecklist[i.key]).length;
    return { checklist: sanitizedChecklist, newAttachments, checkedCount };
  };

  const handleAttachToExisting = async () => {
    if (!matchedExisting) return;
    setErrorMsg('');

    if (queuedFiles.length === 0) {
      setErrorMsg('No scanned files queued to attach.');
      return;
    }

    const existingChecklist = createDefaultDocumentChecklist(matchedExisting.student.documentChecklist);
    if (existingChecklist.attachments.length + queuedFiles.length > 30) {
      setErrorMsg(
        `Attachment limit (30 files) would be exceeded (${existingChecklist.attachments.length} already archived + ${queuedFiles.length} new). Please remove extra files before attaching.`
      );
      return;
    }

    const canUploadDocs = canUploadSectionOneDocs(currentUser.role);
    if (!canUploadDocs) {
      setErrorMsg('Your current role does not have permission to attach Section I documents.');
      return;
    }

    const src = lastExtracted;
    const filledFields: string[] = [];

    if (matchedExisting.track === 'DIPLOMA') {
      const existing = matchedExisting.student;
      const isFullDipAdmin = canEditDiplomaCore(currentUser.role);
      const canFrontDip = currentUser.role === 'FRONT_OFFICE';

      if (!isFullDipAdmin && !canFrontDip) {
        setErrorMsg('Your role cannot update Diploma student records.');
        return;
      }

      const isQuitChecklistOnly = !isFullDipAdmin && existing.academicStatus === 'QUIT';

      setSaving(true);
      try {
        const { checklist, newAttachments, checkedCount } = await uploadQueuedFilesForDoc(
          existing.id,
          'DIPLOMA',
          existingChecklist
        );
        setUploadProgressText(`Updating Diploma profile for ${existing.fullName}...`);

        const changedFields: Record<string, unknown> = {
          documentChecklist: sanitizeDocumentChecklist(checklist),
        };

        // FRONT_OFFICE in EXISTING mode only sends { documentChecklist } to avoid rule conflicts on legacy records
        if (src && isFullDipAdmin && !isQuitChecklistOnly) {
          if (isEmptyOrPlaceholder(existing.dob) && src.dob) {
            changedFields.dob = src.dob;
            filledFields.push('Date of Birth');
          }
          if (!existing.gender && src.gender) {
            changedFields.gender = src.gender;
            filledFields.push('Gender');
          }
          if (isEmptyOrPlaceholder(existing.nationality) && src.nationality) {
            changedFields.nationality = src.nationality;
            filledFields.push('Nationality');
          }
          if (isEmptyOrPlaceholder(existing.race) && src.race) {
            changedFields.race = src.race;
            filledFields.push('Race');
          }
          if (isEmptyOrPlaceholder(existing.religion) && src.religion) {
            changedFields.religion = src.religion;
            filledFields.push('Religion');
          }
          if (isEmptyOrPlaceholder(existing.phone) && src.phone) {
            changedFields.phone = src.phone.slice(0, 40);
            filledFields.push('Phone');
          }
          if (isEmptyOrPlaceholder(existing.email) && src.email) {
            changedFields.email = src.email;
            filledFields.push('Email');
          }
          if (isEmptyOrPlaceholder(existing.homeAddress) && src.homeAddress) {
            changedFields.homeAddress = src.homeAddress;
            filledFields.push('Home Address');
          }

          const nextGuardian = { ...existing.guardian };
          let guardianChanged = false;
          if (isEmptyOrPlaceholder(existing.guardian.name) && src.guardianName) {
            nextGuardian.name = src.guardianName.toUpperCase();
            guardianChanged = true;
            filledFields.push('Guardian Name');
          }
          if (isEmptyOrPlaceholder(existing.guardian.nric) && src.guardianNric) {
            nextGuardian.nric = src.guardianNric;
            guardianChanged = true;
            filledFields.push('Guardian NRIC');
          }
          if (isEmptyOrPlaceholder(existing.guardian.phone) && src.guardianPhone) {
            nextGuardian.phone = src.guardianPhone.slice(0, 40);
            guardianChanged = true;
            filledFields.push('Guardian Phone');
          }
          if (isEmptyOrPlaceholder(existing.guardian.address) && (src.guardianAddress || src.homeAddress)) {
            nextGuardian.address = src.guardianAddress || src.homeAddress;
            guardianChanged = true;
            filledFields.push('Guardian Address');
          }
          if (guardianChanged) {
            changedFields.guardian = nextGuardian;
          }

          if (isFullDipAdmin && existing.spmCredits <= 3 && src.spmCredits > existing.spmCredits) {
            changedFields.spmCredits = src.spmCredits;
            filledFields.push(`SPM Credits (${src.spmCredits})`);
          }
        }

        await updateDiplomaStudentPartial(existing.id, changedFields);
        await logAuditAction({
          actorUid: currentUser.uid,
          actorEmail: currentUser.email,
          actorRole: currentUser.role,
          action: 'ATTACH_SCANNED_DOCS_TO_EXISTING',
          targetCollection: 'students_diploma',
          targetId: existing.id,
          summary: `Attached ${newAttachments.length} scanned doc(s) to existing Diploma student ${existing.studentId} (${existing.fullName})${
            filledFields.length > 0 ? `; auto-filled: ${filledFields.join(', ')}` : ''
          }.`,
        });

        setSavedBanner({
          mode: 'ATTACHED',
          track: 'DIPLOMA',
          docId: existing.id,
          studentId: existing.studentId,
          fullName: existing.fullName,
          isLoanFunding: existing.fundingMode === 'PTPTN',
          archivedCount: newAttachments.length,
          checkedCount,
          filledFields,
        });
        resetWorkspace();
        await onRefresh();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to attach files to existing Diploma profile.');
      } finally {
        setSaving(false);
        setUploadProgressText('');
      }
    } else {
      const existing = matchedExisting.student;
      const isFullSkmAdmin = canEditSkmCore(currentUser.role);
      const isFrontSkm = currentUser.role === 'FRONT_OFFICE';
      const isCoordSkm = currentUser.role === 'SKM_COORDINATOR';

      if (!isFullSkmAdmin && !isFrontSkm && !isCoordSkm) {
        setErrorMsg('Your role cannot update SKM trainee records.');
        return;
      }

      setSaving(true);
      try {
        const { checklist, newAttachments, checkedCount } = await uploadQueuedFilesForDoc(
          existing.id,
          'SKM',
          existingChecklist
        );
        setUploadProgressText(`Updating SKM profile for ${existing.fullName}...`);

        const changedFields: Record<string, unknown> = {
          documentChecklist: sanitizeDocumentChecklist(checklist),
        };

        // FRONT_OFFICE and SKM_COORDINATOR in EXISTING mode only send { documentChecklist } to avoid rule conflicts on legacy records
        const canEditContactFields = isFullSkmAdmin;

        if (src && canEditContactFields) {
          if (isEmptyOrPlaceholder(existing.dob) && src.dob) {
            changedFields.dob = src.dob;
            filledFields.push('Date of Birth');
          }
          if (!existing.gender && src.gender) {
            changedFields.gender = src.gender;
            filledFields.push('Gender');
          }
          if (isEmptyOrPlaceholder(existing.race) && src.race) {
            changedFields.race = src.race;
            filledFields.push('Race');
          }
          if (isEmptyOrPlaceholder(existing.phone) && src.phone) {
            changedFields.phone = src.phone.slice(0, 40);
            filledFields.push('Phone');
          }
          if (isEmptyOrPlaceholder(existing.email) && src.email) {
            changedFields.email = src.email;
            filledFields.push('Email');
          }
          if (isEmptyOrPlaceholder(existing.homeAddress) && src.homeAddress) {
            changedFields.homeAddress = src.homeAddress;
            filledFields.push('Home Address');
          }

          const nextGuardian = { ...existing.guardian };
          let guardianChanged = false;
          if (isEmptyOrPlaceholder(existing.guardian.name) && src.guardianName) {
            nextGuardian.name = src.guardianName.toUpperCase();
            guardianChanged = true;
            filledFields.push('Guardian Name');
          }
          if (isEmptyOrPlaceholder(existing.guardian.nric) && src.guardianNric) {
            nextGuardian.nric = src.guardianNric;
            guardianChanged = true;
            filledFields.push('Guardian NRIC');
          }
          if (isEmptyOrPlaceholder(existing.guardian.phone) && src.guardianPhone) {
            nextGuardian.phone = src.guardianPhone.slice(0, 40);
            guardianChanged = true;
            filledFields.push('Guardian Phone');
          }
          if (isEmptyOrPlaceholder(existing.guardian.address) && (src.guardianAddress || src.homeAddress)) {
            nextGuardian.address = src.guardianAddress || src.homeAddress;
            guardianChanged = true;
            filledFields.push('Guardian Address');
          }
          if (guardianChanged) {
            changedFields.guardian = nextGuardian;
          }

          if (isFullSkmAdmin && isEmptyOrPlaceholder(existing.academicQual) && src.academicQual) {
            changedFields.academicQual = src.academicQual;
            filledFields.push('Academic Qualification');
          }
        }

        await updateSkmTraineePartial(existing.id, changedFields);
        await logAuditAction({
          actorUid: currentUser.uid,
          actorEmail: currentUser.email,
          actorRole: currentUser.role,
          action: 'ATTACH_SCANNED_DOCS_TO_EXISTING',
          targetCollection: 'students_skm',
          targetId: existing.id,
          summary: `Attached ${newAttachments.length} scanned doc(s) to existing SKM trainee ${existing.studentId} (${existing.fullName})${
            filledFields.length > 0 ? `; auto-filled: ${filledFields.join(', ')}` : ''
          }.`,
        });

        setSavedBanner({
          mode: 'ATTACHED',
          track: 'SKM',
          docId: existing.id,
          studentId: existing.studentId,
          fullName: existing.fullName,
          isLoanFunding: existing.ptpkStatus === 'PTPK',
          archivedCount: newAttachments.length,
          checkedCount,
          filledFields,
        });
        resetWorkspace();
        await onRefresh();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to attach files to existing SKM profile.');
      } finally {
        setSaving(false);
        setUploadProgressText('');
      }
    }
  };

  const handleSaveAndArchive = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (queuedFiles.length === 0) {
      setErrorMsg('Please attach at least 1 scanned document to archive with this student record.');
      return;
    }

    const sid = studentId.trim();
    const sanitizedSid = sid.replace(/[^a-zA-Z0-9_-]/g, '');
    const cleanName = fullName.trim().toUpperCase();
    const cleanNric = nricOrPassport.trim();

    if (!sid || !sanitizedSid) {
      setErrorMsg('Please enter a valid alphanumeric Student ID.');
      return;
    }
    if (!cleanName || !cleanNric) {
      setErrorMsg('Full Name and NRIC / Passport are required.');
      return;
    }

    if (track === 'DIPLOMA') {
      if (!canRegisterDiploma) {
        setErrorMsg('Your current role does not have permission to register Diploma students.');
        return;
      }
      if (!intakeSession.trim() || !dipDateStart) {
        setErrorMsg('Intake / Session and Registration Date are required for Diploma intake.');
        return;
      }
      const docId = `dip_${sanitizedSid}`.slice(0, 128);
      if (diplomaStudents.some((s) => s.id === docId)) {
        setErrorMsg(`Student ID "${sid}" already exists in the Diploma registry.`);
        return;
      }

      setSaving(true);
      let parentCreated = false;
      try {
        setUploadProgressText('Verifying active staff permissions...');
        const authUser = auth.currentUser;
        if (!authUser) {
          setErrorMsg('Your sign-in session has expired. Please sign in again before creating a Diploma student.');
          return;
        }
        if (!authUser.emailVerified) {
          setErrorMsg(
            `Your Google account (${authUser.email || currentUser.email}) does not have a verified email address. Firestore requires a verified email to create student records.`
          );
          return;
        }
        const isBootstrapped = authUser.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL && authUser.emailVerified;
        if (!isBootstrapped) {
          const liveProfile = await fetchLiveUserProfile(currentUser.uid);
          if (!liveProfile) {
            setErrorMsg(
              `No staff profile found at users/${currentUser.uid}. Please ask a Master Admin to create and activate your account before creating Diploma students.`
            );
            return;
          }
          if (liveProfile.status !== 'ACTIVE') {
            setErrorMsg(
              `Your staff account (${liveProfile.email || currentUser.email}) is currently "${liveProfile.status}" in Firestore (users/${currentUser.uid}). Only ACTIVE staff can create Diploma students.`
            );
            return;
          }
          if (!DIPLOMA_CREATE_ROLES.includes(liveProfile.role)) {
            setErrorMsg(
              `Your live Firestore role (${liveProfile.role}) does not have permission to create Diploma students. Allowed roles: ${DIPLOMA_CREATE_ROLES.join(', ')}.`
            );
            return;
          }
        }

        setUploadProgressText('Checking if Student ID already exists in Firestore...');
        const existsInDb = await checkStudentDocExists('students_diploma', docId);
        if (existsInDb) {
          setErrorMsg(
            `Student ID ${sid} already exists in Firestore. Use 'Match Existing Student' mode to attach scanned documents to this student.`
          );
          return;
        }

        setUploadProgressText('Saving Diploma student record to Firestore...');

        const isUnassigned = !selectedDipProg;
        const resolvedDob = (dob.trim() || inferDobFromNric(cleanNric) || '').slice(0, 24);
        const safeSpmCredits = Number.isFinite(spmCredits)
          ? Math.max(0, Math.min(20, Math.round(spmCredits)))
          : 3;

        const safeDipGender: 'MALE' | 'FEMALE' = normalizeGender(gender);
        const safeDipOkuStatus: 'NO' | 'YES' = normalizeOkuStatus(okuStatus);
        const safeDipDateStart = String(dipDateStart || '').slice(0, 40);
        const safeDipExpectedEnd = String(computedDipEnd || dipDateStart || '').slice(0, 40);
        const safeApprovedLoan =
          dipFundingMode === 'PTPTN' && canManageDipLoan
            ? Math.max(0, Number(approvedLoanAmount) || 0)
            : 0;
        const safeDipIncentive = isUnassigned ? 0 : Math.max(0, Number(dipIncentiveAmt) || 0);
        const safeDipRegFee = isUnassigned ? 0 : Math.max(0, Number(dipRegFee) || 0);
        const safeDipUniformFee = isUnassigned ? 0 : Math.max(0, Number(selectedDipProg.uniformFee) || 0);
        const safeDipTuitionFee = isUnassigned ? 0 : Math.max(0, Number(selectedDipProg.promoTuition) || 0);

        const record: Omit<DiplomaStudent, 'createdAt' | 'updatedAt'> = {
          id: docId,
          studentId: sid.slice(0, 40),
          idSuffix: idSuffix.trim().slice(0, 16) || '/31',
          fullName: cleanName.slice(0, 160),
          nricOrPassport: cleanNric.slice(0, 40),
          gender: safeDipGender,
          dob: resolvedDob,
          nationality: (nationality.trim() || 'Malaysian').slice(0, 60),
          race: (race.trim() || 'Melayu').slice(0, 40),
          religion: (religion.trim() || 'Islam').slice(0, 40),
          okuStatus: safeDipOkuStatus,
          phone: phone.trim().slice(0, 40),
          email: email.trim().slice(0, 160),
          homeAddress: homeAddress.trim().slice(0, 400),
          spmCredits: safeSpmCredits,
          programmeCode: isUnassigned ? 'UNASSIGNED' : String(selectedDipProg.shortCode || '').slice(0, 60),
          programmeName: isUnassigned
            ? 'Unassigned (Pending Verification)'
            : String(selectedDipProg.name || '').slice(0, 250),
          mqaCode: isUnassigned ? 'PENDING' : String(selectedDipProg.mqaCode || '').slice(0, 80),
          programmeNeedsReview: isUnassigned ? true : Boolean(programmeNeedsReview),
          programmeReviewNote: (isUnassigned
            ? programmeReviewNote || 'Unassigned from AI folder scan'
            : programmeReviewNote
          ).slice(0, 300),
          intakeSession: intakeSession.trim().slice(0, 60),
          dateStart: safeDipDateStart,
          expectedEndDate: safeDipExpectedEnd,
          currentPart: 1,
          academicStatus: 'ACTIVE_GIS',
          eiptsSyncStatus: 'PENDING_QUARTERLY_UPDATE',
          feeScheduleVersion: String(dipScheduleVer || '').slice(0, 120),
          guardian: {
            name: guardianName.trim().toUpperCase(),
            nric: guardianNric.trim(),
            relationship: guardianRel.trim() || 'Parent',
            phone: guardianPhone.trim().slice(0, 40),
            homePhone: '',
            email: '',
            address: guardianAddress.trim() || homeAddress.trim(),
          },
          fundingMode: dipFundingMode,
          ptptnStatus: dipFundingMode === 'PTPTN' ? 'NEW' : 'INACTIVE',
          approvedLoanAmount: safeApprovedLoan,
          scholarshipName: String(dipIncentiveName || '').slice(0, 120),
          scholarshipAmount: safeDipIncentive,
          balances: {
            registrationFee: safeDipRegFee,
            registrationPaid: 0,
            uniformFee: safeDipUniformFee,
            uniformPaid: 0,
            tuitionFee: safeDipTuitionFee,
            tuitionPaid: 0,
            resitRedoArrears: 0,
            repeatArrears: 0,
            hostelArrears: 0,
          },
          appeals: {
            academicAppeal: false,
            academicAppealApproved: false,
            financeAppeal: false,
            financeAppealApproved: false,
            financeRemarks: '',
          },
          hostel: {
            status: hostelStatus,
            deposit: hostelStatus === 'IN_HOSTEL' ? 500 : 0,
            outstanding: 0,
            monthsOutstanding: 0,
          },
          subjects: [],
          documentChecklist: createDefaultDocumentChecklist(),
          createdBy: authUser.uid,
        };

        await upsertDiplomaStudent(record, true);
        parentCreated = true;

        const { checklist, newAttachments, checkedCount } = await uploadQueuedFilesForDoc(docId, 'DIPLOMA');
        setUploadProgressText('Attaching scanned documents to Diploma profile...');
        await updateDiplomaStudentPartial(docId, { documentChecklist: checklist });

        await logAuditAction({
          actorUid: currentUser.uid,
          actorEmail: currentUser.email,
          actorRole: currentUser.role,
          action: 'IMPORT_STUDENT_FROM_SCANS',
          targetCollection: 'students_diploma',
          targetId: docId,
          summary: `Imported Diploma student ${sid} (${cleanName}) from ${newAttachments.length} scanned folder files (${checkedCount} Section I items checked).`,
        });

        setSavedBanner({
          mode: 'NEW',
          track: 'DIPLOMA',
          docId,
          studentId: sid,
          fullName: cleanName,
          isLoanFunding: dipFundingMode === 'PTPTN',
          archivedCount: newAttachments.length,
          checkedCount,
          filledFields: [],
        });
        resetWorkspace();
        await onRefresh();
      } catch (err) {
        const detail = await formatStudentCreateError(
          err,
          'Failed to archive folder and save Diploma student.',
          currentUser
        );
        setErrorMsg(
          parentCreated
            ? `Diploma student ${sid} was created, but attaching scanned files failed: ${detail}`
            : `Could not create Diploma student ${sid}: ${detail}`
        );
        if (parentCreated) {
          await onRefresh();
        }
      } finally {
        setSaving(false);
        setUploadProgressText('');
      }
    } else {
      if (!canRegisterSkm) {
        setErrorMsg('Your current role does not have permission to register SKM trainees.');
        return;
      }
      if (!batchNumber.trim() || !skmDateStart) {
        setErrorMsg('Batch / Intake and Registration Date are required for SKM intake.');
        return;
      }
      const docId = `skm_${sanitizedSid}`.slice(0, 128);
      if (skmTrainees.some((t) => t.id === docId)) {
        setErrorMsg(`Student ID "${sid}" already exists in the SKM registry.`);
        return;
      }
      if (selectedSkmProg && selectedSkmProg.requireNonOku && okuStatus === 'YES') {
        setErrorMsg(
          `Entry Validation Failed: ${selectedSkmProg.code} (${selectedSkmProg.name}) requires Non-OKU eligibility.`
        );
        return;
      }
      if (okuStatus === 'YES' && !okuDetails.trim()) {
        setErrorMsg('Please provide OKU condition disclosure details.');
        return;
      }

      setSaving(true);
      let parentCreated = false;
      try {
        setUploadProgressText('Verifying active staff permissions...');
        const authUser = auth.currentUser;
        if (!authUser) {
          setErrorMsg('Your sign-in session has expired. Please sign in again before creating an SKM trainee.');
          return;
        }
        if (!authUser.emailVerified) {
          setErrorMsg(
            `Your Google account (${authUser.email || currentUser.email}) does not have a verified email address. Firestore requires a verified email to create trainee records.`
          );
          return;
        }
        const isBootstrapped = authUser.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL && authUser.emailVerified;
        if (!isBootstrapped) {
          const liveProfile = await fetchLiveUserProfile(currentUser.uid);
          if (!liveProfile) {
            setErrorMsg(
              `No staff profile found at users/${currentUser.uid}. Please ask a Master Admin to create and activate your account before creating SKM trainees.`
            );
            return;
          }
          if (liveProfile.status !== 'ACTIVE') {
            setErrorMsg(
              `Your staff account (${liveProfile.email || currentUser.email}) is currently "${liveProfile.status}" in Firestore (users/${currentUser.uid}). Only ACTIVE staff can create SKM trainees.`
            );
            return;
          }
          if (!SKM_CREATE_ROLES.includes(liveProfile.role)) {
            setErrorMsg(
              `Your live Firestore role (${liveProfile.role}) does not have permission to create SKM trainees. Allowed roles: ${SKM_CREATE_ROLES.join(', ')}.`
            );
            return;
          }
        }

        setUploadProgressText('Checking if Student ID already exists in Firestore...');
        const existsInDb = await checkStudentDocExists('students_skm', docId);
        if (existsInDb) {
          setErrorMsg(
            `Student ID ${sid} already exists in Firestore. Use 'Match Existing Student' mode to attach scanned documents to this student.`
          );
          return;
        }

        setUploadProgressText('Saving SKM trainee record to Firestore...');

        const isUnassigned = !selectedSkmProg;
        const resolvedDob = (dob.trim() || inferDobFromNric(cleanNric) || '').slice(0, 40);
        const cleanMyspike = myspikeId.trim().slice(0, 60);
        const parsedYear = Number(skmDateStart.slice(0, 4));
        const derivedIntakeYear =
          Number.isFinite(parsedYear) && parsedYear >= 1990 && parsedYear <= 2050
            ? Math.round(parsedYear)
            : new Date().getFullYear();

        const safeSkmGender: 'MALE' | 'FEMALE' = normalizeGender(gender);
        const safeSkmOkuStatus: 'NO' | 'YES' = normalizeOkuStatus(okuStatus);
        const safeSkmPtpkStatus: 'PTPK' | 'CASH' = ptpkStatus === 'PTPK' ? 'PTPK' : 'CASH';
        const safeSkmDateStart = String(skmDateStart || '').slice(0, 40);
        const safeSkmLiStart = String(computedLiStart || skmDateStart || '').slice(0, 40);
        const safeSkmProjectedEnd = String(computedSkmEnd || skmDateStart || '').slice(0, 40);
        const safeClassroomMonths = Math.min(
          60,
          Math.max(0, Math.round(Number(isUnassigned ? 0 : selectedSkmProg.classroomMonths) || 0))
        );
        const safeLiMonths = Math.min(
          36,
          Math.max(0, Math.round(Number(isUnassigned ? 0 : selectedSkmProg.liMonths) || 0))
        );
        const safeSkmRegFee = Math.max(0, Number(isUnassigned ? 0 : skmRegFee) || 0);
        const safeSkmUniformFee = Math.max(0, Number(isUnassigned ? 0 : selectedSkmProg.uniformFee) || 0);
        const safeSkmTuitionFee = Math.max(0, Number(isUnassigned ? 0 : selectedSkmProg.tuitionFee) || 0);
        const safeApprovedPtpkAmount = Math.max(
          0,
          Number(safeSkmPtpkStatus === 'PTPK' && selectedSkmProg ? selectedSkmProg.tuitionFee : 0) || 0
        );

        const record: Omit<SkmTrainee, 'createdAt' | 'updatedAt'> = {
          id: docId,
          studentId: sid.slice(0, 60),
          myspikeId: cleanMyspike,
          myspikeStatus: cleanMyspike ? 'REGISTERED' : 'UNREGISTERED',
          fullName: cleanName.slice(0, 200),
          nricOrPassport: cleanNric.slice(0, 40),
          gender: safeSkmGender,
          dob: resolvedDob,
          race: (race.trim() || 'Melayu').slice(0, 60),
          academicQual: (academicQual.trim() || 'SPM').slice(0, 200),
          okuStatus: safeSkmOkuStatus,
          okuDetails: safeSkmOkuStatus === 'YES' ? okuDetails.trim().slice(0, 300) : '',
          phone: phone.trim().slice(0, 60),
          email: email.trim().slice(0, 160),
          homeAddress: homeAddress.trim().slice(0, 500),
          programmeCode: isUnassigned ? 'UNASSIGNED' : String(selectedSkmProg.code || '').slice(0, 60),
          programmeName: isUnassigned
            ? 'Unassigned (Pending Verification)'
            : String(selectedSkmProg.name || '').slice(0, 250),
          nossCode: isUnassigned ? 'PENDING' : String(selectedSkmProg.nossCode || '').slice(0, 120),
          tahap: isUnassigned ? 'Tahap 2' : String(selectedSkmProg.tahap || '').slice(0, 40),
          programmeNeedsReview: isUnassigned ? true : Boolean(programmeNeedsReview),
          programmeReviewNote: (isUnassigned
            ? programmeReviewNote || 'Unassigned from AI folder scan'
            : programmeReviewNote
          ).slice(0, 300),
          intakeYear: derivedIntakeYear,
          batchNumber: batchNumber.trim().slice(0, 60),
          assignedPpUid: String(assignedPpUid || '').trim().slice(0, 128),
          assignedPpName: String(assignedPpName || '').trim().slice(0, 160),
          classroomMonths: safeClassroomMonths,
          liMonths: safeLiMonths,
          dateStart: safeSkmDateStart,
          industrialTrainingStart: safeSkmLiStart,
          projectedDateEnd: safeSkmProjectedEnd,
          deferredFinalExamDate: '',
          hostCompany: { name: '', address: '', supervisor: '', phone: '' },
          ptpkStatus: safeSkmPtpkStatus,
          approvedPtpkAmount: safeApprovedPtpkAmount,
          trainingStatus: 'ACTIVE_GIS',
          feeScheduleVersion: String(skmScheduleVer || '').slice(0, 120),
          guardian: {
            name: guardianName.trim().toUpperCase(),
            nric: guardianNric.trim(),
            relationship: guardianRel.trim() || 'Parent',
            phone: guardianPhone.trim().slice(0, 40),
            homePhone: '',
            email: '',
            address: guardianAddress.trim() || homeAddress.trim(),
          },
          balances: {
            registrationFee: safeSkmRegFee,
            registrationPaid: 0,
            uniformFee: safeSkmUniformFee,
            uniformPaid: 0,
            tuitionFee: safeSkmTuitionFee,
            tuitionPaid: 0,
            resitRedoArrears: 0,
            repeatArrears: 0,
            hostelArrears: 0,
          },
          appeals: {
            academicAppeal: false,
            academicAppealApproved: false,
            financeAppeal: false,
            financeAppealApproved: false,
            financeRemarks: '',
          },
          hostel: {
            status: hostelStatus,
            deposit: hostelStatus === 'IN_HOSTEL' ? 500 : 0,
            outstanding: 0,
            monthsOutstanding: 0,
          },
          competencies: [],
          documentChecklist: createDefaultDocumentChecklist(),
          createdBy: authUser.uid,
        };

        await upsertSkmTrainee(record, true);
        parentCreated = true;

        const { checklist, newAttachments, checkedCount } = await uploadQueuedFilesForDoc(docId, 'SKM');
        setUploadProgressText('Attaching scanned documents to SKM profile...');
        await updateSkmTraineePartial(docId, { documentChecklist: checklist });

        await logAuditAction({
          actorUid: currentUser.uid,
          actorEmail: currentUser.email,
          actorRole: currentUser.role,
          action: 'IMPORT_STUDENT_FROM_SCANS',
          targetCollection: 'students_skm',
          targetId: docId,
          summary: `Imported SKM trainee ${sid} (${cleanName}) from ${newAttachments.length} scanned folder files (${checkedCount} Section I items checked).`,
        });

        setSavedBanner({
          mode: 'NEW',
          track: 'SKM',
          docId,
          studentId: sid,
          fullName: cleanName,
          isLoanFunding: ptpkStatus === 'PTPK',
          archivedCount: newAttachments.length,
          checkedCount,
          filledFields: [],
        });
        resetWorkspace();
        await onRefresh();
      } catch (err) {
        const detail = await formatStudentCreateError(
          err,
          'Failed to archive folder and save SKM trainee.',
          currentUser
        );
        setErrorMsg(
          parentCreated
            ? `SKM trainee ${sid} was created, but attaching scanned files failed: ${detail}`
            : `Could not create SKM trainee ${sid}: ${detail}`
        );
        if (parentCreated) {
          await onRefresh();
        }
      } finally {
        setSaving(false);
        setUploadProgressText('');
      }
    }
  };

  const checkedCategoryCount = new Set(
    queuedFiles
      .filter((f) => f.category !== 'applicationForm' && f.category !== 'other')
      .map((f) => f.category)
  ).size;

  const totalOriginalBytes = queuedFiles.reduce((sum, f) => sum + f.originalSize, 0);
  const totalCompressedBytes = queuedFiles.reduce((sum, f) => sum + f.compressedSize, 0);
  const hasCompressionSavings = totalCompressedBytes < totalOriginalBytes;

  const activeMatch = matchedExisting && !matchDismissed ? matchedExisting : null;
  const matchedExistingChecklist = activeMatch
    ? createDefaultDocumentChecklist(activeMatch.student.documentChecklist)
    : null;
  const matchedExistingCheckedCount = matchedExistingChecklist
    ? SECTION_I_CHECKLIST_ITEMS.filter((i) => matchedExistingChecklist[i.key]).length
    : 0;

  return (
    <div className="space-y-5">
      {savedBanner && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1 text-xs text-emerald-950">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  {savedBanner.mode === 'ATTACHED' ? 'Attached & archived' : 'Digitized & archived'}{' '}
                  <strong>{savedBanner.archivedCount}</strong> file(s) onto{' '}
                  <strong>{savedBanner.fullName}</strong> (
                  <span className="font-mono">{savedBanner.studentId}</span>,{' '}
                  <strong>{savedBanner.track}</strong>) —{' '}
                  <strong>{savedBanner.checkedCount}/13</strong> Section I items checked.
                </span>
              </div>
              {savedBanner.filledFields.length > 0 && (
                <div className="pl-6 text-[11px] text-emerald-900">
                  <strong>Auto-filled blank fields:</strong> {savedBanner.filledFields.join(', ')}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setSavedBanner(null)}
              className="text-[11px] text-emerald-800 hover:underline cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onOpenStudentProfile && (
              <button
                type="button"
                onClick={() => onOpenStudentProfile(savedBanner.track, savedBanner.docId)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 rounded hover:bg-emerald-800 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" /> Open Updated Student Record
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                onOpenDocument(
                  savedBanner.track,
                  savedBanner.docId,
                  savedBanner.track === 'DIPLOMA' ? 'OFFER_LETTER_DIPLOMA' : 'OFFER_LETTER_SKM'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" /> Open Offer Letter
            </button>
            <button
              type="button"
              onClick={() =>
                onOpenDocument(savedBanner.track, savedBanner.docId, 'AKUAN_BERKANUN_CASH')
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" /> Akuan Berkanun
            </button>
            <button
              type="button"
              onClick={() =>
                onOpenDocument(
                  savedBanner.track,
                  savedBanner.docId,
                  savedBanner.isLoanFunding ? 'AKU_JANJI_LOAN' : 'AKU_JANJI_CASH'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />{' '}
              {savedBanner.isLoanFunding ? 'Aku Janji (Loan)' : 'Aku Janji (Cash)'}
            </button>
            <button
              type="button"
              onClick={() =>
                onOpenDocument(savedBanner.track, savedBanner.docId, 'NOTF_FEE_NOTICE')
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" /> Open NOTF Fee Notice
            </button>
          </div>
        </div>
      )}

      {/* Dropzone & AI Trigger */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div className="flex items-start gap-2.5">
            <div className="w-8 h-8 rounded bg-slate-900 text-white flex items-center justify-center shrink-0">
              <FolderUp className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Scan Student Physical Folder (AI Import &amp; Online Archive)
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Drop up to 15 scanned PDF/JPG/PNG/WEBP files for a student (up to 50 MB raw — phone photos auto-compress and large PDFs auto-rasterize for AI). Automatically matches existing students or registers new ones.
              </p>
            </div>
          </div>

          {queuedFiles.length > 0 && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={compressing || analyzing || saving}
                onClick={() => runFolderAnalysis(queuedFiles)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>
                  {analyzing
                    ? 'Analyzing Folder...'
                    : analyzedOnce
                      ? 'Re-Analyze with AI'
                      : 'Analyze Folder with AI'}
                </span>
              </button>
              <button
                type="button"
                disabled={compressing || analyzing || saving}
                onClick={resetWorkspace}
                className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
              >
                Clear
              </button>
            </div>
          )}
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          className={`border-2 border-dashed rounded-lg p-6 text-center transition-colors ${
            dragOver ? 'border-slate-900 bg-slate-100' : 'border-slate-300 bg-slate-50/70 hover:bg-slate-50'
          }`}
        >
          <Upload className="w-6 h-6 text-slate-500 mx-auto mb-2" />
          <div className="text-xs font-medium text-slate-900">
            {compressing
              ? 'Compressing & optimizing scanned documents...'
              : analyzing
                ? uploadProgressText || `Reading & classifying ${queuedFiles.length} file(s) with Gemini AI...`
                : 'Drag & drop 1–15 scanned student folder documents here, or click to browse'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Supports PDF, JPG, PNG, and WEBP up to 50 MB per file (large PDFs auto-rasterize &amp; split for AI and archiving)
          </div>
          <label className="mt-3 inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded hover:bg-slate-100 cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>{queuedFiles.length > 0 ? 'Add More Scans' : 'Select Folder Files'}</span>
            <input
              type="file"
              multiple
              accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
              disabled={compressing || analyzing || saving}
              onChange={handleFileInputChange}
              className="hidden"
            />
          </label>
        </div>

        {aiSummaryMsg && (
          <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded flex items-center gap-2 text-xs text-emerald-900">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{aiSummaryMsg}</span>
          </div>
        )}

        {missingNotice && (
          <div className="p-2.5 bg-amber-50 border border-amber-200 rounded flex items-center gap-2 text-xs text-amber-950">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              <strong>AI Observation:</strong> {missingNotice}
            </span>
          </div>
        )}

        {errorMsg && (
          <div className="p-3 bg-rose-50 border border-rose-200 rounded flex items-center gap-2 text-xs text-rose-900">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Live File Classification Table */}
        {queuedFiles.length > 0 && (
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                <FileCheck2 className="w-4 h-4 text-slate-700" />
                <span>Folder Documents ({queuedFiles.length}/15 files attached)</span>
                {hasCompressionSavings && (
                  <span className="font-mono text-[11px] font-medium text-emerald-700">
                    ({formatBytesReadable(totalOriginalBytes)} &rarr; {formatBytesReadable(totalCompressedBytes)})
                  </span>
                )}
              </div>
              <span className="text-[11px] font-mono text-emerald-800">
                {checkedCategoryCount} Section I checklist box(es) will auto-tick
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-white border-b border-slate-200 text-left text-slate-600">
                    <th className="py-2 px-3">File Name &amp; Compressed Size</th>
                    <th className="py-2 px-3 w-72">Section I Category (Override if Needed)</th>
                    <th className="py-2 px-3">Vault Label</th>
                    <th className="py-2 px-3 w-14 text-right">Remove</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {queuedFiles.map((item, idx) => (
                    <tr key={item.localId}>
                      <td className="py-2 px-3">
                        <div className="font-mono font-medium text-slate-900 truncate max-w-xs">
                          {item.file.name}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {item.wasCompressed ? (
                            <span className="text-emerald-700 font-medium">
                              {formatBytesReadable(item.originalSize)} &rarr; {formatBytesReadable(item.compressedSize)}
                            </span>
                          ) : (
                            <span>{formatBytesReadable(item.compressedSize)}</span>
                          )}{' '}
                          <span className="text-slate-400">· {item.mimeType}</span>
                        </div>
                      </td>
                      <td className="py-2 px-3">
                        <select
                          value={item.category}
                          disabled={analyzing || saving}
                          onChange={(e) => {
                            const nextCat = e.target.value as FolderDocCategory;
                            setQueuedFiles((prev) =>
                              prev.map((q, i) => (i === idx ? { ...q, category: nextCat } : q))
                            );
                          }}
                          className="w-full px-2 py-1 border border-slate-300 rounded bg-white text-xs"
                        >
                          {FOLDER_DOC_CATEGORY_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2 px-3">
                        <input
                          value={item.suggestedLabel}
                          disabled={analyzing || saving}
                          onChange={(e) => {
                            const nextLabel = e.target.value;
                            setQueuedFiles((prev) =>
                              prev.map((q, i) => (i === idx ? { ...q, suggestedLabel: nextLabel } : q))
                            );
                          }}
                          className="w-full px-2 py-1 border border-slate-300 rounded text-xs"
                        />
                      </td>
                      <td className="py-2 px-3 text-right">
                        <button
                          type="button"
                          disabled={analyzing || saving}
                          onClick={() =>
                            setQueuedFiles((prev) => prev.filter((q) => q.localId !== item.localId))
                          }
                          className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                          title="Remove file"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Existing Student Auto-Match Confirmation Panel */}
      {queuedFiles.length > 0 && activeMatch && matchedExistingChecklist && (
        <div className="bg-blue-50/70 border-2 border-blue-300 rounded-lg p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-blue-200 pb-3">
            <div className="flex items-start gap-2.5">
              <div className="w-8 h-8 rounded bg-blue-700 text-white flex items-center justify-center shrink-0">
                <UserCheck className="w-4 h-4" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold text-blue-950">
                    Existing Student Profile Found
                  </h3>
                  <span className="px-2 py-0.5 text-[11px] font-mono font-medium bg-blue-100 text-blue-900 border border-blue-300 rounded">
                    {activeMatch.confidenceLabel}
                  </span>
                </div>
                <p className="text-xs text-blue-900 mt-0.5">
                  Matched via <strong>{activeMatch.matchReason}</strong>. Attach these {queuedFiles.length} scanned document(s) directly to the student&rsquo;s existing digital vault and fill any blank profile fields without duplicating their record.
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs bg-white border border-blue-200 rounded-md p-3.5">
            <div>
              <div className="text-slate-500">Full Name</div>
              <div className="font-semibold text-slate-900">{activeMatch.student.fullName}</div>
            </div>
            <div>
              <div className="text-slate-500">Student ID &amp; Track</div>
              <div className="font-mono font-semibold text-slate-900">
                {activeMatch.student.studentId} · {activeMatch.track}
              </div>
            </div>
            <div>
              <div className="text-slate-500">NRIC / Passport</div>
              <div className="font-mono text-slate-900">{activeMatch.student.nricOrPassport}</div>
            </div>
            <div>
              <div className="text-slate-500">Programme</div>
              <div className="text-slate-900">
                <span className="font-mono font-medium">{activeMatch.student.programmeCode}</span> —{' '}
                {activeMatch.student.programmeName}
              </div>
            </div>
            <div>
              <div className="text-slate-500">
                {activeMatch.track === 'DIPLOMA' ? 'Intake Session' : 'Cohort Batch'}
              </div>
              <div className="font-mono text-slate-900">
                {activeMatch.track === 'DIPLOMA'
                  ? activeMatch.student.intakeSession
                  : activeMatch.student.batchNumber || 'Unassigned'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Existing Section I Vault</div>
              <div className="font-mono font-medium text-emerald-800">
                {matchedExistingChecklist.attachments.length} file(s) archived · {matchedExistingCheckedCount}/13 items checked
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-mono text-blue-950">
              {uploadProgressText ||
                'Existing populated fields are preserved; only blank or placeholder fields will be filled.'}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={saving || analyzing}
                onClick={() => setMatchDismissed(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Ignore Match &amp; Register as New Student</span>
              </button>
              <button
                type="button"
                disabled={saving || analyzing}
                onClick={handleAttachToExisting}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>
                  {saving
                    ? 'Attaching Files...'
                    : 'Confirm & Attach Files to Existing Profile'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Review & Save New Student Form (shown when no active existing-student match) */}
      {queuedFiles.length > 0 && !activeMatch && (
        <form onSubmit={handleSaveAndArchive} className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Review Extracted Student Details &amp; Register New Student
              </h2>
              <p className="text-xs text-slate-500">
                Verify extracted identity, programme, and guardian details before archiving files into the student&rsquo;s digital vault.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {canRegisterDiploma && (
                <button
                  type="button"
                  onClick={() => handleTrackSwitch('DIPLOMA')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded border cursor-pointer ${
                    track === 'DIPLOMA'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <GraduationCap className="w-3.5 h-3.5" /> DIPLOMA (MQA)
                </button>
              )}
              {canRegisterSkm && (
                <button
                  type="button"
                  onClick={() => handleTrackSwitch('SKM')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded border cursor-pointer ${
                    track === 'SKM'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" /> SKM (JPK)
                </button>
              )}
            </div>
          </div>

          {matchedExisting && matchDismissed && (
            <div className="p-2.5 bg-slate-50 border border-slate-200 rounded flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
              <span>
                Existing match for <strong>{matchedExisting.student.fullName}</strong> ({matchedExisting.student.studentId}) was ignored. Creating a new student record.
              </span>
              <button
                type="button"
                onClick={() => setMatchDismissed(false)}
                className="text-blue-700 font-medium hover:underline cursor-pointer"
              >
                Restore Existing Match
              </button>
            </div>
          )}

          {programmeNeedsReview && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  <strong>Programme Verification Suggested:</strong>{' '}
                  {programmeReviewNote || 'Programme was fuzzy-matched or unassigned from scanned files.'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setProgrammeNeedsReview(false);
                  setProgrammeReviewNote('');
                }}
                className="px-2.5 py-1 text-[11px] font-medium bg-white border border-amber-300 rounded hover:bg-amber-100 cursor-pointer"
              >
                Confirm Selected Programme
              </button>
            </div>
          )}

          {/* Core Identity & Track Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Student ID *</label>
              <div className="flex gap-1">
                <input
                  required
                  value={studentId}
                  onChange={(e) => setStudentId(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                />
                <button
                  type="button"
                  title="Generate Suggested ID"
                  onClick={() =>
                    setStudentId(
                      generateFolderStudentId(
                        track,
                        track === 'DIPLOMA' ? dipProgCode : skmProgCode
                      )
                    )
                  }
                  className="px-2 border border-slate-300 rounded hover:bg-slate-50 text-slate-600 cursor-pointer shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                NRIC / Passport *{' '}
                {applicantAge > 0 && (
                  <span className="text-slate-500 font-normal">(Age: {applicantAge})</span>
                )}
              </label>
              <input
                required
                value={nricOrPassport}
                onChange={(e) => handleNricChange(e.target.value)}
                placeholder="e.g. 080314-05-0412"
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block font-medium text-slate-700 mb-1">
                Full Name (As Per NRIC / Passport) *
              </label>
              <input
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value.toUpperCase())}
                placeholder="FULL NAME IN BLOCK LETTERS"
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
              />
            </div>

            {track === 'DIPLOMA' ? (
              <>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">
                    Diploma Programme (D1–D7)
                  </label>
                  <select
                    value={dipProgCode}
                    onChange={(e) => {
                      setDipProgCode(e.target.value);
                      if (e.target.value !== 'UNASSIGNED') {
                        setProgrammeNeedsReview(false);
                        setProgrammeReviewNote('');
                      }
                    }}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                  >
                    <option value="UNASSIGNED">UNASSIGNED — Pending Programme Verification</option>
                    {folderDipOptions.map((p) => (
                      <option key={p.shortCode} value={p.shortCode}>
                        {p.code} ({p.shortCode}) — {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Intake / Session *</label>
                  <input
                    required
                    list="folder-intake-sessions"
                    value={intakeSession}
                    onChange={(e) => setIntakeSession(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                  />
                  <datalist id="folder-intake-sessions">
                    <option value="APRIL 2026" />
                    <option value="AUGUST 2026" />
                    <option value="DECEMBER 2026" />
                    {intakeSuggestions.map((code) => (
                      <option key={code} value={code} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Registration Date *</label>
                  <input
                    required
                    type="date"
                    value={dipDateStart}
                    onChange={(e) => setDipDateStart(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Funding Mode</label>
                  <select
                    value={dipFundingMode}
                    onChange={(e) => setDipFundingMode(e.target.value as DiplomaStudent['fundingMode'])}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                  >
                    <option value="PTPTN">PTPTN Loan</option>
                    <option value="CASH_FULL">Cash (Full Payment)</option>
                    <option value="CASH_INSTALLMENT">Cash (Installment)</option>
                    <option value="SPONSORED">Sponsored</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Batch Suffix</label>
                  <input
                    value={idSuffix}
                    onChange={(e) => setIdSuffix(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">SPM Credits</label>
                  <input
                    type="number"
                    min={0}
                    max={15}
                    value={spmCredits}
                    onChange={(e) => setSpmCredits(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                  />
                </div>

                {dipFundingMode === 'PTPTN' && canManageDipLoan && (
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Approved PTPTN (RM)</label>
                    <input
                      type="number"
                      min={0}
                      value={approvedLoanAmount}
                      onChange={(e) => setApprovedLoanAmount(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                    />
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">SKM Programme (S1–S10)</label>
                  <select
                    value={skmProgCode}
                    onChange={(e) => {
                      setSkmProgCode(e.target.value);
                      if (e.target.value !== 'UNASSIGNED') {
                        setProgrammeNeedsReview(false);
                        setProgrammeReviewNote('');
                      }
                    }}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                  >
                    <option value="UNASSIGNED">UNASSIGNED — Pending Programme Verification</option>
                    {folderSkmOptions.map((p) => (
                      <option key={p.code} value={p.code}>
                        {p.code} — {p.name} ({p.classroomMonths}+{p.liMonths} mos)
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block font-medium text-slate-700">Intake / Batch *</label>
                    {skmBatches.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setCustomSkmBatch((prev) => !prev)}
                        className="text-[11px] text-blue-700 hover:underline cursor-pointer"
                      >
                        {customSkmBatch ? 'Use Cohort List' : 'Custom Label'}
                      </button>
                    )}
                  </div>
                  {!customSkmBatch && skmBatches.length > 0 ? (
                    <select
                      required
                      value={batchNumber}
                      onChange={(e) => {
                        const val = e.target.value;
                        setBatchNumber(val);
                        const chosen = skmBatches.find((b) => b.batchLabel === val);
                        if (chosen) {
                          setAssignedPpUid(chosen.leadPpUid || '');
                          setAssignedPpName(chosen.leadPpName || '');
                          if (skmProgrammes.some((p) => p.code === chosen.programmeCode)) {
                            setSkmProgCode(chosen.programmeCode);
                          }
                        }
                      }}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                    >
                      <option value="">-- Select Batch --</option>
                      {batchNumber &&
                        !skmBatches.some(
                          (b) => b.batchLabel.trim().toLowerCase() === batchNumber.trim().toLowerCase()
                        ) && <option value={batchNumber}>{batchNumber} (Custom)</option>}
                      {skmBatches.map((b) => {
                        const enrolled = countBatchEnrolled(skmTrainees, b.batchLabel);
                        return (
                          <option key={b.id} value={b.batchLabel}>
                            {b.batchLabel} — {b.programmeCode} ({enrolled}/{b.quota})
                          </option>
                        );
                      })}
                    </select>
                  ) : (
                    <input
                      required
                      value={batchNumber}
                      onChange={(e) => setBatchNumber(e.target.value)}
                      placeholder="e.g. Batch 1"
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                    />
                  )}
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Assigned PP</label>
                  <select
                    value={assignedPpUid}
                    onChange={(e) => {
                      const uid = e.target.value;
                      const found = ppCandidates.find((u) => u.uid === uid);
                      setAssignedPpUid(uid);
                      setAssignedPpName(found?.displayName || '');
                    }}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                  >
                    <option value="">-- Unassigned --</option>
                    {ppCandidates.map((u) => (
                      <option key={u.uid} value={u.uid}>
                        {u.displayName} ({u.role === 'PP' ? 'PP' : 'SKM Coord'})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Registration Date *</label>
                  <input
                    required
                    type="date"
                    value={skmDateStart}
                    onChange={(e) => setSkmDateStart(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Funding Mode</label>
                  <select
                    value={ptpkStatus}
                    onChange={(e) => setPtpkStatus(e.target.value as 'PTPK' | 'CASH')}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                  >
                    <option value="PTPK">PTPK Loan</option>
                    <option value="CASH">Cash / Self-Finance</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Academic Qualification</label>
                  <input
                    value={academicQual}
                    onChange={(e) => setAcademicQual(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">MySPIKE ID</label>
                  <input
                    value={myspikeId}
                    onChange={(e) => setMyspikeId(e.target.value)}
                    placeholder="Optional"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">OKU Status</label>
                  <select
                    value={okuStatus}
                    onChange={(e) => setOkuStatus(e.target.value as 'NO' | 'YES')}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                  >
                    <option value="NO">NO (Non-OKU)</option>
                    <option value="YES">YES (Disclose Condition)</option>
                  </select>
                </div>

                {okuStatus === 'YES' && (
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-700 mb-1">OKU Condition Details *</label>
                    <input
                      required
                      value={okuDetails}
                      onChange={(e) => setOkuDetails(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                    />
                  </div>
                )}
              </>
            )}

            {/* Shared Demographics, Contact & Guardian */}
            <div>
              <label className="block font-medium text-slate-700 mb-1">Gender</label>
              <select
                value={gender}
                onChange={(e) => setGender(e.target.value as 'MALE' | 'FEMALE')}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
              >
                <option value="MALE">MALE</option>
                <option value="FEMALE">FEMALE</option>
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Date of Birth</label>
              <input
                type="date"
                value={dob}
                onChange={(e) => setDob(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Student Phone</label>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="01X-XXXXXXX"
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Student Email</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Nationality</label>
              <input
                value={nationality}
                onChange={(e) => setNationality(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Race</label>
                <input
                  value={race}
                  onChange={(e) => setRace(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Religion</label>
                <input
                  value={religion}
                  onChange={(e) => setReligion(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                />
              </div>
            </div>

            <div className="sm:col-span-2">
              <label className="block font-medium text-slate-700 mb-1">Home Address</label>
              <input
                value={homeAddress}
                onChange={(e) => setHomeAddress(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Hostel Status</label>
              <select
                value={hostelStatus}
                onChange={(e) => setHostelStatus(e.target.value as HostelInfo['status'])}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
              >
                <option value="OWN_ACCOMMODATION">Own Accommodation</option>
                <option value="IN_HOSTEL">GIS Hostel (RM 500 Deposit)</option>
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Guardian / Parent Name</label>
              <input
                value={guardianName}
                onChange={(e) => setGuardianName(e.target.value.toUpperCase())}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Guardian NRIC</label>
              <input
                value={guardianNric}
                onChange={(e) => setGuardianNric(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Guardian Relationship</label>
              <input
                value={guardianRel}
                onChange={(e) => setGuardianRel(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Guardian Phone</label>
              <input
                value={guardianPhone}
                onChange={(e) => setGuardianPhone(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block font-medium text-slate-700 mb-1">Guardian Address</label>
              <input
                value={guardianAddress}
                onChange={(e) => setGuardianAddress(e.target.value)}
                placeholder="Defaults to student home address if left blank"
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
              />
            </div>
          </div>

          {/* Fee & Schedule Preview */}
          {track === 'DIPLOMA' ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-slate-50 border border-slate-200 rounded p-3">
              <div>
                <div className="text-slate-500">Schedule ({dipScheduleVer})</div>
                <div className="font-mono font-semibold text-slate-900">
                  {selectedDipProg ? `Reg: ${formatRM(dipRegFee)} · ${selectedDipProg.mqaCode}` : 'Unassigned (RM 0)'}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Promo Tuition</div>
                <div className="font-mono font-semibold text-slate-900">
                  {selectedDipProg ? formatRM(selectedDipProg.promoTuition) : 'RM 0'}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Archived Files</div>
                <div className="font-mono font-semibold text-emerald-700">
                  {queuedFiles.length} file(s) · {checkedCategoryCount} checklist items
                </div>
              </div>
              <div>
                <div className="text-slate-500">Expected End</div>
                <div className="font-mono font-semibold text-slate-900">{computedDipEnd || '-'}</div>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-slate-50 border border-slate-200 rounded p-3">
              <div>
                <div className="text-slate-500">Schedule ({skmScheduleVer})</div>
                <div className="font-mono font-semibold text-slate-900">
                  {selectedSkmProg ? `Reg: ${formatRM(skmRegFee)} · ${selectedSkmProg.tahap}` : 'Unassigned (RM 0)'}
                </div>
              </div>
              <div>
                <div className="text-slate-500">SKM Tuition &amp; Uniform</div>
                <div className="font-mono font-semibold text-slate-900">
                  {selectedSkmProg
                    ? `${formatRM(selectedSkmProg.tuitionFee)} · ${formatRM(selectedSkmProg.uniformFee)}`
                    : 'RM 0'}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Archived Files</div>
                <div className="font-mono font-semibold text-emerald-700">
                  {queuedFiles.length} file(s) · {checkedCategoryCount} checklist items
                </div>
              </div>
              <div>
                <div className="text-slate-500">Projected End</div>
                <div className="font-mono font-semibold text-slate-900">{computedSkmEnd || '-'}</div>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded flex items-start gap-2 text-xs text-rose-900">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <span className="text-xs text-slate-600 font-mono">
              {uploadProgressText || `Ready to archive ${queuedFiles.length} file(s) into student_docs/`}
            </span>
            <button
              type="submit"
              disabled={saving || analyzing || compressing}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
            >
              <FolderUp className="w-4 h-4" />
              <span>{saving ? 'Archiving & Saving...' : 'Save Student & Archive Documents'}</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
