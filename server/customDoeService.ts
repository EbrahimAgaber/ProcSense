/**
 * Phase 2C: JMP-Grade Custom Optimal DOE (Coordinate-Exchange D-Optimal & I-Optimal)
 * and Monte Carlo Defect-Rate Simulator for RSM Prediction Profilers.
 */

import { ValidationError } from './errors.ts';
import { invertMatrix, roundTo, SeededRandom } from './mathStats.ts';
import type { DOEFactorSpec, DOERunRow, RSMModelOrder } from './types.ts';

export type OptimalCriterion = 'D' | 'I';

export interface LinearFactorConstraint {
  /** Coded-unit linear weights keyed by factor id, satisfied when sum(w_i * x_i) <= rhs */
  coefficients: Record<string, number>;
  rhs: number;
}

export interface CustomOptimalDoeRequest {
  factors: DOEFactorSpec[];
  n_runs: number;
  model_order?: RSMModelOrder;
  criterion?: OptimalCriterion;
  constraints?: LinearFactorConstraint[];
  n_starts?: number;
  seed?: number;
}

export interface CustomOptimalDoeResponse {
  criterion: OptimalCriterion;
  model_order: RSMModelOrder;
  n_runs: number;
  n_terms: number;
  log_det_xtx: number;
  d_efficiency_pct: number;
  avg_pred_variance: number;
  runs: DOERunRow[];
}

function buildModelRow(x: number[], factors: DOEFactorSpec[], order: RSMModelOrder): number[] {
  const k = factors.length;
  const row: number[] = [1];
  for (let i = 0; i < k; i++) row.push(x[i]);
  if (order === 'quadratic') {
    for (let i = 0; i < k; i++) {
      if (factors[i].type === 'categorical') continue;
      row.push(x[i] * x[i]);
    }
  }
  if (order === '2fi' || order === 'quadratic') {
    for (let i = 0; i < k; i++) {
      for (let j = i + 1; j < k; j++) {
        row.push(x[i] * x[j]);
      }
    }
  }
  return row;
}

function satisfiesConstraints(
  x: number[],
  factors: DOEFactorSpec[],
  constraints: LinearFactorConstraint[]
): boolean {
  for (const c of constraints) {
    let lhs = 0;
    for (let i = 0; i < factors.length; i++) {
      const w = c.coefficients[factors[i].id];
      if (w !== undefined && Number.isFinite(w)) lhs += w * x[i];
    }
    if (lhs > c.rhs + 1e-9) return false;
  }
  return true;
}

function computeXtX(X: number[][], p: number): number[][] {
  const M: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  for (let r = 0; r < X.length; r++) {
    const row = X[r];
    for (let a = 0; a < p; a++) {
      const ra = row[a];
      for (let b = a; b < p; b++) {
        M[a][b] += ra * row[b];
      }
    }
  }
  for (let a = 0; a < p; a++) {
    for (let b = 0; b < a; b++) M[a][b] = M[b][a];
  }
  return M;
}

function choleskyLogDet(M: number[][], p: number, ridge = 1e-9): number {
  const L: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  let logDet = 0;
  for (let i = 0; i < p; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = M[i][j] + (i === j ? ridge : 0);
      for (let k = 0; k < j; k++) sum -= L[i][k] * L[j][k];
      if (i === j) {
        if (sum <= 1e-18) return -1e9;
        const diag = Math.sqrt(sum);
        L[i][j] = diag;
        logDet += 2 * Math.log(diag);
      } else {
        L[i][j] = sum / L[j][j];
      }
    }
  }
  return logDet;
}

/**
 * Compute moment matrix M_moment = E[f(x) f(x)^T] over [-1, 1]^k via deterministic Monte Carlo
 * for I-optimal (minimum average prediction variance) design evaluation.
 */
function buildMomentMatrix(
  factors: DOEFactorSpec[],
  order: RSMModelOrder,
  constraints: LinearFactorConstraint[],
  p: number
): number[][] {
  const rng = new SeededRandom(314159);
  const k = factors.length;
  const M: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  let accepted = 0;
  for (let attempt = 0; attempt < 2500 && accepted < 400; attempt++) {
    const x = factors.map((f) =>
      f.type === 'categorical' ? (rng.next() < 0.5 ? -1 : 1) : -1 + 2 * rng.next()
    );
    if (!satisfiesConstraints(x, factors, constraints)) continue;
    const fRow = buildModelRow(x, factors, order);
    for (let a = 0; a < p; a++) {
      for (let b = a; b < p; b++) M[a][b] += fRow[a] * fRow[b];
    }
    accepted++;
  }
  const denom = Math.max(1, accepted);
  for (let a = 0; a < p; a++) {
    for (let b = a; b < p; b++) {
      M[a][b] /= denom;
      M[b][a] = M[a][b];
    }
  }
  return M;
}

function traceProduct(A: number[][], B: number[][], p: number): number {
  let tr = 0;
  for (let i = 0; i < p; i++) {
    for (let j = 0; j < p; j++) tr += A[i][j] * B[j][i];
  }
  return tr;
}

/**
 * Coordinate-Exchange D-Optimal / I-Optimal Custom DOE Generator (JMP Custom Design equivalent).
 */
export function generateCustomOptimalDesign(
  req: CustomOptimalDoeRequest
): CustomOptimalDoeResponse {
  const { factors } = req;
  const k = factors.length;
  if (k < 2 || k > 8) {
    throw new ValidationError('Custom Optimal DOE supports 2 to 8 factors.');
  }
  const modelOrder: RSMModelOrder = req.model_order ?? 'quadratic';
  const criterion: OptimalCriterion = req.criterion ?? 'D';
  const constraints = req.constraints ?? [];

  const sampleRow = buildModelRow(new Array<number>(k).fill(0), factors, modelOrder);
  const p = sampleRow.length;
  const nRuns = Math.round(req.n_runs);
  if (nRuns < p || nRuns > 200) {
    throw new ValidationError(
      `Custom Optimal DOE for ${k} factors (${modelOrder}, ${p} model terms) requires between ${p} and 200 runs.`
    );
  }

  const candidateLevels = [-1, -0.5, 0, 0.5, 1];
  const catLevels = [-1, 1];
  const nStarts = Math.max(1, Math.min(10, req.n_starts ?? 4));
  const rng = new SeededRandom(req.seed ?? 2026);
  const momentMatrix = buildMomentMatrix(factors, modelOrder, constraints, p);

  const scoreDesign = (pts: number[][]): number => {
    const X = pts.map((pt) => buildModelRow(pt, factors, modelOrder));
    const XtX = computeXtX(X, p);
    if (criterion === 'D') {
      return choleskyLogDet(XtX, p, 1e-8);
    }
    try {
      const regXtX = XtX.map((row, i) => row.map((v, j) => (i === j ? v + 1e-7 : v)));
      const inv = invertMatrix(regXtX, 1e-12);
      const avgVar = traceProduct(inv, momentMatrix, p);
      return -avgVar; // maximize negative average prediction variance
    } catch {
      return -1e9;
    }
  };

  let globalBestPts: number[][] | null = null;
  let globalBestScore = -Infinity;

  for (let start = 0; start < nStarts; start++) {
    // Initialize random feasible starting design
    const pts: number[][] = [];
    for (let r = 0; r < nRuns; r++) {
      let chosen: number[] | null = null;
      for (let tries = 0; tries < 200; tries++) {
        const pt = factors.map((f) => {
          const grid = f.type === 'categorical' ? catLevels : candidateLevels;
          return grid[Math.floor(rng.next() * grid.length)];
        });
        if (satisfiesConstraints(pt, factors, constraints)) {
          chosen = pt;
          break;
        }
      }
      if (!chosen) {
        throw new ValidationError(
          'Unable to find feasible design points satisfying the specified linear factor constraints.'
        );
      }
      pts.push(chosen);
    }

    let curScore = scoreDesign(pts);
    // Coordinate-Exchange sweeps
    for (let sweep = 0; sweep < 4; sweep++) {
      let improved = false;
      for (let r = 0; r < nRuns; r++) {
        for (let d = 0; d < k; d++) {
          const orig = pts[r][d];
          const grid = factors[d].type === 'categorical' ? catLevels : candidateLevels;
          let bestVal = orig;
          for (const cand of grid) {
            if (cand === orig) continue;
            pts[r][d] = cand;
            if (!satisfiesConstraints(pts[r], factors, constraints)) continue;
            const sc = scoreDesign(pts);
            if (sc > curScore + 1e-7) {
              curScore = sc;
              bestVal = cand;
              improved = true;
            }
          }
          pts[r][d] = bestVal;
        }
      }
      if (!improved) break;
    }

    if (curScore > globalBestScore) {
      globalBestScore = curScore;
      globalBestPts = pts.map((pt) => pt.slice());
    }
  }

  const finalPts = globalBestPts!;
  const finalX = finalPts.map((pt) => buildModelRow(pt, factors, modelOrder));
  const finalXtX = computeXtX(finalX, p);
  const logDet = choleskyLogDet(finalXtX, p, 1e-9);
  // Standardized D-efficiency (%) = 100 * (det(X'X)^(1/p)) / N
  const dEff = Math.max(0, Math.min(100, (100 * Math.exp(logDet / p)) / nRuns));
  let avgPredVar = 0;
  try {
    const inv = invertMatrix(
      finalXtX.map((row, i) => row.map((v, j) => (i === j ? v + 1e-8 : v))),
      1e-12
    );
    avgPredVar = traceProduct(inv, momentMatrix, p);
  } catch {
    avgPredVar = 0;
  }

  const runs: DOERunRow[] = finalPts.map((pt, idx) => {
    const coded: Record<string, number> = {};
    const natural: Record<string, number> = {};
    const categorical: Record<string, string> = {};
    let hasCat = false;
    for (let j = 0; j < k; j++) {
      const f = factors[j];
      coded[f.id] = roundTo(pt[j], 4);
      if (f.type === 'categorical' && f.levels && f.levels.length >= 2) {
        hasCat = true;
        natural[f.id] = pt[j] >= 0 ? 1 : -1;
        categorical[f.id] = pt[j] < 0 ? f.levels[0] : f.levels[1];
      } else {
        const mid = 0.5 * (f.low + f.high);
        const half = 0.5 * (f.high - f.low);
        natural[f.id] = roundTo(mid + pt[j] * half, 4);
      }
    }
    const isCenter = pt.every((v) => Math.abs(v) < 1e-6);
    const isCorner = pt.every((v) => Math.abs(Math.abs(v) - 1) < 1e-6);
    return {
      std_order: idx + 1,
      run_order: idx + 1,
      point_type: isCenter ? 'Center' : isCorner ? 'Corner' : 'Axial',
      coded,
      natural,
      ...(hasCat ? { categorical } : {}),
      response: null,
    };
  });

  return {
    criterion,
    model_order: modelOrder,
    n_runs: nRuns,
    n_terms: p,
    log_det_xtx: roundTo(logDet, 4),
    d_efficiency_pct: roundTo(dEff, 2),
    avg_pred_variance: roundTo(avgPredVar, 4),
    runs,
  };
}

// ---------------------------------------------------------------------------
// 2. Monte Carlo Defect-Rate Simulator for RSM Prediction Profiler
// ---------------------------------------------------------------------------

export interface MonteCarloTerm {
  term: string; // 'Intercept', 'A', 'A²', 'A·B'
  coef: number;
}

export interface MonteCarloRsmRequest {
  factors: DOEFactorSpec[];
  terms: MonteCarloTerm[];
  rmse: number;
  nominal_natural: Record<string, number>;
  factor_noise_std_natural: Record<string, number>;
  lsl?: number | null;
  usl?: number | null;
  n_samples?: number;
  seed?: number;
}

export interface MonteCarloRsmResponse {
  n_samples: number;
  mean: number;
  std: number;
  p05: number;
  p50: number;
  p95: number;
  defect_rate_pct: number;
  ppm_below_lsl: number;
  ppm_above_usl: number;
  ppm_total: number;
  cpk_simulated: number | null;
  histogram_sample: number[];
}

export function runMonteCarloRsmSimulator(req: MonteCarloRsmRequest): MonteCarloRsmResponse {
  const nSamples = Math.max(500, Math.min(50_000, Math.round(req.n_samples ?? 10_000)));
  const rng = new SeededRandom(req.seed ?? 42);
  const k = req.factors.length;
  const idToIdx = new Map(req.factors.map((f, i) => [f.id, i]));

  // Pre-parse terms for fast inner loop evaluation
  const parsedTerms: Array<
    | { kind: 'intercept'; coef: number }
    | { kind: 'linear'; i: number; coef: number }
    | { kind: 'square'; i: number; coef: number }
    | { kind: 'interaction'; i: number; j: number; coef: number }
  > = [];

  for (const t of req.terms) {
    if (t.term === 'Intercept') {
      parsedTerms.push({ kind: 'intercept', coef: t.coef });
    } else if (t.term.endsWith('²')) {
      const idx = idToIdx.get(t.term.slice(0, -1));
      if (idx !== undefined) parsedTerms.push({ kind: 'square', i: idx, coef: t.coef });
    } else if (t.term.includes('·')) {
      const [a, b] = t.term.split('·');
      const ia = idToIdx.get(a);
      const ib = idToIdx.get(b);
      if (ia !== undefined && ib !== undefined) {
        parsedTerms.push({ kind: 'interaction', i: ia, j: ib, coef: t.coef });
      }
    } else {
      const idx = idToIdx.get(t.term);
      if (idx !== undefined) parsedTerms.push({ kind: 'linear', i: idx, coef: t.coef });
    }
  }

  const nomCoded = req.factors.map((f) => {
    const mid = 0.5 * (f.low + f.high);
    const half = Math.max(1e-12, 0.5 * (f.high - f.low));
    const nat = req.nominal_natural[f.id] ?? mid;
    return (nat - mid) / half;
  });
  const sigCoded = req.factors.map((f) => {
    const half = Math.max(1e-12, 0.5 * (f.high - f.low));
    const natStd = Math.max(0, req.factor_noise_std_natural[f.id] ?? 0);
    return natStd / half;
  });

  const hasLsl = req.lsl !== null && req.lsl !== undefined && Number.isFinite(req.lsl);
  const hasUsl = req.usl !== null && req.usl !== undefined && Number.isFinite(req.usl);
  const lsl = hasLsl ? (req.lsl as number) : -Infinity;
  const usl = hasUsl ? (req.usl as number) : Infinity;

  const draws = new Float64Array(nSamples);
  const x = new Float64Array(k);
  let sum = 0;
  let below = 0;
  let above = 0;

  for (let s = 0; s < nSamples; s++) {
    for (let j = 0; j < k; j++) {
      x[j] = sigCoded[j] > 0 ? nomCoded[j] + rng.normal(0, sigCoded[j]) : nomCoded[j];
    }
    let y = req.rmse > 0 ? rng.normal(0, req.rmse) : 0;
    for (const pt of parsedTerms) {
      if (pt.kind === 'intercept') y += pt.coef;
      else if (pt.kind === 'linear') y += pt.coef * x[pt.i];
      else if (pt.kind === 'square') y += pt.coef * x[pt.i] * x[pt.i];
      else y += pt.coef * x[pt.i] * x[pt.j];
    }
    draws[s] = y;
    sum += y;
    if (hasLsl && y < lsl) below++;
    if (hasUsl && y > usl) above++;
  }

  const mean = sum / nSamples;
  let sse = 0;
  for (let s = 0; s < nSamples; s++) {
    const d = draws[s] - mean;
    sse += d * d;
  }
  const std = Math.max(Math.sqrt(sse / (nSamples - 1)), 1e-12);
  const sorted = Array.from(draws).sort((a, b) => a - b);
  const qAt = (q: number) => sorted[Math.min(nSamples - 1, Math.max(0, Math.floor(q * (nSamples - 1))))];

  const ppmBelow = (below / nSamples) * 1e6;
  const ppmAbove = (above / nSamples) * 1e6;
  const ppmTotal = ppmBelow + ppmAbove;

  let cpkSim: number | null = null;
  if (hasLsl && hasUsl) {
    cpkSim = roundTo(Math.min((usl - mean) / (3 * std), (mean - lsl) / (3 * std)), 3);
  } else if (hasUsl) {
    cpkSim = roundTo((usl - mean) / (3 * std), 3);
  } else if (hasLsl) {
    cpkSim = roundTo((mean - lsl) / (3 * std), 3);
  }

  // Return a 400-point subsample for histogram plotting
  const stride = Math.max(1, Math.floor(nSamples / 400));
  const histogramSample: number[] = [];
  for (let i = 0; i < nSamples; i += stride) {
    histogramSample.push(roundTo(draws[i], 4));
  }

  return {
    n_samples: nSamples,
    mean: roundTo(mean, 4),
    std: roundTo(std, 4),
    p05: roundTo(qAt(0.05), 4),
    p50: roundTo(qAt(0.5), 4),
    p95: roundTo(qAt(0.95), 4),
    defect_rate_pct: roundTo(((below + above) / nSamples) * 100, 3),
    ppm_below_lsl: roundTo(ppmBelow, 1),
    ppm_above_usl: roundTo(ppmAbove, 1),
    ppm_total: roundTo(ppmTotal, 1),
    cpk_simulated: cpkSim,
    histogram_sample: histogramSample,
  };
}
