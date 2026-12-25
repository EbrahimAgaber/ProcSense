import test from 'node:test';
import assert from 'node:assert/strict';
import { buildUploadResponse, cleanTable, loadCsvFromFile, parseCsvBuffer } from './dataService.ts';
import { RbfKernelSvmClassifier } from './classifiers.ts';
import {
  computePcaContributions,
  fitPcaMonitoring,
  runNoiseStressTest,
  splitIndices,
  trainSupervisedFdd,
} from './fddService.ts';
import { lttbIndices } from '../frontend/src/utils/lttb.ts';
import { fInv, jacobiEigenSymmetric, normInv, SeededRandom } from './mathStats.ts';
import { SAMPLE_DATA_PATH, store } from './store.ts';

test('statistical quantiles match standard tables', () => {
  assert.ok(Math.abs(normInv(0.975) - 1.959964) < 1e-4);
  assert.ok(Math.abs(normInv(0.99) - 2.326348) < 1e-4);
  // F(0.95, 3, 20) ≈ 3.0984
  assert.ok(Math.abs(fInv(0.95, 3, 20) - 3.0984) < 1e-2);
});

test('jacobi eigendecomposition recovers exact eigenvalues of symmetric matrix', () => {
  const mat = [
    [4, 1],
    [1, 3],
  ];
  const { eigenvalues } = jacobiEigenSymmetric(mat);
  assert.ok(Math.abs(eigenvalues[0] - 4.618034) < 1e-5);
  assert.ok(Math.abs(eigenvalues[1] - 2.381966) < 1e-5);
});

test('CSV parsing and cleaning handle missing values', () => {
  const table = parseCsvBuffer('a,b,label\n1,10,Normal\n,20,Normal\n3,,Fault\n');
  assert.equal(table.rows.length, 3);
  assert.equal(table.rows[1].a, null);

  const cleanedMean = cleanTable(table, 'mean');
  assert.equal(cleanedMean.rows[1].a, 2);
  assert.equal(cleanedMean.rows[2].b, 15);

  const cleanedDrop = cleanTable(table, 'drop');
  assert.equal(cleanedDrop.rows.length, 1);
});

test('Regenerated CSTR benchmark satisfies physical steady-state and fault-signature invariants', () => {
  const table = loadCsvFromFile(SAMPLE_DATA_PATH);
  assert.equal(table.rows.length, 1500);

  const normalRows = table.rows.filter((r) => r.fault_label === 'Normal');
  assert.ok(normalRows.length >= 650, `Expected substantial Normal baseline, got ${normalRows.length}`);

  // Verify 0.0% Normal alarm rate against default P&ID limits
  const limits: Record<string, [number, number]> = {
    'TT-101': [300, 355],
    'TT-102': [290, 345],
    'LT-101': [45, 75],
    'FT-101': [70, 130],
    'FT-102': [40, 140],
    'PT-101': [1.0, 4.0],
    'AT-101': [0.1, 0.7],
  };

  let normalAlarmRows = 0;
  for (const r of normalRows) {
    let alarmed = false;
    for (const [col, [lo, hi]] of Object.entries(limits)) {
      const val = Number(r[col]);
      if (val < lo || val > hi) alarmed = true;
    }
    if (alarmed) normalAlarmRows++;
  }
  assert.equal(normalAlarmRows, 0, `Expected 0% Normal false-alarm rate, got ${normalAlarmRows}/${normalRows.length}`);

  // Cooling_Valve_Stuck must heat reactor (TT-101 > 353 K) while FT-102 drops < 65 & TC-101.OP rises > 75%
  const stuckRows = table.rows.filter((r) => r.fault_label === 'Cooling_Valve_Stuck');
  assert.ok(stuckRows.length >= 100);
  const maxStuckT = Math.max(...stuckRows.map((r) => Number(r['TT-101'])));
  const minStuckFt = Math.min(...stuckRows.map((r) => Number(r['FT-102'])));
  const maxStuckOp = Math.max(...stuckRows.map((r) => Number(r['TC-101.OP'])));
  assert.ok(maxStuckT > 353, `Cooling_Valve_Stuck should heat TT-101 > 353K, got ${maxStuckT}`);
  assert.ok(minStuckFt < 65, `Cooling_Valve_Stuck should reduce FT-102 < 65, got ${minStuckFt}`);
  assert.ok(maxStuckOp > 75, `Cooling_Valve_Stuck should saturate TC-101.OP > 75%, got ${maxStuckOp}`);

  // Jacket_Fouling should reduce jacket exit temperature (TT-102 < 312 K) while coolant flow FT-102 climbs > 110
  const foulRows = table.rows.filter((r) => r.fault_label === 'Jacket_Fouling');
  assert.ok(foulRows.length >= 100);
  const minFoulTj = Math.min(...foulRows.map((r) => Number(r['TT-102'])));
  const maxFoulFt = Math.max(...foulRows.map((r) => Number(r['FT-102'])));
  assert.ok(minFoulTj < 312, `Jacket_Fouling should drop TT-102 < 312K, got ${minFoulTj}`);
  assert.ok(maxFoulFt > 110, `Jacket_Fouling should increase FT-102 > 110, got ${maxFoulFt}`);
});

test('True RBF Kernel SVM separates non-linear concentric rings that linear models cannot', () => {
  const rng = new SeededRandom(1337);
  const X: number[][] = [];
  const y: number[] = [];
  for (let i = 0; i < 120; i++) {
    const theta = rng.next() * 2 * Math.PI;
    const isOuter = i >= 60;
    const r = (isOuter ? 2.4 : 0.6) + rng.normal(0, 0.15);
    X.push([r * Math.cos(theta), r * Math.sin(theta)]);
    y.push(isOuter ? 1 : 0);
  }
  const svm = new RbfKernelSvmClassifier(2, { regC: 5.0, seed: 42 });
  svm.fit(X, y);
  assert.ok(svm.description.includes('RBF Kernel'));
  assert.ok((svm.supportVectorCount ?? 0) > 0, 'Expected positive support vector count');

  const preds = svm.predictBatch(X);
  let correct = 0;
  for (let i = 0; i < y.length; i++) {
    if (preds[i] === y[i]) correct++;
  }
  const acc = correct / y.length;
  assert.ok(acc >= 0.95, `RBF Kernel SVM must separate concentric rings (>= 0.95), got ${acc}`);
});

test('sample CSTR dataset runs PCA (gated contributions), global chronological FDD, and test-blind noise stress-test', () => {
  const table = loadCsvFromFile(SAMPLE_DATA_PATH);
  const entry = store.putDataset('cstr_fault_dataset_ready.csv', table, 'sample_cstr_v1');
  const uploadRes = buildUploadResponse(entry.datasetId, entry.filename, entry.table);

  assert.equal(uploadRes.rows, 1500);
  assert.ok(uploadRes.cols >= 10);

  const features = ['TT-101', 'TT-102', 'LT-101', 'FT-101', 'FT-102', 'PT-101', 'AT-101', 'TC-101.OP', 'LC-101.OP'];

  // 1. PCA monitoring & gated contributions
  const pcaRes = fitPcaMonitoring({
    dataset_id: 'sample_cstr_v1',
    feature_columns: features,
    label_column: 'fault_label',
    normal_label: 'Normal',
    variance_threshold: 0.9,
    confidence: 0.99,
  });

  assert.ok(pcaRes.n_components >= 1 && pcaRes.n_components < features.length);
  assert.equal(pcaRes.t2_values.length, uploadRes.rows);
  assert.equal(pcaRes.spe_values.length, uploadRes.rows);
  assert.ok((pcaRes.detection_rate_fault ?? 0) > 0.7, 'PCA should strongly detect CSTR faults');

  const normalContrib = computePcaContributions(pcaRes.model_id, 0);
  assert.equal(normalContrib.is_alarmed, false, 'Normal row 0 must not be alarmed in PCA');
  assert.equal(normalContrib.root_cause_sensor, null, 'Normal row 0 must not report a fault root cause');

  const faultRowIdx = table.rows.findIndex((r, idx) => idx > 200 && r.fault_label === 'Cooling_Valve_Stuck') + 20;
  const faultContrib = computePcaContributions(pcaRes.model_id, faultRowIdx);
  assert.equal(faultContrib.is_alarmed, true, 'Faulted row must be alarmed in PCA');
  assert.ok(faultContrib.root_cause_sensor !== null && features.includes(faultContrib.root_cause_sensor));

  // 2. Supervised FDD (all 3 classifiers) with true global chronological split
  for (const modelType of ['random_forest', 'xgboost', 'svm'] as const) {
    const chronoRes = trainSupervisedFdd({
      dataset_id: 'sample_cstr_v1',
      feature_columns: features,
      label_column: 'fault_label',
      normal_label: 'Normal',
      model_type: modelType,
      split_strategy: 'chronological',
      test_size: 0.3,
      alarm_limits: [
        { column: 'TT-101', tag_id: 'TT-101', lo: 300, hi: 355 },
        { column: 'LT-101', tag_id: 'LT-101', lo: 45, hi: 75 },
      ],
    });
    assert.equal(chronoRes.effective_split_mode, 'global_chronological');
    assert.ok(chronoRes.accuracy > 0.75, `${modelType} chronological accuracy should be > 0.75, got ${chronoRes.accuracy}`);
    assert.equal(chronoRes.is_test.length, uploadRes.rows);

    // Strictly zero train indices >= any test index
    const maxTrainIdx = Math.max(
      ...chronoRes.is_test.map((t, i) => (t ? -1 : i))
    );
    const minTestIdx = Math.min(
      ...chronoRes.is_test.map((t, i) => (t ? i : Infinity))
    );
    assert.ok(maxTrainIdx < minTestIdx, `Global chronological split violated: maxTrain=${maxTrainIdx}, minTest=${minTestIdx}`);

    // Out-of-sample detection delays only
    assert.ok(chronoRes.detection_delays.length > 0, 'Expected held-out test fault episodes');
    assert.ok(
      chronoRes.detection_delays.every((d) => d.evaluation_scope === 'test_only'),
      'Detection delays must be evaluated strictly on held-out test episodes'
    );

    if (modelType === 'svm') {
      assert.ok((chronoRes.model_description ?? '').includes('RBF Kernel'));
    }

    const stratRes = trainSupervisedFdd({
      dataset_id: 'sample_cstr_v1',
      feature_columns: features,
      label_column: 'fault_label',
      normal_label: 'Normal',
      model_type: modelType,
      split_strategy: 'stratified',
      test_size: 0.3,
    });
    assert.equal(stratRes.effective_split_mode, 'block_stratified');
    assert.ok(stratRes.accuracy > 0.8, `${modelType} block-stratified accuracy should be > 0.8, got ${stratRes.accuracy}`);
  }

  // 3. Test-blind Sim-to-Real Noise Stress-Test (zero leakage from target noise_multiplier)
  const noiseConfigs = [
    { column: 'TT-101', instrument_class: 'TT' as const, sigma: 1.5 },
    { column: 'FT-101', instrument_class: 'FT' as const, sigma: 2.0 },
    { column: 'LT-101', instrument_class: 'LT' as const, sigma: 1.0 },
  ];
  const stressLow = runNoiseStressTest({
    dataset_id: 'sample_cstr_v1',
    feature_columns: features,
    label_column: 'fault_label',
    normal_label: 'Normal',
    model_type: 'random_forest',
    split_strategy: 'chronological',
    test_size: 0.3,
    noise_configs: noiseConfigs,
    noise_multiplier: 1.0,
    augmentation_copies: 2,
  });
  const stressHigh = runNoiseStressTest({
    dataset_id: 'sample_cstr_v1',
    feature_columns: features,
    label_column: 'fault_label',
    normal_label: 'Normal',
    model_type: 'random_forest',
    split_strategy: 'chronological',
    test_size: 0.3,
    noise_configs: noiseConfigs,
    noise_multiplier: 3.0,
    augmentation_copies: 2,
  });

  assert.equal(stressLow.sweep_multipliers.length, 7);
  assert.ok(stressLow.augmented_on_clean.accuracy > 0.7);
  assert.equal(
    stressLow.augmented_on_clean.accuracy,
    stressHigh.augmented_on_clean.accuracy,
    'Augmented model must be test-blind: augmented_on_clean accuracy must not depend on test noise_multiplier'
  );
  assert.equal(
    stressLow.clean_on_clean.accuracy,
    stressHigh.clean_on_clean.accuracy,
    'Clean model on clean test must be identical across target noise multipliers'
  );
});

test('Supervised FDD returns null FAR/MDR and warning when normal_label is absent', () => {
  const csv = [
    'x1,x2,cls',
    ...Array.from({ length: 40 }, (_, i) => `${i < 20 ? 1 : 10},${i < 20 ? 2 : 20},${i < 20 ? 'FaultA' : 'FaultB'}`),
  ].join('\n');
  const table = parseCsvBuffer(csv);
  store.putDataset('no_normal.csv', table, 'ds_no_normal');
  const res = trainSupervisedFdd({
    dataset_id: 'ds_no_normal',
    feature_columns: ['x1', 'x2'],
    label_column: 'cls',
    normal_label: 'Normal',
    model_type: 'random_forest',
    split_strategy: 'stratified',
    test_size: 0.3,
  });
  assert.equal(res.far, null);
  assert.equal(res.mdr, null);
  assert.ok(typeof res.split_warning === 'string' && res.split_warning.length > 0);
});

test('LTTB skips NaN/Infinity cleanly without fabricating downward zero spikes and block_stratified enforces multi-sample embargo', () => {
  // Constant 350 K signal with embedded NaN/Infinity gaps
  const y = Array.from({ length: 5000 }, (_, i) => (i === 1000 || i === 2500 ? Number.NaN : i === 3000 ? Infinity : 350 + Math.sin(i * 0.01)));
  const idx = lttbIndices(y, 500);
  assert.equal(idx.length, 500);
  assert.ok(idx.every((i) => Number.isFinite(y[i])), 'LTTB must never select NaN or Infinity indices');
  assert.ok(!idx.includes(1000) && !idx.includes(2500) && !idx.includes(3000));

  // Verify block_stratified leaves a multi-sample gap (>= 2) between adjacent train & test blocks
  const ySeries = Array.from({ length: 300 }, (_, i) => (i < 150 ? 0 : 1));
  const split = splitIndices(ySeries, 2, 'stratified', 0.3, 42);
  const trainSet = new Set(split.trainIdx);
  let adjacentCount = 0;
  for (const te of split.testIdx) {
    if (trainSet.has(te - 1) || trainSet.has(te + 1)) adjacentCount++;
  }
  assert.equal(adjacentCount, 0, 'block_stratified must not place adjacent t±1 samples across train/test');
});

