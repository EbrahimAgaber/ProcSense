import React, { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { tableToLatex, tableToSafeCsv, type TableCell } from '../../utils/tableExport';

interface TableExportButtonsProps {
  filename: string;
  caption?: string;
  headers: string[];
  rows: TableCell[][];
}

export const TableExportButtons: React.FC<TableExportButtonsProps> = ({
  filename,
  caption,
  headers,
  rows,
}) => {
  const [copied, setCopied] = useState(false);

  if (rows.length === 0) return null;

  const handleDownloadCsv = () => {
    const csv = tableToSafeCsv(headers, rows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename.endsWith('.csv') ? filename : `${filename}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyLatex = async () => {
    const latex = tableToLatex(headers, rows, caption);
    try {
      await navigator.clipboard.writeText(latex);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Fallback download .tex if clipboard is blocked
      const blob = new Blob([latex], { type: 'application/x-tex;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${filename}.tex`;
      a.click();
      URL.revokeObjectURL(url);
    }
  };

  return (
    <div className="inline-flex items-center gap-1">
      <button
        type="button"
        onClick={handleDownloadCsv}
        title="Download table as formula-safe CSV"
        className="inline-flex items-center gap-1 rounded border border-piw-borderStrong bg-piw-surface px-1.5 py-0.5 text-[10.5px] font-medium text-piw-inkSecondary hover:bg-piw-subtle hover:text-piw-ink"
      >
        <Download className="h-3 w-3" />
        CSV
      </button>
      <button
        type="button"
        onClick={() => void handleCopyLatex()}
        title="Copy publication-ready LaTeX booktabs table to clipboard"
        className="inline-flex items-center gap-1 rounded border border-piw-borderStrong bg-piw-surface px-1.5 py-0.5 text-[10.5px] font-medium text-piw-inkSecondary hover:bg-piw-subtle hover:text-piw-ink"
      >
        {copied ? (
          <>
            <Check className="h-3 w-3 text-emerald-600" />
            <span className="text-emerald-700">LaTeX</span>
          </>
        ) : (
          <>
            <Copy className="h-3 w-3" />
            LaTeX
          </>
        )}
      </button>
    </div>
  );
};
