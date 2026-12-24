import assert from 'node:assert/strict';
import test from 'node:test';
import { loadCsvFromFile } from './dataService.ts';
import {
  fUpperPValue,
  jacobiEigenSymmetric,
  normCdf,
  SeededRandom,
  tCritical,
  tTwoTailedPValue,
} from './mathStats.ts';
import {
  andersonDarlingNormality,
  computeCapability,
  computeRegression,
  computeSpcChart,
  runCapabilityAnalysis,
  runRegressionAnalysis,
  runSpcAnalysis,
} from './statsService.ts';
import { SAMPLE_DATA_PATH, store } from './store.ts';

test('normal CDF, Student-t, and F p-values match statistical tables', () => {
  assert.ok(Math.abs(normCdf(0) - 0.5) < 1e-6);
  assert.ok(Math.abs(normCdf(1.96) - 0.975) < 5e-4);
  assert.ok(Math.abs(normCdf(-1.96) - 0.025) < 5e-4);

  // t(df=20, t=2.086) -> two-tailed p = 0.05
  assert.ok(Math.abs(tTwoTailedPValue(2.086, 20) - 0.05) < 1e-3);
  assert.ok(Math.abs(tCritical(0.05, 20) - 2.086) < 2e-3);

  // F(df1=3, df2=20, F=3.0984) -> upper tail p = 0.05
  assert.ok(Math.abs(fUpperPValue(3.0984, 3, 20) - 0.05) < 2e-3);
});

test('SPC control charts detect Rule 1 spikes, Rule 2 shifts, EWMA & CUSUM drifts', () => {
  const rng = new SeededRandom(123);
  const n = 120;
  const values: number[] = [];
  const timestamps: number[] = [];
  const rowIndices: number[] = [];
  const baselineMask: boolean[] = [];

  for (let i = 0; i < n; i++) {
    let v = 100 + rng.normal(0, 1);
    if (i === 75) v = 106.5; // Clear Rule 1 (+6.5 sigma) spike
    if (i >= 90) v = 102.2 + rng.normal(0, 0.5); // Persistent +2.2 sigma mean shift
    values.push(v);
    timestamps.push(i);
    rowIndices.push(i);
    baselineMask.push(i < 60);
  }

  const imr = computeSpcChart({
    column: 'TT-101',
    values,
    timestamps,
    rowIndices,
    baselineMask,
    chartType: 'imr',
  });
  assert.equal(imr.primary_chart.ooc_mask[75], true, 'I-MR should flag +6.5 sigma spike');
  assert.ok(imr.violations.some((v) => v.rule.includes('Rule 1')), 'Rule 1 violation expected');
  assert.ok(imr.violations.some((v) => v.rule.includes('Rule 2')), 'Rule 2 run shift expected');
  assert.ok(imr.secondary_chart !== null, 'I-MR includes MR secondary chart');

  const xbar = computeSpcChart({
    column: 'TT-101',
    values,
    timestamps,
    rowIndices,
    baselineMask,
    chartType: 'xbar_r',
    subgroupSize: 5,
  });
  assert.equal(xbar.n_points, 24);
  assert.ok(xbar.ooc_count >= 5, 'Xbar-R should flag shifted subgroups');

  const ewma = computeSpcChart({
    column: 'TT-101',
    values,
    timestamps,
    rowIndices,
    baselineMask,
    chartType: 'ewma',
    ewmaLambda: 0.2,
    ewmaL: 3.0,
  });
  assert.ok(ewma.ooc_count >= 15, 'EWMA should detect sustained +2.2 sigma shift');

  const cusum = computeSpcChart({
    column: 'TT-101',
    values,
    timestamps,
    rowIndices,
    baselineMask,
    chartType: 'cusum',
    cusumK: 0.5,
    cusumH: 5.0,
  });
  assert.ok(cusum.ooc_count >= 15, 'CUSUM should detect sustained +2.2 sigma shift');
});

test('Process capability indices (Cp, Cpk, Pp, Ppk, Cpm) and Anderson-Darling normality', () => {
  const rng = new SeededRandom(77);
  const normalSamples = Array.from({ length: 400 }, () => 50 + rng.normal(0, 2));
  const cap = computeCapability({
    column: 'LT-101',
    values: normalSamples,
    lsl: 41,
    usl: 59,
    target: 50,
  });

  // Tolerance = 18, 6*sigma = 12 -> theoretical Cp = Cpk = Pp = Ppk = 1.50
  assert.ok(Math.abs(cap.cp - 1.5) < 0.2, `Expected Cp ~ 1.5, got ${cap.cp}`);
  assert.ok(Math.abs(cap.cpk - 1.5) < 0.2, `Expected Cpk ~ 1.5, got ${cap.cpk}`);
  assert.ok(Math.abs(cap.pp - 1.5) < 0.2, `Expected Pp ~ 1.5, got ${cap.pp}`);
  assert.equal(cap.is_normal, true, `Normal sample should pass AD test (p=${cap.ad_pvalue})`);
  assert.ok(cap.ppm_total_expected < 150, `Expected low PPM at Cpk ~ 1.5, got ${cap.ppm_total_expected}`);

  // Heavily skewed exponential sample should fail normality test
  const skewed = Array.from({ length: 200 }, () => -Math.log(Math.max(1e-6, rng.next())));
  const adSkew = andersonDarlingNormality(skewed);
  assert.ok(adSkew.pValue < 0.01, `Exponential sample must fail AD normality (p=${adSkew.pValue})`);
});

test('Multiple Linear Regression recovers exact OLS coefficients, ANOVA, and VIF', () => {
  const rng = new SeededRandom(99);
  const n = 250;
  const X: number[][] = [];
  const y: number[] = [];
  const rowIndices: number[] = [];

  for (let i = 0; i < n; i++) {
    const x1 = rng.normal(10, 2);
    const x2 = rng.normal(-5, 3);
    const noise = rng.normal(0, 0.25);
    X.push([x1, x2]);
    y.push(2.5 + 3.0 * x1 - 1.5 * x2 + noise);
    rowIndices.push(i);
  }

  const reg = computeRegression({
    responseName: 'Y',
    predictorNames: ['X1', 'X2'],
    y,
    X,
    rowIndices,
  });

  assert.ok(reg.r_squared > 0.99, `Expected R^2 > 0.99, got ${reg.r_squared}`);
  assert.ok(Math.abs(reg.coefficients[0].estimate - 2.5) < 0.15, `Intercept ~ 2.5, got ${reg.coefficients[0].estimate}`);
  assert.ok(Math.abs(reg.coefficients[1].estimate - 3.0) < 0.05, `Beta1 ~ 3.0, got ${reg.coefficients[1].estimate}`);
  assert.ok(Math.abs(reg.coefficients[2].estimate - -1.5) < 0.05, `Beta2 ~ -1.5, got ${reg.coefficients[2].estimate}`);
  assert.ok(reg.coefficients[1].p_value < 0.001);
  assert.ok((reg.coefficients[1].vif ?? 99) < 1.2, 'Independent predictors should have VIF ~ 1.0');
  assert.equal(reg.anova[0].df, 2);
  assert.equal(reg.anova[1].df, n - 3);
  assert.equal(reg.anova[2].df, n - 1);
});

test('Phase 3 endpoints execute cleanly on real CSTR historian dataset', () => {
  const table = loadCsvFromFile(SAMPLE_DATA_PATH);
  store.putDataset('cstr_fault_dataset_ready.csv', table, 'test_stats_cstr');

  const spc = runSpcAnalysis({
    dataset_id: 'test_stats_cstr',
    column: 'TT-101',
    chart_type: 'imr',
    label_column: 'fault_label',
    normal_label: 'Normal',
    use_normal_baseline: true,
  });
  assert.equal(spc.n_points, 1500);
  assert.ok(spc.ooc_count > 0, 'CSTR TT-101 should show out-of-control fault episodes');

  const cap = runCapabilityAnalysis({
    dataset_id: 'test_stats_cstr',
    column: 'LT-101',
    lsl: 55,
    usl: 65,
    target: 60,
    label_column: 'fault_label',
    normal_label: 'Normal',
    normal_only: true,
  });
  assert.ok(cap.n > 500);
  assert.ok(cap.cp > 0.5 && Number.isFinite(cap.cpk));

  const reg = runRegressionAnalysis({
    dataset_id: 'test_stats_cstr',
    response_column: 'AT-101',
    predictor_columns: ['TT-101', 'TT-102', 'LT-101', 'FT-101', 'FT-102', 'PT-101'],
  });
  assert.equal(reg.n, 1500);
  assert.ok(reg.r_squared > 0.3, `Expected meaningful R^2 for AT-101, got ${reg.r_squared}`);
  assert.equal(reg.correlation_matrix.length, 7);
});

test('QR OLS handles large-offset (1.7e9) and trace-scale (1e-7) predictors accurately and rejects collinear inputs', () => {
  // Large-offset timestamp predictor (would catastrophically fail under raw X^T X)
  const n = 60;
  const XBig: number[][] = [];
  const yBig: number[] = [];
  const rowIdx: number[] = [];
  for (let i = 0; i < n; i++) {
    XBig.push([1.7e9 + i]);
    yBig.push(10 + 2.5 * i);
    rowIdx.push(i);
  }
  const regBig = computeRegression({
    responseName: 'Y',
    predictorNames: ['EpochSec'],
    y: yBig,
    X: XBig,
    rowIndices: rowIdx,
  });
  assert.ok(regBig.r_squared > 0.999999, `Large-offset R^2 expected > 0.999999, got ${regBig.r_squared}`);
  assert.ok(Math.abs(regBig.coefficients[1].estimate - 2.5) < 1e-5, `Expected slope 2.5, got ${regBig.coefficients[1].estimate}`);

  // Trace-scale predictor (1e-7)
  const XSmall: number[][] = [];
  const ySmall: number[] = [];
  for (let i = 0; i < n; i++) {
    const x = 1e-7 * (i + 1);
    XSmall.push([x]);
    ySmall.push(5 + 3e7 * x);
  }
  const regSmall = computeRegression({
    responseName: 'Y',
    predictorNames: ['TraceConc'],
    y: ySmall,
    X: XSmall,
    rowIndices: rowIdx,
  });
  assert.ok(regSmall.r_squared > 0.999999, `Trace-scale R^2 expected > 0.999999, got ${regSmall.r_squared}`);
  assert.ok(Math.abs(regSmall.coefficients[1].estimate - 3e7) / 3e7 < 1e-5);

  // Perfectly collinear predictors must throw ValidationError
  assert.throws(() => {
    computeRegression({
      responseName: 'Y',
      predictorNames: ['X1', 'X2'],
      y: ySmall,
      X: XSmall.map(([v]) => [v, 2 * v]),
      rowIndices: rowIdx,
    });
  }, /collinear|singular|rank/i);
});

test('Extreme Student-t quantile, signed Jacobi eigenvalues, and Nelson Rule 4 early-series indices', () => {
  // Cauchy quantile for df=1: t_{1-alpha/2, 1} = cot(pi * alpha / 2)
  const alpha = 1e-6;
  const expected = 1 / Math.tan((Math.PI * alpha) / 2); // ≈ 636619.772
  const computed = tCritical(alpha, 1);
  const relErr = Math.abs(computed - expected) / expected;
  assert.ok(relErr < 1e-3, `tCritical(1e-6, 1) expected ${expected}, got ${computed} (relErr=${relErr})`);

  // Signed Jacobi eigenvalues must not clamp genuine negative eigenvalues to 0
  const { eigenvalues } = jacobiEigenSymmetric([
    [1, 2],
    [2, 1],
  ]);
  assert.ok(Math.abs(eigenvalues[0] - 3) < 1e-6, `Expected 3, got ${eigenvalues[0]}`);
  assert.ok(Math.abs(eigenvalues[1] - -1) < 1e-6, `Expected -1, got ${eigenvalues[1]}`);

  // Nelson Rule 4: 2 of 3 beyond 2 sigma on same side at indices [0, 1]
  const n = 40;
  const values = Array.from({ length: n }, () => 100);
  values[0] = 102.6;
  values[1] = 102.7;
  // Give baseline tiny controlled variation so sigma_within ≈ 1.0
  for (let i = 2; i < n; i++) {
    values[i] = i % 2 === 0 ? 99.436 : 100.564; // MR = 1.128 -> sigma_within = 1.0
  }
  const spc = computeSpcChart({
    column: 'TT-101',
    values,
    timestamps: Array.from({ length: n }, (_, i) => i),
    rowIndices: Array.from({ length: n }, (_, i) => i),
    baselineMask: Array.from({ length: n }, (_, i) => i >= 2),
    chartType: 'imr',
  });
  assert.ok(
    spc.violations.some((v) => v.rule.includes('Rule 4') && v.index === 1),
    'Nelson Rule 4 must catch 2-of-2 consecutive >2sigma points at indices [0, 1]'
  );
});

