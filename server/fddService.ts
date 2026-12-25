/**
 * Fault Detection & Diagnosis (FDD) algorithms:
 * 1. Unsupervised PCA with Hotelling's T^2, SPE (Q-statistic), rank capping, and gated Contribution Plots.
 * 2. Supervised classifiers (Random Forest, GBDT/XGBoost, RBF Kernel SVM) with embargoed episode-aware
 *    chronological splitting, out-of-sample detection delays, and is_test provenance tracking.
 * 3. Sim-to-Real Instrument-Specific Gaussian Noise Stress-Test with test-blind prior augmentation,
 *    normalized regularization, Common Random Numbers (CRN) multi-trial averaging, and physical bounds.
 */

import crypto from 'node:crypto';
import { buildClassifier, StandardScaler, type ClassifierModel } from './classifiers.ts';
import { ValidationError } from './errors.ts';
import {
  fInv,
  jacobiEigenSymmetric,
  normInv,
  quantileSorted,
  roundTo,
  SeededRandom,
} from './mathStats.ts';
import { store } from './store.ts';
import type {
  EpisodeDetectionDelay,
  InstrumentNoiseConfig,
  NoiseMetricBlock,
  NoiseStressTestRequest,
  NoiseStressTestResponse,
  PCAContributionResponse,
  PCARequest,
  PCAResponse,
  SplitStrategy,
  SupervisedFDDRequest,
  SupervisedFDDResponse,
  SupervisedModelType,
  TabularDataset,
  TagAlarmLimit,
} from './types.ts';

function prepareNumericMatrix(
  table: TabularDataset,
  columns: string[],
  leadingFallbackLimit?: number
): number[][] {
  const n = table.rows.length;
  const p = columns.length;
  const colsData: number[][] = Array.from({ length: p }, () => new Array<number>(n).fill(NaN));
  const maxFallbackIdx = Math.max(
    0,
    Math.min(n - 1, leadingFallbackLimit !== undefined ? leadingFallbackLimit : Math.floor(n * 0.7))
  );

  for (let j = 0; j < p; j++) {
    const col = columns[j];
    const arr = colsData[j];
    let finiteCount = 0;
    let firstFiniteInPrefix = NaN;
    for (let i = 0; i < n; i++) {
      const v = table.rows[i][col];
      if (typeof v === 'number' && Number.isFinite(v)) {
        arr[i] = v;
        finiteCount++;
        if (i <= maxFallbackIdx && Number.isNaN(firstFiniteInPrefix)) {
          firstFiniteInPrefix = v;
        }
      } else if (typeof v === 'string' && v.trim() !== '') {
        const parsed = Number(v);
        if (Number.isFinite(parsed)) {
          arr[i] = parsed;
          finiteCount++;
          if (i <= maxFallbackIdx && Number.isNaN(firstFiniteInPrefix)) {
            firstFiniteInPrefix = parsed;
          }
        }
      }
    }
    if (finiteCount === 0) {
      throw new ValidationError(
        `Feature column '${col}' contains no finite numeric observations and cannot be modeled.`
      );
    }
    // Strictly causal forward-fill; leading NaNs use only the training/baseline prefix value (zero future test leakage)
    let last = Number.isNaN(firstFiniteInPrefix) ? 0.0 : firstFiniteInPrefix;
    for (let i = 0; i < n; i++) {
      if (!Number.isNaN(arr[i])) {
        last = arr[i];
      } else {
        arr[i] = last;
      }
    }
  }

  return Array.from({ length: n }, (_, i) =>
    Array.from({ length: p }, (__, j) => colsData[j][i])
  );
}

function applyOnDelayPersistence(rawAlarms: boolean[], persistenceSteps: number): boolean[] {
  const k = Math.max(1, Math.floor(persistenceSteps));
  if (k <= 1) return rawAlarms;
  const out = new Array<boolean>(rawAlarms.length).fill(false);
  let streak = 0;
  for (let i = 0; i < rawAlarms.length; i++) {
    if (rawAlarms[i]) {
      streak += 1;
      if (streak >= k) out[i] = true;
    } else {
      streak = 0;
    }
  }
  return out;
}

export function fitPcaMonitoring(
  req: PCARequest & { alarmPersistenceSteps?: number; alarm_persistence_steps?: number },
  sessionId?: string
): PCAResponse {
  const ds = store.getDataset(req.dataset_id, sessionId);
  const table = ds.table;
  const cols = req.feature_columns.filter((c) => table.columns.includes(c));
  if (cols.length < 2) {
    throw new ValidationError('PCA requires at least 2 numeric feature columns.');
  }

  const varianceThreshold = req.variance_threshold ?? 0.9;
  const confidence = req.confidence ?? 0.99;
  const normalLabel = req.normal_label === undefined ? 'Normal' : req.normal_label;
  const lagOrder = Math.max(0, Math.min(5, Math.floor(req.lag_order ?? 0)));

  const xAll = prepareNumericMatrix(table, cols);
  const nTotal = xAll.length;
  const p = cols.length;
  if (nTotal < 6 + lagOrder) {
    throw new ValidationError(`PCA with lag order ${lagOrder} requires at least ${6 + lagOrder} rows.`);
  }

  let labelsList: string[] | null = null;
  const normalMask = new Array<boolean>(nTotal).fill(false);
  let normalCount = 0;

  if (req.label_column && table.columns.includes(req.label_column)) {
    labelsList = table.rows.map((r) => String(r[req.label_column!] ?? ''));
    if (normalLabel) {
      for (let i = 0; i < nTotal; i++) {
        if (labelsList[i] === normalLabel) {
          normalMask[i] = true;
          normalCount++;
        }
      }
    }
  }

  let trainIndices: number[];
  let baselineWarning: string | null = null;
  const hasExplicitWindow =
    (req.baseline_start_row !== null && req.baseline_start_row !== undefined) ||
    (req.baseline_end_row !== null && req.baseline_end_row !== undefined);

  if (hasExplicitWindow) {
    const rawStart = req.baseline_start_row ?? 0;
    const rawEnd = req.baseline_end_row ?? nTotal - 1;
    const startIdx = Math.max(0, Math.min(nTotal - 1, Math.floor(rawStart)));
    const endIdx = Math.max(startIdx, Math.min(nTotal - 1, Math.floor(rawEnd)));
    const winLen = endIdx - startIdx + 1;
    if (winLen < 5) {
      throw new ValidationError(
        `Baseline row window [${startIdx}..${endIdx}] contains only ${winLen} rows; PCA requires at least 5 baseline rows.`
      );
    }
    trainIndices = Array.from({ length: winLen }, (_, idx) => startIdx + idx);
    if (winLen < p + 2) {
      baselineWarning = `Baseline window [${startIdx}..${endIdx}] has ${winLen} rows for ${p} features; covariance rank may be limited.`;
    }
  } else if (normalCount >= Math.max(10, p + 2)) {
    trainIndices = [];
    for (let i = 0; i < nTotal; i++) {
      if (normalMask[i]) trainIndices.push(i);
    }
  } else {
    if (req.label_column && normalLabel && normalCount === 0) {
      baselineWarning = `Normal class '${normalLabel}' not found in '${req.label_column}'. Fell back to first baseline rows.`;
    }
    const nBase = Math.max(
      Math.min(5, nTotal),
      Math.min(req.baseline_rows || Math.max(20, Math.floor(nTotal * 0.25)), nTotal)
    );
    trainIndices = Array.from({ length: nBase }, (_, idx) => idx);
  }

  const xTrain = trainIndices.map((idx) => xAll[idx]);
  const nTr = xTrain.length;
  const mean = new Array<number>(p).fill(0);
  const std = new Array<number>(p).fill(1);
  const constantColumns: string[] = [];
  let nonZeroVarianceCols = 0;

  for (let i = 0; i < nTr; i++) {
    for (let j = 0; j < p; j++) mean[j] += xTrain[i][j];
  }
  for (let j = 0; j < p; j++) mean[j] /= nTr;

  for (let j = 0; j < p; j++) {
    let sq = 0;
    for (let i = 0; i < nTr; i++) {
      const d = xTrain[i][j] - mean[j];
      sq += d * d;
    }
    const s = nTr > 1 ? Math.sqrt(sq / (nTr - 1)) : 1.0;
    if (s < 1e-9) {
      // Strictly Phase I baseline scaling: never leak Phase II / fault variance into std[j]
      constantColumns.push(cols[j]);
      std[j] = 1.0;
    } else {
      std[j] = s;
      nonZeroVarianceCols++;
    }
  }

  if (nonZeroVarianceCols === 0) {
    throw new ValidationError(
      'All selected feature columns are constant (zero variance). Exclude frozen sensors before fitting PCA.'
    );
  }

  const xAllScaled = xAll.map((row) => row.map((v, j) => (v - mean[j]) / std[j]));
  const xTrainScaled = trainIndices.map((idx) => xAllScaled[idx]);

  // Dynamic PCA (Ku, Storer & Georgakis, 1995): time-lagged augmentation X_aug(t) = [x(t), x(t-1), ..., x(t-h)]
  // Strictly build baseline lag vectors ONLY within contiguous baseline segments (never across episode gaps)
  // and re-center xTrainModel before computing the sample covariance matrix.
  let xTrainModel = xTrainScaled;
  let xAllModel = xAllScaled;
  let trainModelOrigIndices = trainIndices;
  let pModel = p;
  if (lagOrder > 0) {
    if (nTr < lagOrder + 5) {
      throw new ValidationError(
        `Dynamic PCA with lag order h=${lagOrder} requires at least ${lagOrder + 5} baseline rows (got ${nTr}).`
      );
    }
    pModel = p * (lagOrder + 1);
    const trainIndexSet = new Set<number>(trainIndices);
    xTrainModel = [];
    trainModelOrigIndices = [];
    for (const origIdx of trainIndices) {
      let contiguous = true;
      for (let lag = 1; lag <= lagOrder; lag++) {
        if (!trainIndexSet.has(origIdx - lag)) {
          contiguous = false;
          break;
        }
      }
      if (!contiguous) continue;
      const aug = new Array<number>(pModel);
      for (let lag = 0; lag <= lagOrder; lag++) {
        const src = xAllScaled[origIdx - lag];
        const offset = lag * p;
        for (let j = 0; j < p; j++) aug[offset + j] = src[j];
      }
      xTrainModel.push(aug);
      trainModelOrigIndices.push(origIdx);
    }
    if (xTrainModel.length < 5) {
      throw new ValidationError(
        `Dynamic PCA with lag order h=${lagOrder} found only ${xTrainModel.length} contiguous baseline rows (need >= 5).`
      );
    }

    // Re-center augmented baseline matrix and apply the exact same offset to xAllModel
    const modelMean = new Array<number>(pModel).fill(0);
    for (let i = 0; i < xTrainModel.length; i++) {
      const row = xTrainModel[i];
      for (let j = 0; j < pModel; j++) modelMean[j] += row[j];
    }
    for (let j = 0; j < pModel; j++) modelMean[j] /= xTrainModel.length;
    for (let i = 0; i < xTrainModel.length; i++) {
      const row = xTrainModel[i];
      for (let j = 0; j < pModel; j++) row[j] -= modelMean[j];
    }

    xAllModel = new Array<number[]>(nTotal);
    for (let t = 0; t < nTotal; t++) {
      const aug = new Array<number>(pModel);
      for (let lag = 0; lag <= lagOrder; lag++) {
        const src = xAllScaled[Math.max(0, t - lag)];
        const offset = lag * p;
        for (let j = 0; j < p; j++) aug[offset + j] = src[j] - modelMean[offset + j];
      }
      xAllModel[t] = aug;
    }
  }

  const nTrModel = xTrainModel.length;

  // Sample covariance matrix of X_train_model (ddof=1)
  const cov: number[][] = Array.from({ length: pModel }, () => new Array<number>(pModel).fill(0));
  const denom = Math.max(1, nTrModel - 1);
  for (let i = 0; i < nTrModel; i++) {
    const row = xTrainModel[i];
    for (let a = 0; a < pModel; a++) {
      for (let b = a; b < pModel; b++) {
        cov[a][b] += row[a] * row[b];
      }
    }
  }
  for (let a = 0; a < pModel; a++) {
    for (let b = a; b < pModel; b++) {
      cov[a][b] /= denom;
      cov[b][a] = cov[a][b];
    }
  }

  const { eigenvalues: rawEigvals, eigenvectors: allEigvecs } = jacobiEigenSymmetric(cov);
  const allEigvals = rawEigvals.map((v) => Math.max(0, v));
  const maxEig = allEigvals[0] || 1.0;
  // Numerical rank cap: prevent dividing T^2 by collinear / zero eigenvalues
  const rankTol = maxEig * 1e-6;
  const numericalRank = Math.max(1, allEigvals.filter((v) => v > rankTol).length);
  const maxValidK = Math.max(1, Math.min(numericalRank, pModel - 1, Math.max(1, nTrModel - 2)));

  const totalVar = allEigvals.reduce((a, b) => a + b, 0) || 1.0;
  const explainedVarRatioAll = allEigvals.map((v) => v / totalVar);
  const cumVarAll: number[] = [];
  let running = 0;
  for (const r of explainedVarRatioAll) {
    running += r;
    cumVarAll.push(running);
  }

  let k: number;
  if (req.n_components !== null && req.n_components !== undefined) {
    if (!Number.isInteger(req.n_components) || req.n_components < 1) {
      throw new ValidationError('n_components must be a positive integer.');
    }
    k = Math.max(1, Math.min(req.n_components, maxValidK));
  } else {
    let idx = cumVarAll.findIndex((v) => v >= varianceThreshold);
    idx = idx === -1 ? maxValidK : idx + 1;
    k = Math.max(1, Math.min(idx, maxValidK));
  }

  const pLoadings = allEigvecs.slice(0, k);
  const eigvals = allEigvals.slice(0, k).map((v) => Math.max(v, rankTol));

  const t2Values = new Array<number>(nTotal);
  const speValues = new Array<number>(nTotal);

  for (let i = 0; i < nTotal; i++) {
    const x = xAllModel[i];
    const tScores = new Array<number>(k);
    let t2 = 0;
    for (let c = 0; c < k; c++) {
      let dot = 0;
      const pc = pLoadings[c];
      for (let j = 0; j < pModel; j++) dot += x[j] * pc[j];
      tScores[c] = dot;
      t2 += (dot * dot) / eigvals[c];
    }

    let spe = 0;
    for (let j = 0; j < pModel; j++) {
      let xHat = 0;
      for (let c = 0; c < k; c++) xHat += tScores[c] * pLoadings[c][j];
      const e = x[j] - xHat;
      spe += e * e;
    }

    t2Values[i] = t2;
    speValues[i] = spe;
  }

  // Hotelling's T^2 limit (F-distribution)
  let t2Limit: number;
  if (nTrModel > k) {
    const fCrit = fInv(confidence, k, nTrModel - k);
    t2Limit = ((k * (nTrModel - 1) * (nTrModel + 1)) / (nTrModel * (nTrModel - k))) * fCrit;
  } else {
    const sorted = trainModelOrigIndices.map((idx) => t2Values[idx]).sort((a, b) => a - b);
    t2Limit = quantileSorted(sorted, confidence);
  }

  // Jackson-Mudholkar SPE limit
  const remEigvals = allEigvals.slice(k);
  const remSum = remEigvals.reduce((a, b) => a + b, 0);
  let speLimit: number;
  if (remEigvals.length > 0 && remSum > 1e-12) {
    const theta1 = remSum;
    const theta2 = remEigvals.reduce((a, v) => a + v * v, 0);
    const theta3 = remEigvals.reduce((a, v) => a + v * v * v, 0);
    const h0Denom = 3.0 * theta2 * theta2;
    const h0 = h0Denom > 1e-30 ? Math.max(0.05, 1.0 - (2.0 * theta1 * theta3) / h0Denom) : 1.0;
    const cAlpha = normInv(confidence);
    const term =
      (cAlpha * Math.sqrt(2.0 * theta2 * h0 * h0)) / theta1 +
      1.0 +
      (theta2 * h0 * (h0 - 1.0)) / (theta1 * theta1);
    speLimit = theta1 * Math.pow(Math.max(term, 1e-6), 1.0 / h0);
  } else {
    const speTrain = trainModelOrigIndices.map((idx) => speValues[idx]).sort((a, b) => a - b);
    speLimit = quantileSorted(speTrain, confidence);
  }

  const persistenceSteps = Math.max(
    1,
    Math.floor(req.alarmPersistenceSteps ?? req.alarm_persistence_steps ?? 1)
  );
  const t2Alarms = applyOnDelayPersistence(
    t2Values.map((v) => v > t2Limit),
    persistenceSteps
  );
  const speAlarms = applyOnDelayPersistence(
    speValues.map((v) => v > speLimit),
    persistenceSteps
  );

  let alarmRateNormal: number | null = null;
  let detectionRateFault: number | null = null;
  if (labelsList && normalLabel) {
    let normAlarms = 0;
    let faultAlarms = 0;
    let faultCount = 0;
    for (let i = 0; i < nTotal; i++) {
      const alarmed = t2Alarms[i] || speAlarms[i];
      if (normalMask[i]) {
        if (alarmed) normAlarms++;
      } else {
        faultCount++;
        if (alarmed) faultAlarms++;
      }
    }
    if (normalCount > 0) alarmRateNormal = roundTo(normAlarms / normalCount, 4);
    if (faultCount > 0) detectionRateFault = roundTo(faultAlarms / faultCount, 4);
  }

  const modelId = `pca_${crypto.randomBytes(5).toString('hex')}`;
  store.putPcaModel(
    {
      modelId,
      datasetId: req.dataset_id,
      featureColumns: cols,
      lagOrder,
      mean,
      std,
      components: pLoadings,
      eigenvalues: eigvals,
      t2Limit,
      speLimit,
      t2Values,
      speValues,
      xScaled: xAllModel,
    },
    sessionId
  );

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
    feature_columns: cols,
    n_components: k,
    lag_order: lagOrder,
    augmented_feature_count: pModel,
    explained_variance_ratio: explainedVarRatioAll.slice(0, k).map((v) => roundTo(v, 5)),
    cumulative_variance: cumVarAll.slice(0, k).map((v) => roundTo(v, 5)),
    t2_limit: roundTo(t2Limit, 4),
    spe_limit: roundTo(speLimit, 4),
    t2_values: t2Values.map((v) => roundTo(v, 4)),
    spe_values: speValues.map((v) => roundTo(v, 4)),
    t2_alarms: t2Alarms,
    spe_alarms: speAlarms,
    timestamps,
    labels: labelsList,
    alarm_rate_normal: alarmRateNormal,
    detection_rate_fault: detectionRateFault,
    baseline_warning: baselineWarning,
    constant_columns: constantColumns,
  };
}

export function computePcaContributions(
  modelId: string,
  rowIndex: number,
  sessionId?: string
): PCAContributionResponse {
  const m = store.getPcaModel(modelId, sessionId);
  if (!Number.isInteger(rowIndex) || rowIndex < 0 || rowIndex >= m.xScaled.length) {
    throw new ValidationError(`row_index ${rowIndex} out of bounds (0..${m.xScaled.length - 1}).`);
  }

  const x = m.xScaled[rowIndex];
  const P = m.components;
  const k = P.length;
  const pAug = x.length;
  const pBase = m.featureColumns.length;

  // Reconstruction-Based Contributions (RBC, Alcala & Qin, 2009, Automatica 45(7)):
  // Eliminates closed-loop smearing by normalizing along each sensor fault direction e_j:
  //   RBC_j^{T^2} = (M_{T^2} x)_j^2 / (M_{T^2})_{jj},   where M_{T^2} = P^T Lambda^{-1} P
  //   RBC_j^{SPE} = (C_tilde x)_j^2 / (C_tilde)_{jj},   where C_tilde = I - P^T P
  // For Dynamic PCA (pAug = pBase * (lagOrder + 1)), sum lag contributions back to physical sensors.
  const tScores = new Array<number>(k);
  const tInvEig = new Array<number>(k);
  for (let c = 0; c < k; c++) {
    let dot = 0;
    for (let j = 0; j < pAug; j++) dot += P[c][j] * x[j];
    tScores[c] = dot;
    tInvEig[c] = dot / m.eigenvalues[c];
  }

  const t2Contrib = new Array<number>(pBase).fill(0);
  const speContrib = new Array<number>(pBase).fill(0);
  for (let j = 0; j < pAug; j++) {
    let mT2x = 0;
    let mT2Diag = 0;
    let xHat = 0;
    let pProjDiag = 0;
    for (let c = 0; c < k; c++) {
      const pcj = P[c][j];
      mT2x += pcj * tInvEig[c];
      mT2Diag += (pcj * pcj) / m.eigenvalues[c];
      xHat += pcj * tScores[c];
      pProjDiag += pcj * pcj;
    }
    const baseIdx = j % pBase;
    const rbcT2 = mT2Diag > 1e-12 ? (mT2x * mT2x) / mT2Diag : 0;
    const e = x[j] - xHat;
    const cTildeDiag = Math.max(0, 1.0 - pProjDiag);
    const rbcSpe = cTildeDiag > 1e-12 ? (e * e) / cTildeDiag : 0;
    t2Contrib[baseIdx] += rbcT2;
    speContrib[baseIdx] += rbcSpe;
  }

  const t2Val = m.t2Values[rowIndex];
  const speVal = m.speValues[rowIndex];
  const t2Exceeded = t2Val > m.t2Limit;
  const speExceeded = speVal > m.speLimit;
  const isAlarmed = t2Exceeded || speExceeded;

  // Weight contributions by active UCL exceedance so only alarmed chart drives ranking
  let wT2 = 0.5;
  let wSpe = 0.5;
  if (t2Exceeded && !speExceeded) {
    wT2 = 1.0;
    wSpe = 0.0;
  } else if (!t2Exceeded && speExceeded) {
    wT2 = 0.0;
    wSpe = 1.0;
  } else if (t2Exceeded && speExceeded) {
    const rT2 = Math.max(0.01, t2Val / Math.max(m.t2Limit, 1e-9) - 1);
    const rSpe = Math.max(0.01, speVal / Math.max(m.speLimit, 1e-9) - 1);
    wT2 = rT2 / (rT2 + rSpe);
    wSpe = rSpe / (rT2 + rSpe);
  }

  const t2Sum = t2Contrib.reduce((a, b) => a + b, 0) + 1e-12;
  const speSum = speContrib.reduce((a, b) => a + b, 0) + 1e-12;

  let topIdx = 0;
  let bestCombined = -1;
  const t2Map: Record<string, number> = {};
  const speMap: Record<string, number> = {};

  for (let j = 0; j < pBase; j++) {
    const col = m.featureColumns[j];
    t2Map[col] = roundTo(t2Contrib[j], 5);
    speMap[col] = roundTo(speContrib[j], 5);
    const comb = wT2 * (t2Contrib[j] / t2Sum) + wSpe * (speContrib[j] / speSum);
    if (comb > bestCombined) {
      bestCombined = comb;
      topIdx = j;
    }
  }

  const topSensor = m.featureColumns[topIdx];

  return {
    row_index: rowIndex,
    t2_value: roundTo(t2Val, 4),
    spe_value: roundTo(speVal, 4),
    t2_limit: roundTo(m.t2Limit, 4),
    spe_limit: roundTo(m.speLimit, 4),
    t2_contributions: t2Map,
    spe_contributions: speMap,
    top_sensor: topSensor,
    is_alarmed: isAlarmed,
    root_cause_sensor: isAlarmed ? topSensor : null,
    method: 'rbc',
  };
}

interface SplitResult {
  trainIdx: number[];
  testIdx: number[];
  effectiveMode: 'global_chronological' | 'episode_blocked_chronological' | 'block_stratified';
  warning: string | null;
}

/**
 * Leakage-free time-series & episode-aware dataset splitter:
 * - 'chronological': first searches for a true global chronological cutoff (with embargo gap)
 *   where every class appears on both sides. If single-episode classes prevent a global cutoff,
 *   falls back transparently to embargoed per-class blocked chronological splitting with a warning.
 * - 'stratified': divides each contiguous episode into temporal blocks and assigns whole blocks
 *   with a transition embargo so t-1 and t+1 never leak across train/test boundaries.
 */
export function splitIndices(
  y: number[],
  nClasses: number,
  strategy: SplitStrategy,
  testSize: number,
  seed = 42
): SplitResult {
  const n = y.length;
  const embargo = Math.min(8, Math.max(1, Math.floor(n * 0.005)));

  if (strategy === 'chronological') {
    const targetCut = Math.floor(n * (1.0 - testSize));
    const maxShift = Math.floor(n * 0.15);

    const isValidGlobalCut = (cut: number): boolean => {
      if (cut < nClasses * 2 || n - (cut + embargo) < nClasses) return false;
      const trSeen = new Int32Array(nClasses);
      const teSeen = new Int32Array(nClasses);
      for (let i = 0; i < cut; i++) trSeen[y[i]]++;
      for (let i = cut + embargo; i < n; i++) teSeen[y[i]]++;
      for (let c = 0; c < nClasses; c++) {
        if (trSeen[c] < 1 || teSeen[c] < 1) return false;
      }
      return true;
    };

    // Search outward from targetCut for a valid global chronological boundary
    let foundCut = -1;
    for (let delta = 0; delta <= maxShift; delta++) {
      if (isValidGlobalCut(targetCut - delta)) {
        foundCut = targetCut - delta;
        break;
      }
      if (delta > 0 && isValidGlobalCut(targetCut + delta)) {
        foundCut = targetCut + delta;
        break;
      }
    }

    if (foundCut !== -1) {
      const trainIdx: number[] = [];
      const testIdx: number[] = [];
      for (let i = 0; i < foundCut; i++) trainIdx.push(i);
      for (let i = foundCut + embargo; i < n; i++) testIdx.push(i);
      return {
        trainIdx,
        testIdx,
        effectiveMode: 'global_chronological',
        warning: null,
      };
    }

    // Fallback for single-episode datasets: embargoed per-class chronological tail split + explicit warning
    const perClass: number[][] = Array.from({ length: nClasses }, () => []);
    for (let i = 0; i < n; i++) perClass[y[i]].push(i);
    const trainIdx: number[] = [];
    const testIdx: number[] = [];
    for (let c = 0; c < nClasses; c++) {
      const cIdx = perClass[c];
      if (cIdx.length === 0) continue;
      if (cIdx.length === 1) {
        trainIdx.push(cIdx[0]);
        continue;
      }
      const cEmbargo = cIdx.length >= 12 ? Math.min(embargo, Math.floor(cIdx.length * 0.08)) : 0;
      const splitPt = Math.max(1, Math.min(cIdx.length - 1 - cEmbargo, Math.floor(cIdx.length * (1.0 - testSize))));
      for (let i = 0; i < splitPt; i++) trainIdx.push(cIdx[i]);
      for (let i = splitPt + cEmbargo; i < cIdx.length; i++) testIdx.push(cIdx[i]);
    }
    trainIdx.sort((a, b) => a - b);
    testIdx.sort((a, b) => a - b);
    return {
      trainIdx,
      testIdx,
      effectiveMode: 'episode_blocked_chronological',
      warning:
        'Single-episode classes prevented a global chronological cutoff; applied per-class blocked split with embargo gap. Episode onset delays require held-out test episodes.',
    };
  }

  // Block-stratified split: partition contiguous episodes into blocks to eliminate t±1 neighbor leakage
  const rng = new SeededRandom(seed);
  const episodesByClass: Array<Array<{ start: number; end: number }>> = Array.from(
    { length: nClasses },
    () => []
  );
  let i = 0;
  while (i < n) {
    const c = y[i];
    const start = i;
    while (i < n && y[i] === c) i++;
    episodesByClass[c].push({ start, end: i });
  }

  const trainIdx: number[] = [];
  const testIdx: number[] = [];

  for (let c = 0; c < nClasses; c++) {
    const eps = episodesByClass[c];
    if (eps.length === 0) continue;

    // Build contiguous temporal blocks within each episode
    const blocks: Array<number[]> = [];
    for (const ep of eps) {
      const epLen = ep.end - ep.start;
      const blockSize = epLen >= 25 ? Math.min(20, Math.max(5, Math.floor(epLen / 5))) : Math.max(1, Math.floor(epLen / 3));
      for (let pos = ep.start; pos < ep.end; pos += blockSize) {
        const blk: number[] = [];
        const lim = Math.min(ep.end, pos + blockSize);
        for (let k = pos; k < lim; k++) blk.push(k);
        blocks.push(blk);
      }
    }

    if (blocks.length === 1) {
      const only = blocks[0];
      const splitPt = Math.max(1, Math.min(only.length - 1, Math.floor(only.length * (1 - testSize))));
      for (let k = 0; k < splitPt; k++) trainIdx.push(only[k]);
      for (let k = splitPt; k < only.length; k++) testIdx.push(only[k]);
      continue;
    }

    const blockOrder = Array.from({ length: blocks.length }, (_, idx) => idx);
    rng.shuffle(blockOrder);
    const nTestBlocks = Math.max(1, Math.min(blocks.length - 1, Math.round(blocks.length * testSize)));
    const isTestBlock = new Array<boolean>(blocks.length).fill(false);
    for (let b = 0; b < nTestBlocks; b++) isTestBlock[blockOrder[b]] = true;

    for (let b = 0; b < blocks.length; b++) {
      const blk = blocks[b];
      const target = isTestBlock[b] ? testIdx : trainIdx;
      // Drop multi-sample transition embargo when adjacent block belongs to opposite split
      // to prevent autocorrelated neighbor leakage across train/test boundaries
      const edgeEmbargo =
        blk.length >= 6 ? Math.min(embargo, Math.max(2, Math.floor(blk.length * 0.2))) : blk.length >= 4 ? 1 : 0;
      let dropStart = b > 0 && isTestBlock[b] !== isTestBlock[b - 1] ? edgeEmbargo : 0;
      let dropEnd = b + 1 < blocks.length && isTestBlock[b] !== isTestBlock[b + 1] ? edgeEmbargo : 0;
      while (dropStart + dropEnd >= blk.length && (dropStart > 0 || dropEnd > 0)) {
        if (dropEnd >= dropStart) dropEnd--;
        else dropStart--;
      }
      for (let k = dropStart; k < blk.length - dropEnd; k++) {
        target.push(blk[k]);
      }
    }
  }

  trainIdx.sort((a, b) => a - b);
  testIdx.sort((a, b) => a - b);
  return {
    trainIdx,
    testIdx,
    effectiveMode: 'block_stratified',
    warning: null,
  };
}

function computeConfusionMatrix(yTrue: number[], yPred: number[], nClasses: number): number[][] {
  const cm: number[][] = Array.from({ length: nClasses }, () => new Array<number>(nClasses).fill(0));
  for (let i = 0; i < yTrue.length; i++) {
    cm[yTrue[i]][yPred[i]]++;
  }
  return cm;
}

function computeAccuracy(yTrue: number[], yPred: number[]): number {
  if (yTrue.length === 0) return 0;
  let correct = 0;
  for (let i = 0; i < yTrue.length; i++) {
    if (yTrue[i] === yPred[i]) correct++;
  }
  return correct / yTrue.length;
}

function computeMacroF1(cm: number[][]): number {
  const k = cm.length;
  if (k === 0) return 0;
  let f1Sum = 0;
  for (let c = 0; c < k; c++) {
    const tp = cm[c][c];
    let fp = 0;
    let fn = 0;
    for (let i = 0; i < k; i++) {
      if (i !== c) {
        fp += cm[i][c];
        fn += cm[c][i];
      }
    }
    const denom = 2 * tp + fp + fn;
    f1Sum += denom > 0 ? (2 * tp) / denom : 0;
  }
  return f1Sum / k;
}

function computeFarMdr(
  yTrue: number[],
  yPred: number[],
  normalIdx: number | null
): { far: number | null; mdr: number | null } {
  if (normalIdx === null) return { far: null, mdr: null };
  let normTotal = 0;
  let normFalseAlarm = 0;
  let faultTotal = 0;
  let faultMissed = 0;

  for (let i = 0; i < yTrue.length; i++) {
    if (yTrue[i] === normalIdx) {
      normTotal++;
      if (yPred[i] !== normalIdx) normFalseAlarm++;
    } else {
      faultTotal++;
      if (yPred[i] === normalIdx) faultMissed++;
    }
  }

  return {
    far: normTotal > 0 ? roundTo(normFalseAlarm / normTotal, 4) : null,
    mdr: faultTotal > 0 ? roundTo(faultMissed / faultTotal, 4) : null,
  };
}

function computeFeatureImportance(
  model: ClassifierModel,
  xVal: number[][],
  yVal: number[],
  cols: string[]
): Record<string, number> {
  let raw: number[];
  if (model.featureImportances && model.featureImportances.length === cols.length) {
    raw = model.featureImportances.slice();
  } else {
    const rng = new SeededRandom(42);
    const baseAcc = computeAccuracy(yVal, model.predictBatch(xVal));
    raw = new Array<number>(cols.length).fill(0);
    for (let j = 0; j < cols.length; j++) {
      const permVals = xVal.map((row) => row[j]);
      rng.shuffle(permVals);
      const xPerm = xVal.map((row, i) => {
        const copy = row.slice();
        copy[j] = permVals[i];
        return copy;
      });
      const permAcc = computeAccuracy(yVal, model.predictBatch(xPerm));
      raw[j] = Math.max(0, baseAcc - permAcc);
    }
  }

  const total = raw.reduce((a, b) => a + b, 0);
  const norm = total > 1e-12 ? raw.map((v) => v / total) : raw.map(() => 1 / Math.max(1, cols.length));
  const out: Record<string, number> = {};
  for (let j = 0; j < cols.length; j++) {
    out[cols[j]] = roundTo(norm[j], 5);
  }
  return out;
}

/**
 * Evaluate ML vs DCS plant-alarm detection delays strictly on out-of-sample test episodes
 * using consistent >= / <= alarm operators and consecutive-timestamp confirmation.
 */
function computeDetectionDelays(
  table: TabularDataset,
  trueLabels: string[],
  predLabels: string[],
  isTestMask: boolean[],
  normalLabel: string,
  alarmLimits: TagAlarmLimit[]
): EpisodeDetectionDelay[] {
  const n = trueLabels.length;
  const plantAlarm = new Array<boolean>(n).fill(false);

  for (const lim of alarmLimits) {
    if (!table.columns.includes(lim.column)) continue;
    for (let i = 0; i < n; i++) {
      const raw = table.rows[i][lim.column];
      const val = typeof raw === 'number' ? raw : Number(raw);
      if (!Number.isFinite(val)) continue;
      if (lim.hi !== null && lim.hi !== undefined && val >= lim.hi) plantAlarm[i] = true;
      if (lim.lo !== null && lim.lo !== undefined && val <= lim.lo) plantAlarm[i] = true;
      if (lim.hihi !== null && lim.hihi !== undefined && val >= lim.hihi) plantAlarm[i] = true;
      if (lim.lolo !== null && lim.lolo !== undefined && val <= lim.lolo) plantAlarm[i] = true;
    }
  }

  const allEpisodes: EpisodeDetectionDelay[] = [];
  let i = 0;
  while (i < n) {
    const lbl = trueLabels[i];
    if (lbl !== normalLabel) {
      const start = i;
      while (i < n && trueLabels[i] === lbl) i++;
      const end = i;

      let testCount = 0;
      for (let t = start; t < end; t++) if (isTestMask[t]) testCount++;

      const onsetInTest = isTestMask[start];
      const evaluationScope: 'test_only' | 'partial_test' | 'train_only' =
        testCount === end - start
          ? 'test_only'
          : testCount > 0
            ? 'partial_test'
            : 'train_only';

      let alarmDet: number | null = null;
      for (let t = start; t < end; t++) {
        if (plantAlarm[t]) {
          alarmDet = t;
          break;
        }
      }

      // Only measure ML onset detection delay when episode onset is genuinely out-of-sample (TEST)
      // to eliminate both training memorization and 70% tail-split delay bias.
      let mlDet: number | null = null;
      if (onsetInTest) {
        for (let t = start; t < end; t++) {
          if (!isTestMask[t]) continue;
          if (predLabels[t] !== normalLabel) {
            if (t + 1 < end && isTestMask[t + 1] && predLabels[t + 1] !== normalLabel) {
              mlDet = t;
              break;
            } else if (t === end - 1) {
              mlDet = t;
              break;
            }
          }
        }
      }

      const mlDelay = mlDet !== null ? mlDet - start : null;
      const alarmDelay = alarmDet !== null ? alarmDet - start : null;
      const leadAdv = mlDelay !== null && alarmDelay !== null ? alarmDelay - mlDelay : null;

      allEpisodes.push({
        fault_label: lbl,
        episode_start_idx: start,
        ml_detect_idx: mlDet,
        ml_delay_steps: mlDelay,
        alarm_detect_idx: alarmDet,
        alarm_delay_steps: alarmDelay,
        lead_time_advantage: leadAdv,
        evaluation_scope: evaluationScope,
      });
    } else {
      i++;
    }
  }

  // Prefer strictly out-of-sample test episodes when available so the table reflects unbiased test performance
  const testOnsetEpisodes = allEpisodes.filter((ep) => ep.evaluation_scope === 'test_only' || ep.ml_detect_idx !== null);
  return testOnsetEpisodes.length > 0 ? testOnsetEpisodes : allEpisodes;
}

export function trainSupervisedFddCore(
  table: TabularDataset,
  req: SupervisedFDDRequest
): Omit<SupervisedFDDResponse, 'model_id'> & { featureColsUsed: string[] } {
  const cols = req.feature_columns.filter((c) => table.columns.includes(c));
  if (cols.length === 0) {
    throw new ValidationError('Select at least one valid feature column.');
  }
  if (!table.columns.includes(req.label_column)) {
    throw new ValidationError(`Label column '${req.label_column}' not found in dataset.`);
  }
  if (table.rows.length < 10) {
    throw new ValidationError('Supervised FDD requires at least 10 rows.');
  }

  const modelType: SupervisedModelType = req.model_type ?? 'random_forest';
  const splitStrategy: SplitStrategy = req.split_strategy ?? 'chronological';
  const testSize = req.test_size ?? 0.3;
  const normalLabel = req.normal_label ?? 'Normal';
  const alarmLimits = req.alarm_limits ?? [];

  const X = prepareNumericMatrix(table, cols);
  const yStr = table.rows.map((r) => String(r[req.label_column] ?? ''));
  const classes = Array.from(new Set(yStr)).sort();
  if (classes.length < 2) {
    throw new ValidationError('Supervised FDD requires at least 2 distinct fault/normal classes.');
  }
  const classToIdx = new Map(classes.map((c, idx) => [c, idx]));
  const y = yStr.map((lbl) => classToIdx.get(lbl)!);

  const split = splitIndices(y, classes.length, splitStrategy, testSize, 42);
  const { trainIdx, testIdx } = split;
  if (trainIdx.length < classes.length || testIdx.length < 1) {
    throw new ValidationError('Dataset has too few samples per class to form a valid train/test split.');
  }

  const isTestMask = new Array<boolean>(y.length).fill(false);
  for (const idx of testIdx) isTestMask[idx] = true;

  const scaler = new StandardScaler();
  const xTr = scaler.fitTransform(trainIdx.map((i) => X[i]));
  const yTr = trainIdx.map((i) => y[i]);
  const xTe = scaler.transform(testIdx.map((i) => X[i]));
  const yTe = testIdx.map((i) => y[i]);
  const xAllScaled = scaler.transform(X);

  const model = buildClassifier(modelType, classes.length, 42);
  model.fit(xTr, yTr, 1.0);

  const yTePred = model.predictBatch(xTe);
  const allProbs = model.predictProba(xAllScaled);
  const allPredIdx = allProbs.map((probs) => {
    let best = 0;
    for (let c = 1; c < probs.length; c++) {
      if (probs[c] > probs[best]) best = c;
    }
    return best;
  });
  const confidences = allProbs.map((probs, idx) => roundTo(probs[allPredIdx[idx]], 4));

  const normalIdx = classes.includes(normalLabel) ? classes.indexOf(normalLabel) : null;
  const { far, mdr } = computeFarMdr(yTe, yTePred, normalIdx);
  const cm = computeConfusionMatrix(yTe, yTePred, classes.length);
  const acc = roundTo(computeAccuracy(yTe, yTePred), 4);
  const mf1 = roundTo(computeMacroF1(cm), 4);
  const featImp = computeFeatureImportance(model, xTe, yTe, cols);

  const predLabels = allPredIdx.map((idx) => classes[idx]);
  const delays = computeDetectionDelays(table, yStr, predLabels, isTestMask, normalLabel, alarmLimits);

  const warnings: string[] = [];
  if (split.warning) warnings.push(split.warning);
  if (normalIdx === null) {
    warnings.push(
      `Normal class '${normalLabel}' was not found in '${req.label_column}'; FAR and MDR are reported as N/A.`
    );
  }

  return {
    featureColsUsed: cols,
    model_type: modelType,
    model_description: model.description,
    split_strategy: splitStrategy,
    effective_split_mode: split.effectiveMode,
    split_warning: warnings.length > 0 ? warnings.join(' ') : null,
    classes,
    accuracy: acc,
    macro_f1: mf1,
    far,
    mdr,
    confusion_matrix: cm,
    feature_importance: featImp,
    predictions: predLabels,
    prediction_confidence: confidences,
    is_test: isTestMask,
    detection_delays: delays,
  };
}

export function trainSupervisedFdd(req: SupervisedFDDRequest, sessionId?: string): SupervisedFDDResponse {
  const ds = store.getDataset(req.dataset_id, sessionId);
  const core = trainSupervisedFddCore(ds.table, req);
  const modelId = `fdd_${crypto.randomBytes(5).toString('hex')}`;
  store.putSupervisedModel(
    {
      modelId,
      datasetId: req.dataset_id,
      modelType: req.model_type ?? 'random_forest',
      featureColumns: core.featureColsUsed,
      labelColumn: req.label_column,
      classes: core.classes,
    },
    sessionId
  );

  const { featureColsUsed: _omit, ...response } = core;
  return {
    model_id: modelId,
    ...response,
  };
}

function evaluateBlock(
  yTrue: number[],
  yPred: number[],
  nClasses: number,
  normalIdx: number | null
): NoiseMetricBlock {
  const { far, mdr } = computeFarMdr(yTrue, yPred, normalIdx);
  const cm = computeConfusionMatrix(yTrue, yPred, nClasses);
  return {
    accuracy: roundTo(computeAccuracy(yTrue, yPred), 4),
    macro_f1: roundTo(computeMacroF1(cm), 4),
    far,
    mdr,
    confusion_matrix: cm,
  };
}

function clampPhysicalValue(val: number, instClass?: InstrumentNoiseConfig['instrument_class']): number {
  switch (instClass) {
    case 'LT':
    case 'OP':
      return Math.max(0, Math.min(100, val));
    case 'FT':
    case 'AT':
      return Math.max(0, val);
    // Do not clamp TT (sub-zero °C/°F cryogenic/chilled-brine) or PT (vacuum barg/psig) at >= 0
    case 'TT':
    case 'PT':
    default:
      return val;
  }
}

function addUnitGaussianNoise(
  X: number[][],
  Z: number[][],
  sigmas: number[],
  instClasses: Array<InstrumentNoiseConfig['instrument_class']>
): number[][] {
  return X.map((row, i) =>
    row.map((val, j) => {
      const s = sigmas[j];
      if (s <= 0) return val;
      return clampPhysicalValue(val + Z[i][j] * s, instClasses[j]);
    })
  );
}

function drawUnitNormals(n: number, p: number, rng: SeededRandom): number[][] {
  return Array.from({ length: n }, () => Array.from({ length: p }, () => rng.normal(0, 1)));
}

export function runNoiseStressTestCore(
  table: TabularDataset,
  req: NoiseStressTestRequest
): NoiseStressTestResponse {
  const cols = req.feature_columns.filter((c) => table.columns.includes(c));
  if (cols.length === 0) {
    throw new ValidationError('Select at least one feature column for noise stress-testing.');
  }
  if (!table.columns.includes(req.label_column)) {
    throw new ValidationError(`Label column '${req.label_column}' not found.`);
  }
  if (table.rows.length < 10) {
    throw new ValidationError('Noise stress-test requires at least 10 rows.');
  }

  const modelType: SupervisedModelType = req.model_type ?? 'random_forest';
  const splitStrategy: SplitStrategy = req.split_strategy ?? 'chronological';
  const testSize = req.test_size ?? 0.3;
  const normalLabel = req.normal_label ?? 'Normal';
  const noiseMultiplier = req.noise_multiplier ?? 1.0;
  const augmentationCopies = req.augmentation_copies ?? 3;

  if (!Number.isFinite(noiseMultiplier) || noiseMultiplier <= 0) {
    throw new ValidationError('noise_multiplier must be a positive finite number.');
  }
  if (!Number.isInteger(augmentationCopies) || augmentationCopies < 1 || augmentationCopies > 8) {
    throw new ValidationError('augmentation_copies must be an integer between 1 and 8.');
  }

  const X = prepareNumericMatrix(table, cols);
  const yStr = table.rows.map((r) => String(r[req.label_column] ?? ''));
  const classes = Array.from(new Set(yStr)).sort();
  if (classes.length < 2) {
    throw new ValidationError('Noise stress-test requires at least 2 distinct classes.');
  }
  const classToIdx = new Map(classes.map((c, idx) => [c, idx]));
  const y = yStr.map((lbl) => classToIdx.get(lbl)!);
  const normalIdx = classes.includes(normalLabel) ? classes.indexOf(normalLabel) : null;

  const { trainIdx, testIdx } = splitIndices(y, classes.length, splitStrategy, testSize, 42);
  const xTrClean = trainIdx.map((i) => X[i]);
  const yTr = trainIdx.map((i) => y[i]);
  const xTeClean = testIdx.map((i) => X[i]);
  const yTe = testIdx.map((i) => y[i]);

  const configLookup = new Map(req.noise_configs.map((cfg) => [cfg.column, cfg]));
  const baseSigmas = cols.map((c) => Math.max(0, configLookup.get(c)?.sigma ?? 0));
  const instClasses = cols.map((c) => configLookup.get(c)?.instrument_class);
  const appliedSigmas = baseSigmas.map((s) => s * noiseMultiplier);

  // 1. Clean-trained model
  const scalerClean = new StandardScaler();
  const xTrCleanS = scalerClean.fitTransform(xTrClean);
  const xTeCleanS = scalerClean.transform(xTeClean);

  const cleanModel = buildClassifier(modelType, classes.length, 42);
  cleanModel.fit(xTrCleanS, yTr, 1.0);

  // 2. Test-blind Noise-Augmented model:
  // Augmentation noise envelope is strictly fixed to [0.5x .. 2.0x] * baseSigmas —
  // completely independent of test-time noiseMultiplier (zero target-noise leakage!).
  const augRng = new SeededRandom(7331);
  const augX: number[][] = [...xTrClean];
  const augY: number[] = [...yTr];
  for (let copyI = 0; copyI < augmentationCopies; copyI++) {
    const priorScale =
      augmentationCopies > 1 ? 0.5 + (1.5 * copyI) / (augmentationCopies - 1) : 1.0;
    const priorSigmas = baseSigmas.map((s) => s * priorScale);
    const zCopy = drawUnitNormals(xTrClean.length, cols.length, augRng);
    const noisyCopy = addUnitGaussianNoise(xTrClean, zCopy, priorSigmas, instClasses);
    for (let i = 0; i < noisyCopy.length; i++) {
      augX.push(noisyCopy[i]);
      augY.push(yTr[i]);
    }
  }

  const scalerAug = new StandardScaler();
  const xTrAugS = scalerAug.fitTransform(augX);
  const xTeCleanForAugS = scalerAug.transform(xTeClean);
  const augModel = buildClassifier(modelType, classes.length, 42);
  // Normalize regularization strength by effective sample multiplier 1 / (1 + augmentationCopies)
  augModel.fit(xTrAugS, augY, 1.0 / (1 + augmentationCopies));

  // Common Random Numbers (CRN): 5 paired unit-normal test draws reused across all multipliers
  const testRng = new SeededRandom(9001);
  const nTrials = 5;
  const zTrials = Array.from({ length: nTrials }, () =>
    drawUnitNormals(xTeClean.length, cols.length, testRng)
  );

  // Evaluate at target noiseMultiplier using first CRN trial for confusion matrix,
  // and average scalar metrics across all 5 CRN trials
  const cleanOnClean = evaluateBlock(yTe, cleanModel.predictBatch(xTeCleanS), classes.length, normalIdx);
  const augOnClean = evaluateBlock(yTe, augModel.predictBatch(xTeCleanForAugS), classes.length, normalIdx);

  const evalMultiTrial = (model: ClassifierModel, scaler: StandardScaler, sigmas: number[]): NoiseMetricBlock => {
    let accSum = 0;
    let f1Sum = 0;
    let farSum = 0;
    let mdrSum = 0;
    let farCount = 0;
    let mdrCount = 0;
    const cmSum: number[][] = Array.from({ length: classes.length }, () =>
      new Array<number>(classes.length).fill(0)
    );

    for (let tr = 0; tr < nTrials; tr++) {
      const xTeNoisy = addUnitGaussianNoise(xTeClean, zTrials[tr], sigmas, instClasses);
      const preds = model.predictBatch(scaler.transform(xTeNoisy));
      const blk = evaluateBlock(yTe, preds, classes.length, normalIdx);
      accSum += blk.accuracy;
      f1Sum += blk.macro_f1;
      if (blk.far !== null) {
        farSum += blk.far;
        farCount++;
      }
      if (blk.mdr !== null) {
        mdrSum += blk.mdr;
        mdrCount++;
      }
      for (let r = 0; r < classes.length; r++) {
        for (let c = 0; c < classes.length; c++) {
          cmSum[r][c] += blk.confusion_matrix[r][c];
        }
      }
    }

    return {
      accuracy: roundTo(accSum / nTrials, 4),
      macro_f1: roundTo(f1Sum / nTrials, 4),
      far: farCount > 0 ? roundTo(farSum / farCount, 4) : null,
      mdr: mdrCount > 0 ? roundTo(mdrSum / mdrCount, 4) : null,
      confusion_matrix: cmSum.map((row) => row.map((v) => Math.round(v / nTrials))),
    };
  };

  const cleanOnNoisy = evalMultiTrial(cleanModel, scalerClean, appliedSigmas);
  const augOnNoisy = evalMultiTrial(augModel, scalerAug, appliedSigmas);

  // Paired CRN sweep across 7 noise severity multipliers
  const maxMult = Math.max(3.0, roundTo(noiseMultiplier * 1.5, 1));
  const sweepMultipliers: number[] = Array.from({ length: 7 }, (_, i) =>
    roundTo((maxMult * i) / 6, 2)
  );
  const sweepCleanFar: (number | null)[] = [];
  const sweepCleanMdr: (number | null)[] = [];
  const sweepAugFar: (number | null)[] = [];
  const sweepAugMdr: (number | null)[] = [];

  for (const mult of sweepMultipliers) {
    const sig = baseSigmas.map((s) => s * mult);
    const cBlk = evalMultiTrial(cleanModel, scalerClean, sig);
    const aBlk = evalMultiTrial(augModel, scalerAug, sig);
    sweepCleanFar.push(cBlk.far);
    sweepCleanMdr.push(cBlk.mdr);
    sweepAugFar.push(aBlk.far);
    sweepAugMdr.push(aBlk.mdr);
  }

  const appliedMap: Record<string, number> = {};
  for (let j = 0; j < cols.length; j++) {
    appliedMap[cols[j]] = roundTo(appliedSigmas[j], 5);
  }

  return {
    classes,
    model_type: modelType,
    noise_multiplier: noiseMultiplier,
    augmentation_prior_range: '0.5×–2.0× base σ (test-blind)',
    applied_sigmas: appliedMap,
    clean_on_clean: cleanOnClean,
    augmented_on_clean: augOnClean,
    clean_on_noisy: cleanOnNoisy,
    augmented_on_noisy: augOnNoisy,
    sweep_multipliers: sweepMultipliers,
    sweep_clean_far: sweepCleanFar,
    sweep_clean_mdr: sweepCleanMdr,
    sweep_aug_far: sweepAugFar,
    sweep_aug_mdr: sweepAugMdr,
  };
}

export function runNoiseStressTest(
  req: NoiseStressTestRequest,
  sessionId?: string
): NoiseStressTestResponse {
  const ds = store.getDataset(req.dataset_id, sessionId);
  return runNoiseStressTestCore(ds.table, req);
}
