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

test('RSM optimizer solves exact spherical rotatable CCD and Box-Behnken constrained optima without extrapolation', () => {
  // 1. 2-factor rotatable CCD: y = 10 + 3A + 2B, alpha = sqrt(2)
  // Exact optimum on ||x|| <= sqrt(2) is (3, 2)/sqrt(13) * sqrt(2) = (1.1767, 0.7845)
  const twoFactors: DOEFactorSpec[] = [
    { id: 'A', name: 'Temp', units: 'K', low: 310, high: 340 },
    { id: 'B', name: 'Flow', units: 'L/min', low: 80, high: 120 },
  ];
  const ccd2 = generateDoeDesign({
    design_type: 'ccd_rotatable',
    factors: twoFactors,
    center_points: 3,
    randomize: false,
  });
  const ccd2Runs = ccd2.runs.map((r) => ({
    ...r,
    response: 10 + 3 * r.coded.A + 2 * r.coded.B,
  }));
  const res2 = analyzeRsmModel({
    factors: twoFactors,
    runs: ccd2Runs,
    model_order: 'quadratic',
    goal: 'maximize',
  });
  const optA2 = res2.optimization.optimal_coded.A;
  const optB2 = res2.optimization.optimal_coded.B;
  const norm2 = Math.hypot(optA2, optB2);
  assert.ok(Math.abs(optA2 - 1.1767) < 0.015, `Expected A* ≈ 1.177, got ${optA2}`);
  assert.ok(Math.abs(optB2 - 0.7845) < 0.015, `Expected B* ≈ 0.785, got ${optB2}`);
  assert.ok(norm2 <= Math.SQRT2 + 1e-3, `Spherical constraint violated: ||x||=${norm2}`);

  // 2. 3-factor rotatable CCD: y = 50 + 4A + 4B + 4C, alpha = 2^(3/4) ≈ 1.68179
  // Exact optimum is alpha/sqrt(3) * (1, 1, 1) ≈ (0.9710, 0.9710, 0.9710)
  const ccd3 = generateDoeDesign({
    design_type: 'ccd_rotatable',
    factors: CSTR_FACTORS,
    center_points: 3,
    randomize: false,
  });
  const ccd3Runs = ccd3.runs.map((r) => ({
    ...r,
    response: 50 + 4 * r.coded.A + 4 * r.coded.B + 4 * r.coded.C,
  }));
  const res3 = analyzeRsmModel({
    factors: CSTR_FACTORS,
    runs: ccd3Runs,
    model_order: 'quadratic',
    goal: 'maximize',
  });
  const opt3 = [res3.optimization.optimal_coded.A, res3.optimization.optimal_coded.B, res3.optimization.optimal_coded.C];
  const expected3 = Math.pow(8, 0.25) / Math.sqrt(3);
  for (const v of opt3) {
    assert.ok(Math.abs(v - expected3) < 0.015, `Expected ${expected3.toFixed(4)}, got ${v}`);
  }
  const norm3 = Math.hypot(...opt3);
  assert.ok(norm3 <= Math.pow(8, 0.25) + 1e-3, `3D spherical constraint violated: ||x||=${norm3}`);

  // Square terms must report effect === null
  const sqTerms = res3.terms.filter((t) => t.kind === 'square');
  assert.equal(sqTerms.length, 3);
  assert.ok(sqTerms.every((t) => t.effect === null), 'Quadratic square terms must have effect === null');

  // 3. Box-Behnken 3-factor: y = 50 + 4A + 4B + 4C must stay inside ||x|| <= sqrt(2) ∩ [-1, 1]^3
  const bbd = generateDoeDesign({
    design_type: 'box_behnken',
    factors: CSTR_FACTORS,
    center_points: 3,
    randomize: false,
  });
  const bbdRuns = bbd.runs.map((r) => ({
    ...r,
    response: 50 + 4 * r.coded.A + 4 * r.coded.B + 4 * r.coded.C,
  }));
  const resBbd = analyzeRsmModel({
    factors: CSTR_FACTORS,
    runs: bbdRuns,
    model_order: 'quadratic',
    goal: 'maximize',
  });
  const bbdOpt = [
    resBbd.optimization.optimal_coded.A,
    resBbd.optimization.optimal_coded.B,
    resBbd.optimization.optimal_coded.C,
  ];
  const bbdNorm = Math.hypot(...bbdOpt);
  assert.ok(bbdNorm <= Math.SQRT2 + 1e-3, `BBD extrapolated outside sphere ||x||<=sqrt(2): got ${bbdNorm}`);
  assert.ok(bbdOpt.every((v) => Math.abs(v) <= 1.0 + 1e-3), `BBD exceeded [-1,1] box: ${bbdOpt}`);
});

test('Mechanistic CSTR pilot simulator responds physically to natural factor bounds', () => {
  const hotFactors: DOEFactorSpec[] = [
    { id: 'A', name: 'Reactor Temp (TT-101)', units: 'K', low: 320, high: 345 },
    { id: 'B', name: 'Feed Flow (FT-101)', units: 'L/min', low: 80, high: 120 },
    { id: 'C', name: 'Feed Conc (CA_in)', units: 'mol/L', low: 0.9, high: 1.1 },
  ];
  const coldFactors: DOEFactorSpec[] = [
    { id: 'A', name: 'Reactor Temp (TT-101)', units: 'K', low: 275, high: 295 },
    { id: 'B', name: 'Feed Flow (FT-101)', units: 'L/min', low: 80, high: 120 },
    { id: 'C', name: 'Feed Conc (CA_in)', units: 'mol/L', low: 0.9, high: 1.1 },
  ];
  const dHot = generateDoeDesign({ design_type: 'full_factorial', factors: hotFactors, center_points: 2, randomize: false });
  const dCold = generateDoeDesign({ design_type: 'full_factorial', factors: coldFactors, center_points: 2, randomize: false });

  const sHot = simulatePilotResponses({ factors: hotFactors, runs: dHot.runs, noise_std: 0, seed: 10 });
  const sCold = simulatePilotResponses({ factors: coldFactors, runs: dCold.runs, noise_std: 0, seed: 10 });

  const meanHot = sHot.runs.reduce((a, r) => a + (r.response ?? 0), 0) / sHot.runs.length;
  const meanCold = sCold.runs.reduce((a, r) => a + (r.response ?? 0), 0) / sCold.runs.length;
  assert.ok(
    meanHot - meanCold > 20,
    `Expected hot CSTR window (${meanHot.toFixed(1)}%) to have much higher conversion than cold window (${meanCold.toFixed(1)}%)`
  );
});

test('Fractional factorials report Resolution III/IV aliasing_note and spherical CCD masks corner extrapolation', () => {
  // Resolution III: 2^(3-1) fractional factorial
  const frac3 = generateDoeDesign({
    design_type: 'fractional_factorial',
    factors: CSTR_FACTORS,
    center_points: 3,
    randomize: false,
  });
  const sim3 = simulatePilotResponses({ factors: CSTR_FACTORS, runs: frac3.runs, noise_std: 0.2, seed: 11 });
  const res3 = analyzeRsmModel({
    factors: CSTR_FACTORS,
    runs: sim3.runs,
    model_order: 'linear',
  });
  assert.ok(
    res3.aliasing_note && res3.aliasing_note.includes('Resolution III') && res3.aliasing_note.includes('ABC'),
    `Expected Resolution III aliasing note, got: ${res3.aliasing_note}`
  );

  // Resolution IV: 2^(4-1) fractional factorial
  const fourFactors: DOEFactorSpec[] = [
    ...CSTR_FACTORS,
    { id: 'D', name: 'Catalyst Conc', units: 'mol/L', low: 0.5, high: 1.5 },
  ];
  const frac4 = generateDoeDesign({
    design_type: 'fractional_factorial',
    factors: fourFactors,
    center_points: 3,
    randomize: false,
  });
  const sim4 = simulatePilotResponses({ factors: fourFactors, runs: frac4.runs, noise_std: 0.2, seed: 12 });
  const res4 = analyzeRsmModel({
    factors: fourFactors,
    runs: sim4.runs,
    model_order: 'linear',
  });
  assert.ok(
    res4.aliasing_note && res4.aliasing_note.includes('Resolution IV') && res4.aliasing_note.includes('ABCD'),
    `Expected Resolution IV aliasing note, got: ${res4.aliasing_note}`
  );

  // Spherical rotatable CCD surface_z must mask corners outside ||x|| <= alpha
  const ccd = generateDoeDesign({
    design_type: 'ccd_rotatable',
    factors: CSTR_FACTORS,
    center_points: 4,
    randomize: false,
  });
  const simCcd = simulatePilotResponses({ factors: CSTR_FACTORS, runs: ccd.runs, noise_std: 0.2, seed: 13 });
  const resCcd = analyzeRsmModel({
    factors: CSTR_FACTORS,
    runs: simCcd.runs,
    model_order: 'quadratic',
    hold_values: { C: 0 },
  });
  assert.equal(resCcd.surface_z[0][0], null, 'Corner (-alpha, -alpha) of spherical CCD must be masked (null)');
  assert.equal(resCcd.surface_z[24][24], null, 'Corner (+alpha, +alpha) of spherical CCD must be masked (null)');
  assert.ok(Number.isFinite(resCcd.surface_z[12][12]), 'Center (0, 0) of spherical CCD must be finite');
});

