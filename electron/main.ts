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
        { role: 'undo' },
        { role: 'redo' },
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
        { role: 'toggleDevTools' },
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

function registerIpcHandlers(): void {
  ipcMain.handle('desktop:get-info', () => ({
    isDesktop: true,
    version: app.getVersion(),
    platform: process.platform,
    apiBaseUrl: apiServer?.url ?? '',
    dataDir: activeDataDir,
  }));

  ipcMain.handle('desktop:open-project-dialog', async () => {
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
    const buf = fs.readFileSync(filePath);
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
    async (_event, suggestedName: string, contentBase64: string) => {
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
      const tmpPath = `${res.filePath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmpPath, buf);
      fs.renameSync(tmpPath, res.filePath);
      return { filePath: res.filePath };
    }
  );
}

async function createMainWindow(): Promise<void> {
  const devUrl = process.env.PROCSENSE_DEV_URL?.trim();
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

  const startApiServer = await loadStartApiServer();
  const isDevUrl = Boolean(process.env.PROCSENSE_DEV_URL?.trim());
  apiServer = await startApiServer({
    host: '127.0.0.1',
    port: 0,
    dataDir: activeDataDir,
    serveStaticDist: !isDevUrl,
    disableRateLimit: true,
  });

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
    srv
      .close()
      .catch(() => {})
      .finally(() => {
        app.quit();
      });
  }
});
