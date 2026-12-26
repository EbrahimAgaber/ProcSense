import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Compass,
  FlaskConical,
  Loader2,
  Play,
  ShieldCheck,
  X,
} from 'lucide-react';
import { api } from '../../api/client';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';

interface QuickStartModalProps {
  open: boolean;
  onClose: () => void;
  onStartTour: () => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

export const QuickStartModal: React.FC<QuickStartModalProps> = ({
  open,
  onClose,
  onStartTour,
  onNotify,
}) => {
  const setDataset = useWorkbenchStore((s) => s.setDataset);
  const autoMapColumns = useWorkbenchStore((s) => s.autoMapColumns);
  const setActiveModule = useWorkbenchStore((s) => s.setActiveModule);
  const setSelectedNodeId = useWorkbenchStore((s) => s.setSelectedNodeId);
  const setProjectName = useWorkbenchStore((s) => s.setProjectName);
  const setDoeRuns = useWorkbenchStore((s) => s.setDoeRuns);
  const setDoeMultiResponses = useWorkbenchStore((s) => s.setDoeMultiResponses);
  const setMultiRsmResult = useWorkbenchStore((s) => s.setMultiRsmResult);
  const setDoeActiveTab = useWorkbenchStore((s) => s.setDoeActiveTab);

  const [busyScenario, setBusyScenario] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const launchCstrAudit = async () => {
    setBusyScenario('cstr');
    try {
      const info = await api.loadSampleCstr();
      const rowsRes = await api.getDatasetRows(info.dataset_id, 0, Math.min(info.rows, 5000));
      setDataset(info, rowsRes.rows);
      autoMapColumns();
      setProjectName('CSTR Unit-100 Plant Audit');
      setActiveModule('pid');
      setSelectedNodeId('tt-101');
      onNotify(
        'ok',
        'Loaded Exothermic CSTR Benchmark (1,500 rows, 5 fault regimes) and opened TT-101 Trend & SPC Drawer.'
      );
      onClose();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Failed to load CSTR benchmark.');
    } finally {
      setBusyScenario(null);
    }
  };

  const launchHistorianAudit = async () => {
    setBusyScenario('historian');
    try {
      const info = await api.loadSampleHistorian();
      const rowsRes = await api.getDatasetRows(info.dataset_id, 0, Math.min(info.rows, 5000));
      setDataset(info, rowsRes.rows);
      autoMapColumns();
      setProjectName('Unlabeled Historian Audit (SCADA QA)');
      setActiveModule('worksheet');
      onNotify(
        'ok',
        `Loaded unlabeled historian (${info.rows} rows): ${info.bad_quality_total ?? 0} SCADA bad-quality tokens sanitized, ${info.frozen_columns?.length ?? 0} frozen tag (${info.frozen_columns?.join(', ') || 'none'}) flagged.`
      );
      onClose();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Failed to load historian scenario.');
    } finally {
      setBusyScenario(null);
    }
  };

  const launchMultiDoe = async () => {
    setBusyScenario('doe');
    try {
      const st = useWorkbenchStore.getState();
      const gen = await api.generateDoe({
        design_type: 'ccd_rotatable',
        factors: st.doeFactors,
        center_points: 4,
        randomize: false,
      });
      const sim = await api.simulateMultiDoe({
        factors: st.doeFactors,
        runs: gen.runs,
        noise_std: 0.4,
        seed: 42,
      });
      const res = await api.analyzeMultiRsm({
        factors: st.doeFactors,
        runs: sim.runs,
        responses: sim.response_specs,
        model_order: 'quadratic',
      });
      setDoeRuns(sim.runs);
      setDoeMultiResponses(sim.response_specs);
      setMultiRsmResult(res);
      setDoeActiveTab('surface');
      setProjectName('CSTR Multi-Response RSM Optimization');
      setActiveModule('doe');
      onNotify(
        'ok',
        `Solved 3-Response CSTR Optimization (Composite Desirability D = ${res.composite_desirability.toFixed(3)}, ${(res.feasible_fraction * 100).toFixed(1)}% sweet-spot window).`
      );
      onClose();
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Failed to run multi-response DOE.');
    } finally {
      setBusyScenario(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quickstart-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-y-auto rounded-xl border border-piw-borderStrong bg-piw-surface shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-piw-border px-5 py-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 id="quickstart-modal-title" className="text-[15px] font-semibold text-piw-ink">
                Quick-Start Benchmarks &amp; 60-Second Audit Tour
              </h2>
              <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-800">
                <ShieldCheck className="h-3 w-3" />
                Air-Gapped · Zero Telemetry
              </span>
            </div>
            <p className="mt-0.5 text-xs text-piw-inkMuted">
              Launch a pre-configured chemical engineering audit scenario or take an automated 60-second walkthrough across P&amp;ID, DPCA/PLS, SPC, DOE, and Client Reports.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quick start"
            className="rounded-md p-1.5 text-piw-inkMuted hover:bg-piw-subtle hover:text-piw-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 60-Second Guided Tour CTA Banner */}
        <div className="border-b border-piw-accentBorder/40 bg-piw-accentSoft/60 px-5 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 rounded-lg bg-piw-accent p-2 text-white">
                <Compass className="h-4 w-4" />
              </div>
              <div>
                <div className="text-xs font-semibold text-piw-ink">
                  60-Second Consultancy Audit Tour (5 Live Steps)
                </div>
                <p className="mt-0.5 text-[11px] text-piw-inkSecondary">
                  Automatically walks through TT-101 inline SPC drawer → Dynamic PCA &amp; PLS Soft Sensor → Capability → 3-Response Sweet-Spot → Branded Audit Report.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                onClose();
                onStartTour();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-piw-accent px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-blue-700 shrink-0"
            >
              <Play className="h-3.5 w-3.5" />
              Start 60s Audit Tour
            </button>
          </div>
        </div>

        {/* 3 Benchmark Scenario Cards */}
        <div className="grid grid-cols-1 gap-3 p-5 sm:grid-cols-3">
          <button
            type="button"
            onClick={launchCstrAudit}
            disabled={busyScenario !== null}
            className="group flex flex-col justify-between rounded-xl border border-piw-border bg-piw-canvas p-4 text-left transition-all hover:border-piw-accent hover:bg-piw-surface hover:shadow-xs disabled:opacity-50"
          >
            <div>
              <div className="mb-2.5 flex items-center justify-between">
                <span className="rounded-md bg-blue-100 p-1.5 text-piw-accent">
                  <Activity className="h-4 w-4" />
                </span>
                <span className="font-mono text-[10px] font-semibold text-piw-inkMuted">1,500 rows</span>
              </div>
              <div className="text-[12.5px] font-semibold text-piw-ink">
                Exothermic CSTR Audit
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-piw-inkMuted">
                14-node ISA-5.1 flowsheet, 5 labeled fault regimes, Dynamic PCA, PLS soft sensor on AT-101, and live TT-101 SPC drawer.
              </p>
            </div>
            <div className="mt-3 inline-flex items-center gap-1 text-[11px] font-semibold text-piw-accent">
              {busyScenario === 'cstr' ? (
                <>
                  <Loader2 className="h-3 w-3 animate-spin" /> Loading…
                </>
              ) : (
                <>
                  Load Scenario <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
                </>
              )}
            </div>
          </button>

          <button
            type="button"
            onClick={launchHistorianAudit}
            disabled={busyScenario !== null}
            className="group flex flex-col justify-between rounded-xl border border-piw-border bg-piw-canvas p-4 text-left transition-all hover:border-amber-500 hover:bg-piw-surface hover:shadow-xs disabled:opacity-50"
          >
            <div>
              <div className="mb-2.5 flex items-center justify-between">
                <span className="rounded-md bg-amber-100 p-1.5 text-amber-800">
                  <AlertTriangle className="h-4 w-4" />
                </span>
                <span className="font-mono text-[10px] font-semibold text-amber-800">Unlabeled</span>
              </div>
              <div className="text-[12.5px] font-semibold text-piw-ink">
                Messy Plant Historian QA
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-piw-inkMuted">
                Real-world SCADA extract with BAD/CommFail/I/O Timeout tokens, frozen PT-101 transmitter, and unlabeled fouling drift.
              </p>
            </div>
            <div className="mt-3 inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800">
              {busyScenario === 'historian' ? (
                <>
                  <Loader2 className="h-3 w-3 animate-spin" /> Sanitizing…
                </>
              ) : (
                <>
                  Inspect Data Quality <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
                </>
              )}
            </div>
          </button>

          <button
            type="button"
            onClick={launchMultiDoe}
            disabled={busyScenario !== null}
            className="group flex flex-col justify-between rounded-xl border border-piw-border bg-piw-canvas p-4 text-left transition-all hover:border-emerald-600 hover:bg-piw-surface hover:shadow-xs disabled:opacity-50"
          >
            <div>
              <div className="mb-2.5 flex items-center justify-between">
                <span className="rounded-md bg-emerald-100 p-1.5 text-emerald-800">
                  <FlaskConical className="h-4 w-4" />
                </span>
                <span className="font-mono text-[10px] font-semibold text-emerald-800">3 Responses</span>
              </div>
              <div className="text-[12.5px] font-semibold text-piw-ink">
                Multi-Response RSM Sweet-Spot
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-piw-inkMuted">
                Rotatable CCD jointly optimizing Product Yield, Impurity, and Cooling Duty with Derringer–Suich overlaid contours.
              </p>
            </div>
            <div className="mt-3 inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800">
              {busyScenario === 'doe' ? (
                <>
                  <Loader2 className="h-3 w-3 animate-spin" /> Optimizing…
                </>
              ) : (
                <>
                  Run Optimization <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
                </>
              )}
            </div>
          </button>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-piw-border bg-piw-subtle/40 px-5 py-2.5 text-[11px] text-piw-inkMuted">
          <span>Tip: Re-open anytime via the Quick Start button in the top bar.</span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-piw-borderStrong bg-piw-surface px-3 py-1 font-medium text-piw-ink hover:bg-piw-subtle"
          >
            Continue to Canvas
          </button>
        </div>
      </div>
    </div>
  );
};
