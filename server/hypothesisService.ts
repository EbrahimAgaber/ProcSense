/**
 * Phase 2 Research Statistics: Hypothesis Testing, Classical One-Way & Two-Way ANOVA,
 * Tukey HSD + Connecting Letters Report, Non-Parametric Tests, and Power & Sample Size.
 */
import { ValidationError } from './errors.ts';
import {
  chi2UpperPValue,
  fUpperPValue,
  normCdf,
  normInv,
  rankWithTies,
  roundTo,
  solveOlsQR,
  studentizedRangePValue,
  tCritical,
  tTwoTailedPValue,
} from './mathStats.ts';
import { store } from './store.ts';
import type { CellValue, TabularDataset } from './types.ts';

export type HypothesisTestType =
  | 'one_sample_t'
  | 'two_sample_t'
  | 'paired_t'
  | 'one_way_anova'
  | 'welch_anova'
  | 'two_way_anova'
  | 'mann_whitney'
  | 'kruskal_wallis'
  | 'wilcoxon_signed_rank'
  | 'chi_square';

export interface HypothesisRequest {
  dataset_id: string;
  test_type: HypothesisTestType;
  value_column: string;
  second_column?: string | null; // Paired t, Wilcoxon, Chi-square col 2, or Two-Way ANOVA Factor B
  group_column?: string | null;  // 2-sample t, Mann-Whitney, One-Way/Two-Way ANOVA Factor A, Kruskal-Wallis
  mu0?: number;                  // 1-sample t / Wilcoxon null median
  alpha?: number;                // default 0.05
  equal_variances?: boolean;     // 2-sample t (default false = Welch)
}

export interface GroupSummaryStat {
  group: string;
  n: number;
  mean: number;
  std: number;
  median: number;
  q25: number;
  q75: number;
  ci_low: number;
  ci_high: number;
  letters?: string; // JMP/Minitab Connecting Letters Report
}

export interface PairwiseComparisonRow {
  group_a: string;
  group_b: string;
  diff: number;
  std_error: number;
  statistic: number;
  p_value: number;
  p_bonferroni: number;
  significant: boolean;
}

export interface HypothesisResponse {
  test_type: HypothesisTestType;
  test_title: string;
  alpha: number;
  statistic_name: string;
  statistic: number;
  df: number | string;
  p_value: number;
  reject_null: boolean;
  effect_size_name?: string;
  effect_size?: number;
  ci_low?: number | null;
  ci_high?: number | null;
  levene_f?: number | null;
  levene_p?: number | null;
  summary_text: string;
  groups?: GroupSummaryStat[];
  anova_table?: Array<{
    source: string;
    df: number;
    ss: number;
    ms: number | null;
    f_stat: number | null;
    p_value: number | null;
  }>;
  pairwise?: PairwiseComparisonRow[];
  contingency?: {
    row_labels: string[];
    col_labels: string[];
    observed: number[][];
    expected: number[][];
  };
  interaction_grid?: {
    factor_a_levels: string[];
    factor_b_levels: string[];
    means: Array<Array<number | null>>;
  };
}

export interface PowerAnalysisRequest {
  test_type: 'one_sample_t' | 'two_sample_t' | 'paired_t' | 'one_way_anova' | 'two_proportion';
  solve_for: 'sample_size' | 'power';
  alpha?: number;
  power?: number;        // required if solve_for === 'sample_size'
  sample_size?: number;  // per group, required if solve_for === 'power'
  effect_size: number;   // Cohen's d (for t), Cohen's f (for ANOVA), or |p1-p2| (for proportions)
  groups?: number;       // for one_way_anova (default 3)
  p1?: number;           // baseline proportion for two_proportion (default 0.5)
}

export interface PowerAnalysisResponse {
  test_type: PowerAnalysisRequest['test_type'];
  solve_for: 'sample_size' | 'power';
  alpha: number;
  effect_size: number;
  sample_size_per_group: number;
  total_sample_size: number;
  achieved_power: number;
  curve_n: number[];
  curve_power: number[];
  summary: string;
}

function toNum(v: CellValue): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : NaN;
  }
  return NaN;
}

function meanOf(arr: number[]): number {
  return arr.reduce((s, v) => s + v, 0) / Math.max(1, arr.length);
}

function sampleVar(arr: number[], m?: number): number {
  if (arr.length <= 1) return 0;
  const mu = m ?? meanOf(arr);
  let ss = 0;
  for (const v of arr) {
    const d = v - mu;
    ss += d * d;
  }
  return ss / (arr.length - 1);
}

function quantile(sorted: number[], p: number): number {
  const n = sorted.length;
  if (n === 0) return 0;
  if (n === 1) return sorted[0];
  const pos = p * (n - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(n - 1, Math.ceil(pos));
  return sorted[lo] * (1 - (pos - lo)) + sorted[hi] * (pos - lo);
}

function summarizeGroup(name: string, vals: number[], alpha: number): GroupSummaryStat {
  const sorted = [...vals].sort((a, b) => a - b);
  const n = vals.length;
  const m = meanOf(vals);
  const sd = Math.sqrt(sampleVar(vals, m));
  const se = n > 0 ? sd / Math.sqrt(n) : 0;
  const tCrit = n > 1 ? tCritical(alpha, n - 1) : 0;
  return {
    group: name,
    n,
    mean: roundTo(m, 5),
    std: roundTo(sd, 5),
    median: roundTo(quantile(sorted, 0.5), 5),
    q25: roundTo(quantile(sorted, 0.25), 5),
    q75: roundTo(quantile(sorted, 0.75), 5),
    ci_low: roundTo(m - tCrit * se, 5),
    ci_high: roundTo(m + tCrit * se, 5),
  };
}

/** Brown-Forsythe / Levene's test for homogeneity of variance across k groups (median-centered). */
function computeLeveneTest(groups: number[][]): { f: number; p: number } | null {
  const k = groups.length;
  if (k < 2) return null;
  const zGroups: number[][] = [];
  let totalN = 0;
  for (const g of groups) {
    if (g.length < 2) return null;
    const sorted = [...g].sort((a, b) => a - b);
    const med = quantile(sorted, 0.5);
    zGroups.push(g.map((v) => Math.abs(v - med)));
    totalN += g.length;
  }
  if (totalN <= k) return null;
  const grandMean = zGroups.flat().reduce((s, v) => s + v, 0) / totalN;
  let ssBetween = 0;
  let ssWithin = 0;
  for (const zg of zGroups) {
    const gm = meanOf(zg);
    ssBetween += zg.length * (gm - grandMean) ** 2;
    for (const z of zg) ssWithin += (z - gm) ** 2;
  }
  const df1 = k - 1;
  const df2 = totalN - k;
  const msBetween = ssBetween / df1;
  const msWithin = ssWithin / df2;
  if (msWithin <= 1e-15) return { f: 0, p: 1 };
  const f = msBetween / msWithin;
  return { f: roundTo(f, 4), p: roundTo(fUpperPValue(f, df1, df2), 5) };
}

/**
 * Generates JMP/Minitab-style Compact Letter Display (Connecting Letters Report):
 * Groups sharing a letter are NOT significantly different at alpha.
 */
function buildConnectingLetters(
  sortedGroups: GroupSummaryStat[],
  pairwise: PairwiseComparisonRow[]
): Record<string, string> {
  const names = sortedGroups.map((g) => g.group);
  const k = names.length;
  const sigPair = new Set<string>();
  for (const p of pairwise) {
    if (p.significant) {
      sigPair.add(`${p.group_a}|||${p.group_b}`);
      sigPair.add(`${p.group_b}|||${p.group_a}`);
    }
  }
  const areDifferent = (a: string, b: string) => sigPair.has(`${a}|||${b}`);

  // Greedy maximal non-significant cliques sorted by descending mean
  const cliques: string[][] = [];
  for (let i = 0; i < k; i++) {
    const clique = [names[i]];
    for (let j = i + 1; j < k; j++) {
      if (clique.every((member) => !areDifferent(member, names[j]))) {
        clique.push(names[j]);
      }
    }
    // Keep only if not a strict subset of an already recorded clique
    const isSubset = cliques.some((c) => clique.every((m) => c.includes(m)));
    if (!isSubset) cliques.push(clique);
  }

  const lettersByGroup: Record<string, string> = {};
  for (const name of names) lettersByGroup[name] = '';
  cliques.forEach((clique, idx) => {
    const ch = String.fromCharCode(65 + (idx % 26));
    for (const member of clique) {
      lettersByGroup[member] += ch;
    }
  });
  return lettersByGroup;
}

export function runHypothesisTestCore(
  table: TabularDataset,
  req: Omit<HypothesisRequest, 'dataset_id'>
): HypothesisResponse {
  const alpha = Math.max(0.001, Math.min(0.25, req.alpha ?? 0.05));
  const valCol = req.value_column;
  if (!table.columns.includes(valCol)) {
    throw new ValidationError(`Column '${valCol}' not found in dataset.`);
  }

  // --- 1. One-Sample t-test ---
  if (req.test_type === 'one_sample_t') {
    const vals = table.rows.map((r) => toNum(r[valCol])).filter(Number.isFinite);
    if (vals.length < 3) throw new ValidationError('One-sample t-test requires at least 3 numeric values.');
    const mu0 = req.mu0 ?? 0;
    const n = vals.length;
    const m = meanOf(vals);
    const sd = Math.sqrt(sampleVar(vals, m));
    const se = sd / Math.sqrt(n);
    if (se <= 1e-15) throw new ValidationError('Column has zero variance; t-statistic is undefined.');
    const tStat = (m - mu0) / se;
    const df = n - 1;
    const pVal = tTwoTailedPValue(tStat, df);
    const tCrit = tCritical(alpha, df);
    const ciLow = m - tCrit * se;
    const ciHigh = m + tCrit * se;
    const cohenD = (m - mu0) / sd;
    const reject = pVal < alpha;
    return {
      test_type: 'one_sample_t',
      test_title: `One-Sample t-Test (${valCol} vs. μ₀ = ${mu0})`,
      alpha,
      statistic_name: 't',
      statistic: roundTo(tStat, 4),
      df,
      p_value: roundTo(pVal, 6),
      reject_null: reject,
      effect_size_name: "Cohen's d",
      effect_size: roundTo(cohenD, 4),
      ci_low: roundTo(ciLow, 5),
      ci_high: roundTo(ciHigh, 5),
      summary_text: reject
        ? `Reject H₀ (p = ${pVal < 0.0001 ? '<0.0001' : pVal.toFixed(4)} < ${alpha}): mean ${m.toFixed(4)} differs significantly from ${mu0}.`
        : `Fail to reject H₀ (p = ${pVal.toFixed(4)} ≥ ${alpha}): insufficient evidence that mean differs from ${mu0}.`,
      groups: [summarizeGroup(valCol, vals, alpha)],
    };
  }

  // --- 2. Paired t-test ---
  if (req.test_type === 'paired_t') {
    const col2 = req.second_column;
    if (!col2 || !table.columns.includes(col2)) {
      throw new ValidationError('Paired t-test requires a valid second numeric column.');
    }
    const diffs: number[] = [];
    const aVals: number[] = [];
    const bVals: number[] = [];
    for (const r of table.rows) {
      const a = toNum(r[valCol]);
      const b = toNum(r[col2]);
      if (Number.isFinite(a) && Number.isFinite(b)) {
        aVals.push(a);
        bVals.push(b);
        diffs.push(a - b);
      }
    }
    if (diffs.length < 3) throw new ValidationError('Paired t-test requires at least 3 paired numeric rows.');
    const n = diffs.length;
    const m = meanOf(diffs);
    const sd = Math.sqrt(sampleVar(diffs, m));
    const se = sd / Math.sqrt(n);
    if (se <= 1e-15) throw new ValidationError('Paired differences have zero variance.');
    const tStat = m / se;
    const df = n - 1;
    const pVal = tTwoTailedPValue(tStat, df);
    const tCrit = tCritical(alpha, df);
    const reject = pVal < alpha;
    return {
      test_type: 'paired_t',
      test_title: `Paired t-Test (${valCol} − ${col2})`,
      alpha,
      statistic_name: 't',
      statistic: roundTo(tStat, 4),
      df,
      p_value: roundTo(pVal, 6),
      reject_null: reject,
      effect_size_name: "Cohen's dz",
      effect_size: roundTo(m / sd, 4),
      ci_low: roundTo(m - tCrit * se, 5),
      ci_high: roundTo(m + tCrit * se, 5),
      summary_text: reject
        ? `Reject H₀ (p = ${pVal < 0.0001 ? '<0.0001' : pVal.toFixed(4)}): mean paired difference is ${m.toFixed(4)}.`
        : `Fail to reject H₀ (p = ${pVal.toFixed(4)}): no significant paired difference detected.`,
      groups: [
        summarizeGroup(valCol, aVals, alpha),
        summarizeGroup(col2, bVals, alpha),
        summarizeGroup(`Diff (${valCol} - ${col2})`, diffs, alpha),
      ],
    };
  }

  // --- 3. Wilcoxon Signed-Rank (non-parametric paired or 1-sample) ---
  if (req.test_type === 'wilcoxon_signed_rank') {
    const mu0 = req.mu0 ?? 0;
    const col2 = req.second_column;
    const diffs: number[] = [];
    for (const r of table.rows) {
      const a = toNum(r[valCol]);
      const b = col2 && table.columns.includes(col2) ? toNum(r[col2]) : mu0;
      if (Number.isFinite(a) && Number.isFinite(b) && a - b !== 0) {
        diffs.push(a - b);
      }
    }
    const n = diffs.length;
    if (n < 5) throw new ValidationError('Wilcoxon Signed-Rank test requires at least 5 non-zero differences.');
    const absVals = diffs.map(Math.abs);
    const { ranks, tieSum } = rankWithTies(absVals);
    let wPlus = 0;
    let wMinus = 0;
    for (let i = 0; i < n; i++) {
      if (diffs[i] > 0) wPlus += ranks[i];
      else wMinus += ranks[i];
    }
    const wStat = Math.min(wPlus, wMinus);
    const meanW = (n * (n + 1)) / 4;
    const varW = (n * (n + 1) * (2 * n + 1) - 0.5 * tieSum) / 24;
    const zStat = varW > 0 ? (wPlus - meanW) / Math.sqrt(varW) : 0;
    const pVal = 2 * (1 - normCdf(Math.abs(zStat)));
    const reject = pVal < alpha;
    return {
      test_type: 'wilcoxon_signed_rank',
      test_title: col2 ? `Wilcoxon Signed-Rank (${valCol} vs. ${col2})` : `Wilcoxon Signed-Rank (${valCol} vs. ${mu0})`,
      alpha,
      statistic_name: 'W (min)',
      statistic: roundTo(wStat, 4),
      df: n,
      p_value: roundTo(pVal, 6),
      reject_null: reject,
      effect_size_name: 'Rank-Biserial r',
      effect_size: roundTo((wPlus - wMinus) / ((n * (n + 1)) / 2), 4),
      summary_text: reject
        ? `Reject H₀ (W = ${wStat.toFixed(1)}, Z = ${zStat.toFixed(3)}, p = ${pVal < 0.0001 ? '<0.0001' : pVal.toFixed(4)}): median shift is significant.`
        : `Fail to reject H₀ (W = ${wStat.toFixed(1)}, p = ${pVal.toFixed(4)}): no significant median shift.`,
    };
  }

  // --- 4. Chi-Square Test of Independence ---
  if (req.test_type === 'chi_square') {
    const col2 = req.second_column || req.group_column;
    if (!col2 || !table.columns.includes(col2)) {
      throw new ValidationError('Chi-Square test requires two categorical columns.');
    }
    const rowSet = new Set<string>();
    const colSet = new Set<string>();
    const pairs: Array<[string, string]> = [];
    for (const r of table.rows) {
      const a = r[valCol];
      const b = r[col2];
      if (a === null || a === undefined || a === '' || b === null || b === undefined || b === '') continue;
      const sa = String(a).trim();
      const sb = String(b).trim();
      rowSet.add(sa);
      colSet.add(sb);
      pairs.push([sa, sb]);
    }
    const rowLabels = Array.from(rowSet).sort();
    const colLabels = Array.from(colSet).sort();
    if (rowLabels.length < 2 || colLabels.length < 2) {
      throw new ValidationError('Chi-Square test requires at least 2 distinct categories in each column.');
    }
    if (rowLabels.length > 30 || colLabels.length > 30) {
      throw new ValidationError('Chi-Square contingency table exceeds 30 categories per variable.');
    }
    const rIdx = new Map(rowLabels.map((l, i) => [l, i]));
    const cIdx = new Map(colLabels.map((l, i) => [l, i]));
    const observed = Array.from({ length: rowLabels.length }, () => new Array<number>(colLabels.length).fill(0));
    for (const [sa, sb] of pairs) observed[rIdx.get(sa)!][cIdx.get(sb)!] += 1;

    const total = pairs.length;
    const rowTotals = observed.map((row) => row.reduce((s, v) => s + v, 0));
    const colTotals = colLabels.map((_, j) => observed.reduce((s, row) => s + row[j], 0));
    const expected = observed.map((_, i) =>
      colLabels.map((__, j) => roundTo((rowTotals[i] * colTotals[j]) / total, 3))
    );

    let chi2 = 0;
    for (let i = 0; i < rowLabels.length; i++) {
      for (let j = 0; j < colLabels.length; j++) {
        const exp = (rowTotals[i] * colTotals[j]) / total;
        if (exp > 0) chi2 += ((observed[i][j] - exp) ** 2) / exp;
      }
    }
    const df = (rowLabels.length - 1) * (colLabels.length - 1);
    const pVal = chi2UpperPValue(chi2, df);
    const cramersV = Math.sqrt(chi2 / (total * Math.max(1, Math.min(rowLabels.length - 1, colLabels.length - 1))));
    const reject = pVal < alpha;
    return {
      test_type: 'chi_square',
      test_title: `Chi-Square Independence Test (${valCol} × ${col2})`,
      alpha,
      statistic_name: 'χ²',
      statistic: roundTo(chi2, 4),
      df,
      p_value: roundTo(pVal, 6),
      reject_null: reject,
      effect_size_name: "Cramér's V",
      effect_size: roundTo(cramersV, 4),
      summary_text: reject
        ? `Reject H₀ (χ² = ${chi2.toFixed(3)}, df = ${df}, p = ${pVal < 0.0001 ? '<0.0001' : pVal.toFixed(4)}): variables are significantly associated.`
        : `Fail to reject H₀ (χ² = ${chi2.toFixed(3)}, p = ${pVal.toFixed(4)}): variables appear independent.`,
      contingency: { row_labels: rowLabels, col_labels: colLabels, observed, expected },
    };
  }

  // --- Grouped Tests (2-sample t, Mann-Whitney, One-Way ANOVA, Kruskal-Wallis, Two-Way ANOVA) ---
  const groupCol = req.group_column;
  if (!groupCol || !table.columns.includes(groupCol)) {
    throw new ValidationError('This test requires a valid grouping / factor column.');
  }

  // Two-Way ANOVA
  if (req.test_type === 'two_way_anova') {
    const colB = req.second_column;
    if (!colB || !table.columns.includes(colB)) {
      throw new ValidationError('Two-Way ANOVA requires a second categorical factor column.');
    }
    const cells = new Map<string, number[]>();
    const setA = new Set<string>();
    const setB = new Set<string>();
    const allObs: Array<{ a: string; b: string; y: number }> = [];
    for (const r of table.rows) {
      const y = toNum(r[valCol]);
      const a = r[groupCol];
      const b = r[colB];
      if (!Number.isFinite(y) || a === null || a === undefined || a === '' || b === null || b === undefined || b === '') {
        continue;
      }
      const sa = String(a).trim();
      const sb = String(b).trim();
      setA.add(sa);
      setB.add(sb);
      const key = `${sa}|||${sb}`;
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key)!.push(y);
      allObs.push({ a: sa, b: sb, y });
    }
    const levelsA = Array.from(setA).sort();
    const levelsB = Array.from(setB).sort();
    if (levelsA.length < 2 || levelsB.length < 2) {
      throw new ValidationError('Two-Way ANOVA requires at least 2 levels for both Factor A and Factor B.');
    }
    if (levelsA.length > 20 || levelsB.length > 20) {
      throw new ValidationError('Two-Way ANOVA supports up to 20 levels per factor.');
    }

    const N = allObs.length;
    const grandMean = meanOf(allObs.map((o) => o.y));
    const ssTotal = allObs.reduce((s, o) => s + (o.y - grandMean) ** 2, 0);

    const aLen = levelsA.length;
    const bLen = levelsB.length;
    const aIdxMap = new Map(levelsA.map((v, i) => [v, i]));
    const bIdxMap = new Map(levelsB.map((v, i) => [v, i]));

    let ssCells = 0;
    let ssError = 0;
    let populatedCells = 0;
    let minCellCount = Infinity;
    let maxCellCount = 0;
    const interactionMeans: Array<Array<number | null>> = [];
    for (const a of levelsA) {
      const rowMeans: Array<number | null> = [];
      for (const b of levelsB) {
        const vals = cells.get(`${a}|||${b}`);
        if (!vals || vals.length === 0) {
          rowMeans.push(null);
          minCellCount = 0;
          continue;
        }
        populatedCells++;
        if (vals.length < minCellCount) minCellCount = vals.length;
        if (vals.length > maxCellCount) maxCellCount = vals.length;
        const cm = meanOf(vals);
        rowMeans.push(roundTo(cm, 4));
        ssCells += vals.length * (cm - grandMean) ** 2;
        for (const v of vals) ssError += (v - cm) ** 2;
      }
      interactionMeans.push(rowMeans);
    }

    const dfA = aLen - 1;
    const dfB = bLen - 1;
    const dfAB = populatedCells - 1 - dfA - dfB;
    const dfError = N - populatedCells;
    if (dfError < 1) {
      throw new ValidationError('Two-Way ANOVA requires replicated observations within Factor A × B cells to estimate pure error.');
    }

    const isBalancedFull = populatedCells === aLen * bLen && minCellCount === maxCellCount;
    let ssA = 0;
    let ssB = 0;
    let ssAB = 0;

    if (isBalancedFull) {
      const meanA = new Map<string, { sum: number; n: number }>();
      const meanB = new Map<string, { sum: number; n: number }>();
      for (const o of allObs) {
        const ma = meanA.get(o.a) ?? { sum: 0, n: 0 };
        ma.sum += o.y; ma.n++;
        meanA.set(o.a, ma);
        const mb = meanB.get(o.b) ?? { sum: 0, n: 0 };
        mb.sum += o.y; mb.n++;
        meanB.set(o.b, mb);
      }
      for (const a of levelsA) {
        const entry = meanA.get(a)!;
        ssA += entry.n * (entry.sum / entry.n - grandMean) ** 2;
      }
      for (const b of levelsB) {
        const entry = meanB.get(b)!;
        ssB += entry.n * (entry.sum / entry.n - grandMean) ** 2;
      }
      ssAB = Math.max(0, ssCells - ssA - ssB);
    } else if (populatedCells === aLen * bLen && dfAB > 0) {
      // Unbalanced full-cell factorial: exact Type III Adjusted SS (sum-to-zero effects coding, matching JMP/Minitab)
      const yVec = allObs.map((o) => o.y);
      const makeEffectCols = (includeA: boolean, includeB: boolean, includeAB: boolean): number[][] =>
        allObs.map((o) => {
          const ai = aIdxMap.get(o.a)!;
          const bi = bIdxMap.get(o.b)!;
          const aCode = Array.from({ length: dfA }, (_, i) => (ai === dfA ? -1 : ai === i ? 1 : 0));
          const bCode = Array.from({ length: dfB }, (_, j) => (bi === dfB ? -1 : bi === j ? 1 : 0));
          const row: number[] = [];
          if (includeA) row.push(...aCode);
          if (includeB) row.push(...bCode);
          if (includeAB) {
            for (let i = 0; i < dfA; i++) {
              for (let j = 0; j < dfB; j++) {
                row.push(aCode[i] * bCode[j]);
              }
            }
          }
          return row;
        });

      const sseOf = (X: number[][]): number => {
        const res = solveOlsQR(X, yVec, 1e-10).residuals;
        let s = 0;
        for (let i = 0; i < res.length; i++) s += res[i] * res[i];
        return s;
      };

      const sseFull = sseOf(makeEffectCols(true, true, true));
      ssError = sseFull;
      ssA = Math.max(0, sseOf(makeEffectCols(false, true, true)) - sseFull);
      ssB = Math.max(0, sseOf(makeEffectCols(true, false, true)) - sseFull);
      ssAB = Math.max(0, sseOf(makeEffectCols(true, true, false)) - sseFull);
    } else {
      // Missing cells: Type II main effects via additive GLM + remaining cell interaction SS
      const yVec = allObs.map((o) => o.y);
      const makeAdditiveCols = (includeA: boolean, includeB: boolean): number[][] =>
        allObs.map((o) => {
          const ai = aIdxMap.get(o.a)!;
          const bi = bIdxMap.get(o.b)!;
          const row: number[] = [];
          if (includeA) {
            for (let i = 0; i < dfA; i++) row.push(ai === dfA ? -1 : ai === i ? 1 : 0);
          }
          if (includeB) {
            for (let j = 0; j < dfB; j++) row.push(bi === dfB ? -1 : bi === j ? 1 : 0);
          }
          return row;
        });
      const sseOf = (X: number[][]): number => {
        const res = solveOlsQR(X, yVec, 1e-10).residuals;
        let s = 0;
        for (let i = 0; i < res.length; i++) s += res[i] * res[i];
        return s;
      };
      const sseAdd = sseOf(makeAdditiveCols(true, true));
      ssA = Math.max(0, sseOf(makeAdditiveCols(false, true)) - sseAdd);
      ssB = Math.max(0, sseOf(makeAdditiveCols(true, false)) - sseAdd);
      ssAB = Math.max(0, sseAdd - ssError);
    }

    const msA = ssA / dfA;
    const msB = ssB / dfB;
    const hasInteraction = dfAB > 0;
    const msAB = hasInteraction ? ssAB / dfAB : 0;
    const msErr = Math.max(ssError / dfError, 1e-15);
    const fA = msA / msErr;
    const fB = msB / msErr;
    const fAB = hasInteraction ? msAB / msErr : 0;
    const pA = fUpperPValue(fA, dfA, dfError);
    const pB = fUpperPValue(fB, dfB, dfError);
    const pAB = hasInteraction ? fUpperPValue(fAB, dfAB, dfError) : 1;
    const minP = hasInteraction ? Math.min(pA, pB, pAB) : Math.min(pA, pB);
    const termCandidates: Array<{ name: string; f: number; dfNum: number; p: number }> = [
      { name: `F (${groupCol})`, f: fA, dfNum: dfA, p: pA },
      { name: `F (${colB})`, f: fB, dfNum: dfB, p: pB },
      ...(hasInteraction ? [{ name: `F (${groupCol} × ${colB})`, f: fAB, dfNum: dfAB, p: pAB }] : []),
    ];
    // Pick the most significant term (preferring interaction on ties) so top-level p_value always agrees with reject_null
    let primaryTerm = termCandidates[termCandidates.length - 1];
    for (const cand of termCandidates) {
      if (cand.p < primaryTerm.p - 1e-15 || (Math.abs(cand.p - primaryTerm.p) <= 1e-15 && cand.f > primaryTerm.f)) {
        primaryTerm = cand;
      }
    }

    return {
      test_type: 'two_way_anova',
      test_title: `Two-Way ANOVA (${valCol} ~ ${groupCol} × ${colB})`,
      alpha,
      statistic_name: primaryTerm.name,
      statistic: roundTo(primaryTerm.f, 4),
      df: `${primaryTerm.dfNum}, ${dfError}`,
      p_value: roundTo(primaryTerm.p, 6),
      reject_null: minP < alpha,
      effect_size_name: 'Model R²',
      effect_size: roundTo(ssTotal > 0 ? ssCells / ssTotal : 0, 4),
      summary_text: `Factor ${groupCol}: p=${pA < 0.0001 ? '<0.0001' : pA.toFixed(4)} · Factor ${colB}: p=${pB < 0.0001 ? '<0.0001' : pB.toFixed(4)}${hasInteraction ? ` · Interaction: p=${pAB < 0.0001 ? '<0.0001' : pAB.toFixed(4)}` : ' · Interaction unestimable (missing cells)'}.`,
      anova_table: [
        { source: groupCol, df: dfA, ss: roundTo(ssA, 4), ms: roundTo(msA, 4), f_stat: roundTo(fA, 4), p_value: roundTo(pA, 6) },
        { source: colB, df: dfB, ss: roundTo(ssB, 4), ms: roundTo(msB, 4), f_stat: roundTo(fB, 4), p_value: roundTo(pB, 6) },
        ...(hasInteraction
          ? [{ source: `${groupCol} × ${colB}`, df: dfAB, ss: roundTo(ssAB, 4), ms: roundTo(msAB, 4), f_stat: roundTo(fAB, 4), p_value: roundTo(pAB, 6) }]
          : []),
        { source: 'Error (Within-Cell)', df: dfError, ss: roundTo(ssError, 4), ms: roundTo(msErr, 4), f_stat: null, p_value: null },
        { source: 'Total', df: N - 1, ss: roundTo(ssTotal, 4), ms: null, f_stat: null, p_value: null },
      ],
      interaction_grid: {
        factor_a_levels: levelsA,
        factor_b_levels: levelsB,
        means: interactionMeans,
      },
    };
  }

  // Group values by groupCol
  const groupMap = new Map<string, number[]>();
  for (const r of table.rows) {
    const y = toNum(r[valCol]);
    const g = r[groupCol];
    if (!Number.isFinite(y) || g === null || g === undefined || g === '') continue;
    const key = String(g).trim();
    if (!groupMap.has(key)) groupMap.set(key, []);
    groupMap.get(key)!.push(y);
  }
  const groupEntries = Array.from(groupMap.entries())
    .filter(([, arr]) => arr.length >= 2)
    .sort((a, b) => a[0].localeCompare(b[0]));

  if (groupEntries.length < 2) {
    throw new ValidationError(`Grouping column '${groupCol}' must contain at least 2 groups with ≥ 2 numeric observations each.`);
  }

  // --- 5. Two-Sample t-test (Welch or Pooled Student) ---
  if (req.test_type === 'two_sample_t') {
    if (groupEntries.length !== 2) {
      throw new ValidationError(`Two-sample t-test requires exactly 2 groups in '${groupCol}' (found ${groupEntries.length}; use One-Way ANOVA for 3+ groups).`);
    }
    const [[name1, g1], [name2, g2]] = groupEntries;
    const n1 = g1.length;
    const n2 = g2.length;
    const m1 = meanOf(g1);
    const m2 = meanOf(g2);
    const v1 = sampleVar(g1, m1);
    const v2 = sampleVar(g2, m2);
    const levene = computeLeveneTest([g1, g2]);
    const diff = m1 - m2;

    let tStat: number;
    let df: number;
    let se: number;
    if (req.equal_variances) {
      df = n1 + n2 - 2;
      const sp2 = ((n1 - 1) * v1 + (n2 - 1) * v2) / df;
      se = Math.sqrt(sp2 * (1 / n1 + 1 / n2));
      tStat = se > 1e-15 ? diff / se : 0;
    } else {
      const s1n = v1 / n1;
      const s2n = v2 / n2;
      se = Math.sqrt(s1n + s2n);
      tStat = se > 1e-15 ? diff / se : 0;
      const denom = (s1n * s1n) / (n1 - 1) + (s2n * s2n) / (n2 - 1);
      df = denom > 1e-18 ? ((s1n + s2n) ** 2) / denom : n1 + n2 - 2;
    }
    const pVal = tTwoTailedPValue(tStat, df);
    const tCrit = tCritical(alpha, df);
    const pooledSd = Math.sqrt(((n1 - 1) * v1 + (n2 - 1) * v2) / (n1 + n2 - 2));
    const cohenD = pooledSd > 1e-15 ? diff / pooledSd : 0;
    const reject = pVal < alpha;

    return {
      test_type: 'two_sample_t',
      test_title: `${req.equal_variances ? 'Student Pooled' : "Welch's"} Two-Sample t-Test (${valCol} by ${groupCol})`,
      alpha,
      statistic_name: 't',
      statistic: roundTo(tStat, 4),
      df: roundTo(df, 2),
      p_value: roundTo(pVal, 6),
      reject_null: reject,
      effect_size_name: "Cohen's d",
      effect_size: roundTo(cohenD, 4),
      ci_low: roundTo(diff - tCrit * se, 5),
      ci_high: roundTo(diff + tCrit * se, 5),
      levene_f: levene?.f ?? null,
      levene_p: levene?.p ?? null,
      summary_text: reject
        ? `Reject H₀ (p = ${pVal < 0.0001 ? '<0.0001' : pVal.toFixed(4)}): '${name1}' (${m1.toFixed(4)}) differs significantly from '${name2}' (${m2.toFixed(4)}).`
        : `Fail to reject H₀ (p = ${pVal.toFixed(4)}): no significant difference between '${name1}' and '${name2}'.`,
      groups: [summarizeGroup(name1, g1, alpha), summarizeGroup(name2, g2, alpha)],
    };
  }

  // --- 6. Mann-Whitney U Test ---
  if (req.test_type === 'mann_whitney') {
    if (groupEntries.length !== 2) {
      throw new ValidationError(`Mann-Whitney U test requires exactly 2 groups in '${groupCol}' (found ${groupEntries.length}; use Kruskal-Wallis for 3+ groups).`);
    }
    const [[name1, g1], [name2, g2]] = groupEntries;
    const n1 = g1.length;
    const n2 = g2.length;
    const N = n1 + n2;
    const combined = [...g1, ...g2];
    const { ranks, tieSum } = rankWithTies(combined);
    let r1 = 0;
    for (let i = 0; i < n1; i++) r1 += ranks[i];
    const u1 = r1 - (n1 * (n1 + 1)) / 2;
    const u2 = n1 * n2 - u1;
    const uMin = Math.min(u1, u2);
    const meanU = (n1 * n2) / 2;
    const varU = ((n1 * n2) / 12) * (N + 1 - tieSum / (N * (N - 1)));
    const zStat = varU > 0 ? (u1 - meanU) / Math.sqrt(varU) : 0;
    const pVal = 2 * (1 - normCdf(Math.abs(zStat)));
    const rankBiserial = (u1 - u2) / (n1 * n2);
    const reject = pVal < alpha;
    return {
      test_type: 'mann_whitney',
      test_title: `Mann-Whitney U Test (${valCol} by ${groupCol})`,
      alpha,
      statistic_name: 'U',
      statistic: roundTo(uMin, 4),
      df: N,
      p_value: roundTo(pVal, 6),
      reject_null: reject,
      effect_size_name: 'Rank-Biserial r',
      effect_size: roundTo(rankBiserial, 4),
      summary_text: reject
        ? `Reject H₀ (U = ${uMin.toFixed(1)}, Z = ${zStat.toFixed(3)}, p = ${pVal < 0.0001 ? '<0.0001' : pVal.toFixed(4)}): group distributions differ significantly.`
        : `Fail to reject H₀ (U = ${uMin.toFixed(1)}, p = ${pVal.toFixed(4)}): no significant rank-sum difference.`,
      groups: [summarizeGroup(name1, g1, alpha), summarizeGroup(name2, g2, alpha)],
    };
  }

  // --- 7. Kruskal-Wallis H Test + Dunn's Bonferroni Post-Hoc ---
  if (req.test_type === 'kruskal_wallis') {
    const k = groupEntries.length;
    const combined: number[] = [];
    const groupOffsets: Array<{ name: string; start: number; len: number; vals: number[] }> = [];
    for (const [name, vals] of groupEntries) {
      groupOffsets.push({ name, start: combined.length, len: vals.length, vals });
      combined.push(...vals);
    }
    const N = combined.length;
    const { ranks, tieSum } = rankWithTies(combined);
    let hRaw = 0;
    const meanRanks: number[] = [];
    for (const g of groupOffsets) {
      let rSum = 0;
      for (let i = 0; i < g.len; i++) rSum += ranks[g.start + i];
      hRaw += (rSum * rSum) / g.len;
      meanRanks.push(rSum / g.len);
    }
    const tieFactor = Math.max(1e-9, 1 - tieSum / (N * N * N - N));
    const hStat = ((12 / (N * (N + 1))) * hRaw - 3 * (N + 1)) / tieFactor;
    const df = k - 1;
    const pVal = chi2UpperPValue(Math.max(0, hStat), df);
    const eta2H = N > k ? Math.max(0, (hStat - k + 1) / (N - k)) : 0;

    // Dunn's pairwise post-hoc with Bonferroni correction
    const nPairs = (k * (k - 1)) / 2;
    const pairwise: PairwiseComparisonRow[] = [];
    const baseVar = ((N * (N + 1)) / 12 - tieSum / (12 * (N - 1)));
    for (let i = 0; i < k; i++) {
      for (let j = i + 1; j < k; j++) {
        const diff = meanRanks[i] - meanRanks[j];
        const se = Math.sqrt(Math.max(1e-12, baseVar * (1 / groupOffsets[i].len + 1 / groupOffsets[j].len)));
        const z = Math.abs(diff) / se;
        const pRaw = 2 * (1 - normCdf(z));
        const pBonf = Math.min(1, pRaw * nPairs);
        pairwise.push({
          group_a: groupOffsets[i].name,
          group_b: groupOffsets[j].name,
          diff: roundTo(diff, 4),
          std_error: roundTo(se, 4),
          statistic: roundTo(z, 4),
          p_value: roundTo(pRaw, 6),
          p_bonferroni: roundTo(pBonf, 6),
          significant: pBonf < alpha,
        });
      }
    }

    const groupStats = groupOffsets
      .map((g) => summarizeGroup(g.name, g.vals, alpha))
      .sort((a, b) => b.median - a.median);
    const letters = buildConnectingLetters(groupStats, pairwise);
    groupStats.forEach((g) => { g.letters = letters[g.group]; });

    const reject = pVal < alpha;
    return {
      test_type: 'kruskal_wallis',
      test_title: `Kruskal-Wallis Non-Parametric ANOVA (${valCol} by ${groupCol})`,
      alpha,
      statistic_name: 'H',
      statistic: roundTo(hStat, 4),
      df,
      p_value: roundTo(pVal, 6),
      reject_null: reject,
      effect_size_name: 'Epsilon² (ε²)',
      effect_size: roundTo(eta2H, 4),
      summary_text: reject
        ? `Reject H₀ (H = ${hStat.toFixed(3)}, df = ${df}, p = ${pVal < 0.0001 ? '<0.0001' : pVal.toFixed(4)}): at least one group median differs.`
        : `Fail to reject H₀ (H = ${hStat.toFixed(3)}, p = ${pVal.toFixed(4)}): no significant difference across ${k} groups.`,
      groups: groupStats,
      pairwise,
    };
  }

  // --- 7b. Welch One-Way ANOVA (Unequal Variances) + Games-Howell Post-Hoc ---
  if (req.test_type === 'welch_anova') {
    const k = groupEntries.length;
    const gInfo = groupEntries.map(([name, arr]) => {
      const m = meanOf(arr);
      let s2 = 0;
      for (const v of arr) s2 += (v - m) * (v - m);
      const varVal = arr.length > 1 ? Math.max(s2 / (arr.length - 1), 1e-12) : 1e-12;
      const w = arr.length / varVal;
      return { name, arr, n: arr.length, mean: m, variance: varVal, w };
    });
    const sumW = gInfo.reduce((s, g) => s + g.w, 0);
    const xBarW = gInfo.reduce((s, g) => s + g.w * g.mean, 0) / sumW;
    const numTerm = gInfo.reduce((s, g) => s + g.w * (g.mean - xBarW) ** 2, 0) / (k - 1);
    const lambda =
      (3 / (k * k - 1)) *
      gInfo.reduce((s, g) => s + ((1 - g.w / sumW) ** 2) / Math.max(1, g.n - 1), 0);
    const fWelch = numTerm / Math.max(1e-12, 1 + (2 * (k - 2) * lambda) / 3);
    const df1 = k - 1;
    const df2 = Math.max(1, 1 / Math.max(1e-12, lambda));
    const pVal = fUpperPValue(fWelch, df1, df2);
    const levene = computeLeveneTest(groupEntries.map(([, arr]) => arr));

    // Games-Howell pairwise comparisons (Welch-Satterthwaite df + Studentized Range q)
    const nPairs = (k * (k - 1)) / 2;
    const pairwise: PairwiseComparisonRow[] = [];
    for (let i = 0; i < k; i++) {
      for (let j = i + 1; j < k; j++) {
        const a = gInfo[i];
        const b = gInfo[j];
        const diff = a.mean - b.mean;
        const va = a.variance / a.n;
        const vb = b.variance / b.n;
        const se = Math.sqrt(Math.max(1e-15, va + vb));
        const dfPair = Math.max(
          2,
          ((va + vb) ** 2) /
            Math.max(1e-18, (va * va) / Math.max(1, a.n - 1) + (vb * vb) / Math.max(1, b.n - 1))
        );
        // Studentized range q = sqrt(2) * |diff| / sqrt(va + vb)
        const qStat = (Math.SQRT2 * Math.abs(diff)) / se;
        const pGh = studentizedRangePValue(qStat, k, Math.round(dfPair));
        const pBonf = Math.min(1, tTwoTailedPValue(Math.abs(diff) / se, dfPair) * nPairs);
        pairwise.push({
          group_a: a.name,
          group_b: b.name,
          diff: roundTo(diff, 5),
          std_error: roundTo(se, 5),
          statistic: roundTo(qStat, 4),
          p_value: roundTo(pGh, 6),
          p_bonferroni: roundTo(pBonf, 6),
          significant: pGh < alpha,
        });
      }
    }

    const groupStats = groupEntries
      .map(([name, arr]) => summarizeGroup(name, arr, alpha))
      .sort((a, b) => b.mean - a.mean);
    const letters = buildConnectingLetters(groupStats, pairwise);
    groupStats.forEach((g) => { g.letters = letters[g.group]; });
    const reject = pVal < alpha;

    return {
      test_type: 'welch_anova',
      test_title: `Welch One-Way ANOVA with Games-Howell (${valCol} by ${groupCol})`,
      alpha,
      statistic_name: "Welch's F",
      statistic: roundTo(fWelch, 4),
      df: `${df1}, ${roundTo(df2, 1)}`,
      p_value: roundTo(pVal, 6),
      reject_null: reject,
      levene_f: levene?.f ?? null,
      levene_p: levene?.p ?? null,
      summary_text: reject
        ? `Reject H₀ (Welch F(${df1}, ${df2.toFixed(1)}) = ${fWelch.toFixed(3)}, p = ${pVal < 0.0001 ? '<0.0001' : pVal.toFixed(4)}): group means differ without assuming equal variances.`
        : `Fail to reject H₀ (Welch F = ${fWelch.toFixed(3)}, p = ${pVal.toFixed(4)}): no significant unequal-variance mean differences.`,
      groups: groupStats,
      pairwise,
    };
  }

  // --- 8. One-Way ANOVA + Levene + Tukey HSD + Connecting Letters ---
  const k = groupEntries.length;
  const allVals = groupEntries.flatMap(([, arr]) => arr);
  const N = allVals.length;
  const grandMean = meanOf(allVals);
  let ssBetween = 0;
  let ssWithin = 0;
  for (const [, arr] of groupEntries) {
    const gm = meanOf(arr);
    ssBetween += arr.length * (gm - grandMean) ** 2;
    for (const v of arr) ssWithin += (v - gm) ** 2;
  }
  const ssTotal = ssBetween + ssWithin;
  const dfBetween = k - 1;
  const dfWithin = N - k;
  if (dfWithin < 1) {
    throw new ValidationError('One-Way ANOVA requires more observations than groups.');
  }
  const msBetween = ssBetween / dfBetween;
  const msWithin = Math.max(ssWithin / dfWithin, 1e-15);
  const fStat = msBetween / msWithin;
  const pVal = fUpperPValue(fStat, dfBetween, dfWithin);
  const etaSq = ssTotal > 0 ? ssBetween / ssTotal : 0;
  const levene = computeLeveneTest(groupEntries.map(([, arr]) => arr));

  // Tukey-Kramer HSD + Bonferroni pairwise comparisons
  const nPairs = (k * (k - 1)) / 2;
  const pairwise: PairwiseComparisonRow[] = [];
  for (let i = 0; i < k; i++) {
    const [nameA, arrA] = groupEntries[i];
    const mA = meanOf(arrA);
    for (let j = i + 1; j < k; j++) {
      const [nameB, arrB] = groupEntries[j];
      const mB = meanOf(arrB);
      const diff = mA - mB;
      // Tukey-Kramer SE for unequal sizes: sqrt((MSW / 2) * (1/nA + 1/nB))
      const seTukey = Math.sqrt(0.5 * msWithin * (1 / arrA.length + 1 / arrB.length));
      const qStat = seTukey > 1e-15 ? Math.abs(diff) / seTukey : 0;
      const pTukey = studentizedRangePValue(qStat, k, dfWithin);
      const seT = Math.sqrt(msWithin * (1 / arrA.length + 1 / arrB.length));
      const tStat = seT > 1e-15 ? Math.abs(diff) / seT : 0;
      const pBonf = Math.min(1, tTwoTailedPValue(tStat, dfWithin) * nPairs);
      pairwise.push({
        group_a: nameA,
        group_b: nameB,
        diff: roundTo(diff, 5),
        std_error: roundTo(seTukey, 5),
        statistic: roundTo(qStat, 4),
        p_value: roundTo(pTukey, 6),
        p_bonferroni: roundTo(pBonf, 6),
        significant: pTukey < alpha,
      });
    }
  }

  const groupStats = groupEntries
    .map(([name, arr]) => summarizeGroup(name, arr, alpha))
    .sort((a, b) => b.mean - a.mean);
  const letters = buildConnectingLetters(groupStats, pairwise);
  groupStats.forEach((g) => { g.letters = letters[g.group]; });

  const reject = pVal < alpha;
  return {
    test_type: 'one_way_anova',
    test_title: `One-Way ANOVA with Tukey HSD (${valCol} by ${groupCol})`,
    alpha,
    statistic_name: 'F',
    statistic: roundTo(fStat, 4),
    df: `${dfBetween}, ${dfWithin}`,
    p_value: roundTo(pVal, 6),
    reject_null: reject,
    effect_size_name: 'Eta² (η²)',
    effect_size: roundTo(etaSq, 4),
    levene_f: levene?.f ?? null,
    levene_p: levene?.p ?? null,
    summary_text: reject
      ? `Reject H₀ (F(${dfBetween}, ${dfWithin}) = ${fStat.toFixed(3)}, p = ${pVal < 0.0001 ? '<0.0001' : pVal.toFixed(4)}): at least one group mean differs (η² = ${(etaSq * 100).toFixed(1)}%).`
      : `Fail to reject H₀ (F = ${fStat.toFixed(3)}, p = ${pVal.toFixed(4)}): no significant mean differences across ${k} groups.`,
    groups: groupStats,
    anova_table: [
      { source: `Between (${groupCol})`, df: dfBetween, ss: roundTo(ssBetween, 4), ms: roundTo(msBetween, 4), f_stat: roundTo(fStat, 4), p_value: roundTo(pVal, 6) },
      { source: 'Within (Error)', df: dfWithin, ss: roundTo(ssWithin, 4), ms: roundTo(msWithin, 4), f_stat: null, p_value: null },
      { source: 'Total', df: N - 1, ss: roundTo(ssTotal, 4), ms: null, f_stat: null, p_value: null },
    ],
    pairwise,
  };
}

export function runHypothesisTest(req: HypothesisRequest, sessionId?: string): HypothesisResponse {
  const ds = store.getDataset(req.dataset_id, sessionId);
  return runHypothesisTestCore(ds.table, req);
}

/**
 * Pure Power & Sample Size Engine for t-tests, One-Way ANOVA, and 2-Proportion tests.
 */
export function computePowerAnalysis(req: PowerAnalysisRequest): PowerAnalysisResponse {
  const alpha = Math.max(0.001, Math.min(0.25, req.alpha ?? 0.05));
  const effect = Math.abs(req.effect_size);
  if (!Number.isFinite(effect) || effect <= 1e-4) {
    throw new ValidationError('Effect size must be a positive number.');
  }
  const groups = Math.max(2, Math.min(20, Math.floor(req.groups ?? 3)));
  const zAlpha = normInv(1 - alpha / 2);

  const evalPowerAtN = (nPerGroup: number): number => {
    const n = Math.max(2, nPerGroup);
    switch (req.test_type) {
      case 'one_sample_t':
      case 'paired_t': {
        const df = n - 1;
        const tCrit = tCritical(alpha, df);
        const ncp = effect * Math.sqrt(n);
        // Accurate normal-shift approximation with df correction
        const scale = Math.sqrt(1 + (tCrit * tCrit) / (2 * df));
        return Math.max(0, Math.min(1, 1 - normCdf((tCrit - ncp) / scale) + normCdf((-tCrit - ncp) / scale)));
      }
      case 'two_sample_t': {
        const df = 2 * n - 2;
        const tCrit = tCritical(alpha, df);
        const ncp = effect * Math.sqrt(n / 2);
        const scale = Math.sqrt(1 + (tCrit * tCrit) / (2 * df));
        return Math.max(0, Math.min(1, 1 - normCdf((tCrit - ncp) / scale) + normCdf((-tCrit - ncp) / scale)));
      }
      case 'one_way_anova': {
        const df1 = groups - 1;
        const df2 = groups * (n - 1);
        const lambda = groups * n * effect * effect;
        // Patnaik non-central F two-moment approximation via central F
        const fCrit = (() => {
          // Binary search for F critical at alpha
          let lo = 0;
          let hi = 50;
          while (fUpperPValue(hi, df1, df2) > alpha && hi < 1e5) hi *= 2;
          for (let i = 0; i < 40; i++) {
            const mid = 0.5 * (lo + hi);
            if (fUpperPValue(mid, df1, df2) > alpha) lo = mid;
            else hi = mid;
          }
          return 0.5 * (lo + hi);
        })();
        const c = (df1 + lambda) / df1;
        const df1Eff = ((df1 + lambda) ** 2) / (df1 + 2 * lambda);
        return Math.max(0, Math.min(1, fUpperPValue(fCrit / c, df1Eff, df2)));
      }
      case 'two_proportion': {
        const p1 = Math.max(0.02, Math.min(0.98, req.p1 ?? 0.5));
        const p2 = Math.max(0.01, Math.min(0.99, p1 + effect <= 0.99 ? p1 + effect : p1 - effect));
        const pBar = 0.5 * (p1 + p2);
        const seNull = Math.sqrt(2 * pBar * (1 - pBar) / n);
        const seAlt = Math.sqrt((p1 * (1 - p1) + p2 * (1 - p2)) / n);
        if (seAlt <= 1e-12) return 1;
        return Math.max(0, Math.min(1, 1 - normCdf((zAlpha * seNull - Math.abs(p1 - p2)) / seAlt)));
      }
    }
  };

  let nPerGroup: number;
  let achievedPower: number;
  if (req.solve_for === 'sample_size') {
    const targetPower = Math.max(0.1, Math.min(0.999, req.power ?? 0.8));
    let lo = 2;
    let hi = 4;
    while (evalPowerAtN(hi) < targetPower && hi < 100_000) hi *= 2;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (evalPowerAtN(mid) >= targetPower) hi = mid;
      else lo = mid + 1;
    }
    nPerGroup = lo;
    achievedPower = evalPowerAtN(nPerGroup);
  } else {
    nPerGroup = Math.max(2, Math.floor(req.sample_size ?? 20));
    achievedPower = evalPowerAtN(nPerGroup);
  }

  const multiplier =
    req.test_type === 'two_sample_t' || req.test_type === 'two_proportion'
      ? 2
      : req.test_type === 'one_way_anova'
        ? groups
        : 1;
  const totalN = nPerGroup * multiplier;

  // Build smooth power curve around nPerGroup
  const maxCurveN = Math.max(25, Math.min(5000, Math.ceil(nPerGroup * 2.2)));
  const points = 24;
  const curveN: number[] = [];
  const curvePower: number[] = [];
  for (let i = 0; i < points; i++) {
    const nVal = Math.max(2, Math.round(2 + (i / (points - 1)) * (maxCurveN - 2)));
    if (curveN.length === 0 || curveN[curveN.length - 1] !== nVal) {
      curveN.push(nVal);
      curvePower.push(roundTo(evalPowerAtN(nVal), 4));
    }
  }

  return {
    test_type: req.test_type,
    solve_for: req.solve_for,
    alpha,
    effect_size: roundTo(effect, 4),
    sample_size_per_group: nPerGroup,
    total_sample_size: totalN,
    achieved_power: roundTo(achievedPower, 4),
    curve_n: curveN,
    curve_power: curvePower,
    summary: `At α = ${alpha} and effect size = ${effect.toFixed(3)}, N = ${nPerGroup}/group (${totalN} total) achieves ${(achievedPower * 100).toFixed(1)}% statistical power.`,
  };
}
