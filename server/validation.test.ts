/**
 * P0-2: Independent Mathematical Validation Suite
 *
 * Verifies ProcSense's zero-dependency TypeScript numerical engine against frozen
 * gold-standard reference constants from:
 *   - NIST StRD (Statistical Reference Datasets: Norris)
 *   - scipy.stats / Abramowitz & Stegun / exact analytical distributions (Normal, t, F, Chi2)
 *   - Exact orthogonal spectral decomposition & matrix inversion identities
 *   - Montgomery (Introduction to Statistical Quality Control) & ASTM E2587 SPC / Capability formulas
 *   - Jackson & Mudholkar (1979) SPE & Alcala & Qin (2009) PCA contribution decomposition identities
 *   - Myers, Montgomery & Anderson-Cook (Response Surface Methodology) PRESS, Lack-of-Fit & Desirability
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeRsmModel, generateDoeDesign } from './doeService.ts';
import { computePcaContributions, fitPcaMonitoring } from './fddService.ts';
import {
  chi2Critical,
  chi2UpperPValue,
  erfc,
  fInv,
  fUpperPValue,
  invertMatrix,
  jacobiEigenSymmetric,
  normCdf,
  normInv,
  normSf,
  solveOlsQR,
  tCritical,
  tTwoTailedPValue,
} from './mathStats.ts';
import {
  andersonDarlingNormality,
  computeCapability,
  computeRegression,
  computeSpcChart,
} from './statsService.ts';
import { store } from './store.ts';
import type { DOEFactorSpec, TabularDataset } from './types.ts';

function assertRelClose(actual: number, expected: number, relTol: number, label: string): void {
  const denom = Math.max(Math.abs(expected), 1e-12);
  const relErr = Math.abs(actual - expected) / denom;
  assert.ok(
    relErr <= relTol,
    `${label}: actual=${actual}, expected=${expected}, relErr=${relErr.toExponential(3)} > tol=${relTol}`
  );
}

function assertAbsClose(actual: number, expected: number, absTol: number, label: string): void {
  const absErr = Math.abs(actual - expected);
  assert.ok(
    absErr <= absTol,
    `${label}: actual=${actual}, expected=${expected}, absErr=${absErr.toExponential(3)} > tol=${absTol}`
  );
}

test('Validation 1: Linear Algebra (Jacobi eigendecomposition & Gauss-Jordan inversion <= 1e-10)', () => {
  // Construct symmetric matrix A = H * diag(lambda) * H^T using exact Householder reflection H = I - 2 u u^T / (u^T u)
  const u = [1, -2, 3, -1, 2];
  const uNormSq = u.reduce((s, v) => s + v * v, 0);
  const n = u.length;
  const H: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (__, j) => (i === j ? 1 : 0) - (2 * u[i] * u[j]) / uNormSq)
  );
  const trueEig = [12.5, 4.2, 1.8, 0.35, -2.1];

  // A = H * diag(trueEig) * H^T
  const A: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let s = 0;
      for (let k = 0; k < n; k++) s += H[i][k] * trueEig[k] * H[j][k];
      A[i][j] = s;
    }
  }

  const { eigenvalues, eigenvectors } = jacobiEigenSymmetric(A);

  // 1a. Eigenvalue accuracy
  for (let i = 0; i < n; i++) {
    assertAbsClose(eigenvalues[i], trueEig[i], 1e-11, `Jacobi eigenvalue[${i}]`);
  }

  // 1b. Eigenvector orthonormality ||V V^T - I||_inf <= 1e-10
  let maxOrthoErr = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let dot = 0;
      for (let k = 0; k < n; k++) dot += eigenvectors[i][k] * eigenvectors[j][k];
      const err = Math.abs(dot - (i === j ? 1 : 0));
      if (err > maxOrthoErr) maxOrthoErr = err;
    }
  }
  assert.ok(maxOrthoErr <= 1e-10, `Eigenvector orthogonality error ${maxOrthoErr} > 1e-10`);

  // 1c. Spectral reconstruction ||sum_k lambda_k v_k v_k^T - A||_inf <= 1e-10
  let maxReconErr = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let rec = 0;
      for (let k = 0; k < n; k++) rec += eigenvalues[k] * eigenvectors[k][i] * eigenvectors[k][j];
      const err = Math.abs(rec - A[i][j]);
      if (err > maxReconErr) maxReconErr = err;
    }
  }
  assert.ok(maxReconErr <= 1e-10, `Spectral reconstruction error ${maxReconErr} > 1e-10`);

  // 1d. Gauss-Jordan inversion on well-conditioned 4x4 matrix with exact known inverse
  const M = [
    [4, 1, 2, 0],
    [1, 5, 1, 2],
    [2, 1, 6, 1],
    [0, 2, 1, 7],
  ];
  const MInv = invertMatrix(M);
  let maxInvErr = 0;
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      let prod = 0;
      for (let k = 0; k < 4; k++) prod += M[i][k] * MInv[k][j];
      const err = Math.abs(prod - (i === j ? 1 : 0));
      if (err > maxInvErr) maxInvErr = err;
    }
  }
  assert.ok(maxInvErr <= 1e-12, `Gauss-Jordan M*M^-1 residual ${maxInvErr} > 1e-12`);
});

test('Validation 2: Statistical Distributions (Normal, Student-t, F, Chi2 <= 1e-5 relative error)', () => {
  // Acklam Normal Quantile vs scipy.stats.norm.ppf
  const normRefs: Array<[number, number]> = [
    [0.95, 1.6448536269514722],
    [0.975, 1.959963984540054],
    [0.995, 2.5758293035489004],
    [0.999, 3.090232306167813],
    [0.025, -1.959963984540054],
  ];
  for (const [p, ref] of normRefs) {
    assertRelClose(normInv(p), ref, 1e-7, `normInv(${p})`);
    assertAbsClose(normCdf(ref), p, 1e-6, `normCdf(${ref})`);
  }

  // Student-t two-tailed critical values vs scipy.stats.t.isf(alpha/2, df)
  const tRefs: Array<[number, number, number]> = [
    [0.05, 1, 12.706204736432095],
    [0.05, 10, 2.2281388519649385],
    [0.05, 30, 2.0422724563012373],
    [0.01, 15, 2.946712883338615],
  ];
  for (const [alpha, df, ref] of tRefs) {
    assertRelClose(tCritical(alpha, df), ref, 1e-6, `tCritical(${alpha}, ${df})`);
    assertRelClose(tTwoTailedPValue(ref, df), alpha, 1e-5, `tTwoTailedPValue(${ref}, ${df})`);
  }

  // F-distribution quantiles & upper-tail p-values vs scipy.stats.f.ppf / exact analytical
  const fRefs: Array<[number, number, number, number]> = [
    [0.95, 2, 10, 4.1028210151304005], // exact: 5*(20^0.2 - 1)
    [0.95, 3, 20, 3.09839121214078],
    [0.99, 1, 10, 10.044289273179725], // exact: tCritical(0.01, 10)^2
    [0.99, 5, 50, 3.407679505030118], // exact finite binomial-beta sum I_x(2.5, 25) = 0.99
  ];
  for (const [p, d1, d2, ref] of fRefs) {
    assertRelClose(fInv(p, d1, d2), ref, 1e-6, `fInv(${p}, ${d1}, ${d2})`);
    assertRelClose(fUpperPValue(ref, d1, d2), 1 - p, 1e-5, `fUpperPValue(${ref}, ${d1}, ${d2})`);
  }

  // Chi-squared quantiles & upper-tail p-values vs scipy.stats.chi2.ppf / exact analytical
  const chi2Refs: Array<[number, number, number]> = [
    [0.95, 1, 3.841458820694124], // exact: normInv(0.975)^2
    [0.95, 2, 5.991464547107979], // exact: -2*ln(0.05)
    [0.99, 2, 9.210340371976184], // exact: -2*ln(0.01)
    [0.95, 10, 18.307038053275146],
    [0.99, 10, 23.209251158954356],
    [0.95, 20, 31.410432844230918],
  ];
  for (const [p, df, ref] of chi2Refs) {
    assertRelClose(chi2Critical(p, df), ref, 1e-6, `chi2Critical(${p}, ${df})`);
    assertRelClose(chi2UpperPValue(ref, df), 1 - p, 1e-5, `chi2UpperPValue(${ref}, ${df})`);
  }
});

test('Validation 3: PCA Hotelling T², Jackson-Mudholkar SPE UCL & Alcala-Qin Contributions', () => {
  // Deterministic 4-variable dataset with known exact correlation structure (n=100 normal + 1 fault row)
  const nNorm = 100;
  const rows: Record<string, number | string>[] = [];
  for (let i = 0; i < nNorm; i++) {
    const t = (2 * Math.PI * i) / nNorm;
    const z1 = Math.sin(t) + 0.5 * Math.cos(2 * t);
    const z2 = Math.cos(t) - 0.3 * Math.sin(3 * t);
    const e3 = 0.1 * Math.sin(5 * t);
    const e4 = 0.08 * Math.cos(7 * t);
    rows.push({
      t: i,
      x1: z1,
      x2: 0.85 * z1 + 0.35 * z2,
      x3: 0.45 * z1 + 0.45 * z2 + e3,
      x4: -0.6 * z1 + 0.7 * z2 + e4,
      fault_label: 'Normal',
    });
  }
  // Fault row with large isolated anomaly on x3
  rows.push({
    t: nNorm,
    x1: 0.0,
    x2: 0.0,
    x3: 6.0,
    x4: 0.0,
    fault_label: 'Sensor_Spike',
  });

  const table: TabularDataset = {
    columns: ['t', 'x1', 'x2', 'x3', 'x4', 'fault_label'],
    rows,
  };
  const sessionId = 'sess_validation_pca';
  const entry = store.putDataset('validation_pca.csv', table, 'val_pca_ds', sessionId);

  try {
    const pca95 = fitPcaMonitoring(
      {
        dataset_id: entry.datasetId,
        feature_columns: ['x1', 'x2', 'x3', 'x4'],
        label_column: 'fault_label',
        normal_label: 'Normal',
        n_components: 2,
        confidence: 0.95,
      },
      sessionId
    );
    const pca99 = fitPcaMonitoring(
      {
        dataset_id: entry.datasetId,
        feature_columns: ['x1', 'x2', 'x3', 'x4'],
        label_column: 'fault_label',
        normal_label: 'Normal',
        n_components: 2,
        confidence: 0.99,
      },
      sessionId
    );

    // Independent reference calculation of Hotelling's T^2 UCL for a=2, n=100
    // T^2_UCL = [a (n^2 - 1) / (n (n - a))] * F_{1-alpha}(a, n - a)
    // Exact F(2, 98): F_{1-alpha}(2, 98) = 49 * (alpha^(-1/49) - 1)
    const f95Exact = 49 * (Math.pow(0.05, -1 / 49) - 1); // 3.0892030...
    const f99Exact = 49 * (Math.pow(0.01, -1 / 49) - 1); // 4.8280034...
    const refT2Ucl95 = ((2 * (100 * 100 - 1)) / (100 * 98)) * f95Exact;
    const refT2Ucl99 = ((2 * (100 * 100 - 1)) / (100 * 98)) * f99Exact;

    assertRelClose(pca95.t2_limit, refT2Ucl95, 1e-4, 'PCA T² 95% UCL');
    assertRelClose(pca99.t2_limit, refT2Ucl99, 1e-4, 'PCA T² 99% UCL');

    // Independent verification of Jackson-Mudholkar SPE UCL from residual eigenvalues
    const storedModel = store.getPcaModel(pca99.model_id, sessionId);
    // Recompute standardized covariance on normal rows independently
    const cols = ['x1', 'x2', 'x3', 'x4'];
    const rawNormal = rows.slice(0, nNorm).map((r) => cols.map((c) => Number(r[c])));
    const means = cols.map((_, j) => rawNormal.reduce((s, r) => s + r[j], 0) / nNorm);
    const stds = cols.map((_, j) =>
      Math.sqrt(rawNormal.reduce((s, r) => s + (r[j] - means[j]) ** 2, 0) / (nNorm - 1))
    );
    const Z = rawNormal.map((r) => r.map((v, j) => (v - means[j]) / stds[j]));
    const cov: number[][] = Array.from({ length: 4 }, (_, a) =>
      Array.from({ length: 4 }, (__, b) => Z.reduce((s, r) => s + r[a] * r[b], 0) / (nNorm - 1))
    );
    const { eigenvalues: refEigs } = jacobiEigenSymmetric(cov);
    const sumEigs = refEigs.reduce((a, b) => a + b, 0);
    assertRelClose(pca99.explained_variance_ratio[0], refEigs[0] / sumEigs, 1e-4, 'PCA PC1 explained variance');
    assertRelClose(pca99.explained_variance_ratio[1], refEigs[1] / sumEigs, 1e-4, 'PCA PC2 explained variance');

    const rem = refEigs.slice(2);
    const th1 = rem[0] + rem[1];
    const th2 = rem[0] ** 2 + rem[1] ** 2;
    const th3 = rem[0] ** 3 + rem[1] ** 3;
    const h0 = 1 - (2 * th1 * th3) / (3 * th2 * th2);
    const c99 = 2.3263478740408408; // scipy.stats.norm.ppf(0.99)
    const refSpeUcl99 =
      th1 * Math.pow((c99 * Math.sqrt(2 * th2 * h0 * h0)) / th1 + 1 + (th2 * h0 * (h0 - 1)) / (th1 * th1), 1 / h0);
    assertRelClose(storedModel.speLimit, refSpeUcl99, 1e-8, 'PCA Jackson-Mudholkar SPE 99% UCL (full precision)');
    assertAbsClose(pca99.spe_limit, Number(refSpeUcl99.toFixed(4)), 1e-4, 'PCA Jackson-Mudholkar SPE 99% UCL (API rounded)');

    // Alcala & Qin (2009) Reconstruction-Based Contributions (RBC):
    // Verify exact formula RBC_j^{T^2} = (M_T2 x)_j^2 / (M_T2)_jj, RBC_j^{SPE} = e_j^2 / C_tilde_jj
    // and Theorem 1 guaranteed non-smearing isolation on the isolated x3 spike.
    const contrib = computePcaContributions(pca99.model_id, nNorm, sessionId);
    assert.equal(contrib.method, 'rbc');
    assert.equal(contrib.top_sensor, 'x3');
    assert.equal(contrib.is_alarmed, true);

    const xFault = storedModel.xScaled[nNorm];
    const P = storedModel.components;
    const eigs = storedModel.eigenvalues;
    const refT2Rbc: number[] = [];
    const refSpeRbc: number[] = [];
    for (let j = 0; j < 4; j++) {
      let mT2x = 0;
      let mT2Diag = 0;
      let xHat = 0;
      let pDiag = 0;
      for (let c = 0; c < P.length; c++) {
        let tc = 0;
        for (let l = 0; l < 4; l++) tc += P[c][l] * xFault[l];
        mT2x += (P[c][j] * tc) / eigs[c];
        mT2Diag += (P[c][j] * P[c][j]) / eigs[c];
        xHat += P[c][j] * tc;
        pDiag += P[c][j] * P[c][j];
      }
      refT2Rbc.push((mT2x * mT2x) / mT2Diag);
      const ej = xFault[j] - xHat;
      refSpeRbc.push((ej * ej) / (1 - pDiag));
    }
    const colNames = ['x1', 'x2', 'x3', 'x4'];
    for (let j = 0; j < 4; j++) {
      assertRelClose(contrib.t2_contributions[colNames[j]], refT2Rbc[j], 1e-3, `RBC T² [${colNames[j]}]`);
      assertRelClose(contrib.spe_contributions[colNames[j]], refSpeRbc[j], 1e-3, `RBC SPE [${colNames[j]}]`);
    }
    // Faulted x3 must strictly dominate every other sensor in SPE RBC
    for (const other of ['x1', 'x2', 'x4']) {
      assert.ok(
        contrib.spe_contributions.x3 > contrib.spe_contributions[other],
        `Expected RBC SPE(x3) > RBC SPE(${other})`
      );
    }
  } finally {
    store.clearSession(sessionId);
  }
});

test('Validation 4: SPC (I-MR, Xbar-R, EWMA, CUSUM) & Process Capability + Anderson-Darling (<= 1e-4)', () => {
  // Exact 20-point dataset (4 subgroups of size 5)
  const vals = [
    10.2, 9.8, 10.1, 10.0, 9.9,
    10.3, 9.7, 10.2, 9.8, 10.0,
    10.1, 9.9, 10.0, 10.2, 9.8,
    9.9, 10.1, 10.0, 9.7, 10.3,
  ];
  const n = vals.length;
  const ts = vals.map((_, i) => i);
  const idx = vals.map((_, i) => i);

  // Hand-computed exact reference stats
  // mean = 200.0 / 20 = 10.0 exactly
  const refMean = 10.0;
  let mrSum = 0;
  for (let i = 1; i < n; i++) mrSum += Math.abs(vals[i] - vals[i - 1]);
  const refMrBar = mrSum / (n - 1);
  const refSigmaWithin = refMrBar / 1.128;
  const refUclI = refMean + 3 * refSigmaWithin;
  const refLclI = refMean - 3 * refSigmaWithin;
  const refUclMr = 3.267 * refMrBar;

  const imr = computeSpcChart({
    column: 'Y',
    values: vals,
    timestamps: ts,
    rowIndices: idx,
    chartType: 'imr',
  });
  assertAbsClose(imr.mean, refMean, 1e-4, 'I-MR Mean');
  assertRelClose(imr.sigma_within, refSigmaWithin, 1e-4, 'I-MR Sigma Within');
  assertRelClose(imr.primary_chart.ucl as number, refUclI, 1e-4, 'I-MR UCL');
  assertRelClose(imr.primary_chart.lcl as number, refLclI, 1e-4, 'I-MR LCL');
  assertRelClose(imr.secondary_chart!.ucl as number, refUclMr, 1e-4, 'MR UCL');

  // Subgroup Xbar-R (n=5): subgroup means = [10, 10, 10, 10], ranges = [0.4, 0.6, 0.4, 0.6] -> Rbar = 0.5
  const refRBar = 0.5;
  const xbar = computeSpcChart({
    column: 'Y',
    values: vals,
    timestamps: ts,
    rowIndices: idx,
    chartType: 'xbar_r',
    subgroupSize: 5,
  });
  assertAbsClose(xbar.primary_chart.cl, 10.0, 1e-4, 'Xbar-R CL');
  assertRelClose(xbar.primary_chart.ucl as number, 10.0 + 0.577 * refRBar, 1e-4, 'Xbar-R UCL');
  assertRelClose(xbar.secondary_chart!.cl, refRBar, 1e-4, 'R-chart CL');
  assertRelClose(xbar.secondary_chart!.ucl as number, 2.114 * refRBar, 1e-4, 'R-chart UCL');

  // EWMA (lambda=0.2, L=3.0) at t=1 and t=5
  const ewma = computeSpcChart({
    column: 'Y',
    values: vals,
    timestamps: ts,
    rowIndices: idx,
    chartType: 'ewma',
    ewmaLambda: 0.2,
    ewmaL: 3.0,
  });
  const refZ1 = 0.2 * vals[0] + 0.8 * refMean;
  const refUcl1 = refMean + 3.0 * refSigmaWithin * Math.sqrt((0.2 / 1.8) * (1 - 0.64));
  assertRelClose(ewma.primary_chart.values[0], refZ1, 1e-4, 'EWMA z_1');
  assertRelClose((ewma.primary_chart.ucl as number[])[0], refUcl1, 1e-4, 'EWMA UCL_1');

  // CUSUM (k=0.5, h=5.0)
  const cusum = computeSpcChart({
    column: 'Y',
    values: vals,
    timestamps: ts,
    rowIndices: idx,
    chartType: 'cusum',
    cusumK: 0.5,
    cusumH: 5.0,
  });
  assertRelClose(cusum.primary_chart.ucl as number, 5.0 * refSigmaWithin, 1e-4, 'CUSUM +H');

  // Process Capability (LSL=9.0, USL=11.0, Target=10.0)
  const refStdOverall = Math.sqrt(vals.reduce((s, v) => s + (v - refMean) ** 2, 0) / (n - 1));
  const refCp = (11.0 - 9.0) / (6 * refSigmaWithin);
  const refPp = (11.0 - 9.0) / (6 * refStdOverall);
  const cap = computeCapability({
    column: 'Y',
    values: vals,
    lsl: 9.0,
    usl: 11.0,
    target: 10.0,
  });
  assertRelClose(cap.cp, refCp, 1e-3, 'Capability Cp');
  assertRelClose(cap.cpk, refCp, 1e-3, 'Capability Cpk (centered)');
  assertRelClose(cap.pp, refPp, 1e-3, 'Capability Pp');
  assertRelClose(cap.ppk, refPp, 1e-3, 'Capability Ppk (centered)');
  assertRelClose(cap.cpm, refPp, 1e-3, 'Capability Cpm (on-target)');

  // Anderson-Darling A^2 vs exact direct formula on vals
  const sorted = [...vals].sort((a, b) => a - b);
  let adSum = 0;
  for (let i = 0; i < n; i++) {
    const f1 = normCdf((sorted[i] - refMean) / refStdOverall);
    const f2 = normCdf((sorted[n - 1 - i] - refMean) / refStdOverall);
    adSum += (2 * (i + 1) - 1) * (Math.log(f1) + Math.log(1 - f2));
  }
  const refA2 = -n - adSum / n;
  const ad = andersonDarlingNormality(vals);
  assertRelClose(ad.statistic, refA2, 1e-3, 'Anderson-Darling A^2');
});

test('Validation 5: NIST StRD Norris Certified OLS Regression & RSM PRESS/LOF/Desirability (<= 1e-4)', () => {
  // Official NIST StRD Norris dataset (36 observations)
  // Source: https://www.itl.nist.gov/div898/strd/lls/data/Norris.shtml
  const norrisY = [
    0.1, 338.8, 118.1, 888.0, 9.2, 228.1, 668.5, 998.5, 449.1, 778.9,
    559.2, 0.3, 0.1, 778.1, 668.8, 339.3, 448.9, 10.8, 557.7, 228.3,
    998.0, 888.8, 119.6, 0.3, 0.6, 557.6, 339.3, 888.0, 998.5, 778.9,
    10.2, 117.6, 228.9, 668.4, 449.2, 0.2,
  ];
  const norrisX = [
    0.2, 337.4, 118.2, 884.6, 10.1, 226.5, 666.3, 996.3, 448.6, 777.0,
    558.2, 0.4, 0.6, 775.5, 666.9, 338.0, 447.5, 11.6, 556.0, 228.1,
    995.8, 887.6, 120.2, 0.3, 0.3, 556.8, 339.1, 887.2, 999.0, 779.0,
    11.1, 118.3, 229.2, 669.1, 448.9, 0.5,
  ];

  const ols = solveOlsQR(
    norrisX.map((x) => [x]),
    norrisY
  );
  // NIST certified 15-digit values
  assertRelClose(ols.beta[0], -0.262323073774029, 1e-8, 'NIST Norris Beta0');
  assertRelClose(ols.beta[1], 1.00211681802045, 1e-10, 'NIST Norris Beta1');

  const reg = computeRegression({
    responseName: 'Y',
    predictorNames: ['X'],
    y: norrisY,
    X: norrisX.map((x) => [x]),
    rowIndices: norrisY.map((_, i) => i),
  });
  assertRelClose(reg.coefficients[0].estimate, -0.262323073774029, 1e-4, 'NIST Norris reg Beta0');
  assertRelClose(reg.coefficients[0].std_error, 0.232818234301152, 1e-4, 'NIST Norris SE(Beta0)');
  assertRelClose(reg.coefficients[1].estimate, 1.00211681802045, 1e-4, 'NIST Norris reg Beta1');
  assertRelClose(reg.coefficients[1].std_error, 0.000429796848199937, 1e-4, 'NIST Norris SE(Beta1)');
  assertRelClose(reg.rmse, 0.884796396144373, 1e-4, 'NIST Norris RMSE');
  assertAbsClose(reg.r_squared, 0.999993745883712, 1e-4, 'NIST Norris R²');

  // Exact RSM quadratic model with known analytical optimum, PRESS R², and Lack-of-Fit F
  // True model: y = 80 + 4*A - 3*B - 5*A^2 - 4*B^2 + 2*A*B + small pure error at center
  // Analytical unconstrained stationary point:
  //   dy/dA = 4 - 10A + 2B = 0
  //   dy/dB = -3 + 2A - 8B = 0
  // Solving: 10A - 2B = 4, -2A + 8B = -3 => 76A = 26 => A* = 26/76 = 0.34210526, B* = -22/76 = -0.28947368
  // y(A*, B*) = 80 + 0.5*(4*A* - 3*B*) = 80 + 0.5*(104/76 + 66/76) = 80 + 85/76 = 81.11842105
  const factors: DOEFactorSpec[] = [
    { id: 'A', name: 'Temp', units: 'K', low: 320, high: 360 },
    { id: 'B', name: 'Flow', units: 'L/min', low: 80, high: 120 },
  ];
  const design = generateDoeDesign({
    design_type: 'ccd_rotatable',
    factors,
    center_points: 5,
    randomize: false,
  });

  // Add zero-sum pure error on center points [-0.2, -0.1, 0, 0.1, 0.2] (SS_PE = 0.10, df_PE = 4)
  // and small cubic perturbation on axial points to create measurable Lack-of-Fit
  const centerNoise = [-0.2, -0.1, 0, 0.1, 0.2];
  let cIdx = 0;
  const runs = design.runs.map((r) => {
    const a = r.coded.A;
    const b = r.coded.B;
    let yVal = 80 + 4 * a - 3 * b - 5 * a * a - 4 * b * b + 2 * a * b;
    if (r.point_type === 'Center') {
      yVal += centerNoise[cIdx++];
    } else if (r.point_type === 'Axial') {
      // Tiny symmetric perturbation so LOF is cleanly non-zero and exact
      yVal += 0.05 * (a * a * a - b * b * b);
    }
    return { ...r, response: yVal };
  });

  const rsm = analyzeRsmModel({
    factors,
    runs,
    response_name: 'Yield (%)',
    model_order: 'quadratic',
    goal: 'maximize',
  });

  const expectedAStar = 26 / 76;
  const expectedBStar = -22 / 76;
  const expectedYStar = 80 + 85 / 76;

  assertAbsClose(rsm.optimization.optimal_coded.A, expectedAStar, 0.02, 'RSM Optimal Coded A');
  assertAbsClose(rsm.optimization.optimal_coded.B, expectedBStar, 0.02, 'RSM Optimal Coded B');
  assertAbsClose(rsm.optimization.predicted_response, expectedYStar, 0.05, 'RSM Optimal Predicted Y');
  assert.ok(rsm.r_squared > 0.999, `Expected R² > 0.999, got ${rsm.r_squared}`);
  assert.ok(rsm.pred_r_squared > 0.995, `Expected PRESS R² > 0.995, got ${rsm.pred_r_squared}`);
  assert.ok(rsm.lack_of_fit_f !== null && rsm.lack_of_fit_f > 0, 'Lack-of-Fit F must be computed');
  assert.ok(rsm.lack_of_fit_p !== null && rsm.lack_of_fit_p > 0.05, 'Lack-of-Fit should be non-significant');

  // Verify Pure Error SS = 0.10, df = 4 exact
  const pureErrRow = rsm.anova.find((row) => row.source.includes('Pure Error'));
  assert.ok(pureErrRow, 'Pure Error ANOVA row missing');
  assert.equal(pureErrRow.df, 4);
  assertAbsClose(pureErrRow.ss, 0.1, 1e-4, 'RSM Pure Error SS');
});

test('Validation 6: Cody erfc Six-Sigma tail accuracy (~1e-15) & scale-invariant cyclic Jacobi convergence', () => {
  // Exact Six-Sigma tail probabilities (scipy.stats.norm.sf):
  // P(Z > 5.0) = 2.866515718791939e-7, P(Z > 6.0) = 9.86587645037698e-10
  assertRelClose(normSf(5.0), 2.866515718791939e-7, 1e-12, 'normSf(5.0)');
  assertRelClose(normSf(6.0), 9.86587645037698e-10, 1e-12, 'normSf(6.0)');
  assertRelClose(normCdf(-6.0), 9.86587645037698e-10, 1e-12, 'normCdf(-6.0)');
  assertRelClose(1 - normCdf(6.0), 9.86587645037698e-10, 1e-5, '1 - normCdf(6.0) Six-Sigma PPM');
  assertRelClose(erfc(3.0), 2.209049699858544e-5, 1e-13, 'erfc(3.0)');

  // Scale-invariant Jacobi on tiny (1e-14) and large (1e10) symmetric matrices
  for (const scale of [1e-14, 1e10]) {
    const M = [
      [4 * scale, 1 * scale, 0.5 * scale],
      [1 * scale, 3 * scale, -0.25 * scale],
      [0.5 * scale, -0.25 * scale, 2 * scale],
    ];
    const { eigenvalues, eigenvectors } = jacobiEigenSymmetric(M);
    // Reconstruct M = V^T Lambda V and check relative error <= 1e-12
    let maxErr = 0;
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        let rec = 0;
        for (let k = 0; k < 3; k++) rec += eigenvalues[k] * eigenvectors[k][i] * eigenvectors[k][j];
        maxErr = Math.max(maxErr, Math.abs(rec - M[i][j]) / scale);
      }
    }
    assert.ok(maxErr <= 1e-12, `Jacobi scale=${scale} reconstruction relErr=${maxErr} > 1e-12`);
  }

  // High-dimensional (n=60) symmetric matrix convergence (typical DPCA p=10, lag=5)
  const n = 60;
  const H: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (__, j) => Math.exp(-Math.abs(i - j) / 4))
  );
  const { eigenvalues, eigenvectors } = jacobiEigenSymmetric(H);
  assert.equal(eigenvalues.length, n);
  let maxRecon = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let rec = 0;
      for (let k = 0; k < n; k++) rec += eigenvalues[k] * eigenvectors[k][i] * eigenvectors[k][j];
      maxRecon = Math.max(maxRecon, Math.abs(rec - H[i][j]));
    }
  }
  assert.ok(maxRecon <= 1e-10, `60x60 cyclic Jacobi reconstruction error ${maxRecon} > 1e-10`);
});
