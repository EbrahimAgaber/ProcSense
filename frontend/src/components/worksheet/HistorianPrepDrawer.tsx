import React, { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  FilePlus2,
  Filter,
  Loader2,
  SlidersHorizontal,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../../api/client';
import type { DatasetInfo } from '../../types';

interface HistorianPrepDrawerProps {
  open: boolean;
  dataset: DatasetInfo;
  onClose: () => void;
  onDatasetUpdated: (updated: DatasetInfo) => Promise<void>;
}

type PrepTab = 'filter' | 'resample' | 'merge';

export const HistorianPrepDrawer: React.FC<HistorianPrepDrawerProps> = ({
  open,
  dataset,
  onClose,
  onDatasetUpdated,
}) => {
  const [tab, setTab] = useState<PrepTab>('filter');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const numericCols = useMemo(
    () => dataset.columns.filter((c) => c.is_numeric).map((c) => c.name),
    [dataset.columns]
  );

  const defaultTimeCol = useMemo(() => {
    const candidate = dataset.columns.find((c) =>
      /time|date|stamp|ts/i.test(c.name)
    );
    return candidate?.name ?? dataset.columns[0]?.name ?? '';
  }, [dataset.columns]);

  // Tab 1: Filter & Despike state
  const [useCondition, setUseCondition] = useState(true);
  const [condCol, setCondCol] = useState(
    numericCols.find((c) => /^FT/i.test(c)) ?? numericCols[0] ?? dataset.columns[0]?.name ?? ''
  );
  const [condOp, setCondOp] = useState<'>' | '>=' | '<' | '<=' | '==' | '!='>('>');
  const [condVal, setCondVal] = useState('20');
  const [useDespike, setUseDespike] = useState(false);
  const [despikeSigma, setDespikeSigma] = useState(4);
  const [outlierAction, setOutlierAction] = useState<'clip' | 'null' | 'drop_rows'>('clip');

  // Tab 2: Resample state
  const [timeCol, setTimeCol] = useState(defaultTimeCol);
  const [intervalVal, setIntervalVal] = useState(5);
  const [aggregation, setAggregation] = useState<'mean' | 'median' | 'last' | 'min' | 'max'>('mean');
  const [fillMode, setFillMode] = useState<'none' | 'ffill' | 'linear'>('ffill');

  // Tab 3: Merge CSV / Excel state
  const [mergeMode, setMergeMode] = useState<'columns_by_time' | 'columns_by_row' | 'append_rows'>(
    'columns_by_time'
  );
  const [mergePrimaryTime, setMergePrimaryTime] = useState(defaultTimeCol);
  const [mergeSecondaryTime, setMergeSecondaryTime] = useState(defaultTimeCol);
  const [mergeTolerance, setMergeTolerance] = useState('5');
  const [mergeSuffix, setMergeSuffix] = useState('_ext');
  const [mergeFile, setMergeFile] = useState<File | null>(null);
  const mergeFileRef = useRef<HTMLInputElement | null>(null);

  const activeTimeCol = dataset.columns.some((c) => c.name === timeCol)
    ? timeCol
    : defaultTimeCol;
  const activeCondCol = dataset.columns.some((c) => c.name === condCol)
    ? condCol
    : dataset.columns[0]?.name ?? '';
  const activePrimaryTime = dataset.columns.some((c) => c.name === mergePrimaryTime)
    ? mergePrimaryTime
    : defaultTimeCol;

  const isIsoPreview = useMemo(() => {
    const sample = dataset.preview?.[0]?.[activeTimeCol];
    if (typeof sample !== 'string') return false;
    return /[-/:T]/.test(sample) && Number.isFinite(Date.parse(sample));
  }, [dataset.preview, activeTimeCol]);

  if (!open) return null;

  const handleApplyFilter = async () => {
    if (!useCondition && !useDespike) {
      setError('Enable at least one rule (Shutdown/Regime filter or ±σ Despike).');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.filterDataset({
        dataset_id: dataset.dataset_id,
        condition_column: useCondition ? activeCondCol : null,
        condition_op: condOp,
        condition_value: useCondition ? condVal : null,
        trim_outliers_sigma: useDespike ? despikeSigma : null,
        outlier_action: outlierAction,
      });
      await onDatasetUpdated(res);
      const s = res.transform_summary;
      setNotice(
        s
          ? `Kept ${s.remainingRows.toLocaleString()} of ${s.originalRows.toLocaleString()} rows (${s.rowsRemoved.toLocaleString()} removed, ${s.outliersHandled.toLocaleString()} spikes handled).`
          : `Dataset updated (${res.rows.toLocaleString()} rows).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to filter historian dataset.');
    } finally {
      setBusy(false);
    }
  };

  const handleApplyResample = async () => {
    if (!activeTimeCol) {
      setError('Select a timestamp column to resample.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.resampleDataset({
        dataset_id: dataset.dataset_id,
        time_column: activeTimeCol,
        interval: intervalVal,
        aggregation,
        fill_mode: fillMode,
      });
      await onDatasetUpdated(res);
      const s = res.transform_summary;
      setNotice(
        s
          ? `Resampled ${s.originalRows.toLocaleString()} → ${s.resampledRows.toLocaleString()} rows (${s.filledCells.toLocaleString()} gap cells filled).`
          : `Resampled dataset (${res.rows.toLocaleString()} rows).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Time-grid resampling failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleApplyMerge = async () => {
    if (!mergeFile) {
      setError('Choose a second CSV or Excel (.xlsx) historian file to merge.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const tolNum = mergeTolerance.trim() !== '' ? Number(mergeTolerance) : undefined;
      const res = await api.mergeDatasetFile({
        dataset_id: dataset.dataset_id,
        file: mergeFile,
        mode: mergeMode,
        primary_time_column: mergeMode === 'columns_by_time' ? activePrimaryTime : undefined,
        secondary_time_column:
          mergeMode === 'columns_by_time'
            ? mergeSecondaryTime.trim() || activePrimaryTime
            : undefined,
        tolerance: mergeMode === 'columns_by_time' && tolNum !== undefined && Number.isFinite(tolNum) ? tolNum : undefined,
        suffix: mergeSuffix || '_ext',
      });
      await onDatasetUpdated(res);
      const s = res.transform_summary;
      setNotice(
        s
          ? `Merged "${mergeFile.name}": ${s.mergedRows.toLocaleString()} rows, ${s.matchedRows.toLocaleString()} matched, +${s.addedColumns} column(s).`
          : `Merged "${mergeFile.name}" (${res.rows.toLocaleString()} rows × ${res.cols} cols).`
      );
      setMergeFile(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to merge file.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="region"
      aria-label="Historian Data Preparation Studio"
      className="border-b border-piw-border bg-slate-50/90 px-4 py-3 text-xs"
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-1.5 font-semibold text-slate-900">
            <SlidersHorizontal className="h-3.5 w-3.5 text-piw-accent" />
            <span>Historian Data Prep Studio</span>
          </div>

          <div
            role="tablist"
            aria-label="Historian data preparation tools"
            className="inline-flex rounded-md bg-slate-200/70 p-0.5 text-[11px]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'filter'}
              onClick={() => {
                setTab('filter');
                setError(null);
              }}
              className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium transition-colors ${
                tab === 'filter' ? 'bg-white text-piw-accent shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Filter className="h-3 w-3" />
              Shutdown Filter &amp; Despike
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'resample'}
              onClick={() => {
                setTab('resample');
                setError(null);
              }}
              className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium transition-colors ${
                tab === 'resample' ? 'bg-white text-piw-accent shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Clock className="h-3 w-3" />
              Time-Grid Resample
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'merge'}
              onClick={() => {
                setTab('merge');
                setError(null);
              }}
              className={`inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium transition-colors ${
                tab === 'merge' ? 'bg-white text-piw-accent shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FilePlus2 className="h-3 w-3" />
              Merge CSV / Excel
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close Historian Data Prep Studio"
          className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* TAB 1: SHUTDOWN FILTER & DESPIKE */}
      {tab === 'filter' && (
        <div className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-3">
          <div className="space-y-1.5">
            <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-800">
              <input
                type="checkbox"
                checked={useCondition}
                onChange={(e) => setUseCondition(e.target.checked)}
                className="accent-piw-accent"
              />
              Keep rows matching operating regime (remove shutdown/idle)
            </label>
            <div className="flex items-center gap-1.5">
              <select
                aria-label="Regime filter column"
                disabled={!useCondition}
                value={activeCondCol}
                onChange={(e) => setCondCol(e.target.value)}
                className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px] disabled:opacity-40"
              >
                {dataset.columns.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Regime filter operator"
                disabled={!useCondition}
                value={condOp}
                onChange={(e) => setCondOp(e.target.value as typeof condOp)}
                className="rounded border border-slate-300 bg-white px-1.5 py-1 font-mono text-[11px] disabled:opacity-40"
              >
                <option value=">">&gt;</option>
                <option value=">=">&gt;=</option>
                <option value="<">&lt;</option>
                <option value="<=">&lt;=</option>
                <option value="==">==</option>
                <option value="!=">!=</option>
              </select>
              <input
                type="text"
                aria-label="Regime filter value"
                disabled={!useCondition}
                value={condVal}
                onChange={(e) => setCondVal(e.target.value)}
                placeholder="e.g. 20 or Normal"
                className="w-28 rounded border border-slate-300 px-2 py-1 font-mono text-[11px] focus:border-piw-accent focus:outline-none disabled:opacity-40"
              />
            </div>
          </div>

          <div className="h-9 w-px bg-slate-200 hidden sm:block" />

          <div className="space-y-1.5">
            <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-800">
              <input
                type="checkbox"
                checked={useDespike}
                onChange={(e) => setUseDespike(e.target.checked)}
                className="accent-piw-accent"
              />
              Despike sensor outliers (±σ across numeric tags)
            </label>
            <div className="flex items-center gap-1.5">
              <span className="text-[10.5px] text-slate-500">Threshold</span>
              <input
                type="number"
                aria-label="Outlier sigma threshold"
                min={1.5}
                max={10}
                step={0.5}
                disabled={!useDespike}
                value={despikeSigma}
                onChange={(e) => setDespikeSigma(Number(e.target.value))}
                className="w-16 rounded border border-slate-300 px-2 py-1 font-mono text-[11px] disabled:opacity-40"
              />
              <span className="text-[10.5px] text-slate-500">σ →</span>
              <select
                aria-label="Outlier handling action"
                disabled={!useDespike}
                value={outlierAction}
                onChange={(e) => setOutlierAction(e.target.value as typeof outlierAction)}
                className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] disabled:opacity-40"
              >
                <option value="clip">Clip to ±σ bound</option>
                <option value="null">Set to NaN (for ffill)</option>
                <option value="drop_rows">Drop outlier rows</option>
              </select>
            </div>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={handleApplyFilter}
            className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-md bg-piw-accent px-3.5 text-[11.5px] font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Filter className="h-3.5 w-3.5" />}
            Apply Filter / Despike
          </button>
        </div>
      )}

      {/* TAB 2: TIME-GRID RESAMPLING */}
      {tab === 'resample' && (
        <div className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-3">
          <div>
            <label className="mb-1 block text-[10.5px] font-semibold text-slate-600">
              Time / Index Column
            </label>
            <select
              aria-label="Time column for resampling"
              value={activeTimeCol}
              onChange={(e) => setTimeCol(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px]"
            >
              {dataset.columns.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-[10.5px] font-semibold text-slate-600">
              Interval ({isIsoPreview ? 'seconds' : 'axis units'})
            </label>
            <div className="flex items-center gap-1">
              <input
                type="number"
                aria-label="Resample interval"
                min={0.001}
                step="any"
                value={intervalVal}
                onChange={(e) => setIntervalVal(Number(e.target.value))}
                className="w-20 rounded border border-slate-300 px-2 py-1 font-mono text-[11px]"
              />
              {(isIsoPreview
                ? [
                    { label: '1m', val: 60 },
                    { label: '5m', val: 300 },
                    { label: '15m', val: 900 },
                    { label: '1h', val: 3600 },
                  ]
                : [
                    { label: '2×', val: 2 },
                    { label: '5×', val: 5 },
                    { label: '10×', val: 10 },
                    { label: '30×', val: 30 },
                  ]
              ).map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => setIntervalVal(p.val)}
                  className={`rounded border px-1.5 py-1 font-mono text-[10px] ${
                    intervalVal === p.val
                      ? 'border-piw-accent bg-blue-50 font-semibold text-piw-accent'
                      : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[10.5px] font-semibold text-slate-600">
              Aggregation
            </label>
            <select
              aria-label="Resample aggregation"
              value={aggregation}
              onChange={(e) => setAggregation(e.target.value as typeof aggregation)}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
            >
              <option value="mean">Mean (Average)</option>
              <option value="median">Median (Robust)</option>
              <option value="last">Last Sample</option>
              <option value="min">Minimum</option>
              <option value="max">Maximum</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-[10.5px] font-semibold text-slate-600">
              Gap Fill
            </label>
            <select
              aria-label="Resample gap fill mode"
              value={fillMode}
              onChange={(e) => setFillMode(e.target.value as typeof fillMode)}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
            >
              <option value="ffill">Forward Fill (Step)</option>
              <option value="linear">Linear Interpolation</option>
              <option value="none">Keep Occupied Buckets Only</option>
            </select>
          </div>

          <button
            type="button"
            disabled={busy || !(intervalVal > 0)}
            onClick={handleApplyResample}
            className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-md bg-piw-accent px-3.5 text-[11.5px] font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Clock className="h-3.5 w-3.5" />}
            Resample Grid
          </button>
        </div>
      )}

      {/* TAB 3: MERGE SECOND CSV / EXCEL FILE */}
      {tab === 'merge' && (
        <div className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-3">
          <div>
            <label className="mb-1 block text-[10.5px] font-semibold text-slate-600">
              Second Historian / Lab File (.csv, .xlsx)
            </label>
            <input
              ref={mergeFileRef}
              type="file"
              accept=".csv,.xlsx"
              className="hidden"
              onChange={(e) => {
                setMergeFile(e.target.files?.[0] ?? null);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => mergeFileRef.current?.click()}
              className="inline-flex h-7 items-center gap-1.5 rounded border border-slate-300 bg-slate-50 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
            >
              <Upload className="h-3.5 w-3.5 text-slate-500" />
              <span className="max-w-[180px] truncate">
                {mergeFile ? mergeFile.name : 'Select CSV / Excel…'}
              </span>
            </button>
          </div>

          <div>
            <label className="mb-1 block text-[10.5px] font-semibold text-slate-600">
              Join Strategy
            </label>
            <select
              aria-label="Merge join strategy"
              value={mergeMode}
              onChange={(e) => setMergeMode(e.target.value as typeof mergeMode)}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
            >
              <option value="columns_by_time">Nearest Timestamp (merge_asof)</option>
              <option value="columns_by_row">Row-Index Column Join</option>
              <option value="append_rows">Append Shift Rows</option>
            </select>
          </div>

          {mergeMode === 'columns_by_time' && (
            <>
              <div>
                <label className="mb-1 block text-[10.5px] font-semibold text-slate-600">
                  Primary Time Col
                </label>
                <select
                  aria-label="Primary merge time column"
                  value={activePrimaryTime}
                  onChange={(e) => setMergePrimaryTime(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px]"
                >
                  {dataset.columns.map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[10.5px] font-semibold text-slate-600">
                  Secondary Time Col
                </label>
                <input
                  type="text"
                  aria-label="Secondary merge time column"
                  value={mergeSecondaryTime}
                  onChange={(e) => setMergeSecondaryTime(e.target.value)}
                  placeholder={activePrimaryTime}
                  className="w-32 rounded border border-slate-300 px-2 py-1 font-mono text-[11px]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[10.5px] font-semibold text-slate-600">
                  Tolerance
                </label>
                <input
                  type="number"
                  aria-label="Merge time tolerance"
                  min={0}
                  step="any"
                  value={mergeTolerance}
                  onChange={(e) => setMergeTolerance(e.target.value)}
                  placeholder="Any"
                  className="w-20 rounded border border-slate-300 px-2 py-1 font-mono text-[11px]"
                />
              </div>
            </>
          )}

          {mergeMode !== 'append_rows' && (
            <div>
              <label className="mb-1 block text-[10.5px] font-semibold text-slate-600">
                Collision Suffix
              </label>
              <input
                type="text"
                aria-label="Column collision suffix"
                value={mergeSuffix}
                onChange={(e) => setMergeSuffix(e.target.value)}
                className="w-16 rounded border border-slate-300 px-2 py-1 font-mono text-[11px]"
              />
            </div>
          )}

          <button
            type="button"
            disabled={busy || !mergeFile}
            onClick={handleApplyMerge}
            className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-md bg-piw-accent px-3.5 text-[11.5px] font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FilePlus2 className="h-3.5 w-3.5" />}
            Merge File
          </button>
        </div>
      )}

      {notice && (
        <div className="mt-2 flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-medium text-emerald-800">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
          <span>{notice}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mt-2 rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] font-medium text-red-700"
        >
          {error}
        </div>
      )}
    </div>
  );
};
