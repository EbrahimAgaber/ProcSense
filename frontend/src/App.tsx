import React, { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { api } from './api/client';
import { AuditReportModal } from './components/common/AuditReportModal';
import { AuditTourBar } from './components/common/AuditTourBar';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { KeyboardShortcutsModal } from './components/common/KeyboardShortcutsModal';
import { ProjectLibraryModal } from './components/common/ProjectLibraryModal';
import { QuickStartModal } from './components/common/QuickStartModal';
import { StartHomeView } from './components/home/StartHomeView';
import { PIDStudio } from './components/pid/PIDStudio';
import { LiveMonitorDrawer } from './components/replay/LiveMonitorDrawer';
import { LiveReplayBar } from './components/replay/LiveReplayBar';
import { WorkbenchRibbon } from './components/ribbon/WorkbenchRibbon';
import { useWorkbenchStore } from './store/useWorkbenchStore';
import type { ActiveModule } from './types';
import type { DesktopOpenProjectResult } from './types/desktop';
import { FONT_STACK_MAP } from './utils/appearance';
import type { ShortcutActionId } from './utils/keyboardShortcuts';
import { openDesktopProjectPayload, saveDesktopProjectFile } from './utils/projectFileIo';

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
  const createBlankProject = useWorkbenchStore((s) => s.createBlankProject);
  const projectName = useWorkbenchStore((s) => s.projectName);
  const activeFilePath = useWorkbenchStore((s) => s.activeFilePath);
  const isDirty = useWorkbenchStore((s) => s.isDirty);
  const fontFamily = useWorkbenchStore((s) => s.appearance.fontFamily);
  const fontSize = useWorkbenchStore((s) => s.appearance.fontSize);
  const density = useWorkbenchStore((s) => s.appearance.density);

  const isDesktop = typeof window !== 'undefined' && Boolean(window.procsenseDesktop?.isDesktop);

  const [appView, setAppView] = useState<'home' | 'workbench'>('home');
  const [hasEnteredWorkbench, setHasEnteredWorkbench] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [projectLibraryOpen, setProjectLibraryOpen] = useState(false);
  const [quickStartOpen, setQuickStartOpen] = useState(false);
  const [shortcutsModalOpen, setShortcutsModalOpen] = useState(false);
  const [tourActive, setTourActive] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [showWelcomeStrip, setShowWelcomeStrip] = useState<boolean>(() => {
    if (typeof window !== 'undefined' && window.procsenseDesktop?.isDesktop) {
      return false;
    }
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

  // Warm up local API health check without injecting CSTR demo data onto a clean start
  useEffect(() => {
    api.health().catch(() => {
      // Handled per-action when user triggers API requests
    });
  }, []);

  // Hydrate heavy PDF/Image underlays from IndexedDB on startup
  useEffect(() => {
    void useWorkbenchStore.getState().hydrateUnderlays();
  }, []);

  const handleDesktopOpenPayload = useCallback(
    async (payload: DesktopOpenProjectResult) => {
      try {
        const opened = await openDesktopProjectPayload(payload);
        setHasEnteredWorkbench(true);
        setAppView('workbench');
        handleNotify(
          'ok',
          `Opened "${opened.projectName}" from ${opened.filePath}${opened.rowCount > 0 ? ` (${opened.rowCount.toLocaleString()} rows)` : ''}.`
        );
      } catch (err) {
        handleNotify(
          'err',
          err instanceof Error ? err.message : 'Failed to open .procsense project file.'
        );
      }
    },
    [handleNotify]
  );

  const handleDesktopOpenDialog = useCallback(async () => {
    const bridge = window.procsenseDesktop;
    if (!bridge?.isDesktop) {
      setProjectLibraryOpen(true);
      return;
    }
    try {
      const dialogRes = await bridge.openProjectDialog();
      if (!dialogRes) return;
      await handleDesktopOpenPayload(dialogRes);
    } catch (err) {
      handleNotify(
        'err',
        err instanceof Error ? err.message : 'Failed to open .procsense project file.'
      );
    }
  }, [handleDesktopOpenPayload, handleNotify]);

  const handleDesktopQuickSave = useCallback(
    async (saveAs: boolean, closeAfter = false) => {
      const bridge = window.procsenseDesktop;
      if (!bridge?.isDesktop) {
        setProjectLibraryOpen(true);
        return;
      }
      try {
        const res = await saveDesktopProjectFile({ saveAs });
        if (res.saved && res.filePath) {
          handleNotify('ok', `Saved "${res.projectName}" to ${res.filePath}.`);
          if (closeAfter) {
            bridge.confirmCloseAfterSave();
          }
        }
      } catch (err) {
        handleNotify(
          'err',
          err instanceof Error ? err.message : 'Failed to save .procsense project file.'
        );
      }
    },
    [handleNotify]
  );

  // Sync native desktop window title + unsaved-changes dirty flag (or browser tab title)
  useEffect(() => {
    if (isDesktop) {
      window.procsenseDesktop?.setDocumentState({
        projectName,
        filePath: activeFilePath,
        isDirty,
      });
    } else {
      const baseTitle = 'ProcSense — P&ID · Worksheet · FDD · SPC & Stats · DOE & RSM';
      document.title = isDirty ? `*${projectName || 'Untitled'} — ProcSense` : baseTitle;
    }
  }, [isDesktop, projectName, activeFilePath, isDirty]);

  // Handle OS double-clicked .procsense files at startup and while running (single-instance / macOS open-file)
  useEffect(() => {
    const bridge = window.procsenseDesktop;
    if (!bridge?.isDesktop) return;
    let cancelled = false;
    void bridge
      .consumePendingOpenFile()
      .then((pending) => {
        if (!cancelled && pending) {
          void handleDesktopOpenPayload(pending);
        }
      })
      .catch(() => {
        // Ignore pending file lookup failures on startup
      });
    const unsubscribe = bridge.onOpenProjectFile((payload) => {
      void handleDesktopOpenPayload(payload);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [handleDesktopOpenPayload]);

  // Electron native menu IPC subscription
  useEffect(() => {
    const unsubscribe = window.procsenseDesktop?.onMenuAction((action) => {
      const isTextFocused = () => {
        const el = document.activeElement as HTMLElement | null;
        const tag = el?.tagName ?? '';
        return tag === 'INPUT' || tag === 'TEXTAREA' || Boolean(el?.isContentEditable);
      };
      switch (action) {
        case 'file:home':
          setAppView('home');
          break;
        case 'file:new-blank':
          createBlankProject({
            name: 'Untitled P&ID Flowsheet',
            discipline: 'pid',
            initialModule: 'pid',
          });
          setHasEnteredWorkbench(true);
          setAppView('workbench');
          break;
        case 'nav:pid':
          setHasEnteredWorkbench(true);
          setAppView('workbench');
          setActiveModule('pid');
          break;
        case 'nav:worksheet':
          setHasEnteredWorkbench(true);
          setAppView('workbench');
          setActiveModule('worksheet');
          break;
        case 'nav:fdd':
          setHasEnteredWorkbench(true);
          setAppView('workbench');
          setActiveModule('fdd');
          break;
        case 'nav:stats':
          setHasEnteredWorkbench(true);
          setAppView('workbench');
          setActiveModule('stats');
          break;
        case 'nav:doe':
          setHasEnteredWorkbench(true);
          setAppView('workbench');
          setActiveModule('doe');
          break;
        case 'file:open-project':
          void handleDesktopOpenDialog();
          break;
        case 'file:save-project':
          void handleDesktopQuickSave(false);
          break;
        case 'file:save-project-as':
          void handleDesktopQuickSave(true);
          break;
        case 'file:save-and-close':
          void handleDesktopQuickSave(false, true);
          break;
        case 'file:project-library':
          setProjectLibraryOpen(true);
          break;
        case 'file:export-report':
          setReportModalOpen(true);
          break;
        case 'edit:undo':
          if (isTextFocused()) {
            document.execCommand('undo');
          } else {
            const st = useWorkbenchStore.getState();
            if (st.activeModule === 'pid' || st.splitView) st.undo();
          }
          break;
        case 'edit:redo':
          if (isTextFocused()) {
            document.execCommand('redo');
          } else {
            const st = useWorkbenchStore.getState();
            if (st.activeModule === 'pid' || st.splitView) st.redo();
          }
          break;
        case 'help:shortcuts':
          setShortcutsModalOpen((prev) => !prev);
          break;
        default:
          break;
      }
    });
    return () => {
      unsubscribe?.();
    };
  }, [setActiveModule, createBlankProject, handleDesktopOpenDialog, handleDesktopQuickSave]);

  const executeShortcutAction = useCallback(
    (actionId: ShortcutActionId) => {
      switch (actionId) {
        case 'file:home':
          setAppView('home');
          break;
        case 'file:new-blank':
          createBlankProject({
            name: 'Untitled P&ID Flowsheet',
            discipline: 'pid',
            initialModule: 'pid',
          });
          setHasEnteredWorkbench(true);
          setAppView('workbench');
          break;
        case 'file:open-project':
          void handleDesktopOpenDialog();
          break;
        case 'file:save-project':
          void handleDesktopQuickSave(false);
          break;
        case 'file:save-project-as':
          void handleDesktopQuickSave(true);
          break;
        case 'file:project-library':
          setProjectLibraryOpen(true);
          break;
        case 'file:export-report':
          setHasEnteredWorkbench(true);
          setAppView('workbench');
          setReportModalOpen(true);
          break;
        case 'nav:pid':
          setHasEnteredWorkbench(true);
          setAppView('workbench');
          setActiveModule('pid');
          break;
        case 'nav:worksheet':
          setHasEnteredWorkbench(true);
          setAppView('workbench');
          setActiveModule('worksheet');
          break;
        case 'nav:fdd':
          setHasEnteredWorkbench(true);
          setAppView('workbench');
          setActiveModule('fdd');
          break;
        case 'nav:stats':
          setHasEnteredWorkbench(true);
          setAppView('workbench');
          setActiveModule('stats');
          break;
        case 'nav:doe':
          setHasEnteredWorkbench(true);
          setAppView('workbench');
          setActiveModule('doe');
          break;
        case 'edit:undo': {
          const st = useWorkbenchStore.getState();
          st.undo();
          break;
        }
        case 'edit:redo': {
          const st = useWorkbenchStore.getState();
          st.redo();
          break;
        }
        case 'replay:toggle': {
          const st = useWorkbenchStore.getState();
          if (st.replayRows.length > 0) {
            st.setIsPlaying(!st.isPlaying);
          } else {
            handleNotify('err', 'Load a historian dataset first to use Live Replay.');
          }
          break;
        }
        case 'view:toggle-ribbon': {
          const st = useWorkbenchStore.getState();
          st.setAppearance({ ribbonCollapsed: !st.appearance.ribbonCollapsed });
          break;
        }
      }
    },
    [createBlankProject, handleDesktopOpenDialog, handleDesktopQuickSave, setActiveModule, handleNotify]
  );

  // Synchronize Ribbon Appearance CSS variables onto documentElement
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--procsense-font-family', FONT_STACK_MAP[fontFamily] ?? FONT_STACK_MAP.jakarta);
    root.style.setProperty('--procsense-font-size', `${fontSize}px`);
    root.style.setProperty('--procsense-ui-scale', (fontSize / 12).toFixed(3));
    root.dataset.density = density;
  }, [fontFamily, fontSize, density]);

  // Global desktop keyboard shortcuts (Ctrl+1..5, Ctrl+O, Ctrl+S, Ctrl+Shift+E, Ctrl+F1, Ctrl+Z/Y in P&ID, Space replay)
  useEffect(() => {
    const moduleOrder: ActiveModule[] = ['pid', 'worksheet', 'fdd', 'stats', 'doe'];
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName ?? '';
      const isTextInput =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        Boolean(target?.isContentEditable);

      if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key === 'F1') {
        e.preventDefault();
        setShortcutsModalOpen((prev) => !prev);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        if (e.key === 'F1') {
          e.preventDefault();
          const st = useWorkbenchStore.getState();
          st.setAppearance({ ribbonCollapsed: !st.appearance.ribbonCollapsed });
          return;
        }

        const key = e.key.toLowerCase();
        if (e.shiftKey && key === 'e') {
          e.preventDefault();
          setReportModalOpen(true);
          return;
        }
        if (e.shiftKey && key === 'h') {
          e.preventDefault();
          setAppView('home');
          return;
        }
        if (e.shiftKey && key === 'l') {
          e.preventDefault();
          setProjectLibraryOpen(true);
          return;
        }
        if (!isTextInput && key === 'z') {
          const st = useWorkbenchStore.getState();
          if (st.activeModule === 'pid' || st.splitView) {
            e.preventDefault();
            if (e.shiftKey) {
              st.redo();
            } else {
              st.undo();
            }
          }
          return;
        }
        if (!isTextInput && e.ctrlKey && !e.shiftKey && key === 'y') {
          const st = useWorkbenchStore.getState();
          if (st.activeModule === 'pid' || st.splitView) {
            e.preventDefault();
            st.redo();
          }
          return;
        }

        if (e.shiftKey && key === 's') {
          e.preventDefault();
          if (isDesktop) {
            void handleDesktopQuickSave(true);
          } else {
            setProjectLibraryOpen(true);
          }
          return;
        }

        if (!e.shiftKey) {
          if (key >= '1' && key <= '5') {
            e.preventDefault();
            setActiveModule(moduleOrder[Number(key) - 1]);
            return;
          }
          if (key === 'n') {
            e.preventDefault();
            createBlankProject({
              name: 'Untitled P&ID Flowsheet',
              discipline: 'pid',
              initialModule: 'pid',
            });
            setHasEnteredWorkbench(true);
            setAppView('workbench');
            return;
          }
          if (key === 'o') {
            e.preventDefault();
            if (isDesktop) {
              void handleDesktopOpenDialog();
            } else {
              setProjectLibraryOpen(true);
            }
            return;
          }
          if (key === 's') {
            e.preventDefault();
            if (isDesktop) {
              void handleDesktopQuickSave(false);
            } else {
              setProjectLibraryOpen(true);
            }
            return;
          }
        }
      }

      if (
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        (e.code === 'Space' || e.key === ' ') &&
        !isTextInput &&
        tag !== 'BUTTON' &&
        tag !== 'A'
      ) {
        const st = useWorkbenchStore.getState();
        if (st.replayRows.length > 0) {
          e.preventDefault();
          st.setIsPlaying(!st.isPlaying);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [setActiveModule, createBlankProject, isDesktop, handleDesktopOpenDialog, handleDesktopQuickSave]);

  // Unsaved-changes beforeunload guard for web browsers (in Electron desktop, closing X exits cleanly)
  useEffect(() => {
    if (isDesktop) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      const st = useWorkbenchStore.getState();
      const hasCustomDataset = st.dataset !== null && st.dataset.dataset_id !== 'sample_cstr_v1';
      if (st.isDirty || hasCustomDataset) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDesktop]);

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

  if (appView === 'home') {
    return (
      <>
        <StartHomeView
          canResume={hasEnteredWorkbench}
          onEnterWorkbench={() => {
            setHasEnteredWorkbench(true);
            setAppView('workbench');
          }}
          onStartTour={() => {
            dismissWelcomeStrip();
            setHasEnteredWorkbench(true);
            setAppView('workbench');
            setTourActive(true);
          }}
          onNotify={handleNotify}
        />
        <ProjectLibraryModal
          open={projectLibraryOpen}
          onClose={() => setProjectLibraryOpen(false)}
          onNotify={(kind, text) => {
            handleNotify(kind, text);
            if (kind === 'ok') {
              setHasEnteredWorkbench(true);
              setAppView('workbench');
            }
          }}
        />
        <KeyboardShortcutsModal
          open={shortcutsModalOpen}
          onClose={() => setShortcutsModalOpen(false)}
          onRunAction={executeShortcutAction}
        />
      </>
    );
  }

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-piw-canvas text-piw-ink">
      {/* EdrawMax-Style 3-Band Engineering Command Ribbon */}
      <WorkbenchRibbon
        onGoHome={() => setAppView('home')}
        onOpenProjects={() => setProjectLibraryOpen(true)}
        onOpenAuditReport={() => setReportModalOpen(true)}
        onOpenQuickStart={() => setQuickStartOpen(true)}
        onOpenShortcuts={() => setShortcutsModalOpen(true)}
        onNotify={handleNotify}
      />

      {/* Non-intrusive Quick-Start & 60-Second Tour Strip (hidden in Desktop Electron app) */}
      {!isDesktop && showWelcomeStrip && !banner && !tourActive && (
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

      {/* Phase 3 Live Equipment Monitor & ISA-18.2 Alarm Drawer */}
      <LiveMonitorDrawer onNotify={handleNotify} />

      {/* Bottom Live P&ID Replay / Live Monitor Bar */}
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
      <KeyboardShortcutsModal
        open={shortcutsModalOpen}
        onClose={() => setShortcutsModalOpen(false)}
        onRunAction={executeShortcutAction}
      />
    </div>
  );
};

export default App;
