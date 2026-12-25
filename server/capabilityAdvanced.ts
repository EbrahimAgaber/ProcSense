/**
 * Phase 2A: Minitab/JMP-Grade Individual Distribution Identification (IDI),
 * Parametric Non-Normal Capability (Weibull, Lognormal, Gamma, Exponential),
 * Z-Bench, and Exact/Asymptotic 95% Capability Confidence Intervals.
 */

import {
  chi2Critical,
  normCdf,
  normInv,
  regGammaP,
  roundTo,
} from './mathStats.ts';

export type DistributionName = 'Normal' | 'Lognormal' | 'Weibull' | 'Gamma' | 'Exponential';

export interface DistributionFitResult {
  distribution: DistributionName;
  parameters: Record<string, number>;
  ad_statistic: number;
  log_likelihood: number;
  aic: number;
  pp: number | null;
  ppk: number | null;
  ppm_expected: number;
  z_bench: number | null;
  is_best_fit: boolean;
}

export interface CapabilityConfidenceIntervals {
  alpha: number;
  cp: [number, number] | null;
  cpk: [number, number] | null;
  pp: [number, number] | null;
  ppk: [number, number] | null;
}

function logGammaApprox(z: number): number {
  // Lanczos approximation (g=7, n=9) accurate to ~1e-15
  const p = [
    0.99999999999980993,
    676.5203681218851,
    -1259.1392167224028,
    771.32342877765313,
    -176.61502916214059,
    12.507343278686905,
    -0.13857109526572012,
    9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGammaApprox(1 - z);
  }
  const zz = z - 1;
  let x = p[0];
  for (let i = 1; i < p.length; i++) {
    x += p[i] / (zz + i);
  }
  const t = zz + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (zz + 0.5) * Math.log(t) - t + Math.log(x);
}

function digamma(x: number): number {
  let res = 0;
  let v = x;
  while (v < 7) {
    res -= 1 / v;
    v += 1;
  }
  const inv = 1 / v;
  const inv2 = inv * inv;
  res +=
    Math.log(v) -
    0.5 * inv -
    inv2 * (1 / 12 - inv2 * (1 / 120 - inv2 * (1 / 252 - inv2 / 240)));
  return res;
}

function trigamma(x: number): number {
  let res = 0;
  let v = x;
  while (v < 7) {
    res += 1 / (v * v);
    v += 1;
  }
  const inv = 1 / v;
  const inv2 = inv * inv;
  res += inv + 0.5 * inv2 + inv * inv2 * (1 / 6 - inv2 * (1 / 30 - inv2 * (1 / 42 - inv2 / 30)));
  return res;
}

function computeUniversalAD(sorted: number[], cdf: (x: number) => number): number {
  const n = sorted.length;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const f1 = Math.max(1e-15, Math.min(1 - 1e-15, cdf(sorted[i])));
    const f2 = Math.max(1e-15, Math.min(1 - 1e-15, cdf(sorted[n - 1 - i])));
    sum += (2 * (i + 1) - 1) * (Math.log(f1) + Math.log(1 - f2));
  }
  return Math.max(0, -n - sum / n);
}

function gammaQuantile(p: number, shape: number, scale: number): number {
  if (p <= 0) return 0;
  if (p >= 1) return Infinity;
  // Bracket upper bound via mean + k*std
  const mean = shape * scale;
  const std = Math.sqrt(shape) * scale;
  let lo = 0;
  let hi = Math.max(mean + 12 * std, scale * 2);
  while (regGammaP(shape, hi / scale) < p && hi < 1e12) {
    hi *= 2;
  }
  for (let iter = 0; iter < 65; iter++) {
    const mid = 0.5 * (lo + hi);
    if (regGammaP(shape, mid / scale) < p) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/**
 * 2-Parameter Weibull MLE (for strictly positive observations).
 */
export function fitWeibull2PMLE(values: number[]): { shape: number; scale: number; logLik: number } {
  const n = values.length;
  const logX = values.map((v) => Math.log(v));
  const meanLogX = logX.reduce((s, v) => s + v, 0) / n;

  // Profile score g(beta) = 1/beta + meanLogX - sum(x^beta * ln x)/sum(x^beta) = 0
  const score = (beta: number): number => {
    // Shift log-exponents by max for overflow safety
    let maxE = -Infinity;
    const exps = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const e = beta * logX[i];
      exps[i] = e;
      if (e > maxE) maxE = e;
    }
    let sumW = 0;
    let sumWL = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.exp(exps[i] - maxE);
      sumW += w;
      sumWL += w * logX[i];
    }
    return 1 / beta + meanLogX - sumWL / Math.max(sumW, 1e-300);
  };

  // Bracket root strictly (g is monotone decreasing in beta)
  let lo = 0.05;
  let hi = 2.0;
  while (score(lo) < 0 && lo > 1e-4) lo *= 0.5;
  while (score(hi) > 0 && hi < 500) hi *= 2;

  for (let iter = 0; iter < 60; iter++) {
    const mid = 0.5 * (lo + hi);
    if (score(mid) > 0) lo = mid;
    else hi = mid;
  }
  const shape = Math.max(1e-3, 0.5 * (lo + hi));
  // Compute scale using log-sum-exp for overflow immunity
  let maxE = -Infinity;
  for (let i = 0; i < n; i++) {
    const e = shape * logX[i];
    if (e > maxE) maxE = e;
  }
  let sumW = 0;
  for (let i = 0; i < n; i++) {
    sumW += Math.exp(shape * logX[i] - maxE);
  }
  const logScale = (maxE + Math.log(sumW / n)) / shape;
  const scale = Math.exp(logScale);

  let logLik = 0;
  for (let i = 0; i < n; i++) {
    const z = values[i] / scale;
    logLik += Math.log(shape) - shape * logScale + (shape - 1) * logX[i] - Math.pow(z, shape);
  }
  return { shape, scale, logLik };
}

/**
 * 2-Parameter Gamma MLE (Minka initialization + Newton-Raphson on digamma equation).
 */
export function fitGammaMLE(values: number[]): { shape: number; scale: number; logLik: number } {
  const n = values.length;
  const mean = values.reduce((s, v) => s + v, 0) / n;
  const meanLog = values.reduce((s, v) => s + Math.log(v), 0) / n;
  const s = Math.max(1e-9, Math.log(mean) - meanLog);
  let k = (3 - s + Math.sqrt((s - 3) * (s - 3) + 24 * s)) / (12 * s);
  k = Math.max(1e-3, Math.min(1000, k));
  for (let iter = 0; iter < 25; iter++) {
    const f = Math.log(k) - digamma(k) - s;
    const fp = 1 / k - trigamma(k);
    if (Math.abs(fp) < 1e-15) break;
    const nextK = k - f / fp;
    if (nextK <= 0 || !Number.isFinite(nextK)) break;
    if (Math.abs(nextK - k) < 1e-10 * k) {
      k = nextK;
      break;
    }
    k = nextK;
  }
  const scale = mean / k;
  const lgK = logGammaApprox(k);
  let logLik = 0;
  for (let i = 0; i < n; i++) {
    logLik += (k - 1) * Math.log(values[i]) - values[i] / scale - k * Math.log(scale) - lgK;
  }
  return { shape: k, scale, logLik };
}

function evalParametricCapability(
  cdf: (x: number) => number,
  quantile: (p: number) => number,
  hasLsl: boolean,
  lsl: number,
  hasUsl: boolean,
  usl: number
): { pp: number | null; ppk: number | null; ppmExpected: number; zBench: number | null } {
  const qLo = quantile(0.00135);
  const q50 = quantile(0.5);
  const qHi = quantile(0.99865);
  const span = qHi - qLo;
  const upper = qHi - q50;
  const lower = q50 - qLo;

  const pp = hasLsl && hasUsl && span > 1e-12 ? roundTo((usl - lsl) / span, 3) : null;
  const ppu = hasUsl && upper > 1e-12 ? (usl - q50) / upper : null;
  const ppl = hasLsl && lower > 1e-12 ? (q50 - lsl) / lower : null;
  const ppk =
    hasLsl && hasUsl
      ? ppu !== null && ppl !== null
        ? roundTo(Math.min(ppu, ppl), 3)
        : null
      : hasUsl
        ? ppu !== null
          ? roundTo(ppu, 3)
          : null
        : ppl !== null
          ? roundTo(ppl, 3)
          : null;

  const pBelow = hasLsl ? Math.max(0, Math.min(1, cdf(lsl))) : 0;
  const pAbove = hasUsl ? Math.max(0, Math.min(1, 1 - cdf(usl))) : 0;
  const pDefect = Math.max(0, Math.min(1, pBelow + pAbove));
  const ppmExpected = roundTo(pDefect * 1e6, 1);
  const clampedDefect = Math.max(1e-15, Math.min(1 - 1e-15, pDefect));
  const zBench = roundTo(normInv(1 - clampedDefect), 3);

  return { pp, ppk, ppmExpected, zBench };
}

/**
 * Run Minitab-style Individual Distribution Identification (Normal, Lognormal, Weibull, Gamma, Exponential)
 * with AIC ranking, universal Anderson-Darling A², and parametric non-normal capability indices.
 */
export function runDistributionIdentification(params: {
  values: number[];
  hasLsl: boolean;
  lsl: number;
  hasUsl: boolean;
  usl: number;
}): DistributionFitResult[] {
  const { values, hasLsl, lsl, hasUsl, usl } = params;
  const n = values.length;
  if (n < 5) return [];

  const sorted = [...values].sort((a, b) => a - b);
  const mean = sorted.reduce((s, v) => s + v, 0) / n;
  let sse = 0;
  for (const v of sorted) sse += (v - mean) * (v - mean);
  const stdMle = Math.max(Math.sqrt(sse / n), 1e-12);
  const stdSample = Math.max(Math.sqrt(sse / (n - 1)), 1e-12);

  const results: DistributionFitResult[] = [];

  // 1. Normal
  {
    const cdf = (x: number) => normCdf((x - mean) / stdSample);
    const quant = (p: number) => mean + stdSample * normInv(p);
    const ad = computeUniversalAD(sorted, cdf);
    const logLik = -0.5 * n * Math.log(2 * Math.PI * stdMle * stdMle) - 0.5 * n;
    const cap = evalParametricCapability(cdf, quant, hasLsl, lsl, hasUsl, usl);
    results.push({
      distribution: 'Normal',
      parameters: { mean: roundTo(mean, 4), std: roundTo(stdSample, 4) },
      ad_statistic: roundTo(ad, 4),
      log_likelihood: roundTo(logLik, 2),
      aic: roundTo(4 - 2 * logLik, 2),
      pp: cap.pp,
      ppk: cap.ppk,
      ppm_expected: cap.ppmExpected,
      z_bench: cap.zBench,
      is_best_fit: false,
    });
  }

  // Strictly positive distributions (Lognormal, Weibull, Gamma, Exponential)
  if (sorted[0] > 0) {
    // 2. Lognormal
    const logVals = sorted.map((v) => Math.log(v));
    const muL = logVals.reduce((s, v) => s + v, 0) / n;
    let sseL = 0;
    for (const lv of logVals) sseL += (lv - muL) * (lv - muL);
    const sigL = Math.max(Math.sqrt(sseL / n), 1e-12);
    const sumLog = logVals.reduce((s, v) => s + v, 0);
    const logLikLN = -0.5 * n * Math.log(2 * Math.PI * sigL * sigL) - 0.5 * n - sumLog;
    const cdfLN = (x: number) => (x <= 0 ? 0 : normCdf((Math.log(x) - muL) / sigL));
    const quantLN = (p: number) => Math.exp(muL + sigL * normInv(p));
    const capLN = evalParametricCapability(cdfLN, quantLN, hasLsl, lsl, hasUsl, usl);
    results.push({
      distribution: 'Lognormal',
      parameters: { location: roundTo(muL, 4), scale: roundTo(sigL, 4) },
      ad_statistic: roundTo(computeUniversalAD(sorted, cdfLN), 4),
      log_likelihood: roundTo(logLikLN, 2),
      aic: roundTo(4 - 2 * logLikLN, 2),
      pp: capLN.pp,
      ppk: capLN.ppk,
      ppm_expected: capLN.ppmExpected,
      z_bench: capLN.zBench,
      is_best_fit: false,
    });

    // 3. 2-Parameter Weibull
    try {
      const wb = fitWeibull2PMLE(sorted);
      const cdfW = (x: number) => (x <= 0 ? 0 : 1 - Math.exp(-Math.pow(x / wb.scale, wb.shape)));
      const quantW = (p: number) => wb.scale * Math.pow(-Math.log(1 - p), 1 / wb.shape);
      const capW = evalParametricCapability(cdfW, quantW, hasLsl, lsl, hasUsl, usl);
      results.push({
        distribution: 'Weibull',
        parameters: { shape: roundTo(wb.shape, 4), scale: roundTo(wb.scale, 4) },
        ad_statistic: roundTo(computeUniversalAD(sorted, cdfW), 4),
        log_likelihood: roundTo(wb.logLik, 2),
        aic: roundTo(4 - 2 * wb.logLik, 2),
        pp: capW.pp,
        ppk: capW.ppk,
        ppm_expected: capW.ppmExpected,
        z_bench: capW.zBench,
        is_best_fit: false,
      });
    } catch {
      // Skip if numerical edge case
    }

    // 4. 2-Parameter Gamma
    try {
      const gm = fitGammaMLE(sorted);
      const cdfG = (x: number) => (x <= 0 ? 0 : regGammaP(gm.shape, x / gm.scale));
      const quantG = (p: number) => gammaQuantile(p, gm.shape, gm.scale);
      const capG = evalParametricCapability(cdfG, quantG, hasLsl, lsl, hasUsl, usl);
      results.push({
        distribution: 'Gamma',
        parameters: { shape: roundTo(gm.shape, 4), scale: roundTo(gm.scale, 4) },
        ad_statistic: roundTo(computeUniversalAD(sorted, cdfG), 4),
        log_likelihood: roundTo(gm.logLik, 2),
        aic: roundTo(4 - 2 * gm.logLik, 2),
        pp: capG.pp,
        ppk: capG.ppk,
        ppm_expected: capG.ppmExpected,
        z_bench: capG.zBench,
        is_best_fit: false,
      });
    } catch {
      // Skip if numerical edge case
    }

    // 5. Exponential (1 parameter)
    const expScale = Math.max(mean, 1e-12);
    const logLikExp = -n * Math.log(expScale) - n;
    const cdfE = (x: number) => (x <= 0 ? 0 : 1 - Math.exp(-x / expScale));
    const quantE = (p: number) => -expScale * Math.log(1 - p);
    const capE = evalParametricCapability(cdfE, quantE, hasLsl, lsl, hasUsl, usl);
    results.push({
      distribution: 'Exponential',
      parameters: { mean_scale: roundTo(expScale, 4) },
      ad_statistic: roundTo(computeUniversalAD(sorted, cdfE), 4),
      log_likelihood: roundTo(logLikExp, 2),
      aic: roundTo(2 - 2 * logLikExp, 2),
      pp: capE.pp,
      ppk: capE.ppk,
      ppm_expected: capE.ppmExpected,
      z_bench: capE.zBench,
      is_best_fit: false,
    });
  }

  // Rank by lowest AIC (penalized likelihood — standard Minitab/JMP model selection)
  results.sort((a, b) => a.aic - b.aic);
  if (results.length > 0) {
    results[0].is_best_fit = true;
  }
  return results;
}

/**
 * Exact chi-square 95% CIs for Cp/Pp and Bissell / Zhang-Stenback-Wardrop CIs for Cpk/Ppk.
 */
export function computeCapabilityConfidenceIntervals(params: {
  n: number;
  dfWithin: number;
  cp: number;
  cpk: number;
  pp: number;
  ppk: number;
  alpha?: number;
}): CapabilityConfidenceIntervals {
  const alpha = params.alpha ?? 0.05;
  const dfOverall = Math.max(2, params.n - 1);
  const dfW = Math.max(2, Math.round(params.dfWithin));
  const z = normInv(1 - alpha / 2);

  const chiCi = (val: number, df: number): [number, number] | null => {
    if (!Number.isFinite(val) || val <= 0) return null;
    const lo = val * Math.sqrt(chi2Critical(alpha / 2, df) / df);
    const hi = val * Math.sqrt(chi2Critical(1 - alpha / 2, df) / df);
    return [roundTo(lo, 3), roundTo(hi, 3)];
  };

  const bissellCi = (val: number, nEff: number, df: number): [number, number] | null => {
    if (!Number.isFinite(val)) return null;
    const se = Math.sqrt(1 / (9 * Math.max(2, nEff)) + (val * val) / (2 * Math.max(2, df)));
    return [roundTo(val - z * se, 3), roundTo(val + z * se, 3)];
  };

  return {
    alpha,
    cp: chiCi(params.cp, dfW),
    cpk: bissellCi(params.cpk, params.n, dfW),
    pp: chiCi(params.pp, dfOverall),
    ppk: bissellCi(params.ppk, params.n, dfOverall),
  };
}
