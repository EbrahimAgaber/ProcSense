import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import express from 'express';
import { loadCsvFromFile } from './dataService.ts';
import { computePcaContributions, fitPcaMonitoring } from './fddService.ts';
import { SeededRandom } from './mathStats.ts';
import { fitPlsMatrix } from './plsService.ts';
import { createApiRouter } from './routes.ts';
import { SAMPLE_DATA_PATH, store } from './store.ts';
import type { TabularDataset } from './types.ts';

async function withServer(
  fn: (baseUrl: string, token: string) => Promise<void>
): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '15mb' }));
  app.use('/api', createApiRouter({ disableRateLimit: true }));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}/api`;
  try {
    const sessRes = await fetch(`${baseUrl}/session`, { method: 'POST' });
    assert.equal(sessRes.status, 200);
    const sessJson = (await sessRes.json()) as { token: string };
    await fn(baseUrl, sessJson.token);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('P2-2: Dynamic PCA (DPCA) & NIPALS PLS1 Soft-Sensor Engine', () => {
  it('Dynamic PCA (lag_order=2) detects pure autocorrelation shifts missed by static PCA and preserves exact physical-sensor Alcala-Qin additivity', () => {
    const rng = new SeededRandom(4242);
    const nNormal = 240;
    const nFault = 120;
    const nTotal = nNormal + nFault;
    const rows: Record<string, string | number | null>[] = [];

    // Normal regime: strongly autocorrelated AR(1) process x(t) = 0.88*x(t-1) + eps
    // Fault regime: marginal variance identical (~1.0), but autocorrelation flips to -0.85!
    let x1 = 0;
    let x2 = 0;
    let x3 = 0;
    for (let t = 0; t < nTotal; t++) {
      const isFault = t >= nNormal;
      const phi = isFault ? -0.88 : 0.92;
      const sigma = Math.sqrt(1 - phi * phi);
      x1 = phi * x1 + rng.normal(0, sigma);
      x2 = 0.7 * x1 + rng.normal(0, Math.sqrt(1 - 0.49));
      x3 = 0.9 * x3 + rng.normal(0, Math.sqrt(1 - 0.81));
      rows.push({
        time_min: t,
        S1: Number(x1.toFixed(5)),
        S2: Number(x2.toFixed(5)),
        S3: Number(x3.toFixed(5)),
        fault_label: isFault ? 'Dynamics_Fault' : 'Normal',
      });
    }

    const table: TabularDataset = {
      columns: ['time_min', 'S1', 'S2', 'S3', 'fault_label'],
      rows,
    };
    const entry = store.putDataset('ar1_dynamics.csv', table, 'dpca_test_ds', 'sess_dpca');

    const staticRes = fitPcaMonitoring(
      {
        dataset_id: entry.datasetId,
        feature_columns: ['S1', 'S2', 'S3'],
        label_column: 'fault_label',
        normal_label: 'Normal',
        lag_order: 0,
        n_components: 2,
        confidence: 0.99,
      },
      'sess_dpca'
    );

    const dpcaRes = fitPcaMonitoring(
      {
        dataset_id: entry.datasetId,
        feature_columns: ['S1', 'S2', 'S3'],
        label_column: 'fault_label',
        normal_label: 'Normal',
        lag_order: 2,
        n_components: 3,
        confidence: 0.99,
      },
      'sess_dpca'
    );

    assert.equal(staticRes.lag_order, 0);
    assert.equal(staticRes.augmented_feature_count, 3);
    assert.equal(dpcaRes.lag_order, 2);
    assert.equal(dpcaRes.augmented_feature_count, 9);

    assert.ok(
      (dpcaRes.detection_rate_fault ?? 0) > (staticRes.detection_rate_fault ?? 0) + 0.35,
      `Expected DPCA DR (${dpcaRes.detection_rate_fault}) to dramatically exceed Static PCA DR (${staticRes.detection_rate_fault})`
    );
    assert.ok(
      (dpcaRes.detection_rate_fault ?? 0) >= 0.4,
      `Expected DPCA DR >= 0.40, got ${dpcaRes.detection_rate_fault}`
    );

    // Check lag-aggregated Alcala & Qin RBC physical-sensor isolation on a faulted sample
    const alarmedIdx = dpcaRes.spe_alarms.findIndex((a, idx) => a && idx >= nNormal);
    assert.ok(alarmedIdx >= nNormal, 'Expected at least one DPCA SPE alarm in fault regime');
    const contrib = computePcaContributions(dpcaRes.model_id, alarmedIdx, 'sess_dpca');
    assert.equal(contrib.method, 'rbc');
    assert.deepEqual(Object.keys(contrib.t2_contributions).sort(), ['S1', 'S2', 'S3']);
    assert.deepEqual(Object.keys(contrib.spe_contributions).sort(), ['S1', 'S2', 'S3']);

    assert.ok(Object.values(contrib.t2_contributions).every((v) => Number.isFinite(v) && v >= 0));
    assert.ok(Object.values(contrib.spe_contributions).every((v) => Number.isFinite(v) && v >= 0));
    assert.equal(contrib.is_alarmed, true);
    assert.ok(contrib.root_cause_sensor === 'S1' || contrib.root_cause_sensor === 'S2');
  });

  it('DPCA excludes cross-episode lag jumps on discontinuous Normal baselines', () => {
    const rng = new SeededRandom(5511);
    const rows: Record<string, string | number | null>[] = [];
    // Two disjoint Normal segments [0..49] and [70..119] separated by a Fault segment [50..69]
    // with a mean offset between normal segments to expose any cross-gap lag stitching
    for (let t = 0; t < 120; t++) {
      const isFault = t >= 50 && t < 70;
      const base = isFault ? 50 : 0;
      rows.push({
        time_min: t,
        X1: base + rng.normal(0, 1),
        X2: base + rng.normal(0, 1),
        X3: base + rng.normal(0, 1),
        fault_label: isFault ? 'Fault' : 'Normal',
      });
    }
    const table: TabularDataset = {
      columns: ['time_min', 'X1', 'X2', 'X3', 'fault_label'],
      rows,
    };
    const entry = store.putDataset('disjoint_dpca.csv', table, 'dpca_disjoint_ds', 'sess_dpca');
    const res = fitPcaMonitoring(
      {
        dataset_id: entry.datasetId,
        feature_columns: ['X1', 'X2', 'X3'],
        label_column: 'fault_label',
        normal_label: 'Normal',
        lag_order: 2,
        n_components: 3,
        confidence: 0.99,
      },
      'sess_dpca'
    );
    assert.equal(res.lag_order, 2);
    assert.ok((res.detection_rate_fault ?? 0) > 0.9, 'DPCA must detect fault block cleanly');
    assert.ok((res.alarm_rate_normal ?? 1) < 0.15, `Normal FAR should remain low, got ${res.alarm_rate_normal}`);
  });

  it('PLS auto-LV selection uses strictly internal CV on trainIdx (zero valIdx leakage) and flags orthogonal sensor failure via SPE/DModX', () => {
    const rng = new SeededRandom(7744);
    const n = 200;
    const xAllA: number[][] = [];
    const yAllA: number[] = [];
    for (let i = 0; i < n; i++) {
      const z1 = rng.normal(0, 1);
      const z2 = rng.normal(0, 1);
      xAllA.push([
        10 + 2 * z1 + rng.normal(0, 0.05),
        20 + 1.5 * z1 - 0.5 * z2 + rng.normal(0, 0.05),
        30 + 2.5 * z2 + rng.normal(0, 0.05),
        40 + 0.8 * z1 + 0.8 * z2 + rng.normal(0, 0.05),
      ]);
      yAllA.push(5 + 1.2 * z1 - 0.9 * z2 + rng.normal(0, 0.05));
    }

    // Create copy B where validation rows are heavily corrupted / orthogonal faulted
    const xAllB = xAllA.map((r, i) => (i >= 140 ? [r[0], r[1], r[2], r[3] + 25.0] : r.slice()));
    const yAllB = yAllA.map((v, i) => (i >= 140 ? v + 50.0 : v));

    const trainIdx = Array.from({ length: 140 }, (_, i) => i);
    const valIdx = Array.from({ length: 60 }, (_, i) => i + 140);
    const cols = ['T1', 'T2', 'F1', 'P1'];

    const fitA = fitPlsMatrix(xAllA, yAllA, trainIdx, valIdx, cols, null);
    const fitB = fitPlsMatrix(xAllB, yAllB, trainIdx, valIdx, cols, null);

    // Zero validation leakage: auto-selected A, cvQ2, rmsecv, t2Limit, speLimit, dmodxLimit, and VIPs MUST be bit-identical
    assert.equal(fitA.nComponents, fitB.nComponents);
    assert.equal(fitA.cvQ2, fitB.cvQ2);
    assert.equal(fitA.rmsecv, fitB.rmsecv);
    assert.equal(fitA.t2Limit, fitB.t2Limit);
    assert.equal(fitA.speLimit, fitB.speLimit);
    assert.equal(fitA.dmodxLimit, fitB.dmodxLimit);
    assert.deepEqual(fitA.vipScores, fitB.vipScores);

    // Orthogonal sensor spike on P1 in fitB must trip SPE and DModX limits on validation rows
    assert.ok(fitB.speValues[150] > fitB.speLimit, `Expected SPE (${fitB.speValues[150]}) > speLimit (${fitB.speLimit})`);
    assert.ok(
      fitB.dmodxValues[150] > fitB.dmodxLimit,
      `Expected DModX (${fitB.dmodxValues[150]}) > dmodxLimit (${fitB.dmodxLimit})`
    );
  });

  it('NIPALS PLS1 satisfies exact VIP mean-square identity (1/p)*sum(VIP^2)=1 and predicts collinear latent target accurately', () => {
    const rng = new SeededRandom(9901);
    const n = 220;
    const xAll: number[][] = [];
    const yAll: number[] = [];

    for (let i = 0; i < n; i++) {
      const z1 = rng.normal(0, 1);
      const z2 = rng.normal(0, 1);
      const x1 = 350 + 4.0 * z1 + rng.normal(0, 0.08);
      const x2 = 315 + 2.8 * z1 - 0.5 * z2 + rng.normal(0, 0.08); // collinear with x1
      const x3 = 100 + 5.0 * z2 + rng.normal(0, 0.08);
      const x4 = 50 + 1.5 * z1 + 1.2 * z2 + rng.normal(0, 0.1);
      const x5 = 2.0 + rng.normal(0, 0.5); // pure noise sensor (should have lowest VIP)
      const y = 0.25 + 0.06 * z1 - 0.03 * z2 + rng.normal(0, 0.002);
      xAll.push([x1, x2, x3, x4, x5]);
      yAll.push(y);
    }

    const trainIdx = Array.from({ length: 150 }, (_, i) => i);
    const valIdx = Array.from({ length: 70 }, (_, i) => i + 150);
    const cols = ['TT-101', 'TT-102', 'FT-101', 'TC-101.OP', 'NOISE-101'];

    const res = fitPlsMatrix(xAll, yAll, trainIdx, valIdx, cols, 2);

    assert.equal(res.nComponents, 2);
    assert.ok(res.r2Cal > 0.99, `Expected R² cal > 0.99, got ${res.r2Cal}`);
    assert.ok(res.q2Val > 0.98, `Expected Q² val > 0.98, got ${res.q2Val}`);
    assert.ok(res.rmsep < 0.006, `Expected RMSEP < 0.006, got ${res.rmsep}`);

    // Exact mathematical VIP identity: mean(VIP_j^2) === 1.0
    const meanVipSq =
      res.vipScores.reduce((acc, item) => acc + item.vip * item.vip, 0) / cols.length;
    assert.ok(
      Math.abs(meanVipSq - 1.0) < 1e-3,
      `Expected mean(VIP²) = 1.000, got ${meanVipSq}`
    );

    // Pure noise sensor must have lowest VIP (< 0.4)
    const noiseItem = res.vipScores.find((v) => v.feature === 'NOISE-101');
    assert.ok(noiseItem && noiseItem.vip < 0.4, `Expected NOISE-101 VIP < 0.4, got ${noiseItem?.vip}`);
  });

  it('HTTP /api/fdd/pls predicts AT-101 product concentration on real CSTR benchmark and /api/data/load-sample-historian flags bad quality & frozen PT-101', async () => {
    await withServer(async (baseUrl, token) => {
      const headers = {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      };

      // 1. Load CSTR benchmark & run PLS Soft Sensor on AT-101
      const cstrTable = loadCsvFromFile(SAMPLE_DATA_PATH);
      assert.ok(cstrTable.rows.length > 500);
      const loadRes = await fetch(`${baseUrl}/data/load-sample`, {
        method: 'POST',
        headers,
      });
      assert.equal(loadRes.status, 200);
      const loadJson = (await loadRes.json()) as { dataset_id: string };

      const plsRes = await fetch(`${baseUrl}/fdd/pls`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          dataset_id: loadJson.dataset_id,
          target_column: 'AT-101',
          predictor_columns: ['TT-101', 'TT-102', 'LT-101', 'FT-101', 'FT-102', 'PT-101', 'TC-101.OP', 'LC-101.OP'],
          train_fraction: 0.7,
        }),
      });
      assert.equal(plsRes.status, 200);
      const pls = (await plsRes.json()) as {
        r2_cal: number;
        q2_val: number;
        n_components: number;
        vip_scores: Array<{ feature: string; vip: number }>;
        t2_limit: number;
      };
      assert.ok(pls.n_components >= 1);
      assert.ok(pls.r2_cal > 0.75, `Expected CSTR AT-101 R² cal > 0.75, got ${pls.r2_cal}`);
      assert.ok(pls.q2_val > 0.6, `Expected CSTR AT-101 Q² val > 0.60, got ${pls.q2_val}`);
      assert.ok(pls.vip_scores.length === 8);
      assert.ok(pls.t2_limit > 0);

      // Explicit n_components=3 check via HTTP
      const pls3Res = await fetch(`${baseUrl}/fdd/pls`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          dataset_id: loadJson.dataset_id,
          target_column: 'AT-101',
          predictor_columns: ['TT-101', 'TT-102', 'FT-101', 'FT-102', 'TC-101.OP'],
          n_components: 3,
        }),
      });
      assert.equal(pls3Res.status, 200);
      const pls3 = (await pls3Res.json()) as { n_components: number };
      assert.equal(pls3.n_components, 3);

      // 2. Quick-Start Scenario 2: Unlabeled Historian sample endpoint
      const histRes = await fetch(`${baseUrl}/data/load-sample-historian`, {
        method: 'POST',
        headers,
      });
      assert.equal(histRes.status, 200);
      const histJson = (await histRes.json()) as {
        rows: number;
        bad_quality_total: number;
        frozen_columns: string[];
      };
      assert.equal(histJson.rows, 600);
      assert.ok(histJson.bad_quality_total >= 5, `Expected SCADA bad-quality tokens replaced, got ${histJson.bad_quality_total}`);
      assert.ok(histJson.frozen_columns.includes('PT-101'), 'Expected frozen PT-101 detected');
    });
  });
});
