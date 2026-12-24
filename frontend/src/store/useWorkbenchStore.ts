import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import {
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  MarkerType,
  type Connection,
  type EdgeChange,
  type NodeChange,
} from '@xyflow/react';
import {
  DEFAULT_CSTR_EDGES,
  DEFAULT_CSTR_NODES,
  DEFAULT_FAULT_NODE_MAP,
  DEFAULT_TAG_REGISTRY,
  inferInstrumentClass,
} from '../data/defaultCstrFlowsheet';
import type {
  ActiveModule,
  AlarmSeverity,
  CapabilityResult,
  DatasetInfo,
  DOEDesignType,
  DOEFactorSpec,
  DOERunRow,
  EdgeStreamType,
  NoiseStressTestResult,
  PCAContribution,
  PCAResult,
  PIDEdge,
  PIDNode,
  PIDNodeKind,
  RegressionResult,
  RSMResult,
  SPCResult,
  SupervisedFDDResult,
  TagSpec,
} from '../types';

export interface LiveNodeOverlay {
  value?: number;
  units?: string;
  alarm: AlarmSeverity;
  pcaHeat: number; // 0..1 normalized contribution
  isRootCause: boolean;
  isPropagated: boolean;
  faultReason?: string;
}

export interface PIDHistorySnapshot {
  nodes: PIDNode[];
  edges: PIDEdge[];
  tagRegistry: Record<string, TagSpec>;
}

const MAX_HISTORY = 40;
let lastTagSpecHistoryAt = 0;
let lastTagSpecHistoryKey = '';

function cloneSnapshot(
  state: Pick<WorkbenchState, 'nodes' | 'edges' | 'tagRegistry'>
): PIDHistorySnapshot {
  const tagRegistry: Record<string, TagSpec> = {};
  for (const [k, v] of Object.entries(state.tagRegistry)) {
    tagRegistry[k] = { ...v };
  }
  return {
    nodes: state.nodes.map((n) => ({
      ...n,
      position: { ...n.position },
      data: { ...n.data },
    })),
    edges: state.edges.map((e) => ({
      ...e,
      style: e.style ? { ...e.style } : undefined,
      data: e.data ? { ...e.data } : undefined,
    })),
    tagRegistry,
  };
}

function appendHistory(
  stack: PIDHistorySnapshot[],
  snapshot: PIDHistorySnapshot
): PIDHistorySnapshot[] {
  const next = [...stack, snapshot];
  return next.length > MAX_HISTORY ? next.slice(next.length - MAX_HISTORY) : next;
}

interface WorkbenchState {
  // Navigation & UI
  activeModule: ActiveModule;
  splitView: boolean;
  canvasTheme: 'dark' | 'blueprint';
  edgeDrawMode: EdgeStreamType;
  selectedNodeId: string | null;
  replayBarOpen: boolean;

  // Persisted P&ID & Tag Registry
  nodes: PIDNode[];
  edges: PIDEdge[];
  tagRegistry: Record<string, TagSpec>;
  faultNodeMap: Record<string, string[]>;

  // In-memory (non-persisted) P&ID Undo/Redo History
  historyPast: PIDHistorySnapshot[];
  historyFuture: PIDHistorySnapshot[];

  // Runtime Data & Replay
  dataset: DatasetInfo | null;
  replayRows: Record<string, unknown>[];
  replayIndex: number;
  isPlaying: boolean;
  playbackSpeed: number;

  // Runtime FDD & Stats Results
  pcaResult: PCAResult | null;
  pcaContribution: PCAContribution | null;
  supervisedResult: SupervisedFDDResult | null;
  noiseResult: NoiseStressTestResult | null;
  spcResult: SPCResult | null;
  capabilityResult: CapabilityResult | null;
  regressionResult: RegressionResult | null;

  // Runtime Phase 4 DOE & RSM State
  doeActiveTab: 'design' | 'anova' | 'surface';
  doeDesignType: DOEDesignType;
  doeFactors: DOEFactorSpec[];
  doeRuns: DOERunRow[];
  doeAlpha: number;
  doeResponseName: string;
  rsmResult: RSMResult | null;

  // Actions
  setActiveModule: (m: ActiveModule) => void;
  setSplitView: (v: boolean) => void;
  setCanvasTheme: (t: 'dark' | 'blueprint') => void;
  setEdgeDrawMode: (m: EdgeStreamType) => void;
  setSelectedNodeId: (id: string | null) => void;
  setReplayBarOpen: (open: boolean) => void;

  pushHistory: () => void;
  undo: () => void;
  redo: () => void;

  onNodesChange: (changes: NodeChange<PIDNode>[]) => void;
  onEdgesChange: (changes: EdgeChange<PIDEdge>[]) => void;
  onConnect: (connection: Connection) => void;
  addNode: (kind: PIDNodeKind, position: { x: number; y: number }) => void;
  deleteSelectedNode: () => void;
  updateTagSpec: (oldTagId: string, updated: Partial<TagSpec>) => void;
  mapColumnToTag: (tagId: string, column: string | undefined) => void;
  autoMapColumns: () => void;
  setFaultNodeMap: (faultLabel: string, nodeIds: string[]) => void;
  resetToDefaultCstr: () => void;
  importFlowsheetJson: (payload: {
    nodes: PIDNode[];
    edges: PIDEdge[];
    tagRegistry: Record<string, TagSpec>;
    faultNodeMap?: Record<string, string[]>;
  }) => void;

  setDataset: (ds: DatasetInfo | null, rows?: Record<string, unknown>[]) => void;
  setReplayIndex: (idx: number) => void;
  setIsPlaying: (playing: boolean) => void;
  setPlaybackSpeed: (speed: number) => void;

  setPcaResult: (res: PCAResult | null) => void;
  setPcaContribution: (c: PCAContribution | null) => void;
  setSupervisedResult: (res: SupervisedFDDResult | null) => void;
  setNoiseResult: (res: NoiseStressTestResult | null) => void;
  setSpcResult: (res: SPCResult | null) => void;
  setCapabilityResult: (res: CapabilityResult | null) => void;
  setRegressionResult: (res: RegressionResult | null) => void;

  setDoeActiveTab: (tab: 'design' | 'anova' | 'surface') => void;
  setDoeDesignType: (t: DOEDesignType) => void;
  setDoeFactors: (factors: DOEFactorSpec[]) => void;
  setDoeRuns: (runs: DOERunRow[]) => void;
  setDoeAlpha: (alpha: number) => void;
  setDoeResponseName: (name: string) => void;
  setRsmResult: (res: RSMResult | null) => void;
}

export function evaluateAlarm(val: number | undefined, spec: TagSpec): AlarmSeverity {
  if (val === undefined || Number.isNaN(val)) return 'normal';
  if (spec.hihi !== undefined && val >= spec.hihi) return 'hihi';
  if (spec.lolo !== undefined && val <= spec.lolo) return 'lolo';
  if (spec.hi !== undefined && val >= spec.hi) return 'hi';
  if (spec.lo !== undefined && val <= spec.lo) return 'lo';
  return 'normal';
}

const KIND_PREFIX: Record<PIDNodeKind, string> = {
  cstr: 'R',
  column: 'T',
  heatExchanger: 'E',
  pump: 'P',
  tank: 'TK',
  valve: 'V',
  sensor: 'TT',
  controller: 'TC',
};

const KIND_LABEL: Record<PIDNodeKind, string> = {
  cstr: 'CSTR Reactor',
  column: 'Distillation Col',
  heatExchanger: 'Heat Exchanger',
  pump: 'Centrifugal Pump',
  tank: 'Storage Tank',
  valve: 'Control Valve',
  sensor: 'Transmitter',
  controller: 'PID Controller',
};

export const useWorkbenchStore = create<WorkbenchState>()(
  persist(
    (set, get) => ({
      activeModule: 'pid',
      splitView: false,
      canvasTheme: 'blueprint',
      edgeDrawMode: 'process',
      selectedNodeId: null,
      replayBarOpen: true,

      nodes: DEFAULT_CSTR_NODES,
      edges: DEFAULT_CSTR_EDGES,
      tagRegistry: DEFAULT_TAG_REGISTRY,
      faultNodeMap: DEFAULT_FAULT_NODE_MAP,

      historyPast: [],
      historyFuture: [],

      dataset: null,
      replayRows: [],
      replayIndex: 0,
      isPlaying: false,
      playbackSpeed: 2,

      pcaResult: null,
      pcaContribution: null,
      supervisedResult: null,
      noiseResult: null,
      spcResult: null,
      capabilityResult: null,
      regressionResult: null,

      doeActiveTab: 'design',
      doeDesignType: 'ccd_rotatable',
      doeFactors: [
        { id: 'A', name: 'Reactor Temp (TT-101)', units: 'K', low: 305, high: 345 },
        { id: 'B', name: 'Feed Flow (FT-101)', units: 'L/min', low: 80, high: 120 },
        { id: 'C', name: 'Coolant Flow (FT-102)', units: 'L/min', low: 60, high: 100 },
      ],
      doeRuns: [],
      doeAlpha: 1.6818,
      doeResponseName: 'Product Yield (%)',
      rsmResult: null,

      setActiveModule: (activeModule) => set({ activeModule }),
      setSplitView: (splitView) => set({ splitView }),
      setCanvasTheme: (canvasTheme) => set({ canvasTheme }),
      setEdgeDrawMode: (edgeDrawMode) => set({ edgeDrawMode }),
      setSelectedNodeId: (selectedNodeId) => set({ selectedNodeId }),
      setReplayBarOpen: (replayBarOpen) => set({ replayBarOpen }),

      pushHistory: () =>
        set((state) => ({
          historyPast: appendHistory(state.historyPast, cloneSnapshot(state)),
          historyFuture: [],
        })),

      undo: () =>
        set((state) => {
          if (state.historyPast.length === 0) return state;
          const previous = state.historyPast[state.historyPast.length - 1];
          const nextPast = state.historyPast.slice(0, -1);
          const nextFuture = appendHistory(state.historyFuture, cloneSnapshot(state));
          const restoredNodeIds = new Set(previous.nodes.map((n) => n.id));
          const nextSelectedNodeId =
            state.selectedNodeId && restoredNodeIds.has(state.selectedNodeId)
              ? state.selectedNodeId
              : null;
          lastTagSpecHistoryAt = 0;
          lastTagSpecHistoryKey = '';
          return {
            nodes: previous.nodes,
            edges: previous.edges,
            tagRegistry: previous.tagRegistry,
            selectedNodeId: nextSelectedNodeId,
            historyPast: nextPast,
            historyFuture: nextFuture,
          };
        }),

      redo: () =>
        set((state) => {
          if (state.historyFuture.length === 0) return state;
          const next = state.historyFuture[state.historyFuture.length - 1];
          const nextFuture = state.historyFuture.slice(0, -1);
          const nextPast = appendHistory(state.historyPast, cloneSnapshot(state));
          const restoredNodeIds = new Set(next.nodes.map((n) => n.id));
          const nextSelectedNodeId =
            state.selectedNodeId && restoredNodeIds.has(state.selectedNodeId)
              ? state.selectedNodeId
              : null;
          lastTagSpecHistoryAt = 0;
          lastTagSpecHistoryKey = '';
          return {
            nodes: next.nodes,
            edges: next.edges,
            tagRegistry: next.tagRegistry,
            selectedNodeId: nextSelectedNodeId,
            historyPast: nextPast,
            historyFuture: nextFuture,
          };
        }),

      onNodesChange: (changes) =>
        set((state) => {
          const nextNodes = applyNodeChanges(changes, state.nodes);
          const removedIds = new Set(
            changes
              .filter((c): c is { type: 'remove'; id: string } => c.type === 'remove')
              .map((c) => c.id)
          );
          if (removedIds.size === 0) {
            return { nodes: nextNodes };
          }
          const historyPast = appendHistory(state.historyPast, cloneSnapshot(state));
          const nextRegistry = { ...state.tagRegistry };
          for (const [k, v] of Object.entries(nextRegistry)) {
            if (removedIds.has(v.nodeId)) delete nextRegistry[k];
          }
          const nextFaultNodeMap: Record<string, string[]> = {};
          for (const [fault, ids] of Object.entries(state.faultNodeMap)) {
            nextFaultNodeMap[fault] = ids.filter((id) => !removedIds.has(id));
          }
          const nextSelectedNodeId =
            state.selectedNodeId && removedIds.has(state.selectedNodeId) ? null : state.selectedNodeId;
          return {
            nodes: nextNodes,
            tagRegistry: nextRegistry,
            faultNodeMap: nextFaultNodeMap,
            selectedNodeId: nextSelectedNodeId,
            historyPast,
            historyFuture: [],
          };
        }),

      onEdgesChange: (changes) =>
        set((state) => {
          const hasRemove = changes.some((c) => c.type === 'remove');
          const nextEdges = applyEdgeChanges(changes, state.edges);
          if (!hasRemove) {
            return { edges: nextEdges };
          }
          return {
            edges: nextEdges,
            historyPast: appendHistory(state.historyPast, cloneSnapshot(state)),
            historyFuture: [],
          };
        }),

      onConnect: (connection) =>
        set((state) => {
          const isSignal = state.edgeDrawMode === 'signal';
          const newEdge: PIDEdge = {
            ...connection,
            id: `e-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            type: 'smoothstep',
            style: isSignal
              ? { stroke: '#b45309', strokeWidth: 1.75, strokeDasharray: '6 4' }
              : { stroke: '#0369a1', strokeWidth: 2.25 },
            markerEnd: {
              type: MarkerType.ArrowClosed,
              color: isSignal ? '#b45309' : '#0369a1',
            },
            data: { streamType: state.edgeDrawMode },
          };
          return {
            edges: addEdge(newEdge, state.edges),
            historyPast: appendHistory(state.historyPast, cloneSnapshot(state)),
            historyFuture: [],
          };
        }),

      addNode: (kind, position) =>
        set((state) => {
          const historyPast = appendHistory(state.historyPast, cloneSnapshot(state));
          const existingNodeIds = new Set(state.nodes.map((n) => n.id));
          const prefix = KIND_PREFIX[kind];
          let num = 101;
          while (
            state.tagRegistry[`${prefix}-${num}`] ||
            existingNodeIds.has(`${prefix}-${num}`.toLowerCase())
          ) {
            num += 1;
          }
          const tagId = `${prefix}-${num}`;
          const nodeId = tagId.toLowerCase();
          const defaultUnits =
            kind === 'sensor' ? 'K' : kind === 'controller' || kind === 'valve' ? '%' : '';
          const newNode: PIDNode = {
            id: nodeId,
            type: kind,
            position,
            data: {
              tagId,
              kind,
              label: KIND_LABEL[kind],
              subtitle: kind === 'sensor' ? defaultUnits : kind === 'controller' ? 'PID' : '',
            },
          };
          const newSpec: TagSpec = {
            tagId,
            nodeId,
            kind,
            description: KIND_LABEL[kind],
            units: defaultUnits,
            instrumentClass: inferInstrumentClass(tagId),
          };
          return {
            nodes: [...state.nodes, newNode],
            tagRegistry: { ...state.tagRegistry, [tagId]: newSpec },
            selectedNodeId: nodeId,
            historyPast,
            historyFuture: [],
          };
        }),

      deleteSelectedNode: () =>
        set((state) => {
          if (!state.selectedNodeId) return state;
          const historyPast = appendHistory(state.historyPast, cloneSnapshot(state));
          const targetId = state.selectedNodeId;
          const nextRegistry = { ...state.tagRegistry };
          for (const [k, v] of Object.entries(nextRegistry)) {
            if (v.nodeId === targetId) delete nextRegistry[k];
          }
          const nextFaultNodeMap: Record<string, string[]> = {};
          for (const [fault, ids] of Object.entries(state.faultNodeMap)) {
            nextFaultNodeMap[fault] = ids.filter((id) => id !== targetId);
          }
          return {
            nodes: state.nodes.filter((n) => n.id !== targetId),
            edges: state.edges.filter((e) => e.source !== targetId && e.target !== targetId),
            tagRegistry: nextRegistry,
            faultNodeMap: nextFaultNodeMap,
            selectedNodeId: null,
            historyPast,
            historyFuture: [],
          };
        }),

      updateTagSpec: (oldTagId, updated) =>
        set((state) => {
          const existing = state.tagRegistry[oldTagId];
          if (!existing) return state;
          const now = Date.now();
          const isStructural =
            'instrumentClass' in updated || 'mappedColumn' in updated;
          const fieldKey = `${existing.nodeId}:${Object.keys(updated).sort().join(',')}`;
          const shouldRecordHistory =
            isStructural ||
            fieldKey !== lastTagSpecHistoryKey ||
            now - lastTagSpecHistoryAt > 800;
          const historyUpdate = shouldRecordHistory
            ? {
                historyPast: appendHistory(state.historyPast, cloneSnapshot(state)),
                historyFuture: [] as PIDHistorySnapshot[],
              }
            : {};
          lastTagSpecHistoryAt = now;
          lastTagSpecHistoryKey = fieldKey;

          const requestedTagId = (updated.tagId ?? oldTagId).trim() || oldTagId;
          const hasCollision =
            requestedTagId !== oldTagId &&
            Boolean(state.tagRegistry[requestedTagId]) &&
            state.tagRegistry[requestedTagId].nodeId !== existing.nodeId;
          const nextTagId = hasCollision ? oldTagId : requestedTagId;
          const merged: TagSpec = {
            ...existing,
            ...updated,
            tagId: nextTagId,
            instrumentClass: updated.instrumentClass ?? inferInstrumentClass(nextTagId),
          };
          const nextRegistry = { ...state.tagRegistry };
          if (nextTagId !== oldTagId) {
            delete nextRegistry[oldTagId];
          }
          nextRegistry[nextTagId] = merged;

          const nextNodes = state.nodes.map((n) =>
            n.id === existing.nodeId
              ? {
                  ...n,
                  data: {
                    ...n.data,
                    tagId: nextTagId,
                    label: merged.description,
                    subtitle: merged.units,
                  },
                }
              : n
          );
          return { tagRegistry: nextRegistry, nodes: nextNodes, ...historyUpdate };
        }),

      mapColumnToTag: (tagId, column) =>
        set((state) => {
          const existing = state.tagRegistry[tagId];
          if (!existing) return state;
          return {
            tagRegistry: {
              ...state.tagRegistry,
              [tagId]: { ...existing, mappedColumn: column || undefined },
            },
          };
        }),

      autoMapColumns: () =>
        set((state) => {
          if (!state.dataset) return state;
          const colNames = state.dataset.columns.map((c) => c.name);
          const colSet = new Set(colNames);
          const nextRegistry = { ...state.tagRegistry };
          for (const [tagId, spec] of Object.entries(nextRegistry)) {
            const exact = colNames.find((c) => c.toLowerCase() === tagId.toLowerCase());
            const opMatch = colNames.find((c) => c.toLowerCase() === `${tagId.toLowerCase()}.op`);
            const matched = exact || opMatch;
            if (matched) {
              nextRegistry[tagId] = { ...spec, mappedColumn: matched };
            } else if (spec.mappedColumn && !colSet.has(spec.mappedColumn)) {
              nextRegistry[tagId] = { ...spec, mappedColumn: undefined };
            }
          }
          return { tagRegistry: nextRegistry };
        }),

      setFaultNodeMap: (faultLabel, nodeIds) =>
        set((state) => ({
          faultNodeMap: { ...state.faultNodeMap, [faultLabel]: nodeIds },
        })),

      resetToDefaultCstr: () =>
        set((state) => ({
          nodes: DEFAULT_CSTR_NODES,
          edges: DEFAULT_CSTR_EDGES,
          tagRegistry: DEFAULT_TAG_REGISTRY,
          faultNodeMap: DEFAULT_FAULT_NODE_MAP,
          selectedNodeId: null,
          historyPast: appendHistory(state.historyPast, cloneSnapshot(state)),
          historyFuture: [],
        })),

      importFlowsheetJson: (payload) =>
        set((state) => ({
          nodes: payload.nodes,
          edges: payload.edges,
          tagRegistry: payload.tagRegistry,
          faultNodeMap: payload.faultNodeMap ?? get().faultNodeMap,
          selectedNodeId: null,
          historyPast: appendHistory(state.historyPast, cloneSnapshot(state)),
          historyFuture: [],
        })),

      setDataset: (dataset, rows = []) =>
        set({
          dataset,
          replayRows: rows,
          replayIndex: 0,
          isPlaying: false,
          pcaResult: null,
          pcaContribution: null,
          supervisedResult: null,
          noiseResult: null,
          spcResult: null,
          capabilityResult: null,
          regressionResult: null,
        }),

      setReplayIndex: (replayIndex) => set({ replayIndex }),
      setIsPlaying: (isPlaying) => set({ isPlaying }),
      setPlaybackSpeed: (playbackSpeed) => set({ playbackSpeed }),

      setPcaResult: (pcaResult) => set({ pcaResult }),
      setPcaContribution: (pcaContribution) => set({ pcaContribution }),
      setSupervisedResult: (supervisedResult) => set({ supervisedResult }),
      setNoiseResult: (noiseResult) => set({ noiseResult }),
      setSpcResult: (spcResult) => set({ spcResult }),
      setCapabilityResult: (capabilityResult) => set({ capabilityResult }),
      setRegressionResult: (regressionResult) => set({ regressionResult }),

      setDoeActiveTab: (doeActiveTab) => set({ doeActiveTab }),
      setDoeDesignType: (doeDesignType) => set({ doeDesignType }),
      setDoeFactors: (doeFactors) => set({ doeFactors }),
      setDoeRuns: (doeRuns) => set({ doeRuns }),
      setDoeAlpha: (doeAlpha) => set({ doeAlpha }),
      setDoeResponseName: (doeResponseName) => set({ doeResponseName }),
      setRsmResult: (rsmResult) => set({ rsmResult }),
    }),
    {
      name: 'piw-workbench-v2',
      version: 2,
      partialize: (state) => ({
        nodes: state.nodes.map(({ selected: _selected, dragging: _dragging, measured: _measured, ...rest }) => rest),
        edges: state.edges,
        tagRegistry: state.tagRegistry,
        faultNodeMap: state.faultNodeMap,
        canvasTheme: state.canvasTheme,
      }),
    }
  )
);

/** Compute live per-node overlay (values, alarms, PCA heat, root-cause & topology propagation). */
export function computeLiveOverlays(state: WorkbenchState): Record<string, LiveNodeOverlay> {
  const overlays: Record<string, LiveNodeOverlay> = {};
  const row = state.replayRows[state.replayIndex];

  // 1. Determine active fault label (prefer ML prediction if trained, else dataset fault_label)
  let activeFault: string | null = null;
  if (state.supervisedResult && state.supervisedResult.predictions[state.replayIndex]) {
    const pred = state.supervisedResult.predictions[state.replayIndex];
    if (pred !== 'Normal' && pred !== '0') activeFault = pred;
  } else if (
    row &&
    typeof row.fault_label === 'string' &&
    row.fault_label !== 'Normal' &&
    row.fault_label !== '0'
  ) {
    activeFault = row.fault_label;
  }

  // 2. PCA contribution heat map by column
  const pcaColHeat: Record<string, number> = {};
  let topPcaCol: string | null = null;
  if (state.pcaContribution && state.pcaContribution.row_index === state.replayIndex) {
    const t2 = state.pcaContribution.t2_contributions;
    const spe = state.pcaContribution.spe_contributions;
    const t2Max = Math.max(...Object.values(t2), 1e-9);
    const speMax = Math.max(...Object.values(spe), 1e-9);
    for (const col of Object.keys(t2)) {
      pcaColHeat[col] = Math.min(1, 0.5 * (t2[col] / t2Max) + 0.5 * ((spe[col] ?? 0) / speMax));
    }
    topPcaCol = state.pcaContribution.top_sensor;
  }

  const rootCauseNodes = new Set<string>();
  if (activeFault && state.faultNodeMap[activeFault]) {
    for (const nid of state.faultNodeMap[activeFault]) rootCauseNodes.add(nid);
  }

  const alarmOrHotNodes = new Set<string>();

  for (const spec of Object.values(state.tagRegistry)) {
    let val: number | undefined;
    if (row && spec.mappedColumn && row[spec.mappedColumn] !== undefined && row[spec.mappedColumn] !== null) {
      const parsed = Number(row[spec.mappedColumn]);
      if (!Number.isNaN(parsed)) val = parsed;
    }
    const alarm = evaluateAlarm(val, spec);
    const heat = spec.mappedColumn ? pcaColHeat[spec.mappedColumn] ?? 0 : 0;
    const isTopPca = Boolean(topPcaCol && spec.mappedColumn === topPcaCol);
    const isRoot = rootCauseNodes.has(spec.nodeId) || isTopPca;

    if (alarm !== 'normal' || isRoot || heat > 0.65) {
      alarmOrHotNodes.add(spec.nodeId);
    }

    overlays[spec.nodeId] = {
      value: val,
      units: spec.units,
      alarm,
      pcaHeat: heat,
      isRootCause: isRoot,
      isPropagated: false,
      faultReason: isRoot
        ? activeFault
          ? `Fault: ${activeFault.replace(/_/g, ' ')}`
          : isTopPca
            ? 'Top PCA Contributor'
            : undefined
        : undefined,
    };
  }

  // 3. Topology propagation: highlight equipment directly connected to an alarmed/hot sensor
  for (const edge of state.edges) {
    if (alarmOrHotNodes.has(edge.source) && overlays[edge.target] && !overlays[edge.target].isRootCause) {
      overlays[edge.target].isPropagated = true;
    }
    if (alarmOrHotNodes.has(edge.target) && overlays[edge.source] && !overlays[edge.source].isRootCause) {
      overlays[edge.source].isPropagated = true;
    }
  }

  return overlays;
}
