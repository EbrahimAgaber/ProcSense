import test from 'node:test';
import assert from 'node:assert/strict';
import { buildUploadResponse, cleanTable, loadCsvFromFile, parseCsvBuffer } from './dataService.ts';
import {
  computePcaContributions,
  fitPcaMonitoring,
  runNoiseStressTest,
  trainSupervisedFdd,
} from './fddService.ts';
import { fInv, jacobiEigenSymmetric, normInv } from './mathStats.ts';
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
  // eigenvalues of [[4,1],[1,3]] are (7 ± sqrt(5))/2 ≈ 4.618034, 2.381966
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
