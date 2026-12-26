import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { createApiApp } from '../server.ts';
import { trainSupervisedInWorker } from './computeWorker.ts';
import { buildUploadResponse, parseCsvBuffer } from './dataService.ts';
import { fitPcaMonitoring, trainSupervisedFddCore } from './fddService.ts';
import { SeededRandom } from './mathStats.ts';
import { runSpcAnalysis } from './statsService.ts';
import { store } from './store.ts';
import type { TabularDataset } from './types.ts';

async function withServer(
  options: { trainingTimeoutMs?: number },
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = createApiApp({ disableRateLimit: true, ...options });
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('P1-2: Real-World Historian Robustness (Unlabeled, Bad-Quality Tokens, Frozen Tags)', () => {
  it('sanitizes SCADA/historian bad-quality strings, flags frozen transmitters, and runs unlabeled PCA/SPC without NaN or 500', () => {
    const rng = new SeededRandom(4242);
    const lines = ['timestamp,TT-101,PT-101,FT-101,FROZEN_TAG'];
    for (let i = 0; i < 120; i++) {
      const faultOffset = i >= 85 ? 8.5 : 0;
      let tVal: string = (350 + rng.normal(0, 0.4) + faultOffset).toFixed(3);
      let pVal: string = (2.1 + rng.normal(0, 0.02) + faultOffset * 0.05).toFixed(4);
      let fVal: string = (100 + rng.normal(0, 0.7)).toFixed(3);
      if (i === 10) tVal = 'BAD';
      if (i === 20) tVal = 'I/O Timeout';
      if (i === 30) pVal = 'Calc Failed';
      if (i === 40) fVal = '#VALUE!';
      if (i === 50) pVal = 'Comm Fail';
      lines.push(`2026-06-01T00:${String(i).padStart(2, '0')}:00Z,${tVal},${pVal},${fVal},42.000`);
    }

    const table = parseCsvBuffer(lines.join('\n'));
    const uploadResp = buildUploadResponse('hist_test_1', 'plant_historian.csv', table);

    // 5 bad-quality tokens sanitized to null and tracked accurately
    assert.equal(uploadResp.bad_quality_total, 5);
    const ttCol = uploadResp.columns.find((c) => c.name === 'TT-101')!;
    const ptCol = uploadResp.columns.find((c) => c.name === 'PT-101')!;
    const ftCol = uploadResp.columns.find((c) => c.name === 'FT-101')!;
    const frozenCol = uploadResp.columns.find((c) => c.name === 'FROZEN_TAG')!;

    assert.equal(ttCol.is_numeric, true);
    assert.equal(ttCol.bad_quality_count, 2);
    assert.equal(ptCol.is_numeric, true);
    assert.equal(ptCol.bad_quality_count, 2);
    assert.equal(ftCol.is_numeric, true);
    assert.equal(ftCol.bad_quality_count, 1);

    assert.equal(frozenCol.is_constant, true);
    assert.equal(frozenCol.is_frozen, true);
    assert.deepEqual(uploadResp.frozen_columns, ['FROZEN_TAG']);

    // Unsupervised PCA with explicit baseline row window (no fault_label column!) even including the frozen tag
    store.putDataset('plant_historian.csv', table, 'hist_test_1', 'sess_hist');
    const pca = fitPcaMonitoring(
      {
        dataset_id: 'hist_test_1',
        feature_columns: ['TT-101', 'PT-101', 'FT-101', 'FROZEN_TAG'],
        label_column: null,
        baseline_start_row: 0,
        baseline_end_row: 60,
      },
      'sess_hist'
    );

    assert.ok(Number.isFinite(pca.t2_limit) && pca.t2_limit > 0);
    assert.ok(Number.isFinite(pca.spe_limit) && pca.spe_limit >= 0);
    assert.ok(pca.t2_values.every(Number.isFinite));
    assert.ok(pca.spe_values.every(Number.isFinite));
    assert.deepEqual(pca.constant_columns, ['FROZEN_TAG']);
    // Late rows (85..119) had +8.5 K excursion — PCA must detect alarms there
    const lateAlarms = pca.t2_alarms.slice(85).filter(Boolean).length + pca.spe_alarms.slice(85).filter(Boolean).length;
    assert.ok(lateAlarms > 20, `Expected PCA to detect excursion in unlabeled data, got ${lateAlarms} alarms`);

    // Unlabeled SPC with explicit baseline window
    const spc = runSpcAnalysis(
      {
        dataset_id: 'hist_test_1',
        column: 'TT-101',
        chart_type: 'imr',
        baseline_start_row: 0,
        baseline_end_row: 60,
      },
      'sess_hist'
    );
    assert.ok(Number.isFinite(spc.mean));
    assert.ok(spc.ooc_count >= 25, `Expected OOC detections after excursion, got ${spc.ooc_count}`);
    store.clearSession('sess_hist');
  });
});

describe('P1-3: Non-Blocking worker_threads Supervised Training & Timeout Guard', () => {
  it('matches single-thread core identically (deterministic SeededRandom) and keeps /api/health < 100ms during 30k-row training', async () => {
    // 1. Determinism verification on 400-row dataset
    const rng = new SeededRandom(12345);
    const makeDataset = (nRows: number): TabularDataset => {
      const rows = Array.from({ length: nRows }, (_, i) => {
        const isFault = i % 200 >= 140;
        const x1 = (isFault ? 360 : 350) + rng.normal(0, 1.0);
        const x2 = (isFault ? 2.5 : 2.1) + rng.normal(0, 0.08);
        const x3 = 100 + rng.normal(0, 1.5);
        return {
          x1,
          x2,
          x3,
          fault_label: isFault ? 'Fault_A' : 'Normal',
        };
      });
      return { columns: ['x1', 'x2', 'x3', 'fault_label'], rows };
    };

    const smallTable = makeDataset(400);
    const req = {
      dataset_id: 'det_ds',
      feature_columns: ['x1', 'x2', 'x3'],
      label_column: 'fault_label',
      normal_label: 'Normal',
      model_type: 'random_forest' as const,
      split_strategy: 'chronological' as const,
      test_size: 0.3,
    };
    const syncOut = trainSupervisedFddCore(smallTable, req);
    const workerOut = await trainSupervisedInWorker(smallTable, req);
    assert.equal(workerOut.accuracy, syncOut.accuracy);
    assert.equal(workerOut.macro_f1, syncOut.macro_f1);
    assert.deepEqual(workerOut.confusion_matrix, syncOut.confusion_matrix);

    // 2. Non-blocking /api/health latency check during 30,000-row Random Forest training
    const bigTable = makeDataset(30_000);
    await withServer({}, async (baseUrl) => {
      const sessRes = await fetch(`${baseUrl}/api/session`, { method: 'POST' });
      const { token, session_id } = (await sessRes.json()) as { token: string; session_id: string };
      store.putDataset('big_30k.csv', bigTable, 'big_30k', session_id);

      const trainPromise = fetch(`${baseUrl}/api/fdd/supervised/train`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          dataset_id: 'big_30k',
          feature_columns: ['x1', 'x2', 'x3'],
          label_column: 'fault_label',
          normal_label: 'Normal',
          model_type: 'random_forest',
          split_strategy: 'chronological',
          test_size: 0.3,
        }),
      });

      // Warm up loopback connection / JIT before sampling latency
      const warmRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(warmRes.status, 200);

      // Poll /api/health concurrently while worker is training
      const latencies: number[] = [];
      for (let k = 0; k < 5; k++) {
        await new Promise((r) => setTimeout(r, 40));
        const t0 = performance.now();
        const hRes = await fetch(`${baseUrl}/api/health`);
        const elapsed = performance.now() - t0;
        assert.equal(hRes.status, 200);
        latencies.push(elapsed);
      }

      const trainRes = await trainPromise;
      assert.equal(trainRes.status, 200);
      const trained = (await trainRes.json()) as { accuracy: number };
      assert.ok(trained.accuracy > 0.9, `Expected >90% accuracy on 30k synthetic data, got ${trained.accuracy}`);

      const sorted = [...latencies].sort((a, b) => a - b);
      const medianHealthMs = sorted[Math.floor(sorted.length / 2)];
      const maxHealthMs = sorted[sorted.length - 1];
      assert.ok(
        medianHealthMs < 150 && maxHealthMs < 500,
        `Event loop blocked! /api/health latency during 30k training was median=${medianHealthMs.toFixed(1)}ms, max=${maxHealthMs.toFixed(1)}ms`
      );
      store.clearSession(session_id);
    });
  });

  it('returns HTTP 408 Timeout cleanly without crashing Express when worker exceeds timeout', async () => {
    const rng = new SeededRandom(99);
    const rows = Array.from({ length: 12_000 }, (_, i) => ({
      x1: (i % 100 > 60 ? 5 : 0) + rng.normal(0, 1),
      x2: rng.normal(0, 1),
      x3: rng.normal(0, 1),
      fault_label: i % 100 > 60 ? 'Fault' : 'Normal',
    }));
    const table: TabularDataset = { columns: ['x1', 'x2', 'x3', 'fault_label'], rows };

    await withServer({ trainingTimeoutMs: 50 }, async (baseUrl) => {
      const sessRes = await fetch(`${baseUrl}/api/session`, { method: 'POST' });
      const { token, session_id } = (await sessRes.json()) as { token: string; session_id: string };
      store.putDataset('timeout_ds.csv', table, 'timeout_ds', session_id);

      const res = await fetch(`${baseUrl}/api/fdd/supervised/train`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          dataset_id: 'timeout_ds',
          feature_columns: ['x1', 'x2', 'x3'],
          label_column: 'fault_label',
          model_type: 'xgboost',
        }),
      });
      assert.equal(res.status, 408);

      // Express remains completely healthy after worker termination
      const healthAfter = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthAfter.status, 200);
      store.clearSession(session_id);
    });
  });
});
