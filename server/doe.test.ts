import assert from 'node:assert/strict';
import test from 'node:test';
import {
  analyzeRsmModel,
  generateDoeDesign,
  simulatePilotResponses,
} from './doeService.ts';
import type { DOEFactorSpec } from './types.ts';

const CSTR_FACTORS: DOEFactorSpec[] = [
  { id: 'A', name: 'Reactor Temp (TT-101)', units: 'K', low: 305, high: 345 },
  { id: 'B', name: 'Feed Flow (FT-101)', units: 'L/min', low: 80, high: 120 },
  { id: 'C', name: 'Coolant Flow (FT-102)', units: 'L/min', low: 60, high: 100 },
];

test('DOE design generator produces exact run counts and alpha values', () => {
  const full = generateDoeDesign({
    design_type: 'full_factorial',
    factors: CSTR_FACTORS,
    center_points: 3,
    randomize: false,
  });
  assert.equal(full.runs.length, 11); // 2^3 + 3
  assert.equal(full.supports_quadratic, false);

  const frac = generateDoeDesign({
    design_type: 'fractional_factorial',
    factors: CSTR_FACTORS,
    center_points: 3,
    randomize: false,
  });
  assert.equal(frac.runs.length, 7); // 2^(3-1) + 3
  assert.equal(frac.supports_quadratic, false);

  const ccdRot = generateDoeDesign({
    design_type: 'ccd_rotatable',
    factors: CSTR_FACTORS,
    center_points: 3,
    randomize: false,
  });
  assert.equal(ccdRot.runs.length, 17); // 8 corners + 6 axial + 3 center
  assert.ok(Math.abs(ccdRot.alpha - Math.pow(8, 0.25)) < 1e-3);
  assert.equal(ccdRot.supports_quadratic, true);

  const ccdFace = generateDoeDesign({
    design_type: 'ccd_face',
    factors: CSTR_FACTORS,
    center_points: 3,
    randomize: false,
  });
  assert.equal(ccdFace.runs.length, 17);
  assert.equal(ccdFace.alpha, 1.0);
  assert.equal(ccdFace.supports_quadratic, true);

  const bbd = generateDoeDesign({
    design_type: 'box_behnken',
    factors: CSTR_FACTORS,
    center_points: 3,
    randomize: false,
  });
  assert.equal(bbd.runs.length, 15); // 12 edge midpoints + 3 center
  assert.equal(bbd.supports_quadratic, true);
});

test('RSM quadratic model recovers exact synthetic surface coefficients & PRESS R²', () => {
  const design = generateDoeDesign({
    design_type: 'ccd_rotatable',
    factors: CSTR_FACTORS,
    center_points: 4,
    randomize: false,
  });

  // Exact noiseless quadratic surface:
  // Y = 85 + 4*A - 3*B + 2*C - 5*A^2 - 4*B^2 - 2.5*C^2 + 1.5*A*B - 1.0*A*C + 0.5*B*C
  // Add tiny replicate noise at center points so Pure Error > 0 for LOF F-test
  const noiseOffsets = [0.02, -0.02, 0.01, -0.01];
  let centerIdx = 0;
  const runs = design.runs.map((r) => {
    const a = r.coded.A;
    const b = r.coded.B;
    const c = r.coded.C;
    const exact =
      85 +
      4 * a -
      3 * b +
      2 * c -
      5 * a * a -
      4 * b * b -
      2.5 * c * c +
      1.5 * a * b -
      1.0 * a * c +
      0.5 * b * c;
    const eps = r.point_type === 'Center' ? noiseOffsets[centerIdx++ % noiseOffsets.length] : 0;
    return { ...r, response: Number((exact + eps).toFixed(6)) };
  });

  const res = analyzeRsmModel({
    factors: CSTR_FACTORS,
    runs,
    response_name: 'Synthetic Yield (%)',
    model_order: 'quadratic',
    goal: 'maximize',
  });

  assert.equal(res.model_order, 'quadratic');
  assert.ok(res.r_squared > 0.999, `Expected R² > 0.999, got ${res.r_squared}`);
  assert.ok(res.pred_r_squared > 0.99, `Expected PRESS R² > 0.99, got ${res.pred_r_squared}`);
  assert.ok(res.lack_of_fit_p !== null && res.lack_of_fit_p > 0.05, `Expected adequate LOF, got p=${res.lack_of_fit_p}`);

  const termMap = new Map(res.terms.map((t) => [t.term, t.coef]));
  assert.ok(Math.abs((termMap.get('Intercept') ?? 0) - 85) < 0.05);
  assert.ok(Math.abs((termMap.get('A') ?? 0) - 4) < 0.05);
  assert.ok(Math.abs((termMap.get('B') ?? 0) - -3) < 0.05);
  assert.ok(Math.abs((termMap.get('A²') ?? 0) - -5) < 0.05);
  assert.ok(Math.abs((termMap.get('A·B') ?? 0) - 1.5) < 0.05);

  // Analytical maximum of exact quadratic: grad = 0 gives A ≈ 0.31, B ≈ -0.29, C ≈ 0.31, Y* ≈ 86.37
  assert.ok(res.optimization.predicted_response > 86.0);
  assert.ok(res.optimization.desirability > 0.9);
  assert.ok(
    res.optimization.ci_low_95 <= res.optimization.predicted_response &&
      res.optimization.predicted_response <= res.optimization.ci_high_95
  );
});

test('End-to-end CSTR pilot simulation, RSM analysis, surface grid, and target optimization', () => {
  const design = generateDoeDesign({
    design_type: 'ccd_rotatable',
    factors: CSTR_FACTORS,
    center_points: 4,
    randomize: true,
    seed: 101,
  });

  const sim = simulatePilotResponses({
    factors: CSTR_FACTORS,
    runs: design.runs,
    noise_std: 0.45,
    seed: 202,
  });
  assert.equal(sim.runs.length, design.runs.length);
  assert.ok(sim.runs.every((r) => typeof r.response === 'number' && Number.isFinite(r.response)));

  const maxRes = analyzeRsmModel({
    factors: CSTR_FACTORS,
    runs: sim.runs,
    response_name: sim.response_name,
    model_order: 'quadratic',
    goal: 'maximize',
    surface_x_factor: 'A',
    surface_y_factor: 'B',
  });

  assert.ok(maxRes.r_squared > 0.92, `Expected strong CSTR R², got ${maxRes.r_squared}`);
  assert.equal(maxRes.surface_x_natural.length, 25);
  assert.equal(maxRes.surface_y_natural.length, 25);
  assert.equal(maxRes.surface_z.length, 25);
  assert.equal(maxRes.surface_z[0].length, 25);
  assert.equal(maxRes.profiler_slices.length, 3);
  assert.equal(maxRes.main_effects.length, 3);
  assert.ok(maxRes.anova.some((row) => row.source.trim() === 'Lack-of-Fit'));
  assert.ok(maxRes.anova.some((row) => row.source.trim() === 'Pure Error'));

  // Target optimization test
  const targetVal = 84.0;
  const targetRes = analyzeRsmModel({
    factors: CSTR_FACTORS,
    runs: sim.runs,
    response_name: sim.response_name,
    model_order: 'quadratic',
    goal: 'target',
    target_value: targetVal,
  });
  assert.ok(
    Math.abs(targetRes.optimization.predicted_response - targetVal) < 0.75,
    `Expected target response near ${targetVal}, got ${targetRes.optimization.predicted_response}`
  );
  assert.ok(targetRes.optimization.desirability > 0.85);
});

test('Full factorial 2^k automatically steps down from quadratic to 2FI without singular matrix', () => {
  const design = generateDoeDesign({
    design_type: 'full_factorial',
    factors: CSTR_FACTORS,
    center_points: 3,
    randomize: false,
  });
  const sim = simulatePilotResponses({
    factors: CSTR_FACTORS,
    runs: design.runs,
    noise_std: 0.3,
    seed: 77,
  });
  const res = analyzeRsmModel({
    factors: CSTR_FACTORS,
    runs: sim.runs,
    model_order: 'quadratic', // should gracefully step down to 2fi
    goal: 'maximize',
  });
  assert.equal(res.model_order, '2fi');
  assert.ok(Number.isFinite(res.r_squared));
  assert.ok(res.terms.every((t) => t.kind !== 'square'));
});

test('DOE/RSM rejects fewer than 2 factors cleanly', () => {
  const oneFactor: DOEFactorSpec[] = [
    { id: 'A', name: 'Temp', units: 'K', low: 300, high: 350 },
  ];
  assert.throws(
    () =>
      analyzeRsmModel({
        factors: oneFactor,
        runs: [
          { std_order: 1, run_order: 1, point_type: 'Corner', coded: { A: -1 }, natural: { A: 300 }, response: 80 },
          { std_order: 2, run_order: 2, point_type: 'Center', coded: { A: 0 }, natural: { A: 325 }, response: 85 },
          { std_order: 3, run_order: 3, point_type: 'Corner', coded: { A: 1 }, natural: { A: 350 }, response: 90 },
          { std_order: 4, run_order: 4, point_type: 'Center', coded: { A: 0 }, natural: { A: 325 }, response: 85 },
        ],
        model_order: 'linear',
        goal: 'maximize',
      }),
    /At least 2 factors are required for DOE\/RSM analysis/
  );
});

test('Perfect-fit RSM marks model and nonzero terms significant, respects spherical axial region, and handles out-of-range target desirability', () => {
  const design = generateDoeDesign({
    design_type: 'ccd_rotatable',
    factors: CSTR_FACTORS,
    center_points: 3,
    randomize: false,
  });

  // Exact noiseless linear + quadratic surface (msErr ~ 0)
  const runs = design.runs.map((r) => {
    const a = r.coded.A;
    const b = r.coded.B;
    const c = r.coded.C;
    const exact = 80 + 5 * a - 3 * b + 2 * c - 2 * a * a - 2 * b * b - 2 * c * c;
    return { ...r, response: exact };
  });

  const res = analyzeRsmModel({
    factors: CSTR_FACTORS,
    runs,
    model_order: 'quadratic',
    goal: 'maximize',
  });
  assert.equal(res.r_squared, 1);
  assert.ok(res.f_stat > 1000, `Expected high F-stat for perfect-fit RSM, got ${res.f_stat}`);
  assert.equal(res.f_pvalue, 0);
  const termA = res.terms.find((t) => t.term === 'A')!;
  assert.equal(termA.significant, true);
  assert.equal(termA.p_value, 0);

  // Spherical region constraint: ||x|| <= alpha (≈ 1.6818)
  const opt = res.optimization.optimal_coded;
  const norm = Math.sqrt(opt.A * opt.A + opt.B * opt.B + opt.C * opt.C);
  assert.ok(norm <= design.alpha + 0.01, `Expected optimal point inside spherical region ||x|| <= ${design.alpha}, got ${norm}`);

  // Target value above yMaxObs should still yield high desirability when predicted response hits target
  const maxObs = Math.max(...runs.map((r) => r.response!));
  const targetAbove = Number((maxObs + 1.0).toFixed(2));
  const targetRes = analyzeRsmModel({
    factors: CSTR_FACTORS,
    runs,
    model_order: 'quadratic',
    goal: 'target',
    target_value: targetAbove,
  });
  assert.ok(
    targetRes.optimization.desirability > 0.5,
    `Expected positive desirability when target lies above observed max, got ${targetRes.optimization.desirability}`
  );
});

test('DOE ridge optimization converges on rotated interaction surface and flags fractional aliasing_note', () => {
  const twoFactors: DOEFactorSpec[] = [
    { id: 'A', name: 'X1', units: 'u', low: 0, high: 10 },
    { id: 'B', name: 'X2', units: 'u', low: 0, high: 10 },
  ];
  const design = generateDoeDesign({
    design_type: 'ccd_rotatable',
    factors: twoFactors,
    center_points: 3,
    randomize: false,
  });

  // 1. Centered rotated ridge: y = -(x1 + x2)^2 - 0.1*(x1 - x2)^2, global max at (0, 0) with y = 0
  const centeredRuns = design.runs.map((r) => {
    const x1 = r.coded.A;
    const x2 = r.coded.B;
    const y = -Math.pow(x1 + x2, 2) - 0.1 * Math.pow(x1 - x2, 2);
    return { ...r, response: y };
  });
  const centeredRes = analyzeRsmModel({
    factors: twoFactors,
    runs: centeredRuns,
    model_order: 'quadratic',
    goal: 'maximize',
  });
  assert.ok(
    Math.abs(centeredRes.optimization.optimal_coded.A) < 0.02 &&
      Math.abs(centeredRes.optimization.optimal_coded.B) < 0.02,
    `Expected optimum near (0, 0), got (${centeredRes.optimization.optimal_coded.A}, ${centeredRes.optimization.optimal_coded.B})`
  );
  assert.ok(Math.abs(centeredRes.optimization.predicted_response) < 0.01);
  assert.equal(centeredRes.aliasing_note, undefined, 'Full rotatable CCD should not have an aliasing_note');

  // 2. Shifted off-grid rotated ridge: y = -((x1 - 0.48) + (x2 + 0.14))^2 - 0.05*((x1 - 0.48) - (x2 + 0.14))^2
  // Global max at (0.48, -0.14), which requires diagonal polish steps along the steep rotated valley.
  const shiftedRuns = design.runs.map((r) => {
    const u1 = r.coded.A - 0.48;
    const u2 = r.coded.B + 0.14;
    const y = -Math.pow(u1 + u2, 2) - 0.05 * Math.pow(u1 - u2, 2);
    return { ...r, response: y };
  });
  const shiftedRes = analyzeRsmModel({
    factors: twoFactors,
    runs: shiftedRuns,
    model_order: 'quadratic',
    goal: 'maximize',
  });
  assert.ok(
    Math.abs(shiftedRes.optimization.optimal_coded.A - 0.48) < 0.02 &&
      Math.abs(shiftedRes.optimization.optimal_coded.B - -0.14) < 0.02,
    `Expected shifted ridge optimum near (0.48, -0.14), got (${shiftedRes.optimization.optimal_coded.A}, ${shiftedRes.optimization.optimal_coded.B})`
  );

  // 3. Fractional factorial 2^(3-1) should populate aliasing_note
  const fracDesign = generateDoeDesign({
    design_type: 'fractional_factorial',
    factors: CSTR_FACTORS,
    center_points: 3,
    randomize: false,
  });
  const fracSim = simulatePilotResponses({
    factors: CSTR_FACTORS,
    runs: fracDesign.runs,
    noise_std: 0.2,
    seed: 55,
  });
  const fracRes = analyzeRsmModel({
    factors: CSTR_FACTORS,
    runs: fracSim.runs,
    model_order: 'quadratic',
    goal: 'maximize',
  });
  assert.equal(fracRes.model_order, 'linear');
  assert.ok(
    typeof fracRes.aliasing_note === 'string' && /resolution iii|aliased/i.test(fracRes.aliasing_note),
    `Expected aliasing_note on 2^(3-1) fractional factorial, got: ${fracRes.aliasing_note}`
  );
});

