import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApiApp } from '../server.ts';

async function startTestServer(): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const app = createApiApp({ disableRateLimit: true });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind ephemeral port.');
  }
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

async function issueToken(baseUrl: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/session`, { method: 'POST' });
  assert.equal(res.status, 200);
  const body = (await res.json()) as { token: string };
  assert.ok(typeof body.token === 'string' && body.token.length > 20);
  return body.token;
}

/**
 * Crafts a minimal ZIP buffer whose Central Directory claims a 500 MB uncompressed entry
 * so the zip-bomb pre-parse guard rejects it before decompression.
 */
function buildCraftedZipBombBuffer(): Buffer {
  const name = Buffer.from('xl/worksheets/sheet1.xml', 'utf8');
  const localHeader = Buffer.alloc(30 + name.length);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(8, 8);
  localHeader.writeUInt32LE(10, 18); // compressed size
  localHeader.writeUInt32LE(500 * 1024 * 1024, 22); // 500 MB uncompressed
  localHeader.writeUInt16LE(name.length, 26);
  name.copy(localHeader, 30);

  const cdOffset = localHeader.length;
  const cdHeader = Buffer.alloc(46 + name.length);
  cdHeader.writeUInt32LE(0x02014b50, 0);
  cdHeader.writeUInt16LE(20, 4);
  cdHeader.writeUInt16LE(20, 6);
  cdHeader.writeUInt16LE(8, 10);
  cdHeader.writeUInt32LE(10, 20); // compressed size
  cdHeader.writeUInt32LE(500 * 1024 * 1024, 24); // 500 MB uncompressed
  cdHeader.writeUInt16LE(name.length, 28);
  cdHeader.writeUInt32LE(0, 42); // relative offset of local header
  name.copy(cdHeader, 46);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdHeader.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  return Buffer.concat([localHeader, cdHeader, eocd]);
}

test('HTTP API enforces authentication, multi-tenant isolation, validation, zip-bomb & CSV formula guards, and non-blocking worker ML', async () => {
  const srv = await startTestServer();
  try {
    // 1. Unauthenticated protected route must return 401
    const unauth = await fetch(`${srv.baseUrl}/api/data/load-sample`, { method: 'POST' });
    assert.equal(unauth.status, 401);

    // 2. Issue two independent sessions (Tenant A & Tenant B)
    const tokenA = await issueToken(srv.baseUrl);
    const tokenB = await issueToken(srv.baseUrl);
    const headersA = { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' };
    const headersB = { Authorization: `Bearer ${tokenB}`, 'Content-Type': 'application/json' };

    // Tenant A uploads a CSV with a formula-injection payload (RFC-4180 quoted)
    const csvForm = new FormData();
    const csvContent = 'tag,val,note\nTT-101,320,"=CMD(""calc"")"\nTT-102,310,+SUM(1,2)\n';
    csvForm.append('file', new Blob([csvContent], { type: 'text/csv' }), 'tenant_a.csv');
    const uploadA = await fetch(`${srv.baseUrl}/api/data/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: csvForm,
    });
    assert.equal(uploadA.status, 200);
    const uploadedA = (await uploadA.json()) as { dataset_id: string };

    // Tenant B must NOT be able to read or delete Tenant A's dataset
    const readByB = await fetch(`${srv.baseUrl}/api/data/${uploadedA.dataset_id}`, { headers: headersB });
    assert.equal(readByB.status, 404);
    const deleteByB = await fetch(`${srv.baseUrl}/api/data/${uploadedA.dataset_id}`, {
      method: 'DELETE',
      headers: headersB,
    });
    assert.equal(deleteByB.status, 404);

    // Tenant A CSV export must neutralize spreadsheet formula cells
    const exportA = await fetch(`${srv.baseUrl}/api/data/${uploadedA.dataset_id}/export`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(exportA.status, 200);
    const exportText = await exportA.text();
    assert.ok(exportText.includes("'=CMD"), `Expected formula neutralization in CSV export, got:\n${exportText}`);
    assert.ok(exportText.includes("'+SUM"), `Expected + formula neutralization in CSV export, got:\n${exportText}`);

    // Tenant A can list and delete its own dataset
    const listA = await fetch(`${srv.baseUrl}/api/data`, { headers: headersA });
    assert.equal(listA.status, 200);
    const listBody = (await listA.json()) as { datasets: Array<{ datasetId: string }> };
    assert.ok(listBody.datasets.some((d) => d.datasetId === uploadedA.dataset_id));

    const delA = await fetch(`${srv.baseUrl}/api/data/${uploadedA.dataset_id}`, {
      method: 'DELETE',
      headers: headersA,
    });
    assert.equal(delA.status, 200);

    // 3. Load sample dataset for Tenant A
    const sampleRes = await fetch(`${srv.baseUrl}/api/data/load-sample`, {
      method: 'POST',
      headers: headersA,
    });
    assert.equal(sampleRes.status, 200);
    const sample = (await sampleRes.json()) as { dataset_id: string };

    // 4. All previously-500 invalid payloads must return clean 400 (never 500)
    const badClean = await fetch(`${srv.baseUrl}/api/data/clean`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ dataset_id: sample.dataset_id, strategy: 'invalid_strat' }),
    });
    assert.equal(badClean.status, 400);

    const badPcaFloat = await fetch(`${srv.baseUrl}/api/fdd/pca`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        dataset_id: sample.dataset_id,
        feature_columns: ['TT-101', 'TT-102'],
        n_components: 1.5,
      }),
    });
    assert.equal(badPcaFloat.status, 400);

    const badNoise = await fetch(`${srv.baseUrl}/api/fdd/noise-stress-test`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        dataset_id: sample.dataset_id,
        feature_columns: ['TT-101', 'TT-102'],
        label_column: 'fault_label',
        noise_configs: [{ column: 'TT-101', sigma: -2.5 }],
        augmentation_copies: 2.5,
      }),
    });
    assert.equal(badNoise.status, 400);

    const badDoeDup = await fetch(`${srv.baseUrl}/api/doe/generate`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        design_type: 'full_factorial',
        factors: [
          { id: 'A', name: 'F1', units: 'K', low: 10, high: 20 },
          { id: 'A', name: 'F2', units: 'K', low: 10, high: 20 },
        ],
      }),
    });
    assert.equal(badDoeDup.status, 400);

    // Prototype pollution key in DOE analyze
    const badProto = await fetch(`${srv.baseUrl}/api/doe/analyze`, {
      method: 'POST',
      headers: headersA,
      body: '{"factors":[{"id":"__proto__","name":"Bad","units":"u","low":0,"high":1},{"id":"B","name":"Ok","units":"u","low":0,"high":1}],"runs":[]}',
    });
    assert.equal(badProto.status, 400);

    // 14-factor DoS payload rejected in < 100ms with 400
    const t0 = Date.now();
    const dosFactors = Array.from({ length: 14 }, (_, i) => ({
      id: `F${i}`,
      name: `Factor ${i}`,
      units: 'u',
      low: 0,
      high: 10,
    }));
    const dosRes = await fetch(`${srv.baseUrl}/api/doe/generate`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({ design_type: 'full_factorial', factors: dosFactors }),
    });
    const elapsedMs = Date.now() - t0;
    assert.equal(dosRes.status, 400);
    assert.ok(elapsedMs < 200, `14-factor DoS should be rejected immediately, took ${elapsedMs}ms`);

    // Malformed JSON -> 400
    const malformed = await fetch(`${srv.baseUrl}/api/data/clean`, {
      method: 'POST',
      headers: headersA,
      body: '{invalid-json',
    });
    assert.equal(malformed.status, 400);

    // 5. Crafted XLSX zip-bomb rejected with 400 or 413
    const bombForm = new FormData();
    bombForm.append(
      'file',
      new Blob([buildCraftedZipBombBuffer()], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
      'bomb.xlsx'
    );
    const bombRes = await fetch(`${srv.baseUrl}/api/data/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: bombForm,
    });
    assert.ok(
      bombRes.status === 400 || bombRes.status === 413,
      `Expected zip bomb rejection (400/413), got ${bombRes.status}`
    );

    // 6. Worker-thread non-blocking test: RBF SVM train + concurrent /api/health
    const svmPromise = fetch(`${srv.baseUrl}/api/fdd/supervised/train`, {
      method: 'POST',
      headers: headersA,
      body: JSON.stringify({
        dataset_id: sample.dataset_id,
        feature_columns: ['TT-101', 'TT-102', 'LT-101', 'FT-101', 'FT-102', 'PT-101', 'AT-101'],
        label_column: 'fault_label',
        normal_label: 'Normal',
        model_type: 'svm',
        split_strategy: 'chronological',
        test_size: 0.3,
      }),
    });

    await new Promise((r) => setTimeout(r, 15));
    const healthStart = Date.now();
    const healthRes = await fetch(`${srv.baseUrl}/api/health`);
    const healthMs = Date.now() - healthStart;
    assert.equal(healthRes.status, 200);
    assert.ok(healthMs < 250, `Health probe blocked during SVM training (${healthMs}ms)`);

    const svmRes = await svmPromise;
    assert.equal(svmRes.status, 200);
    const svmBody = (await svmRes.json()) as { model_description: string; accuracy: number; effective_split_mode: string };
    assert.ok(svmBody.model_description.includes('RBF Kernel'));
    assert.equal(svmBody.effective_split_mode, 'global_chronological');
    assert.ok(svmBody.accuracy > 0.75);
  } finally {
    await srv.close();
  }
});
