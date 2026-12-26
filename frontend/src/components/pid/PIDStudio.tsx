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
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  Copy,
  CopyPlus,
  Eye,
  EyeOff,
  Layers,
  Lock,
  Maximize2,
  Moon,
  Sun,
  Unlock,
  X,
} from 'lucide-react';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { PDFExportOptions, PIDNodeKind } from '../../types';
import { validateFlowsheetPayload } from '../../utils/flowsheetValidation';
import { exportFlowsheetToDxf, exportFlowsheetToVectorSvg } from '../../utils/pidCadExporter';
import {
  classifyEdgeLayer,
  classifyNodeLayer,
  PID_LAYER_LIST,
} from '../../utils/pidCadTools';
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
  const pidLayers = useWorkbenchStore((s) => s.pidLayers);
  const toggleLayerVisibility = useWorkbenchStore((s) => s.toggleLayerVisibility);
  const toggleLayerLock = useWorkbenchStore((s) => s.toggleLayerLock);
  const resetLayers = useWorkbenchStore((s) => s.resetLayers);
  const copySelectedNodes = useWorkbenchStore((s) => s.copySelectedNodes);
  const pasteClipboardNodes = useWorkbenchStore((s) => s.pasteClipboardNodes);
  const duplicateSelectedNodes = useWorkbenchStore((s) => s.duplicateSelectedNodes);
  const alignSelectedNodes = useWorkbenchStore((s) => s.alignSelectedNodes);
  const distributeSelectedNodes = useWorkbenchStore((s) => s.distributeSelectedNodes);
  const selectedNodeId = useWorkbenchStore((s) => s.selectedNodeId);

  const [bannerError, setBannerError] = useState<string | null>(null);
  const [streamTableOpen, setStreamTableOpen] = useState(false);
  const [engineeringDrawerOpen, setEngineeringDrawerOpen] = useState(false);
  const [examplesModalOpen, setExamplesModalOpen] = useState(false);
  const [pdfModalOpen, setPdfModalOpen] = useState(false);
  const [layersOpen, setLayersOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastHandledCommandIdRef = useRef<number>(pidCanvasCommand?.id ?? 0);
  const { screenToFlowPosition, fitView, zoomIn, zoomOut } = useReactFlow();

  const activeSheet = useMemo(
    () => sheets.find((s) => s.id === activeSheetId) ?? sheets[0],
    [sheets, activeSheetId]
  );
  const isPfdMode = activeSheet?.discipline === 'pfd';

  const selectedCount = useMemo(() => {
    const multiCount = nodes.filter((n) => Boolean(n.selected)).length;
    if (multiCount > 0) return multiCount;
    return selectedNodeId && nodes.some((n) => n.id === selectedNodeId) ? 1 : 0;
  }, [nodes, selectedNodeId]);

  const hiddenOrLockedLayerCount = useMemo(
    () =>
      PID_LAYER_LIST.filter(
        (l) => !pidLayers[l.id].visible || pidLayers[l.id].locked
      ).length,
    [pidLayers]
  );

  // CAD Keyboard Shortcuts: Ctrl+C, Ctrl+V, Ctrl+D when active in P&ID Studio (ignoring text inputs)
  useEffect(() => {
    if (compact) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || e.altKey || e.shiftKey) return;
      const key = e.key.toLowerCase();
      if (key === 'c') {
        const sel = window.getSelection()?.toString();
        if (sel && sel.length > 0) return; // let native text copy work
        const count = copySelectedNodes();
        if (count > 0) e.preventDefault();
      } else if (key === 'v') {
        const count = pasteClipboardNodes();
        if (count > 0) e.preventDefault();
      } else if (key === 'd') {
        const count = duplicateSelectedNodes();
        if (count > 0) e.preventDefault();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [compact, copySelectedNodes, pasteClipboardNodes, duplicateSelectedNodes]);

  // Apply PFD declutter + CAD Layer visibility & lock state
  const displayNodes = useMemo(() => {
    return nodes.map((n) => {
      const layerId = classifyNodeLayer(n);
      const layerCfg = pidLayers[layerId];
      const isSecondaryInstrument =
        isPfdMode && (n.data.kind === 'sensor' || n.data.kind === 'controller');
      const hidden = isSecondaryInstrument || !layerCfg.visible;
      const locked = layerCfg.locked;
      if (!hidden && !locked) return n;
      return {
        ...n,
        hidden,
        draggable: !locked,
        selectable: !locked,
      };
    });
  }, [nodes, isPfdMode, pidLayers]);

  const displayEdges = useMemo(
    () =>
      edges.map((e) => {
        const layerId = classifyEdgeLayer(e);
        const layerCfg = pidLayers[layerId];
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
          hidden: (isPfdMode && isSignal) || !layerCfg.visible,
          selectable: !layerCfg.locked,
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
    [edges, isPlaying, edgeStrokeWidth, isPfdMode, pidLayers]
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
        const st = useWorkbenchStore.getState();
        const pcaAlarmRate =
          st.pcaResult && st.pcaResult.t2_alarms.length > 0
            ? (st.pcaResult.t2_alarms.filter(Boolean).length / st.pcaResult.t2_alarms.length) * 100
            : undefined;
        await exportPlantFlowsheetPdf({
          sheets: st.sheets,
          activeSheetId: st.activeSheetId,
          tagRegistry: st.tagRegistry,
          options,
          unitSystem: st.unitSystem,
          projectName: st.projectName,
          companyBranding: st.companyBranding,
          analyticsSummary: {
            datasetFilename: st.dataset?.filename,
            datasetRows: st.dataset?.rows,
            datasetCols: st.dataset?.cols,
            badQualityCount: st.dataset?.bad_quality_total,
            frozenColumns: st.dataset?.frozen_columns,
            pcaComponents: st.pcaResult?.n_components,
            pcaVariancePct: st.pcaResult
              ? (st.pcaResult.cumulative_variance[st.pcaResult.cumulative_variance.length - 1] ?? 0) * 100
              : undefined,
            pcaT2AlarmRatePct: pcaAlarmRate,
            plsTarget: st.plsResult?.target_column,
            plsR2: st.plsResult?.q2_val,
            plsRmse: st.plsResult?.rmsep,
            spcColumn: st.spcResult?.column ?? st.capabilityResult?.column,
            spcOocCount: st.spcResult?.ooc_count,
            cpk: st.capabilityResult?.cpk,
            ppk: st.capabilityResult?.ppk,
            pidGainMarginDb: st.pidResult?.bode.gain_margin_db,
            pidPhaseMarginDeg: st.pidResult?.bode.phase_margin_deg,
            clpmHarrisIndex: st.clpmResult?.harris_index,
            clpmVerdict: st.clpmResult?.verdict,
            rsmResponseName: st.rsmResult ? st.doeResponseName : undefined,
            rsmR2: st.rsmResult?.r_squared,
            rsmOptimumPredicted: st.rsmResult?.optimization?.predicted_response,
          },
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
          {activeUnderlay && underlayTransformStyle && pidLayers.underlay.visible && (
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

          {/* Floating CAD Selection Toolbar (Duplicate, Align, Distribute) */}
          {!compact && selectedCount >= 1 && (
            <div
              role="toolbar"
              aria-label="CAD Symbol Alignment and Duplication"
              className={`absolute left-1/2 bottom-4 z-20 flex -translate-x-1/2 items-center gap-1 rounded-lg border px-2 py-1 text-[11px] shadow-md backdrop-blur-xs ${
                isBlueprint
                  ? 'border-slate-200 bg-white/95 text-slate-700'
                  : 'border-slate-700 bg-slate-900/95 text-slate-200'
              }`}
            >
              <span className="px-1 font-mono text-[10px] font-semibold text-piw-accent">
                {selectedCount} sel
              </span>
              <button
                type="button"
                onClick={() => copySelectedNodes()}
                title="Copy selected symbol(s) (Ctrl+C)"
                aria-label="Copy selected symbols"
                className="inline-flex h-6 items-center gap-1 rounded px-1.5 hover:bg-slate-100 hover:text-slate-900"
              >
                <Copy className="h-3.5 w-3.5" />
                <span className="hidden xl:inline text-[10.5px]">Copy</span>
              </button>
              <button
                type="button"
                onClick={() => duplicateSelectedNodes()}
                title="Duplicate selected symbol(s) with incremented tag ID (Ctrl+D)"
                aria-label="Duplicate selected symbols"
                className="inline-flex h-6 items-center gap-1 rounded px-1.5 font-medium text-piw-accent hover:bg-blue-50"
              >
                <CopyPlus className="h-3.5 w-3.5" />
                <span className="text-[10.5px]">Duplicate</span>
              </button>

              {selectedCount >= 2 && (
                <>
                  <span className="mx-0.5 h-4 w-px bg-slate-200" aria-hidden="true" />
                  <button
                    type="button"
                    onClick={() => alignSelectedNodes('left')}
                    title="Align Left edges"
                    aria-label="Align left"
                    className="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-slate-100 hover:text-slate-900"
                  >
                    <AlignStartVertical className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => alignSelectedNodes('centerX')}
                    title="Align Horizontal Centers"
                    aria-label="Align horizontal centers"
                    className="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-slate-100 hover:text-slate-900"
                  >
                    <AlignCenterVertical className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => alignSelectedNodes('right')}
                    title="Align Right edges"
                    aria-label="Align right"
                    className="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-slate-100 hover:text-slate-900"
                  >
                    <AlignEndVertical className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => alignSelectedNodes('top')}
                    title="Align Top edges"
                    aria-label="Align top"
                    className="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-slate-100 hover:text-slate-900"
                  >
                    <AlignStartHorizontal className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => alignSelectedNodes('centerY')}
                    title="Align Vertical Middles"
                    aria-label="Align vertical middles"
                    className="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-slate-100 hover:text-slate-900"
                  >
                    <AlignCenterHorizontal className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => alignSelectedNodes('bottom')}
                    title="Align Bottom edges"
                    aria-label="Align bottom"
                    className="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-slate-100 hover:text-slate-900"
                  >
                    <AlignEndHorizontal className="h-3.5 w-3.5" />
                  </button>
                </>
              )}

              {selectedCount >= 3 && (
                <>
                  <span className="mx-0.5 h-4 w-px bg-slate-200" aria-hidden="true" />
                  <button
                    type="button"
                    onClick={() => distributeSelectedNodes('horizontal')}
                    title="Distribute Horizontally"
                    aria-label="Distribute horizontally"
                    className="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-slate-100 hover:text-slate-900"
                  >
                    <AlignHorizontalSpaceAround className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => distributeSelectedNodes('vertical')}
                    title="Distribute Vertically"
                    aria-label="Distribute vertically"
                    className="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-slate-100 hover:text-slate-900"
                  >
                    <AlignVerticalSpaceAround className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
            </div>
          )}

          {/* Top-Right CAD Layers Toggle + Popover + Blueprint Underlay Controls */}
          {!compact && (
            <div className="absolute right-3 top-2.5 z-20 flex flex-col items-end gap-1.5">
              <div className="flex items-center gap-1.5">
                {activeUnderlay && (
                  <div
                    className={`flex items-center gap-2 rounded-lg border px-2.5 py-1 text-[10.5px] shadow-sm backdrop-blur-xs ${
                      isBlueprint
                        ? 'border-blue-200 bg-white/95 text-slate-700'
                        : 'border-slate-700 bg-slate-900/95 text-slate-200'
                    }`}
                  >
                    <span
                      className={`max-w-[120px] truncate font-semibold ${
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
                        disabled={pidLayers.underlay.locked}
                        value={activeUnderlay.opacity}
                        onChange={(e) => updateSheetUnderlay({ opacity: Number(e.target.value) })}
                        className="h-1.5 w-14 accent-piw-accent disabled:opacity-40"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1">
                      <span className="text-slate-500">Scale</span>
                      <input
                        type="range"
                        min={0.4}
                        max={2.2}
                        step={0.05}
                        disabled={pidLayers.underlay.locked}
                        value={activeUnderlay.scale}
                        onChange={(e) => updateSheetUnderlay({ scale: Number(e.target.value) })}
                        className="h-1.5 w-14 accent-piw-accent disabled:opacity-40"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={pidLayers.underlay.locked}
                      onClick={() => setSheetUnderlay(null)}
                      className="rounded px-1.5 py-0.5 text-[10px] font-semibold text-red-600 hover:bg-red-50 disabled:opacity-40"
                      title="Remove blueprint underlay"
                    >
                      Clear
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setLayersOpen((v) => !v)}
                  aria-expanded={layersOpen}
                  aria-haspopup="dialog"
                  title="Toggle CAD layer visibility and locking (Equipment, Piping, Instrumentation, Underlay)"
                  className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-medium shadow-xs backdrop-blur-xs transition-colors ${
                    layersOpen || hiddenOrLockedLayerCount > 0
                      ? 'border-piw-accent/50 bg-blue-50/95 text-piw-accent'
                      : isBlueprint
                        ? 'border-slate-200 bg-white/95 text-slate-700 hover:bg-slate-50'
                        : 'border-slate-700 bg-slate-900/95 text-slate-200 hover:bg-slate-800'
                  }`}
                >
                  <Layers className="h-3.5 w-3.5" />
                  <span>Layers</span>
                  {hiddenOrLockedLayerCount > 0 && (
                    <span className="rounded bg-piw-accent px-1 font-mono text-[9.5px] font-bold text-white">
                      {hiddenOrLockedLayerCount}
                    </span>
                  )}
                </button>
              </div>

              {layersOpen && (
                <div
                  role="dialog"
                  aria-label="CAD Drawing Layers"
                  className="w-[268px] rounded-xl border border-slate-200 bg-white p-2.5 text-xs shadow-xl"
                >
                  <div className="mb-2 flex items-center justify-between border-b border-slate-100 pb-1.5">
                    <span className="text-[11px] font-semibold text-slate-900">
                      CAD Drawing Layers
                    </span>
                    <div className="flex items-center gap-1">
                      {hiddenOrLockedLayerCount > 0 && (
                        <button
                          type="button"
                          onClick={resetLayers}
                          className="rounded px-1.5 py-0.5 text-[10px] font-medium text-piw-accent hover:bg-blue-50"
                        >
                          Reset All
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setLayersOpen(false)}
                        aria-label="Close layers popover"
                        className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="space-y-1">
                    {PID_LAYER_LIST.map((layer) => {
                      const cfg = pidLayers[layer.id];
                      return (
                        <div
                          key={layer.id}
                          className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-slate-50"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-sm"
                              style={{ backgroundColor: layer.swatch }}
                            />
                            <div className="min-w-0">
                              <div
                                className={`truncate text-[11px] font-medium ${
                                  cfg.visible ? 'text-slate-800' : 'text-slate-400 line-through'
                                }`}
                              >
                                {layer.label}
                              </div>
                              <div className="truncate text-[9.5px] text-slate-400">
                                {layer.description}
                              </div>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => toggleLayerVisibility(layer.id)}
                              aria-label={`${cfg.visible ? 'Hide' : 'Show'} ${layer.label}`}
                              title={cfg.visible ? 'Hide layer' : 'Show layer'}
                              className={`rounded p-1 transition-colors ${
                                cfg.visible
                                  ? 'text-slate-600 hover:bg-slate-200/70'
                                  : 'bg-slate-100 text-slate-400 hover:text-slate-700'
                              }`}
                            >
                              {cfg.visible ? (
                                <Eye className="h-3.5 w-3.5" />
                              ) : (
                                <EyeOff className="h-3.5 w-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleLayerLock(layer.id)}
                              aria-label={`${cfg.locked ? 'Unlock' : 'Lock'} ${layer.label}`}
                              title={cfg.locked ? 'Unlock layer' : 'Lock layer (prevent drag/select)'}
                              className={`rounded p-1 transition-colors ${
                                cfg.locked
                                  ? 'bg-amber-50 text-amber-700 hover:bg-amber-100'
                                  : 'text-slate-400 hover:bg-slate-200/70 hover:text-slate-700'
                              }`}
                            >
                              {cfg.locked ? (
                                <Lock className="h-3.5 w-3.5" />
                              ) : (
                                <Unlock className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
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
