/**
 * Fault Detection & Diagnosis (FDD) algorithms:
 * 1. Unsupervised PCA with Hotelling's T^2, SPE (Q-statistic), and Contribution Plots.
 * 2. Supervised classifiers (Random Forest, XGBoost, SVM) with Detection Delay vs. Plant Alarms.
 * 3. Sim-to-Real Instrument-Specific Gaussian Noise Stress-Test (FAR & MDR).
 */

import crypto from 'node:crypto';
import { buildClassifier, StandardScaler, type ClassifierModel } from './classifiers.ts';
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

function prepareNumericMatrix(table: TabularDataset, columns: string[]): number[][] {
  const n = table.rows.length;
  const p = columns.length;
  const colsData: number[][] = Array.from({ length: p }, () => new Array<number>(n).fill(NaN));

  for (let j = 0; j < p; j++) {
    const col = columns[j];
    const arr = colsData[j];
    for (let i = 0; i < n; i++) {
      const v = table.rows[i][col];
      if (typeof v === 'number' && Number.isFinite(v)) {
        arr[i] = v;
      } else if (typeof v === 'string' && v.trim() !== '') {
        const parsed = Number(v);
        arr[i] = Number.isFinite(parsed) ? parsed : NaN;
      }
    }
    // Forward fill only (never back-fill across future/fault rows)
    let last = NaN;
    for (let i = 0; i < n; i++) {
      if (!Number.isNaN(arr[i])) last = arr[i];
      else if (!Number.isNaN(last)) arr[i] = last;
    }
  }

  return Array.from({ length: n }, (_, i) =>
    Array.from({ length: p }, (__, j) => colsData[j][i])
  );
}

/**
 * Fill any remaining leading NaNs using only the training/baseline column mean
 * (or 0.0 if a column has no finite training observations), avoiding future-row leakage.
 */
function imputeLeadingNans(X: number[][], trainIndices: number[]): void {
  const n = X.length;
  const p = X[0]?.length ?? 0;
  for (let j = 0; j < p; j++) {
    let sum = 0;
    let count = 0;
    for (let idx = 0; idx < trainIndices.length; idx++) {
      const v = X[trainIndices[idx]][j];
      if (Number.isFinite(v)) {
        sum += v;
        count++;
      }
    }
    const fillVal = count > 0 ? sum / count : 0.0;
    for (let i = 0; i < n; i++) {
      if (!Number.isFinite(X[i][j])) {
        X[i][j] = fillVal;
      }
    }
  }
}

export function fitPcaMonitoring(req: PCARequest): PCAResponse {
  const ds = store.getDataset(req.dataset_id);
  const table = ds.table;
  const cols = req.feature_columns.filter((c) => table.columns.includes(c));
  if (cols.length < 2) {
    throw new Error('PCA requires at least 2 numeric feature columns.');
  }

  const varianceThreshold = req.variance_threshold ?? 0.9;
  const confidence = req.confidence ?? 0.99;
  if (!Number.isFinite(confidence) || confidence <= 0 || confidence >= 1) {
    throw new Error(`PCA confidence must be strictly between 0 and 1 (got ${confidence}).`);
  }
  const normalLabel = req.normal_label === undefined ? 'Normal' : req.normal_label;

  const xAll = prepareNumericMatrix(table, cols);
  const nTotal = xAll.length;
  const p = cols.length;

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
  if (normalCount >= Math.max(10, p + 2)) {
    trainIndices = [];
    for (let i = 0; i < nTotal; i++) {
      if (normalMask[i]) trainIndices.push(i);
    }
  } else {
    const nBase = Math.min(req.baseline_rows || Math.max(20, Math.floor(nTotal * 0.25)), nTotal);
    trainIndices = Array.from({ length: nBase }, (_, i) => i);
  }

  // Impute any leading NaNs strictly from baseline/training rows
  imputeLeadingNans(xAll, trainIndices);
  const xTrain = trainIndices.map((i) => xAll[i]);

  const nTr = xTrain.length;
  const mean = new Array<number>(p).fill(0);
  const std = new Array<number>(p).fill(1);
  const isZeroVar = new Array<boolean>(p).fill(false);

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
    const s = nTr > 1 ? Math.sqrt(sq / (nTr - 1)) : 0;
    if (s < 1e-9) {
      isZeroVar[j] = true;
      std[j] = 0;
    } else {
      std[j] = s;
    }
  }

  // Zero-variance baseline sensors stay at 0 so unscaled engineering units never corrupt SPE/T^2
  const xTrainScaled = xTrain.map((row) =>
    row.map((v, j) => (isZeroVar[j] ? 0 : (v - mean[j]) / std[j]))
  );
  const xAllScaled = xAll.map((row) =>
    row.map((v, j) => (isZeroVar[j] ? 0 : (v - mean[j]) / std[j]))
  );

  // Sample covariance matrix of X_train_scaled (ddof=1)
  const cov: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  const denom = Math.max(1, nTr - 1);
  for (let i = 0; i < nTr; i++) {
    const row = xTrainScaled[i];
    for (let a = 0; a < p; a++) {
      for (let b = a; b < p; b++) {
        cov[a][b] += row[a] * row[b];
      }
    }
  }
  for (let a = 0; a < p; a++) {
    for (let b = a; b < p; b++) {
      cov[a][b] /= denom;
      cov[b][a] = cov[a][b];
    }
  }

  const { eigenvalues: allEigvals, eigenvectors: allEigvecs } = jacobiEigenSymmetric(cov);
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
    k = Math.max(1, Math.min(req.n_components, p > 1 ? p - 1 : 1));
  } else {
    let idx = cumVarAll.findIndex((v) => v >= varianceThreshold);
    idx = idx === -1 ? p - 1 : idx + 1;
    k = Math.max(1, Math.min(idx, p > 1 ? p - 1 : 1));
  }

  const pLoadings = allEigvecs.slice(0, k); // (k x p)
  const eigvals = allEigvals.slice(0, k).map((v) => Math.max(v, 1e-9));

  const t2Values = new Array<number>(nTotal);
  const speValues = new Array<number>(nTotal);

  for (let i = 0; i < nTotal; i++) {
    const x = xAllScaled[i];
    const tScores = new Array<number>(k);
    let t2 = 0;
    for (let c = 0; c < k; c++) {
      let dot = 0;
      const pc = pLoadings[c];
      for (let j = 0; j < p; j++) dot += x[j] * pc[j];
      tScores[c] = dot;
      t2 += (dot * dot) / eigvals[c];
    }

    let spe = 0;
    for (let j = 0; j < p; j++) {
      let xHat = 0;
      for (let c = 0; c < k; c++) xHat += tScores[c] * pLoadings[c][j];
      const e = x[j] - xHat;
      spe += e * e;
    }

    t2Values[i] = t2;
    speValues[i] = spe;
  }

  // Hotelling's T^2 limit (F-distribution, with exact training-row quantile fallback)
  let t2Limit: number;
  if (nTr > k) {
    const fCrit = fInv(confidence, k, nTr - k);
    t2Limit = ((k * (nTr - 1) * (nTr + 1)) / (nTr * (nTr - k))) * fCrit;
  } else {
    const t2Train = trainIndices.map((i) => t2Values[i]).sort((a, b) => a - b);
    t2Limit = quantileSorted(t2Train, confidence);
  }

  // Jackson-Mudholkar SPE limit (falls back to empirical training quantile when h0 <= 0 or remSum ~ 0)
  const remEigvals = allEigvals.slice(k);
  const remSum = remEigvals.reduce((a, b) => a + b, 0);
  let speLimit: number;
  const empiricalSpeLimit = () => {
    const speTrain = trainIndices.map((i) => speValues[i]).sort((a, b) => a - b);
    return quantileSorted(speTrain, confidence);
  };
  if (remEigvals.length > 0 && remSum > 1e-12) {
    const theta1 = remSum;
    const theta2 = remEigvals.reduce((a, v) => a + v * v, 0);
    const theta3 = remEigvals.reduce((a, v) => a + v * v * v, 0);
    const h0 = 1.0 - (2.0 * theta1 * theta3) / (3.0 * theta2 * theta2 + 1e-12);
    if (h0 > 0) {
      const cAlpha = normInv(confidence);
      const term =
        (cAlpha * Math.sqrt(2.0 * theta2 * h0 * h0)) / theta1 +
        1.0 +
        (theta2 * h0 * (h0 - 1.0)) / (theta1 * theta1);
      speLimit = theta1 * Math.pow(Math.max(term, 1e-6), 1.0 / h0);
    } else {
      speLimit = empiricalSpeLimit();
    }
  } else {
    speLimit = empiricalSpeLimit();
  }

  const t2Alarms = t2Values.map((v) => v > t2Limit);
  const speAlarms = speValues.map((v) => v > speLimit);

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
  store.putPcaModel({
    modelId,
    datasetId: req.dataset_id,
    featureColumns: cols,
    mean,
    std,
    components: pLoadings,
    eigenvalues: eigvals,
    t2Limit,
    speLimit,
    t2Values,
    speValues,
    xScaled: xAllScaled,
  });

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
  };
}

export function computePcaContributions(modelId: string, rowIndex: number): PCAContributionResponse {
  const m = store.getPcaModel(modelId);
  if (rowIndex < 0 || rowIndex >= m.xScaled.length) {
    throw new Error(`row_index ${rowIndex} out of bounds (0..${m.xScaled.length - 1}).`);
  }

  const x = m.xScaled[rowIndex];
  const P = m.components; // (k x p)
  const k = P.length;
  const p = x.length;

  // Complete decomposition T^2 contribution: c_j = (P^T (lambda^{-1/2} * (P x)))_j^2
  const pxScaled = new Array<number>(k);
  const pxRaw = new Array<number>(k);
  for (let c = 0; c < k; c++) {
    let dot = 0;
    for (let j = 0; j < p; j++) dot += P[c][j] * x[j];
    pxRaw[c] = dot;
    pxScaled[c] = dot / Math.sqrt(m.eigenvalues[c]);
  }

  const t2Contrib = new Array<number>(p);
  const speContrib = new Array<number>(p);
  for (let j = 0; j < p; j++) {
    let halfMx = 0;
    let xHat = 0;
    for (let c = 0; c < k; c++) {
      halfMx += P[c][j] * pxScaled[c];
      xHat += P[c][j] * pxRaw[c];
    }
    t2Contrib[j] = halfMx * halfMx;
    const e = x[j] - xHat;
    speContrib[j] = e * e;
  }

  const t2Sum = t2Contrib.reduce((a, b) => a + b, 0) + 1e-12;
  const speSum = speContrib.reduce((a, b) => a + b, 0) + 1e-12;

  let topIdx = 0;
  let bestCombined = -1;
  const t2Map: Record<string, number> = {};
  const speMap: Record<string, number> = {};

  for (let j = 0; j < p; j++) {
    const col = m.featureColumns[j];
    t2Map[col] = roundTo(t2Contrib[j], 5);
    speMap[col] = roundTo(speContrib[j], 5);
    const comb = 0.5 * (t2Contrib[j] / t2Sum) + 0.5 * (speContrib[j] / speSum);
    if (comb > bestCombined) {
      bestCombined = comb;
      topIdx = j;
    }
  }

  return {
    row_index: rowIndex,
    t2_value: roundTo(m.t2Values[rowIndex], 4),
    spe_value: roundTo(m.speValues[rowIndex], 4),
    t2_limit: roundTo(m.t2Limit, 4),
    spe_limit: roundTo(m.speLimit, 4),
    t2_contributions: t2Map,
    spe_contributions: speMap,
    top_sensor: m.featureColumns[topIdx],
  };
}

function splitIndices(
  y: number[],
  nClasses: number,
  strategy: SplitStrategy,
  testSize: number,
  seed = 42
): { trainIdx: number[]; testIdx: number[] } {
  if (strategy === 'chronological' && y.length >= 2) {
    const cutoff = Math.max(1, Math.min(y.length - 1, Math.floor(y.length * (1.0 - testSize))));
    const trainClasses = new Set<number>();
    const testClasses = new Set<number>();
    for (let i = 0; i < cutoff; i++) trainClasses.add(y[i]);
    for (let i = cutoff; i < y.length; i++) testClasses.add(y[i]);
    // Use pure non-interleaved global chronological cutoff whenever every class is represented on both sides
    if (trainClasses.size === nClasses && testClasses.size === nClasses) {
      return {
        trainIdx: Array.from({ length: cutoff }, (_, i) => i),
        testIdx: Array.from({ length: y.length - cutoff }, (_, i) => cutoff + i),
      };
    }
  }

  const perClass: number[][] = Array.from({ length: nClasses }, () => []);
  for (let i = 0; i < y.length; i++) {
    perClass[y[i]].push(i);
  }

  const trainIdx: number[] = [];
  const testIdx: number[] = [];
  const rng = new SeededRandom(seed);

  for (let c = 0; c < nClasses; c++) {
    const cIdx = perClass[c].slice();
    if (cIdx.length === 0) continue;
    if (strategy === 'stratified') {
      rng.shuffle(cIdx);
    }
    let splitPt = Math.max(1, Math.floor(cIdx.length * (1.0 - testSize)));
    if (splitPt >= cIdx.length && cIdx.length > 1) {
      splitPt = cIdx.length - 1;
    }
    for (let i = 0; i < splitPt; i++) trainIdx.push(cIdx[i]);
    for (let i = splitPt; i < cIdx.length; i++) testIdx.push(cIdx[i]);
  }

  trainIdx.sort((a, b) => a - b);
  testIdx.sort((a, b) => a - b);
  return { trainIdx, testIdx };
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

function computePerClassMetrics(
  cm: number[][],
  classes: string[]
): Array<{ label: string; precision: number; recall: number; f1: number; support: number }> {
  const k = classes.length;
  const metrics: Array<{ label: string; precision: number; recall: number; f1: number; support: number }> = [];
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
    const support = tp + fn;
    const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
    const recall = support > 0 ? tp / support : 0;
    const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
    metrics.push({
      label: classes[c],
      precision: roundTo(precision, 4),
      recall: roundTo(recall, 4),
      f1: roundTo(f1, 4),
      support,
    });
  }
  return metrics;
}

function computeFarMdr(
  yTrue: number[],
  yPred: number[],
  normalIdx: number | null
): { far: number; mdr: number } {
  if (normalIdx === null) return { far: 0, mdr: 0 };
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
    far: roundTo(normTotal > 0 ? normFalseAlarm / normTotal : 0, 4),
    mdr: roundTo(faultTotal > 0 ? faultMissed / faultTotal : 0, 4),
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
    // Permutation importance fallback for RBF SVM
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

function computeDetectionDelays(
  table: TabularDataset,
  trueLabels: string[],
  predLabels: string[],
  normalLabel: string,
  alarmLimits: TagAlarmLimit[],
  testIdxSet: Set<number>
): EpisodeDetectionDelay[] {
  const n = trueLabels.length;
  const plantAlarm = new Array<boolean>(n).fill(false);

  for (const lim of alarmLimits) {
    if (!table.columns.includes(lim.column)) continue;
    for (let i = 0; i < n; i++) {
      const raw = table.rows[i][lim.column];
      const val = typeof raw === 'number' ? raw : Number(raw);
      if (!Number.isFinite(val)) continue;
      if (lim.hi !== null && lim.hi !== undefined && val > lim.hi) plantAlarm[i] = true;
      if (lim.lo !== null && lim.lo !== undefined && val < lim.lo) plantAlarm[i] = true;
      if (lim.hihi !== null && lim.hihi !== undefined && val > lim.hihi) plantAlarm[i] = true;
      if (lim.lolo !== null && lim.lolo !== undefined && val < lim.lolo) plantAlarm[i] = true;
    }
  }

  const delays: EpisodeDetectionDelay[] = [];
  let i = 0;
  while (i < n) {
    const lbl = trueLabels[i];
    if (lbl !== normalLabel) {
      const start = i;
      while (i < n && trueLabels[i] === lbl) i++;
      const end = i;

      // Evaluate ML detection strictly on held-out test rows to avoid memorized-train zero delays
      const epTestIndices: number[] = [];
      for (let t = start; t < end; t++) {
        if (testIdxSet.has(t)) epTestIndices.push(t);
      }

      let mlDet: number | null = null;
      for (let idx = 0; idx < epTestIndices.length; idx++) {
        const t = epTestIndices[idx];
        if (predLabels[t] !== normalLabel) {
          if (idx + 1 < epTestIndices.length && predLabels[epTestIndices[idx + 1]] !== normalLabel) {
            mlDet = t;
            break;
          } else if (idx === epTestIndices.length - 1) {
            mlDet = t;
            break;
          }
        }
      }

      let alarmDet: number | null = null;
      for (let t = start; t < end; t++) {
        if (plantAlarm[t]) {
          alarmDet = t;
          break;
        }
      }

      const mlDelay = mlDet !== null ? mlDet - start : null;
      const alarmDelay = alarmDet !== null ? alarmDet - start : null;
      const leadAdv = mlDelay !== null && alarmDelay !== null ? alarmDelay - mlDelay : null;

      delays.push({
        fault_label: lbl,
        episode_start_idx: start,
        ml_detect_idx: mlDet,
        ml_delay_steps: mlDelay,
        alarm_detect_idx: alarmDet,
        alarm_delay_steps: alarmDelay,
        lead_time_advantage: leadAdv,
      });
    } else {
      i++;
    }
  }

  return delays;
}

export function trainSupervisedFdd(req: SupervisedFDDRequest): SupervisedFDDResponse {
  const ds = store.getDataset(req.dataset_id);
  const table = ds.table;
  const cols = req.feature_columns.filter((c) => table.columns.includes(c));
  if (cols.length === 0) {
    throw new Error('Select at least one feature column.');
  }
  if (!table.columns.includes(req.label_column)) {
    throw new Error(`Label column '${req.label_column}' not found in dataset.`);
  }

  const modelType: SupervisedModelType = req.model_type ?? 'random_forest';
  const splitStrategy: SplitStrategy = req.split_strategy ?? 'chronological';
  const testSize = req.test_size ?? 0.3;
  if (!Number.isFinite(testSize) || testSize < 0.05 || testSize > 0.5) {
    throw new Error(`test_size must be between 0.05 and 0.5 (got ${testSize}).`);
  }
  const normalLabel = req.normal_label ?? 'Normal';
  const alarmLimits = req.alarm_limits ?? [];

  const X = prepareNumericMatrix(table, cols);
  const yStr = table.rows.map((r) => String(r[req.label_column] ?? ''));
  const classes = Array.from(new Set(yStr)).sort();
  if (classes.length < 2) {
    throw new Error('Supervised FDD requires at least 2 distinct fault/normal classes.');
  }
  const classToIdx = new Map(classes.map((c, idx) => [c, idx]));
  const y = yStr.map((lbl) => classToIdx.get(lbl)!);

  const { trainIdx, testIdx } = splitIndices(y, classes.length, splitStrategy, testSize, 42);
  imputeLeadingNans(X, trainIdx);

  const scaler = new StandardScaler();
  const xTr = scaler.fitTransform(trainIdx.map((i) => X[i]));
  const yTr = trainIdx.map((i) => y[i]);
  const xTe = scaler.transform(testIdx.map((i) => X[i]));
  const yTe = testIdx.map((i) => y[i]);
  const xAllScaled = scaler.transform(X);

  const model = buildClassifier(modelType, classes.length, 42);
  model.fit(xTr, yTr);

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
  const perClassMetrics = computePerClassMetrics(cm, classes);
  const featImp = computeFeatureImportance(model, xTe, yTe, cols);

  const predLabels = allPredIdx.map((idx) => classes[idx]);
  const testIdxSet = new Set<number>(testIdx);
  const delays = computeDetectionDelays(table, yStr, predLabels, normalLabel, alarmLimits, testIdxSet);

  const modelId = `fdd_${crypto.randomBytes(5).toString('hex')}`;
  store.putSupervisedModel({
    modelId,
    datasetId: req.dataset_id,
    modelType,
    featureColumns: cols,
    labelColumn: req.label_column,
    classes,
  });

  return {
    model_id: modelId,
    model_type: modelType,
    split_strategy: splitStrategy,
    classes,
    accuracy: acc,
    macro_f1: mf1,
    far,
    mdr,
    confusion_matrix: cm,
    feature_importance: featImp,
    predictions: predLabels,
    prediction_confidence: confidences,
    detection_delays: delays,
    per_class_metrics: perClassMetrics,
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

function addGaussianNoise(X: number[][], sigmas: number[], rng: SeededRandom): number[][] {
  return X.map((row) =>
    row.map((val, j) => (sigmas[j] > 0 ? val + rng.normal(0, sigmas[j]) : val))
  );
}

export function runNoiseStressTest(req: NoiseStressTestRequest): NoiseStressTestResponse {
  const ds = store.getDataset(req.dataset_id);
  const table = ds.table;
  const cols = req.feature_columns.filter((c) => table.columns.includes(c));
  if (cols.length === 0) {
    throw new Error('Select at least one feature column for noise stress-testing.');
  }
  if (!table.columns.includes(req.label_column)) {
    throw new Error(`Label column '${req.label_column}' not found.`);
  }

  const modelType: SupervisedModelType = req.model_type ?? 'random_forest';
  const splitStrategy: SplitStrategy = req.split_strategy ?? 'stratified';
  const testSize = req.test_size ?? 0.3;
  if (!Number.isFinite(testSize) || testSize < 0.05 || testSize > 0.5) {
    throw new Error(`test_size must be between 0.05 and 0.5 (got ${testSize}).`);
  }
  const normalLabel = req.normal_label ?? 'Normal';
  const noiseMultiplier = req.noise_multiplier ?? 1.0;
  const augmentationCopies = Math.max(1, Math.min(8, req.augmentation_copies ?? 3));

  const X = prepareNumericMatrix(table, cols);
  const yStr = table.rows.map((r) => String(r[req.label_column] ?? ''));
  const classes = Array.from(new Set(yStr)).sort();
  if (classes.length < 2) {
    throw new Error('Noise stress-test requires at least 2 distinct classes.');
  }
  const classToIdx = new Map(classes.map((c, idx) => [c, idx]));
  const y = yStr.map((lbl) => classToIdx.get(lbl)!);
  const normalIdx = classes.includes(normalLabel) ? classes.indexOf(normalLabel) : null;

  const { trainIdx, testIdx } = splitIndices(y, classes.length, splitStrategy, testSize, 42);
  imputeLeadingNans(X, trainIdx);
  const xTrClean = trainIdx.map((i) => X[i]);
  const yTr = trainIdx.map((i) => y[i]);
  const xTeClean = testIdx.map((i) => X[i]);
  const yTe = testIdx.map((i) => y[i]);

  const sigmaLookup = new Map(req.noise_configs.map((cfg) => [cfg.column, Math.max(0, cfg.sigma)]));
  const baseSigmas = cols.map((c) => sigmaLookup.get(c) ?? 0);
  const appliedSigmas = baseSigmas.map((s) => s * noiseMultiplier);

  const rng = new SeededRandom(123);

  // 1. Clean-trained model
  const scalerClean = new StandardScaler();
  const xTrCleanS = scalerClean.fitTransform(xTrClean);
  const xTeCleanS = scalerClean.transform(xTeClean);

  const cleanModel = buildClassifier(modelType, classes.length, 42);
  cleanModel.fit(xTrCleanS, yTr);

  // 2. Noise-augmented model
  const augX: number[][] = [...xTrClean];
  const augY: number[] = [...yTr];
  for (let copyI = 0; copyI < augmentationCopies; copyI++) {
    const scaleFactor =
      augmentationCopies > 1 ? 0.6 + (0.45 * copyI) / (augmentationCopies - 1) : 1.0;
    const scaledSigmas = appliedSigmas.map((s) => s * scaleFactor);
    const noisyCopy = addGaussianNoise(xTrClean, scaledSigmas, rng);
    for (let i = 0; i < noisyCopy.length; i++) {
      augX.push(noisyCopy[i]);
      augY.push(yTr[i]);
    }
  }

  const scalerAug = new StandardScaler();
  const xTrAugS = scalerAug.fitTransform(augX);
  const augModel = buildClassifier(modelType, classes.length, 42);
  augModel.fit(xTrAugS, augY);

  // Evaluate at target noise multiplier
  const xTeNoisy = addGaussianNoise(xTeClean, appliedSigmas, rng);

  const cleanOnClean = evaluateBlock(yTe, cleanModel.predictBatch(xTeCleanS), classes.length, normalIdx);
  const cleanOnNoisy = evaluateBlock(
    yTe,
    cleanModel.predictBatch(scalerClean.transform(xTeNoisy)),
    classes.length,
    normalIdx
  );
  const augOnNoisy = evaluateBlock(
    yTe,
    augModel.predictBatch(scalerAug.transform(xTeNoisy)),
    classes.length,
    normalIdx
  );

  // Sweep 7 multipliers
  const maxMult = Math.max(3.0, roundTo(noiseMultiplier * 1.5, 1));
  const sweepMultipliers: number[] = Array.from({ length: 7 }, (_, i) =>
    roundTo((maxMult * i) / 6, 2)
  );
  const sweepCleanFar: number[] = [];
  const sweepCleanMdr: number[] = [];
  const sweepAugFar: number[] = [];
  const sweepAugMdr: number[] = [];

  for (const mult of sweepMultipliers) {
    const sig = baseSigmas.map((s) => s * mult);
    const xTeM = addGaussianNoise(xTeClean, sig, rng);
    const cRes = computeFarMdr(yTe, cleanModel.predictBatch(scalerClean.transform(xTeM)), normalIdx);
    const aRes = computeFarMdr(yTe, augModel.predictBatch(scalerAug.transform(xTeM)), normalIdx);
    sweepCleanFar.push(cRes.far);
    sweepCleanMdr.push(cRes.mdr);
    sweepAugFar.push(aRes.far);
    sweepAugMdr.push(aRes.mdr);
  }

  const appliedMap: Record<string, number> = {};
  for (let j = 0; j < cols.length; j++) {
    appliedMap[cols[j]] = roundTo(appliedSigmas[j], 5);
  }

  return {
    classes,
    model_type: modelType,
    noise_multiplier: noiseMultiplier,
    applied_sigmas: appliedMap,
    clean_on_clean: cleanOnClean,
    clean_on_noisy: cleanOnNoisy,
    augmented_on_noisy: augOnNoisy,
    sweep_multipliers: sweepMultipliers,
    sweep_clean_far: sweepCleanFar,
    sweep_clean_mdr: sweepCleanMdr,
    sweep_aug_far: sweepAugFar,
    sweep_aug_mdr: sweepAugMdr,
  };
}
