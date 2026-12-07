import 'dotenv/config';
import express, { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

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

      const result = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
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
      res.status(500).json({ error: message });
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
