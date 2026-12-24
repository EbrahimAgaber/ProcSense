import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  DatasetEntry,
  PCAModelEntry,
  SupervisedModelEntry,
  TabularDataset,
} from './types.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '..');
export const SAMPLE_DATA_PATH = path.join(REPO_ROOT, 'sample_data', 'cstr_fault_dataset_ready.csv');

const DEFAULT_MAX_ENTRIES = 50;
const DEFAULT_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

export class NotFoundError extends Error {
  readonly statusCode = 404;

  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

interface CacheItem<V> {
  value: V;
  expiresAt: number;
}

class BoundedTtlMap<V> {
  private map = new Map<string, CacheItem<V>>();

  constructor(
    private readonly maxEntries: number,
    private readonly ttlMs: number
  ) {}

  private pruneExpired(now = Date.now()): void {
    for (const [key, item] of this.map) {
      if (item.expiresAt <= now) {
        this.map.delete(key);
      }
    }
  }

  set(key: string, value: V): void {
    const now = Date.now();
    this.pruneExpired(now);

    if (this.map.has(key)) {
      this.map.delete(key);
    }
    while (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      this.map.delete(oldestKey);
    }
    this.map.set(key, { value, expiresAt: now + this.ttlMs });
  }

  get(key: string): V | undefined {
    const item = this.map.get(key);
    if (!item) return undefined;

    const now = Date.now();
    if (item.expiresAt <= now) {
      this.map.delete(key);
      return undefined;
    }

    // Refresh recency (LRU) and sliding TTL on access
    this.map.delete(key);
    this.map.set(key, { value: item.value, expiresAt: now + this.ttlMs });
    return item.value;
  }

  delete(key: string): boolean {
    const item = this.map.get(key);
    if (!item) return false;
    this.map.delete(key);
    return item.expiresAt > Date.now();
  }

  deleteWhere(predicate: (value: V, key: string) => boolean): number {
    let removed = 0;
    for (const [key, item] of this.map) {
      if (predicate(item.value, key)) {
        this.map.delete(key);
        removed++;
      }
    }
    return removed;
  }

  values(): V[] {
    this.pruneExpired();
    return Array.from(this.map.values(), (item) => item.value);
  }

  size(): number {
    this.pruneExpired();
    return this.map.size;
  }
}

export interface StoreStats {
  datasets: number;
  pca_models: number;
  supervised_models: number;
}

export interface DatasetSummary {
  dataset_id: string;
  filename: string;
  rows: number;
  cols: number;
}

export class SessionStore {
  private datasets: BoundedTtlMap<DatasetEntry>;
  private pcaModels: BoundedTtlMap<PCAModelEntry>;
  private supervisedModels: BoundedTtlMap<SupervisedModelEntry>;

  constructor(maxEntries = DEFAULT_MAX_ENTRIES, ttlMs = DEFAULT_TTL_MS) {
    this.datasets = new BoundedTtlMap<DatasetEntry>(maxEntries, ttlMs);
    this.pcaModels = new BoundedTtlMap<PCAModelEntry>(maxEntries, ttlMs);
    this.supervisedModels = new BoundedTtlMap<SupervisedModelEntry>(maxEntries, ttlMs);
  }

  putDataset(filename: string, table: TabularDataset, datasetId?: string): DatasetEntry {
    const id = datasetId || `ds_${crypto.randomBytes(16).toString('hex')}`;
    const entry: DatasetEntry = { datasetId: id, filename, table };
    this.datasets.set(id, entry);
    return entry;
  }

  getDataset(datasetId: string): DatasetEntry {
    const entry = this.datasets.get(datasetId);
    if (!entry) {
      throw new NotFoundError(`Dataset '${datasetId}' not found in session store.`);
    }
    return entry;
  }

  listDatasets(): DatasetSummary[] {
    return this.datasets.values().map((entry) => ({
      dataset_id: entry.datasetId,
      filename: entry.filename,
      rows: entry.table.rows.length,
      cols: entry.table.columns.length,
    }));
  }

  deleteDataset(datasetId: string): boolean {
    const existed = this.datasets.delete(datasetId);
    this.pcaModels.deleteWhere((m) => m.datasetId === datasetId);
    this.supervisedModels.deleteWhere((m) => m.datasetId === datasetId);
    return existed;
  }

  putPcaModel(entry: PCAModelEntry): PCAModelEntry {
    this.pcaModels.set(entry.modelId, entry);
    return entry;
  }

  getPcaModel(modelId: string): PCAModelEntry {
    const entry = this.pcaModels.get(modelId);
    if (!entry) {
      throw new NotFoundError(`PCA model '${modelId}' not found.`);
    }
    return entry;
  }

  putSupervisedModel(entry: SupervisedModelEntry): SupervisedModelEntry {
    this.supervisedModels.set(entry.modelId, entry);
    return entry;
  }

  getSupervisedModel(modelId: string): SupervisedModelEntry {
    const entry = this.supervisedModels.get(modelId);
    if (!entry) {
      throw new NotFoundError(`Supervised model '${modelId}' not found.`);
    }
    return entry;
  }

  getStats(): StoreStats {
    return {
      datasets: this.datasets.size(),
      pca_models: this.pcaModels.size(),
      supervised_models: this.supervisedModels.size(),
    };
  }
}

export const store = new SessionStore();
