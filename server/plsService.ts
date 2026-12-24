/**
 * P2-2: Partial Least Squares (NIPALS PLS1) Soft-Sensor Engine.
 *
 * Implements deterministic pure-TypeScript NIPALS PLS1 (Wold, Sjöström & Eriksson, 2001):
 * - Handles strongly collinear chemical process tags (e.g., reactor/jacket temperatures, flows, valve OPs)
 * - Chronological calibration/validation split or Golden-Batch calibration window
 * - Computes R² (calibration), Q² (out-of-sample validation), RMSEC, RMSEP, MAE, and Bias
 * - Computes Variable Importance in Projection (VIP) scores satisfying (1/p) * sum(VIP_j^2) = 1.0
 * - Computes latent-space Hotelling's T² and 99% UCL to flag out-of-domain soft-sensor extrapolation
 */

import { ValidationError } from './errors.ts';
import { fInv, invertMatrix, roundTo } from './mathStats.ts';
import { store } from './store.ts';
import type { PLSRequest, PLSResponse, PLSVipItem, TabularDataset } from './types.ts';

function extractNumericColumn(table: TabularDataset, col: string): number[] {
  const n = table.rows.length;
  const arr = new Array<number>(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    const v = table.rows[i][col];
    if (typeof v === 'number' && Number.isFinite(v)) {
      arr[i] = v;
    } else if (typeof v === 'string' && v.trim() !== '') {
      const parsed = Number(v);
      arr[i] = Number.isFinite(parsed) ? parsed : NaN;
    }
  }
  let last = NaN;
  for (let i = 0; i < n; i++) {
    if (!Number.isNaN(arr[i])) last = arr[i];
    else if (!Number.isNaN(last)) arr[i] = last;
  }
  let next = NaN;
  for (let i = n - 1; i >= 0; i--) {
    if (!Number.isNaN(arr[i])) next = arr[i];
    else if (!Number.isNaN(next)) arr[i] = next;
    else arr[i] = 0.0;
  }
  return arr;
}

interface NipalsFitCore {
  nComponents: number;
  betaStd: number[];
  vip: number[];
  xVarExplained: number[];
  yVarExplained: number[];
  R: number[][]; // p x A projection matrix: t = x_std * R
  scoreVar: number[]; // length A
}

function fitNipalsCore(xCalStd: number[][], yCalStd: number[], maxA: number): NipalsFitCore {
  const n = xCalStd.length;
  const p = xCalStd[0].length;
  const E = xCalStd.map((row) => row.slice());
  const f = yCalStd.slice();

  let totalXss = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < p; j++) totalXss += E[i][j] * E[i][j];
  }
  let totalYss = 0;
  for (let i = 0; i < n; i++) totalYss += f[i] * f[i];
  if (totalXss < 1e-12) totalXss = 1.0;
  if (totalYss < 1e-12) totalYss = 1.0;

  const W: number[][] = []; // A x p
  const P: number[][] = []; // A x p
  const Q: number[] = []; // A
  const ssy: number[] = []; // A
  const xVarExplained: number[] = [];
  const yVarExplained: number[] = [];
  const scoreVar: number[] = [];

  for (let a = 0; a < maxA; a++) {
    // w = E^T f / ||E^T f||
    const w = new Array<number>(p).fill(0);
    for (let i = 0; i < n; i++) {
      const fi = f[i];
      const ei = E[i];
      for (let j = 0; j < p; j++) w[j] += ei[j] * fi;
    }
    let wNormSq = 0;
    for (let j = 0; j < p; j++) wNormSq += w[j] * w[j];
    const wNorm = Math.sqrt(wNormSq);
    if (wNorm < 1e-12) break;
    for (let j = 0; j < p; j++) w[j] /= wNorm;

    // t = E w
    const t = new Array<number>(n).fill(0);
    let tNormSq = 0;
    for (let i = 0; i < n; i++) {
      let s = 0;
      const ei = E[i];
      for (let j = 0; j < p; j++) s += ei[j] * w[j];
      t[i] = s;
      tNormSq += s * s;
    }
    if (tNormSq < 1e-12) break;

    // p_a = E^T t / (t^T t)
    const pVec = new Array<number>(p).fill(0);
    for (let i = 0; i < n; i++) {
      const ti = t[i];
      const ei = E[i];
      for (let j = 0; j < p; j++) pVec[j] += ei[j] * ti;
    }
    for (let j = 0; j < p; j++) pVec[j] /= tNormSq;

    // q_a = f^T t / (t^T t)
    let ft = 0;
    for (let i = 0; i < n; i++) ft += f[i] * t[i];
    const qVal = ft / tNormSq;

    // Variance explained by component a
    let pNormSq = 0;
    for (let j = 0; j < p; j++) pNormSq += pVec[j] * pVec[j];
    const xssComp = tNormSq * pNormSq;
    const yssComp = qVal * qVal * tNormSq;

    // Deflate E and f
    for (let i = 0; i < n; i++) {
      const ti = t[i];
      const ei = E[i];
      for (let j = 0; j < p; j++) ei[j] -= ti * pVec[j];
      f[i] -= qVal * ti;
    }

    W.push(w);
    P.push(pVec);
    Q.push(qVal);
    ssy.push(yssComp);
    xVarExplained.push(xssComp / totalXss);
    yVarExplained.push(yssComp / totalYss);
    scoreVar.push(n > 1 ? tNormSq / (n - 1) : tNormSq);
  }

  const A = W.length;
  if (A === 0) {
    return {
      nComponents: 0,
      betaStd: new Array<number>(p).fill(0),
      vip: new Array<number>(p).fill(0),
      xVarExplained: [],
      yVarExplained: [],
      R: Array.from({ length: p }, () => []),
      scoreVar: [],
    };
  }

  // Compute P^T W (A x A), invert, then R = W^T * (P^T W)^(-1)  (size p x A)
  const ptW: number[][] = Array.from({ length: A }, (_, r) =>
    Array.from({ length: A }, (__, c) => {
      let s = 0;
      for (let j = 0; j < p; j++) s += P[r][j] * W[c][j];
      return s;
    })
  );

  let ptWInv: number[][];
  try {
    ptWInv = invertMatrix(ptW);
  } catch {
    // Add tiny ridge if nearly singular
    for (let r = 0; r < A; r++) ptW[r][r] += 1e-10;
    ptWInv = invertMatrix(ptW);
  }

  // R[j][c] = sum_k W[k][j] * ptWInv[k][c]
  const R: number[][] = Array.from({ length: p }, (_, j) =>
    Array.from({ length: A }, (__, c) => {
      let s = 0;
      for (let k = 0; k < A; k++) s += W[k][j] * ptWInv[k][c];
      return s;
    })
  );

  // betaStd[j] = sum_c R[j][c] * Q[c]
  const betaStd = new Array<number>(p).fill(0);
  for (let j = 0; j < p; j++) {
    let s = 0;
    for (let c = 0; c < A; c++) s += R[j][c] * Q[c];
    betaStd[j] = s;
  }

  // VIP_j = sqrt( p * sum_a(SS_y,a * w_aj^2) / sum_a(SS_y,a) )
  const totalSsy = ssy.reduce((acc, v) => acc + v, 0);
  const vip = new Array<number>(p).fill(0);
  if (totalSsy > 1e-15) {
    for (let j = 0; j < p; j++) {
      let num = 0;
      for (let a = 0; a < A; a++) {
        num += ssy[a] * W[a][j] * W[a][j];
      }
      vip[j] = Math.sqrt((p * num) / totalSsy);
    }
  }

  return {
    nComponents: A,
    betaStd,
    vip,
    xVarExplained,
    yVarExplained,
    R,
    scoreVar,
  };
}

export interface PLSMatrixFitResult {
  nComponents: number;
  r2Cal: number;
  q2Val: number;
  rmsec: number;
  rmsep: number;
  maeVal: number;
  biasVal: number;
  xVarExplained: number[];
  yVarExplained: number[];
  vipScores: PLSVipItem[];
  interceptNatural: number;
  predicted: number[];
  residuals: number[];
  t2Values: number[];
  t2Limit: number;
  extrapolationRateVal: number;
  constantPredictors: string[];
}

/**
 * Pure decoupled NIPALS PLS1 matrix engine for deterministic unit testing and server execution.
 */
export function fitPlsMatrix(
  xAll: number[][],
  yAll: number[],
  trainIdx: number[],
  valIdx: number[],
  predictorColumns: string[],
  requestedComponents?: number | null
): PLSMatrixFitResult {
  const nTotal = xAll.length;
  const p = predictorColumns.length;
  const nTr = trainIdx.length;
  if (nTr < 5) {
    throw new ValidationError(`PLS requires at least 5 calibration rows (got ${nTr}).`);
  }

  // Compute calibration mean & std for X and y
  const xMean = new Array<number>(p).fill(0);
  const xStd = new Array<number>(p).fill(1);
  let yMean = 0;
  for (const idx of trainIdx) {
    yMean += yAll[idx];
    for (let j = 0; j < p; j++) xMean[j] += xAll[idx][j];
  }
  yMean /= nTr;
  for (let j = 0; j < p; j++) xMean[j] /= nTr;

  let ySq = 0;
  for (const idx of trainIdx) {
    const dy = yAll[idx] - yMean;
    ySq += dy * dy;
  }
  const yStd = nTr > 1 ? Math.sqrt(ySq / (nTr - 1)) : 0;
  if (yStd < 1e-12) {
    throw new ValidationError(
      'Target quality variable has zero variance in the calibration window. Select a varying target tag or adjust the calibration window.'
    );
  }

  const constantPredictors: string[] = [];
  const activeCols: number[] = [];
  for (let j = 0; j < p; j++) {
    let sq = 0;
    for (const idx of trainIdx) {
      const d = xAll[idx][j] - xMean[j];
      sq += d * d;
    }
    const s = nTr > 1 ? Math.sqrt(sq / (nTr - 1)) : 0;
    if (s < 1e-10) {
      constantPredictors.push(predictorColumns[j]);
      xStd[j] = 1.0;
    } else {
      xStd[j] = s;
      activeCols.push(j);
    }
  }

  if (activeCols.length === 0) {
    throw new ValidationError(
      'All selected predictor columns are constant (zero variance) in the calibration window.'
    );
  }

  const pActive = activeCols.length;
  const xCalStd = trainIdx.map((idx) => activeCols.map((j) => (xAll[idx][j] - xMean[j]) / xStd[j]));
  const yCalStd = trainIdx.map((idx) => (yAll[idx] - yMean) / yStd);

  const maxAllowedA = Math.max(1, Math.min(pActive, nTr - 2, 12));

  // Helper to evaluate validation Q² for a candidate number of latent variables A
  const evaluateCore = (core: NipalsFitCore) => {
    const betaFullStd = new Array<number>(p).fill(0);
    const betaNat = new Array<number>(p).fill(0);
    for (let k = 0; k < pActive; k++) {
      const j = activeCols[k];
      betaFullStd[j] = core.betaStd[k];
      betaNat[j] = (core.betaStd[k] * yStd) / xStd[j];
    }
    let interceptNat = yMean;
    for (let j = 0; j < p; j++) interceptNat -= betaNat[j] * xMean[j];

    const predicted = new Array<number>(nTotal);
    const residuals = new Array<number>(nTotal);
    for (let i = 0; i < nTotal; i++) {
      let yHat = interceptNat;
      const row = xAll[i];
      for (let j = 0; j < p; j++) yHat += betaNat[j] * row[j];
      predicted[i] = yHat;
      residuals[i] = yAll[i] - yHat;
    }

    let calSse = 0;
    let calSst = 0;
    for (const idx of trainIdx) {
      const e = residuals[idx];
      calSse += e * e;
      const dy = yAll[idx] - yMean;
      calSst += dy * dy;
    }
    const r2Cal = calSst > 1e-12 ? 1 - calSse / calSst : 0;
    const rmsec = Math.sqrt(calSse / Math.max(1, nTr));

    let q2Val = r2Cal;
    let rmsep = rmsec;
    let maeVal = 0;
    let biasVal = 0;
    if (valIdx.length > 0) {
      let valMean = 0;
      for (const idx of valIdx) valMean += yAll[idx];
      valMean /= valIdx.length;
      let valSse = 0;
      let valSst = 0;
      let absSum = 0;
      let signedSum = 0;
      for (const idx of valIdx) {
        const e = residuals[idx];
        valSse += e * e;
        absSum += Math.abs(e);
        signedSum += predicted[idx] - yAll[idx];
        const dy = yAll[idx] - valMean;
        valSst += dy * dy;
      }
      rmsep = Math.sqrt(valSse / valIdx.length);
      maeVal = absSum / valIdx.length;
      biasVal = signedSum / valIdx.length;
      q2Val = valSst > 1e-12 ? 1 - valSse / valSst : 1 - valSse / Math.max(calSst, 1e-12);
    }

    return { betaFullStd, betaNat, interceptNat, predicted, residuals, r2Cal, q2Val, rmsec, rmsep, maeVal, biasVal };
  };

  let chosenCore: NipalsFitCore;
  if (requestedComponents !== null && requestedComponents !== undefined) {
    const A = Math.max(1, Math.min(Math.floor(requestedComponents), maxAllowedA));
    chosenCore = fitNipalsCore(xCalStd, yCalStd, A);
  } else {
    // Auto-select optimal latent variables A in 1..min(6, maxAllowedA) maximizing validation Q²
    const capA = Math.min(6, maxAllowedA);
    let bestCore = fitNipalsCore(xCalStd, yCalStd, 1);
    let bestScore = evaluateCore(bestCore).q2Val;
    for (let candA = 2; candA <= capA; candA++) {
      const candCore = fitNipalsCore(xCalStd, yCalStd, candA);
      if (candCore.nComponents < candA) break;
      const candEval = evaluateCore(candCore);
      if (candEval.q2Val > bestScore + 0.002) {
        bestScore = candEval.q2Val;
        bestCore = candCore;
      }
    }
    chosenCore = bestCore;
  }

  const evalRes = evaluateCore(chosenCore);
  const A = chosenCore.nComponents;

  // Compute latent-space Hotelling's T² for extrapolation detection
  const t2Values = new Array<number>(nTotal).fill(0);
  for (let i = 0; i < nTotal; i++) {
    let t2 = 0;
    for (let c = 0; c < A; c++) {
      let tc = 0;
      for (let k = 0; k < pActive; k++) {
        const j = activeCols[k];
        tc += ((xAll[i][j] - xMean[j]) / xStd[j]) * chosenCore.R[k][c];
      }
      const sv = Math.max(chosenCore.scoreVar[c], 1e-9);
      t2 += (tc * tc) / sv;
    }
    t2Values[i] = t2;
  }

  let t2Limit = 9.0;
  if (nTr > A && A >= 1) {
    const fCrit = fInv(0.99, A, nTr - A);
    t2Limit = ((A * (nTr - 1) * (nTr + 1)) / (nTr * (nTr - A))) * fCrit;
  }

  let extrapCount = 0;
  const checkIndices = valIdx.length > 0 ? valIdx : trainIdx;
  for (const idx of checkIndices) {
    if (t2Values[idx] > t2Limit) extrapCount++;
  }
  const extrapolationRateVal = checkIndices.length > 0 ? extrapCount / checkIndices.length : 0;

  // Assemble VIP table (preserve VIP identity on active predictors)
  const vipFull = new Array<number>(p).fill(0);
  for (let k = 0; k < pActive; k++) {
    vipFull[activeCols[k]] = chosenCore.vip[k];
  }

  const vipScores: PLSVipItem[] = predictorColumns
    .map((feature, j) => ({
      feature,
      vip: roundTo(vipFull[j], 4),
      coef_std: roundTo(evalRes.betaFullStd[j], 4),
      coef_natural: roundTo(evalRes.betaNat[j], 6),
    }))
    .sort((a, b) => b.vip - a.vip);

  return {
    nComponents: A,
    r2Cal: roundTo(evalRes.r2Cal, 4),
    q2Val: roundTo(evalRes.q2Val, 4),
    rmsec: roundTo(evalRes.rmsec, 5),
    rmsep: roundTo(evalRes.rmsep, 5),
    maeVal: roundTo(evalRes.maeVal, 5),
    biasVal: roundTo(evalRes.biasVal, 5),
    xVarExplained: chosenCore.xVarExplained.map((v) => roundTo(v, 4)),
    yVarExplained: chosenCore.yVarExplained.map((v) => roundTo(v, 4)),
    vipScores,
    interceptNatural: roundTo(evalRes.interceptNat, 5),
    predicted: evalRes.predicted.map((v) => roundTo(v, 5)),
    residuals: evalRes.residuals.map((v) => roundTo(v, 5)),
    t2Values: t2Values.map((v) => roundTo(v, 4)),
    t2Limit: roundTo(t2Limit, 4),
    extrapolationRateVal: roundTo(extrapolationRateVal, 4),
    constantPredictors,
  };
}

export function fitPlsSoftSensor(req: PLSRequest, sessionId?: string): PLSResponse {
  const ds = store.getDataset(req.dataset_id, sessionId);
  const table = ds.table;

  if (!table.columns.includes(req.target_column)) {
    throw new ValidationError(`Target column '${req.target_column}' not found in dataset.`);
  }

  const predictors = req.predictor_columns.filter(
    (c) => c !== req.target_column && table.columns.includes(c)
  );
  if (predictors.length < 2) {
    throw new ValidationError(
      'PLS Soft Sensor requires at least 2 numeric predictor columns distinct from the target column.'
    );
  }

  const nTotal = table.rows.length;
  if (nTotal < 10) {
    throw new ValidationError('PLS Soft Sensor requires at least 10 rows.');
  }

  const xCols = predictors.map((c) => extractNumericColumn(table, c));
  const xAll: number[][] = Array.from({ length: nTotal }, (_, i) =>
    Array.from({ length: predictors.length }, (__, j) => xCols[j][i])
  );
  const yAll = extractNumericColumn(table, req.target_column);

  // Determine chronological calibration vs validation indices
  const trainIdx: number[] = [];
  const valIdx: number[] = [];
  const isVal = new Array<boolean>(nTotal).fill(false);
  let warning: string | null = null;

  const hasExplicitWindow =
    (req.baseline_start_row !== null && req.baseline_start_row !== undefined) ||
    (req.baseline_end_row !== null && req.baseline_end_row !== undefined);

  if (hasExplicitWindow) {
    const startIdx = Math.max(0, Math.min(nTotal - 1, Math.floor(req.baseline_start_row ?? 0)));
    const endIdx = Math.max(startIdx, Math.min(nTotal - 1, Math.floor(req.baseline_end_row ?? nTotal - 1)));
    for (let i = 0; i < nTotal; i++) {
      if (i >= startIdx && i <= endIdx) {
        trainIdx.push(i);
      } else {
        valIdx.push(i);
        isVal[i] = true;
      }
    }
    if (trainIdx.length < 6) {
      throw new ValidationError(`Calibration row window [${startIdx}..${endIdx}] must contain at least 6 rows.`);
    }
  } else if (req.normal_only && req.label_column && table.columns.includes(req.label_column)) {
    const normalLabel = req.normal_label ?? 'Normal';
    const normalRows: number[] = [];
    for (let i = 0; i < nTotal; i++) {
      if (String(table.rows[i][req.label_column] ?? '') === normalLabel) {
        normalRows.push(i);
      }
    }
    if (normalRows.length >= 10) {
      const splitPoint = Math.max(5, Math.floor(normalRows.length * (req.train_fraction ?? 0.7)));
      const trainSet = new Set(normalRows.slice(0, splitPoint));
      for (let i = 0; i < nTotal; i++) {
        if (trainSet.has(i)) trainIdx.push(i);
        else {
          valIdx.push(i);
          isVal[i] = true;
        }
      }
    } else {
      warning = `Normal class '${normalLabel}' had fewer than 10 rows; fell back to chronological split.`;
    }
  }

  if (trainIdx.length === 0) {
    const trainFrac = req.train_fraction ?? 0.7;
    const splitAt = Math.max(5, Math.min(nTotal - 3, Math.floor(nTotal * trainFrac)));
    for (let i = 0; i < nTotal; i++) {
      if (i < splitAt) trainIdx.push(i);
      else {
        valIdx.push(i);
        isVal[i] = true;
      }
    }
  }

  const fit = fitPlsMatrix(xAll, yAll, trainIdx, valIdx, predictors, req.n_components);

  if (fit.constantPredictors.length > 0) {
    const msg = `Zero-variance predictor(s) excluded from PLS weights: ${fit.constantPredictors.join(', ')}.`;
    warning = warning ? `${warning} ${msg}` : msg;
  }

  const topTerms = fit.vipScores
    .slice(0, 4)
    .map((v) => `${v.coef_natural >= 0 ? '+' : '-'} ${Math.abs(v.coef_natural).toFixed(4)}·${v.feature}`)
    .join(' ');
  const equationSummary = `${req.target_column} ≈ ${fit.interceptNatural.toFixed(4)} ${topTerms}${
    fit.vipScores.length > 4 ? ` (+ ${fit.vipScores.length - 4} more)` : ''
  }`;

  const timeCol = table.columns.find((c) => c.toLowerCase().includes('time'));
  const timestamps: (string | number)[] = timeCol
    ? table.rows.map((r, i) => {
        const v = r[timeCol];
        return typeof v === 'number' || typeof v === 'string' ? v : i;
      })
    : Array.from({ length: nTotal }, (_, i) => i);

  return {
    dataset_id: req.dataset_id,
    target_column: req.target_column,
    predictor_columns: predictors,
    n_components: fit.nComponents,
    n_train: trainIdx.length,
    n_val: valIdx.length,
    n_total: nTotal,
    r2_cal: fit.r2Cal,
    q2_val: fit.q2Val,
    rmsec: fit.rmsec,
    rmsep: fit.rmsep,
    mae_val: fit.maeVal,
    bias_val: fit.biasVal,
    x_var_explained: fit.xVarExplained,
    y_var_explained: fit.yVarExplained,
    vip_scores: fit.vipScores,
    intercept_natural: fit.interceptNatural,
    timestamps,
    actual: yAll.map((v) => roundTo(v, 5)),
    predicted: fit.predicted,
    residuals: fit.residuals,
    is_val: isVal,
    t2_values: fit.t2Values,
    t2_limit: fit.t2Limit,
    extrapolation_rate_val: fit.extrapolationRateVal,
    equation_summary: equationSummary,
    warning,
  };
}
