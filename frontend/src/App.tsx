import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { Columns2, Compass, FileText, FolderOpen, Loader2, X } from 'lucide-react';
import { api } from './api/client';
import { AuditReportModal } from './components/common/AuditReportModal';
import { AuditTourBar } from './components/common/AuditTourBar';
import { BrandLockup } from './components/common/BrandLogo';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { ProjectLibraryModal } from './components/common/ProjectLibraryModal';
import { QuickStartModal } from './components/common/QuickStartModal';
import { PIDStudio } from './components/pid/PIDStudio';
import { LiveReplayBar } from './components/replay/LiveReplayBar';
import { useWorkbenchStore } from './store/useWorkbenchStore';
import type { ActiveModule } from './types';

const WorksheetView = lazy(() =>
  import('./components/worksheet/WorksheetView').then((m) => ({ default: m.WorksheetView }))
);
const FDDLabView = lazy(() =>
  import('./components/fdd/FDDLabView').then((m) => ({ default: m.FDDLabView }))
);
const SPCStatsView = lazy(() =>
  import('./components/stats/SPCStatsView').then((m) => ({ default: m.SPCStatsView }))
);
const DOERSMView = lazy(() =>
  import('./components/doe/DOERSMView').then((m) => ({ default: m.DOERSMView }))
);

const QUICKSTART_DISMISSED_KEY = 'procsense-quickstart-strip-dismissed-v1';

const ModuleLoadingFallback: React.FC<{ label: string }> = ({ label }) => (
  <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 bg-piw-canvas text-xs text-piw-inkMuted">
    <Loader2 className="h-5 w-5 animate-spin text-piw-accent" />
    <span>Loading {label}…</span>
  </div>
);

const NAV_ITEMS: Array<{
  id: ActiveModule;
  label: string;
}> = [
  { id: 'pid', label: 'P&ID Studio' },
  { id: 'worksheet', label: 'Worksheet' },
  { id: 'fdd', label: 'FDD Lab' },
  { id: 'stats', label: 'SPC & Stats' },
  { id: 'doe', label: 'DOE & RSM' },
];

export const App: React.FC = () => {
  const activeModule = useWorkbenchStore((s) => s.activeModule);
  const setActiveModule = useWorkbenchStore((s) => s.setActiveModule);
  const splitView = useWorkbenchStore((s) => s.splitView);
  const setSplitView = useWorkbenchStore((s) => s.setSplitView);
  const setDataset = useWorkbenchStore((s) => s.setDataset);
  const autoMapColumns = useWorkbenchStore((s) => s.autoMapColumns);

  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [projectLibraryOpen, setProjectLibraryOpen] = useState(false);
  const [quickStartOpen, setQuickStartOpen] = useState(false);
  const [tourActive, setTourActive] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [showWelcomeStrip, setShowWelcomeStrip] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(QUICKSTART_DISMISSED_KEY) !== '1';
    } catch {
      return true;
    }
  });

  const handleNotify = useCallback((kind: 'ok' | 'err', text: string) => {
    setBanner({ kind, text });
  }, []);

  const dismissWelcomeStrip = () => {
    setShowWelcomeStrip(false);
    try {
      window.localStorage.setItem(QUICKSTART_DISMISSED_KEY, '1');
    } catch {
      // ignore storage restrictions
    }
  };

  useEffect(() => {
    let mounted = true;
    api
      .health()
      .then(async () => {
        if (!mounted) return;
        if (!useWorkbenchStore.getState().dataset) {
          try {
            const info = await api.loadSampleCstr();
            const rowsRes = await api.getDatasetRows(info.dataset_id, 0, Math.min(info.rows, 5000));
            if (mounted && !useWorkbenchStore.getState().dataset) {
              setDataset(info, rowsRes.rows);
              autoMapColumns();
            }
          } catch {
            // Optional auto-load when user uploads their own file
          }
        }
      })
      .catch(() => {
        // Handled per-action when user triggers API requests
      });
    return () => {
      mounted = false;
    };
  }, [setDataset, autoMapColumns]);

  const activeModuleLabel = NAV_ITEMS.find((n) => n.id === activeModule)?.label ?? 'Module';

  const renderPrimaryPane = () => {
    switch (activeModule) {
      case 'pid':
        return <PIDStudio />;
      case 'worksheet':
        return (
          <Suspense fallback={<ModuleLoadingFallback label="Worksheet" />}>
            <WorksheetView />
          </Suspense>
        );
      case 'fdd':
        return (
          <Suspense fallback={<ModuleLoadingFallback label="FDD Lab" />}>
            <FDDLabView />
          </Suspense>
        );
      case 'stats':
        return (
          <Suspense fallback={<ModuleLoadingFallback label="SPC & Stats" />}>
            <SPCStatsView />
          </Suspense>
        );
      case 'doe':
        return (
          <Suspense fallback={<ModuleLoadingFallback label="DOE & RSM" />}>
            <DOERSMView />
          </Suspense>
        );
    }
  };

  const splitDisabled = activeModule === 'pid';

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-piw-canvas text-piw-ink">
      {/* Three-Zone Top Navigation Bar */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-piw-border bg-piw-surface px-5">
        {/* Zone 1: Brand Lockup */}
        <BrandLockup />

        {/* Zone 2: Clean Single-Line Text Navigation */}
        <nav aria-label="Primary modules" className="flex h-full items-center gap-6 overflow-x-auto">
          {NAV_ITEMS.map(({ id, label }) => {
            const active = activeModule === id;
            return (
              <button
                key={id}
                onClick={() => setActiveModule(id)}
                aria-current={active ? 'page' : undefined}
                className={`relative flex h-full items-center text-[13px] transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'font-semibold text-piw-ink'
                    : 'font-medium text-piw-inkMuted hover:text-piw-ink'
                }`}
              >
                {label}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[2px] bg-piw-accent"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Quick Start, Saved Project Library, Branded Report & Split P&ID */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setQuickStartOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-piw-accentBorder bg-piw-accentSoft px-2.5 py-1.5 text-xs font-semibold text-piw-accent transition-colors hover:bg-blue-100 whitespace-nowrap shrink-0"
            title="Switch benchmark scenarios or start the 60-second consultancy audit tour"
          >
            <Compass className="h-3.5 w-3.5" />
            Quick Start
          </button>
          <button
            type="button"
            onClick={() => setProjectLibraryOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-piw-borderStrong bg-piw-surface px-2.5 py-1.5 text-xs font-medium text-piw-ink transition-colors hover:bg-piw-subtle whitespace-nowrap shrink-0"
            title="Open air-gapped saved project library (.procsense.json)"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            Projects
          </button>
          <button
            type="button"
            onClick={() => setReportModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-piw-borderStrong bg-piw-surface px-2.5 py-1.5 text-xs font-medium text-piw-ink transition-colors hover:bg-piw-subtle whitespace-nowrap shrink-0"
            title="Export branded client-deliverable HTML / PDF diagnostic audit report"
          >
            <FileText className="h-3.5 w-3.5" />
            Audit Report
          </button>
          <button
            onClick={() => setSplitView(!splitView)}
            disabled={splitDisabled}
            aria-pressed={splitView && !splitDisabled}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:cursor-not-allowed disabled:opacity-45 ${
              splitView && !splitDisabled
                ? 'border-piw-accentBorder bg-piw-accentSoft text-piw-accent'
                : 'border-piw-borderStrong bg-piw-surface text-piw-ink hover:bg-piw-subtle'
            }`}
            title={
              splitDisabled
                ? 'Switch to Worksheet, FDD Lab, SPC & Stats, or DOE & RSM to dock P&ID side-by-side'
                : 'Dock P&ID canvas side-by-side with the active module'
            }
          >
            <Columns2 className="h-3.5 w-3.5" />
            Split P&amp;ID
          </button>
        </div>
      </header>

      {/* Non-intrusive Quick-Start & 60-Second Tour Strip */}
      {showWelcomeStrip && !banner && !tourActive && (
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-blue-200/80 bg-blue-50/70 px-5 py-1.5 text-[11.5px] text-slate-700">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-piw-accent">Consultancy Evaluator?</span>
            <span>
              Click any P&amp;ID sensor (e.g. <span className="font-mono font-semibold">TT-101</span>) for its inline Trend &amp; SPC drawer, pick a benchmark scenario, or take the 60-second audit tour.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                dismissWelcomeStrip();
                setTourActive(true);
              }}
              className="rounded-md bg-piw-accent px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-blue-700"
            >
              Start 60s Tour
            </button>
            <button
              type="button"
              onClick={() => {
                dismissWelcomeStrip();
                setQuickStartOpen(true);
              }}
              className="rounded-md border border-blue-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-piw-accent hover:bg-blue-50"
            >
              Benchmarks
            </button>
            <button
              type="button"
              onClick={dismissWelcomeStrip}
              aria-label="Dismiss welcome tip"
              className="rounded p-0.5 text-slate-400 hover:bg-black/5 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {banner && (
        <div
          className={`flex shrink-0 items-center justify-between border-b px-5 py-1.5 text-xs ${
            banner.kind === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="rounded p-0.5 hover:bg-black/5"
            aria-label="Dismiss notification"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main Workspace */}
      <main className="flex flex-1 overflow-hidden">
        {splitView && activeModule !== 'pid' ? (
          <div className="grid h-full w-full grid-cols-1 grid-rows-2 lg:grid-cols-2 lg:grid-rows-1">
            <div className="min-h-0 overflow-hidden border-b border-piw-border lg:border-b-0 lg:border-r">
              <ErrorBoundary scope="P&ID Studio">
                <PIDStudio compact />
              </ErrorBoundary>
            </div>
            <div className="min-h-0 overflow-hidden">
              <ErrorBoundary key={activeModule} scope={activeModuleLabel}>
                {renderPrimaryPane()}
              </ErrorBoundary>
            </div>
          </div>
        ) : (
          <div className="h-full w-full overflow-hidden">
            <ErrorBoundary key={activeModule} scope={activeModuleLabel}>
              {renderPrimaryPane()}
            </ErrorBoundary>
          </div>
        )}
      </main>

      {/* Bottom Live P&ID Replay Bar */}
      <LiveReplayBar />

      {/* Guided 60-Second Consultancy Audit Tour */}
      <AuditTourBar
        active={tourActive}
        onClose={() => setTourActive(false)}
        onOpenReportModal={() => setReportModalOpen(true)}
        onNotify={handleNotify}
      />

      {/* Modals */}
      <QuickStartModal
        open={quickStartOpen}
        onClose={() => setQuickStartOpen(false)}
        onStartTour={() => {
          dismissWelcomeStrip();
          setTourActive(true);
        }}
        onNotify={handleNotify}
      />
      <ProjectLibraryModal
        open={projectLibraryOpen}
        onClose={() => setProjectLibraryOpen(false)}
        onNotify={handleNotify}
      />
      <AuditReportModal open={reportModalOpen} onClose={() => setReportModalOpen(false)} />
    </div>
  );
};

export default App;
