import assert from 'node:assert/strict';
import test from 'node:test';
import { loadCsvFromFile } from './dataService.ts';
import {
  fUpperPValue,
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

test('Anderson-Darling handles large bimodal non-normal data (n=2000) without p-value overflow', () => {
  const rng = new SeededRandom(55);
  const bimodal: number[] = [];
  for (let i = 0; i < 1000; i++) bimodal.push(10 + rng.normal(0, 0.5));
  for (let i = 0; i < 1000; i++) bimodal.push(30 + rng.normal(0, 0.5));

  const cap = computeCapability({
    column: 'BIMODAL',
    values: bimodal,
    lsl: 0,
    usl: 40,
  });
  assert.ok(cap.ad_pvalue < 0.01, `Expected p < 0.01 for large bimodal data, got ${cap.ad_pvalue}`);
  assert.equal(cap.is_normal, false);
});

test('Capability handles n=150000 without call-stack overflow and rejects zero-variance series', () => {
  const rng = new SeededRandom(17);
  const large = new Array<number>(150000);
  for (let i = 0; i < large.length; i++) {
    large[i] = 50 + rng.normal(0, 1);
  }
  const cap = computeCapability({
    column: 'LARGE_TAG',
    values: large,
    lsl: 44,
    usl: 56,
    target: 50,
  });
  assert.equal(cap.n, 150000);
  assert.ok(Number.isFinite(cap.cp) && cap.cp > 1.5);
  assert.ok(cap.min < 48 && cap.max > 52);

  assert.throws(
    () =>
      computeCapability({
        column: 'CONST_TAG',
        values: new Array<number>(50).fill(42),
        lsl: 40,
        usl: 45,
      }),
    /zero variance/i
  );
});

test('Nelson Rules 2 & 3 flag all subsequent points beyond 9/6 and secondary chart OOC is counted', () => {
  // Rule 2: 12 consecutive points above CL -> indices 8, 9, 10, 11 must all be flagged
  const runVals = Array.from({ length: 12 }, () => 101);
  const runTs = Array.from({ length: 12 }, (_, i) => i);
  const spcRun = computeSpcChart({
    column: 'RUN',
    values: [99, 101, 99, 101, ...runVals],
    timestamps: Array.from({ length: 16 }, (_, i) => i),
    rowIndices: Array.from({ length: 16 }, (_, i) => i),
    baselineMask: [true, true, true, true, ...new Array(12).fill(false)],
    chartType: 'imr',
  });
  const rule2Indices = spcRun.violations
    .filter((v) => v.rule.includes('Rule 2'))
    .map((v) => v.index);
  assert.ok(rule2Indices.length >= 4, `Expected >= 4 Rule 2 violations for 12-point run, got ${rule2Indices.length}`);

  // Rule 3: 8 consecutive strictly increasing points -> indices 5, 6, 7 (3 points) must be flagged
  const trendVals = [100, 100.1, 100.2, 100.3, 100.4, 100.5, 100.6, 100.7];
  const spcTrend = computeSpcChart({
    column: 'TREND',
    values: [100, 102, 98, 100, ...trendVals],
    timestamps: Array.from({ length: 12 }, (_, i) => i),
    rowIndices: Array.from({ length: 12 }, (_, i) => i),
    baselineMask: [true, true, true, true, ...new Array(8).fill(false)],
    chartType: 'imr',
  });
  const rule3Count = spcTrend.violations.filter((v) => v.rule.includes('Rule 3')).length;
  assert.ok(rule3Count >= 3, `Expected >= 3 Rule 3 violations for 8-point trend, got ${rule3Count}`);
  void runTs;

  // Secondary chart OOC (MR spike within I-chart 3-sigma limits)
  // Baseline alternates 100.0, 100.1 -> MR_bar = 0.1, sigma_w = 0.0886, UCL_I = 100.316, UCL_MR = 0.3267
  // Jump from 99.85 to 100.25 has MR = 0.40 > UCL_MR (0.3267) while both points are within I-chart limits [99.78, 100.32]
  const mrVals = [
    100.0, 100.1, 100.0, 100.1, 100.0, 100.1, 100.0, 100.1,
    99.85, 100.25, 100.05, 100.05,
  ];
  const mrSpc = computeSpcChart({
    column: 'MR_SPIKE',
    values: mrVals,
    timestamps: mrVals.map((_, i) => i),
    rowIndices: mrVals.map((_, i) => i),
    baselineMask: mrVals.map((_, i) => i < 8),
    chartType: 'imr',
  });
  assert.ok(mrSpc.secondary_chart!.ooc_mask.some(Boolean), 'Expected MR secondary chart OOC');
  assert.ok(mrSpc.ooc_count >= 1, `Expected secondary MR OOC counted in ooc_count, got ${mrSpc.ooc_count}`);
  assert.ok(mrSpc.violations.some((v) => v.rule.includes('MR Chart')), 'Expected MR violation entry');
});

test('Perfect-fit regression reports significant F/t p-values and rejects constant predictors', () => {
  const X: number[][] = [];
  const y: number[] = [];
  const rowIndices: number[] = [];
  for (let i = 0; i < 30; i++) {
    const x1 = i + 1;
    const x2 = (i % 5) - 2;
    X.push([x1, x2]);
    y.push(5 + 2 * x1 - 3 * x2); // exact noiseless linear fit
    rowIndices.push(i);
  }
  const reg = computeRegression({
    responseName: 'Y_EXACT',
    predictorNames: ['X1', 'X2'],
    y,
    X,
    rowIndices,
  });
  assert.equal(reg.r_squared, 1);
  assert.ok(reg.f_stat > 1000, `Expected high F-stat for perfect fit, got ${reg.f_stat}`);
  assert.equal(reg.f_pvalue, 0);
  assert.equal(reg.coefficients[1].significant, true);
  assert.equal(reg.coefficients[1].p_value, 0);
  assert.equal(reg.coefficients[2].significant, true);

  // Constant predictor must be rejected cleanly
  assert.throws(
    () =>
      computeRegression({
        responseName: 'Y_EXACT',
        predictorNames: ['X1', 'CONST'],
        y,
        X: X.map(([x1]) => [x1, 7]),
        rowIndices,
      }),
    /constant/i
  );
});

test('Non-normal capability fallback populates ISO 22514-2 percentile indices on skewed and bimodal data', () => {
  const rng = new SeededRandom(314);
  const skewed = Array.from({ length: 300 }, () => 10 + -Math.log(Math.max(1e-6, rng.next())) * 2.5);
  const capSkew = computeCapability({
    column: 'SKEWED_TAG',
    values: skewed,
    lsl: 8,
    usl: 25,
  });

  assert.equal(capSkew.is_normal, false);
  assert.ok(capSkew.non_normal_capability, 'Expected non_normal_capability on skewed non-normal series');
  assert.equal(
    capSkew.non_normal_capability!.method,
    'ISO 22514-2 Percentile (P0.135 / P50 / P99.865)'
  );
  assert.ok(capSkew.non_normal_capability!.p0135 < capSkew.non_normal_capability!.p50);
  assert.ok(capSkew.non_normal_capability!.p50 < capSkew.non_normal_capability!.p99865);
  assert.ok(
    capSkew.non_normal_capability!.cp !== null && capSkew.non_normal_capability!.cp > 0,
    `Expected positive non-normal Cp, got ${capSkew.non_normal_capability!.cp}`
  );
  assert.ok(
    capSkew.non_normal_capability!.cpk !== null && Number.isFinite(capSkew.non_normal_capability!.cpk),
    `Expected finite non-normal Cpk, got ${capSkew.non_normal_capability!.cpk}`
  );

  // Normal series should not populate non_normal_capability
  const normal = Array.from({ length: 300 }, () => 50 + rng.normal(0, 1));
  const capNorm = computeCapability({
    column: 'NORMAL_TAG',
    values: normal,
    lsl: 44,
    usl: 56,
  });
  assert.equal(capNorm.is_normal, true);
  assert.equal(capNorm.non_normal_capability, undefined);
});

test('Regression diagnostics detect positive autocorrelation (Durbin-Watson) and standardized residual outliers', () => {
  const rng = new SeededRandom(271);
  const n = 120;
  const X: number[][] = [];
  const yAr1: number[] = [];
  const yOutliers: number[] = [];
  const rowIndices: number[] = [];

  // AR(1) positively autocorrelated errors: e_t = 0.85 * e_{t-1} + u_t
  let e = 0;
  for (let i = 0; i < n; i++) {
    const x1 = rng.normal(0, 5);
    e = 0.85 * e + rng.normal(0, 0.5);
    const yBase = 10 + 2.0 * x1;
    X.push([x1]);
    yAr1.push(yBase + e);
    // Independent noise + two clear >3-sigma outliers at original row indices 1040 and 1095
    let yOut = yBase + rng.normal(0, 0.5);
    if (i === 40) yOut += 15;
    if (i === 95) yOut -= 16;
    yOutliers.push(yOut);
    rowIndices.push(1000 + i);
  }

  const regAr1 = computeRegression({
    responseName: 'Y_AR1',
    predictorNames: ['X1'],
    y: yAr1,
    X,
    rowIndices,
  });
  assert.ok(regAr1.diagnostics, 'Expected diagnostics block on RegressionResponse');
  assert.ok(
    regAr1.diagnostics!.durbin_watson < 1.5,
    `Expected DW < 1.5 for AR(1) residuals, got ${regAr1.diagnostics!.durbin_watson}`
  );
  assert.equal(regAr1.diagnostics!.autocorrelation_flag, 'positive');

  const regOut = computeRegression({
    responseName: 'Y_OUTLIERS',
    predictorNames: ['X1'],
    y: yOutliers,
    X,
    rowIndices,
  });
  assert.ok(regOut.diagnostics, 'Expected diagnostics block on RegressionResponse');
  assert.ok(
    regOut.diagnostics!.outlier_count >= 2,
    `Expected at least 2 outliers, got ${regOut.diagnostics!.outlier_count}`
  );
  assert.ok(regOut.diagnostics!.outlier_indices.includes(1040), 'Expected original row index 1040 in outlier_indices');
  assert.ok(regOut.diagnostics!.outlier_indices.includes(1095), 'Expected original row index 1095 in outlier_indices');
});

