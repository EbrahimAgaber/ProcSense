import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowRightLeft,
  Container,
  Cylinder,
  Diamond,
  Fan,
  Filter,
  Flame,
  FlaskConical,
  Gauge,
  GitBranch,
  Microscope,
  Search,
  ShieldAlert,
  Shuffle,
  Sliders,
  Syringe,
  ThermometerSun,
  TriangleAlert,
  Wind,
} from 'lucide-react';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { PIDNodeKind } from '../../types';

type PaletteGroup = 'Equipment' | 'Valves & Piping' | 'Instruments' | 'Safety' | 'Lab & Pilot Setup' | 'PFD & Sheets';

const PALETTE_ITEMS: Array<{
  kind: PIDNodeKind;
  label: string;
  code: string;
  tip: string;
  icon: React.ReactNode;
  group: PaletteGroup;
}> = [
  { kind: 'cstr', label: 'Reactor', code: 'R-xxx', tip: 'CSTR Reactor vessel', icon: <Flame className="h-4 w-4 text-piw-accent" />, group: 'Equipment' },
  { kind: 'column', label: 'Column', code: 'T-xxx', tip: 'Distillation / absorption column', icon: <Cylinder className="h-4 w-4 text-piw-accent" />, group: 'Equipment' },
  { kind: 'heatExchanger', label: 'Exchanger', code: 'E-xxx', tip: 'Shell & tube heat exchanger', icon: <Activity className="h-4 w-4 text-piw-accent" />, group: 'Equipment' },
  { kind: 'pump', label: 'Pump', code: 'P-xxx', tip: 'Centrifugal feed/reflux pump', icon: <Fan className="h-4 w-4 text-piw-accent" />, group: 'Equipment' },
  { kind: 'compressor', label: 'Compressor', code: 'K-xxx', tip: 'Centrifugal gas compressor', icon: <Wind className="h-4 w-4 text-piw-accent" />, group: 'Equipment' },
  { kind: 'separator', label: 'Separator', code: 'V-xxx', tip: 'Flash / reflux drum separator', icon: <Container className="h-4 w-4 text-piw-accent" />, group: 'Equipment' },
  { kind: 'heater', label: 'Heater', code: 'H-xxx', tip: 'Fired heater / kettle reboiler', icon: <ThermometerSun className="h-4 w-4 text-amber-600" />, group: 'Equipment' },
  { kind: 'boiler', label: 'Boiler', code: 'B-xxx', tip: 'Utility steam boiler', icon: <Flame className="h-4 w-4 text-teal-600" />, group: 'Equipment' },
  { kind: 'tank', label: 'Tank', code: 'TK-xxx', tip: 'Atmospheric storage tank', icon: <Container className="h-4 w-4 text-slate-600" />, group: 'Equipment' },
  { kind: 'mixer', label: 'Mixer', code: 'M-xxx', tip: 'Inline static mixer', icon: <Shuffle className="h-4 w-4 text-piw-accent" />, group: 'Equipment' },
  { kind: 'filter', label: 'Filter', code: 'F-xxx', tip: 'Process cartridge / screen filter', icon: <Filter className="h-4 w-4 text-slate-600" />, group: 'Equipment' },

  { kind: 'valve', label: 'Control Valve', code: 'V-xxx', tip: 'Pneumatic/electric control valve', icon: <GitBranch className="h-4 w-4 text-amber-600" />, group: 'Valves & Piping' },
  { kind: 'gateValve', label: 'Gate Valve', code: 'GV-xxx', tip: 'Manual isolation / block valve', icon: <GitBranch className="h-4 w-4 text-slate-600" />, group: 'Valves & Piping' },
  { kind: 'checkValve', label: 'Check Valve', code: 'CV-xxx', tip: 'Non-return check valve', icon: <ArrowRightLeft className="h-4 w-4 text-slate-600" />, group: 'Valves & Piping' },

  { kind: 'sensor', label: 'Sensor', code: 'TT/PT/FT', tip: 'Field-mounted transmitter bubble', icon: <Gauge className="h-4 w-4 text-emerald-600" />, group: 'Instruments' },
  { kind: 'controller', label: 'Controller', code: 'TC/LC/FC', tip: 'DCS PID feedback controller', icon: <Sliders className="h-4 w-4 text-slate-700" />, group: 'Instruments' },

  { kind: 'sis', label: 'Interlock', code: 'SIS-xxx', tip: 'Safety instrumented system interlock', icon: <ShieldAlert className="h-4 w-4 text-red-600" />, group: 'Safety' },
  { kind: 'psv', label: 'Relief Valve', code: 'PSV-xxx', tip: 'Pressure safety relief valve', icon: <TriangleAlert className="h-4 w-4 text-red-600" />, group: 'Safety' },
  { kind: 'flare', label: 'Flare Stack', code: 'FL-xxx', tip: 'Relief / plant flare stack', icon: <Flame className="h-4 w-4 text-red-600" />, group: 'Safety' },

  { kind: 'autoclave', label: 'Autoclave', code: 'AC-xxx', tip: 'High-pressure stirred batch autoclave', icon: <FlaskConical className="h-4 w-4 text-indigo-600" />, group: 'Lab & Pilot Setup' },
  { kind: 'fixedBedReactor', label: 'Fixed-Bed', code: 'FBR-xxx', tip: 'Catalytic tubular fixed-bed reactor', icon: <Cylinder className="h-4 w-4 text-indigo-600" />, group: 'Lab & Pilot Setup' },
  { kind: 'mfc', label: 'Mass Flow', code: 'MFC-xxx', tip: 'Thermal mass flow controller', icon: <Sliders className="h-4 w-4 text-emerald-600" />, group: 'Lab & Pilot Setup' },
  { kind: 'syringePump', label: 'Syringe Pump', code: 'SP-xxx', tip: 'Precision syringe / HPLC metering pump', icon: <Syringe className="h-4 w-4 text-indigo-600" />, group: 'Lab & Pilot Setup' },
  { kind: 'gcAnalyzer', label: 'GC / FTIR', code: 'AT-xxx', tip: 'Online GC / HPLC / FTIR process analyzer', icon: <Microscope className="h-4 w-4 text-emerald-600" />, group: 'Lab & Pilot Setup' },
  { kind: 'tubeFurnace', label: 'Tube Furnace', code: 'FN-xxx', tip: 'Split electric tube furnace / oven', icon: <ThermometerSun className="h-4 w-4 text-amber-600" />, group: 'Lab & Pilot Setup' },
  { kind: 'condenser', label: 'Condenser', code: 'CN-xxx', tip: 'Lab reflux condenser / cold trap', icon: <Activity className="h-4 w-4 text-sky-600" />, group: 'Lab & Pilot Setup' },
  { kind: 'gasCylinder', label: 'Gas Cylinder', code: 'GC-xxx', tip: 'High-pressure gas cylinder & regulator', icon: <Container className="h-4 w-4 text-slate-600" />, group: 'Lab & Pilot Setup' },

  { kind: 'offPageConnector', label: 'Off-Page', code: 'OPC-xxx', tip: 'Cross-sheet connector (links sheets)', icon: <ArrowRightLeft className="h-4 w-4 text-amber-700" />, group: 'PFD & Sheets' },
  { kind: 'streamFlag', label: 'Stream Flag', code: 'S-xxx', tip: 'PFD stream number diamond', icon: <Diamond className="h-4 w-4 text-sky-700" />, group: 'PFD & Sheets' },
];

const GROUP_ORDER: PaletteGroup[] = [
  'Equipment',
  'Valves & Piping',
  'Instruments',
  'Safety',
  'Lab & Pilot Setup',
  'PFD & Sheets',
];

export const PIDPalette: React.FC = () => {
  const addNode = useWorkbenchStore((s) => s.addNode);
  const [query, setQuery] = useState('');

  const onDragStart = (e: React.DragEvent, kind: PIDNodeKind) => {
    e.dataTransfer.setData('application/piw-node-kind', kind);
    e.dataTransfer.effectAllowed = 'move';
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return PALETTE_ITEMS;
    return PALETTE_ITEMS.filter(
      (i) =>
        i.label.toLowerCase().includes(q) ||
        i.code.toLowerCase().includes(q) ||
        i.tip.toLowerCase().includes(q) ||
        i.group.toLowerCase().includes(q)
    );
  }, [query]);

  return (
    <aside
      aria-label="Flowsheet Symbol Library"
      className="flex h-full w-[220px] shrink-0 flex-col border-r border-slate-200/80 bg-white px-3 py-2.5 text-xs select-none"
    >
      <div className="mb-2 flex items-center justify-between px-0.5">
        <span className="text-[12.5px] font-semibold text-slate-900">Symbols</span>
        <span className="font-mono text-[9.5px] font-medium text-slate-400">ISA-5.1 · {PALETTE_ITEMS.length}</span>
      </div>

      <div className="relative mb-2.5">
        <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-400" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter symbols…"
          aria-label="Filter flowsheet symbols"
          className="w-full rounded-md border border-slate-200 bg-slate-50/80 py-1 pl-6 pr-2 text-[11px] text-slate-800 placeholder:text-slate-400 focus:border-piw-accent focus:bg-white focus:outline-none"
        />
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto pr-0.5">
        {GROUP_ORDER.map((grp) => {
          const items = filtered.filter((i) => i.group === grp);
          if (items.length === 0) return null;
          return (
            <div key={grp}>
              <div className="mb-1.5 px-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                {grp}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {items.map((item) => (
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
                    <span className="w-full truncate text-[10.5px] font-medium text-slate-800 leading-tight">
                      {item.label}
                    </span>
                    <span className="font-mono text-[9px] text-slate-400 leading-none">
                      {item.code}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-2 border-t border-slate-100 pt-2 text-center text-[10px] text-slate-400">
        Drag or click any symbol to add
      </div>
    </aside>
  );
};
