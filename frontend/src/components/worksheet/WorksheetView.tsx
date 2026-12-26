import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type PaginationState,
  type SortingState,
} from '@tanstack/react-table';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Database,
  Download,
  FileSpreadsheet,
  Link2,
  Search,
  SlidersHorizontal,
  Sparkles,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { api } from '../../api/client';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import { HistorianPrepDrawer } from './HistorianPrepDrawer';

export const WorksheetView: React.FC = () => {
  const dataset = useWorkbenchStore((s) => s.dataset);
  const replayRows = useWorkbenchStore((s) => s.replayRows);
  const replayIndex = useWorkbenchStore((s) => s.replayIndex);
  const setReplayIndex = useWorkbenchStore((s) => s.setReplayIndex);
  const setDataset = useWorkbenchStore((s) => s.setDataset);
  const tagRegistry = useWorkbenchStore((s) => s.tagRegistry);
  const mapColumnToTag = useWorkbenchStore((s) => s.mapColumnToTag);
  const autoMapColumns = useWorkbenchStore((s) => s.autoMapColumns);
  const brushedRowIndices = useWorkbenchStore((s) => s.brushedRowIndices);
  const clearBrushedRows = useWorkbenchStore((s) => s.clearBrushedRows);
  const brushedSet = useMemo(() => new Set(brushedRowIndices), [brushedRowIndices]);

  const [loading, setLoading] = useState(false);
  const [windowLoading, setWindowLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sorting, setSorting] = useState<SortingState>([]);
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 50 });
  const [columnFilter, setColumnFilter] = useState('');
  const [rowSearch, setRowSearch] = useState('');
  const [debouncedRowSearch, setDebouncedRowSearch] = useState('');
  const [windowRows, setWindowRows] = useState<Record<string, unknown>[]>([]);
  const [windowTotalRows, setWindowTotalRows] = useState(0);
  const [windowFilteredRows, setWindowFilteredRows] = useState(0);
  const [cleanStrategy, setCleanStrategy] = useState<'ffill' | 'mean' | 'median' | 'drop'>('ffill');
  const [showMapper, setShowMapper] = useState(true);
  const [prepOpen, setPrepOpen] = useState(false);
  const [formulaOpen, setFormulaOpen] = useState(false);
  const [formulaName, setFormulaName] = useState('delta_T');
  const [formulaExpr, setFormulaExpr] = useState('[TT-101] - [TT-102]');
  const [formulaBusy, setFormulaBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setSorting([]);
    setColumnFilter('');
    setRowSearch('');
    setDebouncedRowSearch('');
    setPagination((prev) => ({ ...prev, pageIndex: 0 }));
  }, [dataset?.dataset_id]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedRowSearch(rowSearch.trim());
      setPagination((prev) => (prev.pageIndex === 0 ? prev : { ...prev, pageIndex: 0 }));
    }, 200);
    return () => window.clearTimeout(timer);
  }, [rowSearch]);

  useEffect(() => {
    if (!dataset) {
      setWindowRows([]);
      setWindowTotalRows(0);
      setWindowFilteredRows(0);
      return;
    }
    const controller = new AbortController();
    setWindowLoading(true);
    const activeSort = sorting[0];
    api
      .getDatasetWindow(
        dataset.dataset_id,
        {
          offset: pagination.pageIndex * pagination.pageSize,
          limit: pagination.pageSize,
          sortBy: activeSort?.id,
          sortDir: activeSort ? (activeSort.desc ? 'desc' : 'asc') : undefined,
          search: debouncedRowSearch || undefined,
        },
        controller.signal
      )
      .then((res) => {
        if (controller.signal.aborted) return;
        setWindowRows(res.rows);
        setWindowTotalRows(res.total_rows);
        setWindowFilteredRows(res.filtered_rows);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Failed to load table window.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setWindowLoading(false);
      });
    return () => controller.abort();
  }, [
    dataset?.dataset_id,
    dataset?.rows,
    pagination.pageIndex,
    pagination.pageSize,
    sorting,
    debouncedRowSearch,
  ]);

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

  const handleExport = async (format: 'csv' | 'xlsx') => {
    if (!dataset) return;
    setLoading(true);
    setError(null);
    try {
      const blob = await api.exportDatasetBlob(dataset.dataset_id, format);
      const baseName =
        dataset.filename.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.[^.]+$/, '') || 'dataset';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${baseName}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to export ${format.toUpperCase()}.`);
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

  const filteredDatasetColumns = useMemo(() => {
    if (!dataset) return [];
    const q = columnFilter.trim().toLowerCase();
    if (!q) return dataset.columns;
    return dataset.columns.filter((col) => {
      if (col.name.toLowerCase().includes(q)) return true;
      const mappedTags = colToTags[col.name];
      if (mappedTags && mappedTags.some((t) => t.toLowerCase().includes(q))) return true;
      return false;
    });
  }, [dataset, columnFilter, colToTags]);

  const columns = useMemo<ColumnDef<Record<string, unknown>>[]>(() => {
    return filteredDatasetColumns.map((col) => ({
      id: col.name,
      accessorFn: (row) => row[col.name],
      meta: { isNumeric: col.is_numeric },
      header: () => (
        <div className="flex flex-col whitespace-nowrap text-left">
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-[11px] font-semibold text-piw-ink">{col.name}</span>
            {colToTags[col.name] && (
              <span className="font-mono text-[10px] font-medium text-piw-accent">
                → {colToTags[col.name].join(', ')}
              </span>
            )}
            {(col.is_frozen || col.is_constant) && (
              <span
                title={
                  col.is_constant
                    ? 'Constant / zero-variance tag'
                    : `Frozen sensor detected (${col.frozen_run_max ?? 0} consecutive identical readings)`
                }
                className="rounded bg-amber-100 px-1 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wide text-amber-800"
              >
                {col.is_constant ? 'CONST' : 'FROZEN'}
              </span>
            )}
            {(col.bad_quality_count ?? 0) > 0 && (
              <span
                title={`${col.bad_quality_count} SCADA/historian bad-quality status tokens coerced to missing`}
                className="rounded bg-red-100 px-1 py-0.5 font-mono text-[9px] font-semibold text-piw-crit"
              >
                Bad:{col.bad_quality_count}
              </span>
            )}
          </div>
          <span className="font-mono tabular-nums text-[10px] font-normal text-piw-inkMuted">
            {col.is_numeric && col.mean !== undefined && col.mean !== null
              ? `μ=${col.mean.toFixed(1)} · σ=${(col.std ?? 0).toFixed(1)}`
              : col.dtype}
          </span>
        </div>
      ),
      cell: (info) => {
        const v = info.getValue();
        if (v === null || v === undefined) {
          return <span className="font-mono text-piw-crit">NaN</span>;
        }
        if (typeof v === 'number') {
          return (
            <span className="block text-right font-mono tabular-nums text-piw-ink">
              {Number.isInteger(v) ? v : v.toFixed(3)}
            </span>
          );
        }
        const s = String(v);
        if (col.name.toLowerCase().includes('fault') && s !== 'Normal' && s !== '0') {
          return (
            <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-piw-crit">
              <span aria-hidden="true">✖</span>
              {s}
            </span>
          );
        }
        if (col.name.toLowerCase().includes('fault') && (s === 'Normal' || s === '0')) {
          return (
            <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-piw-nominal">
              <span aria-hidden="true">●</span>
              {s === '0' ? 'Normal (0)' : 'Normal'}
            </span>
          );
        }
        return <span className="font-mono text-piw-inkSecondary">{s}</span>;
      },
    }));
  }, [filteredDatasetColumns, colToTags]);

  const computedPageCount =
    windowFilteredRows > 0 ? Math.ceil(windowFilteredRows / pagination.pageSize) : 0;

  const table = useReactTable({
    data: windowRows,
    columns,
    pageCount: computedPageCount,
    manualPagination: true,
    manualSorting: true,
    state: { sorting, pagination },
    onSortingChange: (updater) => {
      setSorting(updater);
      setPagination((prev) => ({ ...prev, pageIndex: 0 }));
    },
    onPaginationChange: setPagination,
    getCoreRowModel: getCoreRowModel(),
  });

  const instrumentTags = useMemo(
    () =>
      Object.values(tagRegistry).filter(
        (t) => t.kind === 'sensor' || t.kind === 'controller' || t.kind === 'valve'
      ),
    [tagRegistry]
  );

  const pageCount = table.getPageCount();
  const isTruncated = Boolean(dataset && dataset.rows > replayRows.length);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-piw-canvas text-xs text-piw-ink">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-piw-border bg-piw-surface px-4 py-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-[13px] font-semibold text-piw-ink">Data Worksheet</h1>
          {dataset && (
            <span className="font-mono tabular-nums text-[11px] text-piw-inkMuted">
              {dataset.filename} · {dataset.rows.toLocaleString()} rows × {dataset.cols} cols
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleLoadSample}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-md bg-piw-accent px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-piw-accentHover disabled:opacity-50"
          >
            <Database className="h-3.5 w-3.5" />
            Load Sample CSTR
          </button>

          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-md border border-piw-borderStrong bg-piw-surface px-3 py-1.5 text-xs font-medium text-piw-inkSecondary transition-colors hover:bg-piw-hover hover:text-piw-ink disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5 text-piw-inkMuted" />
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
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-piw-inkMuted" />
                <input
                  type="text"
                  aria-label="Search rows"
                  placeholder="Search rows…"
                  value={rowSearch}
                  onChange={(e) => setRowSearch(e.target.value)}
                  className="w-36 rounded-md border border-piw-borderStrong bg-piw-surface py-1 pl-7 pr-6 text-[11px] text-piw-ink placeholder:text-piw-inkMuted focus:border-piw-accent focus:outline-none"
                />
                {rowSearch && (
                  <button
                    type="button"
                    onClick={() => setRowSearch('')}
                    aria-label="Clear row search"
                    className="absolute right-1.5 rounded p-0.5 text-piw-inkMuted hover:text-piw-ink"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-piw-inkMuted" />
                <input
                  type="text"
                  aria-label="Filter columns"
                  placeholder="Filter columns…"
                  value={columnFilter}
                  onChange={(e) => setColumnFilter(e.target.value)}
                  className="w-36 rounded-md border border-piw-borderStrong bg-piw-surface py-1 pl-7 pr-6 text-[11px] text-piw-ink placeholder:text-piw-inkMuted focus:border-piw-accent focus:outline-none"
                />
                {columnFilter && (
                  <button
                    type="button"
                    onClick={() => setColumnFilter('')}
                    aria-label="Clear column filter"
                    className="absolute right-1.5 rounded p-0.5 text-piw-inkMuted hover:text-piw-ink"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => handleExport('csv')}
                disabled={loading}
                className="flex items-center gap-1 rounded-md border border-piw-borderStrong bg-piw-surface px-2.5 py-1.5 text-[11px] font-medium text-piw-inkSecondary transition-colors hover:bg-piw-hover hover:text-piw-ink disabled:opacity-50"
                title="Export dataset as CSV"
              >
                <Download className="h-3.5 w-3.5 text-piw-inkMuted" />
                Export CSV
              </button>

              <button
                type="button"
                onClick={() => handleExport('xlsx')}
                disabled={loading}
                className="flex items-center gap-1 rounded-md border border-piw-borderStrong bg-piw-surface px-2.5 py-1.5 text-[11px] font-medium text-piw-inkSecondary transition-colors hover:bg-piw-hover hover:text-piw-ink disabled:opacity-50"
                title="Export dataset as Excel (.xlsx)"
              >
                <Download className="h-3.5 w-3.5 text-piw-inkMuted" />
                Export XLSX
              </button>

              <div className="flex items-center gap-1 rounded-md border border-piw-borderStrong bg-piw-surface px-1.5 py-0.5">
                <select
                  aria-label="Missing value cleaning strategy"
                  value={cleanStrategy}
                  onChange={(e) => setCleanStrategy(e.target.value as typeof cleanStrategy)}
                  className="bg-transparent py-0.5 text-[11px] text-piw-ink focus:outline-none"
                >
                  <option value="ffill">Forward Fill NaNs</option>
                  <option value="mean">Impute Mean</option>
                  <option value="median">Impute Median</option>
                  <option value="drop">Drop Missing Rows</option>
                </select>
                <button
                  onClick={handleClean}
                  disabled={loading}
                  className="flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-piw-inkSecondary transition-colors hover:bg-piw-hover hover:text-piw-ink"
                >
                  <Sparkles className="h-3 w-3 text-piw-accent" /> Clean
                </button>
              </div>

              <button
                type="button"
                onClick={() => setPrepOpen((v) => !v)}
                aria-pressed={prepOpen}
                title="Visual historian shutdown filter, outlier despiking, time-grid resampling & CSV/Excel merge"
                className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  prepOpen
                    ? 'border-piw-accentBorder bg-piw-accentSoft text-piw-accent'
                    : 'border-piw-borderStrong bg-piw-surface text-piw-inkSecondary hover:bg-piw-hover hover:text-piw-ink'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" /> Data Prep
              </button>

              <button
                type="button"
                onClick={() => setFormulaOpen((v) => !v)}
                aria-pressed={formulaOpen}
                className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  formulaOpen
                    ? 'border-piw-accentBorder bg-piw-accentSoft text-piw-accent'
                    : 'border-piw-borderStrong bg-piw-surface text-piw-inkSecondary hover:bg-piw-hover hover:text-piw-ink'
                }`}
              >
                <span className="font-mono font-bold">f(x)</span> Formula Col
              </button>

              <button
                onClick={() => setShowMapper((v) => !v)}
                aria-pressed={showMapper}
                className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  showMapper
                    ? 'border-piw-accentBorder bg-piw-accentSoft text-piw-accent'
                    : 'border-piw-borderStrong bg-piw-surface text-piw-inkSecondary hover:bg-piw-hover hover:text-piw-ink'
                }`}
              >
                <Link2 className="h-3.5 w-3.5" /> Tag Mapper
              </button>
            </>
          )}
        </div>
      </div>

      {dataset && (
        <HistorianPrepDrawer
          open={prepOpen}
          dataset={dataset}
          onClose={() => setPrepOpen(false)}
          onDatasetUpdated={loadFullRowsAndSet}
        />
      )}

      {formulaOpen && dataset && (
        <div className="flex flex-wrap items-center gap-2 border-b border-piw-border bg-blue-50/50 px-4 py-2 text-xs">
          <span className="font-mono text-[11px] font-bold text-piw-accent">Derived Column f(x)</span>
          <input
            type="text"
            value={formulaName}
            onChange={(e) => setFormulaName(e.target.value)}
            placeholder="New column name"
            className="w-36 rounded-md border border-piw-borderStrong bg-white px-2 py-1 font-mono text-xs focus:border-piw-accent focus:outline-none"
          />
          <span className="font-mono text-slate-400">=</span>
          <input
            type="text"
            value={formulaExpr}
            onChange={(e) => setFormulaExpr(e.target.value)}
            placeholder="e.g. [TT-101] - [TT-102], diff([TT-101]), rolling_mean([FT-101], 10), zscore([PT-101])"
            className="min-w-[280px] flex-1 rounded-md border border-piw-borderStrong bg-white px-2.5 py-1 font-mono text-xs focus:border-piw-accent focus:outline-none"
          />
          <button
            type="button"
            disabled={formulaBusy || !formulaName.trim() || !formulaExpr.trim()}
            onClick={async () => {
              setFormulaBusy(true);
              setError(null);
              try {
                const updated = await api.runFormulaColumn({
                  dataset_id: dataset.dataset_id,
                  new_column: formulaName.trim(),
                  expression: formulaExpr.trim(),
                });
                await loadFullRowsAndSet(updated);
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Formula evaluation failed.');
              } finally {
                setFormulaBusy(false);
              }
            }}
            className="rounded-md bg-piw-accent px-3 py-1 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {formulaBusy ? 'Computing…' : 'Add Column'}
          </button>
          <span className="text-[10.5px] text-piw-inkMuted">
            Supports: <code className="font-mono">[Col]</code>, <code className="font-mono">+ - * / ^</code>,{' '}
            <code className="font-mono">ln, log, exp, sqrt, abs, diff, lag, rolling_mean, zscore, if</code>
          </span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="border-b border-red-200 bg-piw-critSoft px-4 py-2 text-xs font-medium text-piw-crit"
        >
          {error}
        </div>
      )}

      {isTruncated && dataset && (
        <div className="border-b border-blue-200 bg-blue-50 px-4 py-1.5 text-[11px] font-medium text-blue-900">
          Server-windowed mode active: browsing, sorting, and searching all{' '}
          <span className="font-mono font-semibold tabular-nums">{dataset.rows.toLocaleString()}</span> rows
          on demand (Live Replay buffers the first{' '}
          <span className="font-mono font-semibold tabular-nums">{replayRows.length.toLocaleString()}</span> rows).
        </div>
      )}

      {dataset && ((dataset.bad_quality_total ?? 0) > 0 || (dataset.frozen_columns?.length ?? 0) > 0) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-amber-200 bg-amber-50/90 px-4 py-1.5 text-[11px] text-amber-900">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-700" />
            Historian Quality Diagnostics:
          </span>
          {(dataset.bad_quality_total ?? 0) > 0 && (
            <span>
              Sanitized{' '}
              <strong className="font-mono tabular-nums">{dataset.bad_quality_total?.toLocaleString()}</strong>{' '}
              SCADA bad-quality token{dataset.bad_quality_total === 1 ? '' : 's'} (e.g. BAD / I/O Timeout) to missing values — use{' '}
              <strong className="font-semibold">Clean</strong> to impute.
            </span>
          )}
          {(dataset.frozen_columns?.length ?? 0) > 0 && (
            <span>
              Frozen / flatline sensor{dataset.frozen_columns!.length === 1 ? '' : 's'} flagged:{' '}
              <strong className="font-mono">{dataset.frozen_columns!.join(', ')}</strong> (exclude in FDD Lab before PCA).
            </span>
          )}
        </div>
      )}

      {!dataset ? (
        <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
          <div className="max-w-lg rounded-xl border border-piw-border bg-piw-surface p-8 shadow-card">
            <FileSpreadsheet className="mx-auto mb-3 h-9 w-9 text-piw-accent" />
            <h2 className="text-base font-semibold text-piw-ink">No Process Dataset Loaded</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-piw-inkSecondary">
              Load the built-in Exothermic CSTR historian dataset (1,500 timestamps, 4 fault modes)
              or upload your own Aspen Plus Dynamics or DCS CSV/Excel file.
            </p>
            <div className="mt-5 flex justify-center gap-2.5">
              <button
                onClick={handleLoadSample}
                disabled={loading}
                className="flex items-center gap-1.5 rounded-md bg-piw-accent px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-piw-accentHover disabled:opacity-50"
              >
                <Database className="h-4 w-4" />
                {loading ? 'Loading...' : 'Load Sample CSTR Dataset'}
              </button>
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={loading}
                className="flex items-center gap-1.5 rounded-md border border-piw-borderStrong bg-piw-surface px-4 py-2 text-xs font-medium text-piw-inkSecondary transition-colors hover:bg-piw-hover hover:text-piw-ink disabled:opacity-50"
              >
                <Upload className="h-4 w-4 text-piw-inkMuted" />
                Upload CSV / XLSX
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-1 overflow-hidden">
          {/* Main High-Density Spreadsheet Grid */}
          <div className="flex flex-1 flex-col overflow-hidden bg-piw-surface">
            <div className="flex-1 overflow-auto">
              <table className="w-full border-collapse text-left text-[11px]">
                <thead className="sticky top-0 z-10 bg-piw-canvas">
                  {table.getHeaderGroups().map((hg) => (
                    <tr key={hg.id}>
                      <th className="w-12 border-b border-r border-piw-border px-2.5 py-2 text-right font-mono text-[10px] font-medium text-piw-inkMuted">
                        #
                      </th>
                      {hg.headers.map((header) => {
                        const sortDir = header.column.getIsSorted();
                        const ariaSort =
                          sortDir === 'asc'
                            ? 'ascending'
                            : sortDir === 'desc'
                              ? 'descending'
                              : 'none';
                        return (
                          <th
                            key={header.id}
                            aria-sort={ariaSort}
                            tabIndex={0}
                            onClick={header.column.getToggleSortingHandler()}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                header.column.toggleSorting();
                              }
                            }}
                            className="cursor-pointer select-none whitespace-nowrap border-b border-r border-piw-border px-2.5 py-2 transition-colors hover:bg-piw-subtle focus:outline-none focus:ring-2 focus:ring-inset focus:ring-piw-accent"
                          >
                            <div className="flex items-center justify-between gap-2">
                              {flexRender(header.column.columnDef.header, header.getContext())}
                              {sortDir === 'asc' ? (
                                <ArrowUp className="h-3 w-3 shrink-0 text-piw-accent" />
                              ) : sortDir === 'desc' ? (
                                <ArrowDown className="h-3 w-3 shrink-0 text-piw-accent" />
                              ) : (
                                <ArrowUpDown className="h-3 w-3 shrink-0 text-piw-borderStrong" />
                              )}
                            </div>
                          </th>
                        );
                      })}
                    </tr>
                  ))}
                </thead>
                <tbody>
                  {filteredDatasetColumns.length === 0 ? (
                    <tr>
                      <td
                        colSpan={1}
                        className="px-4 py-8 text-center text-xs text-piw-inkMuted"
                      >
                        No columns match &ldquo;{columnFilter}&rdquo;.
                      </td>
                    </tr>
                  ) : (
                    table.getRowModel().rows.map((row) => {
                      const globalRowIndex = pagination.pageIndex * pagination.pageSize + row.index;
                      const isActiveReplay =
                        !debouncedRowSearch && sorting.length === 0 && globalRowIndex === replayIndex;
                      const isBrushed =
                        !debouncedRowSearch && sorting.length === 0 && brushedSet.has(globalRowIndex);
                      return (
                        <tr
                          key={row.id}
                          onClick={() => {
                            if (
                              !debouncedRowSearch &&
                              sorting.length === 0 &&
                              globalRowIndex < replayRows.length
                            ) {
                              setReplayIndex(globalRowIndex);
                            }
                          }}
                          title={
                            debouncedRowSearch || sorting.length > 0
                              ? 'Clear sort/search to jump Live Replay by row index'
                              : 'Click row to jump Live Replay to this sample'
                          }
                          className={`cursor-pointer border-b border-piw-border transition-colors ${
                            isActiveReplay
                              ? 'bg-piw-accentSoft/75 hover:bg-piw-accentSoft'
                              : isBrushed
                                ? 'bg-amber-50 hover:bg-amber-100/70'
                                : 'hover:bg-piw-accentSoft/40'
                          }`}
                        >
                          <td
                            className={`border-r border-piw-border px-2.5 py-1.5 text-right font-mono tabular-nums text-[10px] ${
                              isActiveReplay
                                ? 'bg-piw-accent font-semibold text-white'
                                : isBrushed
                                  ? 'bg-amber-500 font-semibold text-white'
                                  : 'bg-piw-canvas/70 text-piw-inkMuted'
                            }`}
                          >
                            {globalRowIndex}
                          </td>
                          {row.getVisibleCells().map((cell) => (
                            <td
                              key={cell.id}
                              className="whitespace-nowrap border-r border-piw-border/70 px-3 py-1.5 text-piw-ink"
                            >
                              {flexRender(cell.column.columnDef.cell, cell.getContext())}
                            </td>
                          ))}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-piw-border bg-piw-canvas px-4 py-2 text-[11px] text-piw-inkSecondary">
              <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                <span>
                  Page{' '}
                  <span className="font-semibold text-piw-ink">
                    {pageCount === 0 ? 0 : table.getState().pagination.pageIndex + 1}
                  </span>{' '}
                  of{' '}
                  <span className="font-semibold text-piw-ink">{pageCount}</span> ·{' '}
                  {windowFilteredRows.toLocaleString()}
                  {debouncedRowSearch && windowFilteredRows !== windowTotalRows
                    ? ` / ${windowTotalRows.toLocaleString()}`
                    : ''}{' '}
                  rows{windowLoading ? ' (loading…)' : ''}
                  {columnFilter.trim() && (
                    <> · {filteredDatasetColumns.length}/{dataset.cols} cols shown</>
                  )}
                </span>
                {brushedRowIndices.length > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 font-sans text-[10px] font-semibold text-amber-800">
                    {brushedRowIndices.length} brushed
                    <button
                      type="button"
                      onClick={clearBrushedRows}
                      className="rounded p-0.5 hover:bg-amber-200/70"
                      title="Clear linked brushed selection"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </span>
                )}
                <label className="inline-flex items-center gap-1.5 text-[11px] text-piw-inkMuted">
                  <span>Rows/page</span>
                  <select
                    aria-label="Rows per page"
                    value={table.getState().pagination.pageSize}
                    onChange={(e) => table.setPageSize(Number(e.target.value))}
                    className="rounded border border-piw-borderStrong bg-piw-surface px-1.5 py-0.5 font-mono text-[11px] text-piw-ink focus:border-piw-accent focus:outline-none"
                  >
                    {[25, 50, 100, 250].map((size) => (
                      <option key={size} value={size}>
                        {size}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => table.previousPage()}
                  disabled={!table.getCanPreviousPage()}
                  className="rounded-md border border-piw-borderStrong bg-piw-surface px-2.5 py-1 text-[11px] font-medium text-piw-inkSecondary transition-colors hover:bg-piw-hover hover:text-piw-ink disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  onClick={() => table.nextPage()}
                  disabled={!table.getCanNextPage()}
                  className="rounded-md border border-piw-borderStrong bg-piw-surface px-2.5 py-1 text-[11px] font-medium text-piw-inkSecondary transition-colors hover:bg-piw-hover hover:text-piw-ink disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          </div>

          {/* Right Panel: CSV Column <-> P&ID Tag Mapper */}
          {showMapper && (
            <aside
              aria-label="Tag Mapper"
              className="flex w-72 shrink-0 flex-col border-l border-piw-border bg-piw-surface p-4"
            >
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[13px] font-semibold text-piw-ink">Tag Mapping</span>
                <button
                  onClick={autoMapColumns}
                  className="flex items-center gap-1 rounded-md border border-piw-accentBorder bg-piw-accentSoft px-2 py-1 text-[11px] font-semibold text-piw-accent transition-colors hover:bg-blue-100"
                >
                  <Wand2 className="h-3 w-3" /> Auto-Map
                </button>
              </div>
              <p className="mb-3 text-[11px] leading-relaxed text-piw-inkMuted">
                Bind P&amp;ID sensors, controllers, and valves to dataset columns for live readouts,
                DCS alarms, and FDD overlays.
              </p>

              <div className="flex-1 divide-y divide-piw-border overflow-y-auto border-t border-piw-border pr-0.5">
                {instrumentTags.map((spec) => (
                  <div key={spec.tagId} className="py-2.5">
                    <div className="mb-1 flex items-center justify-between">
                      <label
                        htmlFor={`map-${spec.tagId}`}
                        className="font-mono text-[11px] font-semibold text-piw-ink"
                      >
                        {spec.tagId}
                      </label>
                      <span className="font-mono text-[10px] text-piw-inkMuted">
                        {spec.instrumentClass}
                      </span>
                    </div>
                    <select
                      id={`map-${spec.tagId}`}
                      value={spec.mappedColumn ?? ''}
                      onChange={(e) => mapColumnToTag(spec.tagId, e.target.value || undefined)}
                      className="w-full rounded-md border border-piw-borderStrong bg-piw-surface px-2 py-1 font-mono text-[11px] text-piw-ink transition-colors focus:border-piw-accent focus:outline-none"
                    >
                      <option value="">Unmapped</option>
                      {dataset.columns.map((c) => (
                        <option key={c.name} value={c.name}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </aside>
          )}
        </div>
      )}
    </div>
  );
};
