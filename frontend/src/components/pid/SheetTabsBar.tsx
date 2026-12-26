import React, { useState } from 'react';
import {
  BookOpen,
  ClipboardCheck,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Layers,
  Plus,
  Printer,
  Trash2,
  X,
} from 'lucide-react';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import { ConfirmDialog } from '../common/ConfirmDialog';

interface SheetTabsBarProps {
  streamTableOpen: boolean;
  onToggleStreamTable: () => void;
  engineeringDrawerOpen: boolean;
  onToggleEngineeringDrawer: () => void;
  onExportDxf: () => void;
  onExportVectorSvg: () => void;
  onOpenExamplesModal: () => void;
  onOpenPrintModal: () => void;
}

export const SheetTabsBar: React.FC<SheetTabsBarProps> = ({
  streamTableOpen,
  onToggleStreamTable,
  engineeringDrawerOpen,
  onToggleEngineeringDrawer,
  onExportDxf,
  onExportVectorSvg,
  onOpenExamplesModal,
  onOpenPrintModal,
}) => {
  const sheets = useWorkbenchStore((s) => s.sheets);
  const activeSheetId = useWorkbenchStore((s) => s.activeSheetId);
  const setActiveSheet = useWorkbenchStore((s) => s.setActiveSheet);
  const addSheet = useWorkbenchStore((s) => s.addSheet);
  const duplicateSheet = useWorkbenchStore((s) => s.duplicateSheet);
  const renameSheet = useWorkbenchStore((s) => s.renameSheet);
  const setSheetDiscipline = useWorkbenchStore((s) => s.setSheetDiscipline);
  const deleteSheet = useWorkbenchStore((s) => s.deleteSheet);
  const updateSheetTitleBlock = useWorkbenchStore((s) => s.updateSheetTitleBlock);

  const [titleBlockOpen, setTitleBlockOpen] = useState(false);
  const [editingSheetId, setEditingSheetId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [pendingDeleteSheet, setPendingDeleteSheet] = useState<{ id: string; name: string } | null>(null);

  const activeSheet = sheets.find((s) => s.id === activeSheetId) ?? sheets[0];

  const startRename = (id: string, current: string) => {
    setEditingSheetId(id);
    setEditName(current);
  };

  const commitRename = () => {
    if (editingSheetId && editName.trim()) {
      renameSheet(editingSheetId, editName.trim());
    }
    setEditingSheetId(null);
  };

  return (
    <div className="relative flex h-8 shrink-0 items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-2.5 text-[11px] select-none">
      {/* Left: Sheet Tabs */}
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-0.5">
        <Layers className="h-3.5 w-3.5 shrink-0 text-slate-400 mr-0.5" />
        {sheets.map((sh) => {
          const isActive = sh.id === activeSheetId;
          return (
            <div
              key={sh.id}
              className={`group flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 transition-colors ${
                isActive
                  ? 'border-piw-accent/40 bg-white font-semibold text-slate-900 shadow-xs'
                  : 'border-transparent bg-transparent text-slate-600 hover:bg-slate-200/60 hover:text-slate-900'
              }`}
            >
              <span
                className={`rounded px-1 py-0.2 font-mono text-[9px] font-bold uppercase ${
                  sh.discipline === 'pfd'
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-blue-100 text-blue-800'
                }`}
              >
                {sh.discipline}
              </span>
              {editingSheetId === sh.id ? (
                <input
                  type="text"
                  autoFocus
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  onBlur={commitRename}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitRename();
                    if (e.key === 'Escape') setEditingSheetId(null);
                  }}
                  className="w-36 rounded border border-piw-accent bg-white px-1 text-[11px] focus:outline-none"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setActiveSheet(sh.id)}
                  onDoubleClick={() => startRename(sh.id, sh.name)}
                  title={`${sh.titleBlock.drawingNumber} — Double-click to rename`}
                  className="max-w-[190px] truncate text-left"
                >
                  {sh.name}
                </button>
              )}
              {isActive && sheets.length > 1 && (
                <button
                  type="button"
                  onClick={() => setPendingDeleteSheet({ id: sh.id, name: sh.name })}
                  title="Delete sheet"
                  aria-label={`Delete ${sh.name}`}
                  className="ml-0.5 rounded p-0.5 text-slate-500 hover:bg-red-50 hover:text-red-600"
                >
                  <Trash2 className="h-2.5 w-2.5" />
                </button>
              )}
            </div>
          );
        })}

        <button
          type="button"
          onClick={() => addSheet('pid')}
          title="Add new P&ID sheet"
          className="inline-flex h-6 items-center gap-1 rounded-md border border-dashed border-slate-300 px-1.5 text-[10.5px] font-medium text-slate-600 hover:border-piw-accent hover:bg-white hover:text-piw-accent whitespace-nowrap"
        >
          <Plus className="h-3 w-3" />
          <span>Sheet</span>
        </button>

        {activeSheet && (
          <button
            type="button"
            onClick={() => duplicateSheet(activeSheet.id)}
            title="Duplicate active sheet"
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
          >
            <Copy className="h-3 w-3" />
          </button>
        )}
      </div>

      {/* Right: Discipline Toggle, Plant Template, Title Block, Stream Table, Print PDF */}
      <div className="flex shrink-0 items-center gap-1.5">
        {activeSheet && (
          <div
            className="inline-flex rounded-md bg-slate-200/70 p-0.5 text-[10px]"
            role="group"
            aria-label="Sheet discipline mode"
          >
            <button
              type="button"
              onClick={() => setSheetDiscipline(activeSheet.id, 'pfd')}
              title="PFD mode: declutters control loops and emphasizes process streams"
              className={`rounded px-1.5 py-0.5 font-semibold ${
                activeSheet.discipline === 'pfd'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              PFD
            </button>
            <button
              type="button"
              onClick={() => setSheetDiscipline(activeSheet.id, 'pid')}
              title="P&ID mode: shows all instrumentation, control loops, and safety devices"
              className={`rounded px-1.5 py-0.5 font-semibold ${
                activeSheet.discipline === 'pid'
                  ? 'bg-piw-accent text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              P&amp;ID
            </button>
            <button
              type="button"
              onClick={() => setSheetDiscipline(activeSheet.id, 'experimental')}
              title="Experimental / Lab Setup mode for university & R&D rigs"
              className={`rounded px-1.5 py-0.5 font-semibold ${
                activeSheet.discipline === 'experimental'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Lab
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={onOpenExamplesModal}
          title="Open Built-In Industry Examples Gallery & Aspen Plus (.inp/.bkp) Importer"
          className="inline-flex h-6 items-center gap-1 rounded border border-emerald-300 bg-emerald-50/80 px-2 text-[10.5px] font-semibold text-emerald-800 hover:bg-emerald-100 whitespace-nowrap"
        >
          <BookOpen className="h-3 w-3 text-emerald-700" />
          <span>Examples &amp; Aspen</span>
        </button>

        <button
          type="button"
          onClick={() => setTitleBlockOpen((v) => !v)}
          className={`inline-flex h-6 items-center gap-1 rounded border px-2 text-[10.5px] font-medium whitespace-nowrap ${
            titleBlockOpen
              ? 'border-piw-accent bg-blue-50 text-piw-accent'
              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
          }`}
        >
          <FileText className="h-3 w-3" />
          <span>Title Block</span>
        </button>

        <button
          type="button"
          onClick={onToggleEngineeringDrawer}
          title="ISA-5.1 Design Rule Checker & Equipment / Instrument / Line Lists"
          className={`inline-flex h-6 items-center gap-1 rounded border px-2 text-[10.5px] font-medium whitespace-nowrap ${
            engineeringDrawerOpen
              ? 'border-piw-accent bg-blue-50 text-piw-accent'
              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
          }`}
        >
          <ClipboardCheck className="h-3 w-3" />
          <span>Rules &amp; Lists</span>
        </button>

        <button
          type="button"
          onClick={onToggleStreamTable}
          className={`inline-flex h-6 items-center gap-1 rounded border px-2 text-[10.5px] font-medium whitespace-nowrap ${
            streamTableOpen
              ? 'border-piw-accent bg-blue-50 text-piw-accent'
              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
          }`}
        >
          <FileSpreadsheet className="h-3 w-3" />
          <span>H&amp;MB Table</span>
        </button>

        <button
          type="button"
          onClick={onExportDxf}
          title="Export active sheet as AutoCAD R12 DXF (.dxf)"
          className="inline-flex h-6 items-center gap-1 rounded border border-slate-200 bg-white px-1.5 text-[10.5px] font-medium text-slate-700 hover:border-piw-accent hover:text-piw-accent whitespace-nowrap"
        >
          <Download className="h-3 w-3" />
          <span>DXF</span>
        </button>

        <button
          type="button"
          onClick={onExportVectorSvg}
          title="Export active sheet as pure geometric Vector SVG (.svg)"
          className="inline-flex h-6 items-center gap-1 rounded border border-slate-200 bg-white px-1.5 text-[10.5px] font-medium text-slate-700 hover:border-piw-accent hover:text-piw-accent whitespace-nowrap"
        >
          <Download className="h-3 w-3" />
          <span>SVG</span>
        </button>

        <button
          type="button"
          onClick={onOpenPrintModal}
          className="inline-flex h-6 items-center gap-1 rounded bg-piw-accent px-2 text-[10.5px] font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
        >
          <Printer className="h-3 w-3" />
          <span>Print PDF</span>
        </button>
      </div>

      {/* Title Block Editor Popover */}
      {titleBlockOpen && activeSheet && (
        <div
          role="dialog"
          aria-label="Engineering Title Block Editor"
          className="absolute bottom-9 right-3 z-50 w-[360px] rounded-xl border border-slate-200 bg-white p-3.5 text-xs shadow-xl"
        >
          <div className="mb-2.5 flex items-center justify-between border-b border-slate-100 pb-2">
            <div>
              <div className="font-semibold text-slate-900">ISO/ASME Drawing Title Block</div>
              <div className="text-[10px] text-slate-400">Embedded in exported PDF drawings</div>
            </div>
            <button
              type="button"
              onClick={() => setTitleBlockOpen(false)}
              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="col-span-2">
              <span className="mb-0.5 block text-[10px] font-medium text-slate-500">Plant / Complex Name</span>
              <input
                type="text"
                value={activeSheet.titleBlock.plantName}
                onChange={(e) => updateSheetTitleBlock(activeSheet.id, { plantName: e.target.value })}
                className="w-full rounded border border-slate-200 px-2 py-1 text-[11px] focus:border-piw-accent focus:outline-none"
              />
            </label>
            <label className="col-span-2">
              <span className="mb-0.5 block text-[10px] font-medium text-slate-500">Sheet Title</span>
              <input
                type="text"
                value={activeSheet.titleBlock.sheetTitle}
                onChange={(e) => updateSheetTitleBlock(activeSheet.id, { sheetTitle: e.target.value })}
                className="w-full rounded border border-slate-200 px-2 py-1 text-[11px] focus:border-piw-accent focus:outline-none"
              />
            </label>
            <label>
              <span className="mb-0.5 block text-[10px] font-medium text-slate-500">Drawing Number</span>
              <input
                type="text"
                value={activeSheet.titleBlock.drawingNumber}
                onChange={(e) => updateSheetTitleBlock(activeSheet.id, { drawingNumber: e.target.value })}
                className="w-full rounded border border-slate-200 px-2 py-1 font-mono text-[11px] focus:border-piw-accent focus:outline-none"
              />
            </label>
            <label>
              <span className="mb-0.5 block text-[10px] font-medium text-slate-500">Revision</span>
              <input
                type="text"
                value={activeSheet.titleBlock.revision}
                onChange={(e) => updateSheetTitleBlock(activeSheet.id, { revision: e.target.value })}
                className="w-full rounded border border-slate-200 px-2 py-1 font-mono text-[11px] focus:border-piw-accent focus:outline-none"
              />
            </label>
            <label>
              <span className="mb-0.5 block text-[10px] font-medium text-slate-500">Drawn By</span>
              <input
                type="text"
                value={activeSheet.titleBlock.drawnBy}
                onChange={(e) => updateSheetTitleBlock(activeSheet.id, { drawnBy: e.target.value })}
                className="w-full rounded border border-slate-200 px-2 py-1 text-[11px] focus:border-piw-accent focus:outline-none"
              />
            </label>
            <label>
              <span className="mb-0.5 block text-[10px] font-medium text-slate-500">Checked By</span>
              <input
                type="text"
                value={activeSheet.titleBlock.checkedBy}
                onChange={(e) => updateSheetTitleBlock(activeSheet.id, { checkedBy: e.target.value })}
                className="w-full rounded border border-slate-200 px-2 py-1 text-[11px] focus:border-piw-accent focus:outline-none"
              />
            </label>
            <label>
              <span className="mb-0.5 block text-[10px] font-medium text-slate-500">Approved By</span>
              <input
                type="text"
                value={activeSheet.titleBlock.approvedBy}
                onChange={(e) => updateSheetTitleBlock(activeSheet.id, { approvedBy: e.target.value })}
                className="w-full rounded border border-slate-200 px-2 py-1 text-[11px] focus:border-piw-accent focus:outline-none"
              />
            </label>
            <label>
              <span className="mb-0.5 block text-[10px] font-medium text-slate-500">Issue Date</span>
              <input
                type="date"
                value={activeSheet.titleBlock.issueDate}
                onChange={(e) => updateSheetTitleBlock(activeSheet.id, { issueDate: e.target.value })}
                className="w-full rounded border border-slate-200 px-2 py-1 font-mono text-[11px] focus:border-piw-accent focus:outline-none"
              />
            </label>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={pendingDeleteSheet !== null}
        title="Delete P&ID Sheet?"
        message={
          pendingDeleteSheet
            ? `Delete sheet "${pendingDeleteSheet.name}" and its equipment/piping layout? You can still undo via Ctrl+Z while in P&ID Studio.`
            : ''
        }
        confirmLabel="Delete Sheet"
        onConfirm={() => {
          if (pendingDeleteSheet) {
            deleteSheet(pendingDeleteSheet.id);
            setPendingDeleteSheet(null);
          }
        }}
        onCancel={() => setPendingDeleteSheet(null)}
      />
    </div>
  );
};
