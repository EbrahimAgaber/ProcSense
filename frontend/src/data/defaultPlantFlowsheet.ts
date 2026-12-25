import { MarkerType } from '@xyflow/react';
import type { FlowsheetSheet, PIDEdge, PIDNode, TagSpec } from '../types';
import {
  DEFAULT_CSTR_EDGES,
  DEFAULT_CSTR_NODES,
  DEFAULT_FAULT_NODE_MAP,
  DEFAULT_TAG_REGISTRY,
} from './defaultCstrFlowsheet';
import { createDefaultTitleBlock } from '../utils/flowsheetValidation';

const processEdgeStyle = { stroke: '#0369a1', strokeWidth: 2.25 };
const utilityEdgeStyle = { stroke: '#0d9488', strokeWidth: 1.9, strokeDasharray: '10 3 2 3' };
const signalEdgeStyle = { stroke: '#b45309', strokeWidth: 1.75, strokeDasharray: '6 4' };

export const SHEET_1_ID = 'sheet-unit-100-cstr';
export const SHEET_2_ID = 'sheet-unit-200-distillation';

export function buildDefaultSingleCstrSheet(): FlowsheetSheet {
  const enrichedEdges: PIDEdge[] = DEFAULT_CSTR_EDGES.map((edge) => {
    if (edge.id === 'e-p101-fv101') {
      return {
        ...edge,
        data: {
          ...edge.data,
          stream: {
            streamNo: 'S-101',
            name: 'Fresh Reactant Feed',
            phase: 'Liquid',
            massFlowKgH: 5240,
            temperatureC: 27.0,
            pressureBar: 3.4,
            compositionSummary: 'A: 98.5%, Inert: 1.5%',
            lineNumber: '3"-P-101-CS150-N',
            nominalSize: '3"',
            pipeSpec: 'CS150',
            insulation: 'None',
          },
        },
      };
    }
    if (edge.id === 'e-fv101-cstr') {
      return {
        ...edge,
        data: {
          ...edge.data,
          stream: {
            streamNo: 'S-102',
            name: 'Metered Reactor Feed',
            phase: 'Liquid',
            massFlowKgH: 5240,
            temperatureC: 27.2,
            pressureBar: 2.6,
            compositionSummary: 'A: 98.5%, Inert: 1.5%',
            lineNumber: '3"-P-102-CS150-N',
            nominalSize: '3"',
            pipeSpec: 'CS150',
            insulation: 'None',
          },
        },
      };
    }
    if (edge.id === 'e-cstr-lv101') {
      return {
        ...edge,
        data: {
          ...edge.data,
          stream: {
            streamNo: 'S-103',
            name: 'Crude Reactor Effluent',
            phase: 'Liquid',
            massFlowKgH: 5240,
            temperatureC: 76.8,
            pressureBar: 2.1,
            compositionSummary: 'B: 72.4%, A: 24.1%, C: 3.5%',
            lineNumber: '4"-P-103-SS316-H',
            nominalSize: '4"',
            pipeSpec: 'SS316',
            insulation: 'H (50mm)',
          },
        },
      };
    }
    if (edge.id === 'e-tv101-cstr') {
      return {
        ...edge,
        data: {
          ...edge.data,
          stream: {
            streamNo: 'S-104',
            name: 'Chilled Cooling Water Supply',
            phase: 'Liquid',
            massFlowKgH: 4800,
            temperatureC: 20.0,
            pressureBar: 4.0,
            compositionSummary: 'H2O: 100%',
            lineNumber: '2"-CW-104-CS150-C',
            nominalSize: '2"',
            pipeSpec: 'CS150',
            insulation: 'C (Cold)',
          },
        },
      };
    }
    return edge;
  });

  return {
    id: SHEET_1_ID,
    name: 'Unit 100 — Reaction (CSTR)',
    discipline: 'pid',
    nodes: DEFAULT_CSTR_NODES,
    edges: enrichedEdges,
    titleBlock: createDefaultTitleBlock({
      drawingNumber: 'PID-100-001',
      sheetTitle: 'Unit 100 — Exothermic CSTR Reaction Section',
      plantName: 'ProcSense Specialty Chemicals Complex',
      revision: 'Rev 1',
      drawnBy: 'Process Eng.',
      checkedBy: 'Lead P&ID Eng.',
      approvedBy: 'Plant Operations',
      scale: 'NTS',
    }),
  };
}

const DISTILLATION_NODES: PIDNode[] = [
  {
    id: 'opc-201',
    type: 'offPageConnector',
    position: { x: 20, y: 250 },
    data: {
      tagId: 'OPC-201',
      kind: 'offPageConnector',
      label: 'From Unit 100 (S-103)',
      subtitle: 'PID-100-001',
      linkedSheetId: SHEET_1_ID,
      linkedConnectorTag: 'OPC-101',
      connectorDirection: 'from',
      streamNo: 'S-103',
    },
  },
  {
    id: 'e-200',
    type: 'heatExchanger',
    position: { x: 185, y: 245 },
    data: { tagId: 'E-200', kind: 'heatExchanger', label: 'Feed Preheater', subtitle: 'Shell & Tube' },
  },
  {
    id: 'ft-201',
    type: 'sensor',
    position: { x: 205, y: 120 },
    data: { tagId: 'FT-201', kind: 'sensor', label: 'Col Feed Flow', subtitle: 'kg/h' },
  },
  {
    id: 't-201',
    type: 'column',
    position: { x: 375, y: 155 },
    data: { tagId: 'T-201', kind: 'column', label: 'Product Column', subtitle: '24 Sieve Trays' },
  },
  {
    id: 'pt-201',
    type: 'sensor',
    position: { x: 382, y: 20 },
    data: { tagId: 'PT-201', kind: 'sensor', label: 'Column ΔP', subtitle: 'kPa' },
  },
  {
    id: 'tt-201',
    type: 'sensor',
    position: { x: 515, y: 115 },
    data: { tagId: 'TT-201', kind: 'sensor', label: 'Top Tray Temp', subtitle: '°C' },
  },
  {
    id: 'tt-202',
    type: 'sensor',
    position: { x: 515, y: 225 },
    data: { tagId: 'TT-202', kind: 'sensor', label: 'Mid Tray Temp', subtitle: '°C' },
  },
  {
    id: 'tt-203',
    type: 'sensor',
    position: { x: 515, y: 335 },
    data: { tagId: 'TT-203', kind: 'sensor', label: 'Bottoms Temp', subtitle: '°C' },
  },
  {
    id: 'e-201',
    type: 'heatExchanger',
    position: { x: 645, y: 30 },
    data: { tagId: 'E-201', kind: 'heatExchanger', label: 'Overhead Cond.', subtitle: 'CW Cooled' },
  },
  {
    id: 'v-201',
    type: 'separator',
    position: { x: 810, y: 25 },
    data: { tagId: 'V-201', kind: 'separator', label: 'Reflux Drum', subtitle: 'Horizontal' },
  },
  {
    id: 'lt-201',
    type: 'sensor',
    position: { x: 930, y: 20 },
    data: { tagId: 'LT-201', kind: 'sensor', label: 'Drum Level', subtitle: '%' },
  },
  {
    id: 'p-201',
    type: 'pump',
    position: { x: 810, y: 185 },
    data: { tagId: 'P-201', kind: 'pump', label: 'Reflux Pump', subtitle: 'Centrifugal' },
  },
  {
    id: 'ft-202',
    type: 'sensor',
    position: { x: 660, y: 185 },
    data: { tagId: 'FT-202', kind: 'sensor', label: 'Reflux Flow', subtitle: 'kg/h' },
  },
  {
    id: 'at-201',
    type: 'sensor',
    position: { x: 960, y: 185 },
    data: { tagId: 'AT-201', kind: 'sensor', label: 'Distillate Purity', subtitle: 'mol%' },
  },
  {
    id: 'e-202',
    type: 'heater',
    position: { x: 645, y: 390 },
    data: { tagId: 'E-202', kind: 'heater', label: 'Kettle Reboiler', subtitle: 'MP Steam' },
  },
  {
    id: 'ft-203',
    type: 'sensor',
    position: { x: 805, y: 405 },
    data: { tagId: 'FT-203', kind: 'sensor', label: 'Reboiler Steam', subtitle: 'kg/h' },
  },
  {
    id: 'tc-201',
    type: 'controller',
    position: { x: 655, y: 290 },
    data: { tagId: 'TC-201', kind: 'controller', label: 'Reboiler PID', subtitle: 'Tray 20 SP' },
  },
  {
    id: 'lt-202',
    type: 'sensor',
    position: { x: 375, y: 410 },
    data: { tagId: 'LT-202', kind: 'sensor', label: 'Sump Level', subtitle: '%' },
  },
  {
    id: 'at-202',
    type: 'sensor',
    position: { x: 945, y: 390 },
    data: { tagId: 'AT-202', kind: 'sensor', label: 'Bottoms Impurity', subtitle: 'mol%' },
  },
  {
    id: 'psv-201',
    type: 'psv',
    position: { x: 255, y: 20 },
    data: { tagId: 'PSV-201', kind: 'psv', label: 'Col Relief', subtitle: 'Set 4.5 bar' },
  },
  {
    id: 'fl-201',
    type: 'flare',
    position: { x: 115, y: 20 },
    data: { tagId: 'FL-201', kind: 'flare', label: 'Plant Flare', subtitle: 'Relief Header' },
  },
];

const DISTILLATION_EDGES: PIDEdge[] = [
  {
    id: 'e-opc201-e200',
    source: 'opc-201',
    target: 'e-200',
    type: 'smoothstep',
    style: processEdgeStyle,
    markerEnd: { type: MarkerType.ArrowClosed, color: '#0369a1' },
    data: {
      streamType: 'process',
      stream: {
        streamNo: 'S-201',
        name: 'Column Feed (from CSTR)',
        phase: 'Liquid',
        massFlowKgH: 5240,
        temperatureC: 76.8,
        pressureBar: 2.1,
        compositionSummary: 'B: 72.4%, A: 24.1%, C: 3.5%',
        lineNumber: '4"-P-201-SS316-H',
        nominalSize: '4"',
        pipeSpec: 'SS316',
        insulation: 'H (50mm)',
      },
    },
  },
  {
    id: 'e-e200-t201',
    source: 'e-200',
    target: 't-201',
    type: 'smoothstep',
    style: processEdgeStyle,
    markerEnd: { type: MarkerType.ArrowClosed, color: '#0369a1' },
    data: {
      streamType: 'process',
      stream: {
        streamNo: 'S-202',
        name: 'Preheated Feed (Tray 12)',
        phase: 'Two-Phase',
        massFlowKgH: 5240,
        temperatureC: 92.4,
        pressureBar: 1.85,
        compositionSummary: 'B: 72.4%, A: 24.1%, C: 3.5%',
        lineNumber: '4"-P-202-SS316-H',
        nominalSize: '4"',
        pipeSpec: 'SS316',
        insulation: 'H (50mm)',
      },
    },
  },
  {
    id: 'e-t201-e201',
    source: 't-201',
    target: 'e-201',
    sourceHandle: 'top',
    type: 'smoothstep',
    style: processEdgeStyle,
    markerEnd: { type: MarkerType.ArrowClosed, color: '#0369a1' },
    data: {
      streamType: 'process',
      stream: {
        streamNo: 'S-203',
        name: 'Overhead Vapor',
        phase: 'Vapor',
        massFlowKgH: 9120,
        temperatureC: 68.5,
        pressureBar: 1.45,
        compositionSummary: 'B: 98.2%, A: 1.8%',
        lineNumber: '8"-P-203-SS316-H',
        nominalSize: '8"',
        pipeSpec: 'SS316',
        insulation: 'H (40mm)',
      },
    },
  },
  {
    id: 'e-e201-v201',
    source: 'e-201',
    target: 'v-201',
    type: 'smoothstep',
    style: processEdgeStyle,
    markerEnd: { type: MarkerType.ArrowClosed, color: '#0369a1' },
    data: {
      streamType: 'process',
      stream: {
        streamNo: 'S-204',
        name: 'Condensed Overhead',
        phase: 'Liquid',
        massFlowKgH: 9120,
        temperatureC: 64.2,
        pressureBar: 1.38,
        compositionSummary: 'B: 98.2%, A: 1.8%',
        lineNumber: '6"-P-204-SS316-N',
        nominalSize: '6"',
        pipeSpec: 'SS316',
        insulation: 'None',
      },
    },
  },
  {
    id: 'e-v201-p201',
    source: 'v-201',
    target: 'p-201',
    sourceHandle: 'bottom-source',
    type: 'smoothstep',
    style: processEdgeStyle,
    markerEnd: { type: MarkerType.ArrowClosed, color: '#0369a1' },
    data: { streamType: 'process' },
  },
  {
    id: 'e-p201-t201',
    source: 'p-201',
    target: 't-201',
    type: 'smoothstep',
    style: processEdgeStyle,
    markerEnd: { type: MarkerType.ArrowClosed, color: '#0369a1' },
    data: {
      streamType: 'process',
      stream: {
        streamNo: 'S-205',
        name: 'Column Reflux Return',
        phase: 'Liquid',
        massFlowKgH: 5320,
        temperatureC: 64.4,
        pressureBar: 2.8,
        compositionSummary: 'B: 98.2%, A: 1.8%',
        lineNumber: '3"-P-205-SS316-N',
        nominalSize: '3"',
        pipeSpec: 'SS316',
        insulation: 'None',
      },
    },
  },
  {
    id: 'e-p201-at201',
    source: 'p-201',
    target: 'at-201',
    type: 'smoothstep',
    style: processEdgeStyle,
    markerEnd: { type: MarkerType.ArrowClosed, color: '#0369a1' },
    data: {
      streamType: 'process',
      stream: {
        streamNo: 'S-206',
        name: 'Spec Product Distillate',
        phase: 'Liquid',
        massFlowKgH: 3800,
        temperatureC: 64.4,
        pressureBar: 2.8,
        compositionSummary: 'B: 98.2%, A: 1.8%',
        lineNumber: '3"-P-206-SS316-N',
        nominalSize: '3"',
        pipeSpec: 'SS316',
        insulation: 'None',
      },
    },
  },
  {
    id: 'e-t201-e202',
    source: 't-201',
    target: 'e-202',
    sourceHandle: 'bottom-source',
    type: 'smoothstep',
    style: processEdgeStyle,
    markerEnd: { type: MarkerType.ArrowClosed, color: '#0369a1' },
    data: {
      streamType: 'process',
      stream: {
        streamNo: 'S-207',
        name: 'Reboiler Liquid Draw',
        phase: 'Liquid',
        massFlowKgH: 1440,
        temperatureC: 112.6,
        pressureBar: 1.72,
        compositionSummary: 'A: 83.2%, C: 12.8%, B: 4.0%',
        lineNumber: '4"-P-207-SS316-H',
        nominalSize: '4"',
        pipeSpec: 'SS316',
        insulation: 'H (65mm)',
      },
    },
  },
  {
    id: 'e-ft203-e202',
    source: 'ft-203',
    target: 'e-202',
    type: 'smoothstep',
    style: utilityEdgeStyle,
    markerEnd: { type: MarkerType.ArrowClosed, color: '#0d9488' },
    data: {
      streamType: 'utility',
      stream: {
        streamNo: 'U-201',
        name: 'MP Reboiler Steam',
        phase: 'Vapor',
        massFlowKgH: 1850,
        temperatureC: 175.0,
        pressureBar: 8.5,
        compositionSummary: 'Steam 100%',
        lineNumber: '3"-MPS-201-CS300-H',
        nominalSize: '3"',
        pipeSpec: 'CS300',
        insulation: 'H (80mm)',
      },
    },
  },
  {
    id: 'e-t201-psv201',
    source: 't-201',
    target: 'psv-201',
    sourceHandle: 'top',
    type: 'smoothstep',
    style: processEdgeStyle,
    markerEnd: { type: MarkerType.ArrowClosed, color: '#0369a1' },
    data: { streamType: 'process' },
  },
  {
    id: 'e-psv201-fl201',
    source: 'psv-201',
    target: 'fl-201',
    type: 'smoothstep',
    style: processEdgeStyle,
    markerEnd: { type: MarkerType.ArrowClosed, color: '#0369a1' },
    data: { streamType: 'process' },
  },
  // Instrument signals
  { id: 's-tt203-tc201', source: 'tt-203', target: 'tc-201', type: 'smoothstep', style: signalEdgeStyle, data: { streamType: 'signal' } },
  { id: 's-tc201-e202', source: 'tc-201', target: 'e-202', type: 'smoothstep', style: signalEdgeStyle, data: { streamType: 'signal' } },
  { id: 's-t201-tt201', source: 't-201', target: 'tt-201', type: 'smoothstep', style: signalEdgeStyle, data: { streamType: 'signal' } },
  { id: 's-t201-tt202', source: 't-201', target: 'tt-202', type: 'smoothstep', style: signalEdgeStyle, data: { streamType: 'signal' } },
  { id: 's-t201-tt203', source: 't-201', target: 'tt-203', type: 'smoothstep', style: signalEdgeStyle, data: { streamType: 'signal' } },
  { id: 's-t201-pt201', source: 't-201', target: 'pt-201', type: 'smoothstep', style: signalEdgeStyle, data: { streamType: 'signal' } },
  { id: 's-t201-lt202', source: 't-201', target: 'lt-202', type: 'smoothstep', style: signalEdgeStyle, data: { streamType: 'signal' } },
  { id: 's-v201-lt201', source: 'v-201', target: 'lt-201', type: 'smoothstep', style: signalEdgeStyle, data: { streamType: 'signal' } },
  { id: 's-e200-ft201', source: 'e-200', target: 'ft-201', type: 'smoothstep', style: signalEdgeStyle, data: { streamType: 'signal' } },
  { id: 's-p201-ft202', source: 'p-201', target: 'ft-202', type: 'smoothstep', style: signalEdgeStyle, data: { streamType: 'signal' } },
  { id: 's-e202-at202', source: 'e-202', target: 'at-202', type: 'smoothstep', style: signalEdgeStyle, data: { streamType: 'signal' } },
];

export const DISTILLATION_TAG_REGISTRY: Record<string, TagSpec> = {
  'OPC-201': { tagId: 'OPC-201', nodeId: 'opc-201', kind: 'offPageConnector', description: 'From Unit 100 (S-103)', units: '', instrumentClass: 'CUSTOM' },
  'E-200': { tagId: 'E-200', nodeId: 'e-200', kind: 'heatExchanger', description: 'Feed Preheater', units: '', instrumentClass: 'CUSTOM' },
  'FT-201': { tagId: 'FT-201', nodeId: 'ft-201', kind: 'sensor', description: 'Column Feed Flow', units: 'kg/h', instrumentClass: 'FT', normalMin: 4900, normalMax: 5600, lolo: 4300, lo: 4700, hi: 5800, hihi: 6200, mappedColumn: 'FT-201' },
  'T-201': { tagId: 'T-201', nodeId: 't-201', kind: 'column', description: 'Product Distillation Column', units: '', instrumentClass: 'CUSTOM' },
  'PT-201': { tagId: 'PT-201', nodeId: 'pt-201', kind: 'sensor', description: 'Column Differential Pressure', units: 'kPa', instrumentClass: 'PT', normalMin: 18, normalMax: 27, lolo: 10, lo: 15, hi: 30, hihi: 38, mappedColumn: 'PT-201' },
  'TT-201': { tagId: 'TT-201', nodeId: 'tt-201', kind: 'sensor', description: 'Top Tray Temperature', units: '°C', instrumentClass: 'TT', normalMin: 66.5, normalMax: 70.5, lolo: 62, lo: 65, hi: 72, hihi: 76, mappedColumn: 'TT-201' },
  'TT-202': { tagId: 'TT-202', nodeId: 'tt-202', kind: 'sensor', description: 'Mid Tray Temperature', units: '°C', instrumentClass: 'TT', normalMin: 86, normalMax: 92, lolo: 80, lo: 84, hi: 95, hihi: 100, mappedColumn: 'TT-202' },
  'TT-203': { tagId: 'TT-203', nodeId: 'tt-203', kind: 'sensor', description: 'Bottoms Temperature', units: '°C', instrumentClass: 'TT', normalMin: 110, normalMax: 115, lolo: 103, lo: 108, hi: 118, hihi: 123, mappedColumn: 'TT-203' },
  'E-201': { tagId: 'E-201', nodeId: 'e-201', kind: 'heatExchanger', description: 'Overhead Condenser', units: '', instrumentClass: 'CUSTOM' },
  'V-201': { tagId: 'V-201', nodeId: 'v-201', kind: 'separator', description: 'Reflux Accumulator Drum', units: '', instrumentClass: 'CUSTOM' },
  'LT-201': { tagId: 'LT-201', nodeId: 'lt-201', kind: 'sensor', description: 'Reflux Drum Level', units: '%', instrumentClass: 'LT', normalMin: 40, normalMax: 65, lolo: 20, lo: 32, hi: 75, hihi: 88, mappedColumn: 'LT-201' },
  'P-201': { tagId: 'P-201', nodeId: 'p-201', kind: 'pump', description: 'Reflux Pump', units: '', instrumentClass: 'CUSTOM' },
  'FT-202': { tagId: 'FT-202', nodeId: 'ft-202', kind: 'sensor', description: 'Reflux Flow', units: 'kg/h', instrumentClass: 'FT', normalMin: 4800, normalMax: 5800, lolo: 3200, lo: 4400, hi: 6300, hihi: 7000, mappedColumn: 'FT-202' },
  'AT-201': { tagId: 'AT-201', nodeId: 'at-201', kind: 'sensor', description: 'Distillate Purity', units: 'mol%', instrumentClass: 'AT', normalMin: 97.2, normalMax: 99.4, lolo: 94.0, lo: 96.5, hi: 99.8, hihi: 100.0, mappedColumn: 'AT-201' },
  'E-202': { tagId: 'E-202', nodeId: 'e-202', kind: 'heater', description: 'Kettle Reboiler', units: '', instrumentClass: 'CUSTOM' },
  'FT-203': { tagId: 'FT-203', nodeId: 'ft-203', kind: 'sensor', description: 'Reboiler MP Steam', units: 'kg/h', instrumentClass: 'FT', normalMin: 1650, normalMax: 2050, lolo: 1200, lo: 1500, hi: 2250, hihi: 2550, mappedColumn: 'FT-203' },
  'TC-201': { tagId: 'TC-201', nodeId: 'tc-201', kind: 'controller', description: 'Reboiler Steam PID', units: '%', instrumentClass: 'OP', normalMin: 35, normalMax: 70, lolo: 10, lo: 22, hi: 82, hihi: 94, mappedColumn: 'TC-201.OP' },
  'LT-202': { tagId: 'LT-202', nodeId: 'lt-202', kind: 'sensor', description: 'Column Sump Level', units: '%', instrumentClass: 'LT', normalMin: 40, normalMax: 65, lolo: 20, lo: 30, hi: 75, hihi: 88, mappedColumn: 'LT-202' },
  'AT-202': { tagId: 'AT-202', nodeId: 'at-202', kind: 'sensor', description: 'Bottoms Impurity', units: 'mol%', instrumentClass: 'AT', normalMin: 1.0, normalMax: 5.0, lolo: 0.0, lo: 0.5, hi: 6.5, hihi: 9.0, mappedColumn: 'AT-202' },
  'PSV-201': { tagId: 'PSV-201', nodeId: 'psv-201', kind: 'psv', description: 'Column Relief Valve', units: 'bar', instrumentClass: 'CUSTOM' },
  'FL-201': { tagId: 'FL-201', nodeId: 'fl-201', kind: 'flare', description: 'Plant Flare Header', units: '', instrumentClass: 'CUSTOM' },
};

export function buildTwoSheetPlantTemplate(): {
  sheets: FlowsheetSheet[];
  activeSheetId: string;
  tagRegistry: Record<string, TagSpec>;
  faultNodeMap: Record<string, string[]>;
} {
  const sheet1Base = buildDefaultSingleCstrSheet();
  const opc101: PIDNode = {
    id: 'opc-101',
    type: 'offPageConnector',
    position: { x: 1020, y: 415 },
    data: {
      tagId: 'OPC-101',
      kind: 'offPageConnector',
      label: 'To Unit 200 (T-201)',
      subtitle: 'PID-200-001',
      linkedSheetId: SHEET_2_ID,
      linkedConnectorTag: 'OPC-201',
      connectorDirection: 'to',
      streamNo: 'S-103',
    },
  };
  const edgeToOpc: PIDEdge = {
    id: 'e-lv101-opc101',
    source: 'lv-101',
    target: 'opc-101',
    type: 'smoothstep',
    style: processEdgeStyle,
    markerEnd: { type: MarkerType.ArrowClosed, color: '#0369a1' },
    data: {
      streamType: 'process',
      stream: {
        streamNo: 'S-103',
        name: 'Reactor Effluent to Unit 200',
        phase: 'Liquid',
        massFlowKgH: 5240,
        temperatureC: 76.8,
        pressureBar: 2.1,
        compositionSummary: 'B: 72.4%, A: 24.1%, C: 3.5%',
        lineNumber: '4"-P-103-SS316-H',
        nominalSize: '4"',
        pipeSpec: 'SS316',
        insulation: 'H (50mm)',
      },
    },
  };

  const sheet1: FlowsheetSheet = {
    ...sheet1Base,
    nodes: [...sheet1Base.nodes, opc101],
    edges: [...sheet1Base.edges, edgeToOpc],
  };

  const sheet2: FlowsheetSheet = {
    id: SHEET_2_ID,
    name: 'Unit 200 — Distillation (T-201)',
    discipline: 'pid',
    nodes: DISTILLATION_NODES,
    edges: DISTILLATION_EDGES,
    titleBlock: createDefaultTitleBlock({
      drawingNumber: 'PID-200-001',
      sheetTitle: 'Unit 200 — Binary Product Distillation Column (T-201)',
      plantName: 'ProcSense Specialty Chemicals Complex',
      revision: 'Rev 1',
      drawnBy: 'Process Eng.',
      checkedBy: 'Lead P&ID Eng.',
      approvedBy: 'Plant Operations',
      scale: 'NTS',
    }),
  };

  return {
    sheets: [sheet1, sheet2],
    activeSheetId: SHEET_1_ID,
    tagRegistry: {
      ...DEFAULT_TAG_REGISTRY,
      'OPC-101': {
        tagId: 'OPC-101',
        nodeId: 'opc-101',
        kind: 'offPageConnector',
        description: 'To Unit 200 (T-201)',
        units: '',
        instrumentClass: 'CUSTOM',
      },
      ...DISTILLATION_TAG_REGISTRY,
    },
    faultNodeMap: {
      ...DEFAULT_FAULT_NODE_MAP,
      Column_Flooding: ['t-201', 'pt-201', 'lt-202', 'at-201'],
      Reboiler_Fouling: ['e-202', 'tc-201', 'tt-203', 'ft-203'],
      Feed_Comp_Disturbance: ['e-200', 'tt-202', 'at-201', 'at-202'],
      Reflux_Pump_Trip: ['p-201', 'ft-202', 'lt-201', 'tt-201'],
      Tray_Sensor_Freeze: ['tt-202'],
    },
  };
}
