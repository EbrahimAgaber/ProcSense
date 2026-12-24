import React, { useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Compass,
  Loader2,
  X,
} from 'lucide-react';
import { api } from '../../api/client';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';

interface AuditTourBarProps {
  active: boolean;
  onClose: () => void;
  onOpenReportModal: () => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

interface TourStep {
  title: string;
  subtitle: string;
  actionLabel: string;
}

const TOUR_STEPS: TourStep[] = [
  {
    title: '1. P&ID Flowsheet & Inline Tag SPC Drawer',
    subtitle: 'TT-101 is selected on the live CSTR flowsheet — inspect its click-to-scrub sparkline and inline Cpk.',
    actionLabel: 'Focus TT-101 & Next',
  },
  {
    title: '2. Dynamic PCA (h=1) & PLS Soft Sensor',
    subtitle: 'Fit lag-augmented Dynamic PCA and calibrate a NIPALS PLS1 soft sensor predicting AT-101.',
    actionLabel: 'Run DPCA + PLS',
  },
  {
    title: '3. Statistical Process Control & Capability',
    subtitle: 'Run I-MR Nelson Rules and Process Capability (Cp/Cpk/AD normality) on TT-101.',
    actionLabel: 'Run SPC & Cpk',
  },
  {
    title: '4. Multi-Response DOE Sweet-Spot',
    subtitle: 'Jointly optimize Yield, Impurity & Cooling Duty with Derringer–Suich overlaid contours.',
    actionLabel: 'Solve Sweet-Spot',
  },
  {
    title: '5. Billable Client Diagnostic Audit Report',
    subtitle: 'All analytics are populated — open the Branded Audit Report modal for zero-CDN HTML or PDF export.',
    actionLabel: 'Open Audit Report',
  },
];

export const AuditTourBar: React.FC<AuditTourBarProps> = ({
  active,
  onClose,
  onOpenReportModal,
  onNotify,
}) => {
  const [stepIdx, setStepIdx] = useState(0);
  const [busy, setBusy] = useState(false);

  if (!active) return null;

  const ensureDataset = async () => {
    const st = useWorkbenchStore.getState();
    if (st.dataset) return st.dataset;
    const info = await api.loadSampleCstr();
    const rowsRes = await api.getDatasetRows(info.dataset_id, 0, Math.min(info.rows, 5000));
    st.setDataset(info, rowsRes.rows);
    st.autoMapColumns();
    return info;
  };

  const executeStep = async (idx: number) => {
    setBusy(true);
    try {
      const st = useWorkbenchStore.getState();
      if (idx === 0) {
        await ensureDataset();
        st.setActiveModule('pid');
        st.setSelectedNodeId('tt-101');
        setStepIdx(1);
      } else if (idx === 1) {
        const ds = await ensureDataset();
        const feats = ds.columns
          .filter(
            (c) =>
              c.is_numeric &&
              !c.name.toLowerCase().includes('time') &&
              !c.name.toLowerCase().includes('fault_id')
          )
          .map((c) => c.name);
        const labelCol = ds.columns.find((c) => c.name.toLowerCase() === 'fault_label')?.name;
        const [pcaRes, plsRes] = await Promise.all([
          api.runPCA({
            dataset_id: ds.dataset_id,
            feature_columns: feats,
            label_column: labelCol || null,
            normal_label: labelCol ? 'Normal' : undefined,
            lag_order: 1,
            variance_threshold: 0.9,
            confidence: 0.99,
          }),
          api.runPLS({
            dataset_id: ds.dataset_id,
            target_column: feats.includes('AT-101') ? 'AT-101' : feats[feats.length - 1],
            predictor_columns: feats.filter((f) => f !== (feats.includes('AT-101') ? 'AT-101' : feats[feats.length - 1])),
            train_fraction: 0.7,
          }),
        ]);
        st.setPcaResult(pcaRes);
        st.setPlsResult(plsRes);
        st.setActiveModule('fdd');
        onNotify(
          'ok',
          `Tour Step 2: Dynamic PCA (h=1, DR ${((pcaRes.detection_rate_fault ?? 0) * 100).toFixed(1)}%) & PLS Soft Sensor (Q² ${(plsRes.q2_val * 100).toFixed(1)}%) ready.`
        );
        setStepIdx(2);
      } else if (idx === 2) {
        const ds = await ensureDataset();
        const targetCol = ds.columns.some((c) => c.name === 'TT-101') ? 'TT-101' : ds.columns[1]?.name;
        const labelCol = ds.columns.find((c) => c.name.toLowerCase() === 'fault_label')?.name;
        const [spcRes, capRes] = await Promise.all([
          api.runSPC({
            dataset_id: ds.dataset_id,
            column: targetCol,
            chart_type: 'imr',
            label_column: labelCol,
            normal_label: labelCol ? 'Normal' : undefined,
            use_normal_baseline: Boolean(labelCol),
          }),
          api.runCapability({
            dataset_id: ds.dataset_id,
            column: targetCol,
            lsl: 344,
            usl: 356,
            label_column: labelCol,
            normal_label: labelCol ? 'Normal' : undefined,
            normal_only: false,
          }),
        ]);
        st.setSpcResult(spcRes);
        st.setCapabilityResult(capRes);
        st.setFocusedSpcColumn(targetCol);
        st.setActiveModule('stats');
        setStepIdx(3);
      } else if (idx === 3) {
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
        const multiRes = await api.analyzeMultiRsm({
          factors: st.doeFactors,
          runs: sim.runs,
          responses: sim.response_specs,
          model_order: 'quadratic',
        });
        st.setDoeRuns(sim.runs);
        st.setDoeMultiResponses(sim.response_specs);
        st.setMultiRsmResult(multiRes);
        st.setDoeActiveTab('surface');
        st.setActiveModule('doe');
        setStepIdx(4);
      } else {
        onOpenReportModal();
        onClose();
        setStepIdx(0);
      }
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Audit tour step failed.');
    } finally {
      setBusy(false);
    }
  };

  const step = TOUR_STEPS[stepIdx];

  return (
    <div
      role="region"
      aria-label="60-Second Audit Tour"
      className="fixed bottom-16 right-5 z-40 w-[390px] max-w-[calc(100vw-2rem)] rounded-xl border border-piw-accentBorder bg-piw-surface p-3.5 shadow-xl"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-piw-accent">
          <Compass className="h-3.5 w-3.5" />
          <span>60-Second Audit Tour</span>
          <span className="font-mono text-[10px] text-piw-inkMuted">
            ({stepIdx + 1}/{TOUR_STEPS.length})
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Exit audit tour"
          className="rounded p-0.5 text-piw-inkMuted hover:bg-piw-subtle hover:text-piw-ink"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Progress dots */}
      <div className="mb-2.5 flex gap-1">
        {TOUR_STEPS.map((s, i) => (
          <div
            key={s.title}
            className={`h-1 flex-1 rounded-full transition-colors ${
              i <= stepIdx ? 'bg-piw-accent' : 'bg-piw-borderStrong'
            }`}
          />
        ))}
      </div>

      <div className="text-xs font-semibold text-piw-ink">{step.title}</div>
      <p className="mt-0.5 text-[11px] leading-relaxed text-piw-inkMuted">{step.subtitle}</p>

      <div className="mt-3 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setStepIdx((s) => Math.max(0, s - 1))}
          disabled={stepIdx === 0 || busy}
          className="inline-flex items-center gap-1 rounded-md border border-piw-borderStrong bg-piw-surface px-2.5 py-1 text-[11px] font-medium text-piw-inkSecondary hover:bg-piw-subtle disabled:opacity-40"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          Back
        </button>
        <button
          type="button"
          onClick={() => executeStep(stepIdx)}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-md bg-piw-accent px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : stepIdx === TOUR_STEPS.length - 1 ? (
            <CheckCircle2 className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
          {busy ? 'Running…' : step.actionLabel}
        </button>
      </div>
    </div>
  );
};
