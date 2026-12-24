import type {
  DatasetInfo,
  InstrumentClass,
  NoiseStressTestResult,
  PCAContribution,
  PCAResult,
  SupervisedFDDResult,
} from '../types';

const API_BASE = '/api';

async function handleResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const err = await res.json();
      detail = err.detail || JSON.stringify(err);
    } catch {
      detail = await res.text();
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export const api = {
  async health(): Promise<{ status: string; service: string }> {
    const res = await fetch(`${API_BASE}/health`);
    return handleResponse(res);
  },

  async uploadDataset(file: File): Promise<DatasetInfo> {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`${API_BASE}/data/upload`, {
      method: 'POST',
      body: form,
    });
    return handleResponse(res);
  },

  async loadSampleCstr(): Promise<DatasetInfo> {
    const res = await fetch(`${API_BASE}/data/load-sample`, { method: 'POST' });
    return handleResponse(res);
  },

  async getDatasetRows(
    datasetId: string,
    offset = 0,
    limit = 2000
  ): Promise<{ dataset_id: string; total_rows: number; offset: number; limit: number; rows: Record<string, unknown>[] }> {
    const res = await fetch(`${API_BASE}/data/${encodeURIComponent(datasetId)}/rows?offset=${offset}&limit=${limit}`);
    return handleResponse(res);
  },

  async cleanDataset(
    datasetId: string,
    strategy: 'drop' | 'ffill' | 'mean' | 'median',
    columns?: string[]
  ): Promise<DatasetInfo> {
    const res = await fetch(`${API_BASE}/data/clean`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataset_id: datasetId, strategy, columns }),
    });
    return handleResponse(res);
  },

  async runPCA(payload: {
    dataset_id: string;
    feature_columns: string[];
    label_column?: string;
    normal_label?: string;
    n_components?: number | null;
    variance_threshold?: number;
    confidence?: number;
  }): Promise<PCAResult> {
    const res = await fetch(`${API_BASE}/fdd/pca`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return handleResponse(res);
  },

  async getPCAContributions(modelId: string, rowIndex: number): Promise<PCAContribution> {
    const res = await fetch(`${API_BASE}/fdd/pca/contributions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model_id: modelId, row_index: rowIndex }),
    });
    return handleResponse(res);
  },

  async trainSupervisedFDD(payload: {
    dataset_id: string;
    feature_columns: string[];
    label_column: string;
    normal_label: string;
    model_type: 'random_forest' | 'xgboost' | 'svm';
    split_strategy: 'chronological' | 'stratified';
    test_size: number;
    alarm_limits: Array<{
      column: string;
      tag_id: string;
      lo?: number;
      hi?: number;
      lolo?: number;
      hihi?: number;
    }>;
  }): Promise<SupervisedFDDResult> {
    const res = await fetch(`${API_BASE}/fdd/supervised/train`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return handleResponse(res);
  },

  async runNoiseStressTest(payload: {
    dataset_id: string;
    feature_columns: string[];
    label_column: string;
    normal_label: string;
    model_type: 'random_forest' | 'xgboost' | 'svm';
    split_strategy: 'chronological' | 'stratified';
    test_size: number;
    noise_configs: Array<{
      column: string;
      instrument_class: InstrumentClass;
      sigma: number;
    }>;
    noise_multiplier: number;
    augmentation_copies: number;
  }): Promise<NoiseStressTestResult> {
    const res = await fetch(`${API_BASE}/fdd/noise-stress-test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return handleResponse(res);
  },
};
