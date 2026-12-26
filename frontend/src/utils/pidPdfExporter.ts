import { getNodesBounds, getViewportForBounds } from '@xyflow/react';
import type { FlowsheetSheet, PDFExportOptions, TagSpec } from '../types';
import {
  buildDeliverableTocEntries,
  computeTileSlices,
  DEFAULT_PDF_EXPORT_OPTIONS,
  PDF_PAGE_PRESET_LIST,
  resolvePageDimensionsMm,
  type DeliverableTocEntry,
  type PageSizeMm,
  type TileSlice,
} from './pidPdfGeometry';
import {
  convertMeasurementToSystem,
  convertUnitValue,
  UNIT_SYSTEM_MAP,
  type UnitSystem,
} from './unitConversion';
import {
  hexToRgbTuple,
  validateSafeLogoDataUrl,
  type CompanyBrandingConfig,
} from './titleBlockPresets';

function detectJsPdfImageFormat(dataUrl: string): 'PNG' | 'JPEG' | 'WEBP' {
  if (/^data:image\/jpe?g;base64,/i.test(dataUrl)) return 'JPEG';
  if (/^data:image\/webp;base64,/i.test(dataUrl)) return 'WEBP';
  return 'PNG';
}

function safeAddBrandingLogo(
  pdf: import('jspdf').jsPDF,
  logoDataUrl: string | null | undefined,
  x: number,
  y: number,
  w: number,
  h: number
): boolean {
  const check = validateSafeLogoDataUrl(logoDataUrl);
  if (!check.ok || !check.sanitized) return false;
  try {
    pdf.addImage(
      check.sanitized,
      detectJsPdfImageFormat(check.sanitized),
      x,
      y,
      w,
      h,
      undefined,
      'FAST'
    );
    return true;
  } catch {
    return false;
  }
}

export {
  buildDeliverableTocEntries,
  computeTileSlices,
  DEFAULT_PDF_EXPORT_OPTIONS,
  PDF_PAGE_PRESET_LIST,
  resolvePageDimensionsMm,
  type DeliverableTocEntry,
  type PageSizeMm,
  type TileSlice,
};

export interface ClientDeliverableAnalyticsSummary {
  datasetFilename?: string;
  datasetRows?: number;
  datasetCols?: number;
  badQualityCount?: number;
  frozenColumns?: string[];
  pcaComponents?: number;
  pcaVariancePct?: number;
  pcaT2AlarmRatePct?: number;
  plsTarget?: string;
  plsR2?: number;
  plsRmse?: number;
  spcColumn?: string;
  spcOocCount?: number;
  cpk?: number | null;
  ppk?: number | null;
  pidGainMarginDb?: number | null;
  pidPhaseMarginDeg?: number | null;
  clpmHarrisIndex?: number;
  clpmVerdict?: string;
  rsmResponseName?: string;
  rsmR2?: number;
  rsmOptimumPredicted?: number;
}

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
  tileNote?: string,
  companyBranding?: CompanyBrandingConfig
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

    const accentRgb = hexToRgbTuple(companyBranding?.accentColor || '#1E40AF');

    pdf.setFillColor(248, 250, 252);
    pdf.rect(tbX, tbY, tbW, tbH, 'F');
    // Top brand accent stripe
    pdf.setFillColor(accentRgb[0], accentRgb[1], accentRgb[2]);
    pdf.rect(tbX, tbY, tbW, 1.3, 'F');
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
    // Optional company logo bay inside Row 1 left
    let row1TextOffset = 2.5;
    if (companyBranding?.logoDataUrl) {
      const logoBoxW = Math.min(18, tbW * 0.16);
      const logoBoxH = Math.max(4, row1H - 2.6);
      pdf.setFillColor(255, 255, 255);
      pdf.rect(tbX + 1.4, tbY + 1.7, logoBoxW, logoBoxH, 'F');
      const rendered = safeAddBrandingLogo(
        pdf,
        companyBranding.logoDataUrl,
        tbX + 1.8,
        tbY + 2.0,
        logoBoxW - 0.8,
        logoBoxH - 0.6
      );
      if (rendered) {
        row1TextOffset = logoBoxW + 3.2;
      }
    }

    // Row 1: Plant Name + Company/Discipline Badge
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.4);
    pdf.setTextColor(15, 23, 42);
    pdf.text(tb.plantName.slice(0, 48), tbX + row1TextOffset, tbY + row1H * 0.66);
    pdf.setFontSize(6.2);
    pdf.setTextColor(accentRgb[0], accentRgb[1], accentRgb[2]);
    const brandTag = (companyBranding?.companyName?.trim() || 'PROCSENSE')
      .toUpperCase()
      .slice(0, 26);
    pdf.text(`${brandTag} · ${sheet.discipline.toUpperCase()}`, tbX + tbW - 2.2, tbY + row1H * 0.66, {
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

function drawClientCoverPage(
  pdf: import('jspdf').jsPDF,
  pageW: number,
  pageH: number,
  targetSheets: FlowsheetSheet[],
  options: PDFExportOptions,
  unitSystem: UnitSystem,
  projectName?: string,
  companyBranding?: CompanyBrandingConfig
): void {
  const margin = 14;
  const usableW = pageW - margin * 2;
  const firstTb = targetSheets[0]?.titleBlock;
  const unitMeta = UNIT_SYSTEM_MAP[unitSystem];
  const toc = buildDeliverableTocEntries(targetSheets, options);
  const accentRgb = hexToRgbTuple(companyBranding?.accentColor || '#1E40AF');

  // Outer engineering border
  pdf.setDrawColor(15, 23, 42);
  pdf.setLineWidth(0.55);
  pdf.rect(margin, margin, usableW, pageH - margin * 2);

  // Top dark-slate executive header band with company accent stripe
  const bandH = Math.min(46, pageH * 0.2);
  pdf.setFillColor(15, 23, 42);
  pdf.rect(margin, margin, usableW, bandH, 'F');
  pdf.setFillColor(accentRgb[0], accentRgb[1], accentRgb[2]);
  pdf.rect(margin, margin + bandH - 2.2, usableW, 2.2, 'F');

  // Optional Company Logo badge on top-right of executive cover band
  const hasLogo = Boolean(companyBranding?.logoDataUrl);
  if (hasLogo && companyBranding?.logoDataUrl) {
    const logoBadgeW = Math.min(42, usableW * 0.18);
    const logoBadgeH = Math.min(24, bandH - 12);
    const lx = margin + usableW - logoBadgeW - 7;
    const ly = margin + (bandH - 2.2 - logoBadgeH) / 2;
    pdf.setFillColor(255, 255, 255);
    pdf.roundedRect(lx, ly, logoBadgeW, logoBadgeH, 1.5, 1.5, 'F');
    safeAddBrandingLogo(
      pdf,
      companyBranding.logoDataUrl,
      lx + 2,
      ly + 2,
      logoBadgeW - 4,
      logoBadgeH - 4
    );
  }

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  pdf.setTextColor(147, 197, 253);
  const kickerOrg = companyBranding?.companyName?.trim()
    ? `${companyBranding.companyName.trim().toUpperCase()}  ·  ENGINEERING DELIVERABLE TRANSMITTAL`
    : 'ENGINEERING DELIVERABLE TRANSMITTAL PACKAGE';
  pdf.text(kickerOrg.slice(0, hasLogo ? 74 : 96), margin + 8, margin + 12);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(18);
  pdf.setTextColor(255, 255, 255);
  const titleText = (projectName || firstTb?.plantName || 'Process Engineering Package').slice(
    0,
    hasLogo ? 48 : 68
  );
  pdf.text(titleText, margin + 8, margin + 24);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9.5);
  pdf.setTextColor(203, 213, 225);
  const clientLine = options.clientName?.trim()
    ? `Client / Plant: ${options.clientName.trim()}  ·  Unit Set: ${unitMeta.label} (${unitMeta.summary})`
    : `Plant: ${firstTb?.plantName || 'Process Complex'}  ·  Unit Set: ${unitMeta.label} (${unitMeta.summary})`;
  pdf.text(clientLine.slice(0, hasLogo ? 90 : 115), margin + 8, margin + 34);

  // Metadata strip below header
  let y = margin + bandH + 8;
  const metaCards = [
    { label: 'DOCUMENT REVISION', val: firstTb?.revision || 'Rev 0' },
    { label: 'ISSUE DATE', val: firstTb?.issueDate || new Date().toISOString().slice(0, 10) },
    { label: 'UNIT SYSTEM', val: `${unitMeta.shortLabel} (${unitMeta.defaults.temperature}, ${unitMeta.defaults.pressure})` },
    { label: 'PACKAGE SCOPE', val: `${targetSheets.length} Drawing${targetSheets.length === 1 ? '' : 's'} · ${toc.length} Sections` },
  ];
  const cardGap = 4;
  const cardW = (usableW - 16 - cardGap * 3) / 4;
  metaCards.forEach((mc, idx) => {
    const cx = margin + 8 + idx * (cardW + cardGap);
    pdf.setFillColor(248, 250, 252);
    pdf.setDrawColor(203, 213, 225);
    pdf.setLineWidth(0.25);
    pdf.rect(cx, y, cardW, 15, 'FD');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(6);
    pdf.setTextColor(100, 116, 139);
    pdf.text(mc.label, cx + 3, y + 5.2);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    pdf.setTextColor(15, 23, 42);
    pdf.text(mc.val.slice(0, 34), cx + 3, y + 11.4);
  });

  // Document Register / Table of Contents
  y += 23;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10.5);
  pdf.setTextColor(15, 23, 42);
  pdf.text('Document Register & Table of Contents', margin + 8, y);
  y += 4;

  const tableW = usableW - 16;
  const tocCols = [
    { key: 'section', label: 'Sec.', w: tableW * 0.08 },
    { key: 'docNumber', label: 'Document / Drawing No.', w: tableW * 0.22 },
    { key: 'title', label: 'Document Title', w: tableW * 0.48 },
    { key: 'discipline', label: 'Discipline / Rev', w: tableW * 0.22 },
  ] as const;

  pdf.setFillColor(241, 245, 249);
  pdf.setDrawColor(148, 163, 184);
  pdf.rect(margin + 8, y, tableW, 7, 'FD');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.2);
  pdf.setTextColor(30, 41, 59);
  let tx = margin + 8;
  for (const col of tocCols) {
    pdf.text(col.label, tx + 2, y + 4.7);
    tx += col.w;
  }
  y += 7;

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.2);
  const maxTocY = pageH - margin - 34;
  for (let i = 0; i < toc.length && y + 6.5 <= maxTocY; i++) {
    const row = toc[i];
    if (i % 2 === 1) {
      pdf.setFillColor(248, 250, 252);
      pdf.rect(margin + 8, y, tableW, 6.5, 'F');
    }
    pdf.setDrawColor(226, 232, 240);
    pdf.line(margin + 8, y + 6.5, margin + 8 + tableW, y + 6.5);
    let cx = margin + 8;
    pdf.setTextColor(15, 23, 42);
    for (const col of tocCols) {
      pdf.text(String(row[col.key]).slice(0, 64), cx + 2, y + 4.5);
      cx += col.w;
    }
    y += 6.5;
  }

  // Sign-off Block at Bottom of Cover Sheet
  const signY = pageH - margin - 24;
  const signW = usableW - 16;
  const signCols = [
    {
      label: 'PREPARED BY',
      value:
        options.preparedBy?.trim() ||
        companyBranding?.defaultDrawnBy?.trim() ||
        firstTb?.drawnBy ||
        'Process Engineer',
    },
    {
      label: 'CHECKED BY',
      value: firstTb?.checkedBy || companyBranding?.defaultCheckedBy || 'Lead Process Eng.',
    },
    {
      label: 'APPROVED BY',
      value: firstTb?.approvedBy || companyBranding?.defaultApprovedBy || 'Plant Engineering Mgr.',
    },
    { label: 'STATUS', value: 'ISSUED FOR ENGINEERING REVIEW' },
  ];
  const scW = signW / 4;
  pdf.setDrawColor(148, 163, 184);
  pdf.setLineWidth(0.3);
  pdf.rect(margin + 8, signY, signW, 16);
  signCols.forEach((sc, idx) => {
    const sx = margin + 8 + idx * scW;
    if (idx > 0) pdf.line(sx, signY, sx, signY + 16);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(5.8);
    pdf.setTextColor(100, 116, 139);
    pdf.text(sc.label, sx + 2.5, signY + 5);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.6);
    pdf.setTextColor(15, 23, 42);
    pdf.text(sc.value.slice(0, 32), sx + 2.5, signY + 12);
  });
}

function formatConvertedNumber(
  value: number | null | undefined,
  fromUnit: string,
  toUnit: string
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const conv = convertUnitValue(value, fromUnit, toUnit);
  const v = conv === null ? value : conv;
  return v.toFixed(Math.abs(v) < 10 ? 2 : 1);
}

function appendStreamTablePages(
  pdf: import('jspdf').jsPDF,
  pageW: number,
  pageH: number,
  sheets: FlowsheetSheet[],
  unitSystem: UnitSystem
): void {
  const unitMeta = UNIT_SYSTEM_MAP[unitSystem];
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
        flow: formatConvertedNumber(s.massFlowKgH, 'kg/h', unitMeta.defaults.mass_flow),
        temp: formatConvertedNumber(s.temperatureC, '°C', unitMeta.defaults.temperature),
        press: formatConvertedNumber(s.pressureBar, 'bar', unitMeta.defaults.pressure),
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
    { key: 'flow', label: `Flow (${unitMeta.defaults.mass_flow})`, w: usableW * 0.08 },
    { key: 'temp', label: `T (${unitMeta.defaults.temperature})`, w: usableW * 0.06 },
    { key: 'press', label: `P (${unitMeta.defaults.pressure})`, w: usableW * 0.06 },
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
    pdf.text(
      `ProcSense Engineering Package · ${rows.length} documented streams · Unit Set: ${unitMeta.label}`,
      margin,
      margin + 9.5
    );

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

function appendInstrumentIndexPages(
  pdf: import('jspdf').jsPDF,
  pageW: number,
  pageH: number,
  sheets: FlowsheetSheet[],
  tagRegistry: Record<string, TagSpec>,
  unitSystem: UnitSystem
): void {
  const unitMeta = UNIT_SYSTEM_MAP[unitSystem];
  const entries: Array<{
    drawing: string;
    tagId: string;
    isaClass: string;
    desc: string;
    mappedCol: string;
    units: string;
    normalRange: string;
    alarms: string;
  }> = [];

  for (const sh of sheets) {
    for (const n of sh.nodes) {
      if (
        n.data.kind !== 'sensor' &&
        n.data.kind !== 'controller' &&
        n.data.kind !== 'valve' &&
        n.data.kind !== 'mfc' &&
        n.data.kind !== 'gcAnalyzer'
      ) {
        continue;
      }
      const spec = tagRegistry[n.data.tagId];
      const nativeUnits = spec?.units ?? '';
      const convVal = (v: number | undefined): string | null => {
        if (v === undefined || !Number.isFinite(v)) return null;
        const c = convertMeasurementToSystem(v, nativeUnits, unitSystem);
        if (c.value === null) return null;
        return c.value.toFixed(Math.abs(c.value) < 10 ? 2 : 1);
      };
      const displayUnits = nativeUnits
        ? convertMeasurementToSystem(0, nativeUnits, unitSystem).unit
        : '—';

      const normLo = convVal(spec?.normalMin);
      const normHi = convVal(spec?.normalMax);
      const normalRange = normLo && normHi ? `${normLo} – ${normHi}` : '—';

      const alarmParts: string[] = [];
      const ll = convVal(spec?.lolo);
      const lo = convVal(spec?.lo);
      const hi = convVal(spec?.hi);
      const hh = convVal(spec?.hihi);
      if (ll) alarmParts.push(`LL:${ll}`);
      if (lo) alarmParts.push(`L:${lo}`);
      if (hi) alarmParts.push(`H:${hi}`);
      if (hh) alarmParts.push(`HH:${hh}`);

      entries.push({
        drawing: sh.titleBlock.drawingNumber,
        tagId: n.data.tagId,
        isaClass: spec?.instrumentClass || n.data.kind.toUpperCase(),
        desc: spec?.description || n.data.label,
        mappedCol: spec?.mappedColumn || 'Unmapped',
        units: displayUnits || '—',
        normalRange,
        alarms: alarmParts.length > 0 ? alarmParts.join(' / ') : '—',
      });
    }
  }
  if (entries.length === 0) return;

  const margin = 12;
  const usableW = pageW - margin * 2;
  const cols = [
    { key: 'drawing', label: 'Drawing', w: usableW * 0.1 },
    { key: 'tagId', label: 'ISA Tag', w: usableW * 0.1 },
    { key: 'isaClass', label: 'Class', w: usableW * 0.06 },
    { key: 'desc', label: 'Service Description', w: usableW * 0.22 },
    { key: 'mappedCol', label: 'Historian Tag', w: usableW * 0.12 },
    { key: 'units', label: 'Units', w: usableW * 0.07 },
    { key: 'normalRange', label: 'Normal Band', w: usableW * 0.12 },
    { key: 'alarms', label: 'ISA-18.2 Alarm Setpoints', w: usableW * 0.21 },
  ] as const;

  const drawHeader = () => {
    pdf.addPage([pageW, pageH], pageW >= pageH ? 'landscape' : 'portrait');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(11);
    pdf.setTextColor(15, 23, 42);
    pdf.text('ISA-5.1 Instrument Index & Alarm Setpoint Schedule', margin, margin + 5);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.5);
    pdf.setTextColor(100, 116, 139);
    pdf.text(
      `${entries.length} instruments / final elements · Displayed in ${unitMeta.label} (${unitMeta.summary})`,
      margin,
      margin + 9.5
    );
    let x = margin;
    const hy = margin + 13;
    pdf.setFillColor(241, 245, 249);
    pdf.rect(margin, hy, usableW, 6.5, 'F');
    pdf.setDrawColor(148, 163, 184);
    pdf.rect(margin, hy, usableW, 6.5);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(6.6);
    pdf.setTextColor(30, 41, 59);
    for (const c of cols) {
      pdf.text(c.label, x + 1.5, hy + 4.4);
      x += c.w;
    }
    return hy + 6.5;
  };

  let y = drawHeader();
  const rowH = 6.0;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(6.5);

  for (let i = 0; i < entries.length; i++) {
    if (y + rowH > pageH - margin) {
      y = drawHeader();
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(6.5);
    }
    if (i % 2 === 1) {
      pdf.setFillColor(248, 250, 252);
      pdf.rect(margin, y, usableW, rowH, 'F');
    }
    let x = margin;
    pdf.setTextColor(15, 23, 42);
    const item = entries[i];
    for (const c of cols) {
      pdf.text(String(item[c.key]).slice(0, 38), x + 1.5, y + 4.1);
      x += c.w;
    }
    pdf.setDrawColor(226, 232, 240);
    pdf.line(margin, y + rowH, margin + usableW, y + rowH);
    y += rowH;
  }
}

function appendAnalyticsSummaryPages(
  pdf: import('jspdf').jsPDF,
  pageW: number,
  pageH: number,
  summary: ClientDeliverableAnalyticsSummary | undefined
): void {
  if (!summary) return;
  const rows: Array<{ domain: string; metric: string; value: string; note: string }> = [];

  if (summary.datasetFilename) {
    rows.push({
      domain: 'Historian QA',
      metric: 'Active Dataset',
      value: `${summary.datasetFilename} (${summary.datasetRows ?? 0} rows × ${summary.datasetCols ?? 0} cols)`,
      note:
        (summary.badQualityCount ?? 0) > 0 || (summary.frozenColumns?.length ?? 0) > 0
          ? `Bad tokens: ${summary.badQualityCount ?? 0}; Frozen tags: ${summary.frozenColumns?.join(', ') || 'None'}`
          : 'Clean historian table',
    });
  }
  if (summary.pcaComponents !== undefined) {
    rows.push({
      domain: 'Multivariate FDD',
      metric: 'PCA / DPCA Model',
      value: `${summary.pcaComponents} PCs (${(summary.pcaVariancePct ?? 0).toFixed(1)}% variance)`,
      note:
        summary.pcaT2AlarmRatePct !== undefined
          ? `T² alarm rate: ${summary.pcaT2AlarmRatePct.toFixed(1)}%`
          : 'Hotelling T² & SPE limits calibrated',
    });
  }
  if (summary.plsTarget) {
    rows.push({
      domain: 'Soft Sensor (PLS)',
      metric: `Target: ${summary.plsTarget}`,
      value: `R² = ${(summary.plsR2 ?? 0).toFixed(3)} · RMSE = ${(summary.plsRmse ?? 0).toFixed(4)}`,
      note: 'NIPALS latent variable soft sensor',
    });
  }
  if (summary.spcColumn) {
    rows.push({
      domain: 'Quality & SPC',
      metric: `Tag: ${summary.spcColumn}`,
      value: `OOC Alerts: ${summary.spcOocCount ?? 0} · Cpk: ${summary.cpk != null ? summary.cpk.toFixed(2) : '—'} · Ppk: ${summary.ppk != null ? summary.ppk.toFixed(2) : '—'}`,
      note:
        summary.cpk != null && summary.cpk >= 1.33
          ? 'Capable process (Cpk ≥ 1.33)'
          : 'Review centering / process spread',
    });
  }
  if (summary.pidGainMarginDb !== undefined || summary.clpmHarrisIndex !== undefined) {
    rows.push({
      domain: 'Control Loop Lab',
      metric: 'Stability & CLPM',
      value: `GM: ${summary.pidGainMarginDb != null ? `${summary.pidGainMarginDb.toFixed(1)} dB` : '—'} · PM: ${summary.pidPhaseMarginDeg != null ? `${summary.pidPhaseMarginDeg.toFixed(1)}°` : '—'} · Harris η: ${summary.clpmHarrisIndex != null ? summary.clpmHarrisIndex.toFixed(2) : '—'}`,
      note: summary.clpmVerdict || 'Closed-loop Bode & Harris performance benchmark',
    });
  }
  if (summary.rsmResponseName) {
    rows.push({
      domain: 'DOE & RSM',
      metric: `Response: ${summary.rsmResponseName}`,
      value: `R² = ${(summary.rsmR2 ?? 0).toFixed(3)} · Optimum = ${(summary.rsmOptimumPredicted ?? 0).toFixed(3)}`,
      note: 'Second-order RSM response optimization',
    });
  }

  if (rows.length === 0) {
    rows.push({
      domain: 'Analytics Status',
      metric: 'No Models Executed Yet',
      value: '—',
      note: 'Run PCA, PLS, SPC, Control Lab, or DOE/RSM to populate quantitative KPIs here.',
    });
  }

  const margin = 12;
  const usableW = pageW - margin * 2;
  pdf.addPage([pageW, pageH], pageW >= pageH ? 'landscape' : 'portrait');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(11);
  pdf.setTextColor(15, 23, 42);
  pdf.text('Process Health, Fault Diagnosis & Capability Executive Appendix', margin, margin + 5);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.5);
  pdf.setTextColor(100, 116, 139);
  pdf.text('Consolidated quantitative findings from ProcSense FDD, SPC, Control Lab & DOE/RSM', margin, margin + 9.5);

  const cols = [
    { key: 'domain', label: 'Engineering Domain', w: usableW * 0.18 },
    { key: 'metric', label: 'Study / Tag', w: usableW * 0.2 },
    { key: 'value', label: 'Key Quantitative Result', w: usableW * 0.34 },
    { key: 'note', label: 'Engineering Assessment', w: usableW * 0.28 },
  ] as const;

  let y = margin + 14;
  pdf.setFillColor(241, 245, 249);
  pdf.setDrawColor(148, 163, 184);
  pdf.rect(margin, y, usableW, 6.8, 'FD');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7);
  pdf.setTextColor(30, 41, 59);
  let x = margin;
  for (const c of cols) {
    pdf.text(c.label, x + 2, y + 4.6);
    x += c.w;
  }
  y += 6.8;

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(6.8);
  const rowH = 7.5;
  rows.forEach((r, idx) => {
    if (idx % 2 === 1) {
      pdf.setFillColor(248, 250, 252);
      pdf.rect(margin, y, usableW, rowH, 'F');
    }
    pdf.setDrawColor(226, 232, 240);
    pdf.line(margin, y + rowH, margin + usableW, y + rowH);
    let cx = margin;
    pdf.setTextColor(15, 23, 42);
    for (const c of cols) {
      pdf.text(String(r[c.key]).slice(0, 62), cx + 2, y + 4.9);
      cx += c.w;
    }
    y += rowH;
  });
}

export interface ExportPlantPdfParams {
  sheets: FlowsheetSheet[];
  activeSheetId: string;
  tagRegistry: Record<string, TagSpec>;
  options: PDFExportOptions;
  unitSystem?: UnitSystem;
  projectName?: string;
  companyBranding?: CompanyBrandingConfig;
  analyticsSummary?: ClientDeliverableAnalyticsSummary;
  getViewportElement: () => HTMLElement | null;
  switchToSheetAndWait: (sheetId: string) => Promise<void>;
}

/**
 * Full-bounds printable PDF generator supporting A4/A3/A2/A1/ANSI/Custom sizes,
 * executive client cover page + TOC, ISO/ASME borders & title blocks, multi-sheet drawing packs,
 * poster tiling, unit-converted H&MB Stream Table, Equipment & ISA-5.1 Instrument schedules,
 * and Process Health Analytics executive appendix.
 */
export async function exportPlantFlowsheetPdf(params: ExportPlantPdfParams): Promise<void> {
  const {
    sheets,
    activeSheetId,
    tagRegistry,
    options,
    unitSystem = 'metric',
    projectName,
    companyBranding,
    analyticsSummary,
    getViewportElement,
    switchToSheetAndWait,
  } = params;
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

  if (options.includeCoverPage) {
    drawClientCoverPage(
      pdf,
      pageSize.widthMm,
      pageSize.heightMm,
      targetSheets,
      options,
      unitSystem,
      projectName,
      companyBranding
    );
    isFirstPage = false;
  }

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
          slice.label,
          companyBranding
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
        targetSheets.length,
        undefined,
        companyBranding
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
    appendStreamTablePages(pdf, pageSize.widthMm, pageSize.heightMm, targetSheets, unitSystem);
  }
  if (options.includeEquipmentIndex) {
    appendEquipmentIndexPages(pdf, pageSize.widthMm, pageSize.heightMm, targetSheets, tagRegistry);
  }
  if (options.includeInstrumentIndex) {
    appendInstrumentIndexPages(
      pdf,
      pageSize.widthMm,
      pageSize.heightMm,
      targetSheets,
      tagRegistry,
      unitSystem
    );
  }
  if (options.includeAnalyticsSummary) {
    appendAnalyticsSummaryPages(pdf, pageSize.widthMm, pageSize.heightMm, analyticsSummary);
  }

  // Restore original active sheet if we switched during all-sheets export
  if (options.mode === 'all-sheets') {
    await switchToSheetAndWait(activeSheetId);
  }

  const baseName = options.includeCoverPage
    ? `procsense_client_deliverable_${options.preset}`
    : options.mode === 'all-sheets'
      ? `plant_drawing_pack_${options.preset}`
      : `${(targetSheets[0]?.titleBlock.drawingNumber || 'pid_flowsheet').replace(/[^a-zA-Z0-9._-]/g, '_')}_${options.preset}`;
  pdf.save(`${baseName}.pdf`);
}
