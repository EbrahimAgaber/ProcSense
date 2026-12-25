/**
 * Pure TypeScript supervised classifiers for industrial Fault Detection & Diagnosis:
 * - StandardScaler
 * - RandomForestClassifier (bootstrap CART Gini trees with midpoint splits & balanced class weights)
 * - GradientBoostedClassifier (XGBoost-style multi-class softmax trees with 2*p*(1-p) Hessian & normalized L2 reg)
 * - RbfKernelSvmClassifier (True One-vs-Rest Maximum-Margin RBF Kernel SVM via Dual L2-Hinge Coordinate Descent)
 */

import { SeededRandom } from './mathStats.ts';
import type { SupervisedModelType } from './types.ts';

export interface ClassifierModel {
  fit(X: number[][], y: number[], sampleWeightScale?: number): void;
  predictProba(X: number[][]): number[][];
  predict(X: number[]): number;
  predictBatch(X: number[][]): number[];
  featureImportances?: number[];
  readonly description: string;
  supportVectorCount?: number;
}

export class StandardScaler {
  mean: number[] = [];
  std: number[] = [];

  fit(X: number[][]): void {
    const n = X.length;
    const p = X[0]?.length ?? 0;
    this.mean = new Array(p).fill(0);
    this.std = new Array(p).fill(1);
    if (n === 0 || p === 0) return;

    for (let i = 0; i < n; i++) {
      const row = X[i];
      for (let j = 0; j < p; j++) {
        this.mean[j] += row[j];
      }
    }
    for (let j = 0; j < p; j++) {
      this.mean[j] /= n;
    }

    const varSum = new Array(p).fill(0);
    for (let i = 0; i < n; i++) {
      const row = X[i];
      for (let j = 0; j < p; j++) {
        const d = row[j] - this.mean[j];
        varSum[j] += d * d;
      }
    }
    for (let j = 0; j < p; j++) {
      const s = Math.sqrt(varSum[j] / n);
      this.std[j] = s < 1e-9 ? 1.0 : s;
    }
  }

  transform(X: number[][]): number[][] {
    const p = this.mean.length;
    return X.map((row) => {
      const out = new Array<number>(p);
      for (let j = 0; j < p; j++) {
        out[j] = (row[j] - this.mean[j]) / this.std[j];
      }
      return out;
    });
  }

  fitTransform(X: number[][]): number[][] {
    this.fit(X);
    return this.transform(X);
  }
}

interface CartNode {
  isLeaf: boolean;
  probs?: number[];
  feature?: number;
  threshold?: number;
  left?: CartNode;
  right?: CartNode;
}

/**
 * Compute midpoint candidate thresholds between consecutive quantile values
 * rather than raw data values for unbiased CART split placement.
 */
function computeCandidateThresholds(
  X: number[][],
  indices: number[],
  feature: number,
  maxBins = 20
): number[] {
  let minVal = Infinity;
  let maxVal = -Infinity;
  for (let i = 0; i < indices.length; i++) {
    const v = X[indices[i]][feature];
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
  }
  if (!(maxVal > minVal + 1e-12)) return [];

  const sampleSize = Math.min(indices.length, 64);
  const step = Math.max(1, Math.floor(indices.length / sampleSize));
  const vals: number[] = [];
  for (let i = 0; i < indices.length; i += step) {
    vals.push(X[indices[i]][feature]);
  }
  vals.sort((a, b) => a - b);

  // Deduplicate sorted sample values to form clean midpoints
  const uniq: number[] = [vals[0]];
  for (let i = 1; i < vals.length; i++) {
    if (vals[i] > uniq[uniq.length - 1] + 1e-12) {
      uniq.push(vals[i]);
    }
  }
  if (uniq.length < 2) return [];

  const thresholds: number[] = [];
  const nBins = Math.min(maxBins, uniq.length - 1);
  let prev = -Infinity;
  for (let b = 0; b < nBins; b++) {
    const idx = Math.floor(((b + 0.5) * (uniq.length - 1)) / nBins);
    const mid = 0.5 * (uniq[idx] + uniq[idx + 1]);
    if (mid > prev + 1e-12 && mid < maxVal) {
      thresholds.push(mid);
      prev = mid;
    }
  }
  return thresholds;
}

export class RandomForestClassifier implements ClassifierModel {
  readonly description = 'Random Forest (Balanced CART Gini Ensemble)';
  private nClasses: number;
  private nEstimators: number;
  private maxDepth: number;
  private minSamplesLeaf: number;
  private seed: number;
  private trees: CartNode[] = [];
  featureImportances: number[] = [];

  constructor(
    nClasses: number,
    options?: {
      nEstimators?: number;
      maxDepth?: number;
      minSamplesLeaf?: number;
      seed?: number;
    }
  ) {
    this.nClasses = nClasses;
    this.nEstimators = options?.nEstimators ?? 45;
    this.maxDepth = options?.maxDepth ?? 11;
    this.minSamplesLeaf = options?.minSamplesLeaf ?? 2;
    this.seed = options?.seed ?? 42;
  }

  fit(X: number[][], y: number[], sampleWeightScale = 1.0): void {
    const n = X.length;
    const p = X[0]?.length ?? 0;
    const rng = new SeededRandom(this.seed);
    this.trees = [];
    const importances = new Array<number>(p).fill(0);

    // Balanced class weights scaled by effective sample factor
    const classCounts = new Array<number>(this.nClasses).fill(0);
    for (let i = 0; i < n; i++) classCounts[y[i]]++;
    const classWeights = classCounts.map((c) =>
      c > 0 ? (n / (this.nClasses * c)) * sampleWeightScale : 0
    );

    const effectiveMinLeaf = Math.max(
      this.minSamplesLeaf,
      Math.round(this.minSamplesLeaf / Math.max(0.1, sampleWeightScale))
    );
    const maxFeatures = Math.max(1, Math.min(p, Math.round(Math.sqrt(p)) + (p <= 4 ? 1 : 0)));
    const allFeatures = Array.from({ length: p }, (_, j) => j);

    for (let t = 0; t < this.nEstimators; t++) {
      const bootIdx = new Array<number>(n);
      for (let i = 0; i < n; i++) {
        bootIdx[i] = rng.nextInt(n);
      }
      const tree = this.buildTree(
        X,
        y,
        bootIdx,
        classWeights,
        allFeatures,
        maxFeatures,
        effectiveMinLeaf,
        0,
        rng,
        importances
      );
      this.trees.push(tree);
    }

    const totalImp = importances.reduce((a, b) => a + b, 0);
    this.featureImportances =
      totalImp > 1e-12 ? importances.map((v) => v / totalImp) : new Array(p).fill(1 / Math.max(1, p));
  }

  private buildTree(
    X: number[][],
    y: number[],
    indices: number[],
    classWeights: number[],
    allFeatures: number[],
    maxFeatures: number,
    minSamplesLeaf: number,
    depth: number,
    rng: SeededRandom,
    importances: number[]
  ): CartNode {
    const counts = new Array<number>(this.nClasses).fill(0);
    let totalW = 0;
    for (let i = 0; i < indices.length; i++) {
      const cls = y[indices[i]];
      const w = classWeights[cls];
      counts[cls] += w;
      totalW += w;
    }
    const probs = counts.map((c) => (totalW > 0 ? c / totalW : 1 / this.nClasses));

    let parentGini = 1.0;
    for (let c = 0; c < this.nClasses; c++) {
      parentGini -= probs[c] * probs[c];
    }

    if (depth >= this.maxDepth || indices.length < minSamplesLeaf * 2 || parentGini < 1e-7) {
      return { isLeaf: true, probs };
    }

    const featPool = allFeatures.slice();
    for (let i = 0; i < maxFeatures; i++) {
      const j = i + rng.nextInt(featPool.length - i);
      const tmp = featPool[i];
      featPool[i] = featPool[j];
      featPool[j] = tmp;
    }

    let bestGain = 0;
    let bestFeature = -1;
    let bestThreshold = 0;

    for (let fIdx = 0; fIdx < maxFeatures; fIdx++) {
      const f = featPool[fIdx];
      const thresholds = computeCandidateThresholds(X, indices, f, 18);
      for (let tIdx = 0; tIdx < thresholds.length; tIdx++) {
        const thr = thresholds[tIdx];
        const leftCounts = new Array<number>(this.nClasses).fill(0);
        let leftW = 0;
        let leftN = 0;

        for (let i = 0; i < indices.length; i++) {
          const rowIdx = indices[i];
          if (X[rowIdx][f] <= thr) {
            const cls = y[rowIdx];
            const w = classWeights[cls];
            leftCounts[cls] += w;
            leftW += w;
            leftN++;
          }
        }
        const rightN = indices.length - leftN;
        if (leftN < minSamplesLeaf || rightN < minSamplesLeaf) continue;

        const rightW = totalW - leftW;
        if (leftW <= 1e-12 || rightW <= 1e-12) continue;

        let leftGini = 1.0;
        let rightGini = 1.0;
        for (let c = 0; c < this.nClasses; c++) {
          const lp = leftCounts[c] / leftW;
          const rp = (counts[c] - leftCounts[c]) / rightW;
          leftGini -= lp * lp;
          rightGini -= rp * rp;
        }

        const weightedGini = (leftW * leftGini + rightW * rightGini) / totalW;
        const gain = parentGini - weightedGini;
        if (gain > bestGain) {
          bestGain = gain;
          bestFeature = f;
          bestThreshold = thr;
        }
      }
    }

    if (bestFeature === -1 || bestGain <= 1e-9) {
      return { isLeaf: true, probs };
    }

    importances[bestFeature] += totalW * bestGain;

    const leftIdx: number[] = [];
    const rightIdx: number[] = [];
    for (let i = 0; i < indices.length; i++) {
      const rowIdx = indices[i];
      if (X[rowIdx][bestFeature] <= bestThreshold) {
        leftIdx.push(rowIdx);
      } else {
        rightIdx.push(rowIdx);
      }
    }

    return {
      isLeaf: false,
      feature: bestFeature,
      threshold: bestThreshold,
      left: this.buildTree(
        X,
        y,
        leftIdx,
        classWeights,
        allFeatures,
        maxFeatures,
        minSamplesLeaf,
        depth + 1,
        rng,
        importances
      ),
      right: this.buildTree(
        X,
        y,
        rightIdx,
        classWeights,
        allFeatures,
        maxFeatures,
        minSamplesLeaf,
        depth + 1,
        rng,
        importances
      ),
    };
  }

  private evalTree(node: CartNode, x: number[]): number[] {
    let cur = node;
    while (!cur.isLeaf) {
      cur = x[cur.feature!] <= cur.threshold! ? cur.left! : cur.right!;
    }
    return cur.probs!;
  }

  predictProba(X: number[][]): number[][] {
    const nTrees = Math.max(1, this.trees.length);
    return X.map((x) => {
      const avg = new Array<number>(this.nClasses).fill(0);
      for (let t = 0; t < this.trees.length; t++) {
        const p = this.evalTree(this.trees[t], x);
        for (let c = 0; c < this.nClasses; c++) {
          avg[c] += p[c];
        }
      }
      for (let c = 0; c < this.nClasses; c++) {
        avg[c] /= nTrees;
      }
      return avg;
    });
  }

  predict(x: number[]): number {
    const probs = this.predictProba([x])[0];
    let best = 0;
    for (let c = 1; c < probs.length; c++) {
      if (probs[c] > probs[best]) best = c;
    }
    return best;
  }

  predictBatch(X: number[][]): number[] {
    return this.predictProba(X).map((probs) => {
      let best = 0;
      for (let c = 1; c < probs.length; c++) {
        if (probs[c] > probs[best]) best = c;
      }
      return best;
    });
  }
}

interface RegTreeNode {
  isLeaf: boolean;
  value?: number;
  feature?: number;
  threshold?: number;
  left?: RegTreeNode;
  right?: RegTreeNode;
}

function softmax(logits: number[]): number[] {
  let maxLogit = -Infinity;
  for (let i = 0; i < logits.length; i++) {
    if (logits[i] > maxLogit) maxLogit = logits[i];
  }
  const exps = new Array<number>(logits.length);
  let sum = 0;
  for (let i = 0; i < logits.length; i++) {
    const e = Math.exp(Math.max(-40, Math.min(40, logits[i] - maxLogit)));
    exps[i] = e;
    sum += e;
  }
  for (let i = 0; i < logits.length; i++) {
    exps[i] /= sum;
  }
  return exps;
}

export class GradientBoostedClassifier implements ClassifierModel {
  readonly description = 'Gradient Boosted Trees (Multi-Class Softmax GBDT)';
  private nClasses: number;
  private nRounds: number;
  private maxDepth: number;
  private learningRate: number;
  private regLambda: number;
  private seed: number;
  private baseScores: number[] = [];
  private rounds: RegTreeNode[][] = [];
  featureImportances: number[] = [];

  constructor(
    nClasses: number,
    options?: {
      nRounds?: number;
      maxDepth?: number;
      learningRate?: number;
      regLambda?: number;
      seed?: number;
    }
  ) {
    this.nClasses = nClasses;
    this.nRounds = options?.nRounds ?? 45;
    this.maxDepth = options?.maxDepth ?? 5;
    this.learningRate = options?.learningRate ?? 0.2;
    this.regLambda = options?.regLambda ?? 0.5;
    this.seed = options?.seed ?? 42;
  }

  fit(X: number[][], y: number[], sampleWeightScale = 1.0): void {
    const n = X.length;
    const p = X[0]?.length ?? 0;
    const rng = new SeededRandom(this.seed);
    const importances = new Array<number>(p).fill(0);

    const counts = new Array<number>(this.nClasses).fill(0);
    for (let i = 0; i < n; i++) counts[y[i]]++;
    // Normalize weights by sampleWeightScale so row duplication in augmentation
    // does not weaken L2 leaf regularization
    const classWeights = counts.map((c) =>
      c > 0 ? (n / (this.nClasses * c)) * sampleWeightScale : 0
    );
    // Initialize baseScores from centered empirical class log-priors instead of 0
    const rawLogPriors = counts.map((c) => Math.log(Math.max(c / Math.max(1, n), 1e-6)));
    const meanLogPrior = rawLogPriors.reduce((a, b) => a + b, 0) / Math.max(1, this.nClasses);
    this.baseScores = rawLogPriors.map((lp) => lp - meanLogPrior);

    const logits: number[][] = Array.from({ length: n }, () => this.baseScores.slice());
    this.rounds = [];

    const allFeatures = Array.from({ length: p }, (_, j) => j);
    const colSampleCount = Math.max(1, Math.ceil(p * 0.85));

    for (let r = 0; r < this.nRounds; r++) {
      const subIdx: number[] = [];
      for (let i = 0; i < n; i++) {
        if (rng.next() < 0.85) subIdx.push(i);
      }
      if (subIdx.length < 4) {
        for (let i = 0; i < n; i++) subIdx.push(i);
      }

      const probs = logits.map((row) => softmax(row));
      const roundTrees: RegTreeNode[] = [];

      for (let c = 0; c < this.nClasses; c++) {
        const grad = new Array<number>(n);
        const hess = new Array<number>(n);
        for (let i = 0; i < n; i++) {
          const p_ic = probs[i][c];
          const w = classWeights[y[i]];
          grad[i] = (p_ic - (y[i] === c ? 1.0 : 0.0)) * w;
          // Standard XGBoost multi-class softmax diagonal Hessian upper bound: 2 * p * (1 - p)
          hess[i] = Math.max(2.0 * p_ic * (1.0 - p_ic), 1e-4) * w;
        }

        const featPool = allFeatures.slice();
        for (let i = 0; i < colSampleCount; i++) {
          const j = i + rng.nextInt(featPool.length - i);
          const tmp = featPool[i];
          featPool[i] = featPool[j];
          featPool[j] = tmp;
        }
        const activeFeatures = featPool.slice(0, colSampleCount);

        const tree = this.buildRegTree(X, grad, hess, subIdx, activeFeatures, 0, importances);
        roundTrees.push(tree);

        for (let i = 0; i < n; i++) {
          logits[i][c] += this.learningRate * this.evalRegTree(tree, X[i]);
        }
      }

      this.rounds.push(roundTrees);
    }

    const totalImp = importances.reduce((a, b) => a + b, 0);
    this.featureImportances =
      totalImp > 1e-12 ? importances.map((v) => v / totalImp) : new Array(p).fill(1 / Math.max(1, p));
  }

  private buildRegTree(
    X: number[][],
    grad: number[],
    hess: number[],
    indices: number[],
    activeFeatures: number[],
    depth: number,
    importances: number[]
  ): RegTreeNode {
    let G = 0;
    let H = 0;
    for (let i = 0; i < indices.length; i++) {
      const idx = indices[i];
      G += grad[idx];
      H += hess[idx];
    }
    const leafValue = -G / (H + this.regLambda);
    if (depth >= this.maxDepth || indices.length < 6) {
      return { isLeaf: true, value: leafValue };
    }

    const parentScore = (G * G) / (H + this.regLambda);
    let bestGain = 0;
    let bestFeature = -1;
    let bestThreshold = 0;

    for (let fIdx = 0; fIdx < activeFeatures.length; fIdx++) {
      const f = activeFeatures[fIdx];
      const thresholds = computeCandidateThresholds(X, indices, f, 16);
      for (let tIdx = 0; tIdx < thresholds.length; tIdx++) {
        const thr = thresholds[tIdx];
        let GL = 0;
        let HL = 0;
        let leftN = 0;
        for (let i = 0; i < indices.length; i++) {
          const idx = indices[i];
          if (X[idx][f] <= thr) {
            GL += grad[idx];
            HL += hess[idx];
            leftN++;
          }
        }
        const rightN = indices.length - leftN;
        if (leftN < 2 || rightN < 2) continue;

        const GR = G - GL;
        const HR = H - HL;
        const gain =
          0.5 *
          ((GL * GL) / (HL + this.regLambda) +
            (GR * GR) / (HR + this.regLambda) -
            parentScore);
        if (gain > bestGain) {
          bestGain = gain;
          bestFeature = f;
          bestThreshold = thr;
        }
      }
    }

    if (bestFeature === -1 || bestGain <= 1e-6) {
      return { isLeaf: true, value: leafValue };
    }

    importances[bestFeature] += bestGain;

    const leftIdx: number[] = [];
    const rightIdx: number[] = [];
    for (let i = 0; i < indices.length; i++) {
      const idx = indices[i];
      if (X[idx][bestFeature] <= bestThreshold) leftIdx.push(idx);
      else rightIdx.push(idx);
    }

    return {
      isLeaf: false,
      feature: bestFeature,
      threshold: bestThreshold,
      left: this.buildRegTree(X, grad, hess, leftIdx, activeFeatures, depth + 1, importances),
      right: this.buildRegTree(X, grad, hess, rightIdx, activeFeatures, depth + 1, importances),
    };
  }

  private evalRegTree(node: RegTreeNode, x: number[]): number {
    let cur = node;
    while (!cur.isLeaf) {
      cur = x[cur.feature!] <= cur.threshold! ? cur.left! : cur.right!;
    }
    return cur.value!;
  }

  predictProba(X: number[][]): number[][] {
    return X.map((x) => {
      const logits = this.baseScores.slice();
      for (let r = 0; r < this.rounds.length; r++) {
        const trees = this.rounds[r];
        for (let c = 0; c < this.nClasses; c++) {
          logits[c] += this.learningRate * this.evalRegTree(trees[c], x);
        }
      }
      return softmax(logits);
    });
  }

  predict(x: number[]): number {
    const probs = this.predictProba([x])[0];
    let best = 0;
    for (let c = 1; c < probs.length; c++) {
      if (probs[c] > probs[best]) best = c;
    }
    return best;
  }

  predictBatch(X: number[][]): number[] {
    return this.predictProba(X).map((probs) => {
      let best = 0;
      for (let c = 1; c < probs.length; c++) {
        if (probs[c] > probs[best]) best = c;
      }
      return best;
    });
  }
}

interface BinarySvmModel {
  supportVectors: number[][];
  dualCoefs: number[]; // y_i * alpha_i for alpha_i > 0
  bias: number;
}

/**
 * True Maximum-Margin One-vs-Rest RBF Kernel SVM trained via Dual Coordinate Descent
 * on the L2-loss Support Vector objective:
 *   min_{alpha >= 0}  1/2 * alpha^T (Q + D) alpha - e^T alpha
 * where Q_ij = y_i y_j (K(x_i, x_j) + 1) with exact RBF kernel K(x_i, x_j) = exp(-gamma ||x_i - x_j||^2),
 * and D_ii = 1 / (2 * C_i) for balanced class-weighted margin penalty C_i.
 *
 * Stores genuine support vectors (alpha_i > 0) and exact RBF kernel decision functions.
 * For very large training sets (n > 1200), uses stratified landmark subsampling for the
 * kernel basis to remain bounded in memory and fast on the CPU.
 */
export class RbfKernelSvmClassifier implements ClassifierModel {
  readonly description = 'SVM (RBF Kernel — One-vs-Rest L2-Hinge Dual)';
  private nClasses: number;
  private regC: number;
  private seed: number;
  private gamma = 0.1;
  private binaryModels: BinarySvmModel[] = [];
  supportVectorCount = 0;

  constructor(
    nClasses: number,
    options?: {
      regC?: number;
      seed?: number;
    }
  ) {
    this.nClasses = nClasses;
    this.regC = options?.regC ?? 2.5;
    this.seed = options?.seed ?? 42;
  }

  private sqDist(a: number[], b: number[]): number {
    let s = 0;
    for (let j = 0; j < a.length; j++) {
      const d = a[j] - b[j];
      s += d * d;
    }
    return s;
  }

  fit(X: number[][], y: number[], sampleWeightScale = 1.0): void {
    const nAll = X.length;
    const p = X[0]?.length ?? 1;
    const rng = new SeededRandom(this.seed);

    // Subsample evenly across classes only if n > 1200 so Gram matrix stays <= 11 MB
    let activeIndices: number[];
    const maxExactN = 1200;
    if (nAll <= maxExactN) {
      activeIndices = Array.from({ length: nAll }, (_, i) => i);
    } else {
      const perClass: number[][] = Array.from({ length: this.nClasses }, () => []);
      for (let i = 0; i < nAll; i++) perClass[y[i]].push(i);
      activeIndices = [];
      for (let c = 0; c < this.nClasses; c++) {
        const list = perClass[c];
        const quota = Math.max(1, Math.round((list.length / nAll) * maxExactN));
        rng.shuffle(list);
        for (let i = 0; i < Math.min(quota, list.length); i++) activeIndices.push(list[i]);
      }
    }

    const n = activeIndices.length;
    const Xsub = activeIndices.map((i) => X[i]);
    const ySub = activeIndices.map((i) => y[i]);
    const effectiveScale = sampleWeightScale * (nAll / Math.max(1, n));

    // RBF bandwidth gamma = 1 / p (sklearn SVC gamma='scale' on standardized features)
    this.gamma = 1.0 / Math.max(1, p);

    // Precompute symmetric RBF Gram matrix K_ij = exp(-gamma ||x_i - x_j||^2) + 1 (augmented bias term)
    const K: Float64Array[] = Array.from({ length: n }, () => new Float64Array(n));
    for (let i = 0; i < n; i++) {
      K[i][i] = 2.0; // exp(0) + 1
      const xi = Xsub[i];
      for (let j = i + 1; j < n; j++) {
        const kij = Math.exp(-this.gamma * this.sqDist(xi, Xsub[j])) + 1.0;
        K[i][j] = kij;
        K[j][i] = kij;
      }
    }

    this.binaryModels = [];
    const svIndexSet = new Set<number>();
    const order = Array.from({ length: n }, (_, i) => i);

    for (let c = 0; c < this.nClasses; c++) {
      let posCount = 0;
      for (let i = 0; i < n; i++) if (ySub[i] === c) posCount++;
      const negCount = Math.max(1, n - posCount);
      const posWeight = posCount > 0 ? n / (2 * posCount) : 1;
      const negWeight = n / (2 * negCount);

      const yBin = new Int8Array(n);
      const diagPenalty = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const isPos = ySub[i] === c;
        yBin[i] = isPos ? 1 : -1;
        const ci = Math.max(1e-4, this.regC * (isPos ? posWeight : negWeight) * effectiveScale);
        diagPenalty[i] = 1.0 / (2.0 * ci);
      }

      // Dual Coordinate Descent for L2-Hinge Kernel SVM (Hsieh et al. 2008)
      const alpha = new Float64Array(n);
      const fVal = new Float64Array(n); // cached decision values f(x_i) = sum_j y_j alpha_j K(x_i, x_j)
      const maxEpochs = 40;

      for (let epoch = 0; epoch < maxEpochs; epoch++) {
        rng.shuffle(order);
        let maxDelta = 0;

        for (let idxPos = 0; idxPos < n; idxPos++) {
          const i = order[idxPos];
          const yi = yBin[i];
          const grad = yi * fVal[i] - 1.0 + diagPenalty[i] * alpha[i];
          const qii = K[i][i] + diagPenalty[i];
          const alphaOld = alpha[i];
          const alphaNew = Math.max(0.0, alphaOld - grad / qii);
          const delta = alphaNew - alphaOld;

          if (Math.abs(delta) > 1e-7) {
            alpha[i] = alphaNew;
            const step = delta * yi;
            const Ki = K[i];
            for (let j = 0; j < n; j++) {
              fVal[j] += step * Ki[j];
            }
            if (Math.abs(delta) > maxDelta) maxDelta = Math.abs(delta);
          }
        }

        if (maxDelta < 1e-4) break;
      }

      const supportVectors: number[][] = [];
      const dualCoefs: number[] = [];
      let bias = 0;
      for (let i = 0; i < n; i++) {
        if (alpha[i] > 1e-6) {
          const coef = yBin[i] * alpha[i];
          supportVectors.push(Xsub[i]);
          dualCoefs.push(coef);
          bias += coef; // from the +1 augmented bias kernel term
          svIndexSet.add(i);
        }
      }

      this.binaryModels.push({ supportVectors, dualCoefs, bias });
    }

    this.supportVectorCount = svIndexSet.size;
  }

  decisionFunction(X: number[][]): number[][] {
    return X.map((x) => {
      const scores = new Array<number>(this.nClasses);
      for (let c = 0; c < this.nClasses; c++) {
        const m = this.binaryModels[c];
        let sum = m.bias;
        const svs = m.supportVectors;
        const coefs = m.dualCoefs;
        for (let s = 0; s < svs.length; s++) {
          sum += coefs[s] * Math.exp(-this.gamma * this.sqDist(x, svs[s]));
        }
        scores[c] = sum;
      }
      return scores;
    });
  }

  predictProba(X: number[][]): number[][] {
    // Temperature-calibrated softmax over exact OvR SVM margins
    const margins = this.decisionFunction(X);
    return margins.map((scores) => softmax(scores.map((s) => s * 2.2)));
  }

  predict(x: number[]): number {
    const scores = this.decisionFunction([x])[0];
    let best = 0;
    for (let c = 1; c < scores.length; c++) {
      if (scores[c] > scores[best]) best = c;
    }
    return best;
  }

  predictBatch(X: number[][]): number[] {
    return this.decisionFunction(X).map((scores) => {
      let best = 0;
      for (let c = 1; c < scores.length; c++) {
        if (scores[c] > scores[best]) best = c;
      }
      return best;
    });
  }
}

export function buildClassifier(
  modelType: SupervisedModelType,
  nClasses: number,
  seed = 42
): ClassifierModel {
  switch (modelType) {
    case 'random_forest':
      return new RandomForestClassifier(nClasses, { seed });
    case 'xgboost':
      return new GradientBoostedClassifier(nClasses, { seed });
    case 'svm':
      return new RbfKernelSvmClassifier(nClasses, { seed });
    default:
      throw new Error(`Unsupported model_type: ${String(modelType)}`);
  }
}
