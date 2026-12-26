import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  Download,
  FolderOpen,
  HardDrive,
  Loader2,
  RefreshCw,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../../api/client';
import { useWorkbenchStore } from '../../store/useWorkbenchStore';
import type { ProjectListItem } from '../../types';
import { ConfirmDialog } from './ConfirmDialog';

interface ProjectLibraryModalProps {
  open: boolean;
  onClose: () => void;
  onNotify: (kind: 'ok' | 'err', text: string) => void;
}

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to encode project snapshot.'));
    reader.readAsDataURL(blob);
  });
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = window.atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export const ProjectLibraryModal: React.FC<ProjectLibraryModalProps> = ({
  open,
  onClose,
  onNotify,
}) => {
  const isDesktop = typeof window !== 'undefined' && Boolean(window.procsenseDesktop?.isDesktop);
  const projectName = useWorkbenchStore((s) => s.projectName);
  const setProjectName = useWorkbenchStore((s) => s.setProjectName);
  const markClean = useWorkbenchStore((s) => s.markClean);
  const hydrateFromProjectImport = useWorkbenchStore((s) => s.hydrateFromProjectImport);

  const [projects, setProjects] = useState<ProjectListItem[]>([]);
  const [storageBackend, setStorageBackend] = useState<'filesystem' | 'memory'>('memory');
  const [loadingList, setLoadingList] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [nameInput, setNameInput] = useState(projectName || 'CSTR Unit-100 Audit');
  const [descInput, setDescInput] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ProjectListItem | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const fetchProjects = useCallback(async () => {
    setLoadingList(true);
    setLocalError(null);
    try {
      const res = await api.listProjects();
      setProjects(res.projects);
      setStorageBackend(res.storage_backend);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to load saved projects.');
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      setNameInput(projectName || 'CSTR Unit-100 Audit');
      fetchProjects();
    }
  }, [open, projectName, fetchProjects]);

  useEffect(() => {
    if (!open || pendingDelete) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, pendingDelete, onClose]);

  if (!open) return null;

  const buildSavePayload = () => {
    const st = useWorkbenchStore.getState();
    return {
      name: nameInput.trim() || 'ProcSense Project',
      description: descInput.trim() || undefined,
      dataset_id: st.dataset?.dataset_id ?? null,
      pca_model_id: st.pcaResult?.model_id ?? null,
      pls_model_id: st.plsResult?.model_id ?? null,
      pid: {
        nodes: st.nodes,
        edges: st.edges,
        tagRegistry: st.tagRegistry,
        faultNodeMap: st.faultNodeMap,
        sheets: st.sheets,
        activeSheetId: st.activeSheetId,
        theme: st.canvasTheme === 'dark' ? 'dark' : 'light',
      },
      analytics: {
        pcaResult: st.pcaResult,
        plsResult: st.plsResult,
        supervisedResult: st.supervisedResult,
        noiseStressResult: st.noiseResult,
        spcResult: st.spcResult,
        capabilityResult: st.capabilityResult,
        regressionResult: st.regressionResult,
      },
      doe:
        st.doeRuns.length > 0 || st.rsmResult || st.multiRsmResult
          ? {
              designType: st.doeDesignType,
              factors: st.doeFactors,
              runs: st.doeRuns,
              responseName: st.doeResponseName,
              multiResponses: st.doeMultiResponses,
              rsmResult: st.rsmResult,
              multiRsmResult: st.multiRsmResult,
            }
          : null,
    };
  };

  const triggerDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSaveSnapshot = async (alsoDownload: boolean) => {
    setBusyAction(alsoDownload ? 'save-dl' : 'save');
    setLocalError(null);
    try {
      const cleanName = nameInput.trim() || 'ProcSense Project';
      setProjectName(cleanName);
      const saveRes = await api.saveProject(buildSavePayload());
      markClean();
      if (alsoDownload) {
        const blob = await api.exportProjectBlob(saveRes.project.id, false);
        const safeName = cleanName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64) || 'procsense_project';
        triggerDownload(blob, `${safeName}.procsense.json`);
      }
      await fetchProjects();
      setDescInput('');
      onNotify(
        'ok',
        alsoDownload
          ? `Saved "${cleanName}" and downloaded ${cleanName}.procsense.json.`
          : `Saved "${cleanName}" to air-gapped ${saveRes.storage_backend} library.`
      );
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to save project snapshot.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRestoreSaved = async (proj: ProjectListItem) => {
    setBusyAction(`restore:${proj.id}`);
    setLocalError(null);
    try {
      const blob = await api.exportProjectBlob(proj.id, false);
      const text = await blob.text();
      const parsed: unknown = JSON.parse(text);
      const res = await api.importProject(parsed);
      hydrateFromProjectImport({
        projectName: res.project.name,
        snapshot: res.snapshot,
        datasetInfo: res.dataset_info,
        rows: res.rows,
      });
      onNotify(
        'ok',
        `Restored project "${res.project.name}"${res.dataset_info ? ` (${res.dataset_info.rows.toLocaleString()} rows)` : ''}.`
      );
      onClose();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to restore project snapshot.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadSaved = async (proj: ProjectListItem, gzip: boolean) => {
    setBusyAction(`dl:${proj.id}`);
    setLocalError(null);
    try {
      const blob = await api.exportProjectBlob(proj.id, gzip);
      const safeName = proj.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64) || proj.id;
      triggerDownload(blob, `${safeName}.procsense.json${gzip ? '.gz' : ''}`);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to export project.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteSaved = async (proj: ProjectListItem) => {
    setBusyAction(`del:${proj.id}`);
    setLocalError(null);
    try {
      await api.deleteProject(proj.id);
      await fetchProjects();
      onNotify('ok', `Deleted project "${proj.name}" from local library.`);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to delete project.');
    } finally {
      setBusyAction(null);
    }
  };

  const readGzipStreamBounded = async (stream: ReadableStream<Uint8Array<ArrayBuffer>>): Promise<string> => {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('This runtime does not support gzip decompression. Please unzip the file first.');
    }
    const MAX_DECOMPRESSED_BYTES = 100 * 1024 * 1024;
    const reader = (stream.pipeThrough(new DecompressionStream('gzip')) as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder('utf-8');
    const chunks: string[] = [];
    let totalBytes = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > MAX_DECOMPRESSED_BYTES) {
            await reader.cancel();
            throw new Error('Decompressed project file exceeds the 100 MB safety limit.');
          }
          chunks.push(decoder.decode(value, { stream: true }));
        }
      }
      chunks.push(decoder.decode());
      return chunks.join('');
    } finally {
      reader.releaseLock();
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusyAction('import');
    setLocalError(null);
    try {
      let text: string;
      if (file.name.toLowerCase().endsWith('.gz')) {
        text = await readGzipStreamBounded(file.stream());
      } else {
        text = await file.text();
      }
      const parsed: unknown = JSON.parse(text);
      const res = await api.importProject(parsed);
      hydrateFromProjectImport({
        projectName: res.project.name,
        snapshot: res.snapshot,
        datasetInfo: res.dataset_info,
        rows: res.rows,
      });
      await fetchProjects();
      onNotify(
        'ok',
        `Imported "${res.project.name}"${res.dataset_info ? ` (${res.dataset_info.rows.toLocaleString()} rows restored)` : ''}.`
      );
      onClose();
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Invalid .procsense.json snapshot file.'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleNativeSaveProject = async () => {
    const bridge = window.procsenseDesktop;
    if (!bridge?.isDesktop) return;
    setBusyAction('native-save');
    setLocalError(null);
    try {
      const cleanName = nameInput.trim() || 'ProcSense Project';
      setProjectName(cleanName);
      const saveRes = await api.saveProject(buildSavePayload());
      const blob = await api.exportProjectBlob(saveRes.project.id, false);
      const contentBase64 = await blobToBase64(blob);
      const safeName = cleanName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64) || 'procsense_project';
      const dialogRes = await bridge.saveProjectDialog(`${safeName}.procsense.json`, contentBase64);
      await fetchProjects();
      setDescInput('');
      if (dialogRes?.filePath) {
        onNotify('ok', `Saved "${cleanName}" to ${dialogRes.filePath}.`);
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to save project via native dialog.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleNativeOpenProject = async () => {
    const bridge = window.procsenseDesktop;
    if (!bridge?.isDesktop) return;
    setBusyAction('native-open');
    setLocalError(null);
    try {
      const dialogRes = await bridge.openProjectDialog();
      if (!dialogRes) return;
      const bytes = base64ToBytes(dialogRes.contentBase64);
      let text: string;
      if (dialogRes.isGzip) {
        const blob = new Blob([bytes.buffer as ArrayBuffer]);
        text = await readGzipStreamBounded(blob.stream());
      } else {
        text = new TextDecoder('utf-8').decode(bytes);
      }
      const parsed: unknown = JSON.parse(text);
      const res = await api.importProject(parsed);
      hydrateFromProjectImport({
        projectName: res.project.name,
        snapshot: res.snapshot,
        datasetInfo: res.dataset_info,
        rows: res.rows,
      });
      await fetchProjects();
      onNotify(
        'ok',
        `Opened "${res.project.name}" from ${dialogRes.filePath}${res.dataset_info ? ` (${res.dataset_info.rows.toLocaleString()} rows)` : ''}.`
      );
      onClose();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to open .procsense project file.');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="project-library-title"
    >
      <div className="flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-piw-borderStrong bg-piw-surface shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-piw-border px-5 py-3.5">
          <div>
            <div className="flex items-center gap-2">
              <h2 id="project-library-title" className="text-sm font-semibold text-piw-ink">
                Air-Gapped Project Library
              </h2>
              <span className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-800">
                <HardDrive className="h-3 w-3" />
                {storageBackend === 'filesystem' ? 'Local Disk (DATA_DIR)' : 'Local Session Store'}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-piw-inkMuted">
              Save, restore, or hand off versioned <span className="font-mono">.procsense.json</span> audit engagements — 100% offline with zero cloud uploads.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close project library"
            className="rounded-md p-1.5 text-piw-inkMuted hover:bg-piw-subtle hover:text-piw-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
          {localError && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-700">
              {localError}
            </div>
          )}

          {/* Save Current Engagement Card */}
          <div className="rounded-lg border border-piw-border bg-piw-canvas p-3.5">
            <div className="mb-2 text-[11.5px] font-semibold text-piw-ink">
              Save Current Workspace Snapshot
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label htmlFor="proj-name-input" className="mb-1 block text-[10.5px] font-medium text-piw-inkSecondary">
                  Engagement / Project Name
                </label>
                <input
                  id="proj-name-input"
                  type="text"
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  placeholder="e.g. Refinery Unit-100 Audit"
                  className="w-full rounded-md border border-piw-borderStrong bg-piw-surface px-2.5 py-1.5 text-xs text-piw-ink focus:border-piw-accent focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="proj-desc-input" className="mb-1 block text-[10.5px] font-medium text-piw-inkSecondary">
                  Audit Note (Optional)
                </label>
                <input
                  id="proj-desc-input"
                  type="text"
                  value={descInput}
                  onChange={(e) => setDescInput(e.target.value)}
                  placeholder="e.g. Post-turnaround DPCA + PLS baseline"
                  className="w-full rounded-md border border-piw-borderStrong bg-piw-surface px-2.5 py-1.5 text-xs text-piw-ink focus:border-piw-accent focus:outline-none"
                />
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleSaveSnapshot(false)}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 rounded-md bg-piw-accent px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {busyAction === 'save' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                Save to Library
              </button>
              {isDesktop ? (
                <button
                  type="button"
                  onClick={handleNativeSaveProject}
                  disabled={busyAction !== null}
                  className="inline-flex items-center gap-1.5 rounded-md border border-piw-borderStrong bg-piw-surface px-3 py-1.5 text-xs font-medium text-piw-ink hover:bg-piw-subtle disabled:opacity-50"
                >
                  {busyAction === 'native-save' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  Save As .procsense.json…
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleSaveSnapshot(true)}
                  disabled={busyAction !== null}
                  className="inline-flex items-center gap-1.5 rounded-md border border-piw-borderStrong bg-piw-surface px-3 py-1.5 text-xs font-medium text-piw-ink hover:bg-piw-subtle disabled:opacity-50"
                >
                  {busyAction === 'save-dl' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  Save &amp; Download .procsense.json
                </button>
              )}
            </div>
          </div>

          {/* Saved Projects List */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <div className="text-[11.5px] font-semibold text-piw-ink">
                Saved Snapshots ({projects.length})
              </div>
              <button
                type="button"
                onClick={fetchProjects}
                disabled={loadingList}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-piw-inkMuted hover:text-piw-ink"
              >
                <RefreshCw className={`h-3 w-3 ${loadingList ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>

            {loadingList && projects.length === 0 ? (
              <div className="flex items-center justify-center gap-2 rounded-lg border border-piw-border py-8 text-piw-inkMuted">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading saved snapshots…
              </div>
            ) : projects.length === 0 ? (
              <div className="rounded-lg border border-dashed border-piw-borderStrong bg-piw-canvas/60 px-4 py-6 text-center text-piw-inkMuted">
                No saved snapshots yet. Click <strong>Save to Library</strong> above or import a <span className="font-mono">.procsense.json</span> file from disk.
              </div>
            ) : (
              <div className="divide-y divide-piw-border rounded-lg border border-piw-border bg-piw-surface">
                {projects.map((p) => (
                  <div
                    key={p.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-piw-ink">{p.name}</div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[10px] text-piw-inkMuted">
                        <span>{new Date(p.updatedAt).toLocaleString()}</span>
                        <span>·</span>
                        <span>{p.datasetFilename || 'Flowsheet only'}</span>
                        <span>·</span>
                        <span>v{p.schemaVersion}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleRestoreSaved(p)}
                        disabled={busyAction !== null}
                        className="inline-flex items-center gap-1 rounded-md border border-piw-accentBorder bg-piw-accentSoft px-2.5 py-1 text-[11px] font-semibold text-piw-accent hover:bg-blue-100 disabled:opacity-50"
                      >
                        {busyAction === `restore:${p.id}` ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <FolderOpen className="h-3 w-3" />
                        )}
                        Restore
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadSaved(p, false)}
                        disabled={busyAction !== null}
                        title="Download .procsense.json"
                        className="rounded-md border border-piw-borderStrong bg-piw-surface px-2 py-1 text-[11px] text-piw-inkSecondary hover:bg-piw-subtle"
                      >
                        <Download className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadSaved(p, true)}
                        disabled={busyAction !== null}
                        title="Download gzipped .procsense.json.gz"
                        className="rounded-md border border-piw-borderStrong bg-piw-surface px-2 py-1 text-[11px] text-piw-inkSecondary hover:bg-piw-subtle"
                      >
                        <Archive className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingDelete(p)}
                        disabled={busyAction !== null}
                        title="Delete saved snapshot"
                        aria-label={`Delete ${p.name}`}
                        className="rounded-md border border-piw-borderStrong bg-piw-surface px-2 py-1 text-[11px] text-piw-inkMuted hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-piw-border bg-piw-subtle/40 px-5 py-3">
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".procsense.json,.procsense.json.gz,.json,.gz"
              className="hidden"
              onChange={handleImportFile}
            />
            {isDesktop ? (
              <button
                type="button"
                onClick={handleNativeOpenProject}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 rounded-lg border border-piw-borderStrong bg-piw-surface px-3 py-1.5 text-xs font-medium text-piw-ink hover:bg-piw-subtle disabled:opacity-50"
              >
                {busyAction === 'native-open' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FolderOpen className="h-3.5 w-3.5" />
                )}
                Open .procsense from Disk…
              </button>
            ) : (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 rounded-lg border border-piw-borderStrong bg-piw-surface px-3 py-1.5 text-xs font-medium text-piw-ink hover:bg-piw-subtle disabled:opacity-50"
              >
                {busyAction === 'import' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5" />
                )}
                Import .procsense.json from Disk
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-piw-borderStrong bg-piw-surface px-3.5 py-1.5 text-xs font-medium text-piw-ink hover:bg-piw-subtle"
          >
            Close
          </button>
        </div>
      </div>
      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete Saved Project?"
        message={
          pendingDelete
            ? `Permanently delete "${pendingDelete.name}" from your local project library? This cannot be undone.`
            : ''
        }
        confirmLabel="Delete Project"
        onConfirm={() => {
          if (pendingDelete) {
            const target = pendingDelete;
            setPendingDelete(null);
            void handleDeleteSaved(target);
          }
        }}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
};
