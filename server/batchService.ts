/**
 * Batch Multi-Way PCA (MPCA) & Golden-Batch Trajectory Corridors.
 *
 * Implements Nomikos & MacGregor (1994) batch-wise unfolding:
 *   3-way tensor (N batches x K time slices x J variables) -> 2D matrix (N x K*J)
 * with piecewise-linear progress alignment, golden-batch +/- 3-sigma corridors,
 * dual Gram-matrix PCA (fast when K*J >> N), Hotelling's T^2, SPE (Q-statistic),
 * and per-tag batch SPE contributions.
 */

import { ValidationError } from './errors.ts';
import {
  fInv,
  jacobiEigenSymmetric,
  normInv,
  roundTo,
} from './mathStats.ts';
import type { TabularDataset } from './types.ts';

function chi2Inv(p: number, df: number): number {
  const d = Math.max(1, df);
  const z = normInv(Math.max(1e-9, Math.min(1 - 1e-9, p)));
  const t = 1 - 2 / (9 * d) + z * Math.sqrt(2 / (9 * d));
  return d * Math.pow(Math.max(0.05, t), 3);
}

export interface BatchMpcaRequest {
  dataset_id: string;
  batch_id_column: string;
  feature_columns: string[];
  time_column?: string;
  n_time_slices?: number;
  n_components?: number;
  alpha?: number;
  reference_batches?: string[];
}

export interface BatchScoreRow {
  batch_id: string;
  is_reference: boolean;
  t2: number;
  spe: number;
  t2_alarm: boolean;
  spe_alarm: boolean;
  anomalous: boolean;
  scores: number[];
  top_contributing_tag: string;
  tag_spe_contributions: Record<string, number>;
}

export interface GoldenBatchCorridor {
  tag: string;
  progress_pct: number[];
  mean: number[];
  upper_3sigma: number[];
  lower_3sigma: number[];
  batch_trajectories: Record<string, number[]>;
}

export interface BatchMpcaResult {
  batch_id_column: string;
  feature_columns: string[];
  n_batches: number;
  n_reference_batches: number;
  n_time_slices: number;
  n_components: number;
  alpha: number;
  explained_variance_ratio: number[];
  t2_ucl: number;
  spe_ucl: number;
  anomalous_batches: string[];
  batches: BatchScoreRow[];
  corridors: GoldenBatchCorridor[];
  interpretation: string;
}

function toFiniteNumber(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return NaN;
}

function resampleSeries(times: number[], values: number[], kSlices: number): number[] {
  const validPairs: Array<{ t: number; v: number }> = [];
  for (let i = 0; i < values.length; i++) {
    if (Number.isFinite(times[i]) && Number.isFinite(values[i])) {
      validPairs.push({ t: times[i], v: values[i] });
    }
  }
  if (validPairs.length === 0) {
    return new Array<number>(kSlices).fill(0);
  }
  if (validPairs.length === 1) {
    return new Array<number>(kSlices).fill(validPairs[0].v);
  }
  validPairs.sort((a, b) => a.t - b.t);
  const tMin = validPairs[0].t;
  const tMax = validPairs[validPairs.length - 1].t;
  const span = tMax - tMin;

  const out = new Array<number>(kSlices);
  let cursor = 0;
  for (let s = 0; s < kSlices; s++) {
    const frac = kSlices === 1 ? 0 : s / (kSlices - 1);
    const targetT = span > 1e-12 ? tMin + frac * span : tMin;
    if (span <= 1e-12) {
      const idx = Math.min(validPairs.length - 1, Math.round(frac * (validPairs.length - 1)));
      out[s] = validPairs[idx].v;
      continue;
    }
    while (cursor < validPairs.length - 2 && validPairs[cursor + 1].t < targetT) {
      cursor++;
    }
    const p0 = validPairs[cursor];
    const p1 = validPairs[cursor + 1];
    const dt = p1.t - p0.t;
    if (dt <= 1e-12) {
      out[s] = p0.v;
    } else {
      const w = Math.max(0, Math.min(1, (targetT - p0.t) / dt));
      out[s] = p0.v * (1 - w) + p1.v * w;
    }
  }
  return out;
}

export function runBatchMpca(
  table: TabularDataset,
  req: BatchMpcaRequest
): BatchMpcaResult {
  if (!table.columns.includes(req.batch_id_column)) {
    throw new ValidationError(`Batch ID column '${req.batch_id_column}' not found in dataset.`);
  }
  const features = req.feature_columns.filter((c) => table.columns.includes(c));
  if (features.length < 1) {
    throw new ValidationError('Batch MPCA requires at least 1 valid numeric feature column.');
  }
  const timeCol = req.time_column && table.columns.includes(req.time_column) ? req.time_column : undefined;
  const kSlices = Math.max(10, Math.min(60, Math.round(req.n_time_slices ?? 25)));
  const alpha = Math.max(0.001, Math.min(0.2, req.alpha ?? 0.05));

  // Group rows by batch ID in encounter order
  const batchOrder: string[] = [];
  const batchRowsMap = new Map<string, Array<{ rowIdx: number; row: Record<string, unknown> }>>();
  for (let i = 0; i < table.rows.length; i++) {
    const row = table.rows[i];
    const rawId = row[req.batch_id_column];
    if (rawId === null || rawId === undefined || String(rawId).trim() === '') continue;
    const id = String(rawId).trim();
    if (!batchRowsMap.has(id)) {
      batchRowsMap.set(id, []);
      batchOrder.push(id);
    }
    batchRowsMap.get(id)!.push({ rowIdx: i, row });
  }

  if (batchOrder.length < 4) {
    throw new ValidationError(
      `Batch MPCA requires at least 4 distinct batches in '${req.batch_id_column}' (found ${batchOrder.length}).`
    );
  }

  const nBatches = batchOrder.length;
  const nVars = features.length;
  const unfoldedCols = kSlices * nVars;

  // Resample every batch onto uniform progress grid: tensor[batch][var][slice]
  const tensor: number[][][] = new Array(nBatches);
  for (let b = 0; b < nBatches; b++) {
    const entries = batchRowsMap.get(batchOrder[b])!;
    const times = entries.map((e, localIdx) => {
      if (timeCol) {
        const tv = toFiniteNumber(e.row[timeCol]);
        return Number.isFinite(tv) ? tv : localIdx;
      }
      return localIdx;
    });
    const varSeries: number[][] = new Array(nVars);
    for (let j = 0; j < nVars; j++) {
      const vals = entries.map((e) => toFiniteNumber(e.row[features[j]]));
      varSeries[j] = resampleSeries(times, vals, kSlices);
    }
    tensor[b] = varSeries;
  }

  // Reference (golden) batch indices
  const refSet =
    req.reference_batches && req.reference_batches.length > 0
      ? new Set(req.reference_batches.map((s) => s.trim()))
      : null;
  const refIndices: number[] = [];
  for (let b = 0; b < nBatches; b++) {
    if (!refSet || refSet.has(batchOrder[b])) {
      refIndices.push(b);
    }
  }
  if (refIndices.length < 3) {
    throw new ValidationError(
      `At least 3 reference batches are required to fit MPCA (found ${refIndices.length}).`
    );
  }

  const nRef = refIndices.length;

  // Unfold into N x (K*J) where column index = j * kSlices + k
  const rawUnfolded: number[][] = Array.from({ length: nBatches }, (_, b) => {
    const row = new Array<number>(unfoldedCols);
    for (let j = 0; j < nVars; j++) {
      for (let k = 0; k < kSlices; k++) {
        row[j * kSlices + k] = tensor[b][j][k];
      }
    }
    return row;
  });

  // Compute reference mean & SD per unfolded column
  const colMean = new Array<number>(unfoldedCols).fill(0);
  const colStd = new Array<number>(unfoldedCols).fill(1);
  for (let c = 0; c < unfoldedCols; c++) {
    let sum = 0;
    for (const bi of refIndices) sum += rawUnfolded[bi][c];
    const mean = sum / nRef;
    colMean[c] = mean;
    let ss = 0;
    for (const bi of refIndices) {
      const d = rawUnfolded[bi][c] - mean;
      ss += d * d;
    }
    const sd = Math.sqrt(ss / Math.max(1, nRef - 1));
    colStd[c] = sd > 1e-9 ? sd : 1;
  }

  // Standardized matrix Z (N x M)
  const Z: number[][] = Array.from({ length: nBatches }, (_, b) =>
    Array.from({ length: unfoldedCols }, (__, c) => (rawUnfolded[b][c] - colMean[c]) / colStd[c])
  );
  const Zref: number[][] = refIndices.map((bi) => Z[bi]);

  // Fit PCA via dual Gram matrix when M > nRef, else direct covariance
  const maxRank = Math.min(5, nRef - 1, unfoldedCols);
  const nComp = Math.max(1, Math.min(maxRank, Math.round(req.n_components ?? Math.min(2, maxRank))));

  let eigenvalues: number[] = [];
  let loadings: number[][] = []; // unfoldedCols x nComp
  let totalVar = 0;

  if (unfoldedCols > nRef) {
    // Dual Gram matrix G = (1/(nRef-1)) * Zref * Zref^T (nRef x nRef)
    const G: number[][] = Array.from({ length: nRef }, () => new Array<number>(nRef).fill(0));
    const denom = Math.max(1, nRef - 1);
    for (let i = 0; i < nRef; i++) {
      for (let j = i; j < nRef; j++) {
        let dot = 0;
        const zi = Zref[i];
        const zj = Zref[j];
        for (let c = 0; c < unfoldedCols; c++) dot += zi[c] * zj[c];
        const val = dot / denom;
        G[i][j] = val;
        G[j][i] = val;
      }
    }
    const eig = jacobiEigenSymmetric(G);
    const posEigs = eig.eigenvalues.map((v) => Math.max(0, v));
    totalVar = posEigs.reduce((a, b) => a + b, 0);
    eigenvalues = posEigs.slice(0, nComp);
    loadings = Array.from({ length: unfoldedCols }, () => new Array<number>(nComp).fill(0));

    for (let a = 0; a < nComp; a++) {
      const lam = eigenvalues[a];
      if (lam <= 1e-12) continue;
      const scale = 1 / Math.sqrt(denom * lam);
      for (let c = 0; c < unfoldedCols; c++) {
        let acc = 0;
        for (let i = 0; i < nRef; i++) {
          acc += Zref[i][c] * eig.eigenvectors[i][a];
        }
        loadings[c][a] = acc * scale;
      }
      // Normalize loading vector to unit length for numerical precision
      let norm = 0;
      for (let c = 0; c < unfoldedCols; c++) norm += loadings[c][a] * loadings[c][a];
      norm = Math.sqrt(norm);
      if (norm > 1e-12) {
        for (let c = 0; c < unfoldedCols; c++) loadings[c][a] /= norm;
      }
    }
  } else {
    // Direct covariance matrix (unfoldedCols x unfoldedCols)
    const cov: number[][] = Array.from({ length: unfoldedCols }, () =>
      new Array<number>(unfoldedCols).fill(0)
    );
    const denom = Math.max(1, nRef - 1);
    for (let c1 = 0; c1 < unfoldedCols; c1++) {
      for (let c2 = c1; c2 < unfoldedCols; c2++) {
        let dot = 0;
        for (let i = 0; i < nRef; i++) dot += Zref[i][c1] * Zref[i][c2];
        const val = dot / denom;
        cov[c1][c2] = val;
        cov[c2][c1] = val;
      }
    }
    const eig = jacobiEigenSymmetric(cov);
    const posEigs = eig.eigenvalues.map((v) => Math.max(0, v));
    totalVar = posEigs.reduce((a, b) => a + b, 0);
    eigenvalues = posEigs.slice(0, nComp);
    loadings = Array.from({ length: unfoldedCols }, (_, c) =>
      Array.from({ length: nComp }, (__, a) => eig.eigenvectors[c][a])
    );
  }

  const explainedVarianceRatio = eigenvalues.map((lam) =>
    totalVar > 1e-12 ? roundTo(lam / totalVar, 4) : 0
  );

  // Project all batches -> T^2, SPE, and per-tag SPE contributions
  const batchScoresList: number[][] = [];
  const batchT2: number[] = [];
  const batchSpe: number[] = [];
  const batchTagSpe: Array<Record<string, number>> = [];

  for (let b = 0; b < nBatches; b++) {
    const zb = Z[b];
    const scores = new Array<number>(nComp).fill(0);
    for (let a = 0; a < nComp; a++) {
      let s = 0;
      for (let c = 0; c < unfoldedCols; c++) s += zb[c] * loadings[c][a];
      scores[a] = s;
    }
    let t2 = 0;
    for (let a = 0; a < nComp; a++) {
      const lam = eigenvalues[a];
      if (lam > 1e-12) t2 += (scores[a] * scores[a]) / lam;
    }
    let spe = 0;
    const tagContrib: Record<string, number> = {};
    for (let j = 0; j < nVars; j++) {
      let tagSum = 0;
      for (let k = 0; k < kSlices; k++) {
        const c = j * kSlices + k;
        let recon = 0;
        for (let a = 0; a < nComp; a++) recon += scores[a] * loadings[c][a];
        const err = zb[c] - recon;
        tagSum += err * err;
      }
      tagContrib[features[j]] = roundTo(tagSum, 4);
      spe += tagSum;
    }

    batchScoresList.push(scores.map((s) => roundTo(s, 4)));
    batchT2.push(t2);
    batchSpe.push(spe);
    batchTagSpe.push(tagContrib);
  }

  // Control limits from reference batches
  const t2Ucl =
    nRef > nComp
      ? ((nComp * (nRef * nRef - 1)) / (nRef * (nRef - nComp))) *
        fInv(1 - alpha, nComp, nRef - nComp)
      : chi2Inv(1 - alpha, nComp);

  // Box's chi-squared approximation for SPE UCL: g * chi2_{1-alpha}(h)
  const refSpes = refIndices.map((bi) => batchSpe[bi]);
  const speMean = refSpes.reduce((a, b) => a + b, 0) / refSpes.length;
  const speVar =
    refSpes.reduce((acc, v) => acc + (v - speMean) ** 2, 0) / Math.max(1, refSpes.length - 1);
  let speUcl: number;
  if (speMean > 1e-9 && speVar > 1e-9) {
    const g = speVar / (2 * speMean);
    const h = Math.max(1, (2 * speMean * speMean) / speVar);
    speUcl = g * chi2Inv(1 - alpha, h);
  } else {
    speUcl = Math.max(1e-3, speMean * 3);
  }

  const refIdxSet = new Set(refIndices);
  const batches: BatchScoreRow[] = [];
  const anomalousBatches: string[] = [];

  for (let b = 0; b < nBatches; b++) {
    const id = batchOrder[b];
    const t2Alarm = batchT2[b] > t2Ucl;
    const speAlarm = batchSpe[b] > speUcl;
    const anomalous = t2Alarm || speAlarm;
    if (anomalous) anomalousBatches.push(id);

    let topTag = features[0];
    let maxContrib = -1;
    for (const tag of features) {
      const val = batchTagSpe[b][tag] ?? 0;
      if (val > maxContrib) {
        maxContrib = val;
        topTag = tag;
      }
    }

    batches.push({
      batch_id: id,
      is_reference: refIdxSet.has(b),
      t2: roundTo(batchT2[b], 4),
      spe: roundTo(batchSpe[b], 4),
      t2_alarm: t2Alarm,
      spe_alarm: speAlarm,
      anomalous,
      scores: batchScoresList[b],
      top_contributing_tag: topTag,
      tag_spe_contributions: batchTagSpe[b],
    });
  }

  // Golden-batch +/- 3-sigma corridors
  const progressPct = Array.from({ length: kSlices }, (_, k) =>
    roundTo(kSlices === 1 ? 0 : (k / (kSlices - 1)) * 100, 2)
  );
  const corridors: GoldenBatchCorridor[] = features.map((tag, j) => {
    const meanArr = new Array<number>(kSlices);
    const upperArr = new Array<number>(kSlices);
    const lowerArr = new Array<number>(kSlices);
    for (let k = 0; k < kSlices; k++) {
      const c = j * kSlices + k;
      const m = colMean[c];
      // Recompute true SD (without the 1.0 floor used for standardization)
      let ss = 0;
      for (const bi of refIndices) {
        const d = rawUnfolded[bi][c] - m;
        ss += d * d;
      }
      const sd = Math.sqrt(ss / Math.max(1, nRef - 1));
      meanArr[k] = roundTo(m, 4);
      upperArr[k] = roundTo(m + 3 * sd, 4);
      lowerArr[k] = roundTo(m - 3 * sd, 4);
    }

    // Cap stored trajectories to at most 24 batches to keep payload lean
    const batchTrajectories: Record<string, number[]> = {};
    const selectedBatchIndices = new Set<number>();
    // Always include anomalous batches first, then fill with reference batches
    for (let b = 0; b < nBatches && selectedBatchIndices.size < 24; b++) {
      if (batches[b].anomalous) selectedBatchIndices.add(b);
    }
    for (let b = 0; b < nBatches && selectedBatchIndices.size < 24; b++) {
      selectedBatchIndices.add(b);
    }
    for (const b of selectedBatchIndices) {
      batchTrajectories[batchOrder[b]] = tensor[b][j].map((v) => roundTo(v, 4));
    }

    return {
      tag,
      progress_pct: progressPct,
      mean: meanArr,
      upper_3sigma: upperArr,
      lower_3sigma: lowerArr,
      batch_trajectories: batchTrajectories,
    };
  });

  const cumVar = roundTo(explainedVarianceRatio.reduce((a, b) => a + b, 0) * 100, 1);
  const interpretation =
    anomalousBatches.length === 0
      ? `All ${nBatches} batches lie within the ${Math.round((1 - alpha) * 100)}% MPCA control limits (T² UCL = ${roundTo(t2Ucl, 2)}, SPE UCL = ${roundTo(speUcl, 2)}; ${nComp} PCs explain ${cumVar}% of unfolded trajectory variance).`
      : `${anomalousBatches.length} of ${nBatches} batches exceeded MPCA control limits (${anomalousBatches.slice(0, 5).join(', ')}${anomalousBatches.length > 5 ? ', …' : ''}). Review per-tag SPE contributions and Golden-Batch ±3σ corridors to isolate the deviating phase.`;

  return {
    batch_id_column: req.batch_id_column,
    feature_columns: features,
    n_batches: nBatches,
    n_reference_batches: nRef,
    n_time_slices: kSlices,
    n_components: nComp,
    alpha,
    explained_variance_ratio: explainedVarianceRatio,
    t2_ucl: roundTo(t2Ucl, 4),
    spe_ucl: roundTo(speUcl, 4),
    anomalous_batches: anomalousBatches,
    batches,
    corridors,
    interpretation,
  };
}
