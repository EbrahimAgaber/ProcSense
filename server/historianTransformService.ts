import { ValidationError } from './errors.ts';
import type { CellValue, TabularDataset } from './types.ts';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_MERGED_ROWS = 250_000;
const MAX_MERGED_COLS = 500;
const MAX_RESAMPLE_BUCKETS = 100_000;

export type FilterOperator = '>' | '>=' | '<' | '<=' | '==' | '!=';
export type OutlierAction = 'clip' | 'null' | 'drop_rows';
export type ResampleAggregation = 'mean' | 'median' | 'last' | 'min' | 'max';
export type ResampleFillMode = 'none' | 'ffill' | 'linear';
export type MergeMode = 'columns_by_time' | 'columns_by_row' | 'append_rows';

export interface ParsedTimeAxis {
  value: number;
  isIsoDate: boolean;
}

/**
 * Parse a historian timestamp cell into a numeric axis coordinate.
 * - Numeric values or numeric strings remain in their native axis units (e.g. elapsed minutes or seconds).
 * - ISO / date-like strings parse to UTC epoch seconds (`isIsoDate = true`).
 */
export function parseTimeAxisValue(raw: CellValue): ParsedTimeAxis | null {
  if (raw === null || raw === undefined || typeof raw === 'boolean') return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? { value: raw, isIsoDate: false } : null;
  }
  const s = String(raw).trim();
  if (!s) return null;
  const asNum = Number(s);
  if (Number.isFinite(asNum)) {
    return { value: asNum, isIsoDate: false };
  }
  if (/[-/:T]/.test(s)) {
    const ms = Date.parse(s);
    if (Number.isFinite(ms)) {
      return { value: ms / 1000, isIsoDate: true };
    }
  }
  return null;
}

function isNumericColumn(table: TabularDataset, col: string): boolean {
  let numCount = 0;
  let nonNull = 0;
  for (const row of table.rows) {
    const v = row[col];
    if (v === null || v === undefined || v === '') continue;
    nonNull++;
    if (typeof v === 'number' && Number.isFinite(v)) numCount++;
  }
  return nonNull > 0 && numCount / nonNull >= 0.6;
}

function evaluateRowCondition(
  raw: CellValue,
  op: FilterOperator,
  targetRaw: string
): boolean {
  if (raw === null || raw === undefined || raw === '') {
    return op === '!=' ? targetRaw.trim() !== '' : false;
  }
  const targetTrim = targetRaw.trim();
  const numVal = typeof raw === 'number' ? raw : Number(raw);
  const numTarget = Number(targetTrim);
  const bothNumeric =
    targetTrim !== '' &&
    typeof raw !== 'boolean' &&
    Number.isFinite(numVal) &&
    Number.isFinite(numTarget);

  if (bothNumeric) {
    switch (op) {
      case '>':
        return numVal > numTarget;
      case '>=':
        return numVal >= numTarget;
      case '<':
        return numVal < numTarget;
      case '<=':
        return numVal <= numTarget;
      case '==':
        return Math.abs(numVal - numTarget) <= 1e-9;
      case '!=':
        return Math.abs(numVal - numTarget) > 1e-9;
    }
  }

  const left = String(raw).trim().toLowerCase();
  const right = targetTrim.toLowerCase();
  switch (op) {
    case '==':
      return left === right;
    case '!=':
      return left !== right;
    case '>':
      return left > right;
    case '>=':
      return left >= right;
    case '<':
      return left < right;
    case '<=':
      return left <= right;
  }
}

export interface FilterAndDespikeOptions {
  conditionColumn?: string | null;
  conditionOp?: FilterOperator;
  conditionValue?: string | null;
  trimOutliersSigma?: number | null;
  outlierAction?: OutlierAction;
  columns?: string[] | null;
}

export interface FilterAndDespikeSummary {
  originalRows: number;
  remainingRows: number;
  rowsRemoved: number;
  outliersHandled: number;
}

export function filterAndDespikeDatasetTable(
  table: TabularDataset,
  opts: FilterAndDespikeOptions
): { table: TabularDataset; summary: FilterAndDespikeSummary } {
  const originalRows = table.rows.length;
  if (originalRows === 0) {
    throw new ValidationError('Dataset is empty.');
  }

  let workingRows: Record<string, CellValue>[] = table.rows.map((r) => ({ ...r }));

  // 1. Shutdown / operating regime condition filter
  if (opts.conditionColumn) {
    if (!table.columns.includes(opts.conditionColumn)) {
      throw new ValidationError(`Filter column '${opts.conditionColumn}' not found in dataset.`);
    }
    const op: FilterOperator = opts.conditionOp ?? '>';
    const valStr = opts.conditionValue ?? '';
    workingRows = workingRows.filter((row) =>
      evaluateRowCondition(row[opts.conditionColumn!], op, valStr)
    );
    if (workingRows.length === 0) {
      throw new ValidationError(
        `Regime filter '${opts.conditionColumn} ${op} ${valStr}' removed all ${originalRows} rows. Loosen the threshold.`
      );
    }
  }

  // 2. ±σ Outlier Despiking across selected or all numeric columns
  let outliersHandled = 0;
  if (opts.trimOutliersSigma !== undefined && opts.trimOutliersSigma !== null) {
    const sigma = opts.trimOutliersSigma;
    if (!Number.isFinite(sigma) || sigma < 1.5 || sigma > 10) {
      throw new ValidationError('Outlier sigma threshold must be between 1.5 and 10.');
    }
    const action: OutlierAction = opts.outlierAction ?? 'clip';
    const targetCols =
      opts.columns && opts.columns.length > 0
        ? opts.columns.filter((c) => table.columns.includes(c))
        : table.columns.filter((c) => isNumericColumn({ columns: table.columns, rows: workingRows }, c));

    const bounds = new Map<string, { lo: number; hi: number }>();
    for (const col of targetCols) {
      const vals: number[] = [];
      for (const r of workingRows) {
        const v = r[col];
        if (typeof v === 'number' && Number.isFinite(v)) vals.push(v);
      }
      if (vals.length < 3) continue;
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      const variance =
        vals.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / Math.max(1, vals.length - 1);
      const std = Math.sqrt(variance);
      if (std <= 1e-12) continue;
      bounds.set(col, { lo: mean - sigma * std, hi: mean + sigma * std });
    }

    if (action === 'drop_rows') {
      const kept: Record<string, CellValue>[] = [];
      for (const row of workingRows) {
        let isOutlierRow = false;
        for (const [col, b] of bounds.entries()) {
          const v = row[col];
          if (typeof v === 'number' && Number.isFinite(v) && (v < b.lo || v > b.hi)) {
            isOutlierRow = true;
            outliersHandled++;
            break;
          }
        }
        if (!isOutlierRow) kept.push(row);
      }
      if (kept.length === 0) {
        throw new ValidationError('Outlier despiking removed all remaining rows.');
      }
      workingRows = kept;
    } else {
      for (const row of workingRows) {
        for (const [col, b] of bounds.entries()) {
          const v = row[col];
          if (typeof v === 'number' && Number.isFinite(v)) {
            if (v < b.lo || v > b.hi) {
              outliersHandled++;
              row[col] = action === 'null' ? null : Number(Math.max(b.lo, Math.min(b.hi, v)).toFixed(6));
            }
          }
        }
      }
    }
  }

  return {
    table: {
      columns: [...table.columns],
      rows: workingRows,
      badQualityCounts: table.badQualityCounts ? { ...table.badQualityCounts } : undefined,
    },
    summary: {
      originalRows,
      remainingRows: workingRows.length,
      rowsRemoved: originalRows - workingRows.length,
      outliersHandled,
    },
  };
}

function aggregateNumbers(vals: number[], mode: ResampleAggregation): number | null {
  if (vals.length === 0) return null;
  switch (mode) {
    case 'mean':
      return vals.reduce((a, b) => a + b, 0) / vals.length;
    case 'last':
      return vals[vals.length - 1];
    case 'min':
      return Math.min(...vals);
    case 'max':
      return Math.max(...vals);
    case 'median': {
      const sorted = [...vals].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    }
  }
}

export interface ResampleDatasetOptions {
  timeColumn: string;
  interval: number;
  aggregation: ResampleAggregation;
  fillMode: ResampleFillMode;
}

export interface ResampleDatasetSummary {
  originalRows: number;
  resampledRows: number;
  filledCells: number;
  isIsoAxis: boolean;
}

export function resampleDatasetTable(
  table: TabularDataset,
  opts: ResampleDatasetOptions
): { table: TabularDataset; summary: ResampleDatasetSummary } {
  if (!table.columns.includes(opts.timeColumn)) {
    throw new ValidationError(`Time column '${opts.timeColumn}' not found in dataset.`);
  }
  if (!Number.isFinite(opts.interval) || opts.interval <= 0) {
    throw new ValidationError('Resampling interval must be a positive number.');
  }

  const parsedEntries: Array<{ t: number; isIso: boolean; row: Record<string, CellValue> }> = [];
  let isoCount = 0;
  for (const row of table.rows) {
    const parsed = parseTimeAxisValue(row[opts.timeColumn]);
    if (!parsed) continue;
    if (parsed.isIsoDate) isoCount++;
    parsedEntries.push({ t: parsed.value, isIso: parsed.isIsoDate, row });
  }
  if (parsedEntries.length < 2) {
    throw new ValidationError(
      `Time column '${opts.timeColumn}' must contain at least 2 valid numeric or ISO timestamp values.`
    );
  }
  parsedEntries.sort((a, b) => a.t - b.t);
  const isIsoAxis = isoCount >= parsedEntries.length / 2;

  const tMin = parsedEntries[0].t;
  const tMax = parsedEntries[parsedEntries.length - 1].t;
  const startOrigin = isIsoAxis ? Math.floor(tMin / opts.interval) * opts.interval : tMin;
  const spanBuckets = Math.floor((tMax - startOrigin) / opts.interval) + 1;
  if (spanBuckets > MAX_RESAMPLE_BUCKETS) {
    throw new ValidationError(
      `Requested interval produces ${spanBuckets.toLocaleString()} buckets (max ${MAX_RESAMPLE_BUCKETS.toLocaleString()}). Increase the interval.`
    );
  }

  const bucketMap = new Map<number, Array<Record<string, CellValue>>>();
  for (const entry of parsedEntries) {
    const idx = Math.max(0, Math.floor((entry.t - startOrigin + 1e-9) / opts.interval));
    const list = bucketMap.get(idx);
    if (list) list.push(entry.row);
    else bucketMap.set(idx, [entry.row]);
  }

  const numericCols = new Set(
    table.columns.filter((c) => c !== opts.timeColumn && isNumericColumn(table, c))
  );

  // Build uniform grid when filling gaps, or only occupied buckets when fillMode === 'none'
  const bucketIndices: number[] =
    opts.fillMode === 'none'
      ? Array.from(bucketMap.keys()).sort((a, b) => a - b)
      : Array.from({ length: spanBuckets }, (_, i) => i);

  const outRows: Record<string, CellValue>[] = [];
  for (const bIdx of bucketIndices) {
    const bucketRows = bucketMap.get(bIdx) ?? [];
    const bucketT = startOrigin + bIdx * opts.interval;
    const outRow: Record<string, CellValue> = {};
    outRow[opts.timeColumn] = isIsoAxis
      ? new Date(Math.round(bucketT * 1000)).toISOString()
      : Number(bucketT.toFixed(6));

    for (const col of table.columns) {
      if (col === opts.timeColumn) continue;
      if (numericCols.has(col)) {
        const nums: number[] = [];
        for (const r of bucketRows) {
          const v = r[col];
          if (typeof v === 'number' && Number.isFinite(v)) nums.push(v);
        }
        const agg = aggregateNumbers(nums, opts.aggregation);
        outRow[col] = agg === null ? null : Number(agg.toFixed(6));
      } else {
        let lastVal: CellValue = null;
        for (const r of bucketRows) {
          const v = r[col];
          if (v !== null && v !== undefined && v !== '') lastVal = v;
        }
        outRow[col] = lastVal;
      }
    }
    outRows.push(outRow);
  }

  // Gap filling across resampled uniform grid
  let filledCells = 0;
  if (opts.fillMode !== 'none' && outRows.length > 1) {
    for (const col of table.columns) {
      if (col === opts.timeColumn) continue;
      if (numericCols.has(col) && opts.fillMode === 'linear') {
        const known: Array<{ idx: number; val: number }> = [];
        for (let i = 0; i < outRows.length; i++) {
          const v = outRows[i][col];
          if (typeof v === 'number' && Number.isFinite(v)) {
            known.push({ idx: i, val: v });
          }
        }
        if (known.length >= 2) {
          for (let k = 0; k < known.length - 1; k++) {
            const a = known[k];
            const b = known[k + 1];
            const gap = b.idx - a.idx;
            if (gap <= 1) continue;
            for (let i = a.idx + 1; i < b.idx; i++) {
              const frac = (i - a.idx) / gap;
              outRows[i][col] = Number((a.val + frac * (b.val - a.val)).toFixed(6));
              filledCells++;
            }
          }
        }
      } else {
        // Forward-fill for both 'ffill' and non-numeric columns in 'linear'
        let prev: CellValue = null;
        for (let i = 0; i < outRows.length; i++) {
          const v = outRows[i][col];
          if (v !== null && v !== undefined && v !== '') {
            prev = v;
          } else if (prev !== null) {
            outRows[i][col] = prev;
            filledCells++;
          }
        }
      }
    }
  }

  return {
    table: {
      columns: [...table.columns],
      rows: outRows,
    },
    summary: {
      originalRows: table.rows.length,
      resampledRows: outRows.length,
      filledCells,
      isIsoAxis,
    },
  };
}

function makeUniqueColumnName(base: string, existing: Set<string>, suffix: string): string {
  const safeBase = FORBIDDEN_KEYS.has(base) ? `col_${base}` : base;
  if (!existing.has(safeBase)) return safeBase;
  let candidate = `${safeBase}${suffix}`;
  let idx = 2;
  while (existing.has(candidate) || FORBIDDEN_KEYS.has(candidate)) {
    candidate = `${safeBase}${suffix}_${idx}`;
    idx++;
  }
  return candidate;
}

export interface MergeDatasetOptions {
  mode: MergeMode;
  primaryTimeCol?: string | null;
  secondaryTimeCol?: string | null;
  tolerance?: number | null;
  suffix?: string;
}

export interface MergeDatasetSummary {
  primaryRows: number;
  secondaryRows: number;
  mergedRows: number;
  matchedRows: number;
  addedColumns: number;
}

export function mergeDatasetTables(
  primary: TabularDataset,
  secondary: TabularDataset,
  opts: MergeDatasetOptions
): { table: TabularDataset; summary: MergeDatasetSummary } {
  if (primary.rows.length === 0) {
    throw new ValidationError('Primary dataset is empty.');
  }
  if (secondary.rows.length === 0) {
    throw new ValidationError('Secondary file to merge is empty.');
  }
  const suffix = (opts.suffix && opts.suffix.trim()) || '_2';

  if (opts.mode === 'append_rows') {
    const mergedCols = [...primary.columns];
    const colSet = new Set(mergedCols);
    let addedColumns = 0;
    for (const c of secondary.columns) {
      if (FORBIDDEN_KEYS.has(c)) continue;
      if (!colSet.has(c)) {
        colSet.add(c);
        mergedCols.push(c);
        addedColumns++;
      }
    }
    if (mergedCols.length > MAX_MERGED_COLS) {
      throw new ValidationError(`Merged column count exceeds limit of ${MAX_MERGED_COLS}.`);
    }
    const totalRows = primary.rows.length + secondary.rows.length;
    if (totalRows > MAX_MERGED_ROWS) {
      throw new ValidationError(`Merged row count exceeds limit of ${MAX_MERGED_ROWS.toLocaleString()}.`);
    }
    const outRows: Record<string, CellValue>[] = [];
    for (const r of primary.rows) {
      const next: Record<string, CellValue> = {};
      for (const c of mergedCols) next[c] = c in r ? r[c] : null;
      outRows.push(next);
    }
    for (const r of secondary.rows) {
      const next: Record<string, CellValue> = {};
      for (const c of mergedCols) next[c] = c in r ? r[c] : null;
      outRows.push(next);
    }
    return {
      table: { columns: mergedCols, rows: outRows },
      summary: {
        primaryRows: primary.rows.length,
        secondaryRows: secondary.rows.length,
        mergedRows: outRows.length,
        matchedRows: secondary.rows.length,
        addedColumns,
      },
    };
  }

  // Column joins: build non-colliding mapped column names for secondary
  const existingSet = new Set(primary.columns);
  const secondaryMappings: Array<{ src: string; dst: string }> = [];
  for (const col of secondary.columns) {
    if (FORBIDDEN_KEYS.has(col)) continue;
    if (opts.mode === 'columns_by_time' && col === opts.secondaryTimeCol) {
      continue;
    }
    const dst = makeUniqueColumnName(col, existingSet, suffix);
    existingSet.add(dst);
    secondaryMappings.push({ src: col, dst });
  }

  const mergedCols = [...primary.columns, ...secondaryMappings.map((m) => m.dst)];
  if (mergedCols.length > MAX_MERGED_COLS) {
    throw new ValidationError(`Merged column count exceeds limit of ${MAX_MERGED_COLS}.`);
  }

  if (opts.mode === 'columns_by_row') {
    let matchedRows = 0;
    const outRows = primary.rows.map((row, idx) => {
      const next: Record<string, CellValue> = { ...row };
      const sec = secondary.rows[idx];
      if (sec) matchedRows++;
      for (const m of secondaryMappings) {
        next[m.dst] = sec ? sec[m.src] ?? null : null;
      }
      return next;
    });
    return {
      table: { columns: mergedCols, rows: outRows },
      summary: {
        primaryRows: primary.rows.length,
        secondaryRows: secondary.rows.length,
        mergedRows: outRows.length,
        matchedRows,
        addedColumns: secondaryMappings.length,
      },
    };
  }

  // columns_by_time (merge_asof nearest-timestamp alignment)
  const pCol = opts.primaryTimeCol;
  const sCol = opts.secondaryTimeCol;
  if (!pCol || !primary.columns.includes(pCol)) {
    throw new ValidationError('Select a valid primary timestamp column for time-aligned merge.');
  }
  if (!sCol || !secondary.columns.includes(sCol)) {
    throw new ValidationError(
      `Secondary timestamp column '${sCol ?? ''}' not found in uploaded file (columns: ${secondary.columns.slice(0, 6).join(', ')}).`
    );
  }

  const secIndexed: Array<{ t: number; row: Record<string, CellValue> }> = [];
  for (const r of secondary.rows) {
    const parsed = parseTimeAxisValue(r[sCol]);
    if (parsed) secIndexed.push({ t: parsed.value, row: r });
  }
  if (secIndexed.length === 0) {
    throw new ValidationError(`No valid timestamps found in secondary column '${sCol}'.`);
  }
  secIndexed.sort((a, b) => a.t - b.t);

  const tol =
    opts.tolerance !== undefined && opts.tolerance !== null && Number.isFinite(opts.tolerance) && opts.tolerance >= 0
      ? opts.tolerance
      : Infinity;

  let matchedRows = 0;
  const outRows = primary.rows.map((row) => {
    const next: Record<string, CellValue> = { ...row };
    const parsed = parseTimeAxisValue(row[pCol]);
    let matchRow: Record<string, CellValue> | null = null;

    if (parsed) {
      // Binary search for nearest neighbor in secIndexed
      let lo = 0;
      let hi = secIndexed.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (secIndexed[mid].t < parsed.value) lo = mid + 1;
        else hi = mid;
      }
      let bestIdx = lo;
      let bestDist = Math.abs(secIndexed[lo].t - parsed.value);
      if (lo > 0) {
        const prevDist = Math.abs(secIndexed[lo - 1].t - parsed.value);
        if (prevDist <= bestDist) {
          bestIdx = lo - 1;
          bestDist = prevDist;
        }
      }
      if (bestDist <= tol) {
        matchRow = secIndexed[bestIdx].row;
        matchedRows++;
      }
    }

    for (const m of secondaryMappings) {
      next[m.dst] = matchRow ? matchRow[m.src] ?? null : null;
    }
    return next;
  });

  return {
    table: { columns: mergedCols, rows: outRows },
    summary: {
      primaryRows: primary.rows.length,
      secondaryRows: secondary.rows.length,
      mergedRows: outRows.length,
      matchedRows,
      addedColumns: secondaryMappings.length,
    },
  };
}
