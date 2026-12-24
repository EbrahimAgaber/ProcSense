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
  Download,
  FileJson,
  Moon,
  Redo2,
  RotateCcw,
  Sun,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { PIDEdge, PIDNode, PIDNodeKind, TagSpec } from '../../types';
import { PID_NODE_TYPES } from './ISAEquipmentNodes';
import { PIDPalette } from './PIDPalette';
import { TagInspector } from './TagInspector';

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function validateFlowsheetPayload(
  raw: unknown
):
  | {
      ok: true;
      data: {
        nodes: PIDNode[];
        edges: PIDEdge[];
        tagRegistry: Record<string, TagSpec>;
        faultNodeMap?: Record<string, string[]>;
      };
    }
  | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Flowsheet file must be a JSON object.' };
  }
  if (!Array.isArray(raw.nodes)) {
    return { ok: false, error: 'Invalid flowsheet JSON: "nodes" must be an array.' };
  }
  for (let i = 0; i < raw.nodes.length; i += 1) {
    const n = raw.nodes[i];
    if (
      !isPlainObject(n) ||
      typeof n.id !== 'string' ||
      !n.id.trim() ||
      !isPlainObject(n.position) ||
      typeof n.position.x !== 'number' ||
      typeof n.position.y !== 'number' ||
      !isPlainObject(n.data)
    ) {
      return {
        ok: false,
        error: `Invalid flowsheet JSON: node at index ${i} is missing valid id, position, or data.`,
      };
    }
  }
  if (!Array.isArray(raw.edges)) {
    return { ok: false, error: 'Invalid flowsheet JSON: "edges" must be an array.' };
  }
  for (let i = 0; i < raw.edges.length; i += 1) {
    const e = raw.edges[i];
    if (
      !isPlainObject(e) ||
      typeof e.id !== 'string' ||
      typeof e.source !== 'string' ||
      typeof e.target !== 'string'
    ) {
      return {
        ok: false,
        error: `Invalid flowsheet JSON: edge at index ${i} is missing valid id, source, or target.`,
      };
    }
  }
  if (!isPlainObject(raw.tagRegistry)) {
    return { ok: false, error: 'Invalid flowsheet JSON: "tagRegistry" must be an object.' };
  }
  if (raw.faultNodeMap !== undefined) {
    if (!isPlainObject(raw.faultNodeMap)) {
      return { ok: false, error: 'Invalid flowsheet JSON: "faultNodeMap" must be an object.' };
    }
    for (const [k, v] of Object.entries(raw.faultNodeMap)) {
      if (!Array.isArray(v) || !v.every((item) => typeof item === 'string')) {
        return {
          ok: false,
          error: `Invalid flowsheet JSON: faultNodeMap["${k}"] must be an array of node IDs.`,
        };
      }
    }
  }

  return {
    ok: true,
    data: {
      nodes: raw.nodes as PIDNode[],
      edges: raw.edges as PIDEdge[],
      tagRegistry: raw.tagRegistry as Record<string, TagSpec>,
      faultNodeMap: raw.faultNodeMap as Record<string, string[]> | undefined,
    },
  };
}

const PIDCanvasInner: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const nodes = useWorkbenchStore((s) => s.nodes);
  const edges = useWorkbenchStore((s) => s.edges);
  const tagRegistry = useWorkbenchStore((s) => s.tagRegistry);
  const faultNodeMap = useWorkbenchStore((s) => s.faultNodeMap);
  const canvasTheme = useWorkbenchStore((s) => s.canvasTheme);
  const setCanvasTheme = useWorkbenchStore((s) => s.setCanvasTheme);
  const onNodesChange = useWorkbenchStore((s) => s.onNodesChange);
  const onEdgesChange = useWorkbenchStore((s) => s.onEdgesChange);
  const onConnect = useWorkbenchStore((s) => s.onConnect);
  const addNode = useWorkbenchStore((s) => s.addNode);
  const setSelectedNodeId = useWorkbenchStore((s) => s.setSelectedNodeId);
  const resetToDefaultCstr = useWorkbenchStore((s) => s.resetToDefaultCstr);
  const importFlowsheetJson = useWorkbenchStore((s) => s.importFlowsheetJson);
  const historyPast = useWorkbenchStore((s) => s.historyPast);
  const historyFuture = useWorkbenchStore((s) => s.historyFuture);
  const undo = useWorkbenchStore((s) => s.undo);
  const redo = useWorkbenchStore((s) => s.redo);
  const isPlaying = useWorkbenchStore((s) => s.isPlaying);

  const [bannerError, setBannerError] = useState<string | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { screenToFlowPosition } = useReactFlow();

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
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
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;

      const key = e.key.toLowerCase();
      if (key === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          useWorkbenchStore.getState().redo();
        } else {
          useWorkbenchStore.getState().undo();
        }
      } else if (e.ctrlKey && key === 'y') {
        e.preventDefault();
        useWorkbenchStore.getState().redo();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const displayEdges = useMemo(
    () =>
      edges.map((e) => ({
        ...e,
        animated: isPlaying && e.data?.streamType !== 'signal',
      })),
    [edges, isPlaying]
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

  const exportJson = () => {
    const payload = JSON.stringify({ nodes, edges, tagRegistry, faultNodeMap }, null, 2);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'flowsheet_pid.json';
    a.click();
    URL.revokeObjectURL(url);
  };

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

  const exportDiagram = async (format: 'png' | 'svg' | 'pdf') => {
    const el = wrapperRef.current?.querySelector('.react-flow') as HTMLElement | null;
    if (!el) return;
    setBannerError(null);
    const prevTheme = canvasTheme;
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
        err instanceof Error ? `Failed to export ${format.toUpperCase()}: ${err.message}` : `Failed to export ${format.toUpperCase()}.`
      );
    } finally {
      if (prevTheme !== 'blueprint') {
        setCanvasTheme(prevTheme);
      }
    }
  };

  const isBlueprint = canvasTheme === 'blueprint';
  const toolbarBtn =
    'inline-flex items-center gap-1.5 rounded-md border border-piw-borderStrong bg-piw-surface px-2.5 py-1 text-[11px] font-medium text-piw-inkSecondary transition-colors hover:bg-piw-subtle hover:text-piw-ink disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0';

  return (
    <div className="flex h-full w-full overflow-hidden bg-piw-canvas">
      {!compact && <PIDPalette />}

      <div className="relative flex flex-1 flex-col overflow-hidden" ref={wrapperRef}>
        {/* Top Canvas Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-piw-border bg-piw-surface px-4 py-2 text-xs">
          <div className="flex items-center gap-2.5 whitespace-nowrap">
            <h1 className="text-[13px] font-semibold text-piw-ink">P&amp;ID Flowsheet</h1>
            <span className="text-piw-borderStrong" aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-[11px] text-piw-inkMuted">
              {nodes.length} nodes · {edges.length} lines
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              onClick={undo}
              disabled={historyPast.length === 0}
              className={toolbarBtn}
              title="Undo (Ctrl/Cmd+Z)"
              aria-label="Undo"
            >
              <Undo2 className="h-3.5 w-3.5 text-piw-inkMuted" />
              {!compact && 'Undo'}
            </button>
            <button
              onClick={redo}
              disabled={historyFuture.length === 0}
              className={toolbarBtn}
              title="Redo (Ctrl/Cmd+Shift+Z or Ctrl+Y)"
              aria-label="Redo"
            >
              <Redo2 className="h-3.5 w-3.5 text-piw-inkMuted" />
              {!compact && 'Redo'}
            </button>

            <button
              onClick={() => setCanvasTheme(isBlueprint ? 'dark' : 'blueprint')}
              className={toolbarBtn}
              title="Toggle Light Drafting Paper vs Dark Canvas"
            >
              {isBlueprint ? (
                <Moon className="h-3.5 w-3.5 text-piw-inkMuted" />
              ) : (
                <Sun className="h-3.5 w-3.5 text-piw-warn" />
              )}
              {isBlueprint ? 'Dark Canvas' : 'Light Paper'}
            </button>

            <button onClick={exportJson} className={toolbarBtn} title="Export Flowsheet JSON">
              <FileJson className="h-3.5 w-3.5 text-piw-inkMuted" /> JSON
            </button>

            <button
              onClick={() => fileInputRef.current?.click()}
              className={toolbarBtn}
              title="Import Flowsheet JSON"
            >
              <Upload className="h-3.5 w-3.5 text-piw-inkMuted" /> Load
            </button>
            <input ref={fileInputRef} type="file" accept=".json" className="hidden" onChange={handleImportJson} />

            {!compact && (
              <>
                <button onClick={() => exportDiagram('svg')} className={toolbarBtn}>
                  <Download className="h-3 w-3 text-piw-inkMuted" /> SVG
                </button>
                <button onClick={() => exportDiagram('png')} className={toolbarBtn}>
                  <Download className="h-3 w-3 text-piw-inkMuted" /> PNG
                </button>
                <button onClick={() => exportDiagram('pdf')} className={toolbarBtn}>
                  <Download className="h-3 w-3 text-piw-inkMuted" /> PDF
                </button>
              </>
            )}

            <button
              onClick={resetToDefaultCstr}
              title="Reset to default CSTR P&ID template"
              className={toolbarBtn}
            >
              <RotateCcw className="h-3 w-3 text-piw-inkMuted" /> Reset CSTR
            </button>
          </div>
        </div>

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
            snapToGrid
            snapGrid={[10, 10]}
            colorMode={isBlueprint ? 'light' : 'dark'}
          >
            <Background
              variant={BackgroundVariant.Dots}
              gap={20}
              size={1.2}
              color={isBlueprint ? '#CBD5E1' : '#334155'}
            />
            <Controls />
            {!compact && (
              <MiniMap
                position="top-right"
                style={{ width: 132, height: 84 }}
                nodeColor={isBlueprint ? '#94A3B8' : '#3B82F6'}
                maskColor={isBlueprint ? 'rgba(241, 244, 248, 0.72)' : 'rgba(15, 23, 42, 0.75)'}
              />
            )}
          </ReactFlow>
        </div>
      </div>

      {!compact && <TagInspector />}
    </div>
  );
};

export const PIDStudio: React.FC<{ compact?: boolean }> = ({ compact = false }) => (
  <ReactFlowProvider>
    <PIDCanvasInner compact={compact} />
  </ReactFlowProvider>
);
