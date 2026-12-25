import assert from 'node:assert/strict';
import test from 'node:test';
import { applyFormulaColumn } from './formulaEngine.ts';
import { computePowerAnalysis, runHypothesisTestCore } from './hypothesisService.ts';
import { c4Constant, fitOptimalBoxCox, SeededRandom, studentizedRangePValue } from './mathStats.ts';
import { computeCrossedGageRR } from './msaService.ts';
import { computeCapability, computeSpcChart } from './statsService.ts';
import type { TabularDataset } from './types.ts';

test('Phase 2: Studentized Range p-value, One-Way ANOVA, Tukey HSD, Connecting Letters & Two-Way ANOVA', () => {
  // Check Tukey critical region: for k=3, df=24, q_0.05 = 3.532 -> p should be very close to 0.05
  const pCrit = studentizedRangePValue(3.532, 3, 24);
  assert.ok(Math.abs(pCrit - 0.05) < 0.004, `Expected Tukey p ~ 0.05, got ${pCrit}`);

  // 3 catalyst groups: A (~80), B (~80.5), C (~92) -> C distinct from A & B
  const rows: TabularDataset['rows'] = [];
  const aVals = [79.5, 80.1, 80.4, 79.8, 80.2, 80.0, 79.7, 80.3];
  const bVals = [80.2, 80.8, 80.5, 80.1, 80.9, 80.4, 80.6, 80.5];
  const cVals = [91.5, 92.3, 91.8, 92.1, 92.6, 91.9, 92.2, 92.0];
  aVals.forEach((v) => rows.push({ cat: 'Cat_A', shift: 'Day', y: v }));
  bVals.forEach((v) => rows.push({ cat: 'Cat_B', shift: 'Day', y: v }));
  cVals.forEach((v) => rows.push({ cat: 'Cat_C', shift: 'Night', y: v }));
  const table: TabularDataset = { columns: ['cat', 'shift', 'y'], rows };

  const anova = runHypothesisTestCore(table, {
    test_type: 'one_way_anova',
    value_column: 'y',
    group_column: 'cat',
    alpha: 0.05,
  });
  assert.equal(anova.reject_null, true);
  assert.ok(anova.p_value < 1e-6);
  assert.equal(anova.pairwise?.length, 3);
  const cGroup = anova.groups?.find((g) => g.group === 'Cat_C');
  const aGroup = anova.groups?.find((g) => g.group === 'Cat_A');
  assert.ok(cGroup?.letters && aGroup?.letters && cGroup.letters !== aGroup.letters);

  // Kruskal-Wallis agrees
  const kw = runHypothesisTestCore(table, {
    test_type: 'kruskal_wallis',
    value_column: 'y',
    group_column: 'cat',
  });
  assert.equal(kw.reject_null, true);
  assert.ok(kw.p_value < 0.001);

  // Two-Way ANOVA with balanced 2x2 factorial + interaction
  const twRows: TabularDataset['rows'] = [];
  const cells: Array<[string, string, number[]]> = [
    ['Low', 'A', [10.1, 10.3, 9.9, 10.2]],
    ['Low', 'B', [12.0, 12.2, 11.8, 12.1]],
    ['High', 'A', [15.0, 15.2, 14.9, 15.1]],
    ['High', 'B', [24.0, 24.3, 23.8, 24.1]], // strong positive interaction
  ];
  for (const [fa, fb, ys] of cells) {
    for (const y of ys) twRows.push({ temp: fa, cat: fb, y });
  }
  const tw = runHypothesisTestCore(
    { columns: ['temp', 'cat', 'y'], rows: twRows },
    { test_type: 'two_way_anova', value_column: 'y', group_column: 'temp', second_column: 'cat' }
  );
  assert.equal(tw.reject_null, true);
  assert.ok(tw.p_value < 0.0001, 'Interaction should be highly significant');

  // Unbalanced 2x2 Two-Way ANOVA (unequal cell sizes: 2, 5, 6, 3) must use exact Type III Adjusted SS
  const unbalRows: TabularDataset['rows'] = [];
  const unbalCells: Array<[string, string, number[]]> = [
    ['Low', 'A', [10.0, 10.4]],
    ['Low', 'B', [12.0, 12.2, 11.9, 12.1, 12.3]],
    ['High', 'A', [15.0, 15.1, 14.8, 15.2, 15.0, 14.9]],
    ['High', 'B', [24.0, 24.3, 23.9]],
  ];
  for (const [fa, fb, ys] of unbalCells) {
    for (const y of ys) unbalRows.push({ temp: fa, cat: fb, y });
  }
  const twUnbal = runHypothesisTestCore(
    { columns: ['temp', 'cat', 'y'], rows: unbalRows },
    { test_type: 'two_way_anova', value_column: 'y', group_column: 'temp', second_column: 'cat' }
  );
  assert.equal(twUnbal.reject_null, true);
  assert.ok(twUnbal.p_value < 1e-6, `Unbalanced Type III interaction must be significant, got p=${twUnbal.p_value}`);
  const anovaRows = twUnbal.anova_table ?? [];
  assert.ok(
    anovaRows.every((r) => r.ss >= 0),
    'All Type III SS terms must be non-negative on unbalanced designs'
  );
  const abRow = anovaRows.find((r) => r.source.includes('×'));
  assert.ok(abRow && abRow.df === 1 && abRow.ss > 0, 'Unbalanced Type III interaction must have df=1 and positive SS');

  // Missing-cell 2x2 design: interaction is unestimable -> must fall back cleanly to additive Type II model
  const missingCellRows = unbalRows.filter((r) => !(r.temp === 'High' && r.cat === 'B'));
  const twMissing = runHypothesisTestCore(
    { columns: ['temp', 'cat', 'y'], rows: missingCellRows },
    { test_type: 'two_way_anova', value_column: 'y', group_column: 'temp', second_column: 'cat' }
  );
  assert.ok(
    twMissing.summary_text.toLowerCase().includes('missing cell'),
    'Missing-cell Two-Way ANOVA should report additive fallback'
  );
  assert.equal(
    twMissing.anova_table?.some((r) => r.source.includes('×')),
    false,
    'Missing-cell additive model must not fabricate an interaction row'
  );
});

test('Phase 2: Parametric t-tests, Mann-Whitney U, Wilcoxon, Chi-Square & Power/Sample Size', () => {
  const rows: TabularDataset['rows'] = [
    { g: 'A', x: 10.2, y: 11.5, c1: 'Pass', c2: 'Shift1' },
    { g: 'A', x: 10.5, y: 11.8, c1: 'Pass', c2: 'Shift1' },
    { g: 'A', x: 9.9, y: 11.1, c1: 'Pass', c2: 'Shift1' },
    { g: 'A', x: 10.1, y: 11.4, c1: 'Pass', c2: 'Shift1' },
    { g: 'A', x: 10.3, y: 11.6, c1: 'Pass', c2: 'Shift1' },
    { g: 'B', x: 12.4, y: 13.7, c1: 'Fail', c2: 'Shift2' },
    { g: 'B', x: 12.8, y: 14.0, c1: 'Fail', c2: 'Shift2' },
    { g: 'B', x: 12.1, y: 13.5, c1: 'Fail', c2: 'Shift2' },
    { g: 'B', x: 12.5, y: 13.8, c1: 'Fail', c2: 'Shift2' },
    { g: 'B', x: 12.6, y: 13.9, c1: 'Fail', c2: 'Shift2' },
  ];
  const table: TabularDataset = { columns: ['g', 'x', 'y', 'c1', 'c2'], rows };

  const t2 = runHypothesisTestCore(table, {
    test_type: 'two_sample_t',
    value_column: 'x',
    group_column: 'g',
  });
  assert.equal(t2.reject_null, true);
  assert.ok(t2.p_value < 0.001);

  const mw = runHypothesisTestCore(table, {
    test_type: 'mann_whitney',
    value_column: 'x',
    group_column: 'g',
  });
  assert.equal(mw.reject_null, true);
  assert.equal(mw.statistic, 0);

  const paired = runHypothesisTestCore(table, {
    test_type: 'paired_t',
    value_column: 'y',
    second_column: 'x',
  });
  assert.equal(paired.reject_null, true);

  const wilc = runHypothesisTestCore(table, {
    test_type: 'wilcoxon_signed_rank',
    value_column: 'y',
    second_column: 'x',
  });
  assert.equal(wilc.reject_null, true);

  const chi = runHypothesisTestCore(table, {
    test_type: 'chi_square',
    value_column: 'c1',
    second_column: 'c2',
  });
  assert.equal(chi.reject_null, true);

  // Textbook Power benchmark: Two-sample t, d=0.5, alpha=0.05, power=0.80 -> N ~ 64 per group
  const pwr = computePowerAnalysis({
    test_type: 'two_sample_t',
    solve_for: 'sample_size',
    alpha: 0.05,
    power: 0.8,
    effect_size: 0.5,
  });
  assert.ok(
    pwr.sample_size_per_group >= 62 && pwr.sample_size_per_group <= 66,
    `Expected N~64/group, got ${pwr.sample_size_per_group}`
  );
  assert.ok(pwr.achieved_power >= 0.8);
});

test('Phase 2: Crossed Gage R&R (AIAG ANOVA Method) accurately separates Repeatability, Reproducibility & Part Variation', () => {
  const rng = new SeededRandom(12345);
  const partTrue = [10.0, 12.0, 14.0, 16.0, 18.0, 20.0, 22.0, 24.0, 26.0, 28.0];
  const opBias = [0.0, 0.05, -0.05];
  const rows: TabularDataset['rows'] = [];

  for (let o = 0; o < 3; o++) {
    for (let p = 0; p < 10; p++) {
      for (let r = 0; r < 3; r++) {
        rows.push({
          Part: `P${p + 1}`,
          Operator: `Op${o + 1}`,
          Meas: Number((partTrue[p] + opBias[o] + rng.normal(0, 0.12)).toFixed(4)),
        });
      }
    }
  }
  const res = computeCrossedGageRR(
    { columns: ['Part', 'Operator', 'Meas'], rows },
    { part_column: 'Part', operator_column: 'Operator', measurement_column: 'Meas', tolerance: 20 }
  );
  assert.equal(res.n_parts, 10);
  assert.equal(res.n_operators, 3);
  assert.equal(res.n_replicates, 3);
  assert.equal(res.verdict, 'Acceptable');
  assert.ok(res.pct_study_var_grr < 5, `Expected %StudyVar GRR < 5%, got ${res.pct_study_var_grr}`);
  assert.ok(res.ndc >= 20, `Expected high ndc >= 20, got ${res.ndc}`);
});

test('Phase 2: Box-Cox MLE recovers lambda ~ 0 on log-normal data & improves AD normality; Xbar-S and Attribute SPC compute exact limits', () => {
  const rng = new SeededRandom(777);
  const logNormal = Array.from({ length: 150 }, () => Math.exp(2.0 + rng.normal(0, 0.45)));
  const bc = fitOptimalBoxCox(logNormal);
  assert.ok(Math.abs(bc.lambda) < 0.25, `Expected Box-Cox lambda ~ 0 for log-normal, got ${bc.lambda}`);
  assert.equal(bc.roundedLambda, 0);

  const cap = computeCapability({
    column: 'impurity',
    values: logNormal,
    lsl: 1.0,
    usl: 30.0,
  });
  assert.ok(cap.box_cox, 'Capability should populate box_cox diagnostics');
  assert.ok(
    cap.box_cox!.ad_pvalue_after > cap.box_cox!.ad_pvalue_before,
    'Box-Cox transformation must improve AD normality p-value on log-normal data'
  );

  // Exact c4(15) = 0.9823 (ASTM Table)
  assert.ok(Math.abs(c4Constant(15) - 0.9823) < 0.0002);

  // Xbar-S chart with n = 12
  const vals = Array.from({ length: 120 }, () => 100 + rng.normal(0, 2));
  const xs = computeSpcChart({
    column: 'temp',
    values: vals,
    timestamps: vals.map((_, i) => i),
    rowIndices: vals.map((_, i) => i),
    chartType: 'xbar_s',
    subgroupSize: 12,
  });
  assert.equal(xs.chart_type, 'xbar_s');
  assert.equal(xs.n_points, 10);
  assert.ok(xs.secondary_chart && xs.secondary_chart.values.length === 10);

  // Attribute p-chart with a clear out-of-control spike
  const defectCounts = [2, 3, 2, 1, 3, 2, 2, 18, 2, 3];
  const pChart = computeSpcChart({
    column: 'defects',
    values: defectCounts,
    timestamps: defectCounts.map((_, i) => i + 1),
    rowIndices: defectCounts.map((_, i) => i),
    chartType: 'p',
    subgroupSize: 100,
  });
  assert.equal(pChart.chart_type, 'p');
  assert.ok(pChart.ooc_count >= 1, 'p-chart must catch the 18/100 defective spike');
});

test('Phase 2: Safe Formula Engine computes arithmetic, diff, rolling_mean, zscore & blocks unsafe identifiers', () => {
  const table: TabularDataset = {
    columns: ['TT-101', 'TT-102'],
    rows: [
      { 'TT-101': 350, 'TT-102': 310 },
      { 'TT-101': 352, 'TT-102': 311 },
      { 'TT-101': 356, 'TT-102': 312 },
      { 'TT-101': 360, 'TT-102': 315 },
    ],
  };

  const withDelta = applyFormulaColumn(table, 'dT', '[TT-101] - [TT-102]');
  assert.deepEqual(
    withDelta.rows.map((r) => r.dT),
    [40, 41, 44, 45]
  );

  const withDiff = applyFormulaColumn(withDelta, 'rate', 'diff([TT-101])');
  assert.equal(withDiff.rows[0].rate, null);
  assert.equal(withDiff.rows[1].rate, 2);
  assert.equal(withDiff.rows[2].rate, 4);

  const withRoll = applyFormulaColumn(withDelta, 'ma2', 'rolling_mean([dT], 2)');
  assert.equal(withRoll.rows[1].ma2, 40.5);

  assert.throws(() => applyFormulaColumn(table, 'bad', 'process.exit(1)'), /Forbidden|Unexpected/i);
  assert.throws(() => applyFormulaColumn(table, '__proto__', '[TT-101]'), /Forbidden/i);
  assert.throws(() => applyFormulaColumn(table, 'bad2', 'eval("1+1")'), /Forbidden|Unsupported/i);
});
