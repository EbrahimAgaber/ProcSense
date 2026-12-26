import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BellRing,
  Brain,
  Database,
  Gauge,
  HardDrive,
  Layers,
  Play,
  Save,
  ShieldAlert,
  Sliders,
  Trash2,
  Waves,
} from 'lucide-react';
import {
  api,
  type PLSResultWithDiagnostics,
  type SavedModelMetadata,
  type SaveModelPayload,
  type ScoreSavedModelResponse,
} from '../../api/client';
import { defaultInstrumentSigma, inferInstrumentClass } from '../../data/defaultCstrFlowsheet';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { InstrumentClass } from '../../types';
import { lttbIndices } from '../../utils/lttb';
import { resolveCursorXValue } from '../../utils/timeCursor';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { PlotlyChart } from '../common/PlotlyChart';
import { AlarmRationalizationPanel } from './AlarmRationalizationPanel';
import { BatchMpcaPanel } from './BatchMpcaPanel';
import { ControlLoopLabPanel } from './ControlLoopLabPanel';

const LIGHT_INPUT_CLASS =
  'rounded-md border border-piw-borderStrong bg-piw-surface px-2.5 py-1.5 font-mono text-xs text-piw-ink transition-colors focus:border-piw-accent focus:outline-none';

function formatRate(val: number | null | undefined, decimals = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'N/A';
  return `${(val * 100).toFixed(decimals)}%`;
}

function getTopAlarmedRbcSensor(score: ScoreSavedModelResponse): string | null {
  const sensors = score.top_rbc_sensors;
  if (!sensors || sensors.length === 0) return null;
  const counts = new Map<string, number>();
  for (let i = 0; i < sensors.length; i++) {
    const alarmed = Boolean(score.t2_alarm?.[i] || score.spe_alarm?.[i]);
    if (!alarmed) continue;
    const s = sensors[i];
    if (s) counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  if (counts.size === 0) {
    return sensors[sensors.length - 1] ?? null;
  }
  let best: string | null = null;
  let bestCount = -1;
  for (const [sensor, cnt] of counts.entries()) {
    if (cnt > bestCount) {
      best = sensor;
      bestCount = cnt;
    }
  }
  return best;
}

export const FDDLabView: React.FC = () => {
  const dataset = useWorkbenchStore((s) => s.dataset);
  const setDataset = useWorkbenchStore((s) => s.setDataset);
  const autoMapColumns = useWorkbenchStore((s) => s.autoMapColumns);
  const tagRegistry = useWorkbenchStore((s) => s.tagRegistry);
  const splitView = useWorkbenchStore((s) => s.splitView);
  const replayRows = useWorkbenchStore((s) => s.replayRows);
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

  const tab = useWorkbenchStore((s) => s.fddActiveTab);
  const setTab = useWorkbenchStore((s) => s.setFddActiveTab);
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
  const [alarmPersistenceSteps, setAlarmPersistenceSteps] = useState(1);
  const [useBaselineWindow, setUseBaselineWindow] = useState(false);
  const [baselineStartRow, setBaselineStartRow] = useState(0);
  const [baselineEndRow, setBaselineEndRow] = useState(200);

  // Sprint 3: Local Model Library & Out-of-Sample Scoring state
  const [savedModels, setSavedModels] = useState<SavedModelMetadata[]>([]);
  const [modelStorageBackend, setModelStorageBackend] = useState<string>('filesystem');
  const [saveModelName, setSaveModelName] = useState<string>('');
  const [modelActionBusy, setModelActionBusy] = useState<boolean>(false);
  const [modelStatusMsg, setModelStatusMsg] = useState<string | null>(null);
  const [scoreResult, setScoreResult] = useState<ScoreSavedModelResponse | null>(null);
  const [pendingDeleteModel, setPendingDeleteModel] = useState<SavedModelMetadata | null>(null);

  const refreshSavedModels = async () => {
    try {
      const res = await api.listSavedModels();
      setSavedModels(res.models ?? []);
      if (res.storage_backend) setModelStorageBackend(res.storage_backend);
    } catch {
      // Non-fatal on initial load
    }
  };

  useEffect(() => {
    void refreshSavedModels();
  }, []);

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
          alarm_persistence_steps: alarmPersistenceSteps,
        },
        signal
      );
      setPcaResult(res);
      setSaveModelName(
        `${dataset.filename.replace(/\.[^.]+$/, '')}_${pcaLagOrder > 0 ? `DPCA_h${pcaLagOrder}` : 'PCA'}`
      );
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
      setSaveModelName(
        `${dataset.filename.replace(/\.[^.]+$/, '')}_PLS_${plsTargetCol}`
      );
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

  const handleSaveCurrentPcaModel = async () => {
    if (!pcaResult) return;
    setModelActionBusy(true);
    setError(null);
    setModelStatusMsg(null);
    try {
      const name =
        saveModelName.trim() ||
        `PCA Monitor (${pcaResult.feature_columns.length} tags, ${pcaResult.n_components} PCs)`;
      const res = await api.saveModel({
        pca_model_id: pcaResult.model_id,
        name,
        description: `Calibrated on ${dataset?.filename ?? pcaResult.dataset_id} (lag h=${pcaResult.lag_order ?? 0}, persist=${alarmPersistenceSteps})`,
      });
      setModelStatusMsg(`Saved PCA model "${res.model.name}" (${res.model.sha256.slice(0, 10)}) to local disk.`);
      await refreshSavedModels();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save PCA model.');
    } finally {
      setModelActionBusy(false);
    }
  };

  const handleSaveCurrentPlsModel = async () => {
    if (!plsResult || !dataset) return;
    if (!plsResult.model_id) {
      setError('Re-run PLS calibration before saving so exact NIPALS loadings and DModX limits are persisted.');
      return;
    }
    setModelActionBusy(true);
    setError(null);
    setModelStatusMsg(null);
    try {
      const aCount = Math.max(1, Math.min(plsResult.n_components, plsResult.predictor_columns.length));
      const payload: SaveModelPayload = {
        pls_model_id: plsResult.model_id,
        name:
          saveModelName.trim() ||
          `PLS Soft Sensor (${plsResult.target_column}, ${aCount} LVs)`,
        description: `Calibrated on ${dataset.filename} (Q²=${(plsResult.q2_val * 100).toFixed(1)}%, RMSEP=${plsResult.rmsep.toFixed(4)})`,
      };
      const res = await api.saveModel(payload);
      setModelStatusMsg(`Saved PLS Soft Sensor "${res.model.name}" (${res.model.sha256.slice(0, 10)}) to local disk.`);
      await refreshSavedModels();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save PLS soft sensor.');
    } finally {
      setModelActionBusy(false);
    }
  };

  const handleScoreSavedModel = async (modelId: string) => {
    if (!dataset) return;
    setModelActionBusy(true);
    setError(null);
    setModelStatusMsg(null);
    try {
      const res = await api.scoreSavedModel(modelId, dataset.dataset_id);
      setScoreResult(res);
      setModelStatusMsg(
        `Scored "${res.model_name ?? res.model_id}" against ${dataset.filename} (${res.n_rows.toLocaleString()} rows).`
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to score saved model against active dataset.');
    } finally {
      setModelActionBusy(false);
    }
  };

  const handleDeleteSavedModel = async (modelId: string) => {
    setModelActionBusy(true);
    setError(null);
    try {
      await api.deleteSavedModel(modelId);
      if (scoreResult?.model_id === modelId) setScoreResult(null);
      await refreshSavedModels();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to delete saved model.');
    } finally {
      setModelActionBusy(false);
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
          className="inline-flex flex-wrap items-center gap-0.5 rounded-lg bg-piw-subtle p-0.5"
        >
          {(
            [
              { id: 'pca', label: 'PCA / Dynamic PCA', icon: Activity },
              { id: 'pls', label: 'PLS Soft Sensor', icon: Gauge },
              { id: 'batch', label: 'Batch MPCA', icon: Layers },
              { id: 'control', label: 'Control Lab', icon: Sliders },
              { id: 'alarms', label: 'Alarms (ISA-18.2)', icon: BellRing },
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
                <div>
                  <label
                    htmlFor="pca-alarm-persist"
                    className="mb-1 block text-[11px] font-medium text-piw-inkSecondary"
                    title="ISA-18.2 on-delay persistence: require N consecutive samples above UCL before latching alarm"
                  >
                    On-Delay Persist (N)
                  </label>
                  <input
                    id="pca-alarm-persist"
                    type="number"
                    min={1}
                    max={10}
                    step={1}
                    value={alarmPersistenceSteps}
                    onChange={(e) =>
                      setAlarmPersistenceSteps(
                        Math.max(1, Math.min(10, Math.floor(Number(e.target.value) || 1)))
                      )
                    }
                    className={`w-20 tabular-nums ${LIGHT_INPUT_CLASS}`}
                  />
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
                        syncedCursorX={resolveCursorXValue({
                          replayIndex,
                          replayRows,
                          chartTimestamps: pcaResult.timestamps,
                        })}
                        syncedCursorLabel={`#${replayIndex}`}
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
                        syncedCursorX={resolveCursorXValue({
                          replayIndex,
                          replayRows,
                          chartTimestamps: pcaResult.timestamps,
                        })}
                        syncedCursorLabel={`#${replayIndex}`}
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

          {/* TAB: BATCH MPCA */}
          {tab === 'batch' && <BatchMpcaPanel />}

          {/* TAB: PROCESS CONTROL & LOOP DIAGNOSTICS LAB */}
          {tab === 'control' && <ControlLoopLabPanel />}

          {/* TAB: ISA-18.2 ALARM FLOOD & BAD-ACTOR PARETO */}
          {tab === 'alarms' && <AlarmRationalizationPanel />}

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
                                  ? `${ep.ml_delay_steps} steps`
                                  : ep.evaluation_scope === 'train_only'
                                    ? 'In-sample'
                                    : 'Missed'}
                              </td>
                              <td className="py-2 pr-4 tabular-nums text-piw-warn">
                                {ep.alarm_delay_steps !== null &&
                                ep.alarm_delay_steps !== undefined
                                  ? `${ep.alarm_delay_steps} steps`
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
                                      ? `● +${ep.lead_time_advantage} steps earlier`
                                      : `▲ ${ep.lead_time_advantage} steps`}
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
                        syncedCursorX={resolveCursorXValue({
                          replayIndex,
                          replayRows,
                          chartTimestamps: plsResult.timestamps,
                        })}
                        syncedCursorLabel={`#${replayIndex}`}
                        onPointClick={(idx) => setReplayIndex(idx)}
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
                          shapes: (() => {
                            const lastCalIdx = Array.isArray(plsResult.is_val)
                              ? plsResult.is_val.lastIndexOf(false)
                              : -1;
                            const splitIdx =
                              lastCalIdx >= 0 ? lastCalIdx + 1 : plsResult.n_train;
                            if (splitIdx <= 0 || splitIdx >= plsResult.timestamps.length) {
                              return [];
                            }
                            const splitTs = plsResult.timestamps[splitIdx];
                            return [
                              {
                                type: 'line' as const,
                                x0: splitTs,
                                x1: splitTs,
                                y0: 0,
                                y1: 1,
                                yref: 'paper' as const,
                                line: { color: '#64748B', width: 1.5, dash: 'dash' as const },
                              },
                            ];
                          })(),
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

                  {/* DModX / X-Space Extrapolation Diagnostics (when returned by backend) */}
                  {(() => {
                    const plsDiag = plsResult as PLSResultWithDiagnostics;
                    if (!plsDiag.dmodx_values || plsDiag.dmodx_values.length === 0 || !plsDiag.dmodx_limit) {
                      return null;
                    }
                    const dmodxLimit = plsDiag.dmodx_limit;
                    const exceedCount = plsDiag.dmodx_values.filter((v) => v > dmodxLimit).length;
                    const exceedPct = (exceedCount / plsDiag.dmodx_values.length) * 100;
                    return (
                      <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                          <div>
                            <h3 className="text-[13px] font-semibold text-piw-ink">
                              DModX (X-Space Distance to Model) &amp; Extrapolation Monitor
                            </h3>
                            <p className="text-[11px] text-piw-inkMuted">
                              Detects orthogonal sensor failures &amp; out-of-domain operating regimes missed by T² alone
                            </p>
                          </div>
                          <div className="flex items-center gap-3 font-mono tabular-nums text-[11px]">
                            <span className="text-piw-inkSecondary">
                              Exceedance:{' '}
                              <strong className={exceedPct > 10 ? 'text-piw-crit' : 'text-emerald-700'}>
                                {exceedPct.toFixed(1)}%
                              </strong>
                            </span>
                            <span className="font-semibold text-piw-crit">
                              DModX UCL = {dmodxLimit.toFixed(2)}
                            </span>
                          </div>
                        </div>
                        <PlotlyChart
                          height={220}
                          syncedCursorX={resolveCursorXValue({
                            replayIndex,
                            replayRows,
                            chartTimestamps: plsResult.timestamps,
                          })}
                          syncedCursorLabel={`#${replayIndex}`}
                          onPointClick={(idx) => setReplayIndex(idx)}
                          data={[
                            {
                              x: plsResult.timestamps,
                              y: plsDiag.dmodx_values,
                              type: 'scatter',
                              mode: 'lines',
                              name: 'DModX',
                              line: { color: '#7C3AED', width: 1.6 },
                            },
                            {
                              x: [
                                plsResult.timestamps[0],
                                plsResult.timestamps[plsResult.timestamps.length - 1],
                              ],
                              y: [dmodxLimit, dmodxLimit],
                              type: 'scatter',
                              mode: 'lines',
                              name: 'DModX UCL (99%)',
                              line: { color: '#DC2626', width: 1.5, dash: 'dash' },
                            },
                          ]}
                          layout={{
                            xaxis: { title: 'Sample / Time' },
                            yaxis: { title: 'DModX' },
                            showlegend: false,
                          }}
                        />
                      </div>
                    );
                  })()}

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

          {/* Sprint 3: Local Model Library & Out-of-Sample Scoring Panel */}
          <section className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <HardDrive className="h-4 w-4 text-piw-accent" />
                <div>
                  <h2 className="text-[13px] font-semibold text-piw-ink">
                    Local Model Library &amp; Out-of-Sample Scoring
                  </h2>
                  <p className="text-[11px] text-piw-inkMuted">
                    Persist calibrated PCA/DPCA &amp; PLS models to local disk ({modelStorageBackend}) and score new plant historian exports.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={saveModelName}
                  onChange={(e) => setSaveModelName(e.target.value)}
                  placeholder="Model name (e.g. Unit100_PCA_v1)"
                  aria-label="Model name to save"
                  className={`w-56 ${LIGHT_INPUT_CLASS}`}
                />
                <button
                  type="button"
                  onClick={handleSaveCurrentPcaModel}
                  disabled={modelActionBusy || !pcaResult}
                  className="inline-flex items-center gap-1.5 rounded-md border border-piw-accentBorder bg-piw-accentSoft px-3 py-1.5 text-[11px] font-semibold text-piw-accent transition-colors hover:bg-blue-100 disabled:opacity-45"
                >
                  <Save className="h-3.5 w-3.5" />
                  Save PCA/DPCA Model
                </button>
                <button
                  type="button"
                  onClick={handleSaveCurrentPlsModel}
                  disabled={modelActionBusy || !plsResult}
                  className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-[11px] font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 disabled:opacity-45"
                >
                  <Save className="h-3.5 w-3.5" />
                  Save PLS Soft Sensor
                </button>
              </div>
            </div>

            {modelStatusMsg && (
              <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] font-medium text-emerald-800">
                ● {modelStatusMsg}
              </div>
            )}

            {savedModels.length === 0 ? (
              <div className="rounded-lg border border-dashed border-piw-borderStrong bg-piw-canvas px-4 py-5 text-center text-[11px] text-piw-inkMuted">
                No locally persisted models yet. Fit a PCA/DPCA monitor or PLS Soft Sensor above and click Save to build your reusable plant model library.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-piw-border text-[10.5px] uppercase tracking-wide text-piw-inkMuted">
                      <th className="py-1.5 pr-3">Model Name</th>
                      <th className="py-1.5 pr-3">Type</th>
                      <th className="py-1.5 pr-3">Features</th>
                      <th className="py-1.5 pr-3">Saved</th>
                      <th className="py-1.5 pr-3">SHA-256</th>
                      <th className="py-1.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-piw-border">
                    {savedModels.map((m) => (
                      <tr key={m.id} className="hover:bg-piw-canvas/70">
                        <td className="py-2 pr-3 font-medium text-piw-ink">
                          <div>{m.name}</div>
                          {m.description && (
                            <div className="text-[10.5px] text-piw-inkMuted">{m.description}</div>
                          )}
                        </td>
                        <td className="py-2 pr-3 font-mono text-[11px]">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                              m.modelType === 'pca'
                                ? 'bg-blue-50 text-piw-accent border border-piw-accentBorder'
                                : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            }`}
                          >
                            {m.modelType === 'pca'
                              ? m.lagOrder && m.lagOrder > 0
                                ? `DPCA (h=${m.lagOrder})`
                                : 'PCA'
                              : `PLS → ${m.targetCol ?? 'Y'}`}
                          </span>
                        </td>
                        <td className="py-2 pr-3 font-mono text-[11px] text-piw-inkSecondary">
                          {m.featureCols.length} tags ({m.nComponents} {m.modelType === 'pca' ? 'PCs' : 'LVs'})
                        </td>
                        <td className="py-2 pr-3 font-mono tabular-nums text-[11px] text-piw-inkMuted">
                          {new Date(m.updatedAt).toLocaleString()}
                        </td>
                        <td className="py-2 pr-3 font-mono text-[11px] text-piw-inkMuted" title={m.sha256}>
                          {m.sha256.slice(0, 10)}
                        </td>
                        <td className="py-2 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={modelActionBusy || !dataset}
                              onClick={() => void handleScoreSavedModel(m.id)}
                              className="inline-flex items-center gap-1 rounded-md bg-piw-accent px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-piw-accentHover disabled:opacity-50"
                            >
                              <Play className="h-3 w-3" />
                              Score Active Dataset
                            </button>
                            <button
                              type="button"
                              disabled={modelActionBusy}
                              onClick={() => void handleDeleteSavedModel(m.id)}
                              title="Delete saved model"
                              className="inline-flex items-center rounded-md border border-piw-borderStrong bg-piw-surface p-1 text-piw-inkMuted transition-colors hover:border-red-300 hover:bg-red-50 hover:text-piw-crit disabled:opacity-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Out-of-Sample Scoring Result Summary Card */}
            {scoreResult && (
              <div className="mt-4 rounded-xl border border-piw-accentBorder bg-piw-canvas p-4">
                <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-2">
                  <div className="text-[12.5px] font-semibold text-piw-ink">
                    Out-of-Sample Scoring Result · {scoreResult.model_name ?? scoreResult.model_id}
                  </div>
                  <div className="font-mono tabular-nums text-[11px] text-piw-inkMuted">
                    {scoreResult.n_rows.toLocaleString()} rows scored
                    {scoreResult.missing_cell_count ? ` · ${scoreResult.missing_cell_count} missing cells handled` : ''}
                  </div>
                </div>

                {scoreResult.model_type === 'pca' ? (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-lg border border-piw-border bg-piw-surface p-3">
                      <div className="text-[10.5px] text-piw-inkMuted">Overall Alarm Rate</div>
                      <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-piw-crit">
                        {formatRate(scoreResult.alarm_rate)}
                      </div>
                    </div>
                    <div className="rounded-lg border border-piw-border bg-piw-surface p-3">
                      <div className="text-[10.5px] text-piw-inkMuted">Max Hotelling T² (UCL {scoreResult.t2_limit.toFixed(1)})</div>
                      <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-piw-accent">
                        {scoreResult.t2_values.length > 0
                          ? Math.max(...scoreResult.t2_values).toFixed(2)
                          : 'N/A'}
                      </div>
                    </div>
                    <div className="rounded-lg border border-piw-border bg-piw-surface p-3">
                      <div className="text-[10.5px] text-piw-inkMuted">Max SPE / Q (UCL {scoreResult.spe_limit.toFixed(2)})</div>
                      <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-purple-700">
                        {scoreResult.spe_values.length > 0
                          ? Math.max(...scoreResult.spe_values).toFixed(2)
                          : 'N/A'}
                      </div>
                    </div>
                    <div className="rounded-lg border border-piw-border bg-piw-surface p-3">
                      <div className="text-[10.5px] text-piw-inkMuted">Primary RBC Root-Cause</div>
                      <div className="mt-0.5 truncate font-mono text-lg font-bold text-piw-ink">
                        {getTopAlarmedRbcSensor(scoreResult) ?? '—'}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-lg border border-piw-border bg-piw-surface p-3">
                      <div className="text-[10.5px] text-piw-inkMuted">Out-of-Sample R² ({scoreResult.target_column})</div>
                      <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-emerald-700">
                        {scoreResult.r2 !== null && scoreResult.r2 !== undefined
                          ? `${(scoreResult.r2 * 100).toFixed(1)}%`
                          : 'Unlabeled'}
                      </div>
                    </div>
                    <div className="rounded-lg border border-piw-border bg-piw-surface p-3">
                      <div className="text-[10.5px] text-piw-inkMuted">Out-of-Sample RMSE</div>
                      <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-piw-ink">
                        {scoreResult.rmse !== null && scoreResult.rmse !== undefined
                          ? scoreResult.rmse.toFixed(4)
                          : '—'}
                      </div>
                    </div>
                    <div className="rounded-lg border border-piw-border bg-piw-surface p-3">
                      <div className="text-[10.5px] text-piw-inkMuted">DModX / Domain Extrapolation</div>
                      <div
                        className={`mt-0.5 font-mono text-lg font-bold tabular-nums ${
                          (scoreResult.extrapolation_rate ?? 0) > 0.15 ? 'text-piw-crit' : 'text-emerald-700'
                        }`}
                      >
                        {formatRate(scoreResult.extrapolation_rate)}
                      </div>
                    </div>
                    <div className="rounded-lg border border-piw-border bg-piw-surface p-3">
                      <div className="text-[10.5px] text-piw-inkMuted">
                        Max DModX (UCL {(scoreResult.dmodx_limit ?? 0).toFixed(2)})
                      </div>
                      <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-purple-700">
                        {scoreResult.dmodx_values && scoreResult.dmodx_values.length > 0
                          ? Math.max(...scoreResult.dmodx_values).toFixed(2)
                          : 'N/A'}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </div>
      <ConfirmDialog
        open={pendingDeleteModel !== null}
        title="Delete Saved Model?"
        message={
          pendingDeleteModel
            ? `Permanently delete saved ${pendingDeleteModel.modelType.toUpperCase()} model "${pendingDeleteModel.name}" from your local model registry?`
            : ''
        }
        confirmLabel="Delete Model"
        onConfirm={() => {
          if (pendingDeleteModel) {
            const id = pendingDeleteModel.id;
            setPendingDeleteModel(null);
            void handleDeleteSavedModel(id);
          }
        }}
        onCancel={() => setPendingDeleteModel(null)}
      />
    </div>
  );
};
