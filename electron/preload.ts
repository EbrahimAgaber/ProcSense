import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

export interface DesktopInfo {
  isDesktop: boolean;
  version: string;
  platform: string;
  apiBaseUrl: string;
  dataDir: string;
}

export interface OpenProjectDialogResult {
  filePath: string;
  contentBase64: string;
  isGzip: boolean;
}

export interface SaveProjectDialogResult {
  filePath: string;
}

export interface DesktopDocumentState {
  projectName: string;
  filePath: string | null;
  isDirty: boolean;
}

export interface ProcsenseDesktopBridge {
  isDesktop: boolean;
  platform: string;
  getInfo: () => Promise<DesktopInfo>;
  openProjectDialog: () => Promise<OpenProjectDialogResult | null>;
  saveProjectDialog: (
    suggestedName: string,
    contentBase64: string
  ) => Promise<SaveProjectDialogResult | null>;
  writeProjectFile: (
    filePath: string,
    contentBase64: string
  ) => Promise<SaveProjectDialogResult>;
  consumePendingOpenFile: () => Promise<OpenProjectDialogResult | null>;
  setDocumentState: (state: DesktopDocumentState) => Promise<void>;
  confirmCloseAfterSave: () => Promise<void>;
  onMenuAction: (cb: (action: string) => void) => () => void;
  onOpenProjectFile: (cb: (payload: OpenProjectDialogResult) => void) => () => void;
}

const bridge: ProcsenseDesktopBridge = {
  isDesktop: true,
  platform: process.platform,
  getInfo: () => ipcRenderer.invoke('desktop:get-info') as Promise<DesktopInfo>,
  openProjectDialog: () =>
    ipcRenderer.invoke('desktop:open-project-dialog') as Promise<OpenProjectDialogResult | null>,
  saveProjectDialog: (suggestedName: string, contentBase64: string) =>
    ipcRenderer.invoke(
      'desktop:save-project-dialog',
      suggestedName,
      contentBase64
    ) as Promise<SaveProjectDialogResult | null>,
  writeProjectFile: (filePath: string, contentBase64: string) =>
    ipcRenderer.invoke(
      'desktop:write-project-file',
      filePath,
      contentBase64
    ) as Promise<SaveProjectDialogResult>,
  consumePendingOpenFile: () =>
    ipcRenderer.invoke('desktop:consume-pending-open-file') as Promise<OpenProjectDialogResult | null>,
  setDocumentState: (state: DesktopDocumentState) =>
    ipcRenderer.invoke('desktop:set-document-state', state) as Promise<void>,
  confirmCloseAfterSave: () =>
    ipcRenderer.invoke('desktop:confirm-close-after-save') as Promise<void>,
  onMenuAction: (cb: (action: string) => void) => {
    const handler = (_event: IpcRendererEvent, action: string) => {
      cb(action);
    };
    ipcRenderer.on('menu-action', handler);
    return () => {
      ipcRenderer.removeListener('menu-action', handler);
    };
  },
  onOpenProjectFile: (cb: (payload: OpenProjectDialogResult) => void) => {
    const handler = (_event: IpcRendererEvent, payload: OpenProjectDialogResult) => {
      cb(payload);
    };
    ipcRenderer.on('open-project-file', handler);
    return () => {
      ipcRenderer.removeListener('open-project-file', handler);
    };
  },
};

contextBridge.exposeInMainWorld('procsenseDesktop', bridge);
