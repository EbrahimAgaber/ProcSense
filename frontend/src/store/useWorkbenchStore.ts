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
  AppearanceSettings,
  CapabilityResult,
  DatasetInfo,
  DOEDesignType,
  DOEFactorSpec,
  DOERunRow,
  EdgeStreamType,
  FddSubTab,
  NoiseStressTestResult,
  PCAContribution,
  PCAResult,
  PidCanvasCommand,
  PidCanvasCommandType,
  PIDEdge,
  PIDNode,
  PIDNodeKind,
  PIDNodeVisualStyle,
  RegressionResult,
  RibbonTabId,
  RSMResult,
  SPCResult,
  StatsSubTab,
  SupervisedFDDResult,
  TagSpec,
} from '../types';
import { DEFAULT_APPEARANCE } from '../utils/appearance';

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

function withHistory(state: {
  nodes: PIDNode[];
  edges: PIDEdge[];
  tagRegistry: Record<string, TagSpec>;
  historyPast: PIDHistorySnapshot[];
}): { historyPast: PIDHistorySnapshot[]; historyFuture: PIDHistorySnapshot[] } {
  const snapshot: PIDHistorySnapshot = {
    nodes: state.nodes,
    edges: state.edges,
    tagRegistry: state.tagRegistry,
  };
  return {
    historyPast: [...state.historyPast.slice(-(MAX_HISTORY - 1)), snapshot],
    historyFuture: [],
  };
}

interface WorkbenchState {
  // Navigation & UI
  activeModule: ActiveModule;
  activeRibbonTab: RibbonTabId;
  fddActiveTab: FddSubTab;
  statsActiveTab: StatsSubTab;
  splitView: boolean;
  canvasTheme: 'dark' | 'blueprint';
  edgeDrawMode: EdgeStreamType;
  selectedNodeId: string | null;
  replayBarOpen: boolean;
  appearance: AppearanceSettings;
  pidCanvasCommand: PidCanvasCommand | null;

  // Persisted P&ID & Tag Registry
  nodes: PIDNode[];
  edges: PIDEdge[];
  tagRegistry: Record<string, TagSpec>;
  faultNodeMap: Record<string, string[]>;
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
  plsResult: import('../types').PLSResult | null;
  supervisedResult: SupervisedFDDResult | null;
  noiseResult: NoiseStressTestResult | null;
  spcResult: SPCResult | null;
  capabilityResult: CapabilityResult | null;
  regressionResult: RegressionResult | null;
  focusedSpcColumn: string | null;

  // Runtime Phase 4 DOE & RSM State
  doeActiveTab: 'design' | 'anova' | 'surface';
  doeDesignType: DOEDesignType;
  doeFactors: DOEFactorSpec[];
  doeRuns: DOERunRow[];
  doeAlpha: number;
  doeResponseName: string;
  doeMultiResponses: import('../types').MultiResponseSpec[];
  rsmResult: RSMResult | null;
  multiRsmResult: import('../types').MultiResponseRSMResult | null;
  projectName: string;

  // Actions
  setActiveModule: (m: ActiveModule) => void;
  setActiveRibbonTab: (tab: RibbonTabId) => void;
  setFddActiveTab: (tab: FddSubTab) => void;
  setStatsActiveTab: (tab: StatsSubTab) => void;
  setSplitView: (v: boolean) => void;
  setCanvasTheme: (t: 'dark' | 'blueprint') => void;
  setEdgeDrawMode: (m: EdgeStreamType) => void;
  setSelectedNodeId: (id: string | null) => void;
  setReplayBarOpen: (open: boolean) => void;
  setAppearance: (patch: Partial<AppearanceSettings>) => void;
  resetAppearance: () => void;
  updateNodeVisualStyle: (nodeId: string, patch: Partial<PIDNodeVisualStyle>) => void;
  clearNodeVisualStyle: (nodeId: string) => void;
  applyStyleToAllNodes: (style: PIDNodeVisualStyle) => void;
  dispatchPidCommand: (type: PidCanvasCommandType) => void;

  onNodesChange: (changes: NodeChange<PIDNode>[]) => void;
  onEdgesChange: (changes: EdgeChange<PIDEdge>[]) => void;
  onConnect: (connection: Connection) => void;
  addNode: (kind: PIDNodeKind, position: { x: number; y: number }) => void;
  deleteSelectedNode: () => void;
  updateTagSpec: (oldTagId: string, updated: Partial<TagSpec>) => void;
  updateNodeFailSafe: (nodeId: string, failSafe: 'FC' | 'FO' | 'FL' | undefined) => void;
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
  undo: () => void;
  redo: () => void;

  setDataset: (ds: DatasetInfo | null, rows?: Record<string, unknown>[]) => void;
  setReplayIndex: (idx: number) => void;
  setIsPlaying: (playing: boolean) => void;
  setPlaybackSpeed: (speed: number) => void;

  setPcaResult: (res: PCAResult | null) => void;
  setPcaContribution: (c: PCAContribution | null) => void;
  setPlsResult: (res: import('../types').PLSResult | null) => void;
  setSupervisedResult: (res: SupervisedFDDResult | null) => void;
  setNoiseResult: (res: NoiseStressTestResult | null) => void;
  setSpcResult: (res: SPCResult | null) => void;
  setCapabilityResult: (res: CapabilityResult | null) => void;
  setRegressionResult: (res: RegressionResult | null) => void;
  setFocusedSpcColumn: (col: string | null) => void;

  setDoeActiveTab: (tab: 'design' | 'anova' | 'surface') => void;
  setDoeDesignType: (t: DOEDesignType) => void;
  setDoeFactors: (factors: DOEFactorSpec[]) => void;
  setDoeRuns: (runs: DOERunRow[]) => void;
  setDoeAlpha: (alpha: number) => void;
  setDoeResponseName: (name: string) => void;
  setDoeMultiResponses: (specs: import('../types').MultiResponseSpec[]) => void;
  setRsmResult: (res: RSMResult | null) => void;
  setMultiRsmResult: (res: import('../types').MultiResponseRSMResult | null) => void;
  setProjectName: (name: string) => void;
  hydrateFromProjectImport: (payload: {
    projectName: string;
    snapshot: import('../types').ProjectImportResponse['snapshot'];
    datasetInfo: DatasetInfo | null;
    rows: Record<string, unknown>[];
  }) => void;
}

export function evaluateAlarm(
  val: number | null | undefined,
  spec: TagSpec,
  prevAlarm?: AlarmSeverity
): AlarmSeverity {
  // ISA-18.2 safety rule: missing / NaN / non-finite sensor reading must NEVER silently report 'normal'
  if (val === undefined || val === null || !Number.isFinite(val)) return 'bad_quality';

  const db = spec.deadband !== undefined && spec.deadband > 0 ? spec.deadband : 0;

  if (spec.hihi !== undefined && val >= spec.hihi) return 'hihi';
  if (spec.lolo !== undefined && val <= spec.lolo) return 'lolo';

  // Hold critical alarm within ISA-18.2 hysteresis deadband until cleared past threshold ± deadband
  if (db > 0 && prevAlarm === 'hihi' && spec.hihi !== undefined && val > spec.hihi - db) {
    return 'hihi';
  }
  if (db > 0 && prevAlarm === 'lolo' && spec.lolo !== undefined && val < spec.lolo + db) {
    return 'lolo';
  }

  if (spec.hi !== undefined && val >= spec.hi) return 'hi';
  if (spec.lo !== undefined && val <= spec.lo) return 'lo';

  if (db > 0 && prevAlarm === 'hi' && spec.hi !== undefined && val > spec.hi - db) {
    return 'hi';
  }
  if (db > 0 && prevAlarm === 'lo' && spec.lo !== undefined && val < spec.lo + db) {
    return 'lo';
  }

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
  compressor: 'K',
  separator: 'V',
  heater: 'H',
  sis: 'SIS',
  psv: 'PSV',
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
  compressor: 'Centrifugal Compressor',
  separator: 'Flash Separator',
  heater: 'Fired Heater',
  sis: 'SIS Interlock',
  psv: 'Pressure Safety Valve',
};

const EDGE_STREAM_STYLES: Record<
  EdgeStreamType,
  { color: string; strokeWidth: number; strokeDasharray?: string }
> = {
  process: { color: '#0369a1', strokeWidth: 2.25 },
  utility: { color: '#0d9488', strokeWidth: 1.9, strokeDasharray: '10 3 2 3' },
  signal: { color: '#b45309', strokeWidth: 1.75, strokeDasharray: '6 4' },
  electrical: { color: '#7c3aed', strokeWidth: 1.75, strokeDasharray: '3 3' },
  pneumatic: { color: '#475569', strokeWidth: 1.85, strokeDasharray: '8 2 2 2' },
};

let nextPidCommandId = 1;

export const useWorkbenchStore = create<WorkbenchState>()(
  persist(
    (set, get) => ({
      activeModule: 'pid',
      activeRibbonTab: 'home',
      fddActiveTab: 'pca',
      statsActiveTab: 'spc',
      splitView: false,
      canvasTheme: 'blueprint',
      edgeDrawMode: 'process',
      selectedNodeId: null,
      replayBarOpen: true,
      appearance: { ...DEFAULT_APPEARANCE },
      pidCanvasCommand: null,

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
      plsResult: null,
      supervisedResult: null,
      noiseResult: null,
      spcResult: null,
      capabilityResult: null,
      regressionResult: null,
      focusedSpcColumn: null,

      doeActiveTab: 'design',
      doeDesignType: 'ccd_rotatable',
      doeFactors: [
        { id: 'A', name: 'Reactor Temp SP (TC-101.SP)', units: 'K', low: 315, high: 355 },
        { id: 'B', name: 'Feed Flow (FT-101)', units: 'L/min', low: 80, high: 120 },
        { id: 'C', name: 'Feed Conc (C_A0)', units: 'mol/L', low: 0.6, high: 1.4 },
      ],
      doeRuns: [],
      doeAlpha: 1.6818,
      doeResponseName: 'Product Yield (%)',
      doeMultiResponses: [],
      rsmResult: null,
      multiRsmResult: null,
      projectName: 'CSTR Unit-100 Audit',

      setActiveModule: (activeModule) => set({ activeModule }),
      setActiveRibbonTab: (activeRibbonTab) => set({ activeRibbonTab }),
      setFddActiveTab: (fddActiveTab) => set({ fddActiveTab }),
      setStatsActiveTab: (statsActiveTab) => set({ statsActiveTab }),
      setSplitView: (splitView) => set({ splitView }),
      setCanvasTheme: (canvasTheme) => set({ canvasTheme }),
      setEdgeDrawMode: (edgeDrawMode) => set({ edgeDrawMode }),
      setSelectedNodeId: (selectedNodeId) => set({ selectedNodeId }),
      setReplayBarOpen: (replayBarOpen) => set({ replayBarOpen }),
      setAppearance: (patch) =>
        set((state) => ({
          appearance: { ...state.appearance, ...patch },
        })),
      resetAppearance: () =>
        set((state) => ({
          appearance: {
            ...DEFAULT_APPEARANCE,
            ribbonCollapsed: state.appearance.ribbonCollapsed,
          },
        })),
      updateNodeVisualStyle: (nodeId, patch) =>
        set((state) => ({
          ...withHistory(state),
          nodes: state.nodes.map((n) =>
            n.id === nodeId
              ? {
                  ...n,
                  data: {
                    ...n.data,
                    visualStyle: {
                      ...(n.data.visualStyle ?? {}),
                      ...patch,
                    },
                  },
                }
              : n
          ),
        })),
      clearNodeVisualStyle: (nodeId) =>
        set((state) => ({
          ...withHistory(state),
          nodes: state.nodes.map((n) =>
            n.id === nodeId
              ? {
                  ...n,
                  data: {
                    ...n.data,
                    visualStyle: undefined,
                  },
                }
              : n
          ),
        })),
      applyStyleToAllNodes: (style) =>
        set((state) => ({
          ...withHistory(state),
          appearance: {
            ...state.appearance,
            ...(style.fontFamily !== undefined ? { fontFamily: style.fontFamily } : {}),
            ...(style.fontSize !== undefined ? { fontSize: style.fontSize } : {}),
            ...(style.bold !== undefined ? { bold: style.bold } : {}),
            ...(style.italic !== undefined ? { italic: style.italic } : {}),
            ...(style.underline !== undefined ? { underline: style.underline } : {}),
            ...(style.textColor !== undefined ? { textColor: style.textColor } : {}),
            ...(style.fillColor !== undefined ? { fillColor: style.fillColor } : {}),
            ...(style.strokeColor !== undefined ? { strokeColor: style.strokeColor } : {}),
            ...(style.strokeWidth !== undefined ? { strokeWidth: style.strokeWidth } : {}),
          },
          nodes: state.nodes.map((n) => ({
            ...n,
            data: {
              ...n.data,
              visualStyle: {
                ...(n.data.visualStyle ?? {}),
                ...style,
              },
            },
          })),
        })),
      dispatchPidCommand: (type) => {
        nextPidCommandId += 1;
        set({ pidCanvasCommand: { id: nextPidCommandId, type } });
      },

      onNodesChange: (changes) =>
        set((state) => {
          const hasRemoval = changes.some((c) => c.type === 'remove');
          return {
            ...(hasRemoval ? withHistory(state) : {}),
            nodes: applyNodeChanges(changes, state.nodes),
          };
        }),

      onEdgesChange: (changes) =>
        set((state) => {
          const hasRemoval = changes.some((c) => c.type === 'remove');
          return {
            ...(hasRemoval ? withHistory(state) : {}),
            edges: applyEdgeChanges(changes, state.edges),
          };
        }),

      onConnect: (connection) =>
        set((state) => {
          const streamStyle = EDGE_STREAM_STYLES[state.edgeDrawMode] ?? EDGE_STREAM_STYLES.process;
          const configuredWidth = state.appearance.edgeStrokeWidth;
          const strokeWidth =
            Number.isFinite(configuredWidth) && configuredWidth > 0
              ? configuredWidth
              : streamStyle.strokeWidth;
          const newEdge: PIDEdge = {
            ...connection,
            id: `e-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            type: 'smoothstep',
            style: {
              stroke: streamStyle.color,
              strokeWidth,
              ...(streamStyle.strokeDasharray ? { strokeDasharray: streamStyle.strokeDasharray } : {}),
            },
            markerEnd: {
              type: MarkerType.ArrowClosed,
              color: streamStyle.color,
            },
            data: { streamType: state.edgeDrawMode },
          };
          return {
            ...withHistory(state),
            edges: addEdge(newEdge, state.edges),
          };
        }),

      addNode: (kind, position) =>
        set((state) => {
          const prefix = KIND_PREFIX[kind];
          let num = 101;
          while (state.tagRegistry[`${prefix}-${num}`]) {
            num += 1;
          }
          const tagId = `${prefix}-${num}`;
          const nodeId = tagId.toLowerCase();
          const newNode: PIDNode = {
            id: nodeId,
            type: kind,
            position,
            data: {
              tagId,
              kind,
              label: KIND_LABEL[kind],
              subtitle: kind === 'sensor' ? 'units' : kind === 'controller' ? 'PID' : '',
            },
          };
          const newSpec: TagSpec = {
            tagId,
            nodeId,
            kind,
            description: KIND_LABEL[kind],
            units: kind === 'sensor' ? 'K' : kind === 'controller' || kind === 'valve' ? '%' : '',
            instrumentClass: inferInstrumentClass(tagId),
          };
          return {
            ...withHistory(state),
            nodes: [...state.nodes, newNode],
            tagRegistry: { ...state.tagRegistry, [tagId]: newSpec },
            selectedNodeId: nodeId,
          };
        }),

      deleteSelectedNode: () =>
        set((state) => {
          if (!state.selectedNodeId) return state;
          const targetId = state.selectedNodeId;
          const nextRegistry = { ...state.tagRegistry };
          for (const [k, v] of Object.entries(nextRegistry)) {
            if (v.nodeId === targetId) delete nextRegistry[k];
          }
          return {
            ...withHistory(state),
            nodes: state.nodes.filter((n) => n.id !== targetId),
            edges: state.edges.filter((e) => e.source !== targetId && e.target !== targetId),
            tagRegistry: nextRegistry,
            selectedNodeId: null,
          };
        }),

      updateTagSpec: (oldTagId, updated) =>
        set((state) => {
          const existing = state.tagRegistry[oldTagId];
          if (!existing) return state;
          const nextTagId = (updated.tagId ?? oldTagId).trim() || oldTagId;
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
                    label: merged.description || n.data.label,
                    subtitle: merged.units || n.data.subtitle,
                  },
                }
              : n
          );
          return { ...withHistory(state), tagRegistry: nextRegistry, nodes: nextNodes };
        }),

      updateNodeFailSafe: (nodeId, failSafe) =>
        set((state) => ({
          ...withHistory(state),
          nodes: state.nodes.map((n) =>
            n.id === nodeId
              ? {
                  ...n,
                  data: {
                    ...n.data,
                    failSafe,
                  },
                }
              : n
          ),
        })),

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
          const nextRegistry = { ...state.tagRegistry };
          for (const [tagId, spec] of Object.entries(nextRegistry)) {
            const exact = colNames.find((c) => c.toLowerCase() === tagId.toLowerCase());
            const opMatch = colNames.find((c) => c.toLowerCase() === `${tagId.toLowerCase()}.op`);
            const matched = exact || opMatch;
            if (matched) {
              nextRegistry[tagId] = { ...spec, mappedColumn: matched };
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
          ...withHistory(state),
          nodes: DEFAULT_CSTR_NODES,
          edges: DEFAULT_CSTR_EDGES,
          tagRegistry: DEFAULT_TAG_REGISTRY,
          faultNodeMap: DEFAULT_FAULT_NODE_MAP,
          selectedNodeId: null,
        })),

      importFlowsheetJson: (payload) =>
        set((state) => ({
          ...withHistory(state),
          nodes: payload.nodes,
          edges: payload.edges,
          tagRegistry: payload.tagRegistry,
          faultNodeMap: payload.faultNodeMap ?? get().faultNodeMap,
          selectedNodeId: null,
        })),

      undo: () =>
        set((state) => {
          if (state.historyPast.length === 0) return state;
          const previous = state.historyPast[state.historyPast.length - 1];
          const current: PIDHistorySnapshot = {
            nodes: state.nodes,
            edges: state.edges,
            tagRegistry: state.tagRegistry,
          };
          return {
            nodes: previous.nodes,
            edges: previous.edges,
            tagRegistry: previous.tagRegistry,
            historyPast: state.historyPast.slice(0, -1),
            historyFuture: [...state.historyFuture.slice(-(MAX_HISTORY - 1)), current],
            selectedNodeId: null,
          };
        }),

      redo: () =>
        set((state) => {
          if (state.historyFuture.length === 0) return state;
          const next = state.historyFuture[state.historyFuture.length - 1];
          const current: PIDHistorySnapshot = {
            nodes: state.nodes,
            edges: state.edges,
            tagRegistry: state.tagRegistry,
          };
          return {
            nodes: next.nodes,
            edges: next.edges,
            tagRegistry: next.tagRegistry,
            historyPast: [...state.historyPast.slice(-(MAX_HISTORY - 1)), current],
            historyFuture: state.historyFuture.slice(0, -1),
            selectedNodeId: null,
          };
        }),

      setDataset: (dataset, rows = []) =>
        set({
          dataset,
          replayRows: rows,
          replayIndex: 0,
          isPlaying: false,
          pcaResult: null,
          pcaContribution: null,
          plsResult: null,
          supervisedResult: null,
          noiseResult: null,
          spcResult: null,
          capabilityResult: null,
          regressionResult: null,
          focusedSpcColumn: null,
        }),

      setReplayIndex: (replayIndex) => set({ replayIndex }),
      setIsPlaying: (isPlaying) => set({ isPlaying }),
      setPlaybackSpeed: (playbackSpeed) => set({ playbackSpeed }),

      setPcaResult: (pcaResult) => set({ pcaResult }),
      setPcaContribution: (pcaContribution) => set({ pcaContribution }),
      setPlsResult: (plsResult) => set({ plsResult }),
      setSupervisedResult: (supervisedResult) => set({ supervisedResult }),
      setNoiseResult: (noiseResult) => set({ noiseResult }),
      setSpcResult: (spcResult) => set({ spcResult }),
      setCapabilityResult: (capabilityResult) => set({ capabilityResult }),
      setRegressionResult: (regressionResult) => set({ regressionResult }),
      setFocusedSpcColumn: (focusedSpcColumn) => set({ focusedSpcColumn }),

      setDoeActiveTab: (doeActiveTab) => set({ doeActiveTab }),
      setDoeDesignType: (doeDesignType) => set({ doeDesignType }),
      setDoeFactors: (doeFactors) => set({ doeFactors }),
      setDoeRuns: (doeRuns) => set({ doeRuns }),
      setDoeAlpha: (doeAlpha) => set({ doeAlpha }),
      setDoeResponseName: (doeResponseName) => set({ doeResponseName }),
      setDoeMultiResponses: (doeMultiResponses) => set({ doeMultiResponses }),
      setRsmResult: (rsmResult) => set({ rsmResult }),
      setMultiRsmResult: (multiRsmResult) => set({ multiRsmResult }),
      setProjectName: (projectName) => set({ projectName }),

      hydrateFromProjectImport: ({ projectName, snapshot, datasetInfo, rows }) =>
        set((state) => ({
          projectName,
          nodes: snapshot.pid.nodes.length > 0 ? snapshot.pid.nodes : state.nodes,
          edges: snapshot.pid.edges,
          tagRegistry:
            Object.keys(snapshot.pid.tagRegistry).length > 0
              ? snapshot.pid.tagRegistry
              : state.tagRegistry,
          faultNodeMap:
            snapshot.pid.faultNodeMap && Object.keys(snapshot.pid.faultNodeMap).length > 0
              ? snapshot.pid.faultNodeMap
              : state.faultNodeMap,
          canvasTheme:
            snapshot.pid.theme === 'dark'
              ? 'dark'
              : snapshot.pid.theme === 'light' || snapshot.pid.theme === 'blueprint'
                ? 'blueprint'
                : state.canvasTheme,
          dataset: datasetInfo,
          replayRows: rows,
          replayIndex: 0,
          isPlaying: false,
          pcaResult: snapshot.analytics.pcaResult ?? null,
          pcaContribution: null,
          plsResult: snapshot.analytics.plsResult ?? null,
          supervisedResult: snapshot.analytics.supervisedResult ?? null,
          noiseResult: snapshot.analytics.noiseStressResult ?? null,
          spcResult: snapshot.analytics.spcResult ?? null,
          capabilityResult: snapshot.analytics.capabilityResult ?? null,
          regressionResult: snapshot.analytics.regressionResult ?? null,
          doeDesignType: snapshot.doe?.designType ?? state.doeDesignType,
          doeFactors: snapshot.doe?.factors ?? state.doeFactors,
          doeRuns: snapshot.doe?.runs ?? state.doeRuns,
          doeResponseName: snapshot.doe?.responseName ?? state.doeResponseName,
          doeMultiResponses: snapshot.doe?.multiResponses ?? [],
          rsmResult: snapshot.doe?.rsmResult ?? null,
          multiRsmResult: snapshot.doe?.multiRsmResult ?? null,
          historyPast: [],
          historyFuture: [],
          selectedNodeId: null,
        })),
    }),
    {
      name: 'piw-workbench-v3',
      partialize: (state) => ({
        nodes: state.nodes,
        edges: state.edges,
        tagRegistry: state.tagRegistry,
        faultNodeMap: state.faultNodeMap,
        canvasTheme: state.canvasTheme,
        appearance: state.appearance,
      }),
      merge: (persistedState, currentState) => {
        const persisted = persistedState as Partial<WorkbenchState> | undefined;
        return {
          ...currentState,
          ...persisted,
          appearance: {
            ...DEFAULT_APPEARANCE,
            ...(persisted?.appearance ?? {}),
          },
        };
      },
    }
  )
);

/** Compute live per-node overlay (values, alarms, gated PCA heat/root-cause & directed propagation). */
export function computeLiveOverlays(state: Pick<
  WorkbenchState,
  'replayRows' | 'replayIndex' | 'tagRegistry' | 'edges' | 'faultNodeMap' | 'pcaContribution' | 'supervisedResult'
>): Record<string, LiveNodeOverlay> {
  const overlays: Record<string, LiveNodeOverlay> = {};
  const row = state.replayRows[state.replayIndex];
  if (!row) return overlays;

  // 1. Determine active fault label (prefer ML prediction if trained, else dataset fault_label)
  let activeFault: string | null = null;
  if (state.supervisedResult && state.supervisedResult.predictions[state.replayIndex]) {
    const pred = state.supervisedResult.predictions[state.replayIndex];
    if (pred !== 'Normal' && pred !== '0') activeFault = pred;
  } else if (typeof row.fault_label === 'string' && row.fault_label !== 'Normal') {
    activeFault = row.fault_label;
  }

  // 2. PCA contribution heat map gated strictly on active T² or SPE UCL exceedance
  const pcaColHeat: Record<string, number> = {};
  let topPcaRootCol: string | null = null;
  if (
    state.pcaContribution &&
    state.pcaContribution.row_index === state.replayIndex &&
    state.pcaContribution.is_alarmed
  ) {
    const t2 = state.pcaContribution.t2_contributions;
    const spe = state.pcaContribution.spe_contributions;
    const t2Max = Math.max(...Object.values(t2), 1e-9);
    const speMax = Math.max(...Object.values(spe), 1e-9);
    const t2Exc = state.pcaContribution.t2_value > state.pcaContribution.t2_limit;
    const speExc = state.pcaContribution.spe_value > state.pcaContribution.spe_limit;
    for (const col of Object.keys(t2)) {
      const t2Norm = t2Exc ? t2[col] / t2Max : 0;
      const speNorm = speExc ? (spe[col] ?? 0) / speMax : 0;
      pcaColHeat[col] = Math.min(1, t2Exc && speExc ? 0.5 * t2Norm + 0.5 * speNorm : Math.max(t2Norm, speNorm));
    }
    topPcaRootCol = state.pcaContribution.root_cause_sensor;
  }

  const rootCauseNodes = new Set<string>();
  if (activeFault && state.faultNodeMap[activeFault]) {
    for (const nid of state.faultNodeMap[activeFault]) rootCauseNodes.add(nid);
  }

  const alarmOrHotNodes = new Set<string>();

  for (const spec of Object.values(state.tagRegistry)) {
    let val: number | undefined;
    if (spec.mappedColumn) {
      const raw = row[spec.mappedColumn];
      if (raw !== undefined && raw !== null && raw !== '') {
        const parsed = Number(raw);
        if (Number.isFinite(parsed)) val = parsed;
      }
    }
    const alarm: AlarmSeverity = spec.mappedColumn ? evaluateAlarm(val, spec) : 'normal';
    const heat = spec.mappedColumn ? pcaColHeat[spec.mappedColumn] ?? 0 : 0;
    const isTopPca = Boolean(topPcaRootCol && spec.mappedColumn === topPcaRootCol);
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

  // 3. Directed topology propagation (downstream only: edge.source -> edge.target)
  for (const edge of state.edges) {
    if (alarmOrHotNodes.has(edge.source) && overlays[edge.target] && !overlays[edge.target].isRootCause) {
      overlays[edge.target].isPropagated = true;
    }
  }

  return overlays;
}

// Single-entry memoized cache so all 14 P&ID nodes + LiveReplayBar share one overlay computation per tick
let cachedOverlayKey: {
  replayRows: Record<string, unknown>[];
  replayIndex: number;
  tagRegistry: Record<string, TagSpec>;
  edges: PIDEdge[];
  faultNodeMap: Record<string, string[]>;
  pcaContribution: PCAContribution | null;
  supervisedResult: SupervisedFDDResult | null;
} | null = null;
let cachedOverlays: Record<string, LiveNodeOverlay> = {};

export function selectLiveOverlays(state: WorkbenchState): Record<string, LiveNodeOverlay> {
  if (
    cachedOverlayKey &&
    cachedOverlayKey.replayRows === state.replayRows &&
    cachedOverlayKey.replayIndex === state.replayIndex &&
    cachedOverlayKey.tagRegistry === state.tagRegistry &&
    cachedOverlayKey.edges === state.edges &&
    cachedOverlayKey.faultNodeMap === state.faultNodeMap &&
    cachedOverlayKey.pcaContribution === state.pcaContribution &&
    cachedOverlayKey.supervisedResult === state.supervisedResult
  ) {
    return cachedOverlays;
  }

  cachedOverlayKey = {
    replayRows: state.replayRows,
    replayIndex: state.replayIndex,
    tagRegistry: state.tagRegistry,
    edges: state.edges,
    faultNodeMap: state.faultNodeMap,
    pcaContribution: state.pcaContribution,
    supervisedResult: state.supervisedResult,
  };
  cachedOverlays = computeLiveOverlays(state);
  return cachedOverlays;
}
