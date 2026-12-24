import type {
  CapabilityResult,
  DatasetInfo,
  DOEDesignType,
  DOEFactorSpec,
  DOEGenerateResult,
  DOERunRow,
  DOESimulateResult,
  InstrumentClass,
  NoiseStressTestResult,
  OptimizationGoal,
  PCAContribution,
  PCAResult,
  RegressionResult,
  RSMModelOrder,
  RSMResult,
  SPCChartType,
  SPCResult,
  SupervisedFDDResult,
} from '../types';

const API_BASE = '/api';

export interface DatasetSummaryItem {
  dataset_id: string;
  filename: string;
  rows: number;
  cols: number;
}

async function handleResponse<T>(res: Response): Promise<T> {
  const rawText = await res.text();
  let parsed: unknown = undefined;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      // Non-JSON response body
    }
  }

  if (!res.ok) {
    let detail = `HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}`;
    if (parsed && typeof parsed === 'object') {
      const errObj = parsed as { detail?: unknown };
      if (typeof errObj.detail === 'string' && errObj.detail.trim()) {
        detail = errObj.detail;
      } else if (errObj.detail !== undefined) {
        detail = JSON.stringify(errObj.detail);
      } else {
        detail = JSON.stringify(parsed);
      }
    } else if (rawText.trim()) {
      detail = `${detail}: ${rawText.trim().slice(0, 300)}`;
    }
    throw new Error(detail);
  }

  if (parsed !== undefined) {
    return parsed as T;
  }
  if (!rawText) {
    return undefined as T;
  }
  throw new Error(`HTTP ${res.status}: Expected JSON response, received: ${rawText.trim().slice(0, 200)}`);
}

async function requestJson<T>(
  url: string,
  options: {
    method?: string;
    body?: unknown;
    signal?: AbortSignal;
  } = {}
): Promise<T> {
  const { method = 'GET', body, signal } = options;
  const headers: Record<string, string> = {};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(url, {
    method,
    headers: Object.keys(headers).length > 0 ? headers : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  });
  return handleResponse<T>(res);
}

export const api = {
  async health(signal?: AbortSignal): Promise<{ status: string; service: string }> {
    return requestJson(`${API_BASE}/health`, { signal });
  },

  async uploadDataset(file: File, signal?: AbortSignal): Promise<DatasetInfo> {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`${API_BASE}/data/upload`, {
      method: 'POST',
      body: form,
      signal,
    });
    return handleResponse(res);
  },

  async loadSampleCstr(signal?: AbortSignal): Promise<DatasetInfo> {
    return requestJson(`${API_BASE}/data/load-sample`, { method: 'POST', signal });
  },

  async listDatasets(signal?: AbortSignal): Promise<{ datasets: DatasetSummaryItem[] }> {
    return requestJson(`${API_BASE}/data`, { signal });
  },

  async deleteDataset(
    datasetId: string,
    signal?: AbortSignal
  ): Promise<{ deleted: boolean; dataset_id: string }> {
    return requestJson(`${API_BASE}/data/${encodeURIComponent(datasetId)}`, {
      method: 'DELETE',
      signal,
    });
  },

  getExportDatasetUrl(datasetId: string, format: 'csv' | 'xlsx' = 'csv'): string {
    return `${API_BASE}/data/${encodeURIComponent(datasetId)}/export?format=${encodeURIComponent(format)}`;
  },

  async getDatasetRows(
    datasetId: string,
    offset = 0,
    limit = 2000,
    signal?: AbortSignal
  ): Promise<{ dataset_id: string; total_rows: number; offset: number; limit: number; rows: Record<string, unknown>[] }> {
    return requestJson(
      `${API_BASE}/data/${encodeURIComponent(datasetId)}/rows?offset=${offset}&limit=${limit}`,
      { signal }
    );
  },

  async cleanDataset(
    datasetId: string,
    strategy: 'drop' | 'ffill' | 'mean' | 'median',
    columns?: string[],
    signal?: AbortSignal
  ): Promise<DatasetInfo> {
    return requestJson(`${API_BASE}/data/clean`, {
      method: 'POST',
      body: { dataset_id: datasetId, strategy, columns },
      signal,
    });
  },

  async runPCA(
    payload: {
      dataset_id: string;
      feature_columns: string[];
      label_column?: string;
      normal_label?: string;
      baseline_rows?: number;
      n_components?: number | null;
      variance_threshold?: number;
      confidence?: number;
    },
    signal?: AbortSignal
  ): Promise<PCAResult> {
    return requestJson(`${API_BASE}/fdd/pca`, {
      method: 'POST',
      body: payload,
      signal,
    });
  },

  async getPCAContributions(
    modelId: string,
    rowIndex: number,
    signal?: AbortSignal
  ): Promise<PCAContribution> {
    return requestJson(`${API_BASE}/fdd/pca/contributions`, {
      method: 'POST',
      body: { model_id: modelId, row_index: rowIndex },
      signal,
    });
  },

  async trainSupervisedFDD(
    payload: {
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
    },
    signal?: AbortSignal
  ): Promise<SupervisedFDDResult> {
    return requestJson(`${API_BASE}/fdd/supervised/train`, {
      method: 'POST',
      body: payload,
      signal,
    });
  },

  async runNoiseStressTest(
    payload: {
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
    },
    signal?: AbortSignal
  ): Promise<NoiseStressTestResult> {
    return requestJson(`${API_BASE}/fdd/noise-stress-test`, {
      method: 'POST',
      body: payload,
      signal,
    });
  },

  async runSPC(
    payload: {
      dataset_id: string;
      column: string;
      chart_type: SPCChartType;
      subgroup_size?: number;
      ewma_lambda?: number;
      ewma_L?: number;
      cusum_k?: number;
      cusum_h?: number;
      label_column?: string;
      normal_label?: string;
      use_normal_baseline?: boolean;
    },
    signal?: AbortSignal
  ): Promise<SPCResult> {
    return requestJson(`${API_BASE}/stats/spc`, {
      method: 'POST',
      body: payload,
      signal,
    });
  },

  async runCapability(
    payload: {
      dataset_id: string;
      column: string;
      lsl: number;
      usl: number;
      target?: number;
      label_column?: string;
      normal_label?: string;
      normal_only?: boolean;
    },
    signal?: AbortSignal
  ): Promise<CapabilityResult> {
    return requestJson(`${API_BASE}/stats/capability`, {
      method: 'POST',
      body: payload,
      signal,
    });
  },

  async runRegression(
    payload: {
      dataset_id: string;
      response_column: string;
      predictor_columns: string[];
      label_column?: string;
      normal_label?: string;
      normal_only?: boolean;
    },
    signal?: AbortSignal
  ): Promise<RegressionResult> {
    return requestJson(`${API_BASE}/stats/regression`, {
      method: 'POST',
      body: payload,
      signal,
    });
  },

  async generateDoe(
    payload: {
      design_type: DOEDesignType;
      factors: DOEFactorSpec[];
      center_points?: number;
      randomize?: boolean;
      seed?: number;
    },
    signal?: AbortSignal
  ): Promise<DOEGenerateResult> {
    return requestJson(`${API_BASE}/doe/generate`, {
      method: 'POST',
      body: payload,
      signal,
    });
  },

  async simulateDoe(
    payload: {
      factors: DOEFactorSpec[];
      runs: DOERunRow[];
      noise_std?: number;
      seed?: number;
    },
    signal?: AbortSignal
  ): Promise<DOESimulateResult> {
    return requestJson(`${API_BASE}/doe/simulate`, {
      method: 'POST',
      body: payload,
      signal,
    });
  },

  async analyzeRsm(
    payload: {
      factors: DOEFactorSpec[];
      runs: DOERunRow[];
      response_name?: string;
      model_order?: RSMModelOrder;
      goal?: OptimizationGoal;
      target_value?: number | null;
      surface_x_factor?: string;
      surface_y_factor?: string;
      hold_values?: Record<string, number>;
    },
    signal?: AbortSignal
  ): Promise<RSMResult> {
    return requestJson(`${API_BASE}/doe/analyze`, {
      method: 'POST',
      body: payload,
      signal,
    });
  },
};
