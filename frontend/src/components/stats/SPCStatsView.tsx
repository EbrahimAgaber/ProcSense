import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Crosshair,
  Database,
  Download,
  Play,
  SlidersHorizontal,
  TrendingUp,
} from 'lucide-react';
import { api } from '../../api/client';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { SPCChartType, SPCSeries } from '../../types';
import { lttbIndices } from '../../utils/lttb';
import { PlotlyChart } from '../common/PlotlyChart';
import { GageRRView } from './GageRRView';
import { GraphBuilderView } from './GraphBuilderView';
import { HypothesisView } from './HypothesisView';
import { LogisticRegressionPanel } from './LogisticRegressionPanel';

type StatsTab = 'spc' | 'capability' | 'hypothesis' | 'msa' | 'regression' | 'graph';

const LIGHT_INPUT_CLASS =
  'rounded-md border border-piw-borderStrong bg-piw-surface px-2.5 py-1.5 font-mono text-xs text-piw-ink transition-colors focus:border-piw-accent focus:outline-none';

const ONE_SIDED_SPEC_SENTINEL = 1e18;

function fmtOptNum(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return val.toFixed(digits);
}

function csvEscape(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatPValue(p: number | null | undefined): string {
  if (p === null || p === undefined || !Number.isFinite(p)) return '—';
  if (p < 0.0001) return '< 0.0001';
  return p.toFixed(4);
}

function formatPLabel(p: number | null | undefined): string {
  if (p === null || p === undefined || !Number.isFinite(p)) return 'p = —';
  if (p < 0.0001) return 'p < 0.0001';
  return `p = ${p.toFixed(4)}`;
}

function buildLimitArray(limit: number | number[], len: number): number[] {
  return Array.isArray(limit) ? limit : new Array(len).fill(limit);
}

function minMax(...arrays: number[][]): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const arr of arrays) {
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (Number.isFinite(v)) {
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  return [min, max];
}

export const SPCStatsView: React.FC = () => {
  const dataset = useWorkbenchStore((s) => s.dataset);
  const setDataset = useWorkbenchStore((s) => s.setDataset);
  const autoMapColumns = useWorkbenchStore((s) => s.autoMapColumns);
  const tagRegistry = useWorkbenchStore((s) => s.tagRegistry);
  const splitView = useWorkbenchStore((s) => s.splitView);
  const replayRows = useWorkbenchStore((s) => s.replayRows);
  const replayIndex = useWorkbenchStore((s) => s.replayIndex);
  const setReplayIndex = useWorkbenchStore((s) => s.setReplayIndex);

  const spcResult = useWorkbenchStore((s) => s.spcResult);
  const setSpcResult = useWorkbenchStore((s) => s.setSpcResult);
  const capabilityResult = useWorkbenchStore((s) => s.capabilityResult);
  const setCapabilityResult = useWorkbenchStore((s) => s.setCapabilityResult);
  const regressionResult = useWorkbenchStore((s) => s.regressionResult);
  const setRegressionResult = useWorkbenchStore((s) => s.setRegressionResult);

  const tab = useWorkbenchStore((s) => s.statsActiveTab);
  const setTab = useWorkbenchStore((s) => s.setStatsActiveTab);
  const [regMode, setRegMode] = useState<'ols' | 'logistic'>('ols');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const autoRanRef = useRef<string | null>(null);
  const prevDatasetIdRef = useRef<string | undefined>(dataset?.dataset_id);

  const setClampedReplayIndex = useCallback(
    (rowIdx: number) => {
      if (replayRows.length === 0) {
        setReplayIndex(Math.max(0, rowIdx));
        return;
      }
      setReplayIndex(Math.max(0, Math.min(rowIdx, replayRows.length - 1)));
    },
    [replayRows.length, setReplayIndex]
  );

  const inspectOnPid = useCallback(
    (rowIdx: number) => {
      setClampedReplayIndex(rowIdx);
      useWorkbenchStore.getState().setSplitView(true);
    },
    [setClampedReplayIndex]
  );

  const exportViolationsCsv = () => {
    if (!spcResult || spcResult.violations.length === 0) return;
    const headers = ['Row Index', 'Timestamp', 'Value', 'Rule Triggered', 'Severity', 'Diagnostic Note'];
    const lines = [
      headers.map(csvEscape).join(','),
      ...spcResult.violations.map((v) =>
        [v.row_index, v.timestamp, v.value, v.rule, v.severity, v.description].map(csvEscape).join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `spc_violations_${spcResult.column}_${spcResult.chart_type}.csv`;
    a.click();
    URL.revokeObjectURL(url);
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

  const labelCol = useMemo(() => {
    const names = (dataset?.columns ?? []).map((c) => c.name);
    return (
      names.find((c) => c.toLowerCase() === 'fault_label') ||
      names.find((c) => c.toLowerCase().includes('fault')) ||
      ''
    );
  }, [dataset]);

  const colToSpec = useMemo(() => {
    const map: Record<string, { tagId: string; description: string; units: string; lo?: number; hi?: number; normalMin?: number; normalMax?: number }> = {};
    for (const spec of Object.values(tagRegistry)) {
      if (spec.mappedColumn) {
        map[spec.mappedColumn] = spec;
      }
    }
    return map;
  }, [tagRegistry]);

  const focusedSpcColumn = useWorkbenchStore((s) => s.focusedSpcColumn);
  const setFocusedSpcColumn = useWorkbenchStore((s) => s.setFocusedSpcColumn);

  // SPC state (initialized from persisted result or P&ID deep-dive tag)
  const [spcColumn, setSpcColumn] = useState<string>(
    () => focusedSpcColumn ?? spcResult?.column ?? 'TT-101'
  );
  const [chartType, setChartType] = useState<SPCChartType>(() => spcResult?.chart_type ?? 'imr');
  const [subgroupSize, setSubgroupSize] = useState<number>(5);
  const [sampleSizeColumn, setSampleSizeColumn] = useState<string>('');
  const [ewmaLambda, setEwmaLambda] = useState<number>(0.2);
  const [ewmaL, setEwmaL] = useState<number>(3.0);
  const [cusumK, setCusumK] = useState<number>(0.5);
  const [cusumH, setCusumH] = useState<number>(5.0);
  const [cusumResetAfterSignal, setCusumResetAfterSignal] = useState<boolean>(false);
  const [cusumFir, setCusumFir] = useState<boolean>(false);
  const [useNormalBaseline, setUseNormalBaseline] = useState<boolean>(true);
  const [useBaselineWindow, setUseBaselineWindow] = useState<boolean>(false);
  const [baselineStartRow, setBaselineStartRow] = useState<number>(0);
  const [baselineEndRow, setBaselineEndRow] = useState<number>(200);

  useEffect(() => {
    if (focusedSpcColumn && numericCols.includes(focusedSpcColumn)) {
      setSpcColumn(focusedSpcColumn);
      setTab('spc');
      setFocusedSpcColumn(null);
    }
  }, [focusedSpcColumn, numericCols, setFocusedSpcColumn, setTab]);

  // Capability state (string inputs allow leaving LSL or USL blank for one-sided specs)
  const [capColumn, setCapColumn] = useState<string>(() => capabilityResult?.column ?? 'LT-101');
  const [lslInput, setLslInput] = useState<string>(() =>
    capabilityResult?.lsl !== null && capabilityResult?.lsl !== undefined && Number.isFinite(capabilityResult.lsl)
      ? String(capabilityResult.lsl)
      : '48'
  );
  const [uslInput, setUslInput] = useState<string>(() =>
    capabilityResult?.usl !== null && capabilityResult?.usl !== undefined && Number.isFinite(capabilityResult.usl)
      ? String(capabilityResult.usl)
      : '70'
  );
  const [targetInput, setTargetInput] = useState<string>(() =>
    capabilityResult?.target !== null && capabilityResult?.target !== undefined && Number.isFinite(capabilityResult.target)
      ? String(capabilityResult.target)
      : '59'
  );
  const [capNormalOnly, setCapNormalOnly] = useState<boolean>(true);
  const [limitsAutoPopulated, setLimitsAutoPopulated] = useState<boolean>(false);

  // Regression state
  const [responseCol, setResponseCol] = useState<string>(
    () => regressionResult?.response_column ?? 'AT-101'
  );
  const [predictorCols, setPredictorCols] = useState<string[]>(
    () => regressionResult?.predictor_columns ?? []
  );
  const [regNormalOnly, setRegNormalOnly] = useState<boolean>(false);

  // Helper to infer sensible LSL / USL / Target from Tag Registry or column statistics
  const syncSpecLimitsForColumn = useCallback(
    (colName: string) => {
      const spec = colToSpec[colName];
      const summary = dataset?.columns.find((c) => c.name === colName);
      if (spec && spec.lo !== undefined && spec.hi !== undefined && spec.hi > spec.lo) {
        setLslInput(String(Number(spec.lo.toFixed(3))));
        setUslInput(String(Number(spec.hi.toFixed(3))));
        setTargetInput(String(Number(((spec.lo + spec.hi) / 2).toFixed(3))));
        setLimitsAutoPopulated(true);
        return;
      }
      setLimitsAutoPopulated(false);
      if (summary && summary.mean !== null && summary.mean !== undefined) {
        const std = Math.max(summary.std ?? 1, 0.05);
        setLslInput(String(Number((summary.mean - 3 * std).toFixed(3))));
        setUslInput(String(Number((summary.mean + 3 * std).toFixed(3))));
        setTargetInput(String(Number(summary.mean.toFixed(3))));
      }
    },
    [colToSpec, dataset]
  );

  // Sync defaults when dataset changes (preserving active selections if valid)
  useEffect(() => {
    if (!dataset || numericCols.length === 0) return;
    const datasetChanged = prevDatasetIdRef.current !== dataset.dataset_id;
    prevDatasetIdRef.current = dataset.dataset_id;

    if (!numericCols.includes(spcColumn)) {
      setSpcColumn(numericCols.includes('TT-101') ? 'TT-101' : numericCols[0]);
    }
    if (!numericCols.includes(capColumn)) {
      const defaultCap = numericCols.includes('LT-101') ? 'LT-101' : numericCols[0];
      setCapColumn(defaultCap);
      syncSpecLimitsForColumn(defaultCap);
    } else if (!capabilityResult) {
      syncSpecLimitsForColumn(capColumn);
    }
    const validResp = numericCols.includes(responseCol)
      ? responseCol
      : numericCols.includes('AT-101')
        ? 'AT-101'
        : numericCols[numericCols.length - 1];
    if (validResp !== responseCol) setResponseCol(validResp);
    const validPredictors = predictorCols.filter((c) => numericCols.includes(c) && c !== validResp);
    if (datasetChanged || validPredictors.length === 0) {
      setPredictorCols(numericCols.filter((c) => c !== validResp));
    } else if (validPredictors.length !== predictorCols.length) {
      setPredictorCols(validPredictors);
    }
    if (datasetChanged) {
      setBaselineStartRow(0);
      setBaselineEndRow(Math.min(Math.max(0, dataset.rows - 1), Math.max(29, Math.floor(dataset.rows * 0.25))));
      setUseBaselineWindow(!labelCol);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataset?.dataset_id, numericCols]);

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

  const handleRunSPC = useCallback(
    async (overrideCol?: string) => {
      if (!dataset) return;
      const col = overrideCol ?? spcColumn;
      if (!col) return;
      setLoading(true);
      setError(null);
      try {
        const spcPayload = {
          dataset_id: dataset.dataset_id,
          column: col,
          chart_type: chartType,
          subgroup_size: subgroupSize,
          sample_size_column:
            (chartType === 'p' || chartType === 'np' || chartType === 'u') && sampleSizeColumn
              ? sampleSizeColumn
              : undefined,
          ewma_lambda: ewmaLambda,
          ewma_L: ewmaL,
          cusum_k: cusumK,
          cusum_h: cusumH,
          cusum_reset_after_signal: cusumResetAfterSignal,
          cusum_fir: cusumFir,
          label_column: useBaselineWindow ? undefined : labelCol || undefined,
          normal_label: 'Normal',
          use_normal_baseline: useBaselineWindow ? false : useNormalBaseline,
          baseline_start_row: useBaselineWindow ? baselineStartRow : undefined,
          baseline_end_row: useBaselineWindow ? baselineEndRow : undefined,
        };
        const res = await api.runSPC(spcPayload as Parameters<typeof api.runSPC>[0]);
        setSpcResult(res);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'SPC calculation failed.');
      } finally {
        setLoading(false);
      }
    },
    [
      dataset,
      spcColumn,
      chartType,
      subgroupSize,
      sampleSizeColumn,
      ewmaLambda,
      ewmaL,
      cusumK,
      cusumH,
      cusumResetAfterSignal,
      cusumFir,
      labelCol,
      useNormalBaseline,
      useBaselineWindow,
      baselineStartRow,
      baselineEndRow,
      setSpcResult,
    ]
  );

  // Auto-run initial I-MR chart once per loaded dataset so the workspace opens with live engineering data
  useEffect(() => {
    if (!dataset || numericCols.length === 0) return;
    if (spcResult || autoRanRef.current === dataset.dataset_id) return;
    autoRanRef.current = dataset.dataset_id;
    const defaultCol = numericCols.includes('TT-101') ? 'TT-101' : numericCols[0];
    void handleRunSPC(defaultCol);
  }, [dataset, numericCols, spcResult, handleRunSPC]);

  const handleRunCapability = async () => {
    if (!dataset || !capColumn) return;
    const hasLsl = lslInput.trim() !== '';
    const hasUsl = uslInput.trim() !== '';
    const hasTarget = targetInput.trim() !== '';
    const parsedLsl = hasLsl ? Number(lslInput) : Number.NaN;
    const parsedUsl = hasUsl ? Number(uslInput) : Number.NaN;
    const parsedTarget = hasTarget ? Number(targetInput) : Number.NaN;

    if (!hasLsl && !hasUsl) {
      setError('Enter at least one specification limit (LSL, USL, or both).');
      return;
    }
    if (hasLsl && !Number.isFinite(parsedLsl)) {
      setError('Lower Spec Limit (LSL) must be a valid number or left blank.');
      return;
    }
    if (hasUsl && !Number.isFinite(parsedUsl)) {
      setError('Upper Spec Limit (USL) must be a valid number or left blank.');
      return;
    }
    if (hasLsl && hasUsl && parsedLsl >= parsedUsl) {
      setError('Lower Spec Limit (LSL) must be strictly less than Upper Spec Limit (USL).');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await api.runCapability({
        dataset_id: dataset.dataset_id,
        column: capColumn,
        lsl: hasLsl ? parsedLsl : -ONE_SIDED_SPEC_SENTINEL,
        usl: hasUsl ? parsedUsl : ONE_SIDED_SPEC_SENTINEL,
        target: hasTarget && Number.isFinite(parsedTarget) ? parsedTarget : undefined,
        label_column: labelCol || undefined,
        normal_label: 'Normal',
        normal_only: capNormalOnly,
      });
      setCapabilityResult(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Capability calculation failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleRunRegression = async () => {
    if (!dataset || !responseCol || predictorCols.length === 0) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.runRegression({
        dataset_id: dataset.dataset_id,
        response_column: responseCol,
        predictor_columns: predictorCols,
        label_column: labelCol || undefined,
        normal_label: 'Normal',
        normal_only: regNormalOnly,
      });
      setRegressionResult(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Regression failed.');
    } finally {
      setLoading(false);
    }
  };

  const renderControlChart = (series: SPCSeries, height = 270) => {
    const n = series.x.length;
    const uclArr = buildLimitArray(series.ucl, n);
    const lclArr = buildLimitArray(series.lcl, n);
    const clArr = new Array(n).fill(series.cl);
    const hasSecondary = Boolean(series.secondary_values && series.secondary_values.length === n);

    const oocX: (string | number)[] = [];
    const oocY: number[] = [];
    const oocRowIndices: number[] = [];
    for (let i = 0; i < n; i++) {
      if (!series.ooc_mask[i]) continue;
      if (hasSecondary && series.secondary_values) {
        const upperBreach = series.values[i] > uclArr[i];
        const lowerBreach = series.secondary_values[i] < lclArr[i];
        if (upperBreach) {
          oocX.push(series.x[i]);
          oocY.push(series.values[i]);
          oocRowIndices.push(series.row_indices[i]);
        }
        if (lowerBreach) {
          oocX.push(series.x[i]);
          oocY.push(series.secondary_values[i]);
          oocRowIndices.push(series.row_indices[i]);
        }
        if (!upperBreach && !lowerBreach) {
          const upperDist = Math.abs(series.values[i] - uclArr[i]);
          const lowerDist = Math.abs(series.secondary_values[i] - lclArr[i]);
          oocX.push(series.x[i]);
          oocY.push(upperDist <= lowerDist ? series.values[i] : series.secondary_values[i]);
          oocRowIndices.push(series.row_indices[i]);
        }
      } else {
        oocX.push(series.x[i]);
        oocY.push(series.values[i]);
        oocRowIndices.push(series.row_indices[i]);
      }
    }

    const decimated = n > 3000;
    const lineIdx = decimated ? lttbIndices(series.values, 2000) : null;
    const plotX = lineIdx ? lineIdx.map((i) => series.x[i]) : series.x;
    const plotY = lineIdx ? lineIdx.map((i) => series.values[i]) : series.values;
    const plotUcl = lineIdx ? lineIdx.map((i) => uclArr[i]) : uclArr;
    const plotCl = lineIdx ? lineIdx.map((i) => clArr[i]) : clArr;
    const plotLcl = lineIdx ? lineIdx.map((i) => lclArr[i]) : lclArr;
    const plotSec =
      hasSecondary && series.secondary_values
        ? lineIdx
          ? lineIdx.map((i) => series.secondary_values![i])
          : series.secondary_values
        : null;

    const traces: Record<string, unknown>[] = [
      {
        x: plotX,
        y: plotY,
        type: 'scatter',
        mode: 'lines',
        name: hasSecondary ? 'Upper CUSUM (C⁺)' : series.y_label,
        line: { color: '#1D4ED8', width: 1.7 },
      },
    ];

    if (plotSec) {
      traces.push({
        x: plotX,
        y: plotSec,
        type: 'scatter',
        mode: 'lines',
        name: series.secondary_name ?? 'Lower',
        line: { color: '#7C3AED', width: 1.7 },
      });
    }

    traces.push(
      {
        x: plotX,
        y: plotUcl,
        type: 'scatter',
        mode: 'lines',
        name: 'UCL',
        line: { color: '#DC2626', width: 1.4, dash: 'dash' },
      },
      {
        x: plotX,
        y: plotCl,
        type: 'scatter',
        mode: 'lines',
        name: 'CL',
        line: { color: '#64748B', width: 1.2, dash: 'dot' },
      },
      {
        x: plotX,
        y: plotLcl,
        type: 'scatter',
        mode: 'lines',
        name: 'LCL',
        line: { color: '#DC2626', width: 1.4, dash: 'dash' },
      }
    );

    const oocTraceIndex = oocX.length > 0 ? traces.length : -1;
    if (oocX.length > 0) {
      traces.push({
        x: oocX,
        y: oocY,
        type: 'scatter',
        mode: 'markers',
        name: 'Out of Control',
        marker: { color: '#DC2626', size: 5.5, symbol: 'circle' },
      });
    }

    // Highlight active Live P&ID Replay timestamp if present (last index <= replayIndex for subgroup containment)
    let replayMatch = -1;
    for (let i = series.row_indices.length - 1; i >= 0; i--) {
      if (series.row_indices[i] <= replayIndex) {
        replayMatch = i;
        break;
      }
    }
    if (replayMatch >= 0) {
      traces.push({
        x: [series.x[replayMatch]],
        y: [series.values[replayMatch]],
        type: 'scatter',
        mode: 'markers',
        name: 'Replay Cursor',
        marker: {
          color: '#D97706',
          size: 9,
          line: { color: '#FFFFFF', width: 1.5 },
        },
      });
    }

    const uclLabel = Array.isArray(series.ucl)
      ? series.ucl[series.ucl.length - 1]
      : series.ucl;
    const lclLabel = Array.isArray(series.lcl)
      ? series.lcl[series.lcl.length - 1]
      : series.lcl;

    return (
      <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h3 className="text-[13px] font-semibold text-piw-ink">{series.title}</h3>
            <p className="text-[11px] text-piw-inkMuted">
              Click any sample point to sync Live P&amp;ID Replay to that timestamp
              {decimated &&
                ` · LTTB decimation active (2,000 pts rendered; limits computed on all ${n.toLocaleString()} rows)`}
            </p>
          </div>
          <div className="font-mono tabular-nums text-[11px] text-piw-inkMuted">
            <span className="text-piw-crit">UCL {uclLabel.toFixed(3)}</span> ·{' '}
            <span className="text-piw-ink">CL {series.cl.toFixed(3)}</span> ·{' '}
            <span className="text-piw-crit">LCL {lclLabel.toFixed(3)}</span>
          </div>
        </div>
        <PlotlyChart
          height={height}
          syncedCursorX={replayMatch >= 0 ? series.x[replayMatch] : null}
          syncedCursorLabel={`#${replayIndex}`}
          data={traces}
          layout={{
            xaxis: { title: 'Sample / Time (min)' },
            yaxis: { title: series.y_label },
            showlegend: hasSecondary,
            legend: { orientation: 'h', y: 1.14 },
          }}
          onPointClick={(ptIdx, curveNum) => {
            if (curveNum === 0 || (hasSecondary && curveNum === 1)) {
              const origIdx = lineIdx ? lineIdx[ptIdx] : ptIdx;
              if (origIdx !== undefined && series.row_indices[origIdx] !== undefined) {
                setClampedReplayIndex(series.row_indices[origIdx]);
              }
            } else if (curveNum === oocTraceIndex && oocRowIndices[ptIdx] !== undefined) {
              setClampedReplayIndex(oocRowIndices[ptIdx]);
            }
          }}
        />
      </div>
    );
  };

  if (!dataset) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-piw-canvas p-8 text-center">
        <div className="max-w-md rounded-xl border border-piw-border bg-piw-surface p-8 shadow-card">
          <BarChart3 className="mx-auto mb-3 h-9 w-9 text-piw-accent" />
          <h2 className="text-base font-semibold text-piw-ink">SPC &amp; Stats Ready</h2>
          <p className="mt-1.5 text-xs leading-relaxed text-piw-inkSecondary">
            Load the Exothermic CSTR historian dataset (or upload your own CSV/Excel file) to run
            Shewhart I-MR / Xbar-R / EWMA / CUSUM control charts, Cp/Cpk process capability, and
            multivariate OLS regression.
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

  const spcSpec = colToSpec[spcColumn];
  const capSpec = colToSpec[capColumn];

  const cpkColor =
    !capabilityResult
      ? 'text-piw-ink'
      : capabilityResult.cpk >= 1.33
        ? 'text-piw-nominal'
        : capabilityResult.cpk >= 1.0
          ? 'text-piw-warn'
          : 'text-piw-crit';

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-piw-canvas text-xs text-piw-ink">
      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-piw-border bg-piw-surface px-4 py-2">
        <div
          role="tablist"
          aria-label="SPC and statistical analysis modes"
          className="inline-flex flex-wrap items-center gap-0.5 rounded-lg bg-piw-subtle p-0.5"
        >
          {(
            [
              { id: 'spc', label: 'Control Charts (SPC)', icon: Activity },
              { id: 'capability', label: 'Capability (Cp/Cpk)', icon: SlidersHorizontal },
              { id: 'hypothesis', label: 'Hypothesis & ANOVA', icon: BarChart3 },
              { id: 'msa', label: 'Gage R&R (MSA)', icon: Crosshair },
              { id: 'regression', label: 'Regression', icon: TrendingUp },
              { id: 'graph', label: 'Graph Builder', icon: BarChart3 },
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
          {dataset.filename} · {dataset.rows.toLocaleString()} rows · {numericCols.length} tags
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

      {/* Main Scroll Area */}
      <div className="flex-1 overflow-y-auto p-5">
        <div className="mx-auto max-w-7xl space-y-5">
          {/* TAB 1: CONTROL CHARTS (SPC) */}
          {tab === 'spc' && (
            <div className="space-y-5">
              {/* Config Bar */}
              <div className="flex flex-wrap items-end gap-4 rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                <div>
                  <label htmlFor="spc-col" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                    Process Tag / Variable
                  </label>
                  <select
                    id="spc-col"
                    value={spcColumn}
                    onChange={(e) => setSpcColumn(e.target.value)}
                    className={LIGHT_INPUT_CLASS}
                  >
                    {numericCols.map((c) => {
                      const s = colToSpec[c];
                      return (
                        <option key={c} value={c}>
                          {s ? `${c} · ${s.description}` : c}
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div>
                  <label htmlFor="spc-type" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                    Control Chart Type
                  </label>
                  <select
                    id="spc-type"
                    value={chartType}
                    onChange={(e) => setChartType(e.target.value as SPCChartType)}
                    className={LIGHT_INPUT_CLASS}
                  >
                    <option value="imr">I-MR (Individuals &amp; Moving Range)</option>
                    <option value="xbar_r">Xbar-R (Subgroup Mean &amp; Range)</option>
                    <option value="xbar_s">Xbar-S (Subgroup Mean &amp; Std Dev, n ≤ 25)</option>
                    <option value="ewma">EWMA (Drift Sensitive)</option>
                    <option value="cusum">CUSUM (Two-Sided Tabular)</option>
                    <option value="p">p-Chart (Fraction Nonconforming)</option>
                    <option value="np">np-Chart (Count Nonconforming)</option>
                    <option value="c">c-Chart (Defects Count)</option>
                    <option value="u">u-Chart (Defects per Unit)</option>
                  </select>
                </div>

                {(chartType === 'xbar_r' ||
                  chartType === 'xbar_s' ||
                  chartType === 'p' ||
                  chartType === 'np' ||
                  chartType === 'u') && (
                  <div>
                    <label htmlFor="spc-subgroup" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                      {chartType === 'xbar_r' || chartType === 'xbar_s' ? 'Subgroup Size (n)' : 'Default Sample Size (n)'}
                    </label>
                    <input
                      id="spc-subgroup"
                      type="number"
                      min={2}
                      max={chartType === 'xbar_r' ? 10 : chartType === 'xbar_s' ? 25 : 10000}
                      value={subgroupSize}
                      onChange={(e) => setSubgroupSize(Number(e.target.value))}
                      className={`w-20 tabular-nums ${LIGHT_INPUT_CLASS}`}
                    />
                  </div>
                )}

                {(chartType === 'p' || chartType === 'np' || chartType === 'u') && (
                  <div>
                    <label htmlFor="spc-n-col" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                      Variable n Column (optional)
                    </label>
                    <select
                      id="spc-n-col"
                      value={sampleSizeColumn}
                      onChange={(e) => setSampleSizeColumn(e.target.value)}
                      className={LIGHT_INPUT_CLASS}
                    >
                      <option value="">Fixed n = {subgroupSize}</option>
                      {numericCols
                        .filter((c) => c !== spcColumn)
                        .map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                    </select>
                  </div>
                )}

                {chartType === 'ewma' && (
                  <>
                    <div>
                      <label htmlFor="spc-lambda" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                        Weight (λ)
                      </label>
                      <input
                        id="spc-lambda"
                        type="number"
                        step="0.05"
                        min={0.05}
                        max={0.8}
                        value={ewmaLambda}
                        onChange={(e) => setEwmaLambda(Number(e.target.value))}
                        className={`w-20 tabular-nums ${LIGHT_INPUT_CLASS}`}
                      />
                    </div>
                    <div>
                      <label htmlFor="spc-L" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                        Width (Lσ)
                      </label>
                      <input
                        id="spc-L"
                        type="number"
                        step="0.1"
                        min={1.5}
                        max={5}
                        value={ewmaL}
                        onChange={(e) => setEwmaL(Number(e.target.value))}
                        className={`w-20 tabular-nums ${LIGHT_INPUT_CLASS}`}
                      />
                    </div>
                  </>
                )}

                {chartType === 'cusum' && (
                  <>
                    <div>
                      <label htmlFor="spc-k" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                        Slack (kσ)
                      </label>
                      <input
                        id="spc-k"
                        type="number"
                        step="0.1"
                        min={0.1}
                        max={2}
                        value={cusumK}
                        onChange={(e) => setCusumK(Number(e.target.value))}
                        className={`w-20 tabular-nums ${LIGHT_INPUT_CLASS}`}
                      />
                    </div>
                    <div>
                      <label htmlFor="spc-h" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                        Threshold (hσ)
                      </label>
                      <input
                        id="spc-h"
                        type="number"
                        step="0.5"
                        min={1.5}
                        max={10}
                        value={cusumH}
                        onChange={(e) => setCusumH(Number(e.target.value))}
                        className={`w-20 tabular-nums ${LIGHT_INPUT_CLASS}`}
                      />
                    </div>
                    <label className="flex cursor-pointer items-center gap-1.5 pb-1.5 text-xs text-piw-inkSecondary">
                      <input
                        type="checkbox"
                        checked={cusumResetAfterSignal}
                        onChange={(e) => setCusumResetAfterSignal(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-piw-borderStrong accent-piw-accent"
                      />
                      Reset after signal
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5 pb-1.5 text-xs text-piw-inkSecondary">
                      <input
                        type="checkbox"
                        checked={cusumFir}
                        onChange={(e) => setCusumFir(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-piw-borderStrong accent-piw-accent"
                      />
                      Fast Initial Response (FIR)
                    </label>
                  </>
                )}

                {labelCol && !useBaselineWindow && (
                  <label className="flex cursor-pointer items-center gap-2 pb-1.5 text-xs text-piw-inkSecondary">
                    <input
                      type="checkbox"
                      checked={useNormalBaseline}
                      onChange={(e) => setUseNormalBaseline(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-piw-borderStrong accent-piw-accent"
                    />
                    Normal-only baseline limits
                  </label>
                )}

                <div className="flex flex-wrap items-end gap-2 border-l border-piw-border pl-3">
                  <label className="flex cursor-pointer items-center gap-1.5 pb-1.5 text-xs text-piw-inkSecondary">
                    <input
                      type="checkbox"
                      checked={useBaselineWindow}
                      onChange={(e) => setUseBaselineWindow(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-piw-borderStrong accent-piw-accent"
                    />
                    Baseline Row Window
                  </label>
                  {useBaselineWindow && (
                    <>
                      <div>
                        <label htmlFor="spc-base-start" className="mb-1 block text-[10px] font-medium text-piw-inkMuted">
                          Start
                        </label>
                        <input
                          id="spc-base-start"
                          type="number"
                          min={0}
                          max={Math.max(0, dataset.rows - 1)}
                          value={baselineStartRow}
                          onChange={(e) => setBaselineStartRow(Math.max(0, Number(e.target.value) || 0))}
                          className={`w-20 tabular-nums ${LIGHT_INPUT_CLASS}`}
                        />
                      </div>
                      <div>
                        <label htmlFor="spc-base-end" className="mb-1 block text-[10px] font-medium text-piw-inkMuted">
                          End
                        </label>
                        <input
                          id="spc-base-end"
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
                  onClick={() => handleRunSPC()}
                  disabled={loading}
                  className="flex items-center gap-1.5 rounded-md bg-piw-accent px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-piw-accentHover disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  {loading ? 'Computing...' : 'Compute Control Chart'}
                </button>

                {spcSpec && (
                  <span className="ml-auto font-mono text-[11px] text-piw-inkMuted">
                    {spcSpec.tagId} · {spcSpec.units || 'unitless'}
                  </span>
                )}
              </div>

              {spcResult && (
                <>
                  {(() => {
                    const spcAc = spcResult as typeof spcResult & {
                      acf1?: number;
                      autocorrelation_warning?: string | null;
                    };
                    if (!spcAc.autocorrelation_warning) return null;
                    return (
                      <div
                        role="status"
                        className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 shadow-xs"
                      >
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                        <div>
                          <div className="font-semibold">
                            Autocorrelation Warning
                            {spcAc.acf1 !== undefined && Number.isFinite(spcAc.acf1) && (
                              <span className="ml-2 rounded bg-amber-200/70 px-1.5 py-0.5 font-mono text-[11px] tabular-nums">
                                Lag-1 ACF (r₁) = {spcAc.acf1.toFixed(3)}
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-[11px] text-amber-900">
                            {spcAc.autocorrelation_warning}
                          </p>
                        </div>
                      </div>
                    );
                  })()}

                  {/* 4-Column Hairline KPI Strip */}
                  <div
                    className={`grid grid-cols-2 divide-y divide-piw-border overflow-hidden rounded-xl border border-piw-border bg-piw-surface shadow-xs ${
                      splitView ? 'sm:divide-x' : 'md:grid-cols-4 md:divide-x md:divide-y-0'
                    }`}
                  >
                    <div className="p-4">
                      <div className="text-[11px] font-medium text-piw-inkMuted">
                        Baseline Centerline (CL)
                      </div>
                      <div className="mt-1 font-mono tabular-nums text-2xl font-bold text-piw-ink">
                        {spcResult.mean.toFixed(3)}
                      </div>
                      <div className="mt-0.5 font-mono tabular-nums text-[10px] text-piw-inkMuted">
                        n = {spcResult.baseline_count.toLocaleString()} baseline samples
                      </div>
                    </div>

                    <div className="p-4">
                      <div className="text-[11px] font-medium text-piw-inkMuted">
                        Within-Subgroup σ
                      </div>
                      <div className="mt-1 font-mono tabular-nums text-2xl font-bold text-piw-accent">
                        {spcResult.sigma_within.toFixed(4)}
                      </div>
                      <div className="mt-0.5 text-[10px] text-piw-inkMuted">
                        Short-term process noise
                      </div>
                    </div>

                    <div className="p-4">
                      <div className="text-[11px] font-medium text-piw-inkMuted">Overall σ</div>
                      <div className="mt-1 font-mono tabular-nums text-2xl font-bold text-piw-inkSecondary">
                        {spcResult.sigma_overall.toFixed(4)}
                      </div>
                      <div className="mt-0.5 text-[10px] text-piw-inkMuted">
                        Long-term baseline spread
                      </div>
                    </div>

                    <div className="p-4">
                      <div className="text-[11px] font-medium text-piw-inkMuted">
                        Out-of-Control Status
                      </div>
                      <div
                        className={`mt-1 font-mono tabular-nums text-2xl font-bold ${
                          spcResult.ooc_count === 0 ? 'text-piw-nominal' : 'text-piw-crit'
                        }`}
                      >
                        {spcResult.ooc_count === 0
                          ? '● In Control'
                          : `▲ ${spcResult.ooc_count} (${(spcResult.ooc_rate * 100).toFixed(1)}%)`}
                      </div>
                      <div className="mt-0.5 font-mono tabular-nums text-[10px] text-piw-inkMuted">
                        {spcResult.violations.length} Western Electric alerts logged
                      </div>
                    </div>
                  </div>

                  {/* Primary + Secondary Control Charts */}
                  {renderControlChart(spcResult.primary_chart, 275)}
                  {spcResult.secondary_chart && renderControlChart(spcResult.secondary_chart, 225)}

                  {/* Western Electric / Rule Violations Table */}
                  <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-[13px] font-semibold text-piw-ink">
                          Out-of-Control Rule Violations ({spcResult.violations.length})
                        </h3>
                        <span className="text-[11px] text-piw-inkMuted">
                          Click any violation row or Inspect on P&amp;ID to jump Live Replay to that exact event
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={exportViolationsCsv}
                        disabled={spcResult.violations.length === 0}
                        className="inline-flex items-center gap-1.5 rounded-md border border-piw-borderStrong bg-piw-surface px-2.5 py-1 text-[11px] font-medium text-piw-ink transition-colors hover:bg-piw-subtle disabled:opacity-40"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Export Violations CSV
                      </button>
                    </div>
                    {spcResult.violations.length === 0 ? (
                      <div className="py-4 text-center font-mono text-xs text-piw-nominal">
                        ● Process is in statistical control — no Western Electric rule violations detected.
                      </div>
                    ) : (
                      <div className="max-h-60 overflow-y-auto">
                        <table className="w-full border-collapse text-left font-mono text-[11px]">
                          <thead className="sticky top-0 bg-piw-surface border-b border-piw-border text-[10px] font-semibold uppercase tracking-wide text-piw-inkMuted">
                            <tr>
                              <th className="py-2 pr-4">Row</th>
                              <th className="py-2 pr-4">Timestamp</th>
                              <th className="py-2 pr-4">Value</th>
                              <th className="py-2 pr-4">Rule Triggered</th>
                              <th className="py-2 pr-4">Diagnostic Note</th>
                              <th className="py-2 text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-piw-border">
                            {spcResult.violations.slice(0, 60).map((v, idx) => (
                              <tr
                                key={`${v.row_index}-${v.rule}-${idx}`}
                                onClick={() => setClampedReplayIndex(v.row_index)}
                                className="cursor-pointer transition-colors hover:bg-piw-accentSoft/45"
                              >
                                <td className="py-1.5 pr-4 tabular-nums text-piw-inkSecondary">
                                  #{v.row_index}
                                </td>
                                <td className="py-1.5 pr-4 tabular-nums text-piw-ink">
                                  {v.timestamp}
                                </td>
                                <td className="py-1.5 pr-4 tabular-nums font-semibold text-piw-ink">
                                  {v.value.toFixed(4)}
                                </td>
                                <td
                                  className={`py-1.5 pr-4 font-semibold ${
                                    v.severity === 'crit' ? 'text-piw-crit' : 'text-piw-warn'
                                  }`}
                                >
                                  {v.severity === 'crit' ? '✖ ' : '▲ '}
                                  {v.rule}
                                </td>
                                <td className="py-1.5 pr-4 font-sans text-piw-inkSecondary">
                                  {v.description}
                                </td>
                                <td className="py-1.5 text-right font-sans">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      inspectOnPid(v.row_index);
                                    }}
                                    className="inline-flex items-center gap-1 rounded-md border border-piw-accentBorder bg-piw-accentSoft px-2 py-0.5 text-[11px] font-medium text-piw-accent transition-colors hover:bg-piw-accent hover:text-white whitespace-nowrap"
                                  >
                                    <Crosshair className="h-3 w-3" />
                                    Inspect on P&amp;ID
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {spcResult.violations.length > 60 && (
                          <div className="border-t border-piw-border bg-piw-subtle/50 px-3 py-1.5 text-center font-mono text-[11px] text-piw-inkMuted">
                            Showing 60 of {spcResult.violations.length.toLocaleString()} violations
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 2: PROCESS CAPABILITY (Cp / Cpk & Normality) */}
          {tab === 'capability' && (
            <div className="space-y-5">
              {/* Config Bar */}
              <div className="flex flex-wrap items-end gap-4 rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                <div>
                  <label htmlFor="cap-col" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                    Process Tag / Variable
                  </label>
                  <select
                    id="cap-col"
                    value={capColumn}
                    onChange={(e) => {
                      setCapColumn(e.target.value);
                      syncSpecLimitsForColumn(e.target.value);
                    }}
                    className={LIGHT_INPUT_CLASS}
                  >
                    {numericCols.map((c) => {
                      const s = colToSpec[c];
                      return (
                        <option key={c} value={c}>
                          {s ? `${c} · ${s.description}` : c}
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div>
                  <label htmlFor="cap-lsl" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                    Lower Spec (LSL)
                  </label>
                  <input
                    id="cap-lsl"
                    type="number"
                    step="any"
                    placeholder="Optional"
                    value={lslInput}
                    onChange={(e) => {
                      setLslInput(e.target.value);
                      setLimitsAutoPopulated(false);
                    }}
                    className={`w-24 tabular-nums ${LIGHT_INPUT_CLASS}`}
                  />
                </div>

                <div>
                  <label htmlFor="cap-target" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                    Target (T)
                  </label>
                  <input
                    id="cap-target"
                    type="number"
                    step="any"
                    placeholder="Optional"
                    value={targetInput}
                    onChange={(e) => {
                      setTargetInput(e.target.value);
                      setLimitsAutoPopulated(false);
                    }}
                    className={`w-24 tabular-nums ${LIGHT_INPUT_CLASS}`}
                  />
                </div>

                <div>
                  <label htmlFor="cap-usl" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                    Upper Spec (USL)
                  </label>
                  <input
                    id="cap-usl"
                    type="number"
                    step="any"
                    placeholder="Optional"
                    value={uslInput}
                    onChange={(e) => {
                      setUslInput(e.target.value);
                      setLimitsAutoPopulated(false);
                    }}
                    className={`w-24 tabular-nums ${LIGHT_INPUT_CLASS}`}
                  />
                </div>

                {labelCol && (
                  <label className="flex cursor-pointer items-center gap-2 pb-1.5 text-xs text-piw-inkSecondary">
                    <input
                      type="checkbox"
                      checked={capNormalOnly}
                      onChange={(e) => setCapNormalOnly(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-piw-borderStrong accent-piw-accent"
                    />
                    Normal rows only
                  </label>
                )}

                <button
                  onClick={handleRunCapability}
                  disabled={loading}
                  className="flex items-center gap-1.5 rounded-md bg-piw-accent px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-piw-accentHover disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  {loading ? 'Analyzing...' : 'Compute Capability'}
                </button>

                {capSpec && limitsAutoPopulated && (
                  <span className="ml-auto font-mono text-[11px] text-piw-inkMuted">
                    Auto-populated from {capSpec.tagId} DCS limits ({capSpec.units})
                  </span>
                )}
              </div>

              {capabilityResult && (
                <>
                  {(() => {
                    const capAc = capabilityResult as typeof capabilityResult & {
                      acf1?: number;
                      autocorrelation_warning?: string | null;
                    };
                    if (!capAc.autocorrelation_warning) return null;
                    return (
                      <div
                        role="status"
                        className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 shadow-xs"
                      >
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                        <div>
                          <div className="font-semibold">
                            Autocorrelation Warning
                            {capAc.acf1 !== undefined && Number.isFinite(capAc.acf1) && (
                              <span className="ml-2 rounded bg-amber-200/70 px-1.5 py-0.5 font-mono text-[11px] tabular-nums">
                                Lag-1 ACF (r₁) = {capAc.acf1.toFixed(3)}
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-[11px] text-amber-900">
                            {capAc.autocorrelation_warning}
                          </p>
                        </div>
                      </div>
                    );
                  })()}

                  {/* 5-Column Hairline KPI Strip */}
                  <div
                    className={`grid grid-cols-2 divide-y divide-piw-border overflow-hidden rounded-xl border border-piw-border bg-piw-surface shadow-xs ${
                      splitView ? 'sm:grid-cols-3 sm:divide-x' : 'md:grid-cols-5 md:divide-x md:divide-y-0'
                    }`}
                  >
                    <div className="p-4">
                      <div className="text-[11px] font-medium text-piw-inkMuted">Cp (Potential)</div>
                      <div className="mt-1 font-mono tabular-nums text-2xl font-bold text-piw-accent">
                        {fmtOptNum(capabilityResult.cp, 2)}
                      </div>
                      <div className="mt-0.5 text-[10px] text-piw-inkMuted">
                        {Number.isFinite(capabilityResult.cp) ? 'Within-σ spread' : 'One-sided spec'}
                      </div>
                    </div>

                    <div className="p-4">
                      <div className="text-[11px] font-medium text-piw-inkMuted">Cpk (Actual)</div>
                      <div className={`mt-1 font-mono tabular-nums text-2xl font-bold ${cpkColor}`}>
                        {fmtOptNum(capabilityResult.cpk, 2)}
                      </div>
                      <div className="mt-0.5 text-[10px] text-piw-inkMuted">
                        {capabilityResult.cpk >= 1.33
                          ? '● Capable (≥ 1.33)'
                          : capabilityResult.cpk >= 1.0
                            ? '▲ Marginal (1.0–1.33)'
                            : '✖ Not Capable (< 1.0)'}
                      </div>
                    </div>

                    <div className="p-4">
                      <div className="text-[11px] font-medium text-piw-inkMuted">Ppk (Overall)</div>
                      <div className="mt-1 font-mono tabular-nums text-2xl font-bold text-piw-ink">
                        {fmtOptNum(capabilityResult.ppk, 2)}
                      </div>
                      <div className="mt-0.5 font-mono tabular-nums text-[10px] text-piw-inkMuted">
                        Pp = {fmtOptNum(capabilityResult.pp, 2)} · Cpm = {fmtOptNum(capabilityResult.cpm, 2)}
                      </div>
                    </div>

                    <div className="p-4">
                      <div className="text-[11px] font-medium text-piw-inkMuted">Sigma Level</div>
                      <div className="mt-1 font-mono tabular-nums text-2xl font-bold text-piw-ink">
                        {capabilityResult.sigma_level.toFixed(2)}σ
                      </div>
                      <div className="mt-0.5 font-mono tabular-nums text-[10px] text-piw-inkMuted">
                        n = {capabilityResult.n.toLocaleString()} samples
                      </div>
                    </div>

                    <div className="p-4">
                      <div className="text-[11px] font-medium text-piw-inkMuted">
                        Expected Defect Rate
                      </div>
                      <div
                        className={`mt-1 font-mono tabular-nums text-2xl font-bold ${
                          capabilityResult.ppm_total_expected < 1000
                            ? 'text-piw-nominal'
                            : capabilityResult.ppm_total_expected < 20000
                              ? 'text-piw-warn'
                              : 'text-piw-crit'
                        }`}
                      >
                        {capabilityResult.ppm_total_expected.toLocaleString(undefined, {
                          maximumFractionDigits: 0,
                        })}{' '}
                        <span className="text-sm font-medium">PPM</span>
                      </div>
                      <div className="mt-0.5 font-mono tabular-nums text-[10px] text-piw-inkMuted">
                        Observed: {capabilityResult.ppm_observed.toFixed(0)} PPM
                      </div>
                    </div>
                  </div>

                  {/* Capability Histogram + Normal Q-Q Plot */}
                  <div className={`grid grid-cols-1 gap-5 ${splitView ? '' : 'xl:grid-cols-2'}`}>
                    <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                      <div className="mb-2 flex items-baseline justify-between gap-2">
                        <div>
                          <h3 className="text-[13px] font-semibold text-piw-ink">
                            Process Capability Histogram — {capabilityResult.column}
                          </h3>
                          <p className="text-[11px] text-piw-inkMuted">
                            Solid blue = Within-σ curve · Dashed slate = Overall-σ curve
                          </p>
                        </div>
                        <span className="font-mono tabular-nums text-[11px] text-piw-inkMuted">
                          LSL {fmtOptNum(capabilityResult.lsl, 3)} · T {fmtOptNum(capabilityResult.target, 3)} · USL{' '}
                          {fmtOptNum(capabilityResult.usl, 3)}
                        </span>
                      </div>
                      <PlotlyChart
                        height={300}
                        data={[
                          {
                            x: capabilityResult.histogram_values,
                            type: 'histogram',
                            histnorm: 'probability density',
                            nbinsx: 32,
                            name: 'Observed',
                            marker: {
                              color: 'rgba(29, 78, 216, 0.18)',
                              line: { color: '#1D4ED8', width: 0.8 },
                            },
                          },
                          {
                            x: capabilityResult.curve_x,
                            y: capabilityResult.curve_within_y,
                            type: 'scatter',
                            mode: 'lines',
                            name: 'Within σ',
                            line: { color: '#1D4ED8', width: 2 },
                          },
                          {
                            x: capabilityResult.curve_x,
                            y: capabilityResult.curve_overall_y,
                            type: 'scatter',
                            mode: 'lines',
                            name: 'Overall σ',
                            line: { color: '#475569', width: 1.8, dash: 'dash' },
                          },
                        ]}
                        layout={{
                          xaxis: { title: capabilityResult.column },
                          yaxis: { title: 'Probability Density' },
                          legend: { orientation: 'h', y: 1.18 },
                          margin: { t: 44 },
                          shapes: [
                            ...(Number.isFinite(capabilityResult.lsl)
                              ? [
                                  {
                                    type: 'line',
                                    x0: capabilityResult.lsl,
                                    x1: capabilityResult.lsl,
                                    y0: 0,
                                    y1: 1,
                                    yref: 'paper',
                                    line: { color: '#DC2626', width: 1.6, dash: 'dash' },
                                  },
                                ]
                              : []),
                            ...(Number.isFinite(capabilityResult.usl)
                              ? [
                                  {
                                    type: 'line',
                                    x0: capabilityResult.usl,
                                    x1: capabilityResult.usl,
                                    y0: 0,
                                    y1: 1,
                                    yref: 'paper',
                                    line: { color: '#DC2626', width: 1.6, dash: 'dash' },
                                  },
                                ]
                              : []),
                            ...(Number.isFinite(capabilityResult.target)
                              ? [
                                  {
                                    type: 'line',
                                    x0: capabilityResult.target,
                                    x1: capabilityResult.target,
                                    y0: 0,
                                    y1: 1,
                                    yref: 'paper',
                                    line: { color: '#15803D', width: 1.4, dash: 'dot' },
                                  },
                                ]
                              : []),
                          ],
                          annotations: [
                            ...(Number.isFinite(capabilityResult.lsl)
                              ? [
                                  {
                                    x: capabilityResult.lsl,
                                    y: 1.02,
                                    yref: 'paper',
                                    text: `LSL (${capabilityResult.lsl})`,
                                    showarrow: false,
                                    xanchor: 'center',
                                    yanchor: 'bottom',
                                    font: { size: 10, color: '#DC2626', family: 'IBM Plex Mono, monospace' },
                                  },
                                ]
                              : []),
                            ...(Number.isFinite(capabilityResult.target)
                              ? [
                                  {
                                    x: capabilityResult.target,
                                    y: 1.02,
                                    yref: 'paper',
                                    text: `Target (${capabilityResult.target})`,
                                    showarrow: false,
                                    xanchor: 'center',
                                    yanchor: 'bottom',
                                    font: { size: 10, color: '#15803D', family: 'IBM Plex Mono, monospace' },
                                  },
                                ]
                              : []),
                            ...(Number.isFinite(capabilityResult.usl)
                              ? [
                                  {
                                    x: capabilityResult.usl,
                                    y: 1.02,
                                    yref: 'paper',
                                    text: `USL (${capabilityResult.usl})`,
                                    showarrow: false,
                                    xanchor: 'center',
                                    yanchor: 'bottom',
                                    font: { size: 10, color: '#DC2626', family: 'IBM Plex Mono, monospace' },
                                  },
                                ]
                              : []),
                          ],
                        }}
                      />
                    </div>

                    <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                        <div>
                          <h3 className="text-[13px] font-semibold text-piw-ink">
                            Normal Probability Plot (Q-Q)
                          </h3>
                          <p className="text-[11px] text-piw-inkMuted">
                            Anderson-Darling normality verification for parametric Cp/Cpk
                          </p>
                        </div>
                        <span
                          className={`font-mono tabular-nums text-[11px] font-semibold ${
                            capabilityResult.is_normal ? 'text-piw-nominal' : 'text-piw-warn'
                          }`}
                        >
                          {capabilityResult.is_normal ? '● Normal' : '▲ Non-Normal'} · A² ={' '}
                          {capabilityResult.ad_statistic.toFixed(3)} ·{' '}
                          {formatPLabel(capabilityResult.ad_pvalue)}
                        </span>
                      </div>
                      <PlotlyChart
                        height={300}
                        data={[
                          {
                            x: capabilityResult.qq_theoretical,
                            y: capabilityResult.qq_observed,
                            type: 'scatter',
                            mode: 'markers',
                            name: 'Sample Quantiles',
                            marker: { color: '#1D4ED8', size: 5, opacity: 0.8 },
                          },
                          {
                            x: capabilityResult.qq_theoretical,
                            y: capabilityResult.qq_fit_y,
                            type: 'scatter',
                            mode: 'lines',
                            name: 'Normal Reference',
                            line: { color: '#DC2626', width: 1.6, dash: 'dash' },
                          },
                        ]}
                        layout={{
                          xaxis: { title: 'Theoretical Normal Quantile (Z)' },
                          yaxis: { title: `Observed ${capabilityResult.column}` },
                          showlegend: false,
                        }}
                      />
                    </div>
                  </div>

                  {/* Non-Normal Percentile Capability Card */}
                  {capabilityResult.non_normal_capability && (
                    <div
                      className={`rounded-xl border p-4 shadow-xs ${
                        capabilityResult.is_normal
                          ? 'border-piw-border bg-piw-surface'
                          : 'border-amber-300 bg-amber-50/70'
                      }`}
                    >
                      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                        <div className="flex items-start gap-2">
                          {!capabilityResult.is_normal && (
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                          )}
                          <div>
                            <h3 className="text-[13px] font-semibold text-piw-ink">
                              Non-Normal Percentile Capability ({capabilityResult.non_normal_capability.method})
                            </h3>
                            <p className="text-[11px] text-piw-inkSecondary">
                              {capabilityResult.is_normal
                                ? `Anderson-Darling normality check passed (A² = ${capabilityResult.ad_statistic.toFixed(3)}, ${formatPLabel(capabilityResult.ad_pvalue)}). Non-parametric percentile indices shown for reference.`
                                : `Anderson-Darling test rejects normality (A² = ${capabilityResult.ad_statistic.toFixed(3)}, ${formatPLabel(capabilityResult.ad_pvalue)}). Prefer percentile-based Cp/Cpk over normal-assumption indices.`}
                            </p>
                          </div>
                        </div>
                        <span
                          className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold ${
                            capabilityResult.is_normal
                              ? 'bg-emerald-50 text-piw-nominal'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {capabilityResult.is_normal ? '● Normal' : '▲ Non-Normal Distribution'}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-3 font-mono tabular-nums sm:grid-cols-5">
                        <div className="rounded-lg border border-piw-border bg-piw-surface px-3 py-2">
                          <div className="font-sans text-[10px] text-piw-inkMuted">P0.135 (Lower Tail)</div>
                          <div className="mt-0.5 text-sm font-semibold text-piw-ink">
                            {capabilityResult.non_normal_capability.p0135.toFixed(4)}
                          </div>
                        </div>
                        <div className="rounded-lg border border-piw-border bg-piw-surface px-3 py-2">
                          <div className="font-sans text-[10px] text-piw-inkMuted">P50 (Median)</div>
                          <div className="mt-0.5 text-sm font-semibold text-piw-ink">
                            {capabilityResult.non_normal_capability.p50.toFixed(4)}
                          </div>
                        </div>
                        <div className="rounded-lg border border-piw-border bg-piw-surface px-3 py-2">
                          <div className="font-sans text-[10px] text-piw-inkMuted">P99.865 (Upper Tail)</div>
                          <div className="mt-0.5 text-sm font-semibold text-piw-ink">
                            {capabilityResult.non_normal_capability.p99865.toFixed(4)}
                          </div>
                        </div>
                        <div className="rounded-lg border border-piw-border bg-piw-surface px-3 py-2">
                          <div className="font-sans text-[10px] text-piw-inkMuted">Non-Parametric Cp</div>
                          <div className="mt-0.5 text-sm font-bold text-piw-accent">
                            {capabilityResult.non_normal_capability.cp !== null
                              ? capabilityResult.non_normal_capability.cp.toFixed(3)
                              : '—'}
                          </div>
                        </div>
                        <div className="rounded-lg border border-piw-border bg-piw-surface px-3 py-2">
                          <div className="font-sans text-[10px] text-piw-inkMuted">Non-Parametric Cpk</div>
                          <div
                            className={`mt-0.5 text-sm font-bold ${
                              capabilityResult.non_normal_capability.cpk === null
                                ? 'text-piw-inkMuted'
                                : capabilityResult.non_normal_capability.cpk >= 1.33
                                  ? 'text-piw-nominal'
                                  : capabilityResult.non_normal_capability.cpk >= 1.0
                                    ? 'text-piw-warn'
                                    : 'text-piw-crit'
                            }`}
                          >
                            {capabilityResult.non_normal_capability.cpk !== null
                              ? capabilityResult.non_normal_capability.cpk.toFixed(3)
                              : '—'}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {capabilityResult.box_cox && (
                    <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 shadow-xs">
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900">
                          Box-Cox Optimal Power Transformation (Minitab / JMP Non-Normal Capability)
                        </span>
                        <span className="font-mono text-[11px] font-semibold text-piw-accent">
                          λ* = {capabilityResult.box_cox.lambda.toFixed(3)} (Rounded λ ={' '}
                          {capabilityResult.box_cox.rounded_lambda})
                          {capabilityResult.box_cox.shift > 0
                            ? ` · Shift +${capabilityResult.box_cox.shift}`
                            : ''}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2.5 font-mono text-xs sm:grid-cols-4">
                        <div className="rounded-lg border border-blue-200/70 bg-white px-2.5 py-1.5">
                          <div className="font-sans text-[10px] text-slate-500">AD Normality p (Before → After)</div>
                          <div className="font-semibold text-slate-900">
                            {formatPValue(capabilityResult.box_cox.ad_pvalue_before)} →{' '}
                            <span
                              className={
                                capabilityResult.box_cox.ad_pvalue_after >= 0.05
                                  ? 'text-emerald-700'
                                  : 'text-amber-700'
                              }
                            >
                              {formatPValue(capabilityResult.box_cox.ad_pvalue_after)}
                            </span>
                          </div>
                        </div>
                        <div className="rounded-lg border border-blue-200/70 bg-white px-2.5 py-1.5">
                          <div className="font-sans text-[10px] text-slate-500">Box-Cox Cp</div>
                          <div className="font-bold text-slate-900">
                            {fmtOptNum(capabilityResult.box_cox.cp_transformed, 3)}
                          </div>
                        </div>
                        <div className="rounded-lg border border-blue-200/70 bg-white px-2.5 py-1.5">
                          <div className="font-sans text-[10px] text-slate-500">Box-Cox Cpk</div>
                          <div className="font-bold text-piw-accent">
                            {fmtOptNum(capabilityResult.box_cox.cpk_transformed, 3)}
                          </div>
                        </div>
                        <div className="rounded-lg border border-blue-200/70 bg-white px-2.5 py-1.5">
                          <div className="font-sans text-[10px] text-slate-500">Box-Cox Pp / Ppk</div>
                          <div className="font-bold text-slate-900">
                            {fmtOptNum(capabilityResult.box_cox.pp_transformed, 3)} /{' '}
                            {fmtOptNum(capabilityResult.box_cox.ppk_transformed, 3)}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Detailed Minitab Capability Breakdown */}
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                    <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                      <h3 className="mb-2.5 text-xs font-semibold text-piw-ink">Process Summary</h3>
                      <dl className="space-y-1.5 font-mono tabular-nums text-[11px]">
                        {[
                          ['Sample Mean (x̄)', capabilityResult.mean.toFixed(4)],
                          ['Within σ (MR̄/d₂)', capabilityResult.std_within.toFixed(4)],
                          ['Overall σ (s)', capabilityResult.std_overall.toFixed(4)],
                          ['Observed Min / Max', `${capabilityResult.min.toFixed(2)} / ${capabilityResult.max.toFixed(2)}`],
                        ].map(([k, v]) => (
                          <div key={k} className="flex justify-between border-b border-piw-border/60 pb-1 last:border-0">
                            <dt className="font-sans text-piw-inkMuted">{k}</dt>
                            <dd className="font-semibold text-piw-ink">{v}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>

                    <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                      <h3 className="mb-2.5 text-xs font-semibold text-piw-ink">Capability Indices</h3>
                      <dl className="space-y-1.5 font-mono tabular-nums text-[11px]">
                        {[
                          ['Cp (Potential)', fmtOptNum(capabilityResult.cp, 3)],
                          ['CPL / CPU', `${fmtOptNum(capabilityResult.cpl, 3)} / ${fmtOptNum(capabilityResult.cpu, 3)}`],
                          ['Pp / Ppk (Overall)', `${fmtOptNum(capabilityResult.pp, 3)} / ${fmtOptNum(capabilityResult.ppk, 3)}`],
                          ['Cpm (Taguchi Target)', fmtOptNum(capabilityResult.cpm, 3)],
                        ].map(([k, v]) => (
                          <div key={k} className="flex justify-between border-b border-piw-border/60 pb-1 last:border-0">
                            <dt className="font-sans text-piw-inkMuted">{k}</dt>
                            <dd className="font-semibold text-piw-ink">{v}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>

                    <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                      <h3 className="mb-2.5 text-xs font-semibold text-piw-ink">Out-of-Spec Performance</h3>
                      <dl className="space-y-1.5 font-mono tabular-nums text-[11px]">
                        {[
                          ['Expected PPM < LSL', capabilityResult.ppm_below_lsl_expected.toFixed(1)],
                          ['Expected PPM > USL', capabilityResult.ppm_above_usl_expected.toFixed(1)],
                          ['Expected Total PPM', capabilityResult.ppm_total_expected.toFixed(1)],
                          ['Observed Total PPM', capabilityResult.ppm_observed.toFixed(1)],
                          ...(capabilityResult.z_bench !== undefined && capabilityResult.z_bench !== null
                            ? [['Z-Bench (Overall)', capabilityResult.z_bench.toFixed(3)]]
                            : []),
                        ].map(([k, v]) => (
                          <div key={k} className="flex justify-between border-b border-piw-border/60 pb-1 last:border-0">
                            <dt className="font-sans text-piw-inkMuted">{k}</dt>
                            <dd className="font-semibold text-piw-ink">{v}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  </div>

                  {capabilityResult.confidence_intervals && (
                    <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                      <h3 className="mb-2 text-xs font-semibold text-piw-ink">
                        {Math.round((1 - capabilityResult.confidence_intervals.alpha) * 100)}% Confidence Intervals on Capability Indices (Bissell / χ²)
                      </h3>
                      <div className="grid grid-cols-2 gap-2.5 font-mono text-xs sm:grid-cols-4">
                        <div className="rounded-lg border border-piw-border bg-piw-canvas px-3 py-2">
                          <div className="font-sans text-[10px] text-piw-inkMuted">Cp CI</div>
                          <div className="font-semibold text-piw-ink">
                            {capabilityResult.confidence_intervals.cp
                              ? `[${capabilityResult.confidence_intervals.cp[0].toFixed(3)}, ${capabilityResult.confidence_intervals.cp[1].toFixed(3)}]`
                              : '—'}
                          </div>
                        </div>
                        <div className="rounded-lg border border-piw-border bg-piw-canvas px-3 py-2">
                          <div className="font-sans text-[10px] text-piw-inkMuted">Cpk CI</div>
                          <div className="font-semibold text-piw-accent">
                            {capabilityResult.confidence_intervals.cpk
                              ? `[${capabilityResult.confidence_intervals.cpk[0].toFixed(3)}, ${capabilityResult.confidence_intervals.cpk[1].toFixed(3)}]`
                              : '—'}
                          </div>
                        </div>
                        <div className="rounded-lg border border-piw-border bg-piw-canvas px-3 py-2">
                          <div className="font-sans text-[10px] text-piw-inkMuted">Pp CI</div>
                          <div className="font-semibold text-piw-ink">
                            {capabilityResult.confidence_intervals.pp
                              ? `[${capabilityResult.confidence_intervals.pp[0].toFixed(3)}, ${capabilityResult.confidence_intervals.pp[1].toFixed(3)}]`
                              : '—'}
                          </div>
                        </div>
                        <div className="rounded-lg border border-piw-border bg-piw-canvas px-3 py-2">
                          <div className="font-sans text-[10px] text-piw-inkMuted">Ppk CI</div>
                          <div className="font-semibold text-piw-accent">
                            {capabilityResult.confidence_intervals.ppk
                              ? `[${capabilityResult.confidence_intervals.ppk[0].toFixed(3)}, ${capabilityResult.confidence_intervals.ppk[1].toFixed(3)}]`
                              : '—'}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {capabilityResult.distribution_id && capabilityResult.distribution_id.length > 0 && (
                    <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs overflow-x-auto">
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold text-piw-ink">
                          Individual Distribution Identification (Minitab / JMP MLE Benchmark)
                        </h3>
                        <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                          Best Fit (Lowest AIC):{' '}
                          {capabilityResult.distribution_id.find((c) => c.is_best_fit)?.distribution ??
                            capabilityResult.distribution_id[0].distribution}
                        </span>
                      </div>
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-piw-border text-[10px] uppercase text-piw-inkMuted">
                            <th className="py-1.5">Distribution</th>
                            <th className="py-1.5 text-right">AIC</th>
                            <th className="py-1.5 text-right">AD (A²)</th>
                            <th className="py-1.5 text-right">Pp</th>
                            <th className="py-1.5 text-right">Ppk</th>
                            <th className="py-1.5 text-right">Z-Bench</th>
                            <th className="py-1.5 text-right">Expected PPM</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-piw-border font-mono">
                          {capabilityResult.distribution_id.map((cand) => (
                            <tr key={cand.distribution} className={cand.is_best_fit ? 'bg-emerald-50/60 font-semibold' : ''}>
                              <td className="py-1.5 font-sans">
                                {cand.distribution}
                                {cand.is_best_fit && (
                                  <span className="ml-1.5 rounded bg-emerald-600 px-1.5 py-0.5 text-[9px] font-bold text-white">
                                    BEST
                                  </span>
                                )}
                              </td>
                              <td className="py-1.5 text-right">{cand.aic.toFixed(2)}</td>
                              <td className="py-1.5 text-right">{cand.ad_statistic.toFixed(3)}</td>
                              <td className="py-1.5 text-right">{cand.pp !== null ? cand.pp.toFixed(3) : '—'}</td>
                              <td className="py-1.5 text-right">{cand.ppk !== null ? cand.ppk.toFixed(3) : '—'}</td>
                              <td className="py-1.5 text-right">{cand.z_bench !== null ? cand.z_bench.toFixed(3) : '—'}</td>
                              <td className="py-1.5 text-right">{cand.ppm_expected.toFixed(1)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* TAB: HYPOTHESIS TESTING, ANOVA & POWER */}
          {tab === 'hypothesis' && <HypothesisView />}

          {/* TAB: MEASUREMENT SYSTEMS ANALYSIS (GAGE R&R) */}
          {tab === 'msa' && <GageRRView />}

          {/* TAB: EXPLORATORY GRAPH BUILDER */}
          {tab === 'graph' && <GraphBuilderView />}

          {/* TAB 3: REGRESSION & CORRELATION */}
          {tab === 'regression' && (
            <div className="space-y-5">
              <div className="inline-flex rounded-lg border border-piw-border bg-piw-canvas p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setRegMode('ols')}
                  className={`rounded-md px-3 py-1.5 font-medium transition-colors ${
                    regMode === 'ols'
                      ? 'bg-piw-surface font-semibold text-piw-ink shadow-xs'
                      : 'text-piw-inkSecondary hover:text-piw-ink'
                  }`}
                >
                  OLS Multiple Linear Regression
                </button>
                <button
                  type="button"
                  onClick={() => setRegMode('logistic')}
                  className={`rounded-md px-3 py-1.5 font-medium transition-colors ${
                    regMode === 'logistic'
                      ? 'bg-piw-surface font-semibold text-piw-ink shadow-xs'
                      : 'text-piw-inkSecondary hover:text-piw-ink'
                  }`}
                >
                  Binary Logistic Regression (Odds Ratios &amp; ROC)
                </button>
              </div>

              {regMode === 'logistic' && <LogisticRegressionPanel />}

              {regMode === 'ols' && (
              <>
              {/* Config Bar */}
              <section className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                <div className="mb-3 flex flex-wrap items-end justify-between gap-4">
                  <div className="flex flex-wrap items-end gap-4">
                    <div>
                      <label htmlFor="reg-resp" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                        Response Variable (Y)
                      </label>
                      <select
                        id="reg-resp"
                        value={responseCol}
                        onChange={(e) => {
                          const nextResp = e.target.value;
                          setResponseCol(nextResp);
                          setPredictorCols(numericCols.filter((c) => c !== nextResp));
                        }}
                        className={LIGHT_INPUT_CLASS}
                      >
                        {numericCols.map((c) => {
                          const s = colToSpec[c];
                          return (
                            <option key={c} value={c}>
                              {s ? `${c} · ${s.description}` : c}
                            </option>
                          );
                        })}
                      </select>
                    </div>

                    {labelCol && (
                      <label className="flex cursor-pointer items-center gap-2 pb-1.5 text-xs text-piw-inkSecondary">
                        <input
                          type="checkbox"
                          checked={regNormalOnly}
                          onChange={(e) => setRegNormalOnly(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-piw-borderStrong accent-piw-accent"
                        />
                        Normal rows only
                      </label>
                    )}

                    <button
                      onClick={handleRunRegression}
                      disabled={loading || predictorCols.length === 0}
                      className="flex items-center gap-1.5 rounded-md bg-piw-accent px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-piw-accentHover disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5" />
                      {loading ? 'Fitting OLS...' : 'Fit OLS Regression'}
                    </button>
                  </div>

                  <span className="font-mono text-[11px] text-piw-inkMuted">
                    {predictorCols.length} predictors selected
                  </span>
                </div>

                <div className="border-t border-piw-border pt-3">
                  <div className="mb-1.5 text-[11px] font-medium text-piw-inkSecondary">
                    Predictor Variables (X)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {numericCols
                      .filter((c) => c !== responseCol)
                      .map((col) => {
                        const active = predictorCols.includes(col);
                        return (
                          <button
                            key={col}
                            type="button"
                            aria-pressed={active}
                            onClick={() =>
                              setPredictorCols((prev) =>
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
                </div>
              </section>

              {regressionResult && (
                <>
                  {/* 4-Column Hairline KPI Strip */}
                  <div
                    className={`grid grid-cols-2 divide-y divide-piw-border overflow-hidden rounded-xl border border-piw-border bg-piw-surface shadow-xs ${
                      splitView ? 'sm:divide-x' : 'md:grid-cols-4 md:divide-x md:divide-y-0'
                    }`}
                  >
                    <div className="p-4">
                      <div className="text-[11px] font-medium text-piw-inkMuted">R² (Explained Var.)</div>
                      <div className="mt-1 font-mono tabular-nums text-2xl font-bold text-piw-accent">
                        {(regressionResult.r_squared * 100).toFixed(2)}%
                      </div>
                    </div>
                    <div className="p-4">
                      <div className="text-[11px] font-medium text-piw-inkMuted">Adjusted R²</div>
                      <div className="mt-1 font-mono tabular-nums text-2xl font-bold text-piw-nominal">
                        {(regressionResult.adj_r_squared * 100).toFixed(2)}%
                      </div>
                    </div>
                    <div className="p-4">
                      <div className="text-[11px] font-medium text-piw-inkMuted">RMSE (Std. Error S)</div>
                      <div className="mt-1 font-mono tabular-nums text-2xl font-bold text-piw-ink">
                        {regressionResult.rmse.toFixed(4)}
                      </div>
                    </div>
                    <div className="p-4">
                      <div className="text-[11px] font-medium text-piw-inkMuted">Model F-Statistic</div>
                      <div className="mt-1 font-mono tabular-nums text-2xl font-bold text-piw-ink">
                        {regressionResult.f_stat.toFixed(1)}
                      </div>
                      <div className="mt-0.5 font-mono text-[10px] text-piw-inkMuted">
                        {formatPLabel(regressionResult.f_pvalue)} · n = {regressionResult.n.toLocaleString()}
                      </div>
                    </div>
                  </div>

                  {/* Fitted Regression Equation */}
                  <div className="rounded-xl border border-piw-border bg-piw-surface px-4 py-3 shadow-xs">
                    <div className="mb-1 text-[11px] font-semibold text-piw-inkSecondary">
                      Fitted OLS Regression Equation
                    </div>
                    <div className="overflow-x-auto font-mono text-xs text-piw-ink">
                      {regressionResult.equation}
                    </div>
                  </div>

                  {/* OLS Residual Diagnostics: Durbin-Watson & Outliers */}
                  {regressionResult.diagnostics && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-piw-border bg-piw-surface px-4 py-3 shadow-xs">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="text-[11px] font-semibold text-piw-inkSecondary">
                          Residual Diagnostics:
                        </span>
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-[11px] font-semibold tabular-nums ${
                            regressionResult.diagnostics.autocorrelation_flag === 'none'
                              ? 'border-emerald-200 bg-emerald-50 text-piw-nominal'
                              : 'border-amber-200 bg-amber-50 text-amber-800'
                          }`}
                        >
                          Durbin-Watson = {regressionResult.diagnostics.durbin_watson.toFixed(3)} ·{' '}
                          {regressionResult.diagnostics.autocorrelation_flag === 'positive'
                            ? 'Positive Autocorrelation'
                            : regressionResult.diagnostics.autocorrelation_flag === 'negative'
                              ? 'Negative Autocorrelation'
                              : 'No Autocorrelation'}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-[11px] font-semibold tabular-nums ${
                            regressionResult.diagnostics.outlier_count === 0
                              ? 'border-emerald-200 bg-emerald-50 text-piw-nominal'
                              : 'border-red-200 bg-piw-critSoft text-piw-crit'
                          }`}
                        >
                          {regressionResult.diagnostics.outlier_count === 0
                            ? '● 0 Outliers (|z| > 3)'
                            : `▲ ${regressionResult.diagnostics.outlier_count} Outlier${
                                regressionResult.diagnostics.outlier_count === 1 ? '' : 's'
                              } (|z| > 3)`}
                        </span>
                        {regressionResult.diagnostics.max_cooks_d !== undefined && (
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-[11px] font-semibold tabular-nums ${
                              (regressionResult.diagnostics.high_influence_count ?? 0) === 0
                                ? 'border-emerald-200 bg-emerald-50 text-piw-nominal'
                                : 'border-amber-200 bg-amber-50 text-amber-800'
                            }`}
                          >
                            Max Cook&apos;s D = {regressionResult.diagnostics.max_cooks_d.toFixed(3)} ·{' '}
                            {regressionResult.diagnostics.high_influence_count ?? 0} High-Influence
                          </span>
                        )}
                      </div>

                      {regressionResult.diagnostics.outlier_indices.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[11px] text-piw-inkMuted">Jump to outlier:</span>
                          {regressionResult.diagnostics.outlier_indices.slice(0, 6).map((rowIdx) => (
                            <button
                              key={rowIdx}
                              type="button"
                              onClick={() => inspectOnPid(rowIdx)}
                              title={`Inspect row #${rowIdx} on P&ID`}
                              className="inline-flex items-center gap-1 rounded-md border border-piw-accentBorder bg-piw-accentSoft px-2 py-0.5 font-mono text-[11px] font-medium text-piw-accent transition-colors hover:bg-piw-accent hover:text-white"
                            >
                              <Crosshair className="h-3 w-3" />#{rowIdx}
                            </button>
                          ))}
                          {regressionResult.diagnostics.outlier_indices.length > 6 && (
                            <span className="font-mono text-[10px] text-piw-inkMuted">
                              +{regressionResult.diagnostics.outlier_indices.length - 6} more
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Actual vs Fitted + Residuals vs Fitted */}
                  {(() => {
                    const [afMin, afMax] = minMax(regressionResult.actual, regressionResult.fitted);
                    const [fitMin, fitMax] = minMax(regressionResult.fitted);
                    return (
                      <div className={`grid grid-cols-1 gap-5 ${splitView ? '' : 'xl:grid-cols-2'}`}>
                        <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                          <h3 className="mb-2 text-[13px] font-semibold text-piw-ink">
                            Actual vs. Fitted — {regressionResult.response_column}
                          </h3>
                          <PlotlyChart
                            height={280}
                            data={[
                              {
                                x: regressionResult.fitted,
                                y: regressionResult.actual,
                                type: 'scatter',
                                mode: 'markers',
                                name: 'Observations',
                                marker: { color: '#1D4ED8', size: 5, opacity: 0.72 },
                              },
                              {
                                x: [afMin, afMax],
                                y: [afMin, afMax],
                                type: 'scatter',
                                mode: 'lines',
                                name: '45° Ideal',
                                line: { color: '#DC2626', width: 1.5, dash: 'dash' },
                              },
                            ]}
                            layout={{
                              xaxis: { title: `Fitted ${regressionResult.response_column}` },
                              yaxis: { title: `Observed ${regressionResult.response_column}` },
                              showlegend: false,
                            }}
                            onPointClick={(ptIdx, curveNum) => {
                              if (curveNum === 0 && regressionResult.row_indices[ptIdx] !== undefined) {
                                setClampedReplayIndex(regressionResult.row_indices[ptIdx]);
                              }
                            }}
                          />
                        </div>

                        <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                          <h3 className="mb-2 text-[13px] font-semibold text-piw-ink">
                            Residuals vs. Fitted Values
                          </h3>
                          <PlotlyChart
                            height={280}
                            data={[
                              {
                                x: regressionResult.fitted,
                                y: regressionResult.residuals,
                                type: 'scatter',
                                mode: 'markers',
                                name: 'Residuals',
                                marker: { color: '#475569', size: 5, opacity: 0.72 },
                              },
                              {
                                x: [fitMin, fitMax],
                                y: [0, 0],
                                type: 'scatter',
                                mode: 'lines',
                                name: 'Zero Line',
                                line: { color: '#DC2626', width: 1.4, dash: 'dash' },
                              },
                            ]}
                            layout={{
                              xaxis: { title: `Fitted ${regressionResult.response_column}` },
                              yaxis: { title: 'Residual (y − ŷ)' },
                              showlegend: false,
                            }}
                            onPointClick={(ptIdx, curveNum) => {
                              if (curveNum === 0 && regressionResult.row_indices[ptIdx] !== undefined) {
                                setClampedReplayIndex(regressionResult.row_indices[ptIdx]);
                              }
                            }}
                          />
                        </div>
                      </div>
                    );
                  })()}

                  {/* Standardized Effects Pareto + Pearson Correlation Heatmap */}
                  <div className={`grid grid-cols-1 gap-5 ${splitView ? '' : 'xl:grid-cols-2'}`}>
                    <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                      <div className="mb-2 flex items-baseline justify-between gap-2">
                        <h3 className="text-[13px] font-semibold text-piw-ink">
                          Pareto Chart of Standardized Effects (|t-Stat|)
                        </h3>
                        <span className="font-mono tabular-nums text-[11px] text-piw-crit">
                          α = 0.05 cutoff: t = {regressionResult.t_critical_05.toFixed(2)}
                        </span>
                      </div>
                      {(() => {
                        const predTerms = regressionResult.coefficients
                          .filter((c) => c.term !== 'Intercept')
                          .sort((a, b) => Math.abs(a.t_stat) - Math.abs(b.t_stat));
                        return (
                          <PlotlyChart
                            height={305}
                            data={[
                              {
                                x: predTerms.map((c) => Math.abs(c.t_stat)),
                                y: predTerms.map((c) => c.term),
                                type: 'bar',
                                orientation: 'h',
                                marker: {
                                  color: predTerms.map((c) =>
                                    c.significant ? '#1D4ED8' : '#94A3B8'
                                  ),
                                },
                              },
                            ]}
                            layout={{
                              xaxis: { title: 'Standardized Effect |t|' },
                              yaxis: { automargin: true },
                              margin: { t: 16, r: 18, b: 44, l: 92 },
                              shapes: [
                                {
                                  type: 'line',
                                  x0: regressionResult.t_critical_05,
                                  x1: regressionResult.t_critical_05,
                                  y0: 0,
                                  y1: 1,
                                  yref: 'paper',
                                  line: { color: '#DC2626', width: 1.6, dash: 'dash' },
                                },
                              ],
                            }}
                          />
                        );
                      })()}
                    </div>

                    <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                      <h3 className="mb-2 text-[13px] font-semibold text-piw-ink">
                        Pearson Correlation Matrix (r)
                      </h3>
                      <PlotlyChart
                        height={305}
                        data={[
                          {
                            z: regressionResult.correlation_matrix,
                            x: regressionResult.correlation_labels,
                            y: regressionResult.correlation_labels,
                            type: 'heatmap',
                            zmin: -1,
                            zmax: 1,
                            colorscale: [
                              [0, '#B91C1C'],
                              [0.25, '#FCA5A5'],
                              [0.5, '#F8FAFC'],
                              [0.75, '#93C5FD'],
                              [1, '#1D4ED8'],
                            ],
                            texttemplate: '%{z:.2f}',
                            showscale: false,
                          },
                        ]}
                        layout={{
                          xaxis: { tickangle: -30, automargin: true },
                          yaxis: { autorange: 'reversed', automargin: true },
                          margin: { t: 14, r: 16, b: 78, l: 88 },
                        }}
                      />
                    </div>
                  </div>

                  {/* OLS Coefficients & ANOVA Tables */}
                  <div className={`grid grid-cols-1 gap-5 ${splitView ? '' : 'xl:grid-cols-3'}`}>
                    <div className={`rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs ${splitView ? '' : 'xl:col-span-2'}`}>
                      <h3 className="mb-3 text-[13px] font-semibold text-piw-ink">
                        Regression Coefficients &amp; Multicollinearity (VIF)
                      </h3>
                      <div className="overflow-x-auto">
                        <table className="w-full border-collapse text-left font-mono text-[11px]">
                          <thead className="border-b border-piw-border text-[10px] font-semibold uppercase tracking-wide text-piw-inkMuted">
                            <tr>
                              <th className="py-2 pr-3">Term</th>
                              <th className="py-2 pr-3 text-right">Coef</th>
                              <th className="py-2 pr-3 text-right">SE Coef</th>
                              <th className="py-2 pr-3 text-right">t-Value</th>
                              <th className="py-2 pr-3 text-right">p-Value</th>
                              <th className="py-2 pr-3 text-right">VIF</th>
                              <th className="py-2">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-piw-border tabular-nums">
                            {regressionResult.coefficients.map((c) => (
                              <tr key={c.term} className="hover:bg-piw-canvas">
                                <td className="py-1.5 pr-3 font-semibold text-piw-ink">{c.term}</td>
                                <td className="py-1.5 pr-3 text-right text-piw-ink">
                                  {c.estimate.toFixed(4)}
                                </td>
                                <td className="py-1.5 pr-3 text-right text-piw-inkSecondary">
                                  {c.std_error.toFixed(4)}
                                </td>
                                <td className="py-1.5 pr-3 text-right text-piw-ink">
                                  {c.t_stat.toFixed(2)}
                                </td>
                                <td
                                  className={`py-1.5 pr-3 text-right font-semibold ${
                                    c.significant ? 'text-piw-accent' : 'text-piw-inkMuted'
                                  }`}
                                >
                                  {formatPValue(c.p_value)}
                                </td>
                                <td
                                  className={`py-1.5 pr-3 text-right ${
                                    c.vif !== null && c.vif > 10
                                      ? 'font-semibold text-piw-crit'
                                      : c.vif !== null && c.vif > 5
                                        ? 'font-semibold text-piw-warn'
                                        : 'text-piw-inkSecondary'
                                  }`}
                                >
                                  {c.vif !== null ? c.vif.toFixed(2) : '—'}
                                </td>
                                <td className="py-1.5 font-sans text-[11px]">
                                  {c.significant ? (
                                    <span className="font-medium text-piw-nominal">● Significant</span>
                                  ) : (
                                    <span className="text-piw-inkMuted">Not sig.</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
                      <h3 className="mb-3 text-[13px] font-semibold text-piw-ink">
                        Analysis of Variance (ANOVA)
                      </h3>
                      <div className="overflow-x-auto">
                        <table className="w-full border-collapse text-left font-mono text-[11px]">
                          <thead className="border-b border-piw-border text-[10px] font-semibold uppercase tracking-wide text-piw-inkMuted">
                            <tr>
                              <th className="py-2 pr-2">Source</th>
                              <th className="py-2 pr-2 text-right">DF</th>
                              <th className="py-2 pr-2 text-right">SS</th>
                              <th className="py-2 pr-2 text-right">MS</th>
                              <th className="py-2 text-right">p</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-piw-border tabular-nums">
                            {regressionResult.anova.map((row) => (
                              <tr key={row.source}>
                                <td className="py-2 pr-2 font-sans font-medium text-piw-ink">
                                  {row.source}
                                </td>
                                <td className="py-2 pr-2 text-right text-piw-inkSecondary">
                                  {row.df}
                                </td>
                                <td className="py-2 pr-2 text-right text-piw-ink">
                                  {row.ss.toFixed(3)}
                                </td>
                                <td className="py-2 pr-2 text-right text-piw-inkSecondary">
                                  {row.ms !== null ? row.ms.toFixed(4) : '—'}
                                </td>
                                <td className="py-2 text-right font-semibold text-piw-accent">
                                  {formatPValue(row.p_value)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                </>
              )}
              </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
