import React, { useMemo, useState } from 'react';
import { Activity, Play, Sliders } from 'lucide-react';
import { api } from '../../api/client';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import { PlotlyChart } from '../common/PlotlyChart';

export const ControlLoopLabPanel: React.FC = () => {
  const dataset = useWorkbenchStore((s) => s.dataset);
  const simRes = useWorkbenchStore((s) => s.pidResult);
  const setSimRes = useWorkbenchStore((s) => s.setPidResult);
  const fopdtRes = useWorkbenchStore((s) => s.fopdtResult);
  const setFopdtRes = useWorkbenchStore((s) => s.setFopdtResult);
  const clpmRes = useWorkbenchStore((s) => s.clpmResult);
  const setClpmRes = useWorkbenchStore((s) => s.setClpmResult);
  const numericCols = useMemo(
    () => (dataset?.columns ?? []).filter((c) => c.is_numeric).map((c) => c.name),
    [dataset]
  );

  const [mode, setMode] = useState<'sim' | 'fopdt' | 'clpm'>('sim');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // 1. PID Closed-Loop Simulator + Bode state
  const [kp, setKp] = useState('1.8');
  const [tau, setTau] = useState('12');
  const [theta, setTheta] = useState('2.5');
  const [kc, setKc] = useState('1.33');
  const [tauI, setTauI] = useState('12');
  const [tauD, setTauD] = useState('0');
  const [distStep, setDistStep] = useState('-0.4');
  const [stiction, setStiction] = useState('0');

  // 2. Step-Test FOPDT ID state
  const [mvCol, setMvCol] = useState(numericCols[0] || '');
  const [pvCol, setPvCol] = useState(numericCols[1] || numericCols[0] || '');

  // 3. CLPM state
  const [clpmPv, setClpmPv] = useState(numericCols[1] || numericCols[0] || '');
  const [clpmSp, setClpmSp] = useState('');
  const [clpmOp, setClpmOp] = useState('');

  const runSim = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.simulatePid({
        kp: Number(kp) || 1.8,
        tau: Math.max(0.1, Number(tau) || 12),
        theta: Math.max(0, Number(theta) || 0),
        kc: Number(kc) || 1,
        tau_i: Math.max(0, Number(tauI) || 0),
        tau_d: Math.max(0, Number(tauD) || 0),
        sp_step: 1.0,
        disturbance_step: Number(distStep) || 0,
        valve_stiction_pct: Math.max(0, Number(stiction) || 0),
      });
      setSimRes(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'PID simulation failed.');
    } finally {
      setBusy(false);
    }
  };

  const runFopdt = async () => {
    if (!dataset) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.runFopdtId({
        dataset_id: dataset.dataset_id,
        mv_column: mvCol || numericCols[0] || '',
        pv_column: pvCol || numericCols[1] || numericCols[0] || '',
      });
      setFopdtRes(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'FOPDT identification failed.');
    } finally {
      setBusy(false);
    }
  };

  const runClpm = async () => {
    if (!dataset) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.runClpm({
        dataset_id: dataset.dataset_id,
        pv_column: clpmPv || numericCols[0] || '',
        sp_column: clpmSp || undefined,
        op_column: clpmOp || undefined,
      });
      setClpmRes(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'CLPM audit failed.');
    } finally {
      setBusy(false);
    }
  };

  const applyTuningToSim = (r: { kc: number; tau_i: number; tau_d: number }) => {
    if (fopdtRes) {
      setKp(String(fopdtRes.kp));
      setTau(String(fopdtRes.tau));
      setTheta(String(fopdtRes.theta));
    }
    setKc(String(r.kc));
    setTauI(String(r.tau_i));
    setTauD(String(r.tau_d));
    setMode('sim');
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border border-piw-border bg-piw-canvas p-0.5 text-xs">
          {(
            [
              { id: 'sim', label: 'Closed-Loop PID Simulator & Bode Margins' },
              { id: 'fopdt', label: 'Step-Test FOPDT ID & Auto-Tuner' },
              { id: 'clpm', label: 'Control Loop Audit (CLPM / Harris / Stiction)' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setMode(t.id)}
              className={`rounded-md px-3 py-1.5 font-medium transition-colors ${
                mode === t.id
                  ? 'bg-piw-surface font-semibold text-piw-ink shadow-xs'
                  : 'text-piw-inkSecondary hover:text-piw-ink'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </div>
      )}

      {mode === 'sim' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sliders className="h-4 w-4 text-piw-accent" />
                <div>
                  <h3 className="text-[13px] font-bold text-piw-ink">
                    Closed-Loop PID Simulator (RK4 + Deadtime + Valve Stiction) &amp; Bode Stability
                  </h3>
                  <p className="text-[11px] text-piw-inkMuted">
                    FOPDT Plant G(s) = Kp·e^(−θs)/(τs+1) with anti-windup PID, load disturbance rejection, and open-loop Gain/Phase Margins
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={runSim}
                disabled={busy}
                className="flex items-center gap-1.5 rounded-md bg-piw-accent px-4 py-1.5 text-xs font-semibold text-white hover:bg-piw-accentHover disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {busy ? 'Simulating…' : 'Simulate Loop'}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 md:grid-cols-8">
              {[
                ['Plant Kp', kp, setKp],
                ['Plant τ', tau, setTau],
                ['Deadtime θ', theta, setTheta],
                ['PID Kc', kc, setKc],
                ['Integral τI', tauI, setTauI],
                ['Deriv τD', tauD, setTauD],
                ['Load Dist.', distStep, setDistStep],
                ['Stiction %', stiction, setStiction],
              ].map(([lbl, val, setter]) => (
                <label key={lbl as string}>
                  <span className="mb-1 block text-[10px] font-semibold text-piw-inkSecondary">
                    {lbl as string}
                  </span>
                  <input
                    type="number"
                    step="any"
                    value={val as string}
                    onChange={(e) => (setter as React.Dispatch<React.SetStateAction<string>>)(e.target.value)}
                    className="w-full rounded-md border border-piw-borderStrong bg-white px-2 py-1 font-mono text-xs"
                  />
                </label>
              ))}
            </div>
          </div>

          {simRes && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
                  <div className="text-[10px] text-piw-inkMuted">Overshoot / Rise Time</div>
                  <div className="font-mono text-base font-bold text-piw-ink">
                    {simRes.metrics.overshoot_pct.toFixed(1)}% · {simRes.metrics.rise_time ?? '—'}s
                  </div>
                </div>
                <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
                  <div className="text-[10px] text-piw-inkMuted">Settling (2%) / IAE</div>
                  <div className="font-mono text-base font-bold text-piw-ink">
                    {simRes.metrics.settling_time_2pct ?? '—'}s · {simRes.metrics.iae.toFixed(2)}
                  </div>
                </div>
                <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
                  <div className="text-[10px] text-piw-inkMuted">Gain Margin (Bode)</div>
                  <div className="font-mono text-base font-bold text-piw-accent">
                    {simRes.bode.gain_margin_db !== null ? `${simRes.bode.gain_margin_db.toFixed(2)} dB` : '∞'}
                  </div>
                </div>
                <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
                  <div className="text-[10px] text-piw-inkMuted">Phase Margin (Bode)</div>
                  <div className="font-mono text-base font-bold text-piw-accent">
                    {simRes.bode.phase_margin_deg !== null ? `${simRes.bode.phase_margin_deg.toFixed(1)}°` : '—'}
                  </div>
                </div>
                <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
                  <div className="text-[10px] text-piw-inkMuted">Loop Stability</div>
                  <div className={`font-mono text-base font-bold ${simRes.metrics.stable ? 'text-emerald-700' : 'text-red-600'}`}>
                    {simRes.metrics.stable ? '● Stable' : '▲ Unstable'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
                  <PlotlyChart
                    height={310}
                    data={[
                      { type: 'scatter', mode: 'lines', name: 'Setpoint (SP)', x: simRes.time, y: simRes.sp, line: { color: '#64748B', dash: 'dash', width: 1.5 } },
                      { type: 'scatter', mode: 'lines', name: 'Process Variable (PV)', x: simRes.time, y: simRes.pv, line: { color: '#2563EB', width: 2.3 } },
                      { type: 'scatter', mode: 'lines', name: 'Valve OP', x: simRes.time, y: simRes.op, yaxis: 'y2', line: { color: '#D97706', width: 1.5 } },
                    ]}
                    layout={{
                      title: { text: 'Closed-Loop Step & Disturbance Response', font: { size: 12 } },
                      xaxis: { title: { text: 'Time' } },
                      yaxis: { title: { text: 'PV / SP' } },
                      yaxis2: { title: { text: 'OP' }, overlaying: 'y', side: 'right', showgrid: false },
                    }}
                  />
                </div>
                <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
                  <PlotlyChart
                    height={310}
                    data={[
                      { type: 'scatter', mode: 'lines', name: 'Magnitude (dB)', x: simRes.bode.omega, y: simRes.bode.mag_db, line: { color: '#2563EB', width: 2 } },
                      { type: 'scatter', mode: 'lines', name: 'Phase (deg)', x: simRes.bode.omega, y: simRes.bode.phase_deg, yaxis: 'y2', line: { color: '#DC2626', dash: 'dot', width: 1.8 } },
                    ]}
                    layout={{
                      title: { text: 'Open-Loop Bode Plot L(jω) = C(jω)G(jω)', font: { size: 12 } },
                      xaxis: { title: { text: 'Frequency ω (rad/unit)' }, type: 'log' },
                      yaxis: { title: { text: 'Magnitude (dB)' } },
                      yaxis2: { title: { text: 'Phase (deg)' }, overlaying: 'y', side: 'right', showgrid: false },
                    }}
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {mode === 'fopdt' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label>
                <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">Manipulated Variable (MV / OP)</span>
                <select value={mvCol} onChange={(e) => setMvCol(e.target.value)} className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 font-mono text-xs">
                  {numericCols.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <label>
                <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">Process Variable (PV)</span>
                <select value={pvCol} onChange={(e) => setPvCol(e.target.value)} className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 font-mono text-xs">
                  {numericCols.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <div className="flex items-end">
                <button type="button" onClick={runFopdt} disabled={busy || !dataset} className="flex w-full items-center justify-center gap-1.5 rounded-md bg-piw-accent px-4 py-1.5 text-xs font-semibold text-white hover:bg-piw-accentHover disabled:opacity-50">
                  <Play className="h-3.5 w-3.5" />
                  {busy ? 'Identifying…' : 'Identify FOPDT & Tune PID'}
                </button>
              </div>
            </div>
          </div>

          {fopdtRes && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
                  <div className="text-[10px] text-piw-inkMuted">Process Gain (Kp)</div>
                  <div className="font-mono text-xl font-bold text-piw-accent">{fopdtRes.kp.toFixed(4)}</div>
                </div>
                <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
                  <div className="text-[10px] text-piw-inkMuted">Time Constant (τ)</div>
                  <div className="font-mono text-xl font-bold text-piw-ink">{fopdtRes.tau.toFixed(3)}</div>
                </div>
                <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
                  <div className="text-[10px] text-piw-inkMuted">Deadtime (θ)</div>
                  <div className="font-mono text-xl font-bold text-piw-ink">{fopdtRes.theta.toFixed(3)}</div>
                </div>
                <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
                  <div className="text-[10px] text-piw-inkMuted">Fit R² / RMSE</div>
                  <div className="font-mono text-xl font-bold text-emerald-700">
                    {(fopdtRes.r_squared * 100).toFixed(1)}% · {fopdtRes.rmse.toFixed(3)}
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-piw-border bg-piw-surface p-3.5 overflow-x-auto">
                <h4 className="mb-2 text-xs font-bold text-piw-ink">Auto-Tuned PID Recommendations</h4>
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-piw-border text-[10px] uppercase text-piw-inkMuted">
                      <th className="py-1.5">Method</th>
                      <th className="py-1.5">Type</th>
                      <th className="py-1.5 text-right">Kc</th>
                      <th className="py-1.5 text-right">τI</th>
                      <th className="py-1.5 text-right">τD</th>
                      <th className="py-1.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-piw-border font-mono">
                    {fopdtRes.tuning_rules.map((r, i) => (
                      <tr key={`${r.method}-${r.controller_type}-${i}`}>
                        <td className="py-1.5 font-sans font-semibold">{r.method}</td>
                        <td className="py-1.5">{r.controller_type}</td>
                        <td className="py-1.5 text-right">{r.kc.toFixed(4)}</td>
                        <td className="py-1.5 text-right">{r.tau_i.toFixed(3)}</td>
                        <td className="py-1.5 text-right">{r.tau_d.toFixed(3)}</td>
                        <td className="py-1.5 text-right">
                          <button
                            type="button"
                            onClick={() => applyTuningToSim(r)}
                            className="rounded border border-piw-accentBorder bg-piw-accentSoft px-2 py-0.5 font-sans text-[10px] font-semibold text-piw-accent hover:bg-blue-100"
                          >
                            Test in Simulator →
                          </button>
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

      {mode === 'clpm' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-piw-border bg-piw-surface p-4 shadow-xs">
            <div className="mb-2 flex items-center gap-2">
              <Activity className="h-4 w-4 text-piw-accent" />
              <span className="text-xs font-bold text-piw-ink">Control Loop Performance Monitoring (CLPM)</span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <label>
                <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">PV Column</span>
                <select value={clpmPv} onChange={(e) => setClpmPv(e.target.value)} className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 font-mono text-xs">
                  {numericCols.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <label>
                <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">SP Column (Optional)</span>
                <select value={clpmSp} onChange={(e) => setClpmSp(e.target.value)} className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 font-mono text-xs">
                  <option value="">Use Mean PV as SP</option>
                  {numericCols.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <label>
                <span className="mb-1 block text-[11px] font-semibold text-piw-inkSecondary">OP Column (Optional)</span>
                <select value={clpmOp} onChange={(e) => setClpmOp(e.target.value)} className="w-full rounded-md border border-piw-borderStrong bg-white px-2.5 py-1.5 font-mono text-xs">
                  <option value="">None</option>
                  {numericCols.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <div className="flex items-end">
                <button type="button" onClick={runClpm} disabled={busy || !dataset} className="flex w-full items-center justify-center gap-1.5 rounded-md bg-piw-accent px-4 py-1.5 text-xs font-semibold text-white hover:bg-piw-accentHover disabled:opacity-50">
                  <Play className="h-3.5 w-3.5" />
                  {busy ? 'Auditing…' : 'Audit Control Loop'}
                </button>
              </div>
            </div>
          </div>

          {clpmRes && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
                  <div className="text-[10px] text-piw-inkMuted">Harris Min-Var Index</div>
                  <div className="font-mono text-xl font-bold text-piw-accent">{clpmRes.harris_index.toFixed(3)}</div>
                </div>
                <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
                  <div className="text-[10px] text-piw-inkMuted">Oscillation Index</div>
                  <div className="font-mono text-xl font-bold text-piw-ink">{clpmRes.oscillation_index.toFixed(3)}</div>
                </div>
                <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
                  <div className="text-[10px] text-piw-inkMuted">Stiction Score / OP Sat %</div>
                  <div className="font-mono text-xl font-bold text-piw-ink">
                    {clpmRes.stiction_score !== null ? clpmRes.stiction_score.toFixed(2) : '—'} / {clpmRes.op_saturation_pct !== null ? `${clpmRes.op_saturation_pct.toFixed(1)}%` : '—'}
                  </div>
                </div>
                <div className="rounded-xl border border-piw-border bg-piw-surface p-3">
                  <div className="text-[10px] text-piw-inkMuted">Diagnostic Verdict</div>
                  <div className="text-sm font-bold text-piw-ink">{clpmRes.verdict}</div>
                </div>
              </div>
              <div className="rounded-xl border border-piw-border bg-piw-surface p-3 text-xs text-piw-inkSecondary">
                <strong className="text-piw-ink">Recommendation: </strong>{clpmRes.recommendation}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
