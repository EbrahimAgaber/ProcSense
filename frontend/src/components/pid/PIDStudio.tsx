import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  Maximize2,
  Moon,
  Sun,
  X,
} from 'lucide-react';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { PIDNodeKind } from '../../types';
import { validateFlowsheetPayload } from '../../utils/flowsheetValidation';
import { PID_NODE_TYPES } from './ISAEquipmentNodes';
import { PIDPalette } from './PIDPalette';
import { TagInspector } from './TagInspector';

const PIDCanvasInner: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const nodes = useWorkbenchStore((s) => s.nodes);
  const edges = useWorkbenchStore((s) => s.edges);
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
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastHandledCommandIdRef = useRef<number>(pidCanvasCommand?.id ?? 0);
  const { screenToFlowPosition, fitView, zoomIn, zoomOut } = useReactFlow();

  const displayEdges = useMemo(
    () =>
      edges.map((e) => {
        const isSignal = e.data?.streamType === 'signal' || e.data?.streamType === 'electrical';
        return {
          ...e,
          animated: isPlaying && e.data?.streamType !== 'signal',
          style: {
            ...e.style,
            strokeWidth: isSignal ? Math.max(1.2, edgeStrokeWidth - 0.5) : edgeStrokeWidth,
          },
        };
      }),
    [edges, isPlaying, edgeStrokeWidth]
  );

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
    async (format: 'png' | 'svg' | 'pdf') => {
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
          a.download = 'pid_flowsheet.svg';
          a.click();
        } else if (format === 'png') {
          const dataUrl = await toPng(el, { backgroundColor: '#ffffff', pixelRatio: 2, filter });
          const a = document.createElement('a');
          a.href = dataUrl;
          a.download = 'pid_flowsheet.png';
          a.click();
        } else {
          const [{ jsPDF }, dataUrl] = await Promise.all([
            import('jspdf'),
            toPng(el, { backgroundColor: '#ffffff', pixelRatio: 2, filter }),
          ]);
          const pdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
          const w = pdf.internal.pageSize.getWidth();
          const h = pdf.internal.pageSize.getHeight();
          const rect = el.getBoundingClientRect();
          const srcW = Math.max(1, rect.width);
          const srcH = Math.max(1, rect.height);
          const maxW = w - 40;
          const maxH = h - 40;
          const scale = Math.min(maxW / srcW, maxH / srcH);
          const drawW = srcW * scale;
          const drawH = srcH * scale;
          const offsetX = (w - drawW) / 2;
          const offsetY = (h - drawH) / 2;
          pdf.addImage(dataUrl, 'PNG', offsetX, offsetY, drawW, drawH);
          pdf.save('pid_flowsheet.pdf');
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
    [setCanvasTheme]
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
      case 'exportSvg':
        void exportDiagram('svg');
        break;
      case 'exportPdf':
        void exportDiagram('pdf');
        break;
      case 'importJson':
        fileInputRef.current?.click();
        break;
      default:
        break;
    }
  }, [pidCanvasCommand, fitView, zoomIn, zoomOut, exportDiagram]);

  const isBlueprint = canvasTheme === 'blueprint';

  return (
    <div className="flex h-full w-full overflow-hidden bg-piw-canvas">
      {!compact && showPalette && <PIDPalette />}

      <div className="relative flex flex-1 flex-col overflow-hidden" ref={wrapperRef}>
        <input ref={fileInputRef} type="file" accept=".json" className="hidden" onChange={handleImportJson} />

        {/* Slim 28px header only when docked in Split P&ID compact mode */}
        {compact && (
          <div className="flex h-7 shrink-0 items-center justify-between gap-2 border-b border-piw-border bg-piw-surface px-3 text-[11px]">
            <div className="flex items-center gap-2 whitespace-nowrap">
              <span className="font-semibold text-piw-ink">P&amp;ID Flowsheet</span>
              <span className="text-piw-borderStrong" aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-[10px] text-piw-inkMuted">
                {nodes.length} nodes · {edges.length} lines
              </span>
            </div>
            <div className="flex items-center gap-1">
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
          className={`flex-1 ${isBlueprint ? 'bg-[#FAFBFD]' : 'bg-[#0F172A]'}`}
          onDragOver={onDragOver}
          onDrop={onDrop}
        >
          <ReactFlow
            nodes={nodes}
            edges={displayEdges}
            nodeTypes={PID_NODE_TYPES}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={(_, node) => setSelectedNodeId(node.id)}
            onPaneClick={() => setSelectedNodeId(null)}
            fitView
            fitViewOptions={{ padding: 0.2 }}
            snapToGrid={snapToGrid}
            snapGrid={[10, 10]}
            colorMode={isBlueprint ? 'light' : 'dark'}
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
      </div>

      {!compact && showInspector && <TagInspector />}
    </div>
  );
};

export const PIDStudio: React.FC<{ compact?: boolean }> = ({ compact = false }) => (
  <ReactFlowProvider>
    <PIDCanvasInner compact={compact} />
  </ReactFlowProvider>
);
