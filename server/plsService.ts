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

import crypto from 'node:crypto';
import { ValidationError } from './errors.ts';
import { chi2Critical, fInv, invertMatrix, quantileSorted, roundTo } from './mathStats.ts';
import { store } from './store.ts';
import type { PLSRequest, PLSResponse, PLSVipItem, TabularDataset } from './types.ts';

function extractNumericColumn(
  table: TabularDataset,
  col: string,
  leadingFallbackLimit?: number
): number[] {
  const n = table.rows.length;
  const arr = new Array<number>(n).fill(NaN);
  const maxFallbackIdx = Math.max(
    0,
    Math.min(n - 1, leadingFallbackLimit !== undefined ? leadingFallbackLimit : Math.floor(n * 0.7))
  );
  let finiteCount = 0;
  let firstFiniteInPrefix = NaN;
  for (let i = 0; i < n; i++) {
    const v = table.rows[i][col];
    if (typeof v === 'number' && Number.isFinite(v)) {
      arr[i] = v;
      finiteCount++;
      if (i <= maxFallbackIdx && Number.isNaN(firstFiniteInPrefix)) firstFiniteInPrefix = v;
    } else if (typeof v === 'string' && v.trim() !== '') {
      const parsed = Number(v);
      if (Number.isFinite(parsed)) {
        arr[i] = parsed;
        finiteCount++;
        if (i <= maxFallbackIdx && Number.isNaN(firstFiniteInPrefix)) firstFiniteInPrefix = parsed;
      }
    }
  }
  if (finiteCount === 0) {
    throw new ValidationError(
      `Column '${col}' contains no finite numeric observations for PLS modeling.`
    );
  }
  let last = Number.isNaN(firstFiniteInPrefix) ? 0.0 : firstFiniteInPrefix;
  for (let i = 0; i < n; i++) {
    if (!Number.isNaN(arr[i])) last = arr[i];
    else arr[i] = last;
  }
  return arr;
}

interface NipalsFitCore {
  nComponents: number;
  betaStd: number[];
  vip: number[];
  xVarExplained: number[];
  yVarExplained: number[];
  P: number[][]; // A x p loadings matrix: x_hat_std = t * P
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
      P: [],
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
    P,
    R,
    scoreVar,
  };
}

export interface PLSMatrixFitResult {
  nComponents: number;
  r2Cal: number;
  q2Val: number;
  cvQ2: number;
  rmsecv: number;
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
  speValues: number[];
  speLimit: number;
  dmodxValues: number[];
  dmodxLimit: number;
  extrapolationRateVal: number;
  constantPredictors: string[];
  calibrationParams: {
    xMean: number[];
    xStd: number[];
    yMean: number;
    yStd: number;
    beta: number[];
    wStar: number[][]; // p x A
    pLoadings: number[][]; // A x p
    scoreVar: number[];
    s0: number;
    t2LimitRaw: number;
    speLimitRaw: number;
    dmodxLimitRaw: number;
  };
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

  /**
   * Leakage-free internal contiguous-block K-fold CV strictly inside trainIdx.
   * Re-standardizes X and y inside every fold so neither valIdx nor held-out fold
   * statistics ever leak into latent-variable selection.
   */
  const computeInternalBlockCv = (candA: number): { cvQ2: number; rmsecv: number } => {
    const nFolds = Math.min(5, Math.max(2, Math.floor(nTr / 4)));
    let press = 0;
    let totalEval = 0;

    for (let fold = 0; fold < nFolds; fold++) {
      const fStart = Math.floor((fold * nTr) / nFolds);
      const fEnd = Math.floor(((fold + 1) * nTr) / nFolds);
      if (fEnd <= fStart) continue;

      const foldTrPos: number[] = [];
      const foldValPos: number[] = [];
      for (let pos = 0; pos < nTr; pos++) {
        if (pos >= fStart && pos < fEnd) foldValPos.push(pos);
        else foldTrPos.push(pos);
      }
      const nFoldTr = foldTrPos.length;
      if (nFoldTr < Math.max(3, candA + 1)) continue;

      // Standardize strictly on fold training subset
      const fXMean = new Array<number>(pActive).fill(0);
      const fXStd = new Array<number>(pActive).fill(1);
      let fYMean = 0;
      for (const pos of foldTrPos) {
        const idx = trainIdx[pos];
        fYMean += yAll[idx];
        for (let k = 0; k < pActive; k++) fXMean[k] += xAll[idx][activeCols[k]];
      }
      fYMean /= nFoldTr;
      for (let k = 0; k < pActive; k++) fXMean[k] /= nFoldTr;

      let fYSq = 0;
      for (const pos of foldTrPos) {
        const dy = yAll[trainIdx[pos]] - fYMean;
        fYSq += dy * dy;
      }
      const fYStd = nFoldTr > 1 ? Math.sqrt(fYSq / (nFoldTr - 1)) : 0;
      if (fYStd < 1e-12) {
        for (const pos of foldValPos) {
          const e = yAll[trainIdx[pos]] - fYMean;
          press += e * e;
          totalEval++;
        }
        continue;
      }

      for (let k = 0; k < pActive; k++) {
        let sq = 0;
        const j = activeCols[k];
        for (const pos of foldTrPos) {
          const d = xAll[trainIdx[pos]][j] - fXMean[k];
          sq += d * d;
        }
        const s = nFoldTr > 1 ? Math.sqrt(sq / (nFoldTr - 1)) : 0;
        fXStd[k] = s < 1e-10 ? 1.0 : s;
      }

      const foldXTrStd = foldTrPos.map((pos) =>
        activeCols.map((j, k) => (xAll[trainIdx[pos]][j] - fXMean[k]) / fXStd[k])
      );
      const foldYTrStd = foldTrPos.map((pos) => (yAll[trainIdx[pos]] - fYMean) / fYStd);

      const foldCore = fitNipalsCore(foldXTrStd, foldYTrStd, candA);
      for (const pos of foldValPos) {
        const idx = trainIdx[pos];
        let yHatStd = 0;
        for (let k = 0; k < pActive; k++) {
          yHatStd += ((xAll[idx][activeCols[k]] - fXMean[k]) / fXStd[k]) * foldCore.betaStd[k];
        }
        const yHat = fYMean + yHatStd * fYStd;
        const e = yAll[idx] - yHat;
        press += e * e;
        totalEval++;
      }
    }

    if (totalEval === 0) return { cvQ2: 0, rmsecv: 0 };
    const rmsecv = Math.sqrt(press / totalEval);
    const cvQ2 = ySq > 1e-12 ? 1 - press / ySq : 0;
    return { cvQ2, rmsecv };
  };

  let chosenCore: NipalsFitCore;
  let chosenCvQ2: number;
  let chosenRmsecv: number;

  if (requestedComponents !== null && requestedComponents !== undefined) {
    const A = Math.max(1, Math.min(Math.floor(requestedComponents), maxAllowedA));
    chosenCore = fitNipalsCore(xCalStd, yCalStd, A);
    const cv = computeInternalBlockCv(chosenCore.nComponents || 1);
    chosenCvQ2 = cv.cvQ2;
    chosenRmsecv = cv.rmsecv;
  } else {
    // Auto-select optimal latent variables A in 1..min(8, maxAllowedA) strictly via internal CV on trainIdx
    const capA = Math.min(8, maxAllowedA);
    let bestA = 1;
    const cv1 = computeInternalBlockCv(1);
    let bestCvQ2 = cv1.cvQ2;
    let bestRmsecv = cv1.rmsecv;

    for (let candA = 2; candA <= capA; candA++) {
      const candCv = computeInternalBlockCv(candA);
      if (candCv.cvQ2 > bestCvQ2 + 0.005) {
        bestCvQ2 = candCv.cvQ2;
        bestRmsecv = candCv.rmsecv;
        bestA = candA;
      }
    }
    chosenCore = fitNipalsCore(xCalStd, yCalStd, bestA);
    chosenCvQ2 = bestCvQ2;
    chosenRmsecv = bestRmsecv;
  }

  const evalRes = evaluateCore(chosenCore);
  const A = chosenCore.nComponents;

  // Compute latent-space Hotelling's T² AND X-space SPE / DModX for extrapolation & orthogonal sensor failure detection
  const t2Values = new Array<number>(nTotal).fill(0);
  const speValues = new Array<number>(nTotal).fill(0);
  const xsRow = new Float64Array(pActive);
  const tScores = new Float64Array(A);

  for (let i = 0; i < nTotal; i++) {
    for (let k = 0; k < pActive; k++) {
      const j = activeCols[k];
      xsRow[k] = (xAll[i][j] - xMean[j]) / xStd[j];
    }

    let t2 = 0;
    for (let c = 0; c < A; c++) {
      let tc = 0;
      for (let k = 0; k < pActive; k++) {
        tc += xsRow[k] * chosenCore.R[k][c];
      }
      tScores[c] = tc;
      const sv = Math.max(chosenCore.scoreVar[c], 1e-9);
      t2 += (tc * tc) / sv;
    }
    t2Values[i] = t2;

    let spe = 0;
    for (let k = 0; k < pActive; k++) {
      let xHat = 0;
      for (let c = 0; c < A; c++) {
        xHat += tScores[c] * chosenCore.P[c][k];
      }
      const e = xsRow[k] - xHat;
      spe += e * e;
    }
    speValues[i] = spe;
  }

  let t2Limit = 9.0;
  if (nTr > A && A >= 1) {
    const fCrit = fInv(0.99, A, nTr - A);
    t2Limit = ((A * (nTr - 1) * (nTr + 1)) / (nTr * (nTr - A))) * fCrit;
  }

  // Calibration SPE control limit via Box / Nomikos-MacGregor g * chi2(h) approximation
  const calSpes = trainIdx.map((idx) => speValues[idx]);
  let speMean = 0;
  for (let i = 0; i < calSpes.length; i++) speMean += calSpes[i];
  speMean /= Math.max(1, calSpes.length);
  let speVar = 0;
  for (let i = 0; i < calSpes.length; i++) {
    const d = calSpes[i] - speMean;
    speVar += d * d;
  }
  speVar /= Math.max(1, calSpes.length - 1);

  let speLimit: number;
  if (speMean > 1e-12 && speVar > 1e-18) {
    const g = speVar / (2 * speMean);
    const h = Math.max(1, (2 * speMean * speMean) / speVar);
    speLimit = g * chi2Critical(0.99, h);
  } else {
    const sortedSpe = calSpes.slice().sort((a, b) => a - b);
    speLimit = Math.max(quantileSorted(sortedSpe, 0.99), 1e-9);
  }

  // Normalized Distance to Model in X-space (DModX, SIMCA / Wold et al. 2001)
  const nuX = Math.max(1, pActive - A);
  const dfDenom = Math.max(1, (nTr - A - 1) * nuX);
  let calSpeSum = 0;
  for (let i = 0; i < calSpes.length; i++) calSpeSum += calSpes[i];
  const s0 = Math.sqrt(Math.max(calSpeSum / dfDenom, 1e-18));
  const dmodxValues = speValues.map((spe) => Math.sqrt(spe / nuX) / s0);
  const dmodxLimit = Math.sqrt(fInv(0.99, nuX, dfDenom));

  let extrapCount = 0;
  const checkIndices = valIdx.length > 0 ? valIdx : trainIdx;
  for (const idx of checkIndices) {
    if (t2Values[idx] > t2Limit || speValues[idx] > speLimit) extrapCount++;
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

  // Expand active-column projection R (pActive x A) and loadings P (A x pActive) back to full p columns
  const wStarFull: number[][] = Array.from({ length: p }, () => new Array<number>(A).fill(0));
  const pLoadingsFull: number[][] = Array.from({ length: A }, () => new Array<number>(p).fill(0));
  for (let k = 0; k < pActive; k++) {
    const j = activeCols[k];
    for (let c = 0; c < A; c++) {
      wStarFull[j][c] = chosenCore.R[k][c];
      pLoadingsFull[c][j] = chosenCore.P[c][k];
    }
  }

  return {
    nComponents: A,
    r2Cal: roundTo(evalRes.r2Cal, 4),
    q2Val: roundTo(evalRes.q2Val, 4),
    cvQ2: roundTo(chosenCvQ2, 4),
    rmsecv: roundTo(chosenRmsecv, 5),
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
    speValues: speValues.map((v) => roundTo(v, 4)),
    speLimit: roundTo(speLimit, 4),
    dmodxValues: dmodxValues.map((v) => roundTo(v, 4)),
    dmodxLimit: roundTo(dmodxLimit, 4),
    extrapolationRateVal: roundTo(extrapolationRateVal, 4),
    constantPredictors,
    calibrationParams: {
      xMean,
      xStd,
      yMean,
      yStd,
      beta: evalRes.betaFullStd,
      wStar: wStarFull,
      pLoadings: pLoadingsFull,
      scoreVar: chosenCore.scoreVar,
      s0,
      t2LimitRaw: t2Limit,
      speLimitRaw: speLimit,
      dmodxLimitRaw: dmodxLimit,
    },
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

  const modelId = `pls_${crypto.randomBytes(5).toString('hex')}`;
  store.putPlsModel(
    {
      modelId,
      datasetId: req.dataset_id,
      featureColumns: predictors,
      targetColumn: req.target_column,
      nComponents: fit.nComponents,
      xMean: fit.calibrationParams.xMean,
      xStd: fit.calibrationParams.xStd,
      yMean: fit.calibrationParams.yMean,
      yStd: fit.calibrationParams.yStd,
      beta: fit.calibrationParams.beta,
      wStar: fit.calibrationParams.wStar,
      pLoadings: fit.calibrationParams.pLoadings,
      scoreVar: fit.calibrationParams.scoreVar,
      s0: fit.calibrationParams.s0,
      t2Limit: fit.calibrationParams.t2LimitRaw,
      speLimit: fit.calibrationParams.speLimitRaw,
      dmodxLimit: fit.calibrationParams.dmodxLimitRaw,
    },
    sessionId
  );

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
    model_id: modelId,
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
    spe_values: fit.speValues,
    spe_limit: fit.speLimit,
    dmodx_values: fit.dmodxValues,
    dmodx_limit: fit.dmodxLimit,
    cv_q2: fit.cvQ2,
    rmsecv: fit.rmsecv,
    extrapolation_rate_val: fit.extrapolationRateVal,
    equation_summary: equationSummary,
    warning,
  };
}
