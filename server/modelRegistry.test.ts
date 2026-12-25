import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApiApp } from '../server.ts';
import { SeededRandom } from './mathStats.ts';
import {
  createModelRegistry,
  LocalFileModelRegistry,
  scorePcaModel,
  scorePlsModel,
  type SaveModelPayload,
} from './modelRegistry.ts';
import type { TabularDataset } from './types.ts';

function makeNormalTable(n: number, seed = 101): TabularDataset {
  const rng = new SeededRandom(seed);
  const rows: TabularDataset['rows'] = [];
  for (let i = 0; i < n; i++) {
    const latent = rng.normal(0, 1);
    const t1 = 350.0 + 1.5 * latent + rng.normal(0, 0.15);
    const t2 = 317.0 + 0.9 * latent + rng.normal(0, 0.12);
    const p1 = 2.1 + 0.05 * latent + rng.normal(0, 0.01);
    const f1 = 100.0 - 1.2 * latent + rng.normal(0, 0.2);
    const y = 0.26 - 0.012 * (t1 - 350.0) + 0.008 * (t2 - 317.0) + rng.normal(0, 0.001);
    rows.push({
      time_min: i,
      'TT-101': t1,
      'TT-102': t2,
      'PT-101': p1,
      'FT-101': f1,
      'AT-101': y,
    });
  }
  return {
    columns: ['time_min', 'TT-101', 'TT-102', 'PT-101', 'FT-101', 'AT-101'],
    rows,
  };
}

function makeFaultedTable(n: number, faultSensor: 'PT-101' | 'TT-101', shift: number): TabularDataset {
  const base = makeNormalTable(n, 202);
  for (const row of base.rows) {
    row[faultSensor] = Number(row[faultSensor]) + shift;
  }
  return base;
}

function makeSamplePcaPayload(id = 'cstr_pca_v1'): Extract<SaveModelPayload, { modelType: 'pca' }> {
  // 4-feature PCA where PC1 aligns with [TT-101, TT-102, PT-101, FT-101]
  // and PT-101 has strong orthogonal residual sensitivity
  return {
    id,
    name: 'CSTR Continuous PCA Monitor',
    description: 'Calibrated on normal continuous operation',
    modelType: 'pca',
    featureCols: ['TT-101', 'TT-102', 'PT-101', 'FT-101'],
    nComponents: 1,
    lagOrder: 0,
    mean: [350.0, 317.0, 2.1, 100.0],
    std: [1.5, 0.9, 0.05, 1.2],
    P: [[0.5, 0.5, 0.5, -0.5]],
    eigenvalues: [3.8],
    t2Limit: 8.5,
    speLimit: 2.5,
    confidence: 0.99,
    sourceDatasetId: 'ds_cal_01',
    sourceFilename: 'campaign_a.csv',
  };
}

function makeSamplePlsPayload(id = 'cstr_pls_v1'): Extract<SaveModelPayload, { modelType: 'pls' }> {
  // Standardized PLS1 model:
  // AT-101 = 0.26 - 0.012*(TT-101 - 350) + 0.008*(TT-102 - 317)
  // With xStd=[1.5, 0.9, 0.05, 1.2], yMean=0.26, yStd=0.011:
  // beta_std[0] = -0.012 * 1.5 / 0.011 = -1.636364
  // beta_std[1] =  0.008 * 0.9 / 0.011 =  0.654545
  return {
    id,
    name: 'AT-101 Conversion Soft Sensor',
    description: 'Continuous reactor outlet composition inferential sensor',
    modelType: 'pls',
    featureCols: ['TT-101', 'TT-102', 'PT-101', 'FT-101'],
    targetCol: 'AT-101',
    nComponents: 2,
    xMean: [350.0, 317.0, 2.1, 100.0],
    xStd: [1.5, 0.9, 0.05, 1.2],
    yMean: 0.26,
    yStd: 0.011,
    beta: [-1.636364, 0.654545, 0.0, 0.0],
    wStar: [
      [0.5, 0.5],
      [0.5, -0.5],
      [0.5, 0.5],
      [-0.5, 0.5],
    ],
    pLoadings: [
      [0.5, 0.5, 0.5, -0.5],
      [0.5, -0.5, 0.5, 0.5],
    ],
    scoreVar: [3.6, 0.3],
    s0: 0.55,
    t2Limit: 10.5,
    speLimit: 2.5,
    dmodxLimit: 2.2,
    sourceDatasetId: 'ds_cal_01',
    sourceFilename: 'campaign_a.csv',
  };
}

test('LocalFileModelRegistry persists PCA model to disk, survives restart, and scores normal vs faulted datasets with RBC', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procsense-models-'));
  try {
    const reg1 = new LocalFileModelRegistry(tmpDir);
    const saved = await reg1.saveModel(makeSamplePcaPayload());
    assert.equal(saved.id, 'cstr_pca_v1');
    assert.equal(saved.modelType, 'pca');
    assert.equal(saved.sha256.length, 64);

    // Simulate desktop app restart by creating a brand new registry instance on the same DATA_DIR
    const reg2 = createModelRegistry(tmpDir);
    assert.equal(reg2.backendName, 'filesystem');

    const listed = await reg2.listModels();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, 'cstr_pca_v1');
    assert.equal(listed[0].sha256, saved.sha256);

    const reloaded = await reg2.getModel('cstr_pca_v1');
    assert.equal(reloaded.modelType, 'pca');

    // Score normal out-of-sample dataset
    const normalTable = makeNormalTable(80, 303);
    const normalScore = scorePcaModel(reloaded, normalTable, 'ds_normal');
    assert.equal(normalScore.n_rows, 80);
    assert.ok(
      normalScore.alarm_rate < 0.15,
      `Expected low alarm rate on normal data, got ${normalScore.alarm_rate}`
    );

    // Score faulted dataset with a strong PT-101 pressure excursion (+0.6 bar = +12 sigma)
    const faultTable = makeFaultedTable(40, 'PT-101', 0.6);
    const faultScore = scorePcaModel(reloaded, faultTable, 'ds_fault');
    assert.equal(faultScore.n_rows, 40);
    assert.equal(faultScore.alarm_rate, 1.0);
    assert.ok(faultScore.spe_alarm.every(Boolean));
    // Verify RBC accurately pinpoints PT-101 across the faulted points
    const ptHits = faultScore.top_rbc_sensors.filter((s) => s === 'PT-101').length;
    assert.ok(
      ptHits >= 38,
      `Expected RBC to attribute fault to PT-101 on >=38/40 rows, got ${ptHits}/40`
    );

    // Delete model and verify cleanup
    await reg2.deleteModel('cstr_pca_v1');
    const afterDelete = await reg2.listModels();
    assert.equal(afterDelete.length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('LocalFileModelRegistry persists PLS soft sensor, scores new data with R²/RMSE, and flags DModX extrapolation', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procsense-pls-models-'));
  try {
    const reg = new LocalFileModelRegistry(tmpDir);
    const saved = await reg.saveModel(makeSamplePlsPayload());
    assert.equal(saved.id, 'cstr_pls_v1');
    assert.equal(saved.targetCol, 'AT-101');

    // Reload from disk
    const regReloaded = new LocalFileModelRegistry(tmpDir);
    const model = await regReloaded.getModel('cstr_pls_v1');
    assert.equal(model.modelType, 'pls');

    // 1. Score normal in-domain dataset with targetCol present
    const normalTable = makeNormalTable(80, 404);
    const normalScore = scorePlsModel(model, normalTable, 'ds_val');
    assert.equal(normalScore.n_rows, 80);
    assert.ok(normalScore.r2 !== null && normalScore.r2 > 0.9, `Expected R² > 0.9, got ${normalScore.r2}`);
    assert.ok(normalScore.rmse !== null && normalScore.rmse < 0.005, `Expected low RMSE, got ${normalScore.rmse}`);
    assert.ok(
      normalScore.extrapolation_rate < 0.15,
      `Expected low extrapolation rate on in-domain data, got ${normalScore.extrapolation_rate}`
    );

    // 2. Score out-of-domain dataset with orthogonal sensor break on PT-101
    const extrapTable = makeFaultedTable(30, 'PT-101', 0.8);
    const extrapScore = scorePlsModel(model, extrapTable, 'ds_extrap');
    assert.equal(extrapScore.extrapolation_rate, 1.0);
    assert.ok(extrapScore.dmodx_values.every((d) => d > extrapScore.dmodx_limit));
    assert.ok(extrapScore.extrapolation_flags.every(Boolean));

    // 3. Score unlabeled dataset without targetCol -> r2 and rmse must be null
    const noTargetTable: TabularDataset = {
      columns: ['time_min', 'TT-101', 'TT-102', 'PT-101', 'FT-101'],
      rows: normalTable.rows.map(({ ['AT-101']: _omit, ...rest }) => rest),
    };
    const unlabeledScore = scorePlsModel(model, noTargetTable, 'ds_unlabeled');
    assert.equal(unlabeledScore.r2, null);
    assert.equal(unlabeledScore.rmse, null);
    assert.equal(unlabeledScore.y_pred.length, 80);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Model registry rejects path traversal IDs, dimension mismatches, and missing scoring columns', async () => {
  const reg = createModelRegistry(':memory:');
  await assert.rejects(
    () => reg.getModel('../escape'),
    /Invalid model ID/
  );
  await assert.rejects(
    () =>
      reg.saveModel({
        ...makeSamplePcaPayload('bad_dims'),
        mean: [350.0, 317.0], // mismatched length
      }),
    /length must match featureCols/
  );

  await reg.saveModel(makeSamplePcaPayload('valid_pca'));
  const model = await reg.getModel('valid_pca');
  assert.equal(model.modelType, 'pca');
  assert.throws(
    () =>
      scorePcaModel(model, {
        columns: ['TT-101', 'TT-102'],
        rows: [{ 'TT-101': 350, 'TT-102': 317 }],
      }),
    /missing required model feature column/i
  );
});

test('HTTP API /api/fdd/models CRUD and out-of-sample scoring endpoints work end-to-end', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procsense-api-models-'));
  const app = createApiApp({ disableRateLimit: true, dataDir: tmpDir });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind port');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const sessRes = await fetch(`${baseUrl}/api/session`, { method: 'POST' });
    const { token } = (await sessRes.json()) as { token: string };
    const headers = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    // 1. Load built-in sample CSTR dataset and fit an in-session PCA model
    const sampleRes = await fetch(`${baseUrl}/api/data/load-sample`, {
      method: 'POST',
      headers,
    });
    assert.equal(sampleRes.status, 200);
    const sample = (await sampleRes.json()) as { dataset_id: string };

    const pcaRes = await fetch(`${baseUrl}/api/fdd/pca`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        dataset_id: sample.dataset_id,
        feature_columns: ['TT-101', 'TT-102', 'LT-101', 'FT-101', 'FT-102', 'PT-101'],
        label_column: 'fault_label',
        normal_label: 'Normal',
      }),
    });
    assert.equal(pcaRes.status, 200);
    const pca = (await pcaRes.json()) as { model_id: string };

    // 2. Save in-session PCA model via pca_model_id shortcut
    const savePcaRes = await fetch(`${baseUrl}/api/fdd/models`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        pca_model_id: pca.model_id,
        name: 'CSTR Unit 100 PCA',
        description: 'Persisted from sample CSTR run',
      }),
    });
    assert.equal(savePcaRes.status, 200);
    const savedPca = (await savePcaRes.json()) as {
      model: { id: string; modelType: string; sha256: string };
      storage_backend: string;
    };
    assert.equal(savedPca.storage_backend, 'filesystem');
    assert.equal(savedPca.model.modelType, 'pca');
    assert.equal(savedPca.model.sha256.length, 64);

    // 3. Save explicit PLS model payload
    const savePlsRes = await fetch(`${baseUrl}/api/fdd/models`, {
      method: 'POST',
      headers,
      body: JSON.stringify(makeSamplePlsPayload('api_pls_v1')),
    });
    assert.equal(savePlsRes.status, 200);

    // 4. List saved models (metadata only)
    const listRes = await fetch(`${baseUrl}/api/fdd/models`, { headers });
    assert.equal(listRes.status, 200);
    const listed = (await listRes.json()) as {
      models: Array<{ id: string; modelType: string }>;
    };
    assert.equal(listed.models.length, 2);

    // 5. Score the loaded CSTR dataset against the persisted PCA model
    const scorePcaRes = await fetch(`${baseUrl}/api/fdd/models/${savedPca.model.id}/score`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ dataset_id: sample.dataset_id }),
    });
    assert.equal(scorePcaRes.status, 200);
    const scorePca = (await scorePcaRes.json()) as {
      model_type: string;
      n_rows: number;
      alarm_rate: number;
      top_rbc_sensors: string[];
    };
    assert.equal(scorePca.model_type, 'pca');
    assert.equal(scorePca.n_rows, 1500);
    assert.ok(scorePca.alarm_rate > 0.3 && scorePca.alarm_rate < 0.8);
    assert.equal(scorePca.top_rbc_sensors.length, 1500);

    // 6. Score the loaded CSTR dataset against the persisted PLS model
    const scorePlsRes = await fetch(`${baseUrl}/api/fdd/models/api_pls_v1/score`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ dataset_id: sample.dataset_id }),
    });
    assert.equal(scorePlsRes.status, 200);
    const scorePls = (await scorePlsRes.json()) as {
      model_type: string;
      n_rows: number;
      y_pred: number[];
      dmodx_values: number[];
      extrapolation_flags: boolean[];
    };
    assert.equal(scorePls.model_type, 'pls');
    assert.equal(scorePls.n_rows, 1500);
    assert.equal(scorePls.y_pred.length, 1500);
    assert.equal(scorePls.dmodx_values.length, 1500);
    assert.equal(scorePls.extrapolation_flags.length, 1500);

    // 7. Delete a saved model and verify 404 on subsequent score
    const delRes = await fetch(`${baseUrl}/api/fdd/models/api_pls_v1`, {
      method: 'DELETE',
      headers,
    });
    assert.equal(delRes.status, 200);

    const scoreAfterDel = await fetch(`${baseUrl}/api/fdd/models/api_pls_v1/score`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ dataset_id: sample.dataset_id }),
    });
    assert.equal(scoreAfterDel.status, 404);

    // 8. Fit real NIPALS PLS soft sensor, persist via pls_model_id, and verify exact scoring parity + session isolation
    const plsFitRes = await fetch(`${baseUrl}/api/fdd/pls`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        dataset_id: sample.dataset_id,
        predictor_columns: ['TT-101', 'TT-102', 'LT-101', 'FT-101', 'FT-102', 'PT-101'],
        target_column: 'AT-101',
        n_components: 3,
        label_column: 'fault_label',
        normal_label: 'Normal',
      }),
    });
    assert.equal(plsFitRes.status, 200);
    const plsFit = (await plsFitRes.json()) as {
      model_id?: string;
      predicted: number[];
      dmodx_values?: number[];
      dmodx_limit?: number;
    };
    assert.ok(plsFit.model_id, 'PLS fit must return an in-session model_id');

    const saveNipalsRes = await fetch(`${baseUrl}/api/fdd/models`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        pls_model_id: plsFit.model_id,
        name: 'Exact NIPALS AT-101 Soft Sensor',
      }),
    });
    assert.equal(saveNipalsRes.status, 200);
    const savedNipals = (await saveNipalsRes.json()) as {
      model: { id: string; modelType: string };
    };
    assert.equal(savedNipals.model.modelType, 'pls');

    const scoreNipalsRes = await fetch(`${baseUrl}/api/fdd/models/${savedNipals.model.id}/score`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ dataset_id: sample.dataset_id }),
    });
    assert.equal(scoreNipalsRes.status, 200);
    const scoreNipals = (await scoreNipalsRes.json()) as {
      y_pred: number[];
      dmodx_values: number[];
      dmodx_limit: number;
    };
    assert.equal(scoreNipals.y_pred.length, plsFit.predicted.length);
    const fitDmodx = plsFit.dmodx_values ?? [];
    assert.equal(fitDmodx.length, plsFit.predicted.length);
    let maxPredDiff = 0;
    let maxDmodxDiff = 0;
    for (let i = 0; i < plsFit.predicted.length; i++) {
      maxPredDiff = Math.max(maxPredDiff, Math.abs(scoreNipals.y_pred[i] - plsFit.predicted[i]));
      maxDmodxDiff = Math.max(maxDmodxDiff, Math.abs(scoreNipals.dmodx_values[i] - fitDmodx[i]));
    }
    assert.ok(maxPredDiff < 1e-3, `Saved PLS predictions must match NIPALS fit (maxDiff=${maxPredDiff})`);
    assert.ok(maxDmodxDiff < 1e-2, `Saved PLS DModX must match NIPALS fit (maxDiff=${maxDmodxDiff})`);

    // Cross-session isolation: second session must NOT see or score session 1's models
    const sess2Res = await fetch(`${baseUrl}/api/session`, { method: 'POST' });
    const { token: token2 } = (await sess2Res.json()) as { token: string };
    const headers2 = {
      Authorization: `Bearer ${token2}`,
      'Content-Type': 'application/json',
    };
    const list2Res = await fetch(`${baseUrl}/api/fdd/models`, { headers: headers2 });
    assert.equal(list2Res.status, 200);
    const list2 = (await list2Res.json()) as { models: unknown[] };
    assert.equal(list2.models.length, 0, 'Session 2 must not see Session 1 saved models');

    const del2Res = await fetch(`${baseUrl}/api/fdd/models/${savedNipals.model.id}`, {
      method: 'DELETE',
      headers: headers2,
    });
    assert.equal(del2Res.status, 404, 'Session 2 must not be able to delete Session 1 models');
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
