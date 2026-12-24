/**
 * Phase 4: Design of Experiments (DOE) & Response Surface Methodology (RSM) engine.
 * Pure TypeScript generator for 2^k Full Factorial, 2^(k-1) Fractional Factorial,
 * Central Composite Design (Rotatable & Face-Centered), and Box-Behnken Design,
 * plus Mechanistic CSTR Pilot Simulation, QR-Conditioned Second-Order RSM OLS,
 * Lack-of-Fit ANOVA, PRESS Predicted R², 2D/3D Surface Grids, and
 * Multi-Start Projected Gradient Derringer-Suich Desirability Optimization.
 */
import { simulateMechanisticCstrYield } from './cstrSimulator.ts';
import { ValidationError } from './errors.ts';
import {
  fUpperPValue,
  invertMatrix,
  roundTo,
  SeededRandom,
  solveOlsQR,
  tCritical,
  tTwoTailedPValue,
} from './mathStats.ts';
import { assertSafeKey } from './validation.ts';
import type {
  AnovaRow,
  DOEGenerateRequest,
  DOEGenerateResponse,
  DOEFactorSpec,
  DOERunRow,
  DOESimulateRequest,
  DOESimulateResponse,
  OptimizationGoal,
  RSMAnalyzeRequest,
  RSMAnalyzeResponse,
  RSMMainEffectPoint,
  RSMModelOrder,
  RSMOptimizationResult,
  RSMProfileSlice,
  RSMTermResult,
} from './types.ts';

const MAX_DOE_FACTORS = 4;
const MAX_DOE_RUNS = 500;

function validateFactors(factors: DOEFactorSpec[]): void {
  if (!Array.isArray(factors) || factors.length < 2 || factors.length > MAX_DOE_FACTORS) {
    throw new ValidationError(`DOE supports between 2 and ${MAX_DOE_FACTORS} continuous process factors.`);
  }
  const seen = new Set<string>();
  for (const f of factors) {
    if (!f || typeof f.id !== 'string' || !assertSafeKey(f.id)) {
      throw new ValidationError(`Invalid DOE factor ID '${String(f?.id ?? '')}'.`);
    }
    if (seen.has(f.id)) {
      throw new ValidationError(`Duplicate DOE factor ID '${f.id}'.`);
    }
    seen.add(f.id);
    if (!Number.isFinite(f.low) || !Number.isFinite(f.high) || f.high <= f.low) {
      throw new ValidationError(`Factor '${f.name}' must have High strictly greater than Low.`);
    }
  }
}

function codedToNatural(codedVal: number, factor: DOEFactorSpec): number {
  const center = 0.5 * (factor.low + factor.high);
  const halfSpan = 0.5 * (factor.high - factor.low);
  return roundTo(center + codedVal * halfSpan, 4);
}

/**
 * Generate standard industrial DOE design matrix (2 to 4 factors).
 */
export function generateDoeDesign(req: DOEGenerateRequest): DOEGenerateResponse {
  validateFactors(req.factors);
  const factors = req.factors;
  const k = factors.length;

  const designType = req.design_type;
  const nCenter = Math.max(0, Math.min(10, Math.round(req.center_points ?? 3)));
  const rawPoints: Array<{ point_type: 'Corner' | 'Axial' | 'Center'; vec: number[] }> = [];
  let alpha = 1.0;

  if (designType === 'full_factorial') {
    const nCorners = 1 << k;
    for (let mask = 0; mask < nCorners; mask++) {
      const vec = Array.from({ length: k }, (_, j) => ((mask >> j) & 1 ? 1 : -1));
      rawPoints.push({ point_type: 'Corner', vec });
    }
    for (let c = 0; c < nCenter; c++) {
      rawPoints.push({ point_type: 'Center', vec: new Array<number>(k).fill(0) });
    }
  } else if (designType === 'fractional_factorial') {
    if (k < 3) {
      throw new ValidationError('Fractional factorial 2^(k-1) requires at least 3 factors.');
    }
    const baseK = k - 1;
    const nCorners = 1 << baseK;
    for (let mask = 0; mask < nCorners; mask++) {
      const base = Array.from({ length: baseK }, (_, j) => ((mask >> j) & 1 ? 1 : -1));
      const aliasVal = base.reduce<number>((acc, v) => acc * v, 1);
      rawPoints.push({ point_type: 'Corner', vec: [...base, aliasVal] });
    }
    for (let c = 0; c < nCenter; c++) {
      rawPoints.push({ point_type: 'Center', vec: new Array<number>(k).fill(0) });
    }
  } else if (designType === 'ccd_rotatable' || designType === 'ccd_face') {
    const nCorners = 1 << k;
    alpha = designType === 'ccd_rotatable' ? roundTo(Math.pow(nCorners, 0.25), 4) : 1.0;
    for (let mask = 0; mask < nCorners; mask++) {
      const vec = Array.from({ length: k }, (_, j) => ((mask >> j) & 1 ? 1 : -1));
      rawPoints.push({ point_type: 'Corner', vec });
    }
    for (let j = 0; j < k; j++) {
      const lo = new Array<number>(k).fill(0);
      lo[j] = -alpha;
      rawPoints.push({ point_type: 'Axial', vec: lo });
      const hi = new Array<number>(k).fill(0);
      hi[j] = alpha;
      rawPoints.push({ point_type: 'Axial', vec: hi });
    }
    const cCount = Math.max(1, nCenter);
    for (let c = 0; c < cCount; c++) {
      rawPoints.push({ point_type: 'Center', vec: new Array<number>(k).fill(0) });
    }
  } else if (designType === 'box_behnken') {
    if (k < 3) {
      throw new ValidationError('Box-Behnken Design requires at least 3 factors.');
    }
    for (let i = 0; i < k; i++) {
      for (let j = i + 1; j < k; j++) {
        for (const vi of [-1, 1]) {
          for (const vj of [-1, 1]) {
            const vec = new Array<number>(k).fill(0);
            vec[i] = vi;
            vec[j] = vj;
            rawPoints.push({ point_type: 'Corner', vec });
          }
        }
      }
    }
    const cCount = Math.max(1, nCenter);
    for (let c = 0; c < cCount; c++) {
      rawPoints.push({ point_type: 'Center', vec: new Array<number>(k).fill(0) });
    }
  } else {
    throw new ValidationError(`Unsupported DOE design type '${String(designType)}'.`);
  }

  const nRuns = rawPoints.length;
  const order = Array.from({ length: nRuns }, (_, i) => i + 1);
  if (req.randomize) {
    const rng = new SeededRandom(req.seed ?? 42);
    rng.shuffle(order);
  }

  const runs: DOERunRow[] = rawPoints.map((pt, idx) => {
    const coded: Record<string, number> = {};
    const natural: Record<string, number> = {};
    for (let j = 0; j < k; j++) {
      const f = factors[j];
      const cv = roundTo(pt.vec[j], 4);
      coded[f.id] = cv;
      natural[f.id] = codedToNatural(cv, f);
    }
    return {
      std_order: idx + 1,
      run_order: order[idx],
      point_type: pt.point_type,
      coded,
      natural,
      response: null,
    };
  });

  if (req.randomize) {
    runs.sort((a, b) => a.run_order - b.run_order);
  }

  const supportsQuadratic =
    designType === 'ccd_rotatable' ||
    designType === 'ccd_face' ||
    designType === 'box_behnken';

  return {
    design_type: designType,
    alpha,
    factors,
    runs,
    supports_quadratic: supportsQuadratic,
  };
}

function classifyThirdFactorKind(f: DOEFactorSpec): 'concentration' | 'coolant' | 'catalyst' {
  const text = `${f.name} ${f.units}`.toLowerCase();
  if (/conc|mol\/l|ca0|at-101|molar/.test(text)) return 'concentration';
  if (/cool|jacket|ft-102|water/.test(text)) return 'coolant';
  return 'catalyst';
}

function resolveTemperatureK(naturalVal: number, f: DOEFactorSpec): number {
  const text = `${f.name} ${f.units}`.toLowerCase();
  if (f.low >= 240 && f.high <= 490) return naturalVal;
  if ((text.includes('°c') || text.includes('degc') || /\bc\b/.test(f.units.toLowerCase())) && f.high < 240) {
    return naturalVal + 273.15;
  }
  // Smooth physical fallback if user supplies an arbitrary positive range
  const mid = 0.5 * (f.low + f.high);
  const scale = Math.max(Math.abs(mid), 1);
  return 305 + 40 * Math.max(0, Math.min(2, naturalVal / scale));
}

function resolveFlowLMin(naturalVal: number, f: DOEFactorSpec): number {
  if (f.low >= 5 && f.high <= 600 && naturalVal > 0) return naturalVal;
  const mid = Math.max(Math.abs(0.5 * (f.low + f.high)), 1e-6);
  return Math.max(5, 100 * (naturalVal / mid));
}

/**
 * Simulate realistic exothermic CSTR pilot-plant yield (%) responses across any DOE design
 * using a mechanistic steady-state series-parallel CSTR solver (A -> B -> C) driven by the
 * natural physical factor levels (Temperature K, Feed Flow L/min, Feed Conc or Coolant Flow).
 */
export function simulatePilotResponses(req: DOESimulateRequest): DOESimulateResponse {
  validateFactors(req.factors);
  if (!Array.isArray(req.runs) || req.runs.length === 0 || req.runs.length > MAX_DOE_RUNS) {
    throw new ValidationError(`DOE simulation requires between 1 and ${MAX_DOE_RUNS} runs.`);
  }

  const rng = new SeededRandom(req.seed ?? 108);
  const noiseStd = Math.max(0, req.noise_std ?? 0.55);
  const factors = req.factors;
  const thirdKind = factors[2] ? classifyThirdFactorKind(factors[2]) : undefined;

  const populated: DOERunRow[] = req.runs.map((run) => {
    const f0 = factors[0];
    const f1 = factors[1];
    const nat0 = Number.isFinite(run.natural?.[f0.id])
      ? run.natural[f0.id]
      : codedToNatural(run.coded[f0.id] ?? 0, f0);
    const nat1 = Number.isFinite(run.natural?.[f1.id])
      ? run.natural[f1.id]
      : codedToNatural(run.coded[f1.id] ?? 0, f1);

    const tempK = resolveTemperatureK(nat0, f0);
    const feedFlowLMin = resolveFlowLMin(nat1, f1);
    const thirdNatural = factors[2]
      ? Number.isFinite(run.natural?.[factors[2].id])
        ? run.natural[factors[2].id]
        : codedToNatural(run.coded[factors[2].id] ?? 0, factors[2])
      : undefined;
    const fourthNatural = factors[3]
      ? Number.isFinite(run.natural?.[factors[3].id])
        ? run.natural[factors[3].id]
        : codedToNatural(run.coded[factors[3].id] ?? 0, factors[3])
      : undefined;

    const yTrue = simulateMechanisticCstrYield({
      tempK,
      feedFlowLMin,
      thirdNatural,
      thirdKind,
      fourthNatural,
    });

    const yObs = Math.max(0, Math.min(100, yTrue + rng.normal(0, noiseStd)));
    return {
      ...run,
      response: roundTo(yObs, 3),
    };
  });

  return {
    runs: populated,
    response_name: 'Product Yield (%)',
  };
}

interface TermDef {
  term: string;
  label: string;
  kind: 'intercept' | 'linear' | 'square' | 'interaction';
  i?: number;
  j?: number;
  evalVec: (x: number[]) => number;
}

function buildModelTerms(factors: DOEFactorSpec[], order: RSMModelOrder): TermDef[] {
  const terms: TermDef[] = [
    {
      term: 'Intercept',
      label: 'Constant',
      kind: 'intercept',
      evalVec: () => 1,
    },
  ];

  // Linear terms
  for (let i = 0; i < factors.length; i++) {
    const f = factors[i];
    const idx = i;
    terms.push({
      term: f.id,
      label: f.name,
      kind: 'linear',
      i: idx,
      evalVec: (x) => x[idx] ?? 0,
    });
  }

  // Quadratic (square) terms
  if (order === 'quadratic') {
    for (let i = 0; i < factors.length; i++) {
      const f = factors[i];
      const idx = i;
      terms.push({
        term: `${f.id}²`,
        label: `${f.name} × ${f.name}`,
        kind: 'square',
        i: idx,
        evalVec: (x) => {
          const v = x[idx] ?? 0;
          return v * v;
        },
      });
    }
  }

  // 2-way interactions
  if (order === '2fi' || order === 'quadratic') {
    for (let i = 0; i < factors.length; i++) {
      for (let j = i + 1; j < factors.length; j++) {
        const fi = factors[i];
        const fj = factors[j];
        const ii = i;
        const jj = j;
        terms.push({
          term: `${fi.id}·${fj.id}`,
          label: `${fi.name} × ${fj.name}`,
          kind: 'interaction',
          i: ii,
          j: jj,
          evalVec: (x) => (x[ii] ?? 0) * (x[jj] ?? 0),
        });
      }
    }
  }

  return terms;
}

function computeDesirability(
  y: number,
  goal: OptimizationGoal,
  yMin: number,
  yMax: number,
  targetVal: number
): number {
  const span = Math.max(yMax - yMin, 1e-6);
  if (goal === 'maximize') {
    if (y <= yMin) return 0;
    if (y >= yMax) return 1;
    return (y - yMin) / span;
  }
  if (goal === 'minimize') {
    if (y >= yMax) return 0;
    if (y <= yMin) return 1;
    return (yMax - y) / span;
  }
  if (y <= yMin || y >= yMax) return 0;
  if (y <= targetVal) {
    return (y - yMin) / Math.max(targetVal - yMin, 1e-6);
  }
  return (yMax - y) / Math.max(yMax - targetVal, 1e-6);
}

interface ExperimentalRegion {
  kind: 'spherical' | 'box_behnken' | 'cuboidal';
  radius: number;
  boxBound: number;
}

/**
 * Infer the true experimental region from the design points:
 *  - Rotatable CCD (axial points beyond ±1): Spherical ball ||x||_2 <= alpha (no artificial 1.5 clip)
 *  - Box-Behnken (k >= 3, edge midpoints with ||x|| <= sqrt(2) and at least one zero coord per run):
 *      Intersection of ball ||x||_2 <= sqrt(2) and cube [-1, 1]^k (never extrapolates to cube corners)
 *  - Face-Centered CCD / Factorials: Cuboidal hypercube [-boxBound, boxBound]^k
 */
function inferExperimentalRegion(
  validRuns: DOERunRow[],
  factors: DOEFactorSpec[]
): ExperimentalRegion {
  const k = factors.length;
  let maxCoordAbs = 0;
  let maxAxialAbs = 0;
  let maxNorm = 0;
  let hasFullCorner = false;

  for (const r of validRuns) {
    let normSq = 0;
    let nonZeroCount = 0;
    for (const f of factors) {
      const v = Math.abs(r.coded[f.id] ?? 0);
      if (v > maxCoordAbs) maxCoordAbs = v;
      if (v > 1e-3) nonZeroCount++;
      normSq += v * v;
    }
    const norm = Math.sqrt(normSq);
    if (norm > maxNorm) maxNorm = norm;
    if (nonZeroCount === 1 && maxCoordAbs > 1e-3) {
      for (const f of factors) {
        const v = Math.abs(r.coded[f.id] ?? 0);
        if (v > maxAxialAbs) maxAxialAbs = v;
      }
    }
    if (nonZeroCount === k) {
      hasFullCorner = true;
    }
  }

  // Rotatable / spherical CCD with axial points beyond unit cube
  if (maxCoordAbs > 1.005) {
    const sphereRadius = maxAxialAbs > 1.005 ? maxAxialAbs : maxCoordAbs;
    return {
      kind: 'spherical',
      radius: sphereRadius,
      boxBound: sphereRadius,
    };
  }

  // Box-Behnken: k >= 3, |x_j| <= 1, no full corners (every non-center run lies on edge midpoints ||x|| = sqrt(2))
  if (k >= 3 && !hasFullCorner && maxNorm <= Math.SQRT2 + 0.05) {
    return {
      kind: 'box_behnken',
      radius: Math.SQRT2,
      boxBound: 1.0,
    };
  }

  const boxBound = Math.max(maxCoordAbs, 1.0);
  return {
    kind: 'cuboidal',
    radius: boxBound * Math.sqrt(k),
    boxBound,
  };
}

/**
 * Exact Euclidean projection onto the inferred experimental region:
 *  - cuboidal: clamp each coordinate to [-boxBound, boxBound]
 *  - spherical: radial scale onto ||x||_2 <= radius
 *  - box_behnken: exact KKT projection onto B_2(radius) ∩ [-1, 1]^k via Lagrange bisection
 */
function projectToRegion(x: number[], region: ExperimentalRegion): number[] {
  const k = x.length;
  if (region.kind === 'cuboidal') {
    const b = region.boxBound;
    return x.map((v) => Math.max(-b, Math.min(b, v)));
  }

  if (region.kind === 'spherical') {
    let normSq = 0;
    for (let j = 0; j < k; j++) normSq += x[j] * x[j];
    const norm = Math.sqrt(normSq);
    if (norm <= region.radius || norm <= 1e-15) return x.slice();
    const s = region.radius / norm;
    return x.map((v) => v * s);
  }

  // box_behnken: intersection of [-b, b]^k and ||u||_2 <= R
  const b = region.boxBound;
  const R = region.radius;
  const clamped = x.map((v) => Math.max(-b, Math.min(b, v)));
  let clampedNormSq = 0;
  for (let j = 0; j < k; j++) clampedNormSq += clamped[j] * clamped[j];
  if (clampedNormSq <= R * R + 1e-15) return clamped;

  let lo = 0;
  let hi = 1;
  // Expand upper bound until ||clamp(x / (1 + hi))||^2 <= R^2
  while (true) {
    let nsq = 0;
    for (let j = 0; j < k; j++) {
      const u = Math.max(-b, Math.min(b, x[j] / (1 + hi)));
      nsq += u * u;
    }
    if (nsq <= R * R) break;
    hi *= 2;
    if (hi > 1e8) break;
  }
  for (let iter = 0; iter < 60; iter++) {
    const mid = 0.5 * (lo + hi);
    let nsq = 0;
    for (let j = 0; j < k; j++) {
      const u = Math.max(-b, Math.min(b, x[j] / (1 + mid)));
      nsq += u * u;
    }
    if (nsq > R * R) lo = mid;
    else hi = mid;
  }
  const lam = 0.5 * (lo + hi);
  return x.map((v) => Math.max(-b, Math.min(b, v / (1 + lam))));
}

/**
 * Multi-start Projected Gradient Ascent with Armijo backtracking line search
 * using the exact analytical gradient of the fitted RSM quadratic model.
 */
function optimizeRsmResponse(params: {
  k: number;
  beta: number[];
  termDefs: TermDef[];
  goal: OptimizationGoal;
  targetVal: number;
  region: ExperimentalRegion;
}): number[] {
  const { k, beta, termDefs, goal, targetVal, region } = params;

  // Assemble exact quadratic representation: y(x) = b0 + b^T x + x^T B x
  const b0 = beta[0];
  const bVec = new Array<number>(k).fill(0);
  const BMat: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (let t = 1; t < termDefs.length; t++) {
    const td = termDefs[t];
    if (td.kind === 'linear' && td.i !== undefined) {
      bVec[td.i] = beta[t];
    } else if (td.kind === 'square' && td.i !== undefined) {
      BMat[td.i][td.i] = beta[t];
    } else if (td.kind === 'interaction' && td.i !== undefined && td.j !== undefined) {
      BMat[td.i][td.j] = 0.5 * beta[t];
      BMat[td.j][td.i] = 0.5 * beta[t];
    }
  }

  const evalY = (x: number[]): number => {
    let val = b0;
    for (let i = 0; i < k; i++) {
      val += bVec[i] * x[i];
      for (let j = 0; j < k; j++) {
        val += x[i] * BMat[i][j] * x[j];
      }
    }
    return val;
  };

  const gradY = (x: number[]): number[] => {
    const g = new Array<number>(k);
    for (let i = 0; i < k; i++) {
      let s = bVec[i];
      for (let j = 0; j < k; j++) s += 2 * BMat[i][j] * x[j];
      g[i] = s;
    }
    return g;
  };

  const evalObj = (x: number[]): number => {
    const y = evalY(x);
    if (goal === 'maximize') return y;
    if (goal === 'minimize') return -y;
    const diff = y - targetVal;
    return -0.5 * diff * diff;
  };

  const gradObj = (x: number[]): number[] => {
    const gy = gradY(x);
    if (goal === 'maximize') return gy;
    if (goal === 'minimize') return gy.map((v) => -v);
    const diff = evalY(x) - targetVal;
    return gy.map((v) => -diff * v);
  };

  // Multi-start initial seeds (all projected into feasible region)
  const starts: number[][] = [new Array<number>(k).fill(0)];

  // 1. Unconstrained stationary point x* = -0.5 * B^{-1} b (for quadratic / 2FI surfaces)
  try {
    const twoB = BMat.map((row) => row.map((v) => 2 * v));
    const invTwoB = invertMatrix(twoB, 1e-8);
    const statPt = new Array<number>(k).fill(0);
    for (let i = 0; i < k; i++) {
      let s = 0;
      for (let j = 0; j < k; j++) s -= invTwoB[i][j] * bVec[j];
      statPt[i] = s;
    }
    if (statPt.every(Number.isFinite)) {
      starts.push(projectToRegion(statPt, region));
    }
  } catch {
    // Singular Hessian (e.g., linear model) — skip stationary seed
  }

  // 2. Steepest ascent/descent rays along linear gradient bVec
  const bNorm = Math.sqrt(bVec.reduce((s, v) => s + v * v, 0));
  if (bNorm > 1e-12) {
    for (const sign of [1, -1]) {
      const ray = bVec.map((v) => (sign * region.radius * v) / bNorm);
      starts.push(projectToRegion(ray, region));
    }
  }

  // 3. Deterministic coarse grid seeds inside feasible region (fast: <= 5^4 = 625 points)
  const gridSteps = k <= 2 ? 9 : k === 3 ? 7 : 5;
  const gridBound = region.boxBound;
  const gridCandidates: Array<{ x: number[]; obj: number }> = [];
  const cur = new Array<number>(k).fill(0);
  const walk = (dim: number) => {
    if (dim === k) {
      const proj = projectToRegion(cur, region);
      gridCandidates.push({ x: proj, obj: evalObj(proj) });
      return;
    }
    for (let s = 0; s < gridSteps; s++) {
      cur[dim] = -gridBound + (2 * gridBound * s) / (gridSteps - 1);
      walk(dim + 1);
    }
  };
  walk(0);
  gridCandidates.sort((a, b) => b.obj - a.obj);
  for (let i = 0; i < Math.min(8, gridCandidates.length); i++) {
    starts.push(gridCandidates[i].x);
  }

  // Projected Gradient Ascent with Armijo backtracking from each seed
  let bestX = starts[0].slice();
  let bestObj = evalObj(bestX);

  for (const seed of starts) {
    let x = projectToRegion(seed, region);
    let fVal = evalObj(x);

    for (let iter = 0; iter < 150; iter++) {
      const g = gradObj(x);
      const gNorm = Math.sqrt(g.reduce((s, v) => s + v * v, 0));
      if (gNorm < 1e-12) break;

      // Initial step scaled inversely to gradient norm so linear models reach boundary immediately
      let step = Math.max(region.radius / gNorm, 1.0);
      let accepted = false;
      let nextX = x;
      let nextF = fVal;

      for (let ls = 0; ls < 40; ls++) {
        const trial = x.map((v, j) => v + step * g[j]);
        const proj = projectToRegion(trial, region);
        let dirDot = 0;
        let moveSq = 0;
        for (let j = 0; j < k; j++) {
          const d = proj[j] - x[j];
          dirDot += g[j] * d;
          moveSq += d * d;
        }
        if (moveSq < 1e-22) break;

        const trialF = evalObj(proj);
        if (trialF >= fVal + 1e-4 * Math.max(dirDot, 0)) {
          nextX = proj;
          nextF = trialF;
          accepted = true;
          break;
        }
        step *= 0.5;
      }

      if (!accepted) break;
      let stepDistSq = 0;
      for (let j = 0; j < k; j++) {
        const d = nextX[j] - x[j];
        stepDistSq += d * d;
      }
      x = nextX;
      fVal = nextF;
      if (stepDistSq < 1e-18) break;
    }

    if (fVal > bestObj) {
      bestObj = fVal;
      bestX = x.slice();
    }
  }

  return bestX;
}

/**
 * Fit QR-conditioned RSM OLS model, compute Lack-of-Fit ANOVA, PRESS Predicted R²,
 * Main Effects, 2D/3D Response Surface Grid, and Projected Gradient Desirability Optimum.
 */
export function analyzeRsmModel(req: RSMAnalyzeRequest): RSMAnalyzeResponse {
  validateFactors(req.factors);
  if (!Array.isArray(req.runs) || req.runs.length === 0 || req.runs.length > MAX_DOE_RUNS) {
    throw new ValidationError(`RSM analysis requires between 4 and ${MAX_DOE_RUNS} runs.`);
  }

  const factors = req.factors;
  const k = factors.length;
  const responseName = req.response_name?.trim() || 'Response (Y)';
  const validRuns = req.runs.filter(
    (r) => r.response !== null && r.response !== undefined && Number.isFinite(Number(r.response))
  );

  if (validRuns.length < k + 2) {
    throw new ValidationError(
      `Need at least ${k + 2} completed runs with numeric responses to fit an RSM model (got ${validRuns.length}).`
    );
  }

  const candidateOrders: RSMModelOrder[] =
    req.model_order === 'linear'
      ? ['linear']
      : req.model_order === '2fi'
        ? ['2fi', 'linear']
        : ['quadratic', '2fi', 'linear'];

  const n = validRuns.length;
  const y: number[] = validRuns.map((r) => Number(r.response));
  const codedVecs: number[][] = validRuns.map((r) => factors.map((f) => r.coded[f.id] ?? 0));

  let modelOrder: RSMModelOrder = 'linear';
  let termDefs: TermDef[] = [];
  let olsResult: ReturnType<typeof solveOlsQR> | null = null;

  for (const ord of candidateOrders) {
    const defs = buildModelTerms(factors, ord);
    const pCand = defs.length;
    if (n <= pCand) continue;

    // Non-intercept design matrix for QR OLS
    const Xcand: number[][] = codedVecs.map((xv) => defs.slice(1).map((t) => t.evalVec(xv)));
    try {
      const ols = solveOlsQR(Xcand, y, 1e-6);
      if (ols.conditionNumber < 1e6) {
        modelOrder = ord;
        termDefs = defs;
        olsResult = ols;
        break;
      }
    } catch {
      // Singular / collinear design matrix for this order — step down to lower order
    }
  }

  if (!olsResult) {
    throw new ValidationError(
      `Design matrix is singular or has too few runs (${n}) to fit even a linear RSM model.`
    );
  }

  const p = termDefs.length;
  const { beta, XtXInv, fitted: predicted, residuals, hatDiag } = olsResult;

  const evalPredictors = (coded: Record<string, number>): number[] => {
    const xv = factors.map((f) => coded[f.id] ?? 0);
    return termDefs.slice(1).map((t) => t.evalVec(xv));
  };

  const predictCoded = (coded: Record<string, number>): number =>
    olsResult!.predict(evalPredictors(coded));

  const predictVarianceFactor = (coded: Record<string, number>): number =>
    olsResult!.predictVarianceFactor(evalPredictors(coded));

  const yMean = y.reduce((s, v) => s + v, 0) / n;
  let sse = 0;
  let sst = 0;
  let press = 0;

  for (let i = 0; i < n; i++) {
    const res = residuals[i];
    sse += res * res;
    sst += (y[i] - yMean) * (y[i] - yMean);
    const denom = Math.max(1 - hatDiag[i], 1e-4);
    const predErr = res / denom;
    press += predErr * predErr;
  }

  const ssr = Math.max(0, sst - sse);
  const dfModel = p - 1;
  const dfErr = n - p;
  const msModel = ssr / Math.max(1, dfModel);
  const msErr = sse / Math.max(1, dfErr);
  const rmse = Math.sqrt(Math.max(0, msErr));
  const r2 = sst > 1e-12 ? Math.max(0, Math.min(1, 1 - sse / sst)) : 0;
  const adjR2 = 1 - ((1 - r2) * (n - 1)) / Math.max(1, dfErr);
  const predR2 = sst > 1e-12 ? Math.max(-1, Math.min(1, 1 - press / sst)) : 0;
  const fStat = msErr > 1e-12 ? msModel / msErr : 0;
  const fPval = fUpperPValue(fStat, dfModel, dfErr);
  const tCrit = tCritical(0.05, dfErr);

  // Pure Error & Lack-of-Fit decomposition from replicated design points
  const replicateGroups = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const key = factors.map((f) => roundTo(validRuns[i].coded[f.id] ?? 0, 3)).join('|');
    const arr = replicateGroups.get(key) ?? [];
    arr.push(y[i]);
    replicateGroups.set(key, arr);
  }
  let ssPure = 0;
  let dfPure = 0;
  for (const vals of replicateGroups.values()) {
    if (vals.length > 1) {
      const gm = vals.reduce((s, v) => s + v, 0) / vals.length;
      for (const v of vals) ssPure += (v - gm) * (v - gm);
      dfPure += vals.length - 1;
    }
  }
  const dfLof = dfErr - dfPure;
  const ssLof = Math.max(0, sse - ssPure);
  let lofF: number | null = null;
  let lofP: number | null = null;
  if (dfPure > 0 && dfLof > 0 && ssPure > 1e-12) {
    const msLof = ssLof / dfLof;
    const msPure = ssPure / dfPure;
    lofF = msLof / msPure;
    lofP = fUpperPValue(lofF, dfLof, dfPure);
  }

  // Only linear and interaction terms have a 2*coef factorial effect; square terms have null effect
  const terms: RSMTermResult[] = termDefs.map((td, idx) => {
    const coef = beta[idx];
    const se = Math.sqrt(Math.max(0, msErr * XtXInv[idx][idx]));
    const tStat = se > 1e-12 ? coef / se : 0;
    const pVal = tTwoTailedPValue(tStat, dfErr);
    return {
      term: td.term,
      label: td.label,
      kind: td.kind,
      coef: roundTo(coef, 4),
      effect: td.kind === 'intercept' || td.kind === 'square' ? null : roundTo(2 * coef, 4),
      std_error: roundTo(se, 4),
      t_stat: roundTo(tStat, 3),
      p_value: roundTo(pVal, 5),
      significant: pVal < 0.05,
    };
  });

  const anova: AnovaRow[] = [
    {
      source: 'Model',
      df: dfModel,
      ss: roundTo(ssr, 4),
      ms: roundTo(msModel, 4),
      f_stat: roundTo(fStat, 3),
      p_value: roundTo(fPval, 5),
    },
    {
      source: 'Residual Error',
      df: dfErr,
      ss: roundTo(sse, 4),
      ms: roundTo(msErr, 4),
      f_stat: null,
      p_value: null,
    },
  ];
  if (dfPure > 0 && dfLof > 0) {
    anova.push(
      {
        source: '  Lack-of-Fit',
        df: dfLof,
        ss: roundTo(ssLof, 4),
        ms: roundTo(ssLof / dfLof, 4),
        f_stat: lofF !== null ? roundTo(lofF, 3) : null,
        p_value: lofP !== null ? roundTo(lofP, 5) : null,
      },
      {
        source: '  Pure Error',
        df: dfPure,
        ss: roundTo(ssPure, 4),
        ms: roundTo(ssPure / dfPure, 4),
        f_stat: null,
        p_value: null,
      }
    );
  }
  anova.push({
    source: 'Total',
    df: n - 1,
    ss: roundTo(sst, 4),
    ms: null,
    f_stat: null,
    p_value: null,
  });

  const eqParts = [`${responseName} = ${roundTo(beta[0], 3)}`];
  for (let a = 1; a < p; a++) {
    const b = roundTo(beta[a], 3);
    const sign = b >= 0 ? ' + ' : ' − ';
    eqParts.push(`${sign}${Math.abs(b)}·${termDefs[a].term}`);
  }

  const mainEffects: RSMMainEffectPoint[] = factors.map((f) => {
    const buckets = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      const lv = roundTo(validRuns[i].coded[f.id] ?? 0, 2);
      const list = buckets.get(lv) ?? [];
      list.push(y[i]);
      buckets.set(lv, list);
    }
    const sortedCoded = Array.from(buckets.keys()).sort((a, b) => a - b);
    return {
      factor_id: f.id,
      factor_name: f.name,
      levels_coded: sortedCoded,
      levels_natural: sortedCoded.map((cv) => codedToNatural(cv, f)),
      means: sortedCoded.map((cv) => {
        const arr = buckets.get(cv)!;
        return roundTo(arr.reduce((s, v) => s + v, 0) / arr.length, 3);
      }),
    };
  });

  // Experimental region inference & projected gradient optimization
  const goal: OptimizationGoal = req.goal ?? 'maximize';
  const yMinObs = Math.min(...y);
  const yMaxObs = Math.max(...y);
  const targetVal =
    req.target_value !== undefined && req.target_value !== null && Number.isFinite(req.target_value)
      ? req.target_value
      : 0.5 * (yMinObs + yMaxObs);

  const region = inferExperimentalRegion(validRuns, factors);
  const bestVec = optimizeRsmResponse({
    k,
    beta,
    termDefs,
    goal,
    targetVal,
    region,
  });

  const bestCoded: Record<string, number> = {};
  const optCodedRounded: Record<string, number> = {};
  const optNatural: Record<string, number> = {};
  for (let j = 0; j < k; j++) {
    const f = factors[j];
    bestCoded[f.id] = bestVec[j];
    optCodedRounded[f.id] = roundTo(bestVec[j], 3);
    optNatural[f.id] = codedToNatural(bestVec[j], f);
  }
  const optPred = predictCoded(bestCoded);
  const optSeMean = Math.sqrt(Math.max(0, msErr * predictVarianceFactor(bestCoded)));
  const halfCi = tCrit * optSeMean;
  const desirability = computeDesirability(optPred, goal, yMinObs, yMaxObs, targetVal);

  const optimization: RSMOptimizationResult = {
    goal,
    target_value: goal === 'target' ? roundTo(targetVal, 3) : null,
    optimal_coded: optCodedRounded,
    optimal_natural: optNatural,
    predicted_response: roundTo(optPred, 3),
    ci_low_95: roundTo(optPred - halfCi, 3),
    ci_high_95: roundTo(optPred + halfCi, 3),
    desirability: roundTo(desirability, 3),
  };

  // Build 2D/3D Response Surface Grid for selected (X, Y) factor pair
  const xFactor = factors.find((f) => f.id === req.surface_x_factor) ?? factors[0];
  const yFactor =
    factors.find((f) => f.id === req.surface_y_factor && f.id !== xFactor.id) ??
    factors.find((f) => f.id !== xFactor.id) ??
    factors[1];

  const holdCoded: Record<string, number> = { ...optCodedRounded, ...(req.hold_values ?? {}) };
  const gridN = 25;
  const xBound = region.boxBound;
  const yBound = region.boxBound;
  const surfX: number[] = [];
  const surfY: number[] = [];
  const surfZ: number[][] = [];

  for (let ix = 0; ix < gridN; ix++) {
    const cx = -xBound + (2 * xBound * ix) / (gridN - 1);
    surfX.push(codedToNatural(cx, xFactor));
  }
  for (let iy = 0; iy < gridN; iy++) {
    const cy = -yBound + (2 * yBound * iy) / (gridN - 1);
    surfY.push(codedToNatural(cy, yFactor));
    const zRow: number[] = [];
    for (let ix = 0; ix < gridN; ix++) {
      const cx = -xBound + (2 * xBound * ix) / (gridN - 1);
      const pt = { ...holdCoded, [xFactor.id]: cx, [yFactor.id]: cy };
      zRow.push(roundTo(predictCoded(pt), 3));
    }
    surfZ.push(zRow);
  }

  const profilerSlices: RSMProfileSlice[] = factors.map((f) => {
    const b = region.boxBound;
    const xs: number[] = [];
    const ys: number[] = [];
    for (let s = 0; s < 21; s++) {
      const cv = -b + (2 * b * s) / 20;
      const pt = { ...bestCoded, [f.id]: cv };
      xs.push(codedToNatural(cv, f));
      ys.push(roundTo(predictCoded(pt), 3));
    }
    return {
      factor_id: f.id,
      factor_name: f.name,
      units: f.units,
      x_natural: xs,
      y_pred: ys,
      opt_natural: optNatural[f.id],
    };
  });

  return {
    response_name: responseName,
    model_order: modelOrder,
    n_runs: n,
    r_squared: roundTo(r2, 4),
    adj_r_squared: roundTo(adjR2, 4),
    pred_r_squared: roundTo(predR2, 4),
    rmse: roundTo(rmse, 4),
    f_stat: roundTo(fStat, 3),
    f_pvalue: roundTo(fPval, 5),
    lack_of_fit_f: lofF !== null ? roundTo(lofF, 3) : null,
    lack_of_fit_p: lofP !== null ? roundTo(lofP, 5) : null,
    t_critical_05: roundTo(tCrit, 3),
    coded_equation: eqParts.join(''),
    terms,
    anova,
    actual: y.map((v) => roundTo(v, 4)),
    predicted: predicted.map((v) => roundTo(v, 4)),
    residuals: residuals.map((v) => roundTo(v, 4)),
    run_orders: validRuns.map((r) => r.run_order),
    main_effects: mainEffects,
    surface_x_id: xFactor.id,
    surface_y_id: yFactor.id,
    surface_x_natural: surfX,
    surface_y_natural: surfY,
    surface_z: surfZ,
    optimization,
    profiler_slices: profilerSlices,
  };
}
