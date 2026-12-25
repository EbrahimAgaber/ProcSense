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

export interface ProcsenseDesktopBridge {
  isDesktop: boolean;
  platform: string;
  getInfo: () => Promise<DesktopInfo>;
  openProjectDialog: () => Promise<OpenProjectDialogResult | null>;
  saveProjectDialog: (
    suggestedName: string,
    contentBase64: string
  ) => Promise<SaveProjectDialogResult | null>;
  onMenuAction: (cb: (action: string) => void) => () => void;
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
  onMenuAction: (cb: (action: string) => void) => {
    const handler = (_event: IpcRendererEvent, action: string) => {
      cb(action);
    };
    ipcRenderer.on('menu-action', handler);
    return () => {
      ipcRenderer.removeListener('menu-action', handler);
    };
  },
};

contextBridge.exposeInMainWorld('procsenseDesktop', bridge);
