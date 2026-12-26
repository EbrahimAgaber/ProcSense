import type { FlowsheetSheet, PIDNodeKind } from '../types';

// ---------------------------------------------------------------------------
// 1. Live Flowsheet Mass Balance Checker (Per-Unit + Plant Envelope)
// ---------------------------------------------------------------------------

export type MassBalanceStatus = 'balanced' | 'warning' | 'unbalanced' | 'incomplete';

export interface UnitMassBalanceRow {
  sheetId: string;
  sheetName: string;
  nodeId: string;
  tagId: string;
  kind: PIDNodeKind;
  label: string;
  inStreamsCount: number;
  outStreamsCount: number;
  missingFlowStreams: number;
  massInKgH: number;
  massOutKgH: number;
  imbalanceKgH: number;
  imbalancePct: number | null;
  moleInKmolH: number;
  moleOutKmolH: number;
  status: MassBalanceStatus;
}

export interface PlantMassBalanceAudit {
  units: UnitMassBalanceRow[];
  envelopeFeedsCount: number;
  envelopeProductsCount: number;
  envelopeMassInKgH: number;
  envelopeMassOutKgH: number;
  envelopeImbalanceKgH: number;
  envelopeImbalancePct: number | null;
  envelopeStatus: MassBalanceStatus;
  balancedUnits: number;
  warningUnits: number;
  unbalancedUnits: number;
  incompleteUnits: number;
}

const PROCESS_UNIT_KINDS = new Set<PIDNodeKind>([
  'cstr',
  'column',
  'heatExchanger',
  'pump',
  'compressor',
  'separator',
  'heater',
  'condenser',
  'boiler',
  'tank',
  'mixer',
  'filter',
  'valve',
  'gateValve',
  'checkValve',
  'autoclave',
  'tubeFurnace',
  'fixedBedReactor',
  'syringePump',
]);

function roundVal(n: number, digits = 3): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function classifyImbalance(
  massIn: number,
  massOut: number,
  inCount: number,
  outCount: number,
  missingFlows: number,
  tolerancePct: number
): { imbalanceKgH: number; imbalancePct: number | null; status: MassBalanceStatus } {
  const imbalanceKgH = roundVal(massOut - massIn, 2);
  if (inCount === 0 || outCount === 0 || (massIn <= 0 && massOut <= 0) || missingFlows > 0) {
    return {
      imbalanceKgH,
      imbalancePct: null,
      status: 'incomplete',
    };
  }
  const ref = Math.max(Math.abs(massIn), Math.abs(massOut), 1e-9);
  const pct = roundVal((Math.abs(massOut - massIn) / ref) * 100, 2);
  if (pct <= tolerancePct) {
    return { imbalanceKgH, imbalancePct: pct, status: 'balanced' };
  }
  if (pct <= Math.max(tolerancePct * 3, 5)) {
    return { imbalanceKgH, imbalancePct: pct, status: 'warning' };
  }
  return { imbalanceKgH, imbalancePct: pct, status: 'unbalanced' };
}

export function auditFlowsheetMassBalance(
  sheets: readonly FlowsheetSheet[],
  tolerancePct = 1.0
): PlantMassBalanceAudit {
  const units: UnitMassBalanceRow[] = [];

  let envelopeFeedsCount = 0;
  let envelopeProductsCount = 0;
  let envelopeMassIn = 0;
  let envelopeMassOut = 0;
  let envelopeMissing = 0;

  for (const sheet of sheets) {
    const processEdges = sheet.edges.filter((e) => {
      const st = e.data?.streamType ?? 'process';
      return st === 'process';
    });

    const nodeById = new Map(sheet.nodes.map((n) => [n.id, n]));

    for (const node of sheet.nodes) {
      if (!PROCESS_UNIT_KINDS.has(node.data.kind)) continue;
      const incoming = processEdges.filter((e) => e.target === node.id);
      const outgoing = processEdges.filter((e) => e.source === node.id);
      if (incoming.length === 0 && outgoing.length === 0) continue;

      let massIn = 0;
      let massOut = 0;
      let moleIn = 0;
      let moleOut = 0;
      let missingFlows = 0;

      for (const e of incoming) {
        const mf = e.data?.stream?.massFlowKgH;
        const nMol = e.data?.stream?.moleFlowKmolH;
        if (typeof mf === 'number' && Number.isFinite(mf)) {
          massIn += mf;
        } else {
          missingFlows += 1;
        }
        if (typeof nMol === 'number' && Number.isFinite(nMol)) moleIn += nMol;
      }

      for (const e of outgoing) {
        const mf = e.data?.stream?.massFlowKgH;
        const nMol = e.data?.stream?.moleFlowKmolH;
        if (typeof mf === 'number' && Number.isFinite(mf)) {
          massOut += mf;
        } else {
          missingFlows += 1;
        }
        if (typeof nMol === 'number' && Number.isFinite(nMol)) moleOut += nMol;
      }

      // Boundary feeds: units with only outgoing process streams (e.g. feed pump or feed tank)
      if (incoming.length === 0 && outgoing.length > 0) {
        for (const e of outgoing) {
          const mf = e.data?.stream?.massFlowKgH;
          if (typeof mf === 'number' && Number.isFinite(mf)) {
            envelopeFeedsCount += 1;
            envelopeMassIn += mf;
          } else {
            envelopeMissing += 1;
          }
        }
      }

      // Boundary products: units with only incoming process streams (e.g. product tank or outlet flag)
      if (outgoing.length === 0 && incoming.length > 0) {
        for (const e of incoming) {
          const mf = e.data?.stream?.massFlowKgH;
          if (typeof mf === 'number' && Number.isFinite(mf)) {
            envelopeProductsCount += 1;
            envelopeMassOut += mf;
          } else {
            envelopeMissing += 1;
          }
        }
      }

      // Also count boundary stream flags & off-page connectors
      if (incoming.length > 0 && outgoing.length > 0) {
        const cls = classifyImbalance(
          massIn,
          massOut,
          incoming.length,
          outgoing.length,
          missingFlows,
          tolerancePct
        );
        units.push({
          sheetId: sheet.id,
          sheetName: sheet.name,
          nodeId: node.id,
          tagId: node.data.tagId,
          kind: node.data.kind,
          label: node.data.label || node.data.tagId,
          inStreamsCount: incoming.length,
          outStreamsCount: outgoing.length,
          missingFlowStreams: missingFlows,
          massInKgH: roundVal(massIn, 2),
          massOutKgH: roundVal(massOut, 2),
          imbalanceKgH: cls.imbalanceKgH,
          imbalancePct: cls.imbalancePct,
          moleInKmolH: roundVal(moleIn, 2),
          moleOutKmolH: roundVal(moleOut, 2),
          status: cls.status,
        });
      }
    }

    // Include edges originating from or terminating at streamFlag nodes in the plant envelope
    for (const e of processEdges) {
      const src = nodeById.get(e.source);
      const tgt = nodeById.get(e.target);
      const mf = e.data?.stream?.massFlowKgH;
      if (src?.data.kind === 'streamFlag') {
        if (typeof mf === 'number' && Number.isFinite(mf)) {
          envelopeFeedsCount += 1;
          envelopeMassIn += mf;
        } else {
          envelopeMissing += 1;
        }
      }
      if (tgt?.data.kind === 'streamFlag') {
        if (typeof mf === 'number' && Number.isFinite(mf)) {
          envelopeProductsCount += 1;
          envelopeMassOut += mf;
        } else {
          envelopeMissing += 1;
        }
      }
    }
  }

  const envCls = classifyImbalance(
    envelopeMassIn,
    envelopeMassOut,
    envelopeFeedsCount,
    envelopeProductsCount,
    envelopeMissing,
    tolerancePct
  );

  return {
    units,
    envelopeFeedsCount,
    envelopeProductsCount,
    envelopeMassInKgH: roundVal(envelopeMassIn, 2),
    envelopeMassOutKgH: roundVal(envelopeMassOut, 2),
    envelopeImbalanceKgH: envCls.imbalanceKgH,
    envelopeImbalancePct: envCls.imbalancePct,
    envelopeStatus: envCls.status,
    balancedUnits: units.filter((u) => u.status === 'balanced').length,
    warningUnits: units.filter((u) => u.status === 'warning').length,
    unbalancedUnits: units.filter((u) => u.status === 'unbalanced').length,
    incompleteUnits: units.filter((u) => u.status === 'incomplete').length,
  };
}

// ---------------------------------------------------------------------------
// 2. Equipment Sizing Calculators (ISA-75.01, Darcy-Weisbach, LMTD, Pumps, Vessels)
// ---------------------------------------------------------------------------

/** Control Valve Cv Sizing (ISA-75.01 / IEC 60534 Liquid Service) */
export interface ValveCvInput {
  flowM3H: number; // Volumetric flowrate (m³/h)
  specificGravity: number; // Relative to water at 15.6°C
  inletPressureBar: number; // P1 (bar abs)
  outletPressureBar: number; // P2 (bar abs)
  vaporPressureBar: number; // Pv (bar abs)
  criticalPressureBar?: number; // Pc (bar abs, default 220.6 for water)
  recoveryFactorFl?: number; // FL (default 0.85 for globe valve)
}

export interface ValveCvResult {
  requiredCv: number;
  requiredKv: number;
  deltaPBar: number;
  chokedDeltaPBar: number;
  isChoked: boolean;
  cavitationRisk: 'none' | 'incipient' | 'choked';
  recommendedRatedCv: number;
  estimatedOpeningPct: number;
  warnings: string[];
}

export function calculateLiquidValveCv(input: ValveCvInput): ValveCvResult {
  const warnings: string[] = [];
  const q = Math.max(0, input.flowM3H);
  const sg = Math.max(0.05, input.specificGravity);
  const p1 = Math.max(0.01, input.inletPressureBar);
  const p2 = Math.max(0.001, input.outletPressureBar);
  const pv = Math.max(0, input.vaporPressureBar);
  const pc = Math.max(pv + 1, input.criticalPressureBar ?? 220.6);
  const fl = Math.max(0.3, Math.min(0.99, input.recoveryFactorFl ?? 0.85));

  const dpActual = Math.max(0.001, p1 - p2);
  if (p2 >= p1) {
    warnings.push('Outlet pressure P₂ must be lower than inlet pressure P₁ for forward flow.');
  }

  // ISA-75.01 liquid critical pressure ratio factor FF
  const ff = Math.max(0.1, 0.96 - 0.28 * Math.sqrt(Math.min(pv / pc, 1)));
  const dpChoked = Math.max(0.001, fl * fl * (p1 - ff * pv));
  const isChoked = dpActual >= dpChoked;
  const dpEffective = isChoked ? dpChoked : dpActual;

  // Kv = Q(m³/h) * sqrt(SG / dP(bar)), Cv = 1.156 * Kv
  const kv = q * Math.sqrt(sg / dpEffective);
  const cv = kv * 1.156;

  let cavitationRisk: ValveCvResult['cavitationRisk'] = 'none';
  if (isChoked) {
    cavitationRisk = 'choked';
    warnings.push(
      `Choked / flashing flow detected (ΔP ${dpActual.toFixed(2)} bar ≥ ΔP_choked ${dpChoked.toFixed(2)} bar). Consider multi-stage anti-cavitation trim.`
    );
  } else if (dpActual >= 0.7 * dpChoked || p2 <= pv * 1.15) {
    cavitationRisk = 'incipient';
    warnings.push('Operating near incipient cavitation boundary — verify downstream backpressure.');
  }

  // Rule of thumb: design flow at ~70% of rated Cv (equal-percentage trim)
  const ratedCv = cv > 0 ? cv / 0.7 : 0;
  const estOpening = ratedCv > 0 ? Math.min(98, (cv / ratedCv) * 100) : 0;

  return {
    requiredCv: roundVal(cv, 2),
    requiredKv: roundVal(kv, 2),
    deltaPBar: roundVal(dpActual, 3),
    chokedDeltaPBar: roundVal(dpChoked, 3),
    isChoked,
    cavitationRisk,
    recommendedRatedCv: roundVal(ratedCv, 2),
    estimatedOpeningPct: roundVal(estOpening, 1),
    warnings,
  };
}

/** Centrifugal Pump Hydraulic & Brake Power Calculator */
export interface PumpSizingInput {
  flowM3H: number;
  densityKgM3: number;
  differentialPressureBar: number;
  pumpEfficiencyPct: number;
  motorEfficiencyPct?: number;
  suctionPressureBar?: number;
  vaporPressureBar?: number;
  npshRequiredM?: number;
}

export interface PumpSizingResult {
  differentialHeadM: number;
  hydraulicPowerKw: number;
  shaftPowerKw: number;
  electricalPowerKw: number;
  npshAvailableM: number | null;
  npshMarginM: number | null;
  warnings: string[];
}

export function calculatePumpSizing(input: PumpSizingInput): PumpSizingResult {
  const warnings: string[] = [];
  const g = 9.80665;
  const qM3S = Math.max(0, input.flowM3H) / 3600;
  const rho = Math.max(10, input.densityKgM3);
  const dpPa = Math.max(0, input.differentialPressureBar) * 1e5;
  const etaPump = Math.max(0.05, Math.min(0.98, input.pumpEfficiencyPct / 100));
  const etaMotor = Math.max(0.5, Math.min(0.99, (input.motorEfficiencyPct ?? 93) / 100));

  const headM = dpPa / (rho * g);
  const hydKw = (qM3S * dpPa) / 1000;
  const shaftKw = hydKw / etaPump;
  const elecKw = shaftKw / etaMotor;

  let npshAvailableM: number | null = null;
  let npshMarginM: number | null = null;
  if (
    typeof input.suctionPressureBar === 'number' &&
    typeof input.vaporPressureBar === 'number'
  ) {
    npshAvailableM = roundVal(
      ((input.suctionPressureBar - input.vaporPressureBar) * 1e5) / (rho * g),
      2
    );
    if (typeof input.npshRequiredM === 'number') {
      npshMarginM = roundVal(npshAvailableM - input.npshRequiredM, 2);
      if (npshMarginM < 0.6) {
        warnings.push(
          `Low NPSH margin (${npshMarginM.toFixed(2)} m < 0.60 m recommended) — cavitation risk at impeller eye.`
        );
      }
    }
  }

  if (etaPump < 0.45) {
    warnings.push('Pump hydraulic efficiency is below 45% — verify operating point relative to BEP.');
  }

  return {
    differentialHeadM: roundVal(headM, 2),
    hydraulicPowerKw: roundVal(hydKw, 3),
    shaftPowerKw: roundVal(shaftKw, 3),
    electricalPowerKw: roundVal(elecKw, 3),
    npshAvailableM,
    npshMarginM,
    warnings,
  };
}

/** Pipe Hydraulics & Darcy-Weisbach Pressure Drop Calculator */
export interface PipeHydraulicsInput {
  massFlowKgH: number;
  densityKgM3: number;
  viscosityCp: number;
  innerDiameterMm: number;
  pipeLengthM: number;
  roughnessMm?: number; // Default 0.045 mm (commercial carbon steel)
}

export interface PipeHydraulicsResult {
  velocityMS: number;
  reynoldsNumber: number;
  flowRegime: 'Laminar' | 'Transitional' | 'Turbulent';
  frictionFactor: number;
  pressureDropBar: number;
  pressureDropBarPer100m: number;
  velocityStatus: 'optimal' | 'low' | 'high';
  warnings: string[];
}

export function calculatePipeHydraulics(input: PipeHydraulicsInput): PipeHydraulicsResult {
  const warnings: string[] = [];
  const mDot = Math.max(0, input.massFlowKgH) / 3600; // kg/s
  const rho = Math.max(0.1, input.densityKgM3);
  const mu = Math.max(1e-5, input.viscosityCp * 1e-3); // Pa·s
  const d = Math.max(0.002, input.innerDiameterMm / 1000); // m
  const length = Math.max(0.1, input.pipeLengthM);
  const eps = Math.max(0, (input.roughnessMm ?? 0.045) / 1000);

  const area = (Math.PI * d * d) / 4;
  const qM3S = mDot / rho;
  const v = qM3S / area;
  const re = (rho * v * d) / mu;

  let regime: PipeHydraulicsResult['flowRegime'] = 'Turbulent';
  let f = 0.02;
  if (re <= 1e-6) {
    regime = 'Laminar';
    f = 0;
  } else if (re < 2300) {
    regime = 'Laminar';
    f = 64 / re;
  } else {
    regime = re < 4000 ? 'Transitional' : 'Turbulent';
    // Haaland explicit approximation of Colebrook-White (accurate within ~1.5%)
    const term = Math.pow(eps / (3.7 * d), 1.11) + 6.9 / re;
    const invSqrtF = -1.8 * Math.log10(Math.max(term, 1e-12));
    f = 1 / (invSqrtF * invSqrtF);
  }

  const dpPa = f * (length / d) * 0.5 * rho * v * v;
  const dpBar = dpPa / 1e5;
  const dpPer100m = (dpBar / length) * 100;

  let velocityStatus: PipeHydraulicsResult['velocityStatus'] = 'optimal';
  const isGasLike = rho < 50;
  const maxVel = isGasLike ? 25 : 3.5;
  const minVel = isGasLike ? 3 : 0.6;
  if (v > maxVel) {
    velocityStatus = 'high';
    warnings.push(
      `High line velocity (${v.toFixed(2)} m/s > ${maxVel} m/s guideline) — consider next larger nominal pipe size.`
    );
  } else if (v > 0 && v < minVel) {
    velocityStatus = 'low';
    warnings.push(
      `Low line velocity (${v.toFixed(2)} m/s < ${minVel} m/s) — potential solids settling or oversized pipe.`
    );
  }

  return {
    velocityMS: roundVal(v, 3),
    reynoldsNumber: Math.round(re),
    flowRegime: regime,
    frictionFactor: roundVal(f, 5),
    pressureDropBar: roundVal(dpBar, 4),
    pressureDropBarPer100m: roundVal(dpPer100m, 4),
    velocityStatus,
    warnings,
  };
}

/** Heat Exchanger LMTD & Required Heat Transfer Area Calculator */
export interface HeatExchangerInput {
  hotMassFlowKgH: number;
  hotCpKjKgK: number;
  hotInC: number;
  hotOutC: number;
  coldInC: number;
  coldOutC: number;
  overallUWm2K: number;
  correctionFactorFt?: number; // Default 0.9 for 1-2 shell-and-tube
}

export interface HeatExchangerResult {
  dutyKw: number;
  lmtdC: number;
  effectiveDeltaTC: number;
  requiredAreaM2: number;
  temperatureCross: boolean;
  warnings: string[];
}

export function calculateHeatExchangerSizing(input: HeatExchangerInput): HeatExchangerResult {
  const warnings: string[] = [];
  const mDotHot = Math.max(0, input.hotMassFlowKgH) / 3600;
  const cpHot = Math.max(0.1, input.hotCpKjKgK);
  const u = Math.max(1, input.overallUWm2K);
  const ft = Math.max(0.5, Math.min(1.0, input.correctionFactorFt ?? 0.9));

  const dTHot = Math.max(0, input.hotInC - input.hotOutC);
  const dutyKw = mDotHot * cpHot * dTHot;

  const dt1 = input.hotInC - input.coldOutC;
  const dt2 = input.hotOutC - input.coldInC;
  const temperatureCross = dt1 <= 0 || dt2 <= 0;

  let lmtd = 0;
  if (temperatureCross) {
    warnings.push(
      'Thermodynamic temperature cross detected (hot stream colder than cold stream at an end) — infeasible counter-current profile.'
    );
  } else if (Math.abs(dt1 - dt2) < 1e-4) {
    lmtd = dt1;
  } else {
    lmtd = (dt1 - dt2) / Math.log(dt1 / dt2);
  }

  const effDt = lmtd * ft;
  const areaM2 = effDt > 0 ? (dutyKw * 1000) / (u * effDt) : 0;

  if (!temperatureCross && Math.min(dt1, dt2) < 5) {
    warnings.push('Tight pinch approach (< 5 °C) increases required surface area significantly.');
  }

  return {
    dutyKw: roundVal(dutyKw, 2),
    lmtdC: roundVal(lmtd, 2),
    effectiveDeltaTC: roundVal(effDt, 2),
    requiredAreaM2: roundVal(areaM2, 2),
    temperatureCross,
    warnings,
  };
}

/** Vessel / Reactor Residence Time & Cylindrical Geometry Calculator */
export interface VesselSizingInput {
  volumetricFlowM3H: number;
  residenceTimeMin: number;
  liquidFillFraction?: number; // Default 0.75 (25% vapor disengagement space)
  aspectRatioLD?: number; // Default 2.5 (H/D)
}

export interface VesselSizingResult {
  liquidVolumeM3: number;
  totalVolumeM3: number;
  diameterM: number;
  tangentHeightM: number;
  spaceVelocityPerHr: number;
  warnings: string[];
}

export function calculateVesselSizing(input: VesselSizingInput): VesselSizingResult {
  const warnings: string[] = [];
  const q = Math.max(0, input.volumetricFlowM3H);
  const tauMin = Math.max(0.1, input.residenceTimeMin);
  const fill = Math.max(0.2, Math.min(0.95, input.liquidFillFraction ?? 0.75));
  const ld = Math.max(0.8, Math.min(8, input.aspectRatioLD ?? 2.5));

  const liquidVol = q * (tauMin / 60);
  const totalVol = liquidVol / fill;
  // V = (pi / 4) * D^2 * H = (pi / 4) * (L/D) * D^3
  const diameter = totalVol > 0 ? Math.cbrt((4 * totalVol) / (Math.PI * ld)) : 0;
  const height = diameter * ld;
  const sv = 60 / tauMin;

  if (fill > 0.85) {
    warnings.push('Liquid fill fraction exceeds 85% — verify vapor disengagement and high-level alarm margin.');
  }

  return {
    liquidVolumeM3: roundVal(liquidVol, 3),
    totalVolumeM3: roundVal(totalVol, 3),
    diameterM: roundVal(diameter, 2),
    tangentHeightM: roundVal(height, 2),
    spaceVelocityPerHr: roundVal(sv, 2),
    warnings,
  };
}
