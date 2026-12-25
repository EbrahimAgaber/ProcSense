import React from 'react';
import {
  Activity,
  Container,
  Cylinder,
  Fan,
  Flame,
  Gauge,
  GitBranch,
  ShieldAlert,
  Sliders,
  ThermometerSun,
  TriangleAlert,
  Wind,
} from 'lucide-react';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { PIDNodeKind } from '../../types';

type PaletteGroup = 'Equipment' | 'Instruments' | 'Safety';

const PALETTE_ITEMS: Array<{
  kind: PIDNodeKind;
  label: string;
  code: string;
  tip: string;
  icon: React.ReactNode;
  group: PaletteGroup;
}> = [
  { kind: 'cstr', label: 'Reactor', code: 'R-xxx', tip: 'CSTR Reactor vessel', icon: <Flame className="h-4 w-4 text-piw-accent" />, group: 'Equipment' },
  { kind: 'column', label: 'Column', code: 'T-xxx', tip: 'Distillation column', icon: <Cylinder className="h-4 w-4 text-piw-accent" />, group: 'Equipment' },
  { kind: 'heatExchanger', label: 'Exchanger', code: 'E-xxx', tip: 'Shell & tube heat exchanger', icon: <Activity className="h-4 w-4 text-piw-accent" />, group: 'Equipment' },
  { kind: 'pump', label: 'Pump', code: 'P-xxx', tip: 'Centrifugal feed pump', icon: <Fan className="h-4 w-4 text-piw-accent" />, group: 'Equipment' },
  { kind: 'compressor', label: 'Compressor', code: 'K-xxx', tip: 'Centrifugal gas compressor', icon: <Wind className="h-4 w-4 text-piw-accent" />, group: 'Equipment' },
  { kind: 'separator', label: 'Separator', code: 'V-xxx', tip: 'Flash separator drum', icon: <Container className="h-4 w-4 text-piw-accent" />, group: 'Equipment' },
  { kind: 'heater', label: 'Heater', code: 'H-xxx', tip: 'Fired heater / reboiler', icon: <ThermometerSun className="h-4 w-4 text-amber-600" />, group: 'Equipment' },
  { kind: 'tank', label: 'Tank', code: 'TK-xxx', tip: 'Storage tank', icon: <Container className="h-4 w-4 text-slate-600" />, group: 'Equipment' },
  { kind: 'valve', label: 'Valve', code: 'V-xxx', tip: 'Control valve', icon: <GitBranch className="h-4 w-4 text-amber-600" />, group: 'Equipment' },
  { kind: 'sensor', label: 'Sensor', code: 'TT/PT/FT', tip: 'Measurement transmitter bubble', icon: <Gauge className="h-4 w-4 text-emerald-600" />, group: 'Instruments' },
  { kind: 'controller', label: 'Controller', code: 'TC/LC/FC', tip: 'PID feedback controller', icon: <Sliders className="h-4 w-4 text-slate-700" />, group: 'Instruments' },
  { kind: 'sis', label: 'Interlock', code: 'SIS-xxx', tip: 'Safety instrumented system interlock', icon: <ShieldAlert className="h-4 w-4 text-red-600" />, group: 'Safety' },
  { kind: 'psv', label: 'Relief Valve', code: 'PSV-xxx', tip: 'Pressure safety relief valve', icon: <TriangleAlert className="h-4 w-4 text-red-600" />, group: 'Safety' },
];

export const PIDPalette: React.FC = () => {
  const addNode = useWorkbenchStore((s) => s.addNode);

  const onDragStart = (e: React.DragEvent, kind: PIDNodeKind) => {
    e.dataTransfer.setData('application/piw-node-kind', kind);
    e.dataTransfer.effectAllowed = 'move';
  };

  return (
    <aside
      aria-label="Flowsheet Symbol Library"
      className="flex h-full w-[212px] shrink-0 flex-col border-r border-slate-200/80 bg-white px-3 py-3 text-xs select-none"
    >
      <div className="mb-2.5 flex items-center justify-between px-0.5">
        <span className="text-[12.5px] font-semibold text-slate-900">Symbols</span>
        <span className="text-[10px] font-medium text-slate-400">ISA-5.1</span>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto pr-0.5">
        {(['Equipment', 'Instruments', 'Safety'] as const).map((grp) => (
          <div key={grp}>
            <div className="mb-1.5 px-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              {grp}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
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
                  title={`${item.tip} — Drag onto canvas or click to add`}
                  className="group flex cursor-grab flex-col items-center justify-center gap-1 rounded-lg border border-slate-200/80 bg-slate-50/50 px-1.5 py-2 text-center transition-all hover:border-blue-300 hover:bg-blue-50/50 hover:shadow-xs active:cursor-grabbing"
                >
                  <span className="transition-transform group-hover:scale-105">{item.icon}</span>
                  <span className="w-full truncate text-[11px] font-medium text-slate-800 leading-tight">
                    {item.label}
                  </span>
                  <span className="font-mono text-[9px] text-slate-400 leading-none">
                    {item.code}
                  </span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="mt-2 border-t border-slate-100 pt-2 text-center text-[10.5px] text-slate-400">
        Drag or click any symbol to add
      </div>
    </aside>
  );
};
