/**
 * Pure-TypeScript Aspen Plus / Aspen HYSYS Stream Table Parser (.csv / .xlsx / PDF text).
 *
 * Supports both:
 * 1. Column-oriented Aspen/HYSYS H&MB matrices (Streams across columns, Properties down rows)
 * 2. Row-oriented stream summary tables (Streams down rows, Properties across columns)
 * 3. Text-based Aspen PDF stream summary tables extracted via pdfjs-dist
 *
 * 100% offline, zero DOM dependencies (directly unit-tested via node:test).
 */

import type { StreamData } from '../types';
import {
  normalizeMassFlowToKgH,
  normalizeMoleFlowToKmolH,
  normalizePresToBar,
  normalizeTempToC,
} from './aspenInpParser';

export interface ParsedStreamTableEntry {
  streamNo: string;
  name?: string;
  phase?: StreamData['phase'];
  temperatureC?: number | null;
  pressureBar?: number | null;
  massFlowKgH?: number | null;
  moleFlowKmolH?: number | null;
  vaporFraction?: number | null;
  compositionSummary?: string;
}

export interface StreamTableParseResult {
  streams: ParsedStreamTableEntry[];
  format: 'column-oriented' | 'row-oriented' | 'pdf-text';
  warnings: string[];
}

type RawCell = string | number | boolean | Date | null | undefined;

function cellStr(v: RawCell): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString();
  return String(v).trim();
}

function cellNum(v: RawCell): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = cellStr(v).replace(/,/g, '');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function extractUnitHint(label: string): string | undefined {
  const m = label.match(/[([<]\s*([^)\]>]+)\s*[)\]>]/);
  return m ? m[1].trim() : undefined;
}

function inferPhaseFromVfrac(vf: number | null): StreamData['phase'] | undefined {
  if (vf === null || !Number.isFinite(vf)) return undefined;
  if (vf >= 0.999) return 'Vapor';
  if (vf <= 0.001) return 'Liquid';
  return 'Two-Phase';
}

function classifyPropertyRow(
  label: string
): 'temp' | 'pres' | 'massFlow' | 'moleFlow' | 'vfrac' | 'phase' | 'comp' | null {
  const low = label.toLowerCase();
  if (/\btemp(?:erature)?\b/.test(low)) return 'temp';
  if (/\bpres(?:sure)?\b/.test(low)) return 'pres';
  if (/\bmass[\s_-]*flow\b|\bmass[\s_-]*rate\b/.test(low)) return 'massFlow';
  if (/\bmol(?:e|ar)[\s_-]*flow\b|\bmol(?:e|ar)[\s_-]*rate\b/.test(low)) return 'moleFlow';
  if (/\bvap(?:or|our)[\s_-]*frac(?:tion)?\b|\bvfrac\b/.test(low)) return 'vfrac';
  if (/\bphase\b/.test(low)) return 'phase';
  if (/\b(?:mole|mass)[\s_-]*frac\b|\bcomposition\b/.test(low)) return 'comp';
  return null;
}

/**
 * Simple RFC-4180 CSV parser (handles quoted cells and commas inside quotes).
 */
export function parseCsvMatrix(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const text = csvText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

/**
 * Parse a 2D spreadsheet matrix from Aspen Plus / Aspen HYSYS (.xlsx or .csv)
 * into normalized stream entries.
 */
export function parseAspenStreamTableMatrix(rawRows: RawCell[][]): StreamTableParseResult {
  const rows = rawRows.filter((r) => Array.isArray(r) && r.some((c) => cellStr(c).length > 0));
  const warnings: string[] = [];
  if (rows.length < 2) {
    throw new Error('Stream table requires at least a header row and one data row.');
  }

  // Detect whether properties are in column 0 (column-oriented Aspen H&MB) or across row 0 (row-oriented)
  let row0PropHits = 0;
  for (const c of rows[0]) {
    if (classifyPropertyRow(cellStr(c)) !== null) row0PropHits++;
  }

  let col0PropHits = 0;
  for (let r = 1; r < Math.min(rows.length, 40); r++) {
    if (classifyPropertyRow(cellStr(rows[r][0])) !== null) col0PropHits++;
  }

  if (col0PropHits >= 2 && col0PropHits >= row0PropHits) {
    // Column-oriented Aspen / HYSYS stream summary matrix
    // Find the header row containing stream IDs (first non-empty row before property rows)
    let headerRowIdx = 0;
    for (let r = 0; r < Math.min(rows.length, 10); r++) {
      const first = cellStr(rows[r][0]).toLowerCase();
      if (
        first === '' ||
        first.includes('stream') ||
        first.includes('name') ||
        first.includes('property') ||
        first.includes('material')
      ) {
        headerRowIdx = r;
        break;
      }
    }

    const headerRow = rows[headerRowIdx];
    const hasUnitsCol =
      headerRow.length >= 3 &&
      /^units?$/i.test(cellStr(headerRow[1]));
    const firstStreamCol = hasUnitsCol ? 2 : 1;

    const entries: ParsedStreamTableEntry[] = [];
    const colToIdx = new Map<number, number>();
    for (let c = firstStreamCol; c < headerRow.length; c++) {
      const sid = cellStr(headerRow[c]);
      if (!sid || /^units?$/i.test(sid)) continue;
      colToIdx.set(c, entries.length);
      entries.push({ streamNo: sid, name: sid });
    }

    if (entries.length === 0) {
      throw new Error('Could not find stream IDs in the header row of the Aspen stream table.');
    }

    const compsByStream: Array<Array<string>> = entries.map(() => []);

    for (let r = headerRowIdx + 1; r < rows.length; r++) {
      const label = cellStr(rows[r][0]);
      if (!label) continue;
      const prop = classifyPropertyRow(label);
      const unitCell = hasUnitsCol ? cellStr(rows[r][1]) : '';
      const unit = unitCell || extractUnitHint(label);

      for (const [colIdx, entryIdx] of colToIdx.entries()) {
        const rawVal = rows[r][colIdx];
        const entry = entries[entryIdx];
        if (prop === 'temp') {
          const v = cellNum(rawVal);
          if (v !== null) entry.temperatureC = normalizeTempToC(v, unit);
        } else if (prop === 'pres') {
          const v = cellNum(rawVal);
          if (v !== null) entry.pressureBar = normalizePresToBar(v, unit);
        } else if (prop === 'massFlow') {
          const v = cellNum(rawVal);
          if (v !== null) entry.massFlowKgH = normalizeMassFlowToKgH(v, unit);
        } else if (prop === 'moleFlow') {
          const v = cellNum(rawVal);
          if (v !== null) entry.moleFlowKmolH = normalizeMoleFlowToKmolH(v, unit);
        } else if (prop === 'vfrac') {
          const v = cellNum(rawVal);
          if (v !== null) {
            entry.vaporFraction = Number(Math.max(0, Math.min(1, v)).toFixed(4));
            entry.phase = inferPhaseFromVfrac(entry.vaporFraction);
          }
        } else if (prop === 'phase') {
          const p = cellStr(rawVal).toLowerCase();
          if (p.includes('vap') || p.includes('gas')) entry.phase = 'Vapor';
          else if (p.includes('two') || p.includes('mix')) entry.phase = 'Two-Phase';
          else if (p.includes('solid')) entry.phase = 'Solid';
          else if (p.includes('liq')) entry.phase = 'Liquid';
        } else if (prop === 'comp') {
          const s = cellStr(rawVal);
          if (s) entry.compositionSummary = s;
        } else if (/^(?:mole|mass)\s*frac/i.test(label) || label.includes(':')) {
          const v = cellNum(rawVal);
          if (v !== null && v > 0 && v <= 1.0001) {
            const compName = label.replace(/^(?:mole|mass)\s*frac\s*[-:]?\s*/i, '').trim();
            if (compName) compsByStream[entryIdx].push(`${compName}:${(v * 100).toFixed(0)}%`);
          }
        }
      }
    }

    entries.forEach((e, idx) => {
      if (!e.compositionSummary && compsByStream[idx].length > 0) {
        e.compositionSummary = compsByStream[idx].join(', ');
      }
    });

    return { streams: entries, format: 'column-oriented', warnings };
  }

  // Row-oriented stream summary table
  const headers = rows[0].map((c) => cellStr(c));
  const streamCol = headers.findIndex((h) => /stream|id|tag/i.test(h));
  const nameCol = headers.findIndex((h, idx) => idx !== streamCol && /name|desc/i.test(h));
  const tempCol = headers.findIndex((h) => classifyPropertyRow(h) === 'temp');
  const presCol = headers.findIndex((h) => classifyPropertyRow(h) === 'pres');
  const massCol = headers.findIndex((h) => classifyPropertyRow(h) === 'massFlow');
  const moleCol = headers.findIndex((h) => classifyPropertyRow(h) === 'moleFlow');
  const vfracCol = headers.findIndex((h) => classifyPropertyRow(h) === 'vfrac');
  const phaseCol = headers.findIndex((h) => classifyPropertyRow(h) === 'phase');
  const compCol = headers.findIndex((h) => classifyPropertyRow(h) === 'comp');

  if (streamCol < 0 && tempCol < 0 && massCol < 0 && moleCol < 0) {
    throw new Error(
      'Unrecognized stream table format. Expected Aspen/HYSYS stream columns or Temperature/Pressure/Mass Flow headers.'
    );
  }

  const effectiveStreamCol = streamCol >= 0 ? streamCol : 0;
  const streams: ParsedStreamTableEntry[] = [];

  for (let r = 1; r < rows.length; r++) {
    const sid = cellStr(rows[r][effectiveStreamCol]);
    if (!sid) continue;
    const entry: ParsedStreamTableEntry = {
      streamNo: sid,
      name: nameCol >= 0 ? cellStr(rows[r][nameCol]) || sid : sid,
    };
    if (tempCol >= 0) {
      const v = cellNum(rows[r][tempCol]);
      if (v !== null) entry.temperatureC = normalizeTempToC(v, extractUnitHint(headers[tempCol]));
    }
    if (presCol >= 0) {
      const v = cellNum(rows[r][presCol]);
      if (v !== null) entry.pressureBar = normalizePresToBar(v, extractUnitHint(headers[presCol]));
    }
    if (massCol >= 0) {
      const v = cellNum(rows[r][massCol]);
      if (v !== null) entry.massFlowKgH = normalizeMassFlowToKgH(v, extractUnitHint(headers[massCol]));
    }
    if (moleCol >= 0) {
      const v = cellNum(rows[r][moleCol]);
      if (v !== null) entry.moleFlowKmolH = normalizeMoleFlowToKmolH(v, extractUnitHint(headers[moleCol]));
    }
    if (vfracCol >= 0) {
      const v = cellNum(rows[r][vfracCol]);
      if (v !== null) {
        entry.vaporFraction = Number(Math.max(0, Math.min(1, v)).toFixed(4));
        entry.phase = inferPhaseFromVfrac(entry.vaporFraction);
      }
    }
    if (phaseCol >= 0) {
      const p = cellStr(rows[r][phaseCol]).toLowerCase();
      if (p.includes('vap') || p.includes('gas')) entry.phase = 'Vapor';
      else if (p.includes('two') || p.includes('mix')) entry.phase = 'Two-Phase';
      else if (p.includes('solid')) entry.phase = 'Solid';
      else if (p.includes('liq')) entry.phase = 'Liquid';
    }
    if (compCol >= 0) {
      const c = cellStr(rows[r][compCol]);
      if (c) entry.compositionSummary = c;
    }
    streams.push(entry);
  }

  return { streams, format: 'row-oriented', warnings };
}

/**
 * Extract stream table data from whitespace-separated text lines of an Aspen PDF report.
 */
export function parseAspenPdfTextToStreams(lines: string[]): StreamTableParseResult {
  const cleaned = lines.map((l) => l.trim()).filter(Boolean);
  const warnings: string[] = [];

  // Look for a header line starting with "Stream" / "Stream ID" followed by stream names
  let headerIdx = -1;
  let streamIds: string[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const line = cleaned[i];
    if (/^(?:stream(?:\s+id|\s+name)?|material\s+streams?)\b/i.test(line)) {
      const rest = line.replace(/^(?:stream(?:\s+id|\s+name)?|material\s+streams?)\s*(?:units?)?\s*/i, '');
      const toks = rest.split(/\s+/).filter((t) => /^[A-Za-z0-9_.-]+$/.test(t) && !/^units?$/i.test(t));
      if (toks.length >= 1) {
        headerIdx = i;
        streamIds = toks;
        break;
      }
    }
  }

  if (headerIdx < 0 || streamIds.length === 0) {
    return {
      streams: [],
      format: 'pdf-text',
      warnings: ['No structured Aspen stream summary table detected in PDF text (loaded as visual P&ID underlay).'],
    };
  }

  const entries: ParsedStreamTableEntry[] = streamIds.map((id) => ({ streamNo: id, name: id }));

  for (let i = headerIdx + 1; i < cleaned.length; i++) {
    const line = cleaned[i];
    const prop = classifyPropertyRow(line);
    if (!prop) continue;
    const nums = line.match(/[-+]?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?/g);
    if (!nums || nums.length === 0) continue;
    const unit = extractUnitHint(line) ?? (line.match(/\b(C|K|F|bar|atm|psia?|kPa|kg\/hr?|lb\/hr?|kmol\/hr?|lbmol\/hr?)\b/i)?.[1]);

    for (let j = 0; j < Math.min(entries.length, nums.length); j++) {
      const val = Number(nums[j]);
      if (!Number.isFinite(val)) continue;
      if (prop === 'temp') entries[j].temperatureC = normalizeTempToC(val, unit);
      else if (prop === 'pres') entries[j].pressureBar = normalizePresToBar(val, unit);
      else if (prop === 'massFlow') entries[j].massFlowKgH = normalizeMassFlowToKgH(val, unit);
      else if (prop === 'moleFlow') entries[j].moleFlowKmolH = normalizeMoleFlowToKmolH(val, unit);
      else if (prop === 'vfrac') {
        const vf = Number(Math.max(0, Math.min(1, val)).toFixed(4));
        entries[j].vaporFraction = vf;
        entries[j].phase = inferPhaseFromVfrac(vf);
      }
    }
  }

  const populated = entries.filter(
    (e) =>
      e.temperatureC !== undefined ||
      e.pressureBar !== undefined ||
      e.massFlowKgH !== undefined ||
      e.moleFlowKmolH !== undefined
  );

  return {
    streams: populated,
    format: 'pdf-text',
    warnings,
  };
}
