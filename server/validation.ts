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
  chart_type: z.enum(['imr', 'xbar_r', 'ewma', 'cusum']).optional().default('imr'),
  subgroup_size: z.number().int().min(2).max(10).optional().default(5),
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
}).refine((d) => d.usl > d.lsl, { message: 'USL must be strictly greater than LSL.' });

export const regressionRequestSchema = z.object({
  dataset_id: z.string().trim().min(1).max(100),
  response_column: z.string().trim().min(1).max(128),
  predictor_columns: z.array(z.string().min(1).max(128)).min(1).max(50),
  label_column: z.string().max(128).nullable().optional(),
  normal_label: z.string().max(128).nullable().optional(),
  normal_only: z.boolean().optional().default(false),
});

const doeFactorSpecSchema = z
  .object({
    id: safeKeySchema,
    name: z.string().trim().min(1).max(128),
    units: z.string().max(32),
    low: finiteNumber,
    high: finiteNumber,
  })
  .refine((f) => f.high > f.low, { message: 'Factor high must be strictly greater than low.' });

const doeFactorsArraySchema = z
  .array(doeFactorSpecSchema)
  .min(2, 'DOE requires at least 2 factors.')
  .max(4, 'DOE supports at most 4 factors.')
  .refine(
    (factors) => new Set(factors.map((f) => f.id)).size === factors.length,
    'Duplicate DOE factor IDs are not allowed.'
  );

const safeNullableNumericRecordSchema = z
  .record(z.string(), finiteNumber.nullable())
  .refine(
    (rec) => Object.keys(rec).every(assertSafeKey),
    'Object contains forbidden prototype key.'
  );

const doeRunRowSchema = z.object({
  std_order: z.number().int().min(1).max(10000),
  run_order: z.number().int().min(1).max(10000),
  point_type: z.enum(['Corner', 'Axial', 'Center']),
  coded: safeNumericRecordSchema,
  natural: safeNumericRecordSchema,
  response: finiteNumber.nullable(),
  responses: safeNullableNumericRecordSchema.optional(),
});

export const doeGenerateSchema = z.object({
  design_type: z.enum([
    'full_factorial',
    'fractional_factorial',
    'ccd_rotatable',
    'ccd_face',
    'box_behnken',
  ]),
  factors: doeFactorsArraySchema,
  center_points: z.number().int().min(0).max(10).optional().default(3),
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

const tabularDatasetSchema = z.object({
  columns: z.array(z.string().min(1).max(128).refine(assertSafeKey, 'Forbidden column name.')).max(250),
  rows: z.array(z.record(z.string(), cellValueSchema)).max(250000),
  badQualityCounts: z.record(z.string(), z.number().int().min(0)).optional(),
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
  schemaVersion: z.literal('1.0'),
  metadata: projectMetadataSchema,
  pid: z.object({
    nodes: z.array(z.unknown()).max(2000),
    edges: z.array(z.unknown()).max(5000),
    tagRegistry: z.record(z.string(), z.unknown()),
    theme: z.enum(['dark', 'light']).optional(),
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
    supervisedResult: z.unknown().nullable().optional(),
    noiseStressResult: z.unknown().nullable().optional(),
    spcResult: z.unknown().nullable().optional(),
    capabilityResult: z.unknown().nullable().optional(),
    regressionResult: z.unknown().nullable().optional(),
  }),
  doe: z
    .object({
      designType: z.enum([
        'full_factorial',
        'fractional_factorial',
        'ccd_rotatable',
        'ccd_face',
        'box_behnken',
      ]),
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
  cleaning_strategy: z.enum(['drop', 'ffill', 'mean', 'median']).nullable().optional(),
  pid: z.object({
    nodes: z.array(z.unknown()).max(2000),
    edges: z.array(z.unknown()).max(5000),
    tagRegistry: z.record(z.string(), z.unknown()),
    theme: z.enum(['dark', 'light']).optional(),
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
    })
    .optional()
    .default({}),
  doe: z
    .object({
      designType: z.enum([
        'full_factorial',
        'fractional_factorial',
        'ccd_rotatable',
        'ccd_face',
        'box_behnken',
      ]),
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

export function parseOrThrow<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    const first = result.error.issues[0];
    const path = first?.path?.length ? `${first.path.join('.')}: ` : '';
    throw new ValidationError(`${path}${first?.message ?? 'Invalid request payload.'}`);
  }
  return result.data;
}
