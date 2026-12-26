import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  FileCode2,
  Upload,
  X,
} from 'lucide-react';
import { EXAMPLE_TEMPLATES, type ExampleTemplateMeta } from '../../data/exampleTemplates';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import { parseAspenInpToFlowsheet } from '../../utils/aspenInpParser';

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

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);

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
          'Binary .hsc / .apw files are proprietary formats. In Aspen Plus, export as Input File (.inp) or Backup (.bkp) — or export HYSYS Workbook stream tables as .xlsx/.csv into the Worksheet.'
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
      setImportNotice(
        `Imported "${parsed.summary.title}": ${parsed.summary.blocksParsed} equipment blocks and ${parsed.summary.streamsParsed} streams.`
      );
      window.setTimeout(() => onClose(), 900);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to parse Aspen .inp/.bkp file.');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Examples Gallery & Aspen Plus Importer"
    >
      <div className="flex max-h-[88vh] w-full max-w-[740px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-piw-accent text-white">
              <BookOpen className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-[14px] font-bold text-slate-900">
                Examples Gallery &amp; Aspen Plus (.inp / .bkp) Bridge
              </h2>
              <p className="text-[11px] text-slate-500">
                100% offline original templates + instant plain-text Aspen flowsheet to PFD &amp; H&amp;MB importer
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
                    Auto-generates an editable PFD with orthogonal piping and populates the H&amp;MB Stream Table from your FLOWSHEET, BLOCK, and STREAM sections (no Aspen license required).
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
