import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, Menu, type MenuItemConstructorOptions } from 'electron';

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

let mainWindow: BrowserWindow | null = null;
let apiServer: StartedApiServer | null = null;
let activeDataDir = '';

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
          label: 'Save Project…',
          accelerator: 'CmdOrCtrl+S',
          click: () => sendMenuAction('file:save-project'),
        },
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

const MAX_DESKTOP_PROJECT_BYTES = 100 * 1024 * 1024; // 100 MB safety cap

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
    const filePath = res.filePaths[0];
    const stat = await fs.promises.stat(filePath);
    if (stat.size > MAX_DESKTOP_PROJECT_BYTES) {
      throw new Error('Project file exceeds the 100 MB safety limit.');
    }
    const buf = await fs.promises.readFile(filePath);
    const isGzip =
      filePath.toLowerCase().endsWith('.gz') ||
      (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b);
    return {
      filePath,
      contentBase64: buf.toString('base64'),
      isGzip,
    };
  });

  ipcMain.handle(
    'desktop:save-project-dialog',
    async (event, suggestedName: string, contentBase64: string) => {
      assertTrustedIpcSender(event);
      const win = mainWindow ?? BrowserWindow.getFocusedWindow();
      const safeSuggested =
        typeof suggestedName === 'string' && suggestedName.trim().length > 0
          ? suggestedName.trim()
          : 'project.procsense.json';
      const opts: Electron.SaveDialogOptions = {
        title: 'Save ProcSense Project',
        defaultPath: safeSuggested,
        filters: [
          { name: 'ProcSense Project (*.procsense.json)', extensions: ['procsense.json', 'json'] },
          {
            name: 'Compressed ProcSense Project (*.procsense.json.gz)',
            extensions: ['procsense.json.gz', 'gz'],
          },
          { name: 'ProcSense Package (*.procsense)', extensions: ['procsense'] },
        ],
      };
      const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
      if (res.canceled || !res.filePath) return null;
      const buf = Buffer.from(String(contentBase64 ?? ''), 'base64');
      if (buf.byteLength > MAX_DESKTOP_PROJECT_BYTES) {
        throw new Error('Serialized project exceeds the 100 MB safety limit.');
      }
      const tmpPath = `${res.filePath}.${process.pid}.${Date.now()}.tmp`;
      await fs.promises.writeFile(tmpPath, buf);
      await fs.promises.rename(tmpPath, res.filePath);
      return { filePath: res.filePath };
    }
  );
}

async function createMainWindow(): Promise<void> {
  // Never allow env URL override in packaged production builds
  const devUrl = !app.isPackaged ? process.env.PROCSENSE_DEV_URL?.trim() : undefined;
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    title: 'ProcSense — Process Intelligence Workbench',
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

  // Never let a renderer beforeunload handler silently block the window X close button
  mainWindow.webContents.on('will-prevent-unload', (event) => {
    event.preventDefault();
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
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
