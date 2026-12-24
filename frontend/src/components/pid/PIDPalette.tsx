import React from 'react';
import {
  Activity,
  Container,
  Cylinder,
  Fan,
  Flame,
  Gauge,
  GitBranch,
  Sliders,
} from 'lucide-react';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { PIDNodeKind } from '../../types';

const PALETTE_ITEMS: Array<{
  kind: PIDNodeKind;
  label: string;
  code: string;
  icon: React.ReactNode;
  group: 'Equipment' | 'Instrumentation';
}> = [
  { kind: 'cstr', label: 'CSTR Reactor', code: 'R-xxx', icon: <Flame className="h-4 w-4 text-piw-accent" />, group: 'Equipment' },
  { kind: 'column', label: 'Distillation Col', code: 'T-xxx', icon: <Cylinder className="h-4 w-4 text-piw-accent" />, group: 'Equipment' },
  { kind: 'heatExchanger', label: 'Heat Exchanger', code: 'E-xxx', icon: <Activity className="h-4 w-4 text-piw-accent" />, group: 'Equipment' },
  { kind: 'pump', label: 'Pump', code: 'P-xxx', icon: <Fan className="h-4 w-4 text-piw-accent" />, group: 'Equipment' },
  { kind: 'tank', label: 'Storage Tank', code: 'TK-xxx', icon: <Container className="h-4 w-4 text-piw-accent" />, group: 'Equipment' },
  { kind: 'valve', label: 'Control Valve', code: 'V-xxx', icon: <GitBranch className="h-4 w-4 text-piw-warn" />, group: 'Equipment' },
  { kind: 'sensor', label: 'Sensor Bubble', code: 'TT/PT/FT/LT', icon: <Gauge className="h-4 w-4 text-piw-nominal" />, group: 'Instrumentation' },
  { kind: 'controller', label: 'PID Controller', code: 'TC/LC/FC', icon: <Sliders className="h-4 w-4 text-slate-700" />, group: 'Instrumentation' },
];

export const PIDPalette: React.FC = () => {
  const edgeDrawMode = useWorkbenchStore((s) => s.edgeDrawMode);
  const setEdgeDrawMode = useWorkbenchStore((s) => s.setEdgeDrawMode);
  const addNode = useWorkbenchStore((s) => s.addNode);

  const onDragStart = (e: React.DragEvent, kind: PIDNodeKind) => {
    e.dataTransfer.setData('application/piw-node-kind', kind);
    e.dataTransfer.effectAllowed = 'move';
  };

  return (
    <aside
      aria-label="ISA-5.1 Symbol Library"
      className="flex h-full w-52 shrink-0 flex-col border-r border-piw-border bg-piw-surface p-3.5 text-xs"
    >
      <div className="mb-3 text-[13px] font-semibold text-piw-ink">
        ISA-5.1 Library
      </div>

      {/* Connection stream segmented control */}
      <div className="mb-4">
        <div className="mb-1.5 text-[11px] font-medium text-piw-inkMuted">Connection Line</div>
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-piw-subtle p-1" role="group" aria-label="Connection line type">
          <button
            onClick={() => setEdgeDrawMode('process')}
            aria-pressed={edgeDrawMode === 'process'}
            className={`rounded-md px-2 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
              edgeDrawMode === 'process'
                ? 'bg-piw-surface text-piw-accent shadow-xs'
                : 'text-piw-inkSecondary hover:text-piw-ink'
            }`}
          >
            ─── Process
          </button>
          <button
            onClick={() => setEdgeDrawMode('signal')}
            aria-pressed={edgeDrawMode === 'signal'}
            className={`rounded-md px-2 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
              edgeDrawMode === 'signal'
                ? 'bg-piw-surface text-piw-warn shadow-xs'
                : 'text-piw-inkSecondary hover:text-piw-ink'
            }`}
          >
            - - Signal
          </button>
        </div>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto pr-0.5">
        {(['Equipment', 'Instrumentation'] as const).map((grp) => (
          <div key={grp}>
            <div className="mb-1.5 text-[11px] font-medium text-piw-inkMuted">{grp}</div>
            <div className="space-y-1">
              {PALETTE_ITEMS.filter((i) => i.group === grp).map((item) => (
                <button
                  key={item.kind}
                  type="button"
                  draggable
                  onDragStart={(e) => onDragStart(e, item.kind)}
                  onClick={() =>
                    addNode(item.kind, {
                      x: 240 + Math.round(Math.random() * 240),
                      y: 120 + Math.round(Math.random() * 180),
                    })
                  }
                  title="Drag onto canvas or click to place"
                  className="flex w-full cursor-grab items-center gap-2.5 rounded-lg border border-piw-border bg-piw-surface px-2.5 py-2 text-left transition-colors hover:border-piw-borderStrong hover:bg-piw-canvas active:cursor-grabbing"
                >
                  {item.icon}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12px] font-medium text-piw-ink">{item.label}</div>
                    <div className="font-mono text-[10px] text-piw-inkMuted">{item.code}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="mt-3 border-t border-piw-border pt-2.5 text-[11px] leading-relaxed text-piw-inkMuted">
        Drag or click symbols to place. Connect ports to build streams and control loops.
      </div>
    </aside>
  );
};
