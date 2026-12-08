import { SECTION_I_CHECKLIST_ITEMS } from '../data/seedDefaults';
import { auth } from '../lib/firebase';
import {
  OVERSIZED_PDF_AI_THRESHOLD_BYTES,
  compressDocumentFile,
  detectDocumentMime,
  renderPdfPagesToCompressedImages,
} from '../lib/fileCompressor';
import { DocumentChecklistKey } from '../types/gis';

export interface ExtractedStudentDocData {
  fullName: string;
  nricOrPassport: string;
  dob: string;
  gender: 'MALE' | 'FEMALE' | '';
  nationality: string;
  race: string;
  religion: string;
  homeAddress: string;
  spmCredits: number;
  academicQual: string;
  guardianName: string;
  guardianNric: string;
  guardianRelationship: string;
  guardianAddress: string;
}

export type FolderDocCategory = 'applicationForm' | DocumentChecklistKey | 'other';

export const FOLDER_DOC_CATEGORY_OPTIONS: Array<{
  value: FolderDocCategory;
  label: string;
  checklistKey: DocumentChecklistKey | null;
}> = [
  {
    value: 'applicationForm',
    label: 'Application Form / Offer Letter (GIS/SR08/APP24)',
    checklistKey: null,
  },
  ...SECTION_I_CHECKLIST_ITEMS.map((item) => ({
    value: item.key as FolderDocCategory,
    label: item.label,
    checklistKey: item.key,
  })),
  {
    value: 'other',
    label: 'Other Supporting Document',
    checklistKey: null,
  },
];

const VALID_FOLDER_CATEGORIES = new Set<FolderDocCategory>(
  FOLDER_DOC_CATEGORY_OPTIONS.map((opt) => opt.value)
);

export interface ClassifiedFolderFile {
  fileIndex: number;
  category: FolderDocCategory;
  suggestedLabel: string;
}

export interface ExtractedStudentFolderData {
  detectedTrack: 'DIPLOMA' | 'SKM' | null;
  studentId: string;
  fullName: string;
  nricOrPassport: string;
  dob: string;
  gender: 'MALE' | 'FEMALE' | '';
  nationality: string;
  race: string;
  religion: string;
  phone: string;
  email: string;
  homeAddress: string;
  programmeHint: string;
  intakeSession: string;
  dateStart: string;
  spmCredits: number;
  academicQual: string;
  okuStatus: 'YES' | 'NO';
  okuDetails: string;
  fundingMode: 'PTPTN' | 'PTPK' | 'CASH_FULL' | 'CASH_INSTALLMENT' | null;
  guardianName: string;
  guardianNric: string;
  guardianRelationship: string;
  guardianPhone: string;
  guardianAddress: string;
  hostelNeeded: boolean | null;
  missingFieldsSummary: string;
  classifiedFiles: ClassifiedFolderFile[];
}

export interface ExtractDocPayload {
  mimeType: string;
  base64: string;
  fileName: string;
  sourceIndex?: number;
  sourceFileName?: string;
}

export function resolveSupportedDocMime(file: File): string {
  return detectDocumentMime(file);
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      const base64 = commaIdx >= 0 ? result.slice(commaIdx + 1) : result;
      if (!base64) {
        reject(new Error(`Could not read "${file.name}".`));
        return;
      }
      resolve(base64);
    };
    reader.onerror = () => reject(new Error(`Failed to read "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

export async function fileToExtractPayload(file: File): Promise<ExtractDocPayload> {
  const { file: readyFile } = await compressDocumentFile(file);
  const mimeType = detectDocumentMime(readyFile);

  if (mimeType === 'application/pdf' && readyFile.size > OVERSIZED_PDF_AI_THRESHOLD_BYTES) {
    const pageImages = await renderPdfPagesToCompressedImages(readyFile, 2);
    if (pageImages.length > 0) {
      return {
        mimeType: pageImages[0].mimeType,
        base64: pageImages[0].base64,
        fileName: pageImages[0].fileName,
      };
    }
    if (readyFile.size > 10 * 1024 * 1024) {
      throw new Error(`PDF "${readyFile.name}" exceeds the 10MB AI extraction limit and could not be rasterized.`);
    }
  }

  const base64 = await readFileAsBase64(readyFile);
  return { mimeType, base64, fileName: readyFile.name };
}

export async function fileToFolderExtractPayloads(
  file: File,
  sourceIndex: number,
  maxPdfPages = 6
): Promise<ExtractDocPayload[]> {
  const { file: readyFile } = await compressDocumentFile(file);
  const mimeType = detectDocumentMime(readyFile);

  if (mimeType === 'application/pdf' && readyFile.size > OVERSIZED_PDF_AI_THRESHOLD_BYTES) {
    const renderedPages = await renderPdfPagesToCompressedImages(readyFile, maxPdfPages);
    if (renderedPages.length > 0) {
      return renderedPages.map((p) => ({
        mimeType: p.mimeType,
        base64: p.base64,
        fileName: p.fileName,
        sourceIndex,
        sourceFileName: readyFile.name,
      }));
    }
    if (readyFile.size > 10 * 1024 * 1024) {
      throw new Error(
        `PDF "${readyFile.name}" is over 10MB and could not be rendered into page images for AI analysis.`
      );
    }
  }

  const base64 = await readFileAsBase64(readyFile);
  return [
    {
      mimeType,
      base64,
      fileName: readyFile.name,
      sourceIndex,
      sourceFileName: readyFile.name,
    },
  ];
}

export async function extractStudentDetailsFromDocs(params: {
  files?: ExtractDocPayload[];
  fileUrls?: string[];
}): Promise<ExtractedStudentDocData> {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) {
    throw new Error('Please sign in with a verified staff account before scanning documents.');
  }

  const response = await fetch('/api/extract-student-doc', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      files: params.files || [],
      fileUrls: params.fileUrls || [],
    }),
  });

  const payload = (await response.json()) as {
    extracted?: ExtractedStudentDocData;
    error?: string;
  };

  if (!response.ok || !payload.extracted) {
    throw new Error(payload.error || 'Document extraction failed.');
  }

  const raw = payload.extracted;
  const normalizedGender =
    raw.gender === 'MALE' || raw.gender === 'FEMALE' ? raw.gender : '';

  return {
    fullName: String(raw.fullName || '').trim().toUpperCase(),
    nricOrPassport: String(raw.nricOrPassport || '').trim(),
    dob: String(raw.dob || '').trim(),
    gender: normalizedGender,
    nationality: String(raw.nationality || '').trim(),
    race: String(raw.race || '').trim(),
    religion: String(raw.religion || '').trim(),
    homeAddress: String(raw.homeAddress || '').trim(),
    spmCredits: Number.isFinite(Number(raw.spmCredits)) ? Math.max(0, Math.floor(Number(raw.spmCredits))) : 0,
    academicQual: String(raw.academicQual || '').trim(),
    guardianName: String(raw.guardianName || '').trim().toUpperCase(),
    guardianNric: String(raw.guardianNric || '').trim(),
    guardianRelationship: String(raw.guardianRelationship || '').trim(),
    guardianAddress: String(raw.guardianAddress || '').trim(),
  };
}

export async function extractStudentFolderFromDocs(
  files: ExtractDocPayload[],
  sourceCount?: number
): Promise<ExtractedStudentFolderData> {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) {
    throw new Error('Please sign in with a verified staff account before scanning student folders.');
  }
  const uniqueSources = new Map<number, string>();
  files.forEach((f, idx) => {
    const sIdx = typeof f.sourceIndex === 'number' ? f.sourceIndex : idx;
    if (!uniqueSources.has(sIdx)) {
      uniqueSources.set(sIdx, f.sourceFileName || f.fileName);
    }
  });
  const totalSourceFiles = sourceCount ?? uniqueSources.size;
  if (totalSourceFiles < 1 || totalSourceFiles > 15) {
    throw new Error('Please attach between 1 and 15 files for folder analysis.');
  }

  const response = await fetch('/api/extract-student-folder', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ files }),
  });

  const payload = (await response.json()) as {
    extracted?: ExtractedStudentFolderData;
    error?: string;
  };

  if (!response.ok || !payload.extracted) {
    throw new Error(payload.error || 'Student folder extraction failed.');
  }

  const raw = payload.extracted;
  const detectedTrack =
    raw.detectedTrack === 'DIPLOMA' || raw.detectedTrack === 'SKM' ? raw.detectedTrack : null;
  const normalizedGender =
    raw.gender === 'MALE' || raw.gender === 'FEMALE' ? raw.gender : '';
  const fundingMode =
    raw.fundingMode === 'PTPTN' ||
    raw.fundingMode === 'PTPK' ||
    raw.fundingMode === 'CASH_FULL' ||
    raw.fundingMode === 'CASH_INSTALLMENT'
      ? raw.fundingMode
      : null;

  const sortedIndices = Array.from(uniqueSources.keys()).sort((a, b) => a - b);
  const classifiedFiles: ClassifiedFolderFile[] = sortedIndices.map((idx) => {
    const match = Array.isArray(raw.classifiedFiles)
      ? raw.classifiedFiles.find((c) => Number(c.fileIndex) === idx)
      : undefined;
    const category =
      match && VALID_FOLDER_CATEGORIES.has(match.category) ? match.category : 'other';
    const fallbackName = uniqueSources.get(idx) || `document_${idx + 1}`;
    return {
      fileIndex: idx,
      category,
      suggestedLabel: String(match?.suggestedLabel || fallbackName).trim() || fallbackName,
    };
  });

  return {
    detectedTrack,
    studentId: String(raw.studentId || '').trim(),
    fullName: String(raw.fullName || '').trim().toUpperCase(),
    nricOrPassport: String(raw.nricOrPassport || '').trim(),
    dob: String(raw.dob || '').trim(),
    gender: normalizedGender,
    nationality: String(raw.nationality || '').trim(),
    race: String(raw.race || '').trim(),
    religion: String(raw.religion || '').trim(),
    phone: String(raw.phone || '').trim(),
    email: String(raw.email || '').trim(),
    homeAddress: String(raw.homeAddress || '').trim(),
    programmeHint: String(raw.programmeHint || '').trim(),
    intakeSession: String(raw.intakeSession || '').trim(),
    dateStart: String(raw.dateStart || '').trim(),
    spmCredits: Number.isFinite(Number(raw.spmCredits))
      ? Math.max(0, Math.floor(Number(raw.spmCredits)))
      : 0,
    academicQual: String(raw.academicQual || '').trim(),
    okuStatus: raw.okuStatus === 'YES' ? 'YES' : 'NO',
    okuDetails: String(raw.okuDetails || '').trim(),
    fundingMode,
    guardianName: String(raw.guardianName || '').trim().toUpperCase(),
    guardianNric: String(raw.guardianNric || '').trim(),
    guardianRelationship: String(raw.guardianRelationship || '').trim(),
    guardianPhone: String(raw.guardianPhone || '').trim(),
    guardianAddress: String(raw.guardianAddress || '').trim(),
    hostelNeeded: typeof raw.hostelNeeded === 'boolean' ? raw.hostelNeeded : null,
    missingFieldsSummary: String(raw.missingFieldsSummary || '').trim(),
    classifiedFiles,
  };
}
