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
  { kind: 'cstr', label: 'CSTR Reactor', code: 'R-xxx', icon: <Flame className="h-4 w-4 text-sky-400" />, group: 'Equipment' },
  { kind: 'column', label: 'Distillation Col', code: 'T-xxx', icon: <Cylinder className="h-4 w-4 text-sky-400" />, group: 'Equipment' },
  { kind: 'heatExchanger', label: 'Heat Exchanger', code: 'E-xxx', icon: <Activity className="h-4 w-4 text-sky-400" />, group: 'Equipment' },
  { kind: 'pump', label: 'Pump', code: 'P-xxx', icon: <Fan className="h-4 w-4 text-sky-400" />, group: 'Equipment' },
  { kind: 'tank', label: 'Storage Tank', code: 'TK-xxx', icon: <Container className="h-4 w-4 text-sky-400" />, group: 'Equipment' },
  { kind: 'valve', label: 'Control Valve', code: 'V-xxx', icon: <GitBranch className="h-4 w-4 text-amber-400" />, group: 'Equipment' },
  { kind: 'sensor', label: 'Sensor Bubble', code: 'TT/PT/FT/LT', icon: <Gauge className="h-4 w-4 text-emerald-400" />, group: 'Instrumentation' },
  { kind: 'controller', label: 'PID Controller', code: 'TC/LC/FC', icon: <Sliders className="h-4 w-4 text-fuchsia-400" />, group: 'Instrumentation' },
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
    <div className="flex h-full w-48 shrink-0 flex-col border-r border-dcs-border bg-dcs-surface p-2.5 text-xs">
      <div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
        ISA-5.1 Library
      </div>

      {/* Edge mode selector */}
      <div className="mb-3 rounded-lg border border-dcs-border bg-dcs-bg p-1.5">
        <div className="mb-1 text-[10px] font-semibold text-slate-400">Connection Type</div>
        <div className="grid grid-cols-2 gap-1">
          <button
            onClick={() => setEdgeDrawMode('process')}
            className={`rounded px-1.5 py-1 text-[10px] font-semibold transition ${
              edgeDrawMode === 'process'
                ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/60'
                : 'text-slate-400 hover:bg-slate-800'
            }`}
          >
            ─── Process
          </button>
          <button
            onClick={() => setEdgeDrawMode('signal')}
            className={`rounded px-1.5 py-1 text-[10px] font-semibold transition ${
              edgeDrawMode === 'signal'
                ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/60'
                : 'text-slate-400 hover:bg-slate-800'
            }`}
          >
            - - Signal
          </button>
        </div>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto pr-0.5">
        {(['Equipment', 'Instrumentation'] as const).map((grp) => (
          <div key={grp}>
            <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
              {grp}
            </div>
            <div className="space-y-1.5">
              {PALETTE_ITEMS.filter((i) => i.group === grp).map((item) => (
                <div
                  key={item.kind}
                  draggable
                  onDragStart={(e) => onDragStart(e, item.kind)}
                  onClick={() =>
                    addNode(item.kind, {
                      x: 240 + Math.round(Math.random() * 240),
                      y: 120 + Math.round(Math.random() * 180),
                    })
                  }
                  title="Drag onto canvas or click to add"
                  className="flex cursor-grab items-center gap-2 rounded-lg border border-dcs-border bg-dcs-panel/80 px-2 py-1.5 transition hover:border-sky-500/60 hover:bg-slate-800 active:cursor-grabbing"
                >
                  {item.icon}
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-slate-200">{item.label}</div>
                    <div className="font-mono text-[9px] text-slate-500">{item.code}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="mt-2 border-t border-dcs-border pt-2 text-[10px] text-slate-500">
        Drag or click symbols to place. Connect ports to build streams &amp; loops.
      </div>
    </div>
  );
};
