import React, { useMemo } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { computeLiveOverlays, useWorkbenchStore, type LiveNodeOverlay } from '../../store/useWorkbenchStore';
import type { PIDNode } from '../../types';

function useNodeLiveStatus(nodeId: string): { overlay?: LiveNodeOverlay; isBlueprint: boolean } {
  const canvasTheme = useWorkbenchStore((s) => s.canvasTheme);
  const replayRows = useWorkbenchStore((s) => s.replayRows);
  const replayIndex = useWorkbenchStore((s) => s.replayIndex);
  const tagRegistry = useWorkbenchStore((s) => s.tagRegistry);
  const edges = useWorkbenchStore((s) => s.edges);
  const faultNodeMap = useWorkbenchStore((s) => s.faultNodeMap);
  const pcaContribution = useWorkbenchStore((s) => s.pcaContribution);
  const supervisedResult = useWorkbenchStore((s) => s.supervisedResult);

  const overlay = useMemo(() => {
    if (replayRows.length === 0) return undefined;
    const all = computeLiveOverlays({
      replayRows,
      replayIndex,
      tagRegistry,
      edges,
      faultNodeMap,
      pcaContribution,
      supervisedResult,
    } as Parameters<typeof computeLiveOverlays>[0]);
    return all[nodeId];
  }, [replayRows, replayIndex, tagRegistry, edges, faultNodeMap, pcaContribution, supervisedResult, nodeId]);

  return { overlay, isBlueprint: canvasTheme === 'blueprint' };
}

function getStatusClasses(overlay: LiveNodeOverlay | undefined, isBlueprint: boolean, selected: boolean) {
  const isCritical = overlay?.alarm === 'hihi' || overlay?.alarm === 'lolo' || overlay?.isRootCause;
  const isWarning = !isCritical && (overlay?.alarm === 'hi' || overlay?.alarm === 'lo' || overlay?.isPropagated);

  let ring = selected
    ? 'border-piw-accent ring-2 ring-blue-500/30'
    : isBlueprint
      ? 'border-slate-300'
      : 'border-slate-600';

  let stroke = isBlueprint ? '#1E293B' : '#CBD5E1';
  let fill = isBlueprint ? '#FFFFFF' : '#1E293B';
  let pulseClass = '';

  if (isCritical) {
    ring = 'border-red-600 ring-2 ring-red-500/25';
    stroke = '#B91C1C';
    fill = isBlueprint ? '#FEF2F2' : '#3B151B';
    pulseClass = 'alarm-pulse';
  } else if (isWarning) {
    ring = 'border-amber-600 ring-2 ring-amber-500/20';
    stroke = '#B45309';
    fill = isBlueprint ? '#FFFBEB' : '#352611';
    pulseClass = 'warn-pulse';
  }

  return { ring, stroke, fill, pulseClass, isCritical, isWarning };
}

const AlarmBadge: React.FC<{ overlay?: LiveNodeOverlay }> = ({ overlay }) => {
  if (!overlay) return null;
  if (overlay.isRootCause) {
    return (
      <div className="absolute -top-4 left-1/2 -translate-x-1/2 whitespace-nowrap rounded border border-red-200 bg-red-600 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-wide text-white shadow-xs">
        ✖ {overlay.faultReason || 'Root Cause'}
      </div>
    );
  }
  if (overlay.alarm !== 'normal') {
    const isHigh = overlay.alarm === 'hihi' || overlay.alarm === 'lolo';
    return (
      <div
        className={`absolute -top-3.5 right-0 whitespace-nowrap rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase shadow-xs ${
          isHigh
            ? 'bg-red-600 text-white'
            : 'border border-amber-300 bg-amber-100 text-amber-900'
        }`}
      >
        {isHigh ? '✖ ' : '▲ '}
        {overlay.alarm}
      </div>
    );
  }
  if (overlay.isPropagated) {
    return (
      <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-mono text-[8px] font-semibold uppercase text-amber-900 shadow-xs">
        ▲ Impact
      </div>
    );
  }
  return null;
};

function splitTagId(tagId: string): [string, string] {
  const idx = tagId.indexOf('-');
  if (idx === -1) return [tagId, ''];
  return [tagId.slice(0, idx), tagId.slice(idx + 1)];
}

const PortHandles: React.FC = () => (
  <>
    <Handle type="target" position={Position.Left} id="left" className="!h-2.5 !w-2.5 !border-2 !border-white !bg-[#0369a1]" />
    <Handle type="source" position={Position.Right} id="right" className="!h-2.5 !w-2.5 !border-2 !border-white !bg-[#0369a1]" />
    <Handle type="source" position={Position.Top} id="top" className="!h-2 !w-2 !border !border-white !bg-[#b45309]" />
    <Handle
      type="target"
      position={Position.Bottom}
      id="bottom"
      style={{ left: '38%' }}
      className="!h-2 !w-2 !border !border-white !bg-[#0369a1]"
    />
    <Handle
      type="source"
      position={Position.Bottom}
      id="bottom-out"
      style={{ left: '62%' }}
      className="!h-2 !w-2 !border !border-white !bg-[#b45309]"
    />
  </>
);

function useVesselLevelPct(nodeId: string): number | undefined {
  const replayRows = useWorkbenchStore((s) => s.replayRows);
  const replayIndex = useWorkbenchStore((s) => s.replayIndex);
  const tagRegistry = useWorkbenchStore((s) => s.tagRegistry);
  const edges = useWorkbenchStore((s) => s.edges);

  return useMemo(() => {
    const row = replayRows[replayIndex];
    if (!row) return undefined;

    const readNumeric = (col: string | undefined): number | undefined => {
      if (!col) return undefined;
      const raw = row[col];
      if (raw === undefined || raw === null) return undefined;
      const num = Number(raw);
      if (Number.isNaN(num)) return undefined;
      return Math.max(0, Math.min(100, num));
    };

    const isLevelSpec = (spec: (typeof tagRegistry)[string]) =>
      spec.instrumentClass === 'LT' || spec.tagId.toUpperCase().startsWith('LT');

    // 1. Check if the vessel node itself has a mapped level tag
    for (const spec of Object.values(tagRegistry)) {
      if (spec.nodeId === nodeId && isLevelSpec(spec)) {
        const v = readNumeric(spec.mappedColumn);
        if (v !== undefined) return v;
      }
    }

    // 2. Check directly connected LT sensor nodes
    const connectedIds = new Set<string>();
    for (const e of edges) {
      if (e.source === nodeId) connectedIds.add(e.target);
      if (e.target === nodeId) connectedIds.add(e.source);
    }
    for (const spec of Object.values(tagRegistry)) {
      if (connectedIds.has(spec.nodeId) && isLevelSpec(spec)) {
        const v = readNumeric(spec.mappedColumn);
        if (v !== undefined) return v;
      }
    }

    // 3. Fallback: any mapped LT tag in the registry
    for (const spec of Object.values(tagRegistry)) {
      if (isLevelSpec(spec)) {
        const v = readNumeric(spec.mappedColumn);
        if (v !== undefined) return v;
      }
    }

    return undefined;
  }, [replayRows, replayIndex, tagRegistry, edges, nodeId]);
}

export const CSTRNode: React.FC<NodeProps<PIDNode>> = ({ id, data, selected }) => {
  const { overlay, isBlueprint } = useNodeLiveStatus(id);
  const { ring, stroke, fill, pulseClass } = getStatusClasses(overlay, isBlueprint, Boolean(selected));
  const levelPct = useVesselLevelPct(id);
  const fillFraction = (levelPct ?? 55) / 100;
  const clipId = `cstr-liquid-clip-${id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;

  return (
    <div
      className={`relative flex flex-col items-center rounded-xl border px-3 py-2 transition-colors ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="88" height="96" viewBox="0 0 88 96">
        <defs>
          <clipPath id={clipId}>
            <path d="M 20 26 Q 20 16 44 16 Q 68 16 68 26 L 68 68 Q 68 78 44 78 Q 20 78 20 68 Z" />
          </clipPath>
        </defs>
        <path
          d="M 10 38 L 10 74 Q 10 88 44 88 Q 78 88 78 74 L 78 38"
          fill="none"
          stroke={isBlueprint ? '#0369a1' : '#38bdf8'}
          strokeWidth="2.2"
          strokeDasharray="4 2"
        />
        <path
          d="M 18 26 Q 18 14 44 14 Q 70 14 70 26 L 70 68 Q 70 80 44 80 Q 18 80 18 68 Z"
          fill={fill}
          stroke={stroke}
          strokeWidth="2.2"
        />
        <g clipPath={`url(#${clipId})`}>
          <rect
            x="18"
            y="16"
            width="52"
            height="62"
            fill={isBlueprint ? 'rgba(14, 116, 144, 0.22)' : 'rgba(56, 189, 248, 0.28)'}
            style={{
              transform: `scaleY(${fillFraction})`,
              transformOrigin: '18px 78px',
              transition: 'transform 300ms ease-out',
            }}
          />
        </g>
        <rect x="38" y="2" width="12" height="10" rx="2" fill={stroke} />
        <line x1="44" y1="12" x2="44" y2="62" stroke={stroke} strokeWidth="2" />
        <ellipse cx="35" cy="62" rx="9" ry="3.5" fill="none" stroke={stroke} strokeWidth="1.9" />
        <ellipse cx="53" cy="62" rx="9" ry="3.5" fill="none" stroke={stroke} strokeWidth="1.9" />
      </svg>
      <div className="mt-0.5 text-center leading-tight">
        <div className="font-mono text-xs font-semibold">{data.tagId}</div>
        <div className={`text-[10px] ${isBlueprint ? 'text-slate-500' : 'text-slate-400'}`}>
          {levelPct !== undefined ? `${data.label} · ${levelPct.toFixed(0)}%` : data.label}
        </div>
      </div>
    </div>
  );
};

export const ColumnNode: React.FC<NodeProps<PIDNode>> = ({ id, data, selected }) => {
  const { overlay, isBlueprint } = useNodeLiveStatus(id);
  const { ring, stroke, fill, pulseClass } = getStatusClasses(overlay, isBlueprint, Boolean(selected));

  return (
    <div
      className={`relative flex flex-col items-center rounded-xl border px-3 py-2 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="56" height="118" viewBox="0 0 56 118">
        <rect x="12" y="10" width="32" height="98" rx="16" fill={fill} stroke={stroke} strokeWidth="2.2" />
        {[28, 42, 56, 70, 84].map((y) => (
          <line key={y} x1="15" y1={y} x2="41" y2={y} stroke={stroke} strokeWidth="1.5" strokeDasharray="5 3" />
        ))}
      </svg>
      <div className="mt-1 text-center leading-tight">
        <div className="font-mono text-xs font-semibold">{data.tagId}</div>
        <div className={`text-[10px] ${isBlueprint ? 'text-slate-500' : 'text-slate-400'}`}>{data.label}</div>
      </div>
    </div>
  );
};

export const HeatExchangerNode: React.FC<NodeProps<PIDNode>> = ({ id, data, selected }) => {
  const { overlay, isBlueprint } = useNodeLiveStatus(id);
  const { ring, stroke, fill, pulseClass } = getStatusClasses(overlay, isBlueprint, Boolean(selected));

  return (
    <div
      className={`relative flex flex-col items-center rounded-xl border px-2.5 py-2 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="64" height="64" viewBox="0 0 64 64">
        <circle cx="32" cy="32" r="24" fill={fill} stroke={stroke} strokeWidth="2.2" />
        <polyline
          points="8,32 22,32 27,20 37,44 42,32 56,32"
          fill="none"
          stroke={isBlueprint ? '#0369a1' : '#38bdf8'}
          strokeWidth="2.2"
        />
      </svg>
      <div className="mt-0.5 text-center leading-tight">
        <div className="font-mono text-xs font-semibold">{data.tagId}</div>
        <div className={`text-[10px] ${isBlueprint ? 'text-slate-500' : 'text-slate-400'}`}>{data.label}</div>
      </div>
    </div>
  );
};

export const PumpNode: React.FC<NodeProps<PIDNode>> = ({ id, data, selected }) => {
  const { overlay, isBlueprint } = useNodeLiveStatus(id);
  const { ring, stroke, fill, pulseClass } = getStatusClasses(overlay, isBlueprint, Boolean(selected));

  return (
    <div
      className={`relative flex flex-col items-center rounded-xl border px-2.5 py-2 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="62" height="54" viewBox="0 0 62 54">
        <circle cx="28" cy="28" r="18" fill={fill} stroke={stroke} strokeWidth="2.2" />
        <line x1="28" y1="10" x2="54" y2="10" stroke={stroke} strokeWidth="2.4" />
        <polygon points="22,20 38,28 22,36" fill="none" stroke={stroke} strokeWidth="1.9" />
        <line x1="14" y1="48" x2="42" y2="48" stroke={stroke} strokeWidth="2" />
      </svg>
      <div className="mt-0.5 text-center leading-tight">
        <div className="font-mono text-xs font-semibold">{data.tagId}</div>
        <div className={`text-[10px] ${isBlueprint ? 'text-slate-500' : 'text-slate-400'}`}>{data.label}</div>
      </div>
    </div>
  );
};

export const TankNode: React.FC<NodeProps<PIDNode>> = ({ id, data, selected }) => {
  const { overlay, isBlueprint } = useNodeLiveStatus(id);
  const { ring, stroke, fill, pulseClass } = getStatusClasses(overlay, isBlueprint, Boolean(selected));
  const levelPct = useVesselLevelPct(id);
  const fillFraction = (levelPct ?? 54) / 100;
  const clipId = `tank-liquid-clip-${id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;

  return (
    <div
      className={`relative flex flex-col items-center rounded-xl border px-2.5 py-2 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="68" height="72" viewBox="0 0 68 72">
        <defs>
          <clipPath id={clipId}>
            <rect x="12" y="12" width="44" height="48" rx="4" />
          </clipPath>
        </defs>
        <rect x="10" y="10" width="48" height="52" rx="6" fill={fill} stroke={stroke} strokeWidth="2.2" />
        <g clipPath={`url(#${clipId})`}>
          <rect
            x="12"
            y="12"
            width="44"
            height="48"
            fill={isBlueprint ? 'rgba(14, 116, 144, 0.22)' : 'rgba(56, 189, 248, 0.28)'}
            style={{
              transform: `scaleY(${fillFraction})`,
              transformOrigin: '12px 60px',
              transition: 'transform 300ms ease-out',
            }}
          />
        </g>
      </svg>
      <div className="mt-0.5 text-center leading-tight">
        <div className="font-mono text-xs font-semibold">{data.tagId}</div>
        <div className={`text-[10px] ${isBlueprint ? 'text-slate-500' : 'text-slate-400'}`}>
          {levelPct !== undefined ? `${data.label} · ${levelPct.toFixed(0)}%` : data.label}
        </div>
      </div>
    </div>
  );
};

export const ValveNode: React.FC<NodeProps<PIDNode>> = ({ id, data, selected }) => {
  const { overlay, isBlueprint } = useNodeLiveStatus(id);
  const { ring, stroke, fill, pulseClass } = getStatusClasses(overlay, isBlueprint, Boolean(selected));

  return (
    <div
      className={`relative flex flex-col items-center rounded-lg border px-2 py-1.5 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="58" height="46" viewBox="0 0 58 46">
        <path d="M 19 14 A 10 9 0 0 1 39 14 Z" fill={fill} stroke={stroke} strokeWidth="1.9" />
        <line x1="29" y1="14" x2="29" y2="28" stroke={stroke} strokeWidth="1.9" />
        <polygon points="8,18 29,29 8,40" fill={fill} stroke={stroke} strokeWidth="2" />
        <polygon points="50,18 29,29 50,40" fill={fill} stroke={stroke} strokeWidth="2" />
      </svg>
      <div className="text-center leading-tight">
        <div className="font-mono text-[11px] font-semibold">{data.tagId}</div>
        {overlay?.value !== undefined ? (
          <div className={`font-mono tabular-nums text-[10px] font-semibold ${isBlueprint ? 'text-piw-accent' : 'text-sky-300'}`}>
            OP {overlay.value.toFixed(1)}%
          </div>
        ) : (
          <div className={`text-[9px] ${isBlueprint ? 'text-slate-500' : 'text-slate-400'}`}>{data.label}</div>
        )}
      </div>
    </div>
  );
};

export const SensorBubbleNode: React.FC<NodeProps<PIDNode>> = ({ id, data, selected }) => {
  const { overlay, isBlueprint } = useNodeLiveStatus(id);
  const { ring, stroke, fill, pulseClass, isCritical, isWarning } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected)
  );

  const [prefix, num] = splitTagId(data.tagId);
  const heatPct = Math.round((overlay?.pcaHeat ?? 0) * 100);

  return (
    <div className="relative flex flex-col items-center">
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <div
        className={`flex h-[62px] w-[62px] flex-col items-center justify-center rounded-full border-2 shadow-card transition-colors ${ring} ${pulseClass}`}
        style={{
          backgroundColor: fill,
          borderColor: isCritical ? '#B91C1C' : isWarning ? '#B45309' : selected ? '#1D4ED8' : stroke,
        }}
      >
        <span className={`font-mono text-[11px] font-semibold leading-none ${isBlueprint ? 'text-slate-900' : 'text-slate-100'}`}>
          {prefix}
        </span>
        <div className={`my-0.5 h-[1px] w-9 ${isBlueprint ? 'bg-slate-300' : 'bg-slate-500'}`} />
        <span className={`font-mono text-[10px] font-medium leading-none ${isBlueprint ? 'text-slate-600' : 'text-slate-300'}`}>
          {num || data.tagId}
        </span>
      </div>

      {overlay?.value !== undefined ? (
        <div
          className={`mt-1 rounded border px-1.5 py-0.5 font-mono tabular-nums text-[10px] font-semibold ${
            isCritical
              ? 'border-red-600 bg-red-600 text-white'
              : isWarning
                ? 'border-amber-300 bg-amber-50 text-amber-900'
                : isBlueprint
                  ? 'border-piw-border bg-white text-piw-ink shadow-xs'
                  : 'border-slate-700 bg-slate-800 text-sky-300'
          }`}
        >
          {overlay.value.toFixed(Math.abs(overlay.value) < 10 ? 3 : 1)} {overlay.units}
        </div>
      ) : (
        <div className={`mt-0.5 text-[10px] font-medium ${isBlueprint ? 'text-slate-500' : 'text-slate-400'}`}>
          {data.label}
        </div>
      )}

      {heatPct > 15 && (
        <div className="mt-0.5 font-mono tabular-nums text-[9px] font-semibold text-violet-700">
          PCA {heatPct}%
        </div>
      )}
    </div>
  );
};

export const ControllerNode: React.FC<NodeProps<PIDNode>> = ({ id, data, selected }) => {
  const { overlay, isBlueprint } = useNodeLiveStatus(id);
  const { ring, stroke, fill, pulseClass, isCritical, isWarning } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected)
  );

  const [prefix, num] = splitTagId(data.tagId);

  return (
    <div className="relative flex flex-col items-center">
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <div
        className={`flex h-[62px] w-[62px] items-center justify-center rounded-md border-2 shadow-card transition-colors ${ring} ${pulseClass}`}
        style={{
          backgroundColor: fill,
          borderColor: isCritical ? '#B91C1C' : isWarning ? '#B45309' : selected ? '#1D4ED8' : stroke,
        }}
      >
        <div
          className="flex h-[52px] w-[52px] flex-col items-center justify-center rounded-full border"
          style={{ borderColor: isCritical ? '#B91C1C' : isWarning ? '#B45309' : '#0369a1' }}
        >
          <span className={`font-mono text-[10px] font-semibold leading-none ${isBlueprint ? 'text-piw-accent' : 'text-sky-300'}`}>
            {prefix}
          </span>
          <div className={`my-0.5 h-[1px] w-8 ${isBlueprint ? 'bg-slate-300' : 'bg-slate-500'}`} />
          <span className={`font-mono text-[10px] font-medium leading-none ${isBlueprint ? 'text-slate-700' : 'text-slate-200'}`}>
            {num}
          </span>
        </div>
      </div>

      {overlay?.value !== undefined ? (
        <div
          className={`mt-1 rounded border px-1.5 py-0.5 font-mono tabular-nums text-[10px] font-semibold ${
            isCritical
              ? 'border-red-600 bg-red-600 text-white'
              : isWarning
                ? 'border-amber-300 bg-amber-50 text-amber-900'
                : isBlueprint
                  ? 'border-piw-border bg-white text-piw-nominal shadow-xs'
                  : 'border-slate-700 bg-slate-800 text-emerald-300'
          }`}
        >
          OP {overlay.value.toFixed(1)}%
        </div>
      ) : (
        <div className={`mt-0.5 text-[10px] font-medium ${isBlueprint ? 'text-slate-500' : 'text-slate-400'}`}>
          {data.label}
        </div>
      )}
    </div>
  );
};

export const PID_NODE_TYPES = {
  cstr: CSTRNode,
  column: ColumnNode,
  heatExchanger: HeatExchangerNode,
  pump: PumpNode,
  tank: TankNode,
  valve: ValveNode,
  sensor: SensorBubbleNode,
  controller: ControllerNode,
};
