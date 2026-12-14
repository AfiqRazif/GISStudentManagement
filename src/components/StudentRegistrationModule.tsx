import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  FileText,
  FolderUp,
  GraduationCap,
  RefreshCw,
  ScanLine,
  Sparkles,
  Upload,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  createDefaultDocumentChecklist,
  DIPLOMA_PROGRAMMES_SEED,
  SKM_PROGRAMMES_SEED,
} from '../data/seedDefaults';
import {
  addMonthsISO,
  computeAge,
  formatRM,
  inferDobFromNric,
  inferGenderFromNric,
} from '../lib/formatters';
import {
  canEditDiplomaIntakeOrContact,
  canEditSkmIntakeOrContact,
  canManageLoanDetails,
} from '../lib/rbac';
import {
  extractStudentDetailsFromDocs,
  fileToExtractPayload,
} from '../services/documentExtractService';
import {
  CombinedUploadResult,
  exportCombinedUploadTemplate,
  MasterlistMergeResult,
  parseAndMergeMasterlistUpdate,
  parseAndRouteCombinedUpload,
  parseSpreadsheetFile,
} from '../services/excelService';
import { logAuditAction, upsertDiplomaStudent, upsertSkmTrainee } from '../services/firestoreService';
import {
  AcademicCalendarConfig,
  DiplomaProgrammeRule,
  DiplomaStudent,
  DocumentTemplateKey,
  FeeScheduleConfig,
  HostelInfo,
  SkmCohortBatch,
  SkmProgrammeRule,
  SkmTrainee,
  UserAccount,
} from '../types/gis';
import { countBatchEnrolled } from './SkmBatchCohortsPanel';
import { StudentFolderImportTab } from './StudentFolderImportTab';

interface StudentRegistrationModuleProps {
  currentUser: UserAccount;
  diplomaStudents: DiplomaStudent[];
  skmTrainees: SkmTrainee[];
  skmBatches?: SkmCohortBatch[];
  staffUsers?: UserAccount[];
  activeDipFee?: FeeScheduleConfig;
  activeSkmFee?: FeeScheduleConfig;
  activeCalendar?: AcademicCalendarConfig;
  onRefresh: () => Promise<void>;
  onOpenDocument: (track: 'DIPLOMA' | 'SKM', studentDocId: string, template: DocumentTemplateKey) => void;
  onOpenStudentProfile?: (track: 'DIPLOMA' | 'SKM', studentDocId: string) => void;
}

type RegTab = 'SINGLE' | 'BULK' | 'FOLDER';

function generateSuggestedStudentId(track: 'DIPLOMA' | 'SKM', progCode: string): string {
  const yy = new Date().getFullYear().toString().slice(-2);
  if (track === 'DIPLOMA') {
    return `${yy}04D${Math.floor(1000 + Math.random() * 8999)}`;
  }
  return `${yy}08${progCode}${Math.floor(100 + Math.random() * 899)}`;
}

export const StudentRegistrationModule: React.FC<StudentRegistrationModuleProps> = ({
  currentUser,
  diplomaStudents,
  skmTrainees,
  skmBatches = [],
  staffUsers = [],
  activeDipFee,
  activeSkmFee,
  activeCalendar,
  onRefresh,
  onOpenDocument,
  onOpenStudentProfile,
}) => {
  const canRegisterDiploma = canEditDiplomaIntakeOrContact(currentUser.role);
  const canRegisterSkm = canEditSkmIntakeOrContact(currentUser.role);
  const canManageDipLoan = canManageLoanDetails(currentUser.role, 'DIPLOMA');

  const ppCandidates = staffUsers
    .filter((u) => u.status === 'ACTIVE' && (u.role === 'PP' || u.role === 'SKM_COORDINATOR'))
    .sort((a, b) => {
      if (a.role !== b.role) return a.role === 'PP' ? -1 : 1;
      return a.displayName.localeCompare(b.displayName);
    });

  const dipProgrammes =
    (activeDipFee?.programmes as DiplomaProgrammeRule[] | undefined)?.length
      ? (activeDipFee?.programmes as DiplomaProgrammeRule[])
      : DIPLOMA_PROGRAMMES_SEED;
  const skmProgrammes =
    (activeSkmFee?.programmes as SkmProgrammeRule[] | undefined)?.length
      ? (activeSkmFee?.programmes as SkmProgrammeRule[])
      : SKM_PROGRAMMES_SEED;
  const activeDipProgrammes = dipProgrammes.filter((p) => !p.isLegacy);
  const activeSkmProgrammes = skmProgrammes.filter((p) => !p.isLegacy);
  const singleDipOptions = activeDipProgrammes.length > 0 ? activeDipProgrammes : dipProgrammes;
  const singleSkmOptions = activeSkmProgrammes.length > 0 ? activeSkmProgrammes : skmProgrammes;

  const dipRegFee = activeDipFee?.registrationFee ?? 2000;
  const dipIncentiveName = activeDipFee?.incentiveName || 'Biasiswa Sara Hidup';
  const dipIncentiveAmt = activeDipFee?.incentiveAmount ?? 4000;
  const dipScheduleVer = activeDipFee?.versionCode || 'GIS/SY/V-OCT25';

  const skmRegFee = activeSkmFee?.registrationFee ?? 1500;
  const skmScheduleVer = activeSkmFee?.versionCode || 'GIS/SY/V5- Ogos 2026';

  const [tab, setTab] = useState<RegTab>('SINGLE');
  const [track, setTrack] = useState<'DIPLOMA' | 'SKM'>(canRegisterDiploma ? 'DIPLOMA' : 'SKM');
  const [showOptional, setShowOptional] = useState(false);

  useEffect(() => {
    if (track === 'DIPLOMA' && !canRegisterDiploma && canRegisterSkm) {
      setTrack('SKM');
    } else if (track === 'SKM' && !canRegisterSkm && canRegisterDiploma) {
      setTrack('DIPLOMA');
    }
  }, [track, canRegisterDiploma, canRegisterSkm]);

  // AI IC/Document Scanner State
  const [scanningDocs, setScanningDocs] = useState(false);
  const [scanFilesLabel, setScanFilesLabel] = useState<string[]>([]);
  const [scanSuccessMsg, setScanSuccessMsg] = useState('');
  const [scanErrorMsg, setScanErrorMsg] = useState('');

  // Compulsory + Core Shared Intake State
  const [studentId, setStudentId] = useState<string>(() =>
    generateSuggestedStudentId(
      canRegisterDiploma ? 'DIPLOMA' : 'SKM',
      canRegisterDiploma ? dipProgrammes[0].shortCode : skmProgrammes[0].code
    )
  );
  const [fullName, setFullName] = useState('');
  const [nricOrPassport, setNricOrPassport] = useState('');
  const [phone, setPhone] = useState('');
  const [guardianName, setGuardianName] = useState('');
  const [guardianPhone, setGuardianPhone] = useState('');

  // Optional / Auto-Filled Shared State
  const [gender, setGender] = useState<'MALE' | 'FEMALE'>('MALE');
  const [dob, setDob] = useState('');
  const [nationality, setNationality] = useState('Malaysian');
  const [race, setRace] = useState('Melayu');
  const [religion, setReligion] = useState('Islam');
  const [email, setEmail] = useState('');
  const [homeAddress, setHomeAddress] = useState('');
  const [hostelStatus, setHostelStatus] = useState<HostelInfo['status']>('OWN_ACCOMMODATION');

  // Optional Guardian State
  const [guardianNric, setGuardianNric] = useState('');
  const [guardianRel, setGuardianRel] = useState('Parent');
  const [guardianHomePhone, setGuardianHomePhone] = useState('');
  const [guardianEmail, setGuardianEmail] = useState('');
  const [guardianAddress, setGuardianAddress] = useState('');

  // Diploma-Specific State
  const [dipProgCode, setDipProgCode] = useState(singleDipOptions[0]?.shortCode || 'DBA');
  const [idSuffix, setIdSuffix] = useState('/31');
  const [intakeSession, setIntakeSession] = useState('APRIL 2026');
  const [dipDateStart, setDipDateStart] = useState('2026-04-20');
  const [spmCredits, setSpmCredits] = useState<number>(3);
  const [dipFundingMode, setDipFundingMode] = useState<DiplomaStudent['fundingMode']>('PTPTN');
  const [approvedLoanAmount, setApprovedLoanAmount] = useState<number>(0);

  // SKM-Specific State
  const [skmProgCode, setSkmProgCode] = useState(singleSkmOptions[0]?.code || 'S1');
  const [batchNumber, setBatchNumber] = useState(() => skmBatches[0]?.batchLabel || 'Batch 1');
  const [customSkmBatch, setCustomSkmBatch] = useState(false);
  const [assignedPpUid, setAssignedPpUid] = useState(() => skmBatches[0]?.leadPpUid || '');
  const [assignedPpName, setAssignedPpName] = useState(() => skmBatches[0]?.leadPpName || '');
  const [skmDateStart, setSkmDateStart] = useState('2026-08-03');
  const [academicQual, setAcademicQual] = useState('SPM');
  const [myspikeId, setMyspikeId] = useState('');
  const [okuStatus, setOkuStatus] = useState<'NO' | 'YES'>('NO');
  const [okuDetails, setOkuDetails] = useState('');
  const [ptpkStatus, setPtpkStatus] = useState<'PTPK' | 'CASH'>('PTPK');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [lastRegistered, setLastRegistered] = useState<{
    track: 'DIPLOMA' | 'SKM';
    docId: string;
    studentId: string;
    fullName: string;
    isLoanFunding: boolean;
  } | null>(null);

  // Bulk Upload & Masterlist Merge State
  const [bulkMode, setBulkMode] = useState<'CREATE_NEW' | 'MERGE_MASTERLIST'>('CREATE_NEW');
  const [importAsStaging, setImportAsStaging] = useState(true);
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [uploadingBulk, setUploadingBulk] = useState(false);
  const [bulkResult, setBulkResult] = useState<CombinedUploadResult | null>(null);
  const [mergeResult, setMergeResult] = useState<MasterlistMergeResult | null>(null);
  const [bulkFileName, setBulkFileName] = useState('');
  const [bulkError, setBulkError] = useState('');

  const selectedDipProg =
    singleDipOptions.find((p) => p.shortCode === dipProgCode) || singleDipOptions[0];
  const selectedSkmProg =
    singleSkmOptions.find((p) => p.code === skmProgCode) || singleSkmOptions[0];

  const computedLiStart = addMonthsISO(skmDateStart, selectedSkmProg?.classroomMonths ?? 0);
  const computedSkmEnd = addMonthsISO(
    skmDateStart,
    (selectedSkmProg?.classroomMonths ?? 0) + (selectedSkmProg?.liMonths ?? 0)
  );
  const computedDipEnd = addMonthsISO(dipDateStart, (selectedDipProg?.semesters ?? 9) * 4);
  const applicantAge = computeAge(dob, nricOrPassport);

  const handleTrackSwitch = (nextTrack: 'DIPLOMA' | 'SKM') => {
    if (nextTrack === 'DIPLOMA' && !canRegisterDiploma) return;
    if (nextTrack === 'SKM' && !canRegisterSkm) return;
    setTrack(nextTrack);
    setErrorMsg('');
    setStudentId(
      generateSuggestedStudentId(
        nextTrack,
        nextTrack === 'DIPLOMA' ? selectedDipProg.shortCode : selectedSkmProg.code
      )
    );
  };

  const handleNricChange = (val: string) => {
    setNricOrPassport(val);
    const g = inferGenderFromNric(val);
    const d = inferDobFromNric(val);
    if (g) setGender(g);
    if (d) setDob(d);
  };

  const handleAiDocScan = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files || []);
    e.target.value = '';
    if (fileList.length === 0) return;

    if (fileList.length > 4) {
      setScanErrorMsg('Please select at most 4 scanned files (e.g. Student IC, Parent IC, SPM Slip).');
      return;
    }

    setScanningDocs(true);
    setScanErrorMsg('');
    setScanSuccessMsg('');
    setScanFilesLabel(fileList.map((f) => f.name));

    try {
      const payloads = await Promise.all(fileList.map((f) => fileToExtractPayload(f)));
      const extracted = await extractStudentDetailsFromDocs({ files: payloads });

      const filledFields: string[] = [];
      if (extracted.fullName) {
        setFullName(extracted.fullName);
        filledFields.push('Full Name');
      }
      if (extracted.nricOrPassport) {
        handleNricChange(extracted.nricOrPassport);
        filledFields.push('NRIC / Passport');
      }
      if (extracted.dob) {
        setDob(extracted.dob);
      }
      if (extracted.gender) {
        setGender(extracted.gender);
      }
      if (extracted.nationality) {
        setNationality(extracted.nationality);
        filledFields.push('Nationality');
      }
      if (extracted.race) {
        setRace(extracted.race);
        filledFields.push('Race');
      }
      if (extracted.religion) {
        setReligion(extracted.religion);
        filledFields.push('Religion');
      }
      if (extracted.homeAddress) {
        setHomeAddress(extracted.homeAddress);
        filledFields.push('Home Address');
      }
      if (extracted.spmCredits > 0) {
        setSpmCredits(extracted.spmCredits);
        filledFields.push(`SPM Credits (${extracted.spmCredits})`);
      }
      if (extracted.academicQual) {
        setAcademicQual(extracted.academicQual);
      }
      if (extracted.guardianName) {
        setGuardianName(extracted.guardianName);
        filledFields.push('Guardian Name');
      }
      if (extracted.guardianNric) {
        setGuardianNric(extracted.guardianNric);
        filledFields.push('Guardian NRIC');
      }
      if (extracted.guardianRelationship) {
        setGuardianRel(extracted.guardianRelationship);
      }
      if (extracted.guardianAddress) {
        setGuardianAddress(extracted.guardianAddress);
      }

      setShowOptional(true);
      setScanSuccessMsg(
        filledFields.length > 0
          ? `Scanned ${fileList.length} document(s) and auto-filled: ${filledFields.join(', ')}. Please verify before saving.`
          : `Scanned ${fileList.length} document(s), but no clear MyKad or SPM fields were detected. You may type them manually.`
      );
    } catch (err) {
      setScanErrorMsg(err instanceof Error ? err.message : 'Failed to extract details from documents.');
    } finally {
      setScanningDocs(false);
    }
  };

  const resetFormForNext = (activeTrack: 'DIPLOMA' | 'SKM') => {
    setStudentId(
      generateSuggestedStudentId(
        activeTrack,
        activeTrack === 'DIPLOMA' ? selectedDipProg.shortCode : selectedSkmProg.code
      )
    );
    setFullName('');
    setNricOrPassport('');
    setDob('');
    setPhone('');
    setEmail('');
    setHomeAddress('');
    setNationality('Malaysian');
    setRace('Melayu');
    setReligion('Islam');
    setGuardianName('');
    setGuardianNric('');
    setGuardianPhone('');
    setGuardianHomePhone('');
    setGuardianEmail('');
    setGuardianAddress('');
    setSpmCredits(3);
    setAcademicQual('SPM');
    setMyspikeId('');
    setOkuStatus('NO');
    setOkuDetails('');
    setApprovedLoanAmount(0);
    setScanFilesLabel([]);
    setScanSuccessMsg('');
    setScanErrorMsg('');
  };

  const handleSingleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    const sid = studentId.trim();
    const sanitizedSid = sid.replace(/[^a-zA-Z0-9_-]/g, '');
    const cleanName = fullName.trim().toUpperCase();
    const cleanNric = nricOrPassport.trim();
    const cleanPhone = phone.trim();
    const rawGuardianName = guardianName.trim().toUpperCase();
    const cleanGuardianName = rawGuardianName === 'PARENT / GUARDIAN' ? '' : rawGuardianName;
    const cleanGuardianPhone = guardianPhone.trim();

    if (!sid || !sanitizedSid) {
      setErrorMsg('Please enter a valid alphanumeric Student ID.');
      return;
    }
    if (!cleanName || !cleanNric) {
      setErrorMsg('Full Name and NRIC / Passport are compulsory.');
      return;
    }

    if (track === 'DIPLOMA') {
      if (!canRegisterDiploma) {
        setErrorMsg('Your current role does not have permission to register Diploma students.');
        return;
      }
      if (!intakeSession.trim() || !dipDateStart) {
        setErrorMsg('Intake / Session and Registration Date are compulsory for Diploma intake.');
        return;
      }
      const docId = `dip_${sanitizedSid}`.slice(0, 128);
      if (diplomaStudents.some((s) => s.id === docId)) {
        setErrorMsg(`Student ID "${sid}" already exists in the Diploma registry.`);
        return;
      }
      const minCredits = selectedDipProg.minSpmCredits ?? 3;
      if (spmCredits < minCredits) {
        setErrorMsg(`Diploma entry requires minimum SPM pass with >= ${minCredits} credits.`);
        return;
      }

      setSubmitting(true);
      try {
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
          phone: cleanPhone,
          email: email.trim(),
          homeAddress: homeAddress.trim(),
          spmCredits,
          programmeCode: selectedDipProg.shortCode,
          programmeName: selectedDipProg.name,
          mqaCode: selectedDipProg.mqaCode,
          intakeSession: intakeSession.trim(),
          dateStart: dipDateStart,
          expectedEndDate: computedDipEnd || dipDateStart,
          currentPart: 1,
          academicStatus: 'ACTIVE_GIS',
          eiptsSyncStatus: 'PENDING_QUARTERLY_UPDATE',
          feeScheduleVersion: dipScheduleVer,
          guardian: {
            name: cleanGuardianName,
            nric: guardianNric.trim(),
            relationship: guardianRel.trim() || 'Parent',
            phone: cleanGuardianPhone,
            homePhone: guardianHomePhone.trim(),
            email: guardianEmail.trim(),
            address: guardianAddress.trim() || homeAddress.trim(),
          },
          fundingMode: dipFundingMode,
          ptptnStatus: dipFundingMode === 'PTPTN' ? 'NEW' : 'INACTIVE',
          approvedLoanAmount: dipFundingMode === 'PTPTN' && canManageDipLoan ? approvedLoanAmount : 0,
          scholarshipName: dipIncentiveName,
          scholarshipAmount: dipIncentiveAmt,
          balances: {
            registrationFee: dipRegFee,
            registrationPaid: 0,
            uniformFee: selectedDipProg.uniformFee,
            uniformPaid: 0,
            tuitionFee: selectedDipProg.promoTuition,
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
          createdBy: currentUser.uid,
        };

        await upsertDiplomaStudent(record, true);
        await logAuditAction({
          actorUid: currentUser.uid,
          actorEmail: currentUser.email,
          actorRole: currentUser.role,
          action: 'CREATE_DIPLOMA_STUDENT',
          targetCollection: 'students_diploma',
          targetId: docId,
          summary: `Registered Diploma student ${sid} — ${cleanName} (${selectedDipProg.shortCode}) via Registration Hub`,
        });

        setLastRegistered({
          track: 'DIPLOMA',
          docId,
          studentId: sid,
          fullName: cleanName,
          isLoanFunding: dipFundingMode === 'PTPTN',
        });
        resetFormForNext('DIPLOMA');
        await onRefresh();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to register Diploma student.');
      } finally {
        setSubmitting(false);
      }
    } else {
      if (!canRegisterSkm) {
        setErrorMsg('Your current role does not have permission to register SKM trainees.');
        return;
      }
      if (!batchNumber.trim() || !skmDateStart) {
        setErrorMsg('Batch / Intake and Registration Date are compulsory for SKM intake.');
        return;
      }
      const docId = `skm_${sanitizedSid}`.slice(0, 128);
      if (skmTrainees.some((t) => t.id === docId)) {
        setErrorMsg(`Student ID "${sid}" already exists in the SKM registry.`);
        return;
      }
      const minAge = selectedSkmProg.minAge ?? 15;
      if (applicantAge > 0 && applicantAge < minAge) {
        setErrorMsg(
          `Entry Validation Failed: ${selectedSkmProg.code} requires minimum age >= ${minAge} (applicant age: ${applicantAge}).`
        );
        return;
      }
      if (selectedSkmProg.requireNonOku && okuStatus === 'YES') {
        setErrorMsg(
          `Entry Validation Failed: ${selectedSkmProg.code} (${selectedSkmProg.name}) strictly requires Non-OKU eligibility.`
        );
        return;
      }
      if (okuStatus === 'YES' && !okuDetails.trim()) {
        setErrorMsg('Please provide OKU condition disclosure details.');
        return;
      }

      setSubmitting(true);
      try {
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
          phone: cleanPhone,
          email: email.trim(),
          homeAddress: homeAddress.trim(),
          programmeCode: selectedSkmProg.code,
          programmeName: selectedSkmProg.name,
          nossCode: selectedSkmProg.nossCode,
          tahap: selectedSkmProg.tahap,
          intakeYear: derivedIntakeYear,
          batchNumber: batchNumber.trim(),
          assignedPpUid: assignedPpUid.trim(),
          assignedPpName: assignedPpName.trim(),
          classroomMonths: selectedSkmProg.classroomMonths,
          liMonths: selectedSkmProg.liMonths,
          dateStart: skmDateStart,
          industrialTrainingStart: computedLiStart || skmDateStart,
          projectedDateEnd: computedSkmEnd || skmDateStart,
          deferredFinalExamDate: '',
          hostCompany: { name: '', address: '', supervisor: '', phone: '' },
          ptpkStatus,
          approvedPtpkAmount: ptpkStatus === 'PTPK' ? selectedSkmProg.tuitionFee : 0,
          trainingStatus: 'ACTIVE_GIS',
          feeScheduleVersion: skmScheduleVer,
          guardian: {
            name: cleanGuardianName,
            nric: guardianNric.trim(),
            relationship: guardianRel.trim() || 'Parent',
            phone: cleanGuardianPhone,
            homePhone: guardianHomePhone.trim(),
            email: guardianEmail.trim(),
            address: guardianAddress.trim() || homeAddress.trim(),
          },
          balances: {
            registrationFee: skmRegFee,
            registrationPaid: 0,
            uniformFee: selectedSkmProg.uniformFee,
            uniformPaid: 0,
            tuitionFee: selectedSkmProg.tuitionFee,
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
          createdBy: currentUser.uid,
        };

        await upsertSkmTrainee(record, true);
        await logAuditAction({
          actorUid: currentUser.uid,
          actorEmail: currentUser.email,
          actorRole: currentUser.role,
          action: 'CREATE_SKM_TRAINEE',
          targetCollection: 'students_skm',
          targetId: docId,
          summary: `Registered SKM trainee ${sid} — ${cleanName} (${selectedSkmProg.code}, ${record.batchNumber}) via Registration Hub`,
        });

        setLastRegistered({
          track: 'SKM',
          docId,
          studentId: sid,
          fullName: cleanName,
          isLoanFunding: ptpkStatus === 'PTPK',
        });
        resetFormForNext('SKM');
        await onRefresh();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to register SKM trainee.');
      } finally {
        setSubmitting(false);
      }
    }
  };

  const handleBulkUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingBulk(true);
    setBulkError('');
    setBulkResult(null);
    setMergeResult(null);
    setBulkFileName(file.name);

    try {
      if (bulkMode === 'MERGE_MASTERLIST') {
        const result = await parseAndMergeMasterlistUpdate(file, {
          diplomaStudents,
          skmTrainees,
          skmBatches,
          staffUsers,
          overwriteExisting,
          actorUid: currentUser.uid,
          actorRole: currentUser.role,
        });

        if (
          result.matchedUpdated === 0 &&
          result.matchedNoChanges === 0 &&
          result.unmatchedRows.length === 0
        ) {
          setBulkError('The uploaded masterlist spreadsheet contains no data rows.');
          return;
        }

        if (result.matchedUpdated > 0) {
          await logAuditAction({
            actorUid: currentUser.uid,
            actorEmail: currentUser.email,
            actorRole: currentUser.role,
            action: 'BULK_MASTERLIST_MERGE',
            targetCollection: 'students_diploma,students_skm',
            targetId: file.name.slice(0, 120),
            summary: `Masterlist merge "${file.name}": updated ${result.matchedUpdated} student(s), ${result.matchedNoChanges} unchanged, ${result.unmatchedRows.length} unmatched (overwrite=${overwriteExisting}).`,
          });
          await onRefresh();
        }

        setMergeResult(result);
        return;
      }

      const rows = await parseSpreadsheetFile(file);
      if (rows.length === 0) {
        setBulkError('The uploaded spreadsheet contains no rows.');
        return;
      }

      const result = await parseAndRouteCombinedUpload(rows, activeDipFee, activeSkmFee, {
        actorUid: currentUser.uid,
        actorRole: currentUser.role,
        existingDiplomaIds: new Set(diplomaStudents.map((s) => s.id)),
        existingSkmIds: new Set(skmTrainees.map((t) => t.id)),
        importAsStaging,
      });

      if (result.diplomaImported + result.skmImported > 0) {
        await logAuditAction({
          actorUid: currentUser.uid,
          actorEmail: currentUser.email,
          actorRole: currentUser.role,
          action: 'BULK_COMBINED_IMPORT',
          targetCollection: 'students_diploma,students_skm',
          targetId: file.name.slice(0, 120),
          summary: `Combined upload "${file.name}": ${result.diplomaImported} Diploma, ${result.skmImported} SKM imported${importAsStaging ? ' as MIGRATION_STAGING' : ''} (${result.skippedRows.length} skipped).`,
        });
        await onRefresh();
      }

      setBulkResult(result);
    } catch (err) {
      setBulkError(err instanceof Error ? err.message : 'Failed to process spreadsheet.');
    } finally {
      setUploadingBulk(false);
      e.target.value = '';
    }
  };

  const intakeSuggestions = activeCalendar?.semesters.map((s) => s.intakeCode) || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Student Registration Hub</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Fast intake counter for Offer Letters, Aku Janji, and Akuan Berkanun — loan, academic, and Section I (GIS/SR08/APP24) files can be completed later by department officers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md self-start shrink-0">
          <button
            type="button"
            onClick={() => setTab('SINGLE')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
              tab === 'SINGLE' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" /> Single Student Intake
          </button>
          <button
            type="button"
            onClick={() => setTab('BULK')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
              tab === 'BULK' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> Combined Bulk Upload
          </button>
          <button
            type="button"
            onClick={() => setTab('FOLDER')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
              tab === 'FOLDER' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FolderUp className="w-3.5 h-3.5" /> Scan Student Folder (AI)
          </button>
        </div>
      </div>

      {tab === 'SINGLE' && (
        <div className="space-y-5">
          {lastRegistered && (
            <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-emerald-950">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>
                    Enrolled <strong>{lastRegistered.fullName}</strong> (
                    <span className="font-mono">{lastRegistered.studentId}</span>) into{' '}
                    <strong>{lastRegistered.track}</strong> registry. Generate intake pack documents directly:
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setLastRegistered(null)}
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
                      lastRegistered.track,
                      lastRegistered.docId,
                      lastRegistered.track === 'DIPLOMA' ? 'OFFER_LETTER_DIPLOMA' : 'OFFER_LETTER_SKM'
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" /> Open Offer Letter
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onOpenDocument(lastRegistered.track, lastRegistered.docId, 'AKUAN_BERKANUN_CASH')
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" /> Akuan Berkanun
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onOpenDocument(
                      lastRegistered.track,
                      lastRegistered.docId,
                      lastRegistered.isLoanFunding ? 'AKU_JANJI_LOAN' : 'AKU_JANJI_CASH'
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />{' '}
                  {lastRegistered.isLoanFunding ? 'Aku Janji (Loan)' : 'Aku Janji (Cash)'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onOpenDocument(lastRegistered.track, lastRegistered.docId, 'NOTF_FEE_NOTICE')
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" /> Open NOTF Fee Notice
                </button>
              </div>
            </div>
          )}

          {/* AI Scan Student & Parent IC Upload Box */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <div className="w-8 h-8 rounded bg-slate-900 text-white flex items-center justify-center shrink-0">
                  <ScanLine className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                    Scan Student &amp; Parent IC to Auto-Fill
                  </h2>
                  <p className="text-xs text-slate-600">
                    Drop 1–4 scanned PDF/JPG/PNG/WEBP files (Student MyKad front/back, Parent/Guardian IC, or SPM slip) to auto-populate intake and demographic fields.
                  </p>
                </div>
              </div>

              <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 cursor-pointer shrink-0">
                <Sparkles className="w-3.5 h-3.5" />
                <span>{scanningDocs ? 'Scanning Documents...' : 'Select 1–4 IC / SPM Files'}</span>
                <input
                  type="file"
                  multiple
                  accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                  disabled={scanningDocs}
                  onChange={handleAiDocScan}
                  className="hidden"
                />
              </label>
            </div>

            {scanFilesLabel.length > 0 && (
              <div className="text-[11px] font-mono text-slate-600">
                Files: {scanFilesLabel.join(' · ')}
              </div>
            )}

            {scanSuccessMsg && (
              <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded flex items-center gap-2 text-xs text-emerald-900">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{scanSuccessMsg}</span>
              </div>
            )}

            {scanErrorMsg && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 rounded flex items-center gap-2 text-xs text-rose-900">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{scanErrorMsg}</span>
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded flex items-center gap-2 text-xs text-rose-900">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <form onSubmit={handleSingleSubmit} className="space-y-4">
            {/* Core Compulsory Intake Card */}
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    1. Core Intake Details (Offer Letter, Aku Janji &amp; Akuan Berkanun)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Only the 7 starred (<span className="font-mono">*</span>) identity &amp; enrollment fields are compulsory. Missing phone, guardian, loan, or Section I docs can be added later.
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
                          generateSuggestedStudentId(
                            track,
                            track === 'DIPLOMA' ? selectedDipProg.shortCode : selectedSkmProg.code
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

                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Student Phone Number <span className="font-normal text-slate-400">(Optional)</span>
                  </label>
                  <input
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="01X-XXXXXXX"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                  />
                </div>

                {track === 'DIPLOMA' ? (
                  <>
                    <div className="sm:col-span-2">
                      <label className="block font-medium text-slate-700 mb-1">
                        Diploma Programme (D1–D7) *
                      </label>
                      <select
                        value={dipProgCode}
                        onChange={(e) => setDipProgCode(e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                      >
                        {singleDipOptions.map((p) => (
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
                        list="gis-intake-sessions"
                        value={intakeSession}
                        onChange={(e) => setIntakeSession(e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                      />
                      <datalist id="gis-intake-sessions">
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
                  </>
                ) : (
                  <>
                    <div className="sm:col-span-2">
                      <label className="block font-medium text-slate-700 mb-1">
                        SKM Programme (S1–S10) *
                      </label>
                      <select
                        value={skmProgCode}
                        onChange={(e) => setSkmProgCode(e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                      >
                        {singleSkmOptions.map((p) => (
                          <option key={p.code} value={p.code}>
                            {p.code} — {p.name} ({p.classroomMonths}+{p.liMonths} mos)
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block font-medium text-slate-700">Intake / Cohort Batch *</label>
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
                              (b) => b.batchLabel.toLowerCase() === batchNumber.trim().toLowerCase()
                            ) && (
                              <option value={batchNumber}>{batchNumber} (Custom)</option>
                            )}
                          {skmBatches.map((b) => {
                            const enrolled = countBatchEnrolled(skmTrainees, b.batchLabel);
                            return (
                              <option key={b.id} value={b.batchLabel}>
                                {b.batchLabel} — {b.programmeCode} · {b.leadPpName || 'No PP'} ({enrolled}/{b.quota} seats)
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
                      {(() => {
                        const chosen = skmBatches.find(
                          (b) => b.batchLabel.trim().toLowerCase() === batchNumber.trim().toLowerCase()
                        );
                        if (!chosen) return null;
                        const enrolled = countBatchEnrolled(skmTrainees, chosen.batchLabel);
                        if (enrolled >= chosen.quota || chosen.status === 'FULL') {
                          return (
                            <p className="mt-1 text-[11px] font-medium text-rose-700">
                              Quota Warning: {chosen.batchLabel} has reached capacity ({enrolled}/{chosen.quota} seats).
                            </p>
                          );
                        }
                        return null;
                      })()}
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        Assigned PP (Pegawai Penilai)
                      </label>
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
                  </>
                )}

                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Guardian / Parent Name <span className="font-normal text-slate-400">(Optional)</span>
                  </label>
                  <input
                    value={guardianName}
                    onChange={(e) => setGuardianName(e.target.value.toUpperCase())}
                    placeholder="Leave blank if pending"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Guardian Phone Number <span className="font-normal text-slate-400">(Optional)</span>
                  </label>
                  <input
                    value={guardianPhone}
                    onChange={(e) => setGuardianPhone(e.target.value)}
                    placeholder="01X-XXXXXXX"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                  />
                </div>
              </div>

              {/* Compact Fee & Timeline Preview */}
              {track === 'DIPLOMA' ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-slate-50 border border-slate-200 rounded p-3">
                  <div>
                    <div className="text-slate-500">Schedule ({dipScheduleVer})</div>
                    <div className="font-mono font-semibold text-slate-900">
                      Reg: {formatRM(dipRegFee)} · MQA: {selectedDipProg.mqaCode}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Promo Tuition</div>
                    <div className="font-mono font-semibold text-slate-900">
                      {formatRM(selectedDipProg.promoTuition)} ({selectedDipProg.semesters} sems)
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Uniform / {dipIncentiveName}</div>
                    <div className="font-mono font-semibold text-slate-900">
                      {formatRM(selectedDipProg.uniformFee)} ·{' '}
                      <span className="text-emerald-700">{formatRM(dipIncentiveAmt)}</span>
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
                      Reg: {formatRM(skmRegFee)} · Tahap {selectedSkmProg.tahap}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">SKM Tuition &amp; Uniform</div>
                    <div className="font-mono font-semibold text-slate-900">
                      {formatRM(selectedSkmProg.tuitionFee)} · {formatRM(selectedSkmProg.uniformFee)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">LI Start (+{selectedSkmProg.classroomMonths}m)</div>
                    <div className="font-mono font-semibold text-slate-900">{computedLiStart || '-'}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Projected End · Gate</div>
                    <div className="font-mono font-semibold text-slate-900">
                      {computedSkmEnd || '-'} · Age &ge; {selectedSkmProg.minAge}
                      {selectedSkmProg.requireNonOku ? ' · Non-OKU' : ''}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Expandable Optional / AI-Extracted Profile Details */}
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <button
                type="button"
                onClick={() => setShowOptional((prev) => !prev)}
                className="w-full px-5 py-3 flex items-center justify-between text-left bg-slate-50 hover:bg-slate-100 cursor-pointer"
              >
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    2. Optional / AI-Extracted Details (Defaults Applied Automatically)
                  </div>
                  <div className="text-xs text-slate-500">
                    Demographics, address, guardian NRIC, SPM credits (default 3), OKU status (default NO), hostel, and MySPIKE ID.
                  </div>
                </div>
                {showOptional ? (
                  <ChevronUp className="w-4 h-4 text-slate-600 shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-600 shrink-0" />
                )}
              </button>

              {showOptional && (
                <div className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs border-t border-slate-200">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Gender (Auto from IC)</label>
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
                    <label className="block font-medium text-slate-700 mb-1">Date of Birth (Auto from IC)</label>
                    <input
                      type="date"
                      value={dob}
                      onChange={(e) => setDob(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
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

                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Email</label>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="student@mail.com"
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-700 mb-1">Home Address</label>
                    <input
                      value={homeAddress}
                      onChange={(e) => setHomeAddress(e.target.value)}
                      placeholder="Full residential address"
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
                    <label className="block font-medium text-slate-700 mb-1">Guardian NRIC</label>
                    <input
                      value={guardianNric}
                      onChange={(e) => setGuardianNric(e.target.value)}
                      placeholder="XXXXXX-XX-XXXX"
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
                    <label className="block font-medium text-slate-700 mb-1">Guardian Email</label>
                    <input
                      type="email"
                      value={guardianEmail}
                      onChange={(e) => setGuardianEmail(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                    />
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Guardian Address</label>
                    <input
                      value={guardianAddress}
                      onChange={(e) => setGuardianAddress(e.target.value)}
                      placeholder="Defaults to home address"
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                    />
                  </div>

                  {track === 'DIPLOMA' ? (
                    <>
                      <div>
                        <label className="block font-medium text-slate-700 mb-1">Batch Suffix</label>
                        <input
                          value={idSuffix}
                          onChange={(e) => setIdSuffix(e.target.value)}
                          placeholder="/31"
                          className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-medium text-slate-700 mb-1">
                          SPM Credits (&ge; {selectedDipProg.minSpmCredits ?? 3})
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={15}
                          value={spmCredits}
                          onChange={(e) => setSpmCredits(Number(e.target.value))}
                          className={`w-full px-2.5 py-1.5 border rounded font-mono ${
                            spmCredits < (selectedDipProg.minSpmCredits ?? 3)
                              ? 'border-rose-300 bg-rose-50 text-rose-800'
                              : 'border-slate-300'
                          }`}
                        />
                      </div>
                      {dipFundingMode === 'PTPTN' && canManageDipLoan && (
                        <div>
                          <label className="block font-medium text-slate-700 mb-1">
                            Approved PTPTN Loan (RM)
                          </label>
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
                      <div>
                        <label className="block font-medium text-slate-700 mb-1">Academic Qualification</label>
                        <select
                          value={academicQual}
                          onChange={(e) => setAcademicQual(e.target.value)}
                          className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                        >
                          <option value="SPM">SPM</option>
                          <option value="PT3 / SPMV">PT3 / SPMV</option>
                          <option value="UPSR / PMR">UPSR / PMR</option>
                          <option value="Other">Other</option>
                        </select>
                      </div>
                      <div>
                        <label className="block font-medium text-slate-700 mb-1">MySPIKE ID (Later by Coord)</label>
                        <input
                          value={myspikeId}
                          onChange={(e) => setMyspikeId(e.target.value)}
                          placeholder="Leave blank if unregistered"
                          className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                        />
                      </div>
                      <div>
                        <label className="block font-medium text-slate-700 mb-1">
                          OKU Status {selectedSkmProg.requireNonOku ? '(Non-OKU Only)' : ''}
                        </label>
                        <select
                          value={okuStatus}
                          onChange={(e) => setOkuStatus(e.target.value as 'NO' | 'YES')}
                          className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                        >
                          <option value="NO">NO (Non-OKU)</option>
                          <option value="YES">YES (Disclose Condition)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block font-medium text-slate-700 mb-1">OKU Condition Details</label>
                        <input
                          value={okuDetails}
                          onChange={(e) => setOkuDetails(e.target.value)}
                          placeholder={okuStatus === 'YES' ? 'Required if OKU = YES' : 'Not applicable'}
                          className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                        />
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
              >
                <UserPlus className="w-4 h-4" />
                <span>
                  {submitting
                    ? 'Saving Enrollment...'
                    : track === 'DIPLOMA'
                      ? 'Enroll Diploma Student'
                      : 'Enroll SKM Trainee'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {tab === 'BULK' && (
        <div className="space-y-5">
          {/* Bulk Operation Mode Switcher */}
          <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setBulkMode('CREATE_NEW');
                  setBulkError('');
                }}
                className={`px-3.5 py-2 text-xs font-medium rounded border cursor-pointer ${
                  bulkMode === 'CREATE_NEW'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                Create New Students (Combined Intake Upload)
              </button>
              <button
                type="button"
                onClick={() => {
                  setBulkMode('MERGE_MASTERLIST');
                  setBulkError('');
                }}
                className={`px-3.5 py-2 text-xs font-medium rounded border cursor-pointer ${
                  bulkMode === 'MERGE_MASTERLIST'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                Update / Enrich Existing Profiles from Masterlist (Excel)
              </button>
            </div>
            <span className="text-[11px] text-slate-500">
              {bulkMode === 'CREATE_NEW'
                ? 'Enroll new students into Diploma and SKM registries.'
                : 'Fill missing details on already-registered Diploma & SKM records.'}
            </span>
          </div>

          {bulkMode === 'CREATE_NEW' ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Step 1: Download Template */}
              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">Step 1: Download Combined Excel Template</h2>
                    <p className="text-xs text-slate-600 mt-1">
                      Highlights only the 6 foundational identity &amp; intake columns (<span className="font-mono">*</span>); Programme Code/Name support fuzzy matching and missing contact details import cleanly.
                    </p>
                  </div>
                  <FileSpreadsheet className="w-5 h-5 text-slate-700 shrink-0" />
                </div>
                <div className="text-xs text-slate-600 space-y-1.5">
                  <div>
                    <strong className="text-slate-900">6 Compulsory Columns (*):</strong>{' '}
                    Track*, Student ID*, Full Name*, NRIC / Passport*, Intake / Session*, Registration Date* (YYYY-MM-DD).
                  </div>
                  <div>
                    <strong className="text-slate-900">Legacy / Closed Courses &amp; Fuzzy Matching:</strong> Provide Programme Code and/or Programme Name. Active codes/names assign directly; approximate names auto-assign with a <span className="font-mono">Verify Programme</span> flag; legacy/closed or renamed courses that do not match an active rule are preserved verbatim with <span className="font-mono">RM 0</span> default fees for review instead of rejected. Blank entries default to <span className="font-mono">UNASSIGNED</span>.
                  </div>
                  <div>
                    <strong className="text-slate-900">Optional Status Column &amp; Migration-Friendly Contacts:</strong> Supports optional <span className="font-mono">Status</span> (<span className="font-mono">STAGING</span>, <span className="font-mono">ACTIVE</span>, <span className="font-mono">COMPLETE</span>, <span className="font-mono">TRAINING_ENDED</span>, <span className="font-mono">QUIT</span>). Empty Phone, Guardian, Address, or MySPIKE ID import cleanly without skipping.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => exportCombinedUploadTemplate(dipProgrammes, skmProgrammes)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded hover:bg-slate-800 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Download GIS_Combined_Student_Upload_Template.xlsx
                </button>
              </div>

              {/* Step 2: Upload Mixed Excel */}
              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">Step 2: Upload &amp; Auto-Route Mixed Spreadsheet</h2>
                    <p className="text-xs text-slate-600 mt-1">
                      Rows are routed cleanly into <span className="font-mono">students_diploma</span> and{' '}
                      <span className="font-mono">students_skm</span>. Staging imports relax SPM credit, age, and OKU hard rejections so historical sheets load cleanly.
                    </p>
                  </div>
                  <Upload className="w-5 h-5 text-slate-700 shrink-0" />
                </div>

                <label className="flex items-start gap-2.5 text-xs font-medium text-slate-900 bg-amber-50/70 border border-amber-200 rounded-md px-3 py-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={importAsStaging}
                    onChange={(e) => setImportAsStaging(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    Import as Inactive / Migration Staging (do not affect Dashboard KPIs until activated)
                    <span className="block text-[11px] font-normal text-slate-600 mt-0.5">
                      Saves imported records with <span className="font-mono">MIGRATION_STAGING</span> status so you can verify programmes and promote or mark historical cohorts in bulk before they count toward active totals.
                    </span>
                  </span>
                </label>

                <label className="flex flex-col items-center justify-center border-2 border-dashed border-slate-300 rounded-lg p-6 text-center hover:bg-slate-50 cursor-pointer">
                  <Upload className="w-6 h-6 text-slate-500 mb-2" />
                  <span className="text-xs font-medium text-slate-900">
                    {uploadingBulk
                      ? `Validating & Routing "${bulkFileName}"...`
                      : 'Click to upload Combined Excel / CSV (.xlsx, .xls, .csv)'}
                  </span>
                  <span className="text-[11px] text-slate-500 mt-1">
                    Permitted tracks for your role: {canRegisterDiploma ? 'DIPLOMA' : ''}
                    {canRegisterDiploma && canRegisterSkm ? ' + ' : ''}
                    {canRegisterSkm ? 'SKM' : ''} · Mode: {importAsStaging ? 'Migration Staging (Inactive)' : 'Direct Status / Active'}
                  </span>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    disabled={uploadingBulk}
                    onChange={handleBulkUploadFile}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Enrich &amp; Merge Existing Student Profiles from Legacy Excel Masterlist
                  </h2>
                  <p className="text-xs text-slate-600 mt-1">
                    Matches existing Diploma &amp; SKM records automatically by <strong>NRIC / Passport</strong>, <strong>Student ID</strong>, or <strong>Full Name</strong>. Supports English and Bahasa Melayu column headers (<span className="font-mono">No Matrik</span>, <span className="font-mono">No KP</span>, <span className="font-mono">Nama Pelajar</span>, <span className="font-mono">No Tel</span>, <span className="font-mono">Alamat</span>, <span className="font-mono">Penjaga / Waris</span>, <span className="font-mono">Kredit SPM</span>, <span className="font-mono">MySPIKE ID</span>, <span className="font-mono">Batch / Kohort</span>, <span className="font-mono">PP</span>, <span className="font-mono">Pembiayaan</span>, <span className="font-mono">Jumlah Pinjaman</span>, <span className="font-mono">Asrama</span>).
                  </p>
                </div>
                <FileSpreadsheet className="w-5 h-5 text-slate-700 shrink-0" />
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded px-3 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={overwriteExisting}
                  onChange={(e) => setOverwriteExisting(e.target.checked)}
                />
                <span>
                  Overwrite already-filled fields{' '}
                  <span className="font-normal text-slate-500">
                    (Unchecked by default — fills only blank or placeholder values such as &ldquo;UNREGISTERED&rdquo; or &ldquo;PARENT / GUARDIAN&rdquo;)
                  </span>
                </span>
              </label>

              <label className="flex flex-col items-center justify-center border-2 border-dashed border-slate-300 rounded-lg p-6 text-center hover:bg-slate-50 cursor-pointer">
                <Upload className="w-6 h-6 text-slate-500 mb-2" />
                <span className="text-xs font-medium text-slate-900">
                  {uploadingBulk
                    ? `Matching & Merging "${bulkFileName}"...`
                    : 'Click to upload Legacy Masterlist Excel / CSV (.xlsx, .xls, .csv)'}
                </span>
                <span className="text-[11px] text-slate-500 mt-1">
                  Currently comparing against {diplomaStudents.length} Diploma and {skmTrainees.length} SKM records
                </span>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  disabled={uploadingBulk}
                  onChange={handleBulkUploadFile}
                  className="hidden"
                />
              </label>
            </div>
          )}

          {bulkError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded flex items-center gap-2 text-xs text-rose-900">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{bulkError}</span>
            </div>
          )}

          {bulkMode === 'CREATE_NEW' && bulkResult && (
            <div className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    <span>Combined Import Summary — {bulkFileName}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs font-mono">
                    <span className="text-emerald-700 font-semibold">
                      Diploma Imported: {bulkResult.diplomaImported}
                    </span>
                    <span className="text-blue-700 font-semibold">
                      SKM Imported: {bulkResult.skmImported}
                    </span>
                    <span className={bulkResult.flaggedProfiles.length > 0 ? 'text-amber-700 font-semibold' : 'text-slate-500'}>
                      Flagged for Review / Follow-Up: {bulkResult.flaggedProfiles.length}
                    </span>
                    <span className={bulkResult.skippedRows.length > 0 ? 'text-rose-700 font-semibold' : 'text-slate-500'}>
                      Skipped: {bulkResult.skippedRows.length}
                    </span>
                  </div>
                </div>

                {bulkResult.skippedRows.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-y border-slate-200 text-left text-slate-600">
                          <th className="py-2 px-3 w-24">Excel Row</th>
                          <th className="py-2 px-3 w-40">Student ID</th>
                          <th className="py-2 px-3">Skip Reason</th>
                        </tr>
                      </thead>
                      <tbody>
                        {bulkResult.skippedRows.map((skip, i) => (
                          <tr key={i} className="border-b border-slate-100">
                            <td className="py-2 px-3 font-mono text-slate-700">Row {skip.rowNumber}</td>
                            <td className="py-2 px-3 font-mono font-medium text-slate-900">{skip.studentId}</td>
                            <td className="py-2 px-3 text-rose-700">{skip.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-xs text-emerald-800">
                    All rows passed validation and were routed cleanly to Firestore.
                  </p>
                )}
              </div>

              {bulkResult.flaggedProfiles.length > 0 && (
                <div className="bg-amber-50/70 border border-amber-200 rounded-lg p-5 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-amber-200 pb-2.5">
                    <div className="flex items-center gap-2 text-sm font-semibold text-amber-950">
                      <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Profiles Flagged for Review / Follow-Up ({bulkResult.flaggedProfiles.length})</span>
                    </div>
                    <span className="text-[11px] text-amber-900">
                      Filter &ldquo;Action Needed / Incomplete&rdquo; in Diploma or SKM Registry to verify programmes or complete missing contacts.
                    </span>
                  </div>
                  <div className="overflow-x-auto bg-white border border-amber-200 rounded">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="bg-amber-50 border-b border-amber-200 text-left text-amber-950">
                          <th className="py-2 px-3 w-20">Row</th>
                          <th className="py-2 px-3 w-24">Track</th>
                          <th className="py-2 px-3 w-36">Student ID</th>
                          <th className="py-2 px-3">Full Name</th>
                          <th className="py-2 px-3">Programme Review</th>
                          <th className="py-2 px-3">Missing Contact / Details</th>
                        </tr>
                      </thead>
                      <tbody>
                        {bulkResult.flaggedProfiles.map((fp, i) => (
                          <tr key={i} className="border-b border-amber-100 last:border-b-0">
                            <td className="py-2 px-3 font-mono text-slate-600">Row {fp.rowNumber}</td>
                            <td className="py-2 px-3 font-mono font-semibold text-slate-800">{fp.track}</td>
                            <td className="py-2 px-3 font-mono text-slate-900">{fp.studentId}</td>
                            <td className="py-2 px-3 font-medium text-slate-900">{fp.fullName}</td>
                            <td className="py-2 px-3">
                              {fp.programmeNeedsReview ? (
                                <div>
                                  <span className="font-mono font-semibold text-amber-900">
                                    {fp.programmeCode}
                                  </span>
                                  <div className="text-[11px] text-amber-800">
                                    {fp.programmeReviewNote || 'Verify Programme'}
                                  </div>
                                </div>
                              ) : (
                                <span className="font-mono text-slate-600">{fp.programmeCode} (OK)</span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-amber-900 font-medium">
                              {fp.missingFields.length > 0 ? fp.missingFields.join(', ') : '-'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {bulkMode === 'MERGE_MASTERLIST' && mergeResult && (
            <div className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    <span>Masterlist Merge Summary — {bulkFileName}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs font-mono">
                    <span className="text-emerald-700 font-semibold">
                      Matched &amp; Updated: {mergeResult.matchedUpdated}
                    </span>
                    <span className="text-slate-600 font-semibold">
                      Matched (No Changes): {mergeResult.matchedNoChanges}
                    </span>
                    <span className={mergeResult.unmatchedRows.length > 0 ? 'text-rose-700 font-semibold' : 'text-slate-500'}>
                      Unmatched / Skipped: {mergeResult.unmatchedRows.length}
                    </span>
                  </div>
                </div>

                {mergeResult.updatedDetails.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-y border-slate-200 text-left text-slate-600">
                          <th className="py-2 px-3 w-24">Track</th>
                          <th className="py-2 px-3 w-36">Student ID</th>
                          <th className="py-2 px-3">Full Name</th>
                          <th className="py-2 px-3">Fields Enriched / Updated</th>
                        </tr>
                      </thead>
                      <tbody>
                        {mergeResult.updatedDetails.map((item, i) => (
                          <tr key={`${item.studentId}_${i}`} className="border-b border-slate-100">
                            <td className="py-2 px-3 font-mono font-semibold text-slate-800">{item.track}</td>
                            <td className="py-2 px-3 font-mono text-slate-900">{item.studentId}</td>
                            <td className="py-2 px-3 font-medium text-slate-900">{item.fullName}</td>
                            <td className="py-2 px-3 text-emerald-800 font-medium">
                              {item.fieldsUpdated.join(', ')}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-xs text-slate-600">
                    No student profiles required updates from this file.
                  </p>
                )}
              </div>

              {mergeResult.unmatchedRows.length > 0 && (
                <div className="bg-rose-50/60 border border-rose-200 rounded-lg p-5 space-y-3">
                  <div className="flex items-center gap-2 text-sm font-semibold text-rose-950 border-b border-rose-200 pb-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>Unmatched or Skipped Rows ({mergeResult.unmatchedRows.length})</span>
                  </div>
                  <div className="overflow-x-auto bg-white border border-rose-200 rounded">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="bg-rose-50 border-b border-rose-200 text-left text-rose-950">
                          <th className="py-2 px-3 w-24">Excel Row</th>
                          <th className="py-2 px-3 w-40">ID / NRIC</th>
                          <th className="py-2 px-3">Name</th>
                          <th className="py-2 px-3">Reason</th>
                        </tr>
                      </thead>
                      <tbody>
                        {mergeResult.unmatchedRows.map((row, i) => (
                          <tr key={i} className="border-b border-rose-100 last:border-b-0">
                            <td className="py-2 px-3 font-mono text-slate-700">Row {row.rowNumber}</td>
                            <td className="py-2 px-3 font-mono text-slate-900">{row.identifier}</td>
                            <td className="py-2 px-3 font-medium text-slate-900">{row.name}</td>
                            <td className="py-2 px-3 text-rose-700">{row.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'FOLDER' && (
        <StudentFolderImportTab
          currentUser={currentUser}
          diplomaStudents={diplomaStudents}
          skmTrainees={skmTrainees}
          skmBatches={skmBatches}
          staffUsers={staffUsers}
          dipProgrammes={dipProgrammes}
          skmProgrammes={skmProgrammes}
          dipRegFee={dipRegFee}
          dipIncentiveName={dipIncentiveName}
          dipIncentiveAmt={dipIncentiveAmt}
          dipScheduleVer={dipScheduleVer}
          skmRegFee={skmRegFee}
          skmScheduleVer={skmScheduleVer}
          intakeSuggestions={intakeSuggestions}
          canRegisterDiploma={canRegisterDiploma}
          canRegisterSkm={canRegisterSkm}
          canManageDipLoan={canManageDipLoan}
          onRefresh={onRefresh}
          onOpenDocument={onOpenDocument}
          onOpenStudentProfile={onOpenStudentProfile}
        />
      )}
    </div>
  );
};
