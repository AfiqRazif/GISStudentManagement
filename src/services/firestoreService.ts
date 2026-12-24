import { User as FirebaseUser } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import {
  buildDemoDiplomaStudents,
  buildDemoSkmTrainees,
  DEFAULT_ACADEMIC_CALENDAR,
  DEFAULT_DIPLOMA_FEE_SCHEDULE,
  DEFAULT_INSTITUTIONAL_SETTINGS,
  DEFAULT_REF_COUNTERS,
  DEFAULT_SKM_FEE_SCHEDULE,
} from '../data/seedDefaults';
import {
  compressImageToFirestoreMaxBytes,
  convertLargePdfToCompressedPageFiles,
} from '../lib/fileCompressor';
import { auth, db, handleFirestoreError, OperationType, storage } from '../lib/firebase';
import {
  AcademicCalendarConfig,
  AuditLog,
  DiplomaProgrammeRule,
  DiplomaStudent,
  FeeScheduleConfig,
  InstitutionalSettings,
  PaymentTransaction,
  RefCounterKey,
  RefCounters,
  SkmCohortBatch,
  SkmProgrammeRule,
  SkmTrainee,
  StudentDocumentAttachment,
  UserAccount,
  UserRole,
} from '../types/gis';

const MASTER_ADMIN_EMAIL = 'afiqjacksonmusic@gmail.com';

const VALID_USER_ROLES: UserRole[] = [
  'MASTER_ADMIN',
  'DIPLOMA_ADMIN',
  'SKM_ADMIN',
  'SKM_COORDINATOR',
  'PP',
  'LECTURER',
  'FRONT_OFFICE',
];
const VALID_USER_STATUSES: Array<'ACTIVE' | 'DISABLED'> = ['ACTIVE', 'DISABLED'];

export async function ensureUserProfile(firebaseUser: FirebaseUser): Promise<UserAccount> {
  const path = `users/${firebaseUser.uid}`;
  try {
    const userRef = doc(db, 'users', firebaseUser.uid);
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      const existingData = snap.data() as UserAccount;
      const rawRole = existingData.role as unknown;
      const rawStatus = existingData.status as unknown;
      const normalizedRole = typeof rawRole === 'string' ? rawRole.trim().toUpperCase() : '';
      const normalizedStatus = typeof rawStatus === 'string' ? rawStatus.trim().toUpperCase() : '';

      const roleNeedsFix = typeof rawRole === 'string' && normalizedRole !== rawRole;
      const statusNeedsFix = typeof rawStatus === 'string' && normalizedStatus !== rawStatus;

      if (roleNeedsFix || statusNeedsFix) {
        const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
        const canWriteRole = roleNeedsFix && VALID_USER_ROLES.includes(normalizedRole as UserRole);
        const canWriteStatus =
          statusNeedsFix && VALID_USER_STATUSES.includes(normalizedStatus as 'ACTIVE' | 'DISABLED');

        if (canWriteRole) patch.role = normalizedRole;
        if (canWriteStatus) patch.status = normalizedStatus;

        if (canWriteRole || canWriteStatus) {
          try {
            await updateDoc(userRef, patch);
          } catch (normErr) {
            console.warn(
              `Could not persist normalized role/status for ${path} (likely requires MASTER_ADMIN):`,
              normErr
            );
          }
        }

        return {
          ...existingData,
          role: canWriteRole ? (normalizedRole as UserRole) : existingData.role,
          status: canWriteStatus
            ? (normalizedStatus as 'ACTIVE' | 'DISABLED')
            : existingData.status,
        };
      }

      return existingData;
    }

    const isBootstrap = firebaseUser.email?.toLowerCase() === MASTER_ADMIN_EMAIL && firebaseUser.emailVerified;
    const assignedRole: UserRole = isBootstrap ? 'MASTER_ADMIN' : 'FRONT_OFFICE';
    const newProfile: UserAccount = {
      uid: firebaseUser.uid,
      email: firebaseUser.email || '',
      displayName: firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'GIS Staff',
      role: assignedRole,
      assignedProgrammes: [],
      assignedBatches: [],
      status: 'ACTIVE',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    await setDoc(userRef, newProfile);
    return newProfile;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchAllUsers(): Promise<UserAccount[]> {
  const path = 'users';
  try {
    const q = query(collection(db, path), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as UserAccount);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchLiveUserProfile(uid: string): Promise<UserAccount | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    return snap.exists() ? (snap.data() as UserAccount) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function checkStudentDocExists(
  collectionName: 'students_diploma' | 'students_skm',
  docId: string
): Promise<boolean> {
  const path = `${collectionName}/${docId}`;
  try {
    const snap = await getDoc(doc(db, collectionName, docId));
    return snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function updateUserAccountRole(
  uid: string,
  updates: Pick<UserAccount, 'role' | 'status' | 'assignedProgrammes' | 'assignedBatches'>
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchInstitutionalSettings(): Promise<InstitutionalSettings> {
  const path = 'settings/institutional';
  try {
    const snap = await getDoc(doc(db, 'settings', 'institutional'));
    if (snap.exists()) {
      return snap.data() as InstitutionalSettings;
    }
    return DEFAULT_INSTITUTIONAL_SETTINGS;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveInstitutionalSettings(
  settings: InstitutionalSettings,
  actorUid: string
): Promise<void> {
  const path = 'settings/institutional';
  try {
    await setDoc(doc(db, 'settings', 'institutional'), {
      ...settings,
      docType: 'INSTITUTIONAL',
      updatedBy: actorUid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchRefCounters(): Promise<RefCounters> {
  const path = 'settings/refCounters';
  try {
    const snap = await getDoc(doc(db, 'settings', 'refCounters'));
    if (snap.exists()) {
      return snap.data() as RefCounters;
    }
    return DEFAULT_REF_COUNTERS;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function allocateReferenceNumber(counterKey: RefCounterKey, trackOrTemplate?: string): Promise<string> {
  const path = 'settings/refCounters';
  try {
    const nextNum = await runTransaction(db, async (tx) => {
      const refDoc = doc(db, 'settings', 'refCounters');
      const snap = await tx.get(refDoc);
      const current = snap.exists() ? (snap.data() as RefCounters) : { ...DEFAULT_REF_COUNTERS };
      const val = (current[counterKey] ?? 0) + 1;
      const nextCounters: RefCounters = {
        ...DEFAULT_REF_COUNTERS,
        ...current,
        [counterKey]: val,
        docType: 'REF_COUNTERS',
        updatedAt: serverTimestamp(),
      };
      if (snap.exists()) {
        tx.update(refDoc, { [counterKey]: val, updatedAt: serverTimestamp() });
      } else {
        tx.set(refDoc, nextCounters);
      }
      return val;
    });

    const year = new Date().getFullYear();
    const pad3 = String(nextNum).padStart(3, '0');
    const pad4 = String(nextNum).padStart(4, '0');

    switch (counterKey) {
      case 'OL_DIPLOMA':
        return `GIS/SR/OL/DIPLOMA-${pad3}(${year})`;
      case 'OL_SKM':
        return `GIS/SR/OL/SKM-${pad4}[${year}]`;
      case 'NOTF_DIP':
        return `NOTF-DIP/${year}/${pad4}`;
      case 'NOTF_SKM':
        return `NOTF-SKM/${year}/${pad4}`;
      case 'DIP001':
        return `GIS/DIP001/${year}-${pad4}`;
      case 'PENGESAHAN_DIP':
        return `GIS/HEP/PENGESAHANPELAJAR/DIP/${year}-${pad3}`;
      case 'PENGESAHAN_SKM':
        return `GIS/HEP/PENGESAHANPELAJAR/SKM/${year}-${pad3}`;
      case 'COMPLETION_DIP':
        return `GIS/HEP/STUDYCOMPLETION/DIPLOMA/${year}-${pad3}`;
      case 'COMPLETION_SKM':
        return `GIS/HEP/STUDYCOMPLETION/SKM/${year}-${pad3}`;
      case 'QUIT':
        return `GIS/SR01/QUIT${year}-${pad3}`;
      case 'RECEIPT':
        return `GIS/RCP/${year}/${pad4}${trackOrTemplate ? `-${trackOrTemplate}` : ''}`;
      default:
        return `GIS/REF/${year}/${pad4}`;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchAcademicCalendars(): Promise<AcademicCalendarConfig[]> {
  const path = 'config_academic_calendars';
  try {
    const q = query(collection(db, path), limit(25));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ ...(d.data() as AcademicCalendarConfig), id: d.id }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function publishAcademicCalendar(
  calendar: Omit<AcademicCalendarConfig, 'createdAt' | 'updatedAt'>
): Promise<void> {
  const path = `config_academic_calendars/${calendar.id}`;
  try {
    await setDoc(doc(db, 'config_academic_calendars', calendar.id), {
      academicYear: calendar.academicYear,
      issuedDate: calendar.issuedDate,
      versionTag: calendar.versionTag,
      isActive: calendar.isActive,
      semesters: calendar.semesters.slice(0, 12),
      createdBy: calendar.createdBy,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchFeeSchedules(): Promise<FeeScheduleConfig[]> {
  const path = 'config_fee_schedules';
  try {
    const q = query(collection(db, path), limit(30));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ ...(d.data() as FeeScheduleConfig), id: d.id }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function publishFeeSchedule(
  schedule: Omit<FeeScheduleConfig, 'createdAt' | 'updatedAt'>
): Promise<void> {
  const path = `config_fee_schedules/${schedule.id}`;
  try {
    await setDoc(doc(db, 'config_fee_schedules', schedule.id), {
      track: schedule.track,
      versionCode: schedule.versionCode,
      effectiveLabel: schedule.effectiveLabel,
      registrationFee: schedule.registrationFee,
      incentiveName: schedule.incentiveName,
      incentiveAmount: schedule.incentiveAmount,
      incentiveNotes: schedule.incentiveNotes,
      isActive: schedule.isActive,
      programmes: schedule.programmes.slice(0, 50),
      createdBy: schedule.createdBy,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateFeeScheduleProgrammes(
  scheduleId: string,
  programmes: Array<DiplomaProgrammeRule | SkmProgrammeRule>
): Promise<void> {
  const path = `config_fee_schedules/${scheduleId}`;
  try {
    await updateDoc(doc(db, 'config_fee_schedules', scheduleId), {
      programmes: programmes.slice(0, 50),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchDiplomaStudents(): Promise<DiplomaStudent[]> {
  const path = 'students_diploma';
  try {
    const q = query(collection(db, path), limit(500));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ ...(d.data() as DiplomaStudent), id: d.id }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchDiplomaStudentById(docId: string): Promise<DiplomaStudent | null> {
  const path = `students_diploma/${docId}`;
  try {
    const snap = await getDoc(doc(db, 'students_diploma', docId));
    if (!snap.exists()) return null;
    return { ...(snap.data() as DiplomaStudent), id: snap.id };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

function stripUndefinedFields<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (val !== undefined) {
      clean[key] = val;
    }
  }
  return clean;
}

function isPermissionDeniedError(error: unknown): boolean {
  const code = typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code?: unknown }).code ?? '')
    : '';
  const msg = error instanceof Error ? error.message : String(error ?? '');
  const combined = `${code} ${msg}`.toLowerCase();
  return combined.includes('permission-denied') || combined.includes('missing or insufficient permissions');
}

function formatDiagValue(val: unknown): string {
  if (typeof val === 'number' && Number.isNaN(val)) return 'NaN';
  if (val === undefined) return 'undefined';
  if (val === null) return 'null';
  if (typeof val === 'string') return val.length > 48 ? `"${val.slice(0, 48)}..." (len ${val.length})` : `"${val}"`;
  if (Array.isArray(val)) return `Array(len ${val.length})`;
  if (typeof val === 'object') return `Object(${Object.keys(val as Record<string, unknown>).length} keys)`;
  return String(val);
}

const DOC_CHECKLIST_KEYS = [
  'passportPhotos3', 'studentIc3', 'parentIc2', 'guarantorIc2',
  'birthCert2', 'academicCert2', 'schoolLeavingCert2', 'kokurikulumCert1',
  'parentGuarantorPayslip1', 'utilityBillSkm1', 'sspnStatementDip1',
  'cimbStatementPtpk1', 'cimbStatementPtptn1', 'attachments',
];

function ruleIssue(key: string, val: unknown, reason?: string): string {
  const base = `[Rule violation on field "${key}": got ${formatDiagValue(val)}`;
  return reason ? `${base} — ${reason}]` : `${base}]`;
}

function validateChecklistDiagnostics(dc: unknown, issues: string[]): void {
  if (!dc || typeof dc !== 'object' || Array.isArray(dc)) {
    issues.push(ruleIssue('documentChecklist', dc, 'expected map'));
    return;
  }
  const map = dc as Record<string, unknown>;
  for (const key of DOC_CHECKLIST_KEYS) {
    if (!(key in map)) {
      issues.push(ruleIssue(`documentChecklist.${key}`, undefined, 'missing required key'));
    } else if (key === 'attachments') {
      if (!Array.isArray(map[key]) || map[key].length > 30) {
        issues.push(ruleIssue('documentChecklist.attachments', map[key], 'expected list <= 30'));
      }
    } else if (typeof map[key] !== 'boolean') {
      issues.push(ruleIssue(`documentChecklist.${key}`, map[key], 'expected boolean'));
    }
  }
  for (const key of Object.keys(map)) {
    if (!DOC_CHECKLIST_KEYS.includes(key)) {
      issues.push(ruleIssue(`documentChecklist.${key}`, map[key], 'unexpected key'));
    }
  }
}

function checkBoundedString(
  data: Record<string, unknown>,
  key: string,
  maxLen: number,
  requiredNonEmpty: boolean,
  issues: string[]
): void {
  const val = data[key];
  if (typeof val !== 'string') {
    issues.push(ruleIssue(key, val, 'expected string'));
    return;
  }
  if (requiredNonEmpty && val.length === 0) {
    issues.push(ruleIssue(key, val, 'must be non-empty'));
  }
  if (val.length > maxLen) {
    issues.push(ruleIssue(key, val, `length ${val.length} > max ${maxLen}`));
  }
}

function checkNumberRange(
  data: Record<string, unknown>,
  key: string,
  min: number,
  max: number | null,
  mustBeInt: boolean,
  issues: string[]
): void {
  const val = data[key];
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    issues.push(ruleIssue(key, val, 'expected finite number'));
    return;
  }
  if (mustBeInt && !Number.isInteger(val)) {
    issues.push(ruleIssue(key, val, 'expected integer'));
  }
  if (val < min) {
    issues.push(ruleIssue(key, val, `must be >= ${min}`));
  }
  if (max !== null && val > max) {
    issues.push(ruleIssue(key, val, `must be <= ${max}`));
  }
}

function checkEnum(
  data: Record<string, unknown>,
  key: string,
  allowed: string[],
  issues: string[]
): void {
  const val = data[key];
  if (typeof val !== 'string' || !allowed.includes(val)) {
    issues.push(ruleIssue(key, val, `allowed: ${allowed.join('|')}`));
  }
}

function diagnoseDiplomaStudentRuleViolations(
  data: Record<string, unknown>,
  docId: string,
  isNew: boolean,
  authUid?: string
): string[] {
  const issues: string[] = [];
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(docId)) {
    issues.push(ruleIssue('docId', docId, 'invalid ID pattern/length'));
  }

  const requiredKeys = [
    'studentId', 'idSuffix', 'fullName', 'nricOrPassport', 'gender',
    'dob', 'nationality', 'race', 'religion', 'okuStatus',
    'phone', 'email', 'homeAddress', 'spmCredits',
    'programmeCode', 'programmeName', 'mqaCode', 'intakeSession',
    'dateStart', 'expectedEndDate', 'currentPart', 'academicStatus',
    'eiptsSyncStatus', 'feeScheduleVersion', 'guardian', 'fundingMode',
    'ptptnStatus', 'approvedLoanAmount', 'scholarshipName', 'scholarshipAmount',
    'balances', 'appeals', 'hostel', 'subjects', 'createdBy',
  ];
  const allowedKeys = [
    ...requiredKeys,
    'priorCumulativeCredits', 'priorCumulativeQualityPoints', 'documentChecklist', 'quitInfo',
    'programmeNeedsReview', 'programmeReviewNote',
  ];

  for (const key of requiredKeys) {
    if (!(key in data)) issues.push(ruleIssue(key, undefined, 'missing required key'));
  }
  for (const key of Object.keys(data)) {
    if (!allowedKeys.includes(key)) issues.push(ruleIssue(key, data[key], 'unexpected key'));
  }

  checkBoundedString(data, 'studentId', 40, true, issues);
  checkBoundedString(data, 'idSuffix', 16, false, issues);
  checkBoundedString(data, 'fullName', 160, true, issues);
  checkBoundedString(data, 'nricOrPassport', 40, true, issues);
  checkEnum(data, 'gender', ['MALE', 'FEMALE'], issues);
  checkBoundedString(data, 'dob', 24, false, issues);
  checkBoundedString(data, 'nationality', 60, false, issues);
  checkBoundedString(data, 'race', 40, false, issues);
  checkBoundedString(data, 'religion', 40, false, issues);
  checkEnum(data, 'okuStatus', ['NO', 'YES'], issues);
  checkBoundedString(data, 'phone', 40, false, issues);
  checkBoundedString(data, 'email', 160, false, issues);
  checkBoundedString(data, 'homeAddress', 400, false, issues);
  checkNumberRange(data, 'spmCredits', 0, 20, true, issues);
  checkBoundedString(data, 'programmeCode', 60, false, issues);
  checkBoundedString(data, 'programmeName', 250, false, issues);
  checkBoundedString(data, 'mqaCode', 80, false, issues);
  checkBoundedString(data, 'intakeSession', 60, false, issues);
  checkBoundedString(data, 'dateStart', 40, false, issues);
  checkBoundedString(data, 'expectedEndDate', 40, false, issues);
  checkNumberRange(data, 'currentPart', 1, 11, true, issues);
  checkEnum(data, 'academicStatus', ['MIGRATION_STAGING', 'ACTIVE_GIS', 'ACTIVE_PRACTICAL', 'COMPLETED_PRACTICAL', 'DEFERRED', 'ITQ', 'QUIT', 'MIA', 'COMPLETED'], issues);
  checkEnum(data, 'eiptsSyncStatus', ['SYNCED', 'PENDING_QUARTERLY_UPDATE'], issues);
  checkBoundedString(data, 'feeScheduleVersion', 120, false, issues);
  checkEnum(data, 'fundingMode', ['PTPTN', 'CASH_FULL', 'CASH_INSTALLMENT', 'SPONSORED'], issues);
  checkEnum(data, 'ptptnStatus', ['NEW', 'EXISTING', 'FULLY_RECEIVED', 'FAILED', 'INACTIVE'], issues);
  checkNumberRange(data, 'approvedLoanAmount', 0, null, false, issues);
  checkBoundedString(data, 'scholarshipName', 120, false, issues);
  checkNumberRange(data, 'scholarshipAmount', 0, null, false, issues);
  for (const mapKey of ['guardian', 'balances', 'appeals', 'hostel']) {
    if (!data[mapKey] || typeof data[mapKey] !== 'object' || Array.isArray(data[mapKey])) {
      issues.push(ruleIssue(mapKey, data[mapKey], 'expected map'));
    }
  }
  if (!Array.isArray(data.subjects) || data.subjects.length > 40) {
    issues.push(ruleIssue('subjects', data.subjects, 'expected list <= 40'));
  }
  if ('documentChecklist' in data) validateChecklistDiagnostics(data.documentChecklist, issues);
  if ('programmeNeedsReview' in data && typeof data.programmeNeedsReview !== 'boolean') {
    issues.push(ruleIssue('programmeNeedsReview', data.programmeNeedsReview, 'expected boolean'));
  }
  if ('programmeReviewNote' in data) checkBoundedString(data, 'programmeReviewNote', 300, false, issues);
  checkBoundedString(data, 'createdBy', 128, true, issues);
  if (isNew && authUid && data.createdBy !== authUid) {
    issues.push(ruleIssue('createdBy', data.createdBy, `must equal auth.currentUser.uid "${authUid}"`));
  }

  return issues;
}

function diagnoseSkmTraineeRuleViolations(
  data: Record<string, unknown>,
  docId: string,
  isNew: boolean,
  authUid?: string
): string[] {
  const issues: string[] = [];
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(docId)) {
    issues.push(ruleIssue('docId', docId, 'invalid ID pattern/length'));
  }

  const requiredKeys = [
    'studentId', 'myspikeId', 'myspikeStatus', 'fullName', 'nricOrPassport',
    'gender', 'dob', 'race', 'academicQual', 'okuStatus', 'okuDetails',
    'phone', 'email', 'homeAddress', 'programmeCode', 'programmeName',
    'nossCode', 'tahap', 'intakeYear', 'batchNumber',
    'classroomMonths', 'liMonths', 'dateStart', 'industrialTrainingStart',
    'projectedDateEnd', 'deferredFinalExamDate', 'hostCompany',
    'ptpkStatus', 'approvedPtpkAmount', 'trainingStatus', 'feeScheduleVersion',
    'guardian', 'balances', 'appeals', 'hostel', 'competencies', 'createdBy',
  ];
  const allowedKeys = [
    ...requiredKeys,
    'documentChecklist', 'quitInfo', 'programmeNeedsReview', 'programmeReviewNote',
    'assignedPpUid', 'assignedPpName',
  ];

  for (const key of requiredKeys) {
    if (!(key in data)) issues.push(ruleIssue(key, undefined, 'missing required key'));
  }
  for (const key of Object.keys(data)) {
    if (!allowedKeys.includes(key)) issues.push(ruleIssue(key, data[key], 'unexpected key'));
  }

  checkBoundedString(data, 'studentId', 60, true, issues);
  checkBoundedString(data, 'myspikeId', 60, false, issues);
  checkEnum(data, 'myspikeStatus', ['REGISTERED', 'UNREGISTERED'], issues);
  checkBoundedString(data, 'fullName', 200, true, issues);
  checkBoundedString(data, 'nricOrPassport', 40, false, issues);
  checkEnum(data, 'gender', ['MALE', 'FEMALE'], issues);
  checkBoundedString(data, 'dob', 40, false, issues);
  checkBoundedString(data, 'race', 60, false, issues);
  checkBoundedString(data, 'academicQual', 200, false, issues);
  checkEnum(data, 'okuStatus', ['NO', 'YES'], issues);
  checkBoundedString(data, 'okuDetails', 300, false, issues);
  checkBoundedString(data, 'phone', 60, false, issues);
  checkBoundedString(data, 'email', 160, false, issues);
  checkBoundedString(data, 'homeAddress', 500, false, issues);
  checkBoundedString(data, 'programmeCode', 60, false, issues);
  checkBoundedString(data, 'programmeName', 250, false, issues);
  checkBoundedString(data, 'nossCode', 120, false, issues);
  checkBoundedString(data, 'tahap', 40, false, issues);
  checkNumberRange(data, 'intakeYear', 1990, 2050, true, issues);
  checkBoundedString(data, 'batchNumber', 60, false, issues);
  checkNumberRange(data, 'classroomMonths', 0, 60, false, issues);
  checkNumberRange(data, 'liMonths', 0, 36, false, issues);
  checkBoundedString(data, 'dateStart', 40, false, issues);
  checkBoundedString(data, 'industrialTrainingStart', 40, false, issues);
  checkBoundedString(data, 'projectedDateEnd', 40, false, issues);
  checkBoundedString(data, 'deferredFinalExamDate', 40, false, issues);
  checkEnum(data, 'ptpkStatus', ['PTPK', 'CASH'], issues);
  checkNumberRange(data, 'approvedPtpkAmount', 0, null, false, issues);
  checkEnum(data, 'trainingStatus', ['MIGRATION_STAGING', 'ACTIVE_GIS', 'ACTIVE_LI', 'TRAINING_ENDED', 'MIA', 'MC', 'ITQ', 'QUIT', 'COMPLETE', 'FAILED_REPEAT'], issues);
  checkBoundedString(data, 'feeScheduleVersion', 120, false, issues);
  for (const mapKey of ['hostCompany', 'guardian', 'balances', 'appeals', 'hostel']) {
    if (!data[mapKey] || typeof data[mapKey] !== 'object' || Array.isArray(data[mapKey])) {
      issues.push(ruleIssue(mapKey, data[mapKey], 'expected map'));
    }
  }
  if (!Array.isArray(data.competencies) || data.competencies.length > 40) {
    issues.push(ruleIssue('competencies', data.competencies, 'expected list <= 40'));
  }
  if ('documentChecklist' in data) validateChecklistDiagnostics(data.documentChecklist, issues);
  if ('programmeNeedsReview' in data && typeof data.programmeNeedsReview !== 'boolean') {
    issues.push(ruleIssue('programmeNeedsReview', data.programmeNeedsReview, 'expected boolean'));
  }
  if ('programmeReviewNote' in data) checkBoundedString(data, 'programmeReviewNote', 300, false, issues);
  if ('assignedPpUid' in data) checkBoundedString(data, 'assignedPpUid', 128, false, issues);
  if ('assignedPpName' in data) checkBoundedString(data, 'assignedPpName', 160, false, issues);
  checkBoundedString(data, 'createdBy', 128, true, issues);
  if (isNew && authUid && data.createdBy !== authUid) {
    issues.push(ruleIssue('createdBy', data.createdBy, `must equal auth.currentUser.uid "${authUid}"`));
  }

  return issues;
}

function buildDebugPayloadReadout(payload: Record<string, unknown>): string {
  return `[Debug payload: uid=${auth.currentUser?.uid}, emailVerified=${auth.currentUser?.emailVerified}, createdBy=${String(payload.createdBy)}, intakeYear=${String(payload.intakeYear)}(${typeof payload.intakeYear}), classroomMonths=${String(payload.classroomMonths)}(${typeof payload.classroomMonths}), liMonths=${String(payload.liMonths)}(${typeof payload.liMonths}), gender=${String(payload.gender)}, okuStatus=${String(payload.okuStatus)}, ptpkStatus=${String(payload.ptpkStatus)}, trainingStatus=${String(payload.trainingStatus)}, keys=${Object.keys(payload).sort().join('|')}]`;
}

export async function upsertDiplomaStudent(
  student: Omit<DiplomaStudent, 'createdAt' | 'updatedAt'>,
  isNew: boolean
): Promise<void> {
  const path = `students_diploma/${student.id}`;
  const { id: _ignored, ...rawPayload } = student;
  const payload = stripUndefinedFields(rawPayload);
  const subjects = Array.isArray(student.subjects) ? student.subjects.slice(0, 40) : [];
  try {
    if (isNew) {
      await setDoc(doc(db, 'students_diploma', student.id), {
        ...payload,
        subjects,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'students_diploma', student.id), {
        ...payload,
        subjects,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    let enrichedError: unknown = error;
    if (isPermissionDeniedError(error)) {
      const fullPayload = { ...payload, subjects };
      const issues = diagnoseDiplomaStudentRuleViolations(
        fullPayload,
        student.id,
        isNew,
        auth.currentUser?.uid
      );
      const baseMsg = error instanceof Error ? error.message : String(error);
      const debugPayload = buildDebugPayloadReadout(fullPayload);
      const parts = [baseMsg];
      if (issues.length > 0) {
        parts.push(issues.join(' '));
      }
      parts.push(debugPayload);
      enrichedError = new Error(parts.join(' '));
    }
    handleFirestoreError(enrichedError, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

async function enrichPartialUpdatePermissionError(
  error: unknown,
  partial: Record<string, unknown>,
  docIds?: string[]
): Promise<unknown> {
  if (!isPermissionDeniedError(error)) {
    return error;
  }
  const affectedKeys = Object.keys(partial).join(', ');
  const authUid = auth.currentUser?.uid;
  let liveRole = 'NOT_FOUND';
  let liveStatus = 'NOT_FOUND';
  if (authUid) {
    try {
      const snap = await getDoc(doc(db, 'users', authUid));
      if (snap.exists()) {
        const data = snap.data() as Record<string, unknown>;
        liveRole = JSON.stringify(data.role ?? 'MISSING');
        liveStatus = JSON.stringify(data.status ?? 'MISSING');
      }
    } catch {
      liveRole = 'READ_ERROR';
      liveStatus = 'READ_ERROR';
    }
  }
  const docSummary =
    docIds && docIds.length > 0
      ? ` | Docs: ${docIds.length} [${docIds.slice(0, 5).join(', ')}${docIds.length > 5 ? ', ...' : ''}]`
      : '';
  const baseMsg = error instanceof Error ? error.message : String(error);
  return new Error(
    `${baseMsg} [Affected keys: ${affectedKeys || 'none'}${docSummary} | Auth UID: ${authUid ?? 'NONE'}, Live Role: ${liveRole}, Live Status: ${liveStatus}]`
  );
}

export async function updateDiplomaStudentPartial(
  docId: string,
  partial: Record<string, unknown>
): Promise<void> {
  const path = `students_diploma/${docId}`;
  try {
    await updateDoc(doc(db, 'students_diploma', docId), {
      ...partial,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    const enriched = await enrichPartialUpdatePermissionError(error, partial);
    handleFirestoreError(enriched, OperationType.UPDATE, path);
  }
}

export async function deleteDiplomaStudent(docId: string): Promise<void> {
  const path = `students_diploma/${docId}`;
  try {
    await deleteDoc(doc(db, 'students_diploma', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function bulkUpdateDiplomaStudents(
  docIds: string[],
  patch: Record<string, unknown>
): Promise<void> {
  if (docIds.length === 0) return;
  const path = 'students_diploma';
  const logicalPatch = stripUndefinedFields(patch);
  try {
    const cleanPatch = {
      ...logicalPatch,
      updatedAt: serverTimestamp(),
    };
    for (let i = 0; i < docIds.length; i += 400) {
      const chunk = docIds.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const docId of chunk) {
        batch.update(doc(db, 'students_diploma', docId), cleanPatch);
      }
      await batch.commit();
    }
  } catch (error) {
    const enriched = await enrichPartialUpdatePermissionError(error, logicalPatch, docIds);
    handleFirestoreError(enriched, OperationType.UPDATE, path);
  }
}

export async function bulkDeleteDiplomaStudents(docIds: string[]): Promise<void> {
  if (docIds.length === 0) return;
  const path = 'students_diploma';
  try {
    for (let i = 0; i < docIds.length; i += 400) {
      const chunk = docIds.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const docId of chunk) {
        batch.delete(doc(db, 'students_diploma', docId));
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchSkmTrainees(): Promise<SkmTrainee[]> {
  const path = 'students_skm';
  try {
    const q = query(collection(db, path), limit(500));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ ...(d.data() as SkmTrainee), id: d.id }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchSkmTraineeById(docId: string): Promise<SkmTrainee | null> {
  const path = `students_skm/${docId}`;
  try {
    const snap = await getDoc(doc(db, 'students_skm', docId));
    if (!snap.exists()) return null;
    return { ...(snap.data() as SkmTrainee), id: snap.id };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function upsertSkmTrainee(
  trainee: Omit<SkmTrainee, 'createdAt' | 'updatedAt'>,
  isNew: boolean
): Promise<void> {
  const path = `students_skm/${trainee.id}`;
  const { id: _ignored, ...rawPayload } = trainee;
  const payload = stripUndefinedFields(rawPayload);
  const competencies = Array.isArray(trainee.competencies) ? trainee.competencies.slice(0, 40) : [];
  try {
    if (isNew) {
      await setDoc(doc(db, 'students_skm', trainee.id), {
        ...payload,
        competencies,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'students_skm', trainee.id), {
        ...payload,
        competencies,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    let enrichedError: unknown = error;
    if (isPermissionDeniedError(error)) {
      const fullPayload = { ...payload, competencies };
      const issues = diagnoseSkmTraineeRuleViolations(
        fullPayload,
        trainee.id,
        isNew,
        auth.currentUser?.uid
      );
      const baseMsg = error instanceof Error ? error.message : String(error);
      const debugPayload = buildDebugPayloadReadout(fullPayload);
      const parts = [baseMsg];
      if (issues.length > 0) {
        parts.push(issues.join(' '));
      }
      parts.push(debugPayload);
      enrichedError = new Error(parts.join(' '));
    }
    handleFirestoreError(enrichedError, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function updateSkmTraineePartial(
  docId: string,
  partial: Record<string, unknown>
): Promise<void> {
  const path = `students_skm/${docId}`;
  try {
    await updateDoc(doc(db, 'students_skm', docId), {
      ...partial,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    const enriched = await enrichPartialUpdatePermissionError(error, partial);
    handleFirestoreError(enriched, OperationType.UPDATE, path);
  }
}

export async function deleteSkmTrainee(docId: string): Promise<void> {
  const path = `students_skm/${docId}`;
  try {
    await deleteDoc(doc(db, 'students_skm', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function bulkAssignSkmBatchAndPp(
  traineeDocIds: string[],
  updates: { batchNumber?: string; assignedPpUid?: string; assignedPpName?: string }
): Promise<void> {
  if (traineeDocIds.length === 0) return;
  const path = 'students_skm';
  const logicalPatch: Record<string, unknown> = {};
  if (updates.batchNumber !== undefined) {
    logicalPatch.batchNumber = updates.batchNumber;
  }
  if (updates.assignedPpUid !== undefined) {
    logicalPatch.assignedPpUid = updates.assignedPpUid;
    logicalPatch.assignedPpName = updates.assignedPpName ?? '';
  }
  try {
    const patch: Record<string, unknown> = {
      ...logicalPatch,
      updatedAt: serverTimestamp(),
    };
    for (let i = 0; i < traineeDocIds.length; i += 400) {
      const chunk = traineeDocIds.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const docId of chunk) {
        batch.update(doc(db, 'students_skm', docId), patch);
      }
      await batch.commit();
    }
  } catch (error) {
    const enriched = await enrichPartialUpdatePermissionError(error, logicalPatch, traineeDocIds);
    handleFirestoreError(enriched, OperationType.UPDATE, path);
  }
}

export async function bulkUpdateSkmTrainees(
  docIds: string[],
  patch: Record<string, unknown>
): Promise<void> {
  if (docIds.length === 0) return;
  const path = 'students_skm';
  const logicalPatch = stripUndefinedFields(patch);
  try {
    const cleanPatch = {
      ...logicalPatch,
      updatedAt: serverTimestamp(),
    };
    for (let i = 0; i < docIds.length; i += 400) {
      const chunk = docIds.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const docId of chunk) {
        batch.update(doc(db, 'students_skm', docId), cleanPatch);
      }
      await batch.commit();
    }
  } catch (error) {
    const enriched = await enrichPartialUpdatePermissionError(error, logicalPatch, docIds);
    handleFirestoreError(enriched, OperationType.UPDATE, path);
  }
}

export async function bulkDeleteSkmTrainees(docIds: string[]): Promise<void> {
  if (docIds.length === 0) return;
  const path = 'students_skm';
  try {
    for (let i = 0; i < docIds.length; i += 400) {
      const chunk = docIds.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const docId of chunk) {
        batch.delete(doc(db, 'students_skm', docId));
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchSkmBatches(): Promise<SkmCohortBatch[]> {
  const path = 'skm_batches';
  try {
    const q = query(collection(db, path), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ ...(d.data() as SkmCohortBatch), id: d.id }))
      .sort((a, b) => a.batchNumber - b.batchNumber);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function upsertSkmBatch(
  batch: Omit<SkmCohortBatch, 'createdAt' | 'updatedAt'>,
  isNew: boolean
): Promise<void> {
  const path = `skm_batches/${batch.id}`;
  try {
    const payload = {
      batchNumber: batch.batchNumber,
      batchLabel: batch.batchLabel,
      programmeCode: batch.programmeCode,
      programmeName: batch.programmeName,
      intakeYear: batch.intakeYear,
      quota: batch.quota,
      leadPpUid: batch.leadPpUid,
      leadPpName: batch.leadPpName,
      coInstructors: batch.coInstructors.slice(0, 10),
      status: batch.status,
    };
    if (isNew) {
      await setDoc(doc(db, 'skm_batches', batch.id), {
        ...payload,
        createdBy: batch.createdBy,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'skm_batches', batch.id), {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function deleteSkmBatch(batchId: string): Promise<void> {
  const path = `skm_batches/${batchId}`;
  try {
    await deleteDoc(doc(db, 'skm_batches', batchId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchPaymentTransactions(
  track: 'DIPLOMA' | 'SKM',
  studentDocId: string
): Promise<PaymentTransaction[]> {
  const coll = track === 'DIPLOMA' ? 'students_diploma' : 'students_skm';
  const path = `${coll}/${studentDocId}/paymentTransactions`;
  try {
    const q = query(collection(db, coll, studentDocId, 'paymentTransactions'), orderBy('date', 'desc'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ ...(d.data() as PaymentTransaction), id: d.id }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function recordPaymentTransaction(
  track: 'DIPLOMA' | 'SKM',
  studentDocId: string,
  tx: Omit<PaymentTransaction, 'id' | 'createdAt'>,
  updatedBalances: Record<string, number>
): Promise<string> {
  const coll = track === 'DIPLOMA' ? 'students_diploma' : 'students_skm';
  const txId = `tx_${Date.now()}`;
  const path = `${coll}/${studentDocId}/paymentTransactions/${txId}`;
  try {
    const batch = writeBatch(db);
    const txRef = doc(db, coll, studentDocId, 'paymentTransactions', txId);
    batch.set(txRef, {
      ...tx,
      createdAt: serverTimestamp(),
    });
    const studentRef = doc(db, coll, studentDocId);
    batch.update(studentRef, {
      balances: updatedBalances,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return txId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function uploadAssetFile(folder: string, file: File): Promise<string> {
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const storageRef = ref(storage, `gis/${folder}/${Date.now()}_${safeName}`);
  await uploadBytes(storageRef, file);
  return await getDownloadURL(storageRef);
}

export interface UploadedStudentDocResult {
  url: string;
  fileName: string;
  mimeType: string;
  file: File;
  wasSplitFromPdf: boolean;
}

const MAX_FIRESTORE_DOC_RAW_BYTES = 680 * 1024;
const MAX_FIRESTORE_DATA_URL_CHARS = 950000;
const SAFE_DATA_URL_PATTERN = /^data:(image\/(jpeg|jpg|png|webp)|application\/pdf);base64,/i;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read file as data URL.'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });
}

async function saveFileToFirestoreStoredDocs(
  trackCollection: 'students_diploma' | 'students_skm',
  safeDocId: string,
  file: File
): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('You must be signed in as active staff to save scanned documents.');
  }
  const dataUrl = await readFileAsDataUrl(file);
  if (dataUrl.length > MAX_FIRESTORE_DATA_URL_CHARS) {
    throw new Error(
      `File "${file.name}" exceeds the Firestore inline document limit after encoding.`
    );
  }
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const docFileId = `doc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const path = `${trackCollection}/${safeDocId}/storedDocs/${docFileId}`;
  try {
    await setDoc(doc(db, trackCollection, safeDocId, 'storedDocs', docFileId), {
      fileName: (file.name.trim() || safeName || 'document').slice(0, 200),
      mimeType: (file.type || 'application/octet-stream').slice(0, 60),
      dataUrl,
      uploadedBy: uid,
      createdAt: serverTimestamp(),
    });
    return `firestore-doc://${trackCollection}/${safeDocId}/storedDocs/${docFileId}`;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function uploadStudentDocumentFiles(
  studentDocId: string,
  file: File,
  trackHint?: 'DIPLOMA' | 'SKM',
  maxSplitPages = 12
): Promise<UploadedStudentDocResult[]> {
  const safeDocId = studentDocId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const trackCollection: 'students_diploma' | 'students_skm' =
    trackHint === 'SKM' || (!trackHint && safeDocId.startsWith('skm_'))
      ? 'students_skm'
      : 'students_diploma';

  if (file.size <= MAX_FIRESTORE_DOC_RAW_BYTES) {
    const dataUrl = await readFileAsDataUrl(file);
    if (dataUrl.length <= MAX_FIRESTORE_DATA_URL_CHARS) {
      const url = await saveFileToFirestoreStoredDocs(trackCollection, safeDocId, file);
      return [
        {
          url,
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          file,
          wasSplitFromPdf: false,
        },
      ];
    }
  }

  const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  const timeoutMs = isPdf ? 4000 : 12000;
  const storageRef = ref(storage, `student_docs/${safeDocId}/${Date.now()}_${safeName}`);

  try {
    const downloadUrl = await Promise.race<string>([
      (async () => {
        await uploadBytes(storageRef, file);
        return await getDownloadURL(storageRef);
      })(),
      new Promise<string>((_, reject) =>
        setTimeout(() => reject(new Error('storage/timeout')), timeoutMs)
      ),
    ]);
    return [
      {
        url: downloadUrl,
        fileName: file.name,
        mimeType: file.type || (isPdf ? 'application/pdf' : 'application/octet-stream'),
        file,
        wasSplitFromPdf: false,
      },
    ];
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    const code = (error as { code?: string })?.code || '';
    const isImage =
      file.type.startsWith('image/') || /\.(jpe?g|png|webp)$/i.test(file.name);
    const isStorageUnavailable =
      code.includes('storage/unknown') ||
      code.includes('storage/bucket-not-found') ||
      code.includes('storage/unauthenticated') ||
      code.includes('storage/unauthorized') ||
      msg.includes('storage/unknown') ||
      msg.includes('storage/bucket-not-found') ||
      msg.includes('storage/unauthenticated') ||
      msg.includes('storage/unauthorized') ||
      msg.includes('storage/timeout') ||
      msg.toLowerCase().includes('bucket');

    if (isPdf && isStorageUnavailable) {
      const pageFiles = await convertLargePdfToCompressedPageFiles(file, maxSplitPages);
      const uploadedPages: UploadedStudentDocResult[] = [];
      for (const pageFile of pageFiles) {
        const pageUrl = await saveFileToFirestoreStoredDocs(trackCollection, safeDocId, pageFile);
        uploadedPages.push({
          url: pageUrl,
          fileName: pageFile.name,
          mimeType: pageFile.type || 'image/jpeg',
          file: pageFile,
          wasSplitFromPdf: true,
        });
      }
      return uploadedPages;
    }

    if (isImage && isStorageUnavailable) {
      const compressedFile = await compressImageToFirestoreMaxBytes(file);
      const compressedUrl = await saveFileToFirestoreStoredDocs(
        trackCollection,
        safeDocId,
        compressedFile
      );
      return [
        {
          url: compressedUrl,
          fileName: compressedFile.name,
          mimeType: 'image/jpeg',
          file: compressedFile,
          wasSplitFromPdf: false,
        },
      ];
    }

    if (isStorageUnavailable) {
      throw new Error(
        'Firebase Storage bucket is not enabled or unauthorized for large files (>680KB). Please upload JPG/PNG scans (auto-compressed) or PDF files.'
      );
    }
    throw error;
  }
}

export async function uploadStudentDocumentFile(
  studentDocId: string,
  file: File,
  trackHint?: 'DIPLOMA' | 'SKM'
): Promise<string> {
  const results = await uploadStudentDocumentFiles(studentDocId, file, trackHint);
  return results[0].url;
}

export async function resolveStudentAttachmentUrl(url: string): Promise<string> {
  if (url.startsWith('https://')) {
    return url;
  }
  if (url.startsWith('firestore-doc://')) {
    const rest = url.slice('firestore-doc://'.length);
    const parts = rest.split('/');
    if (parts.length !== 4) {
      throw new Error('Invalid Firestore document reference.');
    }
    const [trackCollection, studentDocId, subcoll, docFileId] = parts;
    if (
      (trackCollection !== 'students_diploma' && trackCollection !== 'students_skm') ||
      subcoll !== 'storedDocs' ||
      !studentDocId ||
      !docFileId
    ) {
      throw new Error('Unsupported Firestore document path.');
    }
    const path = `${trackCollection}/${studentDocId}/storedDocs/${docFileId}`;
    try {
      const snap = await getDoc(doc(db, trackCollection, studentDocId, 'storedDocs', docFileId));
      if (!snap.exists()) {
        throw new Error('Stored document file not found in Firestore.');
      }
      const data = snap.data() as { dataUrl?: unknown };
      const dataUrl = typeof data.dataUrl === 'string' ? data.dataUrl : '';
      if (!SAFE_DATA_URL_PATTERN.test(dataUrl)) {
        throw new Error('Stored document has an unsupported or unsafe format.');
      }
      return dataUrl;
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, path);
    }
  }
  if (SAFE_DATA_URL_PATTERN.test(url)) {
    return url;
  }
  throw new Error('Unsupported document attachment URL.');
}

export interface StoredDocEntry {
  id: string;
  url: string;
  fileName: string;
  mimeType: string;
  uploadedBy: string;
  uploadedAt: string;
}

export interface SyncStoredDocsResult {
  storedDocs: StoredDocEntry[];
  missingAttachments: StudentDocumentAttachment[];
  mergedAttachments: StudentDocumentAttachment[];
}

function storedDocTimestampToIso(val: unknown): string {
  if (
    val &&
    typeof val === 'object' &&
    'toDate' in val &&
    typeof (val as { toDate?: unknown }).toDate === 'function'
  ) {
    try {
      return (val as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return new Date().toISOString();
    }
  }
  if (typeof val === 'string' && val.trim()) {
    return val.trim();
  }
  return new Date().toISOString();
}

export async function syncStoredDocsSubcollection(
  track: 'DIPLOMA' | 'SKM',
  studentDocId: string,
  existingAttachments: StudentDocumentAttachment[] = []
): Promise<SyncStoredDocsResult> {
  const safeDocId = studentDocId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  if (!safeDocId) {
    return {
      storedDocs: [],
      missingAttachments: [],
      mergedAttachments: existingAttachments.slice(0, 30),
    };
  }
  const trackCollection = track === 'SKM' ? 'students_skm' : 'students_diploma';
  const path = `${trackCollection}/${safeDocId}/storedDocs`;
  try {
    const q = query(collection(db, trackCollection, safeDocId, 'storedDocs'), limit(50));
    const snap = await getDocs(q);
    const storedDocs: StoredDocEntry[] = snap.docs
      .map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          url: `firestore-doc://${trackCollection}/${safeDocId}/storedDocs/${d.id}`,
          fileName:
            typeof data.fileName === 'string' && data.fileName.trim()
              ? data.fileName.trim().slice(0, 200)
              : d.id,
          mimeType:
            typeof data.mimeType === 'string' && data.mimeType.trim()
              ? data.mimeType.trim().slice(0, 80)
              : 'application/octet-stream',
          uploadedBy:
            typeof data.uploadedBy === 'string' && data.uploadedBy.trim()
              ? data.uploadedBy.trim().slice(0, 128)
              : 'staff-vault',
          uploadedAt: storedDocTimestampToIso(data.createdAt),
        };
      })
      .sort((a, b) => a.uploadedAt.localeCompare(b.uploadedAt));

    const existingUrlSet = new Set(existingAttachments.map((att) => att.url));
    const missingAttachments: StudentDocumentAttachment[] = storedDocs
      .filter((entry) => !existingUrlSet.has(entry.url))
      .map((entry) => ({
        key: 'OTHER',
        label: 'Recovered Vault File',
        fileName: entry.fileName,
        url: entry.url,
        mimeType: entry.mimeType,
        uploadedAt: entry.uploadedAt,
        uploadedBy: entry.uploadedBy,
      }));

    const mergedAttachments = [...existingAttachments, ...missingAttachments].slice(0, 30);
    return { storedDocs, missingAttachments, mergedAttachments };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function logAuditAction(
  entry: Omit<AuditLog, 'id' | 'createdAt'>
): Promise<void> {
  const logId = `log_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const path = `audit_logs/${logId}`;
  try {
    await setDoc(doc(db, 'audit_logs', logId), {
      ...entry,
      summary: entry.summary.slice(0, 400),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchAuditLogs(): Promise<AuditLog[]> {
  const path = 'audit_logs';
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ ...(d.data() as AuditLog), id: d.id }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function seedDemoGisData(actorUid: string, actorEmail: string): Promise<{ diplomaCount: number; skmCount: number }> {
  try {
    const batch = writeBatch(db);

    // 1. Institutional settings & counters
    batch.set(doc(db, 'settings', 'institutional'), {
      ...DEFAULT_INSTITUTIONAL_SETTINGS,
      updatedBy: actorUid,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'settings', 'refCounters'), {
      ...DEFAULT_REF_COUNTERS,
      updatedAt: serverTimestamp(),
    });

    // 2. Academic calendar & fee schedules
    batch.set(doc(db, 'config_academic_calendars', DEFAULT_ACADEMIC_CALENDAR.id), {
      academicYear: DEFAULT_ACADEMIC_CALENDAR.academicYear,
      issuedDate: DEFAULT_ACADEMIC_CALENDAR.issuedDate,
      versionTag: DEFAULT_ACADEMIC_CALENDAR.versionTag,
      isActive: DEFAULT_ACADEMIC_CALENDAR.isActive,
      semesters: DEFAULT_ACADEMIC_CALENDAR.semesters,
      createdBy: actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'config_fee_schedules', DEFAULT_DIPLOMA_FEE_SCHEDULE.id), {
      track: DEFAULT_DIPLOMA_FEE_SCHEDULE.track,
      versionCode: DEFAULT_DIPLOMA_FEE_SCHEDULE.versionCode,
      effectiveLabel: DEFAULT_DIPLOMA_FEE_SCHEDULE.effectiveLabel,
      registrationFee: DEFAULT_DIPLOMA_FEE_SCHEDULE.registrationFee,
      incentiveName: DEFAULT_DIPLOMA_FEE_SCHEDULE.incentiveName,
      incentiveAmount: DEFAULT_DIPLOMA_FEE_SCHEDULE.incentiveAmount,
      incentiveNotes: DEFAULT_DIPLOMA_FEE_SCHEDULE.incentiveNotes,
      isActive: DEFAULT_DIPLOMA_FEE_SCHEDULE.isActive,
      programmes: DEFAULT_DIPLOMA_FEE_SCHEDULE.programmes,
      createdBy: actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'config_fee_schedules', DEFAULT_SKM_FEE_SCHEDULE.id), {
      track: DEFAULT_SKM_FEE_SCHEDULE.track,
      versionCode: DEFAULT_SKM_FEE_SCHEDULE.versionCode,
      effectiveLabel: DEFAULT_SKM_FEE_SCHEDULE.effectiveLabel,
      registrationFee: DEFAULT_SKM_FEE_SCHEDULE.registrationFee,
      incentiveName: DEFAULT_SKM_FEE_SCHEDULE.incentiveName,
      incentiveAmount: DEFAULT_SKM_FEE_SCHEDULE.incentiveAmount,
      incentiveNotes: DEFAULT_SKM_FEE_SCHEDULE.incentiveNotes,
      isActive: DEFAULT_SKM_FEE_SCHEDULE.isActive,
      programmes: DEFAULT_SKM_FEE_SCHEDULE.programmes,
      createdBy: actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // 3. Demo Diploma & SKM students
    const diplomaStudents = buildDemoDiplomaStudents(actorUid);
    for (const s of diplomaStudents) {
      const { id, ...rest } = s;
      batch.set(doc(db, 'students_diploma', id), {
        ...rest,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const skmTrainees = buildDemoSkmTrainees(actorUid);
    for (const t of skmTrainees) {
      const { id, ...rest } = t;
      batch.set(doc(db, 'students_skm', id), {
        ...rest,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'audit_logs', `log_seed_${Date.now()}`), {
      actorUid,
      actorEmail,
      actorRole: 'MASTER_ADMIN',
      action: 'SEED_DEMO_GIS_DATA',
      targetCollection: 'ALL',
      targetId: 'DEMO_COHORT',
      summary: `Seeded institutional defaults, 2026/2027 calendar, fee schedules, ${diplomaStudents.length} Diploma students, and ${skmTrainees.length} SKM trainees.`,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    return { diplomaCount: diplomaStudents.length, skmCount: skmTrainees.length };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'seedDemoGisData');
  }
}

export async function clearDemoGisData(
  actorUid: string,
  actorEmail: string,
  options: { resetRefCounters?: boolean } = {}
): Promise<{ diplomaDeleted: number; skmDeleted: number; txDeleted: number; countersReset: boolean }> {
  const { resetRefCounters = true } = options;
  try {
    const demoDiplomaIds = buildDemoDiplomaStudents(actorUid).map((s) => s.id);
    const demoSkmIds = buildDemoSkmTrainees(actorUid).map((t) => t.id);

    const [dipSnaps, skmSnaps, dipTxSnaps, skmTxSnaps] = await Promise.all([
      Promise.all(demoDiplomaIds.map((id) => getDoc(doc(db, 'students_diploma', id)))),
      Promise.all(demoSkmIds.map((id) => getDoc(doc(db, 'students_skm', id)))),
      Promise.all(
        demoDiplomaIds.map((id) =>
          getDocs(query(collection(db, 'students_diploma', id, 'paymentTransactions'), limit(200)))
        )
      ),
      Promise.all(
        demoSkmIds.map((id) =>
          getDocs(query(collection(db, 'students_skm', id, 'paymentTransactions'), limit(200)))
        )
      ),
    ]);

    const deleteRefs = [
      ...dipTxSnaps.flatMap((snap) => snap.docs.map((d) => d.ref)),
      ...skmTxSnaps.flatMap((snap) => snap.docs.map((d) => d.ref)),
      ...dipSnaps.filter((s) => s.exists()).map((s) => s.ref),
      ...skmSnaps.filter((s) => s.exists()).map((s) => s.ref),
    ];

    const diplomaDeleted = dipSnaps.filter((s) => s.exists()).length;
    const skmDeleted = skmSnaps.filter((s) => s.exists()).length;
    const txDeleted =
      dipTxSnaps.reduce((acc, s) => acc + s.size, 0) + skmTxSnaps.reduce((acc, s) => acc + s.size, 0);

    // Chunk deletes cleanly if paymentTransactions ever push total ops near Firestore's 500-op batch cap
    for (let i = 0; i < deleteRefs.length; i += 400) {
      const chunk = deleteRefs.slice(i, i + 400);
      const delBatch = writeBatch(db);
      for (const refItem of chunk) {
        delBatch.delete(refItem);
      }
      await delBatch.commit();
    }

    const metaBatch = writeBatch(db);
    if (resetRefCounters) {
      const zeroCounters: RefCounters = {
        docType: 'REF_COUNTERS',
        OL_DIPLOMA: 0,
        OL_SKM: 0,
        NOTF_DIP: 0,
        NOTF_SKM: 0,
        DIP001: 0,
        PENGESAHAN_DIP: 0,
        PENGESAHAN_SKM: 0,
        COMPLETION_DIP: 0,
        COMPLETION_SKM: 0,
        QUIT: 0,
        RECEIPT: 0,
      };
      metaBatch.set(doc(db, 'settings', 'refCounters'), {
        ...zeroCounters,
        updatedAt: serverTimestamp(),
      });
    }

    metaBatch.set(doc(db, 'audit_logs', `log_clear_demo_${Date.now()}`), {
      actorUid,
      actorEmail,
      actorRole: 'MASTER_ADMIN',
      action: 'CLEAR_DEMO_GIS_DATA',
      targetCollection: 'students_diploma,students_skm',
      targetId: 'DEMO_COHORT',
      summary: `Cleared ${diplomaDeleted} demo Diploma students, ${skmDeleted} demo SKM trainees, and ${txDeleted} paymentTransactions${resetRefCounters ? '; reset refCounters to 0' : ''}.`,
      createdAt: serverTimestamp(),
    });

    await metaBatch.commit();
    return { diplomaDeleted, skmDeleted, txDeleted, countersReset: resetRefCounters };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'clearDemoGisData');
  }
}
