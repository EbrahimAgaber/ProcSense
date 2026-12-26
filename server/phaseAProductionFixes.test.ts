import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearChartSnapshots,
  getCachedChartSnapshots,
  recordChartSnapshot,
} from '../frontend/src/utils/chartSnapshotCache.ts';
import { tCritical95 } from '../frontend/src/utils/studentT.ts';
import { SESSION_TTL_MS as AUTH_TTL_MS } from './auth.ts';
import { SESSION_TTL_MS as STORE_TTL_MS } from './store.ts';

test('Phase A: tCritical95 matches exact Student-t 95% two-tailed critical values for small and large df', () => {
  assert.ok(Math.abs(tCritical95(1) - 12.7062047) < 1e-5);
  assert.ok(Math.abs(tCritical95(2) - 4.3026527) < 1e-5);
  assert.ok(Math.abs(tCritical95(4) - 2.7764451) < 1e-5);
  assert.ok(Math.abs(tCritical95(10) - 2.2281389) < 1e-5);
  assert.ok(Math.abs(tCritical95(30) - 2.0422725) < 1e-5);
  // Asymptotic Cornish-Fisher for df > 30 (scipy.stats.t.ppf(0.975, 60) = 2.0002978)
  assert.ok(Math.abs(tCritical95(60) - 2.0002978) < 1e-5);
  // Large df approaches z = 1.959964
  assert.ok(Math.abs(tCritical95(1000) - 1.962339) < 1e-4);
  assert.equal(tCritical95(0), 0);
});

test('Phase A: chartSnapshotCache enforces PNG-only, deduplication, LRU cap, and clear', () => {
  clearChartSnapshots();
  const validPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+8l8AAAAASUVORK5CYII=';

  // Reject non-PNG payloads (e.g. SVG or javascript)
  recordChartSnapshot('Bad Chart', 'data:image/svg+xml;base64,PHN2Zz4=');
  assert.equal(getCachedChartSnapshots().length, 0);

  // Deduplicate by normalized title
  recordChartSnapshot('PCA T² Chart', validPng);
  recordChartSnapshot('  pca t²   chart ', validPng);
  assert.equal(getCachedChartSnapshots().length, 1);

  // Enforce max 12 entries LRU cap
  for (let i = 1; i <= 15; i++) {
    recordChartSnapshot(`Chart ${i}`, validPng);
  }
  const snaps = getCachedChartSnapshots();
  assert.equal(snaps.length, 12);
  assert.equal(snaps[0].title, 'Chart 4');
  assert.equal(snaps[11].title, 'Chart 15');

  clearChartSnapshots();
  assert.equal(getCachedChartSnapshots().length, 0);
});

test('Phase A: Auth session TTL and SessionStore idle TTL are aligned', () => {
  assert.equal(AUTH_TTL_MS, STORE_TTL_MS);
  assert.ok(AUTH_TTL_MS >= 12 * 60 * 60 * 1000);
});
