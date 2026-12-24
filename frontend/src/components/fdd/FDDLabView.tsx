import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Brain,
  Database,
  Gauge,
  Play,
  ShieldAlert,
  Waves,
} from 'lucide-react';
import { api } from '../../api/client';
import { defaultInstrumentSigma, inferInstrumentClass } from '../../data/defaultCstrFlowsheet';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { InstrumentClass } from '../../types';
import { lttbIndices } from '../../utils/lttb';
import { PlotlyChart } from '../common/PlotlyChart';

type FddTab = 'pca' | 'pls' | 'supervised' | 'noise';

const LIGHT_INPUT_CLASS =
  'rounded-md border border-piw-borderStrong bg-piw-surface px-2.5 py-1.5 font-mono text-xs text-piw-ink transition-colors focus:border-piw-accent focus:outline-none';

function formatRate(val: number | null | undefined, decimals = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'N/A';
  return `${(val * 100).toFixed(decimals)}%`;
}

export const FDDLabView: React.FC = () => {
  const dataset = useWorkbenchStore((s) => s.dataset);
  const setDataset = useWorkbenchStore((s) => s.setDataset);
  const autoMapColumns = useWorkbenchStore((s) => s.autoMapColumns);
  const tagRegistry = useWorkbenchStore((s) => s.tagRegistry);
  const splitView = useWorkbenchStore((s) => s.splitView);
  const replayIndex = useWorkbenchStore((s) => s.replayIndex);
  const setReplayIndex = useWorkbenchStore((s) => s.setReplayIndex);

  const pcaResult = useWorkbenchStore((s) => s.pcaResult);
  const setPcaResult = useWorkbenchStore((s) => s.setPcaResult);
  const pcaContribution = useWorkbenchStore((s) => s.pcaContribution);
  const setPcaContribution = useWorkbenchStore((s) => s.setPcaContribution);
  const plsResult = useWorkbenchStore((s) => s.plsResult);
  const setPlsResult = useWorkbenchStore((s) => s.setPlsResult);
  const supervisedResult = useWorkbenchStore((s) => s.supervisedResult);
  const setSupervisedResult = useWorkbenchStore((s) => s.setSupervisedResult);
  const noiseResult = useWorkbenchStore((s) => s.noiseResult);
  const setNoiseResult = useWorkbenchStore((s) => s.setNoiseResult);

  const [tab, setTab] = useState<FddTab>('pca');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const activeReqRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      activeReqRef.current?.abort();
    };
  }, []);

  const nextAbortSignal = () => {
    activeReqRef.current?.abort();
    const ctrl = new AbortController();
    activeReqRef.current = ctrl;
    return ctrl.signal;
  };

  const numericCols = useMemo(
    () =>
      (dataset?.columns ?? [])
        .filter(
          (c) =>
            c.is_numeric &&
            !c.name.toLowerCase().includes('time') &&
            !c.name.toLowerCase().includes('fault_id')
        )
        .map((c) => c.name),
    [dataset]
  );

  const labelCandidates = useMemo(
    () => (dataset?.columns ?? []).map((c) => c.name),
    [dataset]
  );

  const frozenColumns = useMemo(
    () => dataset?.frozen_columns ?? [],
    [dataset]
  );

  const [selectedFeatures, setSelectedFeatures] = useState<string[]>([]);
  const [labelCol, setLabelCol] = useState<string>('fault_label');
  const [normalLabel, setNormalLabel] = useState<string>('Normal');

  // PCA / Dynamic PCA config + unlabeled golden-batch baseline window (P1-2 & P2-2)
  const [varianceThreshold, setVarianceThreshold] = useState(0.9);
  const [confidence, setConfidence] = useState(0.99);
  const [pcaLagOrder, setPcaLagOrder] = useState(0);
  const [useBaselineWindow, setUseBaselineWindow] = useState(false);
  const [baselineStartRow, setBaselineStartRow] = useState(0);
  const [baselineEndRow, setBaselineEndRow] = useState(200);

  // PLS Soft-Sensor config (P2-2)
  const [plsTargetCol, setPlsTargetCol] = useState<string>('AT-101');
  const [plsComponents, setPlsComponents] = useState<string>('auto');
  const [plsTrainFraction, setPlsTrainFraction] = useState<number>(0.7);
  const [plsNormalOnly, setPlsNormalOnly] = useState<boolean>(false);

  // Supervised config
  const [modelType, setModelType] = useState<'random_forest' | 'xgboost' | 'svm'>('random_forest');
  const [splitStrategy, setSplitStrategy] = useState<'chronological' | 'stratified'>('chronological');
  const [testSize, setTestSize] = useState(0.3);

  // Noise Stress-Test config
  const [noiseMultiplier, setNoiseMultiplier] = useState(1.5);
  const [augCopies, setAugCopies] = useState(3);
  const [noiseTable, setNoiseTable] = useState<
    Record<string, { instrument_class: InstrumentClass; sigma: number }>
  >({});

  useEffect(() => {
    if (!dataset) return;
    setSelectedFeatures(numericCols);
    const defaultLbl =
      labelCandidates.find((c) => c.toLowerCase() === 'fault_label') ||
      labelCandidates.find((c) => c.toLowerCase().includes('fault') && !c.toLowerCase().includes('fault_id')) ||
      labelCandidates.find((c) => c.toLowerCase().includes('label') || c.toLowerCase().includes('class')) ||
      '';
    setLabelCol(defaultLbl);
    const defaultEnd = Math.min(
      Math.max(0, dataset.rows - 1),
      Math.max(29, Math.floor(dataset.rows * 0.25))
    );
    setBaselineStartRow(0);
    setBaselineEndRow(defaultEnd);
    setUseBaselineWindow(!defaultLbl);

    const defaultTarget =
      numericCols.find((c) => c.toUpperCase() === 'AT-101') ||
      numericCols.find((c) => c.toLowerCase().includes('conc') || c.toLowerCase().includes('yield')) ||
      numericCols[numericCols.length - 1] ||
      '';
    setPlsTargetCol(defaultTarget);

    const nextNoise: Record<string, { instrument_class: InstrumentClass; sigma: number }> = {};
    for (const colSummary of dataset.columns) {
      if (!numericCols.includes(colSummary.name)) continue;
      const instClass = inferInstrumentClass(colSummary.name);
      const meanOrSpan = colSummary.mean ?? 100;
      nextNoise[colSummary.name] = {
        instrument_class: instClass,
        sigma: defaultInstrumentSigma(instClass, meanOrSpan),
      };
    }
    setNoiseTable(nextNoise);
  }, [dataset, numericCols, labelCandidates]);

  const handleLoadSample = async () => {
    const signal = nextAbortSignal();
    setLoading(true);
    setError(null);
    try {
      const info = await api.loadSampleCstr(signal);
      const rowRes = await api.getDatasetRows(info.dataset_id, 0, Math.min(info.rows, 5000), signal);
      setDataset(info, rowRes.rows);
      autoMapColumns();
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        setError(e instanceof Error ? e.message : 'Failed to load sample dataset.');
      }
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  };

  const handleRunPCA = async () => {
    if (!dataset) return;
    const signal = nextAbortSignal();
    setLoading(true);
    setError(null);
    try {
      const useWindow = useBaselineWindow || !labelCol;
      const res = await api.runPCA(
        {
          dataset_id: dataset.dataset_id,
          feature_columns: selectedFeatures,
          label_column: useWindow ? null : labelCol || null,
          normal_label: useWindow ? undefined : normalLabel || undefined,
          baseline_start_row: useWindow ? baselineStartRow : undefined,
          baseline_end_row: useWindow ? baselineEndRow : undefined,
          variance_threshold: varianceThreshold,
          confidence,
          lag_order: pcaLagOrder,
        },
        signal
      );
      setPcaResult(res);
      const firstAlarm = res.t2_alarms.findIndex((a, idx) => a || res.spe_alarms[idx]);
      const targetIdx = firstAlarm >= 0 ? firstAlarm : replayIndex;
      const contrib = await api.getPCAContributions(res.model_id, targetIdx, signal);
      setPcaContribution(contrib);
      setReplayIndex(targetIdx);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        setError(e instanceof Error ? e.message : 'PCA failed.');
      }
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  };

  const handleRunPLS = async () => {
    if (!dataset || !plsTargetCol) return;
    const predictors = selectedFeatures.filter((c) => c !== plsTargetCol);
    if (predictors.length < 2) {
      setError('Select at least 2 predictor tags distinct from the PLS target quality variable.');
      return;
    }
    const signal = nextAbortSignal();
    setLoading(true);
    setError(null);
    try {
      const res = await api.runPLS(
        {
          dataset_id: dataset.dataset_id,
          target_column: plsTargetCol,
          predictor_columns: predictors,
          n_components: plsComponents === 'auto' ? null : Number(plsComponents),
          train_fraction: plsTrainFraction,
          label_column: labelCol || null,
          normal_label: normalLabel || null,
          normal_only: plsNormalOnly && Boolean(labelCol),
        },
        signal
      );
      setPlsResult(res);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        setError(e instanceof Error ? e.message : 'PLS Soft Sensor calibration failed.');
      }
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  };

  const handleInspectPCARow = async (idx: number) => {
    if (!pcaResult) return;
    setReplayIndex(idx);
    try {
      const contrib = await api.getPCAContributions(pcaResult.model_id, idx);
      setPcaContribution(contrib);
    } catch (e) {
      console.error(e);
    }
  };

  const handleTrainSupervised = async () => {
    if (!dataset) return;
    const signal = nextAbortSignal();
    setLoading(true);
    setError(null);
    try {
      const alarmLimits = Object.values(tagRegistry)
        .filter((t) => t.mappedColumn)
        .map((t) => ({
          column: t.mappedColumn!,
          tag_id: t.tagId,
          lo: t.lo,
          hi: t.hi,
          lolo: t.lolo,
          hihi: t.hihi,
        }));

      const res = await api.trainSupervisedFDD(
        {
          dataset_id: dataset.dataset_id,
          feature_columns: selectedFeatures,
          label_column: labelCol,
          normal_label: normalLabel,
          model_type: modelType,
          split_strategy: splitStrategy,
          test_size: testSize,
          alarm_limits: alarmLimits,
        },
        signal
      );
      setSupervisedResult(res);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        setError(e instanceof Error ? e.message : 'Supervised training failed.');
      }
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  };

  const handleRunNoiseStress = async () => {
    if (!dataset) return;
    const signal = nextAbortSignal();
    setLoading(true);
    setError(null);
    try {
      const noise_configs = selectedFeatures.map((col) => ({
        column: col,
        instrument_class: noiseTable[col]?.instrument_class ?? inferInstrumentClass(col),
        sigma: noiseTable[col]?.sigma ?? 0.1,
      }));
      const res = await api.runNoiseStressTest(
        {
          dataset_id: dataset.dataset_id,
          feature_columns: selectedFeatures,
          label_column: labelCol,
          normal_label: normalLabel,
          model_type: modelType,
          split_strategy: splitStrategy,
          test_size: testSize,
          noise_configs,
          noise_multiplier: noiseMultiplier,
          augmentation_copies: augCopies,
        },
        signal
      );
      setNoiseResult(res);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        setError(e instanceof Error ? e.message : 'Noise stress-test failed.');
      }
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  };

  // LTTB downsampled index maps for large historian PCA series (> 3,000 rows)
  const pcaLttb = useMemo(() => {
    if (!pcaResult) return null;
    const n = pcaResult.t2_values.length;
    const decimated = n > 3000;
    const t2Idx = decimated ? lttbIndices(pcaResult.t2_values, 2000) : null;
    const speIdx = decimated ? lttbIndices(pcaResult.spe_values, 2000) : null;
    return {
      decimated,
      total: n,
      t2Idx,
      speIdx,
      t2X: t2Idx ? t2Idx.map((i) => pcaResult.timestamps[i]) : pcaResult.timestamps,
      t2Y: t2Idx ? t2Idx.map((i) => pcaResult.t2_values[i]) : pcaResult.t2_values,
      speX: speIdx ? speIdx.map((i) => pcaResult.timestamps[i]) : pcaResult.timestamps,
      speY: speIdx ? speIdx.map((i) => pcaResult.spe_values[i]) : pcaResult.spe_values,
    };
  }, [pcaResult]);

  const activeFrozenCount = useMemo(
    () => selectedFeatures.filter((c) => frozenColumns.includes(c)).length,
    [selectedFeatures, frozenColumns]
  );

  if (!dataset) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-piw-canvas p-8 text-center">
        <div className="max-w-md rounded-xl border border-piw-border bg-piw-surface p-8 shadow-card">
          <Brain className="mx-auto mb-3 h-9 w-9 text-piw-accent" />
          <h2 className="text-base font-semibold text-piw-ink">FDD Lab Ready</h2>
          <p className="mt-1.5 text-xs leading-relaxed text-piw-inkSecondary">
            Load the Exothermic CSTR dataset (or upload a CSV in the Worksheet) to run PCA
            Hotelling&apos;s T²/SPE monitoring, RF/XGBoost/SVM fault diagnosis, and Sim-to-Real
            Noise Stress-Testing.
          </p>
          <button
            onClick={handleLoadSample}
            disabled={loading}
            className="mt-5 inline-flex items-center gap-2 rounded-md bg-piw-accent px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-piw-accentHover"
          >
            <Database className="h-4 w-4" />
            {loading ? 'Loading...' : 'Load Sample CSTR Dataset'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-piw-canvas text-xs text-piw-ink">
      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-piw-border bg-piw-surface px-4 py-2">
        <div
          role="tablist"
          aria-label="FDD analysis modes"
          className="inline-flex items-center rounded-lg bg-piw-subtle p-0.5"
        >
          {(
            [
              { id: 'pca', label: 'PCA / Dynamic PCA', icon: Activity },
              { id: 'pls', label: 'PLS Soft Sensor', icon: Gauge },
              { id: 'supervised', label: 'Supervised FDD', icon: ShieldAlert },
              { id: 'noise', label: 'Noise Stress-Test', icon: Waves },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                role="tab"
                aria-selected={active}
                onClick={() => setTab(id)}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-piw-surface font-semibold text-piw-ink shadow-xs'
                    : 'text-piw-inkSecondary hover:text-piw-ink'
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${active ? 'text-piw-accent' : 'text-piw-inkMuted'}`} />
                {label}
              </button>
            );
          })}
        </div>

        <div className="font-mono tabular-nums text-[11px] text-piw-inkMuted">
          {dataset.filename} · {selectedFeatures.length}/{numericCols.length} features active
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="border-b border-red-200 bg-piw-critSoft px-4 py-2 text-xs font-medium text-piw-crit"
        >
          {error}
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-5">
        <div className="mx-auto max-w-7xl space-y-5">
          {/* Shared Feature Selector Bar */}
          <section className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[13px] font-semibold text-piw-ink">Process Features &amp; Labels</h2>
                <p className="text-[11px] text-piw-inkMuted">
                  Toggle sensor tags included in PCA, classifier training, and noise stress-tests.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1.5">
                  <label htmlFor="fdd-label-col" className="text-[11px] font-medium text-piw-inkSecondary">
                    Label Column
                  </label>
                  <select
                    id="fdd-label-col"
                    value={labelCol}
                    onChange={(e) => setLabelCol(e.target.value)}
                    className={LIGHT_INPUT_CLASS}
                  >
                    <option value="">None</option>
                    {labelCandidates.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center gap-1.5">
                  <label htmlFor="fdd-normal-val" className="text-[11px] font-medium text-piw-inkSecondary">
                    Normal Class
                  </label>
                  <input
                    id="fdd-normal-val"
                    type="text"
                    value={normalLabel}
                    onChange={(e) => setNormalLabel(e.target.value)}
                    className={`w-28 ${LIGHT_INPUT_CLASS}`}
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {numericCols.map((col) => {
                const active = selectedFeatures.includes(col);
                const isFrozen = frozenColumns.includes(col);
                return (
                  <button
                    key={col}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      setSelectedFeatures((prev) =>
                        prev.includes(col) ? prev.filter((x) => x !== col) : [...prev, col]
                      )
                    }
                    className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 font-mono text-[11px] font-medium transition-colors ${
                      active
                        ? isFrozen
                          ? 'border-amber-300 bg-amber-50 text-amber-900'
                          : 'border-piw-accentBorder bg-piw-accentSoft text-piw-accent'
                        : 'border-piw-border bg-piw-canvas text-piw-inkMuted hover:border-piw-borderStrong hover:text-piw-ink'
                    }`}
                  >
                    {col}
                    {isFrozen && (
                      <span className="rounded bg-amber-200/80 px-1 text-[9px] font-semibold uppercase text-amber-900">
                        FROZEN
                      </span>
                    )}
                  </button>
                );
              })}
              {activeFrozenCount > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setSelectedFeatures((prev) => prev.filter((c) => !frozenColumns.includes(c)))
                  }
                  className="ml-auto inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900 transition-colors hover:bg-amber-100"
                >
                  <AlertTriangle className="h-3 w-3 text-amber-700" />
                  Exclude Frozen Tags ({activeFrozenCount})
                </button>
              )}
            </div>
          </section>

          {/* TAB 1: PCA PROCESS MONITORING */}
          {tab === 'pca' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-end gap-4 rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                <div>
                  <label htmlFor="pca-variance" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                    Variance Retained
                  </label>
                  <input
                    id="pca-variance"
                    type="number"
                    step="0.05"
                    min="0.5"
                    max="0.99"
                    value={varianceThreshold}
                    onChange={(e) => setVarianceThreshold(Number(e.target.value))}
                    className={`w-24 tabular-nums ${LIGHT_INPUT_CLASS}`}
                  />
                </div>
                <div>
                  <label htmlFor="pca-confidence" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                    Control Limit Confidence
                  </label>
                  <select
                    id="pca-confidence"
                    value={confidence}
                    onChange={(e) => setConfidence(Number(e.target.value))}
                    className={LIGHT_INPUT_CLASS}
                  >
                    <option value={0.95}>95%</option>
                    <option value={0.99}>99%</option>
                    <option value={0.995}>99.5%</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="pca-lag-order" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                    Dynamic Lag Order (h)
                  </label>
                  <select
                    id="pca-lag-order"
                    value={pcaLagOrder}
                    onChange={(e) => setPcaLagOrder(Number(e.target.value))}
                    className={LIGHT_INPUT_CLASS}
                    title="Set h > 0 for Dynamic PCA (Ku, Storer & Georgakis) to capture process autocorrelation"
                  >
                    <option value={0}>h = 0 (Static PCA)</option>
                    <option value={1}>h = 1 (Dynamic · 2× lags)</option>
                    <option value={2}>h = 2 (Dynamic · 3× lags)</option>
                    <option value={3}>h = 3 (Dynamic · 4× lags)</option>
                    <option value={4}>h = 4 (Dynamic · 5× lags)</option>
                    <option value={5}>h = 5 (Dynamic · 6× lags)</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-end gap-2.5 border-l border-piw-border pl-3">
                  <label className="flex cursor-pointer items-center gap-1.5 pb-1.5 text-[11px] font-medium text-piw-inkSecondary">
                    <input
                      type="checkbox"
                      checked={useBaselineWindow || !labelCol}
                      disabled={!labelCol}
                      onChange={(e) => setUseBaselineWindow(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-piw-borderStrong accent-piw-accent"
                    />
                    Golden-Batch Row Window
                  </label>
                  {(useBaselineWindow || !labelCol) && (
                    <>
                      <div>
                        <label htmlFor="pca-base-start" className="mb-1 block text-[10px] font-medium text-piw-inkMuted">
                          Start Row
                        </label>
                        <input
                          id="pca-base-start"
                          type="number"
                          min={0}
                          max={Math.max(0, dataset.rows - 1)}
                          value={baselineStartRow}
                          onChange={(e) => setBaselineStartRow(Math.max(0, Number(e.target.value) || 0))}
                          className={`w-20 tabular-nums ${LIGHT_INPUT_CLASS}`}
                        />
                      </div>
                      <div>
                        <label htmlFor="pca-base-end" className="mb-1 block text-[10px] font-medium text-piw-inkMuted">
                          End Row
                        </label>
                        <input
                          id="pca-base-end"
                          type="number"
                          min={0}
                          max={Math.max(0, dataset.rows - 1)}
                          value={baselineEndRow}
                          onChange={(e) => setBaselineEndRow(Math.max(0, Number(e.target.value) || 0))}
                          className={`w-20 tabular-nums ${LIGHT_INPUT_CLASS}`}
                        />
                      </div>
                    </>
                  )}
                </div>

                <button
                  onClick={handleRunPCA}
                  disabled={loading || selectedFeatures.length < 2}
                  className="flex items-center gap-1.5 rounded-md bg-piw-accent px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-piw-accentHover disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  {loading ? 'Fitting PCA...' : 'Fit PCA & Compute T² / SPE'}
                </button>

                {pcaResult && (
                  <div className="ml-auto flex flex-wrap items-center gap-4 font-mono tabular-nums text-[11px]">
                    {(pcaResult.lag_order ?? 0) > 0 && (
                      <span className="rounded bg-blue-50 px-2 py-0.5 text-[10.5px] font-semibold text-piw-accent border border-piw-accentBorder">
                        DPCA h={pcaResult.lag_order} ({pcaResult.augmented_feature_count} lag-vars)
                      </span>
                    )}
                    <span className="text-piw-inkSecondary">
                      PCs:{' '}
                      <strong className="font-semibold text-piw-ink">
                        {pcaResult.n_components} (
                        {(
                          pcaResult.cumulative_variance[pcaResult.cumulative_variance.length - 1] *
                          100
                        ).toFixed(1)}
                        % var)
                      </strong>
                    </span>
                    {pcaResult.alarm_rate_normal !== null &&
                      pcaResult.alarm_rate_normal !== undefined && (
                        <span className="text-piw-inkSecondary">
                          Normal FAR:{' '}
                          <strong className="font-semibold text-piw-warn">
                            {(pcaResult.alarm_rate_normal * 100).toFixed(2)}%
                          </strong>
                        </span>
                      )}
                    {pcaResult.detection_rate_fault !== null &&
                      pcaResult.detection_rate_fault !== undefined && (
                        <span className="text-piw-inkSecondary">
                          Fault DR:{' '}
                          <strong className="font-semibold text-piw-nominal">
                            {(pcaResult.detection_rate_fault * 100).toFixed(1)}%
                          </strong>
                        </span>
                      )}
                  </div>
                )}
              </div>

              {pcaResult && (
                <>
                  {pcaResult.baseline_warning && (
                    <div className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-[11px] font-medium text-amber-900">
                      ▲ {pcaResult.baseline_warning}
                    </div>
                  )}
                  <div className={`grid grid-cols-1 gap-5 ${splitView ? '' : 'xl:grid-cols-2'}`}>
                    {/* Hotelling's T^2 Chart */}
                    <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                      <div className="mb-2 flex items-baseline justify-between gap-2">
                        <div>
                          <h3 className="text-[13px] font-semibold text-piw-ink">
                            Hotelling&apos;s T² Control Chart
                          </h3>
                          <p className="text-[11px] text-piw-inkMuted">
                            Click any sample point to diagnose sensor contributions on the P&amp;ID
                            {pcaLttb?.decimated &&
                              ` · LTTB decimation active (2,000 pts rendered; limits computed on all ${pcaLttb.total.toLocaleString()} rows)`}
                          </p>
                        </div>
                        <span className="shrink-0 font-mono tabular-nums text-[11px] font-semibold text-piw-crit">
                          UCL = {pcaResult.t2_limit.toFixed(2)}
                        </span>
                      </div>
                      <PlotlyChart
                        height={265}
                        data={[
                          {
                            x: pcaLttb?.t2X ?? pcaResult.timestamps,
                            y: pcaLttb?.t2Y ?? pcaResult.t2_values,
                            type: 'scatter',
                            mode: 'lines',
                            name: 'T²',
                            line: { color: '#1D4ED8', width: 1.8 },
                          },
                          {
                            x: [
                              pcaResult.timestamps[0],
                              pcaResult.timestamps[pcaResult.timestamps.length - 1],
                            ],
                            y: [pcaResult.t2_limit, pcaResult.t2_limit],
                            type: 'scatter',
                            mode: 'lines',
                            name: 'T² UCL',
                            line: { color: '#DC2626', width: 1.5, dash: 'dash' },
                          },
                          {
                            x: [pcaResult.timestamps[replayIndex]],
                            y: [pcaResult.t2_values[replayIndex]],
                            type: 'scatter',
                            mode: 'markers',
                            name: 'Selected',
                            marker: {
                              color: '#D97706',
                              size: 9,
                              line: { color: '#FFFFFF', width: 1.5 },
                            },
                          },
                        ]}
                        layout={{
                          xaxis: { title: 'Sample / Time (min)' },
                          yaxis: { title: 'Hotelling T²' },
                          showlegend: false,
                        }}
                        onPointClick={(idx) => {
                          const origIdx = pcaLttb?.t2Idx ? pcaLttb.t2Idx[idx] ?? idx : idx;
                          void handleInspectPCARow(origIdx);
                        }}
                      />
                    </div>

                    {/* SPE (Q-Statistic) Chart */}
                    <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                      <div className="mb-2 flex items-baseline justify-between gap-2">
                        <div>
                          <h3 className="text-[13px] font-semibold text-piw-ink">
                            SPE (Q-Statistic) Residual Chart
                          </h3>
                          <p className="text-[11px] text-piw-inkMuted">
                            Captures correlation breaks outside the normal PCA subspace
                            {pcaLttb?.decimated && ' · LTTB decimated'}
                          </p>
                        </div>
                        <span className="shrink-0 font-mono tabular-nums text-[11px] font-semibold text-piw-crit">
                          UCL = {pcaResult.spe_limit.toFixed(2)}
                        </span>
                      </div>
                      <PlotlyChart
                        height={265}
                        data={[
                          {
                            x: pcaLttb?.speX ?? pcaResult.timestamps,
                            y: pcaLttb?.speY ?? pcaResult.spe_values,
                            type: 'scatter',
                            mode: 'lines',
                            name: 'SPE',
                            line: { color: '#7C3AED', width: 1.8 },
                          },
                          {
                            x: [
                              pcaResult.timestamps[0],
                              pcaResult.timestamps[pcaResult.timestamps.length - 1],
                            ],
                            y: [pcaResult.spe_limit, pcaResult.spe_limit],
                            type: 'scatter',
                            mode: 'lines',
                            name: 'SPE UCL',
                            line: { color: '#DC2626', width: 1.5, dash: 'dash' },
                          },
                          {
                            x: [pcaResult.timestamps[replayIndex]],
                            y: [pcaResult.spe_values[replayIndex]],
                            type: 'scatter',
                            mode: 'markers',
                            name: 'Selected',
                            marker: {
                              color: '#D97706',
                              size: 9,
                              line: { color: '#FFFFFF', width: 1.5 },
                            },
                          },
                        ]}
                        layout={{
                          xaxis: { title: 'Sample / Time (min)' },
                          yaxis: { title: 'SPE (Q)' },
                          showlegend: false,
                        }}
                        onPointClick={(idx) => {
                          const origIdx = pcaLttb?.speIdx ? pcaLttb.speIdx[idx] ?? idx : idx;
                          void handleInspectPCARow(origIdx);
                        }}
                      />
                    </div>
                  </div>

                  {/* Contribution Plot */}
                  {pcaContribution && (
                    <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                        <div className="flex flex-wrap items-baseline gap-2.5">
                          <h3 className="text-[13px] font-semibold text-piw-ink">
                            Sensor Contribution Plot · Sample #{pcaContribution.row_index}
                          </h3>
                          {pcaContribution.is_alarmed ? (
                            <span className="font-mono text-[11px] font-semibold text-piw-crit">
                              ▲ Root-Cause Driver: {pcaContribution.root_cause_sensor ?? pcaContribution.top_sensor}
                            </span>
                          ) : (
                            <span className="font-mono text-[11px] font-semibold text-piw-nominal">
                              ● Normal Operation (within T² &amp; SPE UCLs)
                            </span>
                          )}
                        </div>
                        <span className="font-mono tabular-nums text-[11px] text-piw-inkMuted">
                          T² = {pcaContribution.t2_value.toFixed(2)} (UCL{' '}
                          {pcaContribution.t2_limit.toFixed(2)}) · SPE ={' '}
                          {pcaContribution.spe_value.toFixed(2)} (UCL{' '}
                          {pcaContribution.spe_limit.toFixed(2)})
                        </span>
                      </div>
                      <PlotlyChart
                        height={245}
                        data={[
                          {
                            x: Object.keys(pcaContribution.t2_contributions),
                            y: Object.values(pcaContribution.t2_contributions),
                            type: 'bar',
                            name: 'T² Contribution',
                            marker: { color: '#1D4ED8' },
                          },
                          {
                            x: Object.keys(pcaContribution.spe_contributions),
                            y: Object.values(pcaContribution.spe_contributions),
                            type: 'bar',
                            name: 'SPE Contribution',
                            marker: { color: '#DC2626' },
                          },
                        ]}
                        layout={{
                          barmode: 'group',
                          xaxis: { title: 'P&ID Sensor Tag' },
                          yaxis: { title: 'Contribution Magnitude' },
                          legend: { orientation: 'h', y: 1.14 },
                        }}
                      />
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* TAB 2: SUPERVISED FDD */}
          {tab === 'supervised' && (
            <div className="space-y-5">
              {!labelCol && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[11px] text-amber-900">
                  <strong>Unlabeled Historian Dataset:</strong> Supervised classification requires a categorical fault-label column. Select a label column above, or use{' '}
                  <button
                    type="button"
                    onClick={() => setTab('pca')}
                    className="font-semibold underline hover:text-amber-950"
                  >
                    Unsupervised PCA Monitoring (T² / SPE)
                  </button>{' '}
                  with a Golden-Batch Row Window.
                </div>
              )}
              <div className="flex flex-wrap items-end gap-4 rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                <div>
                  <label htmlFor="sup-model" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                    Classifier
                  </label>
                  <select
                    id="sup-model"
                    value={modelType}
                    onChange={(e) => setModelType(e.target.value as typeof modelType)}
                    className={LIGHT_INPUT_CLASS}
                  >
                    <option value="random_forest">Random Forest</option>
                    <option value="xgboost">XGBoost (GBDT)</option>
                    <option value="svm">SVM (RBF Kernel)</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="sup-split" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                    Train / Test Split
                  </label>
                  <select
                    id="sup-split"
                    value={splitStrategy}
                    onChange={(e) => setSplitStrategy(e.target.value as typeof splitStrategy)}
                    className={LIGHT_INPUT_CLASS}
                  >
                    <option value="chronological">Chronological (Time-Ordered)</option>
                    <option value="stratified">Stratified Random</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="sup-test-size" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                    Test Fraction
                  </label>
                  <input
                    id="sup-test-size"
                    type="number"
                    step="0.05"
                    min="0.1"
                    max="0.5"
                    value={testSize}
                    onChange={(e) => setTestSize(Number(e.target.value))}
                    className={`w-20 tabular-nums ${LIGHT_INPUT_CLASS}`}
                  />
                </div>
                <button
                  onClick={handleTrainSupervised}
                  disabled={loading || !labelCol || selectedFeatures.length === 0}
                  className="flex items-center gap-1.5 rounded-md bg-piw-accent px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-piw-accentHover disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  {loading ? 'Training...' : 'Train & Benchmark FDD'}
                </button>
              </div>

              {supervisedResult && (
                <>
                  {supervisedResult.split_warning && (
                    <div className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-[11px] font-medium text-amber-900">
                      ▲ {supervisedResult.split_warning}
                    </div>
                  )}
                  {supervisedResult.model_description && (
                    <div className="font-mono text-[11px] text-piw-inkMuted">
                      Model: <span className="font-medium text-piw-inkSecondary">{supervisedResult.model_description}</span>
                    </div>
                  )}
                  {/* Unified 4-Column KPI Metric Strip */}
                  <div className="grid grid-cols-2 divide-y divide-piw-border overflow-hidden rounded-xl border border-piw-border bg-piw-surface shadow-xs md:grid-cols-4 md:divide-x md:divide-y-0">
                    {[
                      {
                        label: 'Test Accuracy',
                        value: `${(supervisedResult.accuracy * 100).toFixed(2)}%`,
                        color: 'text-piw-nominal',
                      },
                      {
                        label: 'Macro F1-Score',
                        value: `${(supervisedResult.macro_f1 * 100).toFixed(2)}%`,
                        color: 'text-piw-accent',
                      },
                      {
                        label: 'False Alarm Rate (FAR)',
                        value: formatRate(supervisedResult.far),
                        color: 'text-piw-warn',
                      },
                      {
                        label: 'Missed Detection (MDR)',
                        value: formatRate(supervisedResult.mdr),
                        color: 'text-piw-crit',
                      },
                    ].map((kpi) => (
                      <div key={kpi.label} className="p-4">
                        <div className="text-[11px] font-medium text-piw-inkMuted">{kpi.label}</div>
                        <div className={`mt-1 font-mono tabular-nums text-2xl font-bold ${kpi.color}`}>
                          {kpi.value}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Confusion Matrix + Feature Importance */}
                  <div className={`grid grid-cols-1 gap-5 ${splitView ? '' : 'xl:grid-cols-2'}`}>
                    <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                      <h3 className="mb-2 text-[13px] font-semibold text-piw-ink">
                        Confusion Matrix (Test Set)
                      </h3>
                      <PlotlyChart
                        height={330}
                        data={[
                          {
                            z: supervisedResult.confusion_matrix,
                            x: supervisedResult.classes,
                            y: supervisedResult.classes,
                            type: 'heatmap',
                            colorscale: [
                              [0, '#F8FAFC'],
                              [0.2, '#DBEAFE'],
                              [0.55, '#60A5FA'],
                              [1, '#1D4ED8'],
                            ],
                            texttemplate: '%{z}',
                            showscale: false,
                          },
                        ]}
                        layout={{
                          xaxis: {
                            title: { text: 'Predicted Class', standoff: 14 },
                            side: 'bottom',
                            tickangle: -28,
                            automargin: true,
                          },
                          yaxis: {
                            title: { text: 'True Class', standoff: 12 },
                            autorange: 'reversed',
                            automargin: true,
                          },
                          margin: { t: 16, r: 18, b: 108, l: 165 },
                        }}
                      />
                    </div>

                    <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                      <h3 className="mb-2 text-[13px] font-semibold text-piw-ink">
                        Sensor Feature Importance
                      </h3>
                      <PlotlyChart
                        height={330}
                        data={[
                          {
                            x: Object.values(supervisedResult.feature_importance),
                            y: Object.keys(supervisedResult.feature_importance),
                            type: 'bar',
                            orientation: 'h',
                            marker: { color: '#1D4ED8' },
                          },
                        ]}
                        layout={{
                          xaxis: { title: 'Normalized Importance' },
                          yaxis: { automargin: true },
                          margin: { t: 16, r: 18, b: 44, l: 92 },
                        }}
                      />
                    </div>
                  </div>

                  {/* Detection Delay vs. Traditional Plant Alarms */}
                  <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                      <h3 className="text-[13px] font-semibold text-piw-ink">
                        Detection Delay: ML Classifier vs. Traditional DCS Alarms
                      </h3>
                      <span className="text-[11px] text-piw-inkMuted">
                        Click an episode row to jump Live P&amp;ID Replay to fault onset
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left font-mono text-[11px]">
                        <thead className="border-b border-piw-border text-[10px] font-semibold uppercase tracking-wide text-piw-inkMuted">
                          <tr>
                            <th className="py-2 pr-4">Fault Episode</th>
                            <th className="py-2 pr-4">Scope</th>
                            <th className="py-2 pr-4">Onset Row</th>
                            <th className="py-2 pr-4">ML Delay</th>
                            <th className="py-2 pr-4">Plant Alarm Delay</th>
                            <th className="py-2">ML Lead-Time Advantage</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-piw-border">
                          {supervisedResult.detection_delays.map((ep, i) => (
                            <tr
                              key={`${ep.fault_label}-${i}`}
                              onClick={() => setReplayIndex(ep.episode_start_idx)}
                              className="cursor-pointer transition-colors hover:bg-piw-accentSoft/45"
                            >
                              <td className="py-2 pr-4 font-semibold text-piw-crit">
                                {ep.fault_label}
                              </td>
                              <td className="py-2 pr-4">
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                                    ep.evaluation_scope === 'test_only'
                                      ? 'bg-piw-accentSoft text-piw-accent'
                                      : 'bg-piw-subtle text-piw-inkMuted'
                                  }`}
                                >
                                  {ep.evaluation_scope === 'test_only'
                                    ? 'Test'
                                    : ep.evaluation_scope === 'partial_test'
                                      ? 'Partial'
                                      : 'Train'}
                                </span>
                              </td>
                              <td className="py-2 pr-4 tabular-nums text-piw-inkSecondary">
                                #{ep.episode_start_idx}
                              </td>
                              <td className="py-2 pr-4 tabular-nums font-medium text-piw-accent">
                                {ep.ml_delay_steps !== null && ep.ml_delay_steps !== undefined
                                  ? `${ep.ml_delay_steps} min`
                                  : ep.evaluation_scope === 'train_only'
                                    ? 'In-sample'
                                    : 'Missed'}
                              </td>
                              <td className="py-2 pr-4 tabular-nums text-piw-warn">
                                {ep.alarm_delay_steps !== null &&
                                ep.alarm_delay_steps !== undefined
                                  ? `${ep.alarm_delay_steps} min`
                                  : 'No Alarm'}
                              </td>
                              <td className="py-2 tabular-nums">
                                {ep.lead_time_advantage !== null &&
                                ep.lead_time_advantage !== undefined ? (
                                  <span
                                    className={`font-semibold ${
                                      ep.lead_time_advantage >= 0
                                        ? 'text-piw-nominal'
                                        : 'text-piw-warn'
                                    }`}
                                  >
                                    {ep.lead_time_advantage >= 0
                                      ? `● +${ep.lead_time_advantage} min earlier`
                                      : `▲ ${ep.lead_time_advantage} min`}
                                  </span>
                                ) : (
                                  <span className="text-piw-inkMuted">—</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 3: SIM-TO-REAL NOISE STRESS-TEST */}
          {tab === 'noise' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
                {/* Instrument-Specific Noise Profile */}
                <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs lg:col-span-2">
                  <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-[13px] font-semibold text-piw-ink">
                      ISA Instrument Gaussian Noise Profile (Base 1σ)
                    </h3>
                    <span className="text-[11px] text-piw-inkMuted">
                      Auto-inferred from ISA prefix · editable per tag
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 md:grid-cols-3">
                    {selectedFeatures.map((col) => {
                      const entry = noiseTable[col] ?? {
                        instrument_class: inferInstrumentClass(col),
                        sigma: 0.1,
                      };
                      return (
                        <div
                          key={col}
                          className="flex items-center justify-between gap-2 rounded-lg bg-piw-canvas px-3 py-2"
                        >
                          <div>
                            <div className="font-mono text-xs font-semibold text-piw-ink">{col}</div>
                            <div className="font-mono text-[10px] text-piw-inkMuted">
                              {entry.instrument_class}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <label
                              htmlFor={`sigma-${col}`}
                              className="font-mono text-[11px] text-piw-inkMuted"
                            >
                              σ
                            </label>
                            <input
                              id={`sigma-${col}`}
                              type="number"
                              step="any"
                              min="0"
                              value={entry.sigma}
                              onChange={(e) =>
                                setNoiseTable((prev) => ({
                                  ...prev,
                                  [col]: { ...entry, sigma: Number(e.target.value) || 0 },
                                }))
                              }
                              className="w-16 rounded-md border border-piw-borderStrong bg-piw-surface px-1.5 py-1 text-right font-mono tabular-nums text-[11px] text-piw-ink focus:border-piw-accent focus:outline-none"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Stress-Test Controls */}
                <div className="flex flex-col justify-between rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                  <div className="space-y-4">
                    <h3 className="text-[13px] font-semibold text-piw-ink">
                      Stress-Test Parameters
                    </h3>
                    <div>
                      <div className="mb-1.5 flex justify-between text-[11px]">
                        <label htmlFor="noise-mult" className="font-medium text-piw-inkSecondary">
                          Noise Severity Multiplier
                        </label>
                        <span className="font-mono tabular-nums font-semibold text-piw-ink">
                          {noiseMultiplier.toFixed(1)}×
                        </span>
                      </div>
                      <input
                        id="noise-mult"
                        type="range"
                        min="0.5"
                        max="5.0"
                        step="0.5"
                        value={noiseMultiplier}
                        onChange={(e) => setNoiseMultiplier(Number(e.target.value))}
                        className="w-full cursor-pointer accent-piw-accent"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="noise-model"
                          className="mb-1 block text-[11px] font-medium text-piw-inkSecondary"
                        >
                          Classifier
                        </label>
                        <select
                          id="noise-model"
                          value={modelType}
                          onChange={(e) => setModelType(e.target.value as typeof modelType)}
                          className={`w-full ${LIGHT_INPUT_CLASS}`}
                        >
                          <option value="random_forest">Random Forest</option>
                          <option value="xgboost">XGBoost (GBDT)</option>
                          <option value="svm">SVM (RBF Kernel)</option>
                        </select>
                      </div>
                      <div>
                        <label
                          htmlFor="noise-aug-copies"
                          className="mb-1 block text-[11px] font-medium text-piw-inkSecondary"
                        >
                          Aug. Copies
                        </label>
                        <input
                          id="noise-aug-copies"
                          type="number"
                          min={1}
                          max={8}
                          value={augCopies}
                          onChange={(e) => setAugCopies(Number(e.target.value))}
                          className={`w-full tabular-nums ${LIGHT_INPUT_CLASS}`}
                        />
                      </div>
                    </div>
                  </div>

                  <button
                    onClick={handleRunNoiseStress}
                    disabled={loading || !labelCol || selectedFeatures.length === 0}
                    className="mt-5 flex w-full items-center justify-center gap-1.5 rounded-md bg-piw-accent px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-piw-accentHover disabled:opacity-50"
                  >
                    <Waves className="h-4 w-4" />
                    {loading ? 'Running Stress-Test...' : 'Run Sim-to-Real Stress-Test'}
                  </button>
                </div>
              </div>

              {noiseResult && (
                <>
                  {noiseResult.augmentation_prior_range && (
                    <div className="font-mono text-[11px] text-piw-inkMuted">
                      Augmentation Envelope:{' '}
                      <span className="font-medium text-piw-inkSecondary">
                        {noiseResult.augmentation_prior_range}
                      </span>{' '}
                      · 5-trial paired Common Random Numbers (CRN)
                    </div>
                  )}
                  {/* 4-Way Benchmark Grid (includes Augmented -> Clean to expose clean-data trade-off) */}
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
                    {[
                      {
                        title: 'Clean → Clean Test',
                        subtitle: 'Baseline laboratory performance',
                        block: noiseResult.clean_on_clean,
                        border: 'border-piw-border',
                      },
                      ...(noiseResult.augmented_on_clean
                        ? [
                            {
                              title: 'Noise-Aug → Clean Test',
                              subtitle: 'Clean-data accuracy retention check',
                              block: noiseResult.augmented_on_clean,
                              border: 'border-sky-300',
                            },
                          ]
                        : []),
                      {
                        title: `Clean → Noisy (${noiseResult.noise_multiplier}×)`,
                        subtitle: 'Unprotected deployment under plant noise',
                        block: noiseResult.clean_on_noisy,
                        border: 'border-red-300',
                      },
                      {
                        title: `Noise-Aug → Noisy (${noiseResult.noise_multiplier}×)`,
                        subtitle: 'Test-blind noise-augmented robustness',
                        block: noiseResult.augmented_on_noisy,
                        border: 'border-emerald-300',
                      },
                    ].map((card) => (
                      <div
                        key={card.title}
                        className={`rounded-xl border ${card.border} bg-piw-surface p-4 shadow-xs`}
                      >
                        <div className="text-[13px] font-semibold text-piw-ink">{card.title}</div>
                        <div className="mb-3 text-[11px] text-piw-inkMuted">{card.subtitle}</div>
                        <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-piw-border pt-3 font-mono tabular-nums">
                          <div>
                            <div className="text-[10px] text-piw-inkMuted">Accuracy</div>
                            <div className="text-base font-bold text-piw-accent">
                              {(card.block.accuracy * 100).toFixed(1)}%
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-piw-inkMuted">Macro F1</div>
                            <div className="text-base font-bold text-piw-nominal">
                              {(card.block.macro_f1 * 100).toFixed(1)}%
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-piw-inkMuted">FAR</div>
                            <div className="text-base font-bold text-piw-warn">
                              {formatRate(card.block.far)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-piw-inkMuted">MDR</div>
                            <div className="text-base font-bold text-piw-crit">
                              {formatRate(card.block.mdr)}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Noise Severity Sweep Curve */}
                  <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                    <h3 className="mb-2 text-[13px] font-semibold text-piw-ink">
                      FAR &amp; MDR Degradation Across Plant Noise Severity (0× →{' '}
                      {Math.max(...noiseResult.sweep_multipliers)}×)
                    </h3>
                    <PlotlyChart
                      height={285}
                      data={[
                        {
                          x: noiseResult.sweep_multipliers,
                          y: noiseResult.sweep_clean_far.map((v) => (v !== null ? v * 100 : null)),
                          type: 'scatter',
                          mode: 'lines+markers',
                          name: 'Clean Model FAR (%)',
                          line: { color: '#D97706', dash: 'dot', width: 2 },
                        },
                        {
                          x: noiseResult.sweep_multipliers,
                          y: noiseResult.sweep_aug_far.map((v) => (v !== null ? v * 100 : null)),
                          type: 'scatter',
                          mode: 'lines+markers',
                          name: 'Noise-Aug Model FAR (%)',
                          line: { color: '#15803D', width: 2.2 },
                        },
                        {
                          x: noiseResult.sweep_multipliers,
                          y: noiseResult.sweep_clean_mdr.map((v) => (v !== null ? v * 100 : null)),
                          type: 'scatter',
                          mode: 'lines+markers',
                          name: 'Clean Model MDR (%)',
                          line: { color: '#DC2626', dash: 'dot', width: 2 },
                        },
                        {
                          x: noiseResult.sweep_multipliers,
                          y: noiseResult.sweep_aug_mdr.map((v) => (v !== null ? v * 100 : null)),
                          type: 'scatter',
                          mode: 'lines+markers',
                          name: 'Noise-Aug Model MDR (%)',
                          line: { color: '#1D4ED8', width: 2.2 },
                        },
                      ]}
                      layout={{
                        xaxis: { title: 'Instrument Noise Multiplier (× Base σ)' },
                        yaxis: { title: 'Rate (%)' },
                        legend: { orientation: 'h', y: 1.15 },
                      }}
                    />
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB: PLS SOFT SENSOR (NIPALS PLS1 + VIP) */}
          {tab === 'pls' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-end gap-4 rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                <div>
                  <label htmlFor="pls-target-col" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                    Quality Target Tag (Y)
                  </label>
                  <select
                    id="pls-target-col"
                    value={plsTargetCol}
                    onChange={(e) => setPlsTargetCol(e.target.value)}
                    className={LIGHT_INPUT_CLASS}
                  >
                    {numericCols.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="pls-n-comp" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                    Latent Variables (A)
                  </label>
                  <select
                    id="pls-n-comp"
                    value={plsComponents}
                    onChange={(e) => setPlsComponents(e.target.value)}
                    className={LIGHT_INPUT_CLASS}
                  >
                    <option value="auto">Auto (Max Q²)</option>
                    {[1, 2, 3, 4, 5, 6].map((n) => (
                      <option key={n} value={String(n)}>
                        {n} Latent Var{n > 1 ? 's' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="pls-train-frac" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                    Calibration Split
                  </label>
                  <select
                    id="pls-train-frac"
                    value={plsTrainFraction}
                    onChange={(e) => setPlsTrainFraction(Number(e.target.value))}
                    className={LIGHT_INPUT_CLASS}
                  >
                    <option value={0.6}>60% Cal / 40% Val</option>
                    <option value={0.7}>70% Cal / 30% Val</option>
                    <option value={0.8}>80% Cal / 20% Val</option>
                  </select>
                </div>

                {labelCol && (
                  <label className="flex cursor-pointer items-center gap-1.5 pb-1.5 text-[11px] font-medium text-piw-inkSecondary">
                    <input
                      type="checkbox"
                      checked={plsNormalOnly}
                      onChange={(e) => setPlsNormalOnly(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-piw-borderStrong accent-piw-accent"
                    />
                    Calibrate on Normal Only
                  </label>
                )}

                <button
                  type="button"
                  onClick={handleRunPLS}
                  disabled={loading || !plsTargetCol || selectedFeatures.filter((c) => c !== plsTargetCol).length < 2}
                  className="flex items-center gap-1.5 rounded-md bg-piw-accent px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-piw-accentHover disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  {loading ? 'Calibrating PLS…' : 'Fit PLS Soft Sensor'}
                </button>
              </div>

              {plsResult && (
                <>
                  {plsResult.warning && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900">
                      {plsResult.warning}
                    </div>
                  )}

                  {/* Soft Sensor KPI Summary Strip */}
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                    <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5 shadow-xs">
                      <div className="text-[11px] text-piw-inkMuted">R² (Calibration)</div>
                      <div className="mt-1 font-mono text-lg font-bold tabular-nums text-piw-accent">
                        {(plsResult.r2_cal * 100).toFixed(1)}%
                      </div>
                      <div className="font-mono text-[10px] text-piw-inkMuted">n = {plsResult.n_train}</div>
                    </div>
                    <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5 shadow-xs">
                      <div className="text-[11px] text-piw-inkMuted">Q² (Out-of-Sample)</div>
                      <div
                        className={`mt-1 font-mono text-lg font-bold tabular-nums ${
                          plsResult.q2_val >= 0.75
                            ? 'text-emerald-700'
                            : plsResult.q2_val >= 0.5
                              ? 'text-amber-700'
                              : 'text-red-700'
                        }`}
                      >
                        {(plsResult.q2_val * 100).toFixed(1)}%
                      </div>
                      <div className="font-mono text-[10px] text-piw-inkMuted">n = {plsResult.n_val}</div>
                    </div>
                    <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5 shadow-xs">
                      <div className="text-[11px] text-piw-inkMuted">RMSEC / RMSEP</div>
                      <div className="mt-1 font-mono text-base font-bold tabular-nums text-piw-ink">
                        {plsResult.rmsec.toFixed(4)} / {plsResult.rmsep.toFixed(4)}
                      </div>
                      <div className="font-mono text-[10px] text-piw-inkMuted">MAE {plsResult.mae_val.toFixed(4)}</div>
                    </div>
                    <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5 shadow-xs">
                      <div className="text-[11px] text-piw-inkMuted">Latent Variables</div>
                      <div className="mt-1 font-mono text-lg font-bold tabular-nums text-piw-ink">
                        A = {plsResult.n_components}
                      </div>
                      <div className="font-mono text-[10px] text-piw-inkMuted">
                        X-var {(plsResult.x_var_explained.reduce((a, b) => a + b, 0) * 100).toFixed(0)}%
                      </div>
                    </div>
                    <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5 shadow-xs">
                      <div className="text-[11px] text-piw-inkMuted">Top VIP Driver</div>
                      <div className="mt-1 truncate font-mono text-base font-bold text-piw-ink">
                        {plsResult.vip_scores[0]?.feature ?? '—'}
                      </div>
                      <div className="font-mono text-[10px] text-emerald-700">
                        VIP = {plsResult.vip_scores[0]?.vip.toFixed(2) ?? '—'}
                      </div>
                    </div>
                    <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5 shadow-xs">
                      <div className="text-[11px] text-piw-inkMuted">Domain Extrapolation</div>
                      <div
                        className={`mt-1 font-mono text-lg font-bold tabular-nums ${
                          plsResult.extrapolation_rate_val > 0.15 ? 'text-amber-700' : 'text-emerald-700'
                        }`}
                      >
                        {(plsResult.extrapolation_rate_val * 100).toFixed(1)}%
                      </div>
                      <div className="font-mono text-[10px] text-piw-inkMuted">T² UCL = {plsResult.t2_limit.toFixed(1)}</div>
                    </div>
                  </div>

                  {/* Soft-Sensor Trajectory & VIP Drivers */}
                  <div className={`grid gap-4 ${splitView ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-3'}`}>
                    <div className={`rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs ${splitView ? '' : 'lg:col-span-2'}`}>
                      <div className="mb-2 flex items-center justify-between">
                        <div>
                          <h3 className="text-[13px] font-semibold text-piw-ink">
                            Soft-Sensor Prediction vs. Lab / Analyzer ({plsResult.target_column})
                          </h3>
                          <p className="text-[11px] text-piw-inkMuted">
                            Blue = measured {plsResult.target_column}; Emerald = PLS1 soft-sensor inference (dashed boundary separates calibration vs out-of-sample validation)
                          </p>
                        </div>
                      </div>
                      <PlotlyChart
                        height={300}
                        data={[
                          {
                            x: plsResult.timestamps,
                            y: plsResult.actual,
                            type: 'scatter',
                            mode: 'lines',
                            name: `Actual ${plsResult.target_column}`,
                            line: { color: '#2563EB', width: 1.5 },
                          },
                          {
                            x: plsResult.timestamps,
                            y: plsResult.predicted,
                            type: 'scatter',
                            mode: 'lines',
                            name: `PLS1 Predicted (${plsResult.n_components} LVs)`,
                            line: { color: '#059669', width: 1.8 },
                          },
                        ]}
                        layout={{
                          xaxis: { title: 'Sample / Time (min)' },
                          yaxis: { title: plsResult.target_column },
                          legend: { orientation: 'h', y: 1.14 },
                          shapes:
                            plsResult.n_train < plsResult.timestamps.length
                              ? [
                                  {
                                    type: 'line',
                                    x0: plsResult.timestamps[plsResult.n_train],
                                    x1: plsResult.timestamps[plsResult.n_train],
                                    y0: 0,
                                    y1: 1,
                                    yref: 'paper',
                                    line: { color: '#64748B', width: 1.5, dash: 'dash' },
                                  },
                                ]
                              : [],
                        }}
                      />
                    </div>

                    <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                      <div className="mb-2">
                        <h3 className="text-[13px] font-semibold text-piw-ink">
                          VIP (Variable Importance in Projection)
                        </h3>
                        <p className="text-[11px] text-piw-inkMuted">
                          Tags with VIP &gt; 1.0 are primary inferential drivers of {plsResult.target_column}
                        </p>
                      </div>
                      <PlotlyChart
                        height={300}
                        data={[
                          {
                            y: plsResult.vip_scores.map((v) => v.feature).reverse(),
                            x: plsResult.vip_scores.map((v) => v.vip).reverse(),
                            type: 'bar',
                            orientation: 'h',
                            marker: {
                              color: plsResult.vip_scores
                                .map((v) => (v.vip >= 1.0 ? '#2563EB' : '#94A3B8'))
                                .reverse(),
                            },
                            name: 'VIP Score',
                          },
                        ]}
                        layout={{
                          xaxis: { title: 'VIP Score' },
                          margin: { l: 84, r: 16, t: 16, b: 40 },
                          shapes: [
                            {
                              type: 'line',
                              x0: 1.0,
                              x1: 1.0,
                              y0: -0.5,
                              y1: plsResult.vip_scores.length - 0.5,
                              line: { color: '#DC2626', width: 1.5, dash: 'dash' },
                            },
                          ],
                        }}
                      />
                    </div>
                  </div>

                  {/* Soft-Sensor Natural Equation & Coefficients Table */}
                  <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-[13px] font-semibold text-piw-ink">
                        Soft-Sensor Inferential Model &amp; Predictor Weights
                      </h3>
                      <span className="rounded bg-piw-canvas px-2.5 py-1 font-mono text-[11px] text-piw-inkSecondary border border-piw-border">
                        {plsResult.equation_summary}
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-piw-border text-[10.5px] uppercase text-piw-inkMuted">
                            <th className="py-1.5 pr-3">Predictor Tag</th>
                            <th className="py-1.5 pr-3 text-right">VIP Score</th>
                            <th className="py-1.5 pr-3 text-right">Std. Weight (β*)</th>
                            <th className="py-1.5 pr-3 text-right">Natural Slope (β)</th>
                            <th className="py-1.5">Significance</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-piw-border font-mono">
                          {plsResult.vip_scores.map((row) => (
                            <tr key={row.feature}>
                              <td className="py-1.5 pr-3 font-semibold text-piw-ink">{row.feature}</td>
                              <td className="py-1.5 pr-3 text-right tabular-nums">{row.vip.toFixed(3)}</td>
                              <td className="py-1.5 pr-3 text-right tabular-nums">{row.coef_std.toFixed(4)}</td>
                              <td className="py-1.5 pr-3 text-right tabular-nums">{row.coef_natural.toFixed(6)}</td>
                              <td className="py-1.5 font-sans text-[11px]">
                                {row.vip >= 1.0 ? (
                                  <span className="font-semibold text-emerald-700">Primary Driver (VIP ≥ 1.0)</span>
                                ) : row.vip >= 0.8 ? (
                                  <span className="text-amber-700">Moderate (0.8–1.0)</span>
                                ) : (
                                  <span className="text-piw-inkMuted">Low Influence</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
