/**
 * Original ProcSense-Authored Built-In Industry Examples Gallery.
 * (100% original templates — zero copyrighted third-party files.)
 *
 * 1. Petrochemical Complex (2-Sheet PFD + P&ID: CSTR Unit-100 + Distillation T-201)
 * 2. R&D Catalytic Fixed-Bed Pilot Lab Rig (Experimental discipline)
 * 3. Aspen Plus .inp Auto-Import Live Demo (Original Reactor-Flash-Column .inp)
 * 4. University Process Control & Six Sigma Teaching Rig
 */

import type { FlowsheetSheet, PIDEdge, PIDNode, TagSpec } from '../types';
import { parseAspenInpToFlowsheet } from '../utils/aspenInpParser';
import { createDefaultTitleBlock } from '../utils/flowsheetValidation';
import { buildDefaultSingleCstrSheet, buildTwoSheetPlantTemplate } from './defaultPlantFlowsheet';
import { DEFAULT_TAG_REGISTRY } from './defaultCstrFlowsheet';

export interface ExampleTemplateMeta {
  id: 'petrochemical_2sheet' | 'catalytic_lab_rig' | 'aspen_inp_demo' | 'university_teaching';
  title: string;
  audience: 'Petrochemical' | 'Research Lab' | 'Aspen Bridge' | 'University';
  disciplineLabel: string;
  description: string;
  highlights: string[];
  build: () => {
    projectName: string;
    sheets: FlowsheetSheet[];
    activeSheetId: string;
    nodes: PIDNode[];
    edges: PIDEdge[];
    tagRegistry: Record<string, TagSpec>;
  };
}

/**
 * 100% original Aspen Plus-format `.inp` file authored by ProcSense to demonstrate
 * live `.inp` -> editable PFD + H&MB Stream Table conversion.
 */
export const SAMPLE_ASPEN_INP_TEXT = `TITLE 'Toluene Hydrodealkylation (HDA) Demonstration Unit'

FLOWSHEET
    BLOCK M-101 IN=FRESH-H2 FRESH-TOL RECYCLE OUT=MIX-FEED
    BLOCK P-101 IN=MIX-FEED OUT=HP-FEED
    BLOCK E-101 IN=HP-FEED OUT=HOT-FEED
    BLOCK R-101 IN=HOT-FEED OUT=RX-EFF
    BLOCK E-102 IN=RX-EFF OUT=COOL-EFF
    BLOCK V-101 IN=COOL-EFF OUT=FUEL-GAS FLASH-LIQ
    BLOCK T-101 IN=FLASH-LIQ OUT=BENZENE-PROD HEAVY-BOT

BLOCK M-101 MIXER
BLOCK P-101 PUMP
BLOCK E-101 HEATER
BLOCK R-101 RPLUG
BLOCK E-102 HEATX
BLOCK V-101 FLASH2
BLOCK T-101 RADFRAC

STREAM FRESH-H2
    SUBSTREAM MIXED TEMP=35 <C> PRES=35 <bar> MASS-FLOW=420 <kg/hr>
    MOLE-FRAC H2 0.95 / CH4 0.05

STREAM FRESH-TOL
    SUBSTREAM MIXED TEMP=25 <C> PRES=2.5 <bar> MASS-FLOW=9200 <kg/hr>
    MOLE-FRAC TOLUENE 1.0

STREAM RECYCLE
    SUBSTREAM MIXED TEMP=45 <C> PRES=34 <bar> MASS-FLOW=1850 <kg/hr>
    MOLE-FRAC TOLUENE 0.88 / BENZENE 0.12

STREAM HP-FEED
    SUBSTREAM MIXED TEMP=42 <C> PRES=36 <bar> MASS-FLOW=11470 <kg/hr>

STREAM HOT-FEED
    SUBSTREAM MIXED TEMP=610 <C> PRES=35 <bar> MASS-FLOW=11470 <kg/hr>

STREAM RX-EFF
    SUBSTREAM MIXED TEMP=648 <C> PRES=33.5 <bar> MASS-FLOW=11470 <kg/hr>
    MOLE-FRAC BENZENE 0.42 / TOLUENE 0.18 / CH4 0.25 / H2 0.15

STREAM COOL-EFF
    SUBSTREAM MIXED TEMP=40 <C> PRES=32.5 <bar> MASS-FLOW=11470 <kg/hr>

STREAM FUEL-GAS
    SUBSTREAM MIXED TEMP=40 <C> PRES=32 <bar> MASS-FLOW=1940 <kg/hr>
    MOLE-FRAC CH4 0.62 / H2 0.38

STREAM FLASH-LIQ
    SUBSTREAM MIXED TEMP=40 <C> PRES=32 <bar> MASS-FLOW=9530 <kg/hr>
    MOLE-FRAC BENZENE 0.72 / TOLUENE 0.28

STREAM BENZENE-PROD
    SUBSTREAM MIXED TEMP=80.2 <C> PRES=1.2 <bar> MASS-FLOW=7120 <kg/hr>
    MOLE-FRAC BENZENE 0.996 / TOLUENE 0.004

STREAM HEAVY-BOT
    SUBSTREAM MIXED TEMP=112.5 <C> PRES=1.4 <bar> MASS-FLOW=2410 <kg/hr>
    MOLE-FRAC TOLUENE 0.96 / DIPHENYL 0.04
`;

function buildCatalyticLabRigTemplate(): ReturnType<ExampleTemplateMeta['build']> {
  const nodes: PIDNode[] = [
    { id: 'lab-gc1', type: 'gasCylinder', position: { x: 40, y: 60 }, data: { kind: 'gasCylinder', tagId: 'GC-101', label: 'H₂ Cylinder (200 bar)' } },
    { id: 'lab-gc2', type: 'gasCylinder', position: { x: 40, y: 200 }, data: { kind: 'gasCylinder', tagId: 'GC-102', label: 'N₂ Purge Cylinder' } },
    { id: 'lab-mfc1', type: 'mfc', position: { x: 210, y: 75 }, data: { kind: 'mfc', tagId: 'MFC-101', label: 'H₂ Mass Flow' } },
    { id: 'lab-mfc2', type: 'mfc', position: { x: 210, y: 215 }, data: { kind: 'mfc', tagId: 'MFC-102', label: 'N₂ Mass Flow' } },
    { id: 'lab-sp1', type: 'syringePump', position: { x: 210, y: 345 }, data: { kind: 'syringePump', tagId: 'SP-101', label: 'Liquid Feed Pump' } },
    { id: 'lab-mix', type: 'mixer', position: { x: 390, y: 185 }, data: { kind: 'mixer', tagId: 'M-101', label: 'Pre-Heater Tee' } },
    { id: 'lab-fbr', type: 'fixedBedReactor', position: { x: 560, y: 165 }, data: { kind: 'fixedBedReactor', tagId: 'FBR-101', label: 'Catalyst Fixed-Bed' } },
    { id: 'lab-fn', type: 'tubeFurnace', position: { x: 550, y: 310 }, data: { kind: 'tubeFurnace', tagId: 'FN-101', label: '3-Zone Tube Furnace' } },
    { id: 'lab-psv', type: 'psv', position: { x: 570, y: 40 }, data: { kind: 'psv', tagId: 'PSV-101', label: 'Relief Valve (45 bar)' } },
    { id: 'lab-cn', type: 'condenser', position: { x: 750, y: 165 }, data: { kind: 'condenser', tagId: 'CN-101', label: 'Cold Trap / Condenser' } },
    { id: 'lab-gc', type: 'gcAnalyzer', position: { x: 930, y: 175 }, data: { kind: 'gcAnalyzer', tagId: 'AT-101', label: 'Online GC-FID/TCD' } },
  ];

  const edges: PIDEdge[] = [
    { id: 'le-1', source: 'lab-gc1', target: 'lab-mfc1', type: 'orthogonalJump', style: { stroke: '#0369a1', strokeWidth: 2 }, data: { streamType: 'process', stream: { streamNo: 'G-1', name: 'H2 Supply', phase: 'Vapor', temperatureC: 25, pressureBar: 30, nominalSize: '1/4"', pipeSpec: 'SS316' } } },
    { id: 'le-2', source: 'lab-gc2', target: 'lab-mfc2', type: 'orthogonalJump', style: { stroke: '#0d9488', strokeWidth: 1.8, strokeDasharray: '10 3 2 3' }, data: { streamType: 'utility', stream: { streamNo: 'U-1', name: 'N2 Carrier', phase: 'Vapor', temperatureC: 25, pressureBar: 30, nominalSize: '1/4"', pipeSpec: 'SS316' } } },
    { id: 'le-3', source: 'lab-mfc1', target: 'lab-mix', type: 'orthogonalJump', style: { stroke: '#0369a1', strokeWidth: 2 }, data: { streamType: 'process', stream: { streamNo: 'G-2', name: 'Metered H2', phase: 'Vapor', temperatureC: 25, pressureBar: 25 } } },
    { id: 'le-4', source: 'lab-mfc2', target: 'lab-mix', type: 'orthogonalJump', style: { stroke: '#0d9488', strokeWidth: 1.8 }, data: { streamType: 'utility', stream: { streamNo: 'U-2', name: 'Metered N2', phase: 'Vapor', temperatureC: 25, pressureBar: 25 } } },
    { id: 'le-5', source: 'lab-sp1', target: 'lab-mix', type: 'orthogonalJump', style: { stroke: '#0369a1', strokeWidth: 2 }, data: { streamType: 'process', stream: { streamNo: 'L-1', name: 'Liquid Reactant', phase: 'Liquid', temperatureC: 25, pressureBar: 25 } } },
    { id: 'le-6', source: 'lab-mix', target: 'lab-fbr', type: 'orthogonalJump', style: { stroke: '#0369a1', strokeWidth: 2.2 }, data: { streamType: 'process', stream: { streamNo: 'S-1', name: 'Reactor Feed', phase: 'Two-Phase', temperatureC: 220, pressureBar: 25 } } },
    { id: 'le-7', source: 'lab-fn', target: 'lab-fbr', type: 'orthogonalJump', style: { stroke: '#b45309', strokeWidth: 1.6, strokeDasharray: '6 4' }, data: { streamType: 'signal' } },
    { id: 'le-8', source: 'lab-fbr', target: 'lab-psv', type: 'orthogonalJump', style: { stroke: '#dc2626', strokeWidth: 1.8 }, data: { streamType: 'utility', stream: { streamNo: 'R-1', name: 'Safety Relief', phase: 'Vapor', pressureBar: 45 } } },
    { id: 'le-9', source: 'lab-fbr', target: 'lab-cn', type: 'orthogonalJump', style: { stroke: '#0369a1', strokeWidth: 2.2 }, data: { streamType: 'process', stream: { streamNo: 'S-2', name: 'Catalyst Effluent', phase: 'Vapor', temperatureC: 340, pressureBar: 24.5 } } },
    { id: 'le-10', source: 'lab-cn', target: 'lab-gc', type: 'orthogonalJump', style: { stroke: '#0369a1', strokeWidth: 2 }, data: { streamType: 'process', stream: { streamNo: 'S-3', name: 'Sample Gas to GC', phase: 'Vapor', temperatureC: 20, pressureBar: 1.5 } } },
  ];

  const tagRegistry: Record<string, TagSpec> = {
    'GC-101': { tagId: 'GC-101', nodeId: 'lab-gc1', kind: 'gasCylinder', description: 'Ultra-Pure H2 Cylinder', units: 'bar', instrumentClass: 'PT' },
    'GC-102': { tagId: 'GC-102', nodeId: 'lab-gc2', kind: 'gasCylinder', description: 'N2 Purge / Internal Std', units: 'bar', instrumentClass: 'PT' },
    'MFC-101': { tagId: 'MFC-101', nodeId: 'lab-mfc1', kind: 'mfc', description: 'H2 Thermal Mass Flow Controller', units: 'sccm', instrumentClass: 'FT', lo: 10, hi: 500 },
    'MFC-102': { tagId: 'MFC-102', nodeId: 'lab-mfc2', kind: 'mfc', description: 'N2 Thermal Mass Flow Controller', units: 'sccm', instrumentClass: 'FT', lo: 5, hi: 300 },
    'SP-101': { tagId: 'SP-101', nodeId: 'lab-sp1', kind: 'syringePump', description: 'High-Pressure Syringe Feed Pump', units: 'mL/min', instrumentClass: 'FT' },
    'FBR-101': { tagId: 'FBR-101', nodeId: 'lab-fbr', kind: 'fixedBedReactor', description: '1/2-in Tubular Catalytic Reactor', units: 'C', instrumentClass: 'TT', hi: 400, hihi: 430 },
    'FN-101': { tagId: 'FN-101', nodeId: 'lab-fn', kind: 'tubeFurnace', description: 'Split 3-Zone Electric Tube Furnace', units: 'C', instrumentClass: 'TT' },
    'PSV-101': { tagId: 'PSV-101', nodeId: 'lab-psv', kind: 'psv', description: 'Spring-Loaded Safety Relief Valve', units: 'bar', instrumentClass: 'PT' },
    'CN-101': { tagId: 'CN-101', nodeId: 'lab-cn', kind: 'condenser', description: 'Chilled Knock-Out Condenser', units: 'C', instrumentClass: 'TT' },
    'AT-101': { tagId: 'AT-101', nodeId: 'lab-gc', kind: 'gcAnalyzer', description: 'Online GC-FID/TCD Product Analyzer', units: 'mol%', instrumentClass: 'AT' },
  };

  const sheet: FlowsheetSheet = {
    id: 'sheet-lab-rig-1',
    name: 'Catalytic Fixed-Bed Lab Rig',
    discipline: 'experimental',
    nodes,
    edges,
    titleBlock: createDefaultTitleBlock({
      drawingNumber: 'EXP-100-001',
      sheetTitle: 'High-Pressure Catalytic Fixed-Bed Experimental Setup',
      plantName: 'ProcSense Catalysis & Process R&D Lab',
      notes: '1/4" SS316 tubing, MAWP 50 bar @ 450°C. PSV-101 set at 45 bar.',
    }),
  };

  return {
    projectName: 'Catalytic Fixed-Bed Pilot Setup',
    sheets: [sheet],
    activeSheetId: sheet.id,
    nodes,
    edges,
    tagRegistry,
  };
}

export const EXAMPLE_TEMPLATES: ExampleTemplateMeta[] = [
  {
    id: 'petrochemical_2sheet',
    title: 'Petrochemical Complex (2-Sheet PFD + P&ID)',
    audience: 'Petrochemical',
    disciplineLabel: 'P&ID + PFD',
    description:
      'Multi-sheet Exothermic CSTR Unit-100 linked via Off-Page Connectors to Binary Distillation Column T-201 with full H&MB stream table and safety devices.',
    highlights: ['2 Linked Sheets', 'Off-Page Connectors', 'Live Fault Simulation Ready'],
    build: () => {
      const tpl = buildTwoSheetPlantTemplate();
      return {
        projectName: 'Petrochemical Unit-100 & Unit-200 Complex',
        sheets: tpl.sheets,
        activeSheetId: tpl.activeSheetId,
        nodes: tpl.sheets[0].nodes,
        edges: tpl.sheets[0].edges,
        tagRegistry: tpl.tagRegistry,
      };
    },
  },
  {
    id: 'catalytic_lab_rig',
    title: 'R&D Catalytic Fixed-Bed Pilot Setup',
    audience: 'Research Lab',
    disciplineLabel: 'Lab Setup',
    description:
      'Bench-scale high-pressure catalytic reactor rig with H₂/N₂ cylinders, MFCs, syringe pump, 3-zone tube furnace, PSV relief, condenser, and online GC.',
    highlights: ['Lab & Pilot Symbols', 'ISA-5.1 Rule Checked', 'Ideal for DOE & Kinetics'],
    build: buildCatalyticLabRigTemplate,
  },
  {
    id: 'aspen_inp_demo',
    title: 'Aspen Plus .inp Auto-Import Demo (HDA Unit)',
    audience: 'Aspen Bridge',
    disciplineLabel: 'PFD from .inp',
    description:
      'Parses an original Aspen Plus-format .inp text file (Mixer, Pump, Heater, RPlug, HeatX, Flash2, RadFrac) live into a laid-out PFD + H&MB stream table.',
    highlights: ['Live .inp Parser', 'Auto DAG Layout', 'Populates H&MB Table'],
    build: () => {
      const parsed = parseAspenInpToFlowsheet(SAMPLE_ASPEN_INP_TEXT, 'hda_demo.inp');
      return {
        projectName: parsed.summary.title,
        sheets: [parsed.sheet],
        activeSheetId: parsed.sheet.id,
        nodes: parsed.sheet.nodes,
        edges: parsed.sheet.edges,
        tagRegistry: parsed.tagRegistry,
      };
    },
  },
  {
    id: 'university_teaching',
    title: 'University Process Control & Six Sigma CSTR',
    audience: 'University',
    disciplineLabel: 'P&ID',
    description:
      'Clean single-sheet exothermic CSTR reactor with temperature/level/flow loops ready for classroom SPC, Capability, ANOVA, DOE/RSM, and PID tuning labs.',
    highlights: ['Single-Sheet Focus', 'Pairs with Sample CSTR CSV', 'Classroom Ready'],
    build: () => {
      const sheet = buildDefaultSingleCstrSheet();
      return {
        projectName: 'University CSTR Process Control Lab',
        sheets: [sheet],
        activeSheetId: sheet.id,
        nodes: sheet.nodes,
        edges: sheet.edges,
        tagRegistry: DEFAULT_TAG_REGISTRY,
      };
    },
  },
];
