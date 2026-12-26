import type { PDFExportOptions, PDFPagePreset } from '../types';

export interface PageSizeMm {
  widthMm: number;
  heightMm: number;
  label: string;
}

const PRESET_PORTRAIT_MM: Record<
  Exclude<PDFPagePreset, 'custom'>,
  { w: number; h: number; label: string }
> = {
  a4: { w: 210, h: 297, label: 'ISO A4 (210 × 297 mm)' },
  a3: { w: 297, h: 420, label: 'ISO A3 (297 × 420 mm)' },
  a2: { w: 420, h: 594, label: 'ISO A2 (420 × 594 mm)' },
  a1: { w: 594, h: 841, label: 'ISO A1 (594 × 841 mm)' },
  ansi_a: { w: 215.9, h: 279.4, label: 'ANSI A / Letter (8.5 × 11 in)' },
  ansi_b: { w: 279.4, h: 431.8, label: 'ANSI B / Tabloid (11 × 17 in)' },
  ansi_c: { w: 431.8, h: 558.8, label: 'ANSI C (17 × 22 in)' },
  ansi_d: { w: 558.8, h: 863.6, label: 'ANSI D (22 × 34 in)' },
};

export const PDF_PAGE_PRESET_LIST: Array<{ id: PDFPagePreset; label: string }> = [
  { id: 'a3', label: 'A3 — Standard Engineering (420 × 297 mm)' },
  { id: 'a4', label: 'A4 — Office Print (297 × 210 mm)' },
  { id: 'a2', label: 'A2 — Large Plant Sheet (594 × 420 mm)' },
  { id: 'a1', label: 'A1 — Full Plotter Sheet (841 × 594 mm)' },
  { id: 'ansi_a', label: 'ANSI A / Letter (11 × 8.5 in)' },
  { id: 'ansi_b', label: 'ANSI B / Tabloid (17 × 11 in)' },
  { id: 'ansi_c', label: 'ANSI C (22 × 17 in)' },
  { id: 'ansi_d', label: 'ANSI D (34 × 22 in)' },
  { id: 'custom', label: 'Custom Dimensions (mm / in)' },
];

export const DEFAULT_PDF_EXPORT_OPTIONS: PDFExportOptions = {
  preset: 'a3',
  orientation: 'landscape',
  unit: 'mm',
  customWidth: 420,
  customHeight: 297,
  mode: 'fit-single',
  tileCols: 2,
  tileRows: 1,
  dpi: 200,
  includeTitleBlock: true,
  includeZoneGrid: true,
  includeLegend: true,
  includeStreamTable: true,
  includeEquipmentIndex: true,
  includeCoverPage: false,
  includeInstrumentIndex: true,
  includeAnalyticsSummary: false,
  clientName: '',
  preparedBy: '',
};

export interface DeliverableTocEntry {
  section: string;
  docNumber: string;
  title: string;
  discipline: string;
}

/**
 * Pure helper generating the Document Register / Table of Contents for a
 * multi-page client deliverable PDF package.
 */
export function buildDeliverableTocEntries(
  targetSheets: Array<{
    name: string;
    discipline: string;
    titleBlock: { drawingNumber: string; sheetTitle: string; revision: string };
  }>,
  options: PDFExportOptions
): DeliverableTocEntry[] {
  const entries: DeliverableTocEntry[] = [];
  targetSheets.forEach((sh, idx) => {
    entries.push({
      section: `1.${idx + 1}`,
      docNumber: sh.titleBlock.drawingNumber || `DWG-${idx + 1}`,
      title: sh.titleBlock.sheetTitle || sh.name,
      discipline: `${sh.discipline.toUpperCase()} · ${sh.titleBlock.revision || 'Rev 0'}`,
    });
  });
  let appIdx = 1;
  if (options.includeStreamTable) {
    entries.push({
      section: `2.${appIdx++}`,
      docNumber: 'APP-HMB',
      title: 'Heat & Material Balance (H&MB) Stream Table & Line List',
      discipline: 'Process',
    });
  }
  if (options.includeEquipmentIndex) {
    entries.push({
      section: `2.${appIdx++}`,
      docNumber: 'APP-EQP',
      title: 'Equipment & Process Unit Tag Index',
      discipline: 'Mechanical / Process',
    });
  }
  if (options.includeInstrumentIndex) {
    entries.push({
      section: `2.${appIdx++}`,
      docNumber: 'APP-INS',
      title: 'ISA-5.1 Instrument Index & ISA-18.2 Alarm Setpoint Schedule',
      discipline: 'I&C / Automation',
    });
  }
  if (options.includeAnalyticsSummary) {
    entries.push({
      section: `2.${appIdx++}`,
      docNumber: 'APP-ANL',
      title: 'Process Health, FDD, SPC Capability & Control Loop Executive Summary',
      discipline: 'Process Analytics',
    });
  }
  return entries;
}

/**
 * Pure geometry helper: resolves physical page width & height in millimeters.
 */
export function resolvePageDimensionsMm(
  opts: Pick<
    PDFExportOptions,
    'preset' | 'orientation' | 'unit' | 'customWidth' | 'customHeight'
  >
): PageSizeMm {
  if (opts.preset === 'custom') {
    const mult = opts.unit === 'in' ? 25.4 : 1;
    const rawW = Math.max(100, Math.min(2000, Number(opts.customWidth) * mult || 420));
    const rawH = Math.max(100, Math.min(2000, Number(opts.customHeight) * mult || 297));
    const longSide = Math.max(rawW, rawH);
    const shortSide = Math.min(rawW, rawH);
    const widthMm = opts.orientation === 'landscape' ? longSide : shortSide;
    const heightMm = opts.orientation === 'landscape' ? shortSide : longSide;
    return {
      widthMm: Number(widthMm.toFixed(2)),
      heightMm: Number(heightMm.toFixed(2)),
      label: `Custom (${opts.customWidth} × ${opts.customHeight} ${opts.unit})`,
    };
  }

  const base = PRESET_PORTRAIT_MM[opts.preset];
  const widthMm = opts.orientation === 'landscape' ? base.h : base.w;
  const heightMm = opts.orientation === 'landscape' ? base.w : base.h;
  return { widthMm, heightMm, label: base.label };
}

export interface TileSlice {
  row: number;
  col: number;
  srcX: number;
  srcY: number;
  srcW: number;
  srcH: number;
  label: string;
}

/**
 * Pure tiling geometry helper: splits a full-canvas raster into overlapping printable tiles.
 */
export function computeTileSlices(
  imageWidth: number,
  imageHeight: number,
  cols: number,
  rows: number,
  overlapFraction = 0.04
): TileSlice[] {
  const safeCols = Math.max(1, Math.min(6, Math.floor(cols)));
  const safeRows = Math.max(1, Math.min(6, Math.floor(rows)));
  const baseW = imageWidth / safeCols;
  const baseH = imageHeight / safeRows;
  const padX = safeCols > 1 ? baseW * overlapFraction : 0;
  const padY = safeRows > 1 ? baseH * overlapFraction : 0;

  const slices: TileSlice[] = [];
  for (let r = 0; r < safeRows; r++) {
    for (let c = 0; c < safeCols; c++) {
      const x0 = Math.max(0, Math.floor(c * baseW - (c > 0 ? padX : 0)));
      const y0 = Math.max(0, Math.floor(r * baseH - (r > 0 ? padY : 0)));
      const x1 = Math.min(imageWidth, Math.ceil((c + 1) * baseW + (c < safeCols - 1 ? padX : 0)));
      const y1 = Math.min(imageHeight, Math.ceil((r + 1) * baseH + (r < safeRows - 1 ? padY : 0)));
      slices.push({
        row: r + 1,
        col: c + 1,
        srcX: x0,
        srcY: y0,
        srcW: Math.max(1, x1 - x0),
        srcH: Math.max(1, y1 - y0),
        label: `Tile R${r + 1}-C${c + 1} (${safeRows}×${safeCols})`,
      });
    }
  }
  return slices;
}
