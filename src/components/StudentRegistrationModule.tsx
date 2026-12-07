import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  RefreshCw,
  Upload,
  UserPlus,
  Users,
} from 'lucide-react';
import { DIPLOMA_PROGRAMMES_SEED, SKM_PROGRAMMES_SEED } from '../data/seedDefaults';
import {
  addMonthsISO,
  computeAge,
  formatRM,
  inferDobFromNric,
  inferGenderFromNric,
} from '../lib/formatters';
import { canEditDiplomaIntakeOrContact, canEditSkmIntakeOrContact } from '../lib/rbac';
import {
  CombinedUploadResult,
  exportCombinedUploadTemplate,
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
  SkmProgrammeRule,
  SkmTrainee,
  UserAccount,
} from '../types/gis';

interface StudentRegistrationModuleProps {
  currentUser: UserAccount;
  diplomaStudents: DiplomaStudent[];
  skmTrainees: SkmTrainee[];
  activeDipFee?: FeeScheduleConfig;
  activeSkmFee?: FeeScheduleConfig;
  activeCalendar?: AcademicCalendarConfig;
  onRefresh: () => Promise<void>;
  onOpenDocument: (track: 'DIPLOMA' | 'SKM', studentDocId: string, template: DocumentTemplateKey) => void;
}

type RegTab = 'SINGLE' | 'BULK';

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
  activeDipFee,
  activeSkmFee,
  activeCalendar,
  onRefresh,
  onOpenDocument,
}) => {
  const canRegisterDiploma = canEditDiplomaIntakeOrContact(currentUser.role);
  const canRegisterSkm = canEditSkmIntakeOrContact(currentUser.role);

  const dipProgrammes =
    (activeDipFee?.programmes as DiplomaProgrammeRule[] | undefined)?.length
      ? (activeDipFee?.programmes as DiplomaProgrammeRule[])
      : DIPLOMA_PROGRAMMES_SEED;
  const skmProgrammes =
    (activeSkmFee?.programmes as SkmProgrammeRule[] | undefined)?.length
      ? (activeSkmFee?.programmes as SkmProgrammeRule[])
      : SKM_PROGRAMMES_SEED;

  const dipRegFee = activeDipFee?.registrationFee ?? 2000;
  const dipIncentiveName = activeDipFee?.incentiveName || 'Biasiswa Sara Hidup';
  const dipIncentiveAmt = activeDipFee?.incentiveAmount ?? 4000;
  const dipScheduleVer = activeDipFee?.versionCode || 'GIS/SY/V-OCT25';

  const skmRegFee = activeSkmFee?.registrationFee ?? 1500;
  const skmScheduleVer = activeSkmFee?.versionCode || 'GIS/SY/V5- Ogos 2026';

  const [tab, setTab] = useState<RegTab>('SINGLE');
  const [track, setTrack] = useState<'DIPLOMA' | 'SKM'>(canRegisterDiploma ? 'DIPLOMA' : 'SKM');

  useEffect(() => {
    if (track === 'DIPLOMA' && !canRegisterDiploma && canRegisterSkm) {
      setTrack('SKM');
    } else if (track === 'SKM' && !canRegisterSkm && canRegisterDiploma) {
      setTrack('DIPLOMA');
    }
  }, [track, canRegisterDiploma, canRegisterSkm]);

  // Shared Intake State
  const [studentId, setStudentId] = useState<string>(() =>
    generateSuggestedStudentId(canRegisterDiploma ? 'DIPLOMA' : 'SKM', canRegisterDiploma ? dipProgrammes[0].shortCode : skmProgrammes[0].code)
  );
  const [fullName, setFullName] = useState('');
  const [nricOrPassport, setNricOrPassport] = useState('');
  const [gender, setGender] = useState<'MALE' | 'FEMALE'>('MALE');
  const [dob, setDob] = useState('');
  const [nationality, setNationality] = useState('Malaysian');
  const [race, setRace] = useState('Melayu');
  const [religion, setReligion] = useState('Islam');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [homeAddress, setHomeAddress] = useState('');
  const [hostelStatus, setHostelStatus] = useState<HostelInfo['status']>('OWN_ACCOMMODATION');

  // Shared Guardian State
  const [guardianName, setGuardianName] = useState('');
  const [guardianNric, setGuardianNric] = useState('');
  const [guardianRel, setGuardianRel] = useState('Father');
  const [guardianPhone, setGuardianPhone] = useState('');
  const [guardianHomePhone, setGuardianHomePhone] = useState('');
  const [guardianEmail, setGuardianEmail] = useState('');
  const [guardianAddress, setGuardianAddress] = useState('');

  // Diploma-Specific State
  const [dipProgCode, setDipProgCode] = useState(dipProgrammes[0]?.shortCode || 'DBA');
  const [idSuffix, setIdSuffix] = useState('/31');
  const [intakeSession, setIntakeSession] = useState('APRIL 2026');
  const [dipDateStart, setDipDateStart] = useState('2026-04-20');
  const [spmCredits, setSpmCredits] = useState<number>(3);
  const [dipFundingMode, setDipFundingMode] = useState<DiplomaStudent['fundingMode']>('PTPTN');
  const [approvedLoanAmount, setApprovedLoanAmount] = useState<number>(0);

  // SKM-Specific State
  const [skmProgCode, setSkmProgCode] = useState(skmProgrammes[0]?.code || 'S1');
  const [skmIntakeYear, setSkmIntakeYear] = useState<number>(new Date().getFullYear());
  const [batchNumber, setBatchNumber] = useState('7th Batch');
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

  // Bulk Upload State
  const [uploadingBulk, setUploadingBulk] = useState(false);
  const [bulkResult, setBulkResult] = useState<CombinedUploadResult | null>(null);
  const [bulkFileName, setBulkFileName] = useState('');
  const [bulkError, setBulkError] = useState('');

  const selectedDipProg =
    dipProgrammes.find((p) => p.shortCode === dipProgCode) || dipProgrammes[0];
  const selectedSkmProg =
    skmProgrammes.find((p) => p.code === skmProgCode) || skmProgrammes[0];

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
    setGuardianName('');
    setGuardianNric('');
    setGuardianPhone('');
    setGuardianHomePhone('');
    setGuardianEmail('');
    setGuardianAddress('');
    setMyspikeId('');
    setOkuStatus('NO');
    setOkuDetails('');
    setApprovedLoanAmount(0);
  };

  const handleSingleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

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
    if (!guardianName.trim()) {
      setErrorMsg('Guardian Name is required for official intake documents.');
      return;
    }

    if (track === 'DIPLOMA') {
      if (!canRegisterDiploma) {
        setErrorMsg('Your current role does not have permission to register Diploma students.');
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
          phone: phone.trim(),
          email: email.trim(),
          homeAddress: homeAddress.trim(),
          spmCredits,
          programmeCode: selectedDipProg.shortCode,
          programmeName: selectedDipProg.name,
          mqaCode: selectedDipProg.mqaCode,
          intakeSession: intakeSession.trim() || 'APRIL 2026',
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
            phone: guardianPhone.trim(),
            homePhone: guardianHomePhone.trim(),
            email: guardianEmail.trim(),
            address: guardianAddress.trim() || homeAddress.trim(),
          },
          fundingMode: dipFundingMode,
          ptptnStatus: dipFundingMode === 'PTPTN' ? 'NEW' : 'INACTIVE',
          approvedLoanAmount: dipFundingMode === 'PTPTN' ? approvedLoanAmount : 0,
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
          phone: phone.trim(),
          email: email.trim(),
          homeAddress: homeAddress.trim(),
          programmeCode: selectedSkmProg.code,
          programmeName: selectedSkmProg.name,
          nossCode: selectedSkmProg.nossCode,
          tahap: selectedSkmProg.tahap,
          intakeYear: skmIntakeYear,
          batchNumber: batchNumber.trim() || '7th Batch',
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
            name: guardianName.trim().toUpperCase(),
            nric: guardianNric.trim(),
            relationship: guardianRel.trim() || 'Parent',
            phone: guardianPhone.trim(),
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
    setBulkFileName(file.name);

    try {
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
      });

      if (result.diplomaImported + result.skmImported > 0) {
        await logAuditAction({
          actorUid: currentUser.uid,
          actorEmail: currentUser.email,
          actorRole: currentUser.role,
          action: 'BULK_COMBINED_IMPORT',
          targetCollection: 'students_diploma,students_skm',
          targetId: file.name.slice(0, 120),
          summary: `Combined upload "${file.name}": ${result.diplomaImported} Diploma, ${result.skmImported} SKM imported (${result.skippedRows.length} skipped).`,
        });
        await onRefresh();
      }

      setBulkResult(result);
    } catch (err) {
      setBulkError(err instanceof Error ? err.message : 'Failed to process combined spreadsheet.');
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
            Unified intake counter for Diploma (MQA) and SKM (JPK) applicants — single entry or combined Excel upload.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md self-start">
          <button
            type="button"
            onClick={() => setTab('SINGLE')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
              tab === 'SINGLE' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" /> Single Student Registration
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

          {errorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded flex items-center gap-2 text-xs text-rose-900">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <form onSubmit={handleSingleSubmit} className="space-y-5">
            {/* Track Selector */}
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">1. Programme Track Selection</h2>
                  <p className="text-xs text-slate-500">
                    Shared identity and guardian details remain intact when switching between Diploma and SKM.
                  </p>
                </div>
                <div className="flex items-center gap-2">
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

              {/* Shared Identity & Contact Fields */}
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
                    NRIC / Passport * {applicantAge > 0 && <span className="text-slate-500 font-normal">(Age: {applicantAge})</span>}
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
                  <label className="block font-medium text-slate-700 mb-1">Full Name (As Per NRIC / Passport) *</label>
                  <input
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value.toUpperCase())}
                    placeholder="FULL NAME IN BLOCK LETTERS"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                  />
                </div>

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
                  <label className="block font-medium text-slate-700 mb-1">Mobile Phone</label>
                  <input
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="01X-XXXXXXX"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                  />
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
              </div>
            </div>

            {/* Track-Specific Academic Section */}
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                <h2 className="text-sm font-semibold text-slate-900">
                  2. {track === 'DIPLOMA' ? 'Diploma Programme & SPM Entry Rules' : 'SKM Programme, X+Y Timeline & Eligibility'}
                </h2>
                <span className="text-[11px] font-mono text-slate-500">
                  Schedule: {track === 'DIPLOMA' ? dipScheduleVer : skmScheduleVer}
                </span>
              </div>

              {track === 'DIPLOMA' ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                    <div className="sm:col-span-2">
                      <label className="block font-medium text-slate-700 mb-1">Diploma Programme (D1–D7) *</label>
                      <select
                        value={dipProgCode}
                        onChange={(e) => setDipProgCode(e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                      >
                        {dipProgrammes.map((p) => (
                          <option key={p.shortCode} value={p.shortCode}>
                            {p.code} ({p.shortCode}) — {p.name}
                          </option>
                        ))}
                      </select>
                    </div>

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
                      <label className="block font-medium text-slate-700 mb-1">SPM Credits (&ge; 3) *</label>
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

                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Intake Session *</label>
                      <input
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
                      <label className="block font-medium text-slate-700 mb-1">Date Start</label>
                      <input
                        type="date"
                        value={dipDateStart}
                        onChange={(e) => setDipDateStart(e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                      />
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Expected End ({selectedDipProg.semesters} sems)</label>
                      <input
                        type="date"
                        readOnly
                        value={computedDipEnd}
                        className="w-full px-2.5 py-1.5 border border-slate-200 rounded font-mono bg-slate-50 text-slate-600"
                      />
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 mb-1">MQA Accreditation Code</label>
                      <input
                        readOnly
                        value={selectedDipProg.mqaCode}
                        className="w-full px-2.5 py-1.5 border border-slate-200 rounded font-mono bg-slate-50 text-slate-600"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-slate-50 border border-slate-200 rounded p-3">
                    <div>
                      <div className="text-slate-500">Registration Fee</div>
                      <div className="font-mono font-semibold text-slate-900">{formatRM(dipRegFee)}</div>
                    </div>
                    <div>
                      <div className="text-slate-500">Promo Tuition</div>
                      <div className="font-mono font-semibold text-slate-900">{formatRM(selectedDipProg.promoTuition)}</div>
                    </div>
                    <div>
                      <div className="text-slate-500">Uniform / Kit</div>
                      <div className="font-mono font-semibold text-slate-900">{formatRM(selectedDipProg.uniformFee)}</div>
                    </div>
                    <div>
                      <div className="text-slate-500">{dipIncentiveName}</div>
                      <div className="font-mono font-semibold text-emerald-700">{formatRM(dipIncentiveAmt)}</div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                    <div className="sm:col-span-2">
                      <label className="block font-medium text-slate-700 mb-1">SKM Programme (S1–S10) *</label>
                      <select
                        value={skmProgCode}
                        onChange={(e) => setSkmProgCode(e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                      >
                        {skmProgrammes.map((p) => (
                          <option key={p.code} value={p.code}>
                            {p.code} — {p.name} ({p.classroomMonths}+{p.liMonths} mos)
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Intake Year</label>
                      <input
                        type="number"
                        min={2020}
                        max={2040}
                        value={skmIntakeYear}
                        onChange={(e) => setSkmIntakeYear(Number(e.target.value))}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                      />
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Batch *</label>
                      <input
                        required
                        value={batchNumber}
                        onChange={(e) => setBatchNumber(e.target.value)}
                        placeholder="e.g. 7th Batch"
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                      />
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Date Start *</label>
                      <input
                        type="date"
                        required
                        value={skmDateStart}
                        onChange={(e) => setSkmDateStart(e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                      />
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        LI Start (+{selectedSkmProg.classroomMonths} mos)
                      </label>
                      <input
                        type="date"
                        readOnly
                        value={computedLiStart}
                        className="w-full px-2.5 py-1.5 border border-slate-200 rounded font-mono bg-slate-50 text-slate-600"
                      />
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        Projected End (+{selectedSkmProg.classroomMonths + selectedSkmProg.liMonths} mos)
                      </label>
                      <input
                        type="date"
                        readOnly
                        value={computedSkmEnd}
                        className="w-full px-2.5 py-1.5 border border-slate-200 rounded font-mono bg-slate-50 text-slate-600"
                      />
                    </div>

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
                      <label className="block font-medium text-slate-700 mb-1">MySPIKE ID (Optional)</label>
                      <input
                        value={myspikeId}
                        onChange={(e) => setMyspikeId(e.target.value)}
                        placeholder="Leave blank if unregistered"
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                      />
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        OKU Eligibility {selectedSkmProg.requireNonOku ? '(Non-OKU Only)' : ''}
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

                    <div className="sm:col-span-2">
                      <label className="block font-medium text-slate-700 mb-1">OKU Condition Details</label>
                      <input
                        value={okuDetails}
                        onChange={(e) => setOkuDetails(e.target.value)}
                        placeholder={okuStatus === 'YES' ? 'Required: specify OKU category/details' : 'Not applicable'}
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-slate-50 border border-slate-200 rounded p-3">
                    <div>
                      <div className="text-slate-500">Registration Fee</div>
                      <div className="font-mono font-semibold text-slate-900">{formatRM(skmRegFee)}</div>
                    </div>
                    <div>
                      <div className="text-slate-500">SKM Tuition Fee</div>
                      <div className="font-mono font-semibold text-slate-900">{formatRM(selectedSkmProg.tuitionFee)}</div>
                    </div>
                    <div>
                      <div className="text-slate-500">Uniform / Kit</div>
                      <div className="font-mono font-semibold text-slate-900">{formatRM(selectedSkmProg.uniformFee)}</div>
                    </div>
                    <div>
                      <div className="text-slate-500">Entry Gate</div>
                      <div className="font-medium text-slate-900">
                        Min Age &ge; {selectedSkmProg.minAge} {selectedSkmProg.requireNonOku ? '· Non-OKU' : ''}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Guardian, Hostel & Funding Section */}
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <h2 className="text-sm font-semibold text-slate-900 border-b border-slate-200 pb-2">
                3. Guardian Details, Hostel &amp; Funding Mode
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">Guardian / Parent Full Name *</label>
                  <input
                    required
                    value={guardianName}
                    onChange={(e) => setGuardianName(e.target.value.toUpperCase())}
                    placeholder="PARENT / GUARDIAN NAME"
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded"
                  />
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
                  <label className="block font-medium text-slate-700 mb-1">Relationship</label>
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

                {track === 'DIPLOMA' ? (
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Diploma Funding Mode</label>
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
                ) : (
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">SKM Funding Mode</label>
                    <select
                      value={ptpkStatus}
                      onChange={(e) => setPtpkStatus(e.target.value as 'PTPK' | 'CASH')}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                    >
                      <option value="PTPK">PTPK Loan</option>
                      <option value="CASH">Cash / Self-Finance</option>
                    </select>
                  </div>
                )}

                {track === 'DIPLOMA' && dipFundingMode === 'PTPTN' && (
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Approved PTPTN Loan (RM)</label>
                    <input
                      type="number"
                      min={0}
                      value={approvedLoanAmount}
                      onChange={(e) => setApprovedLoanAmount(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                    />
                  </div>
                )}
              </div>

              <div className="flex justify-end pt-3 border-t border-slate-200">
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
            </div>
          </form>
        </div>
      )}

      {tab === 'BULK' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Step 1: Download Template */}
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Step 1: Download Combined Excel Template</h2>
                  <p className="text-xs text-slate-600 mt-1">
                    Includes unified columns for both Diploma and SKM rows, 2 pre-filled examples, and a full Programme Codes &amp; Guide sheet.
                  </p>
                </div>
                <FileSpreadsheet className="w-5 h-5 text-slate-700 shrink-0" />
              </div>
              <div className="text-xs text-slate-600 space-y-1.5">
                <div>
                  <strong className="text-slate-900">Sheet 1 — Combined Student Registration:</strong> Mix{' '}
                  <span className="font-mono">DIPLOMA</span> and <span className="font-mono">SKM</span> rows in one file.
                </div>
                <div>
                  <strong className="text-slate-900">Sheet 2 — Programme Codes &amp; Guide:</strong> Valid{' '}
                  <span className="font-mono">D1–D7</span> ({dipProgrammes.map((d) => d.shortCode).join(', ')}) and{' '}
                  <span className="font-mono">S1–S10</span> codes with age, OKU, and SPM entry rules.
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
                    Rows are validated against SPM credits, SKM minimum age/Non-OKU rules, and duplicate IDs before routing into{' '}
                    <span className="font-mono">students_diploma</span> and <span className="font-mono">students_skm</span>.
                  </p>
                </div>
                <Upload className="w-5 h-5 text-slate-700 shrink-0" />
              </div>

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
                  {canRegisterSkm ? 'SKM' : ''}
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

          {bulkError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded flex items-center gap-2 text-xs text-rose-900">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{bulkError}</span>
            </div>
          )}

          {bulkResult && (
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
                  <span className={bulkResult.skippedRows.length > 0 ? 'text-amber-700 font-semibold' : 'text-slate-500'}>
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
          )}
        </div>
      )}
    </div>
  );
};
