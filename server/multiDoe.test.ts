import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  analyzeMultiResponseRsm,
  computeCompositeDesirability,
  computeIndividualDesirability,
  generateDoeDesign,
  simulateMultiResponsePilot,
} from './doeService.ts';
import type { DOEFactorSpec, MultiResponseSpec } from './types.ts';

const CSTR_FACTORS: DOEFactorSpec[] = [
  { id: 'A', name: 'Reactor Temp', units: 'K', low: 325, high: 355 },
  { id: 'B', name: 'Feed Flow', units: 'L/min', low: 70, high: 130 },
  { id: 'C', name: 'Feed Conc', units: 'mol/L', low: 0.7, high: 1.3 },
];

describe('P1-1: Multi-Response DOE / RSM Derringer-Suich Desirability & Overlaid Contours', () => {
  it('matches hand-calculated Derringer-Suich individual d_i and weighted geometric mean D exactly', () => {
    const specMax: MultiResponseSpec = {
      id: 'y1',
      name: 'Yield',
      units: '%',
      goal: 'maximize',
      lower: 70,
      upper: 90,
      weight: 2.0,
      shape_s: 1.0,
    };
    const specMin: MultiResponseSpec = {
      id: 'y2',
      name: 'Impurity',
      units: '%',
      goal: 'minimize',
      lower: 1,
      upper: 5,
      weight: 1.0,
      shape_s: 2.0,
    };
    const specTarget: MultiResponseSpec = {
      id: 'y3',
      name: 'pH',
      units: '',
      goal: 'target',
      lower: 6.0,
      upper: 8.0,
      target: 7.0,
      weight: 1.0,
      shape_s: 1.0,
      shape_t: 1.0,
    };

    const d1 = computeIndividualDesirability(85, specMax); // (85-70)/(90-70) = 0.75
    const d2 = computeIndividualDesirability(2.0, specMin); // ((5-2)/(5-1))^2 = 0.5625
    const d3 = computeIndividualDesirability(7.5, specTarget); // (8-7.5)/(8-7) = 0.50

    assert.ok(Math.abs(d1 - 0.75) < 1e-12);
    assert.ok(Math.abs(d2 - 0.5625) < 1e-12);
    assert.ok(Math.abs(d3 - 0.5) < 1e-12);

    const expectedD = Math.pow(Math.pow(0.75, 2) * Math.pow(0.5625, 1) * Math.pow(0.5, 1), 1 / 4);
    const actualD = computeCompositeDesirability([d1, d2, d3], [2.0, 1.0, 1.0]);
    assert.ok(Math.abs(actualD - expectedD) < 1e-12, `Expected ${expectedD}, got ${actualD}`);

    // Any zero individual desirability forces composite D = 0 without NaN
    assert.equal(computeCompositeDesirability([0.8, 0, 0.9], [1, 1, 1]), 0);
  });

  it('optimizes 3 competing CSTR responses (Yield, Impurity, Cooling Duty) with valid feasible sweet-spot grid', () => {
    const design = generateDoeDesign({
      design_type: 'ccd_rotatable',
      factors: CSTR_FACTORS,
      center_points: 5,
      randomize: false,
    });
    const sim = simulateMultiResponsePilot({
      factors: CSTR_FACTORS,
      runs: design.runs,
      noise_std: 0.3,
      seed: 216,
    });

    const result = analyzeMultiResponseRsm({
      factors: CSTR_FACTORS,
      runs: sim.runs,
      responses: sim.response_specs,
      model_order: 'quadratic',
      surface_x_factor: 'A',
      surface_y_factor: 'B',
    });

    assert.equal(result.feasible, true);
    assert.equal(result.feasibility_message, null);
    assert.ok(result.composite_desirability > 0.3 && result.composite_desirability <= 1.0);
    assert.equal(result.models.length, 3);
    assert.equal(result.desirability_grid.length, 25);
    assert.equal(result.desirability_grid[0].length, 25);
    assert.ok(result.feasible_fraction > 0);

    // Check composite D matches weighted geometric mean of returned individual d_i
    const dVals = result.models.map((m) => m.individual_desirability);
    const weights = result.models.map((m) => m.weight);
    const recomputedD = computeCompositeDesirability(dVals, weights);
    assert.ok(
      Math.abs(result.composite_desirability - recomputedD) < 1e-3,
      `Composite D mismatch: ${result.composite_desirability} vs ${recomputedD}`
    );

    // Every model must fit well and have finite 95% CIs
    for (const m of result.models) {
      assert.ok(m.r_squared > 0.85, `${m.response_name} R^2 too low: ${m.r_squared}`);
      assert.ok(Number.isFinite(m.ci_low_95) && Number.isFinite(m.ci_high_95));
      assert.ok(m.ci_high_95 >= m.ci_low_95);
    }
  });

  it('cleanly detects infeasible constraints (D = 0, feasible = false, clear message, zero NaNs)', () => {
    const design = generateDoeDesign({
      design_type: 'ccd_rotatable',
      factors: CSTR_FACTORS,
      center_points: 5,
    });
    const sim = simulateMultiResponsePilot({
      factors: CSTR_FACTORS,
      runs: design.runs,
      noise_std: 0.25,
      seed: 216,
    });

    // Impossible simultaneous bounds: require Yield >= 99.5% AND Cooling Duty <= 20 kW
    const impossibleSpecs: MultiResponseSpec[] = [
      {
        id: 'yield_pct',
        name: 'Product Yield',
        units: '%',
        goal: 'maximize',
        lower: 99.5,
        upper: 100,
        weight: 1.0,
      },
      {
        id: 'cooling_duty_kw',
        name: 'Cooling Duty',
        units: 'kW',
        goal: 'minimize',
        lower: 5,
        upper: 20,
        weight: 1.0,
      },
    ];

    const result = analyzeMultiResponseRsm({
      factors: CSTR_FACTORS,
      runs: sim.runs,
      responses: impossibleSpecs,
      model_order: 'quadratic',
    });

    assert.equal(result.feasible, false);
    assert.equal(result.composite_desirability, 0);
    assert.ok(result.feasibility_message && result.feasibility_message.includes('No operating point'));
    assert.equal(result.feasible_fraction, 0);

    // Ensure zero NaNs anywhere in outputs
    for (const row of result.desirability_grid) {
      for (const val of row) assert.ok(Number.isFinite(val));
    }
    for (const m of result.models) {
      assert.ok(Number.isFinite(m.predicted_at_optimum));
      assert.ok(Number.isFinite(m.individual_desirability));
    }
  });

  it('masks spherical CCD corner extrapolation in multi-response desirability_grid and feasible_mask', () => {
    const design = generateDoeDesign({
      design_type: 'ccd_rotatable',
      factors: CSTR_FACTORS,
      center_points: 5,
      randomize: false,
    });
    const sim = simulateMultiResponsePilot({
      factors: CSTR_FACTORS,
      runs: design.runs,
      noise_std: 0.2,
      seed: 216,
    });
    const result = analyzeMultiResponseRsm({
      factors: CSTR_FACTORS,
      runs: sim.runs,
      responses: sim.response_specs,
      model_order: 'quadratic',
      surface_x_factor: 'A',
      surface_y_factor: 'B',
      hold_values: { C: 0 },
    });

    // Corners (±alpha, ±alpha) lie at radius sqrt(2)*alpha > alpha and must be forced infeasible & D=0
    assert.equal(result.feasible_mask[0][0], false);
    assert.equal(result.desirability_grid[0][0], 0);
    assert.equal(result.feasible_mask[24][24], false);
    assert.equal(result.desirability_grid[24][24], 0);
    assert.ok(result.feasible_fraction > 0 && result.feasible_fraction <= 1);
  });
});
