import React from 'react';
import { DIPLOMA_PROGRAMMES_SEED } from '../../data/seedDefaults';
import {
  formatDateReadable,
  formatEnglishMonthDayYear,
  formatMalayHbDate,
  formatMalayMonthYear,
  formatRM,
  numberToMalayWords,
  splitTuitionSchedule,
  toSmartTitleCase,
} from '../../lib/formatters';
import {
  DiplomaStudent,
  InstitutionalSettings,
  PrintSignatureMode,
  SkmTrainee,
} from '../../types/gis';
import { GisFooterAddress, GisLetterhead, GisRoundStampSvg } from './PrintAssets';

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

function splitAddressLines(address?: string): string[] {
  const raw = (address || '').trim();
  if (!raw) return [];
  if (raw.includes('\n')) {
    return raw
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
  }
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

function formatFooterTel(tel?: string): string {
  const raw = (tel || '').trim();
  if (!raw) return '';
  if (raw.startsWith('+')) return raw;
  if (raw === '06-8500688') return '+60-6850 0688';
  return raw.startsWith('0') ? `+60-${raw.slice(1)}` : raw;
}

function formatDiplomaDurationLabel(totalSems: number, explicitYears?: string): string {
  if (explicitYears && explicitYears.trim()) {
    return `${explicitYears.trim()} (${totalSems} semesters)`;
  }
  if (totalSems === 7) return 'Two and half years (7 semesters)';
  if (totalSems === 9) return 'Three years (9 semesters)';
  if (totalSems === 6) return 'Two years (6 semesters)';
  if (totalSems === 8) return 'Two and half years (8 semesters)';
  const approxYears = Math.round((totalSems / 3) * 2) / 2;
  return `${approxYears} years (${totalSems} semesters)`;
}

export const OfferLetterDiplomaDoc: React.FC<
  CommonDocProps & {
    student: DiplomaStudent;
    durationYears?: string;
    totalSems?: number;
    foundationWindow?: string;
    entrySemesterLabel?: string;
  }
> = ({
  settings,
  refNo,
  issueDate,
  printMode,
  student,
  durationYears,
  totalSems,
  foundationWindow,
  entrySemesterLabel,
}) => {
  const matchedProg = DIPLOMA_PROGRAMMES_SEED.find(
    (p) =>
      p.shortCode.toUpperCase() === (student.programmeCode || '').toUpperCase() ||
      p.mqaCode.toUpperCase() === (student.mqaCode || '').toUpperCase()
  );
  const resolvedTotalSems = totalSems ?? matchedProg?.semesters ?? 9;
  const durationLabel = formatDiplomaDurationLabel(resolvedTotalSems, durationYears);
  const displayStudentName = toSmartTitleCase(student.fullName);
  const displayProgrammeTitle = toSmartTitleCase(student.programmeName);
  const displaySignatoryName = toSmartTitleCase(settings.signatories.registrar);
  const addressLines = splitAddressLines(student.homeAddress);
  const formattedMqa = (student.mqaCode || '').trim()
    ? student.mqaCode.trim().startsWith('(')
      ? student.mqaCode.trim()
      : `(${student.mqaCode.trim()})`
    : '-';
  const showSign = printMode === 'SIGN_AND_STAMP' || printMode === 'SIGN_ONLY';
  const showStamp = printMode === 'SIGN_AND_STAMP';
  const displayInstitution = toSmartTitleCase(settings.institutionName) || 'Global Institute of Studies';
  const footerAddress = settings.campusAddress
    ? `${displayInstitution}, ${settings.campusAddress}, MALAYSIA`
    : `${displayInstitution}, Complex 1, 7465-7470, Jalan BBN 1/1A, Putra Point 1, 71800 Nilai, Negeri Sembilan, MALAYSIA`;
  const footerTel = formatFooterTel(settings.tel);
  const displayEntrySemester = (entrySemesterLabel || '').trim() || student.intakeSession || '-';

  return (
    <div
      className="print-page bg-white text-[#000000] max-w-[210mm] min-h-[297mm] print:min-h-[274mm] mx-auto px-[22.5mm] print:px-[10.5mm] pt-[4mm] print:pt-0 pb-[9mm] print:pb-[1mm] flex flex-col leading-[1.3]"
      style={{ fontFamily: "'Arial Narrow', 'Archivo Narrow', Arial, sans-serif", fontSize: '11pt' }}
    >
      {/* Top-right official GIS logo */}
      <div className="flex justify-end -mr-[4mm] print:mr-0">
        <img
          src="/assets/gis-logo.png"
          alt="Global Institute of Studies"
          className="w-[41mm] h-auto object-contain select-none"
        />
      </div>

      {/* Reference, Date, Recipient & Address */}
      <div className="mt-[1mm] space-y-[4.5mm] text-[11pt] leading-[1.28]">
        <div>Rujukan: {refNo}</div>

        <div className="font-bold">{formatEnglishMonthDayYear(issueDate)}</div>

        <div>
          <div className="font-bold">{displayStudentName}</div>
          <div>NRIC {student.nricOrPassport}</div>
        </div>

        {addressLines.length > 0 && (
          <div className="leading-[1.24]">
            {addressLines.map((line, idx) => (
              <div key={`${line}_${idx}`}>{line}</div>
            ))}
          </div>
        )}
      </div>

      {/* Script headline */}
      <div
        className="text-right text-[36pt] leading-[1.1] text-[#000000] mt-[3mm] mb-[8mm] pr-[1mm] select-none"
        style={{ fontFamily: "'Mistral', 'Caveat Brush', cursive", fontWeight: 400 }}
      >
        Congratulation
      </div>

      {/* Subject */}
      <div className="text-center text-[11pt] leading-[1.3] underline underline-offset-2 mb-[5mm]">
        Full Time Diploma Program
      </div>

      {/* Intro */}
      <p className="text-[11pt] leading-[1.28] mb-[5mm]">
        We are hereby offering your good self to enrol in our accredited Diploma Program at our campus in Bandar Baru Nilai, Negeri Sembilan.
      </p>

      {/* Borderless 3-column programme details matching reference PDF */}
      <div className="pl-[17.5mm] mb-[7mm] grid grid-cols-[43mm_5mm_1fr] gap-y-[1.3mm] text-[11pt] leading-[1.28]">
        <div>Program title</div>
        <div>:</div>
        <div className="font-bold">{displayProgrammeTitle}</div>

        <div>Malaysian Qualifications Agency</div>
        <div>:</div>
        <div className="font-bold">{formattedMqa}</div>

        <div className="col-span-3 h-[3.2mm]" aria-hidden="true" />

        <div>Program duration</div>
        <div>:</div>
        <div>{durationLabel}</div>

        <div>Mode of studies</div>
        <div>:</div>
        <div>Full time</div>

        <div>Starting date of the program</div>
        <div>:</div>
        <div className="font-bold">{formatEnglishMonthDayYear(student.dateStart)}</div>

        {foundationWindow && foundationWindow.trim() && (
          <>
            <div>Foundation program</div>
            <div>:</div>
            <div>{foundationWindow.trim()}</div>
          </>
        )}

        <div>Entry semester</div>
        <div>:</div>
        <div>{displayEntrySemester}</div>
      </div>

      {/* Return Documents */}
      <div className="text-[11pt] leading-[1.28] mb-[5mm]">
        <div>Following which, you are required to complete and return the followings back to us:</div>
        <ol className="list-decimal pl-[11mm] mt-[0.5mm] space-y-[0.5mm]">
          <li>
            <span className="font-bold">Admission Acceptance Form</span> (Borang Jawapan Penerimaan Tawaran) together with
          </li>
          <li>
            <span className="font-bold">Students Oath Document</span> (Dokumen Aku Janji Pelajar)
          </li>
        </ol>
      </div>

      {/* Contact Paragraph */}
      <p className="text-[11pt] leading-[1.28] mb-[6mm]">
        We look forward to welcoming your good self at our campus soon and should you have further enquiries, please do not hesitate to contact us at tel:{' '}
        <span className="font-bold">{settings.tel}</span> or email to{' '}
        <span className="font-bold">{settings.email}</span>.
      </p>

      {/* Signatory Block */}
      <div className="text-[11pt] leading-[1.28]">
        <div>On behalf of,</div>
        <div className="font-bold">{displayInstitution}</div>

        <div className="h-[22mm] flex items-center gap-5 my-[1mm]">
          {showSign && (
            settings.assets.registrarSignUrl ? (
              <img
                src={settings.assets.registrarSignUrl}
                alt={displaySignatoryName}
                className="h-[16mm] object-contain"
              />
            ) : (
              <div className="text-[17pt] italic font-serif text-[#000000] tracking-wide">
                {displaySignatoryName.split(' ').slice(0, 2).join(' ')}
              </div>
            )
          )}
          {showStamp && (
            settings.assets.roundStampUrl ? (
              <img
                src={settings.assets.roundStampUrl}
                alt="Official GIS Stamp"
                className="w-[20mm] h-[20mm] object-contain opacity-90"
              />
            ) : (
              <GisRoundStampSvg regNo={settings.registrationNo} />
            )
          )}
        </div>

        <div className="font-bold">{displaySignatoryName}</div>
        <div>Registrar, Admission and Records</div>
      </div>

      {/* Single-line centered footer at bottom of A4 */}
      <div className="mt-auto pt-[8mm] text-center text-[9pt] leading-[1.25] text-[#3a3a3a]">
        {footerAddress}
        {footerTel ? `  tel: ${footerTel}` : ''}
        {settings.email ? `  email: ${settings.email}` : ''}
      </div>
    </div>
  );
};

export const OfferLetterSkmDoc: React.FC<CommonDocProps & { trainee: SkmTrainee; kursusAsasi?: string }> = ({
  settings,
  refNo,
  issueDate,
  printMode,
  trainee,
  kursusAsasi,
}) => {
  const totalMonths = trainee.classroomMonths + trainee.liMonths;
  const displayStudentName = toSmartTitleCase(trainee.fullName);
  const displaySignatoryName = toSmartTitleCase(settings.signatories.pengurusPusatBertauliah);
  const addressLines = splitAddressLines(trainee.homeAddress);
  const startMonthYear = formatMalayMonthYear(trainee.dateStart);
  const endMonthYear = formatMalayMonthYear(trainee.projectedDateEnd);
  const showSign = printMode === 'SIGN_AND_STAMP' || printMode === 'SIGN_ONLY';
  const showStamp = printMode === 'SIGN_AND_STAMP';
  const displayInstitution = toSmartTitleCase(settings.institutionName) || 'Global Institute of Studies';
  const footerAddress = settings.campusAddress
    ? `${displayInstitution}, ${settings.campusAddress}, MALAYSIA`
    : `${displayInstitution}, Complex 1, 7465-7470, Jalan BBN 1/1A, Putra Point 1, 71800 Nilai, Negeri Sembilan, MALAYSIA`;
  const footerTel = formatFooterTel(settings.tel);

  return (
    <div
      className="print-page bg-white text-[#000000] max-w-[210mm] min-h-[297mm] print:min-h-[274mm] mx-auto px-[22.5mm] print:px-[10.5mm] pt-[4mm] print:pt-0 pb-[9mm] print:pb-[1mm] flex flex-col leading-[1.3]"
      style={{ fontFamily: "'Arial Narrow', 'Archivo Narrow', Arial, sans-serif", fontSize: '11pt' }}
    >
      {/* Top-right official GIS logo */}
      <div className="flex justify-end -mr-[4mm] print:mr-0">
        <img
          src="/assets/gis-logo.png"
          alt="Global Institute of Studies"
          className="w-[41mm] h-auto object-contain select-none"
        />
      </div>

      {/* Reference, Date, Recipient & Address */}
      <div className="mt-[1mm] space-y-[4.5mm] text-[11pt] leading-[1.28]">
        <div>Rujukan: {refNo}</div>

        <div>{formatMalayHbDate(issueDate)}</div>

        <div>
          <div className="font-bold">{displayStudentName}</div>
          <div>NRIC {trainee.nricOrPassport}</div>
        </div>

        {addressLines.length > 0 && (
          <div className="leading-[1.24]">
            {addressLines.map((line, idx) => (
              <div key={`${line}_${idx}`}>{line}</div>
            ))}
          </div>
        )}
      </div>

      {/* Script headline */}
      <div
        className="text-right text-[36pt] leading-[1.15] text-[#000000] mt-[3mm] mb-[9mm] pr-[1mm] select-none"
        style={{ fontFamily: "'Pacifico', cursive", fontWeight: 400 }}
      >
        Tahniah
      </div>

      {/* Subject */}
      <div className="text-center text-[11pt] leading-[1.3] underline underline-offset-2 mb-[5mm]">
        Tawaran Kemasukan Program SIJIL KEMAHIRAN MALAYSIA (SKM)
      </div>

      {/* Intro */}
      <p className="text-[11pt] leading-[1.28] mb-[5mm]">
        Sukacita dimaklumkan bahawa anda telah ditawarkan untuk mengikuti program pengajian dan latihan berikut di kampus kami, di Bandar Baru Nilai, Negeri Sembilan.
      </p>

      {/* Borderless 3-column programme details matching reference PDF */}
      <div className="pl-[17.5mm] mb-[7mm] grid grid-cols-[41mm_5mm_1fr] gap-y-[1.3mm] text-[11pt] leading-[1.28]">
        <div>Nama program</div>
        <div>:</div>
        <div className="font-bold">{trainee.programmeName}</div>

        <div>Kod program</div>
        <div>:</div>
        <div className="font-bold">{trainee.nossCode}</div>

        <div className="col-span-3 h-[3.2mm]" aria-hidden="true" />

        <div>Tempoh dan mod pengajian</div>
        <div>:</div>
        <div>{totalMonths} bulan (sepenuh masa)</div>

        <div>Mula dan tamat pengajian</div>
        <div>:</div>
        <div>
          {startMonthYear} hingga {endMonthYear}
        </div>

        {kursusAsasi && kursusAsasi.trim() && (
          <>
            <div className="col-span-3 h-[3.2mm]" aria-hidden="true" />
            <div>Kursus Asasi peringkat awal</div>
            <div>:</div>
            <div>{kursusAsasi.trim()}</div>
          </>
        )}
      </div>

      {/* Return Documents */}
      <div className="text-[11pt] leading-[1.28] mb-[5mm]">
        <div>Seterusnya, anda dikehendaki memulangkan:</div>
        <ol className="list-decimal pl-[11mm] mt-[0.5mm] space-y-[0.5mm]">
          <li>
            <span className="font-bold">Borang Jawapan Penerimaan Tawaran</span> beserta
          </li>
          <li>
            <span className="font-bold">Dokumen Aku Janji Pelajar</span>
          </li>
        </ol>
      </div>

      {/* Contact Paragraph */}
      <p className="text-[11pt] leading-[1.28] mb-[13mm]">
        Kami sentiasa mengalu-alukan kedatangan anda dan sekiranya anda mempunyai sebarang pertanyaan, sila hubungi kami di talian{' '}
        <span className="font-bold">{settings.tel}</span> atau email ke{' '}
        <span className="font-bold">{settings.email}</span>.
      </p>

      {/* Signatory Block */}
      <div className="text-[11pt] leading-[1.28]">
        <div>Bagi pihak,</div>
        <div className="font-bold">{displayInstitution}</div>

        <div className="h-[22mm] flex items-center gap-5 my-[1mm]">
          {showSign && (
            settings.assets.pengurusSkmSignUrl ? (
              <img
                src={settings.assets.pengurusSkmSignUrl}
                alt={displaySignatoryName}
                className="h-[16mm] object-contain"
              />
            ) : (
              <div className="text-[17pt] italic font-serif text-[#000000] tracking-wide">
                {displaySignatoryName.split(' ').slice(0, 2).join(' ')}
              </div>
            )
          )}
          {showStamp && (
            settings.assets.roundStampUrl ? (
              <img
                src={settings.assets.roundStampUrl}
                alt="Official GIS Stamp"
                className="w-[20mm] h-[20mm] object-contain opacity-90"
              />
            ) : (
              <GisRoundStampSvg regNo={settings.registrationNo} />
            )
          )}
        </div>

        <div className="font-bold">{displaySignatoryName}</div>
        <div>Pengurus Pusat Bertauliah</div>
      </div>

      {/* Single-line centered footer at bottom of A4 */}
      <div className="mt-auto pt-[8mm] text-center text-[9pt] leading-[1.25] text-[#3a3a3a]">
        {footerAddress}
        {footerTel ? `  tel: ${footerTel}` : ''}
        {settings.email ? `  email: ${settings.email}` : ''}
      </div>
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
