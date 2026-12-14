import * as XLSX from 'xlsx';
import {
  createDefaultDocumentChecklist,
  DIPLOMA_PROGRAMMES_SEED,
  SKM_PROGRAMMES_SEED,
} from '../data/seedDefaults';
import {
  addMonthsISO,
  computeAge,
  getMissingProfileFields,
  inferDobFromNric,
  inferGenderFromNric,
} from '../lib/formatters';
import {
  canEditDiplomaCore,
  canEditDiplomaIntakeOrContact,
  canEditSkmCoordinatorFields,
  canEditSkmCore,
  canEditSkmIntakeOrContact,
} from '../lib/rbac';
import {
  DiplomaAcademicStatus,
  DiplomaProgrammeRule,
  DiplomaStudent,
  FeeScheduleConfig,
  HostelInfo,
  SkmCohortBatch,
  SkmProgrammeRule,
  SkmTrainee,
  SkmTrainingStatus,
  UserAccount,
  UserRole,
} from '../types/gis';
import { upsertDiplomaStudent, upsertSkmTrainee } from './firestoreService';

export function exportDiplomaEiptsExcel(students: DiplomaStudent[]): void {
  const rows = students.map((s, idx) => ({
    'No.': idx + 1,
    'Student ID': `${s.studentId}${s.idSuffix || ''}`,
    'Full Name': s.fullName,
    'NRIC / Passport': s.nricOrPassport,
    Gender: s.gender,
    DOB: s.dob,
    Nationality: s.nationality,
    Race: s.race,
    Religion: s.religion,
    'OKU Status': s.okuStatus,
    Phone: s.phone,
    Email: s.email,
    'Home Address': s.homeAddress,
    'SPM Credits': s.spmCredits,
    'Programme Code': s.programmeCode,
    'Programme Name': s.programmeName,
    'MQA Code': s.mqaCode,
    'Intake Session': s.intakeSession,
    'Current Part': `Part ${s.currentPart}`,
    'Academic Status': s.academicStatus,
    'e-IPTS Sync Status': s.eiptsSyncStatus,
    'Funding Mode': s.fundingMode,
    'PTPTN Status': s.ptptnStatus,
    'Approved Loan (RM)': s.approvedLoanAmount,
    'Guardian Name': s.guardian.name,
    'Guardian Phone': s.guardian.phone,
  }));

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'e-IPTS Quarterly Update');
  XLSX.writeFile(wb, `GIS_eIPTS_Quarterly_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export function exportSkmMyspikeExcel(trainees: SkmTrainee[]): void {
  const rows = trainees.map((t, idx) => ({
    'No.': idx + 1,
    'Student ID': t.studentId,
    'MySPIKE ID': t.myspikeId || '-',
    'MySPIKE Status': t.myspikeStatus,
    'Full Name': t.fullName,
    'NRIC / Passport': t.nricOrPassport,
    Gender: t.gender,
    DOB: t.dob,
    Race: t.race,
    'Academic Qual': t.academicQual,
    'OKU Status': t.okuStatus,
    Programme: `${t.programmeCode} - ${t.programmeName}`,
    'NOSS Code': t.nossCode,
    Tahap: t.tahap,
    'Intake Year': t.intakeYear,
    Batch: t.batchNumber,
    'Date Start': t.dateStart,
    'LI Start': t.industrialTrainingStart,
    'Projected End': t.projectedDateEnd,
    'Deferred Final Exam': t.deferredFinalExamDate || '-',
    'Host Company': t.hostCompany?.name || '-',
    'Funding (PTPK/CASH)': t.ptpkStatus,
    'Approved PTPK (RM)': t.approvedPtpkAmount,
    'Training Status': t.trainingStatus,
    'Guardian Name': t.guardian.name,
    'Guardian Phone': t.guardian.phone,
  }));

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'MySPIKE Quarterly Update');
  XLSX.writeFile(wb, `GIS_MySPIKE_Quarterly_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export async function parseSpreadsheetFile(file: File): Promise<Array<Record<string, unknown>>> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array' });
  const firstSheet = wb.SheetNames[0];
  if (!firstSheet) return [];
  const ws = wb.Sheets[firstSheet];
  return XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
}

export function exportCombinedUploadTemplate(
  dipProgrammes: DiplomaProgrammeRule[],
  skmProgrammes: SkmProgrammeRule[]
): void {
  const effectiveDip = dipProgrammes.length > 0 ? dipProgrammes : DIPLOMA_PROGRAMMES_SEED;
  const effectiveSkm = skmProgrammes.length > 0 ? skmProgrammes : SKM_PROGRAMMES_SEED;

  const sampleRows = [
    {
      'Track*': 'DIPLOMA',
      'Student ID*': '2604D7101',
      'Full Name*': 'NURUL IZZAH BINTI HAMZAH',
      'NRIC / Passport*': '080314-05-0412',
      'Intake / Session*': 'APRIL 2026',
      'Registration Date*': '2026-04-20',
      'Programme Code': effectiveDip[3]?.shortCode || 'DBA',
      'Programme Name': effectiveDip[3]?.name || 'Diploma in Business Administration',
      'Phone Number': '013-7741029',
      'Guardian Name': 'HAMZAH BIN OSMAN',
      'Guardian Phone Number': '019-6620194',
      'Guardian NRIC': '',
      Suffix: '/31',
      Funding: 'PTPTN',
      'SPM Credits / Qual': 5,
      Nationality: 'Malaysian',
      Race: 'Melayu',
      Religion: 'Islam',
      Email: '',
      'Home Address': '',
      'MySPIKE ID': '',
      'OKU Status': 'NO',
      Status: '',
    },
    {
      'Track*': 'SKM',
      'Student ID*': '2608S1022',
      'Full Name*': 'MUHAMMAD FAIZAL BIN ROSLI',
      'NRIC / Passport*': '080921-05-0511',
      'Intake / Session*': '7th Batch',
      'Registration Date*': '2026-08-03',
      'Programme Code': '',
      'Programme Name': 'Automotive Diagnostic',
      'Phone Number': '',
      'Guardian Name': '',
      'Guardian Phone Number': '',
      'Guardian NRIC': '',
      Suffix: '',
      Funding: 'PTPK',
      'SPM Credits / Qual': 'SPM',
      Nationality: 'Malaysian',
      Race: 'Melayu',
      Religion: 'Islam',
      Email: '',
      'Home Address': '',
      'MySPIKE ID': '',
      'OKU Status': 'NO',
      Status: '',
    },
  ];

  const guideRows: Array<Record<string, unknown>> = [
    {
      Track: 'COMPULSORY (*)',
      Code: '6 COLUMNS',
      'Short / Ref': 'REQUIRED',
      'Programme Name':
        'Columns marked with * are the ONLY COMPULSORY fields for legacy migration & bulk intake: Track*, Student ID*, Full Name*, NRIC / Passport*, Intake / Session*, Registration Date* (YYYY-MM-DD).',
      'MQA / NOSS Code': 'Rows are rejected ONLY if any of these 6 compulsory fields is blank or invalid.',
      Duration: 'Registration Date* format: YYYY-MM-DD',
      'Tuition Fee (RM)': '-',
      'Uniform Fee (RM)': '-',
      'Entry Requirement': 'Delete or overwrite the 2 sample rows in Sheet 1 before production upload.',
    },
    {
      Track: 'STATUS & STAGING',
      Code: 'OPTIONAL',
      'Short / Ref': 'STAGING SAFE',
      'Programme Name':
        'Optional Status column accepts: STAGING / INACTIVE / MIGRATION_STAGING, ACTIVE, ACTIVE_PRACTICAL, ACTIVE_LI, COMPLETE / COMPLETED, TRAINING_ENDED, QUIT, MIA. When "Import as Inactive / Migration Staging" is checked (recommended for legacy files), all imported rows save as MIGRATION_STAGING and do not affect Dashboard/BOD KPIs until promoted.',
      'MQA / NOSS Code': 'Staging relaxes SPM credit, age, and OKU hard rejections',
      Duration: 'Promote via Bulk Action Bar in Registry',
      'Tuition Fee (RM)': '-',
      'Uniform Fee (RM)': '-',
      'Entry Requirement': 'Uncheck Staging mode only for live active intake uploads.',
    },
    {
      Track: 'PROGRAMME & LEGACY',
      Code: 'OPTIONAL / FUZZY',
      'Short / Ref': 'PASS-THROUGH',
      'Programme Name':
        'Provide Programme Code and/or Programme Name. Exact active codes/names assign directly; fuzzy keywords auto-assign and flag Verify Programme. Legacy, closed, or renamed courses that do not match an active rule are preserved verbatim with RM 0 default fees and flagged for review instead of rejected.',
      'MQA / NOSS Code': 'Blank entries default to UNASSIGNED (RM 0 fees)',
      Duration: 'Verify Programme badge shown in Registry',
      'Tuition Fee (RM)': 'RM 0 if Legacy/Unassigned',
      'Uniform Fee (RM)': 'RM 0 if Legacy/Unassigned',
      'Entry Requirement': 'Use Bulk Map Programme or Edit Modal to link or confirm.',
    },
    {
      Track: 'OPTIONAL DEFAULTS',
      Code: '15 COLUMNS',
      'Short / Ref': 'MAY BE BLANK',
      'Programme Name':
        'Missing phone numbers, Guardian Name/NRIC, Home Address, Email, or MySPIKE ID import cleanly (default "") and appear in Profiles Flagged for Review / Follow-Up. Other defaults: Suffix (/31), Funding (PTPTN/PTPK), SPM Credits / Qual (3 for Diploma / SPM for SKM), Nationality (Malaysian), Race (Melayu), Religion (Islam), OKU Status (NO).',
      'MQA / NOSS Code': 'Supported Funding: PTPTN, PTPK, CASH_FULL, CASH_INSTALLMENT',
      Duration: 'Diploma requires SPM Credits >= 3 in live intake',
      'Tuition Fee (RM)': '-',
      'Uniform Fee (RM)': '-',
      'Entry Requirement': 'SKM S2 & S6 require Age >= 16 & Non-OKU; other SKM require Age >= 15 in live intake',
    },
    ...effectiveDip.map((d) => ({
      Track: 'DIPLOMA',
      Code: d.code,
      'Short / Ref': d.shortCode,
      'Programme Name': d.isLegacy ? `${d.name} [LEGACY / CLOSED]` : d.name,
      'MQA / NOSS Code': d.mqaCode,
      Duration: `${d.semesters} Semesters`,
      'Tuition Fee (RM)': d.promoTuition,
      'Uniform Fee (RM)': d.uniformFee,
      'Entry Requirement': `SPM Pass with >= ${d.minSpmCredits} Credits`,
    })),
    ...effectiveSkm.map((s) => ({
      Track: 'SKM',
      Code: s.code,
      'Short / Ref': `Tahap ${s.tahap}`,
      'Programme Name': s.isLegacy ? `${s.name} [LEGACY / CLOSED]` : s.name,
      'MQA / NOSS Code': s.nossCode,
      Duration: `${s.classroomMonths} + ${s.liMonths} Months`,
      'Tuition Fee (RM)': s.tuitionFee,
      'Uniform Fee (RM)': s.uniformFee,
      'Entry Requirement': `Min Age >= ${s.minAge}${s.requireNonOku ? ' · Strictly Non-OKU' : ' · OKU disclosed if applicable'}`,
    })),
  ];

  const wb = XLSX.utils.book_new();
  const wsData = XLSX.utils.json_to_sheet(sampleRows);
  wsData['!cols'] = [
    { wch: 11 }, // Track*
    { wch: 14 }, // Student ID*
    { wch: 28 }, // Full Name*
    { wch: 18 }, // NRIC / Passport*
    { wch: 18 }, // Intake / Session*
    { wch: 19 }, // Registration Date*
    { wch: 15 }, // Programme Code
    { wch: 34 }, // Programme Name
    { wch: 16 }, // Phone Number
    { wch: 24 }, // Guardian Name
    { wch: 22 }, // Guardian Phone Number
    { wch: 16 }, // Guardian NRIC
    { wch: 9 },  // Suffix
    { wch: 16 }, // Funding
    { wch: 18 }, // SPM Credits / Qual
    { wch: 13 }, // Nationality
    { wch: 11 }, // Race
    { wch: 11 }, // Religion
    { wch: 24 }, // Email
    { wch: 30 }, // Home Address
    { wch: 14 }, // MySPIKE ID
    { wch: 11 }, // OKU Status
    { wch: 18 }, // Status
  ];
  const wsGuide = XLSX.utils.json_to_sheet(guideRows);
  wsGuide['!cols'] = [
    { wch: 18 },
    { wch: 18 },
    { wch: 14 },
    { wch: 56 },
    { wch: 30 },
    { wch: 26 },
    { wch: 20 },
    { wch: 20 },
    { wch: 38 },
  ];
  XLSX.utils.book_append_sheet(wb, wsData, 'Combined Student Registration');
  XLSX.utils.book_append_sheet(wb, wsGuide, 'Programme Codes & Guide');
  XLSX.writeFile(wb, 'GIS_Combined_Student_Upload_Template.xlsx');
}

function getCell(row: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (key in row && row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== '') {
      return row[key];
    }
  }
  return '';
}

function normalizeExcelDate(raw: unknown): string {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 80000) {
    const parsed = XLSX.SSF.parse_date_code(raw);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      const mm = String(parsed.m).padStart(2, '0');
      const dd = String(parsed.d).padStart(2, '0');
      return `${parsed.y}-${mm}-${dd}`;
    }
  }
  const str = String(raw ?? '').trim();
  if (!str) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const slashMatch = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (slashMatch) {
    return `${slashMatch[3]}-${slashMatch[2].padStart(2, '0')}-${slashMatch[1].padStart(2, '0')}`;
  }
  return '';
}

function normalizeNricInput(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (/^\d{11}$/.test(s)) {
    return s.padStart(12, '0');
  }
  return s;
}

export interface CombinedUploadSkip {
  rowNumber: number;
  studentId: string;
  reason: string;
}

export interface CombinedUploadFlaggedProfile {
  rowNumber: number;
  track: 'DIPLOMA' | 'SKM';
  studentId: string;
  fullName: string;
  programmeCode: string;
  programmeNeedsReview: boolean;
  programmeReviewNote: string;
  missingFields: string[];
}

export interface CombinedUploadResult {
  diplomaImported: number;
  skmImported: number;
  skippedRows: CombinedUploadSkip[];
  flaggedProfiles: CombinedUploadFlaggedProfile[];
}

export interface CombinedUploadOptions {
  actorUid: string;
  actorRole?: UserRole;
  existingDiplomaIds?: Set<string>;
  existingSkmIds?: Set<string>;
  importAsStaging?: boolean;
}

function buildRawProgrammeDisplay(rawCode: string, rawName: string): string {
  if (rawCode && rawName) return `${rawCode} — ${rawName}`;
  return rawCode || rawName;
}

const DIPLOMA_FUZZY_KEYWORDS: Array<{ code: string; keywords: string[] }> = [
  { code: 'D1', keywords: ['tourism', 'pelancongan', 'hospitality', 'hotel', 'travel'] },
  { code: 'D2', keywords: ['culinary', 'kulinari', 'pastry', 'pastri', 'bakery', 'masakan', 'chef', 'food'] },
  {
    code: 'D3',
    keywords: [
      'early childhood',
      'pre school',
      'preschool',
      'kanak-kanak',
      'kanak',
      'tadika',
      'taska',
      'asuhan',
      'pendidikan awal',
    ],
  },
  { code: 'D5', keywords: ['automotive', 'automotif', 'kenderaan', 'mechanic', 'mekanik', 'diagnostik'] },
  { code: 'D6', keywords: ['logistics', 'logistik', 'transportation', 'pengangkutan', 'supply chain', 'freight'] },
  { code: 'D7', keywords: ['maritime', 'maritim', 'shipping', 'port', 'pelabuhan', 'marine'] },
  {
    code: 'D4',
    keywords: ['business', 'perniagaan', 'pentadbiran', 'admin', 'commerce', 'perdagangan', 'office'],
  },
];

const SKM_FUZZY_KEYWORDS: Array<{ code: string; keywords: string[] }> = [
  { code: 'S3', keywords: ['satu fasa', 'single phase', '1 phase', '1-phase', '1 fasa'] },
  { code: 'S4', keywords: ['tiga fasa', 'three phase', '3 phase', '3-phase', '3 fasa'] },
  { code: 'S5', keywords: ['elektrik', 'electrical', 'electric', 'wiring', 'pendawaian'] },
  { code: 'S9', keywords: ['gas tungsten', 'gtaw', 'tig'] },
  { code: 'S8', keywords: ['kimpalan', 'welding', 'arka logam', 'smaw', 'berperisai'] },
  {
    code: 'S2',
    keywords: [
      'awal kanak-kanak',
      'kanak-kanak',
      'kanak',
      'early childhood',
      'pengasuhan',
      'permata',
      'taska',
      'asuhan',
    ],
  },
  { code: 'S6', keywords: ['orang tua', 'pusat jagaan', 'elderly', 'aged care', 'caregiver'] },
  { code: 'S7b', keywords: ['penyediaan', 'penghasilan makanan'] },
  { code: 'S7a', keywords: ['culinary', 'kulinari', 'pastry', 'pastri', 'seni kulinari', 'masakan', 'kitchen', 'makanan'] },
  { code: 'S10', keywords: ['selepas jualan', 'after sales', 'aftersales', 'operasi servis', 'service advisor'] },
  { code: 'S1', keywords: ['automotif', 'automotive', 'kenderaan', 'diagnostik', 'mechanic', 'mekanik'] },
];

const GENERIC_TOKENS = new Set([
  'diploma',
  'management',
  'pengurusan',
  'dalam',
  'program',
  'sijil',
  'kemahiran',
  'malaysia',
  'tahap',
  'operasi',
  'servis',
  'proses',
  'single',
  'tier',
  'kursus',
]);

export function matchDiplomaProgramme(
  rawCode: string,
  rawName: string,
  dipProgrammes: DiplomaProgrammeRule[]
): { prog: DiplomaProgrammeRule | null; needsReview: boolean; reviewNote: string } {
  const activeProgrammes = dipProgrammes.filter((p) => !p.isLegacy);
  const codeLower = rawCode.trim().toLowerCase();
  const nameLower = rawName.trim().toLowerCase();
  const rawDisplay = buildRawProgrammeLabelSafe(rawCode, rawName);

  if (codeLower) {
    const exactCode = activeProgrammes.find(
      (p) => p.shortCode.toLowerCase() === codeLower || p.code.toLowerCase() === codeLower
    );
    if (exactCode) return { prog: exactCode, needsReview: false, reviewNote: '' };
  }

  if (nameLower) {
    const exactName = activeProgrammes.find(
      (p) =>
        p.name.toLowerCase() === nameLower ||
        p.shortCode.toLowerCase() === nameLower ||
        p.code.toLowerCase() === nameLower
    );
    if (exactName) return { prog: exactName, needsReview: false, reviewNote: '' };
  }

  const haystack = `${codeLower} ${nameLower}`.trim();
  if (!haystack) {
    return {
      prog: null,
      needsReview: true,
      reviewNote: 'Unverified/blank programme: Blank',
    };
  }

  for (const rule of DIPLOMA_FUZZY_KEYWORDS) {
    if (rule.keywords.some((kw) => haystack.includes(kw))) {
      const matched = activeProgrammes.find((p) => p.code.toUpperCase() === rule.code.toUpperCase());
      if (matched) {
        return {
          prog: matched,
          needsReview: true,
          reviewNote: `Fuzzy matched from: ${rawDisplay}`.slice(0, 300),
        };
      }
    }
  }

  const tokens = haystack
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 4 && !GENERIC_TOKENS.has(t));
  if (tokens.length > 0) {
    const tokenMatch = activeProgrammes.find((p) => {
      const pText = `${p.shortCode} ${p.name}`.toLowerCase();
      return tokens.some((t) => pText.includes(t));
    });
    if (tokenMatch) {
      return {
        prog: tokenMatch,
        needsReview: true,
        reviewNote: `Fuzzy matched from: ${rawDisplay}`.slice(0, 300),
      };
    }
  }

  return {
    prog: null,
    needsReview: true,
    reviewNote: `Legacy/unmapped course: ${rawDisplay}`.slice(0, 300),
  };
}

export function matchSkmProgramme(
  rawCode: string,
  rawName: string,
  skmProgrammes: SkmProgrammeRule[]
): { prog: SkmProgrammeRule | null; needsReview: boolean; reviewNote: string } {
  const activeProgrammes = skmProgrammes.filter((p) => !p.isLegacy);
  const codeLower = rawCode.trim().toLowerCase();
  const nameLower = rawName.trim().toLowerCase();
  const rawDisplay = buildRawProgrammeLabelSafe(rawCode, rawName);

  if (codeLower) {
    const exactCode = activeProgrammes.find((p) => p.code.toLowerCase() === codeLower);
    if (exactCode) return { prog: exactCode, needsReview: false, reviewNote: '' };
  }

  if (nameLower) {
    const exactName = activeProgrammes.find(
      (p) => p.name.toLowerCase() === nameLower || p.code.toLowerCase() === nameLower
    );
    if (exactName) return { prog: exactName, needsReview: false, reviewNote: '' };
  }

  const haystack = `${codeLower} ${nameLower}`.trim();
  if (!haystack) {
    return {
      prog: null,
      needsReview: true,
      reviewNote: 'Unverified/blank programme: Blank',
    };
  }

  for (const rule of SKM_FUZZY_KEYWORDS) {
    if (rule.keywords.some((kw) => haystack.includes(kw))) {
      const matched = activeProgrammes.find((p) => p.code.toLowerCase() === rule.code.toLowerCase());
      if (matched) {
        return {
          prog: matched,
          needsReview: true,
          reviewNote: `Fuzzy matched from: ${rawDisplay}`.slice(0, 300),
        };
      }
    }
  }

  const tokens = haystack
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 4 && !GENERIC_TOKENS.has(t));
  if (tokens.length > 0) {
    const tokenMatch = activeProgrammes.find((p) => {
      const pText = `${p.code} ${p.name}`.toLowerCase();
      return tokens.some((t) => pText.includes(t));
    });
    if (tokenMatch) {
      return {
        prog: tokenMatch,
        needsReview: true,
        reviewNote: `Fuzzy matched from: ${rawDisplay}`.slice(0, 300),
      };
    }
  }

  return {
    prog: null,
    needsReview: true,
    reviewNote: `Legacy/unmapped course: ${rawDisplay}`.slice(0, 300),
  };
}

function buildRawProgrammeLabelSafe(rawCode: string, rawName: string): string {
  return buildRawProgrammeDisplay(rawCode.trim(), rawName.trim());
}

function resolveDiplomaStatusFromUpload(
  rawStatus: string,
  importAsStaging: boolean
): DiplomaAcademicStatus {
  const up = rawStatus.trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (importAsStaging || up === 'STAGING' || up === 'INACTIVE' || up === 'MIGRATION_STAGING') {
    return 'MIGRATION_STAGING';
  }
  if (!up || up === 'ACTIVE' || up === 'ACTIVE_GIS') return 'ACTIVE_GIS';
  if (up === 'ACTIVE_PRACTICAL' || up === 'PRACTICAL' || up === 'LI' || up === 'ACTIVE_LI') {
    return 'ACTIVE_PRACTICAL';
  }
  if (up === 'COMPLETED_PRACTICAL') return 'COMPLETED_PRACTICAL';
  if (up === 'DEFERRED' || up === 'DEFER') return 'DEFERRED';
  if (up === 'ITQ') return 'ITQ';
  if (up === 'QUIT') return 'QUIT';
  if (up === 'MIA') return 'MIA';
  if (up === 'COMPLETE' || up === 'COMPLETED' || up === 'TRAINING_ENDED' || up === 'GRADUATED') {
    return 'COMPLETED';
  }
  return 'ACTIVE_GIS';
}

function resolveSkmStatusFromUpload(
  rawStatus: string,
  importAsStaging: boolean
): SkmTrainingStatus {
  const up = rawStatus.trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (importAsStaging || up === 'STAGING' || up === 'INACTIVE' || up === 'MIGRATION_STAGING') {
    return 'MIGRATION_STAGING';
  }
  if (!up || up === 'ACTIVE' || up === 'ACTIVE_GIS') return 'ACTIVE_GIS';
  if (up === 'ACTIVE_LI' || up === 'ACTIVE_PRACTICAL' || up === 'LI' || up === 'PRACTICAL') {
    return 'ACTIVE_LI';
  }
  if (up === 'TRAINING_ENDED' || up === 'ENDED') return 'TRAINING_ENDED';
  if (up === 'COMPLETE' || up === 'COMPLETED' || up === 'GRADUATED') return 'COMPLETE';
  if (up === 'MIA') return 'MIA';
  if (up === 'MC') return 'MC';
  if (up === 'ITQ') return 'ITQ';
  if (up === 'QUIT') return 'QUIT';
  if (up === 'FAILED_REPEAT' || up === 'REPEAT') return 'FAILED_REPEAT';
  return 'ACTIVE_GIS';
}

export async function parseAndRouteCombinedUpload(
  rows: Array<Record<string, unknown>>,
  dipSchedule: FeeScheduleConfig | undefined,
  skmSchedule: FeeScheduleConfig | undefined,
  options: CombinedUploadOptions
): Promise<CombinedUploadResult> {
  const { actorUid, actorRole, existingDiplomaIds, existingSkmIds, importAsStaging = false } = options;

  const dipProgrammes =
    (dipSchedule?.programmes as DiplomaProgrammeRule[] | undefined)?.length
      ? (dipSchedule?.programmes as DiplomaProgrammeRule[])
      : DIPLOMA_PROGRAMMES_SEED;
  const skmProgrammes =
    (skmSchedule?.programmes as SkmProgrammeRule[] | undefined)?.length
      ? (skmSchedule?.programmes as SkmProgrammeRule[])
      : SKM_PROGRAMMES_SEED;

  const dipRegFee = dipSchedule?.registrationFee ?? 2000;
  const dipIncentiveName = dipSchedule?.incentiveName || 'Biasiswa Sara Hidup';
  const dipIncentiveAmt = dipSchedule?.incentiveAmount ?? 4000;
  const dipVersion = dipSchedule?.versionCode || 'GIS/SY/V-OCT25';

  const skmRegFee = skmSchedule?.registrationFee ?? 1500;
  const skmVersion = skmSchedule?.versionCode || 'GIS/SY/V5- Ogos 2026';

  let diplomaImported = 0;
  let skmImported = 0;
  const skippedRows: CombinedUploadSkip[] = [];
  const flaggedProfiles: CombinedUploadFlaggedProfile[] = [];
  const seenDipDocIds = new Set<string>(existingDiplomaIds || []);
  const seenSkmDocIds = new Set<string>(existingSkmIds || []);

  for (let idx = 0; idx < rows.length; idx++) {
    const r = rows[idx];
    const rowNumber = idx + 2; // 1-based Excel row accounting for header row

    const trackRaw = String(getCell(r, ['Track*', 'Track', 'track'])).trim().toUpperCase();
    const sid = String(getCell(r, ['Student ID*', 'Student ID', 'studentId'])).trim();
    const fullName = String(getCell(r, ['Full Name*', 'Full Name', 'fullName'])).trim().toUpperCase();
    const nric = normalizeNricInput(getCell(r, ['NRIC / Passport*', 'NRIC / Passport', 'nricOrPassport']));
    const pCode = String(getCell(r, ['Programme Code', 'Programme Code*', 'programmeCode'])).trim();
    const pName = String(getCell(r, ['Programme Name', 'Programme', 'programmeName'])).trim();
    const intakeSession = String(
      getCell(r, ['Intake / Session*', 'Intake / Session', 'Intake Session', 'Batch', 'intakeSession'])
    ).trim();
    const rawRegDate = getCell(r, ['Registration Date*', 'Registration Date', 'Date Start*', 'Date Start', 'dateStart']);
    const regDate = normalizeExcelDate(rawRegDate);
    const phone = String(getCell(r, ['Phone Number', 'Phone Number*', 'Phone', 'phone'])).trim().slice(0, 40);
    const rawGuardianName = String(getCell(r, ['Guardian Name', 'Guardian Name*', 'guardianName']))
      .trim()
      .toUpperCase()
      .slice(0, 160);
    const guardianName = rawGuardianName === 'PARENT / GUARDIAN' ? '' : rawGuardianName;
    const guardianPhone = String(
      getCell(r, ['Guardian Phone Number', 'Guardian Phone Number*', 'Guardian Phone', 'guardianPhone'])
    )
      .trim()
      .slice(0, 40);

    if (
      !trackRaw &&
      !sid &&
      !fullName &&
      !nric &&
      !pCode &&
      !pName &&
      !intakeSession &&
      !rawRegDate &&
      !phone &&
      !guardianName &&
      !guardianPhone
    ) {
      continue; // Skip blank trailing spreadsheet rows silently
    }

    if (trackRaw !== 'DIPLOMA' && trackRaw !== 'SKM') {
      skippedRows.push({
        rowNumber,
        studentId: sid || '-',
        reason: `Invalid Track "${trackRaw || '(empty)'}" — must be DIPLOMA or SKM.`,
      });
      continue;
    }

    const missingCompulsory: string[] = [];
    if (!sid) missingCompulsory.push('Student ID');
    if (!fullName) missingCompulsory.push('Full Name');
    if (!nric) missingCompulsory.push('NRIC / Passport');
    if (!intakeSession) missingCompulsory.push('Intake / Session');
    if (!regDate) missingCompulsory.push('Registration Date (YYYY-MM-DD)');

    if (missingCompulsory.length > 0) {
      skippedRows.push({
        rowNumber,
        studentId: sid || '-',
        reason: `Missing or invalid compulsory column(s): ${missingCompulsory.join(', ')}.`,
      });
      continue;
    }

    const sanitizedSid = sid.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!sanitizedSid) {
      skippedRows.push({
        rowNumber,
        studentId: sid,
        reason: 'Student ID contains no valid alphanumeric characters.',
      });
      continue;
    }

    const fundingRaw = String(getCell(r, ['Funding', 'fundingMode'])).trim().toUpperCase();
    const nationality = String(getCell(r, ['Nationality']) || 'Malaysian').trim().slice(0, 60);
    const race = String(getCell(r, ['Race']) || 'Melayu').trim().slice(0, 40);
    const religion = String(getCell(r, ['Religion']) || 'Islam').trim().slice(0, 40);
    const email = String(getCell(r, ['Email']) || '').trim().slice(0, 160);
    const homeAddress = String(getCell(r, ['Home Address']) || '').trim().slice(0, 400);
    const guardianNric = normalizeNricInput(getCell(r, ['Guardian NRIC'])).slice(0, 40);
    const okuRaw =
      String(getCell(r, ['OKU Status']) || 'NO').trim().toUpperCase() === 'YES' ? 'YES' : 'NO';
    const rawStatus = String(
      getCell(r, ['Status', 'Academic Status', 'Training Status', 'status', 'academicStatus', 'trainingStatus'])
    ).trim();

    if (trackRaw === 'DIPLOMA') {
      if (actorRole && !canEditDiplomaIntakeOrContact(actorRole)) {
        skippedRows.push({
          rowNumber,
          studentId: sid,
          reason: 'Current staff role cannot register Diploma students.',
        });
        continue;
      }

      const docId = `dip_${sanitizedSid}`.slice(0, 128);
      if (seenDipDocIds.has(docId)) {
        skippedRows.push({
          rowNumber,
          studentId: sid,
          reason: 'Student ID already exists in Diploma registry or earlier in upload.',
        });
        continue;
      }

      const dipMatch = matchDiplomaProgramme(pCode, pName, dipProgrammes);
      const prog = dipMatch.prog;
      const hasRawProg = Boolean(pCode || pName);
      let dipNeedsReview = dipMatch.needsReview;
      let dipReviewNote = dipMatch.reviewNote;

      const rawSpmCell = getCell(r, ['SPM Credits / Qual', 'SPM Credits']);
      const parsedSpm =
        String(rawSpmCell).trim() === ''
          ? 3
          : Number.isFinite(Number(rawSpmCell))
            ? Math.floor(Number(rawSpmCell))
            : -1;
      const minRequiredCredits = prog ? prog.minSpmCredits || 3 : 3;
      let spmCredits = parsedSpm;

      if (!importAsStaging) {
        if (parsedSpm < minRequiredCredits || parsedSpm > 20) {
          skippedRows.push({
            rowNumber,
            studentId: sid,
            reason: `Diploma requires >= ${minRequiredCredits} SPM credits (received: ${String(rawSpmCell)}).`,
          });
          continue;
        }
      } else if (parsedSpm < minRequiredCredits || parsedSpm > 20) {
        spmCredits = parsedSpm < 0 ? 0 : Math.min(20, parsedSpm);
        dipNeedsReview = true;
        const spmWarn = `SPM credits (${String(rawSpmCell) || 'blank'}) below ${minRequiredCredits}`;
        dipReviewNote = dipReviewNote ? `${dipReviewNote} · ${spmWarn}`.slice(0, 300) : spmWarn;
      }

      const resolvedDipCode = prog
        ? prog.shortCode
        : hasRawProg
          ? (pCode || 'LEGACY').slice(0, 40)
          : 'UNASSIGNED';
      const resolvedDipName = prog
        ? prog.name
        : hasRawProg
          ? (pName || pCode).slice(0, 160)
          : 'UNASSIGNED (PENDING VERIFICATION)';
      const resolvedDipMqa = prog ? prog.mqaCode : hasRawProg ? 'LEGACY' : 'PENDING';

      const expectedEndDate = prog
        ? addMonthsISO(regDate, (prog.semesters || 9) * 4) || regDate
        : regDate;
      const fundingMode: DiplomaStudent['fundingMode'] =
        fundingRaw === 'CASH_FULL' || fundingRaw === 'CASH'
          ? 'CASH_FULL'
          : fundingRaw === 'CASH_INSTALLMENT'
            ? 'CASH_INSTALLMENT'
            : fundingRaw === 'SPONSORED'
              ? 'SPONSORED'
              : 'PTPTN';

      const newDip: Omit<DiplomaStudent, 'createdAt' | 'updatedAt'> = {
        id: docId,
        studentId: sid.slice(0, 40),
        idSuffix: String(getCell(r, ['Suffix']) || '/31').trim().slice(0, 16) || '/31',
        fullName: fullName.slice(0, 160),
        nricOrPassport: nric.slice(0, 40),
        gender: inferGenderFromNric(nric) || 'MALE',
        dob: inferDobFromNric(nric) || '',
        nationality,
        race,
        religion,
        okuStatus: okuRaw,
        phone,
        email,
        homeAddress,
        spmCredits,
        programmeCode: resolvedDipCode,
        programmeName: resolvedDipName,
        mqaCode: resolvedDipMqa,
        programmeNeedsReview: dipNeedsReview,
        programmeReviewNote: dipReviewNote,
        intakeSession: intakeSession.slice(0, 40),
        dateStart: regDate,
        expectedEndDate,
        currentPart: 1,
        academicStatus: resolveDiplomaStatusFromUpload(rawStatus, importAsStaging),
        eiptsSyncStatus: 'PENDING_QUARTERLY_UPDATE',
        feeScheduleVersion: dipVersion,
        guardian: {
          name: guardianName,
          nric: guardianNric,
          relationship: 'Parent / Guardian',
          phone: guardianPhone,
          homePhone: '',
          email: '',
          address: homeAddress,
        },
        fundingMode,
        ptptnStatus: fundingMode === 'PTPTN' ? 'NEW' : 'INACTIVE',
        approvedLoanAmount: 0,
        scholarshipName: dipIncentiveName,
        scholarshipAmount: prog ? dipIncentiveAmt : 0,
        balances: {
          registrationFee: prog ? dipRegFee : 0,
          registrationPaid: 0,
          uniformFee: prog ? prog.uniformFee : 0,
          uniformPaid: 0,
          tuitionFee: prog ? prog.promoTuition : 0,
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
        hostel: { status: 'OWN_ACCOMMODATION', deposit: 0, outstanding: 0, monthsOutstanding: 0 },
        subjects: [],
        documentChecklist: createDefaultDocumentChecklist(),
        createdBy: actorUid,
      };

      await upsertDiplomaStudent(newDip, true);
      seenDipDocIds.add(docId);
      diplomaImported++;
      const dipMissing = getMissingProfileFields(newDip);
      if (dipMissing.length > 0 || newDip.programmeNeedsReview) {
        flaggedProfiles.push({
          rowNumber,
          track: 'DIPLOMA',
          studentId: newDip.studentId,
          fullName: newDip.fullName,
          programmeCode: newDip.programmeCode,
          programmeNeedsReview: Boolean(newDip.programmeNeedsReview),
          programmeReviewNote: newDip.programmeReviewNote || '',
          missingFields: dipMissing,
        });
      }
    } else {
      if (actorRole && !canEditSkmIntakeOrContact(actorRole)) {
        skippedRows.push({
          rowNumber,
          studentId: sid,
          reason: 'Current staff role cannot register SKM trainees.',
        });
        continue;
      }

      const docId = `skm_${sanitizedSid}`.slice(0, 128);
      if (seenSkmDocIds.has(docId)) {
        skippedRows.push({
          rowNumber,
          studentId: sid,
          reason: 'Student ID already exists in SKM registry or earlier in upload.',
        });
        continue;
      }

      const skmMatch = matchSkmProgramme(pCode, pName, skmProgrammes);
      const prog = skmMatch.prog;
      const hasRawProg = Boolean(pCode || pName);
      let skmNeedsReview = skmMatch.needsReview;
      let skmReviewNote = skmMatch.reviewNote;

      const dob = inferDobFromNric(nric);
      const age = computeAge(dob, nric);
      const minAge = prog ? prog.minAge ?? 15 : 15;
      if (age > 0 && age < minAge) {
        if (!importAsStaging) {
          skippedRows.push({
            rowNumber,
            studentId: sid,
            reason: `${prog ? prog.code : 'SKM'} requires minimum age >= ${minAge} (inferred age from NRIC: ${age}).`,
          });
          continue;
        }
        skmNeedsReview = true;
        const ageWarn = `Age ${age} below ${minAge}`;
        skmReviewNote = skmReviewNote ? `${skmReviewNote} · ${ageWarn}`.slice(0, 300) : ageWarn;
      }

      if (prog?.requireNonOku && okuRaw === 'YES') {
        if (!importAsStaging) {
          skippedRows.push({
            rowNumber,
            studentId: sid,
            reason: `${prog.code} (${prog.name}) strictly requires Non-OKU eligibility.`,
          });
          continue;
        }
        skmNeedsReview = true;
        const okuWarn = `OKU=YES disclosed for ${prog.code}`;
        skmReviewNote = skmReviewNote ? `${skmReviewNote} · ${okuWarn}`.slice(0, 300) : okuWarn;
      }

      const parsedYear = Number(regDate.slice(0, 4));
      const intakeYear =
        Number.isFinite(parsedYear) && parsedYear >= 2000 && parsedYear <= 2040
          ? parsedYear
          : new Date().getFullYear();

      const ptpkStatus: SkmTrainee['ptpkStatus'] =
        fundingRaw === 'CASH' ||
        fundingRaw === 'CASH_FULL' ||
        fundingRaw === 'CASH_INSTALLMENT' ||
        fundingRaw === 'SPONSORED'
          ? 'CASH'
          : 'PTPK';

      const myspikeId = String(getCell(r, ['MySPIKE ID']) || '').trim().slice(0, 40);
      const batchNumber = intakeSession.slice(0, 40) || '7th Batch';
      const academicQual =
        String(getCell(r, ['SPM Credits / Qual', 'Academic Qual']) || 'SPM').trim().slice(0, 120) || 'SPM';

      const resolvedSkmCode = prog
        ? prog.code
        : hasRawProg
          ? (pCode || 'LEGACY').slice(0, 40)
          : 'UNASSIGNED';
      const resolvedSkmName = prog
        ? prog.name
        : hasRawProg
          ? (pName || pCode).slice(0, 160)
          : 'UNASSIGNED (PENDING VERIFICATION)';
      const resolvedSkmNoss = prog ? prog.nossCode : hasRawProg ? 'LEGACY' : 'PENDING';
      const resolvedSkmTahap = prog ? prog.tahap : hasRawProg ? 'LEGACY' : 'PENDING';

      const newSkm: Omit<SkmTrainee, 'createdAt' | 'updatedAt'> = {
        id: docId,
        studentId: sid.slice(0, 40),
        myspikeId,
        myspikeStatus: myspikeId ? 'REGISTERED' : 'UNREGISTERED',
        fullName: fullName.slice(0, 160),
        nricOrPassport: nric.slice(0, 40),
        gender: inferGenderFromNric(nric) || 'MALE',
        dob,
        race,
        academicQual,
        okuStatus: okuRaw,
        okuDetails: okuRaw === 'YES' ? String(getCell(r, ['OKU Details']) || 'Declared on intake upload').slice(0, 200) : '',
        phone,
        email,
        homeAddress,
        programmeCode: resolvedSkmCode,
        programmeName: resolvedSkmName,
        nossCode: resolvedSkmNoss,
        tahap: resolvedSkmTahap,
        programmeNeedsReview: skmNeedsReview,
        programmeReviewNote: skmReviewNote,
        intakeYear,
        batchNumber,
        classroomMonths: prog ? prog.classroomMonths : 0,
        liMonths: prog ? prog.liMonths : 0,
        dateStart: regDate,
        industrialTrainingStart: prog ? addMonthsISO(regDate, prog.classroomMonths) || regDate : regDate,
        projectedDateEnd: prog
          ? addMonthsISO(regDate, prog.classroomMonths + prog.liMonths) || regDate
          : regDate,
        deferredFinalExamDate: '',
        hostCompany: { name: '', address: '', supervisor: '', phone: '' },
        ptpkStatus,
        approvedPtpkAmount: prog && ptpkStatus === 'PTPK' ? prog.tuitionFee : 0,
        trainingStatus: resolveSkmStatusFromUpload(rawStatus, importAsStaging),
        feeScheduleVersion: skmVersion,
        guardian: {
          name: guardianName,
          nric: guardianNric,
          relationship: 'Parent / Guardian',
          phone: guardianPhone,
          homePhone: '',
          email: '',
          address: homeAddress,
        },
        balances: {
          registrationFee: prog ? skmRegFee : 0,
          registrationPaid: 0,
          uniformFee: prog ? prog.uniformFee : 0,
          uniformPaid: 0,
          tuitionFee: prog ? prog.tuitionFee : 0,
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
        hostel: { status: 'OWN_ACCOMMODATION', deposit: 0, outstanding: 0, monthsOutstanding: 0 },
        competencies: [],
        documentChecklist: createDefaultDocumentChecklist(),
        createdBy: actorUid,
      };

      await upsertSkmTrainee(newSkm, true);
      seenSkmDocIds.add(docId);
      skmImported++;
      const skmMissing = getMissingProfileFields(newSkm);
      if (skmMissing.length > 0 || newSkm.programmeNeedsReview) {
        flaggedProfiles.push({
          rowNumber,
          track: 'SKM',
          studentId: newSkm.studentId,
          fullName: newSkm.fullName,
          programmeCode: newSkm.programmeCode,
          programmeNeedsReview: Boolean(newSkm.programmeNeedsReview),
          programmeReviewNote: newSkm.programmeReviewNote || '',
          missingFields: skmMissing,
        });
      }
    }
  }

  return {
    diplomaImported,
    skmImported,
    skippedRows,
    flaggedProfiles,
  };
}

export function exportBodExecutiveWorkbook(
  asAtDate: string,
  diplomaRows: Array<Record<string, unknown>>,
  diplomaStatusRows: Array<Record<string, unknown>>,
  diplomaFinanceRows: Array<Record<string, unknown>>,
  skmActiveRows: Array<Record<string, unknown>>,
  skmEndedRows: Array<Record<string, unknown>>
): void {
  const wb = XLSX.utils.book_new();
  const wsDip = XLSX.utils.json_to_sheet(diplomaRows);
  XLSX.utils.book_append_sheet(wb, wsDip, 'Diploma Matrix');

  const wsDipStatus = XLSX.utils.json_to_sheet([...diplomaStatusRows, {}, ...diplomaFinanceRows]);
  XLSX.utils.book_append_sheet(wb, wsDipStatus, 'Diploma Status & Finance');

  const wsSkm = XLSX.utils.json_to_sheet([
    { Section: `SKM ACTIVE @ GIS (As At ${asAtDate})` },
    ...skmActiveRows,
    {},
    { Section: `SKM TRAINING ENDED (As At ${asAtDate})` },
    ...skmEndedRows,
  ]);
  XLSX.utils.book_append_sheet(wb, wsSkm, 'SKM Summary');

  XLSX.writeFile(wb, `GIS_BOD_Summary_${asAtDate}.xlsx`);
}

export interface MasterlistUnmatchedRow {
  rowNumber: number;
  identifier: string;
  name: string;
  reason: string;
}

export interface MasterlistUpdatedDetail {
  studentId: string;
  fullName: string;
  track: 'DIPLOMA' | 'SKM';
  fieldsUpdated: string[];
}

export interface MasterlistMergeResult {
  matchedUpdated: number;
  matchedNoChanges: number;
  unmatchedRows: MasterlistUnmatchedRow[];
  updatedDetails: MasterlistUpdatedDetail[];
}

export interface MasterlistMergeOptions {
  diplomaStudents: DiplomaStudent[];
  skmTrainees: SkmTrainee[];
  skmBatches: SkmCohortBatch[];
  staffUsers: UserAccount[];
  overwriteExisting?: boolean;
  actorUid: string;
  actorRole?: UserRole;
}

function normalizeHeaderKey(header: string): string {
  return header.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function buildNormalizedRowLookup(row: Record<string, unknown>): Map<string, string> {
  const map = new Map<string, string>();
  for (const [rawKey, rawVal] of Object.entries(row)) {
    const normKey = normalizeHeaderKey(rawKey);
    if (!normKey) continue;
    const strVal = rawVal === undefined || rawVal === null ? '' : String(rawVal).trim();
    if (!map.has(normKey) || (strVal !== '' && map.get(normKey) === '')) {
      map.set(normKey, strVal);
    }
  }
  return map;
}

function getMasterlistCell(lookup: Map<string, string>, aliases: string[]): string {
  for (const alias of aliases) {
    const val = lookup.get(alias);
    if (val !== undefined && val !== '') {
      return val;
    }
  }
  return '';
}

function normalizeIdentityToken(val: string): string {
  return (val || '').replace(/[\s-]+/g, '').toUpperCase().trim();
}

function isBlankOrPlaceholderValue(val: unknown): boolean {
  const str = String(val ?? '').trim();
  if (!str) return true;
  const upper = str.toUpperCase();
  return (
    upper === 'PARENT / GUARDIAN' ||
    upper === 'UNREGISTERED' ||
    upper === '-' ||
    upper === 'N/A' ||
    upper === 'PENDING'
  );
}

function parseDiplomaFundingValue(raw: string): DiplomaStudent['fundingMode'] | null {
  const up = raw.trim().toUpperCase();
  if (!up) return null;
  if (up.includes('PTPTN')) return 'PTPTN';
  if (up.includes('INSTALLMENT') || up.includes('ANSURAN')) return 'CASH_INSTALLMENT';
  if (up.includes('SPONSOR') || up.includes('TAJA')) return 'SPONSORED';
  if (up.includes('CASH') || up.includes('TUNAI')) return 'CASH_FULL';
  return null;
}

function parseSkmFundingValue(raw: string): SkmTrainee['ptpkStatus'] | null {
  const up = raw.trim().toUpperCase();
  if (!up) return null;
  if (up.includes('PTPK')) return 'PTPK';
  if (up.includes('CASH') || up.includes('TUNAI') || up.includes('SPONSOR')) return 'CASH';
  return null;
}

function parseHostelStatusValue(raw: string): HostelInfo['status'] | null {
  const up = raw.trim().toUpperCase();
  if (!up) return null;
  if (up.includes('CHECKED_OUT') || up.includes('CHECK OUT') || up.includes('KELUAR')) {
    return 'CHECKED_OUT';
  }
  if (
    up === 'YES' ||
    up === 'YA' ||
    up.includes('IN_HOSTEL') ||
    up.includes('HOSTEL') ||
    up.includes('ASRAMA')
  ) {
    return 'IN_HOSTEL';
  }
  if (
    up === 'NO' ||
    up === 'TIDAK' ||
    up.includes('OWN') ||
    up.includes('SENDIRI') ||
    up.includes('LUAR')
  ) {
    return 'OWN_ACCOMMODATION';
  }
  return null;
}

function parseLoanAmountValue(raw: string): number | null {
  const cleaned = raw.replace(/[^0-9.]/g, '').trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0 || num > 500000) return null;
  return num;
}

function resolvePpStaffMatch(
  rawPpName: string,
  ppCandidates: UserAccount[]
): UserAccount | null {
  const query = rawPpName.trim().toLowerCase();
  if (!query) return null;
  const exact = ppCandidates.find(
    (u) => u.displayName.trim().toLowerCase() === query || u.email.trim().toLowerCase() === query
  );
  if (exact) return exact;
  return (
    ppCandidates.find((u) => {
      const name = u.displayName.trim().toLowerCase();
      return name.includes(query) || query.includes(name);
    }) || null
  );
}

export async function parseAndMergeMasterlistUpdate(
  file: File,
  options: MasterlistMergeOptions
): Promise<MasterlistMergeResult> {
  const {
    diplomaStudents,
    skmTrainees,
    skmBatches,
    staffUsers,
    overwriteExisting = false,
    actorRole,
  } = options;

  const rows = await parseSpreadsheetFile(file);
  if (rows.length === 0) {
    return {
      matchedUpdated: 0,
      matchedNoChanges: 0,
      unmatchedRows: [],
      updatedDetails: [],
    };
  }

  const ppCandidates = staffUsers.filter(
    (u) => u.status === 'ACTIVE' && (u.role === 'PP' || u.role === 'SKM_COORDINATOR')
  );

  let matchedUpdated = 0;
  let matchedNoChanges = 0;
  const unmatchedRows: MasterlistUnmatchedRow[] = [];
  const updatedDetails: MasterlistUpdatedDetail[] = [];

  for (let idx = 0; idx < rows.length; idx++) {
    const rawRow = rows[idx];
    const rowNumber = idx + 2;
    const lookup = buildNormalizedRowLookup(rawRow);

    if (lookup.size === 0 || Array.from(lookup.values()).every((v) => v === '')) {
      continue;
    }

    const rawSid = getMasterlistCell(lookup, [
      'studentid',
      'nomatrik',
      'matricno',
      'matricnumber',
      'idpelajar',
      'nopelajar',
      'matric',
    ]);
    const rawNric = normalizeNricInput(
      getMasterlistCell(lookup, [
        'nric',
        'ic',
        'nokp',
        'nokadpengenalan',
        'nricpassport',
        'nricorpassport',
        'icno',
        'mykad',
        'kadpengenalan',
        'passport',
      ])
    );
    const rawName = getMasterlistCell(lookup, [
      'fullname',
      'nama',
      'namapelajar',
      'namapenuh',
      'studentname',
      'name',
    ]).toUpperCase();
    const rawTrack = getMasterlistCell(lookup, ['track', 'programtrack', 'aliran']).toUpperCase();

    if (!rawSid && !rawNric && !rawName) {
      continue;
    }

    const normNric = normalizeIdentityToken(rawNric);
    const normSid = rawSid.trim().toUpperCase();
    const normName = rawName.trim().toUpperCase();

    let matchedDip: DiplomaStudent | undefined;
    let matchedSkm: SkmTrainee | undefined;

    const preferSkm = rawTrack === 'SKM';
    const preferDip = rawTrack === 'DIPLOMA';

    // 1. Match by normalized NRIC / Passport
    if (normNric.length >= 5) {
      const dipByNric = !preferSkm
        ? diplomaStudents.find((s) => normalizeIdentityToken(s.nricOrPassport) === normNric)
        : undefined;
      const skmByNric = !preferDip
        ? skmTrainees.find((t) => normalizeIdentityToken(t.nricOrPassport) === normNric)
        : undefined;
      if (dipByNric) matchedDip = dipByNric;
      else if (skmByNric) matchedSkm = skmByNric;
    }

    // 2. Match by exact Student ID
    if (!matchedDip && !matchedSkm && normSid) {
      const dipBySid = !preferSkm
        ? diplomaStudents.find((s) => s.studentId.trim().toUpperCase() === normSid)
        : undefined;
      const skmBySid = !preferDip
        ? skmTrainees.find((t) => t.studentId.trim().toUpperCase() === normSid)
        : undefined;
      if (dipBySid) matchedDip = dipBySid;
      else if (skmBySid) matchedSkm = skmBySid;
    }

    // 3. Match by exact uppercase Full Name
    if (!matchedDip && !matchedSkm && normName.length >= 3) {
      const dipByName = !preferSkm
        ? diplomaStudents.find((s) => s.fullName.trim().toUpperCase() === normName)
        : undefined;
      const skmByName = !preferDip
        ? skmTrainees.find((t) => t.fullName.trim().toUpperCase() === normName)
        : undefined;
      if (dipByName) matchedDip = dipByName;
      else if (skmByName) matchedSkm = skmByName;
    }

    if (!matchedDip && !matchedSkm) {
      unmatchedRows.push({
        rowNumber,
        identifier: rawSid || rawNric || '-',
        name: rawName || '-',
        reason: 'No matching Diploma or SKM record found by NRIC, Student ID, or Full Name.',
      });
      continue;
    }

    const phone = getMasterlistCell(lookup, [
      'phone',
      'phonenumber',
      'notel',
      'notelefon',
      'telefon',
      'nohp',
      'hp',
      'telpelajar',
      'mobileno',
    ]).slice(0, 40);
    const email = getMasterlistCell(lookup, ['email', 'emel', 'alamatemail', 'alamatemel']).slice(0, 160);
    const homeAddress = getMasterlistCell(lookup, [
      'address',
      'alamat',
      'homeaddress',
      'alamatrumah',
    ]).slice(0, 400);
    const nationality = getMasterlistCell(lookup, ['nationality', 'warganegara', 'kewarganegaraan']).slice(0, 60);
    const race = getMasterlistCell(lookup, ['race', 'bangsa', 'kaum']).slice(0, 40);
    const religion = getMasterlistCell(lookup, ['religion', 'agama']).slice(0, 40);

    const guardianName = getMasterlistCell(lookup, [
      'guardianname',
      'namapenjaga',
      'namawaris',
      'penjaga',
      'waris',
    ])
      .toUpperCase()
      .slice(0, 160);
    const guardianNric = normalizeNricInput(
      getMasterlistCell(lookup, ['guardiannric', 'icpenjaga', 'nokppenjaga', 'icwaris', 'nokpwaris', 'guardianic'])
    ).slice(0, 40);
    const guardianPhone = getMasterlistCell(lookup, [
      'guardianphone',
      'guardianphonenumber',
      'notelpenjaga',
      'telpenjaga',
      'notelefonpenjaga',
      'telwaris',
      'notelwaris',
      'hpwaris',
      'nohpwaris',
    ]).slice(0, 40);
    const guardianRel = getMasterlistCell(lookup, [
      'guardianrelationship',
      'hubungan',
      'relationship',
      'hubunganpenjaga',
      'hubunganwaris',
    ]).slice(0, 60);

    const rawSpm = getMasterlistCell(lookup, [
      'spmcredits',
      'kreditspm',
      'spm',
      'bilkreditspm',
      'jumlahkreditspm',
      'spmcreditsqual',
    ]);
    const academicQual = getMasterlistCell(lookup, [
      'academicqual',
      'kelayakan',
      'kelayakanakademik',
      'qualification',
      'spmcreditsqual',
    ]).slice(0, 120);
    const myspikeId = getMasterlistCell(lookup, ['myspikeid', 'myspike', 'nomyspike']).slice(0, 40);
    const batchVal = getMasterlistCell(lookup, [
      'batch',
      'kohort',
      'batchnumber',
      'cohort',
      'intakesession',
      'sesikemasukan',
      'intake',
    ]).slice(0, 40);
    const ppVal = getMasterlistCell(lookup, ['pp', 'pegawaipenilai', 'assignedpp', 'ppname', 'namapp']).slice(0, 120);
    const fundingRaw = getMasterlistCell(lookup, [
      'funding',
      'pembiayaan',
      'sumberkewangan',
      'fundingmode',
      'ptpkstatus',
      'penajaan',
    ]);
    const loanRaw = getMasterlistCell(lookup, [
      'loanamount',
      'jumlahpinjaman',
      'approvedloan',
      'approvedloanamount',
      'approvedptpkamount',
      'pinjaman',
    ]);
    const hostelRaw = getMasterlistCell(lookup, ['hostel', 'asrama', 'hostelstatus', 'penginapan']);

    if (matchedDip) {
      if (actorRole && !canEditDiplomaIntakeOrContact(actorRole)) {
        unmatchedRows.push({
          rowNumber,
          identifier: matchedDip.studentId,
          name: matchedDip.fullName,
          reason: 'Your staff role cannot modify Diploma student records.',
        });
        continue;
      }

      const isFullDipAdmin = !actorRole || canEditDiplomaCore(actorRole);
      if (!isFullDipAdmin && matchedDip.academicStatus === 'QUIT') {
        unmatchedRows.push({
          rowNumber,
          identifier: matchedDip.studentId,
          name: matchedDip.fullName,
          reason: 'Only Diploma Admin or Master Admin can modify a QUIT Diploma student.',
        });
        continue;
      }

      const fieldsUpdated: string[] = [];
      const updated: Omit<DiplomaStudent, 'createdAt' | 'updatedAt'> = {
        ...matchedDip,
        guardian: { ...matchedDip.guardian },
        hostel: { ...matchedDip.hostel },
      };

      const maybeSetString = (
        currentVal: string,
        incomingVal: string,
        label: string,
        setter: (v: string) => void
      ) => {
        if (!incomingVal || isBlankOrPlaceholderValue(incomingVal)) return;
        if (overwriteExisting ? currentVal !== incomingVal : isBlankOrPlaceholderValue(currentVal)) {
          setter(incomingVal);
          fieldsUpdated.push(label);
        }
      };

      const inferredDob = inferDobFromNric(matchedDip.nricOrPassport);
      if (inferredDob && isBlankOrPlaceholderValue(updated.dob)) {
        updated.dob = inferredDob;
        fieldsUpdated.push('DOB');
      }

      maybeSetString(updated.phone, phone, 'Phone', (v) => (updated.phone = v));
      maybeSetString(updated.email, email, 'Email', (v) => (updated.email = v));
      maybeSetString(updated.homeAddress, homeAddress, 'Home Address', (v) => (updated.homeAddress = v));
      maybeSetString(updated.nationality, nationality, 'Nationality', (v) => (updated.nationality = v));
      maybeSetString(updated.race, race, 'Race', (v) => (updated.race = v));
      maybeSetString(updated.religion, religion, 'Religion', (v) => (updated.religion = v));

      maybeSetString(updated.guardian.name, guardianName, 'Guardian Name', (v) => (updated.guardian.name = v));
      maybeSetString(updated.guardian.nric, guardianNric, 'Guardian NRIC', (v) => (updated.guardian.nric = v));
      maybeSetString(updated.guardian.phone, guardianPhone, 'Guardian Phone', (v) => (updated.guardian.phone = v));
      maybeSetString(
        updated.guardian.relationship,
        guardianRel,
        'Guardian Relationship',
        (v) => (updated.guardian.relationship = v)
      );
      if (isBlankOrPlaceholderValue(updated.guardian.address) && (homeAddress || updated.homeAddress)) {
        updated.guardian.address = homeAddress || updated.homeAddress;
        fieldsUpdated.push('Guardian Address');
      }

      const parsedHostel = parseHostelStatusValue(hostelRaw);
      if (
        parsedHostel &&
        (overwriteExisting
          ? updated.hostel.status !== parsedHostel
          : updated.hostel.status === 'OWN_ACCOMMODATION' && parsedHostel === 'IN_HOSTEL')
      ) {
        updated.hostel.status = parsedHostel;
        if (parsedHostel === 'IN_HOSTEL' && updated.hostel.deposit === 0) {
          updated.hostel.deposit = 500;
        }
        fieldsUpdated.push('Hostel');
      }

      if (isFullDipAdmin) {
        if (batchVal) {
          maybeSetString(updated.intakeSession, batchVal, 'Intake Session', (v) => (updated.intakeSession = v));
        }
        if (rawSpm) {
          const parsedSpm = Number(rawSpm.replace(/[^0-9]/g, ''));
          if (Number.isFinite(parsedSpm) && parsedSpm >= 0 && parsedSpm <= 20) {
            const shouldSetSpm = overwriteExisting
              ? parsedSpm !== updated.spmCredits
              : updated.spmCredits <= 3 && parsedSpm > updated.spmCredits;
            if (shouldSetSpm) {
              updated.spmCredits = Math.floor(parsedSpm);
              fieldsUpdated.push('SPM Credits');
            }
          }
        }
        const parsedFunding = parseDiplomaFundingValue(fundingRaw);
        if (parsedFunding && overwriteExisting && updated.fundingMode !== parsedFunding) {
          updated.fundingMode = parsedFunding;
          updated.ptptnStatus = parsedFunding === 'PTPTN' ? 'NEW' : 'INACTIVE';
          fieldsUpdated.push('Funding Mode');
        }
        const parsedLoan = parseLoanAmountValue(loanRaw);
        if (
          parsedLoan !== null &&
          (overwriteExisting
            ? updated.approvedLoanAmount !== parsedLoan
            : updated.approvedLoanAmount === 0 && parsedLoan > 0)
        ) {
          updated.approvedLoanAmount = parsedLoan;
          fieldsUpdated.push('Approved Loan');
        }
      }

      if (fieldsUpdated.length === 0) {
        matchedNoChanges++;
        continue;
      }

      try {
        await upsertDiplomaStudent(updated, false);
        matchedUpdated++;
        updatedDetails.push({
          studentId: updated.studentId,
          fullName: updated.fullName,
          track: 'DIPLOMA',
          fieldsUpdated,
        });
      } catch (err) {
        unmatchedRows.push({
          rowNumber,
          identifier: matchedDip.studentId,
          name: matchedDip.fullName,
          reason: err instanceof Error ? err.message : 'Failed to save Diploma update.',
        });
      }
    } else if (matchedSkm) {
      if (actorRole && !canEditSkmIntakeOrContact(actorRole)) {
        unmatchedRows.push({
          rowNumber,
          identifier: matchedSkm.studentId,
          name: matchedSkm.fullName,
          reason: 'Your staff role cannot modify SKM trainee records.',
        });
        continue;
      }

      const isFullSkmAdmin = !actorRole || canEditSkmCore(actorRole);
      const isCoordSkm = !actorRole || canEditSkmCoordinatorFields(actorRole);
      const canEditContact = isFullSkmAdmin || actorRole === 'FRONT_OFFICE';

      if (!isFullSkmAdmin && matchedSkm.trainingStatus === 'QUIT') {
        unmatchedRows.push({
          rowNumber,
          identifier: matchedSkm.studentId,
          name: matchedSkm.fullName,
          reason: 'Only SKM Admin or Master Admin can modify a QUIT trainee.',
        });
        continue;
      }

      const fieldsUpdated: string[] = [];
      const updated: Omit<SkmTrainee, 'createdAt' | 'updatedAt'> = {
        ...matchedSkm,
        guardian: { ...matchedSkm.guardian },
        hostel: { ...matchedSkm.hostel },
      };

      const maybeSetString = (
        currentVal: string,
        incomingVal: string,
        label: string,
        setter: (v: string) => void
      ) => {
        if (!incomingVal || isBlankOrPlaceholderValue(incomingVal)) return;
        if (overwriteExisting ? currentVal !== incomingVal : isBlankOrPlaceholderValue(currentVal)) {
          setter(incomingVal);
          fieldsUpdated.push(label);
        }
      };

      if (canEditContact) {
        const inferredDob = inferDobFromNric(matchedSkm.nricOrPassport);
        if (inferredDob && isBlankOrPlaceholderValue(updated.dob)) {
          updated.dob = inferredDob;
          fieldsUpdated.push('DOB');
        }

        maybeSetString(updated.phone, phone, 'Phone', (v) => (updated.phone = v));
        maybeSetString(updated.email, email, 'Email', (v) => (updated.email = v));
        maybeSetString(updated.homeAddress, homeAddress, 'Home Address', (v) => (updated.homeAddress = v));
        maybeSetString(updated.race, race, 'Race', (v) => (updated.race = v));

        maybeSetString(updated.guardian.name, guardianName, 'Guardian Name', (v) => (updated.guardian.name = v));
        maybeSetString(updated.guardian.nric, guardianNric, 'Guardian NRIC', (v) => (updated.guardian.nric = v));
        maybeSetString(updated.guardian.phone, guardianPhone, 'Guardian Phone', (v) => (updated.guardian.phone = v));
        maybeSetString(
          updated.guardian.relationship,
          guardianRel,
          'Guardian Relationship',
          (v) => (updated.guardian.relationship = v)
        );
        if (isBlankOrPlaceholderValue(updated.guardian.address) && (homeAddress || updated.homeAddress)) {
          updated.guardian.address = homeAddress || updated.homeAddress;
          fieldsUpdated.push('Guardian Address');
        }

        const parsedHostel = parseHostelStatusValue(hostelRaw);
        if (
          parsedHostel &&
          (overwriteExisting
            ? updated.hostel.status !== parsedHostel
            : updated.hostel.status === 'OWN_ACCOMMODATION' && parsedHostel === 'IN_HOSTEL')
        ) {
          updated.hostel.status = parsedHostel;
          if (parsedHostel === 'IN_HOSTEL' && updated.hostel.deposit === 0) {
            updated.hostel.deposit = 500;
          }
          fieldsUpdated.push('Hostel');
        }
      }

      if (isFullSkmAdmin) {
        maybeSetString(updated.academicQual, academicQual, 'Academic Qual', (v) => (updated.academicQual = v));
        const parsedPtpk = parseSkmFundingValue(fundingRaw);
        if (parsedPtpk && overwriteExisting && updated.ptpkStatus !== parsedPtpk) {
          updated.ptpkStatus = parsedPtpk;
          fieldsUpdated.push('Funding (PTPK/CASH)');
        }
        const parsedLoan = parseLoanAmountValue(loanRaw);
        if (
          parsedLoan !== null &&
          (overwriteExisting
            ? updated.approvedPtpkAmount !== parsedLoan
            : updated.approvedPtpkAmount === 0 && parsedLoan > 0)
        ) {
          updated.approvedPtpkAmount = parsedLoan;
          fieldsUpdated.push('Approved PTPK');
        }
      }

      if (isCoordSkm) {
        maybeSetString(updated.myspikeId, myspikeId, 'MySPIKE ID', (v) => {
          updated.myspikeId = v;
          updated.myspikeStatus = 'REGISTERED';
        });

        let matchedCohortBatch: SkmCohortBatch | undefined;
        if (batchVal) {
          maybeSetString(updated.batchNumber, batchVal, 'Batch', (v) => (updated.batchNumber = v));
          matchedCohortBatch = skmBatches.find(
            (b) => b.batchLabel.trim().toLowerCase() === batchVal.trim().toLowerCase()
          );
        } else if (updated.batchNumber) {
          matchedCohortBatch = skmBatches.find(
            (b) => b.batchLabel.trim().toLowerCase() === updated.batchNumber.trim().toLowerCase()
          );
        }

        if (ppVal) {
          const ppMatch = resolvePpStaffMatch(ppVal, ppCandidates);
          if (ppMatch) {
            if (overwriteExisting || isBlankOrPlaceholderValue(updated.assignedPpUid)) {
              if (updated.assignedPpUid !== ppMatch.uid || updated.assignedPpName !== ppMatch.displayName) {
                updated.assignedPpUid = ppMatch.uid;
                updated.assignedPpName = ppMatch.displayName;
                fieldsUpdated.push('Assigned PP');
              }
            }
          } else if (overwriteExisting || isBlankOrPlaceholderValue(updated.assignedPpName)) {
            if (updated.assignedPpName !== ppVal) {
              updated.assignedPpName = ppVal;
              fieldsUpdated.push('Assigned PP');
            }
          }
        } else if (matchedCohortBatch && matchedCohortBatch.leadPpUid) {
          if (overwriteExisting || isBlankOrPlaceholderValue(updated.assignedPpUid)) {
            if (updated.assignedPpUid !== matchedCohortBatch.leadPpUid) {
              updated.assignedPpUid = matchedCohortBatch.leadPpUid;
              updated.assignedPpName = matchedCohortBatch.leadPpName;
              fieldsUpdated.push('Assigned PP (via Batch)');
            }
          }
        }
      }

      if (fieldsUpdated.length === 0) {
        matchedNoChanges++;
        continue;
      }

      try {
        await upsertSkmTrainee(updated, false);
        matchedUpdated++;
        updatedDetails.push({
          studentId: updated.studentId,
          fullName: updated.fullName,
          track: 'SKM',
          fieldsUpdated,
        });
      } catch (err) {
        unmatchedRows.push({
          rowNumber,
          identifier: matchedSkm.studentId,
          name: matchedSkm.fullName,
          reason: err instanceof Error ? err.message : 'Failed to save SKM update.',
        });
      }
    }
  }

  return {
    matchedUpdated,
    matchedNoChanges,
    unmatchedRows,
    updatedDetails,
  };
}
