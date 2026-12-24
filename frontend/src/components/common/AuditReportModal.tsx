import React, { useRef, useState } from 'react';
import { FileCode2, FileDown, ImagePlus, Loader2, X } from 'lucide-react';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import {
  buildAuditReportHtml,
  exportAuditReportPdf,
  sanitizeRasterDataUrl,
  type AuditReportConfig,
  type AuditReportData,
} from '../../utils/auditReportGenerator';

interface AuditReportModalProps {
  open: boolean;
  onClose: () => void;
}

export const AuditReportModal: React.FC<AuditReportModalProps> = ({ open, onClose }) => {
  const projectName = useWorkbenchStore((s) => s.projectName);
  const nodes = useWorkbenchStore((s) => s.nodes);
  const edges = useWorkbenchStore((s) => s.edges);
  const tagRegistry = useWorkbenchStore((s) => s.tagRegistry);
  const dataset = useWorkbenchStore((s) => s.dataset);
  const pcaResult = useWorkbenchStore((s) => s.pcaResult);
  const plsResult = useWorkbenchStore((s) => s.plsResult);
  const supervisedResult = useWorkbenchStore((s) => s.supervisedResult);
  const noiseResult = useWorkbenchStore((s) => s.noiseResult);
  const spcResult = useWorkbenchStore((s) => s.spcResult);
  const capabilityResult = useWorkbenchStore((s) => s.capabilityResult);
  const regressionResult = useWorkbenchStore((s) => s.regressionResult);
  const doeDesignType = useWorkbenchStore((s) => s.doeDesignType);
  const doeFactors = useWorkbenchStore((s) => s.doeFactors);
  const rsmResult = useWorkbenchStore((s) => s.rsmResult);
  const multiRsmResult = useWorkbenchStore((s) => s.multiRsmResult);

  const [reportTitle, setReportTitle] = useState(`${projectName} — Diagnostic Audit`);
  const [clientPlantName, setClientPlantName] = useState('Exothermic CSTR Pilot Plant');
  const [unitArea, setUnitArea] = useState('Unit 100 — Reaction & Cooling');
  const [preparedBy, setPreparedBy] = useState('Process Engineering Consultancy');
  const [revision, setRevision] = useState('Rev 1.0');
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<'html' | 'pdf' | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [includeSections, setIncludeSections] = useState({
    executiveSummary: true,
    flowsheetRegistry: true,
    dataQuality: true,
    fddDiagnostics: true,
    spcCapability: true,
    doeRsm: true,
    methodology: true,
  });

  const logoInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const handleLogoFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setLogoError('Only PNG, JPEG, or WebP raster logos are allowed (SVG is blocked for security).');
      return;
    }
    if (file.size > 1.5 * 1024 * 1024) {
      setLogoError('Logo image must be smaller than 1.5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const safe = sanitizeRasterDataUrl(typeof reader.result === 'string' ? reader.result : null);
      if (!safe) {
        setLogoError('Invalid raster image payload.');
        return;
      }
      setLogoError(null);
      setLogoDataUrl(safe);
    };
    reader.readAsDataURL(file);
  };

  const capturePidSnapshot = async (): Promise<string | null> => {
    const el = document.querySelector('.react-flow__viewport')?.parentElement as HTMLElement | null;
    if (!el) return null;
    try {
      const { toPng } = await import('html-to-image');
      const png = await toPng(el, {
        cacheBust: false,
        backgroundColor: '#ffffff',
        pixelRatio: 1.5,
      });
      return sanitizeRasterDataUrl(png);
    } catch {
      return null;
    }
  };

  const buildPayload = async (): Promise<{ config: AuditReportConfig; data: AuditReportData }> => {
    const pidImg = includeSections.flowsheetRegistry ? await capturePidSnapshot() : null;
    const config: AuditReportConfig = {
      reportTitle: reportTitle.trim() || 'ProcSense Diagnostic Audit Report',
      clientPlantName: clientPlantName.trim(),
      unitArea: unitArea.trim(),
      preparedBy: preparedBy.trim(),
      revision: revision.trim() || 'Rev 1.0',
      logoDataUrl,
      pidImageDataUrl: pidImg,
      includeSections,
    };
    const data: AuditReportData = {
      generatedAtIso: new Date().toISOString(),
      nodes,
      edges,
      tagRegistry,
      dataset,
      pcaResult,
      plsResult,
      supervisedResult,
      noiseResult,
      spcResult,
      capabilityResult,
      regressionResult,
      doeDesignType,
      doeFactors,
      rsmResult,
      multiRsmResult,
    };
    return { config, data };
  };

  const handleExportHtml = async () => {
    setExporting('html');
    setStatusMessage(null);
    try {
      const { config, data } = await buildPayload();
      const html = buildAuditReportHtml(config, data);
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeName =
        config.reportTitle.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64) || 'procsense_audit';
      a.href = url;
      a.download = `${safeName}.html`;
      a.click();
      URL.revokeObjectURL(url);
      setStatusMessage('Offline HTML audit report downloaded.');
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to generate HTML report.');
    } finally {
      setExporting(null);
    }
  };

  const handleExportPdf = async () => {
    setExporting('pdf');
    setStatusMessage(null);
    try {
      const { config, data } = await buildPayload();
      await exportAuditReportPdf(config, data);
      setStatusMessage('Branded multi-page PDF audit report downloaded.');
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to generate PDF report.');
    } finally {
      setExporting(null);
    }
  };

  const sectionToggleList: Array<{
    key: keyof AuditReportConfig['includeSections'];
    label: string;
    available: boolean;
  }> = [
    { key: 'executiveSummary', label: '1. Executive Summary KPIs', available: true },
    { key: 'flowsheetRegistry', label: '2. P&ID Flowsheet & Tag/Alarm Registry', available: true },
    { key: 'dataQuality', label: '3. Historian Data Quality & Profiling', available: Boolean(dataset) },
    {
      key: 'fddDiagnostics',
      label: '4. FDD (DPCA, PLS Soft Sensor, Supervised, Noise)',
      available: Boolean(pcaResult || plsResult || supervisedResult || noiseResult),
    },
    {
      key: 'spcCapability',
      label: '5. SPC, Capability & OLS Regression',
      available: Boolean(spcResult || capabilityResult || regressionResult),
    },
    {
      key: 'doeRsm',
      label: '6. DOE & RSM Optimization',
      available: Boolean(rsmResult || multiRsmResult),
    },
    { key: 'methodology', label: '7. Validation & Air-Gap Methodology Appendix', available: true },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="audit-report-modal-title"
    >
      <div className="w-full max-w-xl overflow-hidden rounded-xl border border-piw-borderStrong bg-piw-surface shadow-2xl">
        <div className="flex items-center justify-between border-b border-piw-border px-5 py-3.5">
          <div>
            <h2 id="audit-report-modal-title" className="text-sm font-semibold text-piw-ink">
              Export Branded Diagnostic Audit Report
            </h2>
            <p className="text-[11px] text-piw-inkMuted">
              Client-deliverable offline HTML or multi-page PDF with zero external network dependencies.
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-piw-inkMuted hover:bg-piw-subtle hover:text-piw-ink"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[75vh] space-y-4 overflow-y-auto px-5 py-4 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1 sm:col-span-2">
              <span className="font-medium text-piw-inkMuted">Report Title</span>
              <input
                type="text"
                value={reportTitle}
                onChange={(e) => setReportTitle(e.target.value)}
                className="w-full rounded-lg border border-piw-borderStrong bg-piw-canvas px-2.5 py-1.5 text-xs text-piw-ink"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-piw-inkMuted">Client / Plant Name</span>
              <input
                type="text"
                value={clientPlantName}
                onChange={(e) => setClientPlantName(e.target.value)}
                className="w-full rounded-lg border border-piw-borderStrong bg-piw-canvas px-2.5 py-1.5 text-xs text-piw-ink"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-piw-inkMuted">Unit / Process Area</span>
              <input
                type="text"
                value={unitArea}
                onChange={(e) => setUnitArea(e.target.value)}
                className="w-full rounded-lg border border-piw-borderStrong bg-piw-canvas px-2.5 py-1.5 text-xs text-piw-ink"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-piw-inkMuted">Prepared By (Consultant / Firm)</span>
              <input
                type="text"
                value={preparedBy}
                onChange={(e) => setPreparedBy(e.target.value)}
                className="w-full rounded-lg border border-piw-borderStrong bg-piw-canvas px-2.5 py-1.5 text-xs text-piw-ink"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-piw-inkMuted">Document Revision</span>
              <input
                type="text"
                value={revision}
                onChange={(e) => setRevision(e.target.value)}
                className="w-full rounded-lg border border-piw-borderStrong bg-piw-canvas px-2.5 py-1.5 text-xs text-piw-ink"
              />
            </label>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-piw-border bg-piw-subtle/50 px-3 py-2">
            <div className="flex items-center gap-2.5">
              {logoDataUrl ? (
                <img
                  src={logoDataUrl}
                  alt="Firm logo preview"
                  className="h-8 max-w-[100px] rounded border border-piw-border bg-white object-contain p-0.5"
                />
              ) : (
                <ImagePlus className="h-4 w-4 text-piw-inkMuted" />
              )}
              <div>
                <div className="font-medium text-piw-ink">Consultancy / Plant Logo (Optional)</div>
                <div className="text-[11px] text-piw-inkMuted">PNG, JPEG, or WebP (&lt; 1.5 MB)</div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <input
                ref={logoInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={handleLogoFile}
              />
              <button
                type="button"
                onClick={() => logoInputRef.current?.click()}
                className="rounded-md border border-piw-borderStrong bg-piw-surface px-2.5 py-1 text-[11px] font-medium text-piw-ink hover:bg-piw-subtle"
              >
                {logoDataUrl ? 'Change' : 'Upload Logo'}
              </button>
              {logoDataUrl && (
                <button
                  type="button"
                  onClick={() => setLogoDataUrl(null)}
                  className="rounded-md border border-piw-borderStrong px-2 py-1 text-[11px] text-piw-inkMuted hover:text-piw-ink"
                >
                  Remove
                </button>
              )}
            </div>
          </div>
          {logoError && <p className="text-[11px] text-red-600">{logoError}</p>}

          <div className="space-y-1.5">
            <div className="font-semibold text-piw-ink">Report Sections</div>
            <div className="grid grid-cols-1 gap-1.5 rounded-lg border border-piw-border p-2.5">
              {sectionToggleList.map((item) => (
                <label
                  key={item.key}
                  className="flex items-center justify-between gap-2 text-xs text-piw-ink"
                >
                  <span className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={includeSections[item.key]}
                      onChange={(e) =>
                        setIncludeSections((prev) => ({ ...prev, [item.key]: e.target.checked }))
                      }
                      className="rounded border-piw-borderStrong"
                    />
                    <span>{item.label}</span>
                  </span>
                  <span
                    className={`text-[10px] font-medium ${
                      item.available ? 'text-emerald-700' : 'text-piw-inkMuted'
                    }`}
                  >
                    {item.available ? 'Ready' : 'Skipped (not run)'}
                  </span>
                </label>
              ))}
            </div>
          </div>

          {statusMessage && (
            <div className="rounded-lg border border-piw-accentBorder bg-piw-accentSoft px-3 py-2 text-[11px] text-piw-accent">
              {statusMessage}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-piw-border bg-piw-subtle/40 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-piw-borderStrong bg-piw-surface px-3 py-1.5 text-xs font-medium text-piw-ink hover:bg-piw-subtle"
          >
            Close
          </button>
          <button
            type="button"
            disabled={exporting !== null}
            onClick={handleExportHtml}
            className="inline-flex items-center gap-1.5 rounded-lg border border-piw-borderStrong bg-piw-surface px-3.5 py-1.5 text-xs font-medium text-piw-ink hover:bg-piw-subtle disabled:opacity-50"
          >
            {exporting === 'html' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileCode2 className="h-3.5 w-3.5" />
            )}
            Download Offline HTML
          </button>
          <button
            type="button"
            disabled={exporting !== null}
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 rounded-lg bg-piw-accent px-3.5 py-1.5 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-50"
          >
            {exporting === 'pdf' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileDown className="h-3.5 w-3.5" />
            )}
            Download Branded PDF
          </button>
        </div>
      </div>
    </div>
  );
};
