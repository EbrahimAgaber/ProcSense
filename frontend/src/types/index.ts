import type { Edge, Node } from '@xyflow/react';

export type PIDNodeKind =
  | 'cstr'
  | 'column'
  | 'heatExchanger'
  | 'pump'
  | 'tank'
  | 'valve'
  | 'sensor'
  | 'controller'
  | 'compressor'
  | 'separator'
  | 'heater'
  | 'sis'
  | 'psv'
  | 'offPageConnector'
  | 'checkValve'
  | 'gateValve'
  | 'mixer'
  | 'filter'
  | 'boiler'
  | 'flare'
  | 'streamFlag'
  | 'autoclave'
  | 'fixedBedReactor'
  | 'mfc'
  | 'syringePump'
  | 'gcAnalyzer'
  | 'tubeFurnace'
  | 'condenser'
  | 'gasCylinder';

export type SheetDiscipline = 'pfd' | 'pid' | 'experimental';

export interface DrawingTitleBlock {
  drawingNumber: string;
  sheetTitle: string;
  plantName: string;
  revision: string;
  drawnBy: string;
  checkedBy: string;
  approvedBy: string;
  issueDate: string;
  scale: string;
  notes?: string;
}

export interface StreamData {
  streamNo?: string;
  name?: string;
  phase?: 'Liquid' | 'Vapor' | 'Two-Phase' | 'Solid';
  massFlowKgH?: number | null;
  moleFlowKmolH?: number | null;
  vaporFraction?: number | null;
  temperatureC?: number | null;
  pressureBar?: number | null;
  compositionSummary?: string;
  lineNumber?: string;
  nominalSize?: string;
  pipeSpec?: string;
  insulation?: string;
}

export interface FlowsheetUnderlay {
  filename: string;
  imageDataUrl: string;
  width: number;
  height: number;
  opacity: number;
  scale: number;
  offsetX: number;
  offsetY: number;
  locked: boolean;
  pageNumber?: number;
  pageCount?: number;
}

export interface FlowsheetSheet {
  id: string;
  name: string;
  discipline: SheetDiscipline;
  nodes: PIDNode[];
  edges: PIDEdge[];
  titleBlock: DrawingTitleBlock;
  underlay?: FlowsheetUnderlay | null;
}

export type PDFPagePreset =
  | 'a4'
  | 'a3'
  | 'a2'
  | 'a1'
  | 'ansi_a'
  | 'ansi_b'
  | 'ansi_c'
  | 'ansi_d'
  | 'custom';

export interface PDFExportOptions {
  preset: PDFPagePreset;
  orientation: 'landscape' | 'portrait';
  unit: 'mm' | 'in';
  customWidth: number;
  customHeight: number;
  mode: 'fit-single' | 'all-sheets' | 'tiled-poster';
  tileCols: number;
  tileRows: number;
  dpi: 150 | 200 | 300;
  includeTitleBlock: boolean;
  includeZoneGrid: boolean;
  includeLegend: boolean;
  includeStreamTable: boolean;
  includeEquipmentIndex: boolean;
  includeCoverPage?: boolean;
  includeInstrumentIndex?: boolean;
  includeAnalyticsSummary?: boolean;
  clientName?: string;
  preparedBy?: string;
}

export type InstrumentClass = 'TT' | 'LT' | 'FT' | 'PT' | 'AT' | 'OP' | 'CUSTOM';

export type EdgeStreamType = 'process' | 'utility' | 'signal' | 'electrical' | 'pneumatic';

export type AlarmSeverity = 'normal' | 'lo' | 'hi' | 'lolo' | 'hihi' | 'bad_quality';

export interface TagSpec {
  tagId: string;
  nodeId: string;
  kind: PIDNodeKind;
  description: string;
  units: string;
  instrumentClass: InstrumentClass;
  normalMin?: number;
  normalMax?: number;
  lo?: number;
  hi?: number;
  lolo?: number;
  hihi?: number;
  deadband?: number;
  mappedColumn?: string;
}

export type FontFamilyKey = 'jakarta' | 'inter' | 'mono' | 'arial' | 'georgia';

export type RibbonTabId = 'home' | 'pid' | 'analytics' | 'view';

export type FddSubTab = 'pca' | 'pls' | 'batch' | 'control' | 'alarms' | 'supervised' | 'noise';

export type StatsSubTab = 'spc' | 'capability' | 'hypothesis' | 'msa' | 'regression' | 'graph';

export type PidCanvasCommandType =
  | 'fitView'
  | 'zoomIn'
  | 'zoomOut'
  | 'exportPng'
  | 'exportSvg'
  | 'exportPdf'
  | 'openPdfModal'
  | 'openAspenModal'
  | 'importJson';

export interface PidCanvasCommand {
  id: number;
  type: PidCanvasCommandType;
}

export interface PIDNodeVisualStyle {
  fontFamily?: FontFamilyKey;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  textColor?: string;
  fillColor?: string;
  strokeColor?: string;
  strokeWidth?: number;
}

export interface AppearanceSettings {
  fontFamily: FontFamilyKey;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  textColor: string;
  fillColor: string;
  strokeColor: string;
  strokeWidth: number;
  edgeStrokeWidth: number;
  density: 'compact' | 'comfortable';
  numberDecimals: number;
  showGrid: boolean;
  snapToGrid: boolean;
  showMinimap: boolean;
  showTelemetryBadges: boolean;
  showPalette: boolean;
  showInspector: boolean;
  ribbonCollapsed: boolean;
}

export interface PIDNodeData extends Record<string, unknown> {
  tagId: string;
  kind: PIDNodeKind;
  label: string;
  subtitle?: string;
  failSafe?: 'FC' | 'FO' | 'FL';
  visualStyle?: PIDNodeVisualStyle;
  linkedSheetId?: string;
  linkedConnectorTag?: string;
  connectorDirection?: 'to' | 'from';
  streamNo?: string;
}

export type PIDNode = Node<PIDNodeData>;
export type PIDEdge = Edge<{ streamType?: EdgeStreamType; stream?: StreamData }>;

export interface ColumnSummary {
  name: string;
  dtype: string;
  is_numeric: boolean;
  missing_count: number;
  bad_quality_count?: number;
  is_constant?: boolean;
  is_frozen?: boolean;
  frozen_run_max?: number;
  mean?: number | null;
  std?: number | null;
  min?: number | null;
  max?: number | null;
  q25?: number | null;
  median?: number | null;
  q75?: number | null;
}

export interface DatasetInfo {
  dataset_id: string;
  filename: string;
  rows: number;
  cols: number;
  columns: ColumnSummary[];
  preview: Record<string, unknown>[];
  bad_quality_total?: number;
  frozen_columns?: string[];
}

export interface PCAResult {
  model_id: string;
  dataset_id: string;
  feature_columns: string[];
  n_components: number;
  lag_order?: number;
  augmented_feature_count?: number;
  explained_variance_ratio: number[];
  cumulative_variance: number[];
  t2_limit: number;
  spe_limit: number;
  t2_values: number[];
  spe_values: number[];
  t2_alarms: boolean[];
  spe_alarms: boolean[];
  timestamps: (number | string)[];
  labels?: string[] | null;
  alarm_rate_normal?: number | null;
  detection_rate_fault?: number | null;
  baseline_warning?: string | null;
  constant_columns?: string[];
}

export interface PLSVipItem {
  feature: string;
  vip: number;
  coef_std: number;
  coef_natural: number;
}

export interface PLSResult {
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
  timestamps: (number | string)[];
  actual: number[];
  predicted: number[];
  residuals: number[];
  is_val: boolean[];
  t2_values: number[];
  t2_limit: number;
  extrapolation_rate_val: number;
  equation_summary: string;
  warning: string | null;
}

export interface PCAContribution {
  row_index: number;
  t2_value: number;
  spe_value: number;
  t2_limit: number;
  spe_limit: number;
  is_alarmed: boolean;
  t2_contributions: Record<string, number>;
  spe_contributions: Record<string, number>;
  top_sensor: string;
  root_cause_sensor: string | null;
}

export interface EpisodeDetectionDelay {
  fault_label: string;
  episode_start_idx: number;
  ml_detect_idx?: number | null;
  ml_delay_steps?: number | null;
  alarm_detect_idx?: number | null;
  alarm_delay_steps?: number | null;
  lead_time_advantage?: number | null;
  evaluation_scope?: 'test_only' | 'partial_test' | 'train_only';
}

export interface SupervisedFDDResult {
  model_id: string;
  model_type: string;
  model_description?: string;
  split_strategy: string;
  effective_split_mode?: 'chronological_global' | 'chronological_per_class_fallback' | 'block_stratified';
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
  is_test?: boolean[];
  detection_delays: EpisodeDetectionDelay[];
  per_class_metrics?: Array<{
    label: string;
    precision: number;
    recall: number;
    f1: number;
    support: number;
  }>;
}

export interface NoiseMetricBlock {
  accuracy: number;
  macro_f1: number;
  far: number | null;
  mdr: number | null;
  confusion_matrix: number[][];
}

export interface NoiseStressTestResult {
  classes: string[];
  model_type: string;
  noise_multiplier: number;
  augmentation_prior_range?: string;
  applied_sigmas: Record<string, number>;
  clean_on_clean: NoiseMetricBlock;
  augmented_on_clean?: NoiseMetricBlock;
  clean_on_noisy: NoiseMetricBlock;
  augmented_on_noisy: NoiseMetricBlock;
  sweep_multipliers: number[];
  sweep_clean_far: (number | null)[];
  sweep_clean_mdr: (number | null)[];
  sweep_aug_far: (number | null)[];
  sweep_aug_mdr: (number | null)[];
}

export type ActiveModule = 'pid' | 'worksheet' | 'fdd' | 'stats' | 'doe';

export type SPCChartType = 'imr' | 'xbar_r' | 'xbar_s' | 'ewma' | 'cusum' | 'p' | 'np' | 'c' | 'u';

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

export interface SPCResult {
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
  acf1?: number;
  autocorrelation_warning?: string | null;
}

export interface CapabilityResult {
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
  acf1?: number;
  autocorrelation_warning?: string | null;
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

export type HypothesisTestType =
  | 'one_sample_t'
  | 'two_sample_t'
  | 'paired_t'
  | 'one_way_anova'
  | 'welch_anova'
  | 'two_way_anova'
  | 'mann_whitney'
  | 'kruskal_wallis'
  | 'wilcoxon_signed_rank'
  | 'chi_square';

export interface HypothesisResult {
  test_type: HypothesisTestType;
  test_title: string;
  alpha: number;
  statistic_name: string;
  statistic: number;
  df: number | string;
  p_value: number;
  reject_null: boolean;
  effect_size_name?: string;
  effect_size?: number;
  ci_low?: number | null;
  ci_high?: number | null;
  levene_f?: number | null;
  levene_p?: number | null;
  summary_text: string;
  groups?: Array<{
    group: string;
    n: number;
    mean: number;
    std: number;
    median: number;
    q25: number;
    q75: number;
    ci_low: number;
    ci_high: number;
    letters?: string;
  }>;
  anova_table?: Array<{
    source: string;
    df: number;
    ss: number;
    ms: number | null;
    f_stat: number | null;
    p_value: number | null;
  }>;
  pairwise?: Array<{
    group_a: string;
    group_b: string;
    diff: number;
    std_error: number;
    statistic: number;
    p_value: number;
    p_bonferroni: number;
    significant: boolean;
  }>;
  contingency?: {
    row_labels: string[];
    col_labels: string[];
    observed: number[][];
    expected: number[][];
  };
  interaction_grid?: {
    factor_a_levels: string[];
    factor_b_levels: string[];
    means: Array<Array<number | null>>;
  };
}

export interface PowerAnalysisResult {
  test_type: 'one_sample_t' | 'two_sample_t' | 'paired_t' | 'one_way_anova' | 'two_proportion';
  solve_for: 'sample_size' | 'power';
  alpha: number;
  effect_size: number;
  sample_size_per_group: number;
  total_sample_size: number;
  achieved_power: number;
  curve_n: number[];
  curve_power: number[];
  summary: string;
}

export interface GageRRResult {
  n_parts: number;
  n_operators: number;
  n_replicates: number;
  n_total: number;
  interaction_pooled: boolean;
  interaction_p: number | null;
  ndc: number;
  pct_study_var_grr: number;
  pct_tolerance_grr: number | null;
  verdict: 'Acceptable' | 'Marginal' | 'Unacceptable';
  verdict_note: string;
  anova_table: Array<{
    source: string;
    df: number;
    ss: number;
    ms: number;
    f_stat: number | null;
    p_value: number | null;
  }>;
  variance_components: Array<{
    source: string;
    var_comp: number;
    pct_contribution: number;
    std_dev: number;
    study_var_6s: number;
    pct_study_var: number;
    pct_tolerance: number | null;
  }>;
  charts: {
    operators: string[];
    parts: string[];
    by_part_means: number[];
    by_operator_means: number[];
    interaction_means: number[][];
    r_chart: {
      labels: string[];
      operator_labels: string[];
      ranges: number[];
      r_bar: number;
      ucl_r: number;
      lcl_r: number;
    };
    xbar_chart: {
      labels: string[];
      operator_labels: string[];
      means: number[];
      x_double_bar: number;
      ucl_x: number;
      lcl_x: number;
    };
  };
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

export interface RegressionResult {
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

export interface ReliabilityResult {
  time_column: string;
  event_column: string | null;
  n_total: number;
  n_events: number;
  n_censored: number;
  median_survival: number | null;
  km_curve: Array<{
    time: number;
    at_risk: number;
    events: number;
    censored: number;
    survival: number;
    ci_low: number;
    ci_high: number;
  }>;
  weibull: {
    shape_beta: number;
    scale_eta: number;
    mtbf: number;
    b10_life: number;
    b50_life: number;
    b90_life: number;
    log_likelihood: number;
    failure_regime: string;
    curve_t: number[];
    curve_survival: number[];
    curve_hazard: number[];
  };
}

export interface LogisticRegressionResult {
  target_column: string;
  positive_label: string;
  predictor_columns: string[];
  n: number;
  n_positive: number;
  n_negative: number;
  log_likelihood: number;
  null_log_likelihood: number;
  mcfadden_r2: number;
  aic: number;
  roc_auc: number;
  accuracy: number;
  coefficients: Array<{
    term: string;
    estimate: number;
    std_error: number;
    wald_z: number;
    p_value: number;
    odds_ratio: number | null;
    or_ci_low: number | null;
    or_ci_high: number | null;
    significant: boolean;
  }>;
  roc_fpr: number[];
  roc_tpr: number[];
  confusion_matrix: { tp: number; fp: number; tn: number; fn: number };
}

export interface AttributeAgreementResult {
  n_items: number;
  n_raters: number;
  rater_columns: string[];
  categories: string[];
  fleiss_kappa: number;
  fleiss_se: number;
  fleiss_z: number;
  fleiss_p: number;
  overall_agreement_pct: number;
  verdict: string;
  pairwise_cohen_kappa: Array<{
    rater_a: string;
    rater_b: string;
    kappa: number;
    agreement_pct: number;
  }>;
  vs_reference?: Array<{
    rater: string;
    accuracy_pct: number;
    kappa: number;
  }>;
}

export interface CustomOptimalDoeResult {
  criterion: 'D' | 'I';
  model_order: RSMModelOrder;
  n_runs: number;
  n_terms: number;
  log_det_xtx: number;
  d_efficiency_pct: number;
  avg_pred_variance: number;
  runs: DOERunRow[];
}

export interface MonteCarloRsmResult {
  n_samples: number;
  mean: number;
  std: number;
  p05: number;
  p50: number;
  p95: number;
  defect_rate_pct: number;
  ppm_below_lsl: number;
  ppm_above_usl: number;
  ppm_total: number;
  cpk_simulated: number | null;
  histogram_sample: number[];
}

export interface BatchMpcaResult {
  batch_id_column: string;
  feature_columns: string[];
  n_batches: number;
  n_reference_batches: number;
  n_time_slices: number;
  n_components: number;
  alpha: number;
  explained_variance_ratio: number[];
  t2_ucl: number;
  spe_ucl: number;
  anomalous_batches: string[];
  batches: Array<{
    batch_id: string;
    is_reference: boolean;
    t2: number;
    spe: number;
    t2_alarm: boolean;
    spe_alarm: boolean;
    anomalous: boolean;
    scores: number[];
    top_contributing_tag: string;
    tag_spe_contributions: Record<string, number>;
  }>;
  corridors: Array<{
    tag: string;
    progress_pct: number[];
    mean: number[];
    upper_3sigma: number[];
    lower_3sigma: number[];
    batch_trajectories: Record<string, number[]>;
  }>;
  interpretation: string;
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
  id: string;
  name: string;
  units: string;
  low: number;
  high: number;
  type?: 'continuous' | 'categorical';
  levels?: string[];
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

export interface DOEGenerateResult {
  design_type: DOEDesignType;
  alpha: number;
  factors: DOEFactorSpec[];
  runs: DOERunRow[];
  supports_quadratic: boolean;
}

export interface DOESimulateResult {
  runs: DOERunRow[];
  response_name: string;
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

export interface RSMResult {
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

export interface DOEMultiSimulateResult {
  runs: DOERunRow[];
  response_specs: MultiResponseSpec[];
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

export interface MultiResponseRSMResult {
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

export interface ProjectListItem {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  schemaVersion: '1.0' | '1.1';
  hasDataset: boolean;
  datasetFilename: string | null;
}

export interface ProjectImportResponse {
  project: ProjectListItem;
  storage_backend: 'filesystem' | 'memory';
  snapshot: {
    schemaVersion: '1.0' | '1.1';
    metadata: {
      id: string;
      name: string;
      description?: string;
      createdAt: string;
      updatedAt: string;
      appVersion: string;
    };
    pid: {
      nodes: PIDNode[];
      edges: PIDEdge[];
      tagRegistry: Record<string, TagSpec>;
      faultNodeMap?: Record<string, string[]>;
      theme?: 'dark' | 'light' | 'blueprint';
      sheets?: FlowsheetSheet[];
      activeSheetId?: string;
    };
    dataset: {
      datasetId: string;
      filename: string;
      cleaningStrategy?: 'drop' | 'ffill' | 'mean' | 'median' | null;
    } | null;
    analytics: {
      pcaResult?: PCAResult | null;
      plsResult?: PLSResult | null;
      supervisedResult?: SupervisedFDDResult | null;
      noiseStressResult?: NoiseStressTestResult | null;
      spcResult?: SPCResult | null;
      capabilityResult?: CapabilityResult | null;
      regressionResult?: RegressionResult | null;
      hypothesisResult?: HypothesisResult | null;
      gageRRResult?: GageRRResult | null;
      reliabilityResult?: ReliabilityResult | null;
      logisticResult?: LogisticRegressionResult | null;
      batchMpcaResult?: BatchMpcaResult | null;
      fopdtResult?: FopdtIdResult | null;
      pidResult?: PidSimulateResult | null;
      clpmResult?: ClpmResult | null;
      monteCarloResult?: MonteCarloRsmResult | null;
    };
    doe: {
      designType: DOEDesignType;
      factors: DOEFactorSpec[];
      runs: DOERunRow[];
      responseName: string;
      multiResponses?: MultiResponseSpec[];
      rsmResult?: RSMResult | null;
      multiRsmResult?: MultiResponseRSMResult | null;
    } | null;
  };
  dataset_info: DatasetInfo | null;
  rows: Record<string, unknown>[];
}

// --- Phase 3: Live Real-Time Equipment Monitoring & Streaming FDD ---

export type LiveStreamKind =
  | 'simulator_cstr'
  | 'simulator_column'
  | 'simulator_flowsheet'
  | 'http_push'
  | 'modbus_tcp'
  | 'opcua_rest';
export type ISA182State = 'NORMAL' | 'UNACK_ALARM' | 'ACK_ALARM' | 'RTN_UNACK';
export type LiveAlarmSeverity = 'normal' | 'lo' | 'hi' | 'lolo' | 'hihi' | 'bad_quality' | 'frozen';

export interface LiveAlarmRecord {
  id: string;
  tagId: string;
  column: string;
  severity: LiveAlarmSeverity;
  state: ISA182State;
  value: number | null;
  limit: number | null;
  message: string;
  triggeredAt: string;
  updatedAt: string;
  acknowledgedAt: string | null;
  shelvedUntil: string | null;
}

export interface LiveOnlineScore {
  pca?: {
    modelId: string;
    modelName: string;
    t2: number;
    t2Limit: number;
    spe: number;
    speLimit: number;
    isAlarmed: boolean;
    topSensor: string | null;
  };
  pls?: {
    modelId: string;
    modelName: string;
    targetColumn: string;
    predicted: number;
    t2: number;
    t2Limit: number;
    extrapolating: boolean;
  };
}

export interface LiveTickEvent {
  type: 'tick';
  streamId: string;
  seq: number;
  timestamp: string;
  fault: string;
  tags: Record<string, unknown>;
  score: LiveOnlineScore | null;
  activeAlarms: LiveAlarmRecord[];
  alarmSummary: {
    unacked: number;
    active: number;
    shelved: number;
  };
}

export interface LiveStreamSummary {
  streamId: string;
  name: string;
  kind: LiveStreamKind;
  running: boolean;
  intervalMs: number;
  sampleCount: number;
  maxBuffer: number;
  activeFault: string;
  availableFaults: string[];
  pcaModelId: string | null;
  plsModelId: string | null;
  streamKey: string;
  createdAt: string;
  lastTickAt: string | null;
  activeAlarmsCount: number;
  unackedAlarmsCount: number;
}

export interface BadActorSummary {
  tagId: string;
  count: number;
  pct_of_total: number;
  cumulative_pct?: number;
  chattering: boolean;
}

export interface AlarmRateBucket {
  window_label: string;
  row_index: number;
  count_10min: number;
  is_flood: boolean;
}

export interface PriorityDistribution {
  critical: number;
  warning: number;
  bad_quality: number;
  total: number;
  critical_pct: number;
  warning_pct: number;
  bad_quality_pct: number;
}

export interface AlarmEventRecord {
  timestamp: string;
  tagId: string;
  severity: string;
  value?: number | null;
  limit?: number | null;
  row_index?: number;
}

export interface AlarmRationalizationReport {
  total_events: number;
  observation_minutes: number;
  alarms_per_10min: number;
  alarms_per_hour: number;
  alarms_per_day_projected: number;
  peak_10min_count: number;
  flood_episodes: number;
  pct_time_in_flood: number;
  chattering_tags: string[];
  standing_alarm_count: number;
  standing_tags: string[];
  top_bad_actors: BadActorSummary[];
  alarm_rate_timeline?: AlarmRateBucket[];
  priority_distribution?: PriorityDistribution;
  recent_events?: AlarmEventRecord[];
  eemua_191_grade: 'Predictable' | 'Robust' | 'Stable' | 'Reactive' | 'Overloaded';
  recommendations: string[];
}

export interface PidTuningRule {
  method: string;
  controller_type: 'PI' | 'PID';
  kc: number;
  tau_i: number;
  tau_d: number;
  notes: string;
}

export interface FopdtIdResult {
  mv_column: string;
  pv_column: string;
  n_samples: number;
  dt: number;
  step_index: number;
  delta_mv: number;
  kp: number;
  tau: number;
  theta: number;
  r_squared: number;
  rmse: number;
  time: number[];
  pv_actual: number[];
  pv_fitted: number[];
  mv: number[];
  tuning_rules: PidTuningRule[];
}

export interface PidSimulateResult {
  time: number[];
  sp: number[];
  pv: number[];
  op: number[];
  metrics: {
    rise_time: number | null;
    settling_time_2pct: number | null;
    overshoot_pct: number;
    iae: number;
    ise: number;
    itae: number;
    steady_state_error: number;
    stable: boolean;
  };
  bode: {
    omega: number[];
    mag_db: number[];
    phase_deg: number[];
    gain_margin_db: number | null;
    phase_margin_deg: number | null;
    gain_crossover_rad: number | null;
    phase_crossover_rad: number | null;
  };
}

export interface ClpmResult {
  pv_column: string;
  n_samples: number;
  mae: number;
  rmse: number;
  bias: number;
  harris_index: number;
  oscillation_index: number;
  dominant_period_samples: number | null;
  op_saturation_pct: number | null;
  valve_travel_total: number | null;
  stiction_score: number | null;
  verdict: string;
  recommendation: string;
  error_series: number[];
  acf: number[];
}
