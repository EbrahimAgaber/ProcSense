/**
 * Worker-thread offloading for CPU-intensive FDD training & Sim-to-Real noise stress-tests
 * so concurrent Express routes (like /api/health or P&ID scrubbing) never stall on the event loop.
 */

import fs from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { runBatchMpca, type BatchMpcaRequest } from './batchService.ts';
import {
  identifyFopdtModel,
  type FopdtIdRequest,
} from './controlLoopService.ts';
import {
  generateCustomOptimalDesign,
  runMonteCarloRsmSimulator,
  type CustomOptimalDoeRequest,
  type MonteCarloRsmRequest,
} from './customDoeService.ts';
import { HttpError, TimeoutError } from './errors.ts';
import { runNoiseStressTestCore, trainSupervisedFddCore } from './fddService.ts';
import type {
  NoiseStressTestRequest,
  NoiseStressTestResponse,
  SupervisedFDDRequest,
  SupervisedFDDResponse,
  TabularDataset,
} from './types.ts';

type WorkerTask =
  | {
      kind: 'train_supervised';
      table: TabularDataset;
      req: SupervisedFDDRequest;
    }
  | {
      kind: 'noise_stress_test';
      table: TabularDataset;
      req: NoiseStressTestRequest;
    }
  | {
      kind: 'batch_mpca';
      table: TabularDataset;
      req: BatchMpcaRequest;
    }
  | {
      kind: 'custom_optimal_doe';
      req: CustomOptimalDoeRequest;
    }
  | {
      kind: 'monte_carlo_rsm';
      req: MonteCarloRsmRequest;
    }
  | {
      kind: 'fopdt_id';
      table: TabularDataset;
      req: FopdtIdRequest;
    };

export interface WorkerRunOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
}

if (!isMainThread && parentPort) {
  const task = workerData as WorkerTask;
  try {
    if (task.kind === 'train_supervised') {
      const result = trainSupervisedFddCore(task.table, task.req);
      parentPort.postMessage({ ok: true, result });
    } else if (task.kind === 'noise_stress_test') {
      const result = runNoiseStressTestCore(task.table, task.req);
      parentPort.postMessage({ ok: true, result });
    } else if (task.kind === 'batch_mpca') {
      const result = runBatchMpca(task.table, task.req);
      parentPort.postMessage({ ok: true, result });
    } else if (task.kind === 'custom_optimal_doe') {
      const result = generateCustomOptimalDesign(task.req);
      parentPort.postMessage({ ok: true, result });
    } else if (task.kind === 'monte_carlo_rsm') {
      const result = runMonteCarloRsmSimulator(task.req);
      parentPort.postMessage({ ok: true, result });
    } else if (task.kind === 'fopdt_id') {
      const result = identifyFopdtModel(task.table, task.req);
      parentPort.postMessage({ ok: true, result });
    } else {
      parentPort.postMessage({ ok: false, error: 'Unknown worker task kind.', statusCode: 400 });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const statusCode =
      err && typeof err === 'object' && 'statusCode' in err && typeof err.statusCode === 'number'
        ? err.statusCode
        : 500;
    parentPort.postMessage({ ok: false, error: message, statusCode });
  }
}

const THIS_FILE = fileURLToPath(import.meta.url);

function resolveWorkerEntryPath(): string {
  // When bundled into dist-electron/server.mjs, spawn the dedicated worker.mjs bundle instead
  let candidate = THIS_FILE;
  if (candidate.endsWith('server.mjs')) {
    const siblingWorker = candidate.slice(0, -'server.mjs'.length) + 'worker.mjs';
    if (fs.existsSync(siblingWorker)) {
      candidate = siblingWorker;
    }
  }
  // Packaged Electron cannot load ESM worker_threads from inside app.asar; prefer unpacked copy
  if (candidate.includes('app.asar') && !candidate.includes('app.asar.unpacked')) {
    const unpacked = candidate.replace('app.asar', 'app.asar.unpacked');
    if (fs.existsSync(unpacked)) {
      return unpacked;
    }
  }
  return candidate;
}

function getSafeWorkerExecArgv(entryPath: string): string[] {
  // Pure JS .mjs bundles need no TypeScript loader flags (and Electron flags break Worker)
  if (entryPath.endsWith('.mjs') || entryPath.endsWith('.js')) {
    return [];
  }
  const safe: string[] = [];
  for (let i = 0; i < process.execArgv.length; i++) {
    const arg = process.execArgv[i];
    if (arg === '--import' || arg === '--loader' || arg === '-r' || arg === '--require') {
      safe.push(arg);
      if (i + 1 < process.execArgv.length) {
        safe.push(process.execArgv[++i]);
      }
    } else if (
      arg.startsWith('--import=') ||
      arg.startsWith('--loader=') ||
      arg.startsWith('--conditions=') ||
      arg.startsWith('--experimental-')
    ) {
      safe.push(arg);
    }
  }
  if (entryPath.endsWith('.ts') && !safe.some((a) => a.includes('tsx'))) {
    safe.push('--import', 'tsx/esm');
  }
  return safe;
}

export function getDefaultTrainingTimeoutMs(): number {
  const parsed = Number(process.env.TRAINING_TIMEOUT_MS);
  if (Number.isFinite(parsed) && parsed >= 50) {
    return Math.min(300_000, Math.floor(parsed));
  }
  return 60_000;
}

function runInWorker<T>(task: WorkerTask, options: WorkerRunOptions = {}): Promise<T> {
  const timeoutMs = options.timeoutMs ?? getDefaultTrainingTimeoutMs();
  const signal = options.signal;

  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new HttpError(499, 'Training cancelled before start.'));
      return;
    }

    const entryPath = resolveWorkerEntryPath();
    const worker = new Worker(entryPath, {
      workerData: task,
      execArgv: getSafeWorkerExecArgv(entryPath),
    });

    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      void worker.terminate();
      reject(new HttpError(499, 'Compute worker cancelled due to client disconnect.'));
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      void worker.terminate();
      reject(
        new TimeoutError(
          `Supervised compute task exceeded timeout (${timeoutMs} ms). Increase TRAINING_TIMEOUT_MS or reduce dataset size.`
        )
      );
    }, timeoutMs);

    worker.once('message', (msg: { ok: boolean; result?: T; error?: string; statusCode?: number }) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (msg.ok && msg.result !== undefined) {
        resolve(msg.result);
      } else {
        const err = new Error(msg.error || 'Worker compute failure.');
        (err as Error & { statusCode?: number }).statusCode = msg.statusCode ?? 500;
        reject(err);
      }
    });

    worker.once('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    });

    worker.once('exit', (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`Compute worker exited unexpectedly with code ${code}.`));
    });
  });
}

export function trainSupervisedInWorker(
  table: TabularDataset,
  req: SupervisedFDDRequest,
  options?: WorkerRunOptions
): Promise<Omit<SupervisedFDDResponse, 'model_id'> & { featureColsUsed: string[] }> {
  return runInWorker({ kind: 'train_supervised', table, req }, options);
}

export function runNoiseStressTestInWorker(
  table: TabularDataset,
  req: NoiseStressTestRequest,
  options?: WorkerRunOptions
): Promise<NoiseStressTestResponse> {
  return runInWorker({ kind: 'noise_stress_test', table, req }, options);
}

export function runBatchMpcaInWorker(
  table: TabularDataset,
  req: BatchMpcaRequest,
  options?: WorkerRunOptions
): Promise<ReturnType<typeof runBatchMpca>> {
  return runInWorker({ kind: 'batch_mpca', table, req }, options);
}

export function generateCustomOptimalDesignInWorker(
  req: CustomOptimalDoeRequest,
  options?: WorkerRunOptions
): Promise<ReturnType<typeof generateCustomOptimalDesign>> {
  return runInWorker({ kind: 'custom_optimal_doe', req }, options);
}

export function runMonteCarloRsmInWorker(
  req: MonteCarloRsmRequest,
  options?: WorkerRunOptions
): Promise<ReturnType<typeof runMonteCarloRsmSimulator>> {
  return runInWorker({ kind: 'monte_carlo_rsm', req }, options);
}

export function identifyFopdtInWorker(
  table: TabularDataset,
  req: FopdtIdRequest,
  options?: WorkerRunOptions
): Promise<ReturnType<typeof identifyFopdtModel>> {
  return runInWorker({ kind: 'fopdt_id', table, req }, options);
}
