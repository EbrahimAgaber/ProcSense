/**
 * Pure TypeScript supervised classifiers for industrial Fault Detection & Diagnosis:
 * - StandardScaler
 * - RandomForestClassifier (bootstrap CART Gini trees with balanced class weights)
 * - GradientBoostedClassifier (XGBoost-style multi-class softmax trees with L2 leaf regularization)
 * - RbfKernelClassifier (RBF Random Fourier Features + L2-regularized balanced multinomial classifier)
 */

import { SeededRandom } from './mathStats.ts';
import type { SupervisedModelType } from './types.ts';

export interface ClassifierModel {
  fit(X: number[][], y: number[]): void;
  predictProba(X: number[][]): number[][];
  predict(X: number[]): number;
  predictBatch(X: number[][]): number[];
  featureImportances?: number[];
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

  let secondMin = Infinity;
  let secondMax = -Infinity;
  for (let i = 0; i < indices.length; i++) {
    const v = X[indices[i]][feature];
    if (v > minVal + 1e-12 && v < secondMin) secondMin = v;
    if (v < maxVal - 1e-12 && v > secondMax) secondMax = v;
  }

  // Combine sampled quantiles with exact min/max boundary midpoints so minority classes (< 5%) are never missed
  const sampleSize = Math.min(indices.length, 64);
  const step = Math.max(1, Math.floor(indices.length / sampleSize));
  const vals: number[] = [];
  for (let i = 0; i < indices.length; i += step) {
    vals.push(X[indices[i]][feature]);
  }
  vals.sort((a, b) => a - b);

  const candidates: number[] = [];
  if (secondMin < Infinity) candidates.push(0.5 * (minVal + secondMin));
  if (secondMax > -Infinity) candidates.push(0.5 * (secondMax + maxVal));

  const nBins = Math.min(maxBins, vals.length - 1);
  for (let b = 1; b <= nBins; b++) {
    const idx = Math.floor((b * vals.length) / (nBins + 1));
    const thr = vals[idx];
    if (thr >= minVal && thr < maxVal) {
      candidates.push(thr);
    }
  }
  if (candidates.length === 0) {
    candidates.push(0.5 * (minVal + maxVal));
  }

  candidates.sort((a, b) => a - b);
  const thresholds: number[] = [];
  let prev = -Infinity;
  for (let i = 0; i < candidates.length; i++) {
    const thr = candidates[i];
    if (thr > prev + 1e-12 && thr < maxVal) {
      thresholds.push(thr);
      prev = thr;
    }
  }
  return thresholds;
}

export class RandomForestClassifier implements ClassifierModel {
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

  fit(X: number[][], y: number[]): void {
    const n = X.length;
    const p = X[0]?.length ?? 0;
    const rng = new SeededRandom(this.seed);
    this.trees = [];
    const importances = new Array<number>(p).fill(0);

    // Balanced class weights
    const classCounts = new Array<number>(this.nClasses).fill(0);
    for (let i = 0; i < n; i++) classCounts[y[i]]++;
    const classWeights = classCounts.map((c) => (c > 0 ? n / (this.nClasses * c) : 0));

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

    // Parent Gini impurity
    let parentGini = 1.0;
    for (let c = 0; c < this.nClasses; c++) {
      parentGini -= probs[c] * probs[c];
    }

    if (
      depth >= this.maxDepth ||
      indices.length < this.minSamplesLeaf * 2 ||
      parentGini < 1e-7
    ) {
      return { isLeaf: true, probs };
    }

    // Sample subset of features without replacement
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
        if (leftN < this.minSamplesLeaf || rightN < this.minSamplesLeaf) continue;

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
    this.learningRate = options?.learningRate ?? 0.18;
    this.regLambda = options?.regLambda ?? 0.4;
    this.seed = options?.seed ?? 42;
  }

  fit(X: number[][], y: number[]): void {
    const n = X.length;
    const p = X[0]?.length ?? 0;
    const rng = new SeededRandom(this.seed);
    const importances = new Array<number>(p).fill(0);

    const counts = new Array<number>(this.nClasses).fill(0);
    for (let i = 0; i < n; i++) counts[y[i]]++;
    const classWeights = counts.map((c) => (c > 0 ? n / (this.nClasses * c) : 0));
    this.baseScores = new Array<number>(this.nClasses).fill(0);

    const logits: number[][] = Array.from({ length: n }, () => this.baseScores.slice());
    this.rounds = [];

    const allFeatures = Array.from({ length: p }, (_, j) => j);
    const colSampleCount = Math.max(1, Math.ceil(p * 0.85));

    for (let r = 0; r < this.nRounds; r++) {
      // Subsample rows (85%)
      const subIdx: number[] = [];
      for (let i = 0; i < n; i++) {
        if (rng.next() < 0.85) subIdx.push(i);
      }
      if (subIdx.length < 4) {
        subIdx.length = 0;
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
          hess[i] = Math.max(p_ic * (1.0 - p_ic), 1e-4) * w;
        }

        // Sample columns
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

export class RbfKernelClassifier implements ClassifierModel {
  private nClasses: number;
  private rffDim: number;
  private regC: number;
  private seed: number;
  private omegas: number[][] = [];
  private offsets: number[] = [];
  private weights: number[][] = []; // (nClasses x (rffDim + p))
  private biases: number[] = [];

  constructor(
    nClasses: number,
    options?: {
      rffDim?: number;
      regC?: number;
      seed?: number;
    }
  ) {
    this.nClasses = nClasses;
    this.rffDim = options?.rffDim ?? 80;
    this.regC = options?.regC ?? 4.0;
    this.seed = options?.seed ?? 42;
  }

  private project(X: number[][]): number[][] {
    const scale = Math.sqrt(2 / this.rffDim);
    return X.map((x) => {
      const p = x.length;
      const z = new Array<number>(this.rffDim + p);
      for (let d = 0; d < this.rffDim; d++) {
        const w = this.omegas[d];
        let dot = this.offsets[d];
        for (let j = 0; j < p; j++) {
          dot += w[j] * x[j];
        }
        z[d] = scale * Math.cos(dot);
      }
      for (let j = 0; j < p; j++) {
        z[this.rffDim + j] = x[j] * 0.5;
      }
      return z;
    });
  }

  fit(X: number[][], y: number[]): void {
    const n = X.length;
    const p = X[0]?.length ?? 0;
    const rng = new SeededRandom(this.seed);

    // gamma = 1 / p (matching sklearn SVC(gamma='scale') on standardized features)
    const sigmaW = Math.sqrt(2 / Math.max(1, p));
    this.omegas = Array.from({ length: this.rffDim }, () =>
      Array.from({ length: p }, () => rng.normal(0, sigmaW))
    );
    this.offsets = Array.from({ length: this.rffDim }, () => rng.next() * 2 * Math.PI);

    const Z = this.project(X);
    const dim = this.rffDim + p;

    // Balanced sample weights
    const counts = new Array<number>(this.nClasses).fill(0);
    for (let i = 0; i < n; i++) counts[y[i]]++;
    const classWeights = counts.map((c) => (c > 0 ? n / (this.nClasses * c) : 0));

    this.weights = Array.from({ length: this.nClasses }, () => new Array<number>(dim).fill(0));
    this.biases = new Array<number>(this.nClasses).fill(0);

    // Adam optimizer over L2-regularized balanced cross-entropy
    const mW = Array.from({ length: this.nClasses }, () => new Array<number>(dim).fill(0));
    const vW = Array.from({ length: this.nClasses }, () => new Array<number>(dim).fill(0));
    const mB = new Array<number>(this.nClasses).fill(0);
    const vB = new Array<number>(this.nClasses).fill(0);

    const lr = 0.08;
    const beta1 = 0.9;
    const beta2 = 0.999;
    const eps = 1e-8;
    const l2 = 1 / (this.regC * Math.max(1, n));
    const epochs = 110;

    for (let t = 1; t <= epochs; t++) {
      const gW = Array.from({ length: this.nClasses }, () => new Array<number>(dim).fill(0));
      const gB = new Array<number>(this.nClasses).fill(0);
      let totalW = 0;

      for (let i = 0; i < n; i++) {
        const zi = Z[i];
        const logits = new Array<number>(this.nClasses);
        for (let c = 0; c < this.nClasses; c++) {
          let sum = this.biases[c];
          const wc = this.weights[c];
          for (let d = 0; d < dim; d++) sum += wc[d] * zi[d];
          logits[c] = sum;
        }
        const probs = softmax(logits);
        const sw = classWeights[y[i]];
        totalW += sw;

        for (let c = 0; c < this.nClasses; c++) {
          const diff = (probs[c] - (y[i] === c ? 1 : 0)) * sw;
          gB[c] += diff;
          const gwc = gW[c];
          for (let d = 0; d < dim; d++) {
            gwc[d] += diff * zi[d];
          }
        }
      }

      const invW = 1 / Math.max(1, totalW);
      const bc1 = 1 - Math.pow(beta1, t);
      const bc2 = 1 - Math.pow(beta2, t);

      for (let c = 0; c < this.nClasses; c++) {
        const gb = gB[c] * invW;
        mB[c] = beta1 * mB[c] + (1 - beta1) * gb;
        vB[c] = beta2 * vB[c] + (1 - beta2) * gb * gb;
        this.biases[c] -= (lr * (mB[c] / bc1)) / (Math.sqrt(vB[c] / bc2) + eps);

        const wc = this.weights[c];
        const gwc = gW[c];
        const mwc = mW[c];
        const vwc = vW[c];
        for (let d = 0; d < dim; d++) {
          const g = gwc[d] * invW + l2 * wc[d];
          mwc[d] = beta1 * mwc[d] + (1 - beta1) * g;
          vwc[d] = beta2 * vwc[d] + (1 - beta2) * g * g;
          wc[d] -= (lr * (mwc[d] / bc1)) / (Math.sqrt(vwc[d] / bc2) + eps);
        }
      }
    }
  }

  predictProba(X: number[][]): number[][] {
    const Z = this.project(X);
    const dim = this.weights[0]?.length ?? 0;
    return Z.map((zi) => {
      const logits = new Array<number>(this.nClasses);
      for (let c = 0; c < this.nClasses; c++) {
        let sum = this.biases[c];
        const wc = this.weights[c];
        for (let d = 0; d < dim; d++) sum += wc[d] * zi[d];
        logits[c] = sum;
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
      return new RbfKernelClassifier(nClasses, { seed });
    default:
      throw new Error(`Unsupported model_type: ${String(modelType)}`);
  }
}
