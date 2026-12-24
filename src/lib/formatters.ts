import { DiplomaSubjectEnrollment, FeeBalances } from '../types/gis';

export function formatRM(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `RM ${safe.toLocaleString('en-MY', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatNumber(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return safe.toLocaleString('en-MY', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

const MALAY_UNITS = ['', 'Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 'Enam', 'Tujuh', 'Lapan', 'Sembilan'];

function convertThreeDigitsMalay(n: number): string {
  const parts: string[] = [];
  const hundreds = Math.floor(n / 100);
  const rem = n % 100;

  if (hundreds === 1) {
    parts.push('Seratus');
  } else if (hundreds > 1) {
    parts.push(`${MALAY_UNITS[hundreds]} Ratus`);
  }

  if (rem > 0) {
    if (rem < 10) {
      parts.push(MALAY_UNITS[rem]);
    } else if (rem === 10) {
      parts.push('Sepuluh');
    } else if (rem === 11) {
      parts.push('Sebelas');
    } else if (rem < 20) {
      parts.push(`${MALAY_UNITS[rem - 10]} Belas`);
    } else {
      const tens = Math.floor(rem / 10);
      const ones = rem % 10;
      parts.push(`${MALAY_UNITS[tens]} Puluh`);
      if (ones > 0) parts.push(MALAY_UNITS[ones]);
    }
  }

  return parts.join(' ');
}

function integerToMalayWords(num: number): string {
  if (num === 0) return 'Sifar';
  const parts: string[] = [];
  const millions = Math.floor(num / 1000000);
  const thousands = Math.floor((num % 1000000) / 1000);
  const remainder = num % 1000;

  if (millions > 0) {
    parts.push(`${convertThreeDigitsMalay(millions)} Juta`);
  }
  if (thousands === 1) {
    parts.push('Seribu');
  } else if (thousands > 1) {
    parts.push(`${convertThreeDigitsMalay(thousands)} Ribu`);
  }
  if (remainder > 0) {
    parts.push(convertThreeDigitsMalay(remainder));
  }
  return parts.join(' ').trim();
}

export function numberToMalayWords(amount: number): string {
  const rounded = Math.max(0, Math.round((Number.isFinite(amount) ? amount : 0) * 100));
  const ringgit = Math.floor(rounded / 100);
  const sen = rounded % 100;

  const ringgitWords = integerToMalayWords(ringgit);
  if (sen === 0) {
    return `Ringgit Malaysia ${ringgitWords} Sahaja`;
  }
  return `Ringgit Malaysia ${ringgitWords} dan ${integerToMalayWords(sen)} Sen Sahaja`;
}

const ENG_ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
const ENG_TEENS = ['Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const ENG_TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function convertThreeDigitsEnglish(n: number): string {
  const parts: string[] = [];
  const hundreds = Math.floor(n / 100);
  const rem = n % 100;
  if (hundreds > 0) parts.push(`${ENG_ONES[hundreds]} Hundred`);
  if (rem > 0) {
    if (rem < 10) parts.push(ENG_ONES[rem]);
    else if (rem < 20) parts.push(ENG_TEENS[rem - 10]);
    else {
      const tens = Math.floor(rem / 10);
      const ones = rem % 10;
      parts.push(ones > 0 ? `${ENG_TENS[tens]}-${ENG_ONES[ones]}` : ENG_TENS[tens]);
    }
  }
  return parts.join(' ');
}

function integerToEnglishWords(num: number): string {
  if (num === 0) return 'Zero';
  const parts: string[] = [];
  const millions = Math.floor(num / 1000000);
  const thousands = Math.floor((num % 1000000) / 1000);
  const remainder = num % 1000;
  if (millions > 0) parts.push(`${convertThreeDigitsEnglish(millions)} Million`);
  if (thousands > 0) parts.push(`${convertThreeDigitsEnglish(thousands)} Thousand`);
  if (remainder > 0) parts.push(convertThreeDigitsEnglish(remainder));
  return parts.join(' ').trim();
}

export function numberToEnglishWords(amount: number): string {
  const rounded = Math.max(0, Math.round((Number.isFinite(amount) ? amount : 0) * 100));
  const ringgit = Math.floor(rounded / 100);
  const sen = rounded % 100;
  const rWords = integerToEnglishWords(ringgit);
  if (sen === 0) return `Ringgit Malaysia ${rWords} Only`;
  return `Ringgit Malaysia ${rWords} and ${integerToEnglishWords(sen)} Cents Only`;
}

export function inferGenderFromNric(nric: string): 'MALE' | 'FEMALE' | null {
  const digits = nric.replace(/\D/g, '');
  if (digits.length < 12) return null;
  const lastDigit = Number(digits[digits.length - 1]);
  if (Number.isNaN(lastDigit)) return null;
  return lastDigit % 2 === 1 ? 'MALE' : 'FEMALE';
}

export function inferDobFromNric(nric: string): string {
  const digits = nric.replace(/\D/g, '');
  if (digits.length < 6) return '';
  const yy = Number(digits.slice(0, 2));
  const mm = digits.slice(2, 4);
  const dd = digits.slice(4, 6);
  const currentYY = new Date().getFullYear() % 100;
  const century = yy > currentYY + 1 ? 1900 : 2000;
  const yyyy = century + yy;
  if (Number(mm) < 1 || Number(mm) > 12 || Number(dd) < 1 || Number(dd) > 31) return '';
  return `${yyyy}-${mm}-${dd}`;
}

export function computeAge(dob: string, nric?: string): number {
  const effectiveDob = dob || (nric ? inferDobFromNric(nric) : '');
  if (!effectiveDob) return 0;
  const birth = new Date(effectiveDob);
  if (Number.isNaN(birth.getTime())) return 0;
  const today = new Date();
  let age = today.getFullYear() - birth.getFullYear();
  const m = today.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) {
    age--;
  }
  return age;
}

export function addMonthsISO(dateStr: string, months: number): string {
  if (!dateStr) return '';
  const date = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(date.getTime())) return '';
  const target = new Date(date);
  target.setMonth(target.getMonth() + months);
  return target.toISOString().slice(0, 10);
}

export function formatDateReadable(dateStr: string, locale: 'en' | 'ms' = 'en'): string {
  if (!dateStr) return '-';
  const parsed = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString(locale === 'ms' ? 'ms-MY' : 'en-GB', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

const MALAY_MONTHS = [
  'Januari',
  'Februari',
  'Mac',
  'April',
  'Mei',
  'Jun',
  'Julai',
  'Ogos',
  'September',
  'Oktober',
  'November',
  'Disember',
];

export function formatMalayHbDate(dateStr: string): string {
  if (!dateStr) return '-';
  const parsed = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  const day = parsed.getDate();
  const month = MALAY_MONTHS[parsed.getMonth()] || '';
  const year = parsed.getFullYear();
  return `${day}hb ${month}, ${year}`;
}

export function formatMalayMonthYear(dateStr: string): string {
  if (!dateStr) return '-';
  const parsed = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  const month = MALAY_MONTHS[parsed.getMonth()] || '';
  const year = parsed.getFullYear();
  return `${month} ${year}`;
}

const ENGLISH_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function formatEnglishMonthDayYear(dateStr: string): string {
  if (!dateStr) return '-';
  const parsed = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  const month = ENGLISH_MONTHS[parsed.getMonth()] || '';
  const day = String(parsed.getDate()).padStart(2, '0');
  const year = parsed.getFullYear();
  return `${month} ${day}, ${year}`;
}

const PRESERVED_UPPER_TOKENS = new Set([
  'A/L',
  'A/P',
  'S/O',
  'D/O',
  'B.',
  'BT.',
  'IT',
  'ICT',
  'SKM',
  'MQA',
  'CAD',
  'CNC',
  'HR',
  'GIS',
  'BBN',
  'KL',
  'JB',
  'PJ',
  'II',
  'III',
  'IV',
]);

export function toSmartTitleCase(value: string): string {
  const trimmed = (value || '').trim();
  if (!trimmed) return '';
  if (trimmed !== trimmed.toUpperCase() || !/[A-Z]/.test(trimmed)) {
    return trimmed;
  }
  return trimmed.replace(/\S+/g, (token) => {
    const match = /^([([{"']*)([^,;:!?)\]}"]+)([,;:!?)\]}"]*)$/.exec(token);
    if (!match) return token;
    const [, leading, rawCore, trailing] = match;

    if (PRESERVED_UPPER_TOKENS.has(rawCore)) {
      return `${leading}${rawCore}${trailing}`;
    }

    const coreNoDot = rawCore.replace(/\.$/, '');
    if (coreNoDot !== rawCore && PRESERVED_UPPER_TOKENS.has(coreNoDot)) {
      return `${leading}${coreNoDot}.${trailing}`;
    }

    // Preserve alphanumeric lot/unit codes such as 1/1A or 2B
    if (/^\d+(?:\/\d+)?[A-Z]+$/.test(rawCore)) {
      return `${leading}${rawCore}${trailing}`;
    }

    const titleCased = rawCore
      .toLowerCase()
      .replace(/(^|[-/])([a-z])/g, (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
    return `${leading}${titleCased}${trailing}`;
  });
}

export function splitTuitionSchedule(
  totalAmount: number,
  installments: number
): Array<{ index: number; label: string; amount: number }> {
  const count = Math.max(1, Math.min(24, Math.floor(installments)));
  const totalSen = Math.max(0, Math.round(totalAmount * 100));
  const baseSen = Math.floor(totalSen / count);
  const remainderSen = totalSen - baseSen * count;

  return Array.from({ length: count }, (_, idx) => {
    const isLast = idx === count - 1;
    const rowSen = isLast ? baseSen + remainderSen : baseSen;
    return {
      index: idx + 1,
      label: `Ansuran ${idx + 1}`,
      amount: rowSen / 100,
    };
  });
}

export const GRADE_POINT_MAP: Record<string, number> = {
  A: 4.0,
  'A-': 3.67,
  'B+': 3.33,
  B: 3.0,
  'B-': 2.67,
  'C+': 2.33,
  C: 2.0,
  'C-': 1.67,
  'D+': 1.33,
  D: 1.0,
  F: 0.0,
};

export function gradeToPoint(grade: string): number {
  return GRADE_POINT_MAP[grade.toUpperCase()] ?? 0.0;
}

export function computeFeeLedgerBreakdown(
  balances: FeeBalances,
  scholarshipAmount: number,
  approvedLoanAmount: number
) {
  const regDue = Math.max(0, (balances.registrationFee || 0) - (balances.registrationPaid || 0));
  const uniformDue = Math.max(0, (balances.uniformFee || 0) - (balances.uniformPaid || 0));
  const tuitionDue = Math.max(0, (balances.tuitionFee || 0) - (balances.tuitionPaid || 0));
  const grossTotal = (balances.registrationFee || 0) + (balances.uniformFee || 0) + (balances.tuitionFee || 0);
  const totalPaid = (balances.registrationPaid || 0) + (balances.uniformPaid || 0) + (balances.tuitionPaid || 0);
  const totalCreditsAndPayments = totalPaid + (scholarshipAmount || 0) + (approvedLoanAmount || 0);
  const netBalanceDue = Math.max(0, grossTotal - totalCreditsAndPayments);
  const surplusCredit = Math.max(0, totalCreditsAndPayments - grossTotal);
  const arrearsList = {
    registration: regDue,
    uniform: uniformDue,
    tuition: Math.max(0, tuitionDue - (scholarshipAmount || 0) - (approvedLoanAmount || 0)),
    resitRedo: balances.resitRedoArrears || 0,
    repeat: balances.repeatArrears || 0,
    hostel: balances.hostelArrears || 0,
  };
  const totalExamArrears =
    arrearsList.registration +
    arrearsList.uniform +
    arrearsList.tuition +
    arrearsList.resitRedo +
    arrearsList.repeat +
    arrearsList.hostel;

  return {
    regDue,
    uniformDue,
    tuitionDue,
    grossTotal,
    totalPaid,
    netBalanceDue,
    surplusCredit,
    arrearsList,
    totalExamArrears,
  };
}

export function computeDiplomaGpaSummary(
  subjects: DiplomaSubjectEnrollment[],
  priorCumulativeCredits = 0,
  priorCumulativeQualityPoints = 0
) {
  let semesterCreditHours = 0;
  let creditsExempted = 0;
  let semesterQualityPoints = 0;

  for (const s of subjects) {
    if (s.isExempted) {
      creditsExempted += s.creditHours;
      continue;
    }
    const gp = Number.isFinite(s.gradePoint) ? s.gradePoint : gradeToPoint(s.grade);
    semesterCreditHours += s.creditHours;
    semesterQualityPoints += s.creditHours * gp;
  }

  const safePriorCredits =
    Number.isFinite(priorCumulativeCredits) && priorCumulativeCredits > 0 ? priorCumulativeCredits : 0;
  const safePriorQualityPoints =
    Number.isFinite(priorCumulativeQualityPoints) && priorCumulativeQualityPoints > 0
      ? priorCumulativeQualityPoints
      : 0;

  const cumulativeCreditHours = safePriorCredits + semesterCreditHours;
  const cumulativeQualityPoints = safePriorQualityPoints + semesterQualityPoints;

  const semesterGpa = semesterCreditHours > 0 ? semesterQualityPoints / semesterCreditHours : 0;
  const totalCgpa = cumulativeCreditHours > 0 ? cumulativeQualityPoints / cumulativeCreditHours : 0;

  return {
    semesterCreditHours,
    cumulativeCreditHours,
    creditsExempted,
    semesterQualityPoints,
    cumulativeQualityPoints,
    semesterGpa,
    totalCgpa,
    averageCgpa: totalCgpa,
  };
}

export function getMissingProfileFields(record: {
  phone?: string;
  homeAddress?: string;
  guardian?: { name?: string; phone?: string };
}): string[] {
  const missing: string[] = [];
  if (!record.phone?.trim()) missing.push('Student Phone');
  if (!record.guardian?.phone?.trim()) missing.push('Guardian Phone');
  const gName = (record.guardian?.name || '').trim().toUpperCase();
  if (!gName || gName === 'PARENT / GUARDIAN') missing.push('Guardian Name');
  if (!record.homeAddress?.trim()) missing.push('Home Address');
  return missing;
}

export function isProfileActionNeeded(record: {
  phone?: string;
  homeAddress?: string;
  guardian?: { name?: string; phone?: string };
  programmeNeedsReview?: boolean;
}): boolean {
  return Boolean(record.programmeNeedsReview) || getMissingProfileFields(record).length > 0;
}
