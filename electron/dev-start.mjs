/**
 * Fast Desktop Dev Launcher for ProcSense (`npm run start`).
 * - Compiles electron/main.ts + preload.ts only when missing or stale (~0.5s, skips `vite build`).
 * - Starts the Vite + Express dev server (`tsx server.ts`) on 127.0.0.1:3000.
 * - Waits for /api/health, then launches Electron pointed at http://127.0.0.1:3000.
 * - When the Electron window is closed (X button), kills the dev server cleanly and exits immediately.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT) || 3000;
const DEV_URL = `http://${HOST}:${PORT}`;
const isWin = process.platform === 'win32';

function needsElectronCompile() {
  const mainOut = path.join(rootDir, 'dist-electron', 'main.js');
  const preloadOut = path.join(rootDir, 'dist-electron', 'preload.js');
  const pkgOut = path.join(rootDir, 'dist-electron', 'package.json');
  if (!fs.existsSync(mainOut) || !fs.existsSync(preloadOut) || !fs.existsSync(pkgOut)) {
    return true;
  }
  const outMtime = Math.min(fs.statSync(mainOut).mtimeMs, fs.statSync(preloadOut).mtimeMs);
  const srcFiles = [
    path.join(rootDir, 'electron', 'main.ts'),
    path.join(rootDir, 'electron', 'preload.ts'),
  ];
  return srcFiles.some((f) => fs.existsSync(f) && fs.statSync(f).mtimeMs > outMtime);
}

function compileElectronMain() {
  console.log('[ProcSense] Compiling Electron main/preload...');
  const tscJs = path.join(rootDir, 'node_modules', 'typescript', 'bin', 'tsc');
  const res = spawnSync(process.execPath, [tscJs, '-p', 'tsconfig.electron.json'], {
    cwd: rootDir,
    stdio: 'inherit',
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
  fs.mkdirSync(path.join(rootDir, 'dist-electron'), { recursive: true });
  fs.writeFileSync(
    path.join(rootDir, 'dist-electron', 'package.json'),
    JSON.stringify({ type: 'commonjs' })
  );
}

function checkHealth() {
  return new Promise((resolve) => {
    const req = http.get(`${DEV_URL}/api/health`, { timeout: 600 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function waitForServer(timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await checkHealth()) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

function killTree(child) {
  if (!child || !child.pid || child.killed) return;
  if (isWin) {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try {
      child.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
}

async function main() {
  if (needsElectronCompile()) {
    compileElectronMain();
  }

  let serverProc = null;
  const alreadyRunning = await checkHealth();

  if (!alreadyRunning) {
    const tsxCli = path.join(rootDir, 'node_modules', 'tsx', 'dist', 'cli.mjs');
    serverProc = spawn(process.execPath, [tsxCli, 'server.ts'], {
      cwd: rootDir,
      stdio: 'inherit',
      env: { ...process.env, HOST, PORT: String(PORT), PROCSENSE_SINGLE_TENANT: '1' },
    });

    serverProc.on('exit', (code) => {
      if (code && code !== 0) {
        console.error(`[ProcSense] Dev server exited with code ${code}`);
      }
    });

    const ready = await waitForServer(30000);
    if (!ready) {
      console.error(`[ProcSense] Timed out waiting for ${DEV_URL}/api/health`);
      killTree(serverProc);
      process.exit(1);
    }
  }

  const electronBin = require('electron');
  const electronProc = spawn(electronBin, ['.'], {
    cwd: rootDir,
    stdio: 'inherit',
    env: { ...process.env, PROCSENSE_DEV_URL: DEV_URL },
  });

  const cleanupAndExit = (code = 0) => {
    killTree(serverProc);
    process.exit(code);
  };

  electronProc.on('exit', (code) => {
    cleanupAndExit(code ?? 0);
  });

  process.on('SIGINT', () => {
    killTree(electronProc);
    cleanupAndExit(0);
  });
  process.on('SIGTERM', () => {
    killTree(electronProc);
    cleanupAndExit(0);
  });
}

main().catch((err) => {
  console.error('[ProcSense] Launch failed:', err);
  process.exit(1);
});
