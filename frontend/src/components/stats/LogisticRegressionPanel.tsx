import React, { useMemo, useState } from 'react';
import { GitBranch, Play } from 'lucide-react';
import { api } from '../../api/client';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { LogisticRegressionResult } from '../../types';
import { PlotlyChart } from '../common/PlotlyChart';

export const LogisticRegressionPanel: React.FC = () => {
  const dataset = useWorkbenchStore((s) => s.dataset);
  const allCols = useMemo(() => dataset?.columns ?? [], [dataset]);
  const numericCols = useMemo(() => allCols.filter((c) => c.is_numeric).map((c) => c.name), [allCols]);

  const [targetCol, setTargetCol] = useState<string>(allCols[allCols.length - 1]?.name || '');
  const [predictors, setPredictors] = useState<string[]>(() => numericCols.slice(0, 3));
  const [positiveLabel, setPositiveLabel] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LogisticRegressionResult | null>(null);

  const effTarget = targetCol && allCols.some((c) => c.name === targetCol)
    ? targetCol
    : allCols[allCols.length - 1]?.name || '';

  const togglePred = (col: string) => {
    setPredictors((prev) => (prev.includes(col) ? prev.filter((c) => c !== col) : [...prev, col]));
  };

  const handleRun = async () => {
    if (!dataset || !effTarget) return;
    const validPreds = predictors.filter((p) => numericCols.includes(p) && p !== effTarget);
    if (validPreds.length < 1) {
      setError('Select at least 1 numeric predictor column.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.runLogisticRegression({
        dataset_id: dataset.dataset_id,
        target_column: effTarget,
        predictor_columns: validPreds,
        positive_label: positiveLabel.trim() || undefined,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Logistic regression failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
        <div className="mb-3 flex items-center gap-2">
          <GitBranch className="h-4 w-4 text-piw-accent" />
          <div>
            <h3 className="text-[13px] font-bold text-piw-ink">
              Binary Logistic Regression (IRLS MLE · Odds Ratios · ROC-AUC)
            </h3>
            <p className="text-[11px] text-piw-inkMuted">
              Models binary Pass/Fail or Alarm/Normal outcomes with Wald z-tests, 95% Odds Ratio CIs, McFadden pseudo-R², AIC, and ROC curve
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label>
            <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">
              Binary Target Column (Y)
            </span>
            <select
              value={effTarget}
              onChange={(e) => setTargetCol(e.target.value)}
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
            <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">
              Positive Event Label (Optional)
            </span>
            <input
              type="text"
              placeholder="Auto (e.g. 1, Fail, True)"
              value={positiveLabel}
              onChange={(e) => setPositiveLabel(e.target.value)}
              className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 font-mono text-xs"
            />
          </label>
          <div className="flex items-end">
            <button
              type="button"
              onClick={handleRun}
              disabled={busy || !dataset}
              className="flex w-full items-center justify-center gap-1.5 rounded-md bg-piw-accent px-4 py-1.5 text-xs font-semibold text-white hover:bg-piw-accentHover disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {busy ? 'Fitting IRLS…' : 'Fit Binary Logistic Model'}
            </button>
          </div>
        </div>

        <div className="mt-3">
          <div className="mb-1 text-[11px] font-semibold text-piw-inkSecondary">
            Numeric Predictors (X)
          </div>
          <div className="flex flex-wrap gap-1.5">
            {numericCols
              .filter((c) => c !== effTarget)
              .slice(0, 24)
              .map((col) => {
                const active = predictors.includes(col);
                return (
                  <button
                    key={col}
                    type="button"
                    onClick={() => togglePred(col)}
                    className={`rounded-md border px-2 py-1 font-mono text-[11px] transition-colors ${
                      active
                        ? 'border-piw-accent bg-piw-accentSoft font-semibold text-piw-accent'
                        : 'border-piw-borderStrong bg-white text-piw-inkSecondary hover:bg-piw-hover'
                    }`}
                  >
                    {col}
                  </button>
                );
              })}
          </div>
        </div>

        {error && (
          <div className="mt-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}
      </div>

      {result && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
              <div className="text-[10px] text-piw-inkMuted">ROC-AUC</div>
              <div className="mt-0.5 font-mono text-xl font-bold text-piw-accent">
                {result.roc_auc.toFixed(4)}
              </div>
              <div className="text-[10px] text-piw-inkMuted">
                Accuracy {(result.accuracy * 100).toFixed(1)}%
              </div>
            </div>
            <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
              <div className="text-[10px] text-piw-inkMuted">McFadden Pseudo-R²</div>
              <div className="mt-0.5 font-mono text-xl font-bold text-piw-ink">
                {result.mcfadden_r2.toFixed(4)}
              </div>
              <div className="text-[10px] text-piw-inkMuted">AIC = {result.aic.toFixed(2)}</div>
            </div>
            <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
              <div className="text-[10px] text-piw-inkMuted">Event Class</div>
              <div className="mt-0.5 font-mono text-lg font-bold text-piw-ink">
                {result.positive_label}
              </div>
              <div className="text-[10px] text-piw-inkMuted">
                {result.n_positive} pos / {result.n_negative} neg
              </div>
            </div>
            <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
              <div className="text-[10px] text-piw-inkMuted">Confusion Matrix</div>
              <div className="mt-0.5 font-mono text-xs text-piw-ink">
                TP={result.confusion_matrix.tp} · FP={result.confusion_matrix.fp}
                <br />
                FN={result.confusion_matrix.fn} · TN={result.confusion_matrix.tn}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5 overflow-x-auto">
              <h4 className="mb-2 text-xs font-bold text-piw-ink">
                Coefficients &amp; Odds Ratios (95% CI)
              </h4>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-piw-border text-[10px] uppercase text-piw-inkMuted">
                    <th className="py-1.5">Term</th>
                    <th className="py-1.5 text-right">Coef</th>
                    <th className="py-1.5 text-right">Wald z</th>
                    <th className="py-1.5 text-right">p-value</th>
                    <th className="py-1.5 text-right">Odds Ratio (95% CI)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-piw-border font-mono">
                  {result.coefficients.map((c) => (
                    <tr key={c.term}>
                      <td className="py-1.5 font-semibold">{c.term}</td>
                      <td className="py-1.5 text-right">{c.estimate.toFixed(4)}</td>
                      <td className="py-1.5 text-right">{c.wald_z.toFixed(2)}</td>
                      <td className={`py-1.5 text-right ${c.significant ? 'font-bold text-piw-accent' : ''}`}>
                        {c.p_value < 0.0001 ? '< 0.0001' : c.p_value.toFixed(4)}
                      </td>
                      <td className="py-1.5 text-right">
                        {c.odds_ratio !== null
                          ? `${c.odds_ratio.toFixed(3)} [${c.or_ci_low?.toFixed(2)}, ${c.or_ci_high?.toFixed(2)}]`
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
              <PlotlyChart
                height={300}
                data={[
                  {
                    type: 'scatter',
                    mode: 'lines',
                    name: `ROC (AUC = ${result.roc_auc.toFixed(3)})`,
                    x: result.roc_fpr,
                    y: result.roc_tpr,
                    fill: 'tozeroy',
                    fillcolor: 'rgba(37, 99, 235, 0.12)',
                    line: { color: '#2563EB', width: 2.2 },
                  },
                  {
                    type: 'scatter',
                    mode: 'lines',
                    name: 'Random Classifier',
                    x: [0, 1],
                    y: [0, 1],
                    line: { color: '#94A3B8', dash: 'dash', width: 1.5 },
                  },
                ]}
                layout={{
                  title: { text: 'ROC Curve', font: { size: 12 } },
                  xaxis: { title: { text: 'False Positive Rate' }, range: [0, 1] },
                  yaxis: { title: { text: 'True Positive Rate' }, range: [0, 1.02] },
                }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
