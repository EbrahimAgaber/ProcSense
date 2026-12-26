export type CellValue = string | number | boolean | null;

export interface TabularDataset {
  columns: string[];
  rows: Record<string, CellValue>[];
  badQualityCounts?: Record<string, number>;
}

export interface ColumnSummary {
  name: string;
  dtype: string;
  is_numeric: boolean;
  missing_count: number;
  bad_quality_count?: number;
  is_constant?: boolean;
  is_frozen?: boolean;
  frozen_run_max?: number;
  mean: number | null;
  std: number | null;
  min: number | null;
  max: number | null;
  q25: number | null;
  median: number | null;
  q75: number | null;
}

export interface DatasetUploadResponse {
  dataset_id: string;
  filename: string;
  rows: number;
  cols: number;
  columns: ColumnSummary[];
  preview: Record<string, CellValue>[];
  bad_quality_total?: number;
  frozen_columns?: string[];
}

export interface DatasetRowsResponse {
  dataset_id: string;
  total_rows: number;
  offset: number;
  limit: number;
  rows: Record<string, CellValue>[];
}

export interface DataCleanRequest {
  dataset_id: string;
  strategy?: 'drop' | 'ffill' | 'mean' | 'median';
  columns?: string[] | null;
}

export interface PCARequest {
  dataset_id: string;
  feature_columns: string[];
  label_column?: string | null;
  normal_label?: string | null;
  n_components?: number | null;
  variance_threshold?: number;
  confidence?: number;
  baseline_rows?: number | null;
  baseline_start_row?: number | null;
  baseline_end_row?: number | null;
  lag_order?: number;
}

export interface PCAResponse {
  model_id: string;
  dataset_id: string;
  feature_columns: string[];
  n_components: number;
  lag_order: number;
  augmented_feature_count: number;
  explained_variance_ratio: number[];
  cumulative_variance: number[];
  t2_limit: number;
  spe_limit: number;
  t2_values: number[];
  spe_values: number[];
  t2_alarms: boolean[];
  spe_alarms: boolean[];
  timestamps: (string | number)[];
  labels: string[] | null;
  alarm_rate_normal: number | null;
  detection_rate_fault: number | null;
  baseline_warning?: string | null;
  constant_columns?: string[];
}

export interface PCAContributionRequest {
  model_id: string;
  row_index: number;
}

export interface PCAContributionResponse {
  row_index: number;
  t2_value: number;
  spe_value: number;
  t2_limit: number;
  spe_limit: number;
  t2_contributions: Record<string, number>;
  spe_contributions: Record<string, number>;
  top_sensor: string;
  is_alarmed: boolean;
  root_cause_sensor: string | null;
  method?: 'rbc' | 'cdc';
}

export interface TagAlarmLimit {
  column: string;
  tag_id: string;
  lo?: number | null;
  hi?: number | null;
  lolo?: number | null;
  hihi?: number | null;
}

export type SupervisedModelType = 'random_forest' | 'xgboost' | 'svm';
export type SplitStrategy = 'chronological' | 'stratified';

export interface SupervisedFDDRequest {
  dataset_id: string;
  feature_columns: string[];
  label_column: string;
  normal_label?: string;
  model_type?: SupervisedModelType;
  split_strategy?: SplitStrategy;
  test_size?: number;
  alarm_limits?: TagAlarmLimit[];
}

export interface EpisodeDetectionDelay {
  fault_label: string;
  episode_start_idx: number;
  ml_detect_idx: number | null;
  ml_delay_steps: number | null;
  alarm_detect_idx: number | null;
  alarm_delay_steps: number | null;
  lead_time_advantage: number | null;
  evaluation_scope?: 'test_only' | 'partial_test' | 'train_only';
}

export interface SupervisedFDDResponse {
  model_id: string;
  model_type: string;
  model_description?: string;
  split_strategy: string;
  effective_split_mode?: 'global_chronological' | 'episode_blocked_chronological' | 'block_stratified';
  split_warning?: string | null;
  classes: string[];
  accuracy: number;
  macro_f1: number;
  far: number | null;
  mdr: number | null;
  confusion_matrix: number[][];
  feature_importance: Record<string, number>;
  predictions: string[];
  prediction_confidence: number[];
  is_test: boolean[];
  detection_delays: EpisodeDetectionDelay[];
  per_class_metrics?: Array<{
    label: string;
    precision: number;
    recall: number;
    f1: number;
    support: number;
  }>;
}

export interface InstrumentNoiseConfig {
  column: string;
  instrument_class?: 'TT' | 'LT' | 'FT' | 'PT' | 'AT' | 'OP' | 'CUSTOM';
  sigma: number;
}

export interface NoiseStressTestRequest {
  dataset_id: string;
  feature_columns: string[];
  label_column: string;
  normal_label?: string;
  model_type?: SupervisedModelType;
  split_strategy?: SplitStrategy;
  test_size?: number;
  noise_configs: InstrumentNoiseConfig[];
  noise_multiplier?: number;
  augmentation_copies?: number;
}

export interface NoiseMetricBlock {
  accuracy: number;
  macro_f1: number;
  far: number | null;
  mdr: number | null;
  confusion_matrix: number[][];
}

export interface NoiseStressTestResponse {
  classes: string[];
  model_type: string;
  noise_multiplier: number;
  augmentation_prior_range?: string;
  applied_sigmas: Record<string, number>;
  clean_on_clean: NoiseMetricBlock;
  augmented_on_clean: NoiseMetricBlock;
  clean_on_noisy: NoiseMetricBlock;
  augmented_on_noisy: NoiseMetricBlock;
  sweep_multipliers: number[];
  sweep_clean_far: (number | null)[];
  sweep_clean_mdr: (number | null)[];
  sweep_aug_far: (number | null)[];
  sweep_aug_mdr: (number | null)[];
}

export interface DatasetEntry {
  datasetId: string;
  filename: string;
  table: TabularDataset;
}

export interface PCAModelEntry {
  modelId: string;
  datasetId: string;
  featureColumns: string[];
  lagOrder?: number;
  mean: number[];
  std: number[];
  components: number[][];
  eigenvalues: number[];
  t2Limit: number;
  speLimit: number;
  t2Values: number[];
  speValues: number[];
  xScaled: number[][];
}

// --- P2-2: PLS1 Soft-Sensor Modeling ---

export interface PLSRequest {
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
}

export interface PLSVipItem {
  feature: string;
  vip: number;
  coef_std: number;
  coef_natural: number;
}

export interface PLSResponse {
  model_id?: string;
  dataset_id: string;
  target_column: string;
  predictor_columns: string[];
  n_components: number;
  n_train: number;
  n_val: number;
  n_total: number;
  r2_cal: number;
  q2_val: number;
  rmsec: number;
  rmsep: number;
  mae_val: number;
  bias_val: number;
  x_var_explained: number[];
  y_var_explained: number[];
  vip_scores: PLSVipItem[];
  intercept_natural: number;
  timestamps: (string | number)[];
  actual: number[];
  predicted: number[];
  residuals: number[];
  is_val: boolean[];
  t2_values: number[];
  t2_limit: number;
  spe_values?: number[];
  spe_limit?: number;
  dmodx_values?: number[];
  dmodx_limit?: number;
  cv_q2?: number;
  rmsecv?: number;
  extrapolation_rate_val: number;
  equation_summary: string;
  warning: string | null;
}

export interface PLSModelEntry {
  modelId: string;
  datasetId: string;
  featureColumns: string[];
  targetColumn: string;
  nComponents: number;
  xMean: number[];
  xStd: number[];
  yMean: number;
  yStd: number;
  beta: number[];
  wStar: number[][];
  pLoadings: number[][];
  scoreVar: number[];
  s0: number;
  t2Limit: number;
  speLimit: number;
  dmodxLimit: number;
}

export interface SupervisedModelEntry {
  modelId: string;
  datasetId: string;
  modelType: SupervisedModelType;
  featureColumns: string[];
  labelColumn: string;
  classes: string[];
}

// --- Phase 3: SPC & Stats (Minitab Core) ---

export type SPCChartType = 'imr' | 'xbar_r' | 'xbar_s' | 'ewma' | 'cusum' | 'p' | 'np' | 'c' | 'u';

export interface SPCRequest {
  dataset_id: string;
  column: string;
  chart_type?: SPCChartType;
  subgroup_size?: number;
  sample_size_column?: string | null;
  ewma_lambda?: number;
  ewma_L?: number;
  cusum_k?: number;
  cusum_h?: number;
  label_column?: string | null;
  normal_label?: string | null;
  use_normal_baseline?: boolean;
  baseline_start_row?: number | null;
  baseline_end_row?: number | null;
}

export interface SPCViolation {
  index: number;
  row_index: number;
  timestamp: string | number;
  value: number;
  rule: string;
  description: string;
  severity: 'crit' | 'warn';
}

export interface SPCSeries {
  title: string;
  y_label: string;
  x: (string | number)[];
  row_indices: number[];
  values: number[];
  secondary_values?: number[] | null;
  secondary_name?: string | null;
  cl: number;
  ucl: number | number[];
  lcl: number | number[];
  ooc_mask: boolean[];
}

export interface SPCResponse {
  column: string;
  chart_type: SPCChartType;
  n_points: number;
  baseline_count: number;
  mean: number;
  sigma_within: number;
  sigma_overall: number;
  ooc_count: number;
  ooc_rate: number;
  primary_chart: SPCSeries;
  secondary_chart: SPCSeries | null;
  violations: SPCViolation[];
}

export interface CapabilityRequest {
  dataset_id: string;
  column: string;
  lsl: number;
  usl: number;
  target?: number | null;
  label_column?: string | null;
  normal_label?: string | null;
  normal_only?: boolean;
  use_box_cox?: boolean;
}

export interface CapabilityResponse {
  column: string;
  n: number;
  mean: number;
  std_overall: number;
  std_within: number;
  min: number;
  max: number;
  lsl: number;
  usl: number;
  target: number;
  cp: number;
  cpk: number;
  cpl: number;
  cpu: number;
  pp: number;
  ppk: number;
  cpm: number;
  sigma_level: number;
  ppm_below_lsl_expected: number;
  ppm_above_usl_expected: number;
  ppm_total_expected: number;
  ppm_observed: number;
  ad_statistic: number;
  ad_pvalue: number;
  is_normal: boolean;
  histogram_values: number[];
  curve_x: number[];
  curve_within_y: number[];
  curve_overall_y: number[];
  qq_theoretical: number[];
  qq_observed: number[];
  qq_fit_y: number[];
  non_normal_capability?: {
    method: string;
    p0135: number;
    p50: number;
    p99865: number;
    cp: number | null;
    cpk: number | null;
  };
  box_cox?: {
    lambda: number;
    rounded_lambda: number;
    shift: number;
    ad_pvalue_before: number;
    ad_pvalue_after: number;
    cp_transformed: number | null;
    cpk_transformed: number | null;
    pp_transformed: number | null;
    ppk_transformed: number | null;
  };
  z_bench?: number | null;
  confidence_intervals?: {
    alpha: number;
    cp: [number, number] | null;
    cpk: [number, number] | null;
    pp: [number, number] | null;
    ppk: [number, number] | null;
  };
  distribution_id?: Array<{
    distribution: 'Normal' | 'Lognormal' | 'Weibull' | 'Gamma' | 'Exponential';
    parameters: Record<string, number>;
    ad_statistic: number;
    log_likelihood: number;
    aic: number;
    pp: number | null;
    ppk: number | null;
    ppm_expected: number;
    z_bench: number | null;
    is_best_fit: boolean;
  }>;
}

export interface RegressionRequest {
  dataset_id: string;
  response_column: string;
  predictor_columns: string[];
  label_column?: string | null;
  normal_label?: string | null;
  normal_only?: boolean;
}

export interface RegressionCoefficient {
  term: string;
  estimate: number;
  std_error: number;
  t_stat: number;
  p_value: number;
  vif: number | null;
  significant: boolean;
}

export interface AnovaRow {
  source: string;
  df: number;
  ss: number;
  ms: number | null;
  f_stat: number | null;
  p_value: number | null;
}

export interface RegressionResponse {
  response_column: string;
  predictor_columns: string[];
  n: number;
  r_squared: number;
  adj_r_squared: number;
  rmse: number;
  f_stat: number;
  f_pvalue: number;
  t_critical_05: number;
  equation: string;
  coefficients: RegressionCoefficient[];
  anova: AnovaRow[];
  actual: number[];
  fitted: number[];
  residuals: number[];
  row_indices: number[];
  correlation_labels: string[];
  correlation_matrix: number[][];
  cooks_d?: number[];
  leverage?: number[];
  pred_ci_low?: number[];
  pred_ci_high?: number[];
  diagnostics?: {
    durbin_watson: number;
    autocorrelation_flag: 'positive' | 'negative' | 'none';
    outlier_count: number;
    outlier_indices: number[];
    max_cooks_d?: number;
    high_influence_count?: number;
    high_influence_indices?: number[];
    leverage_threshold?: number;
  };
}

// --- Phase 4: DOE & Response Surface Methodology (RSM) ---

export type DOEDesignType =
  | 'full_factorial'
  | 'fractional_factorial'
  | 'ccd_rotatable'
  | 'ccd_face'
  | 'box_behnken'
  | 'plackett_burman'
  | 'definitive_screening'
  | 'mixture_simplex';
export type RSMModelOrder = 'linear' | '2fi' | 'quadratic';
export type OptimizationGoal = 'maximize' | 'minimize' | 'target';

export interface DOEFactorSpec {
  id: string; // e.g. 'A'..'H'
  name: string;
  units: string;
  low: number;
  high: number;
  type?: 'continuous' | 'categorical';
  levels?: string[]; // optional discrete level labels when type === 'categorical'
}

export interface DOERunRow {
  std_order: number;
  run_order: number;
  point_type: 'Corner' | 'Axial' | 'Center';
  block?: number;
  coded: Record<string, number>;
  natural: Record<string, number>;
  categorical?: Record<string, string>;
  response: number | null;
  responses?: Record<string, number | null>;
}

export interface DOEGenerateRequest {
  design_type: DOEDesignType;
  factors: DOEFactorSpec[];
  center_points?: number;
  blocks?: number;
  randomize?: boolean;
  seed?: number;
}

export interface DOEGenerateResponse {
  design_type: DOEDesignType;
  alpha: number;
  factors: DOEFactorSpec[];
  runs: DOERunRow[];
  supports_quadratic: boolean;
}

export interface DOESimulateRequest {
  factors: DOEFactorSpec[];
  runs: DOERunRow[];
  noise_std?: number;
  seed?: number;
}

export interface DOESimulateResponse {
  runs: DOERunRow[];
  response_name: string;
}

export interface RSMAnalyzeRequest {
  factors: DOEFactorSpec[];
  runs: DOERunRow[];
  response_name?: string;
  model_order?: RSMModelOrder;
  goal?: OptimizationGoal;
  target_value?: number | null;
  surface_x_factor?: string;
  surface_y_factor?: string;
  hold_values?: Record<string, number>; // coded hold values for non-plotted factors
}

export interface RSMTermResult {
  term: string;
  label: string;
  kind: 'intercept' | 'linear' | 'square' | 'interaction';
  coef: number;
  effect: number | null;
  std_error: number;
  t_stat: number;
  p_value: number;
  significant: boolean;
}

export interface RSMMainEffectPoint {
  factor_id: string;
  factor_name: string;
  levels_natural: number[];
  levels_coded: number[];
  means: number[];
}

export interface RSMProfileSlice {
  factor_id: string;
  factor_name: string;
  units: string;
  x_natural: number[];
  y_pred: number[];
  opt_natural: number;
}

export interface RSMOptimizationResult {
  goal: OptimizationGoal;
  target_value: number | null;
  optimal_coded: Record<string, number>;
  optimal_natural: Record<string, number>;
  predicted_response: number;
  ci_low_95: number;
  ci_high_95: number;
  desirability: number;
}

export interface RSMAnalyzeResponse {
  response_name: string;
  model_order: RSMModelOrder;
  n_runs: number;
  r_squared: number;
  adj_r_squared: number;
  pred_r_squared: number;
  rmse: number;
  f_stat: number;
  f_pvalue: number;
  lack_of_fit_f: number | null;
  lack_of_fit_p: number | null;
  t_critical_05: number;
  coded_equation: string;
  terms: RSMTermResult[];
  anova: AnovaRow[];
  actual: number[];
  predicted: number[];
  residuals: number[];
  run_orders: number[];
  main_effects: RSMMainEffectPoint[];
  surface_x_id: string;
  surface_y_id: string;
  surface_x_natural: number[];
  surface_y_natural: number[];
  surface_z: number[][];
  optimization: RSMOptimizationResult;
  profiler_slices: RSMProfileSlice[];
  aliasing_note?: string;
}

// --- P1-1: Multi-Response DOE / RSM Desirability & Overlaid Contour Plots ---

export interface MultiResponseSpec {
  id: string;
  name: string;
  units?: string;
  goal: OptimizationGoal;
  lower: number;
  upper: number;
  target?: number | null;
  weight?: number;
  shape_s?: number;
  shape_t?: number;
}

export interface DOEMultiSimulateRequest {
  factors: DOEFactorSpec[];
  runs: DOERunRow[];
  noise_std?: number;
  seed?: number;
}

export interface DOEMultiSimulateResponse {
  runs: DOERunRow[];
  response_specs: MultiResponseSpec[];
}

export interface MultiResponseRSMRequest {
  factors: DOEFactorSpec[];
  runs: DOERunRow[];
  responses: MultiResponseSpec[];
  model_order?: RSMModelOrder;
  surface_x_factor?: string;
  surface_y_factor?: string;
  hold_values?: Record<string, number>;
}

export interface MultiResponseModelSummary {
  response_id: string;
  response_name: string;
  units: string;
  goal: OptimizationGoal;
  lower: number;
  upper: number;
  target: number | null;
  weight: number;
  model_order: RSMModelOrder;
  n_runs: number;
  r_squared: number;
  adj_r_squared: number;
  pred_r_squared: number;
  rmse: number;
  f_stat: number;
  f_pvalue: number;
  lack_of_fit_p: number | null;
  coded_equation: string;
  terms: RSMTermResult[];
  anova: AnovaRow[];
  predicted_at_optimum: number;
  ci_low_95: number;
  ci_high_95: number;
  individual_desirability: number;
}

export interface MultiResponseRSMResponse {
  feasible: boolean;
  feasibility_message: string | null;
  composite_desirability: number;
  optimal_coded: Record<string, number>;
  optimal_natural: Record<string, number>;
  models: MultiResponseModelSummary[];
  surface_x_id: string;
  surface_y_id: string;
  surface_x_natural: number[];
  surface_y_natural: number[];
  desirability_grid: number[][];
  feasible_mask: boolean[][];
  feasible_fraction: number;
  response_grids: Record<string, number[][]>;
}

// --- P0-4: Persistent Project Snapshot (.procsense.json) ---

export interface ProjectSnapshotMetadata {
  id: string;
  name: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
  appVersion: string;
}

export interface ProjectSnapshot {
  schemaVersion: '1.0' | '1.1';
  metadata: ProjectSnapshotMetadata;
  pid: {
    nodes: unknown[];
    edges: unknown[];
    tagRegistry: Record<string, unknown>;
    faultNodeMap?: Record<string, string[]>;
    theme?: 'dark' | 'light' | 'blueprint';
    viewport?: { x: number; y: number; zoom: number } | null;
    sheets?: unknown[];
    activeSheetId?: string;
  };
  dataset: {
    datasetId: string;
    filename: string;
    table: TabularDataset;
    cleaningStrategy?: string | null;
  } | null;
  analytics: {
    pcaResult?: PCAResponse | unknown | null;
    pcaModel?: PCAModelEntry | null;
    plsResult?: PLSResponse | unknown | null;
    plsModel?: PLSModelEntry | null;
    supervisedResult?: SupervisedFDDResponse | unknown | null;
    noiseStressResult?: NoiseStressTestResponse | unknown | null;
    spcResult?: SPCResponse | unknown | null;
    capabilityResult?: CapabilityResponse | unknown | null;
    regressionResult?: RegressionResponse | unknown | null;
    hypothesisResult?: unknown | null;
    gageRRResult?: unknown | null;
    reliabilityResult?: unknown | null;
    logisticResult?: unknown | null;
    batchMpcaResult?: unknown | null;
    fopdtResult?: unknown | null;
    pidResult?: unknown | null;
    clpmResult?: unknown | null;
    monteCarloResult?: unknown | null;
  };
  doe: {
    designType?: DOEDesignType;
    factors?: DOEFactorSpec[];
    runs?: DOERunRow[];
    responseName?: string;
    multiResponses?: MultiResponseSpec[];
    rsmResult?: RSMAnalyzeResponse | unknown | null;
    multiRsmResult?: MultiResponseRSMResponse | unknown | null;
  } | null;
}

export interface ProjectListItem {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  schemaVersion: '1.0' | '1.1';
  hasDataset: boolean;
  datasetFilename: string | null;
}

