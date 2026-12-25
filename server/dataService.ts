import fs from 'node:fs';
import { parse as parseCsv } from 'csv-parse/sync';
import { readSheet } from 'read-excel-file/node';
import { PayloadTooLargeError, ValidationError } from './errors.ts';
import { quantileSorted, roundTo } from './mathStats.ts';
import type {
  CellValue,
  ColumnSummary,
  DatasetUploadResponse,
  TabularDataset,
} from './types.ts';

const MAX_ROWS = Math.max(50_000, Math.min(2_000_000, Number(process.env.MAX_ROWS) || 1_000_000));
const MAX_COLS = 250;
const MAX_ZIP_ENTRIES = 200;
const MAX_ZIP_UNCOMPRESSED_BYTES = 150 * 1024 * 1024; // 150 MB
const MAX_ZIP_COMPRESSION_RATIO = 100;

const FORMULA_PREFIXES = new Set(['=', '+', '-', '@', '\t', '\r']);

/**
 * Common SCADA / DCS / Historian bad-quality & Excel error status tokens
 * (OSIsoft PI, Honeywell PHD, Aspen InfoPlus.21, Wonderware, Excel) mapped to null.
 */
const HISTORIAN_BAD_QUALITY_TOKENS = new Set([
  'bad',
  'bad input',
  'bad_input',
  'calc failed',
  'calc_failed',
  'i/o timeout',
  'io timeout',
  'io_timeout',
  'comm fail',
  'comm_fail',
  'commfail',
  'pt created',
  'pt_created',
  'shutdown',
  'int shutdown',
  'no data',
  'no_data',
  'over range',
  'under range',
  'out of serv',
  'out of service',
  'scan off',
  'configure',
  'not connect',
  'equip fail',
  'uncertain',
  'n/a',
  'na',
  '#value!',
  '#n/a',
  '#ref!',
  '#div/0!',
  '#name?',
  '#num!',
  'error',
  'inf',
  '-inf',
  'infinity',
  '-infinity',
]);

const NULL_TOKENS = new Set(['', 'nan', 'null', 'none']);

/**
 * Neutralize spreadsheet formula injection when exporting CSV cells.
 */
export function sanitizeCsvCell(value: CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  let str = String(value);
  if (str.length > 0 && FORMULA_PREFIXES.has(str[0])) {
    str = `'${str}`;
  }
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function tableToCsv(table: TabularDataset): string {
  const header = table.columns.map((c) => sanitizeCsvCell(c)).join(',');
  const lines = [header];
  for (const row of table.rows) {
    lines.push(table.columns.map((c) => sanitizeCsvCell(row[c] ?? null)).join(','));
  }
  return lines.join('\n');
}

/**
 * Inspect ZIP Central Directory headers of an uploaded .xlsx buffer before
 * decompression to prevent zip-bomb / excessive memory amplification attacks.
 */
export function assertSafeXlsxZip(buf: Buffer): void {
  if (buf.length < 22) {
    throw new ValidationError('Invalid Excel archive: file is truncated or corrupt.');
  }
  // Check PK\x03\x04 local file header signature (legacy .xls uses OLE2 D0 CF 11 E0)
  const isZip = buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
  if (!isZip) return;

  // Locate End of Central Directory (EOCD) signature 0x06054b50 from end of buffer
  const minOffset = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (
      buf[i] === 0x50 &&
      buf[i + 1] === 0x4b &&
      buf[i + 2] === 0x05 &&
      buf[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new ValidationError('Invalid Excel archive: missing ZIP central directory.');
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new PayloadTooLargeError(`Excel archive contains too many entries (${totalEntries} > ${MAX_ZIP_ENTRIES}).`);
  }
  if (cdOffset + cdSize > buf.length) {
    throw new ValidationError('Invalid Excel archive: central directory exceeds file length.');
  }

  let cursor = cdOffset;
  let totalUncompressed = 0;
  let totalCompressed = 0;

  for (let i = 0; i < totalEntries && cursor + 46 <= cdOffset + cdSize; i++) {
    if (buf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new ValidationError('Invalid Excel archive: malformed central directory entry.');
    }
    const compSize = buf.readUInt32LE(cursor + 20);
    const uncompSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);

    // Reject ZIP64 sentinel sizes (0xFFFFFFFF) or excessive uncompressed totals
    if (uncompSize === 0xffffffff || compSize === 0xffffffff) {
      throw new PayloadTooLargeError('ZIP64 Excel archives are not supported.');
    }

    totalCompressed += compSize;
    totalUncompressed += uncompSize;

    if (totalUncompressed > MAX_ZIP_UNCOMPRESSED_BYTES) {
      throw new PayloadTooLargeError(
        `Excel archive uncompressed content exceeds ${Math.round(MAX_ZIP_UNCOMPRESSED_BYTES / (1024 * 1024))} MB limit.`
      );
    }

    cursor += 46 + nameLen + extraLen + commentLen;
  }

  if (totalCompressed > 0 && totalUncompressed / totalCompressed > MAX_ZIP_COMPRESSION_RATIO && totalUncompressed > 1024 * 1024) {
    throw new PayloadTooLargeError('Excel archive rejected due to abnormal compression ratio.');
  }
}

function normalizeCell(raw: unknown): { value: CellValue; isBadQuality: boolean } {
  if (raw === null || raw === undefined) return { value: null, isBadQuality: false };
  if (typeof raw === 'number') {
    return Number.isFinite(raw)
      ? { value: raw, isBadQuality: false }
      : { value: null, isBadQuality: true };
  }
  if (typeof raw === 'boolean') return { value: raw, isBadQuality: false };
  const text = String(raw).trim();
  const lower = text.toLowerCase();
  if (NULL_TOKENS.has(lower)) {
    return { value: null, isBadQuality: false };
  }
  if (HISTORIAN_BAD_QUALITY_TOKENS.has(lower)) {
    return { value: null, isBadQuality: true };
  }
  const num = Number(text);
  if (Number.isFinite(num) && text !== '') {
    return { value: num, isBadQuality: false };
  }
  return { value: text, isBadQuality: false };
}

const FORBIDDEN_COL_NAMES = new Set(['__proto__', 'constructor', 'prototype']);

function normalizeRecords(rawRecords: Record<string, unknown>[]): TabularDataset {
  if (rawRecords.length === 0) {
    return { columns: [], rows: [], badQualityCounts: {} };
  }
  if (rawRecords.length > MAX_ROWS) {
    throw new PayloadTooLargeError(`Dataset exceeds maximum row limit of ${MAX_ROWS.toLocaleString()}.`);
  }

  // Union of keys across first 50 rows so sparse headers aren't missed
  const seenKeys = new Set<string>();
  const sampleLim = Math.min(rawRecords.length, 50);
  for (let i = 0; i < sampleLim; i++) {
    for (const k of Object.keys(rawRecords[i])) {
      seenKeys.add(k);
    }
  }
  const rawKeys = Array.from(seenKeys);
  if (rawKeys.length > MAX_COLS) {
    throw new PayloadTooLargeError(`Dataset exceeds maximum column limit of ${MAX_COLS}.`);
  }

  const keyMap = rawKeys
    .map((k) => ({ raw: k, clean: String(k).trim() }))
    .filter(({ clean }) => clean.length > 0 && !FORBIDDEN_COL_NAMES.has(clean));
  const columns = keyMap.map((k) => k.clean);
  const badQualityCounts: Record<string, number> = {};
  for (const col of columns) badQualityCounts[col] = 0;

  const rows: Record<string, CellValue>[] = rawRecords.map((rec) => {
    const out: Record<string, CellValue> = Object.create(null) as Record<string, CellValue>;
    for (const { raw, clean } of keyMap) {
      const normalized = normalizeCell(rec[raw]);
      out[clean] = normalized.value;
      if (normalized.isBadQuality) {
        badQualityCounts[clean] = (badQualityCounts[clean] ?? 0) + 1;
      }
    }
    return { ...out };
  });

  return { columns, rows, badQualityCounts };
}

export function parseCsvBuffer(content: Buffer | string): TabularDataset {
  let records: Record<string, unknown>[];
  try {
    records = parseCsv(content, {
      columns: true,
      skip_empty_lines: true,
      bom: true,
      relax_column_count: true,
      to_line: MAX_ROWS + 2,
    }) as Record<string, unknown>[];
  } catch {
    throw new ValidationError('Failed to parse CSV file. Verify delimiters and quoting.');
  }
  if (records.length > MAX_ROWS) {
    throw new PayloadTooLargeError(`CSV exceeds maximum limit of ${MAX_ROWS.toLocaleString()} rows.`);
  }
  return normalizeRecords(records);
}

export async function parseUploadedFile(filename: string, content: Buffer): Promise<TabularDataset> {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    return parseCsvBuffer(content);
  }
  if (lower.endsWith('.xls')) {
    throw new ValidationError(
      'Legacy binary .xls format is disabled for security. Please re-save the workbook as .xlsx or .csv.'
    );
  }
  if (lower.endsWith('.xlsx')) {
    assertSafeXlsxZip(content);
    let sheetRows: unknown[][];
    try {
      sheetRows = (await readSheet(content)) as unknown[][];
    } catch {
      throw new ValidationError('Failed to read Excel workbook (.xlsx). The file may be corrupted or unsupported.');
    }
    if (!sheetRows || sheetRows.length === 0) {
      return { columns: [], rows: [] };
    }
    const headerRow = sheetRows[0] ?? [];
    const headers = headerRow.map((h, idx) => {
      const s = h === null || h === undefined ? '' : String(h).trim();
      return s || `Column_${idx + 1}`;
    });
    if (sheetRows.length - 1 > MAX_ROWS) {
      throw new PayloadTooLargeError(`XLSX exceeds maximum limit of ${MAX_ROWS.toLocaleString()} rows.`);
    }
    const records: Record<string, unknown>[] = [];
    for (let r = 1; r < sheetRows.length; r++) {
      const row = sheetRows[r] ?? [];
      const rec: Record<string, unknown> = {};
      for (let c = 0; c < headers.length; c++) {
        rec[headers[c]] = c < row.length ? (row[c] ?? null) : null;
      }
      records.push(rec);
    }
    return normalizeRecords(records);
  }
  throw new ValidationError('Unsupported file format. Please upload CSV or Excel (.xlsx).');
}

export function loadCsvFromFile(filePath: string): TabularDataset {
  const content = fs.readFileSync(filePath);
  return parseCsvBuffer(content);
}

function safeFloat(val: number | null | undefined): number | null {
  if (val === null || val === undefined || !Number.isFinite(val)) return null;
  if (val !== 0 && Math.abs(val) < 1e-5) return Number(val.toPrecision(6));
  return roundTo(val, 6);
}

export function summarizeTable(table: TabularDataset): ColumnSummary[] {
  const summaries: ColumnSummary[] = [];

  for (const col of table.columns) {
    let missingCount = 0;
    const nums: number[] = [];
    let nonNullCount = 0;
    let nonNumericCount = 0;
    const badQualityCount = table.badQualityCounts?.[col] ?? 0;

    // Track longest consecutive identical numeric run (detects stuck/frozen transmitters)
    let currentRun = 0;
    let maxRun = 0;
    let prevNum: number | null = null;
    const uniqueSample = new Set<number>();

    for (const row of table.rows) {
      const v = row[col];
      if (v === null || v === undefined || v === '') {
        missingCount++;
        prevNum = null;
        currentRun = 0;
      } else {
        nonNullCount++;
        if (typeof v === 'number' && Number.isFinite(v)) {
          nums.push(v);
          if (uniqueSample.size <= 16) uniqueSample.add(v);
          if (prevNum !== null && Math.abs(v - prevNum) <= 1e-12) {
            currentRun++;
          } else {
            currentRun = 1;
            prevNum = v;
          }
          if (currentRun > maxRun) maxRun = currentRun;
        } else {
          nonNumericCount++;
          prevNum = null;
          currentRun = 0;
        }
      }
    }

    const isNumeric = nonNullCount > 0 && nonNumericCount === 0;
    const allInts = isNumeric && nums.every((v) => Number.isInteger(v));
    const dtype = isNumeric ? (allInts ? 'int64' : 'float64') : 'object';

    if (isNumeric && nums.length > 0) {
      const sorted = nums.slice().sort((a, b) => a - b);
      const mean = nums.reduce((acc, v) => acc + v, 0) / nums.length;
      let std = 0;
      if (nums.length > 1) {
        const sqDiff = nums.reduce((acc, v) => acc + (v - mean) * (v - mean), 0);
        std = Math.sqrt(sqDiff / (nums.length - 1));
      }
      const isConstant = nums.length >= 2 && (std < 1e-12 || uniqueSample.size <= 1);
      // Avoid misflagging low-cardinality integer class IDs (like fault_id 0..4) as frozen sensors
      const isLikelySensor = !allInts || uniqueSample.size > 10;
      const frozenThreshold = Math.max(20, Math.floor(nums.length * 0.25));
      const isFrozen = isConstant || (isLikelySensor && nums.length >= 20 && maxRun >= frozenThreshold);

      summaries.push({
        name: col,
        dtype,
        is_numeric: true,
        missing_count: missingCount,
        bad_quality_count: badQualityCount,
        is_constant: isConstant,
        is_frozen: isFrozen,
        frozen_run_max: maxRun,
        mean: safeFloat(mean),
        std: safeFloat(std),
        min: safeFloat(sorted[0]),
        max: safeFloat(sorted[sorted.length - 1]),
        q25: safeFloat(quantileSorted(sorted, 0.25)),
        median: safeFloat(quantileSorted(sorted, 0.5)),
        q75: safeFloat(quantileSorted(sorted, 0.75)),
      });
    } else {
      summaries.push({
        name: col,
        dtype,
        is_numeric: isNumeric,
        missing_count: missingCount,
        bad_quality_count: badQualityCount,
        is_constant: false,
        is_frozen: false,
        frozen_run_max: 0,
        mean: null,
        std: null,
        min: null,
        max: null,
        q25: null,
        median: null,
        q75: null,
      });
    }
  }

  return summaries;
}

export function tableToRecords(
  table: TabularDataset,
  offset = 0,
  limit = 200
): Record<string, CellValue>[] {
  return table.rows.slice(offset, offset + limit).map((row) => ({ ...row }));
}

export interface TableWindowQuery {
  offset?: number;
  limit?: number;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  search?: string;
}

export interface TableWindowResult {
  total_rows: number;
  filtered_rows: number;
  offset: number;
  limit: number;
  rows: Record<string, CellValue>[];
}

export function queryTableWindow(
  table: TabularDataset,
  query: TableWindowQuery = {}
): TableWindowResult {
  const totalRows = table.rows.length;
  const offset = Number.isFinite(query.offset) ? Math.max(0, Math.floor(query.offset!)) : 0;
  const limit = Number.isFinite(query.limit)
    ? Math.max(1, Math.min(5000, Math.floor(query.limit!)))
    : 200;
  const searchTerm = (query.search ?? '').trim().toLowerCase();
  const sortBy =
    query.sortBy && table.columns.includes(query.sortBy) ? query.sortBy : undefined;
  const sortDir: 'asc' | 'desc' = query.sortDir === 'desc' ? 'desc' : 'asc';

  // Fast path: no search and no sorting — slice directly in O(limit)
  if (!searchTerm && !sortBy) {
    return {
      total_rows: totalRows,
      filtered_rows: totalRows,
      offset,
      limit,
      rows: table.rows.slice(offset, offset + limit).map((row) => ({ ...row })),
    };
  }

  let matched = table.rows;
  if (searchTerm) {
    matched = table.rows.filter((row) => {
      for (const col of table.columns) {
        const v = row[col];
        if (v !== null && v !== undefined && String(v).toLowerCase().includes(searchTerm)) {
          return true;
        }
      }
      return false;
    });
  }

  const filteredRows = matched.length;
  let ordered = matched;
  if (sortBy) {
    const dir = sortDir === 'desc' ? -1 : 1;
    ordered = matched.slice().sort((a, b) => {
      const av = a[sortBy];
      const bv = b[sortBy];
      const aNull = av === null || av === undefined || av === '';
      const bNull = bv === null || bv === undefined || bv === '';
      if (aNull && bNull) return 0;
      if (aNull) return 1;
      if (bNull) return -1;
      if (typeof av === 'number' && typeof bv === 'number') {
        return (av - bv) * dir;
      }
      return String(av).localeCompare(String(bv), undefined, { numeric: true }) * dir;
    });
  }

  return {
    total_rows: totalRows,
    filtered_rows: filteredRows,
    offset,
    limit,
    rows: ordered.slice(offset, offset + limit).map((row) => ({ ...row })),
  };
}

/**
 * M4 time-series downsampling (first, min, max, last per bucket).
 * Preserves extreme peaks, valleys, and alarm excursions on large continuous plant trends.
 */
export function downsampleSeriesM4(
  values: Array<number | null>,
  targetPoints: number
): { indices: number[]; values: Array<number | null> } {
  const n = values.length;
  const safeTarget = Math.max(4, Math.floor(targetPoints));
  if (n <= safeTarget) {
    return {
      indices: Array.from({ length: n }, (_, i) => i),
      values: values.slice(),
    };
  }

  const buckets = Math.max(1, Math.floor(safeTarget / 4));
  const outIndices: number[] = [];
  const outValues: Array<number | null> = [];

  for (let b = 0; b < buckets; b++) {
    const start = Math.floor((b * n) / buckets);
    const end = Math.min(n, Math.floor(((b + 1) * n) / buckets));
    if (start >= end) continue;

    let firstIdx = -1;
    let lastIdx = -1;
    let minIdx = -1;
    let maxIdx = -1;
    let minVal = Infinity;
    let maxVal = -Infinity;

    for (let i = start; i < end; i++) {
      const v = values[i];
      if (v !== null && Number.isFinite(v)) {
        if (firstIdx === -1) firstIdx = i;
        lastIdx = i;
        if (v < minVal) {
          minVal = v;
          minIdx = i;
        }
        if (v > maxVal) {
          maxVal = v;
          maxIdx = i;
        }
      }
    }

    if (firstIdx === -1) {
      // Bucket contains only nulls — emit bucket start as null placeholder
      if (outIndices.length === 0 || outIndices[outIndices.length - 1] !== start) {
        outIndices.push(start);
        outValues.push(null);
      }
      continue;
    }

    const candidates = [firstIdx, minIdx, maxIdx, lastIdx].sort((a, bIdx) => a - bIdx);
    for (const idx of candidates) {
      if (idx >= 0 && (outIndices.length === 0 || outIndices[outIndices.length - 1] !== idx)) {
        outIndices.push(idx);
        outValues.push(values[idx]);
      }
    }
  }

  return { indices: outIndices, values: outValues };
}

export function buildUploadResponse(
  datasetId: string,
  filename: string,
  table: TabularDataset
): DatasetUploadResponse {
  const columns = summarizeTable(table);
  const badQualityTotal = columns.reduce((acc, c) => acc + (c.bad_quality_count ?? 0), 0);
  const frozenColumns = columns.filter((c) => c.is_frozen).map((c) => c.name);
  return {
    dataset_id: datasetId,
    filename,
    rows: table.rows.length,
    cols: table.columns.length,
    columns,
    preview: tableToRecords(table, 0, 100),
    bad_quality_total: badQualityTotal,
    frozen_columns: frozenColumns,
  };
}

export function cleanTable(
  table: TabularDataset,
  strategy: 'drop' | 'ffill' | 'mean' | 'median',
  columns?: string[] | null
): TabularDataset {
  const targetCols = (columns && columns.length > 0 ? columns : table.columns).filter((c) =>
    table.columns.includes(c)
  );
  const rows = table.rows.map((r) => ({ ...r }));
  const nextBadQuality: Record<string, number> = { ...(table.badQualityCounts ?? {}) };
  for (const c of targetCols) nextBadQuality[c] = 0;

  if (strategy === 'drop') {
    const filtered = rows.filter((r) =>
      targetCols.every((c) => r[c] !== null && r[c] !== undefined && r[c] !== '')
    );
    return { columns: [...table.columns], rows: filtered, badQualityCounts: nextBadQuality };
  }

  if (strategy === 'ffill') {
    for (const c of targetCols) {
      let last: CellValue = null;
      for (let i = 0; i < rows.length; i++) {
        if (rows[i][c] !== null && rows[i][c] !== undefined) {
          last = rows[i][c];
        } else if (last !== null) {
          rows[i][c] = last;
        }
      }
      // Backfill leading nulls
      let nextVal: CellValue = null;
      for (let i = rows.length - 1; i >= 0; i--) {
        if (rows[i][c] !== null && rows[i][c] !== undefined) {
          nextVal = rows[i][c];
        } else if (nextVal !== null) {
          rows[i][c] = nextVal;
        }
      }
    }
    return { columns: [...table.columns], rows, badQualityCounts: nextBadQuality };
  }

  // mean or median imputation on numeric columns (preserve precision for trace scales)
  for (const c of targetCols) {
    const nums: number[] = [];
    let hasNonNumeric = false;
    for (const r of rows) {
      const v = r[c];
      if (v === null || v === undefined) continue;
      if (typeof v === 'number' && Number.isFinite(v)) {
        nums.push(v);
      } else {
        hasNonNumeric = true;
      }
    }
    if (hasNonNumeric || nums.length === 0) continue;

    let fillVal: number;
    if (strategy === 'mean') {
      fillVal = nums.reduce((a, b) => a + b, 0) / nums.length;
    } else {
      const sorted = nums.slice().sort((a, b) => a - b);
      fillVal = quantileSorted(sorted, 0.5);
    }

    const formattedFill =
      fillVal !== 0 && Math.abs(fillVal) < 1e-4 ? Number(fillVal.toPrecision(8)) : roundTo(fillVal, 6);

    for (const r of rows) {
      if (r[c] === null || r[c] === undefined) {
        r[c] = formattedFill;
      }
    }
  }

  return { columns: [...table.columns], rows, badQualityCounts: nextBadQuality };
}
