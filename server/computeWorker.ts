/**
 * Worker-thread offloading for CPU-intensive FDD training & Sim-to-Real noise stress-tests
 * so concurrent Express routes (like /api/health or P&ID scrubbing) never stall on the event loop.
 */

import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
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

function runInWorker<T>(task: WorkerTask, timeoutMs = 45_000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const worker = new Worker(THIS_FILE, {
      workerData: task,
      execArgv: process.execArgv,
    });

    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      void worker.terminate();
      reject(new Error('Compute task timed out.'));
    }, timeoutMs);

    worker.once('message', (msg: { ok: boolean; result?: T; error?: string; statusCode?: number }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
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
      clearTimeout(timer);
      reject(err);
    });

    worker.once('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`Compute worker exited unexpectedly with code ${code}.`));
    });
  });
}

export function trainSupervisedInWorker(
  table: TabularDataset,
  req: SupervisedFDDRequest
): Promise<Omit<SupervisedFDDResponse, 'model_id'> & { featureColsUsed: string[] }> {
  return runInWorker({ kind: 'train_supervised', table, req });
}

export function runNoiseStressTestInWorker(
  table: TabularDataset,
  req: NoiseStressTestRequest
): Promise<NoiseStressTestResponse> {
  return runInWorker({ kind: 'noise_stress_test', table, req });
}
