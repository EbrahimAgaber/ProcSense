import React, { useCallback, useRef } from 'react';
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
import { toPng, toSvg } from 'html-to-image';
import { jsPDF } from 'jspdf';
import {
  Download,
  FileJson,
  Moon,
  RotateCcw,
  Sun,
  Upload,
} from 'lucide-react';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { PIDNodeKind } from '../../types';
import { PID_NODE_TYPES } from './ISAEquipmentNodes';
import { PIDPalette } from './PIDPalette';
import { TagInspector } from './TagInspector';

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

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { screenToFlowPosition } = useReactFlow();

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
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed.nodes) && Array.isArray(parsed.edges) && parsed.tagRegistry) {
        importFlowsheetJson(parsed);
      }
    } catch (err) {
      console.error('Failed to import flowsheet JSON', err);
    }
    e.target.value = '';
  };

  const exportDiagram = async (format: 'png' | 'svg' | 'pdf') => {
    const el = wrapperRef.current?.querySelector('.react-flow') as HTMLElement | null;
    if (!el) return;
    const prevTheme = canvasTheme;
    if (prevTheme !== 'blueprint') {
      setCanvasTheme('blueprint');
      await new Promise((r) => setTimeout(r, 120));
    }
    try {
      const filter = (node: HTMLElement) => {
        const cls = node.classList;
        return !(cls?.contains('react-flow__controls') || cls?.contains('react-flow__minimap'));
      };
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
        const dataUrl = await toPng(el, { backgroundColor: '#ffffff', pixelRatio: 2, filter });
        const pdf = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
        const w = pdf.internal.pageSize.getWidth();
        const h = pdf.internal.pageSize.getHeight();
        pdf.addImage(dataUrl, 'PNG', 20, 20, w - 40, h - 40);
        pdf.save('pid_flowsheet.pdf');
      }
    } finally {
      if (prevTheme !== 'blueprint') {
        setCanvasTheme(prevTheme);
      }
    }
  };

  const isBlueprint = canvasTheme === 'blueprint';
  const toolbarBtn =
    'inline-flex items-center gap-1.5 rounded-md border border-piw-borderStrong bg-piw-surface px-2.5 py-1 text-[11px] font-medium text-piw-inkSecondary transition-colors hover:bg-piw-subtle hover:text-piw-ink whitespace-nowrap shrink-0';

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

        {/* React Flow Drafting Area */}
        <div
          className={`flex-1 ${isBlueprint ? 'bg-[#FAFBFD]' : 'bg-[#0F172A]'}`}
          onDragOver={onDragOver}
          onDrop={onDrop}
        >
          <ReactFlow
            nodes={nodes}
            edges={edges}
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
