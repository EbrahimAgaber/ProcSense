import React, { useMemo, useState } from 'react';
import { Activity, CheckSquare, Play } from 'lucide-react';
import { api } from '../../api/client';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { AttributeAgreementResult } from '../../types';
import { PlotlyChart } from '../common/PlotlyChart';

export const AttributeAgreementPanel: React.FC = () => {
  const dataset = useWorkbenchStore((s) => s.dataset);
  const allCols = useMemo(() => dataset?.columns.map((c) => c.name) ?? [], [dataset]);

  const [selectedRaters, setSelectedRaters] = useState<string[]>(() => allCols.slice(0, 3));
  const [refCol, setRefCol] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AttributeAgreementResult | null>(null);

  const toggleRater = (col: string) => {
    setSelectedRaters((prev) =>
      prev.includes(col) ? prev.filter((c) => c !== col) : [...prev, col]
    );
  };

  const handleRun = async () => {
    if (!dataset) return;
    if (selectedRaters.length < 2) {
      setError('Select at least 2 rater / inspector columns.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api.runAttributeAgreement({
        dataset_id: dataset.dataset_id,
        rater_columns: selectedRaters,
        reference_column: refCol || undefined,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Attribute Agreement failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5">
        <div className="mb-3 flex items-center gap-2">
          <CheckSquare className="h-4 w-4 text-piw-accent" />
          <div>
            <h3 className="text-[13px] font-bold text-piw-ink">
              Attribute Agreement MSA (Fleiss&apos; κ &amp; Pairwise Cohen&apos;s κ)
            </h3>
            <p className="text-[11px] text-piw-inkMuted">
              Evaluates inter-rater agreement for Pass/Fail or multi-category visual/lab inspections with optional Gold Standard accuracy
            </p>
          </div>
        </div>

        <div className="mb-3">
          <div className="mb-1 text-[11px] font-semibold text-piw-inkSecondary">
            Select Rater / Appraiser Columns (≥ 2)
          </div>
          <div className="flex flex-wrap gap-1.5">
            {allCols.slice(0, 24).map((col) => {
              const active = selectedRaters.includes(col);
              return (
                <button
                  key={col}
                  type="button"
                  onClick={() => toggleRater(col)}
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

        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-[200px]">
            <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">
              Known Standard / Reference Column (Optional)
            </span>
            <select
              value={refCol}
              onChange={(e) => setRefCol(e.target.value)}
              className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 font-mono text-xs"
            >
              <option value="">None (Inter-rater only)</option>
              {allCols.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={handleRun}
            disabled={busy || !dataset}
            className="flex items-center gap-1.5 rounded-md bg-piw-accent px-4 py-1.5 text-xs font-semibold text-white hover:bg-piw-accentHover disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            {busy ? 'Computing…' : 'Run Attribute Agreement'}
          </button>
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
            <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5">
              <div className="text-[11px] text-piw-inkMuted">Fleiss&apos; Kappa (κ)</div>
              <div className="mt-1 font-mono text-2xl font-bold text-piw-accent">
                {result.fleiss_kappa.toFixed(4)}
              </div>
              <div className="text-[10px] text-piw-inkMuted">
                SE = {result.fleiss_se.toFixed(4)} · p = {result.fleiss_p < 0.0001 ? '< 0.0001' : result.fleiss_p.toFixed(4)}
              </div>
            </div>
            <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5">
              <div className="text-[11px] text-piw-inkMuted">Unanimous Agreement</div>
              <div className="mt-1 font-mono text-2xl font-bold text-piw-ink">
                {result.overall_agreement_pct.toFixed(1)}%
              </div>
              <div className="text-[10px] text-piw-inkMuted">
                {result.n_items} items · {result.n_raters} raters
              </div>
            </div>
            <div className="col-span-2 rounded-xl border border-piw-border bg-piw-surface p-3.5">
              <div className="text-[11px] text-piw-inkMuted">Landis–Koch Benchmark</div>
              <div className="mt-1 text-base font-bold text-piw-ink">{result.verdict}</div>
              <div className="text-[10px] text-piw-inkMuted">
                Categories: {result.categories.join(', ')}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5">
            <h4 className="mb-2 text-xs font-bold text-piw-ink">Pairwise Cohen&apos;s Kappa</h4>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-piw-border text-[10px] uppercase text-piw-inkMuted">
                  <th className="py-1.5">Rater A</th>
                  <th className="py-1.5">Rater B</th>
                  <th className="py-1.5 text-right">Cohen&apos;s κ</th>
                  <th className="py-1.5 text-right">Raw Agreement %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-piw-border font-mono">
                {result.pairwise_cohen_kappa.map((row) => (
                  <tr key={`${row.rater_a}-${row.rater_b}`}>
                    <td className="py-1.5">{row.rater_a}</td>
                    <td className="py-1.5">{row.rater_b}</td>
                    <td className="py-1.5 text-right font-semibold">{row.kappa.toFixed(4)}</td>
                    <td className="py-1.5 text-right">{row.agreement_pct.toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

export const ReliabilitySurvivalPanel: React.FC = () => {
  const dataset = useWorkbenchStore((s) => s.dataset);
  const result = useWorkbenchStore((s) => s.reliabilityResult);
  const setResult = useWorkbenchStore((s) => s.setReliabilityResult);
  const allCols = useMemo(() => dataset?.columns ?? [], [dataset]);
  const numericCols = useMemo(() => allCols.filter((c) => c.is_numeric).map((c) => c.name), [allCols]);

  const [timeCol, setTimeCol] = useState<string>(numericCols[0] || '');
  const [eventCol, setEventCol] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const effTime = timeCol && numericCols.includes(timeCol) ? timeCol : numericCols[0] || '';

  const handleRun = async () => {
    if (!dataset || !effTime) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.runReliability({
        dataset_id: dataset.dataset_id,
        time_column: effTime,
        event_column: eventCol || undefined,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reliability analysis failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5">
        <div className="mb-3 flex items-center gap-2">
          <Activity className="h-4 w-4 text-piw-accent" />
          <div>
            <h3 className="text-[13px] font-bold text-piw-ink">
              Equipment Reliability &amp; Survival Analysis (Kaplan–Meier + Censored 2P Weibull MLE)
            </h3>
            <p className="text-[11px] text-piw-inkMuted">
              Computes Kaplan–Meier survival curves with Greenwood 95% CIs, right-censored Weibull β/η, MTBF, B10/B50/B90 life, and hazard rate h(t)
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label>
            <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">
              Time-to-Failure Column (&gt; 0)
            </span>
            <select
              value={effTime}
              onChange={(e) => setTimeCol(e.target.value)}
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
              Event / Censor Column (1=Fail, 0=Censored)
            </span>
            <select
              value={eventCol}
              onChange={(e) => setEventCol(e.target.value)}
              className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 font-mono text-xs"
            >
              <option value="">None (All rows are failures)</option>
              {allCols.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-end">
            <button
              type="button"
              onClick={handleRun}
              disabled={busy || !dataset || !effTime}
              className="flex w-full items-center justify-center gap-1.5 rounded-md bg-piw-accent px-4 py-1.5 text-xs font-semibold text-white hover:bg-piw-accentHover disabled:opacity-50"
            >
              <Play className="h-3.5 w-3.5" />
              {busy ? 'Fitting Weibull…' : 'Run Reliability Analysis'}
            </button>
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
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
              <div className="text-[10px] text-piw-inkMuted">Weibull Shape (β)</div>
              <div className="mt-0.5 font-mono text-xl font-bold text-piw-accent">
                {result.weibull.shape_beta.toFixed(3)}
              </div>
              <div className="text-[10px] text-piw-inkMuted">{result.weibull.failure_regime}</div>
            </div>
            <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
              <div className="text-[10px] text-piw-inkMuted">Char. Life (η)</div>
              <div className="mt-0.5 font-mono text-xl font-bold text-piw-ink">
                {result.weibull.scale_eta.toFixed(2)}
              </div>
              <div className="text-[10px] text-piw-inkMuted">63.2% failed</div>
            </div>
            <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
              <div className="text-[10px] text-piw-inkMuted">MTBF</div>
              <div className="mt-0.5 font-mono text-xl font-bold text-piw-ink">
                {result.weibull.mtbf.toFixed(2)}
              </div>
              <div className="text-[10px] text-piw-inkMuted">
                {result.n_events} fail / {result.n_censored} cens
              </div>
            </div>
            <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
              <div className="text-[10px] text-piw-inkMuted">B10 Life</div>
              <div className="mt-0.5 font-mono text-xl font-bold text-emerald-700">
                {result.weibull.b10_life.toFixed(2)}
              </div>
              <div className="text-[10px] text-piw-inkMuted">90% reliability</div>
            </div>
            <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
              <div className="text-[10px] text-piw-inkMuted">B50 / Median</div>
              <div className="mt-0.5 font-mono text-xl font-bold text-piw-ink">
                {result.weibull.b50_life.toFixed(2)}
              </div>
              <div className="text-[10px] text-piw-inkMuted">
                KM Med: {result.median_survival !== null ? result.median_survival.toFixed(2) : '—'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
              <PlotlyChart
                height={320}
                data={[
                  {
                    type: 'scatter',
                    mode: 'lines',
                    name: 'Kaplan–Meier S(t)',
                    x: result.km_curve.map((p) => p.time),
                    y: result.km_curve.map((p) => p.survival),
                    line: { shape: 'hv', color: '#2563EB', width: 2.2 },
                  },
                  {
                    type: 'scatter',
                    mode: 'lines',
                    name: 'Weibull 2P Fit',
                    x: result.weibull.curve_t,
                    y: result.weibull.curve_survival,
                    line: { color: '#DC2626', width: 2, dash: 'dash' },
                  },
                ]}
                layout={{
                  title: { text: 'Survival Reliability Curve R(t)', font: { size: 12 } },
                  xaxis: { title: { text: result.time_column } },
                  yaxis: { title: { text: 'Survival Probability R(t)' }, range: [0, 1.05] },
                }}
              />
            </div>
            <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
              <PlotlyChart
                height={320}
                data={[
                  {
                    type: 'scatter',
                    mode: 'lines',
                    name: 'Weibull Hazard h(t)',
                    x: result.weibull.curve_t,
                    y: result.weibull.curve_hazard,
                    line: { color: '#D97706', width: 2.2 },
                  },
                ]}
                layout={{
                  title: { text: 'Instantaneous Failure Rate / Hazard h(t)', font: { size: 12 } },
                  xaxis: { title: { text: result.time_column } },
                  yaxis: { title: { text: 'Hazard Rate h(t)' } },
                }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
