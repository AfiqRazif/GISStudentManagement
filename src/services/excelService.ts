import * as XLSX from 'xlsx';
import { DiplomaStudent, SkmTrainee } from '../types/gis';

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
