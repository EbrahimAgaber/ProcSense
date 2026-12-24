import fs from 'node:fs';
import { parse as parseCsv } from 'csv-parse/sync';
import * as XLSX from 'xlsx';
import { quantileSorted, roundTo } from './mathStats.ts';
import type {
  CellValue,
  ColumnSummary,
  DatasetUploadResponse,
  TabularDataset,
} from './types.ts';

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

function normalizeRecords(rawRecords: Record<string, unknown>[]): TabularDataset {
  if (rawRecords.length === 0) {
    return { columns: [], rows: [] };
  }
  const rawKeys = Object.keys(rawRecords[0]);
  const keyMap = rawKeys.map((k) => ({ raw: k, clean: String(k).trim() }));
  const columns = keyMap.map((k) => k.clean);

  const rows: Record<string, CellValue>[] = rawRecords.map((rec) => {
    const out: Record<string, CellValue> = {};
    for (const { raw, clean } of keyMap) {
      out[clean] = normalizeCell(rec[raw]);
    }
    return out;
  });

  return { columns, rows };
}

export function parseCsvBuffer(content: Buffer | string): TabularDataset {
  const records = parseCsv(content, {
    columns: true,
    skip_empty_lines: true,
    bom: true,
    relax_column_count: true,
  }) as Record<string, unknown>[];
  return normalizeRecords(records);
}

export function parseUploadedFile(filename: string, content: Buffer): TabularDataset {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    return parseCsvBuffer(content);
  }
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    const workbook = XLSX.read(content, { type: 'buffer' });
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
  throw new Error('Unsupported file format. Please upload CSV or Excel (.xlsx/.xls).');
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

  // mean or median imputation on numeric columns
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

    for (const r of rows) {
      if (r[c] === null || r[c] === undefined) {
        r[c] = roundTo(fillVal, 6);
      }
    }
  }

  return { columns: [...table.columns], rows };
}
