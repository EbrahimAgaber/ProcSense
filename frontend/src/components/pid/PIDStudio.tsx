import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  useViewport,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  Maximize2,
  Moon,
  Sun,
  X,
} from 'lucide-react';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { PDFExportOptions, PIDNodeKind } from '../../types';
import { validateFlowsheetPayload } from '../../utils/flowsheetValidation';
import { exportFlowsheetToDxf, exportFlowsheetToVectorSvg } from '../../utils/pidCadExporter';
import { exportPlantFlowsheetPdf } from '../../utils/pidPdfExporter';
import { PID_NODE_TYPES } from './ISAEquipmentNodes';
import { PID_EDGE_TYPES } from './OrthogonalJumpEdge';
import { ExamplesGalleryModal } from './ExamplesGalleryModal';
import { PIDEngineeringDrawer } from './PIDEngineeringDrawer';
import { PIDExportModal } from './PIDExportModal';
import { PIDPalette } from './PIDPalette';
import { SheetTabsBar } from './SheetTabsBar';
import { StreamTableDrawer } from './StreamTableDrawer';
import { TagInspector } from './TagInspector';

const PIDCanvasInner: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const sheets = useWorkbenchStore((s) => s.sheets);
  const activeSheetId = useWorkbenchStore((s) => s.activeSheetId);
  const setActiveSheet = useWorkbenchStore((s) => s.setActiveSheet);
  const nodes = useWorkbenchStore((s) => s.nodes);
  const edges = useWorkbenchStore((s) => s.edges);
  const tagRegistry = useWorkbenchStore((s) => s.tagRegistry);
  const canvasTheme = useWorkbenchStore((s) => s.canvasTheme);
  const setCanvasTheme = useWorkbenchStore((s) => s.setCanvasTheme);
  const onNodesChange = useWorkbenchStore((s) => s.onNodesChange);
  const onEdgesChange = useWorkbenchStore((s) => s.onEdgesChange);
  const onConnect = useWorkbenchStore((s) => s.onConnect);
  const addNode = useWorkbenchStore((s) => s.addNode);
  const setSelectedNodeId = useWorkbenchStore((s) => s.setSelectedNodeId);
  const importFlowsheetJson = useWorkbenchStore((s) => s.importFlowsheetJson);
  const isPlaying = useWorkbenchStore((s) => s.isPlaying);
  const showGrid = useWorkbenchStore((s) => s.appearance.showGrid);
  const snapToGrid = useWorkbenchStore((s) => s.appearance.snapToGrid);
  const showMinimap = useWorkbenchStore((s) => s.appearance.showMinimap);
  const showPalette = useWorkbenchStore((s) => s.appearance.showPalette);
  const showInspector = useWorkbenchStore((s) => s.appearance.showInspector);
  const edgeStrokeWidth = useWorkbenchStore((s) => s.appearance.edgeStrokeWidth);
  const pidCanvasCommand = useWorkbenchStore((s) => s.pidCanvasCommand);

  const [bannerError, setBannerError] = useState<string | null>(null);
  const [streamTableOpen, setStreamTableOpen] = useState(false);
  const [engineeringDrawerOpen, setEngineeringDrawerOpen] = useState(false);
  const [examplesModalOpen, setExamplesModalOpen] = useState(false);
  const [pdfModalOpen, setPdfModalOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastHandledCommandIdRef = useRef<number>(pidCanvasCommand?.id ?? 0);
  const { screenToFlowPosition, fitView, zoomIn, zoomOut } = useReactFlow();

  const activeSheet = useMemo(
    () => sheets.find((s) => s.id === activeSheetId) ?? sheets[0],
    [sheets, activeSheetId]
  );
  const isPfdMode = activeSheet?.discipline === 'pfd';

  // In PFD mode, declutter secondary instrument/controller bubbles while highlighting process & utility streams
  const displayNodes = useMemo(() => {
    if (!isPfdMode) return nodes;
    return nodes.map((n) => {
      const isSecondaryInstrument =
        n.data.kind === 'sensor' || n.data.kind === 'controller';
      return isSecondaryInstrument ? { ...n, hidden: true } : n;
    });
  }, [nodes, isPfdMode]);

  const displayEdges = useMemo(
    () =>
      edges.map((e) => {
        const isSignal =
          e.data?.streamType === 'signal' ||
          e.data?.streamType === 'electrical' ||
          e.data?.streamType === 'pneumatic';
        const streamNo = e.data?.stream?.streamNo;
        const lineNo = e.data?.stream?.lineNumber;
        const computedLabel =
          isPfdMode && streamNo
            ? streamNo
            : !isPfdMode && (streamNo || lineNo)
              ? [streamNo, lineNo].filter(Boolean).join(' · ')
              : e.label;

        return {
          ...e,
          type: 'orthogonalJump',
          hidden: isPfdMode && isSignal,
          label: computedLabel,
          labelStyle: { fontSize: 10, fontWeight: 700, fontFamily: 'monospace', fill: '#0f172a' },
          labelBgStyle: { fill: '#ffffff', fillOpacity: 0.9, rx: 3, ry: 3 },
          animated: isPlaying && !isSignal,
          style: {
            ...e.style,
            strokeWidth: isSignal ? Math.max(1.2, edgeStrokeWidth - 0.5) : edgeStrokeWidth,
          },
        };
      }),
    [edges, isPlaying, edgeStrokeWidth, isPfdMode]
  );

  // Re-fit smoothly whenever switching between plant sheets
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fitView({ padding: 0.16, duration: 180 });
    }, 40);
    return () => window.clearTimeout(timer);
  }, [activeSheetId, fitView]);

  const onDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  }, []);

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      const kind = e.dataTransfer.getData('application/piw-node-kind') as PIDNodeKind;
      if (!kind) return;
      const position = screenToFlowPosition({ x: e.clientX, y: e.clientY });
      addNode(kind, position);
    },
    [addNode, screenToFlowPosition]
  );

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBannerError(null);
    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      const validated = validateFlowsheetPayload(parsed);
      if (!validated.ok) {
        setBannerError(validated.error);
      } else {
        importFlowsheetJson(validated.data);
      }
    } catch (err) {
      setBannerError(
        err instanceof Error ? `Failed to import flowsheet JSON: ${err.message}` : 'Failed to parse flowsheet JSON.'
      );
    }
    e.target.value = '';
  };

  const exportDiagram = useCallback(
    async (format: 'png' | 'svg') => {
      const el = wrapperRef.current?.querySelector('.react-flow') as HTMLElement | null;
      if (!el) return;
      setBannerError(null);
      const prevTheme = useWorkbenchStore.getState().canvasTheme;
      if (prevTheme !== 'blueprint') {
        setCanvasTheme('blueprint');
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        );
      }
      try {
        const filter = (node: HTMLElement) => {
          const cls = node.classList;
          return !(cls?.contains('react-flow__controls') || cls?.contains('react-flow__minimap'));
        };
        const { toPng, toSvg } = await import('html-to-image');
        if (format === 'svg') {
          const dataUrl = await toSvg(el, { backgroundColor: '#ffffff', filter });
          const a = document.createElement('a');
          a.href = dataUrl;
          a.download = `${activeSheet?.titleBlock.drawingNumber || 'pid_flowsheet'}.svg`;
          a.click();
        } else {
          const dataUrl = await toPng(el, { backgroundColor: '#ffffff', pixelRatio: 2, filter });
          const a = document.createElement('a');
          a.href = dataUrl;
          a.download = `${activeSheet?.titleBlock.drawingNumber || 'pid_flowsheet'}.png`;
          a.click();
        }
      } catch (err) {
        setBannerError(
          err instanceof Error
            ? `Failed to export ${format.toUpperCase()}: ${err.message}`
            : `Failed to export ${format.toUpperCase()}.`
        );
      } finally {
        if (prevTheme !== 'blueprint') {
          setCanvasTheme(prevTheme);
        }
      }
    },
    [setCanvasTheme, activeSheet]
  );

  const handleExportConfigurablePdf = useCallback(
    async (options: PDFExportOptions) => {
      const prevTheme = useWorkbenchStore.getState().canvasTheme;
      if (prevTheme !== 'blueprint') {
        setCanvasTheme('blueprint');
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        );
      }
      try {
        await exportPlantFlowsheetPdf({
          sheets: useWorkbenchStore.getState().sheets,
          activeSheetId: useWorkbenchStore.getState().activeSheetId,
          tagRegistry: useWorkbenchStore.getState().tagRegistry,
          options,
          getViewportElement: () =>
            wrapperRef.current?.querySelector('.react-flow__viewport') as HTMLElement | null,
          switchToSheetAndWait: async (targetId) => {
            if (useWorkbenchStore.getState().activeSheetId !== targetId) {
              setActiveSheet(targetId);
              await new Promise<void>((resolve) =>
                window.setTimeout(() => {
                  requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
                }, 90)
              );
            }
          },
        });
      } finally {
        if (prevTheme !== 'blueprint') {
          setCanvasTheme(prevTheme);
        }
      }
    },
    [setCanvasTheme, setActiveSheet]
  );

  // Execute Ribbon-dispatched P&ID canvas commands (zoom, fit, export, import)
  useEffect(() => {
    if (!pidCanvasCommand || pidCanvasCommand.id === lastHandledCommandIdRef.current) return;
    lastHandledCommandIdRef.current = pidCanvasCommand.id;

    switch (pidCanvasCommand.type) {
      case 'fitView':
        void fitView({ padding: 0.2, duration: 220 });
        break;
      case 'zoomIn':
        void zoomIn({ duration: 160 });
        break;
      case 'zoomOut':
        void zoomOut({ duration: 160 });
        break;
      case 'exportPng':
        void exportDiagram('png');
        break;
      case 'exportSvg': {
        const st = useWorkbenchStore.getState();
        const currentSheet = st.sheets.find((s) => s.id === st.activeSheetId) ?? st.sheets[0];
        if (!currentSheet) break;
        const svg = exportFlowsheetToVectorSvg(currentSheet, st.tagRegistry);
        const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${currentSheet.titleBlock.drawingNumber || 'pid_flowsheet'}_vector.svg`;
        a.click();
        URL.revokeObjectURL(url);
        break;
      }
      case 'exportPdf':
      case 'openPdfModal':
        setPdfModalOpen(true);
        break;
      case 'openAspenModal':
        setExamplesModalOpen(true);
        break;
      case 'importJson':
        fileInputRef.current?.click();
        break;
      default:
        break;
    }
  }, [pidCanvasCommand, fitView, zoomIn, zoomOut, exportDiagram]);

  const isBlueprint = canvasTheme === 'blueprint';

  const setSheetUnderlay = useWorkbenchStore((s) => s.setSheetUnderlay);
  const updateSheetUnderlay = useWorkbenchStore((s) => s.updateSheetUnderlay);
  const viewport = useViewport();
  const activeUnderlay = activeSheet?.underlay ?? null;

  // Floating subtle Drawing Stamp + Blueprint Underlay Overlay
  const underlayTransformStyle = useMemo<React.CSSProperties | undefined>(() => {
    if (!activeUnderlay) return undefined;
    return {
      transform: `translate(${viewport.x + activeUnderlay.offsetX * viewport.zoom}px, ${viewport.y + activeUnderlay.offsetY * viewport.zoom}px) scale(${viewport.zoom * activeUnderlay.scale})`,
      transformOrigin: '0 0',
      width: activeUnderlay.width,
      height: activeUnderlay.height,
      opacity: activeUnderlay.opacity,
    };
  }, [activeUnderlay, viewport.x, viewport.y, viewport.zoom]);

  return (
    <div className="flex h-full w-full overflow-hidden bg-piw-canvas">
      {!compact && showPalette && <PIDPalette />}

      <div className="relative flex flex-1 flex-col overflow-hidden" ref={wrapperRef}>
        <input ref={fileInputRef} type="file" accept=".json" className="hidden" onChange={handleImportJson} />

        {/* Slim 28px header only when docked in Split P&ID compact mode */}
        {compact && (
          <div className="flex h-7 shrink-0 items-center justify-between gap-2 border-b border-piw-border bg-piw-surface px-3 text-[11px]">
            <div className="flex items-center gap-2 whitespace-nowrap min-w-0">
              <span className="font-semibold text-piw-ink truncate">
                {activeSheet?.name || 'P&ID Flowsheet'}
              </span>
              <span className="text-piw-borderStrong" aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-[10px] text-piw-inkMuted">
                {nodes.length} nodes · {edges.length} lines
              </span>
            </div>
            <div className="flex items-center gap-1">
              {sheets.length > 1 && (
                <select
                  aria-label="Select plant sheet"
                  value={activeSheetId}
                  onChange={(e) => setActiveSheet(e.target.value)}
                  className="h-5 rounded border border-piw-borderStrong bg-piw-surface px-1 text-[10px] font-medium text-piw-ink"
                >
                  {sheets.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.titleBlock.drawingNumber}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                onClick={() => void fitView({ padding: 0.2, duration: 200 })}
                title="Fit P&ID to pane"
                className="inline-flex h-5 items-center gap-1 rounded border border-piw-borderStrong bg-piw-surface px-1.5 text-[10px] font-medium text-piw-inkSecondary hover:bg-piw-subtle hover:text-piw-ink"
              >
                <Maximize2 className="h-2.5 w-2.5" />
                Fit
              </button>
              <button
                type="button"
                onClick={() => setCanvasTheme(isBlueprint ? 'dark' : 'blueprint')}
                title="Toggle Blueprint vs Dark DCS canvas"
                className="inline-flex h-5 items-center gap-1 rounded border border-piw-borderStrong bg-piw-surface px-1.5 text-[10px] font-medium text-piw-inkSecondary hover:bg-piw-subtle hover:text-piw-ink"
              >
                {isBlueprint ? <Moon className="h-2.5 w-2.5" /> : <Sun className="h-2.5 w-2.5 text-amber-500" />}
                {isBlueprint ? 'Dark' : 'Paper'}
              </button>
            </div>
          </div>
        )}

        {bannerError && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 border-b border-red-200 bg-piw-critSoft px-4 py-2 text-xs font-medium text-piw-crit"
          >
            <span>{bannerError}</span>
            <button
              type="button"
              onClick={() => setBannerError(null)}
              aria-label="Dismiss error"
              className="rounded p-0.5 text-piw-crit hover:bg-red-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* React Flow Drafting Area */}
        <div
          className={`relative flex-1 overflow-hidden ${isBlueprint ? 'bg-[#FAFBFD]' : 'bg-[#0F172A]'}`}
          onDragOver={onDragOver}
          onDrop={onDrop}
        >
          {/* Pan/Zoom-Synchronized Aspen PDF / Image Blueprint Underlay */}
          {activeUnderlay && underlayTransformStyle && (
            <div
              className="pointer-events-none absolute inset-0 z-[1] overflow-hidden"
              aria-hidden="true"
            >
              <img
                src={activeUnderlay.imageDataUrl}
                alt={activeUnderlay.filename}
                style={underlayTransformStyle}
                className="max-w-none select-none"
                draggable={false}
              />
            </div>
          )}

          {/* Floating subtle Drawing Stamp */}
          {!compact && activeSheet && (
            <div
              className={`pointer-events-none absolute left-3 top-2.5 z-10 flex items-center gap-2 rounded-md border px-2.5 py-1 text-[10.5px] shadow-xs backdrop-blur-xs ${
                isBlueprint
                  ? 'border-slate-200/80 bg-white/90 text-slate-800'
                  : 'border-slate-700 bg-slate-900/90 text-slate-100'
              }`}
            >
              <span
                className={`rounded px-1.5 py-0.2 font-mono text-[9.5px] font-bold uppercase ${
                  isPfdMode ? 'bg-emerald-100 text-emerald-800' : 'bg-blue-100 text-blue-800'
                }`}
              >
                {activeSheet.discipline}
              </span>
              <span className="font-mono font-semibold">
                {activeSheet.titleBlock.drawingNumber}
              </span>
              <span className={isBlueprint ? 'text-slate-400' : 'text-slate-600'}>|</span>
              <span className={isBlueprint ? 'text-slate-700' : 'text-slate-200'}>
                {activeSheet.titleBlock.sheetTitle}
              </span>
              <span className={`font-mono ${isBlueprint ? 'text-slate-600' : 'text-slate-300'}`}>
                ({activeSheet.titleBlock.revision})
              </span>
            </div>
          )}

          {/* Floating Blueprint Underlay Controls (Opacity, Scale, Clear) */}
          {!compact && activeUnderlay && (
            <div
              className={`absolute right-3 top-2.5 z-10 flex items-center gap-2 rounded-lg border px-2.5 py-1 text-[10.5px] shadow-sm backdrop-blur-xs ${
                isBlueprint
                  ? 'border-blue-200 bg-white/95 text-slate-700'
                  : 'border-slate-700 bg-slate-900/95 text-slate-200'
              }`}
            >
              <span
                className={`max-w-[140px] truncate font-semibold ${
                  isBlueprint ? 'text-blue-800' : 'text-blue-300'
                }`}
                title={activeUnderlay.filename}
              >
                Underlay: {activeUnderlay.filename}
              </span>
              <label className="inline-flex items-center gap-1">
                <span className="text-slate-500">Opacity</span>
                <input
                  type="range"
                  min={0.1}
                  max={0.95}
                  step={0.05}
                  value={activeUnderlay.opacity}
                  onChange={(e) => updateSheetUnderlay({ opacity: Number(e.target.value) })}
                  className="h-1.5 w-16 accent-piw-accent"
                />
              </label>
              <label className="inline-flex items-center gap-1">
                <span className="text-slate-500">Scale</span>
                <input
                  type="range"
                  min={0.4}
                  max={2.2}
                  step={0.05}
                  value={activeUnderlay.scale}
                  onChange={(e) => updateSheetUnderlay({ scale: Number(e.target.value) })}
                  className="h-1.5 w-16 accent-piw-accent"
                />
              </label>
              <button
                type="button"
                onClick={() => setSheetUnderlay(null)}
                className="rounded px-1.5 py-0.5 text-[10px] font-semibold text-red-600 hover:bg-red-50"
                title="Remove blueprint underlay"
              >
                Clear
              </button>
            </div>
          )}

          {/* Subtle Empty-Canvas Guidance Overlay when starting a blank flowsheet */}
          {!compact && nodes.length === 0 && !activeSheet?.underlay && (
            <div className="pointer-events-none absolute inset-0 z-[3] flex items-center justify-center p-6">
              <div
                className={`max-w-md rounded-2xl border px-6 py-5 text-center shadow-xs backdrop-blur-[2px] ${
                  isBlueprint
                    ? 'border-slate-200/90 bg-white/85 text-slate-700'
                    : 'border-slate-700/80 bg-slate-900/80 text-slate-200'
                }`}
              >
                <div className="text-[13.5px] font-semibold">
                  Clean Flowsheet Canvas Ready
                </div>
                <p
                  className={`mt-1.5 text-[12px] leading-relaxed ${
                    isBlueprint ? 'text-slate-500' : 'text-slate-400'
                  }`}
                >
                  Drag or click any ISA-5.1 / PFD symbol from the left library to place equipment, or use{' '}
                  <span className="font-semibold">Aspen / PDF</span> in the top toolbar to import an{' '}
                  <span className="font-mono">.inp</span> flowsheet or tracing underlay.
                </p>
              </div>
            </div>
          )}

          <ReactFlow
            nodes={displayNodes}
            edges={displayEdges}
            nodeTypes={PID_NODE_TYPES}
            edgeTypes={PID_EDGE_TYPES}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeDragStart={() => useWorkbenchStore.getState().recordHistorySnapshot()}
            onNodeClick={(_, node) => setSelectedNodeId(node.id)}
            onPaneClick={() => setSelectedNodeId(null)}
            fitView
            fitViewOptions={{ padding: 0.2 }}
            snapToGrid={snapToGrid}
            snapGrid={[10, 10]}
            colorMode={isBlueprint ? 'light' : 'dark'}
            className="relative z-[2]"
          >
            {showGrid && (
              <Background
                variant={BackgroundVariant.Dots}
                gap={20}
                size={1.2}
                color={isBlueprint ? '#CBD5E1' : '#334155'}
              />
            )}
            <Controls />
            {!compact && showMinimap && (
              <MiniMap
                position="bottom-right"
                style={{ width: 118, height: 74 }}
                nodeColor={isBlueprint ? '#94A3B8' : '#3B82F6'}
                maskColor={isBlueprint ? 'rgba(241, 244, 248, 0.72)' : 'rgba(15, 23, 42, 0.75)'}
              />
            )}
          </ReactFlow>
        </div>

        {/* Collapsible H&MB Stream Table Drawer */}
        {!compact && (
          <StreamTableDrawer
            open={streamTableOpen}
            onClose={() => setStreamTableOpen(false)}
          />
        )}

        {/* Collapsible ISA-5.1 Engineering Rules & Schedules Drawer */}
        {!compact && (
          <PIDEngineeringDrawer
            open={engineeringDrawerOpen}
            onClose={() => setEngineeringDrawerOpen(false)}
          />
        )}

        {/* Multi-Sheet CAD Tabs Bar */}
        {!compact && (
          <SheetTabsBar
            streamTableOpen={streamTableOpen}
            onToggleStreamTable={() => {
              setStreamTableOpen((v) => !v);
              setEngineeringDrawerOpen(false);
            }}
            engineeringDrawerOpen={engineeringDrawerOpen}
            onToggleEngineeringDrawer={() => {
              setEngineeringDrawerOpen((v) => !v);
              setStreamTableOpen(false);
            }}
            onExportDxf={() => {
              if (!activeSheet) return;
              const dxf = exportFlowsheetToDxf(activeSheet, tagRegistry);
              const blob = new Blob([dxf], { type: 'application/dxf;charset=utf-8;' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `${activeSheet.titleBlock.drawingNumber || 'flowsheet'}.dxf`;
              a.click();
              URL.revokeObjectURL(url);
            }}
            onExportVectorSvg={() => {
              if (!activeSheet) return;
              const svg = exportFlowsheetToVectorSvg(activeSheet, tagRegistry);
              const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8;' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `${activeSheet.titleBlock.drawingNumber || 'flowsheet'}_vector.svg`;
              a.click();
              URL.revokeObjectURL(url);
            }}
            onOpenExamplesModal={() => setExamplesModalOpen(true)}
            onOpenPrintModal={() => setPdfModalOpen(true)}
          />
        )}
      </div>

      {!compact && showInspector && <TagInspector />}

      {/* Examples Gallery & Aspen Plus .inp/.bkp Importer Modal */}
      <ExamplesGalleryModal
        open={examplesModalOpen}
        onClose={() => setExamplesModalOpen(false)}
      />

      {/* Printable Engineering PDF Export Modal (A4/A3/A2/A1/ANSI/Custom) */}
      <PIDExportModal
        open={pdfModalOpen}
        sheetCount={sheets.length}
        activeSheetName={activeSheet?.name || 'Active Sheet'}
        onClose={() => setPdfModalOpen(false)}
        onExport={handleExportConfigurablePdf}
      />
    </div>
  );
};

export const PIDStudio: React.FC<{ compact?: boolean }> = ({ compact = false }) => (
  <ReactFlowProvider>
    <PIDCanvasInner compact={compact} />
  </ReactFlowProvider>
);
