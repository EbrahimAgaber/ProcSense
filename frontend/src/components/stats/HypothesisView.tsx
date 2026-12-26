import React, { useEffect, useMemo, useState } from 'react';
import { Calculator, CheckCircle2, Play, Scale, XCircle } from 'lucide-react';
import { api } from '../../api/client';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { HypothesisTestType, PowerAnalysisResult } from '../../types';
import { PlotlyChart } from '../common/PlotlyChart';
import { TableExportButtons } from '../common/TableExportButtons';

const TEST_OPTIONS: Array<{ id: HypothesisTestType; label: string; group: string }> = [
  { id: 'one_way_anova', label: 'One-Way ANOVA + Tukey HSD', group: 'ANOVA' },
  { id: 'welch_anova', label: 'Welch One-Way ANOVA + Games-Howell (Unequal Var)', group: 'ANOVA' },
  { id: 'two_way_anova', label: 'Two-Way ANOVA (Interaction)', group: 'ANOVA' },
  { id: 'one_sample_t', label: 'One-Sample t-Test', group: 'Parametric' },
  { id: 'two_sample_t', label: 'Two-Sample t-Test (Welch / Student)', group: 'Parametric' },
  { id: 'paired_t', label: 'Paired t-Test', group: 'Parametric' },
  { id: 'mann_whitney', label: 'Mann-Whitney U (2 Groups)', group: 'Non-Parametric' },
  { id: 'kruskal_wallis', label: 'Kruskal-Wallis + Dunn Post-Hoc', group: 'Non-Parametric' },
  { id: 'wilcoxon_signed_rank', label: 'Wilcoxon Signed-Rank', group: 'Non-Parametric' },
  { id: 'chi_square', label: 'Chi-Square Independence', group: 'Categorical' },
];

const fmtP = (p: number | null | undefined) => {
  if (p === null || p === undefined || !Number.isFinite(p)) return '—';
  return p < 0.0001 ? '< 0.0001' : p.toFixed(4);
};

export const HypothesisView: React.FC = () => {
  const dataset = useWorkbenchStore((s) => s.dataset);
  const result = useWorkbenchStore((s) => s.hypothesisResult);
  const setResult = useWorkbenchStore((s) => s.setHypothesisResult);
  const allCols = useMemo(() => dataset?.columns ?? [], [dataset]);
  const numericCols = useMemo(() => allCols.filter((c) => c.is_numeric).map((c) => c.name), [allCols]);
  const catCols = useMemo(
    () => allCols.filter((c) => !c.is_numeric).map((c) => c.name),
    [allCols]
  );

  const [mode, setMode] = useState<'hypothesis' | 'power'>('hypothesis');
  const [testType, setTestType] = useState<HypothesisTestType>('one_way_anova');
  const [valCol, setValCol] = useState<string>(numericCols[1] || numericCols[0] || '');
  const [groupCol, setGroupCol] = useState<string>(catCols[0] || allCols[allCols.length - 1]?.name || '');
  const [secondCol, setSecondCol] = useState<string>(numericCols[2] || numericCols[0] || '');
  const [mu0, setMu0] = useState<string>('350');
  const [alpha, setAlpha] = useState<string>('0.05');
  const [equalVar, setEqualVar] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const cols = dataset?.columns ?? [];
    const nums = cols.filter((c) => c.is_numeric).map((c) => c.name);
    const cats = cols.filter((c) => !c.is_numeric).map((c) => c.name);
    setValCol(nums[1] || nums[0] || '');
    setGroupCol(cats[0] || cols[cols.length - 1]?.name || '');
    setSecondCol(nums[2] || nums[0] || '');
    setError(null);
  }, [dataset]);

  // Power & Sample Size state
  const [powerTest, setPowerTest] = useState<PowerAnalysisResult['test_type']>('two_sample_t');
  const [solveFor, setSolveFor] = useState<'sample_size' | 'power'>('sample_size');
  const [effectSize, setEffectSize] = useState('0.5');
  const [targetPower, setTargetPower] = useState('0.80');
  const [sampleSizeN, setSampleSizeN] = useState('30');
  const [nGroups, setNGroups] = useState('3');
  const [powerResult, setPowerResult] = useState<PowerAnalysisResult | null>(null);

  const needsGroup =
    testType === 'two_sample_t' ||
    testType === 'one_way_anova' ||
    testType === 'welch_anova' ||
    testType === 'two_way_anova' ||
    testType === 'mann_whitney' ||
    testType === 'kruskal_wallis';
  const needsSecond =
    testType === 'paired_t' ||
    testType === 'two_way_anova' ||
    testType === 'chi_square' ||
    testType === 'wilcoxon_signed_rank';
  const needsMu0 = testType === 'one_sample_t' || testType === 'wilcoxon_signed_rank';

  const handleRunTest = async () => {
    if (!dataset) return;
    setBusy(true);
    setError(null);
    try {
      const effectiveVal = valCol || numericCols[0] || allCols[0]?.name || '';
      const effectiveGroup = groupCol || catCols[0] || allCols[allCols.length - 1]?.name || '';
      const res = await api.runHypothesisTest({
        dataset_id: dataset.dataset_id,
        test_type: testType,
        value_column: effectiveVal,
        group_column: needsGroup ? effectiveGroup : undefined,
        second_column: needsSecond ? secondCol || undefined : undefined,
        mu0: needsMu0 ? Number(mu0) || 0 : undefined,
        alpha: Number(alpha) || 0.05,
        equal_variances: equalVar,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hypothesis test failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunPower = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.runPowerAnalysis({
        test_type: powerTest,
        solve_for: solveFor,
        alpha: Number(alpha) || 0.05,
        power: Number(targetPower) || 0.8,
        sample_size: Number(sampleSizeN) || 20,
        effect_size: Number(effectSize) || 0.5,
        groups: Number(nGroups) || 3,
      });
      setPowerResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Power calculation failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Sub-mode switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-piw-border bg-piw-surface p-3">
        <div className="flex items-center gap-2">
          <Scale className="h-4 w-4 text-piw-accent" />
          <div>
            <h3 className="text-[13px] font-bold text-piw-ink">
              Classical Hypothesis Testing, ANOVA &amp; Power Analysis
            </h3>
            <p className="text-[11px] text-piw-inkMuted">
              JMP / Minitab core inference: Welch &amp; Student t, One-/Two-Way ANOVA, Tukey HSD Connecting Letters, Non-Parametric &amp; Sample Size
            </p>
          </div>
        </div>
        <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setMode('hypothesis')}
            className={`rounded-md px-3 py-1 font-semibold ${
              mode === 'hypothesis' ? 'bg-white text-piw-accent shadow-xs' : 'text-slate-600'
            }`}
          >
            Hypothesis &amp; ANOVA
          </button>
          <button
            type="button"
            onClick={() => setMode('power')}
            className={`inline-flex items-center gap-1 rounded-md px-3 py-1 font-semibold ${
              mode === 'power' ? 'bg-white text-piw-accent shadow-xs' : 'text-slate-600'
            }`}
          >
            <Calculator className="h-3.5 w-3.5" />
            Power &amp; Sample Size
          </button>
        </div>
      </div>

      {mode === 'hypothesis' ? (
        <>
          {/* Controls */}
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-piw-border bg-piw-surface p-3.5 sm:grid-cols-2 lg:grid-cols-5">
            <label className="lg:col-span-2">
              <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">Statistical Test</span>
              <select
                value={testType}
                onChange={(e) => setTestType(e.target.value as HypothesisTestType)}
                className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 text-xs text-piw-ink"
              >
                {TEST_OPTIONS.map((t) => (
                  <option key={t.id} value={t.id}>
                    [{t.group}] {t.label}
                  </option>
                ))}
              </select>
            </label>

            <label>
              <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">
                {testType === 'chi_square' ? 'Row Category Column' : 'Response / Value Column'}
              </span>
              <select
                value={valCol || numericCols[0] || ''}
                onChange={(e) => setValCol(e.target.value)}
                className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 font-mono text-xs"
              >
                {(testType === 'chi_square' ? allCols.map((c) => c.name) : numericCols).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>

            {needsGroup && (
              <label>
                <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">
                  {testType === 'two_way_anova' ? 'Factor A Column' : 'Group / Factor Column'}
                </span>
                <select
                  value={groupCol}
                  onChange={(e) => setGroupCol(e.target.value)}
                  className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 font-mono text-xs"
                >
                  {allCols.map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {needsSecond && (
              <label>
                <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">
                  {testType === 'two_way_anova'
                    ? 'Factor B Column'
                    : testType === 'chi_square'
                      ? 'Column Category'
                      : 'Paired Column (optional for Wilcoxon)'}
                </span>
                <select
                  value={secondCol}
                  onChange={(e) => setSecondCol(e.target.value)}
                  className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 font-mono text-xs"
                >
                  {testType === 'wilcoxon_signed_rank' && <option value="">None (use μ₀)</option>}
                  {allCols.map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {needsMu0 && (
              <label>
                <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">
                  Null Value (μ₀)
                </span>
                <input
                  type="number"
                  step="any"
                  value={mu0}
                  onChange={(e) => setMu0(e.target.value)}
                  className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 font-mono text-xs"
                />
              </label>
            )}

            <div className="flex items-end gap-2">
              <label className="w-20">
                <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">α</span>
                <input
                  type="number"
                  step="0.01"
                  min="0.001"
                  max="0.25"
                  value={alpha}
                  onChange={(e) => setAlpha(e.target.value)}
                  className="w-full rounded-md border border-piw-borderStrong bg-white px-2 py-1.5 font-mono text-xs"
                />
              </label>
              {testType === 'two_sample_t' && (
                <label className="flex items-center gap-1.5 pb-1.5 text-[11px] text-piw-inkSecondary whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={equalVar}
                    onChange={(e) => setEqualVar(e.target.checked)}
                  />
                  Pool Var
                </label>
              )}
              <button
                type="button"
                disabled={busy || !dataset}
                onClick={() => void handleRunTest()}
                className="inline-flex h-[30px] flex-1 items-center justify-center gap-1.5 rounded-md bg-piw-accent px-3 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {busy ? 'Running…' : 'Run Test'}
              </button>
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          {result && (
            <div className="space-y-4">
              {/* Verdict Banner */}
              <div
                className={`flex items-start justify-between gap-3 rounded-xl border p-3.5 ${
                  result.reject_null
                    ? 'border-amber-200 bg-amber-50/70 text-amber-950'
                    : 'border-emerald-200 bg-emerald-50/70 text-emerald-950'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {result.reject_null ? (
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                  ) : (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                  )}
                  <div>
                    <div className="text-[13px] font-bold">{result.test_title}</div>
                    <div className="mt-0.5 text-xs">{result.summary_text}</div>
                  </div>
                </div>
                <div className="flex shrink-0 gap-3 text-right font-mono text-xs">
                  <div>
                    <div className="text-[10px] opacity-70">{result.statistic_name} (df={result.df})</div>
                    <div className="font-bold">{result.statistic}</div>
                  </div>
                  <div>
                    <div className="text-[10px] opacity-70">p-value</div>
                    <div className="font-bold">{fmtP(result.p_value)}</div>
                  </div>
                  {result.effect_size !== undefined && (
                    <div>
                      <div className="text-[10px] opacity-70">{result.effect_size_name}</div>
                      <div className="font-bold">{result.effect_size}</div>
                    </div>
                  )}
                </div>
              </div>

              {/* Group Means + Connecting Letters Table + Plot */}
              {result.groups && result.groups.length > 0 && (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-xs font-bold text-piw-ink">
                        Group Statistics &amp; Connecting Letters Report
                      </span>
                      {result.levene_p !== null && result.levene_p !== undefined && (
                        <span className="font-mono text-[10.5px] text-piw-inkMuted">
                          Levene Variance p = {fmtP(result.levene_p)}
                        </span>
                      )}
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-[11px]">
                        <thead className="border-b border-piw-border text-[10px] uppercase text-piw-inkMuted">
                          <tr>
                            <th className="py-1.5 pr-2">Group</th>
                            {result.groups.some((g) => g.letters) && <th className="py-1.5 pr-2">Letters</th>}
                            <th className="py-1.5 pr-2 text-right">N</th>
                            <th className="py-1.5 pr-2 text-right">Mean</th>
                            <th className="py-1.5 pr-2 text-right">Std Dev</th>
                            <th className="py-1.5 text-right">{Math.round((1 - result.alpha) * 100)}% CI</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 font-mono">
                          {result.groups.map((g) => (
                            <tr key={g.group}>
                              <td className="py-1.5 pr-2 font-sans font-semibold text-piw-ink">{g.group}</td>
                              {result.groups!.some((x) => x.letters) && (
                                <td className="py-1.5 pr-2 font-bold text-piw-accent">{g.letters}</td>
                              )}
                              <td className="py-1.5 pr-2 text-right">{g.n}</td>
                              <td className="py-1.5 pr-2 text-right font-semibold">{g.mean.toFixed(4)}</td>
                              <td className="py-1.5 pr-2 text-right">{g.std.toFixed(4)}</td>
                              <td className="py-1.5 text-right text-piw-inkMuted">
                                [{g.ci_low.toFixed(3)}, {g.ci_high.toFixed(3)}]
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
                    <PlotlyChart
                      height={240}
                      data={[
                        {
                          type: 'scatter',
                          mode: 'markers',
                          name: `Group Mean ± ${Math.round((1 - result.alpha) * 100)}% CI`,
                          x: result.groups.map((g) => g.group),
                          y: result.groups.map((g) => g.mean),
                          error_y: {
                            type: 'data',
                            array: result.groups.map((g) => g.ci_high - g.mean),
                            visible: true,
                            color: '#1D4ED8',
                          },
                          marker: { color: '#1D4ED8', size: 9 },
                        },
                      ]}
                      layout={{
                        title: {
                          text: `Group Means & ${Math.round((1 - result.alpha) * 100)}% Confidence Intervals`,
                          font: { size: 12 },
                        },
                        margin: { t: 32, r: 16, b: 42, l: 50 },
                        yaxis: { title: { text: valCol } },
                      }}
                    />
                  </div>
                </div>
              )}

              {/* Two-Way ANOVA Interaction Plot */}
              {result.interaction_grid && (
                <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5">
                  <PlotlyChart
                    height={260}
                    data={result.interaction_grid.factor_b_levels.map((bLvl, bIdx) => ({
                      type: 'scatter',
                      mode: 'lines+markers',
                      name: `${secondCol || 'Factor B'}: ${bLvl}`,
                      x: result.interaction_grid!.factor_a_levels,
                      y: result.interaction_grid!.means.map((row) => row[bIdx]),
                    }))}
                    layout={{
                      title: { text: 'Two-Way Interaction Means Plot', font: { size: 12 } },
                      xaxis: { title: { text: groupCol } },
                      yaxis: { title: { text: valCol } },
                      margin: { t: 32, r: 16, b: 42, l: 52 },
                    }}
                  />
                </div>
              )}

              {/* Chi-Square Observed vs Expected Contingency Table */}
              {result.contingency && (
                <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5">
                  <div className="mb-2 text-xs font-bold text-piw-ink">
                    Contingency Table — Observed (Expected)
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[11px]">
                      <thead className="border-b border-piw-border text-[10px] uppercase text-piw-inkMuted">
                        <tr>
                          <th className="py-1.5 pr-2">{valCol} \ {secondCol}</th>
                          {result.contingency.col_labels.map((cl) => (
                            <th key={cl} className="py-1.5 px-2 text-right">{cl}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono">
                        {result.contingency.row_labels.map((rl, rIdx) => (
                          <tr key={rl}>
                            <td className="py-1.5 pr-2 font-sans font-semibold text-piw-ink">{rl}</td>
                            {result.contingency!.col_labels.map((cl, cIdx) => (
                              <td key={cl} className="py-1.5 px-2 text-right">
                                <span className="font-semibold text-piw-ink">
                                  {result.contingency!.observed[rIdx]?.[cIdx] ?? 0}
                                </span>{' '}
                                <span className="text-[10px] text-piw-inkMuted">
                                  ({(result.contingency!.expected[rIdx]?.[cIdx] ?? 0).toFixed(1)})
                                </span>
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* ANOVA Table */}
              {result.anova_table && (
                <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div className="text-xs font-bold text-piw-ink">Analysis of Variance (ANOVA)</div>
                    <TableExportButtons
                      filename="hypothesis_anova_table"
                      caption="Analysis of Variance (ANOVA)"
                      headers={['Source', 'DF', 'SS', 'MS', 'F', 'p-value']}
                      rows={result.anova_table.map((row) => [
                        row.source,
                        row.df,
                        row.ss.toFixed(4),
                        row.ms !== null ? row.ms.toFixed(4) : '',
                        row.f_stat !== null ? row.f_stat.toFixed(3) : '',
                        fmtP(row.p_value),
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
                          <td className="py-1.5 text-right">{row.ss.toFixed(4)}</td>
                          <td className="py-1.5 text-right">{row.ms !== null ? row.ms.toFixed(4) : '—'}</td>
                          <td className="py-1.5 text-right">{row.f_stat !== null ? row.f_stat.toFixed(3) : '—'}</td>
                          <td className="py-1.5 text-right font-semibold">{fmtP(row.p_value)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Pairwise Tukey HSD / Dunn Post-Hoc */}
              {result.pairwise && result.pairwise.length > 0 && (
                <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div className="text-xs font-bold text-piw-ink">
                      Pairwise Post-Hoc Comparisons ({result.test_type === 'kruskal_wallis' ? "Dunn's Bonferroni" : 'Tukey-Kramer HSD & Bonferroni'})
                    </div>
                    <TableExportButtons
                      filename="hypothesis_posthoc_comparisons"
                      caption="Pairwise Post-Hoc Comparisons"
                      headers={['Comparison', 'Diff', 'Stat (q / Z)', 'p (Tukey/Raw)', 'p (Bonferroni)', 'Significant']}
                      rows={result.pairwise.map((p) => [
                        `${p.group_a} vs. ${p.group_b}`,
                        p.diff.toFixed(4),
                        p.statistic.toFixed(3),
                        fmtP(p.p_value),
                        fmtP(p.p_bonferroni),
                        p.significant ? 'Yes' : 'No',
                      ])}
                    />
                  </div>
                  <div className="max-h-56 overflow-auto">
                    <table className="w-full text-left text-[11px]">
                      <thead className="border-b border-piw-border text-[10px] uppercase text-piw-inkMuted">
                        <tr>
                          <th className="py-1.5">Comparison</th>
                          <th className="py-1.5 text-right">Diff</th>
                          <th className="py-1.5 text-right">Stat (q / Z)</th>
                          <th className="py-1.5 text-right">p (Tukey/Raw)</th>
                          <th className="py-1.5 text-right">p (Bonferroni)</th>
                          <th className="py-1.5 text-right">Significant</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono">
                        {result.pairwise.map((p) => (
                          <tr key={`${p.group_a}-${p.group_b}`}>
                            <td className="py-1.5 font-sans font-medium text-piw-ink">
                              {p.group_a} vs. {p.group_b}
                            </td>
                            <td className="py-1.5 text-right">{p.diff.toFixed(4)}</td>
                            <td className="py-1.5 text-right">{p.statistic.toFixed(3)}</td>
                            <td className="py-1.5 text-right">{fmtP(p.p_value)}</td>
                            <td className="py-1.5 text-right">{fmtP(p.p_bonferroni)}</td>
                            <td className="py-1.5 text-right">
                              <span
                                className={`rounded px-1.5 py-0.5 font-sans text-[10px] font-semibold ${
                                  p.significant
                                    ? 'bg-amber-100 text-amber-900'
                                    : 'bg-slate-100 text-slate-500'
                                }`}
                              >
                                {p.significant ? 'Yes' : 'No'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      ) : (
        /* Power & Sample Size Calculator */
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 rounded-xl border border-piw-border bg-piw-surface p-3.5 md:grid-cols-6">
            <label className="col-span-2">
              <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">Test Design</span>
              <select
                value={powerTest}
                onChange={(e) => setPowerTest(e.target.value as PowerAnalysisResult['test_type'])}
                className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="two_sample_t">Two-Sample t-Test (Cohen&apos;s d)</option>
                <option value="one_sample_t">One-Sample t-Test (Cohen&apos;s d)</option>
                <option value="paired_t">Paired t-Test (Cohen&apos;s dz)</option>
                <option value="one_way_anova">One-Way ANOVA (Cohen&apos;s f)</option>
                <option value="two_proportion">Two Proportions (|p₁ − p₂|)</option>
              </select>
            </label>
            <label>
              <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">Solve For</span>
              <select
                value={solveFor}
                onChange={(e) => setSolveFor(e.target.value as 'sample_size' | 'power')}
                className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="sample_size">Sample Size (N)</option>
                <option value="power">Power (1 − β)</option>
              </select>
            </label>
            <label>
              <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">Effect Size</span>
              <input
                type="number"
                step="0.05"
                value={effectSize}
                onChange={(e) => setEffectSize(e.target.value)}
                className="w-full rounded-md border border-piw-borderStrong bg-white px-2 py-1.5 font-mono text-xs"
              />
            </label>
            {solveFor === 'sample_size' ? (
              <label>
                <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">Target Power</span>
                <input
                  type="number"
                  step="0.05"
                  min="0.1"
                  max="0.99"
                  value={targetPower}
                  onChange={(e) => setTargetPower(e.target.value)}
                  className="w-full rounded-md border border-piw-borderStrong bg-white px-2 py-1.5 font-mono text-xs"
                />
              </label>
            ) : (
              <label>
                <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">N per Group</span>
                <input
                  type="number"
                  min="2"
                  value={sampleSizeN}
                  onChange={(e) => setSampleSizeN(e.target.value)}
                  className="w-full rounded-md border border-piw-borderStrong bg-white px-2 py-1.5 font-mono text-xs"
                />
              </label>
            )}
            <div className="flex items-end gap-2">
              {powerTest === 'one_way_anova' && (
                <label className="w-16">
                  <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">Groups</span>
                  <input
                    type="number"
                    min="2"
                    max="20"
                    value={nGroups}
                    onChange={(e) => setNGroups(e.target.value)}
                    className="w-full rounded-md border border-piw-borderStrong bg-white px-2 py-1.5 font-mono text-xs"
                  />
                </label>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRunPower()}
                className="inline-flex h-[30px] flex-1 items-center justify-center gap-1.5 rounded-md bg-piw-accent px-3 text-xs font-semibold text-white hover:bg-blue-700"
              >
                <Calculator className="h-3.5 w-3.5" />
                Calculate
              </button>
            </div>
          </div>

          {powerResult && (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
                  <div className="text-[10.5px] text-piw-inkMuted">Sample Size / Group</div>
                  <div className="font-mono text-xl font-bold text-piw-accent">
                    {powerResult.sample_size_per_group}
                  </div>
                </div>
                <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
                  <div className="text-[10.5px] text-piw-inkMuted">Total Experimental Runs</div>
                  <div className="font-mono text-xl font-bold text-piw-ink">
                    {powerResult.total_sample_size}
                  </div>
                </div>
                <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
                  <div className="text-[10.5px] text-piw-inkMuted">Achieved Power (1 − β)</div>
                  <div className="font-mono text-xl font-bold text-emerald-700">
                    {(powerResult.achieved_power * 100).toFixed(1)}%
                  </div>
                </div>
              </div>
              <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
                <PlotlyChart
                  height={260}
                  data={[
                    {
                      type: 'scatter',
                      mode: 'lines+markers',
                      name: 'Power Curve',
                      x: powerResult.curve_n,
                      y: powerResult.curve_power.map((p) => p * 100),
                      line: { color: '#1D4ED8', width: 2.5 },
                      marker: { size: 5 },
                    },
                  ]}
                  layout={{
                    title: { text: powerResult.summary, font: { size: 12 } },
                    xaxis: { title: { text: 'Sample Size per Group (N)' } },
                    yaxis: { title: { text: 'Statistical Power (%)' }, range: [0, 105] },
                    shapes: [
                      {
                        type: 'line',
                        x0: powerResult.curve_n[0],
                        x1: powerResult.curve_n[powerResult.curve_n.length - 1],
                        y0: 80,
                        y1: 80,
                        line: { color: '#059669', width: 1.5, dash: 'dash' },
                      },
                    ],
                    margin: { t: 36, r: 20, b: 44, l: 52 },
                  }}
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
