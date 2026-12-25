import React from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { selectLiveOverlays, useWorkbenchStore, type LiveNodeOverlay } from '../../store/useWorkbenchStore';
import type { PIDNode, PIDNodeVisualStyle } from '../../types';
import { resolveNodeVisualStyle, type ResolvedNodeVisualStyle } from '../../utils/appearance';

function useNodeLiveStatus(
  nodeId: string,
  visualStyle: PIDNodeVisualStyle | undefined
): {
  overlay?: LiveNodeOverlay;
  isBlueprint: boolean;
  resolved: ResolvedNodeVisualStyle;
  showTelemetryBadges: boolean;
  numberDecimals: number;
} {
  const canvasTheme = useWorkbenchStore((s) => s.canvasTheme);
  const overlay = useWorkbenchStore((s) => selectLiveOverlays(s)[nodeId]);
  const appearance = useWorkbenchStore((s) => s.appearance);
  const isBlueprint = canvasTheme === 'blueprint';
  const resolved = resolveNodeVisualStyle(visualStyle, appearance, isBlueprint);
  return {
    overlay,
    isBlueprint,
    resolved,
    showTelemetryBadges: appearance.showTelemetryBadges,
    numberDecimals: appearance.numberDecimals,
  };
}

function getStatusClasses(
  overlay: LiveNodeOverlay | undefined,
  isBlueprint: boolean,
  selected: boolean,
  resolved: ResolvedNodeVisualStyle
) {
  const isBadQuality = overlay?.alarm === 'bad_quality';
  const isCritical = overlay?.alarm === 'hihi' || overlay?.alarm === 'lolo' || overlay?.isRootCause;
  const isWarning =
    !isCritical &&
    !isBadQuality &&
    (overlay?.alarm === 'hi' || overlay?.alarm === 'lo' || overlay?.isPropagated);
  const hasActiveAlarm = Boolean(isCritical || isBadQuality || isWarning);

  let ring = selected
    ? 'border-piw-accent ring-2 ring-blue-500/30'
    : isBlueprint
      ? 'border-slate-300'
      : 'border-slate-600';

  // Normal state uses resolved visual style; active ISA-18.2 alarms ALWAYS override fill & stroke
  let stroke = resolved.strokeColor;
  let fill = resolved.fillColor;
  const strokeWidth = resolved.strokeWidth;
  let pulseClass = '';

  if (isCritical) {
    ring = 'border-red-600 ring-2 ring-red-500/25';
    stroke = '#B91C1C';
    fill = isBlueprint ? '#FEF2F2' : '#3B151B';
    pulseClass = 'alarm-pulse';
  } else if (isBadQuality) {
    ring = 'border-dashed border-violet-600 ring-2 ring-violet-500/25';
    stroke = '#7C3AED';
    fill = isBlueprint ? '#F5F3FF' : '#2E1065';
  } else if (isWarning) {
    ring = 'border-amber-600 ring-2 ring-amber-500/20';
    stroke = '#B45309';
    fill = isBlueprint ? '#FFFBEB' : '#352611';
    pulseClass = 'warn-pulse';
  }

  const cardStyle: React.CSSProperties =
    !hasActiveAlarm && resolved.hasCustomFill
      ? { backgroundColor: resolved.fillColor }
      : {};

  return {
    ring,
    stroke,
    fill,
    strokeWidth,
    pulseClass,
    isCritical,
    isWarning,
    isBadQuality,
    hasActiveAlarm,
    cardStyle,
  };
}

function getTagTextStyle(resolved: ResolvedNodeVisualStyle, sizeDelta = 0): React.CSSProperties {
  return {
    fontFamily: resolved.fontStack,
    fontSize: `${Math.max(9, resolved.fontSize + sizeDelta)}px`,
    fontWeight: resolved.bold ? 700 : 600,
    fontStyle: resolved.italic ? 'italic' : 'normal',
    textDecoration: resolved.underline ? 'underline' : 'none',
    color: resolved.textColor,
  };
}

function getLabelTextStyle(resolved: ResolvedNodeVisualStyle, isBlueprint: boolean): React.CSSProperties {
  return {
    fontFamily: resolved.fontStack,
    fontSize: `${Math.max(8.5, resolved.fontSize - 2)}px`,
    fontWeight: resolved.bold ? 600 : 400,
    fontStyle: resolved.italic ? 'italic' : 'normal',
    textDecoration: resolved.underline ? 'underline' : 'none',
    color: resolved.hasCustomText
      ? resolved.textColor
      : isBlueprint
        ? '#64748B'
        : '#94A3B8',
    opacity: resolved.hasCustomText ? 0.85 : 1,
  };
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
  if (overlay.alarm === 'bad_quality') {
    return (
      <div className="absolute -top-3.5 right-0 whitespace-nowrap rounded border border-dashed border-violet-400 bg-violet-100 px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase text-violet-900 shadow-xs">
        ? BAD QUALITY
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

const PortHandles: React.FC = () => (
  <>
    <Handle type="target" position={Position.Left} id="left" className="!h-2.5 !w-2.5 !border-2 !border-white !bg-[#0369a1]" />
    <Handle type="source" position={Position.Right} id="right" className="!h-2.5 !w-2.5 !border-2 !border-white !bg-[#0369a1]" />
    <Handle type="source" position={Position.Top} id="top" className="!h-2 !w-2 !border !border-white !bg-[#b45309]" />
    <Handle type="target" position={Position.Bottom} id="bottom" style={{ left: '38%' }} className="!h-2 !w-2 !border !border-white !bg-[#b45309]" />
    <Handle type="source" position={Position.Bottom} id="bottom-source" style={{ left: '62%' }} className="!h-2 !w-2 !border !border-white !bg-[#b45309]" />
  </>
);

export const CSTRNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved } = useNodeLiveStatus(id, data.visualStyle);
  const { ring, stroke, fill, strokeWidth, pulseClass, cardStyle } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected),
    resolved
  );

  return (
    <div
      style={cardStyle}
      className={`relative flex flex-col items-center rounded-xl border px-3 py-2 transition-colors ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="88" height="96" viewBox="0 0 88 96">
        <path
          d="M 10 38 L 10 74 Q 10 88 44 88 Q 78 88 78 74 L 78 38"
          fill="none"
          stroke={isBlueprint ? '#0369a1' : '#38bdf8'}
          strokeWidth={strokeWidth}
          strokeDasharray="4 2"
        />
        <path
          d="M 18 26 Q 18 14 44 14 Q 70 14 70 26 L 70 68 Q 70 80 44 80 Q 18 80 18 68 Z"
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
        />
        <path
          d="M 20 44 Q 32 40 44 44 Q 56 48 68 44 L 68 68 Q 68 78 44 78 Q 20 78 20 68 Z"
          fill={isBlueprint ? 'rgba(29, 78, 216, 0.11)' : 'rgba(56, 189, 248, 0.18)'}
        />
        <rect x="38" y="2" width="12" height="10" rx="2" fill={stroke} />
        <line x1="44" y1="12" x2="44" y2="62" stroke={stroke} strokeWidth={Math.max(1.5, strokeWidth - 0.2)} />
        <ellipse cx="35" cy="62" rx="9" ry="3.5" fill="none" stroke={stroke} strokeWidth={Math.max(1.4, strokeWidth - 0.3)} />
        <ellipse cx="53" cy="62" rx="9" ry="3.5" fill="none" stroke={stroke} strokeWidth={Math.max(1.4, strokeWidth - 0.3)} />
      </svg>
      <div className="mt-0.5 text-center leading-tight">
        <div style={getTagTextStyle(resolved)}>{data.tagId}</div>
        <div style={getLabelTextStyle(resolved, isBlueprint)}>{data.label}</div>
      </div>
    </div>
  );
});

export const ColumnNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved } = useNodeLiveStatus(id, data.visualStyle);
  const { ring, stroke, fill, strokeWidth, pulseClass, cardStyle } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected),
    resolved
  );

  return (
    <div
      style={cardStyle}
      className={`relative flex flex-col items-center rounded-xl border px-3 py-2 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="56" height="118" viewBox="0 0 56 118">
        <rect x="12" y="10" width="32" height="98" rx="16" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        {[28, 42, 56, 70, 84].map((y) => (
          <line key={y} x1="15" y1={y} x2="41" y2={y} stroke={stroke} strokeWidth={Math.max(1.2, strokeWidth - 0.7)} strokeDasharray="5 3" />
        ))}
      </svg>
      <div className="mt-1 text-center leading-tight">
        <div style={getTagTextStyle(resolved)}>{data.tagId}</div>
        <div style={getLabelTextStyle(resolved, isBlueprint)}>{data.label}</div>
      </div>
    </div>
  );
});

export const HeatExchangerNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved } = useNodeLiveStatus(id, data.visualStyle);
  const { ring, stroke, fill, strokeWidth, pulseClass, cardStyle } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected),
    resolved
  );

  return (
    <div
      style={cardStyle}
      className={`relative flex flex-col items-center rounded-xl border px-2.5 py-2 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="64" height="64" viewBox="0 0 64 64">
        <circle cx="32" cy="32" r="24" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <polyline
          points="8,32 22,32 27,20 37,44 42,32 56,32"
          fill="none"
          stroke={isBlueprint ? '#0369a1' : '#38bdf8'}
          strokeWidth={strokeWidth}
        />
      </svg>
      <div className="mt-0.5 text-center leading-tight">
        <div style={getTagTextStyle(resolved)}>{data.tagId}</div>
        <div style={getLabelTextStyle(resolved, isBlueprint)}>{data.label}</div>
      </div>
    </div>
  );
});

export const PumpNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved } = useNodeLiveStatus(id, data.visualStyle);
  const { ring, stroke, fill, strokeWidth, pulseClass, cardStyle } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected),
    resolved
  );

  return (
    <div
      style={cardStyle}
      className={`relative flex flex-col items-center rounded-xl border px-2.5 py-2 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="62" height="54" viewBox="0 0 62 54">
        <circle cx="28" cy="28" r="18" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <line x1="28" y1="10" x2="54" y2="10" stroke={stroke} strokeWidth={strokeWidth + 0.2} />
        <polygon points="22,20 38,28 22,36" fill="none" stroke={stroke} strokeWidth={Math.max(1.4, strokeWidth - 0.3)} />
        <line x1="14" y1="48" x2="42" y2="48" stroke={stroke} strokeWidth={Math.max(1.5, strokeWidth - 0.2)} />
      </svg>
      <div className="mt-0.5 text-center leading-tight">
        <div style={getTagTextStyle(resolved)}>{data.tagId}</div>
        <div style={getLabelTextStyle(resolved, isBlueprint)}>{data.label}</div>
      </div>
    </div>
  );
});

export const TankNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved } = useNodeLiveStatus(id, data.visualStyle);
  const { ring, stroke, fill, strokeWidth, pulseClass, cardStyle } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected),
    resolved
  );

  return (
    <div
      style={cardStyle}
      className={`relative flex flex-col items-center rounded-xl border px-2.5 py-2 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="68" height="72" viewBox="0 0 68 72">
        <rect x="10" y="10" width="48" height="52" rx="6" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <rect
          x="12"
          y="34"
          width="44"
          height="26"
          rx="4"
          fill={isBlueprint ? 'rgba(29, 78, 216, 0.12)' : 'rgba(56, 189, 248, 0.2)'}
        />
      </svg>
      <div className="mt-0.5 text-center leading-tight">
        <div style={getTagTextStyle(resolved)}>{data.tagId}</div>
        <div style={getLabelTextStyle(resolved, isBlueprint)}>{data.label}</div>
      </div>
    </div>
  );
});

export const ValveNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved, showTelemetryBadges, numberDecimals } = useNodeLiveStatus(
    id,
    data.visualStyle
  );
  const { ring, stroke, fill, strokeWidth, pulseClass, cardStyle } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected),
    resolved
  );

  return (
    <div
      style={cardStyle}
      className={`relative flex flex-col items-center rounded-lg border px-2 py-1.5 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="58" height="46" viewBox="0 0 58 46">
        <path d="M 19 14 A 10 9 0 0 1 39 14 Z" fill={fill} stroke={stroke} strokeWidth={Math.max(1.4, strokeWidth - 0.3)} />
        <line x1="29" y1="14" x2="29" y2="28" stroke={stroke} strokeWidth={Math.max(1.4, strokeWidth - 0.3)} />
        <polygon points="8,18 29,29 8,40" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <polygon points="50,18 29,29 50,40" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
      </svg>
      <div className="text-center leading-tight">
        <div className="flex items-center justify-center gap-1">
          <span style={getTagTextStyle(resolved, -1)}>{data.tagId}</span>
          {data.failSafe && (
            <span
              className="rounded border border-amber-300 bg-amber-50 px-1 py-0.2 font-mono text-[8.5px] font-bold text-amber-900"
              title={`Fail-Safe Action: ${data.failSafe}`}
            >
              {data.failSafe}
            </span>
          )}
        </div>
        {overlay?.alarm === 'bad_quality' ? (
          <div className="mt-0.5 rounded border border-dashed border-violet-400 bg-violet-50 px-1 py-0.5 font-mono text-[9px] font-semibold text-violet-900">
            BAD QUALITY
          </div>
        ) : showTelemetryBadges && overlay?.value !== undefined ? (
          <div className={`font-mono tabular-nums text-[10px] font-semibold ${isBlueprint ? 'text-piw-accent' : 'text-sky-300'}`}>
            OP {overlay.value.toFixed(numberDecimals)}%
          </div>
        ) : (
          <div style={getLabelTextStyle(resolved, isBlueprint)}>{data.label}</div>
        )}
      </div>
    </div>
  );
});

export const SensorBubbleNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved, showTelemetryBadges, numberDecimals } = useNodeLiveStatus(
    id,
    data.visualStyle
  );
  const { ring, stroke, fill, strokeWidth, pulseClass, isCritical, isWarning, isBadQuality } =
    getStatusClasses(overlay, isBlueprint, Boolean(selected), resolved);

  const [prefix, num] = data.tagId.includes('-') ? data.tagId.split('-', 2) : [data.tagId, ''];
  const heatPct = Math.round((overlay?.pcaHeat ?? 0) * 100);

  return (
    <div className="relative flex flex-col items-center">
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      {/* ISA-5.1 field-mounted instrument bubble: plain circle with NO horizontal midline */}
      <div
        className={`flex h-[62px] w-[62px] flex-col items-center justify-center gap-0.5 rounded-full shadow-card transition-colors ${ring} ${pulseClass}`}
        style={{
          backgroundColor: fill,
          borderStyle: isBadQuality ? 'dashed' : 'solid',
          borderWidth: `${strokeWidth}px`,
          borderColor: isCritical ? '#B91C1C' : isBadQuality ? '#7C3AED' : isWarning ? '#B45309' : stroke,
        }}
      >
        <span style={{ ...getTagTextStyle(resolved, -1), lineHeight: 1 }}>{prefix}</span>
        <span
          style={{
            ...getLabelTextStyle(resolved, isBlueprint),
            fontSize: `${Math.max(9, resolved.fontSize - 2)}px`,
            lineHeight: 1,
          }}
        >
          {num || data.tagId}
        </span>
      </div>

      {isBadQuality ? (
        <div className="mt-1 rounded border border-dashed border-violet-400 bg-violet-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-violet-900">
          BAD QUALITY
        </div>
      ) : showTelemetryBadges && overlay?.value !== undefined ? (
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
          {overlay.value.toFixed(numberDecimals)} {overlay.units}
        </div>
      ) : (
        <div className="mt-0.5" style={getLabelTextStyle(resolved, isBlueprint)}>
          {data.label}
        </div>
      )}

      {showTelemetryBadges && heatPct > 15 && (
        <div className="mt-0.5 font-mono tabular-nums text-[9px] font-semibold text-violet-700">
          PCA {heatPct}%
        </div>
      )}
    </div>
  );
});

export const ControllerNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved, showTelemetryBadges, numberDecimals } = useNodeLiveStatus(
    id,
    data.visualStyle
  );
  const { ring, stroke, fill, strokeWidth, pulseClass, isCritical, isWarning, isBadQuality } =
    getStatusClasses(overlay, isBlueprint, Boolean(selected), resolved);

  const [prefix, num] = data.tagId.includes('-') ? data.tagId.split('-', 2) : [data.tagId, ''];

  return (
    <div className="relative flex flex-col items-center">
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <div
        className={`flex h-[62px] w-[62px] items-center justify-center rounded-md shadow-card transition-colors ${ring} ${pulseClass}`}
        style={{
          backgroundColor: fill,
          borderStyle: isBadQuality ? 'dashed' : 'solid',
          borderWidth: `${strokeWidth}px`,
          borderColor: isCritical ? '#B91C1C' : isBadQuality ? '#7C3AED' : isWarning ? '#B45309' : stroke,
        }}
      >
        <div
          className="flex h-[52px] w-[52px] flex-col items-center justify-center rounded-full border"
          style={{ borderColor: isCritical ? '#B91C1C' : isBadQuality ? '#7C3AED' : isWarning ? '#B45309' : '#0369a1' }}
        >
          <span
            style={{
              ...getTagTextStyle(resolved, -2),
              color: resolved.hasCustomText ? resolved.textColor : isBlueprint ? '#1D4ED8' : '#7DD3FC',
              lineHeight: 1,
            }}
          >
            {prefix}
          </span>
          <div className={`my-0.5 h-[1px] w-8 ${isBlueprint ? 'bg-slate-300' : 'bg-slate-500'}`} />
          <span style={{ ...getTagTextStyle(resolved, -2), lineHeight: 1 }}>{num}</span>
        </div>
      </div>

      {isBadQuality ? (
        <div className="mt-1 rounded border border-dashed border-violet-400 bg-violet-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-violet-900">
          BAD QUALITY
        </div>
      ) : showTelemetryBadges && overlay?.value !== undefined ? (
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
          OP {overlay.value.toFixed(numberDecimals)}%
        </div>
      ) : (
        <div className="mt-0.5" style={getLabelTextStyle(resolved, isBlueprint)}>
          {data.label}
        </div>
      )}
    </div>
  );
});

export const CompressorNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved } = useNodeLiveStatus(id, data.visualStyle);
  const { ring, stroke, fill, strokeWidth, pulseClass, cardStyle } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected),
    resolved
  );

  return (
    <div
      style={cardStyle}
      className={`relative flex flex-col items-center rounded-xl border px-2.5 py-2 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      {/* ISA-5.1 Centrifugal Compressor: circle with converging tangential inlet/outlet lines */}
      <svg width="68" height="58" viewBox="0 0 68 58">
        <circle cx="34" cy="29" r="21" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <line x1="16" y1="15" x2="52" y2="21" stroke={stroke} strokeWidth={Math.max(1.4, strokeWidth - 0.3)} />
        <line x1="16" y1="43" x2="52" y2="37" stroke={stroke} strokeWidth={Math.max(1.4, strokeWidth - 0.3)} />
        <polygon points="48,25 56,29 48,33" fill={stroke} />
      </svg>
      <div className="mt-0.5 text-center leading-tight">
        <div style={getTagTextStyle(resolved)}>{data.tagId}</div>
        <div style={getLabelTextStyle(resolved, isBlueprint)}>{data.label}</div>
      </div>
    </div>
  );
});

export const SeparatorNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved } = useNodeLiveStatus(id, data.visualStyle);
  const { ring, stroke, fill, strokeWidth, pulseClass, cardStyle } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected),
    resolved
  );

  return (
    <div
      style={cardStyle}
      className={`relative flex flex-col items-center rounded-xl border px-2.5 py-2 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      {/* ISA-5.1 Vertical Flash Drum / Knock-Out Pot with demister mesh & liquid holdup */}
      <svg width="60" height="92" viewBox="0 0 60 92">
        <rect x="12" y="10" width="36" height="72" rx="18" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <line x1="15" y1="26" x2="45" y2="26" stroke={stroke} strokeWidth={Math.max(1.2, strokeWidth - 0.7)} strokeDasharray="3 2" />
        <line x1="15" y1="31" x2="45" y2="31" stroke={stroke} strokeWidth={Math.max(1.2, strokeWidth - 0.7)} strokeDasharray="3 2" />
        <path
          d="M 14 54 Q 22 51 30 54 Q 38 57 46 54 L 46 66 Q 46 80 30 80 Q 14 80 14 66 Z"
          fill={isBlueprint ? 'rgba(29, 78, 216, 0.12)' : 'rgba(56, 189, 248, 0.2)'}
        />
      </svg>
      <div className="mt-0.5 text-center leading-tight">
        <div style={getTagTextStyle(resolved)}>{data.tagId}</div>
        <div style={getLabelTextStyle(resolved, isBlueprint)}>{data.label}</div>
      </div>
    </div>
  );
});

export const HeaterNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved } = useNodeLiveStatus(id, data.visualStyle);
  const { ring, stroke, fill, strokeWidth, pulseClass, cardStyle } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected),
    resolved
  );

  return (
    <div
      style={cardStyle}
      className={`relative flex flex-col items-center rounded-xl border px-2.5 py-2 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      {/* ISA-5.1 Fired Heater / Reboiler Cabin with radiant coil and stack */}
      <svg width="70" height="82" viewBox="0 0 70 82">
        <rect x="27" y="4" width="16" height="16" fill={fill} stroke={stroke} strokeWidth={Math.max(1.5, strokeWidth - 0.2)} />
        <polygon points="10,36 27,20 43,20 60,36 60,76 10,76" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <polyline
          points="16,52 25,42 35,58 45,42 54,52"
          fill="none"
          stroke={isBlueprint ? '#b45309' : '#fbbf24'}
          strokeWidth={strokeWidth}
        />
        <path d="M 35 72 Q 30 66 35 60 Q 40 66 35 72 Z" fill="#dc2626" />
      </svg>
      <div className="mt-0.5 text-center leading-tight">
        <div style={getTagTextStyle(resolved)}>{data.tagId}</div>
        <div style={getLabelTextStyle(resolved, isBlueprint)}>{data.label}</div>
      </div>
    </div>
  );
});

export const SisInterlockNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved } = useNodeLiveStatus(id, data.visualStyle);
  const { ring, stroke, fill, strokeWidth, pulseClass, isCritical, isWarning, isBadQuality } =
    getStatusClasses(overlay, isBlueprint, Boolean(selected), resolved);
  const [prefix, num] = data.tagId.includes('-') ? data.tagId.split('-', 2) : [data.tagId, ''];

  return (
    <div className="relative flex flex-col items-center">
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      {/* ISA-5.1 Safety Instrumented System (SIS / ESD) Interlock: diamond inside a square */}
      <div
        className={`relative flex h-[64px] w-[64px] items-center justify-center rounded-md shadow-card transition-colors ${ring} ${pulseClass}`}
        style={{
          backgroundColor: fill,
          borderStyle: isBadQuality ? 'dashed' : 'solid',
          borderWidth: `${strokeWidth}px`,
          borderColor: isCritical ? '#B91C1C' : isBadQuality ? '#7C3AED' : isWarning ? '#B45309' : stroke,
        }}
      >
        <svg width="56" height="56" viewBox="0 0 56 56" className="absolute inset-0 m-auto">
          <polygon
            points="28,4 52,28 28,52 4,28"
            fill="none"
            stroke={isCritical ? '#B91C1C' : isBadQuality ? '#7C3AED' : '#DC2626'}
            strokeWidth={Math.max(1.6, strokeWidth - 0.2)}
          />
        </svg>
        <div className="relative z-10 flex flex-col items-center justify-center leading-none">
          <span
            style={{
              ...getTagTextStyle(resolved, -2),
              color: resolved.hasCustomText ? resolved.textColor : '#B91C1C',
              lineHeight: 1,
            }}
          >
            {prefix}
          </span>
          <span className="mt-0.5" style={{ ...getTagTextStyle(resolved, -2), lineHeight: 1 }}>
            {num}
          </span>
        </div>
      </div>
      <div className="mt-0.5" style={getLabelTextStyle(resolved, isBlueprint)}>
        {data.label}
      </div>
    </div>
  );
});

export const PsvNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved } = useNodeLiveStatus(id, data.visualStyle);
  const { ring, stroke, fill, strokeWidth, pulseClass, cardStyle } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected),
    resolved
  );

  return (
    <div
      style={cardStyle}
      className={`relative flex flex-col items-center rounded-lg border px-2 py-1.5 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      {/* ISA-5.1 Angled Pressure Safety Valve (PSV) with spring bonnet */}
      <svg width="58" height="58" viewBox="0 0 58 58">
        <line x1="29" y1="6" x2="29" y2="28" stroke={stroke} strokeWidth={Math.max(1.4, strokeWidth - 0.4)} />
        <polyline points="24,10 34,13 24,16 34,19 24,22" fill="none" stroke="#dc2626" strokeWidth="1.6" />
        <polygon points="18,48 29,30 40,48" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <polygon points="48,20 29,30 48,40" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
      </svg>
      <div className="text-center leading-tight">
        <div style={getTagTextStyle(resolved, -1)}>{data.tagId}</div>
        <div style={getLabelTextStyle(resolved, isBlueprint)}>{data.label}</div>
      </div>
    </div>
  );
});

export const OffPageConnectorNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved } = useNodeLiveStatus(id, data.visualStyle);
  const setActiveSheet = useWorkbenchStore((s) => s.setActiveSheet);
  const sheets = useWorkbenchStore((s) => s.sheets);
  const { ring, stroke, fill, strokeWidth, pulseClass, cardStyle } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected),
    resolved
  );
  const linkedSheet = data.linkedSheetId ? sheets.find((s) => s.id === data.linkedSheetId) : undefined;
  const dirLabel = data.connectorDirection === 'from' ? 'FROM' : 'TO';

  return (
    <div
      style={cardStyle}
      onDoubleClick={() => {
        if (data.linkedSheetId) setActiveSheet(data.linkedSheetId);
      }}
      title={linkedSheet ? `Double-click to jump to ${linkedSheet.name}` : 'Configure target sheet in Inspector'}
      className={`relative flex flex-col items-center rounded-lg border px-2 py-1.5 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-amber-50/70 text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="92" height="44" viewBox="0 0 92 44">
        <polygon
          points="4,6 70,6 88,22 70,38 4,38"
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
        />
        <text
          x="10"
          y="18"
          fontSize="8"
          fontWeight="700"
          fill={isBlueprint ? '#b45309' : '#fbbf24'}
          fontFamily="monospace"
        >
          {dirLabel} {data.streamNo ? `· ${data.streamNo}` : ''}
        </text>
        <text
          x="10"
          y="31"
          fontSize="9"
          fontWeight="700"
          fill={isBlueprint ? '#0f172a' : '#f8fafc'}
          fontFamily="monospace"
        >
          {data.tagId}
        </text>
      </svg>
      <div className="mt-0.5 text-center leading-tight max-w-[110px]">
        <div className="truncate" style={getLabelTextStyle(resolved, isBlueprint)}>
          {data.label}
        </div>
        {linkedSheet && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setActiveSheet(linkedSheet.id);
            }}
            className="mt-0.5 rounded bg-blue-600/10 px-1.5 py-0.5 font-mono text-[8.5px] font-semibold text-blue-700 hover:bg-blue-600/20"
          >
            Jump → {linkedSheet.titleBlock.drawingNumber}
          </button>
        )}
      </div>
    </div>
  );
});

export const CheckValveNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved } = useNodeLiveStatus(id, data.visualStyle);
  const { ring, stroke, fill, strokeWidth, pulseClass, cardStyle } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected),
    resolved
  );
  return (
    <div
      style={cardStyle}
      className={`relative flex flex-col items-center rounded-lg border px-2 py-1.5 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="56" height="36" viewBox="0 0 56 36">
        <line x1="8" y1="6" x2="8" y2="30" stroke={stroke} strokeWidth={strokeWidth} />
        <line x1="48" y1="6" x2="48" y2="30" stroke={stroke} strokeWidth={strokeWidth} />
        <line x1="8" y1="10" x2="48" y2="26" stroke={stroke} strokeWidth={strokeWidth} />
        <polygon points="40,19 48,26 38,27" fill={stroke} />
      </svg>
      <div className="text-center leading-tight">
        <div style={getTagTextStyle(resolved, -1)}>{data.tagId}</div>
        <div style={getLabelTextStyle(resolved, isBlueprint)}>{data.label}</div>
      </div>
    </div>
  );
});

export const GateValveNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved } = useNodeLiveStatus(id, data.visualStyle);
  const { ring, stroke, fill, strokeWidth, pulseClass, cardStyle } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected),
    resolved
  );
  return (
    <div
      style={cardStyle}
      className={`relative flex flex-col items-center rounded-lg border px-2 py-1.5 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="56" height="40" viewBox="0 0 56 40">
        <line x1="18" y1="8" x2="38" y2="8" stroke={stroke} strokeWidth={strokeWidth} />
        <line x1="28" y1="8" x2="28" y2="24" stroke={stroke} strokeWidth={Math.max(1.4, strokeWidth - 0.2)} />
        <polygon points="8,14 28,24 8,34" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <polygon points="48,14 28,24 48,34" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
      </svg>
      <div className="text-center leading-tight">
        <div style={getTagTextStyle(resolved, -1)}>{data.tagId}</div>
        <div style={getLabelTextStyle(resolved, isBlueprint)}>{data.label}</div>
      </div>
    </div>
  );
});

export const MixerNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved } = useNodeLiveStatus(id, data.visualStyle);
  const { ring, stroke, fill, strokeWidth, pulseClass, cardStyle } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected),
    resolved
  );
  return (
    <div
      style={cardStyle}
      className={`relative flex flex-col items-center rounded-xl border px-2.5 py-2 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="64" height="44" viewBox="0 0 64 44">
        <rect x="6" y="10" width="52" height="24" rx="12" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <polyline
          points="14,22 22,14 30,30 38,14 46,30 52,22"
          fill="none"
          stroke={isBlueprint ? '#0369a1' : '#38bdf8'}
          strokeWidth={strokeWidth}
        />
      </svg>
      <div className="mt-0.5 text-center leading-tight">
        <div style={getTagTextStyle(resolved)}>{data.tagId}</div>
        <div style={getLabelTextStyle(resolved, isBlueprint)}>{data.label}</div>
      </div>
    </div>
  );
});

export const FilterNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved } = useNodeLiveStatus(id, data.visualStyle);
  const { ring, stroke, fill, strokeWidth, pulseClass, cardStyle } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected),
    resolved
  );
  return (
    <div
      style={cardStyle}
      className={`relative flex flex-col items-center rounded-xl border px-2.5 py-2 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="58" height="64" viewBox="0 0 58 64">
        <rect x="10" y="8" width="38" height="48" rx="6" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <line x1="12" y1="32" x2="46" y2="32" stroke={stroke} strokeWidth={strokeWidth} strokeDasharray="3 2" />
        <line x1="12" y1="26" x2="46" y2="26" stroke={stroke} strokeWidth={Math.max(1.2, strokeWidth - 0.6)} strokeDasharray="2 3" />
        <line x1="12" y1="38" x2="46" y2="38" stroke={stroke} strokeWidth={Math.max(1.2, strokeWidth - 0.6)} strokeDasharray="2 3" />
      </svg>
      <div className="mt-0.5 text-center leading-tight">
        <div style={getTagTextStyle(resolved)}>{data.tagId}</div>
        <div style={getLabelTextStyle(resolved, isBlueprint)}>{data.label}</div>
      </div>
    </div>
  );
});

export const BoilerNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved } = useNodeLiveStatus(id, data.visualStyle);
  const { ring, stroke, fill, strokeWidth, pulseClass, cardStyle } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected),
    resolved
  );
  return (
    <div
      style={cardStyle}
      className={`relative flex flex-col items-center rounded-xl border px-2.5 py-2 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="74" height="68" viewBox="0 0 74 68">
        <rect x="8" y="16" width="58" height="42" rx="14" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <path d="M 22 46 Q 29 36 37 46 T 52 46" fill="none" stroke="#d97706" strokeWidth={strokeWidth} />
        <path d="M 28 16 Q 28 6 33 6 M 42 16 Q 42 6 47 6" fill="none" stroke={isBlueprint ? '#0d9488' : '#2dd4bf'} strokeWidth="1.6" />
      </svg>
      <div className="mt-0.5 text-center leading-tight">
        <div style={getTagTextStyle(resolved)}>{data.tagId}</div>
        <div style={getLabelTextStyle(resolved, isBlueprint)}>{data.label}</div>
      </div>
    </div>
  );
});

export const FlareNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved } = useNodeLiveStatus(id, data.visualStyle);
  const { ring, stroke, fill, strokeWidth, pulseClass, cardStyle } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected),
    resolved
  );
  return (
    <div
      style={cardStyle}
      className={`relative flex flex-col items-center rounded-xl border px-2.5 py-2 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="52" height="76" viewBox="0 0 52 76">
        <path d="M 26 6 Q 34 15 26 24 Q 18 15 26 6 Z" fill="#ef4444" stroke="#b91c1c" strokeWidth="1" />
        <polygon points="21,26 31,26 35,70 17,70" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <line x1="12" y1="70" x2="40" y2="70" stroke={stroke} strokeWidth={strokeWidth} />
      </svg>
      <div className="mt-0.5 text-center leading-tight">
        <div style={getTagTextStyle(resolved)}>{data.tagId}</div>
        <div style={getLabelTextStyle(resolved, isBlueprint)}>{data.label}</div>
      </div>
    </div>
  );
});

export const StreamFlagNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved } = useNodeLiveStatus(id, data.visualStyle);
  const { ring, stroke, fill, strokeWidth, pulseClass } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected),
    resolved
  );
  return (
    <div className={`relative flex flex-col items-center ${pulseClass}`}>
      <PortHandles />
      <div className={`rounded-md p-0.5 ${selected ? ring : ''}`}>
        <svg width="46" height="46" viewBox="0 0 46 46">
          <polygon points="23,3 43,23 23,43 3,23" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
          <text
            x="23"
            y="26"
            textAnchor="middle"
            fontSize="10"
            fontWeight="700"
            fill={isBlueprint ? '#0369a1' : '#7dd3fc'}
            fontFamily="monospace"
          >
            {data.streamNo || data.tagId}
          </text>
        </svg>
      </div>
    </div>
  );
});

export const AutoclaveNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved } = useNodeLiveStatus(id, data.visualStyle);
  const { ring, stroke, fill, strokeWidth, pulseClass, cardStyle } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected),
    resolved
  );
  return (
    <div
      style={cardStyle}
      className={`relative flex flex-col items-center rounded-xl border px-3 py-2 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="72" height="74" viewBox="0 0 72 74">
        <rect x="14" y="14" width="44" height="8" rx="2" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <path d="M18 22 L18 54 A18 14 0 0 0 54 54 L54 22 Z" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <line x1="36" y1="6" x2="36" y2="54" stroke={stroke} strokeWidth={strokeWidth} />
        <line x1="26" y1="48" x2="46" y2="48" stroke={stroke} strokeWidth={strokeWidth} />
        <circle cx="22" cy="18" r="1.8" fill={stroke} />
        <circle cx="50" cy="18" r="1.8" fill={stroke} />
      </svg>
      <div className="text-center leading-tight">
        <div style={getTagTextStyle(resolved)}>{data.tagId}</div>
        <div style={getLabelTextStyle(resolved, isBlueprint)}>{data.label}</div>
      </div>
    </div>
  );
});

export const FixedBedReactorNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved } = useNodeLiveStatus(id, data.visualStyle);
  const { ring, stroke, fill, strokeWidth, pulseClass, cardStyle } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected),
    resolved
  );
  return (
    <div
      style={cardStyle}
      className={`relative flex flex-col items-center rounded-xl border px-3 py-2 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="56" height="76" viewBox="0 0 56 76">
        <rect x="14" y="8" width="28" height="60" rx="10" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <line x1="14" y1="24" x2="42" y2="24" stroke={stroke} strokeWidth="1.2" strokeDasharray="3 2" />
        <line x1="14" y1="52" x2="42" y2="52" stroke={stroke} strokeWidth="1.2" strokeDasharray="3 2" />
        <line x1="16" y1="26" x2="40" y2="50" stroke={isBlueprint ? '#0369a1' : '#38bdf8'} strokeWidth="1.2" />
        <line x1="40" y1="26" x2="16" y2="50" stroke={isBlueprint ? '#0369a1' : '#38bdf8'} strokeWidth="1.2" />
      </svg>
      <div className="text-center leading-tight">
        <div style={getTagTextStyle(resolved)}>{data.tagId}</div>
        <div style={getLabelTextStyle(resolved, isBlueprint)}>{data.label}</div>
      </div>
    </div>
  );
});

export const MfcNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved } = useNodeLiveStatus(id, data.visualStyle);
  const { ring, stroke, fill, strokeWidth, pulseClass, cardStyle } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected),
    resolved
  );
  return (
    <div
      style={cardStyle}
      className={`relative flex flex-col items-center rounded-lg border px-2.5 py-1.5 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="62" height="38" viewBox="0 0 62 38">
        <rect x="6" y="7" width="50" height="24" rx="4" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <text x="31" y="23" textAnchor="middle" fontSize="10" fontWeight="700" fontFamily="monospace" fill={stroke}>
          MFC
        </text>
      </svg>
      <div className="text-center leading-tight">
        <div style={getTagTextStyle(resolved, -1)}>{data.tagId}</div>
        <div style={getLabelTextStyle(resolved, isBlueprint)}>{data.label}</div>
      </div>
    </div>
  );
});

export const SyringePumpNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved } = useNodeLiveStatus(id, data.visualStyle);
  const { ring, stroke, fill, strokeWidth, pulseClass, cardStyle } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected),
    resolved
  );
  return (
    <div
      style={cardStyle}
      className={`relative flex flex-col items-center rounded-lg border px-2.5 py-1.5 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="68" height="38" viewBox="0 0 68 38">
        <line x1="6" y1="19" x2="18" y2="19" stroke={stroke} strokeWidth={strokeWidth} />
        <line x1="6" y1="12" x2="6" y2="26" stroke={stroke} strokeWidth={strokeWidth} />
        <rect x="18" y="10" width="32" height="18" rx="2" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <line x1="25" y1="10" x2="25" y2="28" stroke={stroke} strokeWidth="1.2" />
        <polygon points="50,15 62,19 50,23" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
      </svg>
      <div className="text-center leading-tight">
        <div style={getTagTextStyle(resolved, -1)}>{data.tagId}</div>
        <div style={getLabelTextStyle(resolved, isBlueprint)}>{data.label}</div>
      </div>
    </div>
  );
});

export const GcAnalyzerNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved } = useNodeLiveStatus(id, data.visualStyle);
  const { ring, stroke, fill, strokeWidth, pulseClass, cardStyle } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected),
    resolved
  );
  return (
    <div
      style={cardStyle}
      className={`relative flex flex-col items-center rounded-xl border px-2.5 py-2 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="68" height="46" viewBox="0 0 68 46">
        <rect x="6" y="6" width="56" height="34" rx="4" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <polyline
          points="12,32 20,32 24,14 28,32 36,32 41,20 46,32 56,32"
          fill="none"
          stroke={isBlueprint ? '#059669' : '#34d399'}
          strokeWidth="1.8"
        />
      </svg>
      <div className="text-center leading-tight">
        <div style={getTagTextStyle(resolved, -1)}>{data.tagId}</div>
        <div style={getLabelTextStyle(resolved, isBlueprint)}>{data.label}</div>
      </div>
    </div>
  );
});

export const TubeFurnaceNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved } = useNodeLiveStatus(id, data.visualStyle);
  const { ring, stroke, fill, strokeWidth, pulseClass, cardStyle } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected),
    resolved
  );
  return (
    <div
      style={cardStyle}
      className={`relative flex flex-col items-center rounded-xl border px-2.5 py-2 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="74" height="46" viewBox="0 0 74 46">
        <rect x="10" y="6" width="54" height="34" rx="4" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <line x1="2" y1="23" x2="72" y2="23" stroke={stroke} strokeWidth="2.2" />
        <polyline points="16,12 22,16 28,12 34,16 40,12 46,16 52,12 58,16" fill="none" stroke="#d97706" strokeWidth="1.5" />
        <polyline points="16,34 22,30 28,34 34,30 40,34 46,30 52,34 58,30" fill="none" stroke="#d97706" strokeWidth="1.5" />
      </svg>
      <div className="text-center leading-tight">
        <div style={getTagTextStyle(resolved, -1)}>{data.tagId}</div>
        <div style={getLabelTextStyle(resolved, isBlueprint)}>{data.label}</div>
      </div>
    </div>
  );
});

export const CondenserNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved } = useNodeLiveStatus(id, data.visualStyle);
  const { ring, stroke, fill, strokeWidth, pulseClass, cardStyle } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected),
    resolved
  );
  return (
    <div
      style={cardStyle}
      className={`relative flex flex-col items-center rounded-xl border px-2.5 py-2 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="54" height="64" viewBox="0 0 54 64">
        <rect x="14" y="8" width="26" height="48" rx="6" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <path
          d="M27 4 L27 14 C34 17 20 23 27 27 C34 31 20 37 27 41 C34 45 20 51 27 54 L27 60"
          fill="none"
          stroke={isBlueprint ? '#0284c7' : '#38bdf8'}
          strokeWidth="1.8"
        />
      </svg>
      <div className="text-center leading-tight">
        <div style={getTagTextStyle(resolved, -1)}>{data.tagId}</div>
        <div style={getLabelTextStyle(resolved, isBlueprint)}>{data.label}</div>
      </div>
    </div>
  );
});

export const GasCylinderNode: React.FC<NodeProps<PIDNode>> = React.memo(({ id, data, selected }) => {
  const { overlay, isBlueprint, resolved } = useNodeLiveStatus(id, data.visualStyle);
  const { ring, stroke, fill, strokeWidth, pulseClass, cardStyle } = getStatusClasses(
    overlay,
    isBlueprint,
    Boolean(selected),
    resolved
  );
  return (
    <div
      style={cardStyle}
      className={`relative flex flex-col items-center rounded-xl border px-2.5 py-2 ${ring} ${pulseClass} ${
        isBlueprint ? 'bg-white text-slate-900 shadow-card' : 'bg-slate-800 text-slate-100 shadow-md'
      }`}
    >
      <AlarmBadge overlay={overlay} />
      <PortHandles />
      <svg width="46" height="68" viewBox="0 0 46 68">
        <rect x="19" y="4" width="8" height="8" rx="1" fill={fill} stroke={stroke} strokeWidth="1.4" />
        <path d="M12 24 C12 14 34 14 34 24 L34 60 L12 60 Z" fill={fill} stroke={stroke} strokeWidth={strokeWidth} />
        <line x1="12" y1="32" x2="34" y2="32" stroke={stroke} strokeWidth="1.2" />
      </svg>
      <div className="text-center leading-tight">
        <div style={getTagTextStyle(resolved, -1)}>{data.tagId}</div>
        <div style={getLabelTextStyle(resolved, isBlueprint)}>{data.label}</div>
      </div>
    </div>
  );
});

export const PID_NODE_TYPES = {
  cstr: CSTRNode,
  column: ColumnNode,
  heatExchanger: HeatExchangerNode,
  pump: PumpNode,
  tank: TankNode,
  valve: ValveNode,
  sensor: SensorBubbleNode,
  controller: ControllerNode,
  compressor: CompressorNode,
  separator: SeparatorNode,
  heater: HeaterNode,
  sis: SisInterlockNode,
  psv: PsvNode,
  offPageConnector: OffPageConnectorNode,
  checkValve: CheckValveNode,
  gateValve: GateValveNode,
  mixer: MixerNode,
  filter: FilterNode,
  boiler: BoilerNode,
  flare: FlareNode,
  streamFlag: StreamFlagNode,
  autoclave: AutoclaveNode,
  fixedBedReactor: FixedBedReactorNode,
  mfc: MfcNode,
  syringePump: SyringePumpNode,
  gcAnalyzer: GcAnalyzerNode,
  tubeFurnace: TubeFurnaceNode,
  condenser: CondenserNode,
  gasCylinder: GasCylinderNode,
};

export const ISA_NODE_TYPES = PID_NODE_TYPES;
