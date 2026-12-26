import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, Menu, type MenuItemConstructorOptions } from 'electron';
import {
  extractProjectFilePathFromArgv,
  formatDesktopWindowTitle,
  isSupportedProjectFile,
  isTrustedProjectWritePath,
  normalizeTrustedFilePath,
} from './desktopHelpers';

interface StartedApiServer {
  port: number;
  url: string;
  close: () => Promise<void>;
}

type StartApiServerFn = (options?: {
  port?: number;
  host?: string;
  dataDir?: string;
  serveStaticDist?: boolean;
  disableRateLimit?: boolean;
}) => Promise<StartedApiServer>;

interface OpenProjectPayload {
  filePath: string;
  contentBase64: string;
  isGzip: boolean;
}

interface DesktopDocumentState {
  projectName: string;
  filePath: string | null;
  isDirty: boolean;
}

const MAX_DESKTOP_PROJECT_BYTES = 100 * 1024 * 1024; // 100 MB safety cap

let mainWindow: BrowserWindow | null = null;
let apiServer: StartedApiServer | null = null;
let activeDataDir = '';
let rendererReady = false;
let pendingOpenFilePath: string | null = null;
let allowCloseWithoutPrompt = false;
let closeDialogInProgress = false;
let docState: DesktopDocumentState = {
  projectName: '',
  filePath: null,
  isDirty: false,
};

// Allowlist of paths explicitly opened or saved via native OS dialogs / file associations
const trustedProjectPaths = new Set<string>();

function registerTrustedPath(filePath: string): void {
  const trimmed = String(filePath ?? '').trim();
  if (trimmed) {
    trustedProjectPaths.add(normalizeTrustedFilePath(trimmed));
  }
}

function resolveWindowIconPath(): string | undefined {
  const candidates = [
    path.resolve(__dirname, '..', 'build', 'icon.png'),
    path.resolve(process.resourcesPath ?? '', 'build', 'icon.png'),
    path.resolve(process.resourcesPath ?? '', 'icon.png'),
  ];
  return candidates.find((p) => p && fs.existsSync(p));
}

async function readProjectFileFromDisk(filePath: string): Promise<OpenProjectPayload> {
  const resolved = path.resolve(filePath);
  const stat = await fs.promises.stat(resolved);
  if (!stat.isFile()) {
    throw new Error('Selected path is not a regular file.');
  }
  if (stat.size > MAX_DESKTOP_PROJECT_BYTES) {
    throw new Error('Project file exceeds the 100 MB safety limit.');
  }
  const buf = await fs.promises.readFile(resolved);
  const isGzip =
    resolved.toLowerCase().endsWith('.gz') ||
    (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b);
  registerTrustedPath(resolved);
  return {
    filePath: resolved,
    contentBase64: buf.toString('base64'),
    isGzip,
  };
}

async function writeProjectFileAtomically(filePath: string, contentBase64: string): Promise<string> {
  const resolved = path.resolve(filePath);
  const buf = Buffer.from(String(contentBase64 ?? ''), 'base64');
  if (buf.byteLength > MAX_DESKTOP_PROJECT_BYTES) {
    throw new Error('Serialized project exceeds the 100 MB safety limit.');
  }
  const tmpPath = `${resolved}.${process.pid}.${Date.now()}.tmp`;
  await fs.promises.writeFile(tmpPath, buf);
  await fs.promises.rename(tmpPath, resolved);
  registerTrustedPath(resolved);
  return resolved;
}

function updateNativeWindowTitle(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.setTitle(
    formatDesktopWindowTitle(docState.projectName, docState.filePath, docState.isDirty)
  );
  if (process.platform === 'darwin') {
    mainWindow.setDocumentEdited(docState.isDirty);
    if (docState.filePath) {
      mainWindow.setRepresentedFilename(docState.filePath);
    }
  }
}

async function dispatchOpenProjectFile(filePath: string): Promise<void> {
  if (!isSupportedProjectFile(filePath)) return;
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) return;

  if (!mainWindow || mainWindow.isDestroyed() || !rendererReady) {
    pendingOpenFilePath = resolved;
    return;
  }

  try {
    const payload = await readProjectFileFromDisk(resolved);
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      mainWindow.webContents.send('open-project-file', payload);
    }
  } catch (err) {
    dialog.showErrorBox(
      'Unable to Open ProcSense Project',
      err instanceof Error ? err.message : String(err)
    );
  }
}

// Capture macOS double-click open-file events before app is ready
app.on('open-file', (event, filePath) => {
  event.preventDefault();
  void dispatchOpenProjectFile(filePath);
});

// Enforce single-instance desktop lock so double-clicking .procsense reuses the running app
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, commandLine) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
    const argFile = extractProjectFilePathFromArgv(commandLine, (p) => fs.existsSync(p));
    if (argFile) {
      void dispatchOpenProjectFile(argFile);
    }
  });
}

// Capture initial launch CLI / Windows-Linux double-click argument
const initialArgFile = extractProjectFilePathFromArgv(process.argv, (p) => fs.existsSync(p));
if (initialArgFile) {
  pendingOpenFilePath = initialArgFile;
}

async function loadStartApiServer(): Promise<StartApiServerFn> {
  const bundledServerPath = path.join(__dirname, 'server.mjs');
  const targetUrl = pathToFileURL(bundledServerPath).href;
  // Use dynamic import via Function wrapper so CommonJS tsc does not downlevel import() to require()
  const dynamicImport = new Function('u', 'return import(u);') as (
    u: string
  ) => Promise<{ startApiServer: StartApiServerFn }>;
  const mod = await dynamicImport(targetUrl);
  return mod.startApiServer;
}

function sendMenuAction(action: string): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('menu-action', action);
  }
}

function buildAppMenu(): void {
  const isMac = process.platform === 'darwin';
  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' as const },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const },
            ],
          },
        ]
      : []),
    {
      label: 'File',
      submenu: [
        {
          label: 'Start Page (Home)',
          accelerator: 'CmdOrCtrl+Shift+H',
          click: () => sendMenuAction('file:home'),
        },
        {
          label: 'New Blank Project',
          accelerator: 'CmdOrCtrl+N',
          click: () => sendMenuAction('file:new-blank'),
        },
        { type: 'separator' },
        {
          label: 'Open Project…',
          accelerator: 'CmdOrCtrl+O',
          click: () => sendMenuAction('file:open-project'),
        },
        {
          label: 'Save',
          accelerator: 'CmdOrCtrl+S',
          click: () => sendMenuAction('file:save-project'),
        },
        {
          label: 'Save As…',
          accelerator: 'CmdOrCtrl+Shift+S',
          click: () => sendMenuAction('file:save-project-as'),
        },
        {
          label: 'Project Library…',
          accelerator: 'CmdOrCtrl+Shift+L',
          click: () => sendMenuAction('file:project-library'),
        },
        { type: 'separator' },
        {
          label: 'Export Audit Report…',
          accelerator: 'CmdOrCtrl+Shift+E',
          click: () => sendMenuAction('file:export-report'),
        },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        {
          label: 'Undo',
          accelerator: 'CmdOrCtrl+Z',
          click: () => sendMenuAction('edit:undo'),
        },
        {
          label: 'Redo',
          accelerator: isMac ? 'Cmd+Shift+Z' : 'Ctrl+Y',
          click: () => sendMenuAction('edit:redo'),
        },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        ...(!app.isPackaged ? [{ role: 'toggleDevTools' as const }] : []),
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Analysis',
      submenu: [
        {
          label: 'P&ID Studio',
          accelerator: 'CmdOrCtrl+1',
          click: () => sendMenuAction('nav:pid'),
        },
        {
          label: 'Worksheet',
          accelerator: 'CmdOrCtrl+2',
          click: () => sendMenuAction('nav:worksheet'),
        },
        {
          label: 'FDD Lab',
          accelerator: 'CmdOrCtrl+3',
          click: () => sendMenuAction('nav:fdd'),
        },
        {
          label: 'SPC & Stats',
          accelerator: 'CmdOrCtrl+4',
          click: () => sendMenuAction('nav:stats'),
        },
        {
          label: 'DOE & RSM',
          accelerator: 'CmdOrCtrl+5',
          click: () => sendMenuAction('nav:doe'),
        },
      ],
    },
    {
      label: 'Help',
      submenu: [
        {
          label: 'Keyboard Shortcuts',
          accelerator: 'F1',
          click: () => sendMenuAction('help:shortcuts'),
        },
        { type: 'separator' },
        {
          label: 'About ProcSense',
          click: () => {
            void dialog.showMessageBox({
              type: 'info',
              title: 'About ProcSense',
              message: `ProcSense Desktop v${app.getVersion()}`,
              detail:
                `Process Intelligence Workbench — Air-gapped local desktop runtime.\n` +
                `Local Storage: ${activeDataDir}\n` +
                `API Loopback: ${apiServer?.url ?? 'not started'}`,
            });
          },
        },
      ],
    },
  ];

  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
}

function getAllowedAppOrigin(): string | null {
  const devUrl = !app.isPackaged ? process.env.PROCSENSE_DEV_URL?.trim() : undefined;
  const target = devUrl || apiServer?.url;
  if (!target) return null;
  try {
    return new URL(target).origin;
  } catch {
    return null;
  }
}

function assertTrustedIpcSender(event: Electron.IpcMainInvokeEvent): void {
  const allowedOrigin = getAllowedAppOrigin();
  const senderUrl = event.senderFrame?.url ?? '';
  if (!allowedOrigin || !senderUrl) {
    throw new Error('Unauthorized IPC caller.');
  }
  let senderOrigin = '';
  try {
    senderOrigin = new URL(senderUrl).origin;
  } catch {
    throw new Error('Malformed IPC sender URL.');
  }
  if (senderOrigin !== allowedOrigin) {
    throw new Error(`Rejected IPC call from untrusted origin: ${senderOrigin}`);
  }
}

function registerIpcHandlers(): void {
  ipcMain.handle('desktop:get-info', (event) => {
    assertTrustedIpcSender(event);
    const devUrl = !app.isPackaged ? process.env.PROCSENSE_DEV_URL?.trim() : undefined;
    return {
      isDesktop: true,
      version: app.getVersion(),
      platform: process.platform,
      apiBaseUrl: apiServer?.url ?? devUrl ?? '',
      dataDir: activeDataDir,
    };
  });

  ipcMain.handle('desktop:open-project-dialog', async (event) => {
    assertTrustedIpcSender(event);
    const win = mainWindow ?? BrowserWindow.getFocusedWindow();
    const opts: Electron.OpenDialogOptions = {
      title: 'Open ProcSense Project',
      properties: ['openFile'],
      filters: [
        { name: 'ProcSense Projects', extensions: ['procsense', 'json', 'gz'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    };
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (res.canceled || res.filePaths.length === 0) return null;
    return readProjectFileFromDisk(res.filePaths[0]);
  });

  ipcMain.handle(
    'desktop:save-project-dialog',
    async (event, suggestedName: string, contentBase64: string) => {
      assertTrustedIpcSender(event);
      const win = mainWindow ?? BrowserWindow.getFocusedWindow();
      const safeSuggested =
        typeof suggestedName === 'string' && suggestedName.trim().length > 0
          ? suggestedName.trim()
          : 'project.procsense';
      const opts: Electron.SaveDialogOptions = {
        title: 'Save ProcSense Project As',
        defaultPath: safeSuggested,
        filters: [
          { name: 'ProcSense Project (*.procsense)', extensions: ['procsense'] },
          { name: 'ProcSense JSON (*.procsense.json)', extensions: ['procsense.json', 'json'] },
          {
            name: 'Compressed ProcSense Project (*.procsense.json.gz)',
            extensions: ['procsense.json.gz', 'gz'],
          },
        ],
      };
      const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
      if (res.canceled || !res.filePath) return null;
      const savedPath = await writeProjectFileAtomically(res.filePath, contentBase64);
      return { filePath: savedPath };
    }
  );

  ipcMain.handle(
    'desktop:write-project-file',
    async (event, filePath: string, contentBase64: string) => {
      assertTrustedIpcSender(event);
      if (!isTrustedProjectWritePath(filePath, trustedProjectPaths)) {
        throw new Error('Cannot save directly to an untrusted file path. Use Save As… instead.');
      }
      const savedPath = await writeProjectFileAtomically(filePath, contentBase64);
      return { filePath: savedPath };
    }
  );

  ipcMain.handle('desktop:consume-pending-open-file', async (event) => {
    assertTrustedIpcSender(event);
    rendererReady = true;
    const nextPath = pendingOpenFilePath;
    pendingOpenFilePath = null;
    if (!nextPath || !fs.existsSync(nextPath)) return null;
    return readProjectFileFromDisk(nextPath);
  });

  ipcMain.handle('desktop:set-document-state', (event, state: DesktopDocumentState) => {
    assertTrustedIpcSender(event);
    docState = {
      projectName: typeof state?.projectName === 'string' ? state.projectName : '',
      filePath: typeof state?.filePath === 'string' && state.filePath.trim() ? state.filePath.trim() : null,
      isDirty: Boolean(state?.isDirty),
    };
    updateNativeWindowTitle();
  });

  ipcMain.handle('desktop:confirm-close-after-save', (event) => {
    assertTrustedIpcSender(event);
    allowCloseWithoutPrompt = true;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.close();
    }
  });
}

async function createMainWindow(): Promise<void> {
  // Never allow env URL override in packaged production builds
  const devUrl = !app.isPackaged ? process.env.PROCSENSE_DEV_URL?.trim() : undefined;
  const iconPath = resolveWindowIconPath();
  rendererReady = false;
  allowCloseWithoutPrompt = false;

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    title: 'ProcSense — Process Intelligence Workbench',
    ...(iconPath ? { icon: iconPath } : {}),
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  // Block external navigation and popups to enforce strict air-gapped origin boundary
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const allowedOrigin = getAllowedAppOrigin();
    try {
      if (!allowedOrigin || new URL(targetUrl).origin !== allowedOrigin) {
        event.preventDefault();
      }
    } catch {
      event.preventDefault();
    }
  });

  // Never let a web beforeunload hang silently; handle unsaved work via native OS close dialog instead
  mainWindow.webContents.on('will-prevent-unload', (event) => {
    event.preventDefault();
  });

  mainWindow.on('close', (event) => {
    if (allowCloseWithoutPrompt || !docState.isDirty) {
      return;
    }
    event.preventDefault();
    if (closeDialogInProgress || !mainWindow || mainWindow.isDestroyed()) return;
    closeDialogInProgress = true;

    const label = docState.filePath
      ? path.basename(docState.filePath)
      : docState.projectName || 'Untitled Project';

    void dialog
      .showMessageBox(mainWindow, {
        type: 'warning',
        title: 'Unsaved Changes',
        message: `Save changes to "${label}" before closing?`,
        detail: 'Your unsaved flowsheet, worksheet, or analytics changes will be lost if you close without saving.',
        buttons: ['Save', "Don't Save", 'Cancel'],
        defaultId: 0,
        cancelId: 2,
        noLink: true,
      })
      .then(({ response }) => {
        closeDialogInProgress = false;
        if (!mainWindow || mainWindow.isDestroyed()) return;
        if (response === 0) {
          sendMenuAction('file:save-and-close');
        } else if (response === 1) {
          allowCloseWithoutPrompt = true;
          mainWindow.close();
        }
      })
      .catch(() => {
        closeDialogInProgress = false;
      });
  });

  mainWindow.once('ready-to-show', () => {
    updateNativeWindowTitle();
    mainWindow?.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    rendererReady = false;
  });

  if (devUrl) {
    await mainWindow.loadURL(devUrl);
  } else if (apiServer) {
    await mainWindow.loadURL(apiServer.url);
  }
}

async function bootstrap(): Promise<void> {
  activeDataDir = path.join(app.getPath('userData'), 'procsense_data');
  fs.mkdirSync(activeDataDir, { recursive: true });
  process.env.DATA_DIR = activeDataDir;
  process.env.PROCSENSE_SINGLE_TENANT = '1';

  const devUrl = !app.isPackaged ? process.env.PROCSENSE_DEV_URL?.trim() : undefined;
  if (!devUrl) {
    const startApiServer = await loadStartApiServer();
    apiServer = await startApiServer({
      host: '127.0.0.1',
      port: 0,
      dataDir: activeDataDir,
      serveStaticDist: true,
      disableRateLimit: true,
    });
  }

  registerIpcHandlers();
  buildAppMenu();
  await createMainWindow();
}

if (gotSingleInstanceLock) {
  app.whenReady().then(() => {
    bootstrap().catch((err) => {
      console.error('Failed to start ProcSense Desktop:', err);
      dialog.showErrorBox(
        'ProcSense Startup Error',
        err instanceof Error ? err.message : String(err)
      );
      app.quit();
    });

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void createMainWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  let shuttingDown = false;
  app.on('before-quit', (event) => {
    if (apiServer && !shuttingDown) {
      event.preventDefault();
      shuttingDown = true;
      const srv = apiServer;
      apiServer = null;
      const timeout = new Promise<void>((resolve) => setTimeout(resolve, 1000));
      Promise.race([srv.close().catch(() => {}), timeout]).finally(() => {
        app.exit(0);
      });
    }
  });
}
