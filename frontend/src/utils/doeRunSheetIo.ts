/**
 * Pure-TypeScript Multi-Response DOE Run-Sheet Exporter & Re-Importer (.csv / .xlsx).
 *
 * Supports both single-response and multi-response (2+ competing responses) DOE matrices,
 * gracefully handling missing/failed lab runs (blank, NA, N/A, -, null) without crashing.
 */

import type { DOEFactorSpec, DOERunRow, MultiResponseSpec } from '../types';
import { tableToSafeCsv, type TableCell } from './tableExport';

const MISSING_TOKENS = new Set(['', 'na', 'n/a', 'null', 'none', 'nan', '-', '—']);

export interface DoeRunSheetParseResult {
  runs: DOERunRow[];
  matchedResponses: string[];
  missingResponseCount: number;
}

function naturalToCoded(val: number, f: DOEFactorSpec): number {
  const mid = (f.low + f.high) / 2;
  const half = (f.high - f.low) / 2;
  if (Math.abs(half) < 1e-12) return 0;
  return Number(((val - mid) / half).toFixed(4));
}

function cellText(v: unknown): string {
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

export function buildDoeRunSheetTable(
  factors: DOEFactorSpec[],
  runs: DOERunRow[],
  responseName: string,
  multiResponses: MultiResponseSpec[]
): { headers: string[]; rows: Array<Array<string | number>> } {
  const isMulti = multiResponses.length >= 2;
  const headers: string[] = [
    'StdOrder',
    'RunOrder',
    'PointType',
    ...factors.map((f) => `${f.id}_${f.name}${f.units ? ` (${f.units})` : ''}`),
    ...(isMulti ? multiResponses.map((s) => s.name) : [responseName]),
  ];

  const rows: Array<Array<string | number>> = runs.map((r) => [
    r.std_order,
    r.run_order,
    r.point_type,
    ...factors.map((f) => {
      const v = r.natural[f.id];
      return typeof v === 'number' && Number.isFinite(v) ? v : '';
    }),
    ...(isMulti
      ? multiResponses.map((s) => {
          const v = r.responses?.[s.id];
          return typeof v === 'number' && Number.isFinite(v) ? v : '';
        })
      : [typeof r.response === 'number' && Number.isFinite(r.response) ? r.response : '']),
  ]);

  return { headers, rows };
}

export function buildDoeRunSheetCsv(
  factors: DOEFactorSpec[],
  runs: DOERunRow[],
  responseName: string,
  multiResponses: MultiResponseSpec[]
): string {
  const { headers, rows } = buildDoeRunSheetTable(factors, runs, responseName, multiResponses);
  return tableToSafeCsv(headers, rows as TableCell[][]);
}

export function parseDoeRunSheetMatrix(
  rawRows: unknown[][],
  factors: DOEFactorSpec[],
  responseName: string,
  multiResponses: MultiResponseSpec[]
): DoeRunSheetParseResult {
  const rows = rawRows
    .map((r) => (Array.isArray(r) ? r.map(cellText) : []))
    .filter((r) => r.some((c) => c.length > 0));

  if (rows.length < 2) {
    throw new Error('Run sheet must include a header row and at least one experimental run row.');
  }

  const headers = rows[0];
  const lowerHeaders = headers.map((h) => h.toLowerCase());

  const stdCol = lowerHeaders.findIndex((h) => h === 'stdorder' || h === 'std' || h === 'std_order');
  const runCol = lowerHeaders.findIndex((h) => h === 'runorder' || h === 'run' || h === 'run_order');
  const typeCol = lowerHeaders.findIndex((h) => h === 'pointtype' || h === 'point_type' || h === 'type');

  const usedCols = new Set<number>([stdCol, runCol, typeCol].filter((i) => i >= 0));
  const factorCols: Record<string, number> = {};
  const missingFactors: string[] = [];

  for (const f of factors) {
    const fid = f.id.toLowerCase();
    const fname = f.name.toLowerCase();
    const baseName = f.name.split('(')[0].trim().toLowerCase();
    const exportedHeader = `${f.id}_${f.name}${f.units ? ` (${f.units})` : ''}`.toLowerCase();

    const colIdx = lowerHeaders.findIndex((h, idx) => {
      if (usedCols.has(idx)) return false;
      return (
        h === exportedHeader ||
        h === fid ||
        h === fname ||
        h.startsWith(`${fid}_`) ||
        h.startsWith(`${fid}:`) ||
        (baseName.length >= 2 && h.includes(baseName))
      );
    });

    if (colIdx < 0) {
      missingFactors.push(`${f.id} (${f.name})`);
    } else {
      factorCols[f.id] = colIdx;
      usedCols.add(colIdx);
    }
  }

  if (missingFactors.length > 0) {
    throw new Error(
      `Run sheet is missing columns matching current factors: ${missingFactors.join(', ')}.`
    );
  }

  const isMulti = multiResponses.length >= 2;
  const multiRespCols: Array<{ spec: MultiResponseSpec; colIdx: number }> = [];
  let singleRespCol = -1;
  const matchedResponses: string[] = [];

  if (isMulti) {
    for (const spec of multiResponses) {
      const sName = spec.name.trim().toLowerCase();
      const sBase = spec.name.split('(')[0].trim().toLowerCase();
      const sId = spec.id.trim().toLowerCase();
      const colIdx = lowerHeaders.findIndex((h, idx) => {
        if (usedCols.has(idx)) return false;
        return (
          h === sName ||
          h === sId ||
          (sBase.length >= 2 && h.includes(sBase))
        );
      });
      if (colIdx >= 0) {
        multiRespCols.push({ spec, colIdx });
        usedCols.add(colIdx);
        matchedResponses.push(spec.name);
      }
    }
    // Positional fallback for any remaining unmatched multi-response specs
    const remainingCols = headers.map((_, idx) => idx).filter((idx) => !usedCols.has(idx));
    const unmatchedSpecs = multiResponses.filter(
      (s) => !multiRespCols.some((m) => m.spec.id === s.id)
    );
    for (let i = 0; i < Math.min(remainingCols.length, unmatchedSpecs.length); i++) {
      multiRespCols.push({ spec: unmatchedSpecs[i], colIdx: remainingCols[i] });
      usedCols.add(remainingCols[i]);
      matchedResponses.push(unmatchedSpecs[i].name);
    }
  } else {
    const respLower = responseName.trim().toLowerCase();
    singleRespCol = lowerHeaders.findIndex(
      (h, idx) =>
        !usedCols.has(idx) &&
        (h === respLower ||
          (respLower.length > 0 && h.includes(respLower)) ||
          h === 'response' ||
          h === 'y')
    );
    if (singleRespCol < 0) {
      const remaining = headers.map((_, idx) => idx).filter((idx) => !usedCols.has(idx));
      if (remaining.length === 1) {
        singleRespCol = remaining[0];
      }
    }
    if (singleRespCol >= 0) {
      matchedResponses.push(headers[singleRespCol] || responseName);
    }
  }

  const parsedRuns: DOERunRow[] = [];
  let missingResponseCount = 0;

  const parseOptionalResp = (raw: string, rowNum: number, label: string): number | null => {
    const clean = raw.trim();
    if (MISSING_TOKENS.has(clean.toLowerCase())) {
      missingResponseCount++;
      return null;
    }
    const num = Number(clean.replace(/,/g, ''));
    if (!Number.isFinite(num)) {
      throw new Error(`Row ${rowNum}: invalid numeric value "${clean}" for response "${label}".`);
    }
    return num;
  };

  for (let rIdx = 1; rIdx < rows.length; rIdx++) {
    const cells = rows[rIdx];
    const natural: Record<string, number> = {};
    const coded: Record<string, number> = {};

    for (const f of factors) {
      const rawVal = cells[factorCols[f.id]] ?? '';
      const numVal = Number(rawVal.replace(/,/g, ''));
      if (rawVal === '' || !Number.isFinite(numVal)) {
        throw new Error(`Row ${rIdx + 1}: invalid numeric value "${rawVal}" for factor ${f.id}.`);
      }
      natural[f.id] = numVal;
      coded[f.id] = naturalToCoded(numVal, f);
    }

    let responseVal: number | null = null;
    let responsesMap: Record<string, number | null> | undefined;

    if (isMulti) {
      responsesMap = {};
      for (const spec of multiResponses) {
        responsesMap[spec.id] = null;
      }
      for (const { spec, colIdx } of multiRespCols) {
        responsesMap[spec.id] = parseOptionalResp(cells[colIdx] ?? '', rIdx + 1, spec.name);
      }
      responseVal = responsesMap[multiResponses[0].id] ?? null;
    } else if (singleRespCol >= 0) {
      responseVal = parseOptionalResp(cells[singleRespCol] ?? '', rIdx + 1, responseName);
    }

    const parsedStd = stdCol >= 0 ? Number(cells[stdCol]) : NaN;
    const parsedRun = runCol >= 0 ? Number(cells[runCol]) : NaN;
    const rawType = typeCol >= 0 ? (cells[typeCol] ?? '').toLowerCase() : '';
    let pointType: 'Corner' | 'Axial' | 'Center';
    if (rawType.includes('center')) {
      pointType = 'Center';
    } else if (rawType.includes('axial') || rawType.includes('star')) {
      pointType = 'Axial';
    } else if (rawType.includes('corner') || rawType.includes('fact')) {
      pointType = 'Corner';
    } else {
      const codedVals = Object.values(coded);
      if (codedVals.every((v) => Math.abs(v) < 1e-3)) {
        pointType = 'Center';
      } else if (codedVals.some((v) => Math.abs(v) > 1.05)) {
        pointType = 'Axial';
      } else {
        pointType = 'Corner';
      }
    }

    parsedRuns.push({
      std_order: Number.isFinite(parsedStd) && parsedStd > 0 ? Math.round(parsedStd) : rIdx,
      run_order: Number.isFinite(parsedRun) && parsedRun > 0 ? Math.round(parsedRun) : rIdx,
      point_type: pointType,
      coded,
      natural,
      response: responseVal,
      ...(responsesMap ? { responses: responsesMap } : {}),
    });
  }

  if (parsedRuns.length === 0) {
    throw new Error('No valid experimental runs found in run sheet.');
  }

  return {
    runs: parsedRuns,
    matchedResponses,
    missingResponseCount,
  };
}
