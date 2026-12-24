import React, { useEffect, useMemo, useState } from 'react';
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

export const FDDLabView: React.FC = () => {
  const dataset = useWorkbenchStore((s) => s.dataset);
  const setDataset = useWorkbenchStore((s) => s.setDataset);
  const autoMapColumns = useWorkbenchStore((s) => s.autoMapColumns);
  const tagRegistry = useWorkbenchStore((s) => s.tagRegistry);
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

  // Feature & label selections
  const numericCols = useMemo(
    () =>
      (dataset?.columns ?? [])
        .filter((c) => c.is_numeric && !c.name.toLowerCase().includes('time') && !c.name.toLowerCase().includes('fault_id'))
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

  // Sync defaults whenever dataset changes
  useEffect(() => {
    if (!dataset) return;
    setSelectedFeatures(numericCols);
    const defaultLbl =
      labelCandidates.find((c) => c.toLowerCase() === 'fault_label') ||
      labelCandidates.find((c) => c.toLowerCase().includes('fault')) ||
      labelCandidates[labelCandidates.length - 1] ||
      '';
    setLabelCol(defaultLbl);

    // Build ISA-prefix auto-detected noise table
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
    setLoading(true);
    setError(null);
    try {
      const info = await api.loadSampleCstr();
      const rowRes = await api.getDatasetRows(info.dataset_id, 0, Math.min(info.rows, 5000));
      setDataset(info, rowRes.rows);
      autoMapColumns();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load sample dataset.');
    } finally {
      setLoading(false);
    }
  };

  const handleRunPCA = async () => {
    if (!dataset) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.runPCA({
        dataset_id: dataset.dataset_id,
        feature_columns: selectedFeatures,
        label_column: labelCol || undefined,
        normal_label: normalLabel || undefined,
        variance_threshold: varianceThreshold,
        confidence,
      });
      setPcaResult(res);
      // Automatically compute contribution at first alarmed index (or current replayIndex)
      const firstAlarm = res.t2_alarms.findIndex((a, idx) => a || res.spe_alarms[idx]);
      const targetIdx = firstAlarm >= 0 ? firstAlarm : replayIndex;
      const contrib = await api.getPCAContributions(res.model_id, targetIdx);
      setPcaContribution(contrib);
      setReplayIndex(targetIdx);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'PCA failed.');
    } finally {
      setLoading(false);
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

      const res = await api.trainSupervisedFDD({
        dataset_id: dataset.dataset_id,
        feature_columns: selectedFeatures,
        label_column: labelCol,
        normal_label: normalLabel,
        model_type: modelType,
        split_strategy: splitStrategy,
        test_size: testSize,
        alarm_limits: alarmLimits,
      });
      setSupervisedResult(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Supervised training failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleRunNoiseStress = async () => {
    if (!dataset) return;
    setLoading(true);
    setError(null);
    try {
      const noise_configs = selectedFeatures.map((col) => ({
        column: col,
        instrument_class: noiseTable[col]?.instrument_class ?? inferInstrumentClass(col),
        sigma: noiseTable[col]?.sigma ?? 0.1,
      }));
      const res = await api.runNoiseStressTest({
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
      });
      setNoiseResult(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Noise stress-test failed.');
    } finally {
      setLoading(false);
    }
  };

  if (!dataset) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-dcs-bg p-6 text-center">
        <div className="max-w-md rounded-2xl border border-dcs-border bg-dcs-surface p-8 shadow-xl">
          <Brain className="mx-auto mb-3 h-10 w-10 text-sky-400" />
          <h2 className="text-base font-semibold text-slate-100">FDD Lab Ready</h2>
          <p className="mt-1 text-xs text-slate-400">
            Load the physics-based CSTR dataset (or upload your own CSV in the Worksheet) to run PCA
            Hotelling&apos;s T²/SPE monitoring, RF/XGBoost/SVM fault diagnosis, and Sim-to-Real Noise Stress-Testing.
          </p>
          <button
            onClick={handleLoadSample}
            disabled={loading}
            className="mt-5 inline-flex items-center gap-2 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500"
          >
            <Database className="h-4 w-4" />
            {loading ? 'Loading...' : 'Load Sample CSTR Dataset'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-dcs-bg text-xs">
      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-dcs-border bg-dcs-surface px-4 py-2">
        <div className="flex items-center gap-1.5">
          {(
            [
              { id: 'pca', label: 'PCA Monitoring (T² / SPE)', icon: Activity },
              { id: 'supervised', label: 'Supervised FDD (RF / XGB / SVM)', icon: ShieldAlert },
              { id: 'noise', label: 'Sim-to-Real Noise Stress-Test', icon: Waves },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold transition ${
                tab === id
                  ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/60'
                  : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        <div className="font-mono text-[10px] text-slate-400">
          Dataset: <span className="text-emerald-300">{dataset.filename}</span> ({selectedFeatures.length} features)
        </div>
      </div>

      {error && (
        <div className="border-b border-red-500/40 bg-red-950/50 px-4 py-2 text-red-300">
          {error}
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-4">
        {/* Shared Feature Selector Bar */}
        <div className="mb-4 rounded-xl border border-dcs-border bg-dcs-surface/80 p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Selected Process Tags / Features ({selectedFeatures.length}/{numericCols.length})
            </span>
            <div className="flex items-center gap-2">
              <label className="text-[10px] text-slate-400">Label Col:</label>
              <select
                value={labelCol}
                onChange={(e) => setLabelCol(e.target.value)}
                className="rounded border border-dcs-border bg-dcs-bg px-2 py-0.5 font-mono text-[11px] text-slate-200"
              >
                <option value="">None</option>
                {labelCandidates.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <label className="text-[10px] text-slate-400">Normal Value:</label>
              <input
                type="text"
                value={normalLabel}
                onChange={(e) => setNormalLabel(e.target.value)}
                className="w-24 rounded border border-dcs-border bg-dcs-bg px-2 py-0.5 font-mono text-[11px] text-slate-200"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {numericCols.map((col) => {
              const active = selectedFeatures.includes(col);
              return (
                <button
                  key={col}
                  onClick={() =>
                    setSelectedFeatures((prev) =>
                      prev.includes(col) ? prev.filter((x) => x !== col) : [...prev, col]
                    )
                  }
                  className={`rounded-md border px-2 py-0.5 font-mono text-[11px] transition ${
                    active
                      ? 'border-sky-500/60 bg-sky-500/15 text-sky-300'
                      : 'border-dcs-border bg-dcs-bg text-slate-500 hover:text-slate-300'
                  }`}
                >
                  {col}
                </button>
              );
            })}
          </div>
        </div>

        {/* TAB 1: PCA PROCESS MONITORING */}
        {tab === 'pca' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-end gap-4 rounded-xl border border-dcs-border bg-dcs-surface p-3">
              <div>
                <label className="mb-1 block text-[10px] text-slate-400">Variance Retained</label>
                <input
                  type="number"
                  step="0.05"
                  min="0.5"
                  max="0.99"
                  value={varianceThreshold}
                  onChange={(e) => setVarianceThreshold(Number(e.target.value))}
                  className="w-24 rounded border border-dcs-border bg-dcs-bg px-2 py-1 font-mono text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[10px] text-slate-400">Control Limit Confidence</label>
                <select
                  value={confidence}
                  onChange={(e) => setConfidence(Number(e.target.value))}
                  className="rounded border border-dcs-border bg-dcs-bg px-2 py-1 font-mono text-slate-100"
                >
                  <option value={0.95}>95%</option>
                  <option value={0.99}>99%</option>
                  <option value={0.995}>99.5%</option>
                </select>
              </div>
              <button
                onClick={handleRunPCA}
                disabled={loading || selectedFeatures.length < 2}
                className="flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-1.5 font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {loading ? 'Fitting PCA...' : 'Fit PCA & Compute T² / SPE'}
              </button>
              {pcaResult && (
                <div className="ml-auto flex flex-wrap gap-3 font-mono text-[11px]">
                  <span className="rounded bg-dcs-panel px-2 py-1 text-sky-300">
                    PCs: {pcaResult.n_components} (
                    {(pcaResult.cumulative_variance[pcaResult.cumulative_variance.length - 1] * 100).toFixed(1)}% var)
                  </span>
                  {pcaResult.alarm_rate_normal !== null && pcaResult.alarm_rate_normal !== undefined && (
                    <span className="rounded bg-dcs-panel px-2 py-1 text-amber-300">
                      Normal FAR: {(pcaResult.alarm_rate_normal * 100).toFixed(2)}%
                    </span>
                  )}
                  {pcaResult.detection_rate_fault !== null && pcaResult.detection_rate_fault !== undefined && (
                    <span className="rounded bg-dcs-panel px-2 py-1 text-emerald-300">
                      Fault DR: {(pcaResult.detection_rate_fault * 100).toFixed(1)}%
                    </span>
                  )}
                </div>
              )}
            </div>

            {pcaResult && (
              <>
                <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                  {/* Hotelling's T^2 Chart */}
                  <div className="rounded-xl border border-dcs-border bg-dcs-surface p-3">
                    <div className="mb-1 flex items-center justify-between">
                      <span className="font-semibold text-slate-200">
                        Hotelling&apos;s T² Control Chart (Click point to diagnose on P&amp;ID)
                      </span>
                      <span className="font-mono text-[10px] text-red-400">
                        UCL = {pcaResult.t2_limit.toFixed(2)}
                      </span>
                    </div>
                    <PlotlyChart
                      height={260}
                      data={[
                        {
                          x: pcaResult.timestamps,
                          y: pcaResult.t2_values,
                          type: 'scatter',
                          mode: 'lines',
                          name: 'T²',
                          line: { color: '#38bdf8', width: 1.8 },
                        },
                        {
                          x: [pcaResult.timestamps[0], pcaResult.timestamps[pcaResult.timestamps.length - 1]],
                          y: [pcaResult.t2_limit, pcaResult.t2_limit],
                          type: 'scatter',
                          mode: 'lines',
                          name: 'T² UCL',
                          line: { color: '#ef4444', width: 1.5, dash: 'dash' },
                        },
                        {
                          x: [pcaResult.timestamps[replayIndex]],
                          y: [pcaResult.t2_values[replayIndex]],
                          type: 'scatter',
                          mode: 'markers',
                          name: 'Selected',
                          marker: { color: '#f59e0b', size: 9 },
                        },
                      ]}
                      layout={{
                        xaxis: { title: 'Sample / Time (min)', gridcolor: '#1e293b' },
                        yaxis: { title: 'Hotelling T²', gridcolor: '#1e293b' },
                        showlegend: false,
                      }}
                      onPointClick={(idx) => handleInspectPCARow(idx)}
                    />
                  </div>

                  {/* SPE (Q-Statistic) Chart */}
                  <div className="rounded-xl border border-dcs-border bg-dcs-surface p-3">
                    <div className="mb-1 flex items-center justify-between">
                      <span className="font-semibold text-slate-200">
                        SPE (Q-Statistic) Residual Chart
                      </span>
                      <span className="font-mono text-[10px] text-red-400">
                        UCL = {pcaResult.spe_limit.toFixed(2)}
                      </span>
                    </div>
                    <PlotlyChart
                      height={260}
                      data={[
                        {
                          x: pcaResult.timestamps,
                          y: pcaResult.spe_values,
                          type: 'scatter',
                          mode: 'lines',
                          name: 'SPE',
                          line: { color: '#a855f7', width: 1.8 },
                        },
                        {
                          x: [pcaResult.timestamps[0], pcaResult.timestamps[pcaResult.timestamps.length - 1]],
                          y: [pcaResult.spe_limit, pcaResult.spe_limit],
                          type: 'scatter',
                          mode: 'lines',
                          name: 'SPE UCL',
                          line: { color: '#ef4444', width: 1.5, dash: 'dash' },
                        },
                        {
                          x: [pcaResult.timestamps[replayIndex]],
                          y: [pcaResult.spe_values[replayIndex]],
                          type: 'scatter',
                          mode: 'markers',
                          name: 'Selected',
                          marker: { color: '#f59e0b', size: 9 },
                        },
                      ]}
                      layout={{
                        xaxis: { title: 'Sample / Time (min)', gridcolor: '#1e293b' },
                        yaxis: { title: 'SPE (Q)', gridcolor: '#1e293b' },
                        showlegend: false,
                      }}
                      onPointClick={(idx) => handleInspectPCARow(idx)}
                    />
                  </div>
                </div>

                {/* Contribution Plot */}
                {pcaContribution && (
                  <div className="rounded-xl border border-fuchsia-500/40 bg-dcs-surface p-3">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-slate-100">
                          Sensor Contribution Plot @ Sample #{pcaContribution.row_index}
                        </span>
                        <span className="ml-2 rounded bg-red-600/80 px-2 py-0.5 font-mono text-[10px] font-bold text-white">
                          Top Driving Sensor: {pcaContribution.top_sensor}
                        </span>
                      </div>
                      <span className="font-mono text-[10px] text-slate-400">
                        T²={pcaContribution.t2_value.toFixed(2)} (UCL {pcaContribution.t2_limit.toFixed(2)}) · SPE=
                        {pcaContribution.spe_value.toFixed(2)} (UCL {pcaContribution.spe_limit.toFixed(2)})
                      </span>
                    </div>
                    <PlotlyChart
                      height={240}
                      data={[
                        {
                          x: Object.keys(pcaContribution.t2_contributions),
                          y: Object.values(pcaContribution.t2_contributions),
                          type: 'bar',
                          name: 'T² Contribution',
                          marker: { color: '#38bdf8' },
                        },
                        {
                          x: Object.keys(pcaContribution.spe_contributions),
                          y: Object.values(pcaContribution.spe_contributions),
                          type: 'bar',
                          name: 'SPE Contribution',
                          marker: { color: '#f43f5e' },
                        },
                      ]}
                      layout={{
                        barmode: 'group',
                        xaxis: { title: 'P&ID Sensor Tag', gridcolor: '#1e293b' },
                        yaxis: { title: 'Contribution Magnitude', gridcolor: '#1e293b' },
                        legend: { orientation: 'h', y: 1.12 },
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
          <div className="space-y-4">
            <div className="flex flex-wrap items-end gap-4 rounded-xl border border-dcs-border bg-dcs-surface p-3">
              <div>
                <label className="mb-1 block text-[10px] text-slate-400">Classifier</label>
                <select
                  value={modelType}
                  onChange={(e) => setModelType(e.target.value as typeof modelType)}
                  className="rounded border border-dcs-border bg-dcs-bg px-2.5 py-1 font-mono text-slate-100"
                >
                  <option value="random_forest">Random Forest</option>
                  <option value="xgboost">XGBoost</option>
                  <option value="svm">SVM (RBF)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[10px] text-slate-400">Train/Test Split</label>
                <select
                  value={splitStrategy}
                  onChange={(e) => setSplitStrategy(e.target.value as typeof splitStrategy)}
                  className="rounded border border-dcs-border bg-dcs-bg px-2.5 py-1 font-mono text-slate-100"
                >
                  <option value="chronological">Chronological (Time-Ordered)</option>
                  <option value="stratified">Stratified Random</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[10px] text-slate-400">Test Fraction</label>
                <input
                  type="number"
                  step="0.05"
                  min="0.1"
                  max="0.5"
                  value={testSize}
                  onChange={(e) => setTestSize(Number(e.target.value))}
                  className="w-20 rounded border border-dcs-border bg-dcs-bg px-2 py-1 font-mono text-slate-100"
                />
              </div>
              <button
                onClick={handleTrainSupervised}
                disabled={loading || !labelCol || selectedFeatures.length === 0}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {loading ? 'Training...' : 'Train & Benchmark FDD'}
              </button>
            </div>

            {supervisedResult && (
              <>
                {/* KPI Cards */}
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  {[
                    { label: 'Test Accuracy', value: `${(supervisedResult.accuracy * 100).toFixed(2)}%`, color: 'text-emerald-400' },
                    { label: 'Macro F1-Score', value: `${(supervisedResult.macro_f1 * 100).toFixed(2)}%`, color: 'text-sky-400' },
                    { label: 'False Alarm Rate (FAR)', value: `${(supervisedResult.far * 100).toFixed(2)}%`, color: 'text-amber-400' },
                    { label: 'Missed Detection (MDR)', value: `${(supervisedResult.mdr * 100).toFixed(2)}%`, color: 'text-red-400' },
                  ].map((kpi) => (
                    <div key={kpi.label} className="rounded-xl border border-dcs-border bg-dcs-surface p-3">
                      <div className="text-[10px] uppercase tracking-wider text-slate-400">{kpi.label}</div>
                      <div className={`mt-1 font-mono text-xl font-bold ${kpi.color}`}>{kpi.value}</div>
                    </div>
                  ))}
                </div>

                {/* Confusion Matrix + Feature Importance */}
                <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                  <div className="rounded-xl border border-dcs-border bg-dcs-surface p-3">
                    <div className="mb-1 font-semibold text-slate-200">Confusion Matrix (Test Set)</div>
                    <PlotlyChart
                      height={300}
                      data={[
                        {
                          z: supervisedResult.confusion_matrix,
                          x: supervisedResult.classes,
                          y: supervisedResult.classes,
                          type: 'heatmap',
                          colorscale: 'Blues',
                          texttemplate: '%{z}',
                          showscale: false,
                        },
                      ]}
                      layout={{
                        xaxis: { title: 'Predicted Class', side: 'bottom' },
                        yaxis: { title: 'True Class', autorange: 'reversed' },
                        margin: { t: 20, r: 20, b: 85, l: 135 },
                      }}
                    />
                  </div>

                  <div className="rounded-xl border border-dcs-border bg-dcs-surface p-3">
                    <div className="mb-1 font-semibold text-slate-200">Sensor Feature Importance</div>
                    <PlotlyChart
                      height={300}
                      data={[
                        {
                          x: Object.values(supervisedResult.feature_importance),
                          y: Object.keys(supervisedResult.feature_importance),
                          type: 'bar',
                          orientation: 'h',
                          marker: { color: '#38bdf8' },
                        },
                      ]}
                      layout={{
                        xaxis: { title: 'Normalized Importance', gridcolor: '#1e293b' },
                        yaxis: { automargin: true },
                        margin: { t: 20, r: 20, b: 42, l: 90 },
                      }}
                    />
                  </div>
                </div>

                {/* Detection Delay vs. Traditional Plant Alarms */}
                <div className="rounded-xl border border-dcs-border bg-dcs-surface p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="font-semibold text-slate-200">
                      Detection Delay: ML Classifier vs. Traditional DCS Plant Alarms
                    </span>
                    <span className="text-[10px] text-slate-400">
                      Click any episode to jump Live P&amp;ID Replay to fault onset
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left font-mono text-[11px]">
                      <thead className="border-b border-dcs-border text-[10px] uppercase text-slate-400">
                        <tr>
                          <th className="py-1.5 pr-3">Fault Episode</th>
                          <th className="py-1.5 pr-3">Onset Row</th>
                          <th className="py-1.5 pr-3">ML Delay (steps)</th>
                          <th className="py-1.5 pr-3">Plant Alarm Delay (steps)</th>
                          <th className="py-1.5">ML Lead-Time Advantage</th>
                        </tr>
                      </thead>
                      <tbody>
                        {supervisedResult.detection_delays.map((ep, i) => (
                          <tr
                            key={`${ep.fault_label}-${i}`}
                            onClick={() => setReplayIndex(ep.episode_start_idx)}
                            className="cursor-pointer border-b border-dcs-border/50 hover:bg-sky-500/10"
                          >
                            <td className="py-1.5 pr-3 font-semibold text-red-300">{ep.fault_label}</td>
                            <td className="py-1.5 pr-3 text-slate-300">#{ep.episode_start_idx}</td>
                            <td className="py-1.5 pr-3 text-sky-300">
                              {ep.ml_delay_steps !== null && ep.ml_delay_steps !== undefined
                                ? `${ep.ml_delay_steps} min`
                                : 'Missed'}
                            </td>
                            <td className="py-1.5 pr-3 text-amber-300">
                              {ep.alarm_delay_steps !== null && ep.alarm_delay_steps !== undefined
                                ? `${ep.alarm_delay_steps} min`
                                : 'No Alarm'}
                            </td>
                            <td className="py-1.5">
                              {ep.lead_time_advantage !== null && ep.lead_time_advantage !== undefined ? (
                                <span
                                  className={`rounded px-1.5 py-0.5 font-bold ${
                                    ep.lead_time_advantage >= 0
                                      ? 'bg-emerald-500/20 text-emerald-300'
                                      : 'bg-amber-500/20 text-amber-300'
                                  }`}
                                >
                                  {ep.lead_time_advantage >= 0
                                    ? `+${ep.lead_time_advantage} min earlier`
                                    : `${ep.lead_time_advantage} min`}
                                </span>
                              ) : (
                                <span className="text-slate-500">—</span>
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
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {/* Instrument-Specific Noise Profile Table */}
              <div className="rounded-xl border border-dcs-border bg-dcs-surface p-3 lg:col-span-2">
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-semibold text-slate-200">
                    ISA Instrument-Specific Gaussian Noise Profile (Base 1σ)
                  </span>
                  <span className="text-[10px] text-slate-400">
                    Auto-inferred from ISA prefix · editable per tag
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3">
                  {selectedFeatures.map((col) => {
                    const entry = noiseTable[col] ?? {
                      instrument_class: inferInstrumentClass(col),
                      sigma: 0.1,
                    };
                    return (
                      <div
                        key={col}
                        className="flex items-center justify-between gap-2 rounded-lg border border-dcs-border bg-dcs-bg px-2.5 py-1.5"
                      >
                        <div>
                          <div className="font-mono font-bold text-slate-100">{col}</div>
                          <div className="font-mono text-[9px] text-sky-400">{entry.instrument_class}</div>
                        </div>
                        <div className="flex items-center gap-1">
                          <span className="text-[10px] text-slate-500">σ</span>
                          <input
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
                            className="w-16 rounded border border-dcs-border bg-dcs-surface px-1.5 py-0.5 font-mono text-[11px] text-slate-100"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Stress-Test Controls */}
              <div className="flex flex-col justify-between rounded-xl border border-dcs-border bg-dcs-surface p-3">
                <div className="space-y-3">
                  <div className="font-semibold text-slate-200">Stress-Test Parameters</div>
                  <div>
                    <div className="mb-1 flex justify-between text-[11px]">
                      <span className="text-slate-400">Noise Severity Multiplier</span>
                      <span className="font-mono font-bold text-amber-300">{noiseMultiplier.toFixed(1)}×</span>
                    </div>
                    <input
                      type="range"
                      min="0.5"
                      max="5.0"
                      step="0.5"
                      value={noiseMultiplier}
                      onChange={(e) => setNoiseMultiplier(Number(e.target.value))}
                      className="w-full accent-sky-400"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-0.5 block text-[10px] text-slate-400">Classifier</label>
                      <select
                        value={modelType}
                        onChange={(e) => setModelType(e.target.value as typeof modelType)}
                        className="w-full rounded border border-dcs-border bg-dcs-bg px-2 py-1 font-mono text-[11px]"
                      >
                        <option value="random_forest">Random Forest</option>
                        <option value="xgboost">XGBoost</option>
                        <option value="svm">SVM</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-0.5 block text-[10px] text-slate-400">Aug. Copies</label>
                      <input
                        type="number"
                        min={1}
                        max={8}
                        value={augCopies}
                        onChange={(e) => setAugCopies(Number(e.target.value))}
                        className="w-full rounded border border-dcs-border bg-dcs-bg px-2 py-1 font-mono text-[11px]"
                      />
                    </div>
                  </div>
                </div>

                <button
                  onClick={handleRunNoiseStress}
                  disabled={loading || !labelCol || selectedFeatures.length === 0}
                  className="mt-4 flex w-full items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 font-semibold text-white hover:bg-amber-500 disabled:opacity-50"
                >
                  <Waves className="h-4 w-4" />
                  {loading ? 'Running Stress-Test...' : 'Run Sim-to-Real Stress-Test'}
                </button>
              </div>
            </div>

            {noiseResult && (
              <>
                {/* 3-Way Benchmark Table */}
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  {[
                    { title: 'Clean-Trained → Clean Test', block: noiseResult.clean_on_clean, border: 'border-slate-600' },
                    {
                      title: `Clean-Trained → Noisy (${noiseResult.noise_multiplier}×)`,
                      block: noiseResult.clean_on_noisy,
                      border: 'border-red-500/60',
                    },
                    {
                      title: `Noise-Augmented → Noisy (${noiseResult.noise_multiplier}×)`,
                      block: noiseResult.augmented_on_noisy,
                      border: 'border-emerald-500/60',
                    },
                  ].map((card) => (
                    <div
                      key={card.title}
                      className={`rounded-xl border ${card.border} bg-dcs-surface p-3`}
                    >
                      <div className="mb-2 font-semibold text-slate-200">{card.title}</div>
                      <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                        <div className="rounded bg-dcs-bg p-2">
                          <div className="text-[9px] text-slate-400">Accuracy</div>
                          <div className="text-sm font-bold text-sky-300">
                            {(card.block.accuracy * 100).toFixed(1)}%
                          </div>
                        </div>
                        <div className="rounded bg-dcs-bg p-2">
                          <div className="text-[9px] text-slate-400">Macro F1</div>
                          <div className="text-sm font-bold text-emerald-300">
                            {(card.block.macro_f1 * 100).toFixed(1)}%
                          </div>
                        </div>
                        <div className="rounded bg-dcs-bg p-2">
                          <div className="text-[9px] text-slate-400">FAR (False Alarm)</div>
                          <div className="text-sm font-bold text-amber-400">
                            {(card.block.far * 100).toFixed(2)}%
                          </div>
                        </div>
                        <div className="rounded bg-dcs-bg p-2">
                          <div className="text-[9px] text-slate-400">MDR (Missed Det.)</div>
                          <div className="text-sm font-bold text-red-400">
                            {(card.block.mdr * 100).toFixed(2)}%
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Noise Severity Sweep Curve */}
                <div className="rounded-xl border border-dcs-border bg-dcs-surface p-3">
                  <div className="mb-1 font-semibold text-slate-200">
                    FAR &amp; MDR Degradation Across Plant Noise Severity (0× → {Math.max(...noiseResult.sweep_multipliers)}×)
                  </div>
                  <PlotlyChart
                    height={280}
                    data={[
                      {
                        x: noiseResult.sweep_multipliers,
                        y: noiseResult.sweep_clean_far.map((v) => v * 100),
                        type: 'scatter',
                        mode: 'lines+markers',
                        name: 'Clean Model FAR (%)',
                        line: { color: '#f59e0b', dash: 'dot', width: 2 },
                      },
                      {
                        x: noiseResult.sweep_multipliers,
                        y: noiseResult.sweep_aug_far.map((v) => v * 100),
                        type: 'scatter',
                        mode: 'lines+markers',
                        name: 'Noise-Aug Model FAR (%)',
                        line: { color: '#10b981', width: 2.2 },
                      },
                      {
                        x: noiseResult.sweep_multipliers,
                        y: noiseResult.sweep_clean_mdr.map((v) => v * 100),
                        type: 'scatter',
                        mode: 'lines+markers',
                        name: 'Clean Model MDR (%)',
                        line: { color: '#ef4444', dash: 'dot', width: 2 },
                      },
                      {
                        x: noiseResult.sweep_multipliers,
                        y: noiseResult.sweep_aug_mdr.map((v) => v * 100),
                        type: 'scatter',
                        mode: 'lines+markers',
                        name: 'Noise-Aug Model MDR (%)',
                        line: { color: '#38bdf8', width: 2.2 },
                      },
                    ]}
                    layout={{
                      xaxis: { title: 'Instrument Noise Multiplier (× Base σ)', gridcolor: '#1e293b' },
                      yaxis: { title: 'Rate (%)', gridcolor: '#1e293b' },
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
  );
};
