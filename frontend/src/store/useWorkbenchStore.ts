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
import {
  buildDefaultSingleCstrSheet,
  buildTwoSheetPlantTemplate,
} from '../data/defaultPlantFlowsheet';
import {
  deleteUnderlayImage,
  loadUnderlayImage,
  saveUnderlayImage,
} from '../utils/underlayStorage';
import type {
  ActiveModule,
  AlarmSeverity,
  AppearanceSettings,
  CapabilityResult,
  DatasetInfo,
  DOEDesignType,
  DOEFactorSpec,
  DOERunRow,
  DrawingTitleBlock,
  EdgeStreamType,
  FddSubTab,
  FlowsheetSheet,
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
  SheetDiscipline,
  SPCResult,
  StatsSubTab,
  StreamData,
  SupervisedFDDResult,
  TagSpec,
} from '../types';
import { DEFAULT_APPEARANCE } from '../utils/appearance';
import { clearChartSnapshots } from '../utils/chartSnapshotCache';
import { createDefaultTitleBlock } from '../utils/flowsheetValidation';
import {
  alignNodesByMode,
  cloneSelectionForPaste,
  DEFAULT_PID_LAYERS,
  distributeNodesByAxis,
  type AlignMode,
  type DistributeAxis,
  type PIDLayerId,
  type PIDLayerState,
} from '../utils/pidCadTools';
import { convertMeasurementToSystem, type UnitSystem } from '../utils/unitConversion';
import {
  BUILTIN_TITLE_BLOCK_PRESETS,
  buildTitleBlockFromPreset,
  DEFAULT_COMPANY_BRANDING,
  validateSafeLogoDataUrl,
  type CompanyBrandingConfig,
  type TitleBlockPreset,
} from '../utils/titleBlockPresets';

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
  sheets: FlowsheetSheet[];
  activeSheetId: string;
}

const MAX_HISTORY = 40;

function syncActiveSheet(
  sheets: FlowsheetSheet[],
  activeSheetId: string,
  nodes: PIDNode[],
  edges: PIDEdge[]
): FlowsheetSheet[] {
  return sheets.map((sh) => (sh.id === activeSheetId ? { ...sh, nodes, edges } : sh));
}

function withHistory(state: {
  nodes: PIDNode[];
  edges: PIDEdge[];
  tagRegistry: Record<string, TagSpec>;
  sheets: FlowsheetSheet[];
  activeSheetId: string;
  historyPast: PIDHistorySnapshot[];
}): { historyPast: PIDHistorySnapshot[]; historyFuture: PIDHistorySnapshot[]; isDirty: boolean } {
  const snapshot: PIDHistorySnapshot = {
    nodes: state.nodes,
    edges: state.edges,
    tagRegistry: state.tagRegistry,
    sheets: state.sheets,
    activeSheetId: state.activeSheetId,
  };
  return {
    historyPast: [...state.historyPast.slice(-(MAX_HISTORY - 1)), snapshot],
    historyFuture: [],
    isDirty: true,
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
  unitSystem: UnitSystem;
  syncedCursorEnabled: boolean;
  companyBranding: CompanyBrandingConfig;
  savedTitleBlockPresets: TitleBlockPreset[];
  pidLayers: PIDLayerState;
  pidClipboard: {
    nodes: PIDNode[];
    edges: PIDEdge[];
    tagSpecs: Record<string, TagSpec>;
  } | null;
  pidCanvasCommand: PidCanvasCommand | null;

  // Persisted P&ID / PFD Multi-Sheet & Tag Registry
  sheets: FlowsheetSheet[];
  activeSheetId: string;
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
  brushedRowIndices: number[];

  // Runtime Phase 3 Live Monitoring State (non-persisted)
  monitorMode: 'replay' | 'live';
  liveDrawerOpen: boolean;
  liveStream: import('../types').LiveStreamSummary | null;
  liveConnected: boolean;
  liveBuffer: Record<string, unknown>[];
  liveLatestTick: import('../types').LiveTickEvent | null;
  liveAlarms: import('../types').LiveAlarmRecord[];

  // Runtime FDD & Stats Results
  pcaResult: PCAResult | null;
  pcaContribution: PCAContribution | null;
  plsResult: import('../types').PLSResult | null;
  supervisedResult: SupervisedFDDResult | null;
  noiseResult: NoiseStressTestResult | null;
  spcResult: SPCResult | null;
  capabilityResult: CapabilityResult | null;
  regressionResult: RegressionResult | null;
  hypothesisResult: import('../types').HypothesisResult | null;
  gageRRResult: import('../types').GageRRResult | null;
  reliabilityResult: import('../types').ReliabilityResult | null;
  logisticResult: import('../types').LogisticRegressionResult | null;
  batchMpcaResult: import('../types').BatchMpcaResult | null;
  fopdtResult: import('../types').FopdtIdResult | null;
  pidResult: import('../types').PidSimulateResult | null;
  clpmResult: import('../types').ClpmResult | null;
  monteCarloResult: import('../types').MonteCarloRsmResult | null;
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
  activeFilePath: string | null;

  // Actions
  setMonitorMode: (mode: 'replay' | 'live') => void;
  setLiveDrawerOpen: (open: boolean) => void;
  setLiveStream: (stream: import('../types').LiveStreamSummary | null) => void;
  setLiveConnected: (connected: boolean) => void;
  setLiveBuffer: (rows: Record<string, unknown>[]) => void;
  pushLiveTick: (tick: import('../types').LiveTickEvent) => void;
  setLiveAlarms: (alarms: import('../types').LiveAlarmRecord[]) => void;
  clearLiveState: () => void;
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
  setUnitSystem: (sys: UnitSystem) => void;
  setSyncedCursorEnabled: (enabled: boolean) => void;
  updateCompanyBranding: (patch: Partial<CompanyBrandingConfig>) => { ok: boolean; error?: string };
  applyTitleBlockPreset: (presetId: string, scope: 'active' | 'all') => void;
  saveCustomTitleBlockPreset: (preset: Omit<TitleBlockPreset, 'id' | 'isBuiltIn'>) => TitleBlockPreset;
  deleteCustomTitleBlockPreset: (presetId: string) => void;
  copySelectedNodes: () => number;
  pasteClipboardNodes: () => number;
  duplicateSelectedNodes: () => number;
  alignSelectedNodes: (mode: AlignMode) => void;
  distributeSelectedNodes: (axis: DistributeAxis) => void;
  toggleLayerVisibility: (layer: PIDLayerId) => void;
  toggleLayerLock: (layer: PIDLayerId) => void;
  resetLayers: () => void;
  updateNodeVisualStyle: (nodeId: string, patch: Partial<PIDNodeVisualStyle>) => void;
  clearNodeVisualStyle: (nodeId: string) => void;
  applyStyleToAllNodes: (style: PIDNodeVisualStyle) => void;
  dispatchPidCommand: (type: PidCanvasCommandType) => void;

  // Multi-Sheet, Stream H&MB & Off-Page Connector Actions
  setActiveSheet: (sheetId: string) => void;
  addSheet: (discipline?: SheetDiscipline, name?: string) => void;
  duplicateSheet: (sheetId: string) => void;
  renameSheet: (sheetId: string, name: string) => void;
  setSheetDiscipline: (sheetId: string, discipline: SheetDiscipline) => void;
  deleteSheet: (sheetId: string) => void;
  updateSheetTitleBlock: (sheetId: string, patch: Partial<DrawingTitleBlock>) => void;
  updateEdgeStream: (edgeId: string, streamPatch: Partial<StreamData>, sheetId?: string) => void;
  setSheetUnderlay: (underlay: FlowsheetSheet['underlay'], sheetId?: string) => void;
  updateSheetUnderlay: (
    patch: Partial<NonNullable<FlowsheetSheet['underlay']>>,
    sheetId?: string
  ) => void;
  applyStreamTableEntries: (
    entries: Array<{ streamNo: string } & Partial<StreamData>>,
    sheetId?: string
  ) => number;
  updateNodeConnectorLink: (
    nodeId: string,
    patch: {
      linkedSheetId?: string;
      linkedConnectorTag?: string;
      connectorDirection?: 'to' | 'from';
      streamNo?: string;
    }
  ) => void;
  loadTwoSheetPlantTemplate: () => void;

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
  createBlankProject: (options?: {
    name?: string;
    discipline?: SheetDiscipline;
    initialModule?: ActiveModule;
  }) => void;
  resetToDefaultCstr: () => void;
  importFlowsheetJson: (payload: {
    nodes: PIDNode[];
    edges: PIDEdge[];
    tagRegistry: Record<string, TagSpec>;
    faultNodeMap?: Record<string, string[]>;
    sheets?: FlowsheetSheet[];
    activeSheetId?: string;
  }) => void;
  undo: () => void;
  redo: () => void;

  setDataset: (ds: DatasetInfo | null, rows?: Record<string, unknown>[]) => void;
  setReplayIndex: (idx: number) => void;
  setIsPlaying: (playing: boolean) => void;
  setPlaybackSpeed: (speed: number) => void;
  setBrushedRowIndices: (indices: number[]) => void;
  clearBrushedRows: () => void;

  setPcaResult: (res: PCAResult | null) => void;
  setPcaContribution: (c: PCAContribution | null) => void;
  setPlsResult: (res: import('../types').PLSResult | null) => void;
  setSupervisedResult: (res: SupervisedFDDResult | null) => void;
  setNoiseResult: (res: NoiseStressTestResult | null) => void;
  setSpcResult: (res: SPCResult | null) => void;
  setCapabilityResult: (res: CapabilityResult | null) => void;
  setRegressionResult: (res: RegressionResult | null) => void;
  setHypothesisResult: (res: import('../types').HypothesisResult | null) => void;
  setGageRRResult: (res: import('../types').GageRRResult | null) => void;
  setReliabilityResult: (res: import('../types').ReliabilityResult | null) => void;
  setLogisticResult: (res: import('../types').LogisticRegressionResult | null) => void;
  setBatchMpcaResult: (res: import('../types').BatchMpcaResult | null) => void;
  setFopdtResult: (res: import('../types').FopdtIdResult | null) => void;
  setPidResult: (res: import('../types').PidSimulateResult | null) => void;
  setClpmResult: (res: import('../types').ClpmResult | null) => void;
  setMonteCarloResult: (res: import('../types').MonteCarloRsmResult | null) => void;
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
  setActiveFilePath: (filePath: string | null) => void;
  isDirty: boolean;
  markClean: () => void;
  recordHistorySnapshot: () => void;
  hydrateUnderlays: () => Promise<void>;
  hydrateFromProjectImport: (payload: {
    projectName: string;
    snapshot: import('../types').ProjectImportResponse['snapshot'];
    datasetInfo: DatasetInfo | null;
    rows: Record<string, unknown>[];
    filePath?: string | null;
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
  offPageConnector: 'OPC',
  checkValve: 'CV',
  gateValve: 'GV',
  mixer: 'M',
  filter: 'F',
  boiler: 'B',
  flare: 'FL',
  streamFlag: 'S',
  autoclave: 'AC',
  fixedBedReactor: 'FBR',
  mfc: 'MFC',
  syringePump: 'SP',
  gcAnalyzer: 'AT',
  tubeFurnace: 'FN',
  condenser: 'CN',
  gasCylinder: 'GC',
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
  offPageConnector: 'Off-Page Link',
  checkValve: 'Check Valve',
  gateValve: 'Isolation Valve',
  mixer: 'Inline Mixer',
  filter: 'Process Filter',
  boiler: 'Steam Boiler',
  flare: 'Flare Stack',
  streamFlag: 'Stream Flag',
  autoclave: 'Batch Autoclave',
  fixedBedReactor: 'Fixed-Bed Reactor',
  mfc: 'Mass Flow Controller',
  syringePump: 'Syringe / HPLC Pump',
  gcAnalyzer: 'Online GC / FTIR',
  tubeFurnace: 'Split Tube Furnace',
  condenser: 'Reflux Condenser',
  gasCylinder: 'Gas Cylinder & Reg',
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

const INITIAL_DEFAULT_SHEET = buildDefaultSingleCstrSheet();

let nextPidCommandId = 1;
let lastStreamEdit = { edgeId: '', ts: 0 };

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
      unitSystem: 'metric',
      syncedCursorEnabled: true,
      companyBranding: { ...DEFAULT_COMPANY_BRANDING },
      savedTitleBlockPresets: [],
      pidLayers: {
        equipment: { ...DEFAULT_PID_LAYERS.equipment },
        piping: { ...DEFAULT_PID_LAYERS.piping },
        instrumentation: { ...DEFAULT_PID_LAYERS.instrumentation },
        underlay: { ...DEFAULT_PID_LAYERS.underlay },
      },
      pidClipboard: null,
      pidCanvasCommand: null,
      isDirty: false,

      sheets: [INITIAL_DEFAULT_SHEET],
      activeSheetId: INITIAL_DEFAULT_SHEET.id,
      nodes: INITIAL_DEFAULT_SHEET.nodes,
      edges: INITIAL_DEFAULT_SHEET.edges,
      tagRegistry: DEFAULT_TAG_REGISTRY,
      faultNodeMap: DEFAULT_FAULT_NODE_MAP,
      historyPast: [],
      historyFuture: [],

      dataset: null,
      replayRows: [],
      replayIndex: 0,
      isPlaying: false,
      playbackSpeed: 2,
      brushedRowIndices: [],

      monitorMode: 'replay',
      liveDrawerOpen: false,
      liveStream: null,
      liveConnected: false,
      liveBuffer: [],
      liveLatestTick: null,
      liveAlarms: [],

      pcaResult: null,
      pcaContribution: null,
      plsResult: null,
      supervisedResult: null,
      noiseResult: null,
      spcResult: null,
      capabilityResult: null,
      regressionResult: null,
      hypothesisResult: null,
      gageRRResult: null,
      reliabilityResult: null,
      logisticResult: null,
      batchMpcaResult: null,
      fopdtResult: null,
      pidResult: null,
      clpmResult: null,
      monteCarloResult: null,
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
      activeFilePath: null,

      setMonitorMode: (monitorMode) =>
        set((state) => ({
          monitorMode,
          isPlaying: monitorMode === 'live' ? false : state.isPlaying,
        })),
      setLiveDrawerOpen: (liveDrawerOpen) => set({ liveDrawerOpen }),
      setLiveStream: (liveStream) => set({ liveStream }),
      setLiveConnected: (liveConnected) => set({ liveConnected }),
      setLiveBuffer: (rows) =>
        set((state) => {
          const cap = Math.max(60, Math.min(2000, state.liveStream?.maxBuffer ?? 2000));
          return { liveBuffer: rows.slice(-cap) };
        }),
      pushLiveTick: (tick) =>
        set((state) => {
          const cap = Math.max(60, Math.min(2000, state.liveStream?.maxBuffer ?? 2000));
          return {
            liveLatestTick: tick,
            liveAlarms: tick.activeAlarms,
            liveBuffer: [...state.liveBuffer.slice(-(cap - 1)), tick.tags],
            liveStream: state.liveStream
              ? {
                  ...state.liveStream,
                  sampleCount: state.liveStream.sampleCount + 1,
                  activeFault: tick.fault,
                  lastTickAt: tick.timestamp,
                  activeAlarmsCount: tick.alarmSummary.active,
                  unackedAlarmsCount: tick.alarmSummary.unacked,
                }
              : null,
          };
        }),
      setLiveAlarms: (liveAlarms) => set({ liveAlarms }),
      clearLiveState: () =>
        set({
          liveStream: null,
          liveConnected: false,
          liveBuffer: [],
          liveLatestTick: null,
          liveAlarms: [],
          monitorMode: 'replay',
        }),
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
        set((state) => {
          const nextNodes = state.nodes.map((n) =>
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
          );
          return {
            ...withHistory(state),
            nodes: nextNodes,
            sheets: syncActiveSheet(state.sheets, state.activeSheetId, nextNodes, state.edges),
          };
        }),
      clearNodeVisualStyle: (nodeId) =>
        set((state) => {
          const nextNodes = state.nodes.map((n) =>
            n.id === nodeId
              ? {
                  ...n,
                  data: {
                    ...n.data,
                    visualStyle: undefined,
                  },
                }
              : n
          );
          return {
            ...withHistory(state),
            nodes: nextNodes,
            sheets: syncActiveSheet(state.sheets, state.activeSheetId, nextNodes, state.edges),
          };
        }),
      applyStyleToAllNodes: (style) =>
        set((state) => {
          const nextNodes = state.nodes.map((n) => ({
            ...n,
            data: {
              ...n.data,
              visualStyle: {
                ...(n.data.visualStyle ?? {}),
                ...style,
              },
            },
          }));
          return {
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
            nodes: nextNodes,
            sheets: syncActiveSheet(state.sheets, state.activeSheetId, nextNodes, state.edges),
          };
        }),
      dispatchPidCommand: (type) => {
        nextPidCommandId += 1;
        set({ pidCanvasCommand: { id: nextPidCommandId, type } });
      },

      // --- Multi-Sheet, Stream H&MB & Off-Page Connector Actions ---
      setActiveSheet: (sheetId) =>
        set((state) => {
          const synced = syncActiveSheet(state.sheets, state.activeSheetId, state.nodes, state.edges);
          const target = synced.find((s) => s.id === sheetId);
          if (!target) return state;
          return {
            sheets: synced,
            activeSheetId: target.id,
            nodes: target.nodes,
            edges: target.edges,
            selectedNodeId: null,
          };
        }),

      addSheet: (discipline = 'pid', name) =>
        set((state) => {
          const synced = syncActiveSheet(state.sheets, state.activeSheetId, state.nodes, state.edges);
          const idx = synced.length + 1;
          const unitNum = idx * 100;
          const id = `sheet-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          const sheetName = name?.trim() || `Unit ${unitNum} — Sheet ${idx} (${discipline.toUpperCase()})`;
          const newSheet: FlowsheetSheet = {
            id,
            name: sheetName,
            discipline,
            nodes: [],
            edges: [],
            titleBlock: createDefaultTitleBlock({
              drawingNumber: `${discipline.toUpperCase()}-${unitNum}-001`,
              sheetTitle: sheetName,
              plantName: synced[0]?.titleBlock.plantName || 'ProcSense Plant Complex',
            }),
          };
          return {
            ...withHistory(state),
            sheets: [...synced, newSheet],
            activeSheetId: id,
            nodes: [],
            edges: [],
            selectedNodeId: null,
          };
        }),

      duplicateSheet: (sheetId) =>
        set((state) => {
          const synced = syncActiveSheet(state.sheets, state.activeSheetId, state.nodes, state.edges);
          const src = synced.find((s) => s.id === sheetId);
          if (!src) return state;
          const id = `sheet-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          const suffix = Math.random().toString(36).slice(2, 5);
          const idMap = new Map<string, string>();
          const nextRegistry = { ...state.tagRegistry };
          const clonedNodes: PIDNode[] = src.nodes.map((n) => {
            const newNodeId = `${n.id}-${suffix}`;
            idMap.set(n.id, newNodeId);
            let copyNum = synced.length + 1;
            let newTagId = `${n.data.tagId}-${copyNum}`;
            while (nextRegistry[newTagId]) {
              copyNum += 1;
              newTagId = `${n.data.tagId}-${copyNum}`;
            }
            const origSpec = state.tagRegistry[n.data.tagId];
            if (origSpec) {
              nextRegistry[newTagId] = {
                ...origSpec,
                tagId: newTagId,
                nodeId: newNodeId,
              };
            }
            return {
              ...n,
              id: newNodeId,
              data: { ...n.data, tagId: newTagId },
            };
          });
          const clonedEdges: PIDEdge[] = src.edges.map((e) => ({
            ...e,
            id: `${e.id}-${suffix}`,
            source: idMap.get(e.source) ?? e.source,
            target: idMap.get(e.target) ?? e.target,
          }));
          const copySheet: FlowsheetSheet = {
            id,
            name: `${src.name} (Copy)`,
            discipline: src.discipline,
            nodes: clonedNodes,
            edges: clonedEdges,
            titleBlock: {
              ...src.titleBlock,
              drawingNumber: `${src.titleBlock.drawingNumber}-C`,
              sheetTitle: `${src.titleBlock.sheetTitle} (Copy)`,
            },
          };
          return {
            ...withHistory(state),
            sheets: [...synced, copySheet],
            activeSheetId: id,
            nodes: clonedNodes,
            edges: clonedEdges,
            tagRegistry: nextRegistry,
            selectedNodeId: null,
          };
        }),

      renameSheet: (sheetId, name) =>
        set((state) => {
          const clean = name.trim();
          if (!clean) return state;
          return {
            sheets: state.sheets.map((s) =>
              s.id === sheetId
                ? { ...s, name: clean, titleBlock: { ...s.titleBlock, sheetTitle: clean } }
                : s
            ),
          };
        }),

      setSheetDiscipline: (sheetId, discipline) =>
        set((state) => ({
          sheets: state.sheets.map((s) => (s.id === sheetId ? { ...s, discipline } : s)),
        })),

      deleteSheet: (sheetId) =>
        set((state) => {
          if (state.sheets.length <= 1) return state;
          const synced = syncActiveSheet(state.sheets, state.activeSheetId, state.nodes, state.edges);
          const target = synced.find((s) => s.id === sheetId);
          if (!target) return state;
          const remaining = synced.filter((s) => s.id !== sheetId);
          const removedIds = new Set(target.nodes.map((n) => n.id));
          const nextRegistry = { ...state.tagRegistry };
          for (const [k, v] of Object.entries(nextRegistry)) {
            if (removedIds.has(v.nodeId)) delete nextRegistry[k];
          }
          const nextActive =
            state.activeSheetId === sheetId ? remaining[0] : remaining.find((s) => s.id === state.activeSheetId) ?? remaining[0];
          return {
            ...withHistory(state),
            sheets: remaining,
            activeSheetId: nextActive.id,
            nodes: nextActive.nodes,
            edges: nextActive.edges,
            tagRegistry: nextRegistry,
            selectedNodeId: null,
          };
        }),

      updateSheetTitleBlock: (sheetId, patch) =>
        set((state) => ({
          sheets: state.sheets.map((s) =>
            s.id === sheetId ? { ...s, titleBlock: { ...s.titleBlock, ...patch } } : s
          ),
        })),

      updateEdgeStream: (edgeId, streamPatch, sheetId) =>
        set((state) => {
          const targetSheetId = sheetId ?? state.activeSheetId;
          const mapEdge = (e: PIDEdge): PIDEdge => {
            if (e.id !== edgeId) return e;
            const mergedStream: StreamData = { ...(e.data?.stream ?? {}), ...streamPatch };
            const label = mergedStream.streamNo
              ? mergedStream.lineNumber
                ? `${mergedStream.streamNo} · ${mergedStream.lineNumber}`
                : mergedStream.streamNo
              : undefined;
            return {
              ...e,
              label,
              data: { ...(e.data ?? {}), stream: mergedStream },
            };
          };
          const nextSheets = state.sheets.map((s) =>
            s.id === targetSheetId ? { ...s, edges: s.edges.map(mapEdge) } : s
          );
          const nextEdges =
            targetSheetId === state.activeSheetId ? state.edges.map(mapEdge) : state.edges;
          const now = Date.now();
          const shouldSnapshot =
            lastStreamEdit.edgeId !== edgeId || now - lastStreamEdit.ts > 1500;
          lastStreamEdit = { edgeId, ts: now };
          return {
            ...(shouldSnapshot ? withHistory(state) : {}),
            sheets: nextSheets,
            edges: nextEdges,
          };
        }),

      setSheetUnderlay: (underlay, sheetId) =>
        set((state) => {
          const targetId = sheetId ?? state.activeSheetId;
          return {
            sheets: state.sheets.map((s) =>
              s.id === targetId ? { ...s, underlay: underlay ?? null } : s
            ),
          };
        }),

      updateSheetUnderlay: (patch, sheetId) =>
        set((state) => {
          const targetId = sheetId ?? state.activeSheetId;
          return {
            sheets: state.sheets.map((s) =>
              s.id === targetId && s.underlay
                ? { ...s, underlay: { ...s.underlay, ...patch } }
                : s
            ),
          };
        }),

      applyStreamTableEntries: (entries, sheetId) => {
        let matched = 0;
        const byNo = new Map<string, Partial<StreamData>>();
        for (const e of entries) {
          const key = e.streamNo.trim().toLowerCase();
          if (key) byNo.set(key, e);
        }
        if (byNo.size === 0) return 0;
        set((state) => {
          const targetId = sheetId ?? state.activeSheetId;
          const mapEdge = (edge: PIDEdge): PIDEdge => {
            const candidates = [
              edge.data?.stream?.streamNo,
              typeof edge.label === 'string' ? edge.label.replace(/\s*\(Recycle\)$/i, '') : '',
              edge.data?.stream?.name,
            ]
              .map((v) => (v ?? '').trim().toLowerCase())
              .filter(Boolean);
            const hitKey = candidates.find((c) => byNo.has(c));
            if (!hitKey) return edge;
            matched++;
            const patch = byNo.get(hitKey)!;
            return {
              ...edge,
              data: {
                streamType: edge.data?.streamType ?? 'process',
                ...edge.data,
                stream: {
                  ...(edge.data?.stream ?? {}),
                  ...patch,
                },
              },
            };
          };
          const nextSheets = state.sheets.map((s) =>
            s.id === targetId ? { ...s, edges: s.edges.map(mapEdge) } : s
          );
          const nextEdges =
            targetId === state.activeSheetId ? state.edges.map(mapEdge) : state.edges;
          return {
            sheets: nextSheets,
            edges: nextEdges,
          };
        });
        return matched;
      },

      updateNodeConnectorLink: (nodeId, patch) =>
        set((state) => {
          const nextNodes = state.nodes.map((n) =>
            n.id === nodeId
              ? {
                  ...n,
                  data: {
                    ...n.data,
                    ...patch,
                  },
                }
              : n
          );
          return {
            ...withHistory(state),
            nodes: nextNodes,
            sheets: syncActiveSheet(state.sheets, state.activeSheetId, nextNodes, state.edges),
          };
        }),

      loadTwoSheetPlantTemplate: () =>
        set((state) => {
          const tpl = buildTwoSheetPlantTemplate();
          const active = tpl.sheets[0];
          return {
            ...withHistory(state),
            sheets: tpl.sheets,
            activeSheetId: tpl.activeSheetId,
            nodes: active.nodes,
            edges: active.edges,
            tagRegistry: tpl.tagRegistry,
            faultNodeMap: tpl.faultNodeMap,
            selectedNodeId: null,
            projectName: 'Unit 100-200 Reaction & Distillation Complex',
          };
        }),

      onNodesChange: (changes) =>
        set((state) => {
          const removedIds = new Set(
            changes
              .filter((c): c is Extract<NodeChange<PIDNode>, { type: 'remove' }> => c.type === 'remove')
              .map((c) => c.id)
          );
          const hasRemoval = removedIds.size > 0;
          const nextNodes = applyNodeChanges(changes, state.nodes);
          let nextRegistry = state.tagRegistry;
          if (hasRemoval) {
            nextRegistry = { ...state.tagRegistry };
            for (const [k, v] of Object.entries(nextRegistry)) {
              if (removedIds.has(v.nodeId)) delete nextRegistry[k];
            }
          }
          const nextSelected =
            state.selectedNodeId && removedIds.has(state.selectedNodeId)
              ? null
              : state.selectedNodeId;
          return {
            ...(hasRemoval ? withHistory(state) : {}),
            nodes: nextNodes,
            tagRegistry: nextRegistry,
            selectedNodeId: nextSelected,
            sheets: syncActiveSheet(state.sheets, state.activeSheetId, nextNodes, state.edges),
          };
        }),

      onEdgesChange: (changes) =>
        set((state) => {
          const hasRemoval = changes.some((c) => c.type === 'remove');
          const nextEdges = applyEdgeChanges(changes, state.edges);
          return {
            ...(hasRemoval ? withHistory(state) : {}),
            edges: nextEdges,
            sheets: syncActiveSheet(state.sheets, state.activeSheetId, state.nodes, nextEdges),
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
          const nextEdges = addEdge(newEdge, state.edges);
          return {
            ...withHistory(state),
            edges: nextEdges,
            sheets: syncActiveSheet(state.sheets, state.activeSheetId, state.nodes, nextEdges),
          };
        }),

      addNode: (kind, position) =>
        set((state) => {
          const prefix = KIND_PREFIX[kind];
          const existingNodeIds = new Set<string>(state.nodes.map((n) => n.id));
          for (const sh of state.sheets) {
            for (const n of sh.nodes) existingNodeIds.add(n.id);
          }
          let num = 101;
          while (
            state.tagRegistry[`${prefix}-${num}`] ||
            existingNodeIds.has(`${prefix}-${num}`.toLowerCase())
          ) {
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
              subtitle:
                kind === 'sensor'
                  ? 'units'
                  : kind === 'controller'
                    ? 'PID'
                    : kind === 'offPageConnector'
                      ? 'Link Sheet'
                      : '',
              ...(kind === 'offPageConnector' ? { connectorDirection: 'to' as const } : {}),
              ...(kind === 'streamFlag' ? { streamNo: tagId } : {}),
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
          const nextNodes = [...state.nodes, newNode];
          return {
            ...withHistory(state),
            nodes: nextNodes,
            sheets: syncActiveSheet(state.sheets, state.activeSheetId, nextNodes, state.edges),
            tagRegistry: { ...state.tagRegistry, [tagId]: newSpec },
            selectedNodeId: nodeId,
          };
        }),

      setUnitSystem: (unitSystem) => set({ unitSystem }),

      setSyncedCursorEnabled: (syncedCursorEnabled) => set({ syncedCursorEnabled }),

      updateCompanyBranding: (patch) => {
        if ('logoDataUrl' in patch && patch.logoDataUrl !== undefined) {
          const check = validateSafeLogoDataUrl(patch.logoDataUrl);
          if (!check.ok) {
            return { ok: false, error: check.error };
          }
          patch = { ...patch, logoDataUrl: check.sanitized };
        }
        set((state) => ({
          companyBranding: {
            ...state.companyBranding,
            ...patch,
          },
        }));
        return { ok: true };
      },

      applyTitleBlockPreset: (presetId, scope) =>
        set((state) => {
          const allPresets = [...BUILTIN_TITLE_BLOCK_PRESETS, ...state.savedTitleBlockPresets];
          const preset = allPresets.find((p) => p.id === presetId);
          if (!preset) return state;
          const nextBranding: CompanyBrandingConfig = {
            ...state.companyBranding,
            accentColor: preset.accentColor,
            activePresetId: preset.id,
          };
          const nextSheets = state.sheets.map((sh, idx) => {
            if (scope === 'active' && sh.id !== state.activeSheetId) return sh;
            const tbPatch = buildTitleBlockFromPreset(preset, nextBranding, idx, sh.titleBlock);
            return {
              ...sh,
              titleBlock: {
                ...sh.titleBlock,
                ...tbPatch,
              },
            };
          });
          return {
            ...withHistory(state),
            companyBranding: nextBranding,
            sheets: nextSheets,
          };
        }),

      saveCustomTitleBlockPreset: (input) => {
        const created: TitleBlockPreset = {
          ...input,
          id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          isBuiltIn: false,
        };
        set((state) => ({
          savedTitleBlockPresets: [...state.savedTitleBlockPresets, created],
          companyBranding: {
            ...state.companyBranding,
            activePresetId: created.id,
            accentColor: created.accentColor,
          },
        }));
        return created;
      },

      deleteCustomTitleBlockPreset: (presetId) =>
        set((state) => ({
          savedTitleBlockPresets: state.savedTitleBlockPresets.filter((p) => p.id !== presetId),
        })),

      copySelectedNodes: () => {
        const state = get();
        const selectedNodes = state.nodes.filter(
          (n) => Boolean(n.selected) || (state.selectedNodeId !== null && n.id === state.selectedNodeId)
        );
        if (selectedNodes.length === 0) return 0;
        const selectedIds = new Set(selectedNodes.map((n) => n.id));
        const internalEdges = state.edges.filter(
          (e) => selectedIds.has(e.source) && selectedIds.has(e.target)
        );
        const tagSpecs: Record<string, TagSpec> = {};
        for (const spec of Object.values(state.tagRegistry)) {
          if (selectedIds.has(spec.nodeId)) {
            tagSpecs[spec.tagId] = { ...spec };
          }
        }
        set({
          pidClipboard: {
            nodes: selectedNodes.map((n) => ({ ...n, position: { ...n.position }, data: { ...n.data } })),
            edges: internalEdges.map((e) => ({ ...e, data: e.data ? { ...e.data } : undefined })),
            tagSpecs,
          },
        });
        return selectedNodes.length;
      },

      pasteClipboardNodes: () => {
        const state = get();
        const clip = state.pidClipboard;
        if (!clip || clip.nodes.length === 0) return 0;
        const existingNodeIds = new Set<string>(state.nodes.map((n) => n.id));
        for (const sh of state.sheets) {
          for (const n of sh.nodes) existingNodeIds.add(n.id);
        }
        const {
          newNodes: clonedNodes,
          newEdges: clonedEdges,
          newTagSpecs,
        } = cloneSelectionForPaste({
          sourceNodes: clip.nodes,
          sourceEdges: clip.edges,
          sourceTagSpecs: clip.tagSpecs,
          existingNodeIds,
          existingTagIds: new Set(Object.keys(state.tagRegistry)),
          offsetX: 48,
          offsetY: 48,
        });
        const nextNodes = [
          ...state.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)),
          ...clonedNodes,
        ];
        const nextEdges = [...state.edges, ...clonedEdges];
        const nextRegistry = { ...state.tagRegistry, ...newTagSpecs };
        const nextSelectedId = clonedNodes[0]?.id ?? null;
        set({
          ...withHistory(state),
          nodes: nextNodes,
          edges: nextEdges,
          sheets: syncActiveSheet(state.sheets, state.activeSheetId, nextNodes, nextEdges),
          tagRegistry: nextRegistry,
          selectedNodeId: nextSelectedId,
          // Shift clipboard reference to newly pasted nodes so repeated Ctrl+V cascades neatly
          pidClipboard: {
            nodes: clonedNodes,
            edges: clonedEdges,
            tagSpecs: { ...newTagSpecs },
          },
        });
        return clonedNodes.length;
      },

      duplicateSelectedNodes: () => {
        const copied = get().copySelectedNodes();
        if (copied === 0) return 0;
        return get().pasteClipboardNodes();
      },

      alignSelectedNodes: (mode) =>
        set((state) => {
          const selectedIds = state.nodes.filter((n) => Boolean(n.selected)).map((n) => n.id);
          if (selectedIds.length < 2) return state;
          const nextNodes = alignNodesByMode(state.nodes, selectedIds, mode);
          return {
            ...withHistory(state),
            nodes: nextNodes,
            sheets: syncActiveSheet(state.sheets, state.activeSheetId, nextNodes, state.edges),
          };
        }),

      distributeSelectedNodes: (axis) =>
        set((state) => {
          const selectedIds = state.nodes.filter((n) => Boolean(n.selected)).map((n) => n.id);
          if (selectedIds.length < 3) return state;
          const nextNodes = distributeNodesByAxis(state.nodes, selectedIds, axis);
          return {
            ...withHistory(state),
            nodes: nextNodes,
            sheets: syncActiveSheet(state.sheets, state.activeSheetId, nextNodes, state.edges),
          };
        }),

      toggleLayerVisibility: (layer) =>
        set((state) => ({
          pidLayers: {
            ...state.pidLayers,
            [layer]: {
              ...state.pidLayers[layer],
              visible: !state.pidLayers[layer].visible,
            },
          },
        })),

      toggleLayerLock: (layer) =>
        set((state) => ({
          pidLayers: {
            ...state.pidLayers,
            [layer]: {
              ...state.pidLayers[layer],
              locked: !state.pidLayers[layer].locked,
            },
          },
        })),

      resetLayers: () =>
        set({
          pidLayers: {
            equipment: { ...DEFAULT_PID_LAYERS.equipment },
            piping: { ...DEFAULT_PID_LAYERS.piping },
            instrumentation: { ...DEFAULT_PID_LAYERS.instrumentation },
            underlay: { ...DEFAULT_PID_LAYERS.underlay },
          },
        }),

      deleteSelectedNode: () =>
        set((state) => {
          if (!state.selectedNodeId) return state;
          const targetId = state.selectedNodeId;
          const nextRegistry = { ...state.tagRegistry };
          for (const [k, v] of Object.entries(nextRegistry)) {
            if (v.nodeId === targetId) delete nextRegistry[k];
          }
          const nextNodes = state.nodes.filter((n) => n.id !== targetId);
          const nextEdges = state.edges.filter((e) => e.source !== targetId && e.target !== targetId);
          return {
            ...withHistory(state),
            nodes: nextNodes,
            edges: nextEdges,
            sheets: syncActiveSheet(state.sheets, state.activeSheetId, nextNodes, nextEdges),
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

          const updateNode = (n: PIDNode): PIDNode =>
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
              : n;

          const nextNodes = state.nodes.map(updateNode);
          const nextSheets = state.sheets.map((sh) => ({
            ...sh,
            nodes: sh.nodes.map(updateNode),
          }));
          return {
            ...withHistory(state),
            tagRegistry: nextRegistry,
            nodes: nextNodes,
            sheets: nextSheets,
          };
        }),

      updateNodeFailSafe: (nodeId, failSafe) =>
        set((state) => {
          const nextNodes = state.nodes.map((n) =>
            n.id === nodeId
              ? {
                  ...n,
                  data: {
                    ...n.data,
                    failSafe,
                  },
                }
              : n
          );
          return {
            ...withHistory(state),
            nodes: nextNodes,
            sheets: syncActiveSheet(state.sheets, state.activeSheetId, nextNodes, state.edges),
          };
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

      createBlankProject: (options) => {
        clearChartSnapshots();
        const discipline: SheetDiscipline = options?.discipline ?? 'pid';
        const initialModule: ActiveModule = options?.initialModule ?? 'pid';
        const projectName = options?.name?.trim() || 'Untitled Project';
        const disciplineMeta: Record<
          SheetDiscipline,
          { sheetName: string; dwgPrefix: string; title: string }
        > = {
          pid: {
            sheetName: 'Sheet 1 — P&ID',
            dwgPrefix: 'PID-100-001',
            title: 'Process & Instrumentation Diagram',
          },
          pfd: {
            sheetName: 'Sheet 1 — PFD',
            dwgPrefix: 'PFD-100-001',
            title: 'Process Flow Diagram',
          },
          experimental: {
            sheetName: 'Sheet 1 — Lab Setup',
            dwgPrefix: 'EXP-100-001',
            title: 'Experimental / Pilot Rig Setup',
          },
        };
        const meta = disciplineMeta[discipline];
        const blankSheet: FlowsheetSheet = {
          id: `sheet-blank-${Date.now()}`,
          name: meta.sheetName,
          discipline,
          nodes: [],
          edges: [],
          titleBlock: createDefaultTitleBlock({
            drawingNumber: meta.dwgPrefix,
            sheetTitle: meta.title,
            plantName: projectName,
          }),
        };
        set({
          projectName,
          activeFilePath: null,
          activeModule: initialModule,
          splitView: false,
          sheets: [blankSheet],
          activeSheetId: blankSheet.id,
          nodes: [],
          edges: [],
          tagRegistry: {},
          faultNodeMap: {},
          selectedNodeId: null,
          historyPast: [],
          historyFuture: [],
          dataset: null,
          replayRows: [],
          replayIndex: 0,
          isPlaying: false,
          brushedRowIndices: [],
          monitorMode: 'replay',
          liveDrawerOpen: false,
          liveStream: null,
          liveConnected: false,
          liveBuffer: [],
          liveLatestTick: null,
          liveAlarms: [],
          pcaResult: null,
          pcaContribution: null,
          plsResult: null,
          supervisedResult: null,
          noiseResult: null,
          spcResult: null,
          capabilityResult: null,
          regressionResult: null,
          hypothesisResult: null,
          gageRRResult: null,
          reliabilityResult: null,
          logisticResult: null,
          batchMpcaResult: null,
          fopdtResult: null,
          pidResult: null,
          clpmResult: null,
          monteCarloResult: null,
          focusedSpcColumn: null,
          doeActiveTab: 'design',
          doeRuns: [],
          doeMultiResponses: [],
          rsmResult: null,
          multiRsmResult: null,
          isDirty: false,
        });
      },

      resetToDefaultCstr: () =>
        set((state) => {
          const sheet = buildDefaultSingleCstrSheet();
          return {
            ...withHistory(state),
            sheets: [sheet],
            activeSheetId: sheet.id,
            nodes: sheet.nodes,
            edges: sheet.edges,
            tagRegistry: DEFAULT_TAG_REGISTRY,
            faultNodeMap: DEFAULT_FAULT_NODE_MAP,
            selectedNodeId: null,
          };
        }),

      importFlowsheetJson: (payload) =>
        set((state) => {
          const sheets: FlowsheetSheet[] =
            payload.sheets && payload.sheets.length > 0
              ? payload.sheets
              : [
                  {
                    id: 'sheet-imported-1',
                    name: 'Sheet 1 — Imported Flowsheet',
                    discipline: 'pid',
                    nodes: payload.nodes,
                    edges: payload.edges,
                    titleBlock: createDefaultTitleBlock({
                      drawingNumber: 'PID-100-001',
                      sheetTitle: 'Imported Process Flowsheet',
                    }),
                  },
                ];
          const active =
            sheets.find((s) => s.id === payload.activeSheetId) ?? sheets[0];
          return {
            ...withHistory(state),
            sheets,
            activeSheetId: active.id,
            nodes: active.nodes,
            edges: active.edges,
            tagRegistry: payload.tagRegistry,
            faultNodeMap: payload.faultNodeMap ?? get().faultNodeMap,
            selectedNodeId: null,
          };
        }),

      undo: () =>
        set((state) => {
          if (state.historyPast.length === 0) return state;
          const previous = state.historyPast[state.historyPast.length - 1];
          const current: PIDHistorySnapshot = {
            nodes: state.nodes,
            edges: state.edges,
            tagRegistry: state.tagRegistry,
            sheets: state.sheets,
            activeSheetId: state.activeSheetId,
          };
          return {
            nodes: previous.nodes,
            edges: previous.edges,
            tagRegistry: previous.tagRegistry,
            sheets: previous.sheets,
            activeSheetId: previous.activeSheetId,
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
            sheets: state.sheets,
            activeSheetId: state.activeSheetId,
          };
          return {
            nodes: next.nodes,
            edges: next.edges,
            tagRegistry: next.tagRegistry,
            sheets: next.sheets,
            activeSheetId: next.activeSheetId,
            historyPast: [...state.historyPast.slice(-(MAX_HISTORY - 1)), current],
            historyFuture: state.historyFuture.slice(0, -1),
            selectedNodeId: null,
          };
        }),

      setDataset: (dataset, rows = []) => {
        clearChartSnapshots();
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
          hypothesisResult: null,
          gageRRResult: null,
          reliabilityResult: null,
          logisticResult: null,
          batchMpcaResult: null,
          fopdtResult: null,
          clpmResult: null,
          focusedSpcColumn: null,
          brushedRowIndices: [],
        });
      },

      setReplayIndex: (replayIndex) => set({ replayIndex }),
      setIsPlaying: (isPlaying) => set({ isPlaying }),
      setPlaybackSpeed: (playbackSpeed) => set({ playbackSpeed }),
      setBrushedRowIndices: (brushedRowIndices) => set({ brushedRowIndices }),
      clearBrushedRows: () => set({ brushedRowIndices: [] }),

      setPcaResult: (pcaResult) => set((s) => ({ pcaResult, isDirty: s.isDirty || pcaResult !== null })),
      setPcaContribution: (pcaContribution) => set({ pcaContribution }),
      setPlsResult: (plsResult) => set((s) => ({ plsResult, isDirty: s.isDirty || plsResult !== null })),
      setSupervisedResult: (supervisedResult) =>
        set((s) => ({ supervisedResult, isDirty: s.isDirty || supervisedResult !== null })),
      setNoiseResult: (noiseResult) =>
        set((s) => ({ noiseResult, isDirty: s.isDirty || noiseResult !== null })),
      setSpcResult: (spcResult) => set((s) => ({ spcResult, isDirty: s.isDirty || spcResult !== null })),
      setCapabilityResult: (capabilityResult) =>
        set((s) => ({ capabilityResult, isDirty: s.isDirty || capabilityResult !== null })),
      setRegressionResult: (regressionResult) =>
        set((s) => ({ regressionResult, isDirty: s.isDirty || regressionResult !== null })),
      setHypothesisResult: (hypothesisResult) =>
        set((s) => ({ hypothesisResult, isDirty: s.isDirty || hypothesisResult !== null })),
      setGageRRResult: (gageRRResult) =>
        set((s) => ({ gageRRResult, isDirty: s.isDirty || gageRRResult !== null })),
      setReliabilityResult: (reliabilityResult) =>
        set((s) => ({ reliabilityResult, isDirty: s.isDirty || reliabilityResult !== null })),
      setLogisticResult: (logisticResult) =>
        set((s) => ({ logisticResult, isDirty: s.isDirty || logisticResult !== null })),
      setBatchMpcaResult: (batchMpcaResult) =>
        set((s) => ({ batchMpcaResult, isDirty: s.isDirty || batchMpcaResult !== null })),
      setFopdtResult: (fopdtResult) =>
        set((s) => ({ fopdtResult, isDirty: s.isDirty || fopdtResult !== null })),
      setPidResult: (pidResult) =>
        set((s) => ({ pidResult, isDirty: s.isDirty || pidResult !== null })),
      setClpmResult: (clpmResult) =>
        set((s) => ({ clpmResult, isDirty: s.isDirty || clpmResult !== null })),
      setMonteCarloResult: (monteCarloResult) =>
        set((s) => ({ monteCarloResult, isDirty: s.isDirty || monteCarloResult !== null })),
      setFocusedSpcColumn: (focusedSpcColumn) => set({ focusedSpcColumn }),

      setDoeActiveTab: (doeActiveTab) => set({ doeActiveTab }),
      setDoeDesignType: (doeDesignType) => set({ doeDesignType }),
      setDoeFactors: (doeFactors) => set({ doeFactors, isDirty: true }),
      setDoeRuns: (doeRuns) => set({ doeRuns, isDirty: true }),
      setDoeAlpha: (doeAlpha) => set({ doeAlpha }),
      setDoeResponseName: (doeResponseName) => set({ doeResponseName }),
      setDoeMultiResponses: (doeMultiResponses) => set({ doeMultiResponses, isDirty: true }),
      setRsmResult: (rsmResult) => set((s) => ({ rsmResult, isDirty: s.isDirty || rsmResult !== null })),
      setMultiRsmResult: (multiRsmResult) =>
        set((s) => ({ multiRsmResult, isDirty: s.isDirty || multiRsmResult !== null })),
      setProjectName: (projectName) => set({ projectName }),
      setActiveFilePath: (activeFilePath) => set({ activeFilePath }),
      markClean: () => set({ isDirty: false }),
      recordHistorySnapshot: () => set((state) => withHistory(state)),
      hydrateUnderlays: async () => {
        const sheets = get().sheets;
        const missing = sheets.filter((s) => s.underlay && !s.underlay.imageDataUrl);
        if (missing.length === 0) return;
        const loaded = await Promise.all(
          missing.map(async (s) => ({ id: s.id, url: await loadUnderlayImage(s.id) }))
        );
        const byId = new Map(loaded.filter((x) => x.url).map((x) => [x.id, x.url as string]));
        if (byId.size === 0) return;
        set((state) => ({
          sheets: state.sheets.map((s) =>
            s.underlay && byId.has(s.id)
              ? { ...s, underlay: { ...s.underlay, imageDataUrl: byId.get(s.id)! } }
              : s
          ),
        }));
      },

      hydrateFromProjectImport: ({ projectName, snapshot, datasetInfo, rows, filePath }) => {
        const importedSheets =
          snapshot.pid.sheets && snapshot.pid.sheets.length > 0
            ? snapshot.pid.sheets
            : [
                {
                  id: 'sheet-imported-1',
                  name: projectName || 'Sheet 1 — P&ID',
                  discipline: 'pid' as const,
                  nodes: snapshot.pid.nodes.length > 0 ? snapshot.pid.nodes : get().nodes,
                  edges: snapshot.pid.edges,
                  titleBlock: createDefaultTitleBlock({
                    drawingNumber: 'PID-100-001',
                    sheetTitle: projectName || 'Process & Instrumentation Diagram',
                  }),
                },
              ];

        // Persist any embedded PDF/image tracing underlays into IndexedDB so reloads preserve them
        for (const sheet of importedSheets) {
          if (sheet.underlay?.imageDataUrl) {
            void saveUnderlayImage(sheet.id, sheet.underlay.imageDataUrl);
          }
        }

        set((state) => {
          const activeSheet =
            importedSheets.find((s) => s.id === snapshot.pid.activeSheetId) ?? importedSheets[0];

          return {
            projectName,
            activeFilePath: filePath !== undefined ? filePath : null,
            sheets: importedSheets,
            activeSheetId: activeSheet.id,
            nodes: activeSheet.nodes,
            edges: activeSheet.edges,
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
            hypothesisResult: snapshot.analytics.hypothesisResult ?? null,
            gageRRResult: snapshot.analytics.gageRRResult ?? null,
            reliabilityResult: snapshot.analytics.reliabilityResult ?? null,
            logisticResult: snapshot.analytics.logisticResult ?? null,
            batchMpcaResult: snapshot.analytics.batchMpcaResult ?? null,
            fopdtResult: snapshot.analytics.fopdtResult ?? null,
            pidResult: snapshot.analytics.pidResult ?? null,
            clpmResult: snapshot.analytics.clpmResult ?? null,
            monteCarloResult: snapshot.analytics.monteCarloResult ?? null,
            doeDesignType: snapshot.doe?.designType ?? state.doeDesignType,
            doeFactors: snapshot.doe?.factors ?? state.doeFactors,
            doeRuns: snapshot.doe?.runs ?? state.doeRuns,
            doeResponseName: snapshot.doe?.responseName ?? state.doeResponseName,
            doeMultiResponses: snapshot.doe?.multiResponses ?? [],
            rsmResult: snapshot.doe?.rsmResult ?? null,
            multiRsmResult: snapshot.doe?.multiRsmResult ?? null,
            historyPast: [],
            historyFuture: [],
            isDirty: false,
            selectedNodeId: null,
          };
        });
      },
    }),
    {
      name: 'piw-workbench-v3',
      partialize: (state) => ({
        // Strip heavy base64 raster imageDataUrl from localStorage (stored in IndexedDB via underlayStorage)
        sheets: state.sheets.map((s) =>
          s.underlay && s.underlay.imageDataUrl
            ? { ...s, underlay: { ...s.underlay, imageDataUrl: '' } }
            : s
        ),
        activeSheetId: state.activeSheetId,
        tagRegistry: state.tagRegistry,
        faultNodeMap: state.faultNodeMap,
        canvasTheme: state.canvasTheme,
        appearance: state.appearance,
        unitSystem: state.unitSystem,
        syncedCursorEnabled: state.syncedCursorEnabled,
        companyBranding: state.companyBranding,
        savedTitleBlockPresets: state.savedTitleBlockPresets,
      }),
      merge: (persistedState, currentState) => {
        const persisted = persistedState as Partial<WorkbenchState> | undefined;
        let sheets = persisted?.sheets;
        let activeSheetId = persisted?.activeSheetId;
        if (!Array.isArray(sheets) || sheets.length === 0) {
          const legacyNodes = persisted?.nodes ?? currentState.nodes;
          const legacyEdges = persisted?.edges ?? currentState.edges;
          const fallbackSheet: FlowsheetSheet = {
            ...INITIAL_DEFAULT_SHEET,
            nodes: legacyNodes,
            edges: legacyEdges,
          };
          sheets = [fallbackSheet];
          activeSheetId = fallbackSheet.id;
        }
        const activeSheet = sheets.find((s) => s.id === activeSheetId) ?? sheets[0];
        return {
          ...currentState,
          ...persisted,
          sheets,
          activeSheetId: activeSheet.id,
          nodes: activeSheet.nodes,
          edges: activeSheet.edges,
          appearance: {
            ...DEFAULT_APPEARANCE,
            ...(persisted?.appearance ?? {}),
          },
          companyBranding: {
            ...DEFAULT_COMPANY_BRANDING,
            ...(persisted?.companyBranding ?? {}),
          },
          savedTitleBlockPresets: Array.isArray(persisted?.savedTitleBlockPresets)
            ? persisted.savedTitleBlockPresets
            : [],
        };
      },
    }
  )
);

/** Compute live per-node overlay (values, alarms, gated PCA heat/root-cause & directed propagation). */
export function computeLiveOverlays(state: Pick<
  WorkbenchState,
  | 'replayRows'
  | 'replayIndex'
  | 'tagRegistry'
  | 'edges'
  | 'faultNodeMap'
  | 'pcaContribution'
  | 'supervisedResult'
> & {
  monitorMode?: 'replay' | 'live';
  liveLatestTick?: import('../types').LiveTickEvent | null;
  unitSystem?: UnitSystem;
}): Record<string, LiveNodeOverlay> {
  const overlays: Record<string, LiveNodeOverlay> = {};
  const isLive = state.monitorMode === 'live' && Boolean(state.liveLatestTick);
  const row = isLive ? state.liveLatestTick!.tags : state.replayRows[state.replayIndex];
  if (!row) return overlays;

  // 1. Determine active fault label
  let activeFault: string | null = null;
  if (isLive) {
    const lf = state.liveLatestTick!.fault;
    if (lf && lf !== 'Normal' && lf !== 'External_Live') activeFault = lf;
  } else if (state.supervisedResult && state.supervisedResult.predictions[state.replayIndex]) {
    const pred = state.supervisedResult.predictions[state.replayIndex];
    if (pred !== 'Normal' && pred !== '0') activeFault = pred;
  } else if (typeof row.fault_label === 'string' && row.fault_label !== 'Normal') {
    activeFault = row.fault_label;
  }

  // 2. PCA contribution heat map gated strictly on active T² or SPE UCL exceedance
  const pcaColHeat: Record<string, number> = {};
  let topPcaRootCol: string | null = null;
  if (isLive) {
    const livePca = state.liveLatestTick?.score?.pca;
    if (livePca && livePca.isAlarmed && livePca.topSensor) {
      topPcaRootCol = livePca.topSensor;
      pcaColHeat[livePca.topSensor] = 1;
    }
  } else if (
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

  const liveAlarmByTag = new Map<string, import('../types').LiveAlarmRecord>();
  if (isLive && state.liveLatestTick?.activeAlarms) {
    for (const a of state.liveLatestTick.activeAlarms) {
      liveAlarmByTag.set(a.tagId, a);
    }
  }

  const alarmOrHotNodes = new Set<string>();

  for (const spec of Object.values(state.tagRegistry)) {
    let val: number | undefined;
    const colKey = spec.mappedColumn ?? (isLive && spec.tagId in row ? spec.tagId : undefined);
    if (colKey) {
      const raw = row[colKey];
      if (raw !== undefined && raw !== null && raw !== '') {
        const parsed = Number(raw);
        if (Number.isFinite(parsed)) val = parsed;
      }
    }
    const serverAlarm = liveAlarmByTag.get(spec.tagId);
    let alarm: AlarmSeverity = colKey ? evaluateAlarm(val, spec) : 'normal';
    if (serverAlarm && serverAlarm.state !== 'NORMAL') {
      alarm = serverAlarm.severity === 'frozen' ? 'bad_quality' : serverAlarm.severity;
    }

    const heat = colKey ? pcaColHeat[colKey] ?? 0 : 0;
    const isTopPca = Boolean(topPcaRootCol && colKey === topPcaRootCol);
    const isRoot = rootCauseNodes.has(spec.nodeId) || isTopPca;

    if (alarm !== 'normal' || isRoot || heat > 0.65) {
      alarmOrHotNodes.add(spec.nodeId);
    }

    const displayMeasurement =
      val !== undefined
        ? convertMeasurementToSystem(val, spec.units, state.unitSystem ?? 'metric')
        : null;

    overlays[spec.nodeId] = {
      value: displayMeasurement?.value ?? val,
      units: displayMeasurement ? displayMeasurement.unit : spec.units,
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
        : serverAlarm?.severity === 'frozen'
          ? 'Frozen Sensor'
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

// Single-entry memoized cache so all P&ID nodes + LiveReplayBar share one overlay computation per tick
let cachedOverlayKey: {
  monitorMode: 'replay' | 'live';
  liveLatestTick: import('../types').LiveTickEvent | null;
  replayRows: Record<string, unknown>[];
  replayIndex: number;
  tagRegistry: Record<string, TagSpec>;
  edges: PIDEdge[];
  faultNodeMap: Record<string, string[]>;
  pcaContribution: PCAContribution | null;
  supervisedResult: SupervisedFDDResult | null;
  unitSystem: UnitSystem;
} | null = null;
let cachedOverlays: Record<string, LiveNodeOverlay> = {};

export function selectLiveOverlays(state: WorkbenchState): Record<string, LiveNodeOverlay> {
  if (
    cachedOverlayKey &&
    cachedOverlayKey.monitorMode === state.monitorMode &&
    cachedOverlayKey.liveLatestTick === state.liveLatestTick &&
    cachedOverlayKey.replayRows === state.replayRows &&
    cachedOverlayKey.replayIndex === state.replayIndex &&
    cachedOverlayKey.tagRegistry === state.tagRegistry &&
    cachedOverlayKey.edges === state.edges &&
    cachedOverlayKey.faultNodeMap === state.faultNodeMap &&
    cachedOverlayKey.pcaContribution === state.pcaContribution &&
    cachedOverlayKey.supervisedResult === state.supervisedResult &&
    cachedOverlayKey.unitSystem === state.unitSystem
  ) {
    return cachedOverlays;
  }

  cachedOverlayKey = {
    monitorMode: state.monitorMode,
    liveLatestTick: state.liveLatestTick,
    replayRows: state.replayRows,
    replayIndex: state.replayIndex,
    tagRegistry: state.tagRegistry,
    edges: state.edges,
    faultNodeMap: state.faultNodeMap,
    pcaContribution: state.pcaContribution,
    supervisedResult: state.supervisedResult,
    unitSystem: state.unitSystem,
  };
  cachedOverlays = computeLiveOverlays(state);
  return cachedOverlays;
}
