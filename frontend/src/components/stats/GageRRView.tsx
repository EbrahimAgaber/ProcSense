import React, { useEffect, useMemo, useState } from 'react';
import { Gauge, Play } from 'lucide-react';
import { api } from '../../api/client';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { GageRRResult } from '../../types';
import { PlotlyChart } from '../common/PlotlyChart';
import { TableExportButtons } from '../common/TableExportButtons';
import { AttributeAgreementPanel, ReliabilitySurvivalPanel } from './ReliabilityAndAttributePanel';

export const GageRRView: React.FC = () => {
  const dataset = useWorkbenchStore((s) => s.dataset);
  const allCols = useMemo(() => dataset?.columns ?? [], [dataset]);
  const numericCols = useMemo(() => allCols.filter((c) => c.is_numeric).map((c) => c.name), [allCols]);

  const [subMode, setSubMode] = useState<'gage' | 'attribute' | 'reliability'>('gage');
  const [partCol, setPartCol] = useState(allCols[0]?.name || '');
  const [opCol, setOpCol] = useState(allCols[1]?.name || '');
  const [measCol, setMeasCol] = useState(numericCols[numericCols.length - 1] || '');
  const [tolerance, setTolerance] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<GageRRResult | null>(null);

  useEffect(() => {
    const cols = dataset?.columns ?? [];
    const nums = cols.filter((c) => c.is_numeric).map((c) => c.name);
    setPartCol(cols[0]?.name || '');
    setOpCol(cols[1]?.name || '');
    setMeasCol(nums[nums.length - 1] || '');
    setResult(null);
    setError(null);
  }, [dataset]);

  const handleRun = async () => {
    if (!dataset) return;
    setBusy(true);
    setError(null);
    try {
      const tolVal = tolerance.trim() ? Number(tolerance) : undefined;
      const res = await api.runGageRR({
        dataset_id: dataset.dataset_id,
        part_column: partCol,
        operator_column: opCol,
        measurement_column: measCol,
        tolerance: tolVal && tolVal > 0 ? tolVal : undefined,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gage R&R calculation failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="inline-flex rounded-lg border border-piw-border bg-piw-canvas p-0.5 text-xs">
        {(
          [
            { id: 'gage', label: 'Crossed Gage R&R (Variable)' },
            { id: 'attribute', label: "Attribute Agreement (Fleiss' κ)" },
            { id: 'reliability', label: 'Reliability & Weibull Survival' },
          ] as const
        ).map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => setSubMode(m.id)}
            className={`rounded-md px-3 py-1.5 font-medium transition-colors ${
              subMode === m.id
                ? 'bg-piw-surface font-semibold text-piw-ink shadow-xs'
                : 'text-piw-inkSecondary hover:text-piw-ink'
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>

      {subMode === 'attribute' && <AttributeAgreementPanel />}
      {subMode === 'reliability' && <ReliabilitySurvivalPanel />}

      {subMode === 'gage' && (
      <>
      <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5">
        <div className="mb-3 flex items-center gap-2">
          <Gauge className="h-4 w-4 text-piw-accent" />
          <div>
            <h3 className="text-[13px] font-bold text-piw-ink">
              Measurement Systems Analysis — Crossed Gage R&amp;R (AIAG ANOVA Method)
            </h3>
            <p className="text-[11px] text-piw-inkMuted">
              Evaluates Repeatability, Reproducibility, Part-to-Part Variation, %StudyVar, %Tolerance &amp; Number of Distinct Categories (ndc)
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
          <label>
            <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">Part / Sample ID</span>
            <select
              value={partCol}
              onChange={(e) => setPartCol(e.target.value)}
              className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 font-mono text-xs"
            >
              {allCols.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">Operator / Lab Tech</span>
            <select
              value={opCol}
              onChange={(e) => setOpCol(e.target.value)}
              className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 font-mono text-xs"
            >
              {allCols.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">Measurement</span>
            <select
              value={measCol}
              onChange={(e) => setMeasCol(e.target.value)}
              className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 font-mono text-xs"
            >
              {numericCols.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">
              Spec Tolerance (USL−LSL)
            </span>
            <input
              type="number"
              step="any"
              placeholder="Optional"
              value={tolerance}
              onChange={(e) => setTolerance(e.target.value)}
              className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 font-mono text-xs"
            />
          </label>
          <div className="flex items-end">
            <button
              type="button"
              disabled={busy || !dataset}
              onClick={() => void handleRun()}
              className="inline-flex h-[30px] w-full items-center justify-center gap-1.5 rounded-md bg-piw-accent px-3 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {busy ? 'Computing…' : 'Run Gage R&R'}
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </div>
      )}

      {result && (
        <div className="space-y-4">
          {/* AIAG Verdict & KPI Row */}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <div
              className={`rounded-xl border p-3 ${
                result.verdict === 'Acceptable'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : result.verdict === 'Marginal'
                    ? 'border-amber-200 bg-amber-50 text-amber-900'
                    : 'border-red-200 bg-red-50 text-red-900'
              }`}
            >
              <div className="text-[10.5px] font-semibold uppercase opacity-75">AIAG MSA Verdict</div>
              <div className="text-lg font-bold">{result.verdict}</div>
              <div className="mt-0.5 text-[10.5px] opacity-80">{result.verdict_note}</div>
            </div>
            <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
              <div className="text-[10.5px] text-piw-inkMuted">Total Gage R&amp;R (%StudyVar)</div>
              <div className="font-mono text-xl font-bold text-piw-ink">
                {result.pct_study_var_grr.toFixed(1)}%
              </div>
              <div className="text-[10px] text-piw-inkMuted">
                {result.n_parts} parts × {result.n_operators} ops × {result.n_replicates} reps
              </div>
            </div>
            <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
              <div className="text-[10.5px] text-piw-inkMuted">Distinct Categories (ndc)</div>
              <div
                className={`font-mono text-xl font-bold ${
                  result.ndc >= 5 ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {result.ndc}
              </div>
              <div className="text-[10px] text-piw-inkMuted">AIAG target: ndc ≥ 5</div>
            </div>
            <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
              <div className="text-[10.5px] text-piw-inkMuted">% Tolerance (6σ / Tol)</div>
              <div className="font-mono text-xl font-bold text-piw-accent">
                {result.pct_tolerance_grr !== null ? `${result.pct_tolerance_grr.toFixed(1)}%` : '—'}
              </div>
              <div className="text-[10px] text-piw-inkMuted">
                Interaction: {result.interaction_pooled ? 'Pooled (p>0.25)' : 'Retained'}
              </div>
            </div>
          </div>

          {/* 4-Panel MSA Diagnostic Charts */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
              <PlotlyChart
                height={230}
                data={[
                  {
                    type: 'bar',
                    name: '% Contribution',
                    x: ['Gage R&R', 'Repeatability', 'Reproducibility', 'Part-to-Part'],
                    y: [
                      result.variance_components[0]?.pct_contribution ?? 0,
                      result.variance_components[1]?.pct_contribution ?? 0,
                      result.variance_components[2]?.pct_contribution ?? 0,
                      result.variance_components.find((v) => v.source === 'Part-to-Part')?.pct_contribution ?? 0,
                    ],
                    marker: { color: '#1D4ED8' },
                  },
                  {
                    type: 'bar',
                    name: '% Study Var',
                    x: ['Gage R&R', 'Repeatability', 'Reproducibility', 'Part-to-Part'],
                    y: [
                      result.variance_components[0]?.pct_study_var ?? 0,
                      result.variance_components[1]?.pct_study_var ?? 0,
                      result.variance_components[2]?.pct_study_var ?? 0,
                      result.variance_components.find((v) => v.source === 'Part-to-Part')?.pct_study_var ?? 0,
                    ],
                    marker: { color: '#0D9488' },
                  },
                ]}
                layout={{
                  title: { text: 'Components of Variation (%)', font: { size: 12 } },
                  barmode: 'group',
                  margin: { t: 32, r: 16, b: 36, l: 44 },
                }}
              />
            </div>

            <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
              <PlotlyChart
                height={230}
                data={result.charts.operators.map((op, idx) => ({
                  type: 'scatter',
                  mode: 'lines+markers',
                  name: op,
                  x: result.charts.parts,
                  y: result.charts.interaction_means[idx],
                }))}
                layout={{
                  title: { text: 'Part × Operator Interaction Plot', font: { size: 12 } },
                  xaxis: { title: { text: partCol } },
                  yaxis: { title: { text: measCol } },
                  margin: { t: 32, r: 16, b: 40, l: 48 },
                }}
              />
            </div>

            <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
              <PlotlyChart
                height={220}
                data={[
                  {
                    type: 'scatter',
                    mode: 'lines+markers',
                    name: 'Range (R)',
                    x: result.charts.r_chart.labels,
                    y: result.charts.r_chart.ranges,
                    line: { color: '#1D4ED8' },
                  },
                ]}
                layout={{
                  title: { text: `R-Chart by Operator (UCL = ${result.charts.r_chart.ucl_r.toFixed(4)})`, font: { size: 12 } },
                  shapes: [
                    {
                      type: 'line',
                      xref: 'paper',
                      x0: 0,
                      x1: 1,
                      y0: result.charts.r_chart.ucl_r,
                      y1: result.charts.r_chart.ucl_r,
                      line: { color: '#DC2626', dash: 'dash' },
                    },
                    {
                      type: 'line',
                      xref: 'paper',
                      x0: 0,
                      x1: 1,
                      y0: result.charts.r_chart.r_bar,
                      y1: result.charts.r_chart.r_bar,
                      line: { color: '#059669' },
                    },
                  ],
                  margin: { t: 32, r: 16, b: 44, l: 48 },
                }}
              />
            </div>

            <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
              <PlotlyChart
                height={220}
                data={[
                  {
                    type: 'scatter',
                    mode: 'lines+markers',
                    name: 'Cell Mean (Xbar)',
                    x: result.charts.xbar_chart.labels,
                    y: result.charts.xbar_chart.means,
                    line: { color: '#0F766E' },
                  },
                ]}
                layout={{
                  title: { text: 'Xbar Chart by Operator (Points Outside Limits = Good Part Differentiation)', font: { size: 11 } },
                  shapes: [
                    {
                      type: 'line',
                      xref: 'paper',
                      x0: 0,
                      x1: 1,
                      y0: result.charts.xbar_chart.ucl_x,
                      y1: result.charts.xbar_chart.ucl_x,
                      line: { color: '#DC2626', dash: 'dash' },
                    },
                    {
                      type: 'line',
                      xref: 'paper',
                      x0: 0,
                      x1: 1,
                      y0: result.charts.xbar_chart.lcl_x,
                      y1: result.charts.xbar_chart.lcl_x,
                      line: { color: '#DC2626', dash: 'dash' },
                    },
                  ],
                  margin: { t: 32, r: 16, b: 44, l: 48 },
                }}
              />
            </div>
          </div>

          {/* Variance Components Table */}
          <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-piw-ink">Gage R&amp;R Variance Components</div>
              <TableExportButtons
                filename="gage_rr_variance_components"
                caption="Gage R&R Variance Components (AIAG ANOVA)"
                headers={['Source', 'VarComp', '%Contribution', 'StdDev (SD)', 'StudyVar (6xSD)', '%StudyVar', '%Tolerance']}
                rows={result.variance_components.map((row) => [
                  row.source.trim(),
                  row.var_comp.toFixed(5),
                  `${row.pct_contribution.toFixed(2)}%`,
                  row.std_dev.toFixed(4),
                  row.study_var_6s.toFixed(4),
                  `${row.pct_study_var.toFixed(2)}%`,
                  row.pct_tolerance !== null ? `${row.pct_tolerance.toFixed(2)}%` : '',
                ])}
              />
            </div>
            <table className="w-full text-left text-[11px]">
              <thead className="border-b border-piw-border text-[10px] uppercase text-piw-inkMuted">
                <tr>
                  <th className="py-1.5">Source</th>
                  <th className="py-1.5 text-right">VarComp</th>
                  <th className="py-1.5 text-right">%Contribution</th>
                  <th className="py-1.5 text-right">StdDev (SD)</th>
                  <th className="py-1.5 text-right">StudyVar (6×SD)</th>
                  <th className="py-1.5 text-right">%StudyVar</th>
                  <th className="py-1.5 text-right">%Tolerance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                {result.variance_components.map((row) => (
                  <tr key={row.source}>
                    <td className="py-1.5 font-sans font-medium text-piw-ink whitespace-pre">{row.source}</td>
                    <td className="py-1.5 text-right">{row.var_comp.toFixed(5)}</td>
                    <td className="py-1.5 text-right">{row.pct_contribution.toFixed(2)}%</td>
                    <td className="py-1.5 text-right">{row.std_dev.toFixed(4)}</td>
                    <td className="py-1.5 text-right">{row.study_var_6s.toFixed(4)}</td>
                    <td className="py-1.5 text-right font-semibold">{row.pct_study_var.toFixed(2)}%</td>
                    <td className="py-1.5 text-right">
                      {row.pct_tolerance !== null ? `${row.pct_tolerance.toFixed(2)}%` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Two-Way ANOVA Table (AIAG 4th Ed.) */}
          {result.anova_table && result.anova_table.length > 0 && (
            <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-piw-ink">
                  Two-Way ANOVA Table (AIAG 4th Ed.)
                </div>
                <TableExportButtons
                  filename="gage_rr_anova_table"
                  caption="Gage R&R Two-Way ANOVA (AIAG 4th Ed.)"
                  headers={['Source', 'DF', 'SS', 'MS', 'F', 'p-value']}
                  rows={result.anova_table.map((row) => [
                    row.source,
                    row.df,
                    row.ss.toFixed(5),
                    row.ms !== null ? row.ms.toFixed(5) : '',
                    row.f_stat !== null ? row.f_stat.toFixed(3) : '',
                    row.p_value !== null ? row.p_value.toFixed(4) : '',
                  ])}
                />
              </div>
              <table className="w-full text-left text-[11px]">
                <thead className="border-b border-piw-border text-[10px] uppercase text-piw-inkMuted">
                  <tr>
                    <th className="py-1.5">Source</th>
                    <th className="py-1.5 text-right">DF</th>
                    <th className="py-1.5 text-right">SS</th>
                    <th className="py-1.5 text-right">MS</th>
                    <th className="py-1.5 text-right">F</th>
                    <th className="py-1.5 text-right">p-value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono">
                  {result.anova_table.map((row) => (
                    <tr key={row.source}>
                      <td className="py-1.5 font-sans font-medium text-piw-ink">{row.source}</td>
                      <td className="py-1.5 text-right">{row.df}</td>
                      <td className="py-1.5 text-right">{row.ss.toFixed(5)}</td>
                      <td className="py-1.5 text-right">{row.ms.toFixed(5)}</td>
                      <td className="py-1.5 text-right">
                        {row.f_stat !== null ? row.f_stat.toFixed(4) : '—'}
                      </td>
                      <td className="py-1.5 text-right font-semibold">
                        {row.p_value !== null
                          ? row.p_value < 0.0001
                            ? '< 0.0001'
                            : row.p_value.toFixed(5)
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      </>
      )}
    </div>
  );
};
