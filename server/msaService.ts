/**
 * Phase 2 Measurement Systems Analysis (MSA): Crossed Gage R&R (AIAG 4th Ed. ANOVA Method).
 * Computes full 2-way ANOVA (Part, Operator, Part×Operator with automatic pooling at alpha=0.25),
 * Variance Components, %Contribution, %StudyVar (6σ), %Tolerance, Number of Distinct Categories (ndc),
 * and 6-panel chart data matching Minitab / JMP MSA outputs.
 */
import { ValidationError } from './errors.ts';
import { fUpperPValue, roundTo } from './mathStats.ts';
import { store } from './store.ts';
import type { CellValue, TabularDataset } from './types.ts';

export interface GageRRRequest {
  dataset_id: string;
  part_column: string;
  operator_column: string;
  measurement_column: string;
  tolerance?: number | null; // Optional USL - LSL for %Tolerance
  alpha_pool?: number;       // Default 0.25 per AIAG 4th Ed.
}

export interface GageRRComponentRow {
  source: string;
  var_comp: number;
  pct_contribution: number;
  std_dev: number;
  study_var_6s: number;
  pct_study_var: number;
  pct_tolerance: number | null;
}

export interface GageRRResponse {
  n_parts: number;
  n_operators: number;
  n_replicates: number;
  n_total: number;
  interaction_pooled: boolean;
  interaction_p: number | null;
  ndc: number;
  pct_study_var_grr: number;
  pct_tolerance_grr: number | null;
  verdict: 'Acceptable' | 'Marginal' | 'Unacceptable';
  verdict_note: string;
  anova_table: Array<{
    source: string;
    df: number;
    ss: number;
    ms: number;
    f_stat: number | null;
    p_value: number | null;
  }>;
  variance_components: GageRRComponentRow[];
  charts: {
    operators: string[];
    parts: string[];
    by_part_means: number[];
    by_operator_means: number[];
    interaction_means: number[][]; // [operatorIdx][partIdx]
    r_chart: {
      labels: string[];
      operator_labels: string[];
      ranges: number[];
      r_bar: number;
      ucl_r: number;
      lcl_r: number;
    };
    xbar_chart: {
      labels: string[];
      operator_labels: string[];
      means: number[];
      x_double_bar: number;
      ucl_x: number;
      lcl_x: number;
    };
  };
}

const D4_TABLE: Record<number, number> = {
  2: 3.267, 3: 2.574, 4: 2.282, 5: 2.114, 6: 2.004, 7: 1.924, 8: 1.864, 9: 1.816, 10: 1.777,
};
const D3_TABLE: Record<number, number> = {
  2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0.076, 8: 0.136, 9: 0.184, 10: 0.223,
};
const A2_TABLE: Record<number, number> = {
  2: 1.88, 3: 1.023, 4: 0.729, 5: 0.577, 6: 0.483, 7: 0.419, 8: 0.373, 9: 0.337, 10: 0.308,
};

function toNum(v: CellValue): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : NaN;
  }
  return NaN;
}

export function computeCrossedGageRR(
  table: TabularDataset,
  req: Omit<GageRRRequest, 'dataset_id'>
): GageRRResponse {
  const { part_column: partCol, operator_column: opCol, measurement_column: measCol } = req;
  for (const c of [partCol, opCol, measCol]) {
    if (!table.columns.includes(c)) {
      throw new ValidationError(`Column '${c}' not found in dataset.`);
    }
  }

  const alphaPool = req.alpha_pool ?? 0.25;
  const partsSet = new Set<string>();
  const opsSet = new Set<string>();
  const cellMap = new Map<string, number[]>();
  const obs: Array<{ p: string; o: string; y: number }> = [];

  for (const r of table.rows) {
    const y = toNum(r[measCol]);
    const p = r[partCol];
    const o = r[opCol];
    if (!Number.isFinite(y) || p === null || p === undefined || p === '' || o === null || o === undefined || o === '') {
      continue;
    }
    const ps = String(p).trim();
    const os = String(o).trim();
    partsSet.add(ps);
    opsSet.add(os);
    const key = `${os}|||${ps}`;
    if (!cellMap.has(key)) cellMap.set(key, []);
    cellMap.get(key)!.push(y);
    obs.push({ p: ps, o: os, y });
  }

  const parts = Array.from(partsSet).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const operators = Array.from(opsSet).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const a = parts.length;
  const b = operators.length;
  if (a < 2 || b < 2) {
    throw new ValidationError('Crossed Gage R&R requires at least 2 parts and 2 operators.');
  }

  // Verify crossed balanced cells (every operator measured every part at least twice)
  let minRep = Infinity;
  let maxRep = 0;
  for (const op of operators) {
    for (const part of parts) {
      const vals = cellMap.get(`${op}|||${part}`);
      if (!vals || vals.length < 2) {
        throw new ValidationError(
          `Crossed Gage R&R requires ≥ 2 replicate trials per Part×Operator cell (missing/insufficient cell: ${op} × ${part}).`
        );
      }
      if (vals.length < minRep) minRep = vals.length;
      if (vals.length > maxRep) maxRep = vals.length;
    }
  }
  if (minRep !== maxRep) {
    throw new ValidationError(
      `Crossed Gage R&R ANOVA requires a balanced design (identical replicate count in every Part×Operator cell), but cell counts range from ${minRep} to ${maxRep}. Balance the study before running ANOVA Gage R&R.`
    );
  }
  const n = minRep;
  const N = obs.length;
  const grandMean = obs.reduce((s, x) => s + x.y, 0) / N;

  // Part means, Operator means, and Cell means
  const partMeans = new Map<string, number>();
  for (const part of parts) {
    const arr = obs.filter((x) => x.p === part).map((x) => x.y);
    partMeans.set(part, arr.reduce((s, v) => s + v, 0) / arr.length);
  }
  const opMeans = new Map<string, number>();
  for (const op of operators) {
    const arr = obs.filter((x) => x.o === op).map((x) => x.y);
    opMeans.set(op, arr.reduce((s, v) => s + v, 0) / arr.length);
  }

  let ssPart = 0;
  for (const part of parts) {
    const count = obs.filter((x) => x.p === part).length;
    ssPart += count * (partMeans.get(part)! - grandMean) ** 2;
  }
  let ssOp = 0;
  for (const op of operators) {
    const count = obs.filter((x) => x.o === op).length;
    ssOp += count * (opMeans.get(op)! - grandMean) ** 2;
  }

  let ssCells = 0;
  let ssRepeat = 0;
  const interactionMeans: number[][] = [];
  const rLabels: string[] = [];
  const rOpLabels: string[] = [];
  const rVals: number[] = [];
  const xVals: number[] = [];

  for (const op of operators) {
    const opRow: number[] = [];
    for (const part of parts) {
      const vals = cellMap.get(`${op}|||${part}`)!;
      const cm = vals.reduce((s, v) => s + v, 0) / vals.length;
      opRow.push(roundTo(cm, 5));
      ssCells += vals.length * (cm - grandMean) ** 2;
      for (const v of vals) ssRepeat += (v - cm) ** 2;
      const rng = Math.max(...vals) - Math.min(...vals);
      rLabels.push(`${op}:${part}`);
      rOpLabels.push(op);
      rVals.push(roundTo(rng, 5));
      xVals.push(roundTo(cm, 5));
    }
    interactionMeans.push(opRow);
  }

  const ssInter = Math.max(0, ssCells - ssPart - ssOp);
  const ssTotal = ssCells + ssRepeat;

  const dfPart = a - 1;
  const dfOp = b - 1;
  const dfInter = (a - 1) * (b - 1);
  const dfRepeat = N - a * b;

  const msPart = ssPart / dfPart;
  const msOp = ssOp / dfOp;
  const msInter = ssInter / dfInter;
  const msRepeat = Math.max(ssRepeat / dfRepeat, 1e-18);

  const fInter = msInter / msRepeat;
  const pInter = fUpperPValue(fInter, dfInter, dfRepeat);
  const poolInteraction = pInter > alphaPool;

  let varRepeat: number;
  let varInter: number;
  let varOp: number;
  let varPart: number;
  let anovaTable: GageRRResponse['anova_table'];

  if (poolInteraction) {
    // Pool Part×Operator into Repeatability error (AIAG 4th Ed. rule when p_inter > 0.25)
    const ssErrPooled = ssRepeat + ssInter;
    const dfErrPooled = dfRepeat + dfInter;
    const msErrPooled = Math.max(ssErrPooled / dfErrPooled, 1e-18);
    const fPart = msPart / msErrPooled;
    const fOp = msOp / msErrPooled;
    const pPart = fUpperPValue(fPart, dfPart, dfErrPooled);
    const pOp = fUpperPValue(fOp, dfOp, dfErrPooled);

    varRepeat = msErrPooled;
    varInter = 0;
    varOp = Math.max(0, (msOp - msErrPooled) / (a * n));
    varPart = Math.max(0, (msPart - msErrPooled) / (b * n));

    anovaTable = [
      { source: 'Part', df: dfPart, ss: roundTo(ssPart, 5), ms: roundTo(msPart, 5), f_stat: roundTo(fPart, 4), p_value: roundTo(pPart, 5) },
      { source: 'Operator', df: dfOp, ss: roundTo(ssOp, 5), ms: roundTo(msOp, 5), f_stat: roundTo(fOp, 4), p_value: roundTo(pOp, 5) },
      { source: 'Repeatability (Pooled)', df: dfErrPooled, ss: roundTo(ssErrPooled, 5), ms: roundTo(msErrPooled, 5), f_stat: null, p_value: null },
      { source: 'Total', df: N - 1, ss: roundTo(ssTotal, 5), ms: roundTo(ssTotal / (N - 1), 5), f_stat: null, p_value: null },
    ];
  } else {
    const fPart = msPart / Math.max(msInter, 1e-18);
    const fOp = msOp / Math.max(msInter, 1e-18);
    const pPart = fUpperPValue(fPart, dfPart, dfInter);
    const pOp = fUpperPValue(fOp, dfOp, dfInter);

    varRepeat = msRepeat;
    varInter = Math.max(0, (msInter - msRepeat) / n);
    varOp = Math.max(0, (msOp - msInter) / (a * n));
    varPart = Math.max(0, (msPart - msInter) / (b * n));

    anovaTable = [
      { source: 'Part', df: dfPart, ss: roundTo(ssPart, 5), ms: roundTo(msPart, 5), f_stat: roundTo(fPart, 4), p_value: roundTo(pPart, 5) },
      { source: 'Operator', df: dfOp, ss: roundTo(ssOp, 5), ms: roundTo(msOp, 5), f_stat: roundTo(fOp, 4), p_value: roundTo(pOp, 5) },
      { source: 'Part × Operator', df: dfInter, ss: roundTo(ssInter, 5), ms: roundTo(msInter, 5), f_stat: roundTo(fInter, 4), p_value: roundTo(pInter, 5) },
      { source: 'Repeatability', df: dfRepeat, ss: roundTo(ssRepeat, 5), ms: roundTo(msRepeat, 5), f_stat: null, p_value: null },
      { source: 'Total', df: N - 1, ss: roundTo(ssTotal, 5), ms: roundTo(ssTotal / (N - 1), 5), f_stat: null, p_value: null },
    ];
  }

  const varReprod = varOp + varInter;
  const varGrr = varRepeat + varReprod;
  const varTotal = Math.max(varGrr + varPart, 1e-18);
  const sdTotal = Math.sqrt(varTotal);
  const tol = req.tolerance && req.tolerance > 0 ? req.tolerance : null;

  const makeRow = (source: string, vc: number): GageRRComponentRow => {
    const sd = Math.sqrt(Math.max(0, vc));
    const sv = 6 * sd;
    return {
      source,
      var_comp: roundTo(vc, 6),
      pct_contribution: roundTo((vc / varTotal) * 100, 2),
      std_dev: roundTo(sd, 5),
      study_var_6s: roundTo(sv, 5),
      pct_study_var: roundTo((sd / sdTotal) * 100, 2),
      pct_tolerance: tol ? roundTo((sv / tol) * 100, 2) : null,
    };
  };

  const components: GageRRComponentRow[] = [
    makeRow('Total Gage R&R', varGrr),
    makeRow('  Repeatability', varRepeat),
    makeRow('  Reproducibility', varReprod),
    makeRow('    Operator', varOp),
    ...(!poolInteraction ? [makeRow('    Part × Operator', varInter)] : []),
    makeRow('Part-to-Part', varPart),
    makeRow('Total Variation', varTotal),
  ];

  const sdGrr = Math.sqrt(Math.max(varGrr, 1e-18));
  const sdPart = Math.sqrt(Math.max(varPart, 0));
  const pctSvGrr = roundTo((sdGrr / sdTotal) * 100, 2);
  const pctTolGrr = tol ? roundTo(((6 * sdGrr) / tol) * 100, 2) : null;
  const ndc = Math.max(1, Math.floor(1.41 * (sdPart / sdGrr)));

  const metricForVerdict = pctTolGrr ?? pctSvGrr;
  const verdict: GageRRResponse['verdict'] =
    metricForVerdict < 10 ? 'Acceptable' : metricForVerdict <= 30 ? 'Marginal' : 'Unacceptable';
  const verdictNote =
    verdict === 'Acceptable'
      ? `Measurement system is acceptable (${metricForVerdict.toFixed(1)}% < 10%, ndc = ${ndc}).`
      : verdict === 'Marginal'
        ? `Measurement system is marginal (${metricForVerdict.toFixed(1)}% in 10–30%, ndc = ${ndc}); acceptable depending on criticality/cost.`
        : `Measurement system requires improvement (${metricForVerdict.toFixed(1)}% > 30%, ndc = ${ndc}).`;

  // R-chart and Xbar-chart by Operator
  const rBar = rVals.reduce((s, v) => s + v, 0) / Math.max(1, rVals.length);
  const nClamped = Math.max(2, Math.min(10, Math.round(n)));
  const d4 = D4_TABLE[nClamped] ?? 2.574;
  const d3 = D3_TABLE[nClamped] ?? 0;
  const a2 = A2_TABLE[nClamped] ?? 1.023;

  return {
    n_parts: a,
    n_operators: b,
    n_replicates: minRep === maxRep ? minRep : n,
    n_total: N,
    interaction_pooled: poolInteraction,
    interaction_p: roundTo(pInter, 5),
    ndc,
    pct_study_var_grr: pctSvGrr,
    pct_tolerance_grr: pctTolGrr,
    verdict,
    verdict_note: verdictNote,
    anova_table: anovaTable,
    variance_components: components,
    charts: {
      operators,
      parts,
      by_part_means: parts.map((p) => roundTo(partMeans.get(p)!, 5)),
      by_operator_means: operators.map((o) => roundTo(opMeans.get(o)!, 5)),
      interaction_means: interactionMeans,
      r_chart: {
        labels: rLabels,
        operator_labels: rOpLabels,
        ranges: rVals,
        r_bar: roundTo(rBar, 5),
        ucl_r: roundTo(d4 * rBar, 5),
        lcl_r: roundTo(d3 * rBar, 5),
      },
      xbar_chart: {
        labels: rLabels,
        operator_labels: rOpLabels,
        means: xVals,
        x_double_bar: roundTo(grandMean, 5),
        ucl_x: roundTo(grandMean + a2 * rBar, 5),
        lcl_x: roundTo(grandMean - a2 * rBar, 5),
      },
    },
  };
}

export function runGageRRAnalysis(req: GageRRRequest, sessionId?: string): GageRRResponse {
  const ds = store.getDataset(req.dataset_id, sessionId);
  return computeCrossedGageRR(ds.table, req);
}
