import React, { useRef, useState } from 'react';
import {
  BookOpen,
  Building2,
  Check,
  ClipboardCheck,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  ImagePlus,
  Layers,
  Plus,
  Printer,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import {
  BUILTIN_TITLE_BLOCK_PRESETS,
  type TitleBlockPreset,
} from '../../utils/titleBlockPresets';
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
  const companyBranding = useWorkbenchStore((s) => s.companyBranding);
  const savedTitleBlockPresets = useWorkbenchStore((s) => s.savedTitleBlockPresets);
  const updateCompanyBranding = useWorkbenchStore((s) => s.updateCompanyBranding);
  const applyTitleBlockPreset = useWorkbenchStore((s) => s.applyTitleBlockPreset);
  const saveCustomTitleBlockPreset = useWorkbenchStore((s) => s.saveCustomTitleBlockPreset);
  const deleteCustomTitleBlockPreset = useWorkbenchStore((s) => s.deleteCustomTitleBlockPreset);

  const [titleBlockOpen, setTitleBlockOpen] = useState(false);
  const [popoverTab, setPopoverTab] = useState<'titleblock' | 'branding'>('titleblock');
  const [selectedPresetId, setSelectedPresetId] = useState<string>(
    companyBranding.activePresetId || BUILTIN_TITLE_BLOCK_PRESETS[0].id
  );
  const [savePresetOpen, setSavePresetOpen] = useState(false);
  const [customPresetName, setCustomPresetName] = useState('');
  const [customPresetStandard, setCustomPresetStandard] =
    useState<TitleBlockPreset['standard']>('ISO 7200');
  const [logoError, setLogoError] = useState<string | null>(null);
  const [presetFeedback, setPresetFeedback] = useState<string | null>(null);
  const [editingSheetId, setEditingSheetId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [pendingDeleteSheet, setPendingDeleteSheet] = useState<{ id: string; name: string } | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const activeSheet = sheets.find((s) => s.id === activeSheetId) ?? sheets[0];
  const allPresets = [...BUILTIN_TITLE_BLOCK_PRESETS, ...savedTitleBlockPresets];
  const selectedPreset =
    allPresets.find((p) => p.id === selectedPresetId) ?? allPresets[0];

  const ACCENT_SWATCHES = [
    { hex: '#1E40AF', name: 'Engineering Royal' },
    { hex: '#0F766E', name: 'Petrochemical Teal' },
    { hex: '#1D4ED8', name: 'Control Blue' },
    { hex: '#4338CA', name: 'Pharma Indigo' },
    { hex: '#334155', name: 'Industrial Slate' },
    { hex: '#991B1B', name: 'Refinery Crimson' },
  ];

  const handleLogoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setLogoError('Only PNG, JPEG, or WebP raster logos are allowed (SVG is blocked for security).');
      return;
    }
    if (file.size > 380 * 1024) {
      setLogoError('Logo image must be under 350 KB so drawings stay fast and portable.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = updateCompanyBranding({
        logoDataUrl: typeof reader.result === 'string' ? reader.result : null,
      });
      if (!result.ok) {
        setLogoError(result.error || 'Invalid logo file.');
      } else {
        setLogoError(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleApplyPreset = (scope: 'active' | 'all') => {
    if (!selectedPreset) return;
    applyTitleBlockPreset(selectedPreset.id, scope);
    setPresetFeedback(
      scope === 'all'
        ? `Applied "${selectedPreset.name}" to all ${sheets.length} sheet(s).`
        : `Applied "${selectedPreset.name}" to active sheet.`
    );
    window.setTimeout(() => setPresetFeedback(null), 2600);
  };

  const handleSaveCustomPreset = () => {
    if (!activeSheet || !customPresetName.trim()) return;
    const prefixMatch = /^([A-Za-z0-9]+-[A-Za-z0-9]+)/.exec(
      activeSheet.titleBlock.drawingNumber.trim()
    );
    const created = saveCustomTitleBlockPreset({
      name: customPresetName.trim(),
      standard: customPresetStandard,
      description: `Custom ${customPresetStandard} plant preset saved from ${activeSheet.titleBlock.drawingNumber}.`,
      plantName: activeSheet.titleBlock.plantName,
      drawingPrefix: prefixMatch ? prefixMatch[1] : 'PID-100',
      revision: activeSheet.titleBlock.revision,
      drawnBy: activeSheet.titleBlock.drawnBy,
      checkedBy: activeSheet.titleBlock.checkedBy,
      approvedBy: activeSheet.titleBlock.approvedBy,
      accentColor: companyBranding.accentColor,
    });
    setSelectedPresetId(created.id);
    setCustomPresetName('');
    setSavePresetOpen(false);
    setPresetFeedback(`Saved custom preset "${created.name}".`);
    window.setTimeout(() => setPresetFeedback(null), 2600);
  };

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

      {/* Title Block & Company Branding Popover */}
      {titleBlockOpen && activeSheet && (
        <div
          role="dialog"
          aria-label="Engineering Title Block & Company Branding"
          className="absolute bottom-9 right-3 z-50 flex max-h-[78vh] w-[420px] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white text-xs shadow-2xl"
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/90 px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="font-semibold text-slate-900">
                ISO/ASME Title Block &amp; Company Brand
              </div>
              <div className="text-[10px] text-slate-500">
                Persisted across PDF drawing packs &amp; diagnostic audit reports
              </div>
            </div>
            <button
              type="button"
              onClick={() => setTitleBlockOpen(false)}
              aria-label="Close title block editor"
              className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Sub-Tab Switcher */}
          <div className="flex border-b border-slate-200 bg-white px-3 pt-1.5">
            <button
              type="button"
              onClick={() => setPopoverTab('titleblock')}
              className={`inline-flex items-center gap-1.5 border-b-2 px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                popoverTab === 'titleblock'
                  ? 'border-piw-accent text-piw-accent'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              <span>ISO / ASME Presets &amp; Fields</span>
            </button>
            <button
              type="button"
              onClick={() => setPopoverTab('branding')}
              className={`inline-flex items-center gap-1.5 border-b-2 px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                popoverTab === 'branding'
                  ? 'border-piw-accent text-piw-accent'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Building2 className="h-3.5 w-3.5" />
              <span>Company Logo &amp; Brand</span>
              {companyBranding.logoDataUrl && (
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
              )}
            </button>
          </div>

          <div className="overflow-y-auto p-3.5 space-y-3">
            {popoverTab === 'titleblock' ? (
              <>
                {/* ISO / ASME Preset Picker */}
                <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10.5px] font-semibold text-slate-700">
                      Standard Title-Block Preset
                    </span>
                    {selectedPreset && (
                      <span className="rounded bg-slate-200/80 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-slate-700">
                        {selectedPreset.standard}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Select title block preset"
                      value={selectedPresetId}
                      onChange={(e) => setSelectedPresetId(e.target.value)}
                      className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-800 focus:border-piw-accent focus:outline-none"
                    >
                      <optgroup label="Built-In Standards">
                        {BUILTIN_TITLE_BLOCK_PRESETS.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.standard})
                          </option>
                        ))}
                      </optgroup>
                      {savedTitleBlockPresets.length > 0 && (
                        <optgroup label="Saved Custom Presets">
                          {savedTitleBlockPresets.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} ({p.standard})
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                    {selectedPreset && !selectedPreset.isBuiltIn && (
                      <button
                        type="button"
                        onClick={() => {
                          deleteCustomTitleBlockPreset(selectedPreset.id);
                          setSelectedPresetId(BUILTIN_TITLE_BLOCK_PRESETS[0].id);
                        }}
                        title="Delete custom preset"
                        aria-label={`Delete custom preset ${selectedPreset.name}`}
                        className="rounded-md border border-red-200 bg-white p-1 text-red-600 hover:bg-red-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  {selectedPreset && (
                    <p className="text-[10px] leading-snug text-slate-500">
                      {selectedPreset.description}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleApplyPreset('active')}
                      className="inline-flex items-center gap-1 rounded-md bg-piw-accent px-2.5 py-1 text-[10.5px] font-semibold text-white hover:bg-blue-700"
                    >
                      <Check className="h-3 w-3" />
                      Apply to Sheet
                    </button>
                    <button
                      type="button"
                      onClick={() => handleApplyPreset('all')}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[10.5px] font-medium text-slate-700 hover:bg-slate-100"
                    >
                      Apply to All ({sheets.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSavePresetOpen((v) => !v)}
                      className="ml-auto inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] font-medium text-slate-600 hover:border-piw-accent hover:text-piw-accent"
                    >
                      <Save className="h-3 w-3" />
                      Save Current
                    </button>
                  </div>

                  {savePresetOpen && (
                    <div className="mt-1.5 flex items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50/50 p-1.5">
                      <input
                        type="text"
                        value={customPresetName}
                        onChange={(e) => setCustomPresetName(e.target.value)}
                        placeholder="Preset name (e.g. Refinery Rev C)"
                        className="min-w-0 flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-[10.5px] focus:border-piw-accent focus:outline-none"
                      />
                      <select
                        aria-label="Custom preset standard"
                        value={customPresetStandard}
                        onChange={(e) =>
                          setCustomPresetStandard(
                            e.target.value as TitleBlockPreset['standard']
                          )
                        }
                        className="rounded border border-slate-300 bg-white px-1.5 py-1 text-[10.5px]"
                      >
                        <option value="ISO 7200">ISO 7200</option>
                        <option value="ASME Y14.1">ASME Y14.1</option>
                        <option value="ISA-5.1">ISA-5.1</option>
                        <option value="GMP">GMP</option>
                        <option value="Custom">Custom</option>
                      </select>
                      <button
                        type="button"
                        onClick={handleSaveCustomPreset}
                        disabled={!customPresetName.trim()}
                        className="rounded bg-piw-accent px-2 py-1 text-[10.5px] font-semibold text-white hover:bg-blue-700 disabled:opacity-40"
                      >
                        Save
                      </button>
                    </div>
                  )}

                  {presetFeedback && (
                    <div className="rounded bg-emerald-50 px-2 py-1 text-[10px] font-medium text-emerald-700">
                      {presetFeedback}
                    </div>
                  )}
                </div>

                {/* Sheet Title Block Fields */}
                <div className="grid grid-cols-2 gap-2">
                  <label className="col-span-2">
                    <span className="mb-0.5 block text-[10px] font-medium text-slate-500">
                      Plant / Complex Name
                    </span>
                    <input
                      type="text"
                      value={activeSheet.titleBlock.plantName}
                      onChange={(e) =>
                        updateSheetTitleBlock(activeSheet.id, { plantName: e.target.value })
                      }
                      className="w-full rounded border border-slate-200 px-2 py-1 text-[11px] focus:border-piw-accent focus:outline-none"
                    />
                  </label>
                  <label className="col-span-2">
                    <span className="mb-0.5 block text-[10px] font-medium text-slate-500">
                      Sheet Title
                    </span>
                    <input
                      type="text"
                      value={activeSheet.titleBlock.sheetTitle}
                      onChange={(e) =>
                        updateSheetTitleBlock(activeSheet.id, { sheetTitle: e.target.value })
                      }
                      className="w-full rounded border border-slate-200 px-2 py-1 text-[11px] focus:border-piw-accent focus:outline-none"
                    />
                  </label>
                  <label>
                    <span className="mb-0.5 block text-[10px] font-medium text-slate-500">
                      Drawing Number
                    </span>
                    <input
                      type="text"
                      value={activeSheet.titleBlock.drawingNumber}
                      onChange={(e) =>
                        updateSheetTitleBlock(activeSheet.id, {
                          drawingNumber: e.target.value,
                        })
                      }
                      className="w-full rounded border border-slate-200 px-2 py-1 font-mono text-[11px] focus:border-piw-accent focus:outline-none"
                    />
                  </label>
                  <label>
                    <span className="mb-0.5 block text-[10px] font-medium text-slate-500">
                      Revision
                    </span>
                    <input
                      type="text"
                      value={activeSheet.titleBlock.revision}
                      onChange={(e) =>
                        updateSheetTitleBlock(activeSheet.id, { revision: e.target.value })
                      }
                      className="w-full rounded border border-slate-200 px-2 py-1 font-mono text-[11px] focus:border-piw-accent focus:outline-none"
                    />
                  </label>
                  <label>
                    <span className="mb-0.5 block text-[10px] font-medium text-slate-500">
                      Drawn By
                    </span>
                    <input
                      type="text"
                      value={activeSheet.titleBlock.drawnBy}
                      onChange={(e) =>
                        updateSheetTitleBlock(activeSheet.id, { drawnBy: e.target.value })
                      }
                      className="w-full rounded border border-slate-200 px-2 py-1 text-[11px] focus:border-piw-accent focus:outline-none"
                    />
                  </label>
                  <label>
                    <span className="mb-0.5 block text-[10px] font-medium text-slate-500">
                      Checked By
                    </span>
                    <input
                      type="text"
                      value={activeSheet.titleBlock.checkedBy}
                      onChange={(e) =>
                        updateSheetTitleBlock(activeSheet.id, { checkedBy: e.target.value })
                      }
                      className="w-full rounded border border-slate-200 px-2 py-1 text-[11px] focus:border-piw-accent focus:outline-none"
                    />
                  </label>
                  <label>
                    <span className="mb-0.5 block text-[10px] font-medium text-slate-500">
                      Approved By
                    </span>
                    <input
                      type="text"
                      value={activeSheet.titleBlock.approvedBy}
                      onChange={(e) =>
                        updateSheetTitleBlock(activeSheet.id, { approvedBy: e.target.value })
                      }
                      className="w-full rounded border border-slate-200 px-2 py-1 text-[11px] focus:border-piw-accent focus:outline-none"
                    />
                  </label>
                  <label>
                    <span className="mb-0.5 block text-[10px] font-medium text-slate-500">
                      Issue Date
                    </span>
                    <input
                      type="date"
                      value={activeSheet.titleBlock.issueDate}
                      onChange={(e) =>
                        updateSheetTitleBlock(activeSheet.id, { issueDate: e.target.value })
                      }
                      className="w-full rounded border border-slate-200 px-2 py-1 font-mono text-[11px] focus:border-piw-accent focus:outline-none"
                    />
                  </label>
                </div>
              </>
            ) : (
              <>
                {/* Company Logo Uploader */}
                <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {companyBranding.logoDataUrl ? (
                        <img
                          src={companyBranding.logoDataUrl}
                          alt="Company logo preview"
                          className="h-9 max-w-[96px] rounded border border-slate-200 bg-white object-contain p-1"
                        />
                      ) : (
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-dashed border-slate-300 bg-white text-slate-400">
                          <ImagePlus className="h-4 w-4" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold text-slate-800">
                          Company / Plant Logo
                        </div>
                        <div className="text-[9.5px] text-slate-500">
                          PNG, JPEG, or WebP (&lt; 350 KB · SVG blocked)
                        </div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <input
                        ref={logoInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={handleLogoFileChange}
                      />
                      <button
                        type="button"
                        onClick={() => logoInputRef.current?.click()}
                        className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[10.5px] font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        {companyBranding.logoDataUrl ? 'Replace' : 'Upload Logo'}
                      </button>
                      {companyBranding.logoDataUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            updateCompanyBranding({ logoDataUrl: null });
                            setLogoError(null);
                          }}
                          className="rounded-md border border-slate-200 bg-white px-1.5 py-1 text-[10.5px] text-slate-500 hover:text-red-600"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                  {logoError && (
                    <div className="rounded border border-red-200 bg-red-50 px-2 py-1 text-[10px] text-red-700">
                      {logoError}
                    </div>
                  )}
                </div>

                {/* Organization & Defaults */}
                <div className="grid grid-cols-2 gap-2">
                  <label className="col-span-2">
                    <span className="mb-0.5 block text-[10px] font-medium text-slate-500">
                      Company / Organization Name
                    </span>
                    <input
                      type="text"
                      value={companyBranding.companyName}
                      onChange={(e) =>
                        updateCompanyBranding({ companyName: e.target.value })
                      }
                      className="w-full rounded border border-slate-200 px-2 py-1 text-[11px] focus:border-piw-accent focus:outline-none"
                    />
                  </label>
                  <label className="col-span-2">
                    <span className="mb-0.5 block text-[10px] font-medium text-slate-500">
                      Default Site / Complex Location
                    </span>
                    <input
                      type="text"
                      value={companyBranding.siteLocation}
                      onChange={(e) =>
                        updateCompanyBranding({ siteLocation: e.target.value })
                      }
                      className="w-full rounded border border-slate-200 px-2 py-1 text-[11px] focus:border-piw-accent focus:outline-none"
                    />
                  </label>
                  <label>
                    <span className="mb-0.5 block text-[10px] font-medium text-slate-500">
                      Default Drawn By
                    </span>
                    <input
                      type="text"
                      value={companyBranding.defaultDrawnBy}
                      onChange={(e) =>
                        updateCompanyBranding({ defaultDrawnBy: e.target.value })
                      }
                      className="w-full rounded border border-slate-200 px-2 py-1 text-[11px] focus:border-piw-accent focus:outline-none"
                    />
                  </label>
                  <label>
                    <span className="mb-0.5 block text-[10px] font-medium text-slate-500">
                      Default Checked By
                    </span>
                    <input
                      type="text"
                      value={companyBranding.defaultCheckedBy}
                      onChange={(e) =>
                        updateCompanyBranding({ defaultCheckedBy: e.target.value })
                      }
                      className="w-full rounded border border-slate-200 px-2 py-1 text-[11px] focus:border-piw-accent focus:outline-none"
                    />
                  </label>
                </div>

                {/* Title Block Accent Color Swatches */}
                <div>
                  <span className="mb-1 block text-[10px] font-medium text-slate-500">
                    Drawing Title-Block &amp; Cover Accent Color
                  </span>
                  <div className="flex items-center gap-2">
                    {ACCENT_SWATCHES.map((sw) => {
                      const active =
                        companyBranding.accentColor.toLowerCase() === sw.hex.toLowerCase();
                      return (
                        <button
                          key={sw.hex}
                          type="button"
                          onClick={() => updateCompanyBranding({ accentColor: sw.hex })}
                          title={`${sw.name} (${sw.hex})`}
                          aria-label={`Set accent color ${sw.name}`}
                          className={`flex h-6 w-6 items-center justify-center rounded-md border transition-transform ${
                            active
                              ? 'scale-110 border-slate-900 ring-2 ring-slate-300'
                              : 'border-slate-300 hover:scale-105'
                          }`}
                          style={{ backgroundColor: sw.hex }}
                        >
                          {active && <Check className="h-3 w-3 text-white" strokeWidth={3} />}
                        </button>
                      );
                    })}
                    <span className="ml-auto font-mono text-[10px] text-slate-500">
                      {companyBranding.accentColor.toUpperCase()}
                    </span>
                  </div>
                </div>

                {/* Live Mini Title-Block Preview */}
                <div className="overflow-hidden rounded-lg border border-slate-300 bg-slate-50">
                  <div
                    className="h-1.5 w-full"
                    style={{ backgroundColor: companyBranding.accentColor }}
                  />
                  <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-2.5 py-1.5">
                    <div className="flex min-w-0 items-center gap-2">
                      {companyBranding.logoDataUrl && (
                        <img
                          src={companyBranding.logoDataUrl}
                          alt="Mini title block logo"
                          className="h-5 max-w-[44px] rounded-xs bg-white object-contain p-0.5"
                        />
                      )}
                      <span className="truncate text-[10.5px] font-bold text-slate-900">
                        {activeSheet.titleBlock.plantName}
                      </span>
                    </div>
                    <span
                      className="max-w-[175px] shrink-0 truncate font-mono text-[9px] font-bold uppercase"
                      style={{ color: companyBranding.accentColor }}
                    >
                      {companyBranding.companyName || 'PROCSENSE'} ·{' '}
                      {activeSheet.discipline.toUpperCase()}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 divide-x divide-slate-200 px-2.5 py-1 text-[9.5px] text-slate-600">
                    <span className="truncate pr-1 font-medium text-slate-800">
                      {activeSheet.titleBlock.sheetTitle}
                    </span>
                    <span className="px-1.5 font-mono font-semibold text-slate-900">
                      {activeSheet.titleBlock.drawingNumber}
                    </span>
                    <span className="pl-1.5 font-mono text-slate-700">
                      {activeSheet.titleBlock.revision}
                    </span>
                  </div>
                </div>
              </>
            )}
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
