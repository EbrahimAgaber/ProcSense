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
    baseline_rows?: number;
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

  async runSPC(payload: {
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
  }): Promise<SPCResult> {
    const res = await fetch(`${API_BASE}/stats/spc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return handleResponse(res);
  },

  async runCapability(payload: {
    dataset_id: string;
    column: string;
    lsl: number;
    usl: number;
    target?: number;
    label_column?: string;
    normal_label?: string;
    normal_only?: boolean;
  }): Promise<CapabilityResult> {
    const res = await fetch(`${API_BASE}/stats/capability`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return handleResponse(res);
  },

  async runRegression(payload: {
    dataset_id: string;
    response_column: string;
    predictor_columns: string[];
    label_column?: string;
    normal_label?: string;
    normal_only?: boolean;
  }): Promise<RegressionResult> {
    const res = await fetch(`${API_BASE}/stats/regression`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return handleResponse(res);
  },

  async generateDoe(payload: {
    design_type: DOEDesignType;
    factors: DOEFactorSpec[];
    center_points?: number;
    randomize?: boolean;
    seed?: number;
  }): Promise<DOEGenerateResult> {
    const res = await fetch(`${API_BASE}/doe/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return handleResponse(res);
  },

  async simulateDoe(payload: {
    factors: DOEFactorSpec[];
    runs: DOERunRow[];
    noise_std?: number;
    seed?: number;
  }): Promise<DOESimulateResult> {
    const res = await fetch(`${API_BASE}/doe/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return handleResponse(res);
  },

  async analyzeRsm(payload: {
    factors: DOEFactorSpec[];
    runs: DOERunRow[];
    response_name?: string;
    model_order?: RSMModelOrder;
    goal?: OptimizationGoal;
    target_value?: number | null;
    surface_x_factor?: string;
    surface_y_factor?: string;
    hold_values?: Record<string, number>;
  }): Promise<RSMResult> {
    const res = await fetch(`${API_BASE}/doe/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return handleResponse(res);
  },
};
