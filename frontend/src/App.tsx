import React, { Suspense, lazy, useEffect } from 'react';
import { Columns2, Loader2 } from 'lucide-react';
import { api } from './api/client';
import { BrandLockup } from './components/common/BrandLogo';
import { ErrorBoundary } from './components/common/ErrorBoundary';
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
      <header className="flex h-14 shrink-0 items-center justify-between gap-8 border-b border-piw-border bg-piw-surface px-5">
        {/* Zone 1: Brand Lockup */}
        <BrandLockup />

        {/* Zone 2: Clean Single-Line Text Navigation */}
        <nav aria-label="Primary modules" className="flex h-full items-center gap-7 overflow-x-auto">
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

        {/* Zone 3: Single Primary Workspace Action */}
        <div className="flex items-center shrink-0">
          <button
            onClick={() => setSplitView(!splitView)}
            disabled={splitDisabled}
            aria-pressed={splitView && !splitDisabled}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:cursor-not-allowed disabled:opacity-45 ${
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
    </div>
  );
};

export default App;
