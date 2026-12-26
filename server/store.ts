import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NotFoundError, PayloadTooLargeError } from './errors.ts';
import type {
  DatasetEntry,
  PCAModelEntry,
  PLSModelEntry,
  SupervisedModelEntry,
  TabularDataset,
} from './types.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '..');
export const SAMPLE_DATA_PATH = path.join(REPO_ROOT, 'sample_data', 'cstr_fault_dataset_ready.csv');

const DEFAULT_SESSION_ID = 'local_default';
const MAX_SESSIONS = 100;
const MAX_DATASETS_PER_SESSION = 15;
const MAX_PCA_MODELS_PER_SESSION = 20;
const MAX_PLS_MODELS_PER_SESSION = 20;
const MAX_SUPERVISED_MODELS_PER_SESSION = 20;
const MAX_SESSION_BYTES = 150 * 1024 * 1024; // 150 MB per session
const MAX_GLOBAL_BYTES = 500 * 1024 * 1024; // 500 MB global budget
const SESSION_TTL_HOURS = Math.max(1, Math.min(168, Number(process.env.SESSION_TTL_HOURS) || 12));
export const SESSION_TTL_MS = SESSION_TTL_HOURS * 60 * 60 * 1000; // Aligned with auth token TTL (default 12h)

interface StoredDataset {
  entry: DatasetEntry;
  bytes: number;
  lastAccess: number;
}

interface StoredPcaModel {
  entry: PCAModelEntry;
  bytes: number;
  lastAccess: number;
}

interface StoredPlsModel {
  entry: PLSModelEntry;
  lastAccess: number;
}

interface StoredSupervisedModel {
  entry: SupervisedModelEntry;
  lastAccess: number;
}

interface SessionBucket {
  sessionId: string;
  datasets: Map<string, StoredDataset>;
  pcaModels: Map<string, StoredPcaModel>;
  plsModels: Map<string, StoredPlsModel>;
  supervisedModels: Map<string, StoredSupervisedModel>;
  totalBytes: number;
  lastAccess: number;
}

function estimateTableBytes(table: TabularDataset): number {
  const rowCount = table.rows.length;
  const colCount = Math.max(1, table.columns.length);
  // Rough realistic JS object memory footprint per cell (~40 bytes) + row overhead
  return Math.max(1024, rowCount * (colCount * 40 + 64));
}

function estimatePcaBytes(entry: PCAModelEntry): number {
  const n = entry.xScaled.length;
  const p = entry.featureColumns.length;
  return Math.max(1024, n * p * 8 + n * 16);
}

export class SessionStore {
  private sessions = new Map<string, SessionBucket>();
  private globalBytes = 0;

  private pruneExpired(): void {
    const now = Date.now();
    for (const [sid, bucket] of this.sessions.entries()) {
      if (now - bucket.lastAccess > SESSION_TTL_MS) {
        this.globalBytes = Math.max(0, this.globalBytes - bucket.totalBytes);
        this.sessions.delete(sid);
      }
    }
  }

  private getOrCreateBucket(sessionId: string): SessionBucket {
    this.pruneExpired();
    const existing = this.sessions.get(sessionId);
    if (existing) {
      existing.lastAccess = Date.now();
      return existing;
    }

    // Evict oldest session if at capacity
    if (this.sessions.size >= MAX_SESSIONS) {
      let oldestSid: string | null = null;
      let oldestTime = Infinity;
      for (const [sid, b] of this.sessions.entries()) {
        if (b.lastAccess < oldestTime) {
          oldestTime = b.lastAccess;
          oldestSid = sid;
        }
      }
      if (oldestSid) {
        const evicted = this.sessions.get(oldestSid);
        if (evicted) {
          this.globalBytes = Math.max(0, this.globalBytes - evicted.totalBytes);
        }
        this.sessions.delete(oldestSid);
      }
    }

    const bucket: SessionBucket = {
      sessionId,
      datasets: new Map(),
      pcaModels: new Map(),
      plsModels: new Map(),
      supervisedModels: new Map(),
      totalBytes: 0,
      lastAccess: Date.now(),
    };
    this.sessions.set(sessionId, bucket);
    return bucket;
  }

  private deleteDatasetFromBucket(bucket: SessionBucket, datasetId: string): void {
    const existing = bucket.datasets.get(datasetId);
    if (!existing) return;
    bucket.datasets.delete(datasetId);
    bucket.totalBytes = Math.max(0, bucket.totalBytes - existing.bytes);
    this.globalBytes = Math.max(0, this.globalBytes - existing.bytes);

    // Cascade delete dependent PCA, PLS, and supervised models
    for (const [modelId, stored] of bucket.pcaModels.entries()) {
      if (stored.entry.datasetId === datasetId) {
        bucket.pcaModels.delete(modelId);
        bucket.totalBytes = Math.max(0, bucket.totalBytes - stored.bytes);
        this.globalBytes = Math.max(0, this.globalBytes - stored.bytes);
      }
    }
    for (const [modelId, stored] of bucket.plsModels.entries()) {
      if (stored.entry.datasetId === datasetId) {
        bucket.plsModels.delete(modelId);
      }
    }
    for (const [modelId, stored] of bucket.supervisedModels.entries()) {
      if (stored.entry.datasetId === datasetId) {
        bucket.supervisedModels.delete(modelId);
      }
    }
  }

  private evictOldestDatasetInBucket(bucket: SessionBucket, excludeId?: string): boolean {
    let oldestId: string | null = null;
    let oldestTime = Infinity;
    for (const [id, item] of bucket.datasets.entries()) {
      if (id === excludeId) continue;
      if (item.lastAccess < oldestTime) {
        oldestTime = item.lastAccess;
        oldestId = id;
      }
    }
    if (!oldestId) return false;
    this.deleteDatasetFromBucket(bucket, oldestId);
    return true;
  }

  private evictOldestGlobalSession(excludeSessionId: string): boolean {
    let oldestSid: string | null = null;
    let oldestTime = Infinity;
    for (const [sid, b] of this.sessions.entries()) {
      if (sid === excludeSessionId) continue;
      if (b.lastAccess < oldestTime) {
        oldestTime = b.lastAccess;
        oldestSid = sid;
      }
    }
    if (!oldestSid) return false;
    const evicted = this.sessions.get(oldestSid);
    if (evicted) {
      this.globalBytes = Math.max(0, this.globalBytes - evicted.totalBytes);
    }
    this.sessions.delete(oldestSid);
    return true;
  }

  putDataset(
    filename: string,
    table: TabularDataset,
    datasetId?: string,
    sessionId = DEFAULT_SESSION_ID
  ): DatasetEntry {
    const bucket = this.getOrCreateBucket(sessionId);
    const id = datasetId || `ds_${crypto.randomBytes(5).toString('hex')}`;
    const bytes = estimateTableBytes(table);

    if (bytes > MAX_SESSION_BYTES) {
      throw new PayloadTooLargeError('Dataset exceeds per-session memory budget.');
    }

    // Replace existing entry cleanly if updating
    if (bucket.datasets.has(id)) {
      this.deleteDatasetFromBucket(bucket, id);
    }

    // Enforce per-session count & byte limits
    while (
      bucket.datasets.size >= MAX_DATASETS_PER_SESSION ||
      bucket.totalBytes + bytes > MAX_SESSION_BYTES
    ) {
      if (!this.evictOldestDatasetInBucket(bucket, id)) break;
    }

    // Enforce global byte limit
    while (this.globalBytes + bytes > MAX_GLOBAL_BYTES) {
      if (!this.evictOldestGlobalSession(sessionId)) {
        if (!this.evictOldestDatasetInBucket(bucket, id)) break;
      }
    }

    const entry: DatasetEntry = { datasetId: id, filename, table };
    bucket.datasets.set(id, { entry, bytes, lastAccess: Date.now() });
    bucket.totalBytes += bytes;
    this.globalBytes += bytes;
    return entry;
  }

  getDataset(datasetId: string, sessionId = DEFAULT_SESSION_ID): DatasetEntry {
    this.pruneExpired();
    const bucket = this.sessions.get(sessionId);
    const stored = bucket?.datasets.get(datasetId);
    if (!stored || !bucket) {
      throw new NotFoundError(`Dataset '${datasetId}' not found in your session.`);
    }
    stored.lastAccess = Date.now();
    bucket.lastAccess = Date.now();
    return stored.entry;
  }

  listDatasets(sessionId = DEFAULT_SESSION_ID): Array<{ datasetId: string; filename: string; rows: number; cols: number }> {
    this.pruneExpired();
    const bucket = this.sessions.get(sessionId);
    if (!bucket) return [];
    bucket.lastAccess = Date.now();
    return Array.from(bucket.datasets.values()).map(({ entry }) => ({
      datasetId: entry.datasetId,
      filename: entry.filename,
      rows: entry.table.rows.length,
      cols: entry.table.columns.length,
    }));
  }

  deleteDataset(datasetId: string, sessionId = DEFAULT_SESSION_ID): void {
    this.pruneExpired();
    const bucket = this.sessions.get(sessionId);
    if (!bucket || !bucket.datasets.has(datasetId)) {
      throw new NotFoundError(`Dataset '${datasetId}' not found in your session.`);
    }
    this.deleteDatasetFromBucket(bucket, datasetId);
  }

  putPcaModel(entry: PCAModelEntry, sessionId = DEFAULT_SESSION_ID): PCAModelEntry {
    const bucket = this.getOrCreateBucket(sessionId);
    const bytes = estimatePcaBytes(entry);

    if (bucket.pcaModels.has(entry.modelId)) {
      const prev = bucket.pcaModels.get(entry.modelId)!;
      bucket.totalBytes = Math.max(0, bucket.totalBytes - prev.bytes);
      this.globalBytes = Math.max(0, this.globalBytes - prev.bytes);
      bucket.pcaModels.delete(entry.modelId);
    }

    while (
      bucket.pcaModels.size >= MAX_PCA_MODELS_PER_SESSION ||
      bucket.totalBytes + bytes > MAX_SESSION_BYTES
    ) {
      let oldestId: string | null = null;
      let oldestTime = Infinity;
      for (const [mid, item] of bucket.pcaModels.entries()) {
        if (item.lastAccess < oldestTime) {
          oldestTime = item.lastAccess;
          oldestId = mid;
        }
      }
      if (!oldestId) break;
      const evicted = bucket.pcaModels.get(oldestId)!;
      bucket.pcaModels.delete(oldestId);
      bucket.totalBytes = Math.max(0, bucket.totalBytes - evicted.bytes);
      this.globalBytes = Math.max(0, this.globalBytes - evicted.bytes);
    }

    bucket.pcaModels.set(entry.modelId, { entry, bytes, lastAccess: Date.now() });
    bucket.totalBytes += bytes;
    this.globalBytes += bytes;
    return entry;
  }

  getPcaModel(modelId: string, sessionId = DEFAULT_SESSION_ID): PCAModelEntry {
    this.pruneExpired();
    const bucket = this.sessions.get(sessionId);
    const stored = bucket?.pcaModels.get(modelId);
    if (!stored || !bucket) {
      throw new NotFoundError(`PCA model '${modelId}' not found in your session.`);
    }
    stored.lastAccess = Date.now();
    bucket.lastAccess = Date.now();
    return stored.entry;
  }

  putPlsModel(entry: PLSModelEntry, sessionId = DEFAULT_SESSION_ID): PLSModelEntry {
    const bucket = this.getOrCreateBucket(sessionId);
    if (bucket.plsModels.size >= MAX_PLS_MODELS_PER_SESSION && !bucket.plsModels.has(entry.modelId)) {
      let oldestId: string | null = null;
      let oldestTime = Infinity;
      for (const [mid, item] of bucket.plsModels.entries()) {
        if (item.lastAccess < oldestTime) {
          oldestTime = item.lastAccess;
          oldestId = mid;
        }
      }
      if (oldestId) bucket.plsModels.delete(oldestId);
    }
    bucket.plsModels.set(entry.modelId, { entry, lastAccess: Date.now() });
    return entry;
  }

  getPlsModel(modelId: string, sessionId = DEFAULT_SESSION_ID): PLSModelEntry {
    this.pruneExpired();
    const bucket = this.sessions.get(sessionId);
    const stored = bucket?.plsModels.get(modelId);
    if (!stored || !bucket) {
      throw new NotFoundError(`PLS model '${modelId}' not found in your session.`);
    }
    stored.lastAccess = Date.now();
    bucket.lastAccess = Date.now();
    return stored.entry;
  }

  putSupervisedModel(entry: SupervisedModelEntry, sessionId = DEFAULT_SESSION_ID): SupervisedModelEntry {
    const bucket = this.getOrCreateBucket(sessionId);
    if (bucket.supervisedModels.size >= MAX_SUPERVISED_MODELS_PER_SESSION) {
      let oldestId: string | null = null;
      let oldestTime = Infinity;
      for (const [mid, item] of bucket.supervisedModels.entries()) {
        if (item.lastAccess < oldestTime) {
          oldestTime = item.lastAccess;
          oldestId = mid;
        }
      }
      if (oldestId) bucket.supervisedModels.delete(oldestId);
    }
    bucket.supervisedModels.set(entry.modelId, { entry, lastAccess: Date.now() });
    return entry;
  }

  getSupervisedModel(modelId: string, sessionId = DEFAULT_SESSION_ID): SupervisedModelEntry {
    this.pruneExpired();
    const bucket = this.sessions.get(sessionId);
    const stored = bucket?.supervisedModels.get(modelId);
    if (!stored || !bucket) {
      throw new NotFoundError(`Supervised model '${modelId}' not found in your session.`);
    }
    stored.lastAccess = Date.now();
    bucket.lastAccess = Date.now();
    return stored.entry;
  }

  clearSession(sessionId: string): void {
    const bucket = this.sessions.get(sessionId);
    if (bucket) {
      this.globalBytes = Math.max(0, this.globalBytes - bucket.totalBytes);
      this.sessions.delete(sessionId);
    }
  }
}

export const store = new SessionStore();
