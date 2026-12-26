import assert from 'node:assert/strict';
import test from 'node:test';
import type { DOEFactorSpec, DOERunRow, MultiResponseSpec } from '../frontend/src/types/index.ts';
import { parseCsvMatrix } from '../frontend/src/utils/aspenStreamTableParser.ts';
import {
  buildDoeRunSheetCsv,
  parseDoeRunSheetMatrix,
} from '../frontend/src/utils/doeRunSheetIo.ts';
import { tableToLatex, tableToSafeCsv } from '../frontend/src/utils/tableExport.ts';

test('Phase C: Multi-response DOE run sheet round-trips via CSV and handles blank/failed lab runs', () => {
  const factors: DOEFactorSpec[] = [
    { id: 'A', name: 'Temperature', units: 'C', low: 60, high: 100 },
    { id: 'B', name: 'Catalyst', units: 'wt%', low: 1, high: 5 },
  ];
  const multiResponses: MultiResponseSpec[] = [
    { id: 'yield', name: 'Yield (%)', goal: 'maximize', lower: 50, upper: 95, weight: 1 },
    { id: 'impurity', name: 'Impurity (ppm)', goal: 'minimize', lower: 10, upper: 200, weight: 1 },
  ];
  const originalRuns: DOERunRow[] = [
    {
      std_order: 1,
      run_order: 2,
      point_type: 'Corner',
      coded: { A: -1, B: -1 },
      natural: { A: 60, B: 1 },
      response: 72.5,
      responses: { yield: 72.5, impurity: 45.2 },
    },
    {
      std_order: 2,
      run_order: 1,
      point_type: 'Center',
      coded: { A: 0, B: 0 },
      natural: { A: 80, B: 3 },
      response: null,
      responses: { yield: null, impurity: 88.0 },
    },
  ];

  const csv = buildDoeRunSheetCsv(factors, originalRuns, 'Yield (%)', multiResponses);
  assert.ok(csv.includes('Yield (%)'));
  assert.ok(csv.includes('Impurity (ppm)'));

  const parsed = parseDoeRunSheetMatrix(
    parseCsvMatrix(csv),
    factors,
    'Yield (%)',
    multiResponses
  );
  assert.equal(parsed.runs.length, 2);
  assert.equal(parsed.matchedResponses.length, 2);
  assert.equal(parsed.missingResponseCount, 1);
  assert.equal(parsed.runs[0].responses?.yield, 72.5);
  assert.equal(parsed.runs[0].responses?.impurity, 45.2);
  assert.equal(parsed.runs[1].responses?.yield, null);
  assert.equal(parsed.runs[1].responses?.impurity, 88.0);
  assert.equal(parsed.runs[1].point_type, 'Center');
});

test('Phase C: tableToSafeCsv neutralizes formula prefixes and tableToLatex escapes special LaTeX chars', () => {
  const csv = tableToSafeCsv(
    ['Source', 'Value'],
    [
      ['=SUM(A1:A2)', 12.34],
      ['+Model_1', 56.78],
    ]
  );
  assert.ok(csv.includes("'=SUM(A1:A2)"));
  assert.ok(csv.includes("'+Model_1"));

  const latex = tableToLatex(
    ['Source', 'R_sq (%)', 'p-value'],
    [['Model & Error', '98.5%', '< 0.0001']],
    'ANOVA Summary (100% Fit)'
  );
  assert.ok(latex.includes('\\begin{tabular}{lrr}'));
  assert.ok(latex.includes('\\toprule'));
  assert.ok(latex.includes('R\\_sq (\\%)'));
  assert.ok(latex.includes('Model \\& Error'));
  assert.ok(latex.includes('98.5\\%'));
  assert.ok(latex.includes('\\caption{ANOVA Summary (100\\% Fit)}'));
});
