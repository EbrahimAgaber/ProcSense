import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fitPcaMonitoring } from './fddService.ts';
import { SeededRandom } from './mathStats.ts';
import {
  buildProvenanceStamp,
  hashCanonicalObject,
  PROCSENSE_SOFTWARE_VERSION,
  sha256Hex,
} from './provenance.ts';
import { computeCapability, computeSpcChart } from './statsService.ts';
import { store } from './store.ts';
import type { TabularDataset } from './types.ts';

describe('Sprint 2: Provenance Hashing, ACF(1) Warnings, CUSUM Reset & PCA On-Delay Persistence', () => {
  it('produces deterministic, key-order-invariant canonical SHA-256 hashes and provenance stamps', () => {
    const h1 = sha256Hex('ProcSense-CSTR-Dataset');
    assert.equal(h1.length, 64);
    assert.equal(h1, sha256Hex(Buffer.from('ProcSense-CSTR-Dataset', 'utf8')));

    // Nested objects with permuted key orders must hash identically
    const objA = {
      z: 1,
      a: { y: [1, 2, 3], x: 'hello' },
      m: true,
      skip: undefined,
    };
    const objB = {
      m: true,
      a: { x: 'hello', y: [1, 2, 3] },
      z: 1,
    };
    const hashA = hashCanonicalObject(objA);
    const hashB = hashCanonicalObject(objB);
    assert.equal(hashA, hashB);
    assert.equal(hashA.length, 64);

    // Changing a value must change the hash
    const hashC = hashCanonicalObject({ ...objB, z: 2 });
    assert.notEqual(hashA, hashC);

    const stamp = buildProvenanceStamp({
      datasetId: 'ds_cstr_01',
      datasetHash: h1,
      algorithm: 'dpca_monitoring',
      params: objA,
    });
    assert.equal(stamp.algorithm, 'dpca_monitoring');
    assert.equal(stamp.dataset_id, 'ds_cstr_01');
    assert.equal(stamp.dataset_sha256, h1);
    assert.equal(stamp.params_sha256, hashB);
    assert.equal(stamp.software_version, PROCSENSE_SOFTWARE_VERSION);
    assert.ok(!Number.isNaN(Date.parse(stamp.timestamp_utc)));
  });

  it('computes lag-1 autocorrelation (acf1) and triggers autocorrelation_warning on AR(1) data vs white noise', () => {
    const rng = new SeededRandom(2026);
    const n = 250;
    const arVals: number[] = [];
    const wnVals: number[] = [];
    let x = 0;
    for (let i = 0; i < n; i++) {
      x = 0.85 * x + rng.normal(0, Math.sqrt(1 - 0.85 * 0.85));
      arVals.push(100 + x);
      wnVals.push(100 + rng.normal(0, 1));
    }
    const ts = Array.from({ length: n }, (_, i) => i);

    // SPC on strongly autocorrelated AR(1) data
    const spcAr = computeSpcChart({
      column: 'TT-101',
      values: arVals,
      timestamps: ts,
      rowIndices: ts,
      chartType: 'imr',
    });
    assert.ok((spcAr.acf1 ?? 0) > 0.65, `Expected AR(1) acf1 > 0.65, got ${spcAr.acf1}`);
    assert.ok(
      typeof spcAr.autocorrelation_warning === 'string' &&
        spcAr.autocorrelation_warning.includes('ACF(1)'),
      'Expected autocorrelation_warning for AR(1) SPC series'
    );

    // SPC on i.i.d. white noise
    const spcWn = computeSpcChart({
      column: 'NOISE',
      values: wnVals,
      timestamps: ts,
      rowIndices: ts,
      chartType: 'imr',
    });
    assert.ok(Math.abs(spcWn.acf1 ?? 1) < 0.25, `Expected white noise |acf1| < 0.25, got ${spcWn.acf1}`);
    assert.equal(spcWn.autocorrelation_warning, undefined);

    // Capability on AR(1) vs white noise
    const capAr = computeCapability({
      column: 'TT-101',
      values: arVals,
      lsl: 95,
      usl: 105,
      rowIndices: ts,
    });
    assert.ok((capAr.acf1 ?? 0) > 0.65);
    assert.ok(typeof capAr.autocorrelation_warning === 'string');

    const capWn = computeCapability({
      column: 'NOISE',
      values: wnVals,
      lsl: 95,
      usl: 105,
      rowIndices: ts,
    });
    assert.ok(Math.abs(capWn.acf1 ?? 1) < 0.25);
    assert.equal(capWn.autocorrelation_warning, undefined);
  });

  it('CUSUM cusum_reset_after_signal resets cleanly after a transient upset instead of staying latched OOC', () => {
    const rng = new SeededRandom(909);
    const n = 120;
    const values: number[] = [];
    const ts: number[] = [];
    const baselineMask: boolean[] = [];

    for (let i = 0; i < n; i++) {
      // Transient +4 sigma upset on rows [50..59], then clean return to nominal baseline [60..119]
      const shift = i >= 50 && i < 60 ? 4.0 : 0.0;
      const noise = i >= 60 ? rng.normal(0, 0.2) : rng.normal(0, 0.5);
      values.push(50 + shift + noise);
      ts.push(i);
      baselineMask.push(i < 45);
    }

    const latched = computeSpcChart({
      column: 'PT-101',
      values,
      timestamps: ts,
      rowIndices: ts,
      baselineMask,
      chartType: 'cusum',
      cusumK: 0.5,
      cusumH: 5.0,
      cusum_reset_after_signal: false,
    });

    const reset = computeSpcChart({
      column: 'PT-101',
      values,
      timestamps: ts,
      rowIndices: ts,
      baselineMask,
      chartType: 'cusum',
      cusumK: 0.5,
      cusumH: 5.0,
      cusum_reset_after_signal: true,
    });

    // Latched CUSUM remains OOC well into the recovered tail [70..119]
    const latchedPostOoc = latched.primary_chart.ooc_mask.slice(70).filter(Boolean).length;
    const resetPostOoc = reset.primary_chart.ooc_mask.slice(70).filter(Boolean).length;

    assert.ok(latchedPostOoc > 10, `Expected latched CUSUM to stay OOC after upset, got ${latchedPostOoc}`);
    assert.equal(resetPostOoc, 0, `Expected reset CUSUM to recover to 0 OOC post-upset, got ${resetPostOoc}`);
    assert.ok(reset.ooc_count >= 1 && reset.ooc_count < latched.ooc_count);

    // FIR head-start starts at +H/2 so first-sample sensitivity is strictly higher than standard CUSUM
    const fir = computeSpcChart({
      column: 'PT-101',
      values,
      timestamps: ts,
      rowIndices: ts,
      baselineMask,
      chartType: 'cusum',
      cusumK: 0.5,
      cusumH: 5.0,
      cusum_fir: true,
    });
    assert.ok(
      fir.primary_chart.values[0] > latched.primary_chart.values[0],
      'FIR CUSUM must start with a positive head-start H/2'
    );
  });

  it('PCA alarmPersistenceSteps=3 suppresses isolated 1-2 sample spikes while triggering on sustained 3+ sample faults', () => {
    const rng = new SeededRandom(31415);
    const nBase = 100;
    const rows: Record<string, number | string>[] = [];

    for (let i = 0; i < 140; i++) {
      const z1 = rng.normal(0, 1);
      const z2 = rng.normal(0, 1);
      let x1 = z1;
      let x2 = 0.8 * z1 + 0.6 * z2;
      let x3 = -0.5 * z1 + 0.8 * z2;
      let label = 'Normal';

      // Isolated 1-sample spike at row 105
      if (i === 105) {
        x3 += 12.0;
        label = 'Spike_1';
      }
      // Isolated 2-sample spike at rows 112..113
      if (i === 112 || i === 113) {
        x3 += 12.0;
        label = 'Spike_2';
      }
      // Sustained 5-sample fault at rows 125..129
      if (i >= 125 && i <= 129) {
        x3 += 12.0;
        label = 'Sustained_Fault';
      }

      rows.push({ t: i, x1, x2, x3, fault_label: label });
    }

    const table: TabularDataset = {
      columns: ['t', 'x1', 'x2', 'x3', 'fault_label'],
      rows,
    };
    const sessionId = 'sess_persist_test';
    const entry = store.putDataset('persist_pca.csv', table, 'ds_persist', sessionId);

    try {
      const rawRes = fitPcaMonitoring(
        {
          dataset_id: entry.datasetId,
          feature_columns: ['x1', 'x2', 'x3'],
          baseline_start_row: 0,
          baseline_end_row: nBase - 1,
          n_components: 2,
          confidence: 0.99,
          alarmPersistenceSteps: 1,
        },
        sessionId
      );

      const persistRes = fitPcaMonitoring(
        {
          dataset_id: entry.datasetId,
          feature_columns: ['x1', 'x2', 'x3'],
          baseline_start_row: 0,
          baseline_end_row: nBase - 1,
          n_components: 2,
          confidence: 0.99,
          alarmPersistenceSteps: 3,
        },
        sessionId
      );

      // Raw (persistence=1) fires on 1-sample and 2-sample spikes
      assert.equal(rawRes.spe_alarms[105], true);
      assert.equal(rawRes.spe_alarms[112], true);
      assert.equal(rawRes.spe_alarms[113], true);

      // Persistence=3 suppresses 1-sample (105) and 2-sample (112..113) spikes completely
      assert.equal(persistRes.spe_alarms[105], false);
      assert.equal(persistRes.t2_alarms[105], false);
      assert.equal(persistRes.spe_alarms[112], false);
      assert.equal(persistRes.spe_alarms[113], false);

      // Sustained 5-sample fault (125..129) stays quiet on 125..126, then triggers on 127..129
      assert.equal(persistRes.spe_alarms[125], false);
      assert.equal(persistRes.spe_alarms[126], false);
      assert.equal(persistRes.spe_alarms[127], true);
      assert.equal(persistRes.spe_alarms[128], true);
      assert.equal(persistRes.spe_alarms[129], true);
    } finally {
      store.clearSession(sessionId);
    }
  });
});
