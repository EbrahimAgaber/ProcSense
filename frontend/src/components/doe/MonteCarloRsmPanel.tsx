import React, { useMemo, useState } from 'react';
import { Dices, Play } from 'lucide-react';
import { api } from '../../api/client';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { DOEFactorSpec, RSMResult } from '../../types';
import { PlotlyChart } from '../common/PlotlyChart';

interface MonteCarloRsmPanelProps {
  factors: DOEFactorSpec[];
  rsmResult: RSMResult;
}

export const MonteCarloRsmPanel: React.FC<MonteCarloRsmPanelProps> = ({ factors, rsmResult }) => {
  const mcResult = useWorkbenchStore((s) => s.monteCarloResult);
  const setMcResult = useWorkbenchStore((s) => s.setMonteCarloResult);
  const defaultNoise = useMemo(() => {
    const rec: Record<string, number> = {};
    for (const f of factors) {
      rec[f.id] = Number(((f.high - f.low) * 0.03).toFixed(4));
    }
    return rec;
  }, [factors]);

  const [noiseMap, setNoiseMap] = useState<Record<string, number>>(defaultNoise);
  const [lsl, setLsl] = useState<string>(() =>
    (rsmResult.optimization.predicted_response - 2.5 * Math.max(rsmResult.rmse, 0.5)).toFixed(2)
  );
  const [usl, setUsl] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSimulate = async () => {
    setBusy(true);
    setError(null);
    try {
      const lslNum = lsl.trim() !== '' ? Number(lsl) : null;
      const uslNum = usl.trim() !== '' ? Number(usl) : null;
      const res = await api.runMonteCarloRsm({
        factors,
        terms: rsmResult.terms.map((t) => ({ term: t.term, coef: t.coef })),
        rmse: rsmResult.rmse,
        nominal_natural: rsmResult.optimization.optimal_natural,
        factor_noise_std_natural: noiseMap,
        lsl: lslNum !== null && Number.isFinite(lslNum) ? lslNum : null,
        usl: uslNum !== null && Number.isFinite(uslNum) ? uslNum : null,
        n_samples: 10000,
      });
      setMcResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Monte Carlo simulation failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Dices className="h-4 w-4 text-piw-accent" />
          <div>
            <h4 className="text-[13px] font-bold text-piw-ink">
              Monte Carlo Defect-Rate Simulator (JMP Profiler Style — 10,000 Draws)
            </h4>
            <p className="text-[11px] text-piw-inkMuted">
              Propagates real plant factor noise (σ) + model RMSE at the optimal setpoint to predict Out-of-Spec PPM and simulated Cpk
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleSimulate}
          disabled={busy}
          className="flex items-center gap-1.5 rounded-md bg-piw-accent px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-piw-accentHover disabled:opacity-50"
        >
          <Play className="h-3.5 w-3.5" />
          {busy ? 'Simulating 10,000 runs…' : 'Run Monte Carlo'}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 md:grid-cols-6">
        {factors.map((f) => (
          <label key={f.id}>
            <span className="mb-1 block text-[10px] font-semibold text-piw-inkSecondary">
              σ({f.id}) [{f.units || 'nat'}]
            </span>
            <input
              type="number"
              step="any"
              min={0}
              value={noiseMap[f.id] ?? 0}
              onChange={(e) =>
                setNoiseMap((prev) => ({ ...prev, [f.id]: Math.max(0, Number(e.target.value) || 0) }))
              }
              className="w-full rounded-md border border-piw-borderStrong bg-white px-2 py-1 font-mono text-xs"
            />
          </label>
        ))}
        <label>
          <span className="mb-1 block text-[10px] font-semibold text-piw-inkSecondary">Response LSL</span>
          <input
            type="number"
            step="any"
            placeholder="Optional"
            value={lsl}
            onChange={(e) => setLsl(e.target.value)}
            className="w-full rounded-md border border-piw-borderStrong bg-white px-2 py-1 font-mono text-xs"
          />
        </label>
        <label>
          <span className="mb-1 block text-[10px] font-semibold text-piw-inkSecondary">Response USL</span>
          <input
            type="number"
            step="any"
            placeholder="Optional"
            value={usl}
            onChange={(e) => setUsl(e.target.value)}
            className="w-full rounded-md border border-piw-borderStrong bg-white px-2 py-1 font-mono text-xs"
          />
        </label>
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </div>
      )}

      {mcResult && (
        <div className="space-y-3 pt-1">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
            <div className="rounded-lg border border-piw-border bg-piw-canvas p-2.5">
              <div className="text-[10px] text-piw-inkMuted">Simulated Mean ± SD</div>
              <div className="font-mono text-sm font-bold text-piw-ink">
                {mcResult.mean.toFixed(3)} ± {mcResult.std.toFixed(3)}
              </div>
            </div>
            <div className="rounded-lg border border-piw-border bg-piw-canvas p-2.5">
              <div className="text-[10px] text-piw-inkMuted">5th – 95th Percentile</div>
              <div className="font-mono text-sm font-bold text-piw-ink">
                [{mcResult.p05.toFixed(2)}, {mcResult.p95.toFixed(2)}]
              </div>
            </div>
            <div className="rounded-lg border border-piw-border bg-piw-canvas p-2.5">
              <div className="text-[10px] text-piw-inkMuted">Defect Rate</div>
              <div
                className={`font-mono text-sm font-bold ${
                  mcResult.defect_rate_pct > 1 ? 'text-red-600' : 'text-emerald-700'
                }`}
              >
                {mcResult.defect_rate_pct.toFixed(2)}%
              </div>
            </div>
            <div className="rounded-lg border border-piw-border bg-piw-canvas p-2.5">
              <div className="text-[10px] text-piw-inkMuted">Total Out-of-Spec PPM</div>
              <div className="font-mono text-sm font-bold text-piw-ink">
                {mcResult.ppm_total.toLocaleString()}
              </div>
            </div>
            <div className="rounded-lg border border-piw-border bg-piw-canvas p-2.5">
              <div className="text-[10px] text-piw-inkMuted">Simulated Cpk</div>
              <div className="font-mono text-sm font-bold text-piw-accent">
                {mcResult.cpk_simulated !== null ? mcResult.cpk_simulated.toFixed(3) : '—'}
              </div>
            </div>
          </div>

          <PlotlyChart
            height={230}
            data={[
              {
                type: 'histogram',
                name: 'Simulated Response',
                x: mcResult.histogram_sample,
                marker: { color: '#2563EB', opacity: 0.72 },
                nbinsx: 35,
              },
            ]}
            layout={{
              title: { text: `Monte Carlo Distribution (${mcResult.n_samples.toLocaleString()} draws)`, font: { size: 11 } },
              xaxis: { title: { text: rsmResult.response_name } },
              yaxis: { title: { text: 'Frequency' } },
              margin: { t: 32, r: 16, b: 40, l: 48 },
            }}
          />
        </div>
      )}
    </div>
  );
};
