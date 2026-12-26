/**
 * Publication-grade Statistical Table Exporters:
 * - Formula-injection-safe CSV export
 * - Journal-ready LaTeX (booktabs) tabular export with full character escaping
 *
 * Pure formatting functions have zero DOM dependencies so they are directly
 * unit-tested via node:test.
 */

const FORMULA_PREFIXES = new Set(['=', '+', '-', '@', '\t', '\r']);

export type TableCell = string | number | boolean | null | undefined;

export function escapeSafeCsvCell(value: TableCell): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  let s = String(value);
  if (s.length > 0 && FORMULA_PREFIXES.has(s[0])) {
    s = `'${s}`;
  }
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function tableToSafeCsv(headers: string[], rows: TableCell[][]): string {
  const lines = [
    headers.map((h) => escapeSafeCsvCell(h)).join(','),
    ...rows.map((r) => r.map((c) => escapeSafeCsvCell(c)).join(',')),
  ];
  return lines.join('\n');
}

export function escapeLatexCell(value: TableCell): string {
  if (value === null || value === undefined) return '---';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '---';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value)
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([%&_#$^{}])/g, '\\$1')
    .replace(/~/g, '\\textasciitilde{}');
}

export function tableToLatex(
  headers: string[],
  rows: TableCell[][],
  caption?: string
): string {
  const colSpec = headers
    .map((_, idx) => (idx === 0 ? 'l' : 'r'))
    .join('');

  const headerLine = headers.map((h) => `\\textbf{${escapeLatexCell(h)}}`).join(' & ') + ' \\\\';
  const bodyLines = rows.map(
    (row) => row.map((c) => escapeLatexCell(c)).join(' & ') + ' \\\\'
  );

  const out: string[] = [
    '\\begin{table}[htbp]',
    '  \\centering',
  ];
  if (caption?.trim()) {
    out.push(`  \\caption{${escapeLatexCell(caption.trim())}}`);
  }
  out.push(
    `  \\begin{tabular}{${colSpec}}`,
    '    \\toprule',
    `    ${headerLine}`,
    '    \\midrule',
    ...bodyLines.map((l) => `    ${l}`),
    '    \\bottomrule',
    '  \\end{tabular}',
    '\\end{table}'
  );
  return out.join('\n');
}
