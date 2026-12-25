import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApiApp } from '../server.ts';
import { ExothermicCstrLiveSimulator } from './distillationSimulator.ts';
import {
  analyzeMultiResponseRsm,
  analyzeRsmModel,
  generateDoeDesign,
} from './doeService.ts';
import { applyFormulaColumn } from './formulaEngine.ts';
import { runHypothesisTestCore } from './hypothesisService.ts';
import { LiveMonitorHub } from './liveMonitorService.ts';
import { createModelRegistry } from './modelRegistry.ts';
import { computeCrossedGageRR } from './msaService.ts';
import { PROCSENSE_SOFTWARE_VERSION } from './provenance.ts';
import {
  andersonDarlingNormality,
  computeCapability,
  computeSpcChart,
} from './statsService.ts';
import type { DOEFactorSpec, TabularDataset } from './types.ts';

test('P0-1: Anderson-Darling normality never overflows to p=1.0 on large bimodal datasets', () => {
  const bimodal: number[] = [];
  for (let i = 0; i < 1500; i++) bimodal.push(10 + (i % 7) * 0.05);
  for (let i = 0; i < 1500; i++) bimodal.push(100 + (i % 7) * 0.05);
  const ad = andersonDarlingNormality(bimodal);
  assert.ok(ad.statistic > 300, `Expected extreme AD statistic > 300, got ${ad.statistic}`);
  assert.equal(ad.pValue, 0, `AD p-value must be 0 on extreme non-normal data, got ${ad.pValue}`);

  const cap = computeCapability({
    column: 'bimodal_tag',
    values: bimodal,
    lsl: -5, // strictly below min(values) -> Box-Cox shift must still cover LSL
    usl: 120,
  });
  assert.equal(cap.is_normal, false);
  assert.equal(cap.ad_pvalue, 0);
  assert.ok(cap.box_cox, 'Box-Cox diagnostics must be populated');
  assert.ok(
    cap.box_cox!.cp_transformed !== null && Number.isFinite(cap.box_cox!.cp_transformed),
    'Box-Cox must preserve LSL when LSL < min(values)'
  );
});

test('P0-2: 8-factor DSD single & multi-response RSM execute quickly without exponential grid OOM', () => {
  const factors: DOEFactorSpec[] = Array.from({ length: 8 }, (_, i) => ({
    id: String.fromCharCode(65 + i),
    name: `Factor_${i + 1}`,
    units: 'u',
    low: 0,
    high: 100,
  }));
  const gen = generateDoeDesign({
    design_type: 'definitive_screening',
    factors,
    center_points: 3,
    randomize: false,
  });

  // Synthetic smooth quadratic responses on all 8 factors
  const runsWithMulti = gen.runs.map((r) => {
    const a = r.coded.A ?? 0;
    const b = r.coded.B ?? 0;
    const c = r.coded.C ?? 0;
    const y1 = 80 + 5 * a - 3 * b + 2 * c - 4 * a * a - 2 * b * b;
    const y2 = 5 - 1.2 * a + 1.5 * b + 0.8 * c * c;
    return {
      ...r,
      response: Number(y1.toFixed(4)),
      responses: {
        yield: Number(y1.toFixed(4)),
        impurity: Number(y2.toFixed(4)),
      },
    };
  });

  const t0 = performance.now();
  const rsm = analyzeRsmModel({
    factors,
    runs: runsWithMulti,
    model_order: 'quadratic',
    goal: 'maximize',
  });
  const multi = analyzeMultiResponseRsm({
    factors,
    runs: runsWithMulti,
    responses: [
      { id: 'yield', name: 'Yield', units: '%', goal: 'maximize', lower: 65, upper: 90, weight: 1, shape_s: 1, shape_t: 1 },
      { id: 'impurity', name: 'Impurity', units: '%', goal: 'minimize', lower: 1, upper: 9, weight: 1, shape_s: 1, shape_t: 1 },
    ],
    model_order: 'quadratic',
  });
  const elapsedMs = performance.now() - t0;

  assert.ok(elapsedMs < 3000, `8-factor single + multi RSM should complete fast, took ${elapsedMs.toFixed(1)} ms`);
  assert.ok(rsm.r_squared > 0.7, `Expected strong DSD fit R² > 0.7, got ${rsm.r_squared}`);
  assert.ok(multi.composite_desirability > 0.4);
});

test('P0-3: 4-component mixture_simplex includes ternary centroids & categorical factors omit quadratic terms', () => {
  const mixFactors: DOEFactorSpec[] = ['A', 'B', 'C', 'D'].map((id) => ({
    id,
    name: `Comp_${id}`,
    units: 'wt%',
    low: 0,
    high: 100,
  }));
  const mixGen = generateDoeDesign({
    design_type: 'mixture_simplex',
    factors: mixFactors,
    center_points: 2,
  });
  const hasTernary = mixGen.runs.some((r) => {
    const vals = Object.values(r.coded);
    return vals.filter((v) => Math.abs(v - 1 / 3) < 0.01).length === 3;
  });
  assert.equal(hasTernary, true, '4-component Simplex-Centroid must include ternary (1/3,1/3,1/3,0) blends');

  // Categorical binary factor must not produce collinear x^2 term
  const catFactors: DOEFactorSpec[] = [
    { id: 'A', name: 'Temp', units: 'C', low: 50, high: 90, type: 'continuous' },
    { id: 'B', name: 'Press', units: 'bar', low: 1, high: 5, type: 'continuous' },
    { id: 'C', name: 'Catalyst', units: '', low: -1, high: 1, type: 'categorical', levels: ['Cat1', 'Cat2'] },
  ];
  const catGen = generateDoeDesign({
    design_type: 'ccd_face',
    factors: catFactors,
    center_points: 3,
  });
  const catRuns = catGen.runs.map((r) => ({
    ...r,
    response: 70 + 4 * r.coded.A - 3 * r.coded.A * r.coded.A + 2 * r.coded.B + 5 * r.coded.C,
  }));
  const catRsm = analyzeRsmModel({ factors: catFactors, runs: catRuns, model_order: 'quadratic' });
  assert.equal(
    catRsm.terms.some((t) => t.term === 'C²'),
    false,
    'Binary categorical factor must not generate collinear C² quadratic term'
  );
});

test('P0-4: Unbalanced Gage R&R is explicitly rejected instead of returning biased ANOVA results', () => {
  const rows: TabularDataset['rows'] = [
    { P: 'P1', O: 'Op1', Y: 10.1 }, { P: 'P1', O: 'Op1', Y: 10.2 }, { P: 'P1', O: 'Op1', Y: 10.0 },
    { P: 'P1', O: 'Op2', Y: 10.3 }, { P: 'P1', O: 'Op2', Y: 10.2 }, // only 2 reps!
    { P: 'P2', O: 'Op1', Y: 14.1 }, { P: 'P2', O: 'Op1', Y: 14.0 }, { P: 'P2', O: 'Op1', Y: 14.2 },
    { P: 'P2', O: 'Op2', Y: 14.2 }, { P: 'P2', O: 'Op2', Y: 14.1 }, { P: 'P2', O: 'Op2', Y: 14.3 },
  ];
  assert.throws(
    () =>
      computeCrossedGageRR(
        { columns: ['P', 'O', 'Y'], rows },
        { part_column: 'P', operator_column: 'O', measurement_column: 'Y' }
      ),
    /balanced design/i
  );
});

test('P0-5: Live CSTR simulator winds TC-101.OP up toward 98% during Cooling_Valve_Stuck', () => {
  const sim = new ExothermicCstrLiveSimulator(42);
  for (let i = 0; i < 10; i++) sim.step();
  sim.setFault('Cooling_Valve_Stuck');
  let last = sim.step();
  for (let i = 0; i < 20; i++) last = sim.step();
  const tcOp = Number(last.tags['TC-101.OP']);
  const ft102 = Number(last.tags['FT-102']);
  assert.ok(tcOp > 75, `PI controller TC-101.OP must wind up (>75%) during Cooling_Valve_Stuck, got ${tcOp}`);
  assert.ok(ft102 < 65, `Stuck coolant flow FT-102 must remain low (<65), got ${ft102}`);
});

test('P0-6: Two-Way ANOVA top-level p-value agrees with reject_null when only main effect is significant', () => {
  // Pure additive model: strong Factor A (+10), zero Factor B, zero Interaction
  const rows: TabularDataset['rows'] = [
    { A: 'Low', B: 'X', Y: 10.0 }, { A: 'Low', B: 'X', Y: 10.2 }, { A: 'Low', B: 'X', Y: 9.8 },
    { A: 'Low', B: 'Y', Y: 10.1 }, { A: 'Low', B: 'Y', Y: 9.9 }, { A: 'Low', B: 'Y', Y: 10.0 },
    { A: 'High', B: 'X', Y: 20.0 }, { A: 'High', B: 'X', Y: 20.2 }, { A: 'High', B: 'X', Y: 19.8 },
    { A: 'High', B: 'Y', Y: 20.1 }, { A: 'High', B: 'Y', Y: 19.9 }, { A: 'High', B: 'Y', Y: 20.0 },
  ];
  const res = runHypothesisTestCore(
    { columns: ['A', 'B', 'Y'], rows },
    { test_type: 'two_way_anova', value_column: 'Y', group_column: 'A', second_column: 'B', alpha: 0.05 }
  );
  assert.equal(res.reject_null, true);
  assert.ok(res.p_value < 0.05, `Top-level p_value must match reject_null=true, got p=${res.p_value}`);
});

test('P0-7: Formula engine precedence (-2^2 = -4), O(n) rolling_mean speed, and trace precision', () => {
  const table: TabularDataset = {
    columns: ['x'],
    rows: [{ x: 2 }, { x: 3 }, { x: 4 }],
  };
  const negPow = applyFormulaColumn(table, 'p', '-2^2');
  assert.equal(negPow.rows[0].p, -4, '-2^2 must evaluate to -4');

  const parenPow = applyFormulaColumn(table, 'p2', '(-2)^2');
  assert.equal(parenPow.rows[0].p2, 4, '(-2)^2 must evaluate to +4');

  const negExp = applyFormulaColumn(table, 'p3', '2^-3');
  assert.equal(negExp.rows[0].p3, 0.125, '2^-3 must evaluate to 0.125');

  const trace = applyFormulaColumn(table, 'ppm', '1 / 10000000');
  assert.equal(trace.rows[0].ppm, 1e-7, 'Trace scale 1e-7 must not be rounded to 0');

  // 50,000 rows with window=2,000 must finish in well under 500ms (O(n), not O(n*w))
  const bigTable: TabularDataset = {
    columns: ['v'],
    rows: Array.from({ length: 50_000 }, (_, i) => ({ v: i % 100 })),
  };
  const t0 = performance.now();
  const rolled = applyFormulaColumn(bigTable, 'ma', 'rolling_mean([v], 2000)');
  const dt = performance.now() - t0;
  assert.ok(dt < 500, `O(n) rolling_mean on 50k rows (w=2000) should take <500ms, took ${dt.toFixed(1)} ms`);
  assert.equal(rolled.rows.length, 50_000);
});

test('P0-8: Attribute p-chart respects Phase I baselineMask & LiveMonitorHub applies alarm hysteresis', async () => {
  const counts = [2, 2, 3, 2, 2, 3, 2, 2, 25, 30];
  const mask = [true, true, true, true, true, true, true, true, false, false];
  const pMasked = computeSpcChart({
    column: 'defects',
    values: counts,
    timestamps: counts.map((_, i) => i),
    rowIndices: counts.map((_, i) => i),
    baselineMask: mask,
    chartType: 'p',
    subgroupSize: 100,
  });
  assert.equal(pMasked.baseline_count, 8);
  assert.ok(pMasked.mean < 0.03, `Baseline pBar should reflect only first 8 normal rows (~0.0225), got ${pMasked.mean}`);
  assert.equal(pMasked.ooc_count, 2);

  // LiveMonitorHub alarm hysteresis (1% deadband prevents chatter right below HI)
  const hub = new LiveMonitorHub(createModelRegistry(':memory:'), ':memory:');
  try {
    const stream = await hub.createStream({
      sessionId: 'sess_hyst',
      kind: 'http_push',
      alarmLimits: [{ tag_id: 'TT-101', column: 'TT-101', lo: 300, hi: 400, lolo: null, hihi: null }],
    });
    // Cross HI = 400 -> alarm triggers
    const t1 = hub.ingestPush(stream.streamId, [{ timestamp: '2026-12-25T00:00:01Z', tags: { 'TT-101': 400.5 } }], 'sess_hyst');
    assert.equal(t1.latest?.activeAlarms.length, 1);
    assert.equal(t1.latest?.activeAlarms[0].state, 'UNACK_ALARM');
    // Drop slightly to 399.5 (inside 1% deadband of span 100 -> 399.0) -> stays UNACK_ALARM (does not chatter to RTN)
    const t2 = hub.ingestPush(stream.streamId, [{ timestamp: '2026-12-25T00:00:02Z', tags: { 'TT-101': 399.5 } }], 'sess_hyst');
    assert.equal(t2.latest?.activeAlarms[0].state, 'UNACK_ALARM');
    // Drop clearly below deadband to 398.0 -> transitions to RTN_UNACK
    const t3 = hub.ingestPush(stream.streamId, [{ timestamp: '2026-12-25T00:00:03Z', tags: { 'TT-101': 398.0 } }], 'sess_hyst');
    assert.equal(t3.latest?.activeAlarms[0].state, 'RTN_UNACK');
  } finally {
    hub.stopAll();
  }
});

test('P0-9: /api/projects/save wires provenance stamp, unifies version, and rejects prototype keys', async () => {
  const app = createApiApp({ disableRateLimit: true, dataDir: ':memory:' });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const sessRes = await fetch(`${baseUrl}/api/session`, { method: 'POST' });
    const { token } = (await sessRes.json()) as { token: string };
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

    const saveRes = await fetch(`${baseUrl}/api/projects/save`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Provenance Verified Project',
        pid: { nodes: [], edges: [], tagRegistry: {} },
      }),
    });
    assert.equal(saveRes.status, 200);
    const saved = (await saveRes.json()) as {
      project: { id: string };
      provenance: { software_version: string; params_sha256: string };
    };
    assert.equal(saved.provenance.software_version, PROCSENSE_SOFTWARE_VERSION);
    assert.match(saved.provenance.params_sha256, /^[0-9a-f]{64}$/);

    const expRes = await fetch(`${baseUrl}/api/projects/${saved.project.id}/export`, { headers });
    assert.equal(expRes.status, 200);
    const exported = (await expRes.json()) as { metadata: { appVersion: string } };
    assert.equal(exported.metadata.appVersion, PROCSENSE_SOFTWARE_VERSION);

    // Prototype pollution key in tagRegistry must be rejected with HTTP 400
    const badRes = await fetch(`${baseUrl}/api/projects/save`, {
      method: 'POST',
      headers,
      body: '{"name":"Evil","pid":{"nodes":[],"edges":[],"tagRegistry":{"constructor":{"x":1}}}}',
    });
    assert.equal(badRes.status, 400);
  } finally {
    app.stopLiveStreams?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
