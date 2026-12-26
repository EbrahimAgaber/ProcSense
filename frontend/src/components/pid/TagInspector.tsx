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
import { convertMeasurementToSystem } from '../../utils/unitConversion';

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
  bad_quality: 'bg-violet-50 text-violet-900 border-violet-400 border-dashed',
};

const ALARM_DOT_STYLES: Record<string, string> = {
  normal: 'bg-emerald-500',
  lo: 'bg-amber-500',
  hi: 'bg-amber-500',
  lolo: 'bg-red-600',
  hihi: 'bg-red-600',
  bad_quality: 'bg-violet-600',
};

export const TagInspector: React.FC = () => {
  const selectedNodeId = useWorkbenchStore((s) => s.selectedNodeId);
  const setSelectedNodeId = useWorkbenchStore((s) => s.setSelectedNodeId);
  const tagRegistry = useWorkbenchStore((s) => s.tagRegistry);
  const dataset = useWorkbenchStore((s) => s.dataset);
  const replayRows = useWorkbenchStore((s) => s.replayRows);
  const replayIndex = useWorkbenchStore((s) => s.replayIndex);
  const setReplayIndex = useWorkbenchStore((s) => s.setReplayIndex);
  const monitorMode = useWorkbenchStore((s) => s.monitorMode);
  const liveBuffer = useWorkbenchStore((s) => s.liveBuffer);
  const liveLatestTick = useWorkbenchStore((s) => s.liveLatestTick);
  const sheets = useWorkbenchStore((s) => s.sheets);
  const activeSheetId = useWorkbenchStore((s) => s.activeSheetId);
  const setActiveSheet = useWorkbenchStore((s) => s.setActiveSheet);
  const updateTagSpec = useWorkbenchStore((s) => s.updateTagSpec);
  const updateNodeFailSafe = useWorkbenchStore((s) => s.updateNodeFailSafe);
  const deleteSelectedNode = useWorkbenchStore((s) => s.deleteSelectedNode);
  const faultNodeMap = useWorkbenchStore((s) => s.faultNodeMap);
  const setFaultNodeMap = useWorkbenchStore((s) => s.setFaultNodeMap);
  const nodes = useWorkbenchStore((s) => s.nodes);
  const nodeCount = nodes.length;
  const selectedNode = nodes.find((n) => n.id === selectedNodeId);
  const setActiveModule = useWorkbenchStore((s) => s.setActiveModule);
  const setFocusedSpcColumn = useWorkbenchStore((s) => s.setFocusedSpcColumn);
  const setSpcResult = useWorkbenchStore((s) => s.setSpcResult);
  const setCapabilityResult = useWorkbenchStore((s) => s.setCapabilityResult);
  const unitSystem = useWorkbenchStore((s) => s.unitSystem);
  const syncedCursorEnabled = useWorkbenchStore((s) => s.syncedCursorEnabled);

  const isLiveMode = monitorMode === 'live' && Boolean(liveLatestTick || liveBuffer.length > 0);
  const activeRows = isLiveMode ? liveBuffer : replayRows;
  const activeIdx = isLiveMode ? Math.max(0, liveBuffer.length - 1) : replayIndex;

  const selectTagAndSheet = (nodeId: string) => {
    const ownerSheet = sheets.find((sh) => sh.nodes.some((n) => n.id === nodeId));
    if (ownerSheet && ownerSheet.id !== activeSheetId) {
      setActiveSheet(ownerSheet.id);
    }
    setSelectedNodeId(nodeId);
  };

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
    const hasCol = Boolean(selectedEntry?.mappedColumn || (isLiveMode && selectedEntry && liveLatestTick?.tags && selectedEntry.tagId in liveLatestTick.tags));
    if (hasCol && activeRows.length > 0) {
      setDrawerTab('trend');
    } else {
      setDrawerTab('config');
    }
  }, [selectedEntry?.nodeId, selectedEntry?.mappedColumn, activeRows.length, isLiveMode, liveLatestTick, selectedEntry]);

  // Compute live trend telemetry & decimated sparkline geometry for the selected mapped tag
  const trendStats = useMemo<TagTrendStats | null>(() => {
    if (!selectedEntry || activeRows.length === 0) return null;
    const col =
      selectedEntry.mappedColumn ??
      (isLiveMode && liveLatestTick?.tags && selectedEntry.tagId in liveLatestTick.tags
        ? selectedEntry.tagId
        : undefined);
    if (!col) return null;
    const values: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i < activeRows.length; i++) {
      const raw = activeRows[i]?.[col];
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

    const curRaw = isLiveMode ? liveLatestTick?.tags?.[col] ?? activeRows[activeIdx]?.[col] : activeRows[activeIdx]?.[col];
    const currentVal =
      curRaw !== null && curRaw !== undefined && curRaw !== '' && Number.isFinite(Number(curRaw))
        ? Number(curRaw)
        : undefined;

    return { values, indices, mean, std, min, max, inSpecPct, ucl, lcl, currentVal };
  }, [selectedEntry, activeRows, activeIdx, isLiveMode, liveLatestTick]);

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
    const curRow = isLiveMode ? liveLatestTick?.tags : replayRows[replayIndex];
    return (
      <aside
        aria-label="Tag Inspector"
        className="flex h-full w-[296px] shrink-0 flex-col border-l border-piw-border bg-piw-surface p-4 text-xs"
      >
        <div className="mb-1 flex items-center justify-between">
          <div className="text-[13px] font-semibold text-slate-900">Flowsheet Tags</div>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-medium text-slate-600">
            {Object.keys(tagRegistry).length}
          </span>
        </div>
        <p className="mb-3 text-[11px] leading-relaxed text-slate-500">
          Click any equipment or sensor on the canvas to view its live chart, normal range, and alarm settings.
        </p>

        <div className="mb-1 flex items-center justify-between border-t border-slate-100 pt-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          <span>Tag</span>
          <span>{isLiveMode ? 'Live Stream' : 'Live Reading'}</span>
        </div>

        <div className="flex-1 divide-y divide-piw-border overflow-y-auto pr-0.5">
          {Object.values(tagRegistry).map((spec) => {
            const colKey =
              spec.mappedColumn ?? (isLiveMode && curRow && spec.tagId in curRow ? spec.tagId : undefined);
            const raw = colKey && curRow ? curRow[colKey] : undefined;
            const num =
              raw !== undefined && raw !== null && raw !== '' && Number.isFinite(Number(raw))
                ? Number(raw)
                : undefined;
            const alarm = colKey ? evaluateAlarm(num, spec) : 'normal';
            const displayMeas =
              num !== undefined
                ? convertMeasurementToSystem(num, spec.units, unitSystem)
                : null;
            return (
              <button
                key={spec.tagId}
                onClick={() => selectTagAndSheet(spec.nodeId)}
                className="flex w-full items-center justify-between px-1.5 py-2 text-left transition-colors hover:bg-piw-canvas"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      colKey ? ALARM_DOT_STYLES[alarm] : 'bg-slate-300'
                    }`}
                  />
                  <div className="min-w-0">
                    <div className="font-mono text-[11px] font-semibold text-piw-ink">{spec.tagId}</div>
                    <div className="truncate text-[10px] text-piw-inkMuted">{spec.description}</div>
                  </div>
                </div>
                <div className="pl-2 text-right font-mono tabular-nums">
                  {displayMeas !== null && displayMeas.value !== null ? (
                    <>
                      <div className="text-[11px] font-semibold text-piw-ink">
                        {displayMeas.value.toFixed(Math.abs(displayMeas.value) < 10 ? 2 : 1)}{' '}
                        <span className="text-[10px] font-normal text-piw-inkMuted">{displayMeas.unit}</span>
                      </div>
                      <div className="text-[10px] text-piw-accent">{colKey}</div>
                    </>
                  ) : (
                    <span
                      className={`text-[11px] ${
                        colKey ? 'text-piw-accent' : 'text-piw-inkMuted'
                      }`}
                    >
                      {colKey || 'unmapped'}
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
  const liveAlarm = selectedEntry.mappedColumn
    ? evaluateAlarm(trendStats?.currentVal, selectedEntry)
    : 'normal';
  const showFaceplate =
    selectedEntry.kind === 'controller' ||
    selectedEntry.kind === 'sensor' ||
    selectedEntry.kind === 'valve';

  const renderIsa101Faceplate = () => {
    if (!showFaceplate) return null;
    const isOpTag = selectedEntry.kind === 'controller' || selectedEntry.kind === 'valve';
    const scaleMin =
      selectedEntry.lolo ??
      selectedEntry.lo ??
      selectedEntry.normalMin ??
      (isOpTag ? 0 : trendStats?.min ?? 0);
    const scaleMax =
      selectedEntry.hihi ??
      selectedEntry.hi ??
      selectedEntry.normalMax ??
      (isOpTag ? 100 : trendStats?.max ?? 100);
    const span = Math.max(scaleMax - scaleMin, 1e-6);
    const toPct = (v: number) => Math.max(0, Math.min(100, ((v - scaleMin) / span) * 100));
    const curVal = trendStats?.currentVal;
    const curPct = curVal !== undefined ? toPct(curVal) : null;
    const normLoPct =
      selectedEntry.lo !== undefined
        ? toPct(selectedEntry.lo)
        : selectedEntry.normalMin !== undefined
          ? toPct(selectedEntry.normalMin)
          : 15;
    const normHiPct =
      selectedEntry.hi !== undefined
        ? toPct(selectedEntry.hi)
        : selectedEntry.normalMax !== undefined
          ? toPct(selectedEntry.normalMax)
          : 85;

    return (
      <div className="mb-2.5 rounded-lg bg-slate-50 px-2.5 py-2">
        <div className="mb-1 flex items-center justify-between text-[10px]">
          <span className="font-medium text-slate-500">
            {isOpTag ? 'Valve / Control Output' : 'Operating Range'}
            {selectedEntry.kind === 'valve' && selectedNode?.data.failSafe
              ? ` · ${selectedNode.data.failSafe}`
              : ''}
          </span>
          <span className="font-mono tabular-nums text-slate-500">
            {(() => {
              const loConv = convertMeasurementToSystem(scaleMin, selectedEntry.units, unitSystem);
              const hiConv = convertMeasurementToSystem(scaleMax, selectedEntry.units, unitSystem);
              const loVal = loConv.value ?? scaleMin;
              const hiVal = hiConv.value ?? scaleMax;
              return `${loVal.toFixed(1)} – ${hiVal.toFixed(1)} ${hiConv.unit}`;
            })()}
          </span>
        </div>

        {liveAlarm === 'bad_quality' && (
          <div
            role="alert"
            className="mb-1.5 rounded border border-dashed border-violet-400 bg-violet-50 px-2 py-1 text-[10px] font-semibold text-violet-900"
          >
            Bad signal quality — missing sensor reading
          </div>
        )}

        {/* Calm ISA-101 range gauge */}
        <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-slate-200/80">
          {/* Normal operating band */}
          <div
            className="absolute inset-y-0 bg-emerald-500/30"
            style={{
              left: `${Math.min(normLoPct, normHiPct)}%`,
              width: `${Math.max(2, Math.abs(normHiPct - normLoPct))}%`,
            }}
          />
          {selectedEntry.lo !== undefined && (
            <div
              className="absolute inset-y-0 w-[1.5px] bg-amber-500"
              style={{ left: `${toPct(selectedEntry.lo)}%` }}
              title={`Lo: ${selectedEntry.lo}`}
            />
          )}
          {selectedEntry.hi !== undefined && (
            <div
              className="absolute inset-y-0 w-[1.5px] bg-amber-500"
              style={{ left: `${toPct(selectedEntry.hi)}%` }}
              title={`Hi: ${selectedEntry.hi}`}
            />
          )}
          {selectedEntry.lolo !== undefined && (
            <div
              className="absolute inset-y-0 w-[2px] bg-red-600"
              style={{ left: `${toPct(selectedEntry.lolo)}%` }}
              title={`LoLo: ${selectedEntry.lolo}`}
            />
          )}
          {selectedEntry.hihi !== undefined && (
            <div
              className="absolute inset-y-0 w-[2px] bg-red-600"
              style={{ left: `${toPct(selectedEntry.hihi)}%` }}
              title={`HiHi: ${selectedEntry.hihi}`}
            />
          )}
          {curPct !== null && (
            <div
              className={`absolute top-0 bottom-0 w-2 -translate-x-1/2 rounded-full ring-2 ring-white ${
                liveAlarm === 'hihi' || liveAlarm === 'lolo'
                  ? 'bg-red-600'
                  : liveAlarm === 'hi' || liveAlarm === 'lo'
                    ? 'bg-amber-600'
                    : 'bg-slate-900'
              }`}
              style={{ left: `${curPct}%` }}
            />
          )}
        </div>
      </div>
    );
  };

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
          {syncedCursorEnabled && (
            <line
              x1={cursorX}
              x2={cursorX}
              y1={padT - 2}
              y2={H - padB + 2}
              stroke="#2563EB"
              strokeWidth={1.3}
              strokeDasharray="2 2"
              strokeOpacity={0.85}
            />
          )}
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
      className="flex h-full w-[296px] shrink-0 flex-col border-l border-slate-200/80 bg-white px-3.5 py-3 text-xs"
    >
      {/* Compact High-Craft Header */}
      <div className="mb-2.5 flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-[13.5px] font-bold text-slate-900">{selectedEntry.tagId}</span>
            {selectedEntry.mappedColumn && (
              <span
                className={`rounded-full border px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase leading-none ${ALARM_BADGE_STYLES[liveAlarm]}`}
              >
                {liveAlarm.replace('_', ' ')}
              </span>
            )}
          </div>
          <div className="mt-0.5 truncate text-[11px] text-slate-500">{selectedEntry.description}</div>
        </div>

        <div className="flex items-start gap-1 shrink-0">
          {trendStats?.currentVal !== undefined && (() => {
            const curConv = convertMeasurementToSystem(
              trendStats.currentVal,
              selectedEntry.units,
              unitSystem
            );
            const curNum = curConv.value ?? trendStats.currentVal;
            return (
              <div className="pr-1 text-right font-mono tabular-nums leading-tight">
                <div className="text-[14px] font-bold text-slate-900">
                  {curNum.toFixed(Math.abs(curNum) < 10 ? 3 : 2)}
                </div>
                <div className="text-[9.5px] text-slate-400">{curConv.unit}</div>
              </div>
            );
          })()}
          <button
            onClick={deleteSelectedNode}
            aria-label={`Delete ${selectedEntry.tagId}`}
            title="Delete selected symbol"
            className="rounded-md p-1 text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => setSelectedNodeId(null)}
            aria-label="Close inspector"
            title="Back to tag list"
            className="rounded-md p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Sleek Operating Range Gauge */}
      {renderIsa101Faceplate()}

      {/* Clean Segmented Tabs */}
      <div className="mb-2.5 grid grid-cols-2 gap-0.5 rounded-lg bg-slate-100 p-0.5">
        <button
          type="button"
          onClick={() => setDrawerTab('trend')}
          className={`inline-flex items-center justify-center gap-1.5 rounded-md py-1 text-[11px] font-semibold transition-colors ${
            drawerTab === 'trend'
              ? 'bg-white text-piw-accent shadow-xs'
              : 'text-slate-500 hover:text-slate-800'
          }`}
        >
          <TrendingUp className="h-3 w-3" />
          Live Trend
        </button>
        <button
          type="button"
          onClick={() => setDrawerTab('config')}
          className={`inline-flex items-center justify-center gap-1.5 rounded-md py-1 text-[11px] font-semibold transition-colors ${
            drawerTab === 'config'
              ? 'bg-white text-piw-accent shadow-xs'
              : 'text-slate-500 hover:text-slate-800'
          }`}
        >
          <SlidersHorizontal className="h-3 w-3" />
          Settings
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
                    {(() => {
                      const mConv = convertMeasurementToSystem(
                        trendStats.mean,
                        selectedEntry.units,
                        unitSystem
                      );
                      const mNum = mConv.value ?? trendStats.mean;
                      return `${mNum.toFixed(2)} ${mConv.unit}`;
                    })()}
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

            {/* Off-Page Connector / Stream Flag Configuration */}
            {(selectedEntry.kind === 'offPageConnector' || selectedEntry.kind === 'streamFlag') &&
              selectedNode && (
                <div className="border-t border-piw-border pt-3 space-y-2">
                  <div className="text-[11px] font-semibold text-piw-ink">
                    {selectedEntry.kind === 'offPageConnector'
                      ? 'Cross-Sheet Connector Link'
                      : 'PFD Stream Flag'}
                  </div>
                  <div>
                    <label className="mb-1 block text-[10.5px] font-medium text-piw-inkSecondary">
                      Stream Number (e.g. S-103)
                    </label>
                    <input
                      type="text"
                      value={selectedNode.data.streamNo ?? ''}
                      onChange={(e) =>
                        useWorkbenchStore
                          .getState()
                          .updateNodeConnectorLink(selectedNode.id, { streamNo: e.target.value })
                      }
                      placeholder="S-103"
                      className={`${inputClass} font-mono`}
                    />
                  </div>
                  {selectedEntry.kind === 'offPageConnector' && (
                    <>
                      <div>
                        <label className="mb-1 block text-[10.5px] font-medium text-piw-inkSecondary">
                          Direction
                        </label>
                        <select
                          value={selectedNode.data.connectorDirection ?? 'to'}
                          onChange={(e) =>
                            useWorkbenchStore
                              .getState()
                              .updateNodeConnectorLink(selectedNode.id, {
                                connectorDirection: e.target.value as 'to' | 'from',
                              })
                          }
                          className={inputClass}
                        >
                          <option value="to">TO Sheet (Outgoing)</option>
                          <option value="from">FROM Sheet (Incoming)</option>
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-[10.5px] font-medium text-piw-inkSecondary">
                          Linked Plant Sheet
                        </label>
                        <select
                          value={selectedNode.data.linkedSheetId ?? ''}
                          onChange={(e) =>
                            useWorkbenchStore
                              .getState()
                              .updateNodeConnectorLink(selectedNode.id, {
                                linkedSheetId: e.target.value || undefined,
                              })
                          }
                          className={inputClass}
                        >
                          <option value="">None</option>
                          {useWorkbenchStore
                            .getState()
                            .sheets.map((sh) => (
                              <option key={sh.id} value={sh.id}>
                                {sh.titleBlock.drawingNumber} — {sh.name}
                              </option>
                            ))}
                        </select>
                      </div>
                    </>
                  )}
                </div>
              )}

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
                    ['deadband', 'Alarm Deadband'],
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
                {selectedEntry.kind === 'valve' && (
                  <div>
                    <label htmlFor="valve-failsafe-select" className="mb-0.5 block text-[10px] text-piw-inkMuted">
                      Valve Fail-Safe
                    </label>
                    <select
                      id="valve-failsafe-select"
                      value={selectedNode?.data.failSafe ?? ''}
                      onChange={(e) =>
                        updateNodeFailSafe(
                          selectedEntry.nodeId,
                          (e.target.value || undefined) as 'FC' | 'FO' | 'FL' | undefined
                        )
                      }
                      className="w-full rounded-md border border-piw-borderStrong bg-piw-surface px-2 py-1 font-mono text-[11px] text-piw-ink focus:border-piw-accent focus:outline-none"
                    >
                      <option value="">None</option>
                      <option value="FC">FC (Fail Close)</option>
                      <option value="FO">FO (Fail Open)</option>
                      <option value="FL">FL (Fail Last)</option>
                    </select>
                  </div>
                )}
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
