import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  FileCode2,
  FileImage,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import { EXAMPLE_TEMPLATES, type ExampleTemplateMeta } from '../../data/exampleTemplates';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import { parseAspenInpToFlowsheet } from '../../utils/aspenInpParser';
import { loadImageAsUnderlay, loadPdfAsUnderlayAndStreams } from '../../utils/pdfUnderlayLoader';

interface ExamplesGalleryModalProps {
  open: boolean;
  onClose: () => void;
}

const BADGE_STYLE: Record<ExampleTemplateMeta['audience'], string> = {
  Petrochemical: 'bg-blue-50 text-blue-700 border-blue-200',
  'Research Lab': 'bg-indigo-50 text-indigo-700 border-indigo-200',
  'Aspen Bridge': 'bg-emerald-50 text-emerald-700 border-emerald-200',
  University: 'bg-amber-50 text-amber-800 border-amber-200',
};

export const ExamplesGalleryModal: React.FC<ExamplesGalleryModalProps> = ({ open, onClose }) => {
  const importFlowsheetJson = useWorkbenchStore((s) => s.importFlowsheetJson);
  const setProjectName = useWorkbenchStore((s) => s.setProjectName);
  const setSheetUnderlay = useWorkbenchStore((s) => s.setSheetUnderlay);
  const applyStreamTableEntries = useWorkbenchStore((s) => s.applyStreamTableEntries);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const [busyPdf, setBusyPdf] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);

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

  const handleLoadTemplate = (tpl: ExampleTemplateMeta) => {
    setImportError(null);
    setImportNotice(null);
    const built = tpl.build();
    importFlowsheetJson({
      sheets: built.sheets,
      activeSheetId: built.activeSheetId,
      nodes: built.nodes,
      edges: built.edges,
      tagRegistry: built.tagRegistry,
    });
    setProjectName(built.projectName);
    onClose();
  };

  const handleAspenFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    setImportNotice(null);
    try {
      if (file.size > 15 * 1024 * 1024) {
        throw new Error('File exceeds 15 MB limit for plain-text Aspen .inp/.bkp import.');
      }
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.hsc') || lower.endsWith('.apw') || lower.endsWith('.apwz')) {
        throw new Error(
          'Binary .hsc / .apw files are proprietary formats. In Aspen Plus, export as Input File (.inp) or Backup (.bkp) — or export HYSYS Workbook stream tables as .xlsx/.csv into the Stream Table or Worksheet.'
        );
      }
      const text = await file.text();
      const parsed = parseAspenInpToFlowsheet(text, file.name);
      importFlowsheetJson({
        sheets: [parsed.sheet],
        activeSheetId: parsed.sheet.id,
        nodes: parsed.sheet.nodes,
        edges: parsed.sheet.edges,
        tagRegistry: parsed.tagRegistry,
      });
      setProjectName(parsed.summary.title);
      const recycleNote =
        parsed.summary.recycleStreams.length > 0
          ? ` (${parsed.summary.recycleStreams.length} recycle loop(s) preserved)`
          : '';
      setImportNotice(
        `Imported "${parsed.summary.title}": ${parsed.summary.blocksParsed} blocks, ${parsed.summary.streamsParsed} streams [${parsed.summary.unitSet}]${recycleNote}.`
      );
      window.setTimeout(() => onClose(), 1000);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to parse Aspen .inp/.bkp file.');
    } finally {
      e.target.value = '';
    }
  };

  const handlePdfOrImageUnderlay = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportError(null);
    setImportNotice(null);
    setBusyPdf(true);
    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
        const res = await loadPdfAsUnderlayAndStreams(file, 1);
        setSheetUnderlay(res.underlay);
        let streamNote = '';
        if (res.extractedStreams.streams.length > 0) {
          const matched = applyStreamTableEntries(res.extractedStreams.streams);
          streamNote = ` Extracted ${res.extractedStreams.streams.length} PDF stream(s)${matched > 0 ? ` (${matched} merged onto active flowsheet)` : ''}.`;
        }
        setImportNotice(
          `Loaded "${file.name}" as a P&ID blueprint tracing underlay (${res.underlay.pageCount ?? 1} page(s)).${streamNote}`
        );
        window.setTimeout(() => onClose(), 1100);
      } else {
        const underlay = await loadImageAsUnderlay(file);
        setSheetUnderlay(underlay);
        setImportNotice(`Loaded "${file.name}" as a P&ID blueprint tracing underlay.`);
        window.setTimeout(() => onClose(), 900);
      }
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to load PDF/image underlay.');
    } finally {
      setBusyPdf(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Aspen Bridge, PDF Underlay & Examples Gallery"
    >
      <div className="flex max-h-[88vh] w-full max-w-[760px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-piw-accent text-white">
              <BookOpen className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-[14px] font-bold text-slate-900">
                Aspen Bridge (.inp / .bkp / PDF) &amp; Examples Gallery
              </h2>
              <p className="text-[11px] text-slate-500">
                100% offline Aspen flowsheet importer, PDF blueprint P&amp;ID tracing underlay &amp; industry templates
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close examples modal"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {/* Aspen Plus .inp/.bkp Import Dropzone */}
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <FileCode2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                <div>
                  <div className="font-bold text-slate-900">
                    Import Aspen Plus Input / Backup File (.inp / .bkp)
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-600">
                    Auto-generates an editable PFD with cycle-aware recycle layout, IN-UNITS normalization, and H&amp;MB Stream Table (mass &amp; mole flow, phase, composition).
                  </p>
                </div>
              </div>
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".inp,.bkp,.txt"
                  onChange={handleAspenFile}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 whitespace-nowrap"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Select .inp / .bkp
                </button>
              </div>
            </div>
          </div>

          {/* Aspen PDF / Image Blueprint Underlay Dropzone */}
          <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <FileImage className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
                <div>
                  <div className="font-bold text-slate-900">
                    Upload Aspen PFD PDF / Image as P&amp;ID Tracing Underlay
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-600">
                    Renders your Aspen PDF or PFD screenshot as a semi-transparent, scalable blueprint layer on the P&amp;ID canvas so you can trace ISA-5.1 equipment &amp; control loops directly on top (also extracts PDF stream tables when present).
                  </p>
                </div>
              </div>
              <div>
                <input
                  ref={pdfInputRef}
                  type="file"
                  accept=".pdf,image/png,image/jpeg,image/webp"
                  onChange={handlePdfOrImageUnderlay}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={busyPdf}
                  onClick={() => pdfInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-piw-accent px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
                >
                  {busyPdf ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                  Upload PDF / Image
                </button>
              </div>
            </div>

            {importError && (
              <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-700">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{importError}</span>
              </div>
            )}

            {importNotice && (
              <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-emerald-300 bg-white px-3 py-2 text-[11px] font-semibold text-emerald-800">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>{importNotice}</span>
              </div>
            )}
          </div>

          {/* Built-in Original Industry Templates */}
          <div>
            <div className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Built-In Industry &amp; Academic Templates (1-Click Load)
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {EXAMPLE_TEMPLATES.map((tpl) => (
                <div
                  key={tpl.id}
                  className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-3.5 transition-all hover:border-piw-accent hover:shadow-xs"
                >
                  <div>
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${BADGE_STYLE[tpl.audience]}`}
                      >
                        {tpl.audience}
                      </span>
                      <span className="font-mono text-[10px] text-slate-400">
                        {tpl.disciplineLabel}
                      </span>
                    </div>
                    <h3 className="text-[12.5px] font-bold text-slate-900">{tpl.title}</h3>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                      {tpl.description}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {tpl.highlights.map((h) => (
                        <span
                          key={h}
                          className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600"
                        >
                          {h}
                        </span>
                      ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleLoadTemplate(tpl)}
                    className="mt-3 w-full rounded-lg border border-piw-accentBorder bg-piw-accentSoft py-1.5 text-xs font-semibold text-piw-accent transition-colors hover:bg-piw-accent hover:text-white"
                  >
                    Load Template
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
