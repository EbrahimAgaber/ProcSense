import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { runBatchMpca } from './batchService.ts';
import {
  generateCustomOptimalDesign,
  runMonteCarloRsmSimulator,
} from './customDoeService.ts';
import { applyFormulaColumn } from './formulaEngine.ts';
import { runHypothesisTest } from './hypothesisService.ts';
import { SeededRandom } from './mathStats.ts';
import {
  computeAttributeAgreement,
  computeLogisticRegression,
  computeReliabilityAnalysis,
} from './reliabilityService.ts';
import { createApiRouter } from './routes.ts';
import { runCapabilityAnalysis, runRegressionAnalysis } from './statsService.ts';
import { store } from './store.ts';
import type { DOEFactorSpec, TabularDataset } from './types.ts';

function makeTable(columns: string[], rows: Array<Record<string, number | string | null>>): TabularDataset {
  return { columns, rows };
}

test('Phase 2A: Capability IDI ranks Weibull/Lognormal over Normal on skewed positive data and computes CIs + Z-bench', () => {
  const rng = new SeededRandom(2026);
  const rows: Array<Record<string, number>> = [];
  for (let i = 0; i < 200; i++) {
    // Generate strongly right-skewed Lognormal data: exp(2.0 + 0.65 * Z)
    const val = Math.exp(2.0 + 0.65 * rng.normal(0, 1));
    rows.push({ impurity_ppm: Number(val.toFixed(4)) });
  }
  const entry = store.putDataset('skewed_idi.csv', makeTable(['impurity_ppm'], rows), undefined, 'p2-sess');
  const res = runCapabilityAnalysis(
    {
      dataset_id: entry.datasetId,
      column: 'impurity_ppm',
      lsl: 0.5,
      usl: 40,
      normal_only: false,
      use_box_cox: true,
    },
    'p2-sess'
  );

  assert.ok(res.distribution_id && res.distribution_id.length >= 4, 'Expected distribution_id array on CapabilityResult');
  const best = res.distribution_id.find((c) => c.is_best_fit);
  assert.ok(best, 'Expected a best-fit distribution candidate');
  assert.notEqual(best.distribution, 'Normal');
  assert.ok(
    best.distribution === 'Lognormal' ||
      best.distribution === 'Gamma' ||
      best.distribution === 'Weibull',
    `Expected skewed positive distribution to win AIC, got ${best.distribution}`
  );
  assert.ok(res.confidence_intervals?.cp && res.confidence_intervals?.cpk, 'Expected 95% confidence_intervals');
  assert.ok(res.confidence_intervals.cp[0] <= res.cp && res.cp <= res.confidence_intervals.cp[1]);
  assert.ok(res.confidence_intervals.cpk[0] <= res.cpk && res.cpk <= res.confidence_intervals.cpk[1]);
  assert.ok(res.z_bench !== null && res.z_bench !== undefined && Number.isFinite(res.z_bench), 'Expected finite z_bench');
});

test('Phase 2A: Regression Cook Distance + Hat leverage flag high-leverage outlier and 95% PI brackets fitted', () => {
  const rng = new SeededRandom(77);
  const rows: Array<Record<string, number>> = [];
  for (let i = 0; i < 40; i++) {
    const x = 10 + i * 0.5;
    const y = 3.0 + 2.5 * x + rng.normal(0, 0.3);
    rows.push({ x, y });
  }
  // Inject high-leverage vertical outlier
  rows.push({ x: 80, y: 15 });

  const entry = store.putDataset('reg_cooks.csv', makeTable(['x', 'y'], rows), undefined, 'p2-sess');
  const res = runRegressionAnalysis(
    {
      dataset_id: entry.datasetId,
      response_column: 'y',
      predictor_columns: ['x'],
      normal_only: false,
    },
    'p2-sess'
  );

  assert.ok(res.diagnostics, 'Expected diagnostics block');
  assert.ok(res.cooks_d && res.cooks_d.length === rows.length);
  assert.ok(res.leverage && res.leverage.length === rows.length);
  assert.ok(res.pred_ci_low && res.pred_ci_high);
  assert.ok((res.diagnostics.max_cooks_d ?? 0) > 1.0, 'Injected outlier should have Cook D > 1');
  assert.ok(res.diagnostics.high_influence_indices?.includes(40), 'Row 40 should be flagged high-influence');
  for (let i = 0; i < res.fitted.length; i++) {
    assert.ok(res.pred_ci_low[i] <= res.fitted[i]);
    assert.ok(res.fitted[i] <= res.pred_ci_high[i]);
  }
});

test('Phase 2B: Reliability Kaplan-Meier + right-censored 2P Weibull MLE recovers beta/eta and B10 < B50 < B90', () => {
  const rng = new SeededRandom(1234);
  const trueBeta = 2.2;
  const trueEta = 500;
  const rows: Array<Record<string, number>> = [];
  for (let i = 0; i < 120; i++) {
    const u = Math.max(1e-6, Math.min(1 - 1e-6, rng.next()));
    const tFail = trueEta * Math.pow(-Math.log(1 - u), 1 / trueBeta);
    const censorTime = 650;
    if (tFail > censorTime) {
      rows.push({ hours: censorTime, failed: 0 });
    } else {
      rows.push({ hours: Number(tFail.toFixed(2)), failed: 1 });
    }
  }
  const table = makeTable(['hours', 'failed'], rows);
  const res = computeReliabilityAnalysis(table, {
    time_column: 'hours',
    event_column: 'failed',
  });

  assert.ok(res.n_events > 60 && res.n_censored > 5);
  assert.ok(res.weibull.shape_beta > 1.7 && res.weibull.shape_beta < 2.8, `beta=${res.weibull.shape_beta}`);
  assert.ok(res.weibull.scale_eta > 420 && res.weibull.scale_eta < 580, `eta=${res.weibull.scale_eta}`);
  assert.ok(res.weibull.b10_life < res.weibull.b50_life && res.weibull.b50_life < res.weibull.b90_life);
  assert.match(res.weibull.failure_regime, /Wear-Out/);
  assert.ok(res.km_curve.length > 5);
});

test('Phase 2B: Binary Logistic Regression IRLS recovers positive odds ratio and high ROC-AUC', () => {
  const rng = new SeededRandom(99);
  const rows: Array<Record<string, number | string>> = [];
  for (let i = 0; i < 120; i++) {
    const temp = 330 + rng.normal(0, 12);
    const prob = 1 / (1 + Math.exp(-(0.35 * (temp - 332))));
    const outcome = rng.next() < prob ? 'Fail' : 'Pass';
    rows.push({ temp: Number(temp.toFixed(2)), outcome });
  }
  const table = makeTable(['temp', 'outcome'], rows);
  const res = computeLogisticRegression(table, {
    target_column: 'outcome',
    predictor_columns: ['temp'],
    positive_label: 'Fail',
  });

  const tempCoef = res.coefficients.find((c) => c.term === 'temp');
  assert.ok(tempCoef, 'Expected temp coefficient');
  assert.ok(tempCoef.estimate > 0.15, `Expected positive slope, got ${tempCoef.estimate}`);
  assert.ok((tempCoef.odds_ratio ?? 0) > 1.15);
  assert.ok(res.roc_auc > 0.88, `Expected ROC-AUC > 0.88, got ${res.roc_auc}`);
});

test('Phase 2B: Attribute Agreement computes exact Fleiss Kappa = 1.0 on unanimous ratings', () => {
  const rows: Array<Record<string, string>> = [];
  for (let i = 0; i < 20; i++) {
    const label = i % 2 === 0 ? 'Pass' : 'Fail';
    rows.push({ r1: label, r2: label, r3: label, gold: label });
  }
  const table = makeTable(['r1', 'r2', 'r3', 'gold'], rows);
  const res = computeAttributeAgreement(table, {
    rater_columns: ['r1', 'r2', 'r3'],
    reference_column: 'gold',
  });

  assert.equal(res.fleiss_kappa, 1);
  assert.equal(res.overall_agreement_pct, 100);
  assert.equal(res.vs_reference?.length, 3);
  assert.equal(res.vs_reference?.[0].accuracy_pct, 100);
});

test('Phase 2B: Welch One-Way ANOVA + Games-Howell detects unequal-variance mean shift', () => {
  const rng = new SeededRandom(55);
  const rows: Array<Record<string, number | string>> = [];
  for (let i = 0; i < 25; i++) rows.push({ grp: 'A', val: 10 + rng.normal(0, 0.5) });
  for (let i = 0; i < 25; i++) rows.push({ grp: 'B', val: 10.2 + rng.normal(0, 4.0) });
  for (let i = 0; i < 25; i++) rows.push({ grp: 'C', val: 18.0 + rng.normal(0, 1.5) });
  const entry = store.putDataset('welch.csv', makeTable(['grp', 'val'], rows), undefined, 'p2-sess');
  const res = runHypothesisTest(
    {
      dataset_id: entry.datasetId,
      test_type: 'welch_anova',
      value_column: 'val',
      group_column: 'grp',
      alpha: 0.05,
    },
    'p2-sess'
  );

  assert.equal(res.reject_null, true);
  assert.ok(res.p_value < 0.001);
  assert.ok((res.pairwise?.length ?? 0) === 3);
  assert.ok(res.groups?.every((g) => Boolean(g.letters)));
});

test('Phase 2C: Custom D-Optimal & I-Optimal DOE enforce constraints and Monte Carlo matches analytical defect rate', () => {
  const factors: DOEFactorSpec[] = [
    { id: 'A', name: 'Temp', units: 'K', low: 320, high: 360 },
    { id: 'B', name: 'Flow', units: 'L/min', low: 80, high: 120 },
    { id: 'C', name: 'Catalyst', units: 'wt%', low: 1, high: 5 },
  ];
  const dOpt = generateCustomOptimalDesign({
    factors,
    n_runs: 16,
    model_order: 'quadratic',
    criterion: 'D',
    constraints: [{ coefficients: { A: 1, B: 1 }, rhs: 0.8 }],
    n_starts: 3,
    seed: 11,
  });
  assert.equal(dOpt.runs.length, 16);
  assert.ok(dOpt.d_efficiency_pct > 25);
  for (const r of dOpt.runs) {
    assert.ok(r.coded.A + r.coded.B <= 0.8 + 1e-6, 'Linear constraint violated');
  }

  const iOpt = generateCustomOptimalDesign({
    factors,
    n_runs: 16,
    model_order: 'quadratic',
    criterion: 'I',
    n_starts: 3,
    seed: 11,
  });
  assert.equal(iOpt.runs.length, 16);
  assert.ok(iOpt.avg_pred_variance > 0);

  // Monte Carlo check: Y = 100 + 0*X + N(0, sigma=2), LSL=96 -> P(Y < 96) = Phi(-2) ≈ 2.275%
  const mc = runMonteCarloRsmSimulator({
    factors,
    terms: [{ term: 'Intercept', coef: 100 }],
    rmse: 2.0,
    nominal_natural: { A: 340, B: 100, C: 3 },
    factor_noise_std_natural: { A: 0, B: 0, C: 0 },
    lsl: 96,
    usl: null,
    n_samples: 20000,
    seed: 42,
  });
  assert.ok(mc.defect_rate_pct > 1.8 && mc.defect_rate_pct < 2.8, `defect_rate=${mc.defect_rate_pct}`);
  assert.ok(mc.cpk_simulated !== null && mc.cpk_simulated > 0.6 && mc.cpk_simulated < 0.75);
});

test('Phase 2D: Batch MPCA detects anomalous batch and generates +/- 3-sigma Golden-Batch corridors', () => {
  const rng = new SeededRandom(314);
  const rows: Array<Record<string, number | string>> = [];
  for (let b = 1; b <= 10; b++) {
    const batchId = `B${String(b).padStart(2, '0')}`;
    const isFaulty = b === 10;
    for (let t = 0; t < 20; t++) {
      const baseT = 320 + 20 * Math.sin((t / 19) * Math.PI);
      const baseP = 2.0 + 0.5 * (t / 19);
      const temp = baseT + rng.normal(0, 0.5) + (isFaulty && t >= 10 ? 18 : 0);
      const pres = baseP + rng.normal(0, 0.05) + (isFaulty && t >= 10 ? 1.5 : 0);
      rows.push({ batch_id: batchId, step: t, TT_101: Number(temp.toFixed(3)), PT_101: Number(pres.toFixed(3)) });
    }
  }
  const table = makeTable(['batch_id', 'step', 'TT_101', 'PT_101'], rows);
  const res = runBatchMpca(table, {
    dataset_id: 'mem',
    batch_id_column: 'batch_id',
    feature_columns: ['TT_101', 'PT_101'],
    time_column: 'step',
    n_time_slices: 20,
    n_components: 2,
    reference_batches: ['B01', 'B02', 'B03', 'B04', 'B05', 'B06', 'B07', 'B08', 'B09'],
  });

  assert.equal(res.n_batches, 10);
  assert.ok(res.anomalous_batches.includes('B10'), `Expected B10 anomalous, got ${res.anomalous_batches.join(',')}`);
  assert.equal(res.corridors.length, 2);
  assert.equal(res.corridors[0].upper_3sigma.length, 20);
  assert.ok(res.corridors[0].upper_3sigma[10] > res.corridors[0].mean[10]);
  assert.ok(res.corridors[0].lower_3sigma[10] < res.corridors[0].mean[10]);
});

test('Phase 2E: Formula Engine evaluates compound boolean and/or/not expressions', () => {
  const table = makeTable(
    ['T', 'F'],
    [
      { T: 360, F: 60 },
      { T: 360, F: 90 },
      { T: 340, F: 60 },
      { T: 340, F: 90 },
    ]
  );
  const out = applyFormulaColumn(table, 'alarm', 'if([T] > 350 and [F] < 75, 1, 0)');
  assert.deepEqual(
    out.rows.map((r) => r.alarm),
    [1, 0, 0, 0]
  );

  const outOr = applyFormulaColumn(table, 'either', 'if(([T] > 350 or [F] < 75) and not ([T] == 340), 1, 0)');
  assert.deepEqual(
    outOr.rows.map((r) => r.either),
    [1, 1, 0, 0]
  );
});

test('Phase 2 HTTP E2E: All 6 new Phase 2 endpoints respond 200 with valid payloads', async () => {
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use('/api', createApiRouter({ disableRateLimit: true }));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const base = `http://127.0.0.1:${addr.port}/api`;

  try {
    const sessRes = await fetch(`${base}/session`, { method: 'POST' });
    const { token } = (await sessRes.json()) as { token: string };
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    // Upload a compact CSV suitable for reliability + logistic + attribute + batch MPCA
    const csvLines = ['batch_id,step,t_fail,failed,x1,r1,r2'];
    const rng = new SeededRandom(17);
    for (let b = 1; b <= 6; b++) {
      for (let s = 0; s < 10; s++) {
        const tf = (100 + b * 40 + s * 5 + rng.next() * 10).toFixed(1);
        const fail = s % 3 === 0 ? 0 : 1;
        const x1 = (fail === 1 ? 10 : 2) + rng.normal(0, 1);
        const rat = s % 2 === 0 ? 'Pass' : 'Fail';
        csvLines.push(`B${b},${s},${tf},${fail},${x1.toFixed(2)},${rat},${rat}`);
      }
    }
    const form = new FormData();
    form.append('file', new Blob([csvLines.join('\n')], { type: 'text/csv' }), 'p2_e2e.csv');
    const upRes = await fetch(`${base}/data/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    assert.equal(upRes.status, 200);
    const { dataset_id } = (await upRes.json()) as { dataset_id: string };

    // 1. /stats/reliability
    const relRes = await fetch(`${base}/stats/reliability`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ dataset_id, time_column: 't_fail', event_column: 'failed' }),
    });
    assert.equal(relRes.status, 200);
    const relJson = (await relRes.json()) as { weibull: { shape_beta: number } };
    assert.ok(relJson.weibull.shape_beta > 0);

    // 2. /stats/logistic
    const logRes = await fetch(`${base}/stats/logistic`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ dataset_id, target_column: 'failed', predictor_columns: ['x1'], positive_label: 1 }),
    });
    assert.equal(logRes.status, 200);
    const logJson = (await logRes.json()) as { roc_auc: number };
    assert.ok(logJson.roc_auc > 0.85);

    // 3. /stats/attribute-msa
    const attRes = await fetch(`${base}/stats/attribute-msa`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ dataset_id, rater_columns: ['r1', 'r2'] }),
    });
    assert.equal(attRes.status, 200);
    const attJson = (await attRes.json()) as { fleiss_kappa: number };
    assert.equal(attJson.fleiss_kappa, 1);

    // 4. /doe/custom-optimal
    const optRes = await fetch(`${base}/doe/custom-optimal`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        factors: [
          { id: 'A', name: 'Temp', units: 'K', low: 300, high: 350 },
          { id: 'B', name: 'Pres', units: 'bar', low: 1, high: 5 },
        ],
        n_runs: 10,
        criterion: 'D',
      }),
    });
    assert.equal(optRes.status, 200);
    const optJson = (await optRes.json()) as { runs: unknown[] };
    assert.equal(optJson.runs.length, 10);

    // 5. /doe/monte-carlo
    const mcRes = await fetch(`${base}/doe/monte-carlo`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        factors: [
          { id: 'A', name: 'Temp', units: 'K', low: 300, high: 350 },
          { id: 'B', name: 'Pres', units: 'bar', low: 1, high: 5 },
        ],
        terms: [{ term: 'Intercept', coef: 85 }],
        rmse: 1.5,
        nominal_natural: { A: 325, B: 3 },
        factor_noise_std_natural: { A: 1, B: 0.1 },
        lsl: 80,
        n_samples: 2000,
      }),
    });
    assert.equal(mcRes.status, 200);
    const mcJson = (await mcRes.json()) as { n_samples: number };
    assert.equal(mcJson.n_samples, 2000);

    // 6. /fdd/batch-mpca
    const mpcaRes = await fetch(`${base}/fdd/batch-mpca`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        dataset_id,
        batch_id_column: 'batch_id',
        feature_columns: ['t_fail', 'x1'],
        time_column: 'step',
        n_time_slices: 10,
        n_components: 2,
      }),
    });
    assert.equal(mpcaRes.status, 200);
    const mpcaJson = (await mpcaRes.json()) as { n_batches: number; corridors: unknown[] };
    assert.equal(mpcaJson.n_batches, 6);
    assert.equal(mpcaJson.corridors.length, 2);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
