import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  BarChart3,
  Check,
  ChevronDown,
  ChevronUp,
  Columns2,
  Compass,
  Database,
  Download,
  Eye,
  FileJson,
  FileText,
  FlaskConical,
  FolderOpen,
  Home,
  Image,
  Keyboard,
  Loader2,
  Maximize2,
  Moon,
  Redo2,
  RotateCcw,
  Sun,
  Table2,
  Undo2,
  Upload,
  Wand2,
  Workflow,
} from 'lucide-react';
import { api } from '../../api/client';
import { selectLiveOverlays, useWorkbenchStore } from '../../store/useWorkbenchStore';
import type {
  ActiveModule,
  EdgeStreamType,
  FddSubTab,
  StatsSubTab,
} from '../../types';
import { validateFlowsheetPayload } from '../../utils/flowsheetValidation';
import { UNIT_SYSTEM_LIST } from '../../utils/unitConversion';
import { BrandMark } from '../common/BrandLogo';
import { InlineFontControls, InlineStyleControls } from './FontAppearanceGroup';

export interface WorkbenchRibbonProps {
  onGoHome: () => void;
  onOpenProjects: () => void;
  onOpenAuditReport: () => void;
  onOpenQuickStart: () => void;
  onOpenShortcuts: () => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

const WORKSPACES: Array<{
  id: ActiveModule;
  label: string;
  tip: string;
  icon: React.ReactNode;
}> = [
  { id: 'pid', label: 'Flowsheet', tip: 'Interactive P&ID diagram (Ctrl+1)', icon: <Workflow className="h-3.5 w-3.5" /> },
  { id: 'worksheet', label: 'Data', tip: 'Historian data table & tag mapping (Ctrl+2)', icon: <Table2 className="h-3.5 w-3.5" /> },
  { id: 'fdd', label: 'Fault Diagnosis', tip: 'PCA, Soft-Sensor PLS & AI fault detection (Ctrl+3)', icon: <Activity className="h-3.5 w-3.5" /> },
  { id: 'stats', label: 'Quality & SPC', tip: 'Control charts, Cp/Cpk & regression (Ctrl+4)', icon: <BarChart3 className="h-3.5 w-3.5" /> },
  { id: 'doe', label: 'Optimize', tip: 'Experiment design & response surface optimization (Ctrl+5)', icon: <FlaskConical className="h-3.5 w-3.5" /> },
];

const STREAM_MODES: Array<{
  mode: EdgeStreamType;
  label: string;
  tip: string;
  dotColor: string;
}> = [
  { mode: 'process', label: 'Process', tip: 'Main process pipe (solid)', dotColor: 'bg-sky-600' },
  { mode: 'utility', label: 'Utility', tip: 'Cooling / steam utility line', dotColor: 'bg-teal-600' },
  { mode: 'signal', label: 'Signal', tip: 'Instrument control signal (dashed)', dotColor: 'bg-amber-600' },
  { mode: 'electrical', label: 'Elec', tip: 'Electrical signal (dotted)', dotColor: 'bg-violet-600' },
  { mode: 'pneumatic', label: 'Pneum', tip: 'Pneumatic air signal', dotColor: 'bg-slate-600' },
];

const FDD_METHODS: Array<{ id: FddSubTab; label: string }> = [
  { id: 'pca', label: 'PCA Monitor' },
  { id: 'pls', label: 'Soft Sensor (PLS)' },
  { id: 'batch', label: 'Batch MPCA' },
  { id: 'control', label: 'Control Lab' },
  { id: 'alarms', label: 'Alarms (ISA-18.2)' },
  { id: 'supervised', label: 'Fault Classifier' },
  { id: 'noise', label: 'Noise Test' },
];

const SPC_TOOLS: Array<{ id: StatsSubTab; label: string }> = [
  { id: 'spc', label: 'Control Charts' },
  { id: 'capability', label: 'Capability (Cp/Cpk)' },
  { id: 'hypothesis', label: 'Hypothesis & ANOVA' },
  { id: 'msa', label: 'Gage R&R (MSA)' },
  { id: 'regression', label: 'Regression' },
  { id: 'graph', label: 'Graph Builder' },
];

const DOE_STEPS: Array<{ id: 'design' | 'anova' | 'surface'; label: string }> = [
  { id: 'design', label: '1. Design' },
  { id: 'anova', label: '2. ANOVA' },
  { id: 'surface', label: '3. Surface & Optimize' },
];

/** Reusable portal dropdown anchored cleanly below a ribbon trigger button */
const RibbonPopover: React.FC<{
  open: boolean;
  anchorRef: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  width?: number;
  label: string;
  children: React.ReactNode;
}> = ({ open, anchorRef, onClose, width = 220, label, children }) => {
  const popRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ top: 0, left: 0 });

  const recalc = useCallback(() => {
    const el = anchorRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    let left = rect.left;
    if (left + width > vw - 10) left = Math.max(10, vw - width - 10);
    setPos({ top: rect.bottom + 6, left });
  }, [anchorRef, width]);

  useEffect(() => {
    if (!open) return;
    recalc();
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node | null;
      if (t && (anchorRef.current?.contains(t) || popRef.current?.contains(t))) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onClose);
    };
  }, [open, anchorRef, onClose, recalc]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      ref={popRef}
      role="dialog"
      aria-label={label}
      style={{ top: pos.top, left: pos.left, width }}
      className="fixed z-[60] rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl"
    >
      {children}
    </div>,
    document.body
  );
};

export const WorkbenchRibbon: React.FC<WorkbenchRibbonProps> = ({
  onGoHome,
  onOpenProjects,
  onOpenAuditReport,
  onOpenQuickStart,
  onOpenShortcuts,
  onNotify,
}) => {
  const activeModule = useWorkbenchStore((s) => s.activeModule);
  const projectName = useWorkbenchStore((s) => s.projectName);
  const isDirty = useWorkbenchStore((s) => s.isDirty);
  const setActiveModule = useWorkbenchStore((s) => s.setActiveModule);
  const splitView = useWorkbenchStore((s) => s.splitView);
  const setSplitView = useWorkbenchStore((s) => s.setSplitView);
  const canvasTheme = useWorkbenchStore((s) => s.canvasTheme);
  const setCanvasTheme = useWorkbenchStore((s) => s.setCanvasTheme);
  const edgeDrawMode = useWorkbenchStore((s) => s.edgeDrawMode);
  const setEdgeDrawMode = useWorkbenchStore((s) => s.setEdgeDrawMode);

  const nodes = useWorkbenchStore((s) => s.nodes);
  const edges = useWorkbenchStore((s) => s.edges);
  const tagRegistry = useWorkbenchStore((s) => s.tagRegistry);
  const faultNodeMap = useWorkbenchStore((s) => s.faultNodeMap);
  const historyPastCount = useWorkbenchStore((s) => s.historyPast.length);
  const historyFutureCount = useWorkbenchStore((s) => s.historyFuture.length);
  const undo = useWorkbenchStore((s) => s.undo);
  const redo = useWorkbenchStore((s) => s.redo);
  const autoMapColumns = useWorkbenchStore((s) => s.autoMapColumns);
  const resetToDefaultCstr = useWorkbenchStore((s) => s.resetToDefaultCstr);
  const importFlowsheetJson = useWorkbenchStore((s) => s.importFlowsheetJson);

  const dataset = useWorkbenchStore((s) => s.dataset);
  const setDataset = useWorkbenchStore((s) => s.setDataset);
  const replayRowsCount = useWorkbenchStore((s) => s.replayRows.length);
  const overlays = useWorkbenchStore(selectLiveOverlays);

  const fddActiveTab = useWorkbenchStore((s) => s.fddActiveTab);
  const setFddActiveTab = useWorkbenchStore((s) => s.setFddActiveTab);
  const statsActiveTab = useWorkbenchStore((s) => s.statsActiveTab);
  const setStatsActiveTab = useWorkbenchStore((s) => s.setStatsActiveTab);
  const doeActiveTab = useWorkbenchStore((s) => s.doeActiveTab);
  const setDoeActiveTab = useWorkbenchStore((s) => s.setDoeActiveTab);

  const appearance = useWorkbenchStore((s) => s.appearance);
  const setAppearance = useWorkbenchStore((s) => s.setAppearance);
  const unitSystem = useWorkbenchStore((s) => s.unitSystem);
  const setUnitSystem = useWorkbenchStore((s) => s.setUnitSystem);
  const dispatchPidCommand = useWorkbenchStore((s) => s.dispatchPidCommand);

  const [sampleBusy, setSampleBusy] = useState(false);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const viewBtnRef = useRef<HTMLButtonElement | null>(null);
  const exportBtnRef = useRef<HTMLButtonElement | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);

  const activeAlarmCount = useMemo(() => {
    if (replayRowsCount === 0) return 0;
    return Object.values(overlays).filter((o) => o.alarm !== 'normal' || o.isRootCause).length;
  }, [replayRowsCount, overlays]);

  const splitDisabled = activeModule === 'pid';
  const isBlueprint = canvasTheme === 'blueprint';

  const handleLoadSampleCstr = async () => {
    setSampleBusy(true);
    try {
      const info = await api.loadSampleCstr();
      const rowsRes = await api.getDatasetRows(info.dataset_id, 0, Math.min(info.rows, 5000));
      setDataset(info, rowsRes.rows);
      autoMapColumns();
      onNotify('ok', `Loaded sample CSTR dataset (${info.rows.toLocaleString()} rows).`);
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Failed to load sample dataset.');
    } finally {
      setSampleBusy(false);
    }
  };

  const handleSaveJson = () => {
    const st = useWorkbenchStore.getState();
    const payload = JSON.stringify(
      {
        sheets: st.sheets,
        activeSheetId: st.activeSheetId,
        nodes: st.nodes,
        edges: st.edges,
        tagRegistry: st.tagRegistry,
        faultNodeMap: st.faultNodeMap,
      },
      null,
      2
    );
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'flowsheet_plant.json';
    a.click();
    URL.revokeObjectURL(url);
    setExportMenuOpen(false);
    onNotify('ok', `Saved flowsheet_plant.json (${st.sheets.length} sheet${st.sheets.length === 1 ? '' : 's'}).`);
  };

  const handleImportJsonChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      const validated = validateFlowsheetPayload(parsed);
      if (!validated.ok) {
        onNotify('err', validated.error);
      } else {
        importFlowsheetJson(validated.data);
        onNotify('ok', `Loaded flowsheet "${file.name}".`);
      }
    } catch (err) {
      onNotify('err', err instanceof Error ? err.message : 'Failed to parse flowsheet JSON.');
    }
    e.target.value = '';
  };

  const renderPrecisionAndDensity = () => (
    <div className="flex items-center gap-2 shrink-0">
      <div className="flex items-center gap-1" title="Decimal places shown on charts & readouts">
        <span className="text-[11px] font-medium text-slate-500">Decimals</span>
        <div className="inline-flex rounded-md bg-slate-200/60 p-0.5" role="group" aria-label="Decimal precision">
          {([1, 2, 3, 4] as const).map((dec) => (
            <button
              key={dec}
              type="button"
              onClick={() => setAppearance({ numberDecimals: dec })}
              aria-pressed={appearance.numberDecimals === dec}
              className={`h-6 w-6 rounded font-mono text-[11px] transition-colors ${
                appearance.numberDecimals === dec
                  ? 'bg-white font-semibold text-piw-accent shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {dec}
            </button>
          ))}
        </div>
      </div>

      <div className="inline-flex rounded-md bg-slate-200/60 p-0.5" role="group" aria-label="Spacing density">
        {(
          [
            ['compact', 'Compact'],
            ['comfortable', 'Comfy'],
          ] as const
        ).map(([val, label]) => (
          <button
            key={val}
            type="button"
            onClick={() => setAppearance({ density: val })}
            aria-pressed={appearance.density === val}
            className={`h-6 rounded px-2 text-[11px] font-medium transition-colors ${
              appearance.density === val
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <header className="shrink-0 select-none bg-white">
      <input
        ref={jsonInputRef}
        type="file"
        accept=".json"
        className="hidden"
        onChange={handleImportJsonChange}
      />

      {/* BAND 1: Unified Clean App Header (46px) — Brand, QAT, Single 5-Workspace Switcher, Status */}
      <div className="flex h-[46px] items-center justify-between gap-2 border-b border-slate-200/80 bg-white px-3">
        {/* Left: Brand (Home button) + Active Project + Quiet Quick Access Toolbar */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onGoHome}
            title="Home / Start Page — New Blank, Templates & Recent Projects"
            aria-label="Go to Home Start Page"
            className="group flex items-center gap-1.5 rounded-lg px-1.5 py-1 transition-colors hover:bg-slate-100"
          >
            <BrandMark size="sm" />
            <span className="font-display text-[13.5px] font-bold tracking-tight text-slate-900">
              ProcSense
            </span>
          </button>

          <span className="h-4 w-px bg-slate-200" aria-hidden="true" />

          <div className="flex items-center gap-0.5" role="toolbar" aria-label="Quick Actions">
            <button
              type="button"
              onClick={onGoHome}
              title="Home / Start Page"
              aria-label="Home"
              className="inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
            >
              <Home className="h-3.5 w-3.5" />
              <span className="hidden 2xl:inline">Home</span>
            </button>
            <button
              type="button"
              onClick={onOpenProjects}
              title={`Project: ${projectName || 'Untitled Project'} — Open or Save (Ctrl+O / Ctrl+S)`}
              aria-label="Projects"
              className="inline-flex h-7 items-center gap-1.5 rounded-md px-1.5 text-[11.5px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
            >
              <FolderOpen className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden xl:inline max-w-[104px] 2xl:max-w-[145px] truncate">
                {projectName || 'Untitled'}
              </span>
              {isDirty && (
                <span
                  title="Unsaved changes"
                  className="h-1.5 w-1.5 rounded-full bg-amber-500 shrink-0"
                />
              )}
            </button>
            <button
              type="button"
              onClick={undo}
              disabled={historyPastCount === 0}
              title="Undo (Ctrl+Z)"
              aria-label="Undo"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={redo}
              disabled={historyFutureCount === 0}
              title="Redo (Ctrl+Y)"
              aria-label="Redo"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onOpenAuditReport}
              title="Generate Client PDF / HTML Audit Report"
              aria-label="Audit Report"
              className="inline-flex h-7 items-center gap-1.5 rounded-md px-1.5 text-[11.5px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
            >
              <FileText className="h-3.5 w-3.5" />
              <span className="hidden 2xl:inline">Report</span>
            </button>
          </div>
        </div>

        {/* Center: The ONE & ONLY Primary Workspace Switcher */}
        <nav
          aria-label="Primary workspaces"
          className="inline-flex items-center gap-0.5 rounded-lg bg-slate-100/90 p-0.5 overflow-x-auto ribbon-scroll"
        >
          {WORKSPACES.map(({ id, label, tip, icon }) => {
            const active = activeModule === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveModule(id)}
                title={tip}
                aria-current={active ? 'page' : undefined}
                className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[11.5px] transition-all whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white font-semibold text-slate-900 shadow-xs'
                    : 'font-medium text-slate-600 hover:text-slate-900'
                }`}
              >
                <span className={active ? 'text-piw-accent' : 'text-slate-400'}>{icon}</span>
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        {/* Right: Quiet Status, Split View, Guide & Toolbar Collapse */}
        <div className="flex items-center gap-1.5 shrink-0">
          {dataset && (
            <div
              title={`Active dataset: ${dataset.filename} (${dataset.rows.toLocaleString()} rows)`}
              className={`hidden lg:inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-medium ${
                activeAlarmCount > 0
                  ? 'bg-red-50 text-red-700'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  activeAlarmCount > 0 ? 'bg-red-600 animate-pulse' : 'bg-emerald-500'
                }`}
              />
              <span className="font-mono tabular-nums">
                {activeAlarmCount > 0
                  ? `${activeAlarmCount} ${activeAlarmCount === 1 ? 'Alert' : 'Alerts'}`
                  : `${dataset.rows.toLocaleString()} rows`}
              </span>
            </div>
          )}

          {/* Global Engineering Unit-Set Switcher (Metric / SI / Field) */}
          <div
            role="group"
            aria-label="Global engineering unit set"
            title="Global engineering unit set across P&ID readouts, H&MB stream table, and PDF deliverables"
            className="inline-flex h-7 items-center rounded-md bg-slate-100/90 p-0.5 border border-slate-200/70"
          >
            {UNIT_SYSTEM_LIST.map((u) => {
              const active = unitSystem === u.id;
              return (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => {
                    setUnitSystem(u.id);
                    onNotify('ok', `Unit set switched to ${u.label} (${u.summary}).`);
                  }}
                  aria-pressed={active}
                  title={`${u.label}: ${u.summary}`}
                  className={`h-6 rounded px-1.5 font-mono text-[10.5px] transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white font-semibold text-piw-accent shadow-xs'
                      : 'font-medium text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {u.shortLabel}
                </button>
              );
            })}
          </div>

          {!splitDisabled && (
            <button
              type="button"
              onClick={() => setSplitView(!splitView)}
              aria-pressed={splitView}
              title="Show P&ID Flowsheet side-by-side"
              className={`inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                splitView
                  ? 'bg-blue-50 text-piw-accent ring-1 ring-blue-200'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Columns2 className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">Split</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenQuickStart}
            title="Interactive 60-second walkthrough & sample scenarios"
            className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-piw-accent transition-colors hover:bg-blue-50 whitespace-nowrap"
          >
            <Compass className="h-3.5 w-3.5" />
            <span>Guide</span>
          </button>

          <button
            type="button"
            onClick={onOpenShortcuts}
            title="Keyboard Shortcuts Reference (F1)"
            aria-label="Keyboard Shortcuts"
            className="inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap"
          >
            <Keyboard className="h-3.5 w-3.5" />
            <span className="hidden 2xl:inline">Shortcuts</span>
          </button>

          <button
            type="button"
            onClick={() => setAppearance({ ribbonCollapsed: !appearance.ribbonCollapsed })}
            aria-expanded={!appearance.ribbonCollapsed}
            aria-label={appearance.ribbonCollapsed ? 'Show formatting toolbar' : 'Hide formatting toolbar'}
            title={appearance.ribbonCollapsed ? 'Show toolbar (Ctrl+F1)' : 'Hide toolbar (Ctrl+F1)'}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            {appearance.ribbonCollapsed ? (
              <ChevronDown className="h-4 w-4" />
            ) : (
              <ChevronUp className="h-4 w-4" />
            )}
          </button>
        </div>
      </div>

      {/* BAND 2: Sleek Single-Row Contextual Ribbon (44px, borderless, adapts to active workspace) */}
      {!appearance.ribbonCollapsed && (
        <div
          role="toolbar"
          aria-label="Contextual formatting and workspace tools"
          className="flex h-[44px] items-center justify-between gap-3 border-b border-slate-200/80 bg-[#F8FAFC] px-4 overflow-x-auto ribbon-scroll"
        >
          {/* FLOWSHEET (P&ID) CONTEXTUAL RIBBON */}
          {activeModule === 'pid' && (
            <>
              <div className="flex items-center gap-3 shrink-0">
                {/* Line Style Segmented Control */}
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-medium text-slate-500">Line</span>
                  <div
                    className="inline-flex items-center rounded-md bg-slate-200/60 p-0.5"
                    role="group"
                    aria-label="Pipe and signal line style"
                  >
                    {STREAM_MODES.map((m) => {
                      const active = edgeDrawMode === m.mode;
                      return (
                        <button
                          key={m.mode}
                          type="button"
                          onClick={() => setEdgeDrawMode(m.mode)}
                          aria-pressed={active}
                          title={m.tip}
                          className={`inline-flex h-6 items-center gap-1.5 rounded px-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
                            active
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${m.dotColor}`} />
                          <span>{m.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <span className="h-5 w-px bg-slate-200/90" aria-hidden="true" />

                {/* EdrawMax Font & Typography */}
                <InlineFontControls />

                <span className="h-5 w-px bg-slate-200/90" aria-hidden="true" />

                {/* Shape Fill, Outline, Weight & Style Presets */}
                <InlineStyleControls onNotify={onNotify} />
              </div>

              {/* Right Canvas Actions: Aspen / PDF, Fit, Theme, View Popover, Export Popover */}
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => dispatchPidCommand('openAspenModal')}
                  title="Import Aspen Plus (.inp/.bkp), upload Aspen PFD PDF tracing underlay, or load templates"
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50/80 px-2 text-[11.5px] font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 whitespace-nowrap"
                >
                  <Upload className="h-3.5 w-3.5 text-emerald-700" />
                  <span>Aspen / PDF</span>
                </button>

                <button
                  type="button"
                  onClick={() => dispatchPidCommand('fitView')}
                  title="Fit entire flowsheet to screen"
                  className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-slate-700 transition-colors hover:bg-slate-200/70 hover:text-slate-900 whitespace-nowrap"
                >
                  <Maximize2 className="h-3.5 w-3.5 text-slate-500" />
                  <span>Fit</span>
                </button>

                <button
                  type="button"
                  onClick={() => setCanvasTheme(isBlueprint ? 'dark' : 'blueprint')}
                  title="Switch between light paper and dark control-room canvas"
                  className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-slate-700 transition-colors hover:bg-slate-200/70 hover:text-slate-900 whitespace-nowrap"
                >
                  {isBlueprint ? (
                    <Moon className="h-3.5 w-3.5 text-slate-500" />
                  ) : (
                    <Sun className="h-3.5 w-3.5 text-amber-500" />
                  )}
                  <span>{isBlueprint ? 'Dark' : 'Paper'}</span>
                </button>

                <button
                  ref={viewBtnRef}
                  type="button"
                  aria-haspopup="dialog"
                  aria-expanded={viewMenuOpen}
                  onClick={() => {
                    setExportMenuOpen(false);
                    setViewMenuOpen((v) => !v);
                  }}
                  title="Show or hide canvas panels, grid, minimap, and live readings"
                  className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                    viewMenuOpen
                      ? 'bg-blue-50 text-piw-accent ring-1 ring-blue-200'
                      : 'text-slate-700 hover:bg-slate-200/70 hover:text-slate-900'
                  }`}
                >
                  <Eye className="h-3.5 w-3.5 text-slate-500" />
                  <span>View</span>
                  <ChevronDown className="h-3 w-3 text-slate-400" />
                </button>

                <button
                  ref={exportBtnRef}
                  type="button"
                  aria-haspopup="dialog"
                  aria-expanded={exportMenuOpen}
                  onClick={() => {
                    setViewMenuOpen(false);
                    setExportMenuOpen((v) => !v);
                  }}
                  title="Export diagram (PNG, SVG, PDF, JSON) or reset demo"
                  className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                    exportMenuOpen
                      ? 'bg-blue-50 text-piw-accent ring-1 ring-blue-200'
                      : 'text-slate-700 hover:bg-slate-200/70 hover:text-slate-900'
                  }`}
                >
                  <Download className="h-3.5 w-3.5 text-slate-500" />
                  <span>Export</span>
                  <ChevronDown className="h-3 w-3 text-slate-400" />
                </button>
              </div>
            </>
          )}

          {/* DATA WORKSHEET CONTEXTUAL RIBBON */}
          {activeModule === 'worksheet' && (
            <>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={sampleBusy}
                  onClick={handleLoadSampleCstr}
                  className="inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[11.5px] font-medium text-slate-700 transition-colors hover:bg-slate-200/70 hover:text-slate-900 disabled:opacity-40 whitespace-nowrap"
                >
                  {sampleBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-piw-accent" />
                  ) : (
                    <Database className="h-3.5 w-3.5 text-piw-accent" />
                  )}
                  <span>Load Sample CSTR</span>
                </button>

                <button
                  type="button"
                  disabled={!dataset}
                  onClick={() => {
                    autoMapColumns();
                    onNotify('ok', 'Matched dataset columns to flowsheet sensors.');
                  }}
                  className="inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[11.5px] font-medium text-slate-700 transition-colors hover:bg-slate-200/70 hover:text-slate-900 disabled:opacity-40 whitespace-nowrap"
                >
                  <Wand2 className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Auto-Map Sensors</span>
                </button>

                <span className="h-5 w-px bg-slate-200/90" aria-hidden="true" />
                <InlineFontControls compact />
              </div>
              {renderPrecisionAndDensity()}
            </>
          )}

          {/* FAULT DIAGNOSIS (FDD) CONTEXTUAL RIBBON */}
          {activeModule === 'fdd' && (
            <>
              <div className="flex items-center gap-3 shrink-0">
                <div className="inline-flex items-center rounded-md bg-slate-200/60 p-0.5" role="tablist" aria-label="Fault diagnosis methods">
                  {FDD_METHODS.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      role="tab"
                      aria-selected={fddActiveTab === m.id}
                      onClick={() => setFddActiveTab(m.id)}
                      className={`h-6 rounded px-2.5 text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                        fddActiveTab === m.id
                          ? 'bg-white font-semibold text-piw-accent shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <span className="h-5 w-px bg-slate-200/90" aria-hidden="true" />
                <InlineFontControls compact />
              </div>
              {renderPrecisionAndDensity()}
            </>
          )}

          {/* QUALITY & SPC CONTEXTUAL RIBBON */}
          {activeModule === 'stats' && (
            <>
              <div className="flex items-center gap-3 shrink-0">
                <div className="inline-flex items-center rounded-md bg-slate-200/60 p-0.5" role="tablist" aria-label="Quality and statistics tools">
                  {SPC_TOOLS.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      aria-selected={statsActiveTab === t.id}
                      onClick={() => setStatsActiveTab(t.id)}
                      className={`h-6 rounded px-2.5 text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                        statsActiveTab === t.id
                          ? 'bg-white font-semibold text-piw-accent shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                <span className="h-5 w-px bg-slate-200/90" aria-hidden="true" />
                <InlineFontControls compact />
              </div>
              {renderPrecisionAndDensity()}
            </>
          )}

          {/* OPTIMIZE (DOE & RSM) CONTEXTUAL RIBBON */}
          {activeModule === 'doe' && (
            <>
              <div className="flex items-center gap-3 shrink-0">
                <div className="inline-flex items-center rounded-md bg-slate-200/60 p-0.5" role="tablist" aria-label="DOE workflow steps">
                  {DOE_STEPS.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      role="tab"
                      aria-selected={doeActiveTab === st.id}
                      onClick={() => setDoeActiveTab(st.id)}
                      className={`h-6 rounded px-2.5 text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                        doeActiveTab === st.id
                          ? 'bg-white font-semibold text-piw-accent shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
                <span className="h-5 w-px bg-slate-200/90" aria-hidden="true" />
                <InlineFontControls compact />
              </div>
              {renderPrecisionAndDensity()}
            </>
          )}
        </div>
      )}

      {/* VIEW OPTIONS PORTAL POPOVER */}
      <RibbonPopover
        open={viewMenuOpen}
        anchorRef={viewBtnRef}
        onClose={() => setViewMenuOpen(false)}
        width={224}
        label="Canvas view options"
      >
        <div className="px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wide text-slate-400">
          Canvas Display
        </div>
        {(
          [
            ['showGrid', 'Background Grid'],
            ['snapToGrid', 'Snap to Grid'],
            ['showMinimap', 'Overview Minimap'],
            ['showTelemetryBadges', 'Live Sensor Readings'],
            ['showPalette', 'Symbol Library (Left)'],
            ['showInspector', 'Inspector Panel (Right)'],
          ] as const
        ).map(([key, label]) => {
          const checked = appearance[key];
          return (
            <button
              key={key}
              type="button"
              onClick={() => setAppearance({ [key]: !checked })}
              className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-[12px] text-slate-700 transition-colors hover:bg-slate-100"
            >
              <span>{label}</span>
              <span
                className={`flex h-4 w-4 items-center justify-center rounded border ${
                  checked
                    ? 'border-piw-accent bg-piw-accent text-white'
                    : 'border-slate-300 bg-white'
                }`}
              >
                {checked && <Check className="h-3 w-3" strokeWidth={2.8} />}
              </span>
            </button>
          );
        })}

        <div className="my-1.5 border-t border-slate-100" />
        <div className="flex items-center justify-between px-2 py-1">
          <span className="text-[11.5px] font-medium text-slate-600">Decimals</span>
          <div className="inline-flex rounded-md bg-slate-100 p-0.5">
            {([1, 2, 3, 4] as const).map((dec) => (
              <button
                key={dec}
                type="button"
                onClick={() => setAppearance({ numberDecimals: dec })}
                className={`h-5 w-5 rounded font-mono text-[10.5px] ${
                  appearance.numberDecimals === dec
                    ? 'bg-white font-semibold text-piw-accent shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {dec}
              </button>
            ))}
          </div>
        </div>
      </RibbonPopover>

      {/* EXPORT & FLOWSHEET I/O PORTAL POPOVER */}
      <RibbonPopover
        open={exportMenuOpen}
        anchorRef={exportBtnRef}
        onClose={() => setExportMenuOpen(false)}
        width={216}
        label="Flowsheet export options"
      >
        <div className="px-2 py-1 text-[10.5px] font-semibold uppercase tracking-wide text-slate-400">
          Export Flowsheet
        </div>
        <button
          type="button"
          onClick={() => {
            dispatchPidCommand('exportPng');
            setExportMenuOpen(false);
          }}
          className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-[12px] text-slate-700 hover:bg-slate-100"
        >
          <Image className="h-3.5 w-3.5 text-slate-500" />
          <span>Export as PNG Image</span>
        </button>
        <button
          type="button"
          onClick={() => {
            dispatchPidCommand('exportSvg');
            setExportMenuOpen(false);
          }}
          className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-[12px] text-slate-700 hover:bg-slate-100"
        >
          <Download className="h-3.5 w-3.5 text-slate-500" />
          <span>Export as Vector SVG</span>
        </button>
        <button
          type="button"
          onClick={() => {
            dispatchPidCommand('openPdfModal');
            setExportMenuOpen(false);
          }}
          className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-[12px] font-medium text-piw-accent hover:bg-blue-50"
        >
          <FileText className="h-3.5 w-3.5 text-piw-accent" />
          <span>Printable PDF (A4/A3/Custom)…</span>
        </button>

        <div className="my-1.5 border-t border-slate-100" />
        <button
          type="button"
          onClick={handleSaveJson}
          className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-[12px] text-slate-700 hover:bg-slate-100"
        >
          <FileJson className="h-3.5 w-3.5 text-slate-500" />
          <span>Save Plant Flowsheet JSON</span>
        </button>
        <button
          type="button"
          onClick={() => {
            setExportMenuOpen(false);
            jsonInputRef.current?.click();
          }}
          className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-[12px] text-slate-700 hover:bg-slate-100"
        >
          <Upload className="h-3.5 w-3.5 text-slate-500" />
          <span>Import Flowsheet JSON</span>
        </button>

        <div className="my-1.5 border-t border-slate-100" />
        <button
          type="button"
          onClick={() => {
            useWorkbenchStore.getState().loadTwoSheetPlantTemplate();
            setExportMenuOpen(false);
            onNotify('ok', 'Loaded 2-Sheet Reaction + Distillation Plant Complex (PID-100 & PID-200).');
          }}
          className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-[12px] text-slate-700 hover:bg-slate-100"
        >
          <Workflow className="h-3.5 w-3.5 text-piw-accent" />
          <span>Load 2-Sheet Plant Complex</span>
        </button>
        <button
          type="button"
          onClick={() => {
            resetToDefaultCstr();
            setExportMenuOpen(false);
            onNotify('ok', 'Reset flowsheet to default CSTR demo.');
          }}
          className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-[12px] text-slate-700 hover:bg-slate-100"
        >
          <RotateCcw className="h-3.5 w-3.5 text-slate-500" />
          <span>Reset to Demo CSTR</span>
        </button>
      </RibbonPopover>
    </header>
  );
};
