import { MarkerType } from '@xyflow/react';
import type { InstrumentClass, PIDEdge, PIDNode, TagSpec } from '../types';

export function inferInstrumentClass(tagId: string): InstrumentClass {
  const upper = tagId.toUpperCase();
  if (
    upper.endsWith('.OP') ||
    upper.startsWith('TC-') ||
    upper.startsWith('LC-') ||
    upper.startsWith('FC-') ||
    upper.startsWith('FV-') ||
    upper.startsWith('LV-') ||
    upper.startsWith('TV-')
  ) {
    return 'OP';
  }
  if (upper.startsWith('TT') || upper.startsWith('TI')) return 'TT';
  if (upper.startsWith('LT') || upper.startsWith('LI')) return 'LT';
  if (upper.startsWith('FT') || upper.startsWith('FI')) return 'FT';
  if (upper.startsWith('PT') || upper.startsWith('PI')) return 'PT';
  if (upper.startsWith('AT') || upper.startsWith('AI')) return 'AT';
  return 'CUSTOM';
}

export function defaultInstrumentSigma(instClass: InstrumentClass, spanOrMean = 100): number {
  switch (instClass) {
    case 'TT':
      return 0.5; // Thermocouple ±0.5 K / °C
    case 'LT':
      return 0.5; // DP Level ±0.5% span (0-100%)
    case 'FT':
      return Number(Math.max(0.5, Math.abs(spanOrMean) * 0.01).toFixed(3)); // Flowmeter ±1.0% reading
    case 'PT':
      return 0.015; // Pressure ±0.25% of ~6 bar span
    case 'AT':
      return Number(Math.max(0.005, Math.abs(spanOrMean) * 0.02).toFixed(4)); // Analyzer ±2.0%
    case 'OP':
      return 0.4; // Valve positioner / OP noise (%)
    default:
      return Number(Math.max(0.05, Math.abs(spanOrMean) * 0.01).toFixed(4));
  }
}

export const DEFAULT_CSTR_NODES: PIDNode[] = [
  {
    id: 'p-101',
    type: 'pump',
    position: { x: 40, y: 215 },
    data: { tagId: 'P-101', kind: 'pump', label: 'Feed Pump', subtitle: 'Centrifugal' },
  },
  {
    id: 'ft-101',
    type: 'sensor',
    position: { x: 165, y: 105 },
    data: { tagId: 'FT-101', kind: 'sensor', label: 'Feed Flow', subtitle: 'L/min' },
  },
  {
    id: 'fv-101',
    type: 'valve',
    position: { x: 245, y: 220 },
    data: { tagId: 'FV-101', kind: 'valve', label: 'Feed Valve', subtitle: 'FCV' },
  },
  {
    id: 'cstr-101',
    type: 'cstr',
    position: { x: 410, y: 155 },
    data: { tagId: 'CSTR-101', kind: 'cstr', label: 'Exothermic CSTR', subtitle: 'A → B Jacketed' },
  },
  {
    id: 'pt-101',
    type: 'sensor',
    position: { x: 445, y: 20 },
    data: { tagId: 'PT-101', kind: 'sensor', label: 'Reactor Press', subtitle: 'bar' },
  },
  {
    id: 'tt-101',
    type: 'sensor',
    position: { x: 615, y: 75 },
    data: { tagId: 'TT-101', kind: 'sensor', label: 'Reactor Temp', subtitle: 'K' },
  },
  {
    id: 'tc-101',
    type: 'controller',
    position: { x: 750, y: 185 },
    data: { tagId: 'TC-101', kind: 'controller', label: 'Temp PID', subtitle: 'SP 350 K' },
  },
  {
    id: 'tt-102',
    type: 'sensor',
    position: { x: 585, y: 315 },
    data: { tagId: 'TT-102', kind: 'sensor', label: 'Jacket Temp', subtitle: 'K' },
  },
  {
    id: 'tv-101',
    type: 'valve',
    position: { x: 425, y: 415 },
    data: { tagId: 'TV-101', kind: 'valve', label: 'Cooling Valve', subtitle: 'TCV' },
  },
  {
    id: 'ft-102',
    type: 'sensor',
    position: { x: 255, y: 405 },
    data: { tagId: 'FT-102', kind: 'sensor', label: 'Coolant Flow', subtitle: 'L/min' },
  },
  {
    id: 'lt-101',
    type: 'sensor',
    position: { x: 615, y: 210 },
    data: { tagId: 'LT-101', kind: 'sensor', label: 'Reactor Level', subtitle: '%' },
  },
  {
    id: 'lc-101',
    type: 'controller',
    position: { x: 750, y: 310 },
    data: { tagId: 'LC-101', kind: 'controller', label: 'Level PID', subtitle: 'SP 60%' },
  },
  {
    id: 'lv-101',
    type: 'valve',
    position: { x: 745, y: 425 },
    data: { tagId: 'LV-101', kind: 'valve', label: 'Outlet Valve', subtitle: 'LCV' },
  },
  {
    id: 'at-101',
    type: 'sensor',
    position: { x: 895, y: 415 },
    data: { tagId: 'AT-101', kind: 'sensor', label: 'Product Conc A', subtitle: 'mol/L' },
  },
];

const processEdgeStyle = { stroke: '#0369a1', strokeWidth: 2.25 };
const signalEdgeStyle = { stroke: '#b45309', strokeWidth: 1.75, strokeDasharray: '6 4' };

export const DEFAULT_CSTR_EDGES: PIDEdge[] = [
  // Process streams (solid) — equipment & valves only, never terminating inside a transmitter bubble
  {
    id: 'e-p101-fv101',
    source: 'p-101',
    target: 'fv-101',
    type: 'smoothstep',
    style: processEdgeStyle,
    markerEnd: { type: MarkerType.ArrowClosed, color: '#0369a1' },
    data: { streamType: 'process' },
  },
  {
    id: 'e-fv101-cstr',
    source: 'fv-101',
    target: 'cstr-101',
    type: 'smoothstep',
    style: processEdgeStyle,
    markerEnd: { type: MarkerType.ArrowClosed, color: '#0369a1' },
    data: { streamType: 'process' },
  },
  {
    id: 'e-tv101-cstr',
    source: 'tv-101',
    target: 'cstr-101',
    targetHandle: 'bottom',
    type: 'smoothstep',
    style: processEdgeStyle,
    markerEnd: { type: MarkerType.ArrowClosed, color: '#0369a1' },
    data: { streamType: 'process' },
  },
  {
    id: 'e-cstr-lv101',
    source: 'cstr-101',
    sourceHandle: 'right',
    target: 'lv-101',
    type: 'smoothstep',
    style: processEdgeStyle,
    markerEnd: { type: MarkerType.ArrowClosed, color: '#0369a1' },
    data: { streamType: 'process' },
  },
  // Control & instrument measurement tap signals (dashed ISA-5.1 signal lines)
  {
    id: 's-fv101-ft101',
    source: 'fv-101',
    target: 'ft-101',
    type: 'smoothstep',
    style: signalEdgeStyle,
    data: { streamType: 'signal' },
  },
  {
    id: 's-tv101-ft102',
    source: 'tv-101',
    target: 'ft-102',
    type: 'smoothstep',
    style: signalEdgeStyle,
    data: { streamType: 'signal' },
  },
  {
    id: 's-lv101-at101',
    source: 'lv-101',
    target: 'at-101',
    type: 'smoothstep',
    style: signalEdgeStyle,
    data: { streamType: 'signal' },
  },
  {
    id: 's-cstr-pt101',
    source: 'cstr-101',
    sourceHandle: 'top',
    target: 'pt-101',
    type: 'smoothstep',
    style: signalEdgeStyle,
    data: { streamType: 'signal' },
  },
  {
    id: 's-cstr-tt101',
    source: 'cstr-101',
    sourceHandle: 'right',
    target: 'tt-101',
    type: 'smoothstep',
    style: signalEdgeStyle,
    data: { streamType: 'signal' },
  },
  {
    id: 's-tt101-tc101',
    source: 'tt-101',
    target: 'tc-101',
    type: 'smoothstep',
    style: signalEdgeStyle,
    markerEnd: { type: MarkerType.ArrowClosed, color: '#b45309' },
    data: { streamType: 'signal' },
  },
  {
    id: 's-tc101-tv101',
    source: 'tc-101',
    target: 'tv-101',
    type: 'smoothstep',
    style: signalEdgeStyle,
    markerEnd: { type: MarkerType.ArrowClosed, color: '#b45309' },
    data: { streamType: 'signal' },
  },
  {
    id: 's-cstr-tt102',
    source: 'cstr-101',
    sourceHandle: 'bottom',
    target: 'tt-102',
    type: 'smoothstep',
    style: signalEdgeStyle,
    data: { streamType: 'signal' },
  },
  {
    id: 's-cstr-lt101',
    source: 'cstr-101',
    sourceHandle: 'right',
    target: 'lt-101',
    type: 'smoothstep',
    style: signalEdgeStyle,
    data: { streamType: 'signal' },
  },
  {
    id: 's-lt101-lc101',
    source: 'lt-101',
    target: 'lc-101',
    type: 'smoothstep',
    style: signalEdgeStyle,
    markerEnd: { type: MarkerType.ArrowClosed, color: '#b45309' },
    data: { streamType: 'signal' },
  },
  {
    id: 's-lc101-lv101',
    source: 'lc-101',
    target: 'lv-101',
    type: 'smoothstep',
    style: signalEdgeStyle,
    markerEnd: { type: MarkerType.ArrowClosed, color: '#b45309' },
    data: { streamType: 'signal' },
  },
];

export const DEFAULT_TAG_REGISTRY: Record<string, TagSpec> = {
  'P-101': {
    tagId: 'P-101',
    nodeId: 'p-101',
    kind: 'pump',
    description: 'Reactant A Feed Pump',
    units: 'L/min',
    instrumentClass: 'CUSTOM',
  },
  'FV-101': {
    tagId: 'FV-101',
    nodeId: 'fv-101',
    kind: 'valve',
    description: 'Feed Control Valve',
    units: '%',
    instrumentClass: 'OP',
  },
  // Valves display live controller output without duplicating ISA-18.2 alarm thresholds owned by LC-101 / TC-101
  'LV-101': {
    tagId: 'LV-101',
    nodeId: 'lv-101',
    kind: 'valve',
    description: 'Reactor Outlet Control Valve',
    units: '%',
    instrumentClass: 'OP',
    mappedColumn: 'LC-101.OP',
  },
  'TV-101': {
    tagId: 'TV-101',
    nodeId: 'tv-101',
    kind: 'valve',
    description: 'Cooling Jacket Control Valve',
    units: '%',
    instrumentClass: 'OP',
    mappedColumn: 'TC-101.OP',
  },
  'CSTR-101': {
    tagId: 'CSTR-101',
    nodeId: 'cstr-101',
    kind: 'cstr',
    description: 'Jacketed Exothermic CSTR (A → B)',
    units: 'K',
    instrumentClass: 'CUSTOM',
  },
  'TT-101': {
    tagId: 'TT-101',
    nodeId: 'tt-101',
    kind: 'sensor',
    description: 'Reactor Core Temperature',
    units: 'K',
    instrumentClass: 'TT',
    mappedColumn: 'TT-101',
    normalMin: 347,
    normalMax: 353,
    lo: 344,
    hi: 357,
    lolo: 338,
    hihi: 365,
  },
  'TT-102': {
    tagId: 'TT-102',
    nodeId: 'tt-102',
    kind: 'sensor',
    description: 'Cooling Jacket Temperature',
    units: 'K',
    instrumentClass: 'TT',
    mappedColumn: 'TT-102',
    normalMin: 312,
    normalMax: 322,
    lo: 306,
    hi: 328,
    lolo: 300,
    hihi: 336,
  },
  'LT-101': {
    tagId: 'LT-101',
    nodeId: 'lt-101',
    kind: 'sensor',
    description: 'Reactor Liquid Level (DP)',
    units: '%',
    instrumentClass: 'LT',
    mappedColumn: 'LT-101',
    normalMin: 55,
    normalMax: 65,
    lo: 48,
    hi: 70,
    lolo: 38,
    hihi: 80,
  },
  'FT-101': {
    tagId: 'FT-101',
    nodeId: 'ft-101',
    kind: 'sensor',
    description: 'Reactant Feed Flowrate',
    units: 'L/min',
    instrumentClass: 'FT',
    mappedColumn: 'FT-101',
    normalMin: 94,
    normalMax: 106,
    lo: 88,
    hi: 112,
    lolo: 78,
    hihi: 122,
  },
  'FT-102': {
    tagId: 'FT-102',
    nodeId: 'ft-102',
    kind: 'sensor',
    description: 'Coolant Jacket Flowrate',
    units: 'L/min',
    instrumentClass: 'FT',
    mappedColumn: 'FT-102',
    normalMin: 65,
    normalMax: 95,
    lo: 50,
    hi: 115,
    lolo: 38,
    hihi: 135,
  },
  'PT-101': {
    tagId: 'PT-101',
    nodeId: 'pt-101',
    kind: 'sensor',
    description: 'Reactor Headspace Pressure',
    units: 'bar',
    instrumentClass: 'PT',
    mappedColumn: 'PT-101',
    normalMin: 2.0,
    normalMax: 2.22,
    lo: 1.85,
    hi: 2.45,
    lolo: 1.65,
    hihi: 2.85,
  },
  'AT-101': {
    tagId: 'AT-101',
    nodeId: 'at-101',
    kind: 'sensor',
    description: 'Outlet Concentration of A',
    units: 'mol/L',
    instrumentClass: 'AT',
    mappedColumn: 'AT-101',
    normalMin: 0.22,
    normalMax: 0.30,
    lo: 0.16,
    hi: 0.35,
    lolo: 0.10,
    hihi: 0.45,
  },
  'TC-101': {
    tagId: 'TC-101',
    nodeId: 'tc-101',
    kind: 'controller',
    description: 'Reactor Temperature PID Controller (OP)',
    units: '%',
    instrumentClass: 'OP',
    mappedColumn: 'TC-101.OP',
    normalMin: 35,
    normalMax: 65,
    lo: 20,
    hi: 82,
    lolo: 8,
    hihi: 94,
  },
  'LC-101': {
    tagId: 'LC-101',
    nodeId: 'lc-101',
    kind: 'controller',
    description: 'Reactor Level PID Controller (OP)',
    units: '%',
    instrumentClass: 'OP',
    mappedColumn: 'LC-101.OP',
    normalMin: 35,
    normalMax: 65,
    lo: 20,
    hi: 82,
    lolo: 8,
    hihi: 94,
  },
};

export const DEFAULT_FAULT_NODE_MAP: Record<string, string[]> = {
  Cooling_Valve_Stuck: ['tv-101', 'ft-102', 'tc-101', 'cstr-101'],
  Feed_Temp_Disturbance: ['p-101', 'fv-101', 'tt-101', 'cstr-101'],
  Jacket_Fouling: ['cstr-101', 'tt-102', 'tt-101'],
  Level_Sensor_Drift: ['lt-101', 'lc-101', 'lv-101'],
};
