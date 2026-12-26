import { z } from 'zod';
import { ValidationError } from './errors.ts';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function assertSafeKey(key: string): boolean {
  return key.length > 0 && key.length <= 64 && !FORBIDDEN_KEYS.has(key);
}

const safeKeySchema = z
  .string()
  .trim()
  .min(1, 'Identifier cannot be empty.')
  .max(64, 'Identifier too long.')
  .refine(assertSafeKey, 'Forbidden identifier key.');

const finiteNumber = z.number().refine(Number.isFinite, 'Value must be a finite number.');

const safeNumericRecordSchema = z
  .record(z.string(), finiteNumber)
  .refine(
    (rec) => Object.keys(rec).every(assertSafeKey),
    'Object contains forbidden prototype key.'
  );

export const dataCleanSchema = z.object({
  dataset_id: z.string().trim().min(1).max(100),
  strategy: z.enum(['drop', 'ffill', 'mean', 'median']).optional().default('ffill'),
  columns: z.array(z.string().min(1).max(128)).max(250).nullable().optional(),
});

export const dataFilterSchema = z.object({
  dataset_id: z.string().trim().min(1).max(100),
  condition_column: z.string().trim().min(1).max(128).nullable().optional(),
  condition_op: z.enum(['>', '>=', '<', '<=', '==', '!=']).optional().default('>'),
  condition_value: z.string().max(128).nullable().optional(),
  trim_outliers_sigma: finiteNumber.min(1.5).max(10).nullable().optional(),
  outlier_action: z.enum(['clip', 'null', 'drop_rows']).optional().default('clip'),
  columns: z.array(z.string().min(1).max(128)).max(250).nullable().optional(),
});

export const dataResampleSchema = z.object({
  dataset_id: z.string().trim().min(1).max(100),
  time_column: z.string().trim().min(1).max(128),
  interval: finiteNumber.gt(0, 'Resampling interval must be greater than zero.').max(1e9),
  aggregation: z.enum(['mean', 'median', 'last', 'min', 'max']).optional().default('mean'),
  fill_mode: z.enum(['none', 'ffill', 'linear']).optional().default('ffill'),
});

export const downsampleRequestSchema = z.object({
  columns: z
    .array(z.string().trim().min(1).max(128))
    .min(1, 'At least one column is required for downsampling.')
    .max(100),
  target_points: z.number().int().min(4).max(50_000).optional().default(2000),
});

export const pcaRequestSchema = z.object({
  dataset_id: z.string().trim().min(1).max(100),
  feature_columns: z.array(z.string().min(1).max(128)).min(2, 'PCA requires at least 2 feature columns.').max(100),
  label_column: z.string().max(128).nullable().optional(),
  normal_label: z.string().max(128).nullable().optional(),
  n_components: z.number().int('n_components must be an integer.').min(1).max(100).nullable().optional(),
  variance_threshold: finiteNumber.min(0.1).max(0.9999).optional().default(0.9),
  confidence: finiteNumber.gt(0.5).lt(0.99999).optional().default(0.99),
  baseline_rows: z.number().int('baseline_rows must be an integer.').min(5).max(2_000_000).nullable().optional(),
  baseline_start_row: z.number().int('baseline_start_row must be an integer.').min(0).max(2_000_000).nullable().optional(),
  baseline_end_row: z.number().int('baseline_end_row must be an integer.').min(0).max(2_000_000).nullable().optional(),
  lag_order: z.number().int('lag_order must be an integer between 0 and 5.').min(0).max(5).optional().default(0),
  alarm_persistence_steps: z
    .number()
    .int('alarm_persistence_steps must be an integer between 1 and 20.')
    .min(1)
    .max(20)
    .optional()
    .default(1),
});

export const plsRequestSchema = z.object({
  dataset_id: z.string().trim().min(1).max(100),
  predictor_columns: z
    .array(z.string().min(1).max(128))
    .min(2, 'PLS Soft Sensor requires at least 2 predictor columns.')
    .max(100),
  target_column: z.string().trim().min(1).max(128),
  n_components: z.number().int('n_components must be an integer.').min(1).max(12).nullable().optional(),
  train_fraction: finiteNumber.min(0.2).max(0.95).optional().default(0.7),
  label_column: z.string().max(128).nullable().optional(),
  normal_label: z.string().max(128).nullable().optional(),
  normal_only: z.boolean().optional().default(false),
  baseline_start_row: z.number().int().min(0).max(250000).nullable().optional(),
  baseline_end_row: z.number().int().min(0).max(250000).nullable().optional(),
});

export const pcaContributionSchema = z.object({
  model_id: z.string().trim().min(1).max(100),
  row_index: z.number().int('row_index must be a non-negative integer.').min(0),
});

const tagAlarmLimitSchema = z.object({
  column: z.string().min(1).max(128),
  tag_id: z.string().min(1).max(64),
  lo: finiteNumber.nullable().optional(),
  hi: finiteNumber.nullable().optional(),
  lolo: finiteNumber.nullable().optional(),
  hihi: finiteNumber.nullable().optional(),
});

export const supervisedFddSchema = z.object({
  dataset_id: z.string().trim().min(1).max(100),
  feature_columns: z.array(z.string().min(1).max(128)).min(1).max(100),
  label_column: z.string().trim().min(1).max(128),
  normal_label: z.string().max(128).optional().default('Normal'),
  model_type: z.enum(['random_forest', 'xgboost', 'svm']).optional().default('random_forest'),
  split_strategy: z.enum(['chronological', 'stratified']).optional().default('chronological'),
  test_size: finiteNumber.min(0.05).max(0.5).optional().default(0.3),
  alarm_limits: z.array(tagAlarmLimitSchema).max(100).optional().default([]),
});

const instrumentNoiseConfigSchema = z.object({
  column: z.string().min(1).max(128),
  instrument_class: z.enum(['TT', 'LT', 'FT', 'PT', 'AT', 'OP', 'CUSTOM']).optional(),
  sigma: finiteNumber.min(0, 'Instrument sigma must be non-negative.').max(1e6),
});

export const noiseStressTestSchema = z.object({
  dataset_id: z.string().trim().min(1).max(100),
  feature_columns: z.array(z.string().min(1).max(128)).min(1).max(100),
  label_column: z.string().trim().min(1).max(128),
  normal_label: z.string().max(128).optional().default('Normal'),
  model_type: z.enum(['random_forest', 'xgboost', 'svm']).optional().default('random_forest'),
  split_strategy: z.enum(['chronological', 'stratified']).optional().default('chronological'),
  test_size: finiteNumber.min(0.05).max(0.5).optional().default(0.3),
  noise_configs: z.array(instrumentNoiseConfigSchema).min(1).max(100),
  noise_multiplier: finiteNumber.gt(0, 'noise_multiplier must be positive.').max(20).optional().default(1.0),
  augmentation_copies: z
    .number()
    .int('augmentation_copies must be an integer between 1 and 8.')
    .min(1)
    .max(8)
    .optional()
    .default(3),
});

export const spcRequestSchema = z.object({
  dataset_id: z.string().trim().min(1).max(100),
  column: z.string().trim().min(1).max(128),
  chart_type: z
    .enum(['imr', 'xbar_r', 'xbar_s', 'ewma', 'cusum', 'p', 'np', 'c', 'u'])
    .optional()
    .default('imr'),
  subgroup_size: z.number().int().min(1).max(10000).optional().default(5),
  sample_size_column: z.string().max(128).nullable().optional(),
  ewma_lambda: finiteNumber.min(0.05).max(0.8).optional().default(0.2),
  ewma_L: finiteNumber.min(1.5).max(5.0).optional().default(3.0),
  cusum_k: finiteNumber.gt(0).max(3.0).optional().default(0.5),
  cusum_h: finiteNumber.gt(0).max(15.0).optional().default(5.0),
  cusum_reset_after_signal: z.boolean().optional().default(false),
  cusum_fir: z.boolean().optional().default(false),
  label_column: z.string().max(128).nullable().optional(),
  normal_label: z.string().max(128).nullable().optional(),
  use_normal_baseline: z.boolean().optional().default(true),
  baseline_start_row: z.number().int().min(0).max(2_000_000).nullable().optional(),
  baseline_end_row: z.number().int().min(0).max(2_000_000).nullable().optional(),
});

export const capabilityRequestSchema = z.object({
  dataset_id: z.string().trim().min(1).max(100),
  column: z.string().trim().min(1).max(128),
  lsl: finiteNumber,
  usl: finiteNumber,
  target: finiteNumber.nullable().optional(),
  label_column: z.string().max(128).nullable().optional(),
  normal_label: z.string().max(128).nullable().optional(),
  normal_only: z.boolean().optional().default(false),
  use_box_cox: z.boolean().optional().default(false),
}).refine((d) => d.usl > d.lsl, { message: 'USL must be strictly greater than LSL.' });

export const regressionRequestSchema = z.object({
  dataset_id: z.string().trim().min(1).max(100),
  response_column: z.string().trim().min(1).max(128),
  predictor_columns: z.array(z.string().min(1).max(128)).min(1).max(50),
  label_column: z.string().max(128).nullable().optional(),
  normal_label: z.string().max(128).nullable().optional(),
  normal_only: z.boolean().optional().default(false),
});

export const hypothesisRequestSchema = z.object({
  dataset_id: z.string().trim().min(1).max(100),
  test_type: z.enum([
    'one_sample_t',
    'two_sample_t',
    'paired_t',
    'one_way_anova',
    'welch_anova',
    'two_way_anova',
    'mann_whitney',
    'kruskal_wallis',
    'wilcoxon_signed_rank',
    'chi_square',
  ]),
  value_column: z.string().trim().min(1).max(128),
  second_column: z.string().max(128).nullable().optional(),
  group_column: z.string().max(128).nullable().optional(),
  mu0: finiteNumber.optional().default(0),
  alpha: finiteNumber.gt(0.0001).lt(0.5).optional().default(0.05),
  equal_variances: z.boolean().optional().default(false),
});

export const powerAnalysisSchema = z.object({
  test_type: z.enum(['one_sample_t', 'two_sample_t', 'paired_t', 'one_way_anova', 'two_proportion']),
  solve_for: z.enum(['sample_size', 'power']),
  alpha: finiteNumber.gt(0.0001).lt(0.5).optional().default(0.05),
  power: finiteNumber.gt(0.05).lt(0.9999).optional().default(0.8),
  sample_size: z.number().int().min(2).max(100000).optional().default(20),
  effect_size: finiteNumber.refine((v) => Math.abs(v) > 1e-4, 'Effect size must be non-zero.'),
  groups: z.number().int().min(2).max(20).optional().default(3),
  p1: finiteNumber.gt(0.01).lt(0.99).optional().default(0.5),
});

export const gageRRSchema = z.object({
  dataset_id: z.string().trim().min(1).max(100),
  part_column: z.string().trim().min(1).max(128),
  operator_column: z.string().trim().min(1).max(128),
  measurement_column: z.string().trim().min(1).max(128),
  tolerance: finiteNumber.positive().nullable().optional(),
  alpha_pool: finiteNumber.gt(0.001).lt(0.99).optional().default(0.25),
});

export const reliabilityRequestSchema = z.object({
  dataset_id: z.string().trim().min(1).max(100),
  time_column: z.string().trim().min(1).max(128),
  event_column: z.string().max(128).nullable().optional(),
  censor_value: z.union([z.string().max(64), finiteNumber]).nullable().optional(),
  alpha: finiteNumber.gt(0.001).lt(0.5).optional().default(0.05),
});

export const logisticRegressionSchema = z.object({
  dataset_id: z.string().trim().min(1).max(100),
  target_column: z.string().trim().min(1).max(128),
  predictor_columns: z.array(z.string().trim().min(1).max(128)).min(1).max(30),
  positive_label: z.union([z.string().max(128), finiteNumber]).nullable().optional(),
});

export const attributeAgreementSchema = z.object({
  dataset_id: z.string().trim().min(1).max(100),
  rater_columns: z.array(z.string().trim().min(1).max(128)).min(2).max(30),
  reference_column: z.string().max(128).nullable().optional(),
});

export const batchMpcaSchema = z.object({
  dataset_id: z.string().trim().min(1).max(100),
  batch_id_column: z.string().trim().min(1).max(128),
  feature_columns: z.array(z.string().trim().min(1).max(128)).min(1).max(40),
  time_column: z.string().max(128).optional(),
  n_time_slices: z.number().int().min(10).max(60).optional().default(25),
  n_components: z.number().int().min(1).max(5).optional().default(2),
  alpha: finiteNumber.gt(0.001).lt(0.2).optional().default(0.05),
  reference_batches: z.array(z.string().trim().min(1).max(128)).max(500).optional(),
});

export const fopdtIdSchema = z.object({
  dataset_id: z.string().trim().min(1).max(100),
  mv_column: z.string().trim().min(1).max(128),
  pv_column: z.string().trim().min(1).max(128),
  time_column: z.string().max(128).nullable().optional(),
  dt: finiteNumber.positive().max(3600).optional(),
});

export const pidSimulateSchema = z.object({
  kp: finiteNumber.refine((v) => Math.abs(v) > 1e-6, 'Process gain Kp must be non-zero.'),
  tau: finiteNumber.gt(0.05).max(10000),
  theta: finiteNumber.min(0).max(5000),
  kc: finiteNumber,
  tau_i: finiteNumber.min(0).max(100000),
  tau_d: finiteNumber.min(0).max(5000).optional().default(0),
  sp_step: finiteNumber.optional().default(1),
  disturbance_step: finiteNumber.optional().default(0),
  disturbance_time: finiteNumber.min(0).optional(),
  sim_duration: finiteNumber.gt(1).max(2000).optional(),
  dt: finiteNumber.gt(0.01).max(100).optional(),
  op_min: finiteNumber.optional().default(-100),
  op_max: finiteNumber.optional().default(100),
  valve_stiction_pct: finiteNumber.min(0).max(15).optional().default(0),
});

export const clpmSchema = z.object({
  dataset_id: z.string().trim().min(1).max(100),
  pv_column: z.string().trim().min(1).max(128),
  sp_column: z.string().max(128).nullable().optional(),
  sp_constant: finiteNumber.nullable().optional(),
  op_column: z.string().max(128).nullable().optional(),
  op_min: finiteNumber.optional().default(0),
  op_max: finiteNumber.optional().default(100),
  prediction_horizon: z.number().int().min(1).max(5).optional().default(1),
});

export const formulaColumnSchema = z.object({
  dataset_id: z.string().trim().min(1).max(100),
  new_column: z.string().trim().min(1).max(100),
  expression: z.string().trim().min(1).max(500),
});

const doeDesignTypeEnum = z.enum([
  'full_factorial',
  'fractional_factorial',
  'ccd_rotatable',
  'ccd_face',
  'box_behnken',
  'plackett_burman',
  'definitive_screening',
  'mixture_simplex',
]);

const doeFactorSpecSchema = z
  .object({
    id: safeKeySchema,
    name: z.string().trim().min(1).max(128),
    units: z.string().max(32),
    low: finiteNumber,
    high: finiteNumber,
    type: z.enum(['continuous', 'categorical']).optional().default('continuous'),
    levels: z.array(z.string().trim().min(1).max(64)).min(2).max(6).optional(),
  })
  .refine((f) => f.type === 'categorical' || f.high > f.low, {
    message: 'Factor high must be strictly greater than low.',
  });

const doeFactorsArraySchema = z
  .array(doeFactorSpecSchema)
  .min(2, 'DOE requires at least 2 factors.')
  .max(8, 'DOE supports at most 8 factors.')
  .refine(
    (factors) => new Set(factors.map((f) => f.id)).size === factors.length,
    'Duplicate DOE factor IDs are not allowed.'
  );

export const customOptimalDoeSchema = z.object({
  factors: doeFactorsArraySchema,
  n_runs: z.number().int().min(4).max(120),
  model_order: z.enum(['linear', '2fi', 'quadratic']).optional().default('quadratic'),
  criterion: z.enum(['D', 'I']).optional().default('D'),
  constraints: z
    .array(
      z.object({
        coefficients: safeNumericRecordSchema,
        rhs: finiteNumber,
      })
    )
    .max(20)
    .optional()
    .default([]),
  n_starts: z.number().int().min(1).max(20).optional().default(4),
  seed: z.number().int().min(0).max(2_147_483_647).optional().default(42),
});

export const monteCarloRsmSchema = z.object({
  factors: doeFactorsArraySchema,
  terms: z
    .array(
      z.object({
        term: z.string().trim().min(1).max(64),
        coef: finiteNumber,
      })
    )
    .min(1)
    .max(120),
  rmse: finiteNumber.min(0),
  nominal_natural: safeNumericRecordSchema,
  factor_noise_std_natural: safeNumericRecordSchema,
  lsl: finiteNumber.nullable().optional(),
  usl: finiteNumber.nullable().optional(),
  n_samples: z.number().int().min(500).max(50_000).optional().default(10_000),
  seed: z.number().int().min(0).max(2_147_483_647).optional().default(42),
});

const safeNullableNumericRecordSchema = z
  .record(z.string(), finiteNumber.nullable())
  .refine(
    (rec) => Object.keys(rec).every(assertSafeKey),
    'Object contains forbidden prototype key.'
  );

const safeStringRecordSchema = z
  .record(z.string(), z.string())
  .refine(
    (rec) => Object.keys(rec).every(assertSafeKey),
    'Object contains forbidden prototype key.'
  );

const safeUnknownRecordSchema = z
  .record(z.string(), z.unknown())
  .refine(
    (rec) => Object.keys(rec).length <= 2000 && Object.keys(rec).every(assertSafeKey),
    'Record contains forbidden prototype key or exceeds 2,000 entries.'
  );

const safeStringArrayRecordSchema = z
  .record(z.string(), z.array(z.string()).max(200))
  .refine(
    (rec) => Object.keys(rec).length <= 500 && Object.keys(rec).every(assertSafeKey),
    'Record contains forbidden prototype key or exceeds 500 entries.'
  );

const doeRunRowSchema = z.object({
  std_order: z.number().int().min(1).max(10000),
  run_order: z.number().int().min(1).max(10000),
  point_type: z.enum(['Corner', 'Axial', 'Center']),
  block: z.number().int().min(1).max(10).optional(),
  coded: safeNumericRecordSchema,
  natural: safeNumericRecordSchema,
  categorical: safeStringRecordSchema.optional(),
  response: finiteNumber.nullable(),
  responses: safeNullableNumericRecordSchema.optional(),
});

export const doeGenerateSchema = z.object({
  design_type: doeDesignTypeEnum,
  factors: doeFactorsArraySchema,
  center_points: z.number().int().min(0).max(10).optional().default(3),
  blocks: z.number().int().min(1).max(4).optional().default(1),
  randomize: z.boolean().optional().default(false),
  seed: z.number().int().min(0).max(2147483647).optional(),
});

export const doeSimulateSchema = z.object({
  factors: doeFactorsArraySchema,
  runs: z.array(doeRunRowSchema).min(1).max(500),
  noise_std: finiteNumber.min(0).max(100).optional().default(0.55),
  seed: z.number().int().min(0).max(2147483647).optional(),
});

export const rsmAnalyzeSchema = z.object({
  factors: doeFactorsArraySchema,
  runs: z.array(doeRunRowSchema).min(4).max(500),
  response_name: z.string().max(128).optional(),
  model_order: z.enum(['linear', '2fi', 'quadratic']).optional().default('quadratic'),
  goal: z.enum(['maximize', 'minimize', 'target']).optional().default('maximize'),
  target_value: finiteNumber.nullable().optional(),
  surface_x_factor: safeKeySchema.optional(),
  surface_y_factor: safeKeySchema.optional(),
  hold_values: safeNumericRecordSchema.optional(),
});

const multiResponseSpecSchema = z
  .object({
    id: safeKeySchema,
    name: z.string().trim().min(1).max(128),
    units: z.string().max(32).optional().default(''),
    goal: z.enum(['maximize', 'minimize', 'target']),
    lower: finiteNumber,
    upper: finiteNumber,
    target: finiteNumber.nullable().optional(),
    weight: finiteNumber.gt(0, 'Weight must be positive.').max(100).optional().default(1.0),
    shape_s: finiteNumber.min(0.1).max(10).optional().default(1.0),
    shape_t: finiteNumber.min(0.1).max(10).optional().default(1.0),
  })
  .refine((r) => r.upper > r.lower, {
    message: 'Response upper bound must be strictly greater than lower bound.',
  });

export const doeMultiSimulateSchema = z.object({
  factors: doeFactorsArraySchema,
  runs: z.array(doeRunRowSchema).min(1).max(500),
  noise_std: finiteNumber.min(0).max(100).optional().default(0.55),
  seed: z.number().int().min(0).max(2147483647).optional(),
});

export const multiResponseRsmSchema = z.object({
  factors: doeFactorsArraySchema,
  runs: z.array(doeRunRowSchema).min(4).max(500),
  responses: z
    .array(multiResponseSpecSchema)
    .min(2, 'Multi-response RSM requires at least 2 responses.')
    .max(4, 'Multi-response RSM supports at most 4 responses.')
    .refine(
      (specs) => new Set(specs.map((s) => s.id)).size === specs.length,
      'Duplicate response IDs are not allowed.'
    ),
  model_order: z.enum(['linear', '2fi', 'quadratic']).optional().default('quadratic'),
  surface_x_factor: safeKeySchema.optional(),
  surface_y_factor: safeKeySchema.optional(),
  hold_values: safeNumericRecordSchema.optional(),
});

const safeProjectIdSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_-]{1,64}$/, 'Invalid project ID format.');

const cellValueSchema = z.union([z.number(), z.string(), z.boolean(), z.null()]);

const safeRowRecordSchema = z
  .record(z.string(), cellValueSchema)
  .refine(
    (rec) => Object.keys(rec).every(assertSafeKey),
    'Row contains forbidden prototype key.'
  );

const tabularDatasetSchema = z.object({
  columns: z.array(z.string().min(1).max(128).refine(assertSafeKey, 'Forbidden column name.')).max(250),
  rows: z.array(safeRowRecordSchema).max(250000),
  badQualityCounts: z
    .record(z.string(), z.number().int().min(0))
    .refine((rec) => Object.keys(rec).every(assertSafeKey), 'Forbidden key in badQualityCounts.')
    .optional(),
});

const projectMetadataSchema = z.object({
  id: safeProjectIdSchema,
  name: z.string().trim().min(1).max(160),
  description: z.string().max(1000).optional(),
  createdAt: z.string().min(1).max(64),
  updatedAt: z.string().min(1).max(64),
  appVersion: z.string().min(1).max(32),
});

export const projectSnapshotSchema = z.object({
  schemaVersion: z.union([z.literal('1.0'), z.literal('1.1')]),
  metadata: projectMetadataSchema,
  pid: z.object({
    nodes: z.array(z.unknown()).max(2000),
    edges: z.array(z.unknown()).max(5000),
    tagRegistry: safeUnknownRecordSchema,
    faultNodeMap: safeStringArrayRecordSchema.optional(),
    theme: z.enum(['dark', 'light', 'blueprint']).optional(),
    sheets: z.array(z.unknown()).max(50).optional(),
    activeSheetId: z.string().max(100).optional(),
  }),
  dataset: z
    .object({
      datasetId: z.string().trim().min(1).max(100),
      filename: z.string().trim().min(1).max(255),
      table: tabularDatasetSchema,
      cleaningStrategy: z.enum(['drop', 'ffill', 'mean', 'median']).nullable().optional(),
    })
    .nullable(),
  analytics: z.object({
    pcaResult: z.unknown().nullable().optional(),
    pcaModel: z
      .object({
        modelId: z.string().trim().min(1).max(100),
        datasetId: z.string().trim().min(1).max(100),
        featureColumns: z.array(z.string()).max(100),
        lagOrder: z.number().int().min(0).max(5).optional(),
        mean: z.array(finiteNumber),
        std: z.array(finiteNumber),
        components: z.array(z.array(finiteNumber)),
        eigenvalues: z.array(finiteNumber),
        t2Limit: finiteNumber,
        speLimit: finiteNumber,
        t2Values: z.array(finiteNumber),
        speValues: z.array(finiteNumber),
        xScaled: z.array(z.array(finiteNumber)),
      })
      .nullable()
      .optional(),
    plsResult: z.unknown().nullable().optional(),
    plsModel: z.unknown().nullable().optional(),
    supervisedResult: z.unknown().nullable().optional(),
    noiseStressResult: z.unknown().nullable().optional(),
    spcResult: z.unknown().nullable().optional(),
    capabilityResult: z.unknown().nullable().optional(),
    regressionResult: z.unknown().nullable().optional(),
    hypothesisResult: z.unknown().nullable().optional(),
    gageRRResult: z.unknown().nullable().optional(),
    reliabilityResult: z.unknown().nullable().optional(),
    logisticResult: z.unknown().nullable().optional(),
    batchMpcaResult: z.unknown().nullable().optional(),
    fopdtResult: z.unknown().nullable().optional(),
    pidResult: z.unknown().nullable().optional(),
    clpmResult: z.unknown().nullable().optional(),
    monteCarloResult: z.unknown().nullable().optional(),
  }),
  doe: z
    .object({
      designType: doeDesignTypeEnum,
      factors: doeFactorsArraySchema,
      runs: z.array(doeRunRowSchema).max(500),
      responseName: z.string().max(128),
      multiResponses: z.array(multiResponseSpecSchema).max(4).optional(),
      rsmResult: z.unknown().nullable().optional(),
      multiRsmResult: z.unknown().nullable().optional(),
    })
    .nullable(),
});

export const projectSaveRequestSchema = z.object({
  id: safeProjectIdSchema.optional(),
  name: z.string().trim().min(1, 'Project name is required.').max(160),
  description: z.string().max(1000).optional(),
  dataset_id: z.string().trim().min(1).max(100).nullable().optional(),
  pca_model_id: z.string().trim().min(1).max(100).nullable().optional(),
  pls_model_id: z.string().trim().min(1).max(100).nullable().optional(),
  cleaning_strategy: z.enum(['drop', 'ffill', 'mean', 'median']).nullable().optional(),
  pid: z.object({
    nodes: z.array(z.unknown()).max(2000),
    edges: z.array(z.unknown()).max(5000),
    tagRegistry: safeUnknownRecordSchema,
    faultNodeMap: safeStringArrayRecordSchema.optional(),
    theme: z.enum(['dark', 'light', 'blueprint']).optional(),
    sheets: z.array(z.unknown()).max(50).optional(),
    activeSheetId: z.string().max(100).optional(),
  }),
  analytics: z
    .object({
      pcaResult: z.unknown().nullable().optional(),
      plsResult: z.unknown().nullable().optional(),
      supervisedResult: z.unknown().nullable().optional(),
      noiseStressResult: z.unknown().nullable().optional(),
      spcResult: z.unknown().nullable().optional(),
      capabilityResult: z.unknown().nullable().optional(),
      regressionResult: z.unknown().nullable().optional(),
      hypothesisResult: z.unknown().nullable().optional(),
      gageRRResult: z.unknown().nullable().optional(),
      reliabilityResult: z.unknown().nullable().optional(),
      logisticResult: z.unknown().nullable().optional(),
      batchMpcaResult: z.unknown().nullable().optional(),
      fopdtResult: z.unknown().nullable().optional(),
      pidResult: z.unknown().nullable().optional(),
      clpmResult: z.unknown().nullable().optional(),
      monteCarloResult: z.unknown().nullable().optional(),
    })
    .optional()
    .default({}),
  doe: z
    .object({
      designType: doeDesignTypeEnum,
      factors: doeFactorsArraySchema,
      runs: z.array(doeRunRowSchema).max(500),
      responseName: z.string().max(128),
      multiResponses: z.array(multiResponseSpecSchema).max(4).optional(),
      rsmResult: z.unknown().nullable().optional(),
      multiRsmResult: z.unknown().nullable().optional(),
    })
    .nullable()
    .optional()
    .default(null),
});

const customFlowsheetTagSchema = z.object({
  tagId: z.string().trim().min(1).max(64).refine(assertSafeKey, 'Invalid tagId.'),
  nominal: z.number().finite(),
  noiseStd: z.number().finite().nonnegative().optional(),
  units: z.string().trim().max(32).optional(),
  kind: z.string().trim().max(32).optional(),
});

const modbusRegisterTagSchema = z.object({
  tag: z.string().trim().min(1).max(64).refine(assertSafeKey, 'Invalid register tag.'),
  address: z.number().int().min(0).max(65535),
  functionCode: z.union([z.literal(3), z.literal(4)]).optional().default(3),
  dataType: z.enum(['int16', 'uint16', 'float32']).optional().default('uint16'),
  scale: z.number().finite().optional().default(1),
  offset: z.number().finite().optional().default(0),
});

const modbusTcpConfigSchema = z.object({
  host: z.string().trim().min(1).max(255),
  port: z.number().int().min(1).max(65535).optional().default(502),
  unitId: z.number().int().min(0).max(255).optional().default(1),
  pollIntervalMs: z.number().int().min(250).max(30000).optional().default(1000),
  timeoutMs: z.number().int().min(250).max(15000).optional().default(2000),
  registers: z.array(modbusRegisterTagSchema).min(1).max(100),
});

const opcuaNodeTagSchema = z.object({
  tag: z.string().trim().min(1).max(64).refine(assertSafeKey, 'Invalid OPC-UA tag.'),
  nodeId: z.string().trim().min(1).max(160),
  scale: z.number().finite().optional().default(1),
  offset: z.number().finite().optional().default(0),
});

const opcuaRestConfigSchema = z.object({
  endpointUrl: z.string().trim().min(1).max(500),
  pollIntervalMs: z.number().int().min(250).max(30000).optional().default(1000),
  timeoutMs: z.number().int().min(300).max(15000).optional().default(2500),
  bearerToken: z.string().max(500).optional(),
  nodes: z.array(opcuaNodeTagSchema).min(1).max(100),
});

export const createLiveStreamSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  kind: z.enum([
    'simulator_cstr',
    'simulator_column',
    'simulator_flowsheet',
    'http_push',
    'modbus_tcp',
    'opcua_rest',
  ]),
  interval_ms: z.number().int().min(250).max(30000).optional().default(1000),
  max_buffer: z.number().int().min(100).max(20000).optional().default(2000),
  alarm_limits: z.array(tagAlarmLimitSchema).max(200).optional().default([]),
  pca_model_id: z.string().trim().min(1).max(100).nullable().optional(),
  pls_model_id: z.string().trim().min(1).max(100).nullable().optional(),
  custom_tags: z.array(customFlowsheetTagSchema).min(1).max(100).optional(),
  modbus_config: modbusTcpConfigSchema.optional(),
  opcua_config: opcuaRestConfigSchema.optional(),
});

export const alarmAuditSchema = z.object({
  dataset_id: z.string().trim().min(1).max(100).optional(),
  stream_id: z.string().trim().min(1).max(100).optional(),
  tag_limits: z.array(tagAlarmLimitSchema).max(200).optional().default([]),
  deadband_pct: finiteNumber.min(0).max(20).optional().default(1.0),
  sample_period_sec: finiteNumber.min(1).max(3600).optional().default(60),
  stale_threshold_minutes: finiteNumber.min(1).max(1440).optional().default(60),
});

const liveSampleItemSchema = z.object({
  timestamp: z.string().trim().max(64).optional(),
  source: z.string().trim().max(64).optional(),
  tags: z
    .record(z.string(), cellValueSchema)
    .refine(
      (rec) => Object.keys(rec).every(assertSafeKey),
      'Telemetry tags object contains forbidden prototype key.'
    ),
});

export const liveIngestSchema = z.union([
  z.object({
    samples: z.array(liveSampleItemSchema).min(1).max(500),
  }),
  liveSampleItemSchema,
]);

export const liveFaultSchema = z.object({
  fault: z.string().trim().min(1).max(100),
});

export const liveBindModelsSchema = z.object({
  pca_model_id: z.string().trim().min(1).max(100).nullable().optional(),
  pls_model_id: z.string().trim().min(1).max(100).nullable().optional(),
  alarm_limits: z.array(tagAlarmLimitSchema).max(200).optional(),
});

export const liveAckAlarmSchema = z.object({
  tag_id: z.string().trim().min(1).max(128).optional(),
});

export const liveShelveAlarmSchema = z.object({
  tag_id: z.string().trim().min(1).max(128),
  minutes: finiteNumber.min(0).max(1440).default(15),
});

export function parseOrThrow<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    const first = result.error.issues[0];
    const path = first?.path?.length ? `${first.path.join('.')}: ` : '';
    throw new ValidationError(`${path}${first?.message ?? 'Invalid request payload.'}`);
  }
  return result.data;
}
