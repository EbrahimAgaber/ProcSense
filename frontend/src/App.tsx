import React, { useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Columns2,
  Cpu,
  FlaskConical,
  Network,
  Table2,
} from 'lucide-react';
import { api } from './api/client';
import { FDDLabView } from './components/fdd/FDDLabView';
import { PIDStudio } from './components/pid/PIDStudio';
import { LiveReplayBar } from './components/replay/LiveReplayBar';
import { WorksheetView } from './components/worksheet/WorksheetView';
import { useWorkbenchStore } from './store/useWorkbenchStore';
import type { ActiveModule } from './types';

const NAV_ITEMS: Array<{
  id: ActiveModule;
  label: string;
  phase: string;
  icon: React.ComponentType<{ className?: string }>;
  ready: boolean;
}> = [
  { id: 'pid', label: 'P&ID Studio', phase: 'Phase 1', icon: Network, ready: true },
  { id: 'worksheet', label: 'Worksheet', phase: 'Phase 1', icon: Table2, ready: true },
  { id: 'fdd', label: 'FDD Lab', phase: 'Phase 2', icon: Cpu, ready: true },
  { id: 'stats', label: 'SPC & Stats', phase: 'Phase 3', icon: BarChart3, ready: false },
  { id: 'doe', label: 'DOE & RSM', phase: 'Phase 4', icon: FlaskConical, ready: false },
];

export const App: React.FC = () => {
  const activeModule = useWorkbenchStore((s) => s.activeModule);
  const setActiveModule = useWorkbenchStore((s) => s.setActiveModule);
  const splitView = useWorkbenchStore((s) => s.splitView);
  const setSplitView = useWorkbenchStore((s) => s.setSplitView);
  const dataset = useWorkbenchStore((s) => s.dataset);
  const setDataset = useWorkbenchStore((s) => s.setDataset);
  const autoMapColumns = useWorkbenchStore((s) => s.autoMapColumns);

  const [apiOnline, setApiOnline] = useState<boolean | null>(null);

  useEffect(() => {
    let mounted = true;
    api
      .health()
      .then(async () => {
        if (!mounted) return;
        setApiOnline(true);
        // Auto-load sample CSTR dataset on first boot so Live P&ID Replay works immediately
        if (!useWorkbenchStore.getState().dataset) {
          try {
            const info = await api.loadSampleCstr();
            const rowsRes = await api.getDatasetRows(info.dataset_id, 0, Math.min(info.rows, 5000));
            if (mounted) {
              setDataset(info, rowsRes.rows);
              autoMapColumns();
            }
          } catch {
            // Sample optional if user prefers manual upload
          }
        }
      })
      .catch(() => {
        if (mounted) setApiOnline(false);
      });
    return () => {
      mounted = false;
    };
  }, [setDataset, autoMapColumns]);

  const renderPrimaryPane = () => {
    switch (activeModule) {
      case 'pid':
        return <PIDStudio />;
      case 'worksheet':
        return <WorksheetView />;
      case 'fdd':
        return <FDDLabView />;
      case 'stats':
      case 'doe':
        return (
          <div className="flex h-full flex-col items-center justify-center bg-dcs-bg p-8 text-center">
            <div className="max-w-md rounded-2xl border border-dcs-border bg-dcs-surface p-8">
              <Activity className="mx-auto mb-3 h-10 w-10 text-sky-400" />
              <h2 className="text-base font-semibold text-slate-100">
                {activeModule === 'stats' ? 'Phase 3: Minitab Core (SPC, Capability & Regression)' : 'Phase 4: DOE & Response Surface Methodology (RSM)'}
              </h2>
              <p className="mt-2 text-xs text-slate-400">
                The shared Tag Registry, Worksheet Grid, and FastAPI backend are already wired for this module.
                Ready to build next once you verify Phase 1 + Phase 2!
              </p>
            </div>
          </div>
        );
    }
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-dcs-bg text-slate-100">
      {/* Top Application Header */}
      <header className="flex h-11 shrink-0 items-center justify-between border-b border-dcs-border bg-dcs-surface px-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-500/20 ring-1 ring-sky-400/50">
            <Network className="h-4 w-4 text-sky-400" />
          </div>
          <div>
            <div className="text-xs font-bold tracking-wide text-slate-100">
              PROCESS INTELLIGENCE WORKBENCH
            </div>
            <div className="text-[10px] text-slate-400">
              Interactive P&amp;ID · Data Worksheet · ML Fault Detection &amp; Diagnosis
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {dataset && (
            <span className="hidden rounded-md border border-dcs-border bg-dcs-panel px-2 py-0.5 font-mono text-[10px] text-slate-300 md:inline">
              Active Data: {dataset.filename}
            </span>
          )}

          <button
            onClick={() => setSplitView(!splitView)}
            className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-semibold transition ${
              splitView
                ? 'border-sky-400 bg-sky-500/20 text-sky-300'
                : 'border-dcs-border bg-dcs-panel text-slate-300 hover:border-sky-400'
            }`}
            title="Dock P&ID Canvas side-by-side with Worksheet or FDD Lab"
          >
            <Columns2 className="h-3.5 w-3.5" />
            Split P&amp;ID View
          </button>

          <div className="flex items-center gap-1.5 rounded-full border border-dcs-border bg-dcs-bg px-2.5 py-0.5 font-mono text-[10px]">
            <span
              className={`h-2 w-2 rounded-full ${
                apiOnline === true
                  ? 'bg-emerald-400 shadow-[0_0_8px_#10b981]'
                  : apiOnline === false
                    ? 'bg-red-500'
                    : 'bg-amber-400'
              }`}
            />
            <span className="text-slate-300">
              {apiOnline === true ? 'FastAPI Online' : apiOnline === false ? 'API Offline' : 'Connecting...'}
            </span>
          </div>
        </div>
      </header>

      {/* Middle Body: Left Nav Rail + Workspace */}
      <div className="flex flex-1 overflow-hidden">
        {/* Module Navigation Rail */}
        <nav className="flex w-16 shrink-0 flex-col items-center gap-2 border-r border-dcs-border bg-dcs-surface py-3">
          {NAV_ITEMS.map(({ id, label, phase, icon: Icon, ready }) => {
            const active = activeModule === id;
            return (
              <button
                key={id}
                onClick={() => setActiveModule(id)}
                title={`${label} (${phase})`}
                className={`group relative flex w-12 flex-col items-center gap-1 rounded-xl py-2 text-[9px] font-semibold transition ${
                  active
                    ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/60'
                    : ready
                      ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                      : 'text-slate-600 hover:bg-slate-800/50 hover:text-slate-400'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span className="leading-none">{label.split(' ')[0]}</span>
                {!ready && (
                  <span className="rounded bg-slate-800 px-1 text-[7px] text-slate-500">Next</span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Main Workspace (Single or Split-View) */}
        <main className="flex flex-1 overflow-hidden">
          {splitView && activeModule !== 'pid' ? (
            <div className="grid h-full w-full grid-cols-1 lg:grid-cols-2">
              <div className="h-full overflow-hidden border-r border-dcs-border">
                <PIDStudio compact />
              </div>
              <div className="h-full overflow-hidden">{renderPrimaryPane()}</div>
            </div>
          ) : (
            <div className="h-full w-full overflow-hidden">{renderPrimaryPane()}</div>
          )}
        </main>
      </div>

      {/* Bottom Live P&ID Replay Bar */}
      <LiveReplayBar />
    </div>
  );
};

export default App;
