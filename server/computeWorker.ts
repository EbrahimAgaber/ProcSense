/**
 * Worker-thread offloading for CPU-intensive FDD training & Sim-to-Real noise stress-tests
 * so concurrent Express routes (like /api/health or P&ID scrubbing) never stall on the event loop.
 */

import fs from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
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
  // Packaged Electron cannot load ESM worker_threads from inside app.asar; prefer unpacked copy
  if (THIS_FILE.includes('app.asar') && !THIS_FILE.includes('app.asar.unpacked')) {
    const unpacked = THIS_FILE.replace('app.asar', 'app.asar.unpacked');
    if (fs.existsSync(unpacked)) {
      return unpacked;
    }
  }
  return THIS_FILE;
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

    const worker = new Worker(resolveWorkerEntryPath(), {
      workerData: task,
      execArgv: process.execArgv,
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
