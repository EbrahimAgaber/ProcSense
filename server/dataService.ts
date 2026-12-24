import fs from 'node:fs';
import { parse as parseCsv } from 'csv-parse/sync';
import * as XLSX from 'xlsx';
import { PayloadTooLargeError, ValidationError } from './errors.ts';
import { quantileSorted, roundTo } from './mathStats.ts';
import type {
  CellValue,
  ColumnSummary,
  DatasetUploadResponse,
  TabularDataset,
} from './types.ts';

const MAX_ROWS = 50_000;
const MAX_COLS = 250;
const MAX_ZIP_ENTRIES = 200;
const MAX_ZIP_UNCOMPRESSED_BYTES = 50 * 1024 * 1024; // 50 MB
const MAX_ZIP_COMPRESSION_RATIO = 100;

const FORMULA_PREFIXES = new Set(['=', '+', '-', '@', '\t', '\r']);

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

function normalizeCell(raw: unknown): CellValue {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === 'boolean') return raw;
  const text = String(raw).trim();
  if (text === '' || text.toLowerCase() === 'nan' || text.toLowerCase() === 'null' || text.toLowerCase() === 'none') {
    return null;
  }
  const num = Number(text);
  if (Number.isFinite(num) && text !== '') {
    return num;
  }
  return text;
}

const FORBIDDEN_COL_NAMES = new Set(['__proto__', 'constructor', 'prototype']);

function normalizeRecords(rawRecords: Record<string, unknown>[]): TabularDataset {
  if (rawRecords.length === 0) {
    return { columns: [], rows: [] };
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

  const rows: Record<string, CellValue>[] = rawRecords.map((rec) => {
    const out: Record<string, CellValue> = Object.create(null) as Record<string, CellValue>;
    for (const { raw, clean } of keyMap) {
      out[clean] = normalizeCell(rec[raw]);
    }
    return { ...out };
  });

  return { columns, rows };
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

export function parseUploadedFile(filename: string, content: Buffer): TabularDataset {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    return parseCsvBuffer(content);
  }
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    if (lower.endsWith('.xlsx')) {
      assertSafeXlsxZip(content);
    }
    let workbook: XLSX.WorkBook;
    try {
      workbook = XLSX.read(content, {
        type: 'buffer',
        sheetRows: MAX_ROWS + 1,
        cellFormula: false,
        cellHTML: false,
      });
    } catch {
      throw new ValidationError('Failed to read Excel workbook. The file may be corrupted or unsupported.');
    }
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      return { columns: [], rows: [] };
    }
    const sheet = workbook.Sheets[firstSheetName];
    const records = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
      defval: null,
    });
    return normalizeRecords(records);
  }
  throw new ValidationError('Unsupported file format. Please upload CSV or Excel (.xlsx/.xls).');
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

    for (const row of table.rows) {
      const v = row[col];
      if (v === null || v === undefined || v === '') {
        missingCount++;
      } else {
        nonNullCount++;
        if (typeof v === 'number' && Number.isFinite(v)) {
          nums.push(v);
        } else {
          nonNumericCount++;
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
      summaries.push({
        name: col,
        dtype,
        is_numeric: true,
        missing_count: missingCount,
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

export function buildUploadResponse(
  datasetId: string,
  filename: string,
  table: TabularDataset
): DatasetUploadResponse {
  return {
    dataset_id: datasetId,
    filename,
    rows: table.rows.length,
    cols: table.columns.length,
    columns: summarizeTable(table),
    preview: tableToRecords(table, 0, 100),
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

  if (strategy === 'drop') {
    const filtered = rows.filter((r) =>
      targetCols.every((c) => r[c] !== null && r[c] !== undefined && r[c] !== '')
    );
    return { columns: [...table.columns], rows: filtered };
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
    return { columns: [...table.columns], rows };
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

  return { columns: [...table.columns], rows };
}
