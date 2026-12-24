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
    ? 'ring-2 ring-sky-400'
    : isBlueprint
      ? 'border-slate-400'
      : 'border-slate-600/80';

  let stroke = isBlueprint ? '#1e293b' : '#94a3b8';
  let fill = isBlueprint ? '#ffffff' : '#111927';
  let pulseClass = '';

  if (isCritical) {
    ring = 'border-red-500 ring-2 ring-red-500/80';
    stroke = '#ef4444';
    fill = isBlueprint ? '#fef2f2' : '#2c1219';
    pulseClass = 'alarm-pulse';
  } else if (isWarning) {
    ring = 'border-amber-400 ring-2 ring-amber-400/70';
    stroke = '#f59e0b';
    fill = isBlueprint ? '#fffbeb' : '#291f10';
    pulseClass = 'warn-pulse';
  }

  return { ring, stroke, fill, pulseClass, isCritical, isWarning };
}

const AlarmBadge: React.FC<{ overlay?: LiveNodeOverlay }> = ({ overlay }) => {
  if (!overlay) return null;
  if (overlay.isRootCause) {
    return (
      <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-red-600 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white shadow">
        {overlay.faultReason || 'ROOT CAUSE'}
      </div>
    );
  }
  if (overlay.alarm !== 'normal') {
    const isHigh = overlay.alarm === 'hihi' || overlay.alarm === 'lolo';
    return (
      <div
        className={`absolute -top-3 right-0 rounded px-1 py-0.5 text-[9px] font-bold uppercase text-white shadow ${
          isHigh ? 'bg-red-600' : 'bg-amber-500 text-slate-950'
        }`}
      >
        {overlay.alarm}
      </div>
    );
  }
  if (overlay.isPropagated) {
    return (
      <div className="absolute -top-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-amber-500/90 px-1.5 py-0.5 text-[8px] font-bold uppercase text-slate-950 shadow">
        IMPACT
      </div>
    );
  }
  return null;
};

const PortHandles: React.FC = () => (
  <>
    <Handle type="target" position={Position.Left} id="left" className="!h-2.5 !w-2.5 !border-slate-900 !bg-sky-400" />
    <Handle type="source" position={Position.Right} id="right" className="!h-2.5 !w-2.5 !border-slate-900 !bg-sky-400" />
    <Handle type="source" position={Position.Top} id="top" className="!h-2 !w-2 !border-slate-900 !bg-amber-400" />
    <Handle type="target" position={Position.Bottom} id="bottom" className="!h-2 !w-2 !border-slate-900 !bg-amber-400" />
  </>
);

export const CSTRNode: React.FC<NodeProps<PIDNode>> = ({ id, data, selected }) => {
  const { overlay, isBlueprint } = useNodeLiveStatus(id);
  const { ring, stroke, fill, pulseClass } = getStatusClasses(overlay, isBlueprint, Boolean(selected));

  return (
    <div
      className={`relative flex flex-col items-center rounded-xl border px-3 py-2 transition-all ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-sm' : 'bg-dcs-surface/95 text-slate-100 shadow-lg'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="88" height="96" viewBox="0 0 88 96">
        {/* Cooling jacket outer U-shell */}
        <path
          d="M 10 38 L 10 74 Q 10 88 44 88 Q 78 88 78 74 L 78 38"
          fill="none"
          stroke={isBlueprint ? '#0284c7' : '#38bdf8'}
          strokeWidth="2.5"
          strokeDasharray="4 2"
        />
        {/* Reactor vessel body */}
        <path
          d="M 18 26 Q 18 14 44 14 Q 70 14 70 26 L 70 68 Q 70 80 44 80 Q 18 80 18 68 Z"
          fill={fill}
          stroke={stroke}
          strokeWidth="2.5"
        />
        {/* Liquid level wave */}
        <path
          d="M 20 44 Q 32 40 44 44 Q 56 48 68 44 L 68 68 Q 68 78 44 78 Q 20 78 20 68 Z"
          fill={isBlueprint ? 'rgba(14,165,233,0.16)' : 'rgba(56,189,248,0.18)'}
        />
        {/* Agitator shaft + motor + impeller */}
        <rect x="38" y="2" width="12" height="10" rx="2" fill={stroke} />
        <line x1="44" y1="12" x2="44" y2="62" stroke={stroke} strokeWidth="2.2" />
        <ellipse cx="35" cy="62" rx="9" ry="3.5" fill="none" stroke={stroke} strokeWidth="2" />
        <ellipse cx="53" cy="62" rx="9" ry="3.5" fill="none" stroke={stroke} strokeWidth="2" />
      </svg>
      <div className="mt-0.5 text-center leading-tight">
        <div className="font-mono text-xs font-bold">{data.tagId}</div>
        <div className={`text-[10px] ${isBlueprint ? 'text-slate-600' : 'text-slate-400'}`}>{data.label}</div>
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
        isBlueprint ? 'bg-white text-slate-900' : 'bg-dcs-surface/95 text-slate-100'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="56" height="118" viewBox="0 0 56 118">
        <rect x="12" y="10" width="32" height="98" rx="16" fill={fill} stroke={stroke} strokeWidth="2.4" />
        {[28, 42, 56, 70, 84].map((y) => (
          <line key={y} x1="15" y1={y} x2="41" y2={y} stroke={stroke} strokeWidth="1.5" strokeDasharray="5 3" />
        ))}
      </svg>
      <div className="mt-1 text-center leading-tight">
        <div className="font-mono text-xs font-bold">{data.tagId}</div>
        <div className={`text-[10px] ${isBlueprint ? 'text-slate-600' : 'text-slate-400'}`}>{data.label}</div>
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
        isBlueprint ? 'bg-white text-slate-900' : 'bg-dcs-surface/95 text-slate-100'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="64" height="64" viewBox="0 0 64 64">
        <circle cx="32" cy="32" r="24" fill={fill} stroke={stroke} strokeWidth="2.4" />
        <polyline
          points="8,32 22,32 27,20 37,44 42,32 56,32"
          fill="none"
          stroke={isBlueprint ? '#0284c7' : '#38bdf8'}
          strokeWidth="2.4"
        />
      </svg>
      <div className="mt-0.5 text-center leading-tight">
        <div className="font-mono text-xs font-bold">{data.tagId}</div>
        <div className={`text-[10px] ${isBlueprint ? 'text-slate-600' : 'text-slate-400'}`}>{data.label}</div>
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
        isBlueprint ? 'bg-white text-slate-900' : 'bg-dcs-surface/95 text-slate-100'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="62" height="54" viewBox="0 0 62 54">
        <circle cx="28" cy="28" r="18" fill={fill} stroke={stroke} strokeWidth="2.4" />
        <line x1="28" y1="10" x2="54" y2="10" stroke={stroke} strokeWidth="2.6" />
        <polygon points="22,20 38,28 22,36" fill="none" stroke={stroke} strokeWidth="2" />
        <line x1="14" y1="48" x2="42" y2="48" stroke={stroke} strokeWidth="2.2" />
      </svg>
      <div className="mt-0.5 text-center leading-tight">
        <div className="font-mono text-xs font-bold">{data.tagId}</div>
        <div className={`text-[10px] ${isBlueprint ? 'text-slate-600' : 'text-slate-400'}`}>{data.label}</div>
      </div>
    </div>
  );
};

export const TankNode: React.FC<NodeProps<PIDNode>> = ({ id, data, selected }) => {
  const { overlay, isBlueprint } = useNodeLiveStatus(id);
  const { ring, stroke, fill, pulseClass } = getStatusClasses(overlay, isBlueprint, Boolean(selected));

  return (
    <div
      className={`relative flex flex-col items-center rounded-xl border px-2.5 py-2 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900' : 'bg-dcs-surface/95 text-slate-100'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="68" height="72" viewBox="0 0 68 72">
        <rect x="10" y="10" width="48" height="52" rx="6" fill={fill} stroke={stroke} strokeWidth="2.4" />
        <rect
          x="12"
          y="34"
          width="44"
          height="26"
          rx="4"
          fill={isBlueprint ? 'rgba(14,165,233,0.18)' : 'rgba(56,189,248,0.2)'}
        />
      </svg>
      <div className="mt-0.5 text-center leading-tight">
        <div className="font-mono text-xs font-bold">{data.tagId}</div>
        <div className={`text-[10px] ${isBlueprint ? 'text-slate-600' : 'text-slate-400'}`}>{data.label}</div>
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
        isBlueprint ? 'bg-white text-slate-900' : 'bg-dcs-surface/95 text-slate-100'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="58" height="46" viewBox="0 0 58 46">
        {/* Pneumatic diaphragm actuator */}
        <path d="M 19 14 A 10 9 0 0 1 39 14 Z" fill={fill} stroke={stroke} strokeWidth="2" />
        <line x1="29" y1="14" x2="29" y2="28" stroke={stroke} strokeWidth="2" />
        {/* ISA Valve Bowtie */}
        <polygon points="8,18 29,29 8,40" fill={fill} stroke={stroke} strokeWidth="2.2" />
        <polygon points="50,18 29,29 50,40" fill={fill} stroke={stroke} strokeWidth="2.2" />
      </svg>
      <div className="text-center leading-tight">
        <div className="font-mono text-[11px] font-bold">{data.tagId}</div>
        {overlay?.value !== undefined ? (
          <div className="font-mono text-[10px] font-semibold text-sky-400">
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

  const [prefix, num] = data.tagId.includes('-') ? data.tagId.split('-', 2) : [data.tagId, ''];
  const heatPct = Math.round((overlay?.pcaHeat ?? 0) * 100);

  return (
    <div className="relative flex flex-col items-center">
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      {/* ISA-5.1 Instrument Bubble */}
      <div
        className={`flex h-[62px] w-[62px] flex-col items-center justify-center rounded-full border-2 transition-all ${ring} ${pulseClass}`}
        style={{
          backgroundColor: fill,
          borderColor: isCritical ? '#ef4444' : isWarning ? '#f59e0b' : stroke,
        }}
      >
        <span className={`font-mono text-[11px] font-extrabold leading-none ${isBlueprint ? 'text-slate-900' : 'text-slate-100'}`}>
          {prefix}
        </span>
        <div className={`my-0.5 h-[1px] w-9 ${isBlueprint ? 'bg-slate-400' : 'bg-slate-500'}`} />
        <span className={`font-mono text-[10px] font-semibold leading-none ${isBlueprint ? 'text-slate-700' : 'text-slate-300'}`}>
          {num || data.tagId}
        </span>
      </div>

      {/* Live readout pill */}
      {overlay?.value !== undefined ? (
        <div
          className={`mt-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold shadow ${
            isCritical
              ? 'bg-red-600 text-white'
              : isWarning
                ? 'bg-amber-500 text-slate-950'
                : isBlueprint
                  ? 'border border-slate-300 bg-slate-100 text-slate-900'
                  : 'border border-dcs-border bg-dcs-panel text-sky-300'
          }`}
        >
          {overlay.value.toFixed(overlay.value < 10 ? 3 : 1)} {overlay.units}
        </div>
      ) : (
        <div className={`mt-0.5 text-[9px] font-medium ${isBlueprint ? 'text-slate-600' : 'text-slate-400'}`}>
          {data.label}
        </div>
      )}

      {/* PCA Contribution Heat Meter */}
      {heatPct > 15 && (
        <div className="mt-0.5 flex items-center gap-1 rounded bg-fuchsia-950/80 px-1 py-0.5 text-[8px] font-mono text-fuchsia-300">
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

  const [prefix, num] = data.tagId.includes('-') ? data.tagId.split('-', 2) : [data.tagId, ''];

  return (
    <div className="relative flex flex-col items-center">
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      {/* ISA-5.1 Shared Display / DCS Controller: circle inside square */}
      <div
        className={`flex h-[62px] w-[62px] items-center justify-center rounded-md border-2 transition-all ${ring} ${pulseClass}`}
        style={{
          backgroundColor: fill,
          borderColor: isCritical ? '#ef4444' : isWarning ? '#f59e0b' : stroke,
        }}
      >
        <div
          className="flex h-[52px] w-[52px] flex-col items-center justify-center rounded-full border"
          style={{ borderColor: isCritical ? '#ef4444' : isWarning ? '#f59e0b' : '#38bdf8' }}
        >
          <span className={`font-mono text-[10px] font-extrabold leading-none ${isBlueprint ? 'text-slate-900' : 'text-sky-300'}`}>
            {prefix}
          </span>
          <div className={`my-0.5 h-[1px] w-8 ${isBlueprint ? 'bg-slate-400' : 'bg-slate-500'}`} />
          <span className={`font-mono text-[10px] font-semibold leading-none ${isBlueprint ? 'text-slate-700' : 'text-slate-200'}`}>
            {num}
          </span>
        </div>
      </div>

      {overlay?.value !== undefined ? (
        <div
          className={`mt-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold shadow ${
            isCritical
              ? 'bg-red-600 text-white'
              : isWarning
                ? 'bg-amber-500 text-slate-950'
                : isBlueprint
                  ? 'border border-slate-300 bg-slate-100 text-slate-900'
                  : 'border border-dcs-border bg-dcs-panel text-emerald-300'
          }`}
        >
          OP {overlay.value.toFixed(1)}%
        </div>
      ) : (
        <div className={`mt-0.5 text-[9px] font-medium ${isBlueprint ? 'text-slate-600' : 'text-slate-400'}`}>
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
