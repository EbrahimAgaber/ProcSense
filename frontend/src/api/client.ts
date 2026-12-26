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
  PLSResult,
  RegressionResult,
  RSMModelOrder,
  RSMResult,
  SPCChartType,
  SPCResult,
  SupervisedFDDResult,
} from '../types';

const SESSION_STORAGE_KEY = 'procsense-session-token';

export interface DatasetWindowResponse {
  dataset_id: string;
  total_rows: number;
  filtered_rows: number;
  offset: number;
  limit: number;
  rows: Record<string, unknown>[];
}

export interface DownsampleDatasetResponse {
  dataset_id: string;
  total_rows: number;
  target_points: number;
  series: Record<string, { indices: number[]; values: number[]; timestamps: (string | number)[] }>;
}

export type PLSResultWithDiagnostics = PLSResult & {
  spe_values?: number[];
  spe_limit?: number;
  dmodx_values?: number[];
  dmodx_limit?: number;
  cv_q2?: number;
  rmsecv?: number;
};

export type SPCResultWithAcf = SPCResult & {
  acf1?: number;
  autocorrelation_warning?: string | null;
};

export type CapabilityResultWithAcf = CapabilityResult & {
  acf1?: number;
  autocorrelation_warning?: string | null;
};

export interface SavedModelMetadata {
  id: string;
  name: string;
  description?: string;
  modelType: 'pca' | 'pls';
  featureCols: string[];
  targetCol?: string | null;
  nComponents: number;
  lagOrder?: number;
  createdAt: string;
  updatedAt: string;
  sha256: string;
  sourceDatasetId?: string | null;
  sourceFilename?: string | null;
}

export interface SavedModelListResponse {
  models: SavedModelMetadata[];
  storage_backend?: 'filesystem' | 'memory';
}

export interface SaveModelPayload {
  id?: string;
  name: string;
  description?: string;
  pca_model_id?: string;
  pls_model_id?: string;
  modelType?: 'pca' | 'pls';
  [key: string]: unknown;
}

export interface ScoreSavedModelResponse {
  model_id: string;
  model_name?: string;
  model_type: 'pca' | 'pls';
  dataset_id?: string;
  n_rows: number;
  feature_columns: string[];
  lag_order?: number;
  target_column?: string;
  t2_limit: number;
  spe_limit: number;
  dmodx_limit?: number;
  t2_values: number[];
  spe_values: number[];
  t2_alarm?: boolean[];
  spe_alarm?: boolean[];
  alarm_rate?: number;
  top_rbc_sensors?: string[];
  y_pred?: number[];
  dmodx_values?: number[];
  extrapolation_flags?: boolean[];
  extrapolation_rate?: number;
  r2?: number | null;
  rmse?: number | null;
  timestamps?: (string | number)[];
  missing_cell_count?: number;
}

let cachedApiBase: string | null = null;
let pendingApiBasePromise: Promise<string> | null = null;

async function getApiBase(): Promise<string> {
  if (cachedApiBase !== null) return cachedApiBase;
  if (typeof window !== 'undefined' && window.procsenseDesktop?.isDesktop) {
    if (!pendingApiBasePromise) {
      pendingApiBasePromise = window.procsenseDesktop
        .getInfo()
        .then((info) => {
          const raw = (info.apiBaseUrl || '').replace(/\/+$/, '');
          cachedApiBase = !raw ? '/api' : raw.endsWith('/api') ? raw : `${raw}/api`;
          return cachedApiBase;
        })
        .catch(() => {
          cachedApiBase = '/api';
          return cachedApiBase;
        })
        .finally(() => {
          pendingApiBasePromise = null;
        });
    }
    return pendingApiBasePromise;
  }
  cachedApiBase = '/api';
  return cachedApiBase;
}

let sessionToken: string | null = null;
let sessionExpiresAt = 0;
let pendingSessionPromise: Promise<string> | null = null;

function loadStoredSession(): { token: string; expiresAt: number } | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { token?: unknown; expiresAt?: unknown };
    if (typeof parsed.token === 'string' && typeof parsed.expiresAt === 'number') {
      return { token: parsed.token, expiresAt: parsed.expiresAt };
    }
  } catch {
    // Ignore storage restrictions or malformed entries
  }
  return null;
}

function saveStoredSession(token: string, expiresAt: number): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ token, expiresAt }));
    }
  } catch {
    // Ignore storage restrictions
  }
}

function clearStoredSession(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore storage restrictions
  }
}

const SESSION_RENEW_WINDOW_MS = 2 * 60 * 60 * 1000; // Proactively renew when < 2h remain

async function ensureSession(forceRefresh = false): Promise<string> {
  let candidateToRenew: string | null = null;
  if (!forceRefresh && !sessionToken) {
    const stored = loadStoredSession();
    if (stored && Date.now() < stored.expiresAt - 60_000) {
      if (stored.expiresAt - Date.now() < SESSION_RENEW_WINDOW_MS) {
        candidateToRenew = stored.token;
      } else {
        sessionToken = stored.token;
        sessionExpiresAt = stored.expiresAt;
      }
    }
  }
  if (!forceRefresh && sessionToken && Date.now() < sessionExpiresAt - SESSION_RENEW_WINDOW_MS) {
    return sessionToken;
  }
  if (!forceRefresh && sessionToken && Date.now() < sessionExpiresAt - 60_000) {
    candidateToRenew = sessionToken;
  }
  if (forceRefresh) {
    sessionToken = null;
    sessionExpiresAt = 0;
    clearStoredSession();
  }
  if (!pendingSessionPromise) {
    const headers: Record<string, string> = {};
    if (candidateToRenew) {
      headers.Authorization = `Bearer ${candidateToRenew}`;
    }
    pendingSessionPromise = getApiBase()
      .then((apiBase) => fetch(`${apiBase}/session`, { method: 'POST', headers }))
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`Failed to initialize API session (HTTP ${res.status}).`);
        }
        const data = (await res.json()) as { token: string; expires_at: number };
        sessionToken = data.token;
        sessionExpiresAt = data.expires_at;
        saveStoredSession(data.token, data.expires_at);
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
    const raw = await res.text().catch(() => '');
    if (raw.trim().length > 0) {
      try {
        const err = JSON.parse(raw) as { detail?: unknown };
        detail =
          typeof err.detail === 'string' && err.detail.trim().length > 0
            ? err.detail
            : raw.slice(0, 240);
      } catch {
        const plain = raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        detail = plain ? `HTTP ${res.status}: ${plain.slice(0, 240)}` : `HTTP ${res.status}`;
      }
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

const DEFAULT_REQUEST_TIMEOUT_MS = 90_000;

async function authFetch<T>(
  path: string,
  init: RequestInit = {},
  retryOn401 = true,
  timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS
): Promise<T> {
  const [apiBase, token] = await Promise.all([getApiBase(), ensureSession()]);
  const headers = new Headers(init.headers ?? {});
  headers.set('Authorization', `Bearer ${token}`);

  const controller = new AbortController();
  const callerSignal = init.signal;
  const onCallerAbort = () => controller.abort(callerSignal?.reason);
  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort(callerSignal.reason);
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }
  const timer = setTimeout(() => {
    controller.abort(new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s.`));
  }, timeoutMs);

  let res: Response;
  try {
    res = await fetch(`${apiBase}${path}`, {
      ...init,
      headers,
      signal: controller.signal,
    });
  } catch (err) {
    if (controller.signal.aborted && !callerSignal?.aborted) {
      throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s. Please try again or reduce dataset size.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (callerSignal) {
      callerSignal.removeEventListener('abort', onCallerAbort);
    }
  }

  if (res.status === 401 && retryOn401) {
    await ensureSession(true);
    return authFetch<T>(path, init, false, timeoutMs);
  }
  return handleResponse<T>(res);
}

export const api = {
  async health(signal?: AbortSignal): Promise<{ status: string; service: string }> {
    const apiBase = await getApiBase();
    const res = await fetch(`${apiBase}/health`, { signal });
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

  async loadSampleHistorian(signal?: AbortSignal): Promise<DatasetInfo> {
    return authFetch<DatasetInfo>('/data/load-sample-historian', {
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

  async getDatasetWindow(
    datasetId: string,
    params: {
      offset?: number;
      limit?: number;
      sortBy?: string;
      sortDir?: 'asc' | 'desc';
      search?: string;
    } = {},
    signal?: AbortSignal
  ): Promise<DatasetWindowResponse> {
    const qs = new URLSearchParams();
    if (params.offset !== undefined) qs.set('offset', String(params.offset));
    if (params.limit !== undefined) qs.set('limit', String(params.limit));
    if (params.sortBy) qs.set('sortBy', params.sortBy);
    if (params.sortDir) qs.set('sortDir', params.sortDir);
    if (params.search !== undefined && params.search !== '') qs.set('search', params.search);
    const query = qs.toString();
    return authFetch<DatasetWindowResponse>(
      `/data/${encodeURIComponent(datasetId)}/window${query ? `?${query}` : ''}`,
      { signal }
    );
  },

  async downsampleDataset(
    datasetId: string,
    columns: string[],
    targetPoints = 2000,
    signal?: AbortSignal
  ): Promise<DownsampleDatasetResponse> {
    return authFetch<DownsampleDatasetResponse>(
      `/data/${encodeURIComponent(datasetId)}/downsample`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ columns, target_points: targetPoints }),
        signal,
      }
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

  async filterDataset(
    payload: {
      dataset_id: string;
      condition_column?: string | null;
      condition_op?: '>' | '>=' | '<' | '<=' | '==' | '!=';
      condition_value?: string | null;
      trim_outliers_sigma?: number | null;
      outlier_action?: 'clip' | 'null' | 'drop_rows';
      columns?: string[] | null;
    },
    signal?: AbortSignal
  ): Promise<
    DatasetInfo & {
      transform_summary?: {
        originalRows: number;
        remainingRows: number;
        rowsRemoved: number;
        outliersHandled: number;
      };
    }
  > {
    return authFetch('/data/filter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  },

  async resampleDataset(
    payload: {
      dataset_id: string;
      time_column: string;
      interval: number;
      aggregation?: 'mean' | 'median' | 'last' | 'min' | 'max';
      fill_mode?: 'none' | 'ffill' | 'linear';
    },
    signal?: AbortSignal
  ): Promise<
    DatasetInfo & {
      transform_summary?: {
        originalRows: number;
        resampledRows: number;
        filledCells: number;
        isIsoAxis: boolean;
      };
    }
  > {
    return authFetch('/data/resample', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  },

  async mergeDatasetFile(
    payload: {
      dataset_id: string;
      file: File;
      mode: 'columns_by_time' | 'columns_by_row' | 'append_rows';
      primary_time_column?: string;
      secondary_time_column?: string;
      tolerance?: number;
      suffix?: string;
    },
    signal?: AbortSignal
  ): Promise<
    DatasetInfo & {
      transform_summary?: {
        primaryRows: number;
        secondaryRows: number;
        mergedRows: number;
        matchedRows: number;
        addedColumns: number;
      };
    }
  > {
    const form = new FormData();
    form.append('file', payload.file);
    form.append('dataset_id', payload.dataset_id);
    form.append('mode', payload.mode);
    if (payload.primary_time_column) form.append('primary_time_column', payload.primary_time_column);
    if (payload.secondary_time_column) {
      form.append('secondary_time_column', payload.secondary_time_column);
    }
    if (payload.tolerance !== undefined && Number.isFinite(payload.tolerance)) {
      form.append('tolerance', String(payload.tolerance));
    }
    if (payload.suffix) form.append('suffix', payload.suffix);
    return authFetch('/data/merge', {
      method: 'POST',
      body: form,
      signal,
    });
  },

  async exportDatasetBlob(
    datasetId: string,
    format: 'csv' | 'xlsx' = 'csv',
    signal?: AbortSignal
  ): Promise<Blob> {
    const fetchBlob = async (retryOn401: boolean): Promise<Blob> => {
      const [apiBase, token] = await Promise.all([getApiBase(), ensureSession()]);
      const res = await fetch(
        `${apiBase}/data/${encodeURIComponent(datasetId)}/export?format=${encodeURIComponent(format)}`,
        {
          headers: { Authorization: `Bearer ${token}` },
          signal,
        }
      );
      if (res.status === 401 && retryOn401) {
        await ensureSession(true);
        return fetchBlob(false);
      }
      if (!res.ok) {
        let detail = `HTTP ${res.status}`;
        try {
          const err = await res.json();
          detail = err.detail || detail;
        } catch {
          // ignore
        }
        throw new Error(detail);
      }
      return res.blob();
    };
    return fetchBlob(true);
  },

  async runPCA(
    payload: {
      dataset_id: string;
      feature_columns: string[];
      label_column?: string | null;
      normal_label?: string | null;
      n_components?: number | null;
      variance_threshold?: number;
      confidence?: number;
      baseline_start_row?: number | null;
      baseline_end_row?: number | null;
      lag_order?: number;
      alarm_persistence_steps?: number;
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

  async runPLS(
    payload: {
      dataset_id: string;
      predictor_columns: string[];
      target_column: string;
      n_components?: number | null;
      train_fraction?: number;
      label_column?: string | null;
      normal_label?: string | null;
      normal_only?: boolean;
      baseline_start_row?: number | null;
      baseline_end_row?: number | null;
    },
    signal?: AbortSignal
  ): Promise<PLSResultWithDiagnostics> {
    return authFetch<PLSResultWithDiagnostics>('/fdd/pls', {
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
      sample_size_column?: string;
      ewma_lambda?: number;
      ewma_L?: number;
      cusum_k?: number;
      cusum_h?: number;
      cusum_reset_after_signal?: boolean;
      cusum_fir?: boolean;
      label_column?: string;
      normal_label?: string;
      use_normal_baseline?: boolean;
      baseline_start_row?: number | null;
      baseline_end_row?: number | null;
    },
    signal?: AbortSignal
  ): Promise<SPCResultWithAcf> {
    return authFetch<SPCResultWithAcf>('/stats/spc', {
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
      use_box_cox?: boolean;
    },
    signal?: AbortSignal
  ): Promise<CapabilityResultWithAcf> {
    return authFetch<CapabilityResultWithAcf>('/stats/capability', {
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

  async runFormulaColumn(payload: {
    dataset_id: string;
    new_column: string;
    expression: string;
  }): Promise<DatasetInfo> {
    return authFetch<DatasetInfo>('/data/formula', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  async runHypothesisTest(payload: {
    dataset_id: string;
    test_type: import('../types').HypothesisTestType;
    value_column: string;
    second_column?: string | null;
    group_column?: string | null;
    mu0?: number;
    alpha?: number;
    equal_variances?: boolean;
  }): Promise<import('../types').HypothesisResult> {
    return authFetch<import('../types').HypothesisResult>('/stats/hypothesis', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  async runPowerAnalysis(payload: {
    test_type: 'one_sample_t' | 'two_sample_t' | 'paired_t' | 'one_way_anova' | 'two_proportion';
    solve_for: 'sample_size' | 'power';
    alpha?: number;
    power?: number;
    sample_size?: number;
    effect_size: number;
    groups?: number;
    p1?: number;
  }): Promise<import('../types').PowerAnalysisResult> {
    return authFetch<import('../types').PowerAnalysisResult>('/stats/power', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  async runGageRR(payload: {
    dataset_id: string;
    part_column: string;
    operator_column: string;
    measurement_column: string;
    tolerance?: number | null;
    alpha_pool?: number;
  }): Promise<import('../types').GageRRResult> {
    return authFetch<import('../types').GageRRResult>('/stats/gage-rr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },

  async generateDoe(
    payload: {
      design_type: DOEDesignType;
      factors: DOEFactorSpec[];
      center_points?: number;
      blocks?: number;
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

  async simulateMultiDoe(
    payload: {
      factors: DOEFactorSpec[];
      runs: DOERunRow[];
      noise_std?: number;
      seed?: number;
    },
    signal?: AbortSignal
  ): Promise<import('../types').DOEMultiSimulateResult> {
    return authFetch('/doe/simulate-multi', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  },

  async analyzeMultiRsm(
    payload: {
      factors: DOEFactorSpec[];
      runs: DOERunRow[];
      responses: import('../types').MultiResponseSpec[];
      model_order?: RSMModelOrder;
      surface_x_factor?: string;
      surface_y_factor?: string;
      hold_values?: Record<string, number>;
    },
    signal?: AbortSignal
  ): Promise<import('../types').MultiResponseRSMResult> {
    return authFetch('/doe/analyze-multi', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  },

  async runReliability(
    payload: {
      dataset_id: string;
      time_column: string;
      event_column?: string | null;
      censor_value?: string | number | null;
      alpha?: number;
    },
    signal?: AbortSignal
  ): Promise<import('../types').ReliabilityResult> {
    return authFetch('/stats/reliability', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  },

  async runLogisticRegression(
    payload: {
      dataset_id: string;
      target_column: string;
      predictor_columns: string[];
      positive_label?: string | number | null;
    },
    signal?: AbortSignal
  ): Promise<import('../types').LogisticRegressionResult> {
    return authFetch('/stats/logistic', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  },

  async runAttributeAgreement(
    payload: {
      dataset_id: string;
      rater_columns: string[];
      reference_column?: string | null;
    },
    signal?: AbortSignal
  ): Promise<import('../types').AttributeAgreementResult> {
    return authFetch('/stats/attribute-msa', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  },

  async generateCustomOptimalDoe(
    payload: {
      factors: import('../types').DOEFactorSpec[];
      n_runs: number;
      model_order?: RSMModelOrder;
      criterion?: 'D' | 'I';
      constraints?: Array<{ coefficients: Record<string, number>; rhs: number }>;
      n_starts?: number;
      seed?: number;
    },
    signal?: AbortSignal
  ): Promise<import('../types').CustomOptimalDoeResult> {
    return authFetch('/doe/custom-optimal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  },

  async runMonteCarloRsm(
    payload: {
      factors: import('../types').DOEFactorSpec[];
      terms: Array<{ term: string; coef: number }>;
      rmse: number;
      nominal_natural: Record<string, number>;
      factor_noise_std_natural: Record<string, number>;
      lsl?: number | null;
      usl?: number | null;
      n_samples?: number;
      seed?: number;
    },
    signal?: AbortSignal
  ): Promise<import('../types').MonteCarloRsmResult> {
    return authFetch('/doe/monte-carlo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  },

  async runBatchMpca(
    payload: {
      dataset_id: string;
      batch_id_column: string;
      feature_columns: string[];
      time_column?: string;
      n_time_slices?: number;
      n_components?: number;
      alpha?: number;
      reference_batches?: string[];
    },
    signal?: AbortSignal
  ): Promise<import('../types').BatchMpcaResult> {
    return authFetch('/fdd/batch-mpca', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  },

  async listProjects(signal?: AbortSignal): Promise<{
    projects: import('../types').ProjectListItem[];
    storage_backend: 'filesystem' | 'memory';
  }> {
    return authFetch('/projects', { signal });
  },

  async saveProject(
    payload: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<{
    project: import('../types').ProjectListItem;
    storage_backend: 'filesystem' | 'memory';
  }> {
    return authFetch('/projects/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  },

  async exportProjectBlob(projectId: string, gzip = false): Promise<Blob> {
    const [apiBase, token] = await Promise.all([getApiBase(), ensureSession()]);
    const res = await fetch(
      `${apiBase}/projects/${encodeURIComponent(projectId)}/export${gzip ? '?gzip=1' : ''}`,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const err = await res.json();
        detail = err.detail || detail;
      } catch {
        // ignore
      }
      throw new Error(detail);
    }
    return res.blob();
  },

  async importProject(
    snapshotJson: unknown,
    signal?: AbortSignal
  ): Promise<import('../types').ProjectImportResponse> {
    return authFetch('/projects/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(snapshotJson),
      signal,
    });
  },

  async deleteProject(
    projectId: string,
    signal?: AbortSignal
  ): Promise<{ deleted: boolean; id: string }> {
    return authFetch(`/projects/${encodeURIComponent(projectId)}`, {
      method: 'DELETE',
      signal,
    });
  },

  async listSavedModels(signal?: AbortSignal): Promise<SavedModelListResponse> {
    return authFetch<SavedModelListResponse>('/fdd/models', { signal });
  },

  async saveModel(
    payload: SaveModelPayload,
    signal?: AbortSignal
  ): Promise<{ model: SavedModelMetadata; storage_backend?: string }> {
    return authFetch('/fdd/models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  },

  async deleteSavedModel(
    modelId: string,
    signal?: AbortSignal
  ): Promise<{ deleted: boolean; id: string }> {
    return authFetch(`/fdd/models/${encodeURIComponent(modelId)}`, {
      method: 'DELETE',
      signal,
    });
  },

  async scoreSavedModel(
    modelId: string,
    datasetId: string,
    signal?: AbortSignal
  ): Promise<ScoreSavedModelResponse> {
    return authFetch<ScoreSavedModelResponse>(
      `/fdd/models/${encodeURIComponent(modelId)}/score`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataset_id: datasetId }),
        signal,
      }
    );
  },

  // --- Phase 3: Live Equipment Monitoring & Streaming FDD ---

  async createLiveStream(
    payload: {
      name?: string;
      kind: import('../types').LiveStreamKind;
      interval_ms?: number;
      max_buffer?: number;
      alarm_limits?: Array<{
        column: string;
        tag_id: string;
        lo?: number | null;
        hi?: number | null;
        lolo?: number | null;
        hihi?: number | null;
      }>;
      pca_model_id?: string | null;
      pls_model_id?: string | null;
      custom_tags?: Array<{
        tagId: string;
        nominal: number;
        noiseStd?: number;
        units?: string;
        kind?: string;
      }>;
      modbus_config?: {
        host: string;
        port?: number;
        unitId?: number;
        pollIntervalMs?: number;
        timeoutMs?: number;
        registers: Array<{
          tag: string;
          address: number;
          functionCode?: 3 | 4;
          dataType?: 'int16' | 'uint16' | 'float32';
          scale?: number;
          offset?: number;
        }>;
      };
      opcua_config?: {
        endpointUrl: string;
        pollIntervalMs?: number;
        timeoutMs?: number;
        authHeader?: string;
        nodes: Array<{
          tag: string;
          nodeId: string;
          scale?: number;
          offset?: number;
        }>;
      };
    },
    signal?: AbortSignal
  ): Promise<{ stream: import('../types').LiveStreamSummary }> {
    return authFetch('/live/streams', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  },

  async listLiveStreams(
    signal?: AbortSignal
  ): Promise<{ streams: import('../types').LiveStreamSummary[] }> {
    return authFetch('/live/streams', { signal });
  },

  async getLiveEventsUrl(streamId: string): Promise<{ url: string; apiBase: string }> {
    const [apiBase, token] = await Promise.all([getApiBase(), ensureSession()]);
    return {
      apiBase,
      url: `${apiBase}/live/streams/${encodeURIComponent(streamId)}/events?token=${encodeURIComponent(token)}`,
    };
  },

  async injectLiveFault(
    streamId: string,
    fault: string,
    signal?: AbortSignal
  ): Promise<{ stream: import('../types').LiveStreamSummary }> {
    return authFetch(`/live/streams/${encodeURIComponent(streamId)}/fault`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fault }),
      signal,
    });
  },

  async bindLiveModels(
    streamId: string,
    payload: {
      pca_model_id?: string | null;
      pls_model_id?: string | null;
      alarm_limits?: Array<{
        column: string;
        tag_id: string;
        lo?: number | null;
        hi?: number | null;
        lolo?: number | null;
        hihi?: number | null;
      }>;
    },
    signal?: AbortSignal
  ): Promise<{ stream: import('../types').LiveStreamSummary }> {
    return authFetch(`/live/streams/${encodeURIComponent(streamId)}/models`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  },

  async ingestLiveSamples(
    streamId: string,
    payload:
      | { timestamp?: string; tags: Record<string, unknown> }
      | { samples: Array<{ timestamp?: string; tags: Record<string, unknown> }> },
    signal?: AbortSignal
  ): Promise<{ accepted: number; latest: import('../types').LiveTickEvent | null }> {
    return authFetch(`/live/streams/${encodeURIComponent(streamId)}/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  },

  async getLiveAlarms(
    streamId: string,
    signal?: AbortSignal
  ): Promise<{ alarms: import('../types').LiveAlarmRecord[] }> {
    return authFetch(`/live/streams/${encodeURIComponent(streamId)}/alarms`, { signal });
  },

  async ackLiveAlarm(
    streamId: string,
    tagId?: string,
    signal?: AbortSignal
  ): Promise<{ active_alarms: import('../types').LiveAlarmRecord[] }> {
    return authFetch(`/live/streams/${encodeURIComponent(streamId)}/alarms/ack`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(tagId ? { tag_id: tagId } : {}),
      signal,
    });
  },

  async shelveLiveAlarm(
    streamId: string,
    tagId: string,
    minutes = 15,
    signal?: AbortSignal
  ): Promise<{ active_alarms: import('../types').LiveAlarmRecord[] }> {
    return authFetch(`/live/streams/${encodeURIComponent(streamId)}/alarms/shelve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tag_id: tagId, minutes }),
      signal,
    });
  },

  async snapshotLiveStream(
    streamId: string,
    signal?: AbortSignal
  ): Promise<{ dataset_info: DatasetInfo; rows: Record<string, unknown>[] }> {
    return authFetch(`/live/streams/${encodeURIComponent(streamId)}/snapshot`, {
      method: 'POST',
      signal,
    });
  },

  async stopLiveStream(
    streamId: string,
    signal?: AbortSignal
  ): Promise<{ deleted: boolean; stream_id: string }> {
    return authFetch(`/live/streams/${encodeURIComponent(streamId)}`, {
      method: 'DELETE',
      signal,
    });
  },

  async getAlarmRationalization(
    streamId: string,
    signal?: AbortSignal
  ): Promise<import('../types').AlarmRationalizationReport> {
    return authFetch(`/live/streams/${encodeURIComponent(streamId)}/alarm-rationalization`, {
      signal,
    });
  },

  async runAlarmAudit(
    payload: {
      dataset_id?: string;
      stream_id?: string;
      tag_limits?: Array<{
        tag_id: string;
        column: string;
        lo?: number | null;
        hi?: number | null;
        lolo?: number | null;
        hihi?: number | null;
      }>;
      deadband_pct?: number;
      stale_minutes?: number;
      sample_interval_sec?: number;
    },
    signal?: AbortSignal
  ): Promise<
    import('../types').AlarmRationalizationReport & {
      source: 'dataset' | 'live_stream';
      auto_limits_derived?: boolean;
      evaluated_tags?: number;
    }
  > {
    return authFetch('/analytics/alarm-audit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  },

  async runFopdtId(
    payload: {
      dataset_id: string;
      mv_column: string;
      pv_column: string;
      time_column?: string | null;
      dt?: number;
    },
    signal?: AbortSignal
  ): Promise<import('../types').FopdtIdResult> {
    return authFetch('/control/fopdt-id', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  },

  async simulatePid(
    payload: {
      kp: number;
      tau: number;
      theta: number;
      kc: number;
      tau_i: number;
      tau_d?: number;
      sp_step?: number;
      disturbance_step?: number;
      disturbance_time?: number;
      sim_duration?: number;
      dt?: number;
      op_min?: number;
      op_max?: number;
      valve_stiction_pct?: number;
    },
    signal?: AbortSignal
  ): Promise<import('../types').PidSimulateResult> {
    return authFetch('/control/pid-simulate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  },

  async runClpm(
    payload: {
      dataset_id: string;
      pv_column: string;
      sp_column?: string | null;
      sp_constant?: number | null;
      op_column?: string | null;
      op_min?: number;
      op_max?: number;
      prediction_horizon?: number;
    },
    signal?: AbortSignal
  ): Promise<import('../types').ClpmResult> {
    return authFetch('/control/clpm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
  },
};
