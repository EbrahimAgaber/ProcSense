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
    // Always export clean white-background engineering blueprint for reports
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

  return (
    <div className="flex h-full w-full overflow-hidden">
      {!compact && <PIDPalette />}

      <div className="relative flex flex-1 flex-col overflow-hidden" ref={wrapperRef}>
        {/* Top Canvas Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-dcs-border bg-dcs-surface/90 px-3 py-1.5 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-slate-200">P&amp;ID Flowsheet Canvas</span>
            <span className="rounded bg-dcs-panel px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
              {nodes.length} nodes · {edges.length} lines
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setCanvasTheme(isBlueprint ? 'dark' : 'blueprint')}
              className="flex items-center gap-1 rounded border border-dcs-border bg-dcs-panel px-2 py-1 text-[11px] text-slate-200 hover:border-sky-400"
              title="Toggle Dark Control-Room vs Light Engineering Blueprint"
            >
              {isBlueprint ? <Moon className="h-3.5 w-3.5 text-sky-400" /> : <Sun className="h-3.5 w-3.5 text-amber-400" />}
              {isBlueprint ? 'Dark DCS' : 'Blueprint'}
            </button>

            <button
              onClick={exportJson}
              className="flex items-center gap-1 rounded border border-dcs-border bg-dcs-panel px-2 py-1 text-[11px] text-slate-200 hover:border-sky-400"
              title="Export Flowsheet JSON"
            >
              <FileJson className="h-3.5 w-3.5 text-emerald-400" /> JSON
            </button>

            <button
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1 rounded border border-dcs-border bg-dcs-panel px-2 py-1 text-[11px] text-slate-200 hover:border-sky-400"
              title="Import Flowsheet JSON"
            >
              <Upload className="h-3.5 w-3.5 text-sky-400" /> Load
            </button>
            <input ref={fileInputRef} type="file" accept=".json" className="hidden" onChange={handleImportJson} />

            {!compact && (
              <>
                <button
                  onClick={() => exportDiagram('svg')}
                  className="flex items-center gap-1 rounded border border-dcs-border bg-dcs-panel px-2 py-1 text-[11px] text-slate-200 hover:border-sky-400"
                >
                  <Download className="h-3 w-3" /> SVG
                </button>
                <button
                  onClick={() => exportDiagram('png')}
                  className="flex items-center gap-1 rounded border border-dcs-border bg-dcs-panel px-2 py-1 text-[11px] text-slate-200 hover:border-sky-400"
                >
                  <Download className="h-3 w-3" /> PNG
                </button>
                <button
                  onClick={() => exportDiagram('pdf')}
                  className="flex items-center gap-1 rounded border border-dcs-border bg-dcs-panel px-2 py-1 text-[11px] text-slate-200 hover:border-sky-400"
                >
                  <Download className="h-3 w-3" /> PDF
                </button>
              </>
            )}

            <button
              onClick={resetToDefaultCstr}
              title="Reset to default CSTR P&ID template"
              className="flex items-center gap-1 rounded border border-dcs-border bg-dcs-panel px-2 py-1 text-[11px] text-slate-300 hover:border-amber-400"
            >
              <RotateCcw className="h-3 w-3" /> Reset CSTR
            </button>
          </div>
        </div>

        {/* React Flow Area */}
        <div
          className={`flex-1 ${isBlueprint ? 'bg-slate-50' : 'bg-dcs-bg'}`}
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
            fitViewOptions={{ padding: 0.16 }}
            snapToGrid
            snapGrid={[10, 10]}
            colorMode={isBlueprint ? 'light' : 'dark'}
          >
            <Background
              variant={BackgroundVariant.Dots}
              gap={18}
              size={1}
              color={isBlueprint ? '#cbd5e1' : '#1e293b'}
            />
            <Controls />
            {!compact && (
              <MiniMap
                nodeColor={isBlueprint ? '#38bdf8' : '#1e3a5f'}
                maskColor={isBlueprint ? 'rgba(241,245,249,0.7)' : 'rgba(11,17,27,0.75)'}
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
