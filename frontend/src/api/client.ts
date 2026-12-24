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

// In-memory session token only (never written to localStorage/sessionStorage)
let sessionToken: string | null = null;
let sessionExpiresAt = 0;
let pendingSessionPromise: Promise<string> | null = null;

async function ensureSession(forceRefresh = false): Promise<string> {
  if (!forceRefresh && sessionToken && Date.now() < sessionExpiresAt - 60_000) {
    return sessionToken;
  }
  if (!pendingSessionPromise) {
    pendingSessionPromise = fetch(`${API_BASE}/session`, { method: 'POST' })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`Failed to initialize API session (HTTP ${res.status}).`);
        }
        const data = (await res.json()) as { token: string; expires_at: number };
        sessionToken = data.token;
        sessionExpiresAt = data.expires_at;
        return data.token;
      })
      .finally(() => {
        pendingSessionPromise = null;
      });
  }
  return pendingSessionPromise;
}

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

async function authFetch<T>(
  path: string,
  init: RequestInit = {},
  retryOn401 = true
): Promise<T> {
  const token = await ensureSession();
  const headers = new Headers(init.headers ?? {});
  headers.set('Authorization', `Bearer ${token}`);

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  });

  if (res.status === 401 && retryOn401) {
    await ensureSession(true);
    return authFetch<T>(path, init, false);
  }
  return handleResponse<T>(res);
}

export const api = {
  async health(signal?: AbortSignal): Promise<{ status: string; service: string }> {
    const res = await fetch(`${API_BASE}/health`, { signal });
    return handleResponse(res);
  },

  async uploadDataset(file: File, signal?: AbortSignal): Promise<DatasetInfo> {
    const form = new FormData();
    form.append('file', file);
    return authFetch<DatasetInfo>('/data/upload', {
      method: 'POST',
      body: form,
      signal,
    });
  },

  async loadSampleCstr(signal?: AbortSignal): Promise<DatasetInfo> {
    return authFetch<DatasetInfo>('/data/load-sample', {
      method: 'POST',
      signal,
    });
  },

  async getDatasetRows(
    datasetId: string,
    offset = 0,
    limit = 2000,
    signal?: AbortSignal
  ): Promise<{
    dataset_id: string;
    total_rows: number;
    offset: number;
    limit: number;
    rows: Record<string, unknown>[];
  }> {
    return authFetch(
      `/data/${encodeURIComponent(datasetId)}/rows?offset=${offset}&limit=${limit}`,
      { signal }
    );
  },

  async cleanDataset(
    datasetId: string,
    strategy: 'drop' | 'ffill' | 'mean' | 'median',
    columns?: string[],
    signal?: AbortSignal
  ): Promise<DatasetInfo> {
    return authFetch<DatasetInfo>('/data/clean', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataset_id: datasetId, strategy, columns }),
      signal,
    });
  },

  async runPCA(
    payload: {
      dataset_id: string;
      feature_columns: string[];
      label_column?: string;
      normal_label?: string;
      n_components?: number | null;
      variance_threshold?: number;
      confidence?: number;
    },
    signal?: AbortSignal
  ): Promise<PCAResult> {
    return authFetch<PCAResult>('/fdd/pca', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  },

  async getPCAContributions(
    modelId: string,
    rowIndex: number,
    signal?: AbortSignal
  ): Promise<PCAContribution> {
    return authFetch<PCAContribution>('/fdd/pca/contributions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model_id: modelId, row_index: rowIndex }),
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
    return authFetch<SupervisedFDDResult>('/fdd/supervised/train', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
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
    return authFetch<NoiseStressTestResult>('/fdd/noise-stress-test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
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
    return authFetch<SPCResult>('/stats/spc', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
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
    return authFetch<CapabilityResult>('/stats/capability', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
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
    return authFetch<RegressionResult>('/stats/regression', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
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
    return authFetch<DOEGenerateResult>('/doe/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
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
    return authFetch<DOESimulateResult>('/doe/simulate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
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
    return authFetch<RSMResult>('/doe/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  },
};
