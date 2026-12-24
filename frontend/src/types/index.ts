import type { Edge, Node } from '@xyflow/react';

export type PIDNodeKind =
  | 'cstr'
  | 'column'
  | 'heatExchanger'
  | 'pump'
  | 'tank'
  | 'valve'
  | 'sensor'
  | 'controller';

export type InstrumentClass = 'TT' | 'LT' | 'FT' | 'PT' | 'AT' | 'OP' | 'CUSTOM';

export type EdgeStreamType = 'process' | 'signal';

export type AlarmSeverity = 'normal' | 'lo' | 'hi' | 'lolo' | 'hihi';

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
  mappedColumn?: string;
}

export interface PIDNodeData extends Record<string, unknown> {
  tagId: string;
  kind: PIDNodeKind;
  label: string;
  subtitle?: string;
}

export type PIDNode = Node<PIDNodeData>;
export type PIDEdge = Edge<{ streamType?: EdgeStreamType }>;

export interface ColumnSummary {
  name: string;
  dtype: string;
  is_numeric: boolean;
  missing_count: number;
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
}

export interface PCAResult {
  model_id: string;
  dataset_id: string;
  feature_columns: string[];
  n_components: number;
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
}

export interface PCAContribution {
  row_index: number;
  t2_value: number;
  spe_value: number;
  t2_limit: number;
  spe_limit: number;
  t2_contributions: Record<string, number>;
  spe_contributions: Record<string, number>;
  top_sensor: string;
}

export interface EpisodeDetectionDelay {
  fault_label: string;
  episode_start_idx: number;
  ml_detect_idx?: number | null;
  ml_delay_steps?: number | null;
  alarm_detect_idx?: number | null;
  alarm_delay_steps?: number | null;
  lead_time_advantage?: number | null;
}

export interface SupervisedFDDResult {
  model_id: string;
  model_type: string;
  split_strategy: string;
  classes: string[];
  accuracy: number;
  macro_f1: number;
  far: number;
  mdr: number;
  confusion_matrix: number[][];
  feature_importance: Record<string, number>;
  predictions: string[];
  prediction_confidence: number[];
  detection_delays: EpisodeDetectionDelay[];
}

export interface NoiseMetricBlock {
  accuracy: number;
  macro_f1: number;
  far: number;
  mdr: number;
  confusion_matrix: number[][];
}

export interface NoiseStressTestResult {
  classes: string[];
  model_type: string;
  noise_multiplier: number;
  applied_sigmas: Record<string, number>;
  clean_on_clean: NoiseMetricBlock;
  clean_on_noisy: NoiseMetricBlock;
  augmented_on_noisy: NoiseMetricBlock;
  sweep_multipliers: number[];
  sweep_clean_far: number[];
  sweep_clean_mdr: number[];
  sweep_aug_far: number[];
  sweep_aug_mdr: number[];
}

export type ActiveModule = 'pid' | 'worksheet' | 'fdd' | 'stats' | 'doe';
