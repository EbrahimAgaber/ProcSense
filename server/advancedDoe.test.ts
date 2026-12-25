import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeRsmModel, generateDoeDesign } from './doeService.ts';
import type { DOEFactorSpec } from './types.ts';

function makeFactors(k: number): DOEFactorSpec[] {
  const ids = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  return Array.from({ length: k }, (_, i) => ({
    id: ids[i],
    name: `Factor ${ids[i]}`,
    units: 'u',
    low: 10,
    high: 20,
  }));
}

test('Phase 2 DOE: 6-factor Definitive Screening Design (DSD) has orthogonal main effects & zero linear-quadratic aliasing', () => {
  const factors = makeFactors(6);
  const res = generateDoeDesign({
    design_type: 'definitive_screening',
    factors,
    center_points: 2,
    randomize: false,
  });

  // 2*6 + 2 center = 14 runs
  assert.equal(res.runs.length, 14);
  assert.equal(res.supports_quadratic, true);

  // Verify orthogonality: X_i^T X_j = 0 for all i != j, and X_i^T (X_j * X_l) = 0 (fold-over guarantee!)
  for (let i = 0; i < 6; i++) {
    const xi = res.runs.map((r) => r.coded[factors[i].id]);
    for (let j = i + 1; j < 6; j++) {
      const xj = res.runs.map((r) => r.coded[factors[j].id]);
      const dot = xi.reduce((s, v, idx) => s + v * xj[idx], 0);
      assert.ok(Math.abs(dot) < 1e-9, `DSD columns ${i},${j} must be orthogonal (dot=${dot})`);
      const dotQuad = xi.reduce((s, v, idx) => s + v * (xj[idx] * xj[idx]), 0);
      assert.ok(Math.abs(dotQuad) < 1e-9, `DSD main effect ${i} must be orthogonal to quadratic ${j}^2`);
    }
  }
});

test('Phase 2 DOE: 8-factor Plackett-Burman screening recovers active main effects cleanly', () => {
  const factors = makeFactors(8);
  const design = generateDoeDesign({
    design_type: 'plackett_burman',
    factors,
    center_points: 2,
    randomize: false,
  });
  assert.equal(design.runs.length, 14); // 12 PB + 2 center

  // True model: y = 50 + 8*A - 6*D + 4*H (all other 5 factors inert)
  const populated = design.runs.map((r) => ({
    ...r,
    response: 50 + 8 * r.coded.A - 6 * r.coded.D + 4 * r.coded.H,
  }));
  const fit = analyzeRsmModel({
    factors,
    runs: populated,
    model_order: 'linear',
    goal: 'maximize',
  });
  assert.ok(fit.r_squared > 0.9999);
  const termA = fit.terms.find((t) => t.term === 'A');
  const termD = fit.terms.find((t) => t.term === 'D');
  const termH = fit.terms.find((t) => t.term === 'H');
  assert.ok(termA && Math.abs(termA.coef - 8) < 1e-3);
  assert.ok(termD && Math.abs(termD.coef + 6) < 1e-3);
  assert.ok(termH && Math.abs(termH.coef - 4) < 1e-3);
});

test('Phase 2 DOE: Simplex-Centroid Mixture Design sums to 1.0 on every blend & Categorical + Blocking metadata populate cleanly', () => {
  const mixFactors: DOEFactorSpec[] = [
    { id: 'A', name: 'Solvent A', units: 'frac', low: 0, high: 1 },
    { id: 'B', name: 'Solvent B', units: 'frac', low: 0, high: 1 },
    { id: 'C', name: 'Solvent C', units: 'frac', low: 0, high: 1 },
  ];
  const mix = generateDoeDesign({
    design_type: 'mixture_simplex',
    factors: mixFactors,
    center_points: 3,
  });
  assert.equal(mix.runs.length, 12); // 3 vertices + 3 binary + 3 axial check + 3 centroids
  for (const r of mix.runs) {
    const sum = r.coded.A + r.coded.B + r.coded.C;
    assert.ok(Math.abs(sum - 1.0) < 1e-3, `Mixture blend must sum to 1.0, got ${sum}`);
  }

  // Categorical factor + 2 Blocks
  const catFactors: DOEFactorSpec[] = [
    { id: 'A', name: 'Temperature', units: 'K', low: 320, high: 360 },
    { id: 'B', name: 'Catalyst Vendor', units: '', low: -1, high: 1, type: 'categorical', levels: ['Vendor_X', 'Vendor_Y'] },
    { id: 'C', name: 'Feed Flow', units: 'L/min', low: 80, high: 120 },
  ];
  const catDesign = generateDoeDesign({
    design_type: 'full_factorial',
    factors: catFactors,
    center_points: 2,
    blocks: 2,
  });
  assert.equal(catDesign.runs.length, 10);
  assert.ok(catDesign.runs.every((r) => r.block === 1 || r.block === 2));
  assert.ok(catDesign.runs.every((r) => r.categorical?.B === 'Vendor_X' || r.categorical?.B === 'Vendor_Y'));
});

test('Phase 2 DOE: Simplex Mixture RSM fits Scheffé canonical model without intercept and optimizes strictly on the simplex', () => {
  const mixFactors: DOEFactorSpec[] = [
    { id: 'A', name: 'Solvent A', units: 'frac', low: 0, high: 1 },
    { id: 'B', name: 'Solvent B', units: 'frac', low: 0, high: 1 },
    { id: 'C', name: 'Solvent C', units: 'frac', low: 0, high: 1 },
  ];
  const mix = generateDoeDesign({
    design_type: 'mixture_simplex',
    factors: mixFactors,
    center_points: 3,
    randomize: false,
  });

  // True quadratic Scheffé polynomial with strong A*B synergy:
  // y = 60*A + 70*B + 65*C + 80*A*B + 10*A*C + 10*B*C
  // Analytical maximum on simplex: C = 0, A = 7/16 = 0.4375, B = 9/16 = 0.5625 -> y* = 85.3125
  const populated = mix.runs.map((r) => {
    const a = r.coded.A;
    const b = r.coded.B;
    const c = r.coded.C;
    return {
      ...r,
      response: 60 * a + 70 * b + 65 * c + 80 * a * b + 10 * a * c + 10 * b * c,
    };
  });

  const fit = analyzeRsmModel({
    factors: mixFactors,
    runs: populated,
    model_order: 'quadratic',
    goal: 'maximize',
  });

  assert.equal(fit.terms.find((t) => t.kind === 'intercept'), undefined, 'Scheffé model must omit intercept');
  assert.ok(fit.r_squared > 0.9999, `Expected R² > 0.9999, got ${fit.r_squared}`);
  const coefA = fit.terms.find((t) => t.term === 'A')?.coef ?? 0;
  const coefB = fit.terms.find((t) => t.term === 'B')?.coef ?? 0;
  const coefC = fit.terms.find((t) => t.term === 'C')?.coef ?? 0;
  const coefAB = fit.terms.find((t) => t.term === 'A·B')?.coef ?? 0;
  assert.ok(Math.abs(coefA - 60) < 0.1, `Expected b_A ≈ 60, got ${coefA}`);
  assert.ok(Math.abs(coefB - 70) < 0.1, `Expected b_B ≈ 70, got ${coefB}`);
  assert.ok(Math.abs(coefC - 65) < 0.1, `Expected b_C ≈ 65, got ${coefC}`);
  assert.ok(Math.abs(coefAB - 80) < 0.2, `Expected b_AB ≈ 80, got ${coefAB}`);

  const opt = fit.optimization.optimal_coded;
  const optSum = opt.A + opt.B + opt.C;
  assert.ok(opt.A >= -1e-3 && opt.B >= -1e-3 && opt.C >= -1e-3, 'Mixture optimum must be non-negative');
  assert.ok(Math.abs(optSum - 1.0) < 0.005, `Mixture optimum must sum to 1.0, got ${optSum}`);
  assert.ok(Math.abs(opt.A - 0.4375) < 0.02, `Expected optimal A ≈ 0.4375, got ${opt.A}`);
  assert.ok(Math.abs(opt.B - 0.5625) < 0.02, `Expected optimal B ≈ 0.5625, got ${opt.B}`);
  assert.ok(Math.abs(fit.optimization.predicted_response - 85.3125) < 0.2);
});
