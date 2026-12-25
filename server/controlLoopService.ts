/**
 * Phase 3: Process Control & Loop Diagnostics Lab (Pure TypeScript, Zero External Deps).
 *
 * 1. Step-Test System Identification (FOPDT: G(s) = Kp * exp(-theta*s) / (tau*s + 1))
 *    with SIMC (Skogestad), Lambda, Cohen-Coon, and Ziegler-Nichols auto-tuning rules.
 * 2. Interactive Closed-Loop PID Simulator (RK4 + deadtime ring buffer + anti-windup +
 *    optional valve stiction/deadband) with exact Open-Loop Bode Gain & Phase Margins.
 * 3. Control Loop Performance Monitoring (CLPM): Harris Minimum-Variance Index,
 *    oscillation detection, valve stiction/hunting indicator, and OP saturation audit.
 */

import { ValidationError } from './errors.ts';
import { roundTo } from './mathStats.ts';
import type { TabularDataset } from './types.ts';

// ---------------------------------------------------------------------------
// 1. Step-Test FOPDT System Identification & Auto-Tuning
// ---------------------------------------------------------------------------

export interface FopdtIdRequest {
  dataset_id: string;
  mv_column: string;
  pv_column: string;
  time_column?: string | null;
  dt?: number;
}

export interface PidTuningRule {
  method: string;
  controller_type: 'PI' | 'PID';
  kc: number;
  tau_i: number;
  tau_d: number;
  notes: string;
}

export interface FopdtIdResponse {
  mv_column: string;
  pv_column: string;
  n_samples: number;
  dt: number;
  step_index: number;
  delta_mv: number;
  kp: number;
  tau: number;
  theta: number;
  r_squared: number;
  rmse: number;
  time: number[];
  pv_actual: number[];
  pv_fitted: number[];
  mv: number[];
  tuning_rules: PidTuningRule[];
}

function extractNumeric(table: TabularDataset, col: string): number[] {
  if (!table.columns.includes(col)) {
    throw new ValidationError(`Column '${col}' not found in dataset.`);
  }
  return table.rows.map((r) => {
    const v = r[col];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && v.trim() !== '') {
      const n = Number(v);
      if (Number.isFinite(n)) return n;
    }
    return NaN;
  });
}

function simulateOpenLoopFopdt(
  mv: number[],
  mv0: number,
  pv0: number,
  dt: number,
  kp: number,
  tau: number,
  theta: number
): number[] {
  const n = mv.length;
  const out = new Array<number>(n);
  const delaySteps = Math.max(0, Math.round(theta / dt));
  const safeTau = Math.max(dt * 0.25, tau);
  const alpha = Math.exp(-dt / safeTau);
  let y = pv0;
  for (let i = 0; i < n; i++) {
    out[i] = y;
    const uDelayed = i - delaySteps >= 0 ? mv[i - delaySteps] - mv0 : 0;
    const yTarget = pv0 + kp * uDelayed;
    y = alpha * y + (1 - alpha) * yTarget;
  }
  return out;
}

export function computePidTuningRules(kp: number, tau: number, theta: number): PidTuningRule[] {
  const safeKp = Math.abs(kp) < 1e-9 ? (kp >= 0 ? 1e-9 : -1e-9) : kp;
  const safeTau = Math.max(1e-4, tau);
  const safeTheta = Math.max(1e-4, theta);
  const ratio = safeTheta / safeTau;

  // 1. SIMC (Skogestad 2003) PI: tau_c = theta
  const tauCSimc = Math.max(safeTheta, 0.2 * safeTau);
  const kcSimc = (1 / safeKp) * (safeTau / (tauCSimc + safeTheta));
  const tiSimc = Math.min(safeTau, 4 * (tauCSimc + safeTheta));

  // 2. Lambda Tuning (Conservative PI): lambda = max(3*theta, tau)
  const lam = Math.max(3 * safeTheta, safeTau);
  const kcLam = (1 / safeKp) * (safeTau / (lam + safeTheta));
  const tiLam = safeTau;

  // 3. Cohen-Coon PI & PID
  const kcCcPi = (1 / safeKp) * (safeTau / safeTheta) * (0.9 + ratio / 12);
  const tiCcPi = safeTheta * ((30 + 3 * ratio) / (9 + 20 * ratio));
  const kcCcPid = (1 / safeKp) * (safeTau / safeTheta) * (4 / 3 + ratio / 4);
  const tiCcPid = safeTheta * ((32 + 6 * ratio) / (13 + 8 * ratio));
  const tdCcPid = safeTheta * (4 / (11 + 2 * ratio));

  // 4. Ziegler-Nichols Open-Loop Reaction Curve PI & PID
  const kcZnPi = (0.9 / safeKp) * (safeTau / safeTheta);
  const tiZnPi = 3.33 * safeTheta;
  const kcZnPid = (1.2 / safeKp) * (safeTau / safeTheta);
  const tiZnPid = 2.0 * safeTheta;
  const tdZnPid = 0.5 * safeTheta;

  return [
    {
      method: 'SIMC (Skogestad)',
      controller_type: 'PI',
      kc: roundTo(kcSimc, 4),
      tau_i: roundTo(tiSimc, 4),
      tau_d: 0,
      notes: 'Recommended default: balanced disturbance rejection and robustness (τc = θ).',
    },
    {
      method: 'Lambda (Conservative)',
      controller_type: 'PI',
      kc: roundTo(kcLam, 4),
      tau_i: roundTo(tiLam, 4),
      tau_d: 0,
      notes: 'Non-oscillatory refinery tuning for interacting loops (λ = max(3θ, τ)).',
    },
    {
      method: 'Cohen-Coon',
      controller_type: 'PI',
      kc: roundTo(kcCcPi, 4),
      tau_i: roundTo(tiCcPi, 4),
      tau_d: 0,
      notes: 'Quarter-decay-ratio response suited for deadtime-dominated processes.',
    },
    {
      method: 'Cohen-Coon',
      controller_type: 'PID',
      kc: roundTo(kcCcPid, 4),
      tau_i: roundTo(tiCcPid, 4),
      tau_d: roundTo(tdCcPid, 4),
      notes: 'Fast load-disturbance rejection with derivative action.',
    },
    {
      method: 'Ziegler-Nichols (Open-Loop)',
      controller_type: 'PI',
      kc: roundTo(kcZnPi, 4),
      tau_i: roundTo(tiZnPi, 4),
      tau_d: 0,
      notes: 'Classic aggressive benchmark (may overshoot ~20–25%).',
    },
    {
      method: 'Ziegler-Nichols (Open-Loop)',
      controller_type: 'PID',
      kc: roundTo(kcZnPid, 4),
      tau_i: roundTo(tiZnPid, 4),
      tau_d: roundTo(tdZnPid, 4),
      notes: 'Aggressive 3-term classical tuning.',
    },
  ];
}

export function identifyFopdtModel(
  table: TabularDataset,
  req: Omit<FopdtIdRequest, 'dataset_id'>
): FopdtIdResponse {
  const rawMv = extractNumeric(table, req.mv_column);
  const rawPv = extractNumeric(table, req.pv_column);
  const rawTime = req.time_column ? extractNumeric(table, req.time_column) : null;

  const mv: number[] = [];
  const pv: number[] = [];
  const time: number[] = [];
  for (let i = 0; i < rawMv.length; i++) {
    if (!Number.isFinite(rawMv[i]) || !Number.isFinite(rawPv[i])) continue;
    mv.push(rawMv[i]);
    pv.push(rawPv[i]);
    time.push(rawTime && Number.isFinite(rawTime[i]) ? rawTime[i] : time.length * (req.dt ?? 1));
  }

  const n = mv.length;
  if (n < 15) {
    throw new ValidationError('FOPDT step-test identification requires at least 15 valid (MV, PV) rows.');
  }

  // Estimate uniform sampling period dt
  let dt = req.dt && req.dt > 0 ? req.dt : 1;
  if (rawTime && n >= 2) {
    const diffs: number[] = [];
    for (let i = 1; i < n; i++) {
      const d = time[i] - time[i - 1];
      if (d > 1e-9) diffs.push(d);
    }
    if (diffs.length > 0) {
      diffs.sort((a, b) => a - b);
      dt = diffs[Math.floor(diffs.length / 2)];
    }
  }

  // Detect largest step transition in MV
  let stepIdx = Math.floor(n * 0.15);
  let maxStep = 0;
  for (let i = 1; i < Math.floor(n * 0.85); i++) {
    const d = Math.abs(mv[i] - mv[i - 1]);
    if (d > maxStep) {
      maxStep = d;
      stepIdx = i;
    }
  }

  const preCount = Math.max(1, stepIdx);
  const mv0 = mv.slice(0, preCount).reduce((s, v) => s + v, 0) / preCount;
  const pv0 = pv.slice(0, preCount).reduce((s, v) => s + v, 0) / preCount;

  const tailStart = Math.max(stepIdx + 1, Math.floor(n * 0.8));
  const mvEnd = mv.slice(tailStart).reduce((s, v) => s + v, 0) / (n - tailStart);
  const pvEnd = pv.slice(tailStart).reduce((s, v) => s + v, 0) / (n - tailStart);
  const deltaMv = mvEnd - mv0;
  if (Math.abs(deltaMv) < 1e-9) {
    throw new ValidationError(
      `No step change detected in MV column '${req.mv_column}'. Upload or select a step-test dataset.`
    );
  }

  const kpInit = (pvEnd - pv0) / deltaMv;
  const totalDuration = Math.max(dt * 5, (n - stepIdx) * dt);

  const sseFor = (kp: number, tau: number, theta: number): number => {
    const pred = simulateOpenLoopFopdt(mv, mv0, pv0, dt, kp, tau, theta);
    let sse = 0;
    for (let i = 0; i < n; i++) {
      const e = pv[i] - pred[i];
      sse += e * e;
    }
    return sse;
  };

  // Coarse grid search over (tau, theta) + analytic optimal Kp per (tau, theta)
  let bestKp = kpInit;
  let bestTau = totalDuration * 0.2;
  let bestTheta = dt;
  let bestSse = Infinity;

  const maxDelaySteps = Math.min(Math.floor((n - stepIdx) * 0.45), 40);
  const tauGrid: number[] = [];
  for (let k = 0; k < 20; k++) {
    tauGrid.push(dt * 0.5 * Math.pow((totalDuration * 1.2) / (dt * 0.5), k / 19));
  }

  for (let dStep = 0; dStep <= maxDelaySteps; dStep++) {
    const theta = dStep * dt;
    for (const tau of tauGrid) {
      // Simulate unit-gain response to solve exact least-squares Kp in closed form!
      const unitResp = simulateOpenLoopFopdt(mv, mv0, 0, dt, 1, tau, theta);
      let num = 0;
      let den = 0;
      for (let i = 0; i < n; i++) {
        const yCentered = pv[i] - pv0;
        num += unitResp[i] * yCentered;
        den += unitResp[i] * unitResp[i];
      }
      if (den <= 1e-12) continue;
      const kpOpt = num / den;
      let sse = 0;
      for (let i = 0; i < n; i++) {
        const err = pv[i] - (pv0 + kpOpt * unitResp[i]);
        sse += err * err;
      }
      if (sse < bestSse) {
        bestSse = sse;
        bestKp = kpOpt;
        bestTau = tau;
        bestTheta = theta;
      }
    }
  }

  // Fine coordinate refinement around best (tau, theta)
  let stepTau = bestTau * 0.2;
  for (let iter = 0; iter < 18; iter++) {
    for (const candTau of [bestTau - stepTau, bestTau + stepTau]) {
      if (candTau <= dt * 0.2) continue;
      const unitResp = simulateOpenLoopFopdt(mv, mv0, 0, dt, 1, candTau, bestTheta);
      let num = 0;
      let den = 0;
      for (let i = 0; i < n; i++) {
        num += unitResp[i] * (pv[i] - pv0);
        den += unitResp[i] * unitResp[i];
      }
      if (den <= 1e-12) continue;
      const kpOpt = num / den;
      const sse = sseFor(kpOpt, candTau, bestTheta);
      if (sse < bestSse) {
        bestSse = sse;
        bestKp = kpOpt;
        bestTau = candTau;
      }
    }
    stepTau *= 0.65;
  }

  const pvFitted = simulateOpenLoopFopdt(mv, mv0, pv0, dt, bestKp, bestTau, bestTheta);
  const pvMean = pv.reduce((s, v) => s + v, 0) / n;
  let sst = 0;
  for (let i = 0; i < n; i++) sst += (pv[i] - pvMean) ** 2;
  const r2 = sst > 1e-12 ? Math.max(0, 1 - bestSse / sst) : 1;
  const rmse = Math.sqrt(bestSse / n);

  return {
    mv_column: req.mv_column,
    pv_column: req.pv_column,
    n_samples: n,
    dt: roundTo(dt, 4),
    step_index: stepIdx,
    delta_mv: roundTo(deltaMv, 4),
    kp: roundTo(bestKp, 4),
    tau: roundTo(bestTau, 4),
    theta: roundTo(bestTheta, 4),
    r_squared: roundTo(r2, 4),
    rmse: roundTo(rmse, 4),
    time: time.map((t) => roundTo(t, 4)),
    pv_actual: pv.map((v) => roundTo(v, 4)),
    pv_fitted: pvFitted.map((v) => roundTo(v, 4)),
    mv: mv.map((v) => roundTo(v, 4)),
    tuning_rules: computePidTuningRules(bestKp, bestTau, bestTheta),
  };
}

// ---------------------------------------------------------------------------
// 2. Closed-Loop PID Simulator (RK4 + Deadtime + Stiction) & Bode Margins
// ---------------------------------------------------------------------------

export interface PidSimulateRequest {
  kp: number;
  tau: number;
  theta: number;
  kc: number;
  tau_i: number;
  tau_d?: number;
  sp_step?: number;
  disturbance_step?: number;
  disturbance_time?: number;
  sim_duration?: number;
  dt?: number;
  op_min?: number;
  op_max?: number;
  valve_stiction_pct?: number; // 0..10% deadband/stiction
}

export interface PidSimulateResponse {
  time: number[];
  sp: number[];
  pv: number[];
  op: number[];
  metrics: {
    rise_time: number | null;
    settling_time_2pct: number | null;
    overshoot_pct: number;
    iae: number;
    ise: number;
    itae: number;
    steady_state_error: number;
    stable: boolean;
  };
  bode: {
    omega: number[];
    mag_db: number[];
    phase_deg: number[];
    gain_margin_db: number | null;
    phase_margin_deg: number | null;
    gain_crossover_rad: number | null;
    phase_crossover_rad: number | null;
  };
}

export function simulatePidClosedLoop(req: PidSimulateRequest): PidSimulateResponse {
  const kp = req.kp;
  const tau = Math.max(0.05, req.tau);
  const theta = Math.max(0, req.theta);
  const kc = req.kc;
  const tauI = Math.max(0, req.tau_i);
  const tauD = Math.max(0, req.tau_d ?? 0);
  const spStep = req.sp_step ?? 1.0;
  const distStep = req.disturbance_step ?? 0.0;
  const duration = Math.max(5, Math.min(2000, req.sim_duration ?? Math.max(30, 8 * (tau + theta))));
  const dt = Math.max(0.02, Math.min(duration / 80, req.dt ?? duration / 300));
  const distTime = req.disturbance_time ?? duration * 0.55;
  const opMin = req.op_min ?? -100;
  const opMax = req.op_max ?? 100;
  const stictionBand = Math.max(0, Math.min(15, req.valve_stiction_pct ?? 0));

  const nSteps = Math.min(1500, Math.max(40, Math.round(duration / dt)));
  const delaySteps = Math.max(0, Math.round(theta / dt));
  const uBuffer = new Array<number>(delaySteps + 1).fill(0);

  const timeArr: number[] = [];
  const spArr: number[] = [];
  const pvArr: number[] = [];
  const opArr: number[] = [];

  let pv = 0;
  let prevPv = 0;
  let integral = 0;
  let dFilt = 0;
  let valvePos = 0;
  let iae = 0;
  let ise = 0;
  let itae = 0;
  const stepStartIdx = Math.max(2, Math.round(nSteps * 0.05));

  for (let i = 0; i < nSteps; i++) {
    const t = i * dt;
    const sp = i >= stepStartIdx ? spStep : 0;
    const dist = t >= distTime ? distStep : 0;
    const err = sp - pv;

    // Derivative-on-measurement with first-order filter (N = 10)
    const rawDp = -(pv - prevPv) / dt;
    const alphaD = tauD > 0 ? dt / (tauD / 10 + dt) : 1;
    dFilt = dFilt + alphaD * (rawDp - dFilt);

    const pTerm = kc * err;
    const dTerm = kc * tauD * dFilt;
    const rawOp = pTerm + integral + dTerm;
    const clampedOp = Math.max(opMin, Math.min(opMax, rawOp));

    // Conditional integration anti-windup
    if (tauI > 1e-9) {
      const saturatedHigh = clampedOp >= opMax && err * kc > 0;
      const saturatedLow = clampedOp <= opMin && err * kc < 0;
      if (!saturatedHigh && !saturatedLow) {
        integral += (kc / tauI) * err * dt;
      }
    }

    // Optional valve stiction / deadband model
    if (stictionBand > 0) {
      if (Math.abs(clampedOp - valvePos) >= stictionBand) {
        valvePos = clampedOp;
      }
    } else {
      valvePos = clampedOp;
    }

    timeArr.push(roundTo(t, 3));
    spArr.push(roundTo(sp, 4));
    pvArr.push(roundTo(pv, 4));
    opArr.push(roundTo(valvePos, 4));

    if (i >= stepStartIdx) {
      const tRel = t - stepStartIdx * dt;
      iae += Math.abs(err) * dt;
      ise += err * err * dt;
      itae += tRel * Math.abs(err) * dt;
    }

    // Deadtime ring buffer + RK4 integration of d(pv)/dt = (-pv + kp * u_delayed + dist) / tau
    uBuffer.push(valvePos);
    const uDelayed = uBuffer.shift() ?? 0;
    const rhs = (y: number) => (-y + kp * uDelayed + dist) / tau;
    const k1 = rhs(pv);
    const k2 = rhs(pv + 0.5 * dt * k1);
    const k3 = rhs(pv + 0.5 * dt * k2);
    const k4 = rhs(pv + dt * k3);
    prevPv = pv;
    pv = pv + (dt / 6) * (k1 + 2 * k2 + 2 * k3 + k4);
    if (!Number.isFinite(pv) || Math.abs(pv) > 1e6) {
      pv = Math.sign(pv || 1) * 1e6;
    }
  }

  // Step response metrics (measured prior to disturbance)
  const evalEnd = distStep !== 0 ? Math.max(stepStartIdx + 5, Math.floor(distTime / dt)) : nSteps;
  const pvSlice = pvArr.slice(stepStartIdx, evalEnd);
  let riseTime: number | null = null;
  let overshootPct = 0;
  if (Math.abs(spStep) > 1e-9 && pvSlice.length > 2) {
    const sign = Math.sign(spStep);
    const t10 = pvSlice.findIndex((v) => sign * v >= 0.1 * Math.abs(spStep));
    const t90 = pvSlice.findIndex((v) => sign * v >= 0.9 * Math.abs(spStep));
    if (t10 >= 0 && t90 > t10) {
      riseTime = roundTo((t90 - t10) * dt, 3);
    }
    const peak = Math.max(...pvSlice.map((v) => sign * v));
    overshootPct = Math.max(0, ((peak - Math.abs(spStep)) / Math.abs(spStep)) * 100);
  }

  let settlingTime: number | null = null;
  const tol = 0.02 * Math.max(1e-6, Math.abs(spStep));
  for (let i = pvSlice.length - 1; i >= 0; i--) {
    if (Math.abs(pvSlice[i] - spStep) > tol) {
      settlingTime = i < pvSlice.length - 1 ? roundTo((i + 1) * dt, 3) : null;
      break;
    }
  }
  const finalErr = spArr[nSteps - 1] - pvArr[nSteps - 1];
  const stable = Math.abs(pvArr[nSteps - 1]) < 1e4 && Math.abs(finalErr) < Math.max(10, Math.abs(spStep) * 10);

  // Open-Loop Bode Frequency Response: L(jw) = C(jw) * G(jw)
  const wMin = 0.01 / Math.max(1, tau + theta);
  const wMax = 100 / Math.max(0.2, Math.min(tau, Math.max(0.1, theta)));
  const nFreq = 90;
  const omega: number[] = [];
  const magDb: number[] = [];
  const phaseDeg: number[] = [];

  for (let k = 0; k < nFreq; k++) {
    const w = wMin * Math.pow(wMax / wMin, k / (nFreq - 1));
    // Plant G(jw) = Kp * exp(-j*w*theta) / (1 + j*w*tau)
    const gMag = Math.abs(kp) / Math.hypot(1, w * tau);
    const gPhase = (kp < 0 ? -Math.PI : 0) - Math.atan(w * tau) - w * theta;

    // Controller C(jw) = Kc * (1 + 1/(j*w*tauI) + j*w*tauD / (1 + j*w*tauD/10))
    const reC = 1 + (tauD > 0 ? (w * tauD) ** 2 * 0.1 / (1 + (w * tauD * 0.1) ** 2) : 0);
    const imC =
      (tauI > 1e-9 ? -1 / (w * tauI) : 0) +
      (tauD > 0 ? (w * tauD) / (1 + (w * tauD * 0.1) ** 2) : 0);
    const cMag = Math.abs(kc) * Math.hypot(reC, imC);
    const cPhase = (kc < 0 ? -Math.PI : 0) + Math.atan2(imC, reC);

    const lMag = Math.max(1e-12, gMag * cMag);
    const lPhaseDeg = ((gPhase + cPhase) * 180) / Math.PI;
    omega.push(roundTo(w, 5));
    magDb.push(roundTo(20 * Math.log10(lMag), 3));
    phaseDeg.push(roundTo(lPhaseDeg, 2));
  }

  // Gain crossover (|L| = 0 dB) -> Phase Margin; Phase crossover (angle = -180 deg) -> Gain Margin
  let phaseMarginDeg: number | null = null;
  let gainCrossoverRad: number | null = null;
  let gainMarginDb: number | null = null;
  let phaseCrossoverRad: number | null = null;

  for (let i = 0; i < nFreq - 1; i++) {
    if (gainCrossoverRad === null && magDb[i] >= 0 && magDb[i + 1] < 0) {
      const f = (0 - magDb[i]) / (magDb[i + 1] - magDb[i]);
      gainCrossoverRad = roundTo(omega[i] + f * (omega[i + 1] - omega[i]), 4);
      const ph = phaseDeg[i] + f * (phaseDeg[i + 1] - phaseDeg[i]);
      phaseMarginDeg = roundTo(180 + ph, 2);
    }
    if (phaseCrossoverRad === null && phaseDeg[i] >= -180 && phaseDeg[i + 1] < -180) {
      const f = (-180 - phaseDeg[i]) / (phaseDeg[i + 1] - phaseDeg[i]);
      phaseCrossoverRad = roundTo(omega[i] + f * (omega[i + 1] - omega[i]), 4);
      const mg = magDb[i] + f * (magDb[i + 1] - magDb[i]);
      gainMarginDb = roundTo(-mg, 2);
    }
  }

  return {
    time: timeArr,
    sp: spArr,
    pv: pvArr,
    op: opArr,
    metrics: {
      rise_time: riseTime,
      settling_time_2pct: settlingTime,
      overshoot_pct: roundTo(overshootPct, 2),
      iae: roundTo(iae, 3),
      ise: roundTo(ise, 3),
      itae: roundTo(itae, 3),
      steady_state_error: roundTo(finalErr, 4),
      stable,
    },
    bode: {
      omega,
      mag_db: magDb,
      phase_deg: phaseDeg,
      gain_margin_db: gainMarginDb,
      phase_margin_deg: phaseMarginDeg,
      gain_crossover_rad: gainCrossoverRad,
      phase_crossover_rad: phaseCrossoverRad,
    },
  };
}

// ---------------------------------------------------------------------------
// 3. Control Loop Performance Monitoring (CLPM: Harris Index, Oscillation, Stiction)
// ---------------------------------------------------------------------------

export interface ClpmRequest {
  dataset_id: string;
  pv_column: string;
  sp_column?: string | null;
  sp_constant?: number | null;
  op_column?: string | null;
  op_min?: number;
  op_max?: number;
  prediction_horizon?: number;
}

export interface ClpmResponse {
  pv_column: string;
  n_samples: number;
  mae: number;
  rmse: number;
  bias: number;
  harris_index: number; // 0..1 (1.0 = minimum-variance optimal)
  oscillation_index: number; // 0..1 (> 0.6 indicates sustained oscillation)
  dominant_period_samples: number | null;
  op_saturation_pct: number | null;
  valve_travel_total: number | null;
  stiction_score: number | null; // 0..1 (> 0.55 indicates suspected valve stiction/hunting)
  verdict:
    | 'Healthy / Well-Tuned'
    | 'Sluggish / Detuned'
    | 'Oscillatory / Aggressive Tuning'
    | 'Suspected Valve Stiction / Hunting'
    | 'Valve Saturated / Windup';
  recommendation: string;
  error_series: number[];
  acf: number[];
}

export function assessControlLoopPerformance(
  table: TabularDataset,
  req: Omit<ClpmRequest, 'dataset_id'>
): ClpmResponse {
  const rawPv = extractNumeric(table, req.pv_column);
  const rawSp = req.sp_column ? extractNumeric(table, req.sp_column) : null;
  const rawOp = req.op_column ? extractNumeric(table, req.op_column) : null;

  const pv: number[] = [];
  const sp: number[] = [];
  const op: number[] = [];
  const spFallback = req.sp_constant ?? (() => {
    const fin = rawPv.filter(Number.isFinite);
    return fin.length > 0 ? fin.reduce((a, b) => a + b, 0) / fin.length : 0;
  })();

  for (let i = 0; i < rawPv.length; i++) {
    if (!Number.isFinite(rawPv[i])) continue;
    const spv = rawSp && Number.isFinite(rawSp[i]) ? rawSp[i] : spFallback;
    pv.push(rawPv[i]);
    sp.push(spv);
    if (rawOp && Number.isFinite(rawOp[i])) op.push(rawOp[i]);
  }

  const n = pv.length;
  if (n < 25) {
    throw new ValidationError('CLPM requires at least 25 valid PV samples.');
  }

  const err = pv.map((v, i) => sp[i] - v);
  const bias = err.reduce((s, v) => s + v, 0) / n;
  const mae = err.reduce((s, v) => s + Math.abs(v), 0) / n;
  const mse = err.reduce((s, v) => s + v * v, 0) / n;
  const rmse = Math.sqrt(mse);

  // Centered error ACF up to lag 30
  const ec = err.map((v) => v - bias);
  const varE = ec.reduce((s, v) => s + v * v, 0) / n;
  const maxLag = Math.min(30, Math.floor(n / 3));
  const acf: number[] = [1];
  for (let lag = 1; lag <= maxLag; lag++) {
    let cov = 0;
    for (let i = lag; i < n; i++) cov += ec[i] * ec[i - lag];
    acf.push(varE > 1e-12 ? cov / (n * varE) : 0);
  }

  // Harris Minimum-Variance Index via Yule-Walker AR(p) innovation variance ratio
  // eta = sigma_mv^2 / sigma_y^2 (approximated with b-step ahead residual variance)
  const bHorizon = Math.max(1, Math.min(5, Math.round(req.prediction_horizon ?? 1)));
  let innovSse = 0;
  let innovCount = 0;
  // Fit AR(1)/AR(2) predictor at lag bHorizon
  const r1 = acf[bHorizon] ?? 0;
  const r2 = acf[Math.min(maxLag, bHorizon + 1)] ?? 0;
  const denom = Math.max(1e-6, 1 - (acf[1] ?? 0) ** 2);
  const phi1 = (r1 - (acf[1] ?? 0) * r2) / denom;
  const phi2 = (r2 - (acf[1] ?? 0) * r1) / denom;
  for (let i = bHorizon + 1; i < n; i++) {
    const pred = phi1 * ec[i - bHorizon] + phi2 * ec[i - bHorizon - 1];
    const resid = ec[i] - pred;
    innovSse += resid * resid;
    innovCount++;
  }
  const sigmaMv2 = innovCount > 0 ? innovSse / innovCount : varE;
  const harrisIndex = varE > 1e-12 ? Math.max(0, Math.min(1, sigmaMv2 / varE)) : 1;

  // Oscillation detection: find first negative trough then positive peak in ACF
  let oscIndex = 0;
  let domPeriod: number | null = null;
  let sawNeg = false;
  let minAcf = 0;
  for (let lag = 2; lag <= maxLag; lag++) {
    if (acf[lag] < minAcf) {
      minAcf = acf[lag];
      if (minAcf < -0.15) sawNeg = true;
    }
    if (sawNeg && acf[lag] > 0.25 && acf[lag] >= (acf[lag - 1] ?? 0) && acf[lag] >= (acf[lag + 1] ?? -1)) {
      domPeriod = lag;
      oscIndex = Math.min(1, Math.max(0, (acf[lag] - minAcf) / 1.4));
      break;
    }
  }

  // OP Saturation, Valve Travel & Stiction/Hunting Score
  let opSatPct: number | null = null;
  let valveTravel: number | null = null;
  let stictionScore: number | null = null;

  if (op.length >= 20) {
    const opMin = req.op_min ?? 0;
    const opMax = req.op_max ?? 100;
    const satBand = 0.01 * Math.max(1, opMax - opMin);
    let satCount = 0;
    let travel = 0;
    let flatPvSteps = 0;
    let opMovingSteps = 0;
    const pvSpan = Math.max(1e-6, Math.max(...pv) - Math.min(...pv));
    const opSpan = Math.max(1e-6, Math.max(...op) - Math.min(...op));

    for (let i = 0; i < op.length; i++) {
      if (op[i] <= opMin + satBand || op[i] >= opMax - satBand) satCount++;
      if (i > 0) {
        const dOp = Math.abs(op[i] - op[i - 1]);
        const dPv = Math.abs(pv[i] - pv[i - 1]);
        travel += dOp;
        if (dOp > 0.005 * opSpan) {
          opMovingSteps++;
          if (dPv < 0.004 * pvSpan) flatPvSteps++;
        }
      }
    }
    opSatPct = (satCount / op.length) * 100;
    valveTravel = travel;
    // Stiction signature: OP ramps while PV stays stuck, combined with limit-cycle oscillation
    const stickRatio = opMovingSteps > 5 ? flatPvSteps / opMovingSteps : 0;
    stictionScore = Math.min(1, 0.55 * stickRatio + 0.45 * oscIndex);
  }

  let verdict: ClpmResponse['verdict'] = 'Healthy / Well-Tuned';
  let recommendation = 'Loop tracks setpoint closely with low minimum-variance gap. No retuning required.';

  if (opSatPct !== null && opSatPct > 15) {
    verdict = 'Valve Saturated / Windup';
    recommendation = `Controller output is saturated ${opSatPct.toFixed(1)}% of the time. Inspect valve sizing, upstream supply pressure, or anti-windup limits.`;
  } else if (stictionScore !== null && stictionScore > 0.58 && oscIndex > 0.45) {
    verdict = 'Suspected Valve Stiction / Hunting';
    recommendation = 'OP ramps with delayed/stepwise PV response and limit-cycle hunting. Schedule control-valve stroke/positioner inspection before retuning.';
  } else if (oscIndex > 0.55) {
    verdict = 'Oscillatory / Aggressive Tuning';
    recommendation = `Sustained oscillation detected (period ≈ ${domPeriod ?? '?'} samples). Reduce proportional gain Kc by 25–40% or increase integral time τI (SIMC/Lambda).`;
  } else if (harrisIndex < 0.45) {
    verdict = 'Sluggish / Detuned';
    recommendation = `Harris Index (${harrisIndex.toFixed(2)}) shows significant unremoved predictable variance. Run a Step-Test FOPDT ID and apply SIMC PI tuning.`;
  }

  return {
    pv_column: req.pv_column,
    n_samples: n,
    mae: roundTo(mae, 4),
    rmse: roundTo(rmse, 4),
    bias: roundTo(bias, 4),
    harris_index: roundTo(harrisIndex, 4),
    oscillation_index: roundTo(oscIndex, 4),
    dominant_period_samples: domPeriod,
    op_saturation_pct: opSatPct !== null ? roundTo(opSatPct, 2) : null,
    valve_travel_total: valveTravel !== null ? roundTo(valveTravel, 2) : null,
    stiction_score: stictionScore !== null ? roundTo(stictionScore, 4) : null,
    verdict,
    recommendation,
    error_series: err.slice(0, 600).map((v) => roundTo(v, 4)),
    acf: acf.map((v) => roundTo(v, 4)),
  };
}
