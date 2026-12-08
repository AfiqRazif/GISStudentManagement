import { PDFDocument, PageSizes, StandardFonts, rgb } from 'pdf-lib';
import { SECTION_I_CHECKLIST_ITEMS } from '../data/seedDefaults';
import { DocumentChecklist, StudentDocumentAttachment } from '../types/gis';
import { resolveStudentAttachmentUrl } from './firestoreService';

export interface BuildStudentDossierParams {
  studentName: string;
  studentId: string;
  nricOrPassport: string;
  track: 'DIPLOMA' | 'SKM';
  programmeLabel: string;
  intakeLabel: string;
  checklist: DocumentChecklist;
  includeCoverChecklist?: boolean;
}

function toPdfSafeText(input: string): string {
  return (input || '')
    .replace(/[\u2014\u2013]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022|\u00B7/g, '|')
    .replace(/\u2192/g, '->')
    .replace(/[^\x20-\xFF]/g, ' ')
    .trim();
}

function truncateToFit(text: string, maxChars: number): string {
  const clean = toPdfSafeText(text);
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(1, maxChars - 3))}...`;
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function inferMimeFromAttachment(att: StudentDocumentAttachment, fallback = ''): string {
  const raw = (fallback || att.mimeType || '').toLowerCase().split(';')[0].trim();
  if (raw === 'image/jpg') return 'image/jpeg';
  if (raw === 'image/jpeg' || raw === 'image/png' || raw === 'image/webp' || raw === 'application/pdf') {
    return raw;
  }
  const lowerName = (att.fileName || '').toLowerCase();
  if (lowerName.endsWith('.pdf')) return 'application/pdf';
  if (lowerName.endsWith('.png')) return 'image/png';
  if (lowerName.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

async function resolveAttachmentBytes(
  att: StudentDocumentAttachment
): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const resolvedUrl = await resolveStudentAttachmentUrl(att.url);

  if (resolvedUrl.startsWith('data:')) {
    const match = /^data:([^;]+);base64,(.+)$/i.exec(resolvedUrl);
    if (!match) {
      throw new Error(`Invalid encoded data for "${att.fileName}".`);
    }
    return {
      mimeType: inferMimeFromAttachment(att, match[1]),
      bytes: base64ToUint8Array(match[2]),
    };
  }

  const res = await fetch(resolvedUrl);
  if (!res.ok) {
    throw new Error(`Failed to fetch archived file "${att.fileName}" (${res.status}).`);
  }
  const headerMime = res.headers.get('content-type') || '';
  const buffer = await res.arrayBuffer();
  return {
    mimeType: inferMimeFromAttachment(att, headerMime),
    bytes: new Uint8Array(buffer),
  };
}

async function convertWebpBytesToPng(bytes: Uint8Array): Promise<Uint8Array> {
  const blob = new Blob([bytes.slice().buffer], { type: 'image/webp' });
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode WEBP scan for PDF conversion.'));
      el.src = objectUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, img.naturalWidth);
    canvas.height = Math.max(1, img.naturalHeight);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0);
    const pngBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((out) => (out ? resolve(out) : reject(new Error('Failed to encode PNG.'))), 'image/png');
    });
    return new Uint8Array(await pngBlob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function appendAttachmentPages(
  pdfDoc: PDFDocument,
  att: StudentDocumentAttachment,
  captionContext: {
    studentId: string;
    studentName: string;
    attachmentIndex: number;
    totalAttachments: number;
  },
  fonts: {
    regular: Awaited<ReturnType<PDFDocument['embedFont']>>;
    bold: Awaited<ReturnType<PDFDocument['embedFont']>>;
  }
): Promise<void> {
  const { bytes, mimeType } = await resolveAttachmentBytes(att);

  if (mimeType === 'application/pdf') {
    const srcPdf = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const indices = srcPdf.getPageIndices();
    if (indices.length > 0) {
      const copiedPages = await pdfDoc.copyPages(srcPdf, indices);
      for (const copied of copiedPages) {
        pdfDoc.addPage(copied);
      }
    }
    return;
  }

  let embeddedImage;
  if (mimeType === 'image/png') {
    embeddedImage = await pdfDoc.embedPng(bytes);
  } else if (mimeType === 'image/webp') {
    const pngBytes = await convertWebpBytesToPng(bytes);
    embeddedImage = await pdfDoc.embedPng(pngBytes);
  } else {
    embeddedImage = await pdfDoc.embedJpg(bytes);
  }

  const page = pdfDoc.addPage(PageSizes.A4);
  const { width: pageW, height: pageH } = page.getSize();
  const marginX = 34;
  const topReserved = 46;
  const bottomReserved = 34;

  // Header caption bar
  const headerLeft = truncateToFit(
    `${captionContext.studentId} | ${captionContext.studentName}`,
    54
  );
  const headerRight = truncateToFit(att.label || 'Archived Scan', 44);

  page.drawText(headerLeft, {
    x: marginX,
    y: pageH - 26,
    size: 8.5,
    font: fonts.bold,
    color: rgb(0.15, 0.19, 0.27),
  });

  const rightWidth = fonts.regular.widthOfTextAtSize(headerRight, 8.5);
  page.drawText(headerRight, {
    x: Math.max(marginX, pageW - marginX - rightWidth),
    y: pageH - 26,
    size: 8.5,
    font: fonts.regular,
    color: rgb(0.32, 0.37, 0.45),
  });

  page.drawLine({
    start: { x: marginX, y: pageH - 33 },
    end: { x: pageW - marginX, y: pageH - 33 },
    thickness: 0.6,
    color: rgb(0.82, 0.85, 0.89),
  });

  // Centered image within printable A4 bounds
  const availW = pageW - marginX * 2;
  const availH = pageH - topReserved - bottomReserved;
  const scale = Math.min(availW / embeddedImage.width, availH / embeddedImage.height);
  const drawW = embeddedImage.width * scale;
  const drawH = embeddedImage.height * scale;
  const drawX = marginX + (availW - drawW) / 2;
  const drawY = bottomReserved + (availH - drawH) / 2;

  page.drawImage(embeddedImage, {
    x: drawX,
    y: drawY,
    width: drawW,
    height: drawH,
  });

  // Subtle image border
  page.drawRectangle({
    x: drawX,
    y: drawY,
    width: drawW,
    height: drawH,
    borderWidth: 0.4,
    borderColor: rgb(0.85, 0.87, 0.9),
  });

  // Footer caption
  page.drawLine({
    start: { x: marginX, y: 24 },
    end: { x: pageW - marginX, y: 24 },
    thickness: 0.5,
    color: rgb(0.85, 0.87, 0.9),
  });

  const footerText = truncateToFit(
    `${att.fileName}  |  Attachment ${captionContext.attachmentIndex} of ${captionContext.totalAttachments}`,
    96
  );
  page.drawText(footerText, {
    x: marginX,
    y: 12,
    size: 7.5,
    font: fonts.regular,
    color: rgb(0.4, 0.45, 0.52),
  });
}

export async function buildStudentDossierPdf(
  params: BuildStudentDossierParams
): Promise<Uint8Array> {
  const {
    studentName,
    studentId,
    nricOrPassport,
    track,
    programmeLabel,
    intakeLabel,
    checklist,
    includeCoverChecklist = true,
  } = params;

  const pdfDoc = await PDFDocument.create();
  const regular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  pdfDoc.setTitle(toPdfSafeText(`${studentId} - ${studentName} Student Dossier`));
  pdfDoc.setSubject('GIS Student File Audit & Section I Document Dossier (GIS/SR08/APP24)');

  if (includeCoverChecklist) {
    const cover = pdfDoc.addPage(PageSizes.A4);
    const { width: pageW, height: pageH } = cover.getSize();
    const marginX = 40;
    const contentW = pageW - marginX * 2;

    // Header band
    cover.drawRectangle({
      x: marginX,
      y: pageH - 96,
      width: contentW,
      height: 56,
      color: rgb(0.08, 0.11, 0.17),
    });

    cover.drawText('GENIUS SKILLS & VOCATIONAL INSTITUTION (GIS)', {
      x: marginX + 14,
      y: pageH - 60,
      size: 11,
      font: bold,
      color: rgb(1, 1, 1),
    });
    cover.drawText('STUDENT FILE AUDIT & SECTION I CHECKLIST (GIS/SR08/APP24)', {
      x: marginX + 14,
      y: pageH - 78,
      size: 9,
      font: regular,
      color: rgb(0.84, 0.88, 0.94),
    });

    const generatedLabel = `Generated: ${new Date().toISOString().slice(0, 10)}`;
    const genW = regular.widthOfTextAtSize(generatedLabel, 8);
    cover.drawText(generatedLabel, {
      x: pageW - marginX - 12 - genW,
      y: pageH - 60,
      size: 8,
      font: regular,
      color: rgb(0.82, 0.87, 0.93),
    });

    // Student Particulars Box
    const boxTop = pageH - 110;
    const boxHeight = 104;
    cover.drawRectangle({
      x: marginX,
      y: boxTop - boxHeight,
      width: contentW,
      height: boxHeight,
      color: rgb(0.97, 0.98, 0.99),
      borderColor: rgb(0.8, 0.84, 0.89),
      borderWidth: 0.8,
    });

    const checkedCount = SECTION_I_CHECKLIST_ITEMS.filter((i) => Boolean(checklist[i.key])).length;
    const particulars: Array<[string, string, string, string]> = [
      ['STUDENT NAME', truncateToFit(studentName || '-', 36), 'STUDENT ID', truncateToFit(studentId || '-', 24)],
      ['NRIC / PASSPORT', truncateToFit(nricOrPassport || '-', 26), 'TRACK', track],
      ['PROGRAMME', truncateToFit(programmeLabel || '-', 36), 'INTAKE / BATCH', truncateToFit(intakeLabel || '-', 24)],
      [
        'CHECKLIST STATUS',
        `${checkedCount} / ${SECTION_I_CHECKLIST_ITEMS.length} Verified`,
        'ARCHIVED FILES',
        `${checklist.attachments.length} attachment(s)`,
      ],
    ];

    let rowY = boxTop - 20;
    for (const [l1, v1, l2, v2] of particulars) {
      cover.drawText(`${l1}:`, {
        x: marginX + 12,
        y: rowY,
        size: 7.5,
        font: bold,
        color: rgb(0.38, 0.44, 0.52),
      });
      cover.drawText(v1, {
        x: marginX + 102,
        y: rowY,
        size: 8.5,
        font: bold,
        color: rgb(0.08, 0.11, 0.17),
      });

      const col2X = marginX + 318;
      cover.drawText(`${l2}:`, {
        x: col2X,
        y: rowY,
        size: 7.5,
        font: bold,
        color: rgb(0.38, 0.44, 0.52),
      });
      cover.drawText(v2, {
        x: col2X + 82,
        y: rowY,
        size: 8.5,
        font: bold,
        color: rgb(0.08, 0.11, 0.17),
      });
      rowY -= 22;
    }

    // Section I Checklist Header
    let cursorY = boxTop - boxHeight - 24;
    cover.drawText('SECTION I DIGITAL DOCUMENT CHECKLIST (1 SCAN PER ITEM)', {
      x: marginX,
      y: cursorY,
      size: 10,
      font: bold,
      color: rgb(0.08, 0.11, 0.17),
    });
    cursorY -= 14;

    // Table header
    cover.drawRectangle({
      x: marginX,
      y: cursorY - 18,
      width: contentW,
      height: 18,
      color: rgb(0.92, 0.94, 0.97),
      borderColor: rgb(0.78, 0.82, 0.88),
      borderWidth: 0.6,
    });
    cover.drawText('STATUS', { x: marginX + 8, y: cursorY - 12, size: 7.5, font: bold, color: rgb(0.2, 0.25, 0.33) });
    cover.drawText('DOCUMENT REQUIREMENT (EN / BM)', { x: marginX + 82, y: cursorY - 12, size: 7.5, font: bold, color: rgb(0.2, 0.25, 0.33) });
    cover.drawText('SCOPE', { x: marginX + contentW - 56, y: cursorY - 12, size: 7.5, font: bold, color: rgb(0.2, 0.25, 0.33) });
    cursorY -= 18;

    const itemRowH = 27;
    for (let idx = 0; idx < SECTION_I_CHECKLIST_ITEMS.length; idx++) {
      const item = SECTION_I_CHECKLIST_ITEMS[idx];
      const isChecked = Boolean(checklist[item.key]);
      const bg = idx % 2 === 0 ? rgb(1, 1, 1) : rgb(0.985, 0.99, 0.995);

      cover.drawRectangle({
        x: marginX,
        y: cursorY - itemRowH,
        width: contentW,
        height: itemRowH,
        color: bg,
        borderColor: rgb(0.86, 0.88, 0.92),
        borderWidth: 0.5,
      });

      cover.drawText(isChecked ? '[VERIFIED]' : '[PENDING]', {
        x: marginX + 8,
        y: cursorY - 16,
        size: 8,
        font: bold,
        color: isChecked ? rgb(0.05, 0.45, 0.26) : rgb(0.55, 0.58, 0.64),
      });

      cover.drawText(truncateToFit(item.label, 68), {
        x: marginX + 82,
        y: cursorY - 11,
        size: 8.5,
        font: bold,
        color: rgb(0.1, 0.14, 0.2),
      });
      cover.drawText(truncateToFit(item.bmLabel, 76), {
        x: marginX + 82,
        y: cursorY - 21,
        size: 7.2,
        font: regular,
        color: rgb(0.42, 0.47, 0.54),
      });

      cover.drawText(`[${item.trackNote}]`, {
        x: marginX + contentW - 56,
        y: cursorY - 16,
        size: 7.5,
        font: regular,
        color: rgb(0.35, 0.4, 0.48),
      });

      cursorY -= itemRowH;
    }

    // Attachments summary footer on cover page
    cursorY -= 16;
    if (cursorY > 60) {
      cover.drawText(
        `Attached Pages Follow (${checklist.attachments.length} archived item(s) compiled below):`,
        {
          x: marginX,
          y: cursorY,
          size: 8.5,
          font: bold,
          color: rgb(0.15, 0.2, 0.28),
        }
      );
      cursorY -= 13;
      const maxSummaryLines = Math.max(0, Math.floor((cursorY - 34) / 11));
      const shown = checklist.attachments.slice(0, maxSummaryLines);
      for (let i = 0; i < shown.length; i++) {
        const a = shown[i];
        cover.drawText(
          truncateToFit(`${i + 1}. ${a.label} - ${a.fileName}`, 95),
          {
            x: marginX + 6,
            y: cursorY,
            size: 7.5,
            font: regular,
            color: rgb(0.3, 0.36, 0.44),
          }
        );
        cursorY -= 11;
      }
      if (checklist.attachments.length > shown.length) {
        cover.drawText(
          `... and ${checklist.attachments.length - shown.length} additional attachment(s) included on subsequent pages.`,
          {
            x: marginX + 6,
            y: cursorY,
            size: 7.5,
            font: regular,
            color: rgb(0.4, 0.45, 0.52),
          }
        );
      }
    }

    cover.drawText('Confidential - Internal GIS Academic & Compliance Records', {
      x: marginX,
      y: 18,
      size: 7.5,
      font: regular,
      color: rgb(0.48, 0.52, 0.58),
    });
  }

  for (let i = 0; i < checklist.attachments.length; i++) {
    const att = checklist.attachments[i];
    await appendAttachmentPages(
      pdfDoc,
      att,
      {
        studentId,
        studentName,
        attachmentIndex: i + 1,
        totalAttachments: checklist.attachments.length,
      },
      { regular, bold }
    );
  }

  return await pdfDoc.save();
}

export function triggerPdfBytesDownload(bytes: Uint8Array, fileName: string): void {
  const safeName = fileName.replace(/[^a-zA-Z0-9._()\s-]/g, '_').trim() || 'document.pdf';
  const finalName = safeName.toLowerCase().endsWith('.pdf') ? safeName : `${safeName}.pdf`;
  const blob = new Blob([bytes.slice().buffer], { type: 'application/pdf' });
  const objectUrl = URL.createObjectURL(blob);

  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = finalName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);

  setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 5000);
}

export async function exportSingleAttachmentAsPdf(
  att: StudentDocumentAttachment,
  studentMeta: { studentId: string; studentName: string }
): Promise<void> {
  const pdfDoc = await PDFDocument.create();
  const regular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  pdfDoc.setTitle(toPdfSafeText(`${studentMeta.studentId} - ${att.fileName}`));

  await appendAttachmentPages(
    pdfDoc,
    att,
    {
      studentId: studentMeta.studentId,
      studentName: studentMeta.studentName,
      attachmentIndex: 1,
      totalAttachments: 1,
    },
    { regular, bold }
  );

  const pdfBytes = await pdfDoc.save();
  const baseFileName = att.fileName.replace(/\.[^.]+$/, '') || 'attachment';
  const sidPrefix = (studentMeta.studentId || 'GIS').replace(/[^a-zA-Z0-9_-]/g, '_');
  triggerPdfBytesDownload(pdfBytes, `${sidPrefix}_${baseFileName}.pdf`);
}
