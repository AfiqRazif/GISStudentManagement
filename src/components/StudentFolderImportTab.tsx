import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileCheck2,
  FileText,
  FolderUp,
  GraduationCap,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import {
  createDefaultDocumentChecklist,
  SECTION_I_CHECKLIST_ITEMS,
} from '../data/seedDefaults';
import {
  addMonthsISO,
  computeAge,
  formatRM,
  inferDobFromNric,
  inferGenderFromNric,
} from '../lib/formatters';
import {
  FOLDER_DOC_CATEGORY_OPTIONS,
  FolderDocCategory,
  extractStudentFolderFromDocs,
  fileToExtractPayload,
  resolveSupportedDocMime,
} from '../services/documentExtractService';
import { matchDiplomaProgramme, matchSkmProgramme } from '../services/excelService';
import {
  logAuditAction,
  uploadStudentDocumentFile,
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
} from '../types/gis';
import { countBatchEnrolled } from './SkmBatchCohortsPanel';

interface FolderQueuedFile {
  localId: string;
  file: File;
  mimeType: string;
  category: FolderDocCategory;
  suggestedLabel: string;
}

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

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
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
}) => {
  const ppCandidates = staffUsers
    .filter((u) => u.status === 'ACTIVE' && (u.role === 'PP' || u.role === 'SKM_COORDINATOR'))
    .sort((a, b) => {
      if (a.role !== b.role) return a.role === 'PP' ? -1 : 1;
      return a.displayName.localeCompare(b.displayName);
    });

  const [queuedFiles, setQueuedFiles] = useState<FolderQueuedFile[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzedOnce, setAnalyzedOnce] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadProgressText, setUploadProgressText] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [aiSummaryMsg, setAiSummaryMsg] = useState('');
  const [missingNotice, setMissingNotice] = useState('');

  // Extracted & Editable Student Review State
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

  // Programme & Track Fields
  const [dipProgCode, setDipProgCode] = useState(dipProgrammes[0]?.shortCode || 'DBA');
  const [skmProgCode, setSkmProgCode] = useState(skmProgrammes[0]?.code || 'S1');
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
    track: 'DIPLOMA' | 'SKM';
    docId: string;
    studentId: string;
    fullName: string;
    isLoanFunding: boolean;
    archivedCount: number;
    checkedCount: number;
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

  const applyProgrammeMatching = (
    targetTrack: 'DIPLOMA' | 'SKM',
    hint: string
  ) => {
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

    const totalSize = filesToAnalyze.reduce((sum, item) => sum + item.file.size, 0);
    if (totalSize > 40 * 1024 * 1024) {
      setErrorMsg('Total folder size exceeds 40MB. Please remove or compress oversized scans.');
      return;
    }

    setAnalyzing(true);
    setErrorMsg('');
    setAiSummaryMsg('');
    setMissingNotice('');

    try {
      const payloads = await Promise.all(filesToAnalyze.map((q) => fileToExtractPayload(q.file)));
      const extracted = await extractStudentFolderFromDocs(payloads);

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
        if (extracted.gender) setGender(extracted.gender);
        else if (inferredGen) setGender(inferredGen);
      } else {
        if (extracted.dob) setDob(extracted.dob);
        if (extracted.gender) setGender(extracted.gender);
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
      setOkuStatus(extracted.okuStatus);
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
        `AI analyzed ${filesToAnalyze.length} document(s), classified ${checklistHits} Section I checklist item(s), and populated the review form.${
          trackPermissionNote ? ` ${trackPermissionNote}` : ''
        }`
      );
      if (extracted.missingFieldsSummary) {
        setMissingNotice(extracted.missingFieldsSummary);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to analyze student folder.');
    } finally {
      setAnalyzing(false);
    }
  };

  const addFilesToQueue = async (incoming: File[]) => {
    setErrorMsg('');
    if (incoming.length === 0) return;

    const merged: FolderQueuedFile[] = [...queuedFiles];
    for (const file of incoming) {
      if (merged.length >= 15) {
        setErrorMsg('Maximum of 15 files per student folder allowed.');
        break;
      }
      let mimeType = '';
      try {
        mimeType = resolveSupportedDocMime(file);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : `Unsupported file ${file.name}`);
        continue;
      }
      if (file.size > 10 * 1024 * 1024) {
        setErrorMsg(`File "${file.name}" exceeds the 10MB limit and was skipped.`);
        continue;
      }
      const dup = merged.some(
        (m) => m.file.name === file.name && m.file.size === file.size
      );
      if (dup) continue;
      merged.push({
        localId: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        file,
        mimeType,
        category: 'other',
        suggestedLabel: file.name.replace(/\.[^.]+$/, ''),
      });
    }

    const totalSize = merged.reduce((s, m) => s + m.file.size, 0);
    if (totalSize > 40 * 1024 * 1024) {
      setErrorMsg('Total folder payload exceeds 40MB. Please remove or compress large files.');
      return;
    }

    setQueuedFiles(merged);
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
      generateFolderStudentId(
        track,
        track === 'DIPLOMA' ? dipProgCode : skmProgCode
      )
    );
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
      try {
        // 1. Upload all scanned files into Firebase Storage student_docs/{docId}/
        const checklist = createDefaultDocumentChecklist();
        const uploadedAttachments: StudentDocumentAttachment[] = [];

        for (let i = 0; i < queuedFiles.length; i++) {
          const item = queuedFiles[i];
          setUploadProgressText(`Archiving file ${i + 1} of ${queuedFiles.length}: ${item.file.name}...`);
          const url = await uploadStudentDocumentFile(docId, item.file);

          const isChecklistKey = item.category !== 'applicationForm' && item.category !== 'other';
          const checklistKey: DocumentChecklistKey | 'OTHER' = isChecklistKey
            ? (item.category as DocumentChecklistKey)
            : 'OTHER';

          if (isChecklistKey) {
            checklist[item.category as DocumentChecklistKey] = true;
          }

          const metaLabel = FOLDER_DOC_CATEGORY_OPTIONS.find((o) => o.value === item.category)?.label;
          uploadedAttachments.push({
            key: checklistKey,
            label:
              item.category === 'applicationForm'
                ? 'Application Form / Offer Letter (GIS/SR08/APP24)'
                : item.suggestedLabel.trim() || metaLabel || item.file.name,
            fileName: item.file.name,
            url,
            mimeType: item.mimeType,
            uploadedAt: new Date().toISOString(),
            uploadedBy: currentUser.email,
          });
        }
        checklist.attachments = uploadedAttachments;
        setUploadProgressText('Saving Diploma student record to Firestore...');

        const isUnassigned = !selectedDipProg;
        const checkedCount = SECTION_I_CHECKLIST_ITEMS.filter((i) => checklist[i.key]).length;

        const record: Omit<DiplomaStudent, 'createdAt' | 'updatedAt'> = {
          id: docId,
          studentId: sid.slice(0, 40),
          idSuffix: idSuffix.trim().slice(0, 16) || '/31',
          fullName: cleanName.slice(0, 160),
          nricOrPassport: cleanNric.slice(0, 40),
          gender,
          dob,
          nationality: nationality.trim() || 'Malaysian',
          race: race.trim() || 'Melayu',
          religion: religion.trim() || 'Islam',
          okuStatus,
          phone: phone.trim().slice(0, 40),
          email: email.trim(),
          homeAddress: homeAddress.trim(),
          spmCredits: Number.isFinite(spmCredits) ? spmCredits : 3,
          programmeCode: isUnassigned ? 'UNASSIGNED' : selectedDipProg.shortCode,
          programmeName: isUnassigned ? 'Unassigned (Pending Verification)' : selectedDipProg.name,
          mqaCode: isUnassigned ? 'PENDING' : selectedDipProg.mqaCode,
          programmeNeedsReview: isUnassigned ? true : programmeNeedsReview,
          programmeReviewNote: isUnassigned
            ? programmeReviewNote || 'Unassigned from AI folder scan'
            : programmeReviewNote,
          intakeSession: intakeSession.trim(),
          dateStart: dipDateStart,
          expectedEndDate: computedDipEnd || dipDateStart,
          currentPart: 1,
          academicStatus: 'ACTIVE_GIS',
          eiptsSyncStatus: 'PENDING_QUARTERLY_UPDATE',
          feeScheduleVersion: dipScheduleVer,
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
          approvedLoanAmount: dipFundingMode === 'PTPTN' && canManageDipLoan ? approvedLoanAmount : 0,
          scholarshipName: dipIncentiveName,
          scholarshipAmount: isUnassigned ? 0 : dipIncentiveAmt,
          balances: {
            registrationFee: isUnassigned ? 0 : dipRegFee,
            registrationPaid: 0,
            uniformFee: isUnassigned ? 0 : selectedDipProg.uniformFee,
            uniformPaid: 0,
            tuitionFee: isUnassigned ? 0 : selectedDipProg.promoTuition,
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
          documentChecklist: checklist,
          createdBy: currentUser.uid,
        };

        await upsertDiplomaStudent(record, true);
        await logAuditAction({
          actorUid: currentUser.uid,
          actorEmail: currentUser.email,
          actorRole: currentUser.role,
          action: 'IMPORT_STUDENT_FROM_SCANS',
          targetCollection: 'students_diploma',
          targetId: docId,
          summary: `Imported Diploma student ${sid} (${cleanName}) from ${uploadedAttachments.length} scanned folder files (${checkedCount} Section I items checked).`,
        });

        setSavedBanner({
          track: 'DIPLOMA',
          docId,
          studentId: sid,
          fullName: cleanName,
          isLoanFunding: dipFundingMode === 'PTPTN',
          archivedCount: uploadedAttachments.length,
          checkedCount,
        });
        resetWorkspace();
        await onRefresh();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to archive folder and save Diploma student.');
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
      try {
        const checklist = createDefaultDocumentChecklist();
        const uploadedAttachments: StudentDocumentAttachment[] = [];

        for (let i = 0; i < queuedFiles.length; i++) {
          const item = queuedFiles[i];
          setUploadProgressText(`Archiving file ${i + 1} of ${queuedFiles.length}: ${item.file.name}...`);
          const url = await uploadStudentDocumentFile(docId, item.file);

          const isChecklistKey = item.category !== 'applicationForm' && item.category !== 'other';
          const checklistKey: DocumentChecklistKey | 'OTHER' = isChecklistKey
            ? (item.category as DocumentChecklistKey)
            : 'OTHER';

          if (isChecklistKey) {
            checklist[item.category as DocumentChecklistKey] = true;
          }

          const metaLabel = FOLDER_DOC_CATEGORY_OPTIONS.find((o) => o.value === item.category)?.label;
          uploadedAttachments.push({
            key: checklistKey,
            label:
              item.category === 'applicationForm'
                ? 'Application Form / Offer Letter (GIS/SR08/APP24)'
                : item.suggestedLabel.trim() || metaLabel || item.file.name,
            fileName: item.file.name,
            url,
            mimeType: item.mimeType,
            uploadedAt: new Date().toISOString(),
            uploadedBy: currentUser.email,
          });
        }
        checklist.attachments = uploadedAttachments;
        setUploadProgressText('Saving SKM trainee record to Firestore...');

        const isUnassigned = !selectedSkmProg;
        const checkedCount = SECTION_I_CHECKLIST_ITEMS.filter((i) => checklist[i.key]).length;
        const cleanMyspike = myspikeId.trim();
        const parsedYear = Number(skmDateStart.slice(0, 4));
        const derivedIntakeYear =
          Number.isFinite(parsedYear) && parsedYear >= 2020 && parsedYear <= 2040
            ? parsedYear
            : new Date().getFullYear();

        const record: Omit<SkmTrainee, 'createdAt' | 'updatedAt'> = {
          id: docId,
          studentId: sid.slice(0, 40),
          myspikeId: cleanMyspike,
          myspikeStatus: cleanMyspike ? 'REGISTERED' : 'UNREGISTERED',
          fullName: cleanName.slice(0, 160),
          nricOrPassport: cleanNric.slice(0, 40),
          gender,
          dob,
          race: race.trim() || 'Melayu',
          academicQual: academicQual.trim() || 'SPM',
          okuStatus,
          okuDetails: okuStatus === 'YES' ? okuDetails.trim() : '',
          phone: phone.trim().slice(0, 40),
          email: email.trim(),
          homeAddress: homeAddress.trim(),
          programmeCode: isUnassigned ? 'UNASSIGNED' : selectedSkmProg.code,
          programmeName: isUnassigned ? 'Unassigned (Pending Verification)' : selectedSkmProg.name,
          nossCode: isUnassigned ? 'PENDING' : selectedSkmProg.nossCode,
          tahap: isUnassigned ? 'Tahap 2' : selectedSkmProg.tahap,
          programmeNeedsReview: isUnassigned ? true : programmeNeedsReview,
          programmeReviewNote: isUnassigned
            ? programmeReviewNote || 'Unassigned from AI folder scan'
            : programmeReviewNote,
          intakeYear: derivedIntakeYear,
          batchNumber: batchNumber.trim(),
          assignedPpUid: assignedPpUid.trim(),
          assignedPpName: assignedPpName.trim(),
          classroomMonths: isUnassigned ? 0 : selectedSkmProg.classroomMonths,
          liMonths: isUnassigned ? 0 : selectedSkmProg.liMonths,
          dateStart: skmDateStart,
          industrialTrainingStart: computedLiStart || skmDateStart,
          projectedDateEnd: computedSkmEnd || skmDateStart,
          deferredFinalExamDate: '',
          hostCompany: { name: '', address: '', supervisor: '', phone: '' },
          ptpkStatus,
          approvedPtpkAmount: ptpkStatus === 'PTPK' && selectedSkmProg ? selectedSkmProg.tuitionFee : 0,
          trainingStatus: 'ACTIVE_GIS',
          feeScheduleVersion: skmScheduleVer,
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
            registrationFee: isUnassigned ? 0 : skmRegFee,
            registrationPaid: 0,
            uniformFee: isUnassigned ? 0 : selectedSkmProg.uniformFee,
            uniformPaid: 0,
            tuitionFee: isUnassigned ? 0 : selectedSkmProg.tuitionFee,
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
          documentChecklist: checklist,
          createdBy: currentUser.uid,
        };

        await upsertSkmTrainee(record, true);
        await logAuditAction({
          actorUid: currentUser.uid,
          actorEmail: currentUser.email,
          actorRole: currentUser.role,
          action: 'IMPORT_STUDENT_FROM_SCANS',
          targetCollection: 'students_skm',
          targetId: docId,
          summary: `Imported SKM trainee ${sid} (${cleanName}) from ${uploadedAttachments.length} scanned folder files (${checkedCount} Section I items checked).`,
        });

        setSavedBanner({
          track: 'SKM',
          docId,
          studentId: sid,
          fullName: cleanName,
          isLoanFunding: ptpkStatus === 'PTPK',
          archivedCount: uploadedAttachments.length,
          checkedCount,
        });
        resetWorkspace();
        await onRefresh();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to archive folder and save SKM trainee.');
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

  return (
    <div className="space-y-5">
      {savedBanner && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-emerald-950">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                Digitized &amp; archived <strong>{savedBanner.fullName}</strong> (
                <span className="font-mono">{savedBanner.studentId}</span>) into{' '}
                <strong>{savedBanner.track}</strong> registry —{' '}
                <strong>{savedBanner.archivedCount}</strong> file(s) archived online &amp;{' '}
                <strong>{savedBanner.checkedCount}/13</strong> Section I items ticked.
              </span>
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
                Drop up to 15 scanned PDF/JPG/PNG/WEBP files for a single student (Borang Permohonan GIS/SR08/APP24, Offer Letter, MyKad, Parent IC, Birth Cert, SPM slip, CIMB/SSPN, Utility Bill) to auto-extract profile data, classify Section I items, and archive everything online.
              </p>
            </div>
          </div>

          {queuedFiles.length > 0 && (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={analyzing || saving}
                onClick={() => runFolderAnalysis(queuedFiles)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{analyzing ? 'Analyzing Folder...' : analyzedOnce ? 'Re-Analyze with AI' : 'Analyze Folder with AI'}</span>
              </button>
              <button
                type="button"
                disabled={analyzing || saving}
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
            {analyzing
              ? `Reading & classifying ${queuedFiles.length} file(s) with Gemini AI...`
              : 'Drag & drop 1–15 scanned student folder documents here, or click to browse'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Supports PDF, JPG, PNG, WEBP · Max 10MB per file · 40MB total per folder
          </div>
          <label className="mt-3 inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded hover:bg-slate-100 cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>{queuedFiles.length > 0 ? 'Add More Scans' : 'Select Folder Files'}</span>
            <input
              type="file"
              multiple
              accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
              disabled={analyzing || saving}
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
              </div>
              <span className="text-[11px] font-mono text-emerald-800">
                {checkedCategoryCount} Section I checklist box(es) will auto-tick on save
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-white border-b border-slate-200 text-left text-slate-600">
                    <th className="py-2 px-3">File Name &amp; Size</th>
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
                        <div className="text-[11px] text-slate-500">
                          {formatFileSize(item.file.size)} · {item.mimeType}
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

      {/* Review & Save Student Form */}
      {queuedFiles.length > 0 && (
        <form onSubmit={handleSaveAndArchive} className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Review Extracted Student Details &amp; Enrollment Track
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
                    {dipProgrammes.map((p) => (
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
                    {skmProgrammes.map((p) => (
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

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <span className="text-xs text-slate-600 font-mono">
              {uploadProgressText || `Ready to archive ${queuedFiles.length} file(s) into student_docs/`}
            </span>
            <button
              type="submit"
              disabled={saving || analyzing}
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
