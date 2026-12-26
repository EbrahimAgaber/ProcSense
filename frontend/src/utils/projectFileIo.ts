import { api } from '../api/client';
import { useWorkbenchStore } from '../store/useWorkbenchStore';
import type { DesktopOpenProjectResult } from '../types/desktop';
import { buildProjectSavePayload, type ProjectSaveStateSlice } from './projectSnapshotPayload';

export { buildProjectSavePayload, type ProjectSaveStateSlice };

export async function blobToBase64(blob: Blob): Promise<string> {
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

export function base64ToBytes(b64: string): Uint8Array {
  const binary = window.atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function readGzipStreamBounded(
  stream: ReadableStream<Uint8Array<ArrayBuffer>>
): Promise<string> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This runtime does not support gzip decompression. Please unzip the file first.');
  }
  const MAX_DECOMPRESSED_BYTES = 100 * 1024 * 1024;
  const reader = (
    stream.pipeThrough(new DecompressionStream('gzip')) as ReadableStream<Uint8Array>
  ).getReader();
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
}

export async function decodeDesktopProjectPayload(
  payload: DesktopOpenProjectResult
): Promise<unknown> {
  const bytes = base64ToBytes(payload.contentBase64);
  let text: string;
  if (payload.isGzip) {
    const blob = new Blob([bytes.buffer as ArrayBuffer]);
    text = await readGzipStreamBounded(blob.stream());
  } else {
    text = new TextDecoder('utf-8').decode(bytes);
  }
  return JSON.parse(text) as unknown;
}

export async function openDesktopProjectPayload(payload: DesktopOpenProjectResult): Promise<{
  projectName: string;
  filePath: string;
  rowCount: number;
}> {
  const parsed = await decodeDesktopProjectPayload(payload);
  const res = await api.importProject(parsed);
  useWorkbenchStore.getState().hydrateFromProjectImport({
    projectName: res.project.name,
    snapshot: res.snapshot,
    datasetInfo: res.dataset_info,
    rows: res.rows,
    filePath: payload.filePath,
  });
  return {
    projectName: res.project.name,
    filePath: payload.filePath,
    rowCount: res.dataset_info?.rows ?? 0,
  };
}

/**
 * Desktop Aspen-style save: ensures all sheet underlays are hydrated from IndexedDB,
 * persists the full snapshot, and either overwrites the active `.procsense` file directly
 * (`Ctrl+S`) or opens the native OS Save As dialog (`Ctrl+Shift+S` or first save).
 */
export async function saveDesktopProjectFile(options?: {
  saveAs?: boolean;
  name?: string;
  description?: string;
}): Promise<{ saved: boolean; filePath?: string; projectName: string }> {
  const bridge = window.procsenseDesktop;
  if (!bridge?.isDesktop) {
    throw new Error('Native file saving is only available in ProcSense Desktop.');
  }

  // Ensure any PDF/image tracing underlays stored in IndexedDB are loaded before serialization
  await useWorkbenchStore.getState().hydrateUnderlays();

  const st = useWorkbenchStore.getState();
  const cleanName = (options?.name ?? st.projectName ?? '').trim() || 'ProcSense Project';
  st.setProjectName(cleanName);

  const payload = buildProjectSavePayload(st, {
    name: cleanName,
    description: options?.description,
  });
  const saveRes = await api.saveProject(payload);
  const blob = await api.exportProjectBlob(saveRes.project.id, false);
  const contentBase64 = await blobToBase64(blob);

  const existingPath = st.activeFilePath;
  let savedPath: string | null = null;

  if (!options?.saveAs && existingPath) {
    try {
      const writeRes = await bridge.writeProjectFile(existingPath, contentBase64);
      savedPath = writeRes.filePath;
    } catch {
      // Fallback to Save As dialog if path is no longer writable or untrusted
      const safeName = cleanName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64) || 'procsense_project';
      const dialogRes = await bridge.saveProjectDialog(`${safeName}.procsense`, contentBase64);
      savedPath = dialogRes?.filePath ?? null;
    }
  } else {
    const safeName = cleanName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64) || 'procsense_project';
    const dialogRes = await bridge.saveProjectDialog(`${safeName}.procsense`, contentBase64);
    savedPath = dialogRes?.filePath ?? null;
  }

  if (!savedPath) {
    return { saved: false, projectName: cleanName };
  }

  useWorkbenchStore.getState().setActiveFilePath(savedPath);
  useWorkbenchStore.getState().markClean();
  return { saved: true, filePath: savedPath, projectName: cleanName };
}
