/**
 * Phase 4: Design of Experiments (DOE) & Response Surface Methodology (RSM) engine.
 * Pure TypeScript generator for 2^k Full Factorial, 2^(k-1) Fractional Factorial,
 * Central Composite Design (Rotatable & Face-Centered), and Box-Behnken Design,
 * plus Mechanistic CSTR Pilot Simulation, QR-Conditioned Second-Order RSM OLS,
 * Lack-of-Fit ANOVA, PRESS Predicted R², 2D/3D Surface Grids, and
 * Multi-Start Projected Gradient Derringer-Suich Desirability Optimization.
 */
import {
  simulateMechanisticCstrMultiResponse,
  simulateMechanisticCstrYield,
} from './cstrSimulator.ts';
import { ValidationError } from './errors.ts';
import {
  fUpperPValue,
  invertMatrix,
  roundTo,
  SeededRandom,
  solveOlsNoInterceptQR,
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
  DOEMultiSimulateRequest,
  DOEMultiSimulateResponse,
  DOERunRow,
  DOESimulateRequest,
  DOESimulateResponse,
  MultiResponseModelSummary,
  MultiResponseRSMRequest,
  MultiResponseRSMResponse,
  MultiResponseSpec,
  OptimizationGoal,
  RSMAnalyzeRequest,
  RSMAnalyzeResponse,
  RSMMainEffectPoint,
  RSMModelOrder,
  RSMOptimizationResult,
  RSMProfileSlice,
  RSMTermResult,
} from './types.ts';

const MAX_DOE_FACTORS = 8;
const MAX_DOE_RUNS = 500;

function validateFactors(factors: DOEFactorSpec[]): void {
  if (!Array.isArray(factors) || factors.length < 2 || factors.length > MAX_DOE_FACTORS) {
    throw new ValidationError(`DOE supports between 2 and ${MAX_DOE_FACTORS} process factors.`);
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
    if (f.type === 'categorical') {
      if (!Array.isArray(f.levels) || f.levels.length < 2) {
        throw new ValidationError(`Categorical factor '${f.name}' must define at least 2 level labels.`);
      }
    } else if (!Number.isFinite(f.low) || !Number.isFinite(f.high) || f.high <= f.low) {
      throw new ValidationError(`Factor '${f.name}' must have High strictly greater than Low.`);
    }
  }
}

function codedToNatural(codedVal: number, factor: DOEFactorSpec): number {
  const center = 0.5 * (factor.low + factor.high);
  const halfSpan = 0.5 * (factor.high - factor.low);
  return roundTo(center + codedVal * halfSpan, 4);
}

// Plackett-Burman cyclic generators for N=12 (up to 11 factors) and N=20 (up to 19 factors)
const PB_GEN_12 = [1, 1, -1, 1, 1, 1, -1, -1, -1, 1, -1];
const PB_GEN_20 = [1, 1, -1, -1, 1, 1, 1, 1, -1, 1, -1, 1, -1, -1, -1, -1, 1, 1, -1];

/**
 * Paley / Jones-Nachtsheim conference matrix C_m (m x m, 0 on diagonal, ±1 off-diagonal, C^T C = (m-1)I)
 * for Definitive Screening Designs (DSD) of m = 4, 6, 8 factors (odd m uses next even m and drops extra col).
 */
function buildConferenceMatrix(mEven: number): number[][] {
  if (mEven === 4) {
    return [
      [0, 1, 1, 1],
      [1, 0, -1, 1],
      [1, 1, 0, -1],
      [1, -1, 1, 0],
    ];
  }
  if (mEven === 6) {
    // Paley construction for q = 5 (quadratic residues mod 5: {1, 4} -> +1; {2, 3} -> -1)
    const chi5 = (x: number) => {
      const r = ((x % 5) + 5) % 5;
      if (r === 0) return 0;
      return r === 1 || r === 4 ? 1 : -1;
    };
    const C: number[][] = Array.from({ length: 6 }, () => new Array<number>(6).fill(0));
    for (let i = 1; i < 6; i++) {
      C[0][i] = 1;
      C[i][0] = 1;
      for (let j = 1; j < 6; j++) {
        C[i][j] = chi5(j - i);
      }
    }
    return C;
  }
  // mEven === 8: Skew-symmetric Paley construction for q = 7 (residues mod 7: {1, 2, 4} -> +1)
  const chi7 = (x: number) => {
    const r = ((x % 7) + 7) % 7;
    if (r === 0) return 0;
    return r === 1 || r === 2 || r === 4 ? 1 : -1;
  };
  const C: number[][] = Array.from({ length: 8 }, () => new Array<number>(8).fill(0));
  for (let i = 1; i < 8; i++) {
    C[0][i] = 1;
    C[i][0] = -1;
    for (let j = 1; j < 8; j++) {
      C[i][j] = chi7(j - i);
    }
  }
  return C;
}

/**
 * Generate standard & advanced industrial DOE design matrices (2 to 8 factors):
 * Full/Fractional Factorial, CCD (Rotatable/Face), Box-Behnken,
 * Plackett-Burman, Definitive Screening Design (DSD), and Simplex Mixture Design.
 */
export function generateDoeDesign(req: DOEGenerateRequest): DOEGenerateResponse {
  validateFactors(req.factors);
  const factors = req.factors;
  const k = factors.length;

  const designType = req.design_type;
  const nCenter = Math.max(0, Math.min(10, Math.round(req.center_points ?? 3)));
  const nBlocks = Math.max(1, Math.min(4, Math.round(req.blocks ?? 1)));
  const rawPoints: Array<{ point_type: 'Corner' | 'Axial' | 'Center'; vec: number[] }> = [];
  let alpha = 1.0;

  if (designType === 'full_factorial') {
    if (k > 6) {
      throw new ValidationError('2^k Full Factorial is capped at 6 factors (64 runs); use Fractional Factorial, Plackett-Burman, or DSD for 7–8 factors.');
    }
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
      throw new ValidationError('Fractional factorial 2^(k-p) requires at least 3 factors.');
    }
    // Resolution IV/V fractional generators: 2^(k-1) for k<=5, 2^(6-2)=16 for k=6, 2^(7-3)=16 for k=7, 2^(8-4)=16 for k=8
    const baseK = k <= 5 ? k - 1 : 4;
    const nCorners = 1 << baseK;
    for (let mask = 0; mask < nCorners; mask++) {
      const base: number[] = Array.from({ length: baseK }, (_, j) => ((mask >> j) & 1 ? 1 : -1));
      const vec: number[] = [...base];
      if (k <= 5) {
        vec.push(base.reduce<number>((acc, v) => acc * v, 1));
      } else {
        // Resolution IV generators for 16-run designs (A,B,C,D base)
        const [a, b, c, d] = base;
        if (k >= 5) vec.push(a * b * c);
        if (k >= 6) vec.push(b * c * d);
        if (k >= 7) vec.push(a * c * d);
        if (k >= 8) vec.push(a * b * d);
      }
      rawPoints.push({ point_type: 'Corner', vec: vec.slice(0, k) });
    }
    for (let c = 0; c < nCenter; c++) {
      rawPoints.push({ point_type: 'Center', vec: new Array<number>(k).fill(0) });
    }
  } else if (designType === 'ccd_rotatable' || designType === 'ccd_face') {
    if (k > 6) {
      throw new ValidationError('CCD supports up to 6 factors (use Definitive Screening Design for 7–8 factor quadratic screening).');
    }
    const baseK = k <= 5 ? k : 5; // half-fraction core for 6-factor CCD (32 + 12 + c)
    const nCorners = 1 << baseK;
    alpha = designType === 'ccd_rotatable' ? roundTo(Math.pow(nCorners, 0.25), 4) : 1.0;
    for (let mask = 0; mask < nCorners; mask++) {
      const base: number[] = Array.from({ length: baseK }, (_, j) => ((mask >> j) & 1 ? 1 : -1));
      const vec: number[] = k <= 5 ? base : [...base, base.reduce<number>((acc, v) => acc * v, 1)];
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
    if (k < 3 || k > 7) {
      throw new ValidationError('Box-Behnken Design requires 3 to 7 factors.');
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
  } else if (designType === 'plackett_burman') {
    if (k < 3) {
      throw new ValidationError('Plackett-Burman screening requires at least 3 factors.');
    }
    const gen = k <= 11 ? PB_GEN_12 : PB_GEN_20;
    const L = gen.length;
    for (let row = 0; row < L; row++) {
      const vec: number[] = [];
      for (let col = 0; col < k; col++) {
        vec.push(gen[(col + row) % L]);
      }
      rawPoints.push({ point_type: 'Corner', vec });
    }
    // Final all-minus row completes orthogonality (N = L + 1 = 12 or 20)
    rawPoints.push({ point_type: 'Corner', vec: new Array<number>(k).fill(-1) });
    for (let c = 0; c < nCenter; c++) {
      rawPoints.push({ point_type: 'Center', vec: new Array<number>(k).fill(0) });
    }
  } else if (designType === 'definitive_screening') {
    if (k < 3 || k > 8) {
      throw new ValidationError('Definitive Screening Design (DSD) supports 3 to 8 factors.');
    }
    const mEven = k <= 4 ? 4 : k <= 6 ? 6 : 8;
    const C = buildConferenceMatrix(mEven);
    // Fold-over pairs (+row, -row) guarantee main effects orthogonal to all 2FI & quadratic terms!
    for (let i = 0; i < mEven; i++) {
      const posRow = C[i].slice(0, k);
      const negRow = posRow.map((v) => (v === 0 ? 0 : -v));
      rawPoints.push({ point_type: 'Corner', vec: posRow });
      rawPoints.push({ point_type: 'Corner', vec: negRow });
    }
    const cCount = Math.max(1, nCenter);
    for (let c = 0; c < cCount; c++) {
      rawPoints.push({ point_type: 'Center', vec: new Array<number>(k).fill(0) });
    }
  } else if (designType === 'mixture_simplex') {
    if (k < 3 || k > 5) {
      throw new ValidationError('Simplex-Centroid Mixture Design supports 3 to 5 mixture components (summing to 100%).');
    }
    // Pure vertices (1,0,...,0)
    for (let i = 0; i < k; i++) {
      const vec = new Array<number>(k).fill(0);
      vec[i] = 1;
      rawPoints.push({ point_type: 'Corner', vec });
    }
    // Binary midpoints (0.5, 0.5, 0, ...)
    for (let i = 0; i < k; i++) {
      for (let j = i + 1; j < k; j++) {
        const vec = new Array<number>(k).fill(0);
        vec[i] = 0.5;
        vec[j] = 0.5;
        rawPoints.push({ point_type: 'Axial', vec });
      }
    }
    // Ternary centroids (1/3, 1/3, 1/3) and axial check blends
    if (k === 3) {
      // Axial check blends (2/3, 1/6, 1/6) for lack-of-fit estimation
      for (let i = 0; i < 3; i++) {
        const vec = [1 / 6, 1 / 6, 1 / 6];
        vec[i] = 2 / 3;
        rawPoints.push({ point_type: 'Axial', vec });
      }
    } else if (k >= 4) {
      for (let i = 0; i < k; i++) {
        for (let j = i + 1; j < k; j++) {
          for (let l = j + 1; l < k; l++) {
            const vec = new Array<number>(k).fill(0);
            vec[i] = 1 / 3;
            vec[j] = 1 / 3;
            vec[l] = 1 / 3;
            rawPoints.push({ point_type: 'Axial', vec });
          }
        }
      }
    }
    // Overall centroid (1/k, ..., 1/k) replicated nCenter times
    const cCount = Math.max(1, nCenter);
    for (let c = 0; c < cCount; c++) {
      rawPoints.push({ point_type: 'Center', vec: new Array<number>(k).fill(1 / k) });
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
    const categorical: Record<string, string> = {};
    let hasCat = false;
    for (let j = 0; j < k; j++) {
      const f = factors[j];
      const cv = roundTo(pt.vec[j], 4);
      if (designType === 'mixture_simplex') {
        // Store mixture proportion in [0, 1] directly in coded & scale to [low, high] in natural
        coded[f.id] = cv;
        natural[f.id] = roundTo(f.low + cv * (f.high - f.low), 4);
      } else if (f.type === 'categorical' && f.levels && f.levels.length >= 2) {
        hasCat = true;
        const binCoded = cv >= 0 ? 1 : -1;
        coded[f.id] = binCoded;
        natural[f.id] = binCoded;
        categorical[f.id] = binCoded < 0 ? f.levels[0] : f.levels[1];
      } else {
        coded[f.id] = cv;
        natural[f.id] = codedToNatural(cv, f);
      }
    }
    return {
      std_order: idx + 1,
      run_order: order[idx],
      point_type: pt.point_type,
      ...(nBlocks > 1 ? { block: (idx % nBlocks) + 1 } : {}),
      coded,
      natural,
      ...(hasCat ? { categorical } : {}),
      response: null,
    };
  });

  if (req.randomize) {
    runs.sort((a, b) => a.run_order - b.run_order);
  }

  const supportsQuadratic =
    designType === 'ccd_rotatable' ||
    designType === 'ccd_face' ||
    designType === 'box_behnken' ||
    designType === 'definitive_screening' ||
    designType === 'mixture_simplex';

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

function codedToNaturalForDesign(
  codedVal: number,
  factor: DOEFactorSpec,
  isMixture: boolean
): number {
  if (isMixture) {
    return roundTo(factor.low + codedVal * (factor.high - factor.low), 4);
  }
  return codedToNatural(codedVal, factor);
}

/**
 * Detect whether a DOE run matrix is a Simplex Mixture Design
 * (k >= 3 components, each in [0, 1], with row sums ~= 1).
 */
function isSimplexMixtureDesign(
  validRuns: DOERunRow[],
  factors: DOEFactorSpec[]
): boolean {
  if (factors.length < 3 || validRuns.length < factors.length) return false;
  for (const r of validRuns) {
    let sum = 0;
    for (const f of factors) {
      const v = r.coded[f.id] ?? 0;
      if (v < -1e-3 || v > 1 + 1e-3) return false;
      sum += v;
    }
    if (Math.abs(sum - 1) > 0.02) return false;
  }
  return true;
}

/**
 * Scheffé canonical mixture model terms (no intercept, no pure squares x_i^2):
 *  - Linear: sum_i b_i * x_i
 *  - Quadratic / 2FI: sum_i b_i * x_i + sum_{i<j} b_ij * x_i * x_j
 */
function buildScheffeModelTerms(factors: DOEFactorSpec[], order: RSMModelOrder): TermDef[] {
  const terms: TermDef[] = [];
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

/**
 * Exact Euclidean projection onto the probability simplex { u >= 0 : sum(u) = 1 }
 * (Duchi et al., 2008).
 */
function projectToSimplex(x: number[]): number[] {
  const k = x.length;
  const sorted = x.slice().sort((a, b) => b - a);
  let cumSum = 0;
  let rho = 0;
  for (let i = 0; i < k; i++) {
    cumSum += sorted[i];
    const t = (cumSum - 1) / (i + 1);
    if (sorted[i] - t > 0) {
      rho = i;
    }
  }
  let sumRho = 0;
  for (let i = 0; i <= rho; i++) sumRho += sorted[i];
  const theta = (sumRho - 1) / (rho + 1);
  return x.map((v) => Math.max(0, v - theta));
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

  // Quadratic (square) terms (continuous factors only — binary categorical ±1 squared is constant 1)
  if (order === 'quadratic') {
    for (let i = 0; i < factors.length; i++) {
      const f = factors[i];
      if (f.type === 'categorical') continue;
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
  kind: 'spherical' | 'box_behnken' | 'cuboidal' | 'simplex';
  radius: number;
  boxBound: number;
}

/**
 * Infer the true experimental region from the design points:
 *  - Simplex Mixture (x_j >= 0, sum x_j = 1): Probability simplex
 *  - Rotatable CCD (axial points beyond ±1): Spherical ball ||x||_2 <= alpha (no artificial 1.5 clip)
 *  - Box-Behnken (k >= 3, edge midpoints with ||x|| <= sqrt(2) and at least one zero coord per run):
 *      Intersection of ball ||x||_2 <= sqrt(2) and cube [-1, 1]^k (never extrapolates to cube corners)
 *  - Face-Centered CCD / Factorials: Cuboidal hypercube [-boxBound, boxBound]^k
 */
function inferExperimentalRegion(
  validRuns: DOERunRow[],
  factors: DOEFactorSpec[]
): ExperimentalRegion {
  if (isSimplexMixtureDesign(validRuns, factors)) {
    return {
      kind: 'simplex',
      radius: 1.0,
      boxBound: 1.0,
    };
  }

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
 * Check whether a coded factor vector lies inside the inferred experimental region
 * (prevents spherical CCD / Box-Behnken surface grids from extrapolating to corners).
 */
function isInsideRegion(x: number[], region: ExperimentalRegion, tol = 1e-6): boolean {
  const k = x.length;
  if (region.kind === 'simplex') {
    let sum = 0;
    for (let j = 0; j < k; j++) {
      if (x[j] < -tol || x[j] > 1 + tol) return false;
      sum += x[j];
    }
    return Math.abs(sum - 1) <= 1e-3;
  }
  if (region.kind === 'cuboidal') {
    for (let j = 0; j < k; j++) {
      if (Math.abs(x[j]) > region.boxBound + tol) return false;
    }
    return true;
  }
  let normSq = 0;
  for (let j = 0; j < k; j++) {
    if (region.kind === 'box_behnken' && Math.abs(x[j]) > region.boxBound + tol) {
      return false;
    }
    normSq += x[j] * x[j];
  }
  return Math.sqrt(normSq) <= region.radius + tol;
}

/**
 * Detect fractional-factorial defining relations (Resolution III / IV) and
 * produce a human-readable aliasing / confounding warning.
 */
function detectAliasingNote(
  validRuns: DOERunRow[],
  factors: DOEFactorSpec[],
  requestedOrder: RSMModelOrder | undefined,
  fittedOrder: RSMModelOrder
): string | undefined {
  const k = factors.length;
  if (k >= 3) {
    const cornerSigns = new Map<string, number>();
    let hasAxial = false;
    for (const r of validRuns) {
      let allUnit = true;
      let nonZero = 0;
      const keyParts: string[] = [];
      let prod = 1;
      for (const f of factors) {
        const v = r.coded[f.id] ?? 0;
        if (Math.abs(v) > 1e-3) nonZero++;
        if (Math.abs(Math.abs(v) - 1) > 0.05) {
          allUnit = false;
        } else {
          const s = v >= 0 ? 1 : -1;
          prod *= s;
          keyParts.push(s > 0 ? '+' : '-');
        }
      }
      if (nonZero === 1) hasAxial = true;
      if (allUnit) {
        cornerSigns.set(keyParts.join(''), prod);
      }
    }

    const fullCorners = 1 << k;
    if (!hasAxial && cornerSigns.size > 0 && cornerSigns.size <= fullCorners / 2) {
      const signs = new Set(cornerSigns.values());
      if (signs.size === 1) {
        const signChar = signs.has(1) ? '+' : '−';
        const word = factors.map((f) => f.id).join('');
        if (k === 3) {
          const [a, b, c] = factors.map((f) => f.id);
          return `Resolution III fractional factorial (2^(3−1), defining relation I = ${signChar}${word}): Main effects are aliased with two-factor interactions (${a} = ${signChar}${b}${c}, ${b} = ${signChar}${a}${c}, ${c} = ${signChar}${a}${b}). Augment to a full factorial or CCD before interpreting interactions.`;
        }
        if (k === 4) {
          const [a, b, c, d] = factors.map((f) => f.id);
          return `Resolution IV fractional factorial (2^(4−1), defining relation I = ${signChar}${word}): Main effects are clear of 2FI, but two-factor interactions are confounded in pairs (${a}${b} = ${signChar}${c}${d}, ${a}${c} = ${signChar}${b}${d}, ${a}${d} = ${signChar}${b}${c}).`;
        }
      }
    }
  }

  if (requestedOrder && requestedOrder !== fittedOrder) {
    return `Requested '${requestedOrder}' model was stepped down to '${fittedOrder}' because the experimental design lacks estimable degrees of freedom or has aliased/collinear higher-order terms.`;
  }
  return undefined;
}

/**
 * Exact Euclidean projection onto the inferred experimental region:
 *  - simplex: exact Euclidean projection onto { u >= 0, sum(u) = 1 }
 *  - cuboidal: clamp each coordinate to [-boxBound, boxBound]
 *  - spherical: radial scale onto ||x||_2 <= radius
 *  - box_behnken: exact KKT projection onto B_2(radius) ∩ [-1, 1]^k via Lagrange bisection
 */
function projectToRegion(x: number[], region: ExperimentalRegion): number[] {
  if (region.kind === 'simplex') {
    return projectToSimplex(x);
  }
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
 * using the exact analytical gradient of the fitted RSM quadratic or Scheffé mixture model.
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
  const hasIntercept = termDefs[0]?.kind === 'intercept';
  const b0 = hasIntercept ? beta[0] : 0;
  const bVec = new Array<number>(k).fill(0);
  const BMat: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  for (let t = hasIntercept ? 1 : 0; t < termDefs.length; t++) {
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
  const starts: number[][] = [];
  if (region.kind === 'simplex') {
    starts.push(new Array<number>(k).fill(1 / k));
    for (let i = 0; i < k; i++) {
      const v = new Array<number>(k).fill(0);
      v[i] = 1;
      starts.push(v);
    }
    for (let i = 0; i < k; i++) {
      for (let j = i + 1; j < k; j++) {
        const v = new Array<number>(k).fill(0);
        v[i] = 0.5;
        v[j] = 0.5;
        starts.push(v);
      }
    }
  } else {
    starts.push(new Array<number>(k).fill(0));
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

    // 3. Deterministic seeds inside feasible region: exact coarse grid for k <= 4,
    //    stratified Latin Hypercube Sampling (LHS) for k >= 5 to avoid exponential 5^8 blowup.
    const gridBound = region.boxBound;
    const gridCandidates: Array<{ x: number[]; obj: number }> = [];
    if (k <= 4) {
      const gridSteps = k <= 2 ? 9 : k === 3 ? 7 : 5;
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
    } else {
      const nLhs = 512;
      const rng = new SeededRandom(1337 + k * 97);
      const perms: number[][] = Array.from({ length: k }, () => {
        const idx = Array.from({ length: nLhs }, (_, i) => i);
        rng.shuffle(idx);
        return idx;
      });
      for (let i = 0; i < nLhs; i++) {
        const pt = new Array<number>(k);
        for (let d = 0; d < k; d++) {
          const u = (perms[d][i] + rng.next()) / nLhs;
          pt[d] = -gridBound + 2 * gridBound * u;
        }
        const proj = projectToRegion(pt, region);
        gridCandidates.push({ x: proj, obj: evalObj(proj) });
      }
      // Also evaluate axial poles ±gridBound along every axis
      for (let d = 0; d < k; d++) {
        for (const sgn of [-1, 1]) {
          const ax = new Array<number>(k).fill(0);
          ax[d] = sgn * gridBound;
          const proj = projectToRegion(ax, region);
          gridCandidates.push({ x: proj, obj: evalObj(proj) });
        }
      }
    }
    gridCandidates.sort((a, b) => b.obj - a.obj);
    for (let i = 0; i < Math.min(8, gridCandidates.length); i++) {
      starts.push(gridCandidates[i].x);
    }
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
  const isMixture = isSimplexMixtureDesign(validRuns, factors);

  let modelOrder: RSMModelOrder = 'linear';
  let termDefs: TermDef[] = [];
  let olsResult: ReturnType<typeof solveOlsQR> | null = null;

  for (const ord of candidateOrders) {
    const defs = isMixture ? buildScheffeModelTerms(factors, ord) : buildModelTerms(factors, ord);
    const pCand = defs.length;
    if (n <= pCand) continue;

    try {
      const ols = isMixture
        ? solveOlsNoInterceptQR(
            codedVecs.map((xv) => defs.map((t) => t.evalVec(xv))),
            y,
            1e-6
          )
        : solveOlsQR(
            codedVecs.map((xv) => defs.slice(1).map((t) => t.evalVec(xv))),
            y,
            1e-6
          );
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
    return (isMixture ? termDefs : termDefs.slice(1)).map((t) => t.evalVec(xv));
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

  // Only linear and interaction terms in two-level coded RSM have a 2*coef factorial effect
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
      effect: isMixture || td.kind === 'intercept' || td.kind === 'square' ? null : roundTo(2 * coef, 4),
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

  const eqParts = isMixture
    ? [`${responseName} = ${roundTo(beta[0], 3)}·${termDefs[0].term}`]
    : [`${responseName} = ${roundTo(beta[0], 3)}`];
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
      levels_natural: sortedCoded.map((cv) => codedToNaturalForDesign(cv, f, isMixture)),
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
    optNatural[f.id] = codedToNaturalForDesign(bestVec[j], f, isMixture);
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

  if (isMixture) {
    const otherFactors = factors.filter((f) => f.id !== xFactor.id && f.id !== yFactor.id);
    const otherHoldSum = otherFactors.reduce((acc, f) => acc + Math.max(0, holdCoded[f.id] ?? 0), 0);

    for (let ix = 0; ix < gridN; ix++) {
      const cx = ix / (gridN - 1);
      surfX.push(codedToNaturalForDesign(cx, xFactor, true));
    }
    for (let iy = 0; iy < gridN; iy++) {
      const cy = iy / (gridN - 1);
      surfY.push(codedToNaturalForDesign(cy, yFactor, true));
      const zRow: number[] = [];
      for (let ix = 0; ix < gridN; ix++) {
        const cx = ix / (gridN - 1);
        const rem = 1 - cx - cy;
        if (rem < -1e-6) {
          zRow.push(null as unknown as number);
          continue;
        }
        const remClamped = Math.max(0, rem);
        const pt: Record<string, number> = { [xFactor.id]: cx, [yFactor.id]: cy };
        for (const ofac of otherFactors) {
          pt[ofac.id] =
            otherHoldSum > 1e-9
              ? remClamped * (Math.max(0, holdCoded[ofac.id] ?? 0) / otherHoldSum)
              : remClamped / otherFactors.length;
        }
        zRow.push(roundTo(predictCoded(pt), 3));
      }
      surfZ.push(zRow);
    }
  } else {
    for (let ix = 0; ix < gridN; ix++) {
      const cx = -xBound + (2 * xBound * ix) / (gridN - 1);
      surfX.push(codedToNaturalForDesign(cx, xFactor, false));
    }
    for (let iy = 0; iy < gridN; iy++) {
      const cy = -yBound + (2 * yBound * iy) / (gridN - 1);
      surfY.push(codedToNaturalForDesign(cy, yFactor, false));
      const zRow: number[] = [];
      for (let ix = 0; ix < gridN; ix++) {
        const cx = -xBound + (2 * xBound * ix) / (gridN - 1);
        const pt = { ...holdCoded, [xFactor.id]: cx, [yFactor.id]: cy };
        const ptVec = factors.map((f) => pt[f.id] ?? 0);
        if (!isInsideRegion(ptVec, region)) {
          zRow.push(null as unknown as number);
        } else {
          zRow.push(roundTo(predictCoded(pt), 3));
        }
      }
      surfZ.push(zRow);
    }
  }

  const profilerSlices: RSMProfileSlice[] = factors.map((f, fIdx) => {
    const xs: number[] = [];
    const ys: number[] = [];
    if (isMixture) {
      let otherSum = 0;
      for (let j = 0; j < k; j++) {
        if (j !== fIdx) otherSum += Math.max(0, bestVec[j]);
      }
      for (let s = 0; s < 21; s++) {
        const cv = s / 20;
        const rem = 1 - cv;
        const pt: Record<string, number> = { [f.id]: cv };
        for (let j = 0; j < k; j++) {
          if (j === fIdx) continue;
          pt[factors[j].id] =
            otherSum > 1e-9 ? rem * (Math.max(0, bestVec[j]) / otherSum) : rem / (k - 1);
        }
        xs.push(codedToNaturalForDesign(cv, f, true));
        ys.push(roundTo(predictCoded(pt), 3));
      }
    } else {
      let sliceBound = region.boxBound;
      if (region.kind === 'spherical' || region.kind === 'box_behnken') {
        let otherSq = 0;
        for (let j = 0; j < k; j++) {
          if (j !== fIdx) otherSq += bestVec[j] * bestVec[j];
        }
        const radialLimit = Math.sqrt(Math.max(0, region.radius * region.radius - otherSq));
        sliceBound = Math.min(region.boxBound, radialLimit);
      }
      for (let s = 0; s < 21; s++) {
        const cv = -sliceBound + (2 * sliceBound * s) / 20;
        const pt = { ...bestCoded, [f.id]: cv };
        xs.push(codedToNaturalForDesign(cv, f, false));
        ys.push(roundTo(predictCoded(pt), 3));
      }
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

  const aliasingNote = isMixture
    ? undefined
    : detectAliasingNote(validRuns, factors, req.model_order, modelOrder);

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
    ...(aliasingNote ? { aliasing_note: aliasingNote } : {}),
  };
}

/**
 * P1-1: Multi-Response Mechanistic CSTR Simulator (Yield %, Impurity %, Cooling Duty kW).
 */
export function simulateMultiResponsePilot(
  req: DOEMultiSimulateRequest
): DOEMultiSimulateResponse {
  validateFactors(req.factors);
  if (!Array.isArray(req.runs) || req.runs.length === 0 || req.runs.length > MAX_DOE_RUNS) {
    throw new ValidationError(`DOE simulation requires between 1 and ${MAX_DOE_RUNS} runs.`);
  }

  const rng = new SeededRandom(req.seed ?? 216);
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

    const sim = simulateMechanisticCstrMultiResponse({
      tempK,
      feedFlowLMin,
      thirdNatural,
      thirdKind,
      fourthNatural,
    });

    const yieldObs = roundTo(
      Math.max(0, Math.min(100, sim.yield_pct + rng.normal(0, noiseStd))),
      3
    );
    const impurityObs = roundTo(
      Math.max(0, Math.min(100, sim.impurity_pct + rng.normal(0, noiseStd * 0.25))),
      3
    );
    const dutyObs = roundTo(
      Math.max(5, sim.cooling_duty_kw + rng.normal(0, noiseStd * 2.5)),
      2
    );

    return {
      ...run,
      response: yieldObs,
      responses: {
        ...(run.responses ?? {}),
        yield_pct: yieldObs,
        impurity_pct: impurityObs,
        cooling_duty_kw: dutyObs,
      },
    };
  });

  const responseSpecs: MultiResponseSpec[] = [
    {
      id: 'yield_pct',
      name: 'Product Yield',
      units: '%',
      goal: 'maximize',
      lower: 76,
      upper: 94,
      target: null,
      weight: 1.5,
      shape_s: 1.0,
      shape_t: 1.0,
    },
    {
      id: 'impurity_pct',
      name: 'Byproduct Impurity',
      units: '%',
      goal: 'minimize',
      lower: 0.5,
      upper: 6.0,
      target: null,
      weight: 1.2,
      shape_s: 1.0,
      shape_t: 1.0,
    },
    {
      id: 'cooling_duty_kw',
      name: 'Cooling Duty',
      units: 'kW',
      goal: 'minimize',
      lower: 140,
      upper: 480,
      target: null,
      weight: 1.0,
      shape_s: 1.0,
      shape_t: 1.0,
    },
  ];

  return {
    runs: populated,
    response_specs: responseSpecs,
  };
}

/**
 * Exact Derringer & Suich (1980) individual desirability function d_i(y) in [0, 1].
 */
export function computeIndividualDesirability(y: number, spec: MultiResponseSpec): number {
  if (!Number.isFinite(y)) return 0;
  const lo = spec.lower;
  const hi = spec.upper;
  const span = Math.max(hi - lo, 1e-12);
  const s = Math.max(0.1, spec.shape_s ?? 1.0);
  const t = Math.max(0.1, spec.shape_t ?? 1.0);

  if (spec.goal === 'maximize') {
    if (y <= lo) return 0;
    if (y >= hi) return 1;
    return Math.pow((y - lo) / span, s);
  }
  if (spec.goal === 'minimize') {
    if (y >= hi) return 0;
    if (y <= lo) return 1;
    return Math.pow((hi - y) / span, s);
  }

  // Target goal
  const target =
    spec.target !== null && spec.target !== undefined && Number.isFinite(spec.target)
      ? Math.max(lo + 1e-9, Math.min(hi - 1e-9, spec.target))
      : 0.5 * (lo + hi);
  if (y <= lo || y >= hi) return 0;
  if (y <= target) {
    return Math.pow((y - lo) / Math.max(target - lo, 1e-12), s);
  }
  return Math.pow((hi - y) / Math.max(hi - target, 1e-12), t);
}

/**
 * Weighted geometric mean Derringer-Suich composite desirability:
 *   D = (prod_i d_i^{w_i})^(1 / sum_i w_i)
 * Returns 0 cleanly whenever any individual response violates its constraint (d_i <= 0).
 */
export function computeCompositeDesirability(dVals: number[], weights: number[]): number {
  if (dVals.length === 0 || dVals.length !== weights.length) return 0;
  let wSum = 0;
  let logSum = 0;
  for (let i = 0; i < dVals.length; i++) {
    const d = dVals[i];
    if (!Number.isFinite(d) || d <= 0) return 0;
    const w = Math.max(1e-6, Number.isFinite(weights[i]) ? weights[i] : 1.0);
    wSum += w;
    logSum += w * Math.log(Math.min(1, d));
  }
  if (wSum <= 0) return 0;
  return Math.exp(logSum / wSum);
}

function normalizedConstraintViolation(y: number, spec: MultiResponseSpec): number {
  const span = Math.max(spec.upper - spec.lower, 1e-6);
  if (spec.goal === 'maximize') {
    return y < spec.lower ? (spec.lower - y) / span : 0;
  }
  if (spec.goal === 'minimize') {
    return y > spec.upper ? (y - spec.upper) / span : 0;
  }
  if (y < spec.lower) return (spec.lower - y) / span;
  if (y > spec.upper) return (y - spec.upper) / span;
  return 0;
}

interface FittedMultiModel {
  spec: MultiResponseSpec;
  rsm: RSMAnalyzeResponse;
  termDefs: TermDef[];
  ols: ReturnType<typeof solveOlsQR>;
  msErr: number;
  tCrit: number;
  predictVec: (x: number[]) => number;
  varianceFactorVec: (x: number[]) => number;
}

/**
 * P1-1: Multi-Response RSM Analyzer & Derringer-Suich Composite Desirability Optimizer
 * with Overlaid Sweet-Spot Contour Grid and Infeasible Region Detection.
 */
export function analyzeMultiResponseRsm(
  req: MultiResponseRSMRequest
): MultiResponseRSMResponse {
  validateFactors(req.factors);
  if (!Array.isArray(req.runs) || req.runs.length === 0 || req.runs.length > MAX_DOE_RUNS) {
    throw new ValidationError(`Multi-response RSM requires between 4 and ${MAX_DOE_RUNS} runs.`);
  }
  if (!Array.isArray(req.responses) || req.responses.length < 2 || req.responses.length > 4) {
    throw new ValidationError('Multi-response RSM requires between 2 and 4 response specifications.');
  }

  const factors = req.factors;
  const k = factors.length;
  const fittedModels: FittedMultiModel[] = [];

  for (let rIdx = 0; rIdx < req.responses.length; rIdx++) {
    const spec = req.responses[rIdx];
    if (!Number.isFinite(spec.lower) || !Number.isFinite(spec.upper) || spec.upper <= spec.lower) {
      throw new ValidationError(`Response '${spec.name}' must have upper bound strictly greater than lower bound.`);
    }

    const mappedRuns: DOERunRow[] = req.runs.map((run) => {
      const val =
        run.responses && spec.id in run.responses
          ? run.responses[spec.id]
          : rIdx === 0
            ? run.response
            : null;
      return {
        ...run,
        response: val !== undefined ? val : null,
      };
    });

    // Reuse existing validated single-response RSM analyzer for exact parity
    const rsm = analyzeRsmModel({
      factors,
      runs: mappedRuns,
      response_name: spec.name,
      model_order: req.model_order ?? 'quadratic',
      goal: spec.goal,
      target_value: spec.target ?? null,
      surface_x_factor: req.surface_x_factor,
      surface_y_factor: req.surface_y_factor,
      hold_values: req.hold_values,
    });

    // Rebuild QR predictor handle matching the selected order for fast grid/optimizer evaluation
    const validRuns = mappedRuns.filter(
      (r) => r.response !== null && r.response !== undefined && Number.isFinite(Number(r.response))
    );
    const runIsMixture = isSimplexMixtureDesign(validRuns, factors);
    const termDefs = runIsMixture
      ? buildScheffeModelTerms(factors, rsm.model_order)
      : buildModelTerms(factors, rsm.model_order);
    const codedVecs = validRuns.map((r) => factors.map((f) => r.coded[f.id] ?? 0));
    const yVec = validRuns.map((r) => Number(r.response));
    const ols = runIsMixture
      ? solveOlsNoInterceptQR(
          codedVecs.map((xv) => termDefs.map((td) => td.evalVec(xv))),
          yVec,
          1e-6
        )
      : solveOlsQR(
          codedVecs.map((xv) => termDefs.slice(1).map((td) => td.evalVec(xv))),
          yVec,
          1e-6
        );
    const dfErr = Math.max(1, validRuns.length - termDefs.length);
    const sse = ols.residuals.reduce((acc, e) => acc + e * e, 0);
    const msErr = sse / dfErr;
    const tCrit = tCritical(0.05, dfErr);

    fittedModels.push({
      spec,
      rsm,
      termDefs,
      ols,
      msErr,
      tCrit,
      predictVec: (x: number[]) =>
        ols.predict((runIsMixture ? termDefs : termDefs.slice(1)).map((td) => td.evalVec(x))),
      varianceFactorVec: (x: number[]) =>
        ols.predictVarianceFactor(
          (runIsMixture ? termDefs : termDefs.slice(1)).map((td) => td.evalVec(x))
        ),
    });
  }

  const region = inferExperimentalRegion(req.runs, factors);
  const isMixture = region.kind === 'simplex';
  const weights = fittedModels.map((m) => Math.max(1e-6, m.spec.weight ?? 1.0));

  const evalComposite = (x: number[]): { D: number; dVals: number[]; preds: number[]; violation: number } => {
    const preds = fittedModels.map((m) => m.predictVec(x));
    const dVals = fittedModels.map((m, idx) => computeIndividualDesirability(preds[idx], m.spec));
    const D = computeCompositeDesirability(dVals, weights);
    let violation = 0;
    for (let idx = 0; idx < fittedModels.length; idx++) {
      const v = normalizedConstraintViolation(preds[idx], fittedModels[idx].spec);
      violation += weights[idx] * v * v;
    }
    return { D, dVals, preds, violation };
  };

  // Multi-start deterministic grid + individual response optima seeds
  const seeds: Array<{ x: number[]; D: number; violation: number }> = [];
  const pushSeed = (rawX: number[]) => {
    const x = projectToRegion(rawX, region);
    const res = evalComposite(x);
    seeds.push({ x, D: res.D, violation: res.violation });
  };

  pushSeed(isMixture ? new Array<number>(k).fill(1 / k) : new Array<number>(k).fill(0));
  for (const m of fittedModels) {
    pushSeed(factors.map((f) => m.rsm.optimization.optimal_coded[f.id] ?? 0));
  }

  const bound = region.boxBound;
  const cur = new Array<number>(k).fill(0);
  if (isMixture) {
    for (let i = 0; i < k; i++) {
      const v = new Array<number>(k).fill(0);
      v[i] = 1;
      pushSeed(v);
      for (let j = i + 1; j < k; j++) {
        const edge = new Array<number>(k).fill(0);
        edge[i] = 0.5;
        edge[j] = 0.5;
        pushSeed(edge);
      }
    }
    const mixSteps = k <= 3 ? 10 : k === 4 ? 6 : 4;
    const walkMix = (dim: number, remaining: number) => {
      if (dim === k - 1) {
        cur[dim] = remaining;
        pushSeed(cur);
        return;
      }
      for (let s = 0; s <= mixSteps; s++) {
        const val = (remaining * s) / mixSteps;
        cur[dim] = val;
        walkMix(dim + 1, remaining - val);
      }
    };
    walkMix(0, 1);
  } else if (k <= 4) {
    const gridSteps = k <= 2 ? 19 : k === 3 ? 11 : 5;
    const walk = (dim: number) => {
      if (dim === k) {
        pushSeed(cur);
        return;
      }
      for (let s = 0; s < gridSteps; s++) {
        cur[dim] = -bound + (2 * bound * s) / (gridSteps - 1);
        walk(dim + 1);
      }
    };
    walk(0);
  } else {
    // Deterministic 1,024-point Latin Hypercube Sampling for 5–8 factors (eliminates 7^8 = 5.76M OOM)
    const nLhs = 1024;
    const rng = new SeededRandom(9001 + k * 131);
    const perms: number[][] = Array.from({ length: k }, () => {
      const idx = Array.from({ length: nLhs }, (_, i) => i);
      rng.shuffle(idx);
      return idx;
    });
    for (let i = 0; i < nLhs; i++) {
      const pt = new Array<number>(k);
      for (let d = 0; d < k; d++) {
        const u = (perms[d][i] + rng.next()) / nLhs;
        pt[d] = -bound + 2 * bound * u;
      }
      pushSeed(pt);
    }
    for (let d = 0; d < k; d++) {
      for (const sgn of [-1, 1]) {
        const ax = new Array<number>(k).fill(0);
        ax[d] = sgn * bound;
        pushSeed(ax);
      }
    }
  }

  // Rank seeds: feasible points by highest D first, otherwise by lowest constraint violation
  const compareScore = (a: { D: number; violation: number }, b: { D: number; violation: number }) => {
    if (a.D > 0 || b.D > 0) return b.D - a.D;
    return a.violation - b.violation;
  };
  seeds.sort(compareScore);

  // Hooke-Jeeves style coordinate pattern search from top 10 distinct seeds (handles non-smooth D=0 boundary cleanly)
  const topSeeds = seeds.slice(0, 10);
  let bestX = topSeeds[0].x.slice();
  let bestEval = evalComposite(bestX);

  const isBetter = (
    cand: { D: number; violation: number },
    ref: { D: number; violation: number }
  ): boolean => {
    if (cand.D > ref.D + 1e-12) return true;
    if (ref.D === 0 && cand.D === 0 && cand.violation < ref.violation - 1e-12) return true;
    return false;
  };

  for (const seed of topSeeds) {
    let x = seed.x.slice();
    let curEval = evalComposite(x);
    let step = 0.25 * region.radius;

    while (step >= 1e-5) {
      let improved = false;
      for (let dim = 0; dim < k; dim++) {
        for (const dir of [1, -1]) {
          const trial = x.slice();
          trial[dim] += dir * step;
          const proj = projectToRegion(trial, region);
          const trialEval = evalComposite(proj);
          if (isBetter(trialEval, curEval)) {
            x = proj;
            curEval = trialEval;
            improved = true;
          }
        }
      }
      if (!improved) {
        step *= 0.5;
      }
    }

    if (isBetter(curEval, bestEval)) {
      bestX = x.slice();
      bestEval = curEval;
    }
  }

  const feasible = bestEval.D > 1e-9;
  const optCoded: Record<string, number> = {};
  const optNatural: Record<string, number> = {};
  for (let j = 0; j < k; j++) {
    optCoded[factors[j].id] = roundTo(bestX[j], 3);
    optNatural[factors[j].id] = codedToNaturalForDesign(bestX[j], factors[j], isMixture);
  }

  let feasibilityMessage: string | null = null;
  if (!feasible) {
    const conflicts: string[] = [];
    for (let idx = 0; idx < fittedModels.length; idx++) {
      const m = fittedModels[idx];
      const pred = bestEval.preds[idx];
      if (m.spec.goal === 'maximize' && pred <= m.spec.lower) {
        conflicts.push(`${m.spec.name} predicted ${roundTo(pred, 2)} (lower bound ${m.spec.lower})`);
      } else if (m.spec.goal === 'minimize' && pred >= m.spec.upper) {
        conflicts.push(`${m.spec.name} predicted ${roundTo(pred, 2)} (upper bound ${m.spec.upper})`);
      } else if (m.spec.goal === 'target' && (pred <= m.spec.lower || pred >= m.spec.upper)) {
        conflicts.push(
          `${m.spec.name} predicted ${roundTo(pred, 2)} (allowed [${m.spec.lower}, ${m.spec.upper}])`
        );
      }
    }
    feasibilityMessage =
      conflicts.length > 0
        ? `No operating point inside the experimental region satisfies all response constraints simultaneously (composite D = 0). Tightest conflicts at minimum-violation point: ${conflicts.join('; ')}. Relax one or more bounds or adjust factor ranges.`
        : 'No operating point inside the experimental region achieved positive composite desirability (D = 0). Relax response bounds to open a feasible sweet-spot window.';
  }

  const models: MultiResponseModelSummary[] = fittedModels.map((m, idx) => {
    const pred = bestEval.preds[idx];
    const seMean = Math.sqrt(Math.max(0, m.msErr * m.varianceFactorVec(bestX)));
    const halfCi = m.tCrit * seMean;
    return {
      response_id: m.spec.id,
      response_name: m.spec.name,
      units: m.spec.units ?? '',
      goal: m.spec.goal,
      lower: m.spec.lower,
      upper: m.spec.upper,
      target: m.spec.target ?? null,
      weight: roundTo(weights[idx], 3),
      model_order: m.rsm.model_order,
      n_runs: m.rsm.n_runs,
      r_squared: m.rsm.r_squared,
      adj_r_squared: m.rsm.adj_r_squared,
      pred_r_squared: m.rsm.pred_r_squared,
      rmse: m.rsm.rmse,
      f_stat: m.rsm.f_stat,
      f_pvalue: m.rsm.f_pvalue,
      lack_of_fit_p: m.rsm.lack_of_fit_p,
      coded_equation: m.rsm.coded_equation,
      terms: m.rsm.terms,
      anova: m.rsm.anova,
      predicted_at_optimum: roundTo(pred, 3),
      ci_low_95: roundTo(pred - halfCi, 3),
      ci_high_95: roundTo(pred + halfCi, 3),
      individual_desirability: roundTo(bestEval.dVals[idx], 4),
    };
  });

  // Build 25x25 Overlaid Sweet-Spot Contour Grids
  const xFactor = factors.find((f) => f.id === req.surface_x_factor) ?? factors[0];
  const yFactor =
    factors.find((f) => f.id === req.surface_y_factor && f.id !== xFactor.id) ??
    factors.find((f) => f.id !== xFactor.id) ??
    factors[1];
  const xIdx = factors.findIndex((f) => f.id === xFactor.id);
  const yIdx = factors.findIndex((f) => f.id === yFactor.id);

  const holdVec = factors.map((f, j) =>
    req.hold_values && Number.isFinite(req.hold_values[f.id]) ? req.hold_values[f.id] : bestX[j]
  );

  const gridN = 25;
  const surfX: number[] = [];
  const surfY: number[] = [];
  const desirabilityGrid: number[][] = [];
  const feasibleMask: boolean[][] = [];
  const responseGrids: Record<string, number[][]> = {};
  for (const m of fittedModels) responseGrids[m.spec.id] = [];

  for (let ix = 0; ix < gridN; ix++) {
    const cx = isMixture ? ix / (gridN - 1) : -bound + (2 * bound * ix) / (gridN - 1);
    surfX.push(codedToNaturalForDesign(cx, xFactor, isMixture));
  }

  const otherIndices = factors
    .map((_, idx) => idx)
    .filter((idx) => idx !== xIdx && idx !== yIdx);
  const otherHoldSum = otherIndices.reduce((acc, idx) => acc + Math.max(0, holdVec[idx]), 0);

  let feasibleCells = 0;
  let inRegionCells = 0;
  for (let iy = 0; iy < gridN; iy++) {
    const cy = isMixture ? iy / (gridN - 1) : -bound + (2 * bound * iy) / (gridN - 1);
    surfY.push(codedToNaturalForDesign(cy, yFactor, isMixture));
    const dRow: number[] = [];
    const fRow: boolean[] = [];
    const respRows: Record<string, number[]> = {};
    for (const m of fittedModels) respRows[m.spec.id] = [];

    for (let ix = 0; ix < gridN; ix++) {
      const cx = isMixture ? ix / (gridN - 1) : -bound + (2 * bound * ix) / (gridN - 1);
      const pt = holdVec.slice();
      pt[xIdx] = cx;
      pt[yIdx] = cy;

      let inRegion: boolean;
      if (isMixture) {
        const rem = 1 - cx - cy;
        if (rem < -1e-6) {
          inRegion = false;
        } else {
          const remClamped = Math.max(0, rem);
          for (const oIdx of otherIndices) {
            pt[oIdx] =
              otherHoldSum > 1e-9
                ? remClamped * (Math.max(0, holdVec[oIdx]) / otherHoldSum)
                : remClamped / otherIndices.length;
          }
          inRegion = true;
        }
      } else {
        inRegion = isInsideRegion(pt, region);
      }

      if (!inRegion) {
        dRow.push(0);
        fRow.push(false);
        for (const m of fittedModels) {
          respRows[m.spec.id].push(null as unknown as number);
        }
        continue;
      }
      inRegionCells++;
      const ev = evalComposite(pt);
      const isCellFeasible = ev.D > 1e-9;
      if (isCellFeasible) feasibleCells++;
      dRow.push(roundTo(ev.D, 4));
      fRow.push(isCellFeasible);
      for (let mIdx = 0; mIdx < fittedModels.length; mIdx++) {
        respRows[fittedModels[mIdx].spec.id].push(roundTo(ev.preds[mIdx], 3));
      }
    }

    desirabilityGrid.push(dRow);
    feasibleMask.push(fRow);
    for (const m of fittedModels) {
      responseGrids[m.spec.id].push(respRows[m.spec.id]);
    }
  }

  return {
    feasible,
    feasibility_message: feasibilityMessage,
    composite_desirability: roundTo(bestEval.D, 4),
    optimal_coded: optCoded,
    optimal_natural: optNatural,
    models,
    surface_x_id: xFactor.id,
    surface_y_id: yFactor.id,
    surface_x_natural: surfX,
    surface_y_natural: surfY,
    desirability_grid: desirabilityGrid,
    feasible_mask: feasibleMask,
    feasible_fraction: inRegionCells > 0 ? roundTo(feasibleCells / inRegionCells, 4) : 0,
    response_grids: responseGrids,
  };
}
