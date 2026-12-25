/**
 * Phase 2B: Minitab/JMP-Grade Reliability & Survival Analysis (Kaplan-Meier + Censored Weibull MLE),
 * Binary Logistic Regression (IRLS + Odds Ratios + ROC-AUC), and Attribute Agreement MSA (Fleiss/Cohen Kappa).
 */

import { ValidationError } from './errors.ts';
import {
  invertMatrix,
  normCdf,
  normInv,
  roundTo,
} from './mathStats.ts';
import type { TabularDataset } from './types.ts';

// ---------------------------------------------------------------------------
// 1. Reliability & Censored Survival Analysis (Kaplan-Meier + 2P Weibull MLE)
// ---------------------------------------------------------------------------

export interface ReliabilityRequest {
  dataset_id: string;
  time_column: string;
  event_column?: string | null; // 1 / 'Fail' / 'Event' = failure, 0 / 'Censored' = right-censored
  censor_value?: string | number | null;
  alpha?: number;
}

export interface KaplanMeierPoint {
  time: number;
  at_risk: number;
  events: number;
  censored: number;
  survival: number;
  ci_low: number;
  ci_high: number;
}

export interface ReliabilityResponse {
  time_column: string;
  event_column: string | null;
  n_total: number;
  n_events: number;
  n_censored: number;
  median_survival: number | null;
  km_curve: KaplanMeierPoint[];
  weibull: {
    shape_beta: number;
    scale_eta: number;
    mtbf: number;
    b10_life: number;
    b50_life: number;
    b90_life: number;
    log_likelihood: number;
    failure_regime: 'Infant Mortality (β < 0.9)' | 'Random / Constant Hazard (β ≈ 1)' | 'Wear-Out Aging (β > 1.1)';
    curve_t: number[];
    curve_survival: number[];
    curve_hazard: number[];
  };
}

function gammaFn(z: number): number {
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
  if (z < 0.5) return Math.PI / (Math.sin(Math.PI * z) * gammaFn(1 - z));
  const zz = z - 1;
  let x = p[0];
  for (let i = 1; i < p.length; i++) x += p[i] / (zz + i);
  const t = zz + 7.5;
  return Math.sqrt(2 * Math.PI) * Math.pow(t, zz + 0.5) * Math.exp(-t) * x;
}

function fitRightCensoredWeibullMLE(
  obs: Array<{ t: number; event: boolean }>
): { beta: number; eta: number; logLik: number } {
  const events = obs.filter((o) => o.event);
  const r = events.length;
  if (r < 2) {
    throw new ValidationError('Weibull reliability estimation requires at least 2 observed failure events.');
  }
  const meanLogEvent = events.reduce((s, o) => s + Math.log(o.t), 0) / r;
  const logAll = obs.map((o) => Math.log(o.t));

  // Profile likelihood score equation for right-censored Weibull:
  // g(beta) = 1/beta + (1/r)*sum_{events} ln(t_i) - sum_{all} (t_i^beta ln t_i) / sum_{all} (t_i^beta) = 0
  const score = (beta: number): number => {
    let maxE = -Infinity;
    const exps = new Float64Array(obs.length);
    for (let i = 0; i < obs.length; i++) {
      const e = beta * logAll[i];
      exps[i] = e;
      if (e > maxE) maxE = e;
    }
    let sumW = 0;
    let sumWL = 0;
    for (let i = 0; i < obs.length; i++) {
      const w = Math.exp(exps[i] - maxE);
      sumW += w;
      sumWL += w * logAll[i];
    }
    return 1 / beta + meanLogEvent - sumWL / Math.max(sumW, 1e-300);
  };

  let lo = 0.05;
  let hi = 2.0;
  while (score(lo) < 0 && lo > 1e-4) lo *= 0.5;
  while (score(hi) > 0 && hi < 500) hi *= 2;
  for (let iter = 0; iter < 65; iter++) {
    const mid = 0.5 * (lo + hi);
    if (score(mid) > 0) lo = mid;
    else hi = mid;
  }
  const beta = Math.max(1e-3, 0.5 * (lo + hi));

  let maxE = -Infinity;
  for (let i = 0; i < obs.length; i++) {
    const e = beta * logAll[i];
    if (e > maxE) maxE = e;
  }
  let sumW = 0;
  for (let i = 0; i < obs.length; i++) {
    sumW += Math.exp(beta * logAll[i] - maxE);
  }
  const logEta = (maxE + Math.log(sumW / r)) / beta;
  const eta = Math.exp(logEta);

  let logLik = 0;
  for (let i = 0; i < obs.length; i++) {
    const z = obs[i].t / eta;
    if (obs[i].event) {
      logLik += Math.log(beta) - beta * logEta + (beta - 1) * logAll[i] - Math.pow(z, beta);
    } else {
      logLik -= Math.pow(z, beta);
    }
  }
  return { beta, eta, logLik };
}

export function computeReliabilityAnalysis(
  table: TabularDataset,
  req: Omit<ReliabilityRequest, 'dataset_id'>
): ReliabilityResponse {
  if (!table.columns.includes(req.time_column)) {
    throw new ValidationError(`Time column '${req.time_column}' not found.`);
  }
  const eventCol = req.event_column && table.columns.includes(req.event_column) ? req.event_column : null;
  const alpha = Math.max(0.001, Math.min(0.25, req.alpha ?? 0.05));
  const zCrit = normInv(1 - alpha / 2);

  const obs: Array<{ t: number; event: boolean }> = [];
  for (const row of table.rows) {
    const rawT = row[req.time_column];
    const t = typeof rawT === 'number' ? rawT : Number(rawT);
    if (!Number.isFinite(t) || t <= 0) continue;

    let isEvent = true;
    if (eventCol) {
      const rawE = row[eventCol];
      if (req.censor_value !== undefined && req.censor_value !== null && String(rawE).trim() === String(req.censor_value).trim()) {
        isEvent = false;
      } else if (typeof rawE === 'boolean') {
        isEvent = rawE;
      } else if (typeof rawE === 'number') {
        isEvent = rawE !== 0;
      } else if (rawE !== null && rawE !== undefined) {
        const s = String(rawE).trim().toLowerCase();
        if (s === '0' || s === 'false' || s === 'censored' || s === 'suspended' || s === 'alive' || s === 'running' || s === 'normal') {
          isEvent = false;
        }
      }
    }
    obs.push({ t, event: isEvent });
  }

  if (obs.length < 3) {
    throw new ValidationError('Reliability analysis requires at least 3 positive time-to-event observations.');
  }

  obs.sort((a, b) => a.t - b.t);
  const nTotal = obs.length;
  const nEvents = obs.filter((o) => o.event).length;
  const nCensored = nTotal - nEvents;

  // Kaplan-Meier Product-Limit Estimator with Greenwood SE
  const uniqueTimes = Array.from(new Set(obs.map((o) => o.t))).sort((a, b) => a - b);
  const kmCurve: KaplanMeierPoint[] = [
    { time: 0, at_risk: nTotal, events: 0, censored: 0, survival: 1, ci_low: 1, ci_high: 1 },
  ];
  let atRisk = nTotal;
  let surv = 1.0;
  let greenwoodSum = 0;
  let medianSurvival: number | null = null;
  let idx = 0;

  for (const t of uniqueTimes) {
    let d = 0;
    let c = 0;
    while (idx < obs.length && obs[idx].t === t) {
      if (obs[idx].event) d++;
      else c++;
      idx++;
    }
    if (d > 0 && atRisk > 0) {
      surv *= 1 - d / atRisk;
      if (atRisk > d) {
        greenwoodSum += d / (atRisk * (atRisk - d));
      }
      if (medianSurvival === null && surv <= 0.5) {
        medianSurvival = roundTo(t, 4);
      }
    }
    const se = surv * Math.sqrt(Math.max(0, greenwoodSum));
    kmCurve.push({
      time: roundTo(t, 4),
      at_risk: atRisk,
      events: d,
      censored: c,
      survival: roundTo(surv, 5),
      ci_low: roundTo(Math.max(0, surv - zCrit * se), 5),
      ci_high: roundTo(Math.min(1, surv + zCrit * se), 5),
    });
    atRisk -= d + c;
  }

  const wb = fitRightCensoredWeibullMLE(obs);
  const b10 = wb.eta * Math.pow(-Math.log(0.9), 1 / wb.beta);
  const b50 = wb.eta * Math.pow(Math.LN2, 1 / wb.beta);
  const b90 = wb.eta * Math.pow(-Math.log(0.1), 1 / wb.beta);
  const mtbf = wb.eta * gammaFn(1 + 1 / wb.beta);

  const regime: ReliabilityResponse['weibull']['failure_regime'] =
    wb.beta < 0.9
      ? 'Infant Mortality (β < 0.9)'
      : wb.beta > 1.1
        ? 'Wear-Out Aging (β > 1.1)'
        : 'Random / Constant Hazard (β ≈ 1)';

  const maxT = Math.max(obs[obs.length - 1].t * 1.15, b90);
  const nGrid = 80;
  const curveT: number[] = [];
  const curveS: number[] = [];
  const curveH: number[] = [];
  for (let i = 1; i <= nGrid; i++) {
    const t = (maxT * i) / nGrid;
    const z = t / wb.eta;
    const sVal = Math.exp(-Math.pow(z, wb.beta));
    const hVal = (wb.beta / wb.eta) * Math.pow(z, wb.beta - 1);
    curveT.push(roundTo(t, 4));
    curveS.push(roundTo(sVal, 5));
    curveH.push(roundTo(Math.min(hVal, 1e6), 6));
  }

  return {
    time_column: req.time_column,
    event_column: eventCol,
    n_total: nTotal,
    n_events: nEvents,
    n_censored: nCensored,
    median_survival: medianSurvival,
    km_curve: kmCurve,
    weibull: {
      shape_beta: roundTo(wb.beta, 4),
      scale_eta: roundTo(wb.eta, 4),
      mtbf: roundTo(mtbf, 4),
      b10_life: roundTo(b10, 4),
      b50_life: roundTo(b50, 4),
      b90_life: roundTo(b90, 4),
      log_likelihood: roundTo(wb.logLik, 3),
      failure_regime: regime,
      curve_t: curveT,
      curve_survival: curveS,
      curve_hazard: curveH,
    },
  };
}

// ---------------------------------------------------------------------------
// 2. Binary Logistic Regression (IRLS Newton-Raphson + Odds Ratios + ROC-AUC)
// ---------------------------------------------------------------------------

export interface LogisticRegressionRequest {
  dataset_id: string;
  target_column: string;
  predictor_columns: string[];
  positive_label?: string | number | null;
}

export interface LogisticCoefficient {
  term: string;
  estimate: number;
  std_error: number;
  wald_z: number;
  p_value: number;
  odds_ratio: number | null;
  or_ci_low: number | null;
  or_ci_high: number | null;
  significant: boolean;
}

export interface LogisticRegressionResponse {
  target_column: string;
  positive_label: string;
  predictor_columns: string[];
  n: number;
  n_positive: number;
  n_negative: number;
  log_likelihood: number;
  null_log_likelihood: number;
  mcfadden_r2: number;
  aic: number;
  roc_auc: number;
  accuracy: number;
  coefficients: LogisticCoefficient[];
  roc_fpr: number[];
  roc_tpr: number[];
  confusion_matrix: { tp: number; fp: number; tn: number; fn: number };
}

export function computeLogisticRegression(
  table: TabularDataset,
  req: Omit<LogisticRegressionRequest, 'dataset_id'>
): LogisticRegressionResponse {
  if (!table.columns.includes(req.target_column)) {
    throw new ValidationError(`Target column '${req.target_column}' not found.`);
  }
  const preds = req.predictor_columns.filter((c) => table.columns.includes(c));
  if (preds.length < 1) {
    throw new ValidationError('Logistic regression requires at least 1 numeric predictor column.');
  }

  // Collect valid rows
  const rawTargets: string[] = [];
  const xRowsRaw: number[][] = [];
  for (const row of table.rows) {
    const tv = row[req.target_column];
    if (tv === null || tv === undefined || String(tv).trim() === '') continue;
    const xRow: number[] = [];
    let ok = true;
    for (const col of preds) {
      const v = typeof row[col] === 'number' ? (row[col] as number) : Number(row[col]);
      if (!Number.isFinite(v)) {
        ok = false;
        break;
      }
      xRow.push(v);
    }
    if (!ok) continue;
    rawTargets.push(String(tv).trim());
    xRowsRaw.push(xRow);
  }

  const distinct = Array.from(new Set(rawTargets)).sort();
  if (distinct.length < 2) {
    throw new ValidationError(`Target column '${req.target_column}' must have at least 2 classes.`);
  }
  const posLabel =
    req.positive_label !== undefined && req.positive_label !== null && String(req.positive_label).trim() !== ''
      ? String(req.positive_label).trim()
      : distinct.includes('1')
        ? '1'
        : distinct[distinct.length - 1];

  const y: number[] = rawTargets.map((s) => (s === posLabel ? 1 : 0));
  const n = y.length;
  const k = preds.length;
  const p = k + 1;
  const nPos = y.reduce((s, v) => s + v, 0);
  const nNeg = n - nPos;
  if (nPos < 2 || nNeg < 2 || n <= p + 2) {
    throw new ValidationError('Logistic regression requires ≥ 2 positive and ≥ 2 negative observations.');
  }

  // Standardize predictors internally for numerical conditioning, then transform back to natural scale
  const means = new Array<number>(k).fill(0);
  const stds = new Array<number>(k).fill(1);
  for (let j = 0; j < k; j++) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += xRowsRaw[i][j];
    means[j] = sum / n;
    let sse = 0;
    for (let i = 0; i < n; i++) {
      const d = xRowsRaw[i][j] - means[j];
      sse += d * d;
    }
    stds[j] = Math.max(Math.sqrt(sse / n), 1e-12);
  }

  const Z: number[][] = xRowsRaw.map((row) => [1, ...row.map((v, j) => (v - means[j]) / stds[j])]);
  const betaStd = new Array<number>(p).fill(0);
  betaStd[0] = Math.log(nPos / nNeg);
  const ridge = 1e-5; // mild L2 damping prevents divergence under quasi-complete separation

  let hessInvStd: number[][] = Array.from({ length: p }, (_, i) =>
    Array.from({ length: p }, (__, j) => (i === j ? 1 : 0))
  );

  for (let iter = 0; iter < 35; iter++) {
    const grad = new Array<number>(p).fill(0);
    const H: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
    for (let i = 0; i < n; i++) {
      let eta = 0;
      for (let a = 0; a < p; a++) eta += Z[i][a] * betaStd[a];
      const clampedEta = Math.max(-30, Math.min(30, eta));
      const prob = 1 / (1 + Math.exp(-clampedEta));
      const w = Math.max(1e-9, prob * (1 - prob));
      const err = y[i] - prob;
      for (let a = 0; a < p; a++) {
        grad[a] += Z[i][a] * err;
        for (let b = a; b < p; b++) {
          H[a][b] += Z[i][a] * Z[i][b] * w;
        }
      }
    }
    for (let a = 0; a < p; a++) {
      for (let b = 0; b < a; b++) H[a][b] = H[b][a];
      if (a > 0) {
        grad[a] -= ridge * betaStd[a];
        H[a][a] += ridge;
      } else {
        H[a][a] += 1e-9;
      }
    }
    hessInvStd = invertMatrix(H, 1e-12);
    let maxStep = 0;
    for (let a = 0; a < p; a++) {
      let delta = 0;
      for (let b = 0; b < p; b++) delta += hessInvStd[a][b] * grad[b];
      betaStd[a] += delta;
      if (Math.abs(delta) > maxStep) maxStep = Math.abs(delta);
    }
    if (maxStep < 1e-7) break;
  }

  // Transform beta & covariance matrix back to natural predictor units via Jacobian T
  // beta_nat = T * beta_std, Cov_nat = T * Cov_std * T^T
  const T: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  T[0][0] = 1;
  for (let j = 0; j < k; j++) {
    T[0][j + 1] = -means[j] / stds[j];
    T[j + 1][j + 1] = 1 / stds[j];
  }
  const betaNat = new Array<number>(p).fill(0);
  for (let a = 0; a < p; a++) {
    for (let b = 0; b < p; b++) betaNat[a] += T[a][b] * betaStd[b];
  }
  const covNat: number[][] = Array.from({ length: p }, (_, a) =>
    Array.from({ length: p }, (__, b) => {
      let s = 0;
      for (let u = 0; u < p; u++) {
        for (let v = 0; v < p; v++) s += T[a][u] * hessInvStd[u][v] * T[b][v];
      }
      return s;
    })
  );

  // Predicted probabilities, Log-Likelihood, Confusion Matrix, and ROC-AUC
  const probs = new Array<number>(n);
  let logLik = 0;
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  for (let i = 0; i < n; i++) {
    let eta = 0;
    for (let a = 0; a < p; a++) eta += Z[i][a] * betaStd[a];
    const prob = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, eta))));
    probs[i] = prob;
    const pClamped = Math.max(1e-15, Math.min(1 - 1e-15, prob));
    logLik += y[i] * Math.log(pClamped) + (1 - y[i]) * Math.log(1 - pClamped);
    const pred = prob >= 0.5 ? 1 : 0;
    if (pred === 1 && y[i] === 1) tp++;
    else if (pred === 1 && y[i] === 0) fp++;
    else if (pred === 0 && y[i] === 0) tn++;
    else fn++;
  }
  const pNull = nPos / n;
  const nullLogLik = nPos * Math.log(pNull) + nNeg * Math.log(1 - pNull);
  const mcfaddenR2 = Math.max(0, 1 - logLik / Math.min(-1e-12, nullLogLik));
  const aic = 2 * p - 2 * logLik;

  // ROC Curve & Trapezoidal AUC
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => probs[b] - probs[a]);
  const rocFpr: number[] = [0];
  const rocTpr: number[] = [0];
  let cumTp = 0;
  let cumFp = 0;
  let auc = 0;
  let prevFpr = 0;
  let prevTpr = 0;
  const stride = Math.max(1, Math.floor(n / 100));
  for (let idx = 0; idx < n; idx++) {
    if (y[order[idx]] === 1) cumTp++;
    else cumFp++;
    const fpr = cumFp / nNeg;
    const tpr = cumTp / nPos;
    auc += (fpr - prevFpr) * (tpr + prevTpr) * 0.5;
    prevFpr = fpr;
    prevTpr = tpr;
    if (idx % stride === 0 || idx === n - 1) {
      rocFpr.push(roundTo(fpr, 4));
      rocTpr.push(roundTo(tpr, 4));
    }
  }

  const terms = ['Intercept', ...preds];
  const z95 = 1.9599639845;
  const coefficients: LogisticCoefficient[] = terms.map((term, idx) => {
    const est = betaNat[idx];
    const se = Math.sqrt(Math.max(1e-18, covNat[idx][idx]));
    const wz = est / se;
    const pVal = 2 * (1 - normCdf(Math.abs(wz)));
    const or = idx === 0 ? null : Math.exp(Math.max(-30, Math.min(30, est)));
    const orLo = idx === 0 ? null : Math.exp(Math.max(-30, Math.min(30, est - z95 * se)));
    const orHi = idx === 0 ? null : Math.exp(Math.max(-30, Math.min(30, est + z95 * se)));
    return {
      term,
      estimate: roundTo(est, 5),
      std_error: roundTo(se, 5),
      wald_z: roundTo(wz, 3),
      p_value: roundTo(pVal, 6),
      odds_ratio: or !== null ? roundTo(or, 4) : null,
      or_ci_low: orLo !== null ? roundTo(orLo, 4) : null,
      or_ci_high: orHi !== null ? roundTo(orHi, 4) : null,
      significant: pVal < 0.05,
    };
  });

  return {
    target_column: req.target_column,
    positive_label: posLabel,
    predictor_columns: preds,
    n,
    n_positive: nPos,
    n_negative: nNeg,
    log_likelihood: roundTo(logLik, 3),
    null_log_likelihood: roundTo(nullLogLik, 3),
    mcfadden_r2: roundTo(mcfaddenR2, 4),
    aic: roundTo(aic, 2),
    roc_auc: roundTo(auc, 4),
    accuracy: roundTo((tp + tn) / n, 4),
    coefficients,
    roc_fpr: rocFpr,
    roc_tpr: rocTpr,
    confusion_matrix: { tp, fp, tn, fn },
  };
}

// ---------------------------------------------------------------------------
// 3. Attribute Agreement Analysis (Fleiss' Kappa & Pairwise Cohen's Kappa)
// ---------------------------------------------------------------------------

export interface AttributeAgreementRequest {
  dataset_id: string;
  rater_columns: string[];
  reference_column?: string | null;
}

export interface AttributeAgreementResponse {
  n_items: number;
  n_raters: number;
  categories: string[];
  fleiss_kappa: number;
  fleiss_se: number;
  fleiss_z: number;
  fleiss_p_value: number;
  overall_agreement_pct: number;
  landis_koch_verdict: string;
  pairwise_cohen_kappa: Array<{ rater_a: string; rater_b: string; kappa: number; agreement_pct: number }>;
  vs_reference?: Array<{ rater: string; kappa: number; accuracy_pct: number }>;
}

function computeCohenKappa(a: string[], b: string[], cats: string[]): { kappa: number; pct: number } {
  const n = a.length;
  let agree = 0;
  const countA = new Map<string, number>();
  const countB = new Map<string, number>();
  for (const c of cats) {
    countA.set(c, 0);
    countB.set(c, 0);
  }
  for (let i = 0; i < n; i++) {
    if (a[i] === b[i]) agree++;
    countA.set(a[i], (countA.get(a[i]) ?? 0) + 1);
    countB.set(b[i], (countB.get(b[i]) ?? 0) + 1);
  }
  const po = agree / n;
  let pe = 0;
  for (const c of cats) {
    pe += ((countA.get(c) ?? 0) / n) * ((countB.get(c) ?? 0) / n);
  }
  const kappa = Math.abs(1 - pe) < 1e-12 ? (po === 1 ? 1 : 0) : (po - pe) / (1 - pe);
  return { kappa, pct: po * 100 };
}

export function computeAttributeAgreement(
  table: TabularDataset,
  req: Omit<AttributeAgreementRequest, 'dataset_id'>
): AttributeAgreementResponse {
  const raters = req.rater_columns.filter((c) => table.columns.includes(c));
  if (raters.length < 2) {
    throw new ValidationError('Attribute Agreement Analysis requires at least 2 rater/appraiser columns.');
  }
  const refCol = req.reference_column && table.columns.includes(req.reference_column) ? req.reference_column : null;

  const ratings: string[][] = [];
  const refVals: string[] = [];
  const catSet = new Set<string>();
  for (const row of table.rows) {
    const vals: string[] = [];
    let ok = true;
    for (const r of raters) {
      const v = row[r];
      if (v === null || v === undefined || String(v).trim() === '') {
        ok = false;
        break;
      }
      const s = String(v).trim();
      vals.push(s);
      catSet.add(s);
    }
    if (!ok) continue;
    if (refCol) {
      const rv = row[refCol];
      if (rv === null || rv === undefined || String(rv).trim() === '') continue;
      const rs = String(rv).trim();
      refVals.push(rs);
      catSet.add(rs);
    }
    ratings.push(vals);
  }

  const N = ratings.length;
  const k = raters.length;
  const cats = Array.from(catSet).sort();
  if (N < 3 || cats.length < 2) {
    throw new ValidationError('Attribute Agreement requires ≥ 3 rated items and ≥ 2 distinct categories.');
  }

  // Fleiss' Kappa
  const catCountsTotal = new Map<string, number>();
  for (const c of cats) catCountsTotal.set(c, 0);
  let sumPi = 0;
  let unanimous = 0;

  for (let i = 0; i < N; i++) {
    const rowCounts = new Map<string, number>();
    for (const val of ratings[i]) {
      rowCounts.set(val, (rowCounts.get(val) ?? 0) + 1);
      catCountsTotal.set(val, (catCountsTotal.get(val) ?? 0) + 1);
    }
    let sq = 0;
    for (const cnt of rowCounts.values()) {
      sq += cnt * cnt;
      if (cnt === k) unanimous++;
    }
    sumPi += (sq - k) / (k * (k - 1));
  }

  const pBar = sumPi / N;
  let peBar = 0;
  let sumPj3 = 0;
  for (const c of cats) {
    const pj = (catCountsTotal.get(c) ?? 0) / (N * k);
    peBar += pj * pj;
    sumPj3 += pj * pj * pj;
  }
  const fleissKappa = Math.abs(1 - peBar) < 1e-12 ? (pBar === 1 ? 1 : 0) : (pBar - peBar) / (1 - peBar);
  const denomVar = Math.max(1e-12, N * k * (k - 1) * (1 - peBar) * (1 - peBar));
  const numVar = 2 * (peBar - (2 * k - 3) * peBar * peBar + 2 * (k - 2) * sumPj3);
  const fleissSe = Math.sqrt(Math.max(1e-12, numVar / denomVar));
  const fleissZ = fleissKappa / fleissSe;
  const fleissP = 2 * (1 - normCdf(Math.abs(fleissZ)));

  const verdict =
    fleissKappa >= 0.81
      ? 'Almost Perfect Agreement (κ ≥ 0.81)'
      : fleissKappa >= 0.61
        ? 'Substantial Agreement (0.61–0.80)'
        : fleissKappa >= 0.41
          ? 'Moderate Agreement (0.41–0.60)'
          : fleissKappa >= 0.21
            ? 'Fair Agreement (0.21–0.40)'
            : 'Poor / Slight Agreement (κ ≤ 0.20)';

  const pairwise: AttributeAgreementResponse['pairwise_cohen_kappa'] = [];
  for (let a = 0; a < k; a++) {
    const colA = ratings.map((r) => r[a]);
    for (let b = a + 1; b < k; b++) {
      const colB = ratings.map((r) => r[b]);
      const ck = computeCohenKappa(colA, colB, cats);
      pairwise.push({
        rater_a: raters[a],
        rater_b: raters[b],
        kappa: roundTo(ck.kappa, 4),
        agreement_pct: roundTo(ck.pct, 2),
      });
    }
  }

  let vsReference: AttributeAgreementResponse['vs_reference'];
  if (refCol) {
    vsReference = raters.map((rName, rIdx) => {
      const col = ratings.map((r) => r[rIdx]);
      const ck = computeCohenKappa(col, refVals, cats);
      return {
        rater: rName,
        kappa: roundTo(ck.kappa, 4),
        accuracy_pct: roundTo(ck.pct, 2),
      };
    });
  }

  return {
    n_items: N,
    n_raters: k,
    categories: cats,
    fleiss_kappa: roundTo(fleissKappa, 4),
    fleiss_se: roundTo(fleissSe, 4),
    fleiss_z: roundTo(fleissZ, 3),
    fleiss_p_value: roundTo(fleissP, 6),
    overall_agreement_pct: roundTo((unanimous / N) * 100, 2),
    landis_koch_verdict: verdict,
    pairwise_cohen_kappa: pairwise,
    ...(vsReference ? { vs_reference: vsReference } : {}),
  };
}
