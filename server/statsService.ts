/**
 * Phase 3: SPC & Stats (Minitab Core) pure computation engine + session wrappers.
 * Covers Control Charts (I-MR, Xbar-R, EWMA, CUSUM + Western Electric Rules),
 * Process Capability (Cp/Cpk/Pp/Ppk/Cpm, PPM, Anderson-Darling Normality),
 * and Multiple Linear Regression (OLS, ANOVA, VIF, Pearson Correlation).
 */
import {
  fUpperPValue,
  invertMatrix,
  normCdf,
  normInv,
  quantileSorted,
  roundTo,
  tCritical,
  tTwoTailedPValue,
} from './mathStats.ts';
import { store } from './store.ts';
import type {
  AnovaRow,
  CapabilityRequest,
  CapabilityResponse,
  CellValue,
  RegressionCoefficient,
  RegressionRequest,
  RegressionResponse,
  SPCChartType,
  SPCRequest,
  SPCResponse,
  SPCViolation,
} from './types.ts';

// Exact ASTM / Minitab control chart constants for subgroup sizes n = 2..10
const SUBGROUP_CONSTANTS: Record<number, { A2: number; D3: number; D4: number; d2: number }> = {
  2: { A2: 1.88, D3: 0, D4: 3.267, d2: 1.128 },
  3: { A2: 1.023, D3: 0, D4: 2.574, d2: 1.693 },
  4: { A2: 0.729, D3: 0, D4: 2.282, d2: 2.059 },
  5: { A2: 0.577, D3: 0, D4: 2.114, d2: 2.326 },
  6: { A2: 0.483, D3: 0, D4: 2.004, d2: 2.534 },
  7: { A2: 0.419, D3: 0.076, D4: 1.924, d2: 2.704 },
  8: { A2: 0.373, D3: 0.136, D4: 1.864, d2: 2.847 },
  9: { A2: 0.337, D3: 0.184, D4: 1.816, d2: 2.97 },
  10: { A2: 0.308, D3: 0.223, D4: 1.777, d2: 3.078 },
};

const D2_INDIVIDUALS = 1.128;
const D4_INDIVIDUALS = 3.267;

function parseNumeric(v: CellValue): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : Number.NaN;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : Number.NaN;
  }
  return Number.NaN;
}

function calcMean(arr: number[]): number {
  if (arr.length === 0) return 0;
  let s = 0;
  for (let i = 0; i < arr.length; i++) s += arr[i];
  return s / arr.length;
}

function calcSampleStd(arr: number[], meanVal?: number): number {
  if (arr.length <= 1) return 0;
  const m = meanVal ?? calcMean(arr);
  let ss = 0;
  for (let i = 0; i < arr.length; i++) {
    const d = arr[i] - m;
    ss += d * d;
  }
  return Math.sqrt(ss / (arr.length - 1));
}

function calcMeanMovingRange(arr: number[], indices?: number[]): number {
  if (arr.length <= 1) return 0;
  let sum = 0;
  let count = 0;
  for (let i = 1; i < arr.length; i++) {
    if (!indices || indices[i] === indices[i - 1] + 1) {
      sum += Math.abs(arr[i] - arr[i - 1]);
      count++;
    }
  }
  if (count > 0) return sum / count;
  for (let i = 1; i < arr.length; i++) {
    sum += Math.abs(arr[i] - arr[i - 1]);
  }
  return sum / (arr.length - 1);
}

/**
 * Evaluate Western Electric / Nelson rules 1-4 on a univariate control series.
 */
export function evaluateControlRules(
  values: number[],
  timestamps: (string | number)[],
  rowIndices: number[],
  cl: number,
  sigma: number
): { oocMask: boolean[]; violations: SPCViolation[] } {
  const n = values.length;
  const oocMask = new Array<boolean>(n).fill(false);
  const violations: SPCViolation[] = [];
  const safeSigma = Math.max(sigma, 1e-12);
  const ucl3 = cl + 3 * safeSigma;
  const lcl3 = cl - 3 * safeSigma;
  const ucl2 = cl + 2 * safeSigma;
  const lcl2 = cl - 2 * safeSigma;

  let aboveRun = 0;
  let belowRun = 0;
  let incRun = 1;
  let decRun = 1;

  for (let i = 0; i < n; i++) {
    const v = values[i];
    const ts = timestamps[i];
    const rowIdx = rowIndices[i];

    // Rule 1: 1 point beyond 3-sigma
    if (v > ucl3 || v < lcl3) {
      oocMask[i] = true;
      violations.push({
        index: i,
        row_index: rowIdx,
        timestamp: ts,
        value: roundTo(v, 4),
        rule: 'Rule 1 (3σ)',
        description: v > ucl3 ? 'Point above UCL (+3σ)' : 'Point below LCL (-3σ)',
        severity: 'crit',
      });
    }

    // Rule 2: 9 or more consecutive points on same side of center line
    if (v > cl) {
      aboveRun += 1;
      belowRun = 0;
    } else if (v < cl) {
      belowRun += 1;
      aboveRun = 0;
    } else {
      aboveRun = 0;
      belowRun = 0;
    }
    if (aboveRun >= 9 || belowRun >= 9) {
      oocMask[i] = true;
      violations.push({
        index: i,
        row_index: rowIdx,
        timestamp: ts,
        value: roundTo(v, 4),
        rule: 'Rule 2 (Run)',
        description:
          aboveRun >= 9
            ? `${aboveRun} consecutive points above centerline (mean shift)`
            : `${belowRun} consecutive points below centerline (mean shift)`,
        severity: 'warn',
      });
    }

    // Rule 3: 6 or more consecutive points steadily increasing or decreasing
    if (i > 0) {
      if (v > values[i - 1]) {
        incRun += 1;
        decRun = 1;
      } else if (v < values[i - 1]) {
        decRun += 1;
        incRun = 1;
      } else {
        incRun = 1;
        decRun = 1;
      }
      if (incRun >= 6 || decRun >= 6) {
        oocMask[i] = true;
        violations.push({
          index: i,
          row_index: rowIdx,
          timestamp: ts,
          value: roundTo(v, 4),
          rule: 'Rule 3 (Trend)',
          description:
            incRun >= 6
              ? `${incRun} consecutive points steadily increasing (drift)`
              : `${decRun} consecutive points steadily decreasing (drift)`,
          severity: 'warn',
        });
      }
    }

    // Rule 4: 2 of 3 consecutive points beyond 2-sigma on same side (and not already Rule 1)
    if (i >= 2 && !(v > ucl3 || v < lcl3)) {
      const w = [values[i - 2], values[i - 1], v];
      const hi2 = w.filter((x) => x > ucl2).length;
      const lo2 = w.filter((x) => x < lcl2).length;
      if ((hi2 >= 2 && v > ucl2) || (lo2 >= 2 && v < lcl2)) {
        oocMask[i] = true;
        violations.push({
          index: i,
          row_index: rowIdx,
          timestamp: ts,
          value: roundTo(v, 4),
          rule: 'Rule 4 (2/3 > 2σ)',
          description:
            hi2 >= 2
              ? '2 of 3 consecutive points above +2σ'
              : '2 of 3 consecutive points below -2σ',
          severity: 'warn',
        });
      }
    }
  }

  return { oocMask, violations };
}

/**
 * Pure SPC chart calculator supporting I-MR, Xbar-R, EWMA, and CUSUM.
 */
export function computeSpcChart(params: {
  column: string;
  values: number[];
  timestamps: (string | number)[];
  rowIndices: number[];
  baselineMask?: boolean[];
  chartType: SPCChartType;
  subgroupSize?: number;
  ewmaLambda?: number;
  ewmaL?: number;
  cusumK?: number;
  cusumH?: number;
}): SPCResponse {
  const {
    column,
    values,
    timestamps,
    rowIndices,
    baselineMask,
    chartType,
    subgroupSize = 5,
    ewmaLambda = 0.2,
    ewmaL = 3.0,
    cusumK = 0.5,
    cusumH = 5.0,
  } = params;

  if (values.length < 4) {
    throw new Error(`Column '${column}' requires at least 4 valid numeric samples for SPC.`);
  }

  const baselineVals: number[] = [];
  const baselineRowIndices: number[] = [];
  if (baselineMask && baselineMask.some(Boolean)) {
    for (let i = 0; i < values.length; i++) {
      if (baselineMask[i]) {
        baselineVals.push(values[i]);
        baselineRowIndices.push(rowIndices[i]);
      }
    }
  }
  const useFilteredBaseline = baselineVals.length >= 4;
  const effectiveBaseline = useFilteredBaseline ? baselineVals : values;
  const effectiveBaselineIndices = useFilteredBaseline ? baselineRowIndices : rowIndices;

  const mean = calcMean(effectiveBaseline);
  const sigmaOverall = calcSampleStd(effectiveBaseline, mean);
  const mrBarBaseline = calcMeanMovingRange(effectiveBaseline, effectiveBaselineIndices);
  const sigmaWithin = Math.max(mrBarBaseline / D2_INDIVIDUALS, 1e-9);

  if (chartType === 'imr') {
    const ucl = mean + 3 * sigmaWithin;
    const lcl = mean - 3 * sigmaWithin;
    const { oocMask, violations } = evaluateControlRules(
      values,
      timestamps,
      rowIndices,
      mean,
      sigmaWithin
    );

    const mrValues: number[] = [];
    const mrX: (string | number)[] = [];
    const mrRowIndices: number[] = [];
    const mrUcl = D4_INDIVIDUALS * mrBarBaseline;
    const mrOoc: boolean[] = [];
    const combinedOoc = oocMask.slice();

    for (let i = 1; i < values.length; i++) {
      if (rowIndices[i] !== rowIndices[i - 1] + 1) continue;
      const mr = Math.abs(values[i] - values[i - 1]);
      const isMrOoc = mr > mrUcl;
      mrValues.push(roundTo(mr, 5));
      mrX.push(timestamps[i]);
      mrRowIndices.push(rowIndices[i]);
      mrOoc.push(isMrOoc);
      if (isMrOoc) {
        combinedOoc[i] = true;
        violations.push({
          index: i,
          row_index: rowIndices[i],
          timestamp: timestamps[i],
          value: roundTo(mr, 4),
          rule: 'MR Chart (UCL)',
          description: 'Moving range exceeded upper control limit (dispersion spike)',
          severity: 'crit',
        });
      }
    }

    violations.sort((a, b) => a.index - b.index);
    const oocCount = combinedOoc.filter(Boolean).length;
    return {
      column,
      chart_type: 'imr',
      n_points: values.length,
      baseline_count: effectiveBaseline.length,
      mean: roundTo(mean, 5),
      sigma_within: roundTo(sigmaWithin, 5),
      sigma_overall: roundTo(sigmaOverall, 5),
      ooc_count: oocCount,
      ooc_rate: roundTo(oocCount / values.length, 4),
      primary_chart: {
        title: `Individuals (I) Chart — ${column}`,
        y_label: column,
        x: timestamps,
        row_indices: rowIndices,
        values: values.map((v) => roundTo(v, 5)),
        cl: roundTo(mean, 5),
        ucl: roundTo(ucl, 5),
        lcl: roundTo(lcl, 5),
        ooc_mask: oocMask,
      },
      secondary_chart: {
        title: `Moving Range (MR) Chart — ${column}`,
        y_label: 'Moving Range |Xᵢ - Xᵢ₋₁|',
        x: mrX,
        row_indices: mrRowIndices,
        values: mrValues,
        cl: roundTo(mrBarBaseline, 5),
        ucl: roundTo(mrUcl, 5),
        lcl: 0,
        ooc_mask: mrOoc,
      },
      violations: violations.slice(0, 200),
    };
  }

  if (chartType === 'xbar_r') {
    const k = Math.max(2, Math.min(10, Math.round(subgroupSize)));
    const constants = SUBGROUP_CONSTANTS[k];
    const nGroups = Math.floor(values.length / k);
    if (nGroups < 2) {
      throw new Error(`Not enough rows (${values.length}) to form at least 2 subgroups of size ${k}.`);
    }

    const xbars: number[] = [];
    const ranges: number[] = [];
    const groupX: (string | number)[] = [];
    const groupRowIndices: number[] = [];
    const groupIsBaseline: boolean[] = [];

    for (let g = 0; g < nGroups; g++) {
      const start = g * k;
      const slice = values.slice(start, start + k);
      const gm = calcMean(slice);
      let sMin = slice[0];
      let sMax = slice[0];
      for (let j = 1; j < slice.length; j++) {
        if (slice[j] < sMin) sMin = slice[j];
        if (slice[j] > sMax) sMax = slice[j];
      }
      const gr = sMax - sMin;
      xbars.push(gm);
      ranges.push(gr);
      groupX.push(timestamps[start]);
      groupRowIndices.push(rowIndices[start]);
      if (baselineMask) {
        let allBase = true;
        for (let j = start; j < start + k; j++) {
          if (!baselineMask[j]) {
            allBase = false;
            break;
          }
        }
        groupIsBaseline.push(allBase);
      } else {
        groupIsBaseline.push(true);
      }
    }

    const baseXbars = xbars.filter((_, i) => groupIsBaseline[i]);
    const baseRanges = ranges.filter((_, i) => groupIsBaseline[i]);
    const effXbars = baseXbars.length >= 2 ? baseXbars : xbars;
    const effRanges = baseRanges.length >= 2 ? baseRanges : ranges;

    const xDoubleBar = calcMean(effXbars);
    const rBar = calcMean(effRanges);
    const sigmaSubgroupWithin = Math.max(rBar / constants.d2, 1e-9);
    const sigmaXbar = Math.max((constants.A2 * rBar) / 3, 1e-9);

    const xUcl = xDoubleBar + constants.A2 * rBar;
    const xLcl = xDoubleBar - constants.A2 * rBar;
    const rUcl = constants.D4 * rBar;
    const rLcl = constants.D3 * rBar;

    const { oocMask, violations } = evaluateControlRules(
      xbars,
      groupX,
      groupRowIndices,
      xDoubleBar,
      sigmaXbar
    );
    const rOoc = ranges.map((r) => r > rUcl || r < rLcl);
    const combinedOoc = oocMask.slice();
    for (let g = 0; g < nGroups; g++) {
      if (rOoc[g]) {
        combinedOoc[g] = true;
        violations.push({
          index: g,
          row_index: groupRowIndices[g],
          timestamp: groupX[g],
          value: roundTo(ranges[g], 4),
          rule: 'R Chart (Range)',
          description:
            ranges[g] > rUcl
              ? 'Subgroup range exceeded upper control limit (dispersion spike)'
              : 'Subgroup range fell below lower control limit',
          severity: 'crit',
        });
      }
    }
    violations.sort((a, b) => a.index - b.index);
    const oocCount = combinedOoc.filter(Boolean).length;

    return {
      column,
      chart_type: 'xbar_r',
      n_points: nGroups,
      baseline_count: effXbars.length * k,
      mean: roundTo(xDoubleBar, 5),
      sigma_within: roundTo(sigmaSubgroupWithin, 5),
      sigma_overall: roundTo(sigmaOverall, 5),
      ooc_count: oocCount,
      ooc_rate: roundTo(oocCount / nGroups, 4),
      primary_chart: {
        title: `Xbar Subgroup Mean Chart (n=${k}) — ${column}`,
        y_label: `Subgroup Mean (${column})`,
        x: groupX,
        row_indices: groupRowIndices,
        values: xbars.map((v) => roundTo(v, 5)),
        cl: roundTo(xDoubleBar, 5),
        ucl: roundTo(xUcl, 5),
        lcl: roundTo(xLcl, 5),
        ooc_mask: oocMask,
      },
      secondary_chart: {
        title: `Range (R) Chart (n=${k}) — ${column}`,
        y_label: 'Subgroup Range',
        x: groupX,
        row_indices: groupRowIndices,
        values: ranges.map((v) => roundTo(v, 5)),
        cl: roundTo(rBar, 5),
        ucl: roundTo(rUcl, 5),
        lcl: roundTo(rLcl, 5),
        ooc_mask: rOoc,
      },
      violations: violations.slice(0, 200),
    };
  }

  if (chartType === 'ewma') {
    const lam = Math.max(0.05, Math.min(0.8, ewmaLambda));
    const L = Math.max(1.5, Math.min(5.0, ewmaL));
    const zVals: number[] = [];
    const uclArr: number[] = [];
    const lclArr: number[] = [];
    const oocMask: boolean[] = [];
    const violations: SPCViolation[] = [];

    let zPrev = mean;
    for (let i = 0; i < values.length; i++) {
      const z = lam * values[i] + (1 - lam) * zPrev;
      zPrev = z;
      const factor = Math.sqrt((lam / (2 - lam)) * (1 - Math.pow(1 - lam, 2 * (i + 1))));
      const ucl = mean + L * sigmaWithin * factor;
      const lcl = mean - L * sigmaWithin * factor;
      const isOoc = z > ucl || z < lcl;

      zVals.push(roundTo(z, 5));
      uclArr.push(roundTo(ucl, 5));
      lclArr.push(roundTo(lcl, 5));
      oocMask.push(isOoc);

      if (isOoc) {
        violations.push({
          index: i,
          row_index: rowIndices[i],
          timestamp: timestamps[i],
          value: roundTo(z, 4),
          rule: `EWMA (λ=${lam})`,
          description: z > ucl ? 'EWMA exceeded upper limit (upward shift)' : 'EWMA fell below lower limit (downward shift)',
          severity: 'crit',
        });
      }
    }

    const oocCount = oocMask.filter(Boolean).length;
    return {
      column,
      chart_type: 'ewma',
      n_points: values.length,
      baseline_count: effectiveBaseline.length,
      mean: roundTo(mean, 5),
      sigma_within: roundTo(sigmaWithin, 5),
      sigma_overall: roundTo(sigmaOverall, 5),
      ooc_count: oocCount,
      ooc_rate: roundTo(oocCount / values.length, 4),
      primary_chart: {
        title: `EWMA Chart (λ=${lam}, L=${L}) — ${column}`,
        y_label: `EWMA (${column})`,
        x: timestamps,
        row_indices: rowIndices,
        values: zVals,
        cl: roundTo(mean, 5),
        ucl: uclArr,
        lcl: lclArr,
        ooc_mask: oocMask,
      },
      secondary_chart: null,
      violations: violations.slice(0, 200),
    };
  }

  // Tabular two-sided CUSUM
  const kParam = Math.max(0.1, Math.min(2.0, cusumK));
  const hParam = Math.max(1.5, Math.min(10.0, cusumH));
  const K = kParam * sigmaWithin;
  const H = hParam * sigmaWithin;

  const cPlus: number[] = [];
  const cMinus: number[] = [];
  const oocMask: boolean[] = [];
  const violations: SPCViolation[] = [];

  let cp = 0;
  let cm = 0;
  for (let i = 0; i < values.length; i++) {
    cp = Math.max(0, values[i] - (mean + K) + cp);
    cm = Math.max(0, mean - K - values[i] + cm);
    const isOoc = cp > H || cm > H;
    cPlus.push(roundTo(cp, 5));
    cMinus.push(roundTo(-cm, 5));
    oocMask.push(isOoc);
    if (isOoc) {
      violations.push({
        index: i,
        row_index: rowIndices[i],
        timestamp: timestamps[i],
        value: roundTo(cp > H ? cp : -cm, 4),
        rule: `CUSUM (h=${hParam}σ)`,
        description: cp > H ? 'Upper CUSUM (C+) exceeded +H' : 'Lower CUSUM (C-) exceeded -H',
        severity: 'crit',
      });
    }
  }

  const oocCount = oocMask.filter(Boolean).length;
  return {
    column,
    chart_type: 'cusum',
    n_points: values.length,
    baseline_count: effectiveBaseline.length,
    mean: roundTo(mean, 5),
    sigma_within: roundTo(sigmaWithin, 5),
    sigma_overall: roundTo(sigmaOverall, 5),
    ooc_count: oocCount,
    ooc_rate: roundTo(oocCount / values.length, 4),
    primary_chart: {
      title: `Tabular Two-Sided CUSUM (k=${kParam}σ, h=${hParam}σ) — ${column}`,
      y_label: 'Cumulative Sum (C+ / -C-)',
      x: timestamps,
      row_indices: rowIndices,
      values: cPlus,
      secondary_values: cMinus,
      secondary_name: 'Lower CUSUM (-C⁻)',
      cl: 0,
      ucl: roundTo(H, 5),
      lcl: roundTo(-H, 5),
      ooc_mask: oocMask,
    },
    secondary_chart: null,
    violations: violations.slice(0, 200),
  };
}

/**
 * Anderson-Darling normality test (exact A² + Stephens' sample-size adjustment & p-value).
 */
export function andersonDarlingNormality(values: number[]): {
  statistic: number;
  pValue: number;
} {
  const n = values.length;
  if (n < 5) return { statistic: 0, pValue: 1 };
  const sorted = values.slice().sort((a, b) => a - b);
  const mean = calcMean(sorted);
  const std = calcSampleStd(sorted, mean);
  if (std <= 1e-12) return { statistic: 99, pValue: 0 };

  let sum = 0;
  for (let i = 0; i < n; i++) {
    const z1 = (sorted[i] - mean) / std;
    const z2 = (sorted[n - 1 - i] - mean) / std;
    const f1 = Math.max(1e-15, Math.min(1 - 1e-15, normCdf(z1)));
    const f2 = Math.max(1e-15, Math.min(1 - 1e-15, normCdf(z2)));
    sum += (2 * (i + 1) - 1) * (Math.log(f1) + Math.log(1 - f2));
  }
  const a2 = -n - sum / n;
  const a2Star = a2 * (1 + 0.75 / n + 2.25 / (n * n));

  let p: number;
  if (a2Star > 13) {
    p = 0;
  } else if (a2Star >= 0.6) {
    p = Math.exp(1.2937 - 5.709 * a2Star + 0.0186 * a2Star * a2Star);
  } else if (a2Star >= 0.34) {
    p = Math.exp(0.9177 - 4.279 * a2Star - 1.38 * a2Star * a2Star);
  } else if (a2Star > 0.2) {
    p = 1 - Math.exp(-8.318 + 42.796 * a2Star - 59.938 * a2Star * a2Star);
  } else {
    p = 1 - Math.exp(-13.436 + 101.14 * a2Star - 223.73 * a2Star * a2Star);
  }
  return {
    statistic: roundTo(a2, 4),
    pValue: roundTo(Math.max(0, Math.min(1, p)), 4),
  };
}

/**
 * Pure Process Capability (Cp, Cpk, Pp, Ppk, Cpm, PPM, Normality, Q-Q plot).
 */
export function computeCapability(params: {
  column: string;
  values: number[];
  lsl: number;
  usl: number;
  target?: number | null;
  rowIndices?: number[];
}): CapabilityResponse {
  const { column, values, lsl, usl, rowIndices } = params;
  if (values.length < 5) {
    throw new Error(`Column '${column}' requires at least 5 numeric observations for capability.`);
  }
  if (!Number.isFinite(lsl) || !Number.isFinite(usl) || usl <= lsl) {
    throw new Error('USL must be strictly greater than LSL.');
  }

  const target =
    params.target !== undefined && params.target !== null && Number.isFinite(params.target)
      ? params.target
      : 0.5 * (lsl + usl);

  const n = values.length;
  const mean = calcMean(values);
  const rawStdOverall = calcSampleStd(values, mean);
  if (rawStdOverall <= 1e-12) {
    throw new Error(
      `Column '${column}' has zero variance (constant values); process capability indices cannot be computed.`
    );
  }
  const stdOverall = rawStdOverall;
  const mrBar = calcMeanMovingRange(values, rowIndices);
  const rawStdWithin = mrBar / D2_INDIVIDUALS;
  const stdWithin = rawStdWithin <= 1e-12 ? stdOverall : rawStdWithin;

  const cp = (usl - lsl) / (6 * stdWithin);
  const cpu = (usl - mean) / (3 * stdWithin);
  const cpl = (mean - lsl) / (3 * stdWithin);
  const cpk = Math.min(cpu, cpl);

  const pp = (usl - lsl) / (6 * stdOverall);
  const ppu = (usl - mean) / (3 * stdOverall);
  const ppl = (mean - lsl) / (3 * stdOverall);
  const ppk = Math.min(ppu, ppl);

  const tau = Math.sqrt(stdOverall * stdOverall + (mean - target) * (mean - target));
  const cpm = (usl - lsl) / (6 * Math.max(tau, 1e-12));
  const sigmaLevel = 3 * cpk;

  const pBelow = normCdf((lsl - mean) / stdOverall);
  const pAbove = 1 - normCdf((usl - mean) / stdOverall);
  const ppmBelow = pBelow * 1e6;
  const ppmAbove = pAbove * 1e6;
  const obsOut = values.filter((v) => v < lsl || v > usl).length;
  const ppmObserved = (obsOut / n) * 1e6;

  const ad = andersonDarlingNormality(values);

  let minVal = values[0];
  let maxVal = values[0];
  for (let i = 1; i < n; i++) {
    if (values[i] < minVal) minVal = values[i];
    if (values[i] > maxVal) maxVal = values[i];
  }
  const loX = Math.min(minVal, lsl) - 0.5 * stdOverall;
  const hiX = Math.max(maxVal, usl) + 0.5 * stdOverall;
  const nCurve = 90;
  const curveX: number[] = [];
  const curveWithinY: number[] = [];
  const curveOverallY: number[] = [];
  const invSqrt2Pi = 1 / Math.sqrt(2 * Math.PI);

  for (let i = 0; i < nCurve; i++) {
    const x = loX + ((hiX - loX) * i) / (nCurve - 1);
    const zw = (x - mean) / stdWithin;
    const zo = (x - mean) / stdOverall;
    curveX.push(roundTo(x, 5));
    curveWithinY.push(roundTo((invSqrt2Pi / stdWithin) * Math.exp(-0.5 * zw * zw), 6));
    curveOverallY.push(roundTo((invSqrt2Pi / stdOverall) * Math.exp(-0.5 * zo * zo), 6));
  }

  // Q-Q Normal Probability coordinates (downsample smoothly to <= 250 points for snappy rendering)
  const sorted = values.slice().sort((a, b) => a - b);
  const qqCount = Math.min(n, 250);
  const qqTheoretical: number[] = [];
  const qqObserved: number[] = [];
  const qqFitY: number[] = [];
  for (let j = 0; j < qqCount; j++) {
    const idx = qqCount === n ? j : Math.round((j * (n - 1)) / (qqCount - 1));
    const p = (idx + 0.5) / n;
    const z = normInv(p);
    qqTheoretical.push(roundTo(z, 4));
    qqObserved.push(roundTo(sorted[idx], 5));
    qqFitY.push(roundTo(mean + z * stdOverall, 5));
  }

  const isNormal = ad.pValue >= 0.05;
  let nonNormalCapability: CapabilityResponse['non_normal_capability'];
  if (!isNormal && n >= 20) {
    const p0135 = quantileSorted(sorted, 0.00135);
    const p50 = quantileSorted(sorted, 0.5);
    const p99865 = quantileSorted(sorted, 0.99865);
    const span = p99865 - p0135;
    const nnCp = span > 1e-12 ? roundTo((usl - lsl) / span, 3) : null;
    const upperSpread = p99865 - p50;
    const lowerSpread = p50 - p0135;
    const nnCpk =
      upperSpread > 1e-12 && lowerSpread > 1e-12
        ? roundTo(Math.min((usl - p50) / upperSpread, (p50 - lsl) / lowerSpread), 3)
        : null;
    nonNormalCapability = {
      method: 'ISO 22514-2 Percentile (P0.135 / P50 / P99.865)',
      p0135: roundTo(p0135, 5),
      p50: roundTo(p50, 5),
      p99865: roundTo(p99865, 5),
      cp: nnCp,
      cpk: nnCpk,
    };
  }

  return {
    column,
    n,
    mean: roundTo(mean, 5),
    std_overall: roundTo(stdOverall, 5),
    std_within: roundTo(stdWithin, 5),
    min: roundTo(minVal, 5),
    max: roundTo(maxVal, 5),
    lsl: roundTo(lsl, 5),
    usl: roundTo(usl, 5),
    target: roundTo(target, 5),
    cp: roundTo(cp, 3),
    cpk: roundTo(cpk, 3),
    cpl: roundTo(cpl, 3),
    cpu: roundTo(cpu, 3),
    pp: roundTo(pp, 3),
    ppk: roundTo(ppk, 3),
    cpm: roundTo(cpm, 3),
    sigma_level: roundTo(sigmaLevel, 2),
    ppm_below_lsl_expected: roundTo(ppmBelow, 1),
    ppm_above_usl_expected: roundTo(ppmAbove, 1),
    ppm_total_expected: roundTo(ppmBelow + ppmAbove, 1),
    ppm_observed: roundTo(ppmObserved, 1),
    ad_statistic: ad.statistic,
    ad_pvalue: ad.pValue,
    is_normal: isNormal,
    histogram_values: values.map((v) => roundTo(v, 5)),
    curve_x: curveX,
    curve_within_y: curveWithinY,
    curve_overall_y: curveOverallY,
    qq_theoretical: qqTheoretical,
    qq_observed: qqObserved,
    qq_fit_y: qqFitY,
    ...(nonNormalCapability ? { non_normal_capability: nonNormalCapability } : {}),
  };
}

function pearsonCorr(a: number[], b: number[]): number {
  const n = a.length;
  if (n <= 1) return 0;
  const ma = calcMean(a);
  const mb = calcMean(b);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const xa = a[i] - ma;
    const xb = b[i] - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  const denom = Math.sqrt(da * db);
  return denom <= 1e-12 ? 0 : num / denom;
}

/**
 * Pure Multiple Linear Regression (OLS + ANOVA + VIF + Correlation Matrix).
 */
export function computeRegression(params: {
  responseName: string;
  predictorNames: string[];
  y: number[];
  X: number[][]; // n x k
  rowIndices: number[];
}): RegressionResponse {
  const { responseName, predictorNames, y, X, rowIndices } = params;
  const n = y.length;
  const k = predictorNames.length;
  const p = k + 1; // intercept + k predictors

  if (k < 1) {
    throw new Error('Select at least 1 predictor column for regression.');
  }
  if (n <= p + 1) {
    throw new Error(`Not enough valid observations (${n}) for ${k} predictors.`);
  }

  // Reject constant (zero-variance) predictors before inverting XtX
  const predCols: number[][] = Array.from({ length: k }, (_, j) => X.map((row) => row[j]));
  for (let j = 0; j < k; j++) {
    if (calcSampleStd(predCols[j]) <= 1e-12) {
      throw new Error(
        `Predictor column '${predictorNames[j]}' is constant (zero variance) and cannot be used in regression.`
      );
    }
  }

  // Design matrix Z = [1, x_1, ..., x_k] (n x p)
  const XtX: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  const Xty: number[] = new Array<number>(p).fill(0);

  for (let i = 0; i < n; i++) {
    const row = [1, ...X[i]];
    for (let a = 0; a < p; a++) {
      Xty[a] += row[a] * y[i];
      for (let b = a; b < p; b++) {
        XtX[a][b] += row[a] * row[b];
      }
    }
  }
  for (let a = 0; a < p; a++) {
    for (let b = 0; b < a; b++) {
      XtX[a][b] = XtX[b][a];
    }
  }

  const XtXInv = invertMatrix(XtX);
  const beta: number[] = new Array<number>(p).fill(0);
  for (let a = 0; a < p; a++) {
    let s = 0;
    for (let b = 0; b < p; b++) s += XtXInv[a][b] * Xty[b];
    beta[a] = s;
  }

  const yMean = calcMean(y);
  const fitted: number[] = new Array<number>(n);
  const residuals: number[] = new Array<number>(n);
  let sse = 0;
  let sst = 0;

  for (let i = 0; i < n; i++) {
    let yhat = beta[0];
    for (let j = 0; j < k; j++) yhat += beta[j + 1] * X[i][j];
    const res = y[i] - yhat;
    fitted[i] = yhat;
    residuals[i] = res;
    sse += res * res;
    const dy = y[i] - yMean;
    sst += dy * dy;
  }

  const ssr = Math.max(0, sst - sse);
  const dfReg = k;
  const dfErr = n - p;
  const dfTot = n - 1;
  const msReg = ssr / dfReg;
  const msErr = sse / dfErr;
  const rmse = Math.sqrt(Math.max(0, msErr));
  const r2 = sst > 1e-12 ? Math.max(0, Math.min(1, 1 - sse / sst)) : 0;
  const adjR2 = 1 - ((1 - r2) * (n - 1)) / dfErr;
  const isPerfectFit = msErr <= 1e-12 && msReg > 1e-12;
  const fStat = msErr > 1e-12 ? msReg / msErr : isPerfectFit ? 1e6 : 0;
  const fPval = isPerfectFit ? 0 : fUpperPValue(fStat, dfReg, dfErr);
  const tCrit = tCritical(0.05, dfErr);

  // Predictor correlation matrix for VIF = diag(R_xx^{-1})
  let vifs: (number | null)[] = new Array(k).fill(1);
  if (k >= 2) {
    const rMat: number[][] = Array.from({ length: k }, (_, a) =>
      Array.from({ length: k }, (__, b) => (a === b ? 1 : pearsonCorr(predCols[a], predCols[b])))
    );
    try {
      const rInv = invertMatrix(rMat);
      vifs = Array.from({ length: k }, (_, j) => {
        const val = rInv[j][j];
        return Number.isFinite(val) && val > 0 ? roundTo(Math.min(val, 9999), 2) : null;
      });
    } catch {
      vifs = new Array(k).fill(null);
    }
  }

  const terms = ['Intercept', ...predictorNames];
  const coefficients: RegressionCoefficient[] = terms.map((term, idx) => {
    const est = beta[idx];
    const variance = Math.max(0, msErr * XtXInv[idx][idx]);
    const se = Math.sqrt(variance);
    let tStat: number;
    let pVal: number;
    if (se > 1e-12) {
      tStat = est / se;
      pVal = tTwoTailedPValue(tStat, dfErr);
    } else if (Math.abs(est) > 1e-12) {
      tStat = Math.sign(est) * 1e6;
      pVal = 0;
    } else {
      tStat = 0;
      pVal = 1;
    }
    return {
      term,
      estimate: roundTo(est, 5),
      std_error: roundTo(se, 5),
      t_stat: roundTo(tStat, 3),
      p_value: roundTo(pVal, 5),
      vif: idx === 0 ? null : vifs[idx - 1],
      significant: pVal < 0.05,
    };
  });

  const anova: AnovaRow[] = [
    {
      source: 'Regression',
      df: dfReg,
      ss: roundTo(ssr, 4),
      ms: roundTo(msReg, 4),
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
    {
      source: 'Total',
      df: dfTot,
      ss: roundTo(sst, 4),
      ms: null,
      f_stat: null,
      p_value: null,
    },
  ];

  // Human-readable fitted regression equation
  const eqParts = [`${responseName} = ${roundTo(beta[0], 4)}`];
  for (let j = 0; j < k; j++) {
    const b = roundTo(beta[j + 1], 4);
    const sign = b >= 0 ? ' + ' : ' − ';
    eqParts.push(`${sign}${Math.abs(b)}·(${predictorNames[j]})`);
  }

  // Full Pearson correlation matrix [Y, X1..Xk]
  const corrLabels = [responseName, ...predictorNames];
  const allSeries = [y, ...predCols];
  const correlationMatrix = allSeries.map((sA, i) =>
    allSeries.map((sB, j) => (i === j ? 1 : roundTo(pearsonCorr(sA, sB), 3)))
  );

  // Downsample scatter arrays smoothly if > 600 rows to keep Plotly crisp
  const maxScatter = 600;
  const step = n > maxScatter ? Math.ceil(n / maxScatter) : 1;
  const actualOut: number[] = [];
  const fittedOut: number[] = [];
  const residualsOut: number[] = [];
  const rowIdxOut: number[] = [];
  for (let i = 0; i < n; i += step) {
    actualOut.push(roundTo(y[i], 5));
    fittedOut.push(roundTo(fitted[i], 5));
    residualsOut.push(roundTo(residuals[i], 5));
    rowIdxOut.push(rowIndices[i]);
  }

  // Residual diagnostics: Durbin-Watson autocorrelation & standardized residual outliers (|e_i / s| > 3)
  let sumDiffSq = 0;
  for (let i = 1; i < n; i++) {
    const diff = residuals[i] - residuals[i - 1];
    sumDiffSq += diff * diff;
  }
  const durbinWatson = sse > 1e-12 && n >= 2 ? sumDiffSq / sse : 2.0;
  const autocorrelationFlag: 'positive' | 'negative' | 'none' =
    durbinWatson < 1.5 ? 'positive' : durbinWatson > 2.5 ? 'negative' : 'none';

  const outlierIndices: number[] = [];
  if (rmse > 1e-12) {
    for (let i = 0; i < n; i++) {
      if (Math.abs(residuals[i] / rmse) > 3) {
        outlierIndices.push(rowIndices[i]);
      }
    }
  }

  return {
    response_column: responseName,
    predictor_columns: predictorNames,
    n,
    r_squared: roundTo(r2, 4),
    adj_r_squared: roundTo(adjR2, 4),
    rmse: roundTo(rmse, 5),
    f_stat: roundTo(fStat, 3),
    f_pvalue: roundTo(fPval, 5),
    t_critical_05: roundTo(tCrit, 3),
    equation: eqParts.join(''),
    coefficients,
    anova,
    actual: actualOut,
    fitted: fittedOut,
    residuals: residualsOut,
    row_indices: rowIdxOut,
    correlation_labels: corrLabels,
    correlation_matrix: correlationMatrix,
    diagnostics: {
      durbin_watson: roundTo(durbinWatson, 4),
      autocorrelation_flag: autocorrelationFlag,
      outlier_count: outlierIndices.length,
      outlier_indices: outlierIndices.slice(0, 50),
    },
  };
}

// --- Session-backed API service handlers ---

function findTimestampColumn(columns: string[]): string | null {
  return (
    columns.find((c) => {
      const low = c.toLowerCase();
      return low.includes('time') || low === 't' || low === 'timestamp';
    }) ?? null
  );
}

export function runSpcAnalysis(req: SPCRequest): SPCResponse {
  const entry = store.getDataset(req.dataset_id);
  const { columns, rows } = entry.table;
  if (!columns.includes(req.column)) {
    throw new Error(`Column '${req.column}' not found in dataset.`);
  }
  const tsCol = findTimestampColumn(columns);
  const labelCol = req.label_column && columns.includes(req.label_column) ? req.label_column : null;
  const normalLabel = req.normal_label ?? 'Normal';
  const useNormalBaseline = req.use_normal_baseline ?? true;

  const values: number[] = [];
  const timestamps: (string | number)[] = [];
  const rowIndices: number[] = [];
  const baselineMask: boolean[] = [];

  for (let i = 0; i < rows.length; i++) {
    const v = parseNumeric(rows[i][req.column]);
    if (Number.isNaN(v)) continue;
    values.push(v);
    const rawTs = tsCol ? rows[i][tsCol] : i;
    timestamps.push(typeof rawTs === 'number' || typeof rawTs === 'string' ? rawTs : i);
    rowIndices.push(i);
    if (useNormalBaseline && labelCol) {
      baselineMask.push(String(rows[i][labelCol] ?? '') === normalLabel);
    } else {
      baselineMask.push(true);
    }
  }

  return computeSpcChart({
    column: req.column,
    values,
    timestamps,
    rowIndices,
    baselineMask,
    chartType: req.chart_type ?? 'imr',
    subgroupSize: req.subgroup_size ?? 5,
    ewmaLambda: req.ewma_lambda ?? 0.2,
    ewmaL: req.ewma_L ?? 3.0,
    cusumK: req.cusum_k ?? 0.5,
    cusumH: req.cusum_h ?? 5.0,
  });
}

export function runCapabilityAnalysis(req: CapabilityRequest): CapabilityResponse {
  const entry = store.getDataset(req.dataset_id);
  const { columns, rows } = entry.table;
  if (!columns.includes(req.column)) {
    throw new Error(`Column '${req.column}' not found in dataset.`);
  }
  const labelCol = req.label_column && columns.includes(req.label_column) ? req.label_column : null;
  const normalLabel = req.normal_label ?? 'Normal';
  const normalOnly = req.normal_only ?? false;

  const values: number[] = [];
  const rowIndices: number[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (normalOnly && labelCol && String(rows[i][labelCol] ?? '') !== normalLabel) {
      continue;
    }
    const v = parseNumeric(rows[i][req.column]);
    if (!Number.isNaN(v)) {
      values.push(v);
      rowIndices.push(i);
    }
  }

  return computeCapability({
    column: req.column,
    values,
    lsl: Number(req.lsl),
    usl: Number(req.usl),
    target: req.target,
    rowIndices,
  });
}

export function runRegressionAnalysis(req: RegressionRequest): RegressionResponse {
  const entry = store.getDataset(req.dataset_id);
  const { columns, rows } = entry.table;
  if (!columns.includes(req.response_column)) {
    throw new Error(`Response column '${req.response_column}' not found in dataset.`);
  }
  const preds = Array.from(
    new Set(
      (req.predictor_columns ?? []).filter(
        (c) => c !== req.response_column && columns.includes(c)
      )
    )
  );
  if (preds.length === 0) {
    throw new Error('Select at least 1 valid predictor column.');
  }

  const labelCol = req.label_column && columns.includes(req.label_column) ? req.label_column : null;
  const normalLabel = req.normal_label ?? 'Normal';
  const normalOnly = req.normal_only ?? false;

  const y: number[] = [];
  const X: number[][] = [];
  const rowIndices: number[] = [];

  for (let i = 0; i < rows.length; i++) {
    if (normalOnly && labelCol && String(rows[i][labelCol] ?? '') !== normalLabel) {
      continue;
    }
    const yv = parseNumeric(rows[i][req.response_column]);
    if (Number.isNaN(yv)) continue;
    const xRow: number[] = [];
    let valid = true;
    for (const pCol of preds) {
      const xv = parseNumeric(rows[i][pCol]);
      if (Number.isNaN(xv)) {
        valid = false;
        break;
      }
      xRow.push(xv);
    }
    if (!valid) continue;
    y.push(yv);
    X.push(xRow);
    rowIndices.push(i);
  }

  return computeRegression({
    responseName: req.response_column,
    predictorNames: preds,
    y,
    X,
    rowIndices,
  });
}
