/**
 * Mechanistic Exothermic CSTR ODE Simulator (A -> B with cooling jacket & PI control)
 * and Steady-State CSTR Series-Parallel Pilot Solver (A -> B -> C for DOE/RSM).
 *
 * Designed from exact steady-state mass & energy balances around the ignited operating point:
 *   TT-101 = 350.0 K, TT-102 = 317.0 K, LT-101 = 60.0 %, FT-101 = 100.0 L/min,
 *   FT-102 = 80.0 L/min, PT-101 = 2.10 bar, AT-101 = 0.260 mol/L,
 *   TC-101.OP = 50.0 %, LC-101.OP = 50.0 %.
 */

import { roundTo, SeededRandom } from './mathStats.ts';

export interface CstrRow {
  timestamp_min: number;
  'TT-101': number;
  'TT-102': number;
  'LT-101': number;
  'FT-101': number;
  'FT-102': number;
  'PT-101': number;
  'AT-101': number;
  'TC-101.OP': number;
  'LC-101.OP': number;
  fault_id: number;
  fault_label: string;
}

interface CstrState {
  V: number; // Liquid volume (L), nominal 1000 L -> 60% level
  Ca: number; // Concentration of A (mol/L), nominal 0.260 mol/L
  T: number; // Reactor core temperature (K), nominal 350.0 K
  Tj: number; // Cooling jacket temperature (K), nominal 317.0 K
  intT: number; // TC-101 integral state
  intL: number; // LC-101 integral state
  opT: number; // TC-101 output (%)
  opL: number; // LC-101 output (%)
  feedNoise: number; // AR(1) process feed disturbance
  tInNoise: number; // AR(1) feed temp disturbance
}

// Physical constants solved exactly for steady state at T=350K, Tj=317K, Ca=0.26, V=1000L
const V_MAX = 1000 / 0.6; // 1666.6667 L
const V_NOM = 1000.0;
const V_J = 250.0; // Jacket volume (L)
const RHO_CP = 4.18; // kJ/(L*K)
const CA0_NOM = 1.0; // mol/L
const F_IN_NOM = 100.0; // L/min
const F_C_NOM = 80.0; // L/min
const T_NOM = 350.0; // K
const TJ_NOM = 317.0; // K
const T_IN_NOM = 310.0; // K
const TC_IN_NOM = 295.0; // K
const CA_NOM = 0.26; // mol/L
const E_OVER_R = 6200.0; // K
const K_NOM = (F_IN_NOM / V_NOM) * ((CA0_NOM - CA_NOM) / CA_NOM); // 0.284615 min^-1
const Q_COOL_NOM = F_C_NOM * RHO_CP * (TJ_NOM - TC_IN_NOM); // 7356.8 kJ/min
const UA_NOM = Q_COOL_NOM / (T_NOM - TJ_NOM); // 222.9333 kJ/(min*K)
const Q_FEED_NOM = F_IN_NOM * RHO_CP * (T_NOM - T_IN_NOM); // 16720 kJ/min
const NEG_DH_RXN = (Q_FEED_NOM + Q_COOL_NOM) / (F_IN_NOM * (CA0_NOM - CA_NOM)); // 325.362 kJ/mol

interface SegmentSpec {
  start: number;
  end: number; // exclusive
  faultId: number;
  faultLabel: string;
  severity: number; // 1.0 nominal, ~0.88-1.12 for held-out campaign variation
}

// 1,500-minute two-campaign schedule:
// Campaign 1 (0..1019): Normal + all 4 faults (training regime)
// Campaign 2 (1020..1499): Held-out future episodes of all 4 faults + Normal (chronological test regime)
const BENCHMARK_SEGMENTS: SegmentSpec[] = [
  { start: 0, end: 200, faultId: 0, faultLabel: 'Normal', severity: 1.0 },
  { start: 200, end: 320, faultId: 1, faultLabel: 'Cooling_Valve_Stuck', severity: 1.0 },
  { start: 320, end: 380, faultId: 0, faultLabel: 'Normal', severity: 1.0 },
  { start: 380, end: 500, faultId: 2, faultLabel: 'Feed_Temp_Disturbance', severity: 1.0 },
  { start: 500, end: 560, faultId: 0, faultLabel: 'Normal', severity: 1.0 },
  { start: 560, end: 690, faultId: 3, faultLabel: 'Jacket_Fouling', severity: 1.0 },
  { start: 690, end: 750, faultId: 0, faultLabel: 'Normal', severity: 1.0 },
  { start: 750, end: 870, faultId: 4, faultLabel: 'Level_Sensor_Drift', severity: 1.0 },
  { start: 870, end: 1020, faultId: 0, faultLabel: 'Normal', severity: 1.0 },
  // --- Chronological Campaign 2 (Test Regime, starts at t=1020) ---
  { start: 1020, end: 1100, faultId: 1, faultLabel: 'Cooling_Valve_Stuck', severity: 0.94 },
  { start: 1100, end: 1140, faultId: 0, faultLabel: 'Normal', severity: 1.0 },
  { start: 1140, end: 1220, faultId: 2, faultLabel: 'Feed_Temp_Disturbance', severity: 1.06 },
  { start: 1220, end: 1260, faultId: 0, faultLabel: 'Normal', severity: 1.0 },
  { start: 1260, end: 1350, faultId: 3, faultLabel: 'Jacket_Fouling', severity: 0.95 },
  { start: 1350, end: 1390, faultId: 0, faultLabel: 'Normal', severity: 1.0 },
  { start: 1390, end: 1470, faultId: 4, faultLabel: 'Level_Sensor_Drift', severity: 1.05 },
  { start: 1470, end: 1500, faultId: 0, faultLabel: 'Normal', severity: 1.0 },
];

function createSteadyState(): CstrState {
  return {
    V: V_NOM,
    Ca: CA_NOM,
    T: T_NOM,
    Tj: TJ_NOM,
    intT: 0,
    intL: 0,
    opT: 50.0,
    opL: 50.0,
    feedNoise: 0,
    tInNoise: 0,
  };
}

function arrheniusK(T: number): number {
  const safeT = Math.max(250, Math.min(480, T));
  return K_NOM * Math.exp(-E_OVER_R * (1 / safeT - 1 / T_NOM));
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function rk4Step(
  V: number,
  Ca: number,
  T: number,
  Tj: number,
  dt: number,
  fIn: number,
  fOut: number,
  fCool: number,
  tIn: number,
  ua: number
): [number, number, number, number] {
  const deriv = (v: number, ca: number, temp: number, tj: number): [number, number, number, number] => {
    const safeV = Math.max(200, v);
    const kT = arrheniusK(temp);
    const dV = fIn - fOut;
    const dCa = (fIn / safeV) * (CA0_NOM - ca) - kT * ca;
    const dT =
      (fIn / safeV) * (tIn - temp) +
      (NEG_DH_RXN * kT * ca) / RHO_CP -
      (ua * (temp - tj)) / (safeV * RHO_CP);
    const dTj =
      (fCool / V_J) * (TC_IN_NOM - tj) + (ua * (temp - tj)) / (V_J * RHO_CP);
    return [dV, dCa, dT, dTj];
  };

  const k1 = deriv(V, Ca, T, Tj);
  const k2 = deriv(
    V + 0.5 * dt * k1[0],
    Ca + 0.5 * dt * k1[1],
    T + 0.5 * dt * k1[2],
    Tj + 0.5 * dt * k1[3]
  );
  const k3 = deriv(
    V + 0.5 * dt * k2[0],
    Ca + 0.5 * dt * k2[1],
    T + 0.5 * dt * k2[2],
    Tj + 0.5 * dt * k2[3]
  );
  const k4 = deriv(V + dt * k3[0], Ca + dt * k3[1], T + dt * k3[2], Tj + dt * k3[3]);

  return [
    clamp(V + (dt / 6) * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]), 250, V_MAX * 0.98),
    clamp(Ca + (dt / 6) * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]), 0.005, 1.0),
    clamp(T + (dt / 6) * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]), 275, 440),
    clamp(Tj + (dt / 6) * (k1[3] + 2 * k2[3] + 2 * k3[3] + k4[3]), 275, 420),
  ];
}

export function generateCstrBenchmarkDataset(seed = 202604): CstrRow[] {
  const rng = new SeededRandom(seed);
  const rows: CstrRow[] = [];

  for (const seg of BENCHMARK_SEGMENTS) {
    // Re-equilibrate cleanly at start of each campaign segment so Normal windows
    // are stationary and never contaminated by post-fault recovery snaps
    const state = createSteadyState();
    // 10-minute silent steady burn-in with natural process noise
    for (let b = 0; b < 10; b++) {
      state.feedNoise = 0.85 * state.feedNoise + rng.normal(0, 0.45);
      state.tInNoise = 0.85 * state.tInNoise + rng.normal(0, 0.12);
    }

    const segLen = seg.end - seg.start;
    for (let localT = 0; localT < segLen; localT++) {
      const tMin = seg.start + localT;

      // Smooth AR(1) background process disturbances
      state.feedNoise = 0.86 * state.feedNoise + rng.normal(0, 0.55);
      state.tInNoise = 0.86 * state.tInNoise + rng.normal(0, 0.14);

      const fIn = clamp(F_IN_NOM + state.feedNoise, 92, 108);
      let tIn = T_IN_NOM + state.tInNoise;
      let ua = UA_NOM;
      let levelBias = 0;

      // Progressive fault ramp (0 -> 1 over first ~20-28 minutes for realistic incipient onset)
      const rampFast = Math.min(1, (localT + 1) / 18);
      const rampMed = Math.min(1, (localT + 1) / 24);
      const rampSlow = Math.min(1, (localT + 1) / 30);

      // Determine physical fault effects
      if (seg.faultId === 2) {
        // Feed_Temp_Disturbance: gradual +14 K inlet feed heating
        tIn += 14.0 * seg.severity * rampMed;
      } else if (seg.faultId === 3) {
        // Jacket_Fouling: progressive heat-transfer fouling up to 38% UA loss
        ua = UA_NOM * (1 - 0.38 * seg.severity * rampSlow);
      } else if (seg.faultId === 4) {
        // Level_Sensor_Drift: progressive positive drift on LT-101 up to +16%
        levelBias = 16.0 * seg.severity * rampSlow;
      }

      // PI Control update (sub-stepped at dt = 0.1 min for numerical accuracy)
      const subSteps = 10;
      const dt = 1.0 / subSteps;
      let fCoolActual = F_C_NOM;
      for (let s = 0; s < subSteps; s++) {
        const levelTrue = (state.V / V_MAX) * 100.0;
        const levelMeas = levelTrue + levelBias;

        // TC-101 PI (direct acting: higher T -> open cooling valve)
        const errT = state.T - T_NOM;
        const kpT = 4.2;
        const kiT = 0.38;
        const rawOpT = 50.0 + kpT * errT + kiT * state.intT;
        const clampedOpT = clamp(rawOpT, 5, 98);
        // Back-calculation anti-windup
        if ((rawOpT === clampedOpT) || (rawOpT > 98 && errT < 0) || (rawOpT < 5 && errT > 0)) {
          state.intT += errT * dt;
        }
        state.opT = clampedOpT;

        // LC-101 PI (direct acting: higher L -> open outlet valve)
        const errL = levelMeas - 60.0;
        const kpL = 2.4;
        const kiL = 0.18;
        const rawOpL = 50.0 + kpL * errL + kiL * state.intL;
        const clampedOpL = clamp(rawOpL, 5, 98);
        if ((rawOpL === clampedOpL) || (rawOpL > 98 && errL < 0) || (rawOpL < 5 && errL > 0)) {
          state.intL += errL * dt;
        }
        state.opL = clampedOpL;

        // Valve flows
        const fOut = clamp(2.0 * state.opL, 10, 196);
        let valvePosCool = state.opT;
        if (seg.faultId === 1) {
          // Cooling_Valve_Stuck: cooling valve stem sticks partially closed (50% -> ~33%)
          // so FT-102 drops while TC-101.OP climbs trying to open it -> exothermic heating!
          const stuckPos = 50.0 - 17.0 * seg.severity * rampFast;
          valvePosCool = Math.min(state.opT, stuckPos);
        }
        fCoolActual = clamp(1.6 * valvePosCool, 10, 158);

        const [nV, nCa, nT, nTj] = rk4Step(
          state.V,
          state.Ca,
          state.T,
          state.Tj,
          dt,
          fIn,
          fOut,
          fCoolActual,
          tIn,
          ua
        );
        state.V = nV;
        state.Ca = nCa;
        state.T = nT;
        state.Tj = nTj;
      }

      const levelTrue = (state.V / V_MAX) * 100.0;
      const levelSensor = clamp(levelTrue + levelBias + rng.normal(0, 0.35), 2, 99);
      const tt101 = state.T + rng.normal(0, 0.35);
      const tt102 = state.Tj + rng.normal(0, 0.42);
      const ft101 = clamp(fIn + rng.normal(0, 0.65), 10, 180);
      const ft102 = clamp(fCoolActual + rng.normal(0, 0.9), 5, 175);

      // Headspace pressure via Antoine-like exponential vapor pressure + gas pad
      const vaporDelta = 0.58 * (Math.exp(0.055 * (state.T - T_NOM)) - 1.0);
      const gasPad = 1.52 * (state.T / T_NOM) + 0.58;
      const pt101 = clamp(
        gasPad + vaporDelta + 0.004 * (levelTrue - 60.0) + rng.normal(0, 0.018),
        0.8,
        5.0
      );
      const at101 = clamp(state.Ca + rng.normal(0, 0.0055), 0.01, 1.0);

      // During Level_Sensor_Drift, LC-101 sees apparent high level and drives outlet valve
      const tcOp = clamp(state.opT + rng.normal(0, 0.25), 0, 100);
      const lcOp = clamp(state.opL + rng.normal(0, 0.25), 0, 100);

      rows.push({
        timestamp_min: tMin,
        'TT-101': roundTo(tt101, 3),
        'TT-102': roundTo(tt102, 3),
        'LT-101': roundTo(levelSensor, 3),
        'FT-101': roundTo(ft101, 3),
        'FT-102': roundTo(ft102, 3),
        'PT-101': roundTo(pt101, 4),
        'AT-101': roundTo(at101, 4),
        'TC-101.OP': roundTo(tcOp, 3),
        'LC-101.OP': roundTo(lcOp, 3),
        fault_id: seg.faultId,
        fault_label: seg.faultLabel,
      });
    }
  }

  return rows;
}

export function cstrRowsToCsv(rows: CstrRow[]): string {
  const cols: Array<keyof CstrRow> = [
    'timestamp_min',
    'TT-101',
    'TT-102',
    'LT-101',
    'FT-101',
    'FT-102',
    'PT-101',
    'AT-101',
    'TC-101.OP',
    'LC-101.OP',
    'fault_id',
    'fault_label',
  ];
  const lines = [cols.join(',')];
  for (const r of rows) {
    lines.push(cols.map((c) => String(r[c])).join(','));
  }
  return lines.join('\n') + '\n';
}

/**
 * Mechanistic Steady-State Exothermic CSTR Series-Parallel Kinetics Solver (A -> B -> C)
 * for DOE / RSM Pilot-Plant Yield Simulation.
 *
 * Uses natural physical inputs (temperature K, feed flowrate L/min, feed concentration or
 * coolant flowrate) so changing factor physical bounds genuinely alters reaction kinetics,
 * residence time tau = V / F, and selectivity Y_B = (k1 * tau) / ((1 + k1 * tau) * (1 + k2 * tau)).
 */
export function simulateMechanisticCstrYield(params: {
  tempK: number;
  feedFlowLMin: number;
  thirdNatural?: number;
  thirdKind?: 'concentration' | 'coolant' | 'catalyst';
  fourthNatural?: number;
  reactorVolumeL?: number;
}): number {
  const V = params.reactorVolumeL ?? 1000.0;
  const T = clamp(params.tempK, 270, 460);
  const F = Math.max(5.0, params.feedFlowLMin);

  // Effective internal temperature slightly modulated by coolant heat removal or catalyst activity
  let tEff = T;
  let k1Mod = 1.0;
  let k2Mod = 1.0;

  if (params.thirdNatural !== undefined) {
    if (params.thirdKind === 'concentration') {
      // Higher feed concentration boosts main reaction rate slightly and increases adiabatic hot-spot risk
      const ca0 = clamp(params.thirdNatural, 0.1, 5.0);
      k1Mod *= Math.pow(ca0 / 1.0, 0.22);
      k2Mod *= Math.pow(ca0 / 1.0, 0.55);
    } else if (params.thirdKind === 'coolant') {
      // Coolant flowrate improves jacket heat-transfer coefficient U ~ F_c^0.4, suppressing hot-spot side-reaction
      const fc = clamp(params.thirdNatural, 10, 250);
      const hotSpotPenalty = 6.5 * Math.pow(80.0 / fc, 0.45) - 6.5;
      tEff += hotSpotPenalty;
    } else {
      // Generic 3rd factor modulation around its scale
      const rel = clamp(params.thirdNatural, 0.01, 1000);
      k1Mod *= 1 + 0.04 * Math.log(rel / 1.0 + 1);
    }
  }

  if (params.fourthNatural !== undefined && Number.isFinite(params.fourthNatural)) {
    k1Mod *= 1 + 0.02 * Math.tanh(params.fourthNatural * 0.01);
  }

  // Residence time tau (min)
  const tau = V / F;

  // Series-parallel Arrhenius kinetics:
  // A -> B (desired product, moderate activation energy E1/R = 5200 K)
  // B -> C (undesired degradation, higher activation energy E2/R = 9800 K)
  // Calibrated so optimum yield (~90%) occurs near T ~ 332-340 K, F ~ 90-100 L/min
  const T_ref = 335.0;
  const k1 = 0.88 * k1Mod * Math.exp(-5200 * (1 / tEff - 1 / T_ref));
  const k2 = 0.0042 * k2Mod * Math.exp(-9800 * (1 / tEff - 1 / T_ref));

  // Exact steady-state CSTR yield of intermediate B in A -> B -> C:
  // C_B / C_A0 = (k1 * tau) / ((1 + k1 * tau) * (1 + k2 * tau))
  const yieldFrac = (k1 * tau) / ((1 + k1 * tau) * (1 + k2 * tau));
  return clamp(yieldFrac * 100.0, 0, 100);
}

export interface MechanisticCstrMultiResponse {
  yield_pct: number;
  impurity_pct: number;
  cooling_duty_kw: number;
}

/**
 * Multi-Response Steady-State Exothermic CSTR Solver (A -> B -> C) returning
 * competing industrial objectives for Multi-Response DOE / Desirability optimization:
 *   - yield_pct: Desired intermediate B yield (%) — maximize
 *   - impurity_pct: Over-reaction byproduct C (%) — minimize
 *   - cooling_duty_kw: Jacket heat-removal utility load (kW) — minimize
 */
export function simulateMechanisticCstrMultiResponse(params: {
  tempK: number;
  feedFlowLMin: number;
  thirdNatural?: number;
  thirdKind?: 'concentration' | 'coolant' | 'catalyst';
  fourthNatural?: number;
  reactorVolumeL?: number;
}): MechanisticCstrMultiResponse {
  const V = params.reactorVolumeL ?? 1000.0;
  const T = clamp(params.tempK, 270, 460);
  const F = Math.max(5.0, params.feedFlowLMin);

  let tEff = T;
  let k1Mod = 1.0;
  let k2Mod = 1.0;
  let ca0 = CA0_NOM;

  if (params.thirdNatural !== undefined) {
    if (params.thirdKind === 'concentration') {
      ca0 = clamp(params.thirdNatural, 0.1, 5.0);
      k1Mod *= Math.pow(ca0 / 1.0, 0.22);
      k2Mod *= Math.pow(ca0 / 1.0, 0.55);
    } else if (params.thirdKind === 'coolant') {
      const fc = clamp(params.thirdNatural, 10, 250);
      const hotSpotPenalty = 6.5 * Math.pow(80.0 / fc, 0.45) - 6.5;
      tEff += hotSpotPenalty;
    } else {
      const rel = clamp(params.thirdNatural, 0.01, 1000);
      k1Mod *= 1 + 0.04 * Math.log(rel / 1.0 + 1);
    }
  }

  if (params.fourthNatural !== undefined && Number.isFinite(params.fourthNatural)) {
    k1Mod *= 1 + 0.02 * Math.tanh(params.fourthNatural * 0.01);
  }

  const tau = V / F;
  const T_ref = 335.0;
  const k1 = 0.88 * k1Mod * Math.exp(-5200 * (1 / tEff - 1 / T_ref));
  const k2 = 0.0042 * k2Mod * Math.exp(-9800 * (1 / tEff - 1 / T_ref));

  const denom = (1 + k1 * tau) * (1 + k2 * tau);
  const convA = (k1 * tau) / (1 + k1 * tau);
  const yieldFrac = (k1 * tau) / denom;
  const impurityFrac = (k1 * k2 * tau * tau) / denom;

  // Exothermic heat generation minus sensible feed heating, converted from kJ/min to kW
  const qGenKjMin = F * ca0 * (290.0 * convA + 145.0 * impurityFrac);
  const qSensKjMin = F * RHO_CP * (T - T_IN_NOM) * 0.35;
  const qCoolKw = clamp((qGenKjMin - qSensKjMin) / 60.0 + 0.08 * (T - 300.0) * (F / 100.0), 5, 1200);

  return {
    yield_pct: clamp(yieldFrac * 100.0, 0, 100),
    impurity_pct: clamp(impurityFrac * 100.0, 0, 100),
    cooling_duty_kw: qCoolKw,
  };
}
