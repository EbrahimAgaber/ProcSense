/**
 * Lightweight in-memory LRU cache of recently rendered Plotly chart PNG snapshots
 * so Branded Diagnostic Audit Reports (HTML / PDF) can embed charts from all
 * visited modules (FDD, SPC, Capability, Regression, DOE/RSM, Graph Builder),
 * not only the currently mounted tab.
 */

import type { AuditChartSnapshot } from './auditReportGenerator';

interface CachedSnapshot extends AuditChartSnapshot {
  key: string;
  updatedAt: number;
}

const MAX_CACHED_CHARTS = 12;
const snapshotMap = new Map<string, CachedSnapshot>();

function normalizeKey(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function recordChartSnapshot(title: string, dataUrl: string): void {
  const cleanTitle = title.trim();
  if (!cleanTitle || !dataUrl.startsWith('data:image/png;base64,')) return;
  const key = normalizeKey(cleanTitle);
  // Refresh LRU insertion order
  if (snapshotMap.has(key)) {
    snapshotMap.delete(key);
  }
  snapshotMap.set(key, {
    key,
    title: cleanTitle,
    dataUrl,
    updatedAt: Date.now(),
  });
  while (snapshotMap.size > MAX_CACHED_CHARTS) {
    const oldestKey = snapshotMap.keys().next().value;
    if (oldestKey === undefined) break;
    snapshotMap.delete(oldestKey);
  }
}

export function getCachedChartSnapshots(): AuditChartSnapshot[] {
  return Array.from(snapshotMap.values()).map(({ title, dataUrl }) => ({
    title,
    dataUrl,
  }));
}

export function clearChartSnapshots(): void {
  snapshotMap.clear();
}
