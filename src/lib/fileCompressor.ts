export interface CompressedFileResult {
  file: File;
  originalSize: number;
  compressedSize: number;
  wasCompressed: boolean;
}

export interface RenderedPdfPageImage {
  mimeType: 'image/jpeg';
  base64: string;
  fileName: string;
}

export const MAX_RAW_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB raw limit
export const MAX_PDF_ARCHIVE_BYTES = 50 * 1024 * 1024; // 50 MB PDF archive limit
export const OVERSIZED_PDF_AI_THRESHOLD_BYTES = 3 * 1024 * 1024; // 3 MB

const MAX_IMAGE_DIM = 1800;
const TARGET_IMAGE_BYTES = 1.2 * 1024 * 1024; // 1.2 MB

const SUPPORTED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export function detectDocumentMime(file: File): string {
  const raw = (file.type || '').toLowerCase().trim();
  const normalized = raw === 'image/jpg' ? 'image/jpeg' : raw;
  if (normalized === 'application/pdf' || SUPPORTED_IMAGE_MIMES.has(normalized)) {
    return normalized;
  }
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  throw new Error(`Unsupported file "${file.name}". Please upload PDF, JPG, PNG, or WEBP.`);
}

function replaceWithJpgExtension(fileName: string): string {
  const cleaned = fileName.trim() || 'document';
  if (/\.[^.]+$/.test(cleaned)) {
    return cleaned.replace(/\.[^.]+$/, '.jpg');
  }
  return `${cleaned}.jpg`;
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      if (img.naturalWidth === 0 || img.naturalHeight === 0) {
        reject(new Error(`Image "${file.name}" appears corrupted or empty.`));
        return;
      }
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(`Failed to decode image "${file.name}". The file may be corrupted.`));
    };
    img.src = objectUrl;
  });
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Failed to encode compressed JPEG image.'));
          return;
        }
        resolve(blob);
      },
      'image/jpeg',
      quality
    );
  });
}

async function verifyPdfSignature(file: File): Promise<void> {
  if (file.size < 5) {
    throw new Error(`PDF "${file.name}" is empty or corrupted.`);
  }
  const headerSlice = file.slice(0, 1024);
  const bytes = new Uint8Array(await headerSlice.arrayBuffer());
  const headerText = new TextDecoder('ascii', { fatal: false }).decode(bytes);
  if (!headerText.includes('%PDF-')) {
    throw new Error(`File "${file.name}" is not a valid PDF document.`);
  }
}

export async function compressDocumentFile(file: File): Promise<CompressedFileResult> {
  if (!file || file.size === 0) {
    throw new Error(`File "${file?.name || 'document'}" is empty or corrupted.`);
  }
  if (file.size > MAX_RAW_UPLOAD_BYTES) {
    throw new Error(`File "${file.name}" exceeds the 50MB maximum upload limit.`);
  }

  const mimeType = detectDocumentMime(file);

  if (mimeType === 'application/pdf') {
    if (file.size > MAX_PDF_ARCHIVE_BYTES) {
      throw new Error(`PDF "${file.name}" exceeds the 50MB maximum upload limit.`);
    }
    await verifyPdfSignature(file);
    return {
      file,
      originalSize: file.size,
      compressedSize: file.size,
      wasCompressed: false,
    };
  }

  // Image compression & downscaling
  const img = await loadImageElement(file);
  const srcWidth = img.naturalWidth;
  const srcHeight = img.naturalHeight;
  const maxDim = Math.max(srcWidth, srcHeight);
  const scale = maxDim > MAX_IMAGE_DIM ? MAX_IMAGE_DIM / maxDim : 1;
  const targetWidth = Math.max(1, Math.round(srcWidth * scale));
  const targetHeight = Math.max(1, Math.round(srcHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context is unavailable in this browser.');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetWidth, targetHeight);
  ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

  let blob = await canvasToJpegBlob(canvas, 0.8);
  if (blob.size > TARGET_IMAGE_BYTES) {
    const lowerQualityBlob = await canvasToJpegBlob(canvas, 0.65);
    if (lowerQualityBlob.size < blob.size) {
      blob = lowerQualityBlob;
    }
  }

  const jpgName = replaceWithJpgExtension(file.name);
  const compressedFile = new File([blob], jpgName, {
    type: 'image/jpeg',
    lastModified: file.lastModified || Date.now(),
  });

  // If the original was already a small JPEG under 1800px and the re-encoded version is larger, keep original
  const mustConvertFormatOrResize = mimeType !== 'image/jpeg' || scale < 1;
  if (!mustConvertFormatOrResize && compressedFile.size >= file.size) {
    return {
      file,
      originalSize: file.size,
      compressedSize: file.size,
      wasCompressed: false,
    };
  }

  return {
    file: compressedFile,
    originalSize: file.size,
    compressedSize: compressedFile.size,
    wasCompressed: compressedFile.size < file.size || mustConvertFormatOrResize,
  };
}

export async function compressImageToFirestoreMaxBytes(
  file: File,
  maxBytes = 600 * 1024
): Promise<File> {
  if (file.size <= maxBytes) {
    return file;
  }

  const img = await loadImageElement(file);
  const srcWidth = img.naturalWidth;
  const srcHeight = img.naturalHeight;
  const maxDim = Math.max(srcWidth, srcHeight) || 1;

  const dimensionSteps = [1400, 1200, 1000, 800];
  const qualitySteps = [0.75, 0.62, 0.5, 0.38];
  let bestBlob: Blob | null = null;

  for (const targetMaxDim of dimensionSteps) {
    const scale = maxDim > targetMaxDim ? targetMaxDim / maxDim : 1;
    const targetWidth = Math.max(1, Math.round(srcWidth * scale));
    const targetHeight = Math.max(1, Math.round(srcHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context is unavailable in this browser.');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    for (const quality of qualitySteps) {
      const blob = await canvasToJpegBlob(canvas, quality);
      if (!bestBlob || blob.size < bestBlob.size) {
        bestBlob = blob;
      }
      if (blob.size <= maxBytes) {
        const jpgName = replaceWithJpgExtension(file.name);
        return new File([blob], jpgName, {
          type: 'image/jpeg',
          lastModified: file.lastModified || Date.now(),
        });
      }
    }
  }

  if (bestBlob && bestBlob.size <= 680 * 1024) {
    const jpgName = replaceWithJpgExtension(file.name);
    return new File([bestBlob], jpgName, {
      type: 'image/jpeg',
      lastModified: file.lastModified || Date.now(),
    });
  }

  throw new Error(
    `Image "${file.name}" could not be compressed small enough for Firestore archival. Please crop or lower its resolution and try again.`
  );
}

let workerConfigured = false;

const MAX_SPLIT_PAGE_PDF_BYTES = 650 * 1024; // 650 KB (~867 KB base64, safely under 950 KB limit)

function buildPdfDocumentOptions(data: ArrayBuffer | Uint8Array, version: string) {
  const safeVersion = version || '6.5.438';
  return {
    data,
    standardFontDataUrl: `https://unpkg.com/pdfjs-dist@${safeVersion}/standard_fonts/`,
    cMapUrl: `https://unpkg.com/pdfjs-dist@${safeVersion}/cmaps/`,
    cMapPacked: true,
    useSystemFonts: true,
  };
}

export async function renderPdfPagesToCompressedImages(
  file: File,
  maxPages = 6
): Promise<RenderedPdfPageImage[]> {
  try {
    const pdfjsLib = await import('pdfjs-dist');
    if (!workerConfigured) {
      const workerModule = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;
      workerConfigured = true;
    }

    const data = await file.arrayBuffer();
    const loadingTask = pdfjsLib.getDocument(buildPdfDocumentOptions(data, pdfjsLib.version));
    const pdf = await loadingTask.promise;

    const totalPages = Math.min(pdf.numPages, Math.max(1, maxPages));
    const baseName = file.name.replace(/\.pdf$/i, '') || 'document';
    const pages: RenderedPdfPageImage[] = [];

    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const baseViewport = page.getViewport({ scale: 1 });
      const longestSide = Math.max(baseViewport.width, baseViewport.height) || 1;
      const renderScale = Math.min(2.0, Math.max(1.0, 1600 / longestSide));
      const viewport = page.getViewport({ scale: renderScale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));

      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvasContext: ctx, viewport, canvas }).promise;

      let blob = await canvasToJpegBlob(canvas, 0.8);
      if (blob.size > 900 * 1024) {
        const smallerBlob = await canvasToJpegBlob(canvas, 0.65);
        if (smallerBlob.size < blob.size) {
          blob = smallerBlob;
        }
      }

      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to encode rendered PDF page.'));
        reader.readAsDataURL(blob);
      });
      const commaIdx = dataUrl.indexOf(',');
      const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
      if (base64) {
        pages.push({
          mimeType: 'image/jpeg',
          base64,
          fileName: `${baseName}_page_${pageNum}.jpg`,
        });
      }
    }

    await loadingTask.destroy();
    return pages;
  } catch (err) {
    console.warn('PDF page rendering fallback triggered:', err);
    return [];
  }
}

export async function convertLargePdfToCompressedPageFiles(
  file: File,
  maxPages = 12
): Promise<File[]> {
  const rawBytes = await file.arrayBuffer();
  const baseName = file.name.replace(/\.pdf$/i, '').trim() || 'document';
  const lastModified = file.lastModified || Date.now();

  let results: Array<File | null> = [];
  let totalPages = 0;
  let indicesNeedingRaster: number[] = [];

  // Prefer lossless single-page PDF splitting via pdf-lib so vector text stays intact.
  try {
    const { PDFDocument } = await import('pdf-lib');
    const srcPdf = await PDFDocument.load(rawBytes.slice(0), { ignoreEncryption: true });
    const srcPageCount = srcPdf.getPageCount();
    if (srcPageCount === 0) {
      throw new Error(`PDF "${file.name}" has no readable pages.`);
    }

    totalPages = Math.min(srcPageCount, Math.max(1, maxPages));
    results = new Array<File | null>(totalPages).fill(null);

    for (let i = 0; i < totalPages; i++) {
      const singleDoc = await PDFDocument.create();
      const [copiedPage] = await singleDoc.copyPages(srcPdf, [i]);
      singleDoc.addPage(copiedPage);
      const pdfBytes = await singleDoc.save();

      if (pdfBytes.byteLength <= MAX_SPLIT_PAGE_PDF_BYTES) {
        const pageFileName = `${baseName} (Page ${i + 1} of ${totalPages}).pdf`;
        results[i] = new File([new Uint8Array(pdfBytes)], pageFileName, {
          type: 'application/pdf',
          lastModified,
        });
      } else {
        indicesNeedingRaster.push(i);
      }
    }
  } catch (splitErr) {
    console.warn('Lossless PDF page split unavailable, falling back to high-DPI rendering:', splitErr);
    results = [];
    totalPages = 0;
    indicesNeedingRaster = [];
  }

  // Render any oversized pages (or all pages if pdf-lib split failed) using pdfjs-dist with full font/cMap support.
  if (results.length === 0 || indicesNeedingRaster.length > 0) {
    const pdfjsLib = await import('pdfjs-dist');
    if (!workerConfigured) {
      const workerModule = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;
      workerConfigured = true;
    }

    const loadingTask = pdfjsLib.getDocument(
      buildPdfDocumentOptions(rawBytes.slice(0), pdfjsLib.version)
    );
    try {
      const pdf = await loadingTask.promise;
      if (results.length === 0) {
        totalPages = Math.min(pdf.numPages, Math.max(1, maxPages));
        if (totalPages === 0) {
          throw new Error(`PDF "${file.name}" has no readable pages.`);
        }
        results = new Array<File | null>(totalPages).fill(null);
        indicesNeedingRaster = Array.from({ length: totalPages }, (_, idx) => idx);
      }

      const maxPageBytes = 500 * 1024;
      const targetMaxDimSteps = [1600, 1400];
      const qualitySteps = [0.78, 0.65, 0.52];

      for (const idx of indicesNeedingRaster) {
        const pageNum = idx + 1;
        if (pageNum > pdf.numPages) continue;
        const page = await pdf.getPage(pageNum);
        const baseViewport = page.getViewport({ scale: 1 });
        const longestSide = Math.max(baseViewport.width, baseViewport.height) || 1;

        let bestBlob: Blob | null = null;
        for (const maxDim of targetMaxDimSteps) {
          const renderScale = Math.min(2.0, Math.max(1.0, maxDim / longestSide));
          const viewport = page.getViewport({ scale: renderScale });

          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(viewport.width));
          canvas.height = Math.max(1, Math.round(viewport.height));

          const ctx = canvas.getContext('2d');
          if (!ctx) {
            throw new Error('Canvas 2D context is unavailable in this browser.');
          }

          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: ctx, viewport, canvas }).promise;

          for (const quality of qualitySteps) {
            const blob = await canvasToJpegBlob(canvas, quality);
            if (!bestBlob || blob.size < bestBlob.size) {
              bestBlob = blob;
            }
            if (blob.size <= maxPageBytes) {
              bestBlob = blob;
              break;
            }
          }
          if (bestBlob && bestBlob.size <= MAX_SPLIT_PAGE_PDF_BYTES) {
            break;
          }
        }

        if (!bestBlob) {
          throw new Error(`Could not render page ${pageNum} from "${file.name}".`);
        }

        const pageFileName = `${baseName} (Page ${pageNum} of ${totalPages}).jpg`;
        results[idx] = new File([bestBlob], pageFileName, {
          type: 'image/jpeg',
          lastModified,
        });
      }
    } finally {
      await loadingTask.destroy();
    }
  }

  const pageFiles = results.filter((f): f is File => f !== null);
  if (pageFiles.length === 0) {
    throw new Error(`Could not split or render any pages from "${file.name}".`);
  }
  return pageFiles;
}

export function formatBytesReadable(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
