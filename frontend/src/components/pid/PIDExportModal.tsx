import React, { useEffect, useMemo, useState } from 'react';
import { Briefcase, Check, FileText, Loader2, Printer, X } from 'lucide-react';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { PDFExportOptions, PDFPagePreset } from '../../types';
import {
  DEFAULT_PDF_EXPORT_OPTIONS,
  PDF_PAGE_PRESET_LIST,
  resolvePageDimensionsMm,
} from '../../utils/pidPdfExporter';
import { UNIT_SYSTEM_MAP } from '../../utils/unitConversion';

interface PIDExportModalProps {
  open: boolean;
  sheetCount: number;
  activeSheetName: string;
  onClose: () => void;
  onExport: (options: PDFExportOptions) => Promise<void>;
}

export const PIDExportModal: React.FC<PIDExportModalProps> = ({
  open,
  sheetCount,
  activeSheetName,
  onClose,
  onExport,
}) => {
  const unitSystem = useWorkbenchStore((s) => s.unitSystem);
  const companyBranding = useWorkbenchStore((s) => s.companyBranding);
  const activeUnitMeta = UNIT_SYSTEM_MAP[unitSystem];
  const [opts, setOpts] = useState<PDFExportOptions>(() => ({
    ...DEFAULT_PDF_EXPORT_OPTIONS,
    preparedBy: DEFAULT_PDF_EXPORT_OPTIONS.preparedBy || companyBranding.defaultDrawnBy,
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dims = useMemo(() => resolvePageDimensionsMm(opts), [opts]);

  const applyClientDeliverablePreset = () => {
    setOpts((prev) => ({
      ...prev,
      preset: 'a3',
      orientation: 'landscape',
      mode: sheetCount > 1 ? 'all-sheets' : 'fit-single',
      includeCoverPage: true,
      includeTitleBlock: true,
      includeZoneGrid: true,
      includeLegend: true,
      includeStreamTable: true,
      includeEquipmentIndex: true,
      includeInstrumentIndex: true,
      includeAnalyticsSummary: true,
    }));
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const update = <K extends keyof PDFExportOptions>(key: K, value: PDFExportOptions[K]) => {
    setOpts((prev) => ({ ...prev, [key]: value }));
  };

  const handleSubmit = async () => {
    setBusy(true);
    setError(null);
    try {
      await onExport(opts);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF export failed.');
    } finally {
      setBusy(false);
    }
  };

  // Aspect preview box (max 110x78)
  const previewScale = Math.min(110 / dims.widthMm, 74 / dims.heightMm);
  const previewW = Math.max(28, Math.round(dims.widthMm * previewScale));
  const previewH = Math.max(24, Math.round(dims.heightMm * previewScale));

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Printable Engineering PDF Export"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-[540px] flex-col overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-piw-accent text-white">
              <Printer className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-[14px] font-bold text-slate-900">
                Export Printable PFD / P&amp;ID Drawing (PDF)
              </h2>
              <p className="text-[11px] text-slate-500">
                Full-canvas engineering sheets · A4, A3, A2, A1, ANSI &amp; Custom sizes
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export modal"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5 text-xs">
          {/* One-Click Client Deliverable Package Banner */}
          <div className="flex items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11.5px] font-bold text-slate-900">
                <Briefcase className="h-3.5 w-3.5 text-piw-accent shrink-0" />
                <span>Multi-Page Client Deliverable Package</span>
              </div>
              <p className="mt-0.5 text-[10.5px] text-slate-600">
                Cover sheet + TOC, all P&amp;ID sheets, H&amp;MB stream table, equipment &amp; ISA-5.1 instrument lists, and analytics KPIs ({activeUnitMeta.label}).
              </p>
            </div>
            <button
              type="button"
              onClick={applyClientDeliverablePreset}
              className="shrink-0 rounded-lg bg-piw-accent px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-blue-700"
            >
              Use Full Package
            </button>
          </div>

          {/* Active Company Branding Summary */}
          <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/90 px-3 py-2">
            <div className="flex min-w-0 items-center gap-2.5">
              {companyBranding.logoDataUrl ? (
                <img
                  src={companyBranding.logoDataUrl}
                  alt="Company logo"
                  className="h-7 max-w-[78px] rounded border border-slate-200 bg-white object-contain p-0.5"
                />
              ) : (
                <span
                  className="h-4 w-4 shrink-0 rounded-sm border border-slate-300"
                  style={{ backgroundColor: companyBranding.accentColor }}
                  aria-hidden="true"
                />
              )}
              <div className="min-w-0">
                <div className="truncate text-[11px] font-semibold text-slate-800">
                  {companyBranding.companyName || 'ProcSense Process Engineering'}
                </div>
                <div className="text-[10px] text-slate-500">
                  {companyBranding.logoDataUrl
                    ? 'Company logo & accent stripe embedded in cover sheet & title blocks'
                    : 'Customize company logo & ISO title-block presets from the Title Block toolbar'}
                </div>
              </div>
            </div>
            <span
              className="shrink-0 rounded px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-white"
              style={{ backgroundColor: companyBranding.accentColor }}
            >
              {companyBranding.accentColor.toUpperCase()}
            </span>
          </div>

          {/* Paper Size & Preview */}
          <div className="grid grid-cols-[1fr_140px] gap-4">
            <div className="space-y-2.5">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                  Paper Size Preset
                </label>
                <select
                  value={opts.preset}
                  onChange={(e) => update('preset', e.target.value as PDFPagePreset)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-piw-accent focus:outline-none"
                >
                  {PDF_PAGE_PRESET_LIST.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>

              {opts.preset === 'custom' && (
                <div className="grid grid-cols-3 gap-2">
                  <label>
                    <span className="mb-0.5 block text-[10px] font-medium text-slate-500">Width</span>
                    <input
                      type="number"
                      min={opts.unit === 'in' ? 4 : 100}
                      max={opts.unit === 'in' ? 78.7 : 2000}
                      step={opts.unit === 'in' ? 0.5 : 1}
                      value={opts.customWidth}
                      onChange={(e) => update('customWidth', Number(e.target.value))}
                      className="w-full rounded-md border border-slate-300 px-2 py-1 font-mono text-xs focus:border-piw-accent focus:outline-none"
                    />
                  </label>
                  <label>
                    <span className="mb-0.5 block text-[10px] font-medium text-slate-500">Height</span>
                    <input
                      type="number"
                      min={opts.unit === 'in' ? 4 : 100}
                      max={opts.unit === 'in' ? 78.7 : 2000}
                      step={opts.unit === 'in' ? 0.5 : 1}
                      value={opts.customHeight}
                      onChange={(e) => update('customHeight', Number(e.target.value))}
                      className="w-full rounded-md border border-slate-300 px-2 py-1 font-mono text-xs focus:border-piw-accent focus:outline-none"
                    />
                  </label>
                  <label>
                    <span className="mb-0.5 block text-[10px] font-medium text-slate-500">Units</span>
                    <select
                      value={opts.unit}
                      onChange={(e) => {
                        const nextUnit = e.target.value as 'mm' | 'in';
                        setOpts((prev) => {
                          if (prev.unit === nextUnit) return prev;
                          const convert = (val: number) =>
                            nextUnit === 'in'
                              ? Number(Math.max(4, Math.min(78.7, val / 25.4)).toFixed(2))
                              : Math.round(Math.max(100, Math.min(2000, val * 25.4)));
                          return {
                            ...prev,
                            unit: nextUnit,
                            customWidth: convert(prev.customWidth),
                            customHeight: convert(prev.customHeight),
                          };
                        });
                      }}
                      className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs focus:border-piw-accent focus:outline-none"
                    >
                      <option value="mm">mm</option>
                      <option value="in">inches</option>
                    </select>
                  </label>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <span className="mb-1 block text-[11px] font-semibold text-slate-700">Orientation</span>
                  <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-0.5">
                    {(['landscape', 'portrait'] as const).map((o) => (
                      <button
                        key={o}
                        type="button"
                        onClick={() => update('orientation', o)}
                        className={`rounded-md py-1 text-[11px] font-medium capitalize ${
                          opts.orientation === o
                            ? 'bg-white text-piw-accent shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {o}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <span className="mb-1 block text-[11px] font-semibold text-slate-700">Resolution</span>
                  <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-0.5">
                    {([150, 200, 300] as const).map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => update('dpi', d)}
                        className={`rounded-md py-1 font-mono text-[10.5px] font-medium ${
                          opts.dpi === d
                            ? 'bg-white text-piw-accent shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Live Paper Aspect Preview */}
            <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 p-2.5">
              <div
                style={{ width: previewW, height: previewH }}
                className="relative flex items-center justify-center rounded-xs border-2 border-slate-700 bg-white shadow-sm"
              >
                {opts.mode === 'tiled-poster' && (
                  <div
                    className="absolute inset-0 grid"
                    style={{
                      gridTemplateColumns: `repeat(${opts.tileCols}, 1fr)`,
                      gridTemplateRows: `repeat(${opts.tileRows}, 1fr)`,
                    }}
                  >
                    {Array.from({ length: opts.tileCols * opts.tileRows }).map((_, idx) => (
                      <div key={idx} className="border border-dashed border-blue-400/70" />
                    ))}
                  </div>
                )}
                {opts.includeTitleBlock && (
                  <div className="absolute bottom-1 right-1 h-2.5 w-8 border border-slate-500 bg-slate-100" />
                )}
                <FileText className="h-4 w-4 text-slate-300" />
              </div>
              <div className="mt-2 text-center font-mono text-[10px] font-semibold text-slate-700">
                {dims.widthMm} × {dims.heightMm} mm
              </div>
              <div className="text-[9.5px] text-slate-400">{opts.dpi} DPI · {opts.orientation}</div>
            </div>
          </div>

          {/* Print Layout Mode */}
          <div>
            <span className="mb-1.5 block text-[11px] font-semibold text-slate-700">
              Plant Sheet Scope &amp; Pagination
            </span>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'fit-single', title: 'Active Sheet', sub: activeSheetName.slice(0, 22) },
                  { id: 'all-sheets', title: `All Sheets (${sheetCount})`, sub: 'Multi-page drawing pack' },
                  { id: 'tiled-poster', title: 'Tiled Poster', sub: 'Split large plant across pages' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => update('mode', m.id)}
                  className={`rounded-lg border p-2 text-left transition-colors ${
                    opts.mode === m.id
                      ? 'border-piw-accent bg-blue-50/60 text-slate-900'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <div className="text-[11px] font-semibold">{m.title}</div>
                  <div className="truncate text-[10px] text-slate-500">{m.sub}</div>
                </button>
              ))}
            </div>

            {opts.mode === 'tiled-poster' && (
              <div className="mt-2 flex items-center gap-3 rounded-lg border border-blue-200 bg-blue-50/40 px-3 py-2">
                <span className="text-[11px] font-medium text-slate-700">Tile Grid:</span>
                <label className="flex items-center gap-1.5 text-[11px]">
                  Cols
                  <input
                    type="number"
                    min={1}
                    max={4}
                    value={opts.tileCols}
                    onChange={(e) => update('tileCols', Math.max(1, Math.min(4, Number(e.target.value))))}
                    className="w-12 rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-xs"
                  />
                </label>
                <span className="text-slate-400">×</span>
                <label className="flex items-center gap-1.5 text-[11px]">
                  Rows
                  <input
                    type="number"
                    min={1}
                    max={4}
                    value={opts.tileRows}
                    onChange={(e) => update('tileRows', Math.max(1, Math.min(4, Number(e.target.value))))}
                    className="w-12 rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-xs"
                  />
                </label>
                <span className="ml-auto font-mono text-[10px] text-blue-700">
                  {opts.tileCols * opts.tileRows} tiled pages
                </span>
              </div>
            )}
          </div>

          {/* Engineering Frame & Appendix Toggles */}
          <div>
            <span className="mb-1.5 block text-[11px] font-semibold text-slate-700">
              Engineering Drawing Package Options
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  ['includeCoverPage', 'Transmittal Cover Page & TOC'],
                  ['includeTitleBlock', 'ISO/ASME Title Block'],
                  ['includeZoneGrid', 'Drawing Border & Zone Grid (A–D, 1–8)'],
                  ['includeLegend', 'ISA-5.1 Stream Legend'],
                  ['includeStreamTable', `Append H&MB Stream Table (${activeUnitMeta.shortLabel})`],
                  ['includeEquipmentIndex', 'Append Equipment & Tag Index'],
                  ['includeInstrumentIndex', 'Append ISA-5.1 Instrument Schedule'],
                  ['includeAnalyticsSummary', 'Append Process Health & Analytics KPIs'],
                ] as const
              ).map(([key, label]) => {
                const checked = Boolean(opts[key]);
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => update(key, !checked)}
                    className="flex items-center gap-2 rounded-lg border border-slate-200 px-2.5 py-1.5 text-left text-[11px] text-slate-700 hover:bg-slate-50"
                  >
                    <span
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                        checked
                          ? 'border-piw-accent bg-piw-accent text-white'
                          : 'border-slate-300 bg-white'
                      }`}
                    >
                      {checked && <Check className="h-3 w-3" strokeWidth={2.8} />}
                    </span>
                    <span className="truncate">{label}</span>
                  </button>
                );
              })}
            </div>

            {opts.includeCoverPage && (
              <div className="mt-2.5 grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50/80 p-2.5">
                <label>
                  <span className="mb-0.5 block text-[10px] font-medium text-slate-500">
                    Client / Plant Name (Cover Page)
                  </span>
                  <input
                    type="text"
                    value={opts.clientName ?? ''}
                    onChange={(e) => update('clientName', e.target.value)}
                    placeholder="e.g. Gulf Coast Petrochemical Unit-100"
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] focus:border-piw-accent focus:outline-none"
                  />
                </label>
                <label>
                  <span className="mb-0.5 block text-[10px] font-medium text-slate-500">
                    Prepared By (Sign-Off)
                  </span>
                  <input
                    type="text"
                    value={opts.preparedBy ?? ''}
                    onChange={(e) => update('preparedBy', e.target.value)}
                    placeholder="e.g. Senior Process Control Engineer"
                    className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] focus:border-piw-accent focus:outline-none"
                  />
                </label>
              </div>
            )}
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-700">
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleSubmit()}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-piw-accent px-4 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-blue-700 disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Printer className="h-3.5 w-3.5" />}
            {busy ? 'Rendering Engineering PDF…' : `Export ${opts.preset.toUpperCase()} PDF`}
          </button>
        </div>
      </div>
    </div>
  );
};
