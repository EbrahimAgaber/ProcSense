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

export class SessionStore {
  private datasets = new Map<string, DatasetEntry>();
  private pcaModels = new Map<string, PCAModelEntry>();
  private supervisedModels = new Map<string, SupervisedModelEntry>();

  putDataset(filename: string, table: TabularDataset, datasetId?: string): DatasetEntry {
    const id = datasetId || `ds_${crypto.randomBytes(5).toString('hex')}`;
    const entry: DatasetEntry = { datasetId: id, filename, table };
    this.datasets.set(id, entry);
    return entry;
  }

  getDataset(datasetId: string): DatasetEntry {
    const entry = this.datasets.get(datasetId);
    if (!entry) {
      throw new Error(`Dataset '${datasetId}' not found in session store.`);
    }
    return entry;
  }

  putPcaModel(entry: PCAModelEntry): PCAModelEntry {
    this.pcaModels.set(entry.modelId, entry);
    return entry;
  }

  getPcaModel(modelId: string): PCAModelEntry {
    const entry = this.pcaModels.get(modelId);
    if (!entry) {
      throw new Error(`PCA model '${modelId}' not found.`);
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
      throw new Error(`Supervised model '${modelId}' not found.`);
    }
    return entry;
  }
}

export const store = new SessionStore();
