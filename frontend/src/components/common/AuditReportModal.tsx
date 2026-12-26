import React, { useEffect, useRef, useState } from 'react';
import { FileCode2, FileDown, ImagePlus, Loader2, X } from 'lucide-react';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import {
  buildAuditReportHtml,
  exportAuditReportPdf,
  sanitizeRasterDataUrl,
  type AuditChartSnapshot,
  type AuditReportConfig,
  type AuditReportData,
} from '../../utils/auditReportGenerator';
import { getCachedChartSnapshots } from '../../utils/chartSnapshotCache';
import { exportFlowsheetToVectorSvg } from '../../utils/pidCadExporter';

interface AuditReportModalProps {
  open: boolean;
  onClose: () => void;
}

async function rasterizeSvgToPng(svgText: string, width = 1400, height = 900): Promise<string | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode flowsheet SVG.'));
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    const scale = Math.min((width - 32) / Math.max(1, img.width), (height - 32) / Math.max(1, img.height));
    const drawW = img.width * scale;
    const drawH = img.height * scale;
    ctx.drawImage(img, (width - drawW) / 2, (height - drawH) / 2, drawW, drawH);
    return sanitizeRasterDataUrl(canvas.toDataURL('image/png'));
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const AuditReportModal: React.FC<AuditReportModalProps> = ({ open, onClose }) => {
  const projectName = useWorkbenchStore((s) => s.projectName);
  const sheets = useWorkbenchStore((s) => s.sheets);
  const activeSheetId = useWorkbenchStore((s) => s.activeSheetId);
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
  const companyBranding = useWorkbenchStore((s) => s.companyBranding);

  const activeSheet = sheets.find((s) => s.id === activeSheetId) ?? sheets[0];

  const [reportTitle, setReportTitle] = useState(`${projectName} — Diagnostic Audit`);
  const [clientPlantName, setClientPlantName] = useState(
    activeSheet?.titleBlock.plantName || companyBranding.siteLocation || 'Exothermic CSTR Pilot Plant'
  );
  const [unitArea, setUnitArea] = useState(
    activeSheet?.titleBlock.sheetTitle || 'Unit 100 — Reaction & Cooling'
  );
  const [preparedBy, setPreparedBy] = useState(
    companyBranding.companyName || 'Process Engineering Consultancy'
  );
  const [revision, setRevision] = useState(activeSheet?.titleBlock.revision || 'Rev 1.0');
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(companyBranding.logoDataUrl ?? null);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<'html' | 'pdf' | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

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

  const lastSyncedProjectRef = useRef<string>(
    `${projectName}|${activeSheet?.id ?? ''}|${companyBranding.companyName}|${companyBranding.logoDataUrl ? 'logo' : 'none'}`
  );
  useEffect(() => {
    const sig = `${projectName}|${activeSheet?.id ?? ''}|${companyBranding.companyName}|${companyBranding.logoDataUrl ? 'logo' : 'none'}`;
    if (open && sig !== lastSyncedProjectRef.current) {
      lastSyncedProjectRef.current = sig;
      setReportTitle(`${projectName || 'ProcSense Project'} — Diagnostic Audit`);
      if (activeSheet?.titleBlock.plantName) {
        setClientPlantName(activeSheet.titleBlock.plantName);
      }
      if (activeSheet?.titleBlock.sheetTitle) {
        setUnitArea(activeSheet.titleBlock.sheetTitle);
      }
      if (activeSheet?.titleBlock.revision) {
        setRevision(activeSheet.titleBlock.revision);
      }
      if (companyBranding.companyName) {
        setPreparedBy(companyBranding.companyName);
      }
      if (companyBranding.logoDataUrl) {
        setLogoDataUrl(companyBranding.logoDataUrl);
      }
    }
  }, [open, projectName, activeSheet, companyBranding.companyName, companyBranding.logoDataUrl]);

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
    if (el) {
      try {
        const { toPng } = await import('html-to-image');
        const png = await toPng(el, {
          cacheBust: false,
          backgroundColor: '#ffffff',
          pixelRatio: 1.5,
        });
        const safe = sanitizeRasterDataUrl(png);
        if (safe) return safe;
      } catch {
        // Fall through to off-tab geometric vector-to-PNG fallback
      }
    }
    // Off-tab fallback: render active sheet from pure geometric Vector SVG to PNG
    if (activeSheet) {
      try {
        const svg = exportFlowsheetToVectorSvg(activeSheet, tagRegistry);
        return await rasterizeSvgToPng(svg);
      } catch {
        return null;
      }
    }
    return null;
  };

  const captureChartSnapshots = async (): Promise<AuditChartSnapshot[]> => {
    const byKey = new Map<string, AuditChartSnapshot>();
    for (const snap of getCachedChartSnapshots()) {
      const safe = sanitizeRasterDataUrl(snap.dataUrl);
      if (safe) {
        byKey.set(snap.title.trim().toLowerCase(), { title: snap.title, dataUrl: safe });
      }
    }

    // Also capture any currently mounted Plotly charts fresh from the DOM
    if (typeof document !== 'undefined') {
      const plotNodes = Array.from(document.querySelectorAll('.js-plotly-plot')) as HTMLElement[];
      if (plotNodes.length > 0) {
        try {
          const PlotlyMod = await import('plotly.js-dist-min');
          const Plotly = PlotlyMod.default ?? PlotlyMod;
          let fallbackIdx = 1;
          for (const node of plotNodes.slice(0, 8)) {
            try {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const layoutTitle = (node as any)?._fullLayout?.title?.text;
              const rawTitle =
                typeof layoutTitle === 'string' && layoutTitle.trim() && layoutTitle !== 'Click to enter Plot title'
                  ? layoutTitle.replace(/<[^>]+>/g, '').trim()
                  : `Analytics Chart ${fallbackIdx++}`;
              const dataUrl = await Plotly.toImage(node, {
                format: 'png',
                width: 960,
                height: 460,
                scale: 2,
              });
              const safe = sanitizeRasterDataUrl(dataUrl);
              if (safe) {
                byKey.set(rawTitle.toLowerCase(), { title: rawTitle, dataUrl: safe });
              }
            } catch {
              // Skip unrendered or hidden Plotly container
            }
          }
        } catch {
          // Use cached snapshots only if Plotly import fails
        }
      }
    }

    return Array.from(byKey.values()).slice(0, 10);
  };

  const buildPayload = async (): Promise<{ config: AuditReportConfig; data: AuditReportData }> => {
    const [pidImg, chartSnapshots] = await Promise.all([
      includeSections.flowsheetRegistry ? capturePidSnapshot() : Promise.resolve(null),
      captureChartSnapshots(),
    ]);
    const config: AuditReportConfig = {
      reportTitle: reportTitle.trim() || 'ProcSense Diagnostic Audit Report',
      clientPlantName: clientPlantName.trim(),
      unitArea: unitArea.trim(),
      preparedBy: preparedBy.trim(),
      revision: revision.trim() || 'Rev 1.0',
      logoDataUrl,
      pidImageDataUrl: pidImg,
      chartSnapshots,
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
