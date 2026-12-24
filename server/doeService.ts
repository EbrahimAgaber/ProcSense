/**
 * Phase 4: Design of Experiments (DOE) & Response Surface Methodology (RSM) engine.
 * Pure TypeScript generator for 2^k Full Factorial, 2^(k-1) Fractional Factorial,
 * Central Composite Design (Rotatable & Face-Centered), and Box-Behnken Design,
 * plus Second-Order RSM OLS, Lack-of-Fit ANOVA, PRESS Predicted R², 2D/3D Surface
 * Grids, and Derringer-Suich Desirability Optimization.
 */
import {
  fUpperPValue,
  invertMatrix,
  roundTo,
  SeededRandom,
  tCritical,
  tTwoTailedPValue,
} from './mathStats.ts';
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

function codedToNatural(codedVal: number, factor: DOEFactorSpec): number {
  const center = 0.5 * (factor.low + factor.high);
  const halfSpan = 0.5 * (factor.high - factor.low);
  return roundTo(center + codedVal * halfSpan, 4);
}

/**
 * Generate standard industrial DOE design matrix (2 to 4 factors).
 */
export function generateDoeDesign(req: DOEGenerateRequest): DOEGenerateResponse {
  const factors = req.factors;
  const k = factors.length;
  if (k < 2 || k > 4) {
    throw new Error('DOE supports between 2 and 4 continuous process factors.');
  }
  for (const f of factors) {
    if (!Number.isFinite(f.low) || !Number.isFinite(f.high) || f.high <= f.low) {
      throw new Error(`Factor '${f.name}' must have High strictly greater than Low.`);
    }
  }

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
      throw new Error('Fractional factorial 2^(k-1) requires at least 3 factors.');
    }
    const baseK = k - 1;
    const nCorners = 1 << baseK;
    for (let mask = 0; mask < nCorners; mask++) {
      const base = Array.from({ length: baseK }, (_, j) => ((mask >> j) & 1 ? 1 : -1));
      // Defining relation: last factor = product of first (k-1) factors (highest resolution)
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
      throw new Error('Box-Behnken Design requires at least 3 factors.');
    }
    // Pairwise 2^2 factorials on all (i, j) pairs with remaining factors at 0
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

/**
 * Simulate realistic exothermic CSTR pilot-plant yield (%) responses across any DOE design.
 * Exhibits genuine optimum curvature (Arrhenius activation vs. side-reaction degradation
 * and residence-time / cooling-duty interactions) plus small lab measurement noise.
 */
export function simulatePilotResponses(req: DOESimulateRequest): DOESimulateResponse {
  const rng = new SeededRandom(req.seed ?? 108);
  const noiseStd = Math.max(0, req.noise_std ?? 0.55);
  const fIds = req.factors.map((f) => f.id);

  const populated: DOERunRow[] = req.runs.map((run) => {
    const x0 = run.coded[fIds[0]] ?? 0; // e.g., Reactor Temp
    const x1 = run.coded[fIds[1]] ?? 0; // e.g., Feed Flow (residence time)
    const x2 = fIds[2] ? run.coded[fIds[2]] ?? 0 : 0; // e.g., Coolant Flow
    const x3 = fIds[3] ? run.coded[fIds[3]] ?? 0 : 0; // Optional 4th factor

    // Smooth nonlinear chemical yield ridge peaking near (x0 ≈ +0.42, x1 ≈ -0.35, x2 ≈ +0.28)
    const yTrue =
      88.4 +
      4.1 * x0 -
      2.8 * x1 +
      2.2 * x2 +
      1.1 * x3 -
      4.8 * x0 * x0 -
      3.1 * x1 * x1 -
      2.4 * x2 * x2 -
      1.2 * x3 * x3 +
      2.35 * x0 * x2 -
      1.45 * x0 * x1 +
      0.85 * x1 * x2;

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
  evalRow: (coded: Record<string, number>) => number;
}

function buildModelTerms(factors: DOEFactorSpec[], order: RSMModelOrder): TermDef[] {
  const terms: TermDef[] = [
    {
      term: 'Intercept',
      label: 'Constant',
      kind: 'intercept',
      evalRow: () => 1,
    },
  ];

  // Linear terms
  for (const f of factors) {
    terms.push({
      term: f.id,
      label: f.name,
      kind: 'linear',
      evalRow: (c) => c[f.id] ?? 0,
    });
  }

  // Quadratic (square) terms
  if (order === 'quadratic') {
    for (const f of factors) {
      terms.push({
        term: `${f.id}²`,
        label: `${f.name} × ${f.name}`,
        kind: 'square',
        evalRow: (c) => {
          const v = c[f.id] ?? 0;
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
        terms.push({
          term: `${fi.id}·${fj.id}`,
          label: `${fi.name} × ${fj.name}`,
          kind: 'interaction',
          evalRow: (c) => (c[fi.id] ?? 0) * (c[fj.id] ?? 0),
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
  // Target goal — expand bounds if targetVal lies outside observed [yMin, yMax]
  const margin = Math.max(0.1 * span, 1e-3);
  const lowBound = targetVal <= yMin ? targetVal - margin : yMin;
  const highBound = targetVal >= yMax ? targetVal + margin : yMax;
  if (y <= lowBound || y >= highBound) return 0;
  if (y <= targetVal) {
    return (y - lowBound) / Math.max(targetVal - lowBound, 1e-6);
  }
  return (highBound - y) / Math.max(highBound - targetVal, 1e-6);
}

/**
 * Fit RSM OLS model, compute Lack-of-Fit ANOVA, PRESS Predicted R², Main Effects,
 * 2D/3D Response Surface Grid, and Derringer-Suich Desirability Optimum.
 */
export function analyzeRsmModel(req: RSMAnalyzeRequest): RSMAnalyzeResponse {
  const factors = req.factors;
  const k = factors.length;
  if (k < 2) {
    throw new Error('At least 2 factors are required for DOE/RSM analysis');
  }
  const responseName = req.response_name?.trim() || 'Response (Y)';
  const validRuns = req.runs.filter(
    (r) => r.response !== null && r.response !== undefined && Number.isFinite(Number(r.response))
  );

  if (validRuns.length < k + 2) {
    throw new Error(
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

  let modelOrder: RSMModelOrder = 'linear';
  let termDefs: TermDef[] = [];
  let Z: number[][] = [];
  let ZtZInv: number[][] = [];
  let Zty: number[] = [];
  let fitted = false;

  for (const ord of candidateOrders) {
    const defs = buildModelTerms(factors, ord);
    const pCand = defs.length;
    if (n <= pCand) continue;

    const Zcand: number[][] = validRuns.map((r) => defs.map((t) => t.evalRow(r.coded)));
    const ZtZ: number[][] = Array.from({ length: pCand }, () => new Array<number>(pCand).fill(0));
    const ZtyCand: number[] = new Array<number>(pCand).fill(0);
    for (let i = 0; i < n; i++) {
      for (let a = 0; a < pCand; a++) {
        ZtyCand[a] += Zcand[i][a] * y[i];
        for (let b = a; b < pCand; b++) {
          ZtZ[a][b] += Zcand[i][a] * Zcand[i][b];
        }
      }
    }
    for (let a = 0; a < pCand; a++) {
      for (let b = 0; b < a; b++) ZtZ[a][b] = ZtZ[b][a];
    }

    try {
      const inv = invertMatrix(ZtZ);
      const wellConditioned = inv.every(
        (row, idx) => Number.isFinite(row[idx]) && row[idx] > 0 && row[idx] < 1e5
      );
      if (wellConditioned) {
        modelOrder = ord;
        termDefs = defs;
        Z = Zcand;
        ZtZInv = inv;
        Zty = ZtyCand;
        fitted = true;
        break;
      }
    } catch {
      // Singular / collinear design matrix for this order — step down to lower order
    }
  }

  if (!fitted) {
    throw new Error(
      `Design matrix is singular or has too few runs (${n}) to fit even a linear RSM model.`
    );
  }

  const p = termDefs.length;
  const beta: number[] = Array.from({ length: p }, (_, a) => {
    let s = 0;
    for (let b = 0; b < p; b++) s += ZtZInv[a][b] * Zty[b];
    return s;
  });

  const predictCoded = (coded: Record<string, number>): number => {
    let yhat = 0;
    for (let a = 0; a < p; a++) yhat += beta[a] * termDefs[a].evalRow(coded);
    return yhat;
  };

  const predictVarianceFactor = (coded: Record<string, number>): number => {
    const row = termDefs.map((t) => t.evalRow(coded));
    let q = 0;
    for (let a = 0; a < p; a++) {
      let tmp = 0;
      for (let b = 0; b < p; b++) tmp += ZtZInv[a][b] * row[b];
      q += row[a] * tmp;
    }
    return Math.max(0, q);
  };

  const yMean = y.reduce((s, v) => s + v, 0) / n;
  const predicted: number[] = [];
  const residuals: number[] = [];
  let sse = 0;
  let sst = 0;
  let press = 0;

  for (let i = 0; i < n; i++) {
    let yhat = 0;
    for (let a = 0; a < p; a++) yhat += beta[a] * Z[i][a];
    const res = y[i] - yhat;
    predicted.push(yhat);
    residuals.push(res);
    sse += res * res;
    sst += (y[i] - yMean) * (y[i] - yMean);

    // Hat diagonal h_ii = z_i' (Z'Z)^-1 z_i for exact PRESS statistic
    let hii = 0;
    for (let a = 0; a < p; a++) {
      let tmp = 0;
      for (let b = 0; b < p; b++) tmp += ZtZInv[a][b] * Z[i][b];
      hii += Z[i][a] * tmp;
    }
    const denom = Math.max(1 - hii, 1e-4);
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
  const isPerfectFit = msErr <= 1e-12 && msModel > 1e-12;
  const fStat = msErr > 1e-12 ? msModel / msErr : isPerfectFit ? 1e6 : 0;
  const fPval = isPerfectFit ? 0 : fUpperPValue(fStat, dfModel, dfErr);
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

  // Group SS contributions (Type III / partial F approximation for Linear / Square / 2FI)
  const terms: RSMTermResult[] = termDefs.map((td, idx) => {
    const coef = beta[idx];
    const se = Math.sqrt(Math.max(0, msErr * ZtZInv[idx][idx]));
    let tStat: number;
    let pVal: number;
    if (se > 1e-12) {
      tStat = coef / se;
      pVal = tTwoTailedPValue(tStat, dfErr);
    } else if (Math.abs(coef) > 1e-12) {
      tStat = Math.sign(coef) * 1e6;
      pVal = 0;
    } else {
      tStat = 0;
      pVal = 1;
    }
    return {
      term: td.term,
      label: td.label,
      kind: td.kind,
      coef: roundTo(coef, 4),
      effect: td.kind === 'intercept' ? null : roundTo(2 * coef, 4),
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

  // Coded equation string
  const eqParts = [`${responseName} = ${roundTo(beta[0], 3)}`];
  for (let a = 1; a < p; a++) {
    const b = roundTo(beta[a], 3);
    const sign = b >= 0 ? ' + ' : ' − ';
    eqParts.push(`${sign}${Math.abs(b)}·${termDefs[a].term}`);
  }

  // Main effects across observed coded levels per factor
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

  // Derringer-Suich Desirability Optimization within coded region [-bound, +bound]
  const goal: OptimizationGoal = req.goal ?? 'maximize';
  const yMinObs = Math.min(...y);
  const yMaxObs = Math.max(...y);
  const targetVal =
    req.target_value !== undefined && req.target_value !== null && Number.isFinite(req.target_value)
      ? req.target_value
      : 0.5 * (yMinObs + yMaxObs);

  // Determine design coded radius per factor without arbitrary 1.5 clamp
  const bounds: Record<string, number> = {};
  let maxDesignAbs = 1.0;
  for (const f of factors) {
    let maxAbs = 1.0;
    for (const r of validRuns) {
      const a = Math.abs(r.coded[f.id] ?? 0);
      if (a > maxAbs) maxAbs = a;
    }
    bounds[f.id] = maxAbs;
    if (maxAbs > maxDesignAbs) maxDesignAbs = maxAbs;
  }

  // Constrain optimization to spherical experimental region ||x|| <= maxDesignAbs when axial points exist
  const useSphericalRegion = maxDesignAbs > 1.01;
  const isInsideRegion = (coded: Record<string, number>): boolean => {
    if (!useSphericalRegion) return true;
    let normSq = 0;
    for (const f of factors) {
      const v = coded[f.id] ?? 0;
      normSq += v * v;
    }
    return normSq <= maxDesignAbs * maxDesignAbs + 1e-9;
  };

  const evalObjective = (coded: Record<string, number>): number => {
    const yhat = predictCoded(coded);
    if (goal === 'maximize') return yhat;
    if (goal === 'minimize') return -yhat;
    return -Math.abs(yhat - targetVal);
  };

  // Coarse grid search + coordinate refinement (deterministic, fast for k <= 4)
  let bestCoded: Record<string, number> = {};
  for (const f of factors) bestCoded[f.id] = 0;
  let bestObj = evalObjective(bestCoded);

  const gridSteps = k <= 2 ? 15 : k === 3 ? 9 : 5;
  const searchRecursive = (dim: number, current: Record<string, number>) => {
    if (dim === k) {
      if (!isInsideRegion(current)) return;
      const val = evalObjective(current);
      if (val > bestObj) {
        bestObj = val;
        bestCoded = { ...current };
      }
      return;
    }
    const f = factors[dim];
    const b = bounds[f.id];
    for (let s = 0; s < gridSteps; s++) {
      current[f.id] = -b + (2 * b * s) / (gridSteps - 1);
      searchRecursive(dim + 1, current);
    }
  };
  searchRecursive(0, {});

  // Fine coordinate-ascent + pairwise diagonal polish around best grid candidate
  // Pairwise diagonal (±step, ±step) steps allow accurate convergence along rotated interaction ridges.
  let stepSize = 0.25;
  for (let iter = 0; iter < 60; iter++) {
    if (stepSize < 1e-5) break;
    let improved = false;

    // 1. Axis-aligned coordinate steps
    for (const f of factors) {
      const b = bounds[f.id];
      const baseVal = bestCoded[f.id];
      for (const delta of [-stepSize, stepSize]) {
        const candVal = Math.max(-b, Math.min(b, baseVal + delta));
        const cand = { ...bestCoded, [f.id]: candVal };
        if (!isInsideRegion(cand)) continue;
        const obj = evalObjective(cand);
        if (obj > bestObj + 1e-9) {
          bestObj = obj;
          bestCoded = cand;
          improved = true;
        }
      }
    }

    // 2. Pairwise diagonal steps (±stepSize, ±stepSize) for rotated interaction ridges
    for (let i = 0; i < k; i++) {
      const fi = factors[i];
      const bi = bounds[fi.id];
      for (let j = i + 1; j < k; j++) {
        const fj = factors[j];
        const bj = bounds[fj.id];
        const baseI = bestCoded[fi.id];
        const baseJ = bestCoded[fj.id];
        for (const di of [-stepSize, stepSize]) {
          for (const dj of [-stepSize, stepSize]) {
            const candI = Math.max(-bi, Math.min(bi, baseI + di));
            const candJ = Math.max(-bj, Math.min(bj, baseJ + dj));
            const cand = { ...bestCoded, [fi.id]: candI, [fj.id]: candJ };
            if (!isInsideRegion(cand)) continue;
            const obj = evalObjective(cand);
            if (obj > bestObj + 1e-9) {
              bestObj = obj;
              bestCoded = cand;
              improved = true;
            }
          }
        }
      }
    }

    if (!improved) stepSize *= 0.5;
  }

  const optCodedRounded: Record<string, number> = {};
  const optNatural: Record<string, number> = {};
  for (const f of factors) {
    optCodedRounded[f.id] = roundTo(bestCoded[f.id], 3);
    optNatural[f.id] = codedToNatural(bestCoded[f.id], f);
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
  const xFactor =
    factors.find((f) => f.id === req.surface_x_factor) ?? factors[0];
  const yFactor =
    factors.find((f) => f.id === req.surface_y_factor && f.id !== xFactor.id) ??
    factors.find((f) => f.id !== xFactor.id) ??
    factors[1];

  const holdCoded: Record<string, number> = { ...optCodedRounded, ...(req.hold_values ?? {}) };
  const gridN = 25;
  const xBound = bounds[xFactor.id];
  const yBound = bounds[yFactor.id];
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

  // Prediction Profiler sensitivity slices around the optimal operating point
  const profilerSlices: RSMProfileSlice[] = factors.map((f) => {
    const b = bounds[f.id];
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

  const requestedOrder: RSMModelOrder = req.model_order ?? 'quadratic';
  const hasAxial = validRuns.some((r) => r.point_type === 'Axial');
  const uniqueCornerSet = new Set<string>();
  for (const r of validRuns) {
    if (r.point_type === 'Corner') {
      uniqueCornerSet.add(factors.map((f) => roundTo(r.coded[f.id] ?? 0, 3)).join('|'));
    }
  }
  const uniqueCorners = uniqueCornerSet.size;
  const isFractionalDesign = !hasAxial && uniqueCorners > 0 && uniqueCorners < (1 << k);

  let aliasingNote: string | undefined;
  if (isFractionalDesign) {
    const resLabel =
      k === 3
        ? 'Resolution III (main effects aliased with 2-factor interactions, e.g., A = B·C)'
        : k === 4
          ? 'Resolution IV (2-factor interactions aliased with each other, e.g., A·B = C·D)'
          : `fractional design (${uniqueCorners} of ${1 << k} factorial corners)`;
    aliasingNote =
      modelOrder !== requestedOrder
        ? `Fractional/aliased design detected — ${resLabel}. Model automatically stepped down from '${requestedOrder}' to '${modelOrder}' because aliased columns or insufficient runs prevent unconfounded higher-order estimation.`
        : `Fractional/aliased design detected — ${resLabel}. Interpret estimated effects with confounding structure in mind or augment with fold-over/axial runs.`;
  } else if (modelOrder !== requestedOrder) {
    aliasingNote = `Model automatically stepped down from '${requestedOrder}' to '${modelOrder}' because the design (${n} runs) lacks the axial/3-level support or degrees of freedom required to estimate higher-order terms without aliasing.`;
  }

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
