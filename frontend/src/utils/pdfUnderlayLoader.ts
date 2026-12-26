/**
 * 100% Offline PDF & Image Blueprint Underlay Loader for P&ID Studio.
 *
 * Uses Mozilla pdfjs-dist with a locally bundled ESM worker (zero CDN calls)
 * to render an uploaded Aspen Plus / HYSYS PFD PDF page onto a high-DPI PNG
 * canvas underlay AND extract text lines for automated H&MB stream table import.
 */

import type { FlowsheetUnderlay } from '../types';
import { parseAspenPdfTextToStreams, type StreamTableParseResult } from './aspenStreamTableParser';

export interface PdfUnderlayLoadResult {
  underlay: FlowsheetUnderlay;
  extractedStreams: StreamTableParseResult;
}

export async function loadPdfAsUnderlayAndStreams(
  file: File,
  pageNumber = 1
): Promise<PdfUnderlayLoadResult> {
  if (file.size > 30 * 1024 * 1024) {
    throw new Error('PDF exceeds 30 MB limit for local blueprint underlay rendering.');
  }

  const pdfjs = await import('pdfjs-dist');
  // Local Vite-bundled worker URL — 100% air-gapped, zero external CDN
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs',
    import.meta.url
  ).toString();

  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(arrayBuffer) });
  const pdf = await loadingTask.promise;

  const targetPageNum = Math.max(1, Math.min(pdf.numPages, pageNumber));
  const page = await pdf.getPage(targetPageNum);

  // Render at ~1.75x scale (crisp for tracing while keeping memory/storage lean)
  const baseViewport = page.getViewport({ scale: 1 });
  const targetMaxDim = 1800;
  const renderScale = Math.min(
    2.0,
    Math.max(1.0, targetMaxDim / Math.max(baseViewport.width, baseViewport.height, 1))
  );
  const viewport = page.getViewport({ scale: renderScale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D canvas context for PDF rendering.');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({ canvasContext: ctx, viewport, canvas }).promise;
  const imageDataUrl = canvas.toDataURL('image/png');

  // Extract text lines across up to first 6 pages to detect any Aspen H&MB stream summary table
  const allLines: string[] = [];
  const maxTextPages = Math.min(pdf.numPages, 6);
  for (let p = 1; p <= maxTextPages; p++) {
    try {
      const tp = p === targetPageNum ? page : await pdf.getPage(p);
      const textContent = await tp.getTextContent();
      // Group text items by approximate Y coordinate (within 3pt) into lines
      const lineBuckets = new Map<number, Array<{ x: number; str: string }>>();
      for (const item of textContent.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const tx = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 1, 0, 0];
        const x = Number(tx[4]) || 0;
        const yBucket = Math.round((Number(tx[5]) || 0) / 4) * 4;
        const arr = lineBuckets.get(yBucket) ?? [];
        arr.push({ x, str: item.str.trim() });
        lineBuckets.set(yBucket, arr);
      }
      const sortedYs = Array.from(lineBuckets.keys()).sort((a, b) => b - a);
      for (const y of sortedYs) {
        const lineText = lineBuckets
          .get(y)!
          .sort((a, b) => a.x - b.x)
          .map((t) => t.str)
          .join(' ');
        if (lineText.trim()) allLines.push(lineText.trim());
      }
    } catch {
      // Skip text extraction failure on scanned/image-only pages
    }
  }

  const extractedStreams = parseAspenPdfTextToStreams(allLines);

  // Normalize canvas dimensions into React Flow coordinate space (~1050px wide)
  const displayWidth = 1050;
  const displayHeight = Math.round((canvas.height / Math.max(1, canvas.width)) * displayWidth);

  return {
    underlay: {
      filename: file.name,
      imageDataUrl,
      width: displayWidth,
      height: displayHeight,
      opacity: 0.45,
      scale: 1,
      offsetX: 40,
      offsetY: 40,
      locked: false,
      pageNumber: targetPageNum,
      pageCount: pdf.numPages,
    },
    extractedStreams,
  };
}

export async function loadImageAsUnderlay(file: File): Promise<FlowsheetUnderlay> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    throw new Error('Only PNG, JPEG, or WebP images are supported for blueprint underlay.');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('Image exceeds 15 MB limit for blueprint underlay.');
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  const dims = await new Promise<{ width: number; height: number }>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth || 1050, height: img.naturalHeight || 700 });
    img.onerror = () => reject(new Error('Failed to decode image dimensions.'));
    img.src = dataUrl;
  });

  const displayWidth = 1050;
  const displayHeight = Math.round((dims.height / Math.max(1, dims.width)) * displayWidth);

  return {
    filename: file.name,
    imageDataUrl: dataUrl,
    width: displayWidth,
    height: displayHeight,
    opacity: 0.45,
    scale: 1,
    offsetX: 40,
    offsetY: 40,
    locked: false,
  };
}
