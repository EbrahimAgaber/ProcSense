/**
 * Phase 3: SPC & Stats (Minitab Core) pure computation engine + session wrappers.
 * Covers Control Charts (I-MR, Xbar-R, EWMA, CUSUM + Western Electric Rules),
 * Process Capability (Cp/Cpk/Pp/Ppk/Cpm, PPM, Anderson-Darling Normality),
 * and Multiple Linear Regression (OLS, ANOVA, VIF, Pearson Correlation).
 */
import {
  boxCoxTransformValue,
  c4Constant,
  fitOptimalBoxCox,
  fUpperPValue,
  invertMatrix,
  normCdf,
  normInv,
  roundTo,
  solveOlsQR,
  tCritical,
  tTwoTailedPValue,
} from './mathStats.ts';
import {
  computeCapabilityConfidenceIntervals,
  runDistributionIdentification,
} from './capabilityAdvanced.ts';
import { ValidationError } from './errors.ts';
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
const ONE_SIDED_SPEC_SENTINEL = 1e17;

function quantileLinear(sorted: number[], p: number): number {
  const n = sorted.length;
  if (n === 0) return Number.NaN;
  if (n === 1) return sorted[0];
  const clamped = Math.max(0, Math.min(1, p));
  const pos = clamped * (n - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(n - 1, Math.ceil(pos));
  if (lo === hi) return sorted[lo];
  const frac = pos - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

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

function calcMeanMovingRange(arr: number[]): number {
  if (arr.length <= 1) return 0;
  let sum = 0;
  for (let i = 1; i < arr.length; i++) {
    sum += Math.abs(arr[i] - arr[i - 1]);
  }
  return sum / (arr.length - 1);
}

/**
 * Compute mean moving range using only adjacent observations from contiguous
 * segments (same baseline mask and consecutive row indices), preventing
 * artificial spikes stitched across excluded fault gaps.
 */
function calcMeanMovingRangeContiguous(
  values: number[],
  rowIndices?: number[],
  mask?: boolean[]
): number {
  if (values.length <= 1) return 0;
  let sum = 0;
  let count = 0;
  for (let i = 1; i < values.length; i++) {
    if (mask && (!mask[i] || !mask[i - 1])) continue;
    if (rowIndices && rowIndices[i] !== rowIndices[i - 1] + 1) continue;
    sum += Math.abs(values[i] - values[i - 1]);
    count++;
  }
  if (count > 0) return sum / count;
  const fallback = mask ? values.filter((_, i) => mask[i]) : values;
  return calcMeanMovingRange(fallback);
}

/**
 * Evaluate Western Electric / Nelson rules 1-8 on a univariate control series.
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
  const ucl1 = cl + safeSigma;
  const lcl1 = cl - safeSigma;

  let aboveRun = 0;
  let belowRun = 0;
  let incRun = 1;
  let decRun = 1;
  let within1Run = 0;
  let altRun = 1;
  let outside1Run = 0;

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

    // Rule 4: 2 of 3 consecutive points beyond 2-sigma on same side (not suppressed by Rule 1).
    // Checking from i >= 1 ensures early-series violations at indices [0, 1] are not missed.
    if (i >= 1) {
      const start = Math.max(0, i - 2);
      let hi2 = 0;
      let lo2 = 0;
      for (let j = start; j <= i; j++) {
        if (values[j] > ucl2) hi2++;
        else if (values[j] < lcl2) lo2++;
      }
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

    // Rule 5: 4 of 5 consecutive points beyond 1-sigma on same side
    if (i >= 4) {
      let hi1 = 0;
      let lo1 = 0;
      for (let j = i - 4; j <= i; j++) {
        if (values[j] > ucl1) hi1++;
        else if (values[j] < lcl1) lo1++;
      }
      if ((hi1 >= 4 && v > ucl1) || (lo1 >= 4 && v < lcl1)) {
        oocMask[i] = true;
        violations.push({
          index: i,
          row_index: rowIdx,
          timestamp: ts,
          value: roundTo(v, 4),
          rule: 'Rule 5 (4/5 > 1σ)',
          description:
            hi1 >= 4
              ? '4 of 5 consecutive points above +1σ'
              : '4 of 5 consecutive points below -1σ',
          severity: 'warn',
        });
      }
    }

    // Rule 6: 15 or more consecutive points within ±1-sigma (stratification / stuck sensor)
    if (Math.abs(v - cl) < safeSigma) {
      within1Run += 1;
    } else {
      within1Run = 0;
    }
    if (within1Run >= 15) {
      oocMask[i] = true;
      violations.push({
        index: i,
        row_index: rowIdx,
        timestamp: ts,
        value: roundTo(v, 4),
        rule: 'Rule 6 (15 < 1σ)',
        description: `${within1Run} consecutive points within ±1σ (stratification / stuck sensor)`,
        severity: 'warn',
      });
    }

    // Rule 7: 14 or more consecutive points alternating up and down (PID hunting / oscillation)
    if (i === 1) {
      altRun = v !== values[0] ? 2 : 1;
    } else if (i >= 2) {
      const d1 = v - values[i - 1];
      const d0 = values[i - 1] - values[i - 2];
      if ((d1 > 0 && d0 < 0) || (d1 < 0 && d0 > 0)) {
        altRun = altRun >= 2 ? altRun + 1 : 3;
      } else if (d1 !== 0) {
        altRun = 2;
      } else {
        altRun = 1;
      }
    }
    if (altRun >= 14) {
      oocMask[i] = true;
      violations.push({
        index: i,
        row_index: rowIdx,
        timestamp: ts,
        value: roundTo(v, 4),
        rule: 'Rule 7 (14 Alt)',
        description: `${altRun} consecutive points alternating up and down (oscillation / PID hunting)`,
        severity: 'warn',
      });
    }

    // Rule 8: 8 or more consecutive points beyond ±1-sigma on either side (mixture / bimodal)
    if (Math.abs(v - cl) > safeSigma) {
      outside1Run += 1;
    } else {
      outside1Run = 0;
    }
    if (outside1Run >= 8) {
      oocMask[i] = true;
      violations.push({
        index: i,
        row_index: rowIdx,
        timestamp: ts,
        value: roundTo(v, 4),
        rule: 'Rule 8 (8 > 1σ)',
        description: `${outside1Run} consecutive points outside ±1σ (mixture / bimodal)`,
        severity: 'warn',
      });
    }
  }

  return { oocMask, violations };
}

export type SPCResponseWithAcf = SPCResponse & {
  acf1?: number;
  autocorrelation_warning?: string;
};

export type CapabilityResponseWithAcf = CapabilityResponse & {
  acf1?: number;
  autocorrelation_warning?: string;
};

/**
 * Compute lag-1 sample autocorrelation ACF(1) strictly across contiguous adjacent
 * baseline observations (never bridging gaps across non-contiguous segments).
 */
export function computeLag1Autocorrelation(
  values: number[],
  rowIndices?: number[],
  baselineMask?: boolean[]
): number {
  const n = values.length;
  if (n < 4) return 0;

  const baseVals: number[] = [];
  for (let i = 0; i < n; i++) {
    if (!baselineMask || baselineMask[i]) baseVals.push(values[i]);
  }
  if (baseVals.length < 4) return 0;

  const mean = calcMean(baseVals);
  let denom = 0;
  for (let i = 0; i < baseVals.length; i++) {
    const d = baseVals[i] - mean;
    denom += d * d;
  }
  if (denom <= 1e-18) return 0;

  let num = 0;
  let pairCount = 0;
  for (let i = 1; i < n; i++) {
    if (baselineMask && (!baselineMask[i] || !baselineMask[i - 1])) continue;
    if (rowIndices && rowIndices[i] !== rowIndices[i - 1] + 1) continue;
    num += (values[i] - mean) * (values[i - 1] - mean);
    pairCount++;
  }
  if (pairCount < 2) return 0;

  return roundTo(Math.max(-1, Math.min(1, num / denom)), 4);
}

function buildAutocorrelationWarning(acf1: number): string | undefined {
  if (Math.abs(acf1) > 0.35) {
    return `Significant lag-1 autocorrelation detected (ACF(1) = ${acf1.toFixed(3)}). In continuous processes, i.i.d. moving-range estimation (MR/d2) underestimates true variance and inflates false-alarm rates; consider ARIMA-residual SPC or rational subgrouping.`;
  }
  return undefined;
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
  sampleSizes?: number[];
  ewmaLambda?: number;
  ewmaL?: number;
  cusumK?: number;
  cusumH?: number;
  cusum_reset_after_signal?: boolean;
  cusum_fir?: boolean;
}): SPCResponseWithAcf {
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
    cusum_reset_after_signal = false,
    cusum_fir = false,
  } = params;

  if (values.length < 4) {
    throw new ValidationError(`Column '${column}' requires at least 4 valid numeric samples for SPC.`);
  }

  const hasBaselineMask = Boolean(baselineMask && baselineMask.some(Boolean));
  const baselineVals = hasBaselineMask
    ? values.filter((_, i) => baselineMask![i])
    : values;
  const useMaskedBaseline = hasBaselineMask && baselineVals.length >= 4;
  const effectiveBaseline = useMaskedBaseline ? baselineVals : values;

  const mean = calcMean(effectiveBaseline);
  const sigmaOverall = calcSampleStd(effectiveBaseline, mean);
  const mrBarBaseline = calcMeanMovingRangeContiguous(
    values,
    rowIndices,
    useMaskedBaseline ? baselineMask : undefined
  );
  const sigmaWithin = Math.max(mrBarBaseline / D2_INDIVIDUALS, 1e-9);
  const acf1 = computeLag1Autocorrelation(
    values,
    rowIndices,
    useMaskedBaseline ? baselineMask : undefined
  );
  const autocorrelationWarning = buildAutocorrelationWarning(acf1);
  const acfMeta: { acf1: number; autocorrelation_warning?: string } = autocorrelationWarning
    ? { acf1, autocorrelation_warning: autocorrelationWarning }
    : { acf1 };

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

    for (let i = 1; i < values.length; i++) {
      const mr = Math.abs(values[i] - values[i - 1]);
      mrValues.push(roundTo(mr, 5));
      mrX.push(timestamps[i]);
      mrRowIndices.push(rowIndices[i]);
      mrOoc.push(mr > mrUcl);
    }

    const oocCount = oocMask.filter(Boolean).length;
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
      ...acfMeta,
    };
  }

  if (chartType === 'xbar_r') {
    const k = Math.max(2, Math.min(10, Math.round(subgroupSize)));
    const constants = SUBGROUP_CONSTANTS[k];
    const nGroups = Math.floor(values.length / k);
    if (nGroups < 2) {
      throw new ValidationError(`Not enough rows (${values.length}) to form at least 2 subgroups of size ${k}.`);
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
      const gr = Math.max(...slice) - Math.min(...slice);
      xbars.push(gm);
      ranges.push(gr);
      groupX.push(timestamps[start]);
      groupRowIndices.push(rowIndices[start]);
      if (baselineMask) {
        let baseVotes = 0;
        for (let j = start; j < start + k; j++) if (baselineMask[j]) baseVotes++;
        groupIsBaseline.push(baseVotes >= Math.ceil(k / 2));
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
    const oocCount = oocMask.filter(Boolean).length;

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
      ...acfMeta,
    };
  }

  if (chartType === 'xbar_s') {
    const k = Math.max(2, Math.min(25, Math.round(subgroupSize)));
    const c4 = c4Constant(k);
    const a3 = 3 / (c4 * Math.sqrt(k));
    const sFactor = (3 / c4) * Math.sqrt(Math.max(0, 1 - c4 * c4));
    const b3 = Math.max(0, 1 - sFactor);
    const b4 = 1 + sFactor;
    const nGroups = Math.floor(values.length / k);
    if (nGroups < 2) {
      throw new ValidationError(`Not enough rows (${values.length}) to form at least 2 subgroups of size ${k}.`);
    }

    const xbars: number[] = [];
    const stds: number[] = [];
    const groupX: (string | number)[] = [];
    const groupRowIndices: number[] = [];
    const groupIsBaseline: boolean[] = [];

    for (let g = 0; g < nGroups; g++) {
      const start = g * k;
      const slice = values.slice(start, start + k);
      const gm = calcMean(slice);
      const gs = calcSampleStd(slice, gm);
      xbars.push(gm);
      stds.push(gs);
      groupX.push(timestamps[start]);
      groupRowIndices.push(rowIndices[start]);
      if (baselineMask) {
        let baseVotes = 0;
        for (let j = start; j < start + k; j++) if (baselineMask[j]) baseVotes++;
        groupIsBaseline.push(baseVotes >= Math.ceil(k / 2));
      } else {
        groupIsBaseline.push(true);
      }
    }

    const baseXbars = xbars.filter((_, i) => groupIsBaseline[i]);
    const baseStds = stds.filter((_, i) => groupIsBaseline[i]);
    const effXbars = baseXbars.length >= 2 ? baseXbars : xbars;
    const effStds = baseStds.length >= 2 ? baseStds : stds;

    const xDoubleBar = calcMean(effXbars);
    const sBar = calcMean(effStds);
    const sigmaSubgroupWithin = Math.max(sBar / c4, 1e-9);
    const sigmaXbar = Math.max((a3 * sBar) / 3, 1e-9);

    const xUcl = xDoubleBar + a3 * sBar;
    const xLcl = xDoubleBar - a3 * sBar;
    const sUcl = b4 * sBar;
    const sLcl = b3 * sBar;

    const { oocMask, violations } = evaluateControlRules(
      xbars,
      groupX,
      groupRowIndices,
      xDoubleBar,
      sigmaXbar
    );
    const sOoc = stds.map((s) => s > sUcl || s < sLcl);
    const oocCount = oocMask.filter(Boolean).length;

    return {
      column,
      chart_type: 'xbar_s',
      n_points: nGroups,
      baseline_count: effXbars.length * k,
      mean: roundTo(xDoubleBar, 5),
      sigma_within: roundTo(sigmaSubgroupWithin, 5),
      sigma_overall: roundTo(sigmaOverall, 5),
      ooc_count: oocCount,
      ooc_rate: roundTo(oocCount / nGroups, 4),
      primary_chart: {
        title: `Xbar Subgroup Mean Chart (n=${k}, S-based) — ${column}`,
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
        title: `Subgroup Std Dev (S) Chart (n=${k}) — ${column}`,
        y_label: 'Subgroup Std Dev (S)',
        x: groupX,
        row_indices: groupRowIndices,
        values: stds.map((v) => roundTo(v, 5)),
        cl: roundTo(sBar, 5),
        ucl: roundTo(sUcl, 5),
        lcl: roundTo(sLcl, 5),
        ooc_mask: sOoc,
      },
      violations: violations.slice(0, 200),
      ...acfMeta,
    };
  }

  if (chartType === 'p' || chartType === 'np' || chartType === 'c' || chartType === 'u') {
    const nArr =
      params.sampleSizes && params.sampleSizes.length === values.length
        ? params.sampleSizes.map((ni) => Math.max(1, Math.round(ni)))
        : new Array<number>(values.length).fill(Math.max(1, Math.round(subgroupSize || 100)));

    const cleanCounts = values.map((v) => Math.max(0, v));
    const baseIndices: number[] = [];
    if (useMaskedBaseline && baselineMask) {
      for (let i = 0; i < cleanCounts.length; i++) {
        if (baselineMask[i]) baseIndices.push(i);
      }
    }
    const phase1Indices =
      baseIndices.length >= 4 ? baseIndices : cleanCounts.map((_, i) => i);
    const totalDefects = phase1Indices.reduce((s, idx) => s + cleanCounts[idx], 0);
    const totalUnits = phase1Indices.reduce((s, idx) => s + nArr[idx], 0);
    const phase1UnitsArr = phase1Indices.map((idx) => nArr[idx]);

    const plotted: number[] = [];
    const uclArr: number[] = [];
    const lclArr: number[] = [];
    const oocMask: boolean[] = [];
    const violations: SPCViolation[] = [];
    let cl = 0;
    let yLabel = '';

    if (chartType === 'p') {
      const pBar = Math.max(0, Math.min(1, totalDefects / Math.max(1, totalUnits)));
      cl = pBar;
      yLabel = 'Fraction Nonconforming (p)';
      for (let i = 0; i < cleanCounts.length; i++) {
        const pi = Math.min(1, cleanCounts[i] / nArr[i]);
        const sd = Math.sqrt(Math.max(1e-12, (pBar * (1 - pBar)) / nArr[i]));
        const ucl = Math.min(1, pBar + 3 * sd);
        const lcl = Math.max(0, pBar - 3 * sd);
        const ooc = pi > ucl || pi < lcl;
        plotted.push(roundTo(pi, 5));
        uclArr.push(roundTo(ucl, 5));
        lclArr.push(roundTo(lcl, 5));
        oocMask.push(ooc);
        if (ooc) {
          violations.push({
            index: i,
            row_index: rowIndices[i],
            timestamp: timestamps[i],
            value: roundTo(pi, 4),
            rule: 'Attribute p (3σ)',
            description: pi > ucl ? 'Proportion exceeded UCL' : 'Proportion fell below LCL',
            severity: 'crit',
          });
        }
      }
    } else if (chartType === 'np') {
      const nFixed = Math.max(1, Math.round(calcMean(phase1UnitsArr)));
      const pBar = Math.max(0, Math.min(1, totalDefects / Math.max(1, totalUnits)));
      cl = nFixed * pBar;
      yLabel = 'Count Nonconforming (np)';
      const sd = Math.sqrt(Math.max(1e-12, nFixed * pBar * (1 - pBar)));
      const ucl = Math.min(nFixed, cl + 3 * sd);
      const lcl = Math.max(0, cl - 3 * sd);
      for (let i = 0; i < cleanCounts.length; i++) {
        const v = cleanCounts[i];
        const ooc = v > ucl || v < lcl;
        plotted.push(roundTo(v, 4));
        uclArr.push(roundTo(ucl, 4));
        lclArr.push(roundTo(lcl, 4));
        oocMask.push(ooc);
        if (ooc) {
          violations.push({
            index: i,
            row_index: rowIndices[i],
            timestamp: timestamps[i],
            value: roundTo(v, 4),
            rule: 'Attribute np (3σ)',
            description: v > ucl ? 'Defectives count exceeded UCL' : 'Defectives count fell below LCL',
            severity: 'crit',
          });
        }
      }
    } else if (chartType === 'c') {
      const cBar = totalDefects / Math.max(1, phase1Indices.length);
      cl = cBar;
      yLabel = 'Defects Count (c)';
      const sd = Math.sqrt(Math.max(1e-12, cBar));
      const ucl = cBar + 3 * sd;
      const lcl = Math.max(0, cBar - 3 * sd);
      for (let i = 0; i < cleanCounts.length; i++) {
        const v = cleanCounts[i];
        const ooc = v > ucl || v < lcl;
        plotted.push(roundTo(v, 4));
        uclArr.push(roundTo(ucl, 4));
        lclArr.push(roundTo(lcl, 4));
        oocMask.push(ooc);
        if (ooc) {
          violations.push({
            index: i,
            row_index: rowIndices[i],
            timestamp: timestamps[i],
            value: roundTo(v, 4),
            rule: 'Attribute c (3σ)',
            description: v > ucl ? 'Defects count exceeded UCL' : 'Defects count fell below LCL',
            severity: 'crit',
          });
        }
      }
    } else {
      const uBar = totalDefects / Math.max(1, totalUnits);
      cl = uBar;
      yLabel = 'Defects per Unit (u)';
      for (let i = 0; i < cleanCounts.length; i++) {
        const ui = cleanCounts[i] / nArr[i];
        const sd = Math.sqrt(Math.max(1e-12, uBar / nArr[i]));
        const ucl = uBar + 3 * sd;
        const lcl = Math.max(0, uBar - 3 * sd);
        const ooc = ui > ucl || ui < lcl;
        plotted.push(roundTo(ui, 5));
        uclArr.push(roundTo(ucl, 5));
        lclArr.push(roundTo(lcl, 5));
        oocMask.push(ooc);
        if (ooc) {
          violations.push({
            index: i,
            row_index: rowIndices[i],
            timestamp: timestamps[i],
            value: roundTo(ui, 4),
            rule: 'Attribute u (3σ)',
            description: ui > ucl ? 'Defects/unit exceeded UCL' : 'Defects/unit fell below LCL',
            severity: 'crit',
          });
        }
      }
    }

    const oocCount = oocMask.filter(Boolean).length;
    return {
      column,
      chart_type: chartType,
      n_points: plotted.length,
      baseline_count: phase1Indices.length,
      mean: roundTo(cl, 5),
      sigma_within: roundTo(calcSampleStd(plotted), 5),
      sigma_overall: roundTo(calcSampleStd(plotted), 5),
      ooc_count: oocCount,
      ooc_rate: roundTo(oocCount / Math.max(1, plotted.length), 4),
      primary_chart: {
        title: `${chartType.toUpperCase()}-Chart (Attribute SPC) — ${column}`,
        y_label: yLabel,
        x: timestamps,
        row_indices: rowIndices,
        values: plotted,
        cl: roundTo(cl, 5),
        ucl: uclArr,
        lcl: lclArr,
        ooc_mask: oocMask,
      },
      secondary_chart: null,
      violations: violations.slice(0, 200),
      ...acfMeta,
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
      ...acfMeta,
    };
  }

  // Tabular two-sided CUSUM (with optional FIR head-start ±H/2 and post-signal reset)
  const kParam = Math.max(0.1, Math.min(2.0, cusumK));
  const hParam = Math.max(1.5, Math.min(10.0, cusumH));
  const K = kParam * sigmaWithin;
  const H = hParam * sigmaWithin;
  const firHeadStart = cusum_fir ? 0.5 * H : 0;

  const cPlus: number[] = [];
  const cMinus: number[] = [];
  const oocMask: boolean[] = [];
  const violations: SPCViolation[] = [];

  let cp = firHeadStart;
  let cm = firHeadStart;
  for (let i = 0; i < values.length; i++) {
    cp = Math.max(0, values[i] - (mean + K) + cp);
    cm = Math.max(0, mean - K - values[i] + cm);
    const upperOoc = cp > H;
    const lowerOoc = cm > H;
    const isOoc = upperOoc || lowerOoc;
    cPlus.push(roundTo(cp, 5));
    cMinus.push(roundTo(-cm, 5));
    oocMask.push(isOoc);
    if (isOoc) {
      violations.push({
        index: i,
        row_index: rowIndices[i],
        timestamp: timestamps[i],
        value: roundTo(upperOoc ? cp : -cm, 4),
        rule: `CUSUM (h=${hParam}σ)`,
        description: upperOoc ? 'Upper CUSUM (C+) exceeded +H' : 'Lower CUSUM (C-) exceeded -H',
        severity: 'crit',
      });
      if (cusum_reset_after_signal) {
        if (upperOoc) cp = firHeadStart;
        if (lowerOoc) cm = firHeadStart;
      }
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
    ...acfMeta,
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
  const sorted = [...values].sort((a, b) => a - b);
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
  if (a2Star >= 13) {
    // D'Agostino-Stephens quadratic approximation turns upward past a2Star ~ 13 (overflows at > 307)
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
  const safeP = Number.isFinite(p) ? Math.max(0, Math.min(1, p)) : 0;
  return {
    statistic: roundTo(a2, 4),
    pValue: roundTo(safeP, 4),
  };
}

/**
 * Pure Process Capability (Cp, Cpk, Pp, Ppk, Cpm, PPM, Normality, Q-Q plot,
 * One-Sided Specs, and ISO 22514-2 Non-Normal Percentile Capability).
 */
export function computeCapability(params: {
  column: string;
  values: number[];
  lsl?: number | null;
  usl?: number | null;
  target?: number | null;
  rowIndices?: number[];
}): CapabilityResponseWithAcf {
  const { column, values, rowIndices } = params;
  if (values.length < 5) {
    throw new ValidationError(`Column '${column}' requires at least 5 numeric observations for capability.`);
  }

  const rawLsl = params.lsl;
  const rawUsl = params.usl;
  const hasLsl =
    rawLsl !== null &&
    rawLsl !== undefined &&
    Number.isFinite(rawLsl) &&
    rawLsl > -ONE_SIDED_SPEC_SENTINEL;
  const hasUsl =
    rawUsl !== null &&
    rawUsl !== undefined &&
    Number.isFinite(rawUsl) &&
    rawUsl < ONE_SIDED_SPEC_SENTINEL;

  if (!hasLsl && !hasUsl) {
    throw new ValidationError('Provide at least one finite specification limit (LSL or USL).');
  }
  const lsl = hasLsl ? (rawLsl as number) : Number.NaN;
  const usl = hasUsl ? (rawUsl as number) : Number.NaN;
  if (hasLsl && hasUsl && usl <= lsl) {
    throw new ValidationError('USL must be strictly greater than LSL.');
  }

  const hasExplicitTarget =
    params.target !== undefined && params.target !== null && Number.isFinite(params.target);
  const target = hasExplicitTarget
    ? (params.target as number)
    : hasLsl && hasUsl
      ? 0.5 * (lsl + usl)
      : Number.NaN;

  const n = values.length;
  const mean = calcMean(values);
  const stdOverall = Math.max(calcSampleStd(values, mean), 1e-12);
  const mrBar = calcMeanMovingRangeContiguous(values, rowIndices);
  const stdWithin = Math.max(mrBar / D2_INDIVIDUALS, 1e-12);

  const cpu = hasUsl ? (usl - mean) / (3 * stdWithin) : Number.NaN;
  const cpl = hasLsl ? (mean - lsl) / (3 * stdWithin) : Number.NaN;
  const cp = hasLsl && hasUsl ? (usl - lsl) / (6 * stdWithin) : Number.NaN;
  const cpk = hasLsl && hasUsl ? Math.min(cpu, cpl) : hasUsl ? cpu : cpl;

  const ppu = hasUsl ? (usl - mean) / (3 * stdOverall) : Number.NaN;
  const ppl = hasLsl ? (mean - lsl) / (3 * stdOverall) : Number.NaN;
  const pp = hasLsl && hasUsl ? (usl - lsl) / (6 * stdOverall) : Number.NaN;
  const ppk = hasLsl && hasUsl ? Math.min(ppu, ppl) : hasUsl ? ppu : ppl;

  const tau = Number.isFinite(target)
    ? Math.sqrt(stdOverall * stdOverall + (mean - target) * (mean - target))
    : Number.NaN;
  const cpm =
    hasLsl && hasUsl && Number.isFinite(tau)
      ? (usl - lsl) / (6 * Math.max(tau, 1e-12))
      : Number.NaN;
  const sigmaLevel = 3 * cpk;

  const pBelow = hasLsl ? normCdf((lsl - mean) / stdOverall) : 0;
  const pAbove = hasUsl ? 1 - normCdf((usl - mean) / stdOverall) : 0;
  const ppmBelow = pBelow * 1e6;
  const ppmAbove = pAbove * 1e6;
  const obsOut = values.filter((v) => (hasLsl && v < lsl) || (hasUsl && v > usl)).length;
  const ppmObserved = (obsOut / n) * 1e6;

  const ad = andersonDarlingNormality(values);

  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const loX = (hasLsl ? Math.min(minVal, lsl) : minVal) - 0.5 * stdOverall;
  const hiX = (hasUsl ? Math.max(maxVal, usl) : maxVal) + 0.5 * stdOverall;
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
  const sorted = [...values].sort((a, b) => a - b);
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

  // ISO 22514-2 / Clements non-normal empirical percentile capability
  const p0135 = quantileLinear(sorted, 0.00135);
  const p50 = quantileLinear(sorted, 0.5);
  const p99865 = quantileLinear(sorted, 0.99865);
  const spanPct = p99865 - p0135;
  const upperTail = p99865 - p50;
  const lowerTail = p50 - p0135;
  const nnCp =
    hasLsl && hasUsl && spanPct > 1e-12 ? roundTo((usl - lsl) / spanPct, 3) : null;
  const nnCpu = hasUsl && upperTail > 1e-12 ? (usl - p50) / upperTail : null;
  const nnCpl = hasLsl && lowerTail > 1e-12 ? (p50 - lsl) / lowerTail : null;
  const nnCpk =
    hasLsl && hasUsl
      ? nnCpu !== null && nnCpl !== null
        ? roundTo(Math.min(nnCpu, nnCpl), 3)
        : null
      : hasUsl
        ? nnCpu !== null
          ? roundTo(nnCpu, 3)
          : null
        : nnCpl !== null
          ? roundTo(nnCpl, 3)
          : null;

  const optRound = (val: number, digits: number): number =>
    Number.isFinite(val) ? roundTo(val, digits) : (null as unknown as number);

  const acf1 = computeLag1Autocorrelation(values, rowIndices);
  const autocorrelationWarning = buildAutocorrelationWarning(acf1);

  // Box-Cox optimal power transformation capability (Minitab / JMP Non-Normal Capability)
  let boxCoxBlock: CapabilityResponseWithAcf['box_cox'] | undefined;
  try {
    const bc = fitOptimalBoxCox(values, hasLsl ? lsl : undefined);
    const adAfter = andersonDarlingNormality(bc.transformed);
    const bcMean = calcMean(bc.transformed);
    const bcStdOverall = Math.max(calcSampleStd(bc.transformed, bcMean), 1e-12);
    const bcMrBar = calcMeanMovingRangeContiguous(bc.transformed, rowIndices);
    const bcStdWithin = Math.max(bcMrBar / D2_INDIVIDUALS, 1e-12);
    const bcLsl = hasLsl ? boxCoxTransformValue(lsl, bc.lambda, bc.shift) : Number.NaN;
    const bcUsl = hasUsl ? boxCoxTransformValue(usl, bc.lambda, bc.shift) : Number.NaN;
    const bcHasLsl = hasLsl && Number.isFinite(bcLsl);
    const bcHasUsl = hasUsl && Number.isFinite(bcUsl);
    const bcCp = bcHasLsl && bcHasUsl ? (bcUsl - bcLsl) / (6 * bcStdWithin) : Number.NaN;
    const bcCpu = bcHasUsl ? (bcUsl - bcMean) / (3 * bcStdWithin) : Number.NaN;
    const bcCpl = bcHasLsl ? (bcMean - bcLsl) / (3 * bcStdWithin) : Number.NaN;
    const bcCpk =
      bcHasLsl && bcHasUsl ? Math.min(bcCpu, bcCpl) : bcHasUsl ? bcCpu : bcCpl;
    const bcPp = bcHasLsl && bcHasUsl ? (bcUsl - bcLsl) / (6 * bcStdOverall) : Number.NaN;
    const bcPpu = bcHasUsl ? (bcUsl - bcMean) / (3 * bcStdOverall) : Number.NaN;
    const bcPpl = bcHasLsl ? (bcMean - bcLsl) / (3 * bcStdOverall) : Number.NaN;
    const bcPpk =
      bcHasLsl && bcHasUsl ? Math.min(bcPpu, bcPpl) : bcHasUsl ? bcPpu : bcPpl;

    boxCoxBlock = {
      lambda: bc.lambda,
      rounded_lambda: bc.roundedLambda,
      shift: bc.shift,
      ad_pvalue_before: ad.pValue,
      ad_pvalue_after: adAfter.pValue,
      cp_transformed: Number.isFinite(bcCp) ? roundTo(bcCp, 3) : null,
      cpk_transformed: Number.isFinite(bcCpk) ? roundTo(bcCpk, 3) : null,
      pp_transformed: Number.isFinite(bcPp) ? roundTo(bcPp, 3) : null,
      ppk_transformed: Number.isFinite(bcPpk) ? roundTo(bcPpk, 3) : null,
    };
  } catch {
    boxCoxBlock = undefined;
  }

  const pTotalDefect = Math.max(1e-15, Math.min(1 - 1e-15, pBelow + pAbove));
  const zBench = roundTo(normInv(1 - pTotalDefect), 3);
  const dfWithinApprox = Math.max(2, Math.round(0.62 * (n - 1)));
  const confidenceIntervals = computeCapabilityConfidenceIntervals({
    n,
    dfWithin: dfWithinApprox,
    cp,
    cpk,
    pp,
    ppk,
    alpha: 0.05,
  });
  const distributionId = runDistributionIdentification({
    values,
    hasLsl,
    lsl,
    hasUsl,
    usl,
  });

  return {
    column,
    n,
    mean: roundTo(mean, 5),
    std_overall: roundTo(stdOverall, 5),
    std_within: roundTo(stdWithin, 5),
    min: roundTo(minVal, 5),
    max: roundTo(maxVal, 5),
    lsl: optRound(lsl, 5),
    usl: optRound(usl, 5),
    target: optRound(target, 5),
    cp: optRound(cp, 3),
    cpk: roundTo(cpk, 3),
    cpl: optRound(cpl, 3),
    cpu: optRound(cpu, 3),
    pp: optRound(pp, 3),
    ppk: roundTo(ppk, 3),
    cpm: optRound(cpm, 3),
    sigma_level: roundTo(sigmaLevel, 2),
    z_bench: zBench,
    confidence_intervals: confidenceIntervals,
    distribution_id: distributionId,
    ppm_below_lsl_expected: roundTo(ppmBelow, 1),
    ppm_above_usl_expected: roundTo(ppmAbove, 1),
    ppm_total_expected: roundTo(ppmBelow + ppmAbove, 1),
    ppm_observed: roundTo(ppmObserved, 1),
    ad_statistic: ad.statistic,
    ad_pvalue: ad.pValue,
    is_normal: ad.pValue >= 0.05,
    histogram_values: values.map((v) => roundTo(v, 5)),
    curve_x: curveX,
    curve_within_y: curveWithinY,
    curve_overall_y: curveOverallY,
    qq_theoretical: qqTheoretical,
    qq_observed: qqObserved,
    qq_fit_y: qqFitY,
    non_normal_capability: {
      method: 'ISO 22514-2 Percentile',
      p0135: roundTo(p0135, 5),
      p50: roundTo(p50, 5),
      p99865: roundTo(p99865, 5),
      cp: nnCp,
      cpk: nnCpk,
    },
    ...(boxCoxBlock ? { box_cox: boxCoxBlock } : {}),
    acf1,
    ...(autocorrelationWarning ? { autocorrelation_warning: autocorrelationWarning } : {}),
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

function roundStat(value: number, decimals: number): number {
  if (!Number.isFinite(value) || value === 0) return 0;
  const abs = Math.abs(value);
  if (abs >= 1e-3 && abs < 1e9) return roundTo(value, decimals);
  return Number(value.toPrecision(6));
}

/**
 * Pure Multiple Linear Regression (Centered-Standardized QR OLS + ANOVA + VIF + Correlation Matrix).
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
    throw new ValidationError('Select at least 1 predictor column for regression.');
  }
  if (n <= p + 1) {
    throw new ValidationError(`Not enough valid observations (${n}) for ${k} predictors.`);
  }

  // Numerically stable Householder QR OLS on centered & unit-norm scaled predictors
  const ols = solveOlsQR(X, y, 1e-9);
  const { beta, XtXInv, fitted, residuals } = ols;

  const yMean = calcMean(y);
  let sse = 0;
  let sst = 0;

  for (let i = 0; i < n; i++) {
    sse += residuals[i] * residuals[i];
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
  const r2 = sst > 1e-30 ? Math.max(0, Math.min(1, 1 - sse / sst)) : 0;
  const adjR2 = 1 - ((1 - r2) * (n - 1)) / dfErr;
  const fStat = msErr > 1e-30 ? msReg / msErr : 0;
  const fPval = fUpperPValue(fStat, dfReg, dfErr);
  const tCrit = tCritical(0.05, dfErr);

  // Predictor correlation matrix for VIF = diag(R_xx^{-1})
  const predCols: number[][] = Array.from({ length: k }, (_, j) => X.map((row) => row[j]));
  let vifs: (number | null)[] = new Array(k).fill(1);
  if (k >= 2) {
    const rMat: number[][] = Array.from({ length: k }, (_, a) =>
      Array.from({ length: k }, (__, b) => (a === b ? 1 : pearsonCorr(predCols[a], predCols[b])))
    );
    try {
      const rInv = invertMatrix(rMat, 1e-10);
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
    const tStat = se > 1e-30 ? est / se : 0;
    const pVal = tTwoTailedPValue(tStat, dfErr);
    return {
      term,
      estimate: roundStat(est, 5),
      std_error: roundStat(se, 5),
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
      ss: roundStat(ssr, 4),
      ms: roundStat(msReg, 4),
      f_stat: roundTo(fStat, 3),
      p_value: roundTo(fPval, 5),
    },
    {
      source: 'Residual Error',
      df: dfErr,
      ss: roundStat(sse, 4),
      ms: roundStat(msErr, 4),
      f_stat: null,
      p_value: null,
    },
    {
      source: 'Total',
      df: dfTot,
      ss: roundStat(sst, 4),
      ms: null,
      f_stat: null,
      p_value: null,
    },
  ];

  // Human-readable fitted regression equation
  const eqParts = [`${responseName} = ${roundStat(beta[0], 4)}`];
  for (let j = 0; j < k; j++) {
    const b = roundStat(beta[j + 1], 4);
    const sign = b >= 0 ? ' + ' : ' − ';
    eqParts.push(`${sign}${Math.abs(b)}·(${predictorNames[j]})`);
  }

  // Full Pearson correlation matrix [Y, X1..Xk]
  const corrLabels = [responseName, ...predictorNames];
  const allSeries = [y, ...predCols];
  const correlationMatrix = allSeries.map((sA, i) =>
    allSeries.map((sB, j) => (i === j ? 1 : roundTo(pearsonCorr(sA, sB), 3)))
  );

  // Compute exact Hat leverage h_ii = z_i^T (X^T X)^-1 z_i, Cook's Distance, and 95% Prediction Intervals
  const hatDiag = new Float64Array(n);
  const cooksAll = new Float64Array(n);
  let maxCooksD = 0;
  const cooksThreshold = Math.max(4 / n, 0.5);
  const highInfluenceIndices: number[] = [];

  for (let i = 0; i < n; i++) {
    // z = [1, X[i][0], ..., X[i][k-1]]
    let hii = 0;
    for (let a = 0; a < p; a++) {
      const za = a === 0 ? 1 : X[i][a - 1];
      let rowDot = 0;
      for (let b = 0; b < p; b++) {
        const zb = b === 0 ? 1 : X[i][b - 1];
        rowDot += XtXInv[a][b] * zb;
      }
      hii += za * rowDot;
    }
    const clampedH = Math.max(0, Math.min(0.999999, hii));
    hatDiag[i] = clampedH;
    const denom = Math.max(1e-12, 1 - clampedH);
    const cd =
      msErr > 1e-30
        ? (residuals[i] * residuals[i] * clampedH) / (p * msErr * denom * denom)
        : 0;
    cooksAll[i] = cd;
    if (cd > maxCooksD) maxCooksD = cd;
    if (cd > cooksThreshold && highInfluenceIndices.length < 200) {
      highInfluenceIndices.push(rowIndices[i]);
    }
  }

  // Downsample scatter arrays smoothly if > 600 rows to keep Plotly crisp
  const maxScatter = 600;
  const step = n > maxScatter ? Math.ceil(n / maxScatter) : 1;
  const actualOut: number[] = [];
  const fittedOut: number[] = [];
  const residualsOut: number[] = [];
  const rowIdxOut: number[] = [];
  const cooksOut: number[] = [];
  const leverageOut: number[] = [];
  const predCiLowOut: number[] = [];
  const predCiHighOut: number[] = [];
  for (let i = 0; i < n; i += step) {
    actualOut.push(roundTo(y[i], 5));
    fittedOut.push(roundTo(fitted[i], 5));
    residualsOut.push(roundTo(residuals[i], 5));
    rowIdxOut.push(rowIndices[i]);
    cooksOut.push(roundTo(cooksAll[i], 5));
    leverageOut.push(roundTo(hatDiag[i], 5));
    const piHalf = tCrit * rmse * Math.sqrt(1 + hatDiag[i]);
    predCiLowOut.push(roundTo(fitted[i] - piHalf, 5));
    predCiHighOut.push(roundTo(fitted[i] + piHalf, 5));
  }

  // Residual diagnostics: Durbin-Watson autocorrelation & externally studentized |r_i| > 3 outliers
  let dwNum = 0;
  for (let i = 1; i < n; i++) {
    const diff = residuals[i] - residuals[i - 1];
    dwNum += diff * diff;
  }
  const durbinWatson = sse > 1e-30 ? dwNum / sse : 2.0;
  const autocorrelationFlag: 'positive' | 'negative' | 'none' =
    durbinWatson < 1.5 ? 'positive' : durbinWatson > 2.5 ? 'negative' : 'none';

  const outlierIndices: number[] = [];
  if (rmse > 1e-12) {
    for (let i = 0; i < n; i++) {
      const studSd = rmse * Math.sqrt(Math.max(1e-6, 1 - hatDiag[i]));
      if (Math.abs(residuals[i] / studSd) > 3.0) {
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
    cooks_d: cooksOut,
    leverage: leverageOut,
    pred_ci_low: predCiLowOut,
    pred_ci_high: predCiHighOut,
    correlation_labels: corrLabels,
    correlation_matrix: correlationMatrix,
    diagnostics: {
      durbin_watson: roundTo(durbinWatson, 4),
      autocorrelation_flag: autocorrelationFlag,
      outlier_count: outlierIndices.length,
      outlier_indices: outlierIndices,
      max_cooks_d: roundTo(maxCooksD, 4),
      high_influence_count: highInfluenceIndices.length,
      high_influence_indices: highInfluenceIndices,
      leverage_threshold: roundTo((2 * p) / n, 4),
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

export function runSpcAnalysis(
  req: SPCRequest & { cusum_reset_after_signal?: boolean; cusum_fir?: boolean },
  sessionId?: string
): SPCResponseWithAcf {
  const entry = store.getDataset(req.dataset_id, sessionId);
  const { columns, rows } = entry.table;
  if (!columns.includes(req.column)) {
    throw new ValidationError(`Column '${req.column}' not found in dataset.`);
  }
  const tsCol = findTimestampColumn(columns);
  const labelCol = req.label_column && columns.includes(req.label_column) ? req.label_column : null;
  const normalLabel = req.normal_label ?? 'Normal';
  const useNormalBaseline = req.use_normal_baseline ?? true;

  const values: number[] = [];
  const timestamps: (string | number)[] = [];
  const rowIndices: number[] = [];
  const baselineMask: boolean[] = [];

  const hasExplicitWindow =
    (req.baseline_start_row !== null && req.baseline_start_row !== undefined) ||
    (req.baseline_end_row !== null && req.baseline_end_row !== undefined);
  const winStart = hasExplicitWindow
    ? Math.max(0, Math.min(rows.length - 1, Math.floor(req.baseline_start_row ?? 0)))
    : 0;
  const winEnd = hasExplicitWindow
    ? Math.max(winStart, Math.min(rows.length - 1, Math.floor(req.baseline_end_row ?? rows.length - 1)))
    : rows.length - 1;

  const sampleSizeCol =
    req.sample_size_column && columns.includes(req.sample_size_column)
      ? req.sample_size_column
      : null;
  const sampleSizes: number[] = [];

  for (let i = 0; i < rows.length; i++) {
    const v = parseNumeric(rows[i][req.column]);
    if (Number.isNaN(v)) continue;
    values.push(v);
    if (sampleSizeCol) {
      const sz = parseNumeric(rows[i][sampleSizeCol]);
      sampleSizes.push(Number.isFinite(sz) && sz > 0 ? sz : req.subgroup_size ?? 100);
    }
    const rawTs = tsCol ? rows[i][tsCol] : i;
    timestamps.push(typeof rawTs === 'number' || typeof rawTs === 'string' ? rawTs : i);
    rowIndices.push(i);
    if (hasExplicitWindow) {
      baselineMask.push(i >= winStart && i <= winEnd);
    } else if (useNormalBaseline && labelCol) {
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
    sampleSizes: sampleSizeCol ? sampleSizes : undefined,
    ewmaLambda: req.ewma_lambda ?? 0.2,
    ewmaL: req.ewma_L ?? 3.0,
    cusumK: req.cusum_k ?? 0.5,
    cusumH: req.cusum_h ?? 5.0,
    cusum_reset_after_signal: req.cusum_reset_after_signal ?? false,
    cusum_fir: req.cusum_fir ?? false,
  });
}

export function runCapabilityAnalysis(
  req: CapabilityRequest,
  sessionId?: string
): CapabilityResponseWithAcf {
  const entry = store.getDataset(req.dataset_id, sessionId);
  const { columns, rows } = entry.table;
  if (!columns.includes(req.column)) {
    throw new ValidationError(`Column '${req.column}' not found in dataset.`);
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
    lsl: req.lsl === null || req.lsl === undefined ? null : Number(req.lsl),
    usl: req.usl === null || req.usl === undefined ? null : Number(req.usl),
    target: req.target,
    rowIndices,
  });
}

export function runRegressionAnalysis(req: RegressionRequest, sessionId?: string): RegressionResponse {
  const entry = store.getDataset(req.dataset_id, sessionId);
  const { columns, rows } = entry.table;
  if (!columns.includes(req.response_column)) {
    throw new ValidationError(`Response column '${req.response_column}' not found in dataset.`);
  }
  const preds = (req.predictor_columns ?? []).filter(
    (c) => c !== req.response_column && columns.includes(c)
  );
  if (preds.length === 0) {
    throw new ValidationError('Select at least 1 valid predictor column.');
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

  if (y.length >= 2) {
    for (let j = 0; j < preds.length; j++) {
      const colVals = X.map((row) => row[j]);
      if (calcSampleStd(colVals) < 1e-12) {
        throw new ValidationError(
          `Predictor column '${preds[j]}' is constant (zero variance). Remove frozen tags before fitting OLS regression.`
        );
      }
    }
  }

  return computeRegression({
    responseName: req.response_column,
    predictorNames: preds,
    y,
    X,
    rowIndices,
  });
}
