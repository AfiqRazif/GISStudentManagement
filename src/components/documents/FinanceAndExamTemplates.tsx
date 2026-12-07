import React from 'react';
import { computeFeeLedgerBreakdown, formatDateReadable, formatRM } from '../../lib/formatters';
import {
  DiplomaStudent,
  FeeBalances,
  InstitutionalSettings,
  PrintSignatureMode,
  SkmTrainee,
} from '../../types/gis';
import { GisFooterAddress, GisLetterhead, SignatureStampBlock } from './PrintAssets';

export const NotfFeeNoticeDoc: React.FC<{
  settings: InstitutionalSettings;
  track: 'DIPLOMA' | 'SKM';
  noticeNo: string;
  issueDate: string;
  studentName: string;
  studentId: string;
  nric: string;
  programmeName: string;
  intakeLabel: string;
  balances: FeeBalances;
  scholarshipName: string;
  scholarshipAmount: number;
  approvedLoanAmount: number;
  printMode: PrintSignatureMode;
}> = ({
  settings,
  track,
  noticeNo,
  issueDate,
  studentName,
  studentId,
  nric,
  programmeName,
  intakeLabel,
  balances,
  scholarshipName,
  scholarshipAmount,
  approvedLoanAmount,
  printMode,
}) => {
  const calc = computeFeeLedgerBreakdown(balances, scholarshipAmount, approvedLoanAmount);
  const loanLabel = track === 'DIPLOMA' ? 'Approved PTPTN Loan' : 'Approved PTPK Loan';

  return (
    <div className="print-page bg-white p-8 text-[11.5px] text-slate-950 leading-relaxed max-w-[210mm] mx-auto">
      <div className="border-b-2 border-slate-900 pb-2 mb-4 text-center">
        <div className="text-base font-bold uppercase tracking-wide">
          {settings.institutionName} - MANAGED BY {settings.bankAccountHolder}
        </div>
        <div className="text-[10px] text-slate-600">
          Reg. No: {settings.registrationNo} · {settings.campusAddress} · Tel: {settings.tel}
        </div>
        <div className="text-sm font-bold uppercase underline mt-2">
          NOTICE OF TUITION &amp; PROGRAM FEES ({track === 'DIPLOMA' ? 'NOTF-DIP' : 'NOTF-SKM'})
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 text-[11px] border border-slate-400 p-3 mb-4 bg-slate-50/40">
        <div>Notice No: <strong className="font-mono">{noticeNo}</strong></div>
        <div>Date of Issuance: <strong className="font-mono">{formatDateReadable(issueDate)}</strong></div>
        <div>Student Name: <strong className="uppercase">{studentName}</strong></div>
        <div>Student ID: <strong className="font-mono">{studentId}</strong></div>
        <div>NRIC / Passport: <strong className="font-mono">{nric}</strong></div>
        <div>Intake / Batch: <strong>{intakeLabel}</strong></div>
        <div className="col-span-2">Programme: <strong>{programmeName}</strong></div>
        <div className="col-span-2 pt-1 border-t border-slate-300 font-semibold">
          GIS CIMB Bank Account No: <span className="font-mono">{settings.bankAccountNo} ({settings.bankAccountHolder})</span>
        </div>
      </div>

      <table className="w-full border border-slate-500 border-collapse text-[11.5px] mb-4">
        <thead>
          <tr className="bg-slate-100">
            <th className="border border-slate-500 px-3 py-1.5 text-left">Fee Description</th>
            <th className="border border-slate-500 px-3 py-1.5 text-right w-40">Amount (RM)</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="border border-slate-500 px-3 py-1.5">Registration Fee (One-time)</td>
            <td className="border border-slate-500 px-3 py-1.5 text-right font-mono tabular-nums">{formatRM(balances.registrationFee)}</td>
          </tr>
          <tr>
            <td className="border border-slate-500 px-3 py-1.5">Uniform &amp; Equipment Fee</td>
            <td className="border border-slate-500 px-3 py-1.5 text-right font-mono tabular-nums">{formatRM(balances.uniformFee)}</td>
          </tr>
          <tr>
            <td className="border border-slate-500 px-3 py-1.5">Total Tuition Fee</td>
            <td className="border border-slate-500 px-3 py-1.5 text-right font-mono tabular-nums">{formatRM(balances.tuitionFee)}</td>
          </tr>
          <tr className="font-bold bg-slate-50">
            <td className="border border-slate-500 px-3 py-1.5">Gross Total Program Fees</td>
            <td className="border border-slate-500 px-3 py-1.5 text-right font-mono tabular-nums">{formatRM(calc.grossTotal)}</td>
          </tr>
          <tr>
            <td className="border border-slate-500 px-3 py-1.5">Less: Total Payments Received to Date</td>
            <td className="border border-slate-500 px-3 py-1.5 text-right font-mono tabular-nums text-emerald-800">({formatRM(calc.totalPaid)})</td>
          </tr>
          <tr>
            <td className="border border-slate-500 px-3 py-1.5">Less: {scholarshipName || 'Scholarship / Special Fund'}</td>
            <td className="border border-slate-500 px-3 py-1.5 text-right font-mono tabular-nums text-emerald-800">({formatRM(scholarshipAmount)})</td>
          </tr>
          <tr>
            <td className="border border-slate-500 px-3 py-1.5">Less: {loanLabel}</td>
            <td className="border border-slate-500 px-3 py-1.5 text-right font-mono tabular-nums text-emerald-800">({formatRM(approvedLoanAmount)})</td>
          </tr>
          <tr className="font-bold text-[12px] bg-slate-100">
            <td className="border border-slate-500 px-3 py-2">Net Balance Due to Pay (Cash / EPF)</td>
            <td className="border border-slate-500 px-3 py-2 text-right font-mono tabular-nums">{formatRM(calc.netBalanceDue)}</td>
          </tr>
          {calc.surplusCredit > 0 && (
            <tr className="font-semibold text-blue-900 bg-blue-50/40">
              <td className="border border-slate-500 px-3 py-1.5">Surplus / Excess Loan Credit (Refundable / Allowance Offset)</td>
              <td className="border border-slate-500 px-3 py-1.5 text-right font-mono tabular-nums">{formatRM(calc.surplusCredit)}</td>
            </tr>
          )}
        </tbody>
      </table>

      <div className="p-3 border border-slate-300 bg-slate-50 text-[10.5px] mb-6">
        <strong>Notice Disclaimer:</strong> Please settle any balance due or submit proof of payment within <strong>7 days</strong> from the Date of Issuance. For clarification, contact the Account Unit at <strong>06-850 0688</strong>.
      </div>

      <div className="grid grid-cols-4 gap-3 text-[10px] pt-6">
        <div className="border-t border-slate-700 pt-1.5">
          <div className="h-10 flex items-end">{printMode !== 'WET_INK' && <span className="italic font-serif text-xs">Account Unit</span>}</div>
          <div className="font-bold">Issued By</div>
          <div>Account Unit</div>
        </div>
        <div className="border-t border-slate-700 pt-1.5">
          <div className="h-10" />
          <div className="font-bold">Verified By</div>
          <div>Finance Executive</div>
        </div>
        <div className="border-t border-slate-700 pt-1.5">
          <div className="h-10" />
          <div className="font-bold">Authorised By</div>
          <div>Management</div>
        </div>
        <div className="border-t border-slate-700 pt-1.5">
          <div className="h-10" />
          <div className="font-bold">Received By</div>
          <div>{studentName}</div>
        </div>
      </div>

      <GisFooterAddress settings={settings} />
    </div>
  );
};

export const Dip001SemRegDoc: React.FC<{
  settings: InstitutionalSettings;
  refNo: string;
  issueDate: string;
  student: DiplomaStudent;
  printMode: PrintSignatureMode;
}> = ({ settings, refNo, issueDate, student, printMode }) => {
  const totalCredits = student.subjects.reduce((acc, s) => acc + s.creditHours, 0);
  const calc = computeFeeLedgerBreakdown(student.balances, student.scholarshipAmount, student.approvedLoanAmount);

  return (
    <div className="print-page bg-white p-7 text-[10.5px] text-slate-950 leading-snug max-w-[210mm] mx-auto">
      <GisLetterhead settings={settings} subtitle="DIP001 · SEM REG" />

      <div className="flex justify-between font-mono text-[10px] mb-2">
        <span>Form Ref: <strong>{refNo}</strong></span>
        <span>Date: <strong>{formatDateReadable(issueDate)}</strong></span>
      </div>

      <div className="font-bold bg-slate-900 text-white px-2.5 py-1 text-[10.5px] mb-2">SECTION A: STUDENT DETAILS</div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 border border-slate-400 p-2.5 mb-2.5">
        <div>Name: <strong>{student.fullName}</strong></div>
        <div>Student ID: <strong className="font-mono">{student.studentId}{student.idSuffix}</strong></div>
        <div>IC / Passport: <strong className="font-mono">{student.nricOrPassport}</strong></div>
        <div>Programme / Part: <strong>{student.programmeCode} · Part {student.currentPart}</strong></div>
        <div>Phone / Email: <span className="font-mono">{student.phone}</span> · {student.email}</div>
        <div>Intake: <strong>{student.intakeSession}</strong></div>
      </div>

      <div className="font-bold bg-slate-900 text-white px-2.5 py-1 text-[10.5px] mb-2">SECTION B: PARENT / GUARDIAN DETAILS</div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 border border-slate-400 p-2.5 mb-2.5">
        <div>Guardian Name: <strong>{student.guardian.name}</strong> ({student.guardian.relationship})</div>
        <div>Phone: <strong className="font-mono">{student.guardian.phone}</strong></div>
        <div className="col-span-2">Address: {student.guardian.address || student.homeAddress}</div>
      </div>

      <div className="font-bold bg-slate-900 text-white px-2.5 py-1 text-[10.5px] mb-2">SECTION C: ACADEMIC UNIT &amp; ACCOUNT UNIT</div>
      <div className="mb-2 flex items-center gap-6 text-[10.5px] font-medium">
        <span>Documents Provided:</span>
        <span>[✓] Academic Calendar</span>
        <span>[✓] Class Schedule</span>
      </div>

      <table className="w-full border border-slate-400 border-collapse mb-2 text-[10px]">
        <thead>
          <tr className="bg-slate-100">
            <th className="border border-slate-400 px-2 py-1 text-left">Subject Code</th>
            <th className="border border-slate-400 px-2 py-1 text-left">Subject Name</th>
            <th className="border border-slate-400 px-2 py-1 text-right">Credit Hours</th>
          </tr>
        </thead>
        <tbody>
          {student.subjects.map((sub, i) => (
            <tr key={i}>
              <td className="border border-slate-400 px-2 py-1 font-mono">{sub.code}</td>
              <td className="border border-slate-400 px-2 py-1">{sub.name}</td>
              <td className="border border-slate-400 px-2 py-1 text-right font-mono">{sub.creditHours}</td>
            </tr>
          ))}
          <tr className="font-bold bg-slate-50">
            <td colSpan={2} className="border border-slate-400 px-2 py-1 text-right">
              Total Registered Subjects: {student.subjects.length} | Total Credit Hours:
            </td>
            <td className="border border-slate-400 px-2 py-1 text-right font-mono">{totalCredits}</td>
          </tr>
        </tbody>
      </table>

      <table className="w-full border border-slate-400 border-collapse mb-2.5 text-[10px]">
        <thead>
          <tr className="bg-slate-100">
            <th className="border border-slate-400 px-2 py-1 text-left">Account Unit Fee Row</th>
            <th className="border border-slate-400 px-2 py-1 text-right">Billed (RM)</th>
            <th className="border border-slate-400 px-2 py-1 text-right">Outstanding Arrears (RM)</th>
          </tr>
        </thead>
        <tbody>
          <tr><td className="border border-slate-400 px-2 py-1">1. Registration Fee</td><td className="border border-slate-400 px-2 py-1 text-right font-mono">{formatRM(student.balances.registrationFee)}</td><td className="border border-slate-400 px-2 py-1 text-right font-mono">{formatRM(calc.arrearsList.registration)}</td></tr>
          <tr><td className="border border-slate-400 px-2 py-1">2. Uniform Fee</td><td className="border border-slate-400 px-2 py-1 text-right font-mono">{formatRM(student.balances.uniformFee)}</td><td className="border border-slate-400 px-2 py-1 text-right font-mono">{formatRM(calc.arrearsList.uniform)}</td></tr>
          <tr><td className="border border-slate-400 px-2 py-1">3. Repeat Subject</td><td className="border border-slate-400 px-2 py-1 text-right font-mono">-</td><td className="border border-slate-400 px-2 py-1 text-right font-mono">{formatRM(calc.arrearsList.repeat)}</td></tr>
          <tr><td className="border border-slate-400 px-2 py-1">4. Redo / Re-sit Exam</td><td className="border border-slate-400 px-2 py-1 text-right font-mono">-</td><td className="border border-slate-400 px-2 py-1 text-right font-mono">{formatRM(calc.arrearsList.resitRedo)}</td></tr>
          <tr><td className="border border-slate-400 px-2 py-1">5. Tuition Fee</td><td className="border border-slate-400 px-2 py-1 text-right font-mono">{formatRM(student.balances.tuitionFee)}</td><td className="border border-slate-400 px-2 py-1 text-right font-mono">{formatRM(calc.arrearsList.tuition)}</td></tr>
        </tbody>
      </table>

      <div className="font-bold bg-slate-900 text-white px-2.5 py-1 text-[10.5px] mb-1.5">SECTION D: HOSTEL UNIT</div>
      <div className="border border-slate-400 p-2 mb-2.5 grid grid-cols-3 gap-2">
        <div>Status: <strong>{student.hostel.status}</strong></div>
        <div>Deposit: <strong className="font-mono">{formatRM(student.hostel.deposit)}</strong></div>
        <div>Outstanding: <strong className="font-mono">{formatRM(student.hostel.outstanding)}</strong></div>
      </div>

      <div className="font-bold bg-slate-900 text-white px-2.5 py-1 text-[10.5px] mb-1.5">SECTION E, F &amp; G: DECLARATIONS &amp; VERIFICATIONS</div>
      <p className="text-[9.5px] mb-3">
        I hereby declare that all details and registered subjects above are accurate and I agree to abide by GIS academic and financial regulations.
      </p>

      <div className="grid grid-cols-4 gap-3 text-[9.5px] pt-4">
        <div className="border-t border-slate-700 pt-1"><strong>E. Student Signature</strong><div>{student.fullName}</div></div>
        <div className="border-t border-slate-700 pt-1"><strong>F1. Course Leader</strong><div>Verified</div></div>
        <div className="border-t border-slate-700 pt-1">
          <strong>F2. Head of Academic</strong>
          <div>{printMode !== 'WET_INK' ? settings.signatories.headOfDiploma : '____________'}</div>
        </div>
        <div className="border-t border-slate-700 pt-1"><strong>G. Student Record Filing</strong><div>{settings.signatories.admissionOfficer}</div></div>
      </div>
    </div>
  );
};

export const ExamDocketSlipCard: React.FC<{
  settings: InstitutionalSettings;
  student: DiplomaStudent;
}> = ({ settings, student }) => {
  const calc = computeFeeLedgerBreakdown(student.balances, student.scholarshipAmount, student.approvedLoanAmount);
  const financeRows = [
    { label: '1. Registration Fee', amt: calc.arrearsList.registration },
    { label: '2. Uniform Fee', amt: calc.arrearsList.uniform },
    { label: '3. Tuition Fee / Semester', amt: calc.arrearsList.tuition },
    { label: '4. Resit / Redo', amt: calc.arrearsList.resitRedo },
    { label: '5. Repeat', amt: calc.arrearsList.repeat },
    { label: '6. Hostel Fee', amt: calc.arrearsList.hostel },
  ];

  return (
    <div className="slip-half-page bg-white p-3 border border-slate-300 text-[9px] text-slate-950 leading-tight">
      <div className="flex justify-between items-center border-b border-slate-900 pb-1 mb-1.5">
        <div>
          <div className="font-bold text-[10.5px] uppercase">{settings.institutionName}</div>
          <div className="text-[8px]">EXAMINATION REGISTRATION SLIP (EXAM DOCKET PRINT)</div>
        </div>
        <div className="text-right font-mono text-[8.5px]">
          <div><strong>{student.studentId}{student.idSuffix}</strong> · Part {student.currentPart}</div>
          <div>{student.fullName} · {student.programmeCode}</div>
        </div>
      </div>

      <div className="font-bold text-[8.5px] mb-0.5">A. ACADEMIC UNIT CLEARANCE</div>
      <table className="w-full border border-slate-400 border-collapse mb-1.5 text-[8px]">
        <thead>
          <tr className="bg-slate-100">
            <th className="border border-slate-400 px-1 py-0.5">Date &amp; Time</th>
            <th className="border border-slate-400 px-1 py-0.5">Subject</th>
            <th className="border border-slate-400 px-1 py-0.5">Code (Cr)</th>
            <th className="border border-slate-400 px-1 py-0.5 text-center">Att (80%)</th>
            <th className="border border-slate-400 px-1 py-0.5 text-center">Appeal</th>
            <th className="border border-slate-400 px-1 py-0.5 text-center">Approved</th>
            <th className="border border-slate-400 px-1 py-0.5 text-center">Stamp</th>
          </tr>
        </thead>
        <tbody>
          {student.subjects.slice(0, 5).map((sub, idx) => {
            const isGe80 = sub.attendancePct >= 80;
            return (
              <tr key={idx}>
                <td className="border border-slate-400 px-1 py-0.5 font-mono">{sub.examDate} {sub.examTime}</td>
                <td className="border border-slate-400 px-1 py-0.5">{sub.name}</td>
                <td className="border border-slate-400 px-1 py-0.5 font-mono">{sub.code} ({sub.creditHours})</td>
                <td className="border border-slate-400 px-1 py-0.5 text-center font-mono">
                  [{isGe80 ? '✓' : ' '}] EQL/MORE · [{!isGe80 ? '✓' : ' '}] LESS ({sub.attendancePct}%)
                </td>
                <td className="border border-slate-400 px-1 py-0.5 text-center">{sub.appealRequested ? 'YES' : '-'}</td>
                <td className="border border-slate-400 px-1 py-0.5 text-center">{sub.appealApproved || student.appeals.academicAppealApproved ? 'YES' : isGe80 ? 'YES' : 'NO'}</td>
                <td className="border border-slate-400 px-1 py-0.5 text-center"></td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div className="font-bold text-[8.5px] mb-0.5">B. FINANCE UNIT CLEARANCE</div>
      <table className="w-full border border-slate-400 border-collapse mb-1.5 text-[8px]">
        <thead>
          <tr className="bg-slate-100">
            <th className="border border-slate-400 px-1 py-0.5 text-left">Fee Category</th>
            <th className="border border-slate-400 px-1 py-0.5 text-right">Arrears (RM)</th>
            <th className="border border-slate-400 px-1 py-0.5 text-center">Appeal</th>
            <th className="border border-slate-400 px-1 py-0.5">Remarks</th>
            <th className="border border-slate-400 px-1 py-0.5 text-center">Approved</th>
            <th className="border border-slate-400 px-1 py-0.5 text-center">Stamp</th>
          </tr>
        </thead>
        <tbody>
          {financeRows.map((row, idx) => (
            <tr key={idx}>
              <td className="border border-slate-400 px-1 py-0.5">{row.label}</td>
              <td className="border border-slate-400 px-1 py-0.5 text-right font-mono">{formatRM(row.amt)}</td>
              <td className="border border-slate-400 px-1 py-0.5 text-center">{student.appeals.financeAppeal ? 'YES' : '-'}</td>
              <td className="border border-slate-400 px-1 py-0.5">{idx === 0 ? student.appeals.financeRemarks : ''}</td>
              <td className="border border-slate-400 px-1 py-0.5 text-center">{row.amt === 0 || student.appeals.financeAppealApproved ? 'YES' : 'NO'}</td>
              <td className="border border-slate-400 px-1 py-0.5"></td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="text-[7.5px] text-slate-700 border-t border-slate-300 pt-1">
        <strong>Instructions:</strong> 1. Obtain Academic &amp; Finance verification stamps. 2. Settle arrears before exam week. 3. Submit approved slip for Entry Slip issuance. 4. <strong>THIS REGISTRATION SLIP IS NOT VALID TO ENTER THE EXAMINATION HALL.</strong>
      </div>
    </div>
  );
};

export const ExamEntrySlipCard: React.FC<{
  settings: InstitutionalSettings;
  student: DiplomaStudent;
  printMode: PrintSignatureMode;
  layoutMode: 'TWO_PER_PAGE' | 'SINGLE_PAGE';
}> = ({ settings, student, printMode, layoutMode }) => {
  const calc = computeFeeLedgerBreakdown(student.balances, student.scholarshipAmount, student.approvedLoanAmount);
  const financeBlocked = calc.totalExamArrears > 0 && !student.appeals.financeAppealApproved;
  const clearedSubjects = student.subjects.filter(
    (s) => s.attendancePct >= 80 || s.appealApproved || student.appeals.academicAppealApproved
  );

  return (
    <div className={`${layoutMode === 'TWO_PER_PAGE' ? 'slip-half-page p-3 border border-slate-300 text-[9px]' : 'print-page p-7 text-[11px]'} bg-white text-slate-950 leading-tight`}>
      <div className="flex justify-between items-start border-b-2 border-slate-900 pb-1.5 mb-2">
        <div>
          <div className="font-bold text-[11px] uppercase">{settings.institutionName}</div>
          <div className="font-bold text-[10px] underline">OFFICIAL EXAMINATION ENTRY SLIP</div>
        </div>
        <div className="text-right font-mono text-[9px]">
          <div><strong>{student.fullName}</strong></div>
          <div>ID: <strong>{student.studentId}{student.idSuffix}</strong> · IC: {student.nricOrPassport}</div>
          <div>{student.programmeCode} · Part {student.currentPart} ({student.intakeSession})</div>
        </div>
      </div>

      {financeBlocked ? (
        <div className="p-4 border-2 border-rose-700 bg-rose-50 text-rose-900 text-center font-semibold my-4">
          ENTRY SLIP BLOCKED — OUTSTANDING FINANCE ARREARS: {formatRM(calc.totalExamArrears)} (Finance Appeal Not Approved)
        </div>
      ) : (
        <>
          <table className="w-full border border-slate-500 border-collapse mb-2">
            <thead>
              <tr className="bg-slate-100">
                <th className="border border-slate-500 px-2 py-1 text-left">Exam Date</th>
                <th className="border border-slate-500 px-2 py-1 text-left">Time</th>
                <th className="border border-slate-500 px-2 py-1 text-left">Name of Subject</th>
                <th className="border border-slate-500 px-2 py-1 text-left">Subject Code</th>
                <th className="border border-slate-500 px-2 py-1 text-right">Credit Hours</th>
              </tr>
            </thead>
            <tbody>
              {clearedSubjects.map((sub, i) => (
                <tr key={i}>
                  <td className="border border-slate-500 px-2 py-0.5 font-mono">{sub.examDate}</td>
                  <td className="border border-slate-500 px-2 py-0.5 font-mono">{sub.examTime}</td>
                  <td className="border border-slate-500 px-2 py-0.5">{sub.name}</td>
                  <td className="border border-slate-500 px-2 py-0.5 font-mono">{sub.code}</td>
                  <td className="border border-slate-500 px-2 py-0.5 text-right font-mono">{sub.creditHours}</td>
                </tr>
              ))}
              {clearedSubjects.length === 0 && (
                <tr>
                  <td colSpan={5} className="border border-slate-500 px-2 py-2 text-center text-rose-700 font-semibold">
                    No subjects cleared (&lt;80% attendance across registered subjects without approved appeal).
                  </td>
                </tr>
              )}
            </tbody>
          </table>

          <div className="flex justify-between items-end gap-4 mt-2">
            <div className="text-[7.5px] text-slate-700 flex-1">
              <div className="font-bold mb-0.5">EXAMINATION HALL REGULATIONS:</div>
              <ol className="list-decimal ml-3.5 space-y-0.5">
                <li>Present this Entry Slip and Student ID / NRIC upon entering the hall.</li>
                <li>Be seated 15 minutes before commencement; latecomers &gt;30 mins are barred.</li>
                <li>Mobile phones, smartwatches, and unauthorized notes are strictly prohibited.</li>
                <li>Maintain strict silence throughout the examination session.</li>
                <li>Do not write on this Entry Slip or exchange stationery during exams.</li>
                <li>Strictly adhere to GIS formal dress code inside the examination venue.</li>
                <li>Leaving the hall during the first 30 minutes or final 15 minutes is disallowed.</li>
                <li>Any academic dishonesty will result in immediate disciplinary action (F grade).</li>
                <li>Surrender all answer booklets to the invigilator before exiting.</li>
              </ol>
            </div>
            <div className="shrink-0">
              <SignatureStampBlock
                settings={settings}
                mode={printMode}
                signatoryName={settings.signatories.headOfDiploma}
                signatoryTitle="Head of Diploma Unit"
                signatureAssetUrl={settings.assets.headOfDiplomaSignUrl}
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
};
