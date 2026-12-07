import * as XLSX from 'xlsx';
import { DIPLOMA_PROGRAMMES_SEED, SKM_PROGRAMMES_SEED } from '../data/seedDefaults';
import { addMonthsISO, computeAge, inferDobFromNric, inferGenderFromNric } from '../lib/formatters';
import { canEditDiplomaIntakeOrContact, canEditSkmIntakeOrContact } from '../lib/rbac';
import {
  DiplomaProgrammeRule,
  DiplomaStudent,
  FeeScheduleConfig,
  SkmProgrammeRule,
  SkmTrainee,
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
      Track: 'DIPLOMA',
      'Student ID': '2604D7101',
      Suffix: '/31',
      'Full Name': 'NURUL IZZAH BINTI HAMZAH',
      'NRIC / Passport': '080314-05-0412',
      'Programme Code': effectiveDip[3]?.shortCode || 'DBA',
      'Intake / Session': 'APRIL 2026',
      'Date Start': '2026-04-20',
      Funding: 'PTPTN',
      'SPM Credits / Qual': 5,
      'MySPIKE ID': '',
      Nationality: 'Malaysian',
      Race: 'Melayu',
      Religion: 'Islam',
      Phone: '013-7741029',
      Email: 'izzah.hamzah@student.gis.edu.my',
      'Home Address': 'No. 12, Jalan BBN 5/2, 71800 Nilai, Negeri Sembilan',
      'Guardian Name': 'HAMZAH BIN OSMAN',
      'Guardian NRIC': '750211-05-5119',
      'Guardian Phone': '019-6620194',
    },
    {
      Track: 'SKM',
      'Student ID': '2608S1022',
      Suffix: '',
      'Full Name': 'MUHAMMAD FAIZAL BIN ROSLI',
      'NRIC / Passport': '080921-05-0511',
      'Programme Code': effectiveSkm[0]?.code || 'S1',
      'Intake / Session': '7th Batch',
      'Date Start': '2026-08-03',
      Funding: 'PTPK',
      'SPM Credits / Qual': 'SPM',
      'MySPIKE ID': '',
      Nationality: 'Malaysian',
      Race: 'Melayu',
      Religion: 'Islam',
      Phone: '017-8829104',
      Email: 'faizal.rosli@trainee.gis.edu.my',
      'Home Address': 'Lot 8, Taman Desa Cempaka, 71800 Nilai, Negeri Sembilan',
      'Guardian Name': 'ROSLI BIN AHMAD',
      'Guardian NRIC': '740410-05-5033',
      'Guardian Phone': '012-3319402',
    },
  ];

  const guideRows: Array<Record<string, unknown>> = [
    {
      Track: 'GUIDE',
      Code: 'FORMAT',
      'Short / Ref': 'RULES',
      'Programme Name': 'Required: Track (DIPLOMA|SKM), Student ID, Full Name, NRIC / Passport, Programme Code',
      'MQA / NOSS Code': 'Date Start format: YYYY-MM-DD (e.g. 2026-04-20)',
      Duration: 'Funding: PTPTN, PTPK, CASH_FULL, CASH_INSTALLMENT',
      'Tuition Fee (RM)': 'Diploma requires SPM Credits >= 3',
      'Uniform Fee (RM)': 'SKM S2 & S6 require Age >= 16 & Non-OKU; other SKM require Age >= 15',
      'Entry Requirement': 'Delete or overwrite the 2 sample rows in Sheet 1 before production upload.',
    },
    ...effectiveDip.map((d) => ({
      Track: 'DIPLOMA',
      Code: d.code,
      'Short / Ref': d.shortCode,
      'Programme Name': d.name,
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
      'Programme Name': s.name,
      'MQA / NOSS Code': s.nossCode,
      Duration: `${s.classroomMonths} + ${s.liMonths} Months`,
      'Tuition Fee (RM)': s.tuitionFee,
      'Uniform Fee (RM)': s.uniformFee,
      'Entry Requirement': `Min Age >= ${s.minAge}${s.requireNonOku ? ' · Strictly Non-OKU' : ' · OKU disclosed if applicable'}`,
    })),
  ];

  const wb = XLSX.utils.book_new();
  const wsData = XLSX.utils.json_to_sheet(sampleRows);
  const wsGuide = XLSX.utils.json_to_sheet(guideRows);
  XLSX.utils.book_append_sheet(wb, wsData, 'Combined Student Registration');
  XLSX.utils.book_append_sheet(wb, wsGuide, 'Programme Codes & Guide');
  XLSX.writeFile(wb, 'GIS_Combined_Student_Upload_Template.xlsx');
}

function normalizeExcelDate(raw: unknown, fallback: string): string {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 20000 && raw < 80000) {
    const parsed = XLSX.SSF.parse_date_code(raw);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      const mm = String(parsed.m).padStart(2, '0');
      const dd = String(parsed.d).padStart(2, '0');
      return `${parsed.y}-${mm}-${dd}`;
    }
  }
  const str = String(raw ?? '').trim();
  if (!str) return fallback;
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const slashMatch = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (slashMatch) {
    return `${slashMatch[3]}-${slashMatch[2].padStart(2, '0')}-${slashMatch[1].padStart(2, '0')}`;
  }
  return fallback;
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

export interface CombinedUploadResult {
  diplomaImported: number;
  skmImported: number;
  skippedRows: CombinedUploadSkip[];
}

export interface CombinedUploadOptions {
  actorUid: string;
  actorRole?: UserRole;
  existingDiplomaIds?: Set<string>;
  existingSkmIds?: Set<string>;
}

export async function parseAndRouteCombinedUpload(
  rows: Array<Record<string, unknown>>,
  dipSchedule: FeeScheduleConfig | undefined,
  skmSchedule: FeeScheduleConfig | undefined,
  options: CombinedUploadOptions
): Promise<CombinedUploadResult> {
  const { actorUid, actorRole, existingDiplomaIds, existingSkmIds } = options;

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
  const seenDipDocIds = new Set<string>(existingDiplomaIds || []);
  const seenSkmDocIds = new Set<string>(existingSkmIds || []);

  for (let idx = 0; idx < rows.length; idx++) {
    const r = rows[idx];
    const rowNumber = idx + 2; // 1-based Excel row accounting for header row
    const trackRaw = String(r['Track'] ?? r['track'] ?? '').trim().toUpperCase();
    const sid = String(r['Student ID'] ?? r['studentId'] ?? '').trim();
    const fullName = String(r['Full Name'] ?? r['fullName'] ?? '').trim().toUpperCase();
    const nric = normalizeNricInput(r['NRIC / Passport'] ?? r['nricOrPassport']);

    if (!trackRaw && !sid && !fullName && !nric) {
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

    if (!sid || !fullName || !nric) {
      skippedRows.push({
        rowNumber,
        studentId: sid || '-',
        reason: 'Missing required Student ID, Full Name, or NRIC / Passport.',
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

    const pCode = String(r['Programme Code'] ?? r['programmeCode'] ?? '').trim();
    const fundingRaw = String(r['Funding'] ?? r['fundingMode'] ?? '').trim().toUpperCase();
    const nationality = String(r['Nationality'] || 'Malaysian').trim().slice(0, 60);
    const race = String(r['Race'] || 'Melayu').trim().slice(0, 40);
    const religion = String(r['Religion'] || 'Islam').trim().slice(0, 40);
    const phone = String(r['Phone'] || '').trim().slice(0, 40);
    const email = String(r['Email'] || '').trim().slice(0, 160);
    const homeAddress = String(r['Home Address'] || '').trim().slice(0, 400);
    const guardianName = String(r['Guardian Name'] || 'PARENT / GUARDIAN').trim().toUpperCase().slice(0, 160);
    const guardianNric = normalizeNricInput(r['Guardian NRIC'] || '').slice(0, 40);
    const guardianPhone = String(r['Guardian Phone'] || '').trim().slice(0, 40);
    const okuRaw = String(r['OKU Status'] || 'NO').trim().toUpperCase() === 'YES' ? 'YES' : 'NO';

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

      const prog = dipProgrammes.find(
        (p) =>
          p.shortCode.toUpperCase() === pCode.toUpperCase() ||
          p.code.toUpperCase() === pCode.toUpperCase()
      );
      if (!prog) {
        skippedRows.push({
          rowNumber,
          studentId: sid,
          reason: `Unknown Diploma programme code "${pCode || '(empty)'}".`,
        });
        continue;
      }

      const spmRaw = Number(r['SPM Credits / Qual'] ?? r['SPM Credits'] ?? 0);
      const spmCredits = Number.isFinite(spmRaw) ? Math.floor(spmRaw) : 0;
      const minRequiredCredits = prog.minSpmCredits || 3;
      if (spmCredits < minRequiredCredits || spmCredits > 20) {
        skippedRows.push({
          rowNumber,
          studentId: sid,
          reason: `Diploma requires >= ${minRequiredCredits} SPM credits (received: ${String(r['SPM Credits / Qual'] ?? '') || '0'}).`,
        });
        continue;
      }

      const dateStart = normalizeExcelDate(r['Date Start'], '2026-04-20');
      const expectedEndDate = addMonthsISO(dateStart, (prog.semesters || 9) * 4) || '2029-04-20';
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
        idSuffix: String(r['Suffix'] || '/31').trim().slice(0, 16),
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
        programmeCode: prog.shortCode,
        programmeName: prog.name,
        mqaCode: prog.mqaCode,
        intakeSession: String(r['Intake / Session'] || r['Intake Session'] || 'APRIL 2026').trim().slice(0, 40),
        dateStart,
        expectedEndDate,
        currentPart: 1,
        academicStatus: 'ACTIVE_GIS',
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
        scholarshipAmount: dipIncentiveAmt,
        balances: {
          registrationFee: dipRegFee,
          registrationPaid: 0,
          uniformFee: prog.uniformFee,
          uniformPaid: 0,
          tuitionFee: prog.promoTuition,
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
        createdBy: actorUid,
      };

      await upsertDiplomaStudent(newDip, true);
      seenDipDocIds.add(docId);
      diplomaImported++;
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

      const prog = skmProgrammes.find((p) => p.code.toUpperCase() === pCode.toUpperCase());
      if (!prog) {
        skippedRows.push({
          rowNumber,
          studentId: sid,
          reason: `Unknown SKM programme code "${pCode || '(empty)'}".`,
        });
        continue;
      }

      const dob = inferDobFromNric(nric);
      const age = computeAge(dob, nric);
      const minAge = prog.minAge ?? 15;
      if (!dob || age < minAge) {
        skippedRows.push({
          rowNumber,
          studentId: sid,
          reason: `${prog.code} requires minimum age >= ${minAge} (inferred age from NRIC: ${age || 'unknown'}).`,
        });
        continue;
      }

      if (prog.requireNonOku && okuRaw === 'YES') {
        skippedRows.push({
          rowNumber,
          studentId: sid,
          reason: `${prog.code} (${prog.name}) strictly requires Non-OKU eligibility.`,
        });
        continue;
      }

      const dateStart = normalizeExcelDate(r['Date Start'], '2026-08-03');
      const parsedYear = Number(dateStart.slice(0, 4));
      const intakeYear =
        Number.isFinite(parsedYear) && parsedYear >= 2020 && parsedYear <= 2040
          ? parsedYear
          : new Date().getFullYear();

      const ptpkStatus: SkmTrainee['ptpkStatus'] =
        fundingRaw === 'CASH' ||
        fundingRaw === 'CASH_FULL' ||
        fundingRaw === 'CASH_INSTALLMENT' ||
        fundingRaw === 'SPONSORED'
          ? 'CASH'
          : 'PTPK';

      const myspikeId = String(r['MySPIKE ID'] || '').trim().slice(0, 40);
      const batchNumber = String(r['Intake / Session'] || r['Batch'] || '7th Batch').trim().slice(0, 40) || '7th Batch';
      const academicQual = String(r['SPM Credits / Qual'] || r['Academic Qual'] || 'SPM').trim().slice(0, 120) || 'SPM';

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
        okuDetails: okuRaw === 'YES' ? String(r['OKU Details'] || 'Declared on intake upload').slice(0, 200) : '',
        phone,
        email,
        homeAddress,
        programmeCode: prog.code,
        programmeName: prog.name,
        nossCode: prog.nossCode,
        tahap: prog.tahap,
        intakeYear,
        batchNumber,
        classroomMonths: prog.classroomMonths,
        liMonths: prog.liMonths,
        dateStart,
        industrialTrainingStart: addMonthsISO(dateStart, prog.classroomMonths) || dateStart,
        projectedDateEnd: addMonthsISO(dateStart, prog.classroomMonths + prog.liMonths) || dateStart,
        deferredFinalExamDate: '',
        hostCompany: { name: '', address: '', supervisor: '', phone: '' },
        ptpkStatus,
        approvedPtpkAmount: ptpkStatus === 'PTPK' ? prog.tuitionFee : 0,
        trainingStatus: 'ACTIVE_GIS',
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
          registrationFee: skmRegFee,
          registrationPaid: 0,
          uniformFee: prog.uniformFee,
          uniformPaid: 0,
          tuitionFee: prog.tuitionFee,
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
        createdBy: actorUid,
      };

      await upsertSkmTrainee(newSkm, true);
      seenSkmDocIds.add(docId);
      skmImported++;
    }
  }

  return {
    diplomaImported,
    skmImported,
    skippedRows,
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
