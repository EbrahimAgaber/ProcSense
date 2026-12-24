import fs from 'node:fs';
import { parse as parseCsv } from 'csv-parse/sync';
import ExcelJS from 'exceljs';
import { quantileSorted, roundTo } from './mathStats.ts';
import type {
  CellValue,
  ColumnSummary,
  DatasetUploadResponse,
  TabularDataset,
} from './types.ts';

const MISSING_TOKENS = new Set([
  '',
  'nan',
  'null',
  'none',
  'na',
  'n/a',
  '#n/a',
  '#div/0!',
  '#value!',
  'inf',
  '-inf',
  '+inf',
  'infinity',
  '-infinity',
  '*',
  'bad',
  'i/o timeout',
]);

// Matches standard decimal / scientific notation while rejecting hex (0x..),
// octal (0o..), binary (0b..), and leading-zero IDs (00123).
const STRICT_NUMBER_RE = /^[+-]?(?:(?:0|[1-9]\d*)(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

const FORBIDDEN_HEADERS = new Set(['__proto__', 'constructor', 'prototype']);
const VALID_CLEAN_STRATEGIES = new Set(['drop', 'ffill', 'mean', 'median']);

function isMissingCell(value: CellValue | undefined): boolean {
  return value === null || value === undefined || value === '';
}

function unwrapExcelValue(raw: unknown): unknown {
  if (raw === null || raw === undefined) return null;
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw.toISOString();
  }
  if (typeof raw !== 'object') return raw;

  const obj = raw as Record<string, unknown>;
  if ('error' in obj) {
    return null;
  }
  if ('result' in obj) {
    return unwrapExcelValue(obj.result);
  }
  if ('richText' in obj && Array.isArray(obj.richText)) {
    return obj.richText
      .map((part) => (part && typeof part === 'object' && 'text' in part ? String((part as { text?: unknown }).text ?? '') : ''))
      .join('');
  }
  if ('hyperlink' in obj && 'text' in obj) {
    return unwrapExcelValue(obj.text);
  }
  if ('sharedFormula' in obj) {
    return null;
  }
  return String(raw);
}

function normalizeCell(raw: unknown): CellValue {
  const unwrapped = unwrapExcelValue(raw);
  if (unwrapped === null || unwrapped === undefined) return null;
  if (typeof unwrapped === 'number') {
    return Number.isFinite(unwrapped) ? unwrapped : null;
  }
  if (typeof unwrapped === 'boolean') return unwrapped;
  const text = String(unwrapped).trim();
  if (MISSING_TOKENS.has(text.toLowerCase())) {
    return null;
  }
  if (STRICT_NUMBER_RE.test(text)) {
    const num = Number(text);
    if (Number.isFinite(num)) {
      return num;
    }
  }
  return text;
}

function sanitizeHeaders(rawHeaders: unknown[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (let i = 0; i < rawHeaders.length; i++) {
    const raw = rawHeaders[i];
    let base = raw === null || raw === undefined ? '' : String(unwrapExcelValue(raw) ?? '').trim();
    if (base === '') {
      base = `col_${i + 1}`;
    }
    if (FORBIDDEN_HEADERS.has(base)) {
      base = `col_${base}`;
    }

    let candidate = base;
    let suffix = 2;
    while (seen.has(candidate) || FORBIDDEN_HEADERS.has(candidate)) {
      candidate = `${base}_${suffix}`;
      suffix++;
    }
    seen.add(candidate);
    result.push(candidate);
  }

  return result;
}

function buildTabularDataset(rawHeaders: unknown[], rawRows: unknown[][]): TabularDataset {
  if (rawHeaders.length === 0) {
    return { columns: [], rows: [] };
  }
  const columns = sanitizeHeaders(rawHeaders);
  const rows: Record<string, CellValue>[] = rawRows.map((rawRow) => {
    const out: Record<string, CellValue> = {};
    for (let i = 0; i < columns.length; i++) {
      out[columns[i]] = normalizeCell(i < rawRow.length ? rawRow[i] : null);
    }
    return out;
  });

  return { columns, rows };
}

function countDelimiterOutsideQuotes(line: string, delimiter: string): number {
  let count = 0;
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && ch === delimiter) {
      count++;
    }
  }
  return count;
}

function detectDelimiter(text: string): string {
  const cleaned = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const sampleLines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .slice(0, 5);

  if (sampleLines.length === 0) return ',';

  const candidates = [',', '\t', ';'];
  let bestDelim = ',';
  let bestScore = -1;

  for (const delim of candidates) {
    const counts = sampleLines.map((line) => countDelimiterOutsideQuotes(line, delim));
    const headerCount = counts[0];
    if (headerCount === 0) continue;
    const consistentLines = counts.filter((c) => c === headerCount).length;
    const score = consistentLines * 1000 + headerCount;
    if (score > bestScore) {
      bestScore = score;
      bestDelim = delim;
    }
  }

  return bestDelim;
}

export function parseCsvBuffer(content: Buffer | string): TabularDataset {
  const text = Buffer.isBuffer(content) ? content.toString('utf8') : content;
  const delimiter = detectDelimiter(text);
  const matrix = parseCsv(text, {
    columns: false,
    delimiter,
    skip_empty_lines: true,
    bom: true,
    relax_column_count: true,
  }) as string[][];

  if (matrix.length === 0) {
    return { columns: [], rows: [] };
  }
  const [headerRow, ...dataRows] = matrix;
  return buildTabularDataset(headerRow, dataRows);
}

async function parseXlsxBuffer(content: Buffer): Promise<TabularDataset> {
  const workbook = new ExcelJS.Workbook();
  const arrayBuffer = content.buffer.slice(
    content.byteOffset,
    content.byteOffset + content.byteLength
  );
  await workbook.xlsx.load(arrayBuffer as ArrayBuffer);

  const sheet = workbook.worksheets[0];
  if (!sheet || sheet.rowCount === 0) {
    return { columns: [], rows: [] };
  }

  let headerRowIdx = -1;
  let rawHeaders: unknown[] = [];
  let maxCols = 0;

  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (headerRowIdx !== -1) return;
    const values = Array.isArray(row.values) ? row.values.slice(1) : [];
    const hasContent = values.some((v) => v !== null && v !== undefined && String(unwrapExcelValue(v) ?? '').trim() !== '');
    if (hasContent) {
      headerRowIdx = rowNumber;
      rawHeaders = values;
      maxCols = values.length;
    }
  });

  if (headerRowIdx === -1 || maxCols === 0) {
    return { columns: [], rows: [] };
  }

  const rawRows: unknown[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber <= headerRowIdx) return;
    const rowVals: unknown[] = [];
    let hasAnyValue = false;
    for (let colIdx = 1; colIdx <= maxCols; colIdx++) {
      const val = row.getCell(colIdx).value;
      rowVals.push(val);
      if (val !== null && val !== undefined && String(unwrapExcelValue(val) ?? '').trim() !== '') {
        hasAnyValue = true;
      }
    }
    if (hasAnyValue) {
      rawRows.push(rowVals);
    }
  });

  return buildTabularDataset(rawHeaders, rawRows);
}

export async function parseUploadedFile(filename: string, content: Buffer): Promise<TabularDataset> {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    return parseCsvBuffer(content);
  }
  if (lower.endsWith('.xlsx')) {
    return parseXlsxBuffer(content);
  }
  if (lower.endsWith('.xls')) {
    throw new Error('Legacy .xls format is not supported. Please upload .xlsx or .csv.');
  }
  throw new Error('Unsupported file format. Please upload CSV (.csv/.txt) or Excel (.xlsx).');
}

export function loadCsvFromFile(filePath: string): TabularDataset {
  const content = fs.readFileSync(filePath);
  return parseCsvBuffer(content);
}

function safeFloat(val: number | null | undefined): number | null {
  if (val === null || val === undefined || !Number.isFinite(val)) return null;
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
      if (isMissingCell(v)) {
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
      let std: number | null = null;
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
  if (!VALID_CLEAN_STRATEGIES.has(strategy)) {
    throw new Error(
      `Invalid cleaning strategy '${String(strategy)}'. Expected one of: drop, ffill, mean, median.`
    );
  }

  const targetCols = (columns && columns.length > 0 ? columns : table.columns).filter((c) =>
    table.columns.includes(c)
  );
  const rows = table.rows.map((r) => ({ ...r }));

  if (strategy === 'drop') {
    const filtered = rows.filter((r) => targetCols.every((c) => !isMissingCell(r[c])));
    if (filtered.length === 0) {
      throw new Error('Dropping missing values removed all rows from the dataset.');
    }
    return { columns: [...table.columns], rows: filtered };
  }

  if (strategy === 'ffill') {
    for (const c of targetCols) {
      let last: CellValue = null;
      for (let i = 0; i < rows.length; i++) {
        if (!isMissingCell(rows[i][c])) {
          last = rows[i][c];
        } else if (last !== null) {
          rows[i][c] = last;
        } else if (rows[i][c] === '') {
          rows[i][c] = null;
        }
      }
    }
    return { columns: [...table.columns], rows };
  }

  // mean or median imputation on numeric columns
  for (const c of targetCols) {
    const nums: number[] = [];
    let hasNonNumeric = false;
    for (const r of rows) {
      const v = r[c];
      if (isMissingCell(v)) continue;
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

    for (const r of rows) {
      if (isMissingCell(r[c])) {
        r[c] = roundTo(fillVal, 6);
      }
    }
  }

  return { columns: [...table.columns], rows };
}

function escapeCsvField(value: CellValue | undefined): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function serializeTableToCsv(table: TabularDataset): string {
  if (table.columns.length === 0) return '';
  const lines: string[] = [];
  lines.push(table.columns.map((col) => escapeCsvField(col)).join(','));
  for (const row of table.rows) {
    lines.push(table.columns.map((col) => escapeCsvField(row[col])).join(','));
  }
  return lines.join('\r\n');
}

export async function serializeTableToXlsxBuffer(table: TabularDataset): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Dataset');

  if (table.columns.length > 0) {
    sheet.addRow(table.columns);
    for (const row of table.rows) {
      sheet.addRow(table.columns.map((col) => row[col] ?? null));
    }
  }

  const raw = await workbook.xlsx.writeBuffer();
  return Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
}

