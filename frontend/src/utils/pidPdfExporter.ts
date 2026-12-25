import { getNodesBounds, getViewportForBounds } from '@xyflow/react';
import type { FlowsheetSheet, PDFExportOptions, TagSpec } from '../types';
import {
  computeTileSlices,
  DEFAULT_PDF_EXPORT_OPTIONS,
  PDF_PAGE_PRESET_LIST,
  resolvePageDimensionsMm,
  type PageSizeMm,
  type TileSlice,
} from './pidPdfGeometry';

export {
  computeTileSlices,
  DEFAULT_PDF_EXPORT_OPTIONS,
  PDF_PAGE_PRESET_LIST,
  resolvePageDimensionsMm,
  type PageSizeMm,
  type TileSlice,
};

function computeSheetContentBounds(sheet: FlowsheetSheet): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const nodes = sheet.nodes;
  const bounds =
    nodes.length > 0
      ? getNodesBounds(nodes)
      : { x: 0, y: 0, width: 900, height: 550 };

  const pad = 70;
  return {
    x: bounds.x - pad,
    y: bounds.y - pad,
    width: Math.max(400, bounds.width + pad * 2),
    height: Math.max(300, bounds.height + pad * 2),
  };
}

async function captureFullSheetPng(
  viewportEl: HTMLElement,
  sheet: FlowsheetSheet,
  targetWidthPx: number,
  targetHeightPx: number
): Promise<{ dataUrl: string; width: number; height: number }> {
  const { toPng } = await import('html-to-image');
  const contentBounds = computeSheetContentBounds(sheet);

  // Cap raster dimensions safely within browser canvas limits (<= 4096 px)
  const maxDim = 3600;
  const scaleCap = Math.min(1, maxDim / Math.max(targetWidthPx, targetHeightPx));
  const captureW = Math.max(800, Math.round(targetWidthPx * scaleCap));
  const captureH = Math.max(560, Math.round(targetHeightPx * scaleCap));

  const viewport = getViewportForBounds(contentBounds, captureW, captureH, 0.15, 2.5, 0.06);

  const dataUrl = await toPng(viewportEl, {
    backgroundColor: '#ffffff',
    width: captureW,
    height: captureH,
    pixelRatio: 1,
    style: {
      width: `${captureW}px`,
      height: `${captureH}px`,
      transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
      transformOrigin: '0 0',
    },
  });

  return { dataUrl, width: captureW, height: captureH };
}

/**
 * Render a single poster tile directly from the vector DOM at full per-tile DPI
 * using a shared uniform poster transform so adjacent tiles align at identical scale.
 */
async function capturePosterTilePng(
  viewportEl: HTMLElement,
  posterViewport: { x: number; y: number; zoom: number },
  slice: TileSlice
): Promise<string> {
  const { toPng } = await import('html-to-image');
  return toPng(viewportEl, {
    backgroundColor: '#ffffff',
    width: slice.srcW,
    height: slice.srcH,
    pixelRatio: 1,
    style: {
      width: `${slice.srcW}px`,
      height: `${slice.srcH}px`,
      transform: `translate(${posterViewport.x - slice.srcX}px, ${posterViewport.y - slice.srcY}px) scale(${posterViewport.zoom})`,
      transformOrigin: '0 0',
    },
  });
}

function drawEngineeringFrame(
  pdf: import('jspdf').jsPDF,
  pageW: number,
  pageH: number,
  sheet: FlowsheetSheet,
  opts: PDFExportOptions,
  sheetNum: number,
  totalSheets: number,
  tileNote?: string
): { drawX: number; drawY: number; drawW: number; drawH: number } {
  const outerMargin = Math.max(8, Math.min(14, pageW * 0.028));
  const zoneBand = opts.includeZoneGrid ? 5.5 : 0;
  const innerLeft = outerMargin + zoneBand;
  const innerTop = outerMargin + zoneBand;
  const innerRight = pageW - outerMargin - zoneBand;
  const innerBottom = pageH - outerMargin - zoneBand;
  const innerW = innerRight - innerLeft;
  const innerH = innerBottom - innerTop;

  // Outer trim & inner drawing frame
  pdf.setDrawColor(15, 23, 42);
  pdf.setLineWidth(0.35);
  pdf.rect(outerMargin, outerMargin, pageW - outerMargin * 2, pageH - outerMargin * 2);
  pdf.setLineWidth(0.55);
  pdf.rect(innerLeft, innerTop, innerW, innerH);

  // Zone coordinate grid (1..8 horizontally, A..D vertically)
  if (opts.includeZoneGrid) {
    const nCols = pageW >= 380 ? 8 : 6;
    const nRows = 4;
    const colW = innerW / nCols;
    const rowH = innerH / nRows;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(6.5);
    pdf.setTextColor(71, 85, 105);
    pdf.setDrawColor(148, 163, 184);
    pdf.setLineWidth(0.2);

    for (let c = 0; c < nCols; c++) {
      const cx = innerLeft + c * colW;
      if (c > 0) {
        pdf.line(cx, outerMargin, cx, innerTop);
        pdf.line(cx, innerBottom, cx, pageH - outerMargin);
      }
      const label = String(c + 1);
      pdf.text(label, cx + colW / 2, outerMargin + zoneBand * 0.72, { align: 'center' });
      pdf.text(label, cx + colW / 2, innerBottom + zoneBand * 0.72, { align: 'center' });
    }
    for (let r = 0; r < nRows; r++) {
      const ry = innerTop + r * rowH;
      if (r > 0) {
        pdf.line(outerMargin, ry, innerLeft, ry);
        pdf.line(innerRight, ry, pageW - outerMargin, ry);
      }
      const label = String.fromCharCode(65 + r);
      pdf.text(label, outerMargin + zoneBand * 0.5, ry + rowH / 2 + 1, { align: 'center' });
      pdf.text(label, innerRight + zoneBand * 0.5, ry + rowH / 2 + 1, { align: 'center' });
    }
  }

  let reservedBottom = 3;

  // ISO/ASME Title Block (bottom-right)
  if (opts.includeTitleBlock) {
    const tbW = Math.min(innerW * 0.46, Math.max(115, pageW * 0.34));
    const tbH = Math.min(30, Math.max(24, pageH * 0.1));
    const tbX = innerRight - tbW;
    const tbY = innerBottom - tbH;
    reservedBottom = tbH + 3;

    pdf.setFillColor(248, 250, 252);
    pdf.rect(tbX, tbY, tbW, tbH, 'F');
    pdf.setDrawColor(15, 23, 42);
    pdf.setLineWidth(0.45);
    pdf.rect(tbX, tbY, tbW, tbH);

    // Horizontal & vertical internal dividers
    const row1H = tbH * 0.34;
    const row2H = tbH * 0.36;
    pdf.setLineWidth(0.22);
    pdf.line(tbX, tbY + row1H, tbX + tbW, tbY + row1H);
    pdf.line(tbX, tbY + row1H + row2H, tbX + tbW, tbY + row1H + row2H);

    const col1W = tbW * 0.56;
    const col2W = tbW * 0.24;
    pdf.line(tbX + col1W, tbY + row1H, tbX + col1W, tbY + tbH);
    pdf.line(tbX + col1W + col2W, tbY + row1H, tbX + col1W + col2W, tbY + tbH);

    const tb = sheet.titleBlock;
    // Row 1: Plant Name + Discipline Badge
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.5);
    pdf.setTextColor(15, 23, 42);
    pdf.text(tb.plantName.slice(0, 62), tbX + 2.5, tbY + row1H * 0.62);
    pdf.setFontSize(6.5);
    pdf.setTextColor(29, 78, 216);
    pdf.text(`PROCSENSE · ${sheet.discipline.toUpperCase()}`, tbX + tbW - 2.5, tbY + row1H * 0.62, {
      align: 'right',
    });

    // Row 2: Sheet Title | Drawing No | Revision
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(6.8);
    pdf.setTextColor(15, 23, 42);
    pdf.text(tb.sheetTitle.slice(0, 44), tbX + 2.5, tbY + row1H + row2H * 0.6);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(5.4);
    pdf.setTextColor(100, 116, 139);
    pdf.text('DWG NO.', tbX + col1W + 1.8, tbY + row1H + 3.0);
    pdf.setFont('courier', 'bold');
    pdf.setFontSize(6.8);
    pdf.setTextColor(15, 23, 42);
    pdf.text(tb.drawingNumber.slice(0, 18), tbX + col1W + 1.8, tbY + row1H + row2H - 1.8);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(5.4);
    pdf.setTextColor(100, 116, 139);
    pdf.text('REV / SHEET', tbX + col1W + col2W + 1.8, tbY + row1H + 3.0);
    pdf.setFont('courier', 'bold');
    pdf.setFontSize(6.6);
    pdf.setTextColor(15, 23, 42);
    pdf.text(
      `${tb.revision} · ${sheetNum}/${totalSheets}`,
      tbX + col1W + col2W + 1.8,
      tbY + row1H + row2H - 1.8
    );

    // Row 3: Drawn/Checked/Approved | Date | Scale / Tile
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(5.6);
    pdf.setTextColor(51, 65, 85);
    pdf.text(
      `DRN: ${tb.drawnBy}  CHK: ${tb.checkedBy}  APP: ${tb.approvedBy}`.slice(0, 56),
      tbX + 2.5,
      tbY + tbH - 2.4
    );
    pdf.text(`DATE: ${tb.issueDate}`, tbX + col1W + 1.8, tbY + tbH - 2.4);
    pdf.text(
      tileNote ? tileNote : `SCALE: ${tb.scale}`,
      tbX + col1W + col2W + 1.8,
      tbY + tbH - 2.4
    );
  }

  // Optional Legend Box (bottom-left)
  if (opts.includeLegend) {
    const legW = Math.min(innerW * 0.44, 96);
    const legH = 14;
    const legX = innerLeft + 3;
    const legY = innerBottom - legH - 2;
    pdf.setFillColor(255, 255, 255);
    pdf.setDrawColor(203, 213, 225);
    pdf.setLineWidth(0.25);
    pdf.rect(legX, legY, legW, legH, 'FD');

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(5.8);
    pdf.setTextColor(51, 65, 85);
    pdf.text('LEGEND (ISA-5.1)', legX + 2.2, legY + 4.2);

    const items: Array<{ label: string; color: [number, number, number]; dashed?: boolean }> = [
      { label: 'Process Pipe', color: [3, 105, 161] },
      { label: 'Utility', color: [13, 148, 136], dashed: true },
      { label: 'Inst. Signal', color: [180, 83, 9], dashed: true },
      { label: 'Safety / Alarm', color: [185, 28, 28] },
    ];
    let ix = legX + 2.2;
    const iy = legY + 9.5;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(5.4);
    for (const item of items) {
      pdf.setDrawColor(item.color[0], item.color[1], item.color[2]);
      pdf.setLineWidth(0.6);
      if (item.dashed) {
        pdf.line(ix, iy, ix + 2.2, iy);
        pdf.line(ix + 3.2, iy, ix + 5.4, iy);
      } else {
        pdf.line(ix, iy, ix + 5.4, iy);
      }
      pdf.setTextColor(30, 41, 59);
      pdf.text(item.label, ix + 6.5, iy + 1.0);
      ix += legW / 4;
    }
  }

  return {
    drawX: innerLeft + 3,
    drawY: innerTop + 3,
    drawW: innerW - 6,
    drawH: innerH - reservedBottom - 5,
  };
}

function appendStreamTablePages(
  pdf: import('jspdf').jsPDF,
  pageW: number,
  pageH: number,
  sheets: FlowsheetSheet[]
): void {
  const rows: Array<{
    drawing: string;
    streamNo: string;
    name: string;
    fromTo: string;
    phase: string;
    flow: string;
    temp: string;
    press: string;
    comp: string;
    lineNo: string;
  }> = [];

  for (const sh of sheets) {
    const nodeMap = new Map(sh.nodes.map((n) => [n.id, n.data.tagId]));
    for (const e of sh.edges) {
      const st = e.data?.streamType ?? 'process';
      if (st !== 'process' && st !== 'utility') continue;
      const s = e.data?.stream;
      if (!s || (!s.streamNo && !s.name && !s.lineNumber)) continue;
      rows.push({
        drawing: sh.titleBlock.drawingNumber,
        streamNo: s.streamNo ?? '—',
        name: s.name ?? '—',
        fromTo: `${nodeMap.get(e.source) ?? e.source} -> ${nodeMap.get(e.target) ?? e.target}`,
        phase: s.phase ?? '—',
        flow: s.massFlowKgH !== null && s.massFlowKgH !== undefined ? String(s.massFlowKgH) : '—',
        temp: s.temperatureC !== null && s.temperatureC !== undefined ? String(s.temperatureC) : '—',
        press: s.pressureBar !== null && s.pressureBar !== undefined ? String(s.pressureBar) : '—',
        comp: s.compositionSummary ?? '—',
        lineNo: s.lineNumber ?? '—',
      });
    }
  }
  if (rows.length === 0) return;

  const margin = 12;
  const usableW = pageW - margin * 2;
  const cols = [
    { key: 'drawing', label: 'Drawing', w: usableW * 0.1 },
    { key: 'streamNo', label: 'Stream #', w: usableW * 0.07 },
    { key: 'name', label: 'Description', w: usableW * 0.16 },
    { key: 'fromTo', label: 'From -> To', w: usableW * 0.13 },
    { key: 'phase', label: 'Phase', w: usableW * 0.07 },
    { key: 'flow', label: 'Flow (kg/h)', w: usableW * 0.08 },
    { key: 'temp', label: 'T (°C)', w: usableW * 0.06 },
    { key: 'press', label: 'P (bar)', w: usableW * 0.06 },
    { key: 'comp', label: 'Composition', w: usableW * 0.15 },
    { key: 'lineNo', label: 'Line No.', w: usableW * 0.12 },
  ] as const;

  const drawHeader = () => {
    pdf.addPage([pageW, pageH], pageW >= pageH ? 'landscape' : 'portrait');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(11);
    pdf.setTextColor(15, 23, 42);
    pdf.text('Heat & Material Balance (H&MB) Stream Table & Line List', margin, margin + 5);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.5);
    pdf.setTextColor(100, 116, 139);
    pdf.text(`ProcSense Engineering Package · ${rows.length} documented process/utility streams`, margin, margin + 9.5);

    let x = margin;
    const headerY = margin + 13;
    pdf.setFillColor(241, 245, 249);
    pdf.rect(margin, headerY, usableW, 6.5, 'F');
    pdf.setDrawColor(148, 163, 184);
    pdf.setLineWidth(0.25);
    pdf.rect(margin, headerY, usableW, 6.5);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(6.8);
    pdf.setTextColor(30, 41, 59);
    for (const c of cols) {
      pdf.text(c.label, x + 1.5, headerY + 4.4);
      x += c.w;
    }
    return headerY + 6.5;
  };

  let y = drawHeader();
  const rowH = 6.2;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(6.5);

  for (let i = 0; i < rows.length; i++) {
    if (y + rowH > pageH - margin) {
      y = drawHeader();
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(6.5);
    }
    if (i % 2 === 1) {
      pdf.setFillColor(248, 250, 252);
      pdf.rect(margin, y, usableW, rowH, 'F');
    }
    pdf.setDrawColor(226, 232, 240);
    pdf.setLineWidth(0.15);
    pdf.line(margin, y + rowH, margin + usableW, y + rowH);

    let x = margin;
    pdf.setTextColor(15, 23, 42);
    const r = rows[i];
    for (const c of cols) {
      const val = String(r[c.key]).slice(0, Math.max(8, Math.floor(c.w / 1.5)));
      pdf.text(val, x + 1.5, y + 4.2);
      x += c.w;
    }
    y += rowH;
  }
}

function appendEquipmentIndexPages(
  pdf: import('jspdf').jsPDF,
  pageW: number,
  pageH: number,
  sheets: FlowsheetSheet[],
  tagRegistry: Record<string, TagSpec>
): void {
  const entries: Array<{ drawing: string; tagId: string; kind: string; desc: string; units: string; alarms: string }> = [];
  for (const sh of sheets) {
    for (const n of sh.nodes) {
      const spec = tagRegistry[n.data.tagId];
      const alarmParts: string[] = [];
      if (spec?.lolo !== undefined) alarmParts.push(`LL:${spec.lolo}`);
      if (spec?.lo !== undefined) alarmParts.push(`L:${spec.lo}`);
      if (spec?.hi !== undefined) alarmParts.push(`H:${spec.hi}`);
      if (spec?.hihi !== undefined) alarmParts.push(`HH:${spec.hihi}`);
      entries.push({
        drawing: sh.titleBlock.drawingNumber,
        tagId: n.data.tagId,
        kind: n.data.kind,
        desc: spec?.description || n.data.label,
        units: spec?.units || '—',
        alarms: alarmParts.length > 0 ? alarmParts.join(' / ') : '—',
      });
    }
  }
  if (entries.length === 0) return;

  const margin = 12;
  const usableW = pageW - margin * 2;
  const cols = [
    { key: 'drawing', label: 'Drawing', w: usableW * 0.14 },
    { key: 'tagId', label: 'Tag ID', w: usableW * 0.12 },
    { key: 'kind', label: 'Symbol Class', w: usableW * 0.14 },
    { key: 'desc', label: 'Service / Description', w: usableW * 0.28 },
    { key: 'units', label: 'Units', w: usableW * 0.08 },
    { key: 'alarms', label: 'ISA-18.2 Alarm Limits', w: usableW * 0.24 },
  ] as const;

  const drawHeader = () => {
    pdf.addPage([pageW, pageH], pageW >= pageH ? 'landscape' : 'portrait');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(11);
    pdf.setTextColor(15, 23, 42);
    pdf.text('Equipment & Instrumentation Tag Index', margin, margin + 5);
    let x = margin;
    const hy = margin + 10;
    pdf.setFillColor(241, 245, 249);
    pdf.rect(margin, hy, usableW, 6.5, 'F');
    pdf.setDrawColor(148, 163, 184);
    pdf.rect(margin, hy, usableW, 6.5);
    pdf.setFontSize(7);
    for (const c of cols) {
      pdf.text(c.label, x + 1.5, hy + 4.4);
      x += c.w;
    }
    return hy + 6.5;
  };

  let y = drawHeader();
  const rowH = 6.0;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(6.8);

  for (let i = 0; i < entries.length; i++) {
    if (y + rowH > pageH - margin) {
      y = drawHeader();
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(6.8);
    }
    let x = margin;
    const item = entries[i];
    for (const c of cols) {
      pdf.text(String(item[c.key]).slice(0, 42), x + 1.5, y + 4.1);
      x += c.w;
    }
    pdf.setDrawColor(226, 232, 240);
    pdf.line(margin, y + rowH, margin + usableW, y + rowH);
    y += rowH;
  }
}

export interface ExportPlantPdfParams {
  sheets: FlowsheetSheet[];
  activeSheetId: string;
  tagRegistry: Record<string, TagSpec>;
  options: PDFExportOptions;
  getViewportElement: () => HTMLElement | null;
  switchToSheetAndWait: (sheetId: string) => Promise<void>;
}

/**
 * Full-bounds printable PDF generator supporting A4/A3/A2/A1/ANSI/Custom sizes,
 * ISO/ASME borders & title blocks, multi-sheet drawing packs, poster tiling,
 * and H&MB Stream Table / Equipment Index appendices.
 */
export async function exportPlantFlowsheetPdf(params: ExportPlantPdfParams): Promise<void> {
  const { sheets, activeSheetId, tagRegistry, options, getViewportElement, switchToSheetAndWait } =
    params;
  const pageSize = resolvePageDimensionsMm(options);
  const { jsPDF } = await import('jspdf');

  const pdf = new jsPDF({
    orientation: options.orientation,
    unit: 'mm',
    format: [pageSize.widthMm, pageSize.heightMm],
    compress: true,
  });

  const targetSheets =
    options.mode === 'all-sheets'
      ? sheets
      : [sheets.find((s) => s.id === activeSheetId) ?? sheets[0]];

  const pxPerMm = options.dpi / 25.4;
  let isFirstPage = true;

  for (let sIdx = 0; sIdx < targetSheets.length; sIdx++) {
    const sheet = targetSheets[sIdx];
    if (sheet.id !== activeSheetId || options.mode === 'all-sheets') {
      await switchToSheetAndWait(sheet.id);
    }
    const vpEl = getViewportElement();
    if (!vpEl) throw new Error('Flowsheet canvas viewport is not mounted.');

    if (options.mode === 'tiled-poster') {
      const contentBounds = computeSheetContentBounds(sheet);
      const safeCols = Math.max(1, Math.min(6, Math.floor(options.tileCols)));
      const safeRows = Math.max(1, Math.min(6, Math.floor(options.tileRows)));
      // Cap each individual tile (not the combined poster) safely under browser canvas limits
      const rawTileW = Math.round(pageSize.widthMm * pxPerMm);
      const rawTileH = Math.round(pageSize.heightMm * pxPerMm);
      const perTileScale = Math.min(1, 3200 / Math.max(rawTileW, rawTileH));
      const tilePxW = Math.max(800, Math.round(rawTileW * perTileScale));
      const tilePxH = Math.max(560, Math.round(rawTileH * perTileScale));
      const virtualPosterW = tilePxW * safeCols;
      const virtualPosterH = tilePxH * safeRows;

      const posterViewport = getViewportForBounds(
        contentBounds,
        virtualPosterW,
        virtualPosterH,
        0.15,
        8.0,
        0.04
      );
      const slices = computeTileSlices(
        virtualPosterW,
        virtualPosterH,
        safeCols,
        safeRows
      );

      for (const slice of slices) {
        if (!isFirstPage) {
          pdf.addPage([pageSize.widthMm, pageSize.heightMm], options.orientation);
        }
        isFirstPage = false;

        const box = drawEngineeringFrame(
          pdf,
          pageSize.widthMm,
          pageSize.heightMm,
          sheet,
          options,
          sIdx + 1,
          targetSheets.length,
          slice.label
        );
        const tileUrl = await capturePosterTilePng(vpEl, posterViewport, slice);
        const scale = Math.min(box.drawW / slice.srcW, box.drawH / slice.srcH);
        const imgW = slice.srcW * scale;
        const imgH = slice.srcH * scale;
        const offsetX = box.drawX + (box.drawW - imgW) / 2;
        const offsetY = box.drawY + (box.drawH - imgH) / 2;
        pdf.addImage(tileUrl, 'PNG', offsetX, offsetY, imgW, imgH, undefined, 'FAST');
      }
    } else {
      if (!isFirstPage) {
        pdf.addPage([pageSize.widthMm, pageSize.heightMm], options.orientation);
      }
      isFirstPage = false;

      const box = drawEngineeringFrame(
        pdf,
        pageSize.widthMm,
        pageSize.heightMm,
        sheet,
        options,
        sIdx + 1,
        targetSheets.length
      );
      const captureW = Math.round(box.drawW * pxPerMm);
      const captureH = Math.round(box.drawH * pxPerMm);
      const captured = await captureFullSheetPng(vpEl, sheet, captureW, captureH);
      const scale = Math.min(box.drawW / captured.width, box.drawH / captured.height);
      const imgW = captured.width * scale;
      const imgH = captured.height * scale;
      const offsetX = box.drawX + (box.drawW - imgW) / 2;
      const offsetY = box.drawY + (box.drawH - imgH) / 2;
      pdf.addImage(captured.dataUrl, 'PNG', offsetX, offsetY, imgW, imgH, undefined, 'FAST');
    }
  }

  if (options.includeStreamTable) {
    appendStreamTablePages(pdf, pageSize.widthMm, pageSize.heightMm, targetSheets);
  }
  if (options.includeEquipmentIndex) {
    appendEquipmentIndexPages(pdf, pageSize.widthMm, pageSize.heightMm, targetSheets, tagRegistry);
  }

  // Restore original active sheet if we switched during all-sheets export
  if (options.mode === 'all-sheets') {
    await switchToSheetAndWait(activeSheetId);
  }

  const baseName =
    options.mode === 'all-sheets'
      ? `plant_drawing_pack_${options.preset}`
      : `${(targetSheets[0]?.titleBlock.drawingNumber || 'pid_flowsheet').replace(/[^a-zA-Z0-9._-]/g, '_')}_${options.preset}`;
  pdf.save(`${baseName}.pdf`);
}
