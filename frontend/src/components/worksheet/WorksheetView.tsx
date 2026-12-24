import React, { useMemo, useRef, useState } from 'react';
import {
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from '@tanstack/react-table';
import {
  Database,
  FileSpreadsheet,
  Link2,
  Sparkles,
  Upload,
  Wand2,
} from 'lucide-react';
import { api } from '../../api/client';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';

export const WorksheetView: React.FC = () => {
  const dataset = useWorkbenchStore((s) => s.dataset);
  const replayRows = useWorkbenchStore((s) => s.replayRows);
  const setDataset = useWorkbenchStore((s) => s.setDataset);
  const tagRegistry = useWorkbenchStore((s) => s.tagRegistry);
  const mapColumnToTag = useWorkbenchStore((s) => s.mapColumnToTag);
  const autoMapColumns = useWorkbenchStore((s) => s.autoMapColumns);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [cleanStrategy, setCleanStrategy] = useState<'ffill' | 'mean' | 'median' | 'drop'>('ffill');
  const [showMapper, setShowMapper] = useState(true);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadFullRowsAndSet = async (info: Awaited<ReturnType<typeof api.loadSampleCstr>>) => {
    const rowRes = await api.getDatasetRows(info.dataset_id, 0, Math.min(info.rows, 5000));
    setDataset(info, rowRes.rows);
    autoMapColumns();
  };

  const handleLoadSample = async () => {
    setLoading(true);
    setError(null);
    try {
      const info = await api.loadSampleCstr();
      await loadFullRowsAndSet(info);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load sample CSTR dataset.');
    } finally {
      setLoading(false);
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setLoading(true);
    setError(null);
    try {
      const info = await api.uploadDataset(file);
      await loadFullRowsAndSet(info);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setLoading(false);
      e.target.value = '';
    }
  };

  const handleClean = async () => {
    if (!dataset) return;
    setLoading(true);
    setError(null);
    try {
      const updated = await api.cleanDataset(dataset.dataset_id, cleanStrategy);
      await loadFullRowsAndSet(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cleaning failed.');
    } finally {
      setLoading(false);
    }
  };

  // Reverse lookup: CSV column -> mapped P&ID Tag IDs
  const colToTags = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const spec of Object.values(tagRegistry)) {
      if (spec.mappedColumn) {
        if (!map[spec.mappedColumn]) map[spec.mappedColumn] = [];
        map[spec.mappedColumn].push(spec.tagId);
      }
    }
    return map;
  }, [tagRegistry]);

  const columns = useMemo<ColumnDef<Record<string, unknown>>[]>(() => {
    if (!dataset) return [];
    return dataset.columns.map((col) => ({
      accessorKey: col.name,
      header: () => (
        <div className="flex flex-col text-left">
          <div className="flex items-center gap-1">
            <span className="font-mono text-[11px] font-bold text-slate-100">{col.name}</span>
            {colToTags[col.name] && (
              <span className="rounded bg-sky-500/20 px-1 py-0.2 font-mono text-[9px] text-sky-300">
                → {colToTags[col.name].join(',')}
              </span>
            )}
          </div>
          <span className="text-[9px] font-normal text-slate-400">
            {col.is_numeric && col.mean !== undefined && col.mean !== null
              ? `μ=${col.mean.toFixed(2)} σ=${(col.std ?? 0).toFixed(2)}`
              : col.dtype}
          </span>
        </div>
      ),
      cell: (info) => {
        const v = info.getValue();
        if (v === null || v === undefined) {
          return <span className="text-red-400/80">NaN</span>;
        }
        if (typeof v === 'number') {
          return <span className="font-mono">{Number.isInteger(v) ? v : v.toFixed(3)}</span>;
        }
        const s = String(v);
        if (col.name.toLowerCase().includes('fault') && s !== 'Normal' && s !== '0') {
          return (
            <span className="rounded bg-red-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-red-300">
              {s}
            </span>
          );
        }
        return <span className="font-mono text-slate-300">{s}</span>;
      },
    }));
  }, [dataset, colToTags]);

  const table = useReactTable({
    data: replayRows,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 50 } },
  });

  const instrumentTags = useMemo(
    () =>
      Object.values(tagRegistry).filter(
        (t) => t.kind === 'sensor' || t.kind === 'controller' || t.kind === 'valve'
      ),
    [tagRegistry]
  );

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-dcs-bg text-xs">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-dcs-border bg-dcs-surface px-4 py-2">
        <div className="flex items-center gap-2">
          <FileSpreadsheet className="h-4 w-4 text-sky-400" />
          <span className="text-sm font-semibold text-slate-100">Data Worksheet &amp; Tag Mapper</span>
          {dataset && (
            <span className="rounded bg-dcs-panel px-2 py-0.5 font-mono text-[11px] text-emerald-300">
              {dataset.filename} ({dataset.rows.toLocaleString()} × {dataset.cols})
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleLoadSample}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
          >
            <Database className="h-3.5 w-3.5" />
            Load Sample CSTR CSV
          </button>

          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-md border border-dcs-border bg-dcs-panel px-3 py-1.5 font-medium text-slate-200 hover:border-sky-400 disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5 text-sky-400" />
            Upload CSV / Excel
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.xlsx,.xls"
            className="hidden"
            onChange={handleUpload}
          />

          {dataset && (
            <>
              <div className="flex items-center gap-1 rounded-md border border-dcs-border bg-dcs-bg px-1.5 py-0.5">
                <select
                  value={cleanStrategy}
                  onChange={(e) => setCleanStrategy(e.target.value as typeof cleanStrategy)}
                  className="bg-transparent text-[11px] text-slate-200 focus:outline-none"
                >
                  <option value="ffill" className="bg-dcs-surface">Forward Fill NaNs</option>
                  <option value="mean" className="bg-dcs-surface">Impute Mean</option>
                  <option value="median" className="bg-dcs-surface">Impute Median</option>
                  <option value="drop" className="bg-dcs-surface">Drop Missing Rows</option>
                </select>
                <button
                  onClick={handleClean}
                  disabled={loading}
                  className="flex items-center gap-1 rounded bg-dcs-panel px-2 py-1 text-[11px] text-amber-300 hover:bg-slate-800"
                >
                  <Sparkles className="h-3 w-3" /> Clean
                </button>
              </div>

              <button
                onClick={() => setShowMapper((v) => !v)}
                className={`flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-[11px] font-medium ${
                  showMapper
                    ? 'border-sky-500/60 bg-sky-500/15 text-sky-300'
                    : 'border-dcs-border bg-dcs-panel text-slate-300'
                }`}
              >
                <Link2 className="h-3.5 w-3.5" /> Tag Mapper
              </button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div className="border-b border-red-500/40 bg-red-950/50 px-4 py-2 text-red-300">
          {error}
        </div>
      )}

      {!dataset ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
          <div className="rounded-2xl border border-dcs-border bg-dcs-surface/80 p-8 shadow-xl max-w-lg">
            <FileSpreadsheet className="mx-auto mb-3 h-10 w-10 text-sky-400" />
            <h2 className="text-base font-semibold text-slate-100">No Process Dataset Loaded</h2>
            <p className="mt-1 text-xs text-slate-400">
              Load the built-in physics-informed Exothermic CSTR dataset (1,500 timestamps, 4 fault modes)
              or upload your own Aspen Plus Dynamics / DCS historian CSV or Excel file.
            </p>
            <div className="mt-5 flex justify-center gap-3">
              <button
                onClick={handleLoadSample}
                disabled={loading}
                className="flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 font-semibold text-white hover:bg-sky-500"
              >
                <Database className="h-4 w-4" />
                {loading ? 'Loading...' : 'Load Sample CSTR Dataset'}
              </button>
              <button
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center gap-1.5 rounded-lg border border-dcs-border bg-dcs-panel px-4 py-2 font-medium text-slate-200 hover:border-sky-400"
              >
                <Upload className="h-4 w-4 text-sky-400" />
                Upload CSV / XLSX
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-1 overflow-hidden">
          {/* Main Minitab-style Spreadsheet Grid */}
          <div className="flex flex-1 flex-col overflow-hidden">
            <div className="flex-1 overflow-auto">
              <table className="w-full border-collapse text-left text-[11px]">
                <thead className="sticky top-0 z-10 bg-dcs-panel shadow-sm">
                  {table.getHeaderGroups().map((hg) => (
                    <tr key={hg.id}>
                      <th className="border-b border-r border-dcs-border px-2 py-2 font-mono text-[10px] text-slate-500">
                        #
                      </th>
                      {hg.headers.map((header) => (
                        <th
                          key={header.id}
                          onClick={header.column.getToggleSortingHandler()}
                          className="cursor-pointer select-none border-b border-r border-dcs-border px-2.5 py-2 hover:bg-slate-800/80"
                        >
                          {flexRender(header.column.columnDef.header, header.getContext())}
                        </th>
                      ))}
                    </tr>
                  ))}
                </thead>
                <tbody>
                  {table.getRowModel().rows.map((row) => (
                    <tr
                      key={row.id}
                      className="border-b border-dcs-border/50 hover:bg-sky-500/10"
                    >
                      <td className="border-r border-dcs-border/60 bg-dcs-surface/50 px-2 py-1 font-mono text-[10px] text-slate-500">
                        {row.index}
                      </td>
                      {row.getVisibleCells().map((cell) => (
                        <td
                          key={cell.id}
                          className="whitespace-nowrap border-r border-dcs-border/40 px-2.5 py-1 text-slate-200"
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            <div className="flex items-center justify-between border-t border-dcs-border bg-dcs-surface px-3 py-1.5 text-[11px] text-slate-400">
              <div>
                Page{' '}
                <span className="font-mono font-semibold text-slate-200">
                  {table.getState().pagination.pageIndex + 1}
                </span>{' '}
                of{' '}
                <span className="font-mono font-semibold text-slate-200">
                  {table.getPageCount()}
                </span>{' '}
                ({replayRows.length.toLocaleString()} rows loaded)
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => table.previousPage()}
                  disabled={!table.getCanPreviousPage()}
                  className="rounded border border-dcs-border bg-dcs-panel px-2 py-0.5 text-slate-200 disabled:opacity-40"
                >
                  Prev
                </button>
                <button
                  onClick={() => table.nextPage()}
                  disabled={!table.getCanNextPage()}
                  className="rounded border border-dcs-border bg-dcs-panel px-2 py-0.5 text-slate-200 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          </div>

          {/* Right Panel: CSV Column <-> P&ID Tag Mapper */}
          {showMapper && (
            <div className="flex w-72 shrink-0 flex-col border-l border-dcs-border bg-dcs-surface p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-sky-400">
                  P&amp;ID Tag ↔ CSV Mapping
                </span>
                <button
                  onClick={autoMapColumns}
                  className="flex items-center gap-1 rounded bg-sky-500/20 px-2 py-0.5 text-[10px] font-semibold text-sky-300 hover:bg-sky-500/30"
                >
                  <Wand2 className="h-3 w-3" /> Auto-Map
                </button>
              </div>
              <p className="mb-2.5 text-[10px] text-slate-400">
                Link each P&amp;ID sensor, controller, or valve to a dataset column for live readouts,
                DCS alarm checks, and PCA/FDD overlays.
              </p>

              <div className="flex-1 space-y-2 overflow-y-auto pr-0.5">
                {instrumentTags.map((spec) => (
                  <div
                    key={spec.tagId}
                    className="rounded-lg border border-dcs-border bg-dcs-bg/80 p-2"
                  >
                    <div className="mb-1 flex items-center justify-between">
                      <span className="font-mono text-xs font-bold text-slate-100">
                        {spec.tagId}
                      </span>
                      <span className="rounded bg-dcs-panel px-1.5 py-0.5 font-mono text-[9px] text-slate-400">
                        {spec.instrumentClass}
                      </span>
                    </div>
                    <select
                      value={spec.mappedColumn ?? ''}
                      onChange={(e) => mapColumnToTag(spec.tagId, e.target.value || undefined)}
                      className="w-full rounded border border-dcs-border bg-dcs-surface px-1.5 py-1 font-mono text-[11px] text-slate-200 focus:border-sky-400 focus:outline-none"
                    >
                      <option value="">— Unmapped —</option>
                      {dataset.columns.map((c) => (
                        <option key={c.name} value={c.name}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
