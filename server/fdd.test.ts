import test from 'node:test';
import assert from 'node:assert/strict';
import { buildUploadResponse, cleanTable, loadCsvFromFile, parseCsvBuffer } from './dataService.ts';
import {
  computePcaContributions,
  fitPcaMonitoring,
  runNoiseStressTest,
  trainSupervisedFdd,
} from './fddService.ts';
import { fInv, invertMatrix, jacobiEigenSymmetric, normInv, tCritical } from './mathStats.ts';
import { SAMPLE_DATA_PATH, store } from './store.ts';

test('statistical quantiles match standard tables and stay finite at boundary probabilities', () => {
  assert.ok(Math.abs(normInv(0.975) - 1.959964) < 1e-4);
  assert.ok(Math.abs(normInv(0.99) - 2.326348) < 1e-4);
  // F(0.95, 3, 20) ≈ 3.0984
  assert.ok(Math.abs(fInv(0.95, 3, 20) - 3.0984) < 1e-2);

  // Guard p <= 0 and p >= 1 so quantiles never return Infinity or NaN
  for (const badP of [-0.5, 0, 1, 1.5, Number.NaN]) {
    assert.ok(Number.isFinite(normInv(badP)), `normInv(${badP}) must be finite`);
    assert.ok(Number.isFinite(fInv(badP, 3, 20)), `fInv(${badP}) must be finite`);
    assert.ok(Number.isFinite(tCritical(badP, 20)), `tCritical(${badP}) must be finite`);
  }
});

test('invertMatrix throws clear error on singular or rank-deficient matrices', () => {
  const singular = [
    [1, 2, 3],
    [2, 4, 6],
    [1, 1, 1],
  ];
  assert.throws(() => invertMatrix(singular), /Matrix is singular or rank-deficient/);
});

test('jacobi eigendecomposition recovers exact eigenvalues of symmetric matrix', () => {
  const mat = [
    [4, 1],
    [1, 3],
  ];
  const { eigenvalues } = jacobiEigenSymmetric(mat);
  // eigenvalues of [[4,1],[1,3]] are (7 ± sqrt(5))/2 ≈ 4.618034, 2.381966
  assert.ok(Math.abs(eigenvalues[0] - 4.618034) < 1e-5);
  assert.ok(Math.abs(eigenvalues[1] - 2.381966) < 1e-5);

  // Larger 10x10 diagonal-dominant symmetric matrix trace preservation
  const p = 10;
  const big: number[][] = Array.from({ length: p }, (_, i) =>
    Array.from({ length: p }, (__, j) => (i === j ? i + 2 : 0.1 / (1 + Math.abs(i - j))))
  );
  const res = jacobiEigenSymmetric(big);
  const traceMat = big.reduce((s, row, i) => s + row[i], 0);
  const traceEig = res.eigenvalues.reduce((s, v) => s + v, 0);
  assert.ok(Math.abs(traceMat - traceEig) < 1e-6, 'Cyclic Jacobi should preserve matrix trace');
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

test('PCA rejects invalid confidence values and handles zero-variance baseline sensors safely', () => {
  const rows = [];
  for (let i = 0; i < 60; i++) {
    const isFault = i >= 40;
    rows.push({
      t: i,
      s1: (i % 5) * 0.4 + 10 + (isFault ? 5 : 0),
      s2: (i % 7) * 0.3 + 20,
      const_sensor: isFault ? 500 : 100, // zero variance during baseline
      fault_label: isFault ? 'FaultA' : 'Normal',
    });
  }
  store.putDataset('pca_edge.csv', { columns: ['t', 's1', 's2', 'const_sensor', 'fault_label'], rows }, 'pca_edge_v1');

  assert.throws(
    () =>
      fitPcaMonitoring({
        dataset_id: 'pca_edge_v1',
        feature_columns: ['s1', 's2', 'const_sensor'],
        label_column: 'fault_label',
        normal_label: 'Normal',
        confidence: 99,
      }),
    /confidence/i
  );

  assert.throws(
    () =>
      fitPcaMonitoring({
        dataset_id: 'pca_edge_v1',
        feature_columns: ['s1', 's2'],
        confidence: 0,
      }),
    /confidence/i
  );

  const pca = fitPcaMonitoring({
    dataset_id: 'pca_edge_v1',
    feature_columns: ['s1', 's2', 'const_sensor'],
    label_column: 'fault_label',
    normal_label: 'Normal',
    confidence: 0.99,
  });
  // Zero-variance baseline sensor jumping by +400 must NOT explode SPE to 160000
  const maxSpe = Math.max(...pca.spe_values);
  assert.ok(maxSpe < 1000, `Expected zero-variance baseline sensor not to explode SPE, got ${maxSpe}`);

  // Invalid test_size rejected in supervised FDD
  assert.throws(
    () =>
      trainSupervisedFdd({
        dataset_id: 'pca_edge_v1',
        feature_columns: ['s1', 's2'],
        label_column: 'fault_label',
        test_size: 0.9,
      }),
    /test_size/i
  );
});

test('sample CSTR dataset loads and runs PCA + contributions + supervised FDD + noise stress test', () => {
  const table = loadCsvFromFile(SAMPLE_DATA_PATH);
  const entry = store.putDataset('cstr_fault_dataset_ready.csv', table, 'sample_cstr_v1');
  const uploadRes = buildUploadResponse(entry.datasetId, entry.filename, entry.table);

  assert.ok(uploadRes.rows > 1000, 'Expected >1000 CSTR rows');
  assert.ok(uploadRes.cols >= 10, 'Expected >=10 CSTR columns');

  const features = ['TT-101', 'TT-102', 'LT-101', 'FT-101', 'FT-102', 'PT-101', 'AT-101', 'TC-101.OP', 'LC-101.OP'];

  // 1. PCA monitoring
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
  assert.ok(pcaRes.t2_limit > 0 && pcaRes.spe_limit > 0);
  assert.ok((pcaRes.detection_rate_fault ?? 0) > 0.5, 'PCA should detect CSTR faults');

  // 2. PCA contributions
  const contrib = computePcaContributions(pcaRes.model_id, 500);
  assert.ok(features.includes(contrib.top_sensor));
  assert.equal(Object.keys(contrib.t2_contributions).length, features.length);

  // 3. Supervised FDD (all 3 classifiers)
  for (const modelType of ['random_forest', 'xgboost', 'svm'] as const) {
    const stratRes = trainSupervisedFdd({
      dataset_id: 'sample_cstr_v1',
      feature_columns: features,
      label_column: 'fault_label',
      normal_label: 'Normal',
      model_type: modelType,
      split_strategy: 'stratified',
      test_size: 0.3,
      alarm_limits: [
        { column: 'TT-101', tag_id: 'TT-101', lo: 300, hi: 375 },
        { column: 'LT-101', tag_id: 'LT-101', lo: 45, hi: 75 },
      ],
    });
    assert.ok(stratRes.accuracy > 0.9, `${modelType} stratified accuracy should be > 0.9, got ${stratRes.accuracy}`);
    assert.equal(stratRes.predictions.length, uploadRes.rows);
    assert.ok(stratRes.detection_delays.length > 0, 'Expected fault episode detection delays');
    const pcm = stratRes.per_class_metrics ?? [];
    assert.equal(pcm.length, stratRes.classes.length, `${modelType} should return per_class_metrics for every class`);
    for (const [c, metric] of pcm.entries()) {
      assert.equal(metric.label, stratRes.classes[c]);
      assert.ok(metric.precision >= 0 && metric.precision <= 1, `precision out of [0,1]: ${metric.precision}`);
      assert.ok(metric.recall >= 0 && metric.recall <= 1, `recall out of [0,1]: ${metric.recall}`);
      assert.ok(metric.f1 >= 0 && metric.f1 <= 1, `f1 out of [0,1]: ${metric.f1}`);
      const rowSum = stratRes.confusion_matrix[c].reduce((a, b) => a + b, 0);
      assert.equal(metric.support, rowSum, `support should match confusion matrix row sum for ${metric.label}`);
    }

    const chronoRes = trainSupervisedFdd({
      dataset_id: 'sample_cstr_v1',
      feature_columns: features,
      label_column: 'fault_label',
      normal_label: 'Normal',
      model_type: modelType,
      split_strategy: 'chronological',
      test_size: 0.3,
    });
    assert.ok(chronoRes.accuracy > 0.6, `${modelType} chronological accuracy should be > 0.6, got ${chronoRes.accuracy}`);
    assert.equal(chronoRes.per_class_metrics?.length, chronoRes.classes.length);
  }

  // 4. Sim-to-Real Noise Stress-Test
  const stressRes = runNoiseStressTest({
    dataset_id: 'sample_cstr_v1',
    feature_columns: features,
    label_column: 'fault_label',
    normal_label: 'Normal',
    model_type: 'random_forest',
    split_strategy: 'stratified',
    test_size: 0.3,
    noise_configs: [
      { column: 'TT-101', instrument_class: 'TT', sigma: 1.5 },
      { column: 'FT-101', instrument_class: 'FT', sigma: 2.0 },
      { column: 'LT-101', instrument_class: 'LT', sigma: 1.0 },
    ],
    noise_multiplier: 1.5,
    augmentation_copies: 2,
  });
  assert.equal(stressRes.sweep_multipliers.length, 7);
  assert.ok(stressRes.clean_on_clean.accuracy > 0.8);
  assert.ok(stressRes.augmented_on_noisy.accuracy > 0.6);
});
