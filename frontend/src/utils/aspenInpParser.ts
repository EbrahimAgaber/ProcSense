/**
 * Pure-TypeScript Aspen Plus `.inp` / `.bkp` Plain-Text Flowsheet Importer.
 *
 * Parses standard Aspen Plus ASCII input/backup files (TITLE, FLOWSHEET, BLOCK,
 * STREAM sections) into an editable ProcSense FlowsheetSheet with automatic
 * left-to-right DAG topological layout, ISA/Lab symbol mapping, and H&MB
 * StreamData population — 100% offline with zero external dependencies.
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
    unmappedModels: string[];
    warnings: string[];
  };
}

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

function normalizeTempToC(val: number, unit?: string): number {
  const u = (unit || 'C').toUpperCase();
  if (u === 'K') return Number((val - 273.15).toFixed(2));
  if (u === 'F') return Number((((val - 32) * 5) / 9).toFixed(2));
  if (u === 'R') return Number((((val - 491.67) * 5) / 9).toFixed(2));
  return Number(val.toFixed(2));
}

function normalizePresToBar(val: number, unit?: string): number {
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

function normalizeMassFlowToKgH(val: number, unit?: string): number {
  const u = (unit || 'KG/HR').toUpperCase();
  if (u === 'LB/HR') return Number((val * 0.453592).toFixed(2));
  if (u === 'KG/SEC' || u === 'KG/S') return Number((val * 3600).toFixed(2));
  if (u === 'KG/MIN') return Number((val * 60).toFixed(2));
  if (u === 'TONNE/DAY' || u === 'MT/DAY') return Number(((val * 1000) / 24).toFixed(2));
  if (u === 'G/MIN') return Number((val * 0.06).toFixed(3));
  return Number(val.toFixed(2));
}

function parseKvNumberAndUnit(text: string, key: string): { value: number; unit?: string } | null {
  const re = new RegExp(`\\b${key}\\s*=\\s*([-+]?\\d+(?:\\.\\d+)?(?:[eE][-+]?\\d+)?)(?:\\s*<([^>]+)>)?`, 'i');
  const m = text.match(re);
  if (!m) return null;
  const num = Number(m[1]);
  if (!Number.isFinite(num)) return null;
  return { value: num, unit: m[2]?.trim() };
}

/**
 * Parses an Aspen Plus `.inp` or `.bkp` text file into a ProcSense FlowsheetSheet
 * with automatic DAG topological layout and H&MB stream data.
 */
export function parseAspenInpToFlowsheet(
  rawText: string,
  filename = 'aspen_import.inp'
): AspenImportResult {
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const warnings: string[] = [];
  const unmappedModels = new Set<string>();

  let title = filename.replace(/\.(inp|bkp)$/i, '') || 'Aspen Plus Flowsheet';
  const blockMap = new Map<string, ParsedAspenBlock>();
  const streamMap = new Map<string, ParsedAspenStream>();

  const ensureStream = (id: string): ParsedAspenStream => {
    const clean = id.trim();
    if (!streamMap.has(clean)) {
      streamMap.set(clean, {
        id: clean,
        temperatureC: null,
        pressureBar: null,
        massFlowKgH: null,
        moleFlowKmolH: null,
        compositions: {},
      });
    }
    return streamMap.get(clean)!;
  };

  let section: 'none' | 'flowsheet' | 'stream' | 'block' = 'none';
  let activeStreamId: string | null = null;
  let activeStreamBuffer: string[] = [];

  const flushStreamBuffer = () => {
    if (!activeStreamId || activeStreamBuffer.length === 0) return;
    const st = ensureStream(activeStreamId);
    const joined = activeStreamBuffer.join(' ');
    const temp = parseKvNumberAndUnit(joined, 'TEMP');
    if (temp) st.temperatureC = normalizeTempToC(temp.value, temp.unit);
    const pres = parseKvNumberAndUnit(joined, 'PRES');
    if (pres) st.pressureBar = normalizePresToBar(pres.value, pres.unit);
    const mflow = parseKvNumberAndUnit(joined, 'MASS-FLOW');
    if (mflow) st.massFlowKgH = normalizeMassFlowToKgH(mflow.value, mflow.unit);
    const molFlow = parseKvNumberAndUnit(joined, 'MOLE-FLOW');
    if (molFlow) st.moleFlowKmolH = Number(molFlow.value.toFixed(3));

    // Extract MOLE-FRAC / MASS-FRAC component pairs (e.g. MOLE-FRAC BENZENE 0.5 / TOLUENE 0.5)
    const fracMatch = joined.match(/(?:MOLE-FRAC|MASS-FRAC)\s+([^;]+?)(?=\b(?:SUBSTREAM|TEMP|PRES|MASS-FLOW|MOLE-FLOW|PARAM)\b|$)/i);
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

    // Top-level keywords start at column 0 (no leading indentation) or match section headers
    const isTopLevel = !/^\s/.test(rawLine);

    if (isTopLevel) {
      flushStreamBuffer();
      activeStreamId = null;

      const titleMatch = trimmed.match(/^TITLE\s+['"]?(.+?)['"]?$/i);
      if (titleMatch) {
        title = titleMatch[1].trim();
        section = 'none';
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

    if (section === 'flowsheet') {
      // e.g. BLOCK R-101 IN=S1 S2 OUT=S3
      const m = trimmed.match(/^BLOCK\s+([A-Za-z0-9_.-]+)\s+(.*)$/i);
      if (m) {
        const id = m[1];
        const rest = m[2];
        const inMatch = rest.match(/\bIN\s*=\s*(.*?)(?=\s+\bOUT\s*=|$)/i);
        const outMatch = rest.match(/\bOUT\s*=\s*(.*?)(?=\s+\bIN\s*=|$)/i);
        const inStreams = inMatch
          ? inMatch[1]
              .trim()
              .split(/\s+/)
              .map((s) => s.replace(/^\(|\)$/g, '').trim())
              .filter(Boolean)
          : [];
        const outStreams = outMatch
          ? outMatch[1]
              .trim()
              .split(/\s+/)
              .map((s) => s.replace(/^\(|\)$/g, '').trim())
              .filter(Boolean)
          : [];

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
        for (const s of inStreams) {
          ensureStream(s).targetBlockId = id;
        }
        for (const s of outStreams) {
          ensureStream(s).sourceBlockId = id;
        }
      }
    } else if (section === 'stream' && activeStreamId) {
      activeStreamBuffer.push(trimmed);
    }
  }
  flushStreamBuffer();

  if (blockMap.size === 0) {
    throw new Error(
      'No Aspen Plus FLOWSHEET or BLOCK definitions were found in this file. Ensure it is an Aspen Plus .inp or .bkp text file.'
    );
  }

  // Compute DAG topological layers (left-to-right column ranks)
  const blockIds = Array.from(blockMap.keys());
  const rank = new Map<string, number>();
  for (const id of blockIds) rank.set(id, 0);

  for (let pass = 0; pass < blockIds.length; pass++) {
    let changed = false;
    for (const st of streamMap.values()) {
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
      phase: 'Liquid',
      temperatureC: st.temperatureC,
      pressureBar: st.pressureBar,
      massFlowKgH: st.massFlowKgH,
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
      edges.push({
        id: `aspen-edge-${edgeCounter++}`,
        source: srcNodeId,
        target: tgtNodeId,
        type: 'orthogonalJump',
        label: st.id,
        style: { stroke: '#0369a1', strokeWidth: 2.2 },
        data: {
          streamType: 'process',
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
      notes: 'Topology & H&MB imported via ProcSense Aspen Bridge. Edit tags, add control loops, or switch to P&ID mode.',
    }),
  };

  return {
    sheet,
    tagRegistry,
    summary: {
      title,
      blocksParsed: blockMap.size,
      streamsParsed: streamMap.size,
      unmappedModels: Array.from(unmappedModels),
      warnings,
    },
  };
}
