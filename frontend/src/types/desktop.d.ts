export interface ProcSenseDesktopInfo {
  isDesktop: boolean;
  version: string;
  platform: string;
  apiBaseUrl: string;
  dataDir: string;
}

export interface DesktopOpenProjectResult {
  filePath: string;
  contentBase64: string;
  isGzip: boolean;
}

export interface DesktopSaveProjectResult {
  filePath: string;
}

export interface DesktopDocumentState {
  projectName: string;
  filePath: string | null;
  isDirty: boolean;
}

export interface ProcSenseDesktopBridge {
  isDesktop: boolean;
  platform: string;
  getInfo(): Promise<ProcSenseDesktopInfo>;
  openProjectDialog(): Promise<DesktopOpenProjectResult | null>;
  saveProjectDialog(
    suggestedName: string,
    contentBase64: string
  ): Promise<DesktopSaveProjectResult | null>;
  writeProjectFile(
    filePath: string,
    contentBase64: string
  ): Promise<DesktopSaveProjectResult>;
  consumePendingOpenFile(): Promise<DesktopOpenProjectResult | null>;
  setDocumentState(state: DesktopDocumentState): Promise<void>;
  confirmCloseAfterSave(): Promise<void>;
  onMenuAction(cb: (action: string) => void): () => void;
  onOpenProjectFile(cb: (payload: DesktopOpenProjectResult) => void): () => void;
}

declare global {
  interface Window {
    procsenseDesktop?: ProcSenseDesktopBridge;
  }
}

export {};
