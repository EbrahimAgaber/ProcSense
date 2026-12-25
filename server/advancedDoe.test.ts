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
