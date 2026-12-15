import 'dotenv/config';
import express, { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const GEMINI_DOC_MODELS = ['gemini-3.5-flash-lite', 'gemini-3-flash-preview'] as const;
const GEMINI_RETRY_DELAYS_MS = [1500, 3000, 6000] as const;
const GEMINI_HIGH_DEMAND_ERROR =
  'Gemini AI is currently experiencing high server demand. Please wait 5–10 seconds and try scanning again.';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableGeminiError(err: unknown): boolean {
  const parts: string[] = [];
  if (err instanceof Error) {
    parts.push(err.message);
  }
  if (err && typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    if (rec.status !== undefined) parts.push(String(rec.status));
    if (rec.code !== undefined) parts.push(String(rec.code));
    try {
      parts.push(JSON.stringify(err));
    } catch {
      // ignore non-serializable error objects
    }
  } else if (err !== undefined) {
    parts.push(String(err));
  }
  const combined = parts.join(' ').toLowerCase();
  return (
    combined.includes('503') ||
    combined.includes('unavailable') ||
    combined.includes('high demand') ||
    combined.includes('overloaded') ||
    combined.includes('429') ||
    combined.includes('resource_exhausted')
  );
}

async function generateContentWithRetry(
  ai: GoogleGenAI,
  params: { contents: unknown; config: Record<string, unknown> }
) {
  let lastError: unknown;
  type GenerateParams = Parameters<GoogleGenAI['models']['generateContent']>[0];
  const typedParams = params as Omit<GenerateParams, 'model'>;

  for (let mIdx = 0; mIdx < GEMINI_DOC_MODELS.length; mIdx++) {
    const model = GEMINI_DOC_MODELS[mIdx];
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await ai.models.generateContent({
          model,
          ...typedParams,
        });
      } catch (err) {
        lastError = err;
        if (!isRetryableGeminiError(err)) {
          throw err;
        }
        const delayMs = GEMINI_RETRY_DELAYS_MS[attempt] ?? 6000;
        console.warn(
          `Gemini transient overload on ${model} (attempt ${attempt + 1}/3); retrying in ${delayMs}ms...`
        );
        if (attempt < 2 || mIdx < GEMINI_DOC_MODELS.length - 1) {
          await sleep(delayMs);
        }
      }
    }
    if (mIdx < GEMINI_DOC_MODELS.length - 1) {
      console.warn(`Failing over from ${model} to ${GEMINI_DOC_MODELS[mIdx + 1]} after retries.`);
    }
  }

  if (isRetryableGeminiError(lastError)) {
    throw new Error(GEMINI_HIGH_DEMAND_ERROR);
  }
  throw lastError instanceof Error ? lastError : new Error('Gemini content generation failed.');
}

interface FirebaseConfigFile {
  apiKey?: string;
  projectId?: string;
}

function loadFirebaseApiKey(): string | null {
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return null;
    const raw = fs.readFileSync(configPath, 'utf-8');
    const parsed = JSON.parse(raw) as FirebaseConfigFile;
    return typeof parsed.apiKey === 'string' && parsed.apiKey.length > 0 ? parsed.apiKey : null;
  } catch {
    return null;
  }
}

async function verifyFirebaseBearer(authHeader: string | undefined): Promise<{ uid: string; email: string } | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken || idToken.length > 8192) {
    return null;
  }

  const apiKey = loadFirebaseApiKey();
  if (!apiKey) {
    return null;
  }

  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    }
  );

  if (!response.ok) {
    return null;
  }

  const data = (await response.json()) as {
    users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
  };
  const user = data.users?.[0];
  if (!user?.localId || !user?.email || !user.emailVerified) {
    return null;
  }
  return { uid: user.localId, email: user.email };
}

function getCalendarSchema() {
  return {
    type: Type.OBJECT,
    properties: {
      academicYear: { type: Type.STRING, description: 'Academic year label, e.g. 2026/2027' },
      issuedDate: { type: Type.STRING, description: 'Date issued shown on document, e.g. 20 April 2026' },
      versionTag: { type: Type.STRING, description: 'Short version tag, e.g. CAL-2026-2027' },
      semesters: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            name: { type: Type.STRING, description: 'Semester block title e.g. Short Semester - April 2026' },
            intakeCode: { type: Type.STRING, description: 'Short intake code e.g. APR2026, AUG2026, DEC2026' },
            registrationDay: { type: Type.STRING },
            lecturePart1: { type: Type.STRING },
            midSemesterBreak: { type: Type.STRING },
            lecturePart2: { type: Type.STRING },
            studyWeek: { type: Type.STRING },
            examination: { type: Type.STRING },
            semesterBreak: { type: Type.STRING },
            holidays: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  date: { type: Type.STRING },
                  name: { type: Type.STRING },
                  isTentative: { type: Type.BOOLEAN },
                },
                required: ['date', 'name', 'isTentative'],
              },
            },
          },
          required: ['name', 'intakeCode', 'registrationDay', 'lecturePart1', 'studyWeek', 'examination', 'semesterBreak', 'holidays'],
        },
      },
    },
    required: ['academicYear', 'issuedDate', 'versionTag', 'semesters'],
  };
}

function getDiplomaFeeSchema() {
  return {
    type: Type.OBJECT,
    properties: {
      versionCode: { type: Type.STRING, description: 'Schedule reference code e.g. GIS/SY/V-OCT25' },
      effectiveLabel: { type: Type.STRING },
      registrationFee: { type: Type.NUMBER },
      incentiveName: { type: Type.STRING },
      incentiveAmount: { type: Type.NUMBER },
      incentiveNotes: { type: Type.STRING },
      programmes: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            code: { type: Type.STRING, description: 'Programme ID code e.g. D1' },
            shortCode: { type: Type.STRING, description: 'Acronym e.g. DTM' },
            name: { type: Type.STRING },
            mqaCode: { type: Type.STRING },
            originalTuition: { type: Type.NUMBER },
            promoTuition: { type: Type.NUMBER },
            semesters: { type: Type.INTEGER },
            uniformFee: { type: Type.NUMBER },
            minSpmCredits: { type: Type.INTEGER },
          },
          required: ['code', 'shortCode', 'name', 'mqaCode', 'originalTuition', 'promoTuition', 'semesters', 'uniformFee', 'minSpmCredits'],
        },
      },
    },
    required: ['versionCode', 'effectiveLabel', 'registrationFee', 'incentiveName', 'incentiveAmount', 'incentiveNotes', 'programmes'],
  };
}

function getSkmFeeSchema() {
  return {
    type: Type.OBJECT,
    properties: {
      versionCode: { type: Type.STRING, description: 'Schedule reference code e.g. GIS/SY/V5- Ogos 2026' },
      effectiveLabel: { type: Type.STRING },
      registrationFee: { type: Type.NUMBER },
      incentiveName: { type: Type.STRING },
      incentiveAmount: { type: Type.NUMBER },
      incentiveNotes: { type: Type.STRING },
      programmes: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            code: { type: Type.STRING, description: 'Programme ID code e.g. S1' },
            name: { type: Type.STRING },
            nossCode: { type: Type.STRING },
            tahap: { type: Type.STRING },
            tuitionFee: { type: Type.NUMBER },
            classroomMonths: { type: Type.INTEGER, description: 'X months in classroom/workshop' },
            liMonths: { type: Type.INTEGER, description: 'Y months in industrial training (LI)' },
            uniformFee: { type: Type.NUMBER },
            minAge: { type: Type.INTEGER },
            requireNonOku: { type: Type.BOOLEAN },
          },
          required: ['code', 'name', 'nossCode', 'tahap', 'tuitionFee', 'classroomMonths', 'liMonths', 'uniformFee', 'minAge', 'requireNonOku'],
        },
      },
    },
    required: ['versionCode', 'effectiveLabel', 'registrationFee', 'incentiveName', 'incentiveAmount', 'incentiveNotes', 'programmes'],
  };
}

function getStudentDocSchema() {
  return {
    type: Type.OBJECT,
    properties: {
      fullName: { type: Type.STRING, description: 'Student full name in uppercase as shown on student MyKad/Passport/SPM slip, or empty string if absent.' },
      nricOrPassport: { type: Type.STRING, description: 'Student NRIC (formatted XXXXXX-XX-XXXX) or Passport number, or empty string.' },
      dob: { type: Type.STRING, description: 'Student date of birth in YYYY-MM-DD format, or empty string.' },
      gender: { type: Type.STRING, description: 'MALE or FEMALE, or empty string if undetermined.' },
      nationality: { type: Type.STRING, description: 'e.g. Malaysian, or empty string if not shown.' },
      race: { type: Type.STRING, description: 'e.g. Melayu, Cina, India, Bumiputera, or empty string if not shown.' },
      religion: { type: Type.STRING, description: 'e.g. Islam, Buddha, Hindu, Kristian, or empty string if not shown.' },
      homeAddress: { type: Type.STRING, description: 'Student residential address from student MyKad/utility bill, or empty string.' },
      spmCredits: { type: Type.INTEGER, description: 'Count of SPM subjects with grade C or better (A+, A, A-, B+, B, C+, C) if an SPM slip is provided, else 0.' },
      academicQual: { type: Type.STRING, description: 'Highest academic qualification seen (e.g. SPM, PT3 / SPMV, UPSR / PMR), or empty string.' },
      guardianName: { type: Type.STRING, description: 'Parent/Guardian full name in uppercase from parent IC or document, or empty string.' },
      guardianNric: { type: Type.STRING, description: 'Parent/Guardian NRIC formatted XXXXXX-XX-XXXX, or empty string.' },
      guardianRelationship: { type: Type.STRING, description: 'e.g. Father, Mother, Parent, Guardian, or empty string.' },
      guardianAddress: { type: Type.STRING, description: 'Parent/Guardian residential address from parent IC, or empty string.' },
    },
    required: [
      'fullName',
      'nricOrPassport',
      'dob',
      'gender',
      'nationality',
      'race',
      'religion',
      'homeAddress',
      'spmCredits',
      'academicQual',
      'guardianName',
      'guardianNric',
      'guardianRelationship',
      'guardianAddress',
    ],
  };
}

const FOLDER_DOC_CATEGORIES = new Set([
  'applicationForm',
  'passportPhotos3',
  'studentIc3',
  'parentIc2',
  'guarantorIc2',
  'birthCert2',
  'academicCert2',
  'schoolLeavingCert2',
  'kokurikulumCert1',
  'parentGuarantorPayslip1',
  'utilityBillSkm1',
  'sspnStatementDip1',
  'cimbStatementPtpk1',
  'cimbStatementPtptn1',
  'other',
]);

function getStudentFolderSchema() {
  return {
    type: Type.OBJECT,
    properties: {
      detectedTrack: {
        type: Type.STRING,
        description: 'DIPLOMA or SKM if clearly stated on application form/offer letter/programme title, else empty string.',
      },
      studentId: {
        type: Type.STRING,
        description: 'Existing GIS Student ID if printed on application form, offer letter, or receipt, else empty string.',
      },
      fullName: {
        type: Type.STRING,
        description: 'Student full name in uppercase from application form / MyKad / SPM slip, or empty string.',
      },
      nricOrPassport: {
        type: Type.STRING,
        description: 'Student NRIC formatted XXXXXX-XX-XXXX or Passport number, or empty string.',
      },
      dob: {
        type: Type.STRING,
        description: 'Student date of birth in YYYY-MM-DD format, or empty string.',
      },
      gender: {
        type: Type.STRING,
        description: 'MALE or FEMALE, or empty string if undetermined.',
      },
      nationality: { type: Type.STRING, description: 'e.g. Malaysian, or empty string.' },
      race: { type: Type.STRING, description: 'e.g. Melayu, Cina, India, Bumiputera, or empty string.' },
      religion: { type: Type.STRING, description: 'e.g. Islam, Buddha, Hindu, Kristian, or empty string.' },
      phone: { type: Type.STRING, description: 'Student mobile phone number if visible, else empty string.' },
      email: { type: Type.STRING, description: 'Student email address if visible, else empty string.' },
      homeAddress: { type: Type.STRING, description: 'Student residential address, or empty string.' },
      programmeHint: {
        type: Type.STRING,
        description: 'Course/programme name or code stated on application form/offer letter (e.g. Automotif, Culinary, D4, S1), or empty string.',
      },
      intakeSession: {
        type: Type.STRING,
        description: 'Intake session or batch (e.g. APRIL 2026, Batch 1, 2025), or empty string.',
      },
      dateStart: {
        type: Type.STRING,
        description: 'Registration/enrollment/start date in YYYY-MM-DD format if stated, else empty string.',
      },
      spmCredits: {
        type: Type.INTEGER,
        description: 'Count of SPM subjects achieving grade A+, A, A-, B+, B, C+, or C on SPM slip/form, else 0.',
      },
      academicQual: {
        type: Type.STRING,
        description: 'Highest academic qualification (e.g. SPM, PT3 / SPMV, UPSR / PMR), or empty string.',
      },
      okuStatus: {
        type: Type.STRING,
        description: 'YES if OKU condition is disclosed or OKU card is present, otherwise NO.',
      },
      okuDetails: {
        type: Type.STRING,
        description: 'OKU condition details if YES, else empty string.',
      },
      fundingMode: {
        type: Type.STRING,
        description: 'PTPTN, PTPK, CASH_FULL, or CASH_INSTALLMENT if clearly stated, else empty string.',
      },
      guardianName: { type: Type.STRING, description: 'Parent/Guardian full name in uppercase, or empty string.' },
      guardianNric: { type: Type.STRING, description: 'Parent/Guardian NRIC formatted XXXXXX-XX-XXXX, or empty string.' },
      guardianRelationship: { type: Type.STRING, description: 'e.g. Father, Mother, Parent, Guardian, or empty string.' },
      guardianPhone: { type: Type.STRING, description: 'Parent/Guardian phone number if visible, else empty string.' },
      guardianAddress: { type: Type.STRING, description: 'Parent/Guardian address if visible, else empty string.' },
      hostelNeeded: {
        type: Type.STRING,
        description: 'YES if hostel accommodation is ticked/requested, NO if own accommodation is indicated, or empty string if unknown.',
      },
      missingFieldsSummary: {
        type: Type.STRING,
        description: 'Short plain-text note listing any key missing details or documents observed (e.g. "Missing Guardian Phone, SPM slip"), or empty string if complete.',
      },
      classifiedFiles: {
        type: Type.ARRAY,
        description: 'One classification entry for every uploaded file index 0..N-1.',
        items: {
          type: Type.OBJECT,
          properties: {
            fileIndex: { type: Type.INTEGER, description: '0-based index matching File [index].' },
            category: {
              type: Type.STRING,
              description:
                'Exact key: applicationForm, passportPhotos3, studentIc3, parentIc2, guarantorIc2, birthCert2, academicCert2, schoolLeavingCert2, kokurikulumCert1, parentGuarantorPayslip1, utilityBillSkm1, sspnStatementDip1, cimbStatementPtpk1, cimbStatementPtptn1, or other.',
            },
            suggestedLabel: {
              type: Type.STRING,
              description: 'Human-readable concise document label, e.g. Student MyKad (Front & Back).',
            },
          },
          required: ['fileIndex', 'category', 'suggestedLabel'],
        },
      },
    },
    required: [
      'detectedTrack',
      'studentId',
      'fullName',
      'nricOrPassport',
      'dob',
      'gender',
      'nationality',
      'race',
      'religion',
      'phone',
      'email',
      'homeAddress',
      'programmeHint',
      'intakeSession',
      'dateStart',
      'spmCredits',
      'academicQual',
      'okuStatus',
      'okuDetails',
      'fundingMode',
      'guardianName',
      'guardianNric',
      'guardianRelationship',
      'guardianPhone',
      'guardianAddress',
      'hostelNeeded',
      'missingFieldsSummary',
      'classifiedFiles',
    ],
  };
}

const ALLOWED_DOC_MIMES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

function normalizeDocMime(raw: string): string {
  const clean = raw.split(';')[0].trim().toLowerCase();
  return clean === 'image/jpg' ? 'image/jpeg' : clean;
}

async function fetchAllowedFirebaseStorageDoc(rawUrl: string): Promise<{ mimeType: string; data: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid attachment URL.');
  }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'firebasestorage.googleapis.com') {
    throw new Error('Only HTTPS Firebase Storage download URLs are permitted.');
  }
  const resp = await fetch(parsed.toString(), { redirect: 'error' });
  if (!resp.ok) {
    throw new Error(`Failed to fetch stored document (${resp.status}).`);
  }
  const headerMime = normalizeDocMime(resp.headers.get('content-type') || '');
  let mimeType = headerMime;
  if (!ALLOWED_DOC_MIMES.has(mimeType)) {
    const lowerPath = parsed.pathname.toLowerCase();
    if (lowerPath.endsWith('.pdf')) mimeType = 'application/pdf';
    else if (lowerPath.endsWith('.png')) mimeType = 'image/png';
    else if (lowerPath.endsWith('.webp')) mimeType = 'image/webp';
    else if (lowerPath.endsWith('.jpg') || lowerPath.endsWith('.jpeg')) mimeType = 'image/jpeg';
  }
  if (!ALLOWED_DOC_MIMES.has(mimeType)) {
    throw new Error(`Unsupported stored document type: ${headerMime || 'unknown'}`);
  }
  const buf = Buffer.from(await resp.arrayBuffer());
  if (buf.byteLength === 0 || buf.byteLength > 10 * 1024 * 1024) {
    throw new Error('Stored document is empty or exceeds 10MB limit.');
  }
  return { mimeType, data: buf.toString('base64') };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '60mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, service: 'gis-academic-server' });
  });

  app.post('/api/extract-rules', async (req: Request, res: Response) => {
    try {
      const verifiedUser = await verifyFirebaseBearer(req.headers.authorization);
      if (!verifiedUser) {
        res.status(401).json({ error: 'Authentication required. Please sign in with a verified GIS staff account.' });
        return;
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        res.status(500).json({ error: 'GEMINI_API_KEY is not configured in server environment.' });
        return;
      }

      const { ruleType, pdfBase64, fileName } = req.body as {
        ruleType?: string;
        pdfBase64?: string;
        fileName?: string;
      };

      if (!ruleType || !['ACADEMIC_CALENDAR', 'DIPLOMA_FEE', 'SKM_FEE'].includes(ruleType)) {
        res.status(400).json({ error: 'Invalid ruleType. Must be ACADEMIC_CALENDAR, DIPLOMA_FEE, or SKM_FEE.' });
        return;
      }

      if (!pdfBase64 || typeof pdfBase64 !== 'string') {
        res.status(400).json({ error: 'Missing PDF base64 payload.' });
        return;
      }

      const cleanBase64 = pdfBase64.replace(/^data:application\/pdf;base64,/, '').trim();
      if (cleanBase64.length === 0 || cleanBase64.length > 20 * 1024 * 1024) {
        res.status(400).json({ error: 'PDF file is empty or exceeds the 15MB decoded limit.' });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      let prompt = '';
      let responseSchema: Record<string, unknown>;

      if (ruleType === 'ACADEMIC_CALENDAR') {
        prompt = `Extract the Global Institute of Studies (GIS) Academic Calendar from this PDF (${fileName || 'calendar.pdf'}). Capture the academicYear, issuedDate, versionTag, and every semester block (Short Semester, Long Semester) with exact date ranges for Registration Day, Lecture Part 1, Mid Semester Break, Lecture Part 2, Study Week, Examination, Semester Break, and public holidays (flagging any holiday marked with * as isTentative: true).`;
        responseSchema = getCalendarSchema();
      } else if (ruleType === 'DIPLOMA_FEE') {
        prompt = `Extract the Global Institute of Studies (GIS) Diploma Fee Schedule from this PDF (${fileName || 'diploma_fees.pdf'}). Capture versionCode, effectiveLabel, registrationFee, active incentive/scholarship name, amount, and notes, plus every Diploma programme with code (D1..), shortCode (DTM, DCA, etc.), full name, MQA code, originalTuition, promoTuition, semesters count, uniformFee, and minSpmCredits.`;
        responseSchema = getDiplomaFeeSchema();
      } else {
        prompt = `Extract the Global Institute of Studies (GIS) SKM Fee & Duration Schedule from this PDF (${fileName || 'skm_fees.pdf'}). Capture versionCode, effectiveLabel, registrationFee, incentive details, and every SKM programme with code (S1..), name, NOSS code (if listed, or infer standard empty string), tahap level, tuitionFee, classroomMonths (X in X+Y), liMonths (Y in X+Y), uniformFee, minAge (16 for childcare/elderly care, 15 otherwise), and requireNonOku (true for childcare/elderly care).`;
        responseSchema = getSkmFeeSchema();
      }

      const result = await generateContentWithRetry(ai, {
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: 'application/pdf',
                data: cleanBase64,
              },
            },
            { text: prompt },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema,
        },
      });

      const rawText = (result.text ?? '').trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini returned an empty response for this PDF.' });
        return;
      }

      const extracted = JSON.parse(rawText);
      res.json({ extracted, extractedBy: verifiedUser.email });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error extracting rules from PDF';
      console.error('Error in /api/extract-rules:', message);
      res.status(message === GEMINI_HIGH_DEMAND_ERROR ? 503 : 500).json({ error: message });
    }
  });

  app.post('/api/extract-student-doc', async (req: Request, res: Response) => {
    try {
      const verifiedUser = await verifyFirebaseBearer(req.headers.authorization);
      if (!verifiedUser) {
        res.status(401).json({ error: 'Authentication required. Please sign in with a verified GIS staff account.' });
        return;
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        res.status(500).json({ error: 'GEMINI_API_KEY is not configured in server environment.' });
        return;
      }

      const { files, fileUrls } = req.body as {
        files?: Array<{ mimeType?: string; base64?: string; fileName?: string }>;
        fileUrls?: string[];
      };

      const rawFiles = Array.isArray(files) ? files : [];
      const rawUrls = Array.isArray(fileUrls) ? fileUrls : [];
      const totalDocs = rawFiles.length + rawUrls.length;

      if (totalDocs < 1 || totalDocs > 4) {
        res.status(400).json({ error: 'Please supply between 1 and 4 documents (PDF/JPG/PNG/WEBP).' });
        return;
      }

      const inlineParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];

      for (const f of rawFiles) {
        const mimeType = normalizeDocMime(String(f.mimeType || ''));
        if (!ALLOWED_DOC_MIMES.has(mimeType)) {
          res.status(400).json({ error: `Unsupported file MIME type "${f.mimeType || 'unknown'}". Allowed: PDF, JPG, PNG, WEBP.` });
          return;
        }
        if (!f.base64 || typeof f.base64 !== 'string') {
          res.status(400).json({ error: 'Missing base64 file data.' });
          return;
        }
        const cleanBase64 = f.base64.replace(/^data:[^;]+;base64,/, '').trim();
        if (!cleanBase64 || cleanBase64.length > 15 * 1024 * 1024) {
          res.status(400).json({ error: `File "${f.fileName || 'document'}" is empty or exceeds the 10MB decoded limit.` });
          return;
        }
        inlineParts.push({ inlineData: { mimeType, data: cleanBase64 } });
      }

      for (const u of rawUrls) {
        if (typeof u !== 'string' || !u.trim()) {
          res.status(400).json({ error: 'Invalid attachment URL supplied.' });
          return;
        }
        const fetchedDoc = await fetchAllowedFirebaseStorageDoc(u.trim());
        inlineParts.push({ inlineData: fetchedDoc });
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const prompt = [
        'You are extracting student intake details for Global Institute of Studies (GIS), Malaysia from 1-4 scanned documents (such as Student MyKad front/back, Parent/Guardian MyKad, Birth Certificate, or SPM result slip).',
        'Instructions:',
        '- If multiple Malaysian MyKad ICs are present, the younger applicant (or person named on the SPM/academic slip) is the Student, and the older person is the Parent/Guardian.',
        '- Format Malaysian NRIC as XXXXXX-XX-XXXX if 12 digits are visible. Format DOB as YYYY-MM-DD.',
        '- Return uppercase fullName and guardianName. Infer gender ("MALE" or "FEMALE") from the IC last digit (odd=MALE, even=FEMALE) or explicit text if visible.',
        '- On Malaysian MyKad, "WARGANEGARA" means nationality = "Malaysian"; religion "ISLAM" appears on Muslim MyKads (if visible, set religion accordingly).',
        '- If an SPM slip is provided, count spmCredits as the number of subjects achieving A+, A, A-, B+, B, C+, or C, and set academicQual to "SPM". Otherwise set spmCredits to 0.',
        '- Never guess or fabricate fields that are not visible or clearly inferable from the provided documents: return "" for unknown strings and 0 for spmCredits.',
      ].join('\n');

      const result = await generateContentWithRetry(ai, {
        contents: {
          parts: [...inlineParts, { text: prompt }],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: getStudentDocSchema(),
        },
      });

      const rawText = (result.text ?? '').trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini returned an empty response for the uploaded documents.' });
        return;
      }

      const extracted = JSON.parse(rawText);
      res.json({ extracted, extractedBy: verifiedUser.email });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error extracting student document details';
      console.error('Error in /api/extract-student-doc:', message);
      res.status(message === GEMINI_HIGH_DEMAND_ERROR ? 503 : 500).json({ error: message });
    }
  });

  app.post('/api/extract-student-folder', async (req: Request, res: Response) => {
    try {
      const verifiedUser = await verifyFirebaseBearer(req.headers.authorization);
      if (!verifiedUser) {
        res.status(401).json({ error: 'Authentication required. Please sign in with a verified GIS staff account.' });
        return;
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        res.status(500).json({ error: 'GEMINI_API_KEY is not configured in server environment.' });
        return;
      }

      const { files } = req.body as {
        files?: Array<{
          mimeType?: string;
          base64?: string;
          fileName?: string;
          sourceIndex?: number;
          sourceFileName?: string;
        }>;
      };

      const rawFiles = Array.isArray(files) ? files : [];
      if (rawFiles.length < 1 || rawFiles.length > 50) {
        res.status(400).json({ error: 'Please upload between 1 and 15 scanned documents for the student folder.' });
        return;
      }

      const folderParts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
      const sourceFilesMap = new Map<number, string>();
      let totalDecodedBytes = 0;

      for (let i = 0; i < rawFiles.length; i++) {
        const f = rawFiles[i];
        const sourceIdx =
          typeof f.sourceIndex === 'number' && Number.isInteger(f.sourceIndex) && f.sourceIndex >= 0
            ? f.sourceIndex
            : i;
        const safeName = String(f.fileName || `document_${i + 1}`).trim().slice(0, 140);
        const safeSourceName = String(f.sourceFileName || safeName).trim().slice(0, 140);
        const mimeType = normalizeDocMime(String(f.mimeType || ''));
        if (!ALLOWED_DOC_MIMES.has(mimeType)) {
          res.status(400).json({
            error: `Unsupported file MIME type for "${safeName}". Allowed: PDF, JPG, PNG, WEBP.`,
          });
          return;
        }
        if (!f.base64 || typeof f.base64 !== 'string') {
          res.status(400).json({ error: `Missing base64 data for "${safeName}".` });
          return;
        }
        const cleanBase64 = f.base64.replace(/^data:[^;]+;base64,/, '').trim();
        const decodedBytes = Math.floor((cleanBase64.length * 3) / 4);
        if (!cleanBase64 || decodedBytes > 10 * 1024 * 1024) {
          res.status(400).json({
            error: `File "${safeName}" is empty or exceeds the 10MB extraction part limit.`,
          });
          return;
        }
        totalDecodedBytes += decodedBytes;
        if (totalDecodedBytes > 22 * 1024 * 1024) {
          res.status(400).json({
            error: 'Total folder AI payload exceeds 22MB. Please split oversized PDFs or analyze fewer files at once.',
          });
          return;
        }

        if (!sourceFilesMap.has(sourceIdx)) {
          sourceFilesMap.set(sourceIdx, safeSourceName);
        }
        if (sourceFilesMap.size > 15) {
          res.status(400).json({ error: 'Maximum of 15 source documents per student folder allowed.' });
          return;
        }

        folderParts.push({
          text:
            safeName !== safeSourceName
              ? `File [${sourceIdx}] (${safeSourceName} — ${safeName}):`
              : `File [${sourceIdx}]: ${safeSourceName}`,
        });
        folderParts.push({ inlineData: { mimeType, data: cleanBase64 } });
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const uniqueIndices = Array.from(sourceFilesMap.keys()).sort((a, b) => a - b);

      const prompt = [
        'You are digitizing a complete physical student folder for Global Institute of Studies (GIS), Malaysia from 1-15 scanned files (e.g. Borang Permohonan GIS/SR08/APP24, Offer Letter, Student MyKad, Parent/Guardian MyKad, Guarantor MyKad, Birth Certificate, SPM/PT3 slip, School Leaving Certificate, Co-curricular Cert, Payslip, Utility Bill, SSPN-i statement, or CIMB bank statement).',
        'Multi-page PDFs may be provided as multiple page images sharing the same File [index].',
        `Extract BOTH the unified student profile AND a per-file classification in classifiedFiles for each unique File index (${uniqueIndices.join(', ')}):`,
        '1. Track & Programme:',
        '   - Set detectedTrack to "DIPLOMA" (MQA Diploma programmes, PTPTN, SPM >=3 credits) or "SKM" (JPK Sijil Kemahiran Malaysia, PTPK, Tahap 2/3, NOSS), or "" if unclear.',
        '   - Capture programmeHint (any course/programme name or code written on the form or offer letter), intakeSession, dateStart (YYYY-MM-DD), and existing studentId if printed.',
        '2. Student & Guardian Identity:',
        '   - Younger applicant or named student on Borang Permohonan / SPM slip = Student; older adult or listed parent/waris = Parent/Guardian.',
        '   - Format NRIC as XXXXXX-XX-XXXX when 12 digits are visible. Format DOB and dateStart as YYYY-MM-DD.',
        '   - Uppercase fullName and guardianName. Infer gender ("MALE" or "FEMALE") from IC last digit or text.',
        '   - Extract phone, email, homeAddress, nationality, race, religion, guardianPhone, guardianRelationship, guardianAddress.',
        '   - Count spmCredits (grades A+, A, A-, B+, B, C+, C) if SPM slip is visible; set academicQual (e.g. "SPM", "PT3 / SPMV", "UPSR / PMR").',
        '   - Set okuStatus to "YES" only if an OKU condition or OKU card is shown, else "NO". Set fundingMode to "PTPTN", "PTPK", "CASH_FULL", "CASH_INSTALLMENT", or "". Set hostelNeeded to "YES", "NO", or "".',
        '   - Summarize any obvious missing info or illegible scans in missingFieldsSummary.',
        '   - Never fabricate unseen values: return "" for unknown strings and 0 for unknown spmCredits.',
        '3. File Classification (classifiedFiles):',
        '   - Return one entry per unique File [index] with matching fileIndex.',
        '   - Choose category strictly from: applicationForm, passportPhotos3, studentIc3, parentIc2, guarantorIc2, birthCert2, academicCert2, schoolLeavingCert2, kokurikulumCert1, parentGuarantorPayslip1, utilityBillSkm1, sspnStatementDip1, cimbStatementPtpk1, cimbStatementPtptn1, or other.',
        '   - Map GIS/SR08/APP24 or Borang Permohonan / Offer Letter to applicationForm; CIMB statement on SKM/PTPK to cimbStatementPtpk1; CIMB/Bank Islam on Diploma/PTPTN to cimbStatementPtptn1; SSPN statement to sspnStatementDip1; TNB/water utility bill to utilityBillSkm1; salary slip/pengesahan pendapatan to parentGuarantorPayslip1.',
      ].join('\n');

      const result = await generateContentWithRetry(ai, {
        contents: {
          parts: [...folderParts, { text: prompt }],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: getStudentFolderSchema(),
        },
      });

      const rawText = (result.text ?? '').trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini returned an empty response for this student folder.' });
        return;
      }

      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      const rawTrack = String(parsed.detectedTrack || '').trim().toUpperCase();
      const detectedTrack = rawTrack === 'DIPLOMA' || rawTrack === 'SKM' ? rawTrack : null;

      const rawFunding = String(parsed.fundingMode || '').trim().toUpperCase();
      const fundingMode =
        rawFunding === 'PTPTN' ||
        rawFunding === 'PTPK' ||
        rawFunding === 'CASH_FULL' ||
        rawFunding === 'CASH_INSTALLMENT'
          ? rawFunding
          : null;

      const rawHostel = String(parsed.hostelNeeded || '').trim().toUpperCase();
      const hostelNeeded = rawHostel === 'YES' ? true : rawHostel === 'NO' ? false : null;

      const rawClassified = Array.isArray(parsed.classifiedFiles) ? parsed.classifiedFiles : [];
      const classifiedByIndex = new Map<number, { category: string; suggestedLabel: string }>();
      for (const item of rawClassified) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        const idx = Number(rec.fileIndex);
        if (!Number.isInteger(idx) || !sourceFilesMap.has(idx)) continue;
        const rawCat = String(rec.category || '').trim();
        const category = FOLDER_DOC_CATEGORIES.has(rawCat) ? rawCat : 'other';
        const suggestedLabel = String(rec.suggestedLabel || '').trim() || (sourceFilesMap.get(idx) || '');
        classifiedByIndex.set(idx, { category, suggestedLabel });
      }

      const classifiedFiles = uniqueIndices.map((idx) => {
        const name = sourceFilesMap.get(idx) || `document_${idx + 1}`;
        const hit = classifiedByIndex.get(idx);
        return {
          fileIndex: idx,
          category: hit ? hit.category : 'other',
          suggestedLabel: hit ? hit.suggestedLabel : name,
        };
      });

      const extracted = {
        detectedTrack,
        studentId: String(parsed.studentId || '').trim(),
        fullName: String(parsed.fullName || '').trim().toUpperCase(),
        nricOrPassport: String(parsed.nricOrPassport || '').trim(),
        dob: String(parsed.dob || '').trim(),
        gender: parsed.gender === 'MALE' || parsed.gender === 'FEMALE' ? parsed.gender : '',
        nationality: String(parsed.nationality || '').trim(),
        race: String(parsed.race || '').trim(),
        religion: String(parsed.religion || '').trim(),
        phone: String(parsed.phone || '').trim(),
        email: String(parsed.email || '').trim(),
        homeAddress: String(parsed.homeAddress || '').trim(),
        programmeHint: String(parsed.programmeHint || '').trim(),
        intakeSession: String(parsed.intakeSession || '').trim(),
        dateStart: String(parsed.dateStart || '').trim(),
        spmCredits: Number.isFinite(Number(parsed.spmCredits))
          ? Math.max(0, Math.floor(Number(parsed.spmCredits)))
          : 0,
        academicQual: String(parsed.academicQual || '').trim(),
        okuStatus: String(parsed.okuStatus || '').trim().toUpperCase() === 'YES' ? 'YES' : 'NO',
        okuDetails: String(parsed.okuDetails || '').trim(),
        fundingMode,
        guardianName: String(parsed.guardianName || '').trim().toUpperCase(),
        guardianNric: String(parsed.guardianNric || '').trim(),
        guardianRelationship: String(parsed.guardianRelationship || '').trim(),
        guardianPhone: String(parsed.guardianPhone || '').trim(),
        guardianAddress: String(parsed.guardianAddress || '').trim(),
        hostelNeeded,
        missingFieldsSummary: String(parsed.missingFieldsSummary || '').trim(),
        classifiedFiles,
      };

      res.json({ extracted, extractedBy: verifiedUser.email });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error extracting student folder';
      console.error('Error in /api/extract-student-folder:', message);
      res.status(message === GEMINI_HIGH_DEMAND_ERROR ? 503 : 500).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GIS Academic Registry Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start GIS server:', err);
  process.exit(1);
});
