import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Loader2,
  SlidersHorizontal,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import { api } from '../../api/client';
import { evaluateAlarm, useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { CapabilityResult, InstrumentClass, SPCResult } from '../../types';

type DrawerTab = 'trend' | 'config';

interface TagTrendStats {
  values: number[];
  indices: number[];
  mean: number;
  std: number;
  min: number;
  max: number;
  inSpecPct: number;
  ucl: number;
  lcl: number;
  currentVal: number | undefined;
}

const ALARM_BADGE_STYLES: Record<string, string> = {
  normal: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  lo: 'bg-amber-50 text-amber-800 border-amber-200',
  hi: 'bg-amber-50 text-amber-800 border-amber-200',
  lolo: 'bg-red-50 text-red-700 border-red-200',
  hihi: 'bg-red-50 text-red-700 border-red-200',
};

const ALARM_DOT_STYLES: Record<string, string> = {
  normal: 'bg-emerald-500',
  lo: 'bg-amber-500',
  hi: 'bg-amber-500',
  lolo: 'bg-red-600',
  hihi: 'bg-red-600',
};

export const TagInspector: React.FC = () => {
  const selectedNodeId = useWorkbenchStore((s) => s.selectedNodeId);
  const setSelectedNodeId = useWorkbenchStore((s) => s.setSelectedNodeId);
  const tagRegistry = useWorkbenchStore((s) => s.tagRegistry);
  const dataset = useWorkbenchStore((s) => s.dataset);
  const replayRows = useWorkbenchStore((s) => s.replayRows);
  const replayIndex = useWorkbenchStore((s) => s.replayIndex);
  const setReplayIndex = useWorkbenchStore((s) => s.setReplayIndex);
  const updateTagSpec = useWorkbenchStore((s) => s.updateTagSpec);
  const deleteSelectedNode = useWorkbenchStore((s) => s.deleteSelectedNode);
  const faultNodeMap = useWorkbenchStore((s) => s.faultNodeMap);
  const setFaultNodeMap = useWorkbenchStore((s) => s.setFaultNodeMap);
  const nodeCount = useWorkbenchStore((s) => s.nodes.length);
  const setActiveModule = useWorkbenchStore((s) => s.setActiveModule);
  const setFocusedSpcColumn = useWorkbenchStore((s) => s.setFocusedSpcColumn);
  const setSpcResult = useWorkbenchStore((s) => s.setSpcResult);
  const setCapabilityResult = useWorkbenchStore((s) => s.setCapabilityResult);

  const selectedEntry = Object.values(tagRegistry).find((t) => t.nodeId === selectedNodeId);
  const columns = dataset?.columns.map((c) => c.name) ?? [];

  const [drawerTab, setDrawerTab] = useState<DrawerTab>('trend');
  const [inlineSpc, setInlineSpc] = useState<SPCResult | null>(null);
  const [inlineCap, setInlineCap] = useState<CapabilityResult | null>(null);
  const [spcBusy, setSpcBusy] = useState(false);
  const [spcError, setSpcError] = useState<string | null>(null);

  // Reset tab & inline SPC cache whenever user selects a different P&ID node
  useEffect(() => {
    setInlineSpc(null);
    setInlineCap(null);
    setSpcError(null);
    if (selectedEntry?.mappedColumn && replayRows.length > 0) {
      setDrawerTab('trend');
    } else {
      setDrawerTab('config');
    }
  }, [selectedEntry?.nodeId, selectedEntry?.mappedColumn, replayRows.length]);

  // Compute live trend telemetry & decimated sparkline geometry for the selected mapped tag
  const trendStats = useMemo<TagTrendStats | null>(() => {
    if (!selectedEntry?.mappedColumn || replayRows.length === 0) return null;
    const col = selectedEntry.mappedColumn;
    const values: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i < replayRows.length; i++) {
      const raw = replayRows[i]?.[col];
      if (raw !== null && raw !== undefined && raw !== '') {
        const num = Number(raw);
        if (Number.isFinite(num)) {
          values.push(num);
          indices.push(i);
        }
      }
    }
    if (values.length < 2) return null;

    let sum = 0;
    let min = Infinity;
    let max = -Infinity;
    for (const v of values) {
      sum += v;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    const mean = sum / values.length;
    let sq = 0;
    for (const v of values) {
      const d = v - mean;
      sq += d * d;
    }
    const std = Math.sqrt(sq / Math.max(1, values.length - 1));
    const ucl = mean + 3 * std;
    const lcl = mean - 3 * std;

    const loBound = selectedEntry.lo ?? lcl;
    const hiBound = selectedEntry.hi ?? ucl;
    let inSpec = 0;
    for (const v of values) {
      if (v >= loBound && v <= hiBound) inSpec++;
    }
    const inSpecPct = (inSpec / values.length) * 100;

    const curRaw = replayRows[replayIndex]?.[col];
    const currentVal =
      curRaw !== null && curRaw !== undefined && curRaw !== '' && Number.isFinite(Number(curRaw))
        ? Number(curRaw)
        : undefined;

    return { values, indices, mean, std, min, max, inSpecPct, ucl, lcl, currentVal };
  }, [selectedEntry, replayRows, replayIndex]);

  const handleRunInlineSpc = async () => {
    if (!dataset || !selectedEntry?.mappedColumn || !trendStats) return;
    setSpcBusy(true);
    setSpcError(null);
    try {
      const col = selectedEntry.mappedColumn;
      const labelCol = dataset.columns.find((c) => c.name.toLowerCase() === 'fault_label')?.name;
      const hasNormal = Boolean(labelCol);

      const lsl = selectedEntry.lo ?? selectedEntry.normalMin ?? Number((trendStats.mean - 3 * Math.max(trendStats.std, 1e-3)).toFixed(4));
      const usl = selectedEntry.hi ?? selectedEntry.normalMax ?? Number((trendStats.mean + 3 * Math.max(trendStats.std, 1e-3)).toFixed(4));
      const safeUsl = usl > lsl ? usl : lsl + Math.max(trendStats.std * 6, 1);

      const [spcRes, capRes] = await Promise.all([
        api.runSPC({
          dataset_id: dataset.dataset_id,
          column: col,
          chart_type: 'imr',
          label_column: labelCol,
          normal_label: hasNormal ? 'Normal' : undefined,
          use_normal_baseline: hasNormal,
        }),
        api.runCapability({
          dataset_id: dataset.dataset_id,
          column: col,
          lsl,
          usl: safeUsl,
          label_column: labelCol,
          normal_label: hasNormal ? 'Normal' : undefined,
          normal_only: false,
        }),
      ]);
      setInlineSpc(spcRes);
      setInlineCap(capRes);
      setSpcResult(spcRes);
      setCapabilityResult(capRes);
    } catch (err) {
      setSpcError(err instanceof Error ? err.message : 'Inline SPC run failed.');
    } finally {
      setSpcBusy(false);
    }
  };

  const handleDeepDiveSpc = () => {
    if (!selectedEntry?.mappedColumn) return;
    setFocusedSpcColumn(selectedEntry.mappedColumn);
    setActiveModule('stats');
  };

  // --- Unselected State: Live Registered Tag Directory ---
  if (!selectedEntry) {
    const curRow = replayRows[replayIndex];
    return (
      <aside
        aria-label="Tag Inspector"
        className="flex h-full w-[304px] shrink-0 flex-col border-l border-piw-border bg-piw-surface p-4 text-xs"
      >
        <div className="mb-1.5 flex items-center justify-between">
          <div className="text-[13px] font-semibold text-piw-ink">Tag Inspector</div>
          <span className="rounded-full bg-piw-subtle px-2 py-0.5 font-mono text-[10px] font-medium text-piw-inkSecondary">
            {Object.keys(tagRegistry).length} tags
          </span>
        </div>
        <p className="mb-3.5 text-[11.5px] leading-relaxed text-piw-inkMuted">
          Click any vessel, valve, sensor, or PID controller on the P&amp;ID canvas to open its live trend sparkline, inline SPC capability drawer, and alarm limits.
        </p>

        <div className="mb-1.5 flex items-center justify-between border-t border-piw-border pt-3 text-[10px] font-semibold uppercase tracking-wide text-piw-inkMuted">
          <span>ISA-5.1 Tag</span>
          <span>Live PV / Column</span>
        </div>

        <div className="flex-1 divide-y divide-piw-border overflow-y-auto pr-0.5">
          {Object.values(tagRegistry).map((spec) => {
            const raw = spec.mappedColumn && curRow ? curRow[spec.mappedColumn] : undefined;
            const num =
              raw !== undefined && raw !== null && raw !== '' && Number.isFinite(Number(raw))
                ? Number(raw)
                : undefined;
            const alarm = evaluateAlarm(num, spec);
            return (
              <button
                key={spec.tagId}
                onClick={() => setSelectedNodeId(spec.nodeId)}
                className="flex w-full items-center justify-between px-1.5 py-2 text-left transition-colors hover:bg-piw-canvas"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      spec.mappedColumn ? ALARM_DOT_STYLES[alarm] : 'bg-slate-300'
                    }`}
                  />
                  <div className="min-w-0">
                    <div className="font-mono text-[11px] font-semibold text-piw-ink">{spec.tagId}</div>
                    <div className="truncate text-[10px] text-piw-inkMuted">{spec.description}</div>
                  </div>
                </div>
                <div className="pl-2 text-right font-mono tabular-nums">
                  {num !== undefined ? (
                    <>
                      <div className="text-[11px] font-semibold text-piw-ink">
                        {num.toFixed(Math.abs(num) < 10 ? 2 : 1)}{' '}
                        <span className="text-[10px] font-normal text-piw-inkMuted">{spec.units}</span>
                      </div>
                      <div className="text-[10px] text-piw-accent">{spec.mappedColumn}</div>
                    </>
                  ) : (
                    <span
                      className={`text-[11px] ${
                        spec.mappedColumn ? 'text-piw-accent' : 'text-piw-inkMuted'
                      }`}
                    >
                      {spec.mappedColumn || 'unmapped'}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </aside>
    );
  }

  // --- Selected Tag State ---
  const liveAlarm = evaluateAlarm(trendStats?.currentVal, selectedEntry);

  const parseOptNum = (val: string): number | undefined => {
    if (val.trim() === '') return undefined;
    const n = Number(val);
    return Number.isNaN(n) ? undefined : n;
  };

  const alarmWarnings: string[] = [];
  const { lolo, lo, hi, hihi } = selectedEntry;
  if (lolo !== undefined && lo !== undefined && lolo >= lo) alarmWarnings.push('LoLo must be < Lo');
  if (lo !== undefined && hi !== undefined && lo >= hi) alarmWarnings.push('Lo must be < Hi');
  if (hi !== undefined && hihi !== undefined && hi >= hihi) alarmWarnings.push('Hi must be < HiHi');
  if (lolo !== undefined && hi !== undefined && lolo >= hi) alarmWarnings.push('LoLo must be < Hi');
  if (lolo !== undefined && hihi !== undefined && lolo >= hihi) alarmWarnings.push('LoLo must be < HiHi');
  if (lo !== undefined && hihi !== undefined && lo >= hihi) alarmWarnings.push('Lo must be < HiHi');

  const inputClass =
    'w-full rounded-md border border-piw-borderStrong bg-piw-surface px-2.5 py-1.5 text-xs text-piw-ink transition-colors focus:border-piw-accent focus:outline-none';

  // Build crisp SVG sparkline coordinates (decimated to <= 180 points for fast interactive rendering)
  const renderSparkline = () => {
    if (!trendStats) return null;
    const W = 264;
    const H = 122;
    const padL = 6;
    const padR = 6;
    const padT = 10;
    const padB = 12;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const { values, indices, ucl, lcl, mean } = trendStats;
    const yCandidates = [trendStats.min, trendStats.max, ucl, lcl];
    if (selectedEntry.lo !== undefined) yCandidates.push(selectedEntry.lo);
    if (selectedEntry.hi !== undefined) yCandidates.push(selectedEntry.hi);
    const yMinRaw = Math.min(...yCandidates);
    const yMaxRaw = Math.max(...yCandidates);
    const ySpan = Math.max(yMaxRaw - yMinRaw, 1e-6);
    const yMin = yMinRaw - ySpan * 0.08;
    const yMax = yMaxRaw + ySpan * 0.08;

    const toX = (rowIdx: number) =>
      padL + (rowIdx / Math.max(1, replayRows.length - 1)) * plotW;
    const toY = (v: number) => padT + (1 - (v - yMin) / (yMax - yMin)) * plotH;

    const maxPts = 180;
    const step = Math.max(1, Math.floor(values.length / maxPts));
    const pts: string[] = [];
    for (let i = 0; i < values.length; i += step) {
      pts.push(`${toX(indices[i]).toFixed(1)},${toY(values[i]).toFixed(1)}`);
    }
    if ((values.length - 1) % step !== 0) {
      const last = values.length - 1;
      pts.push(`${toX(indices[last]).toFixed(1)},${toY(values[last]).toFixed(1)}`);
    }

    const cursorX = toX(Math.min(replayIndex, Math.max(0, replayRows.length - 1)));
    const cursorY =
      trendStats.currentVal !== undefined ? toY(trendStats.currentVal) : null;

    const bandTop = toY(selectedEntry.hi ?? ucl);
    const bandBot = toY(selectedEntry.lo ?? lcl);

    const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const relX = (e.clientX - rect.left) / rect.width;
      const frac = Math.max(0, Math.min(1, (relX * W - padL) / plotW));
      const targetRow = Math.round(frac * Math.max(0, replayRows.length - 1));
      setReplayIndex(targetRow);
    };

    return (
      <div className="rounded-lg border border-piw-border bg-piw-canvas p-2">
        <div className="mb-1 flex items-center justify-between text-[10px] text-piw-inkMuted">
          <span className="font-semibold text-piw-inkSecondary">
            Live Trend · {selectedEntry.mappedColumn}
          </span>
          <span className="font-mono">Click chart to scrub</span>
        </div>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="h-[122px] w-full cursor-crosshair select-none rounded bg-piw-surface"
          onClick={handleSvgClick}
          role="img"
          aria-label={`Trend sparkline for ${selectedEntry.tagId}`}
        >
          {/* Normal operating / spec band */}
          <rect
            x={padL}
            y={Math.min(bandTop, bandBot)}
            width={plotW}
            height={Math.max(1, Math.abs(bandBot - bandTop))}
            fill="#10B981"
            fillOpacity={0.08}
          />
          {/* Mean centerline */}
          <line
            x1={padL}
            x2={W - padR}
            y1={toY(mean)}
            y2={toY(mean)}
            stroke="#94A3B8"
            strokeWidth={0.9}
            strokeDasharray="3 3"
          />
          {/* Alarm HI / LO lines if defined, else ±3σ UCL/LCL */}
          {selectedEntry.hi !== undefined && (
            <line
              x1={padL}
              x2={W - padR}
              y1={toY(selectedEntry.hi)}
              y2={toY(selectedEntry.hi)}
              stroke="#D97706"
              strokeWidth={1}
              strokeDasharray="4 3"
            />
          )}
          {selectedEntry.lo !== undefined && (
            <line
              x1={padL}
              x2={W - padR}
              y1={toY(selectedEntry.lo)}
              y2={toY(selectedEntry.lo)}
              stroke="#D97706"
              strokeWidth={1}
              strokeDasharray="4 3"
            />
          )}
          {selectedEntry.hihi !== undefined && selectedEntry.hihi <= yMax && (
            <line
              x1={padL}
              x2={W - padR}
              y1={toY(selectedEntry.hihi)}
              y2={toY(selectedEntry.hihi)}
              stroke="#DC2626"
              strokeWidth={1}
              strokeDasharray="2 2"
            />
          )}
          {selectedEntry.lolo !== undefined && selectedEntry.lolo >= yMin && (
            <line
              x1={padL}
              x2={W - padR}
              y1={toY(selectedEntry.lolo)}
              y2={toY(selectedEntry.lolo)}
              stroke="#DC2626"
              strokeWidth={1}
              strokeDasharray="2 2"
            />
          )}
          {/* Signal polyline */}
          <polyline
            fill="none"
            stroke="#2563EB"
            strokeWidth={1.5}
            strokeLinejoin="round"
            points={pts.join(' ')}
          />
          {/* Replay scrubber vertical cursor */}
          <line
            x1={cursorX}
            x2={cursorX}
            y1={padT - 2}
            y2={H - padB + 2}
            stroke="#0F172A"
            strokeWidth={1}
            strokeOpacity={0.55}
          />
          {cursorY !== null && (
            <circle
              cx={cursorX}
              cy={cursorY}
              r={3.5}
              fill={liveAlarm === 'normal' ? '#2563EB' : liveAlarm === 'hi' || liveAlarm === 'lo' ? '#D97706' : '#DC2626'}
              stroke="#FFFFFF"
              strokeWidth={1.2}
            />
          )}
        </svg>
        <div className="mt-1 flex items-center justify-between font-mono text-[9.5px] text-piw-inkMuted">
          <span>Min {trendStats.min.toFixed(2)}</span>
          <span>Row #{replayIndex}</span>
          <span>Max {trendStats.max.toFixed(2)}</span>
        </div>
      </div>
    );
  };

  return (
    <aside
      aria-label="Tag Inspector"
      className="flex h-full w-[304px] shrink-0 flex-col border-l border-piw-border bg-piw-surface p-4 text-xs"
    >
      {/* Header */}
      <div className="mb-2.5 flex items-start justify-between border-b border-piw-border pb-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-mono text-[13px] font-bold text-piw-ink">{selectedEntry.tagId}</span>
            {selectedEntry.mappedColumn && (
              <span
                className={`rounded border px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase ${ALARM_BADGE_STYLES[liveAlarm]}`}
              >
                {liveAlarm}
              </span>
            )}
          </div>
          <div className="truncate text-[11px] text-piw-inkMuted">{selectedEntry.description}</div>
          {trendStats?.currentVal !== undefined && (
            <div className="mt-1 font-mono text-[15px] font-bold tabular-nums text-piw-ink">
              {trendStats.currentVal.toFixed(Math.abs(trendStats.currentVal) < 10 ? 3 : 2)}{' '}
              <span className="text-[11px] font-normal text-piw-inkMuted">{selectedEntry.units}</span>
            </div>
          )}
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            onClick={deleteSelectedNode}
            aria-label={`Delete ${selectedEntry.tagId}`}
            title="Delete selected node"
            className="rounded-md p-1.5 text-piw-inkMuted transition-colors hover:bg-piw-critSoft hover:text-piw-crit"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => setSelectedNodeId(null)}
            aria-label="Close tag inspector"
            title="Back to tag list"
            className="rounded-md p-1.5 text-piw-inkMuted transition-colors hover:bg-piw-subtle hover:text-piw-ink"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Drawer Sub-Tabs */}
      <div className="mb-3 grid grid-cols-2 gap-1 rounded-lg bg-piw-canvas p-1 border border-piw-border">
        <button
          type="button"
          onClick={() => setDrawerTab('trend')}
          className={`inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-[11px] font-semibold transition-colors ${
            drawerTab === 'trend'
              ? 'bg-piw-surface text-piw-accent shadow-xs'
              : 'text-piw-inkMuted hover:text-piw-ink'
          }`}
        >
          <TrendingUp className="h-3 w-3" />
          Trend &amp; SPC
        </button>
        <button
          type="button"
          onClick={() => setDrawerTab('config')}
          className={`inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-[11px] font-semibold transition-colors ${
            drawerTab === 'config'
              ? 'bg-piw-surface text-piw-accent shadow-xs'
              : 'text-piw-inkMuted hover:text-piw-ink'
          }`}
        >
          <SlidersHorizontal className="h-3 w-3" />
          Config &amp; Alarms
        </button>
      </div>

      {/* Tab Body */}
      <div className="flex-1 space-y-3 overflow-y-auto pr-0.5">
        {drawerTab === 'trend' ? (
          trendStats ? (
            <>
              {renderSparkline()}

              {/* Telemetry Summary Grid */}
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-md border border-piw-border bg-piw-canvas px-2.5 py-2">
                  <div className="text-[10px] text-piw-inkMuted">Mean (μ)</div>
                  <div className="font-mono text-[12px] font-semibold tabular-nums text-piw-ink">
                    {trendStats.mean.toFixed(2)} {selectedEntry.units}
                  </div>
                </div>
                <div className="rounded-md border border-piw-border bg-piw-canvas px-2.5 py-2">
                  <div className="text-[10px] text-piw-inkMuted">Std Dev (σ)</div>
                  <div className="font-mono text-[12px] font-semibold tabular-nums text-piw-ink">
                    {trendStats.std.toFixed(3)}
                  </div>
                </div>
                <div className="rounded-md border border-piw-border bg-piw-canvas px-2.5 py-2">
                  <div className="text-[10px] text-piw-inkMuted">In-Spec Rate</div>
                  <div
                    className={`font-mono text-[12px] font-semibold tabular-nums ${
                      trendStats.inSpecPct >= 95
                        ? 'text-emerald-700'
                        : trendStats.inSpecPct >= 80
                          ? 'text-amber-700'
                          : 'text-red-700'
                    }`}
                  >
                    {trendStats.inSpecPct.toFixed(1)}%
                  </div>
                </div>
                <div className="rounded-md border border-piw-border bg-piw-canvas px-2.5 py-2">
                  <div className="text-[10px] text-piw-inkMuted">DCS Lo / Hi</div>
                  <div className="font-mono text-[11px] font-semibold tabular-nums text-piw-ink">
                    {selectedEntry.lo ?? '—'} / {selectedEntry.hi ?? '—'}
                  </div>
                </div>
              </div>

              {/* Inline SPC & Capability Card */}
              <div className="rounded-lg border border-piw-border bg-piw-canvas p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-piw-ink">
                    <Activity className="h-3.5 w-3.5 text-piw-accent" />
                    Inline SPC &amp; Capability
                  </span>
                  {inlineCap && (
                    <span
                      className={`font-mono text-[10px] font-semibold ${
                        (inlineCap.cpk ?? 0) >= 1.33 ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      Cpk {(inlineCap.cpk ?? 0).toFixed(2)}
                    </span>
                  )}
                </div>

                {!inlineSpc ? (
                  <button
                    type="button"
                    onClick={handleRunInlineSpc}
                    disabled={spcBusy || !dataset}
                    className="flex w-full items-center justify-center gap-1.5 rounded-md bg-piw-accent px-3 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
                  >
                    {spcBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Activity className="h-3.5 w-3.5" />
                    )}
                    {spcBusy ? 'Computing I-MR & Cpk…' : 'Run Inline I-MR & Capability'}
                  </button>
                ) : (
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                      <div className="rounded border border-piw-border bg-piw-surface px-2 py-1.5">
                        <div className="text-[9.5px] text-piw-inkMuted">OOC Violations</div>
                        <div
                          className={`font-mono font-bold tabular-nums ${
                            inlineSpc.ooc_count > 0 ? 'text-red-700' : 'text-emerald-700'
                          }`}
                        >
                          {inlineSpc.ooc_count}
                        </div>
                      </div>
                      <div className="rounded border border-piw-border bg-piw-surface px-2 py-1.5">
                        <div className="text-[9.5px] text-piw-inkMuted">Cpk / Ppk</div>
                        <div className="font-mono font-bold tabular-nums text-piw-ink">
                          {inlineCap?.cpk !== undefined && inlineCap?.cpk !== null
                            ? inlineCap.cpk.toFixed(2)
                            : '—'}{' '}
                          /{' '}
                          {inlineCap?.ppk !== undefined && inlineCap?.ppk !== null
                            ? inlineCap.ppk.toFixed(2)
                            : '—'}
                        </div>
                      </div>
                      <div className="rounded border border-piw-border bg-piw-surface px-2 py-1.5">
                        <div className="text-[9.5px] text-piw-inkMuted">I-Chart CL</div>
                        <div className="font-mono font-semibold tabular-nums text-piw-ink">
                          {inlineSpc.primary_chart.cl.toFixed(2)}
                        </div>
                      </div>
                      <div className="rounded border border-piw-border bg-piw-surface px-2 py-1.5">
                        <div className="text-[9.5px] text-piw-inkMuted">AD Normality p</div>
                        <div className="font-mono font-semibold tabular-nums text-piw-ink">
                          {inlineCap ? (inlineCap.ad_pvalue < 0.001 ? '<0.001' : inlineCap.ad_pvalue.toFixed(3)) : '—'}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 text-[10.5px] text-piw-inkSecondary">
                      {inlineSpc.ooc_count > 0 ? (
                        <>
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                          <span>
                            {inlineSpc.ooc_count} Nelson Rule alerts detected across {inlineSpc.n_points} points.
                          </span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                          <span>Process is in statistical control across {inlineSpc.n_points} points.</span>
                        </>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={handleRunInlineSpc}
                      disabled={spcBusy}
                      className="w-full rounded-md border border-piw-borderStrong bg-piw-surface py-1 text-[10.5px] font-medium text-piw-inkSecondary hover:bg-piw-subtle"
                    >
                      Refresh Inline SPC
                    </button>
                  </div>
                )}

                {spcError && (
                  <div className="mt-2 rounded border border-red-200 bg-red-50 px-2 py-1 text-[10.5px] text-red-700">
                    {spcError}
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleDeepDiveSpc}
                  className="mt-2.5 flex w-full items-center justify-center gap-1 rounded-md border border-piw-accentBorder bg-piw-accentSoft px-2.5 py-1.5 text-[11px] font-semibold text-piw-accent transition-colors hover:bg-blue-100"
                >
                  Deep-Dive in SPC &amp; Stats
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </>
          ) : (
            <div className="rounded-lg border border-piw-border bg-piw-canvas p-3.5 text-center">
              <div className="mb-1 text-[12px] font-semibold text-piw-ink">No Historian Column Mapped</div>
              <p className="mb-3 text-[11px] text-piw-inkMuted">
                Map a numeric historian column to <span className="font-mono font-semibold">{selectedEntry.tagId}</span> under Config &amp; Alarms to unlock live sparklines and inline SPC.
              </p>
              <button
                type="button"
                onClick={() => setDrawerTab('config')}
                className="rounded-md bg-piw-accent px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-blue-700"
              >
                Open Tag Config
              </button>
            </div>
          )
        ) : (
          /* --- Config & Alarms Tab (Full Original ISA-5.1 Editor Preserved) --- */
          <>
            <div className="space-y-2.5">
              <div>
                <label htmlFor="tag-id-input" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                  Tag ID (ISA-5.1)
                </label>
                <input
                  id="tag-id-input"
                  type="text"
                  value={selectedEntry.tagId}
                  onChange={(e) => updateTagSpec(selectedEntry.tagId, { tagId: e.target.value })}
                  className={`${inputClass} font-mono`}
                />
              </div>

              <div>
                <label htmlFor="tag-desc-input" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                  Description
                </label>
                <input
                  id="tag-desc-input"
                  type="text"
                  value={selectedEntry.description}
                  onChange={(e) => updateTagSpec(selectedEntry.tagId, { description: e.target.value })}
                  className={inputClass}
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="tag-units-input" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                    Units
                  </label>
                  <input
                    id="tag-units-input"
                    type="text"
                    value={selectedEntry.units}
                    onChange={(e) => updateTagSpec(selectedEntry.tagId, { units: e.target.value })}
                    className={`${inputClass} font-mono`}
                  />
                </div>
                <div>
                  <label htmlFor="tag-class-select" className="mb-1 block text-[11px] font-medium text-piw-inkSecondary">
                    ISA Class
                  </label>
                  <select
                    id="tag-class-select"
                    value={selectedEntry.instrumentClass}
                    onChange={(e) =>
                      updateTagSpec(selectedEntry.tagId, {
                        instrumentClass: e.target.value as InstrumentClass,
                      })
                    }
                    className={`${inputClass} font-mono`}
                  >
                    {(['TT', 'LT', 'FT', 'PT', 'AT', 'OP', 'CUSTOM'] as InstrumentClass[]).map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* Dataset Column Mapping */}
            <div className="border-t border-piw-border pt-3">
              <label htmlFor="tag-col-map" className="mb-1.5 block text-[11px] font-semibold text-piw-ink">
                Mapped Dataset Column
              </label>
              {columns.length > 0 ? (
                <select
                  id="tag-col-map"
                  value={selectedEntry.mappedColumn ?? ''}
                  onChange={(e) =>
                    updateTagSpec(selectedEntry.tagId, {
                      mappedColumn: e.target.value || undefined,
                    })
                  }
                  className={`${inputClass} font-mono`}
                >
                  <option value="">Unmapped</option>
                  {columns.map((col) => (
                    <option key={col} value={col}>
                      {col}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id="tag-col-map"
                  type="text"
                  placeholder="e.g. TT-101"
                  value={selectedEntry.mappedColumn ?? ''}
                  onChange={(e) =>
                    updateTagSpec(selectedEntry.tagId, {
                      mappedColumn: e.target.value || undefined,
                    })
                  }
                  className={`${inputClass} font-mono`}
                />
              )}
            </div>

            {/* Operating & Alarm Limits */}
            <div className="border-t border-piw-border pt-3">
              <div className="mb-2 text-[11px] font-semibold text-piw-ink">
                Alarm Limits (DCS Reference)
              </div>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    ['lolo', 'LoLo (Crit)'],
                    ['hihi', 'HiHi (Crit)'],
                    ['lo', 'Lo (Warn)'],
                    ['hi', 'Hi (Warn)'],
                    ['normalMin', 'Normal Min'],
                    ['normalMax', 'Normal Max'],
                  ] as const
                ).map(([field, label]) => (
                  <div key={field}>
                    <label htmlFor={`alarm-${field}`} className="mb-0.5 block text-[10px] text-piw-inkMuted">
                      {label}
                    </label>
                    <input
                      id={`alarm-${field}`}
                      type="number"
                      step="any"
                      value={selectedEntry[field] ?? ''}
                      onChange={(e) =>
                        updateTagSpec(selectedEntry.tagId, { [field]: parseOptNum(e.target.value) })
                      }
                      className="w-full rounded-md border border-piw-borderStrong bg-piw-surface px-2 py-1 font-mono tabular-nums text-[11px] text-piw-ink focus:border-piw-accent focus:outline-none"
                    />
                  </div>
                ))}
              </div>
              {alarmWarnings.length > 0 && (
                <div
                  role="alert"
                  className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[10px] font-medium text-amber-900"
                >
                  Out-of-order alarm bounds: {alarmWarnings.join('; ')}.
                </div>
              )}
            </div>

            {/* Root-Cause Fault Membership */}
            <div className="border-t border-piw-border pt-3">
              <div className="mb-2 text-[11px] font-semibold text-piw-ink">
                Root-Cause Fault Mapping
              </div>
              <div className="space-y-1.5">
                {Object.entries(faultNodeMap).map(([faultName, nodeIds]) => {
                  const checked = nodeIds.includes(selectedEntry.nodeId);
                  return (
                    <label key={faultName} className="flex cursor-pointer items-center gap-2 text-[11px] text-piw-inkSecondary">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? Array.from(new Set([...nodeIds, selectedEntry.nodeId]))
                            : nodeIds.filter((id) => id !== selectedEntry.nodeId);
                          setFaultNodeMap(faultName, next);
                        }}
                        className="h-3.5 w-3.5 rounded border-piw-borderStrong accent-piw-accent"
                      />
                      <span className="truncate font-mono">{faultName.replace(/_/g, ' ')}</span>
                    </label>
                  );
                })}
              </div>
              <div className="mt-2.5 text-[10px] text-piw-inkMuted tabular-nums">
                Canvas nodes: {nodeCount}
              </div>
            </div>
          </>
        )}
      </div>
    </aside>
  );
};
