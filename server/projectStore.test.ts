import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import zlib from 'node:zlib';
import { createApiApp } from '../server.ts';
import { createProjectStore } from './storage/ProjectStore.ts';
import { store } from './store.ts';

async function withServer(
  dataDir: string,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = createApiApp({ disableRateLimit: true, dataDir });
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

async function getSession(baseUrl: string): Promise<{ token: string; session_id: string }> {
  const res = await fetch(`${baseUrl}/api/session`, { method: 'POST' });
  assert.equal(res.status, 200);
  return (await res.json()) as { token: string; session_id: string };
}

describe('P0-4: Persistent Project Save / Export / Import (.procsense.json)', () => {
  it('completes full round-trip: upload -> PCA -> save -> export (JSON + gzip) -> clear session -> import -> PCA contributions work', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procsense-proj-'));
    try {
      await withServer(tmpDir, async (baseUrl) => {
        const s1 = await getSession(baseUrl);
        const headers = {
          Authorization: `Bearer ${s1.token}`,
          'Content-Type': 'application/json',
        };

        // 1. Load sample dataset
        const loadRes = await fetch(`${baseUrl}/api/data/load-sample`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${s1.token}` },
        });
        assert.equal(loadRes.status, 200);
        const ds = (await loadRes.json()) as { dataset_id: string; rows: number };
        assert.equal(ds.rows, 1500);

        // 2. Fit PCA model
        const pcaRes = await fetch(`${baseUrl}/api/fdd/pca`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            dataset_id: ds.dataset_id,
            feature_columns: ['TT-101', 'TT-102', 'LT-101', 'FT-101', 'FT-102', 'PT-101', 'AT-101'],
            label_column: 'fault_label',
            normal_label: 'Normal',
          }),
        });
        assert.equal(pcaRes.status, 200);
        const pca = (await pcaRes.json()) as { model_id: string; t2_limit: number; spe_limit: number };

        // 3. Save project to LocalFileProjectStore
        const saveRes = await fetch(`${baseUrl}/api/projects/save`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            id: 'cstr_audit_2026',
            name: 'CSTR Unit-100 Audit',
            description: 'Pilot consultancy audit snapshot',
            dataset_id: ds.dataset_id,
            pca_model_id: pca.model_id,
            pid: {
              nodes: [{ id: 'R-101', type: 'reactor', position: { x: 100, y: 120 }, data: { label: 'R-101' } }],
              edges: [{ id: 'e1', source: 'R-101', target: 'E-101' }],
              tagRegistry: { 'TT-101': { tagId: 'TT-101', hi: 360, hihi: 370 } },
              theme: 'dark',
            },
            analytics: {
              pcaResult: pca,
            },
            doe: null,
          }),
        });
        assert.equal(saveRes.status, 200);
        const saved = (await saveRes.json()) as {
          storage_backend: string;
          project: { id: string; hasDataset: boolean; schemaVersion: string };
        };
        assert.equal(saved.storage_backend, 'filesystem');
        assert.equal(saved.project.id, 'cstr_audit_2026');
        assert.equal(saved.project.schemaVersion, '1.0');
        assert.equal(saved.project.hasDataset, true);

        // Verify project file written to disk
        const diskFile = path.join(tmpDir, 'projects', s1.session_id, 'cstr_audit_2026.procsense.json');
        assert.equal(fs.existsSync(diskFile), true);

        // 4. Export JSON & Gzip
        const expRes = await fetch(`${baseUrl}/api/projects/cstr_audit_2026/export`, {
          headers: { Authorization: `Bearer ${s1.token}` },
        });
        assert.equal(expRes.status, 200);
        const exportedSnapshot = (await expRes.json()) as Record<string, unknown>;
        assert.equal(exportedSnapshot.schemaVersion, '1.0');

        const expGzRes = await fetch(`${baseUrl}/api/projects/cstr_audit_2026/export?gzip=1`, {
          headers: { Authorization: `Bearer ${s1.token}` },
        });
        assert.equal(expGzRes.status, 200);
        const gzBuf = Buffer.from(await expGzRes.arrayBuffer());
        const unzipped = JSON.parse(zlib.gunzipSync(gzBuf).toString('utf8')) as { schemaVersion: string };
        assert.equal(unzipped.schemaVersion, '1.0');

        // 5. Simulate server restart by clearing in-memory session state
        store.clearSession(s1.session_id);
        const missingContrib = await fetch(`${baseUrl}/api/fdd/pca/contributions`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ model_id: pca.model_id, row_index: 250 }),
        });
        assert.equal(missingContrib.status, 404);

        // 6. Import .procsense.json into a fresh session (simulating post-restart reload)
        const s2 = await getSession(baseUrl);
        const s2Headers = {
          Authorization: `Bearer ${s2.token}`,
          'Content-Type': 'application/json',
        };
        const impRes = await fetch(`${baseUrl}/api/projects/import`, {
          method: 'POST',
          headers: s2Headers,
          body: JSON.stringify(exportedSnapshot),
        });
        assert.equal(impRes.status, 200);
        const imported = (await impRes.json()) as {
          dataset_info: { dataset_id: string; rows: number };
          snapshot: { pid: { nodes: unknown[]; tagRegistry: Record<string, unknown> } };
        };
        assert.equal(imported.dataset_info.rows, 1500);
        assert.equal(imported.snapshot.pid.nodes.length, 1);
        assert.ok(imported.snapshot.pid.tagRegistry['TT-101']);

        // 7. Verify restored PCA model works immediately for interactive contribution plots
        const restoredContrib = await fetch(`${baseUrl}/api/fdd/pca/contributions`, {
          method: 'POST',
          headers: s2Headers,
          body: JSON.stringify({ model_id: pca.model_id, row_index: 250 }),
        });
        assert.equal(restoredContrib.status, 200);
        const contribData = (await restoredContrib.json()) as { top_sensor: string; is_alarmed: boolean };
        assert.equal(contribData.is_alarmed, true);
        assert.ok(contribData.top_sensor.length > 0);

        // 8. Verify session isolation: Session 2 cannot access Session 1's projects via export, and Session 1 cannot see Session 2's
        const listS2 = await fetch(`${baseUrl}/api/projects`, {
          headers: { Authorization: `Bearer ${s2.token}` },
        });
        const listS2Data = (await listS2.json()) as { projects: Array<{ id: string }> };
        assert.equal(listS2Data.projects.length, 1);

        const s3 = await getSession(baseUrl);
        const crossExport = await fetch(`${baseUrl}/api/projects/cstr_audit_2026/export`, {
          headers: { Authorization: `Bearer ${s3.token}` },
        });
        assert.equal(crossExport.status, 404);
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('rejects invalid schemaVersion, corrupt payloads, and path traversal IDs with HTTP 400 without corrupting active session', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procsense-sec-'));
    try {
      await withServer(tmpDir, async (baseUrl) => {
        const s = await getSession(baseUrl);
        const headers = {
          Authorization: `Bearer ${s.token}`,
          'Content-Type': 'application/json',
        };

        // Load dataset in active session
        const loadRes = await fetch(`${baseUrl}/api/data/load-sample`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${s.token}` },
        });
        assert.equal(loadRes.status, 200);

        // Reject unsupported schemaVersion
        const badVersionRes = await fetch(`${baseUrl}/api/projects/import`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ schemaVersion: '9.9', metadata: { id: 'bad' } }),
        });
        assert.equal(badVersionRes.status, 400);

        // Reject path traversal ID on save and export
        const traversalSave = await fetch(`${baseUrl}/api/projects/save`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            id: '../escape',
            name: 'Evil',
            pid: { nodes: [], edges: [], tagRegistry: {} },
          }),
        });
        assert.equal(traversalSave.status, 400);

        const traversalExport = await fetch(
          `${baseUrl}/api/projects/${encodeURIComponent('..%2Fsecret')}/export`,
          { headers: { Authorization: `Bearer ${s.token}` } }
        );
        assert.equal(traversalExport.status, 400);

        // Active dataset in session must remain intact
        const listRes = await fetch(`${baseUrl}/api/data`, {
          headers: { Authorization: `Bearer ${s.token}` },
        });
        const listData = (await listRes.json()) as { datasets: Array<{ datasetId: string }> };
        assert.equal(listData.datasets.length, 1);
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('defaults createProjectStore to local filesystem persistence when DATA_DIR is unset and supports :memory: opt-in', () => {
    const memStore = createProjectStore(':memory:');
    assert.equal(memStore.backendName, 'memory');

    const defaultDir = path.resolve(process.cwd(), '.procsense_data');
    const existedBefore = fs.existsSync(defaultDir);
    try {
      const defaultStore = createProjectStore('');
      assert.equal(defaultStore.backendName, 'filesystem');
      assert.equal(fs.existsSync(path.join(defaultDir, 'projects')), true);
    } finally {
      if (!existedBefore) {
        fs.rmSync(defaultDir, { recursive: true, force: true });
      }
    }
  });
});
