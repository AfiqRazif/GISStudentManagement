import React from 'react';
import {
  formatDateReadable,
  formatRM,
  numberToMalayWords,
  splitTuitionSchedule,
} from '../../lib/formatters';
import {
  DiplomaStudent,
  InstitutionalSettings,
  PrintSignatureMode,
  SkmTrainee,
} from '../../types/gis';
import { GisFooterAddress, GisLetterhead, SignatureStampBlock } from './PrintAssets';

interface CommonDocProps {
  settings: InstitutionalSettings;
  refNo: string;
  issueDate: string;
  printMode: PrintSignatureMode;
}

function formatGuardianNameBlank(name?: string): string {
  const trimmed = (name || '').trim();
  if (!trimmed || trimmed.toUpperCase() === 'PARENT / GUARDIAN') {
    return '________________________';
  }
  return trimmed;
}

export const OfferLetterDiplomaDoc: React.FC<
  CommonDocProps & { student: DiplomaStudent; durationYears?: string; totalSems?: number; foundationWindow?: string }
> = ({ settings, refNo, issueDate, printMode, student, durationYears = '3 Years', totalSems = 9, foundationWindow }) => (
  <div className="print-page bg-white p-8 text-[12px] text-slate-950 leading-relaxed max-w-[210mm] mx-auto">
    <GisLetterhead settings={settings} subtitle="OFFER LETTER" />

    <div className="flex justify-between text-[11px] font-mono mb-4">
      <div>Our Ref: <span className="font-bold">{refNo}</span></div>
      <div>Date: <span className="font-bold">{formatDateReadable(issueDate)}</span></div>
    </div>

    <div className="mb-4">
      <div className="font-bold uppercase">{student.fullName}</div>
      <div className="font-mono">IC / Passport No: {student.nricOrPassport}</div>
      <div className="max-w-md">{student.homeAddress}</div>
    </div>

    <p className="mb-3">Dear {student.fullName},</p>

    <div className="font-bold uppercase underline mb-3">
      OFFER OF ADMISSION TO {student.programmeName} ({student.mqaCode})
    </div>

    <p className="mb-3 text-justify">
      Congratulations! We are pleased to inform you that Global Institute of Studies (GIS) has accepted your application to pursue the following accredited Diploma programme at our Bandar Baru Nilai campus:
    </p>

    <table className="w-full border border-slate-400 border-collapse mb-4 text-[11.5px]">
      <tbody>
        <tr>
          <td className="border border-slate-400 px-3 py-1.5 font-semibold w-48 bg-slate-50">Programme</td>
          <td className="border border-slate-400 px-3 py-1.5 font-bold">{student.programmeName} ({student.programmeCode})</td>
        </tr>
        <tr>
          <td className="border border-slate-400 px-3 py-1.5 font-semibold bg-slate-50">MQA Accreditation Code</td>
          <td className="border border-slate-400 px-3 py-1.5 font-mono">{student.mqaCode}</td>
        </tr>
        <tr>
          <td className="border border-slate-400 px-3 py-1.5 font-semibold bg-slate-50">Duration &amp; Mode of Study</td>
          <td className="border border-slate-400 px-3 py-1.5">{durationYears} ({totalSems} Semesters) · Full Time</td>
        </tr>
        <tr>
          <td className="border border-slate-400 px-3 py-1.5 font-semibold bg-slate-50">Intake / Entry Semester</td>
          <td className="border border-slate-400 px-3 py-1.5">{student.intakeSession} (Part {student.currentPart})</td>
        </tr>
        <tr>
          <td className="border border-slate-400 px-3 py-1.5 font-semibold bg-slate-50">Commencement Date</td>
          <td className="border border-slate-400 px-3 py-1.5 font-semibold">{formatDateReadable(student.dateStart)}</td>
        </tr>
        {foundationWindow && (
          <tr>
            <td className="border border-slate-400 px-3 py-1.5 font-semibold bg-slate-50">Foundation / Orientation</td>
            <td className="border border-slate-400 px-3 py-1.5">{foundationWindow}</td>
          </tr>
        )}
      </tbody>
    </table>

    <div className="mb-4">
      <div className="font-semibold mb-1">Acceptance &amp; Return Document Checklist:</div>
      <ol className="list-decimal ml-5 space-y-1 text-[11.5px]">
        <li>Completed and signed <strong>Admission Acceptance Form</strong>.</li>
        <li>Completed <strong>Students Oath Document (Aku Janji Pelajar &amp; Penjamin)</strong> and Statutory Declaration.</li>
        <li>Certified true copies of NRIC (Applicant &amp; Parent/Guardian) and SPM Result Slip.</li>
        <li>Registration fee payment receipt to <strong>{settings.bankName} — {settings.bankAccountNo} ({settings.bankAccountHolder})</strong>.</li>
      </ol>
    </div>

    <p className="mb-6 text-justify">
      We look forward to welcoming you to Global Institute of Studies. Please contact our Admission &amp; Records Unit at {settings.tel} should you require any clarification prior to registration day.
    </p>

    <div className="mt-6">
      <div className="mb-1 text-[11px]">Yours sincerely,</div>
      <SignatureStampBlock
        settings={settings}
        mode={printMode}
        signatoryName={settings.signatories.registrar}
        signatoryTitle="Registrar (Admission & Records)"
        signatureAssetUrl={settings.assets.registrarSignUrl}
      />
    </div>

    <GisFooterAddress settings={settings} />
  </div>
);

export const OfferLetterSkmDoc: React.FC<CommonDocProps & { trainee: SkmTrainee; kursusAsasi?: string }> = ({
  settings,
  refNo,
  issueDate,
  printMode,
  trainee,
  kursusAsasi,
}) => {
  const totalMonths = trainee.classroomMonths + trainee.liMonths;
  return (
    <div className="print-page bg-white p-8 text-[12px] text-slate-950 leading-relaxed max-w-[210mm] mx-auto">
      <GisLetterhead settings={settings} subtitle="SURAT TAWARAN SKM" />

      <div className="flex justify-between text-[11px] font-mono mb-4">
        <div>Rujukan Kami: <span className="font-bold">{refNo}</span></div>
        <div>Tarikh: <span className="font-bold">{formatDateReadable(issueDate, 'ms')}</span></div>
      </div>

      <div className="mb-4">
        <div className="font-bold uppercase">{trainee.fullName}</div>
        <div className="font-mono">No. Kad Pengenalan: {trainee.nricOrPassport}</div>
        <div className="max-w-md">{trainee.homeAddress}</div>
      </div>

      <p className="mb-2">Tuan/Puan,</p>

      <div className="font-bold uppercase underline mb-3">
        TAWARAN KEMASUKAN PROGRAM SIJIL KEMAHIRAN MALAYSIA (SKM) — {trainee.programmeName}
      </div>

      <p className="mb-3 text-justify">
        Sukacita dimaklumkan bahawa pihak Pusat Bertauliah <strong>{settings.institutionName} ({settings.registrationNo})</strong> menawarkan tempat kepada tuan/puan untuk mengikuti latihan kemahiran seperti maklumat di bawah:
      </p>

      <table className="w-full border border-slate-400 border-collapse mb-4 text-[11.5px]">
        <tbody>
          <tr>
            <td className="border border-slate-400 px-3 py-1.5 font-semibold w-48 bg-slate-50">Nama Program</td>
            <td className="border border-slate-400 px-3 py-1.5 font-bold">{trainee.programmeName}</td>
          </tr>
          <tr>
            <td className="border border-slate-400 px-3 py-1.5 font-semibold bg-slate-50">Kod NOSS / Tahap</td>
            <td className="border border-slate-400 px-3 py-1.5 font-mono">{trainee.nossCode} · Tahap {trainee.tahap}</td>
          </tr>
          <tr>
            <td className="border border-slate-400 px-3 py-1.5 font-semibold bg-slate-50">Tempoh Latihan</td>
            <td className="border border-slate-400 px-3 py-1.5 font-semibold">{totalMonths} bulan sepenuh masa ({trainee.classroomMonths} bln Teori/Amali + {trainee.liMonths} bln Latihan Industri)</td>
          </tr>
          <tr>
            <td className="border border-slate-400 px-3 py-1.5 font-semibold bg-slate-50">Tarikh Mula hingga Tamat</td>
            <td className="border border-slate-400 px-3 py-1.5 font-mono">{formatDateReadable(trainee.dateStart, 'ms')} hingga {formatDateReadable(trainee.projectedDateEnd, 'ms')}</td>
          </tr>
          <tr>
            <td className="border border-slate-400 px-3 py-1.5 font-semibold bg-slate-50">Pengambilan / Batch</td>
            <td className="border border-slate-400 px-3 py-1.5">{trainee.intakeYear} · {trainee.batchNumber}</td>
          </tr>
          {kursusAsasi && (
            <tr>
              <td className="border border-slate-400 px-3 py-1.5 font-semibold bg-slate-50">Kursus Asasi Peringkat Awal</td>
              <td className="border border-slate-400 px-3 py-1.5">{kursusAsasi}</td>
            </tr>
          )}
        </tbody>
      </table>

      <div className="mb-4">
        <div className="font-semibold mb-1">Senarai Semak Pengesahan Penerimaan Tawaran:</div>
        <ol className="list-decimal ml-5 space-y-1 text-[11.5px]">
          <li>Borang Pengesahan Penerimaan Tawaran yang lengkap ditandatangani.</li>
          <li>Surat Aku Janji &amp; Akuan Berkanun (Pelatih dan Penjamin).</li>
          <li>Salinan Kad Pengenalan Pelatih, Penjamin, serta Sijil Akademik / Berhenti Sekolah.</li>
          <li>Bukti bayaran yuran pendaftaran ke akaun <strong>{settings.bankName} — {settings.bankAccountNo} ({settings.bankAccountHolder})</strong>.</li>
        </ol>
      </div>

      <p className="mb-6">Sekian, terima kasih.</p>

      <div className="mt-4">
        <SignatureStampBlock
          settings={settings}
          mode={printMode}
          signatoryName={settings.signatories.pengurusPusatBertauliah}
          signatoryTitle="Pengurus Pusat Bertauliah (SKM)"
          signatureAssetUrl={settings.assets.pengurusSkmSignUrl}
        />
      </div>

      <GisFooterAddress settings={settings} />
    </div>
  );
};

export const AkuanBerkanunCashDoc: React.FC<
  CommonDocProps & {
    track: 'DIPLOMA' | 'SKM';
    studentName: string;
    studentNric: string;
    studentId: string;
    programmeName: string;
    guardian: DiplomaStudent['guardian'];
    netTuition: number;
    paymentOption: 'FULL' | 'INSTALLMENT';
    installmentsCount: number;
  }
> = ({
  settings,
  refNo,
  issueDate,
  track,
  studentName,
  studentNric,
  studentId,
  programmeName,
  guardian,
  netTuition,
  paymentOption,
  installmentsCount,
}) => {
  const schedule = paymentOption === 'FULL'
    ? [{ index: 1, label: 'Bayaran Penuh (Sekali Bayaran)', amount: netTuition }]
    : splitTuitionSchedule(netTuition, installmentsCount);

  return (
    <div className="print-page bg-white p-8 text-[11.5px] text-slate-950 leading-relaxed max-w-[210mm] mx-auto">
      <GisLetterhead settings={settings} subtitle={`AKUAN BERKANUN (${track})`} />

      <div className="text-center font-bold uppercase text-[13px] underline mb-4">
        AKUAN BERKANUN PEMATUHAN PEMBAYARAN YURAN SERTA SURAT JAMINAN ({track})
      </div>

      <div className="flex justify-between text-[10.5px] font-mono mb-3">
        <span>Rujukan: {refNo}</span>
        <span>Tarikh: {formatDateReadable(issueDate, 'ms')}</span>
      </div>

      <p className="mb-3 text-justify">
        Saya, <strong className="uppercase">{formatGuardianNameBlank(guardian.name)}</strong>, No. Kad Pengenalan <strong className="font-mono">{guardian.nric || '________________'}</strong>, beralamat di <strong>{guardian.address || '________________________________________'}</strong> selaku <strong>Penjamin ({guardian.relationship})</strong> kepada pelajar berikut:
      </p>

      <div className="border border-slate-400 p-3 mb-3 bg-slate-50/50 text-[11px] grid grid-cols-2 gap-1.5">
        <div>Nama Pelajar: <strong className="uppercase">{studentName}</strong></div>
        <div>No. ID Pelajar: <strong className="font-mono">{studentId}</strong></div>
        <div>No. Kad Pengenalan: <strong className="font-mono">{studentNric}</strong></div>
        <div>Program: <strong>{programmeName}</strong></div>
      </div>

      <div className="mb-3 flex items-center gap-6 text-[11.5px] font-semibold">
        <span>Pilihan Kaedah Pembayaran:</span>
        <span>[{paymentOption === 'FULL' ? '✓' : ' '}] Tunai (sekali bayaran penuh)</span>
        <span>[{paymentOption === 'INSTALLMENT' ? '✓' : ' '}] Ansuran ({installmentsCount} kali bayaran)</span>
      </div>

      <p className="mb-2 text-justify">
        Dengan ini mengaku janji dan menjamin pembayaran yuran pengajian bersih berjumlah <strong>{formatRM(netTuition)}</strong> (<em>{numberToMalayWords(netTuition)}</em>) kepada <strong>{settings.bankAccountHolder}</strong> mengikut <strong>Jadual 1</strong> di bawah:
      </p>

      <div className="font-bold text-[11px] mb-1">Jadual 1: Jadual Pembayaran Yuran Pengajian</div>
      <table className="w-full border border-slate-500 border-collapse text-[11px] mb-4">
        <thead>
          <tr className="bg-slate-100">
            <th className="border border-slate-500 px-2.5 py-1 text-left w-14">Bil.</th>
            <th className="border border-slate-500 px-2.5 py-1 text-left">Peringkat / Tempoh Bayaran</th>
            <th className="border border-slate-500 px-2.5 py-1 text-right w-36">Jumlah (RM)</th>
          </tr>
        </thead>
        <tbody>
          {schedule.map((row) => (
            <tr key={row.index}>
              <td className="border border-slate-500 px-2.5 py-1 font-mono">{row.index}</td>
              <td className="border border-slate-500 px-2.5 py-1">{row.label}</td>
              <td className="border border-slate-500 px-2.5 py-1 text-right font-mono tabular-nums">{formatRM(row.amount)}</td>
            </tr>
          ))}
          <tr className="font-bold bg-slate-50">
            <td colSpan={2} className="border border-slate-500 px-2.5 py-1 text-right">JUMLAH KESELURUHAN</td>
            <td className="border border-slate-500 px-2.5 py-1 text-right font-mono tabular-nums">{formatRM(netTuition)}</td>
          </tr>
        </tbody>
      </table>

      <p className="mb-5 text-justify text-[11px]">
        Dan saya membuat akuan ini dengan kepercayaan bahawa apa-apa yang tersebut di dalamnya adalah benar, serta menurut kuasa peruntukan <strong>Akta Akuan Berkanun 1960</strong>.
      </p>

      <div className="grid grid-cols-3 gap-4 pt-4 text-[10.5px]">
        <div className="border-t border-slate-700 pt-1.5">
          <div className="h-10" />
          <div className="font-bold uppercase">{formatGuardianNameBlank(guardian.name)}</div>
          <div>No. KP: {guardian.nric || '-'}</div>
          <div>Tandatangan Penjamin</div>
        </div>
        <div className="border-t border-slate-700 pt-1.5">
          <div className="h-10" />
          <div className="font-bold uppercase">{studentName}</div>
          <div>No. KP: {studentNric}</div>
          <div>Tandatangan Pelajar</div>
        </div>
        <div className="border-t border-slate-700 pt-1.5">
          <div className="h-10" />
          <div className="font-bold">Di hadapan saya,</div>
          <div>Pesuruhjaya Sumpah</div>
          <div>Tarikh &amp; Cop Rasmi</div>
        </div>
      </div>

      <GisFooterAddress settings={settings} />
    </div>
  );
};

export const AkuJanjiDoc: React.FC<
  CommonDocProps & {
    variant: 'CASH' | 'LOAN';
    track: 'DIPLOMA' | 'SKM';
    studentName: string;
    studentNric: string;
    studentId: string;
    programmeName: string;
    guardian: DiplomaStudent['guardian'];
    tuitionAmount: number;
  }
> = ({ settings, refNo, issueDate, variant, track, studentName, studentNric, studentId, programmeName, guardian, tuitionAmount }) => {
  const loanAgency = track === 'DIPLOMA' ? 'PTPTN' : 'PTPK';
  return (
    <div className="print-page bg-white p-8 text-[11.5px] text-slate-950 leading-relaxed max-w-[210mm] mx-auto">
      <GisLetterhead settings={settings} subtitle={`AKU JANJI ${variant === 'CASH' ? 'TUNAI' : loanAgency}`} />

      <div className="text-center font-bold uppercase text-[13px] underline mb-4">
        SURAT AKU JANJI PELAJAR &amp; PENJAMIN — PEMBIAYAAN {variant === 'CASH' ? 'TUNAI / PERSENDIRIAN' : `PINJAMAN ${loanAgency}`} ({track})
      </div>

      <div className="flex justify-between text-[10.5px] font-mono mb-3">
        <span>Rujukan: {refNo}</span>
        <span>Tarikh: {formatDateReadable(issueDate, 'ms')}</span>
      </div>

      <p className="mb-3 text-justify">
        Bahawasanya kami, <strong>{studentName}</strong> (No. KP: <span className="font-mono">{studentNric}</span>, ID: <span className="font-mono">{studentId}</span>) sebagai <strong>Pelajar</strong> dan <strong>{formatGuardianNameBlank(guardian.name)}</strong> (No. KP: <span className="font-mono">{guardian.nric || '________________'}</span>) sebagai <strong>Penjamin</strong> bagi program <strong>{programmeName}</strong>, dengan penuh kerelaan berikrar di bawah peruntukan <strong>Akta Surat Akuan, 1960</strong> seperti berikut:
      </p>

      <ol className="list-decimal ml-5 space-y-2 mb-5 text-justify">
        <li>
          Jumlah yuran pengajian yang dipersetujui bagi program ini ialah <strong>{formatRM(tuitionAmount)}</strong> ({numberToMalayWords(tuitionAmount)}).
        </li>
        {variant === 'CASH' ? (
          <li>
            Kami bersetuju menjelaskan bayaran yuran secara tunai atau ansuran yang diluluskan mengikut jadual yang ditetapkan oleh Unit Akaun {settings.institutionName}.
          </li>
        ) : (
          <li>
            Sekiranya permohonan pinjaman <strong>{loanAgency}</strong> tidak diluluskan, ditolak, atau dibatalkan atas apa jua sebab, kami bersetuju untuk menukar mod pembayaran kepada <strong>pembayaran tunai penuh atau ansuran</strong> serta melunaskan baki yuran tertunggak kepada {settings.bankAccountHolder}.
          </li>
        )}
        <li>
          Sekiranya pelajar menarik diri, berhenti awal, atau ditamatkan pengajian sebelum tamat tempoh, kami bertanggungjawab menjelaskan sebarang baki yuran pengajian yang masih tertunggak atau tidak disalurkan oleh pihak pembiaya.
        </li>
        <li>
          Yuran pendaftaran dan deposit asrama yang telah dibayar adalah <strong>tidak dikembalikan (non-refundable)</strong> selepas pendaftaran rasmi disempurnakan.
        </li>
      </ol>

      <div className="grid grid-cols-2 gap-8 pt-6 text-[11px]">
        <div className="border-t border-slate-700 pt-2">
          <div className="h-12" />
          <div className="font-bold uppercase">{studentName}</div>
          <div>Pelajar · No. KP: {studentNric}</div>
          <div>Tarikh: ____________________</div>
        </div>
        <div className="border-t border-slate-700 pt-2">
          <div className="h-12" />
          <div className="font-bold uppercase">{formatGuardianNameBlank(guardian.name)}</div>
          <div>Penjamin ({guardian.relationship}) · No. KP: {guardian.nric || '-'}</div>
          <div>Tarikh: ____________________</div>
        </div>
      </div>

      <GisFooterAddress settings={settings} />
    </div>
  );
};
