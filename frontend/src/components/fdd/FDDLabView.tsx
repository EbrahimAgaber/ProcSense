import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Brain,
  Database,
  Play,
  ShieldAlert,
  Waves,
} from 'lucide-react';
import { api } from '../../api/client';
import { defaultInstrumentSigma, inferInstrumentClass } from '../../data/defaultCstrFlowsheet';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { InstrumentClass } from '../../types';
import { PlotlyChart } from '../common/PlotlyChart';

type FddTab = 'pca' | 'supervised' | 'noise';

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

  const [selectedFeatures, setSelectedFeatures] = useState<string[]>([]);
  const [labelCol, setLabelCol] = useState<string>('fault_label');
  const [normalLabel, setNormalLabel] = useState<string>('Normal');

  // PCA config
  const [varianceThreshold, setVarianceThreshold] = useState(0.9);
  const [confidence, setConfidence] = useState(0.99);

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
      labelCandidates.find((c) => c.toLowerCase().includes('fault')) ||
      labelCandidates[labelCandidates.length - 1] ||
      '';
    setLabelCol(defaultLbl);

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
      const res = await api.runPCA(
        {
          dataset_id: dataset.dataset_id,
          feature_columns: selectedFeatures,
          label_column: labelCol || undefined,
          normal_label: normalLabel || undefined,
          variance_threshold: varianceThreshold,
          confidence,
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
              { id: 'pca', label: 'PCA Monitoring (T² / SPE)', icon: Activity },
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

            <div className="flex flex-wrap gap-1.5">
              {numericCols.map((col) => {
                const active = selectedFeatures.includes(col);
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
                    className={`rounded-md border px-2.5 py-1 font-mono text-[11px] font-medium transition-colors ${
                      active
                        ? 'border-piw-accentBorder bg-piw-accentSoft text-piw-accent'
                        : 'border-piw-border bg-piw-canvas text-piw-inkMuted hover:border-piw-borderStrong hover:text-piw-ink'
                    }`}
                  >
                    {col}
                  </button>
                );
              })}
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
                            x: pcaResult.timestamps,
                            y: pcaResult.t2_values,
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
                        onPointClick={(idx) => handleInspectPCARow(idx)}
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
                            x: pcaResult.timestamps,
                            y: pcaResult.spe_values,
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
                        onPointClick={(idx) => handleInspectPCARow(idx)}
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
        </div>
      </div>
    </div>
  );
};
