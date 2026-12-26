/**
 * Pure-TypeScript Aspen Plus `.inp` / `.bkp` Plain-Text Flowsheet Importer.
 *
 * Parses standard Aspen Plus ASCII input/backup files (TITLE, IN-UNITS, FLOWSHEET,
 * BLOCK, STREAM sections) into an editable ProcSense FlowsheetSheet with:
 * - Global IN-UNITS unit-set resolution (SI, ENG, MET, METCBAR, explicit overrides)
 * - Multi-line FLOWSHEET continuation support & heat/work stream detection
 * - Unit-normalized Temperature (°C), Pressure (bar), Mass Flow (kg/h), Mole Flow (kmol/h),
 *   and Vapor Fraction / Phase inference (Liquid / Vapor / Two-Phase)
 * - Cycle-aware DAG topological layout (DFS feedback-arc handling for recycle loops)
 * - 100% offline execution with zero external dependencies.
 *
 * Scope note: Imports flowsheet topology, equipment tags, and stream conditions
 * for PFD/P&ID drafting, analytics, and control diagnostics; does not execute
 * Aspen steady-state thermodynamic flash convergence.
 */

import type {
  FlowsheetSheet,
  PIDEdge,
  PIDNode,
  PIDNodeKind,
  StreamData,
  TagSpec,
} from '../types';
import { createDefaultTitleBlock } from './flowsheetValidation';

export interface ParsedAspenBlock {
  id: string;
  model: string;
  kind: PIDNodeKind;
  inStreams: string[];
  outStreams: string[];
}

export interface ParsedAspenStream {
  id: string;
  temperatureC: number | null;
  pressureBar: number | null;
  massFlowKgH: number | null;
  moleFlowKmolH: number | null;
  vaporFraction: number | null;
  phase: NonNullable<StreamData['phase']>;
  isUtilityOrEnergy?: boolean;
  compositions: Record<string, number>;
  sourceBlockId?: string;
  targetBlockId?: string;
}

export interface AspenImportResult {
  sheet: FlowsheetSheet;
  tagRegistry: Record<string, TagSpec>;
  summary: {
    title: string;
    blocksParsed: number;
    streamsParsed: number;
    recycleStreams: string[];
    unitSet: string;
    unmappedModels: string[];
    warnings: string[];
  };
}

interface AspenUnitDefaults {
  setName: string;
  temp: string;
  pres: string;
  massFlow: string;
  moleFlow: string;
}

const ASPEN_UNIT_SETS: Record<string, Omit<AspenUnitDefaults, 'setName'>> = {
  SI: { temp: 'K', pres: 'PA', massFlow: 'KG/SEC', moleFlow: 'KMOL/SEC' },
  'SI-CBAR': { temp: 'C', pres: 'BAR', massFlow: 'KG/HR', moleFlow: 'KMOL/HR' },
  ENG: { temp: 'F', pres: 'PSI', massFlow: 'LB/HR', moleFlow: 'LBMOL/HR' },
  MET: { temp: 'C', pres: 'BAR', massFlow: 'KG/HR', moleFlow: 'KMOL/HR' },
  METCBAR: { temp: 'C', pres: 'BAR', massFlow: 'KG/HR', moleFlow: 'KMOL/HR' },
  METBAR: { temp: 'C', pres: 'BAR', massFlow: 'KG/HR', moleFlow: 'KMOL/HR' },
  METTEMP: { temp: 'C', pres: 'ATM', massFlow: 'KG/HR', moleFlow: 'KMOL/HR' },
  CGS: { temp: 'C', pres: 'ATM', massFlow: 'G/SEC', moleFlow: 'MOL/SEC' },
};

const ASPEN_MODEL_MAP: Record<string, { kind: PIDNodeKind; label: string }> = {
  RCSTR: { kind: 'cstr', label: 'CSTR Reactor' },
  RSTOIC: { kind: 'cstr', label: 'Stoichiometric Reactor' },
  RYIELD: { kind: 'cstr', label: 'Yield Reactor' },
  REQUIL: { kind: 'cstr', label: 'Equilibrium Reactor' },
  RGIBBS: { kind: 'cstr', label: 'Gibbs Reactor' },
  RBATCH: { kind: 'autoclave', label: 'Batch Reactor' },
  RPLUG: { kind: 'fixedBedReactor', label: 'Plug-Flow / Fixed-Bed Reactor' },
  RADFRAC: { kind: 'column', label: 'Distillation Column' },
  DSTWU: { kind: 'column', label: 'Shortcut Distillation' },
  DISTL: { kind: 'column', label: 'Distillation Column' },
  PETROFRAC: { kind: 'column', label: 'Refinery Fractionator' },
  MULTIFRAC: { kind: 'column', label: 'Multi-Stage Column' },
  EXTRACT: { kind: 'column', label: 'Extraction Column' },
  FLASH2: { kind: 'separator', label: '2-Phase Flash Drum' },
  FLASH3: { kind: 'separator', label: '3-Phase Separator' },
  SEP: { kind: 'separator', label: 'Component Separator' },
  SEP2: { kind: 'separator', label: '2-Outlet Separator' },
  DECANT: { kind: 'separator', label: 'Decanter Vessel' },
  HEATX: { kind: 'heatExchanger', label: 'Shell & Tube Exchanger' },
  MHEATX: { kind: 'heatExchanger', label: 'Multi-Stream Exchanger' },
  HXFLUX: { kind: 'heatExchanger', label: 'Heat Exchanger' },
  HEATER: { kind: 'heater', label: 'Heater / Cooler' },
  PUMP: { kind: 'pump', label: 'Centrifugal Pump' },
  COMPR: { kind: 'compressor', label: 'Compressor' },
  MCOMPR: { kind: 'compressor', label: 'Multi-Stage Compressor' },
  MIXER: { kind: 'mixer', label: 'Stream Mixer' },
  FSPLIT: { kind: 'mixer', label: 'Flow Splitter' },
  SSPLIT: { kind: 'mixer', label: 'Substream Splitter' },
  VALVE: { kind: 'valve', label: 'Control / Throttle Valve' },
  PIPE: { kind: 'mixer', label: 'Pipeline Segment' },
  PIPELINE: { kind: 'mixer', label: 'Pipeline Segment' },
  FILTER: { kind: 'filter', label: 'Process Filter' },
  CYCLONE: { kind: 'filter', label: 'Cyclone Separator' },
};

function stripComment(line: string): string {
  const semi = line.indexOf(';');
  return semi >= 0 ? line.slice(0, semi) : line;
}

export function normalizeTempToC(val: number, unit?: string): number {
  const u = (unit || 'C').toUpperCase();
  if (u === 'K') return Number((val - 273.15).toFixed(2));
  if (u === 'F') return Number((((val - 32) * 5) / 9).toFixed(2));
  if (u === 'R') return Number((((val - 491.67) * 5) / 9).toFixed(2));
  return Number(val.toFixed(2));
}

export function normalizePresToBar(val: number, unit?: string): number {
  const u = (unit || 'BAR').toUpperCase();
  if (u === 'ATM') return Number((val * 1.01325).toFixed(3));
  if (u === 'PSI' || u === 'PSIA') return Number((val * 0.0689476).toFixed(3));
  if (u === 'PSIG') return Number(((val + 14.696) * 0.0689476).toFixed(3));
  if (u === 'KPA' || u === 'KN/SQM') return Number((val * 0.01).toFixed(3));
  if (u === 'PA' || u === 'N/SQM') return Number((val * 1e-5).toFixed(4));
  if (u === 'MPA') return Number((val * 10).toFixed(3));
  if (u === 'MMHG' || u === 'TORR') return Number((val * 0.00133322).toFixed(4));
  return Number(val.toFixed(3));
}

export function normalizeMassFlowToKgH(val: number, unit?: string): number {
  const u = (unit || 'KG/HR').toUpperCase();
  if (u === 'LB/HR') return Number((val * 0.453592).toFixed(2));
  if (u === 'KG/SEC' || u === 'KG/S') return Number((val * 3600).toFixed(2));
  if (u === 'KG/MIN') return Number((val * 60).toFixed(2));
  if (u === 'G/SEC' || u === 'G/S') return Number((val * 3.6).toFixed(2));
  if (u === 'TONNE/DAY' || u === 'MT/DAY') return Number(((val * 1000) / 24).toFixed(2));
  if (u === 'G/MIN') return Number((val * 0.06).toFixed(3));
  return Number(val.toFixed(2));
}

export function normalizeMoleFlowToKmolH(val: number, unit?: string): number {
  const u = (unit || 'KMOL/HR').toUpperCase();
  if (u === 'LBMOL/HR') return Number((val * 0.45359237).toFixed(3));
  if (u === 'KMOL/SEC' || u === 'KMOL/S') return Number((val * 3600).toFixed(3));
  if (u === 'KMOL/MIN') return Number((val * 60).toFixed(3));
  if (u === 'KMOL/DAY') return Number((val / 24).toFixed(3));
  if (u === 'MOL/SEC' || u === 'MOL/S') return Number((val * 3.6).toFixed(3));
  if (u === 'MOL/MIN') return Number((val * 0.06).toFixed(4));
  if (u === 'MOL/HR') return Number((val * 0.001).toFixed(4));
  if (u === 'MMOL/HR') return Number((val * 1e-6).toFixed(6));
  return Number(val.toFixed(3));
}

function parseKvNumberAndUnit(text: string, key: string): { value: number; unit?: string } | null {
  const re = new RegExp(`\\b${key}\\s*=\\s*([-+]?\\d+(?:\\.\\d+)?(?:[eE][-+]?\\d+)?)(?:\\s*<([^>]+)>)?`, 'i');
  const m = text.match(re);
  if (!m) return null;
  const num = Number(m[1]);
  if (!Number.isFinite(num)) return null;
  return { value: num, unit: m[2]?.trim() };
}

function parseStreamTokens(raw: string): Array<{ id: string; isEnergy: boolean }> {
  const out: Array<{ id: string; isEnergy: boolean }> = [];
  // Strip parenthesized port tags like (IN), (OUT), (Q-OUT) while detecting heat/work ports
  const tokens = raw.trim().split(/\s+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.startsWith('(') && tok.endsWith(')')) continue;
    const clean = tok.replace(/^\(|\)$/g, '').replace(/["']/g, '').trim();
    if (!clean) continue;
    const nextTok = tokens[i + 1] ?? '';
    const isPortEnergy = /^\((?:Q|W|HEAT|WORK)/i.test(nextTok);
    const isNameEnergy = /^(?:Q|W)[-_]/i.test(clean);
    out.push({ id: clean, isEnergy: isPortEnergy || isNameEnergy });
  }
  return out;
}

/**
 * Identify back-edges (recycle loops) via DFS starting from feed-entry blocks
 * so recycle streams do not corrupt left-to-right topological column ranking.
 */
function findRecycleStreamIds(
  blockMap: Map<string, ParsedAspenBlock>,
  streamMap: Map<string, ParsedAspenStream>
): Set<string> {
  const adj = new Map<string, Array<{ target: string; streamId: string }>>();
  const inDegree = new Map<string, number>();
  for (const id of blockMap.keys()) {
    adj.set(id, []);
    inDegree.set(id, 0);
  }
  for (const st of streamMap.values()) {
    if (st.sourceBlockId && st.targetBlockId) {
      adj.get(st.sourceBlockId)?.push({ target: st.targetBlockId, streamId: st.id });
      inDegree.set(st.targetBlockId, (inDegree.get(st.targetBlockId) ?? 0) + 1);
    }
  }

  // Prioritize feed-entry blocks (blocks that receive external boundary feed streams)
  const feedEntryBlocks = new Set<string>();
  for (const st of streamMap.values()) {
    if (!st.sourceBlockId && st.targetBlockId) {
      feedEntryBlocks.add(st.targetBlockId);
    }
  }

  const orderedStarts = Array.from(blockMap.keys()).sort((a, b) => {
    const aFeed = feedEntryBlocks.has(a) ? 0 : 1;
    const bFeed = feedEntryBlocks.has(b) ? 0 : 1;
    if (aFeed !== bFeed) return aFeed - bFeed;
    return (inDegree.get(a) ?? 0) - (inDegree.get(b) ?? 0);
  });

  const state = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=visited
  const recycleIds = new Set<string>();

  const dfs = (u: string) => {
    state.set(u, 1);
    for (const edge of adj.get(u) ?? []) {
      const vState = state.get(edge.target) ?? 0;
      if (vState === 1 || edge.target === u) {
        recycleIds.add(edge.streamId);
      } else if (vState === 0) {
        dfs(edge.target);
      }
    }
    state.set(u, 2);
  };

  for (const start of orderedStarts) {
    if ((state.get(start) ?? 0) === 0) {
      dfs(start);
    }
  }
  return recycleIds;
}

/**
 * Parses an Aspen Plus `.inp` or `.bkp` text file into a ProcSense FlowsheetSheet
 * with automatic cycle-aware DAG topological layout and H&MB stream data.
 */
export function parseAspenInpToFlowsheet(
  rawText: string,
  filename = 'aspen_import.inp'
): AspenImportResult {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const warnings: string[] = [];
  const unmappedModels = new Set<string>();

  let title = filename.replace(/\.(inp|bkp|txt)$/i, '') || 'Aspen Plus Flowsheet';
  const blockMap = new Map<string, ParsedAspenBlock>();
  const streamMap = new Map<string, ParsedAspenStream>();

  const unitDefaults: AspenUnitDefaults = {
    setName: 'MET',
    temp: 'C',
    pres: 'BAR',
    massFlow: 'KG/HR',
    moleFlow: 'KMOL/HR',
  };

  const ensureStream = (id: string): ParsedAspenStream => {
    const clean = id.trim();
    if (!streamMap.has(clean)) {
      streamMap.set(clean, {
        id: clean,
        temperatureC: null,
        pressureBar: null,
        massFlowKgH: null,
        moleFlowKmolH: null,
        vaporFraction: null,
        phase: 'Liquid',
        compositions: {},
      });
    }
    return streamMap.get(clean)!;
  };

  let section: 'none' | 'in-units' | 'flowsheet' | 'stream' | 'block' = 'none';
  let activeStreamId: string | null = null;
  let activeStreamBuffer: string[] = [];
  let activeFlowsheetBlockText: string | null = null;

  const parseInUnitsText = (text: string) => {
    const tokens = text.trim().split(/\s+/);
    for (const tok of tokens) {
      const upper = tok.toUpperCase();
      if (upper in ASPEN_UNIT_SETS) {
        const preset = ASPEN_UNIT_SETS[upper];
        unitDefaults.setName = upper;
        unitDefaults.temp = preset.temp;
        unitDefaults.pres = preset.pres;
        unitDefaults.massFlow = preset.massFlow;
        unitDefaults.moleFlow = preset.moleFlow;
      }
    }
    const tMatch = text.match(/\bTEMPERATURE\s*=\s*([A-Za-z0-9/._-]+)/i);
    if (tMatch) unitDefaults.temp = tMatch[1].toUpperCase();
    const pMatch = text.match(/\bPRESSURE\s*=\s*([A-Za-z0-9/._-]+)/i);
    if (pMatch) unitDefaults.pres = pMatch[1].toUpperCase();
    const mfMatch = text.match(/\bMASS-FLOW\s*=\s*([A-Za-z0-9/._-]+)/i);
    if (mfMatch) unitDefaults.massFlow = mfMatch[1].toUpperCase();
    const molMatch = text.match(/\bMOLE-FLOW\s*=\s*([A-Za-z0-9/._-]+)/i);
    if (molMatch) unitDefaults.moleFlow = molMatch[1].toUpperCase();
  };

  const flushFlowsheetBlock = () => {
    if (!activeFlowsheetBlockText) return;
    const stmt = activeFlowsheetBlockText.trim();
    activeFlowsheetBlockText = null;
    const m = stmt.match(/^BLOCK\s+([A-Za-z0-9_.-]+)\s+(.*)$/i);
    if (!m) return;

    const id = m[1];
    const rest = m[2];
    const inMatch = rest.match(/\bIN\s*=\s*(.*?)(?=\s+\bOUT\s*=|$)/i);
    const outMatch = rest.match(/\bOUT\s*=\s*(.*?)(?=\s+\bIN\s*=|$)/i);
    const inTokens = inMatch ? parseStreamTokens(inMatch[1]) : [];
    const outTokens = outMatch ? parseStreamTokens(outMatch[1]) : [];

    const inStreams = inTokens.map((t) => t.id);
    const outStreams = outTokens.map((t) => t.id);

    const existing = blockMap.get(id);
    if (existing) {
      existing.inStreams.push(...inStreams);
      existing.outStreams.push(...outStreams);
    } else {
      blockMap.set(id, {
        id,
        model: 'UNIT',
        kind: 'cstr',
        inStreams,
        outStreams,
      });
    }
    for (const t of inTokens) {
      const st = ensureStream(t.id);
      st.targetBlockId = id;
      if (t.isEnergy) st.isUtilityOrEnergy = true;
    }
    for (const t of outTokens) {
      const st = ensureStream(t.id);
      st.sourceBlockId = id;
      if (t.isEnergy) st.isUtilityOrEnergy = true;
    }
  };

  const flushStreamBuffer = () => {
    if (!activeStreamId || activeStreamBuffer.length === 0) return;
    const st = ensureStream(activeStreamId);
    const joined = activeStreamBuffer.join(' ');
    const temp = parseKvNumberAndUnit(joined, 'TEMP');
    if (temp) st.temperatureC = normalizeTempToC(temp.value, temp.unit ?? unitDefaults.temp);
    const pres = parseKvNumberAndUnit(joined, 'PRES');
    if (pres) st.pressureBar = normalizePresToBar(pres.value, pres.unit ?? unitDefaults.pres);
    const mflow = parseKvNumberAndUnit(joined, 'MASS-FLOW');
    if (mflow) st.massFlowKgH = normalizeMassFlowToKgH(mflow.value, mflow.unit ?? unitDefaults.massFlow);
    const molFlow = parseKvNumberAndUnit(joined, 'MOLE-FLOW');
    if (molFlow) {
      st.moleFlowKmolH = normalizeMoleFlowToKmolH(molFlow.value, molFlow.unit ?? unitDefaults.moleFlow);
    }
    const vfrac = parseKvNumberAndUnit(joined, 'VFRAC') ?? parseKvNumberAndUnit(joined, 'VAP-FRAC');
    if (vfrac) {
      const vf = Math.max(0, Math.min(1, vfrac.value));
      st.vaporFraction = Number(vf.toFixed(4));
      if (vf >= 0.999) st.phase = 'Vapor';
      else if (vf <= 0.001) st.phase = 'Liquid';
      else st.phase = 'Two-Phase';
    }

    // Extract MOLE-FRAC / MASS-FRAC component pairs (e.g. MOLE-FRAC BENZENE 0.5 / TOLUENE 0.5)
    const fracMatch = joined.match(
      /(?:MOLE-FRAC|MASS-FRAC)\s+([^;]+?)(?=\b(?:SUBSTREAM|TEMP|PRES|VFRAC|VAP-FRAC|MASS-FLOW|MOLE-FLOW|PARAM)\b|$)/i
    );
    if (fracMatch) {
      const pairs = fracMatch[1].split('/');
      for (const p of pairs) {
        const toks = p.trim().split(/\s+/);
        if (toks.length >= 2) {
          const comp = toks[0].replace(/[^a-zA-Z0-9_-]/g, '');
          const v = Number(toks[1]);
          if (comp && Number.isFinite(v)) {
            st.compositions[comp] = Number(v.toFixed(4));
          }
        }
      }
    }
    activeStreamBuffer = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const rawLine = stripComment(lines[i]);
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // Top-level keywords start at column 0 (no leading indentation)
    const isTopLevel = !/^\s/.test(rawLine);

    if (isTopLevel) {
      flushStreamBuffer();
      flushFlowsheetBlock();
      activeStreamId = null;

      const titleMatch = trimmed.match(/^TITLE\s+['"]?(.+?)['"]?$/i);
      if (titleMatch) {
        title = titleMatch[1].trim();
        section = 'none';
        continue;
      }

      if (/^IN-UNITS\b/i.test(trimmed)) {
        section = 'in-units';
        parseInUnitsText(trimmed.replace(/^IN-UNITS\b/i, ''));
        continue;
      }

      if (/^FLOWSHEET\b/i.test(trimmed)) {
        section = 'flowsheet';
        continue;
      }

      const blockDefMatch = trimmed.match(/^BLOCK\s+([A-Za-z0-9_.-]+)\s+([A-Za-z0-9_.-]+)/i);
      if (blockDefMatch) {
        section = 'block';
        const id = blockDefMatch[1];
        const model = blockDefMatch[2].toUpperCase();
        const mapped = ASPEN_MODEL_MAP[model];
        if (!mapped) unmappedModels.add(model);
        const existing = blockMap.get(id);
        if (existing) {
          existing.model = model;
          existing.kind = mapped?.kind ?? 'cstr';
        } else {
          blockMap.set(id, {
            id,
            model,
            kind: mapped?.kind ?? 'cstr',
            inStreams: [],
            outStreams: [],
          });
        }
        continue;
      }

      const streamDefMatch = trimmed.match(/^STREAM\s+([A-Za-z0-9_.-]+)/i);
      if (streamDefMatch) {
        section = 'stream';
        activeStreamId = streamDefMatch[1];
        ensureStream(activeStreamId);
        activeStreamBuffer = [trimmed.slice(streamDefMatch[0].length)];
        continue;
      }

      // Any other top-level keyword ends the current section
      if (/^[A-Z][A-Z0-9_-]*\b/.test(trimmed)) {
        section = 'none';
        continue;
      }
    }

    if (section === 'in-units') {
      parseInUnitsText(trimmed);
    } else if (section === 'flowsheet') {
      if (/^BLOCK\s+/i.test(trimmed)) {
        flushFlowsheetBlock();
        activeFlowsheetBlockText = trimmed;
      } else if (activeFlowsheetBlockText) {
        // Multi-line continuation of a FLOWSHEET BLOCK statement (e.g. wrapped IN=/OUT= streams)
        activeFlowsheetBlockText += ` ${trimmed}`;
      }
    } else if (section === 'stream' && activeStreamId) {
      activeStreamBuffer.push(trimmed);
    }
  }
  flushStreamBuffer();
  flushFlowsheetBlock();

  if (blockMap.size === 0) {
    throw new Error(
      'No Aspen Plus FLOWSHEET or BLOCK definitions were found in this file. Ensure it is an Aspen Plus .inp or .bkp text file.'
    );
  }

  // Infer vapor phase for compressor outlets when VFRAC wasn't explicitly specified
  for (const st of streamMap.values()) {
    if (st.vaporFraction === null && st.sourceBlockId) {
      const srcBlock = blockMap.get(st.sourceBlockId);
      if (srcBlock && (srcBlock.model === 'COMPR' || srcBlock.model === 'MCOMPR')) {
        st.phase = 'Vapor';
      }
    }
  }

  // Detect recycle back-edges so cycles do not corrupt left-to-right topological ranks
  const recycleStreamIds = findRecycleStreamIds(blockMap, streamMap);
  if (recycleStreamIds.size > 0) {
    warnings.push(
      `Detected ${recycleStreamIds.size} recycle loop stream(s) (${Array.from(recycleStreamIds).join(', ')}) and preserved left-to-right DAG layout.`
    );
  }

  // Compute DAG topological layers (excluding recycle back-edges)
  const blockIds = Array.from(blockMap.keys());
  const rank = new Map<string, number>();
  for (const id of blockIds) rank.set(id, 0);

  for (let pass = 0; pass < blockIds.length; pass++) {
    let changed = false;
    for (const st of streamMap.values()) {
      if (recycleStreamIds.has(st.id)) continue;
      if (st.sourceBlockId && st.targetBlockId && st.sourceBlockId !== st.targetBlockId) {
        const rSrc = rank.get(st.sourceBlockId) ?? 0;
        const rTgt = rank.get(st.targetBlockId) ?? 0;
        if (rTgt <= rSrc && rSrc < blockIds.length) {
          rank.set(st.targetBlockId, rSrc + 1);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }

  // Group blocks by column rank
  const columns = new Map<number, ParsedAspenBlock[]>();
  for (const b of blockMap.values()) {
    const r = rank.get(b.id) ?? 0;
    const list = columns.get(r) ?? [];
    list.push(b);
    columns.set(r, list);
  }

  const maxRank = Math.max(0, ...Array.from(columns.keys()));
  const COL_SPACING = 240;
  const ROW_SPACING = 155;
  const BASE_X = 220;
  const BASE_Y = 90;

  const nodes: PIDNode[] = [];
  const edges: PIDEdge[] = [];
  const tagRegistry: Record<string, TagSpec> = {};

  // Place unit-operation block nodes
  for (const [colIdx, list] of columns.entries()) {
    list.forEach((b, rowIdx) => {
      const nodeId = `aspen-blk-${b.id}`;
      const mappedLabel = ASPEN_MODEL_MAP[b.model]?.label ?? `${b.model} Unit`;
      nodes.push({
        id: nodeId,
        type: b.kind,
        position: {
          x: BASE_X + colIdx * COL_SPACING,
          y: BASE_Y + rowIdx * ROW_SPACING,
        },
        data: {
          kind: b.kind,
          tagId: b.id,
          label: mappedLabel,
        },
      });
      tagRegistry[b.id] = {
        tagId: b.id,
        nodeId,
        kind: b.kind,
        description: `Aspen ${b.model} — ${mappedLabel}`,
        units: '',
        instrumentClass: 'CUSTOM',
      };
    });
  }

  // Place feed & product StreamFlag terminal nodes for boundary streams
  let feedIdx = 0;
  let prodIdx = 0;
  let edgeCounter = 1;

  for (const st of streamMap.values()) {
    const compEntries = Object.entries(st.compositions);
    const compSummary =
      compEntries.length > 0
        ? compEntries.map(([c, v]) => `${c}:${(v * 100).toFixed(0)}%`).join(', ')
        : undefined;

    const streamData: StreamData = {
      streamNo: st.id,
      name: st.id,
      phase: st.phase,
      temperatureC: st.temperatureC,
      pressureBar: st.pressureBar,
      massFlowKgH: st.massFlowKgH,
      moleFlowKmolH: st.moleFlowKmolH,
      vaporFraction: st.vaporFraction,
      compositionSummary: compSummary,
    };

    let srcNodeId = st.sourceBlockId ? `aspen-blk-${st.sourceBlockId}` : '';
    let tgtNodeId = st.targetBlockId ? `aspen-blk-${st.targetBlockId}` : '';

    if (!srcNodeId && tgtNodeId) {
      srcNodeId = `aspen-feed-${st.id}`;
      nodes.push({
        id: srcNodeId,
        type: 'streamFlag',
        position: { x: 40, y: BASE_Y + feedIdx * 110 },
        data: {
          kind: 'streamFlag',
          tagId: st.id,
          label: `Feed ${st.id}`,
          streamNo: st.id,
        },
      });
      feedIdx++;
    } else if (srcNodeId && !tgtNodeId) {
      tgtNodeId = `aspen-prod-${st.id}`;
      nodes.push({
        id: tgtNodeId,
        type: 'streamFlag',
        position: { x: BASE_X + (maxRank + 1) * COL_SPACING, y: BASE_Y + prodIdx * 110 },
        data: {
          kind: 'streamFlag',
          tagId: st.id,
          label: `Product ${st.id}`,
          streamNo: st.id,
        },
      });
      prodIdx++;
    }

    if (srcNodeId && tgtNodeId) {
      const isRecycle = recycleStreamIds.has(st.id);
      const isEnergy = Boolean(st.isUtilityOrEnergy);
      edges.push({
        id: `aspen-edge-${edgeCounter++}`,
        source: srcNodeId,
        target: tgtNodeId,
        type: 'orthogonalJump',
        label: isRecycle ? `${st.id} (Recycle)` : st.id,
        style: isEnergy
          ? { stroke: '#0d9488', strokeWidth: 1.9, strokeDasharray: '10 3 2 3' }
          : isRecycle
            ? { stroke: '#0284c7', strokeWidth: 2.2, strokeDasharray: '7 3' }
            : { stroke: '#0369a1', strokeWidth: 2.2 },
        data: {
          streamType: isEnergy ? 'utility' : 'process',
          stream: streamData,
        },
      });
    }
  }

  if (unmappedModels.size > 0) {
    warnings.push(
      `Mapped ${unmappedModels.size} custom Aspen block type(s) (${Array.from(unmappedModels).join(', ')}) to generic vessels.`
    );
  }

  const sheet: FlowsheetSheet = {
    id: `sheet-aspen-${Date.now()}`,
    name: `${title.slice(0, 28)} (PFD)`,
    discipline: 'pfd',
    nodes,
    edges,
    titleBlock: createDefaultTitleBlock({
      drawingNumber: 'PFD-ASPEN-001',
      sheetTitle: title,
      plantName: 'Imported from Aspen Plus (.inp/.bkp)',
      notes: `Topology & H&MB imported via ProcSense Aspen Bridge (IN-UNITS: ${unitDefaults.setName}). Edit tags, add control loops, or switch to P&ID mode.`,
    }),
  };

  return {
    sheet,
    tagRegistry,
    summary: {
      title,
      blocksParsed: blockMap.size,
      streamsParsed: streamMap.size,
      recycleStreams: Array.from(recycleStreamIds),
      unitSet: unitDefaults.setName,
      unmappedModels: Array.from(unmappedModels),
      warnings,
    },
  };
}
