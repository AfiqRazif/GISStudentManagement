export type UserRole =
  | 'MASTER_ADMIN'
  | 'DIPLOMA_ADMIN'
  | 'SKM_ADMIN'
  | 'SKM_COORDINATOR'
  | 'PP'
  | 'LECTURER'
  | 'FRONT_OFFICE';

export type PrintSignatureMode = 'SIGN_AND_STAMP' | 'SIGN_ONLY' | 'WET_INK';

export interface InstitutionalSettings {
  docType: 'INSTITUTIONAL';
  institutionName: string;
  registrationNo: string;
  campusAddress: string;
  tel: string;
  fax: string;
  website: string;
  email: string;
  bankName: string;
  bankAccountNo: string;
  bankAccountHolder: string;
  signatories: {
    registrar: string;
    admissionOfficer: string;
    headOfDiploma: string;
    pengurusPusatBertauliah: string;
  };
  assets: {
    registrarSignUrl: string;
    admissionOfficerSignUrl: string;
    headOfDiplomaSignUrl: string;
    pengurusSkmSignUrl: string;
    roundStampUrl: string;
  };
  defaultPrintMode: PrintSignatureMode;
  updatedAt?: unknown;
  updatedBy?: string;
}

export type RefCounterKey =
  | 'OL_DIPLOMA'
  | 'OL_SKM'
  | 'NOTF_DIP'
  | 'NOTF_SKM'
  | 'DIP001'
  | 'PENGESAHAN_DIP'
  | 'PENGESAHAN_SKM'
  | 'COMPLETION_DIP'
  | 'COMPLETION_SKM'
  | 'QUIT'
  | 'RECEIPT';

export interface RefCounters {
  docType: 'REF_COUNTERS';
  OL_DIPLOMA: number;
  OL_SKM: number;
  NOTF_DIP: number;
  NOTF_SKM: number;
  DIP001: number;
  PENGESAHAN_DIP: number;
  PENGESAHAN_SKM: number;
  COMPLETION_DIP: number;
  COMPLETION_SKM: number;
  QUIT: number;
  RECEIPT: number;
  updatedAt?: unknown;
}

export interface UserAccount {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  assignedProgrammes: string[];
  assignedBatches: string[];
  status: 'ACTIVE' | 'DISABLED';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CalendarHoliday {
  date: string;
  name: string;
  isTentative: boolean;
}

export interface CalendarSemesterBlock {
  name: string;
  intakeCode: string;
  registrationDay: string;
  lecturePart1: string;
  midSemesterBreak: string;
  lecturePart2: string;
  studyWeek: string;
  examination: string;
  semesterBreak: string;
  holidays: CalendarHoliday[];
}

export interface AcademicCalendarConfig {
  id: string;
  academicYear: string;
  issuedDate: string;
  versionTag: string;
  isActive: boolean;
  semesters: CalendarSemesterBlock[];
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DiplomaProgrammeRule {
  code: string;
  shortCode: string;
  name: string;
  mqaCode: string;
  originalTuition: number;
  promoTuition: number;
  semesters: number;
  uniformFee: number;
  minSpmCredits: number;
  isLegacy?: boolean;
}

export interface SkmProgrammeRule {
  code: string;
  name: string;
  nossCode: string;
  tahap: string;
  tuitionFee: number;
  classroomMonths: number;
  liMonths: number;
  uniformFee: number;
  minAge: number;
  requireNonOku: boolean;
  isLegacy?: boolean;
}

export interface FeeScheduleConfig {
  id: string;
  track: 'DIPLOMA' | 'SKM';
  versionCode: string;
  effectiveLabel: string;
  registrationFee: number;
  incentiveName: string;
  incentiveAmount: number;
  incentiveNotes: string;
  isActive: boolean;
  programmes: Array<DiplomaProgrammeRule | SkmProgrammeRule>;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface GuardianInfo {
  name: string;
  nric: string;
  relationship: string;
  phone: string;
  homePhone: string;
  email: string;
  address: string;
}

export interface FeeBalances {
  registrationFee: number;
  registrationPaid: number;
  uniformFee: number;
  uniformPaid: number;
  tuitionFee: number;
  tuitionPaid: number;
  resitRedoArrears: number;
  repeatArrears: number;
  hostelArrears: number;
}

export interface StudentAppeals {
  academicAppeal: boolean;
  academicAppealApproved: boolean;
  financeAppeal: boolean;
  financeAppealApproved: boolean;
  financeRemarks: string;
}

export interface HostelInfo {
  status: 'IN_HOSTEL' | 'OWN_ACCOMMODATION' | 'CHECKED_OUT';
  deposit: number;
  outstanding: number;
  monthsOutstanding: number;
}

export interface QuitInfo {
  dateQuit: string;
  reasonToQuit: string;
  loanUnitCleared: boolean;
  loanUnitNotes: string;
  accountAmount: number;
  accountDiscount: number;
  accountGrandTotal: number;
  hostelMonthsOutstanding: number;
  hostelOtherCharges: number;
  hostelDiscount: number;
  hostelGrandTotal: number;
  academicApproved: boolean;
  managementApproved: boolean;
  approvedAt?: string;
}

export type DocumentChecklistKey =
  | 'passportPhotos3'
  | 'studentIc3'
  | 'parentIc2'
  | 'guarantorIc2'
  | 'birthCert2'
  | 'academicCert2'
  | 'schoolLeavingCert2'
  | 'kokurikulumCert1'
  | 'parentGuarantorPayslip1'
  | 'utilityBillSkm1'
  | 'sspnStatementDip1'
  | 'cimbStatementPtpk1'
  | 'cimbStatementPtptn1';

export interface StudentDocumentAttachment {
  key: DocumentChecklistKey | 'OTHER';
  label: string;
  fileName: string;
  url: string;
  mimeType?: string;
  uploadedAt: string;
  uploadedBy: string;
}

export interface DocumentChecklist {
  passportPhotos3: boolean;
  studentIc3: boolean;
  parentIc2: boolean;
  guarantorIc2: boolean;
  birthCert2: boolean;
  academicCert2: boolean;
  schoolLeavingCert2: boolean;
  kokurikulumCert1: boolean;
  parentGuarantorPayslip1: boolean;
  utilityBillSkm1: boolean;
  sspnStatementDip1: boolean;
  cimbStatementPtpk1: boolean;
  cimbStatementPtptn1: boolean;
  attachments: StudentDocumentAttachment[];
}

export interface DiplomaSubjectEnrollment {
  code: string;
  name: string;
  creditHours: number;
  examDate: string;
  examTime: string;
  attendancePct: number;
  courseworkMark: number;
  examMark: number;
  grade: string;
  gradePoint: number;
  isExempted?: boolean;
  appealRequested?: boolean;
  appealApproved?: boolean;
}

export type DiplomaAcademicStatus =
  | 'MIGRATION_STAGING'
  | 'ACTIVE_GIS'
  | 'ACTIVE_PRACTICAL'
  | 'COMPLETED_PRACTICAL'
  | 'DEFERRED'
  | 'ITQ'
  | 'QUIT'
  | 'MIA'
  | 'COMPLETED';

export interface DiplomaStudent {
  id: string;
  studentId: string;
  idSuffix: string;
  fullName: string;
  nricOrPassport: string;
  gender: 'MALE' | 'FEMALE';
  dob: string;
  nationality: string;
  race: string;
  religion: string;
  okuStatus: 'NO' | 'YES';
  phone: string;
  email: string;
  homeAddress: string;
  spmCredits: number;
  programmeCode: string;
  programmeName: string;
  mqaCode: string;
  programmeNeedsReview?: boolean;
  programmeReviewNote?: string;
  intakeSession: string;
  dateStart: string;
  expectedEndDate: string;
  currentPart: number;
  academicStatus: DiplomaAcademicStatus;
  eiptsSyncStatus: 'SYNCED' | 'PENDING_QUARTERLY_UPDATE';
  feeScheduleVersion: string;
  guardian: GuardianInfo;
  fundingMode: 'PTPTN' | 'CASH_FULL' | 'CASH_INSTALLMENT' | 'SPONSORED';
  ptptnStatus: 'NEW' | 'EXISTING' | 'FULLY_RECEIVED' | 'FAILED' | 'INACTIVE';
  approvedLoanAmount: number;
  scholarshipName: string;
  scholarshipAmount: number;
  balances: FeeBalances;
  appeals: StudentAppeals;
  hostel: HostelInfo;
  subjects: DiplomaSubjectEnrollment[];
  priorCumulativeCredits?: number;
  priorCumulativeQualityPoints?: number;
  documentChecklist?: DocumentChecklist;
  quitInfo?: QuitInfo;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SkmCompetencyModule {
  code: string;
  title: string;
  attendancePct: number;
  theoryMark: number;
  practicalMark: number;
  status: 'COMPETENT' | 'NOT_YET_COMPETENT' | 'IN_PROGRESS';
  warningIssued: boolean;
}

export type SkmTrainingStatus =
  | 'MIGRATION_STAGING'
  | 'ACTIVE_GIS'
  | 'ACTIVE_LI'
  | 'TRAINING_ENDED'
  | 'MIA'
  | 'MC'
  | 'ITQ'
  | 'QUIT'
  | 'COMPLETE'
  | 'FAILED_REPEAT';

export interface SkmTrainee {
  id: string;
  studentId: string;
  myspikeId: string;
  myspikeStatus: 'REGISTERED' | 'UNREGISTERED';
  fullName: string;
  nricOrPassport: string;
  gender: 'MALE' | 'FEMALE';
  dob: string;
  race: string;
  academicQual: string;
  okuStatus: 'NO' | 'YES';
  okuDetails: string;
  phone: string;
  email: string;
  homeAddress: string;
  programmeCode: string;
  programmeName: string;
  nossCode: string;
  tahap: string;
  programmeNeedsReview?: boolean;
  programmeReviewNote?: string;
  intakeYear: number;
  batchNumber: string;
  assignedPpUid?: string;
  assignedPpName?: string;
  classroomMonths: number;
  liMonths: number;
  dateStart: string;
  industrialTrainingStart: string;
  projectedDateEnd: string;
  deferredFinalExamDate: string;
  hostCompany: {
    name: string;
    address: string;
    supervisor: string;
    phone: string;
  };
  ptpkStatus: 'PTPK' | 'CASH';
  approvedPtpkAmount: number;
  trainingStatus: SkmTrainingStatus;
  feeScheduleVersion: string;
  guardian: GuardianInfo;
  balances: FeeBalances;
  appeals: StudentAppeals;
  hostel: HostelInfo;
  competencies: SkmCompetencyModule[];
  documentChecklist?: DocumentChecklist;
  quitInfo?: QuitInfo;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type SkmCohortBatchStatus = 'OPEN' | 'FULL' | 'IN_PROGRESS' | 'COMPLETED';

export interface SkmCohortBatch {
  id: string;
  batchNumber: number;
  batchLabel: string;
  programmeCode: string;
  programmeName: string;
  intakeYear: number;
  quota: number;
  leadPpUid: string;
  leadPpName: string;
  coInstructors: Array<{ uid: string; name: string }>;
  status: SkmCohortBatchStatus;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PaymentTransaction {
  id: string;
  receiptNo: string;
  date: string;
  amount: number;
  category: 'REGISTRATION' | 'UNIFORM' | 'TUITION' | 'RESIT_REDO' | 'REPEAT' | 'HOSTEL';
  mode: 'BANK_TRANSFER' | 'CASH' | 'CHEQUE' | 'PTPTN_DISBURSEMENT' | 'PTPK_DISBURSEMENT' | 'EPF';
  referenceNo: string;
  bankSlipUrl: string;
  recordedBy: string;
  notes: string;
  createdAt?: unknown;
}

export interface AuditLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetCollection: string;
  targetId: string;
  summary: string;
  createdAt?: unknown;
}

export type DocumentTemplateKey =
  | 'OFFER_LETTER_DIPLOMA'
  | 'OFFER_LETTER_SKM'
  | 'AKUAN_BERKANUN_CASH'
  | 'AKU_JANJI_CASH'
  | 'AKU_JANJI_LOAN'
  | 'NOTF_FEE_NOTICE'
  | 'DIP001_SEM_REG'
  | 'EXAM_DOCKET'
  | 'EXAM_ENTRY_SLIP'
  | 'DIPLOMA_MARKSHEET'
  | 'VERIFICATION_LETTER'
  | 'STUDY_COMPLETION'
  | 'QUIT_FORM';
