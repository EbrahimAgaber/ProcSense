/**
 * Sprint 2: Local Disk Model Persistence & Out-of-Sample Scoring Engine.
 *
 * Persists calibrated PCA/DPCA and PLS1 Soft-Sensor models as atomic JSON files under
 * `<DATA_DIR>/models/` (default `.procsense_data/models/`, or `:memory:` for tests) with
 * deterministic SHA-256 parameter provenance hashes and strict path-traversal confinement.
 *
 * Provides pure out-of-sample scoring functions (`scorePcaModel`, `scorePlsModel`) so
 * chemical engineers can calibrate on Campaign A and score Campaign B or new historian exports.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { NotFoundError, ValidationError } from './errors.ts';
import { roundTo } from './mathStats.ts';
import type { TabularDataset } from './types.ts';

const SAFE_MODEL_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

export function assertValidModelId(id: string): string {
  const trimmed = String(id ?? '').trim();
  if (!SAFE_MODEL_ID_RE.test(trimmed)) {
    throw new ValidationError(
      'Invalid model ID. Use 1-64 alphanumeric characters, hyphens, or underscores.'
    );
  }
  return trimmed;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

export function computeModelSha256(payload: unknown): string {
  return crypto.createHash('sha256').update(canonicalJson(payload), 'utf8').digest('hex');
}

export interface SavedModelMetadata {
  id: string;
  name: string;
  description: string;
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

export interface SavedPcaModel extends SavedModelMetadata {
  modelType: 'pca';
  lagOrder: number;
  mean: number[];
  std: number[];
  P: number[][]; // nComponents x pAug
  eigenvalues: number[]; // length nComponents
  t2Limit: number;
  speLimit: number;
  confidence?: number;
}

export interface SavedPlsModel extends SavedModelMetadata {
  modelType: 'pls';
  targetCol: string;
  xMean: number[];
  xStd: number[];
  yMean: number;
  yStd: number;
  beta: number[]; // length p (standardized regression coefficients)
  wStar: number[][]; // p x nComponents projection matrix R
  pLoadings: number[][]; // nComponents x p X-loadings
  scoreVar?: number[]; // length nComponents
  s0?: number; // calibration DModX residual scale
  t2Limit: number;
  speLimit: number;
  dmodxLimit: number;
}

export type SavedModelRecord = SavedPcaModel | SavedPlsModel;

export interface PcaScoreResult {
  model_id: string;
  model_name: string;
  model_type: 'pca';
  dataset_id?: string;
  n_rows: number;
  feature_columns: string[];
  lag_order: number;
  t2_limit: number;
  spe_limit: number;
  t2_values: number[];
  spe_values: number[];
  t2_alarm: boolean[];
  spe_alarm: boolean[];
  alarm_rate: number;
  top_rbc_sensors: string[];
  timestamps: (string | number)[];
  missing_cell_count: number;
}

export interface PlsScoreResult {
  model_id: string;
  model_name: string;
  model_type: 'pls';
  dataset_id?: string;
  n_rows: number;
  feature_columns: string[];
  target_column: string;
  t2_limit: number;
  spe_limit: number;
  dmodx_limit: number;
  y_pred: number[];
  t2_values: number[];
  spe_values: number[];
  dmodx_values: number[];
  extrapolation_flags: boolean[];
  extrapolation_rate: number;
  r2: number | null;
  rmse: number | null;
  timestamps: (string | number)[];
  missing_cell_count: number;
}

export type ModelScoreResult = PcaScoreResult | PlsScoreResult;

const finiteNum = z.number().finite();

export const savePcaModelPayloadSchema = z.object({
  id: z.string().trim().regex(SAFE_MODEL_ID_RE).optional(),
  name: z.string().trim().min(1).max(120),
  description: z.string().max(1000).optional().default(''),
  modelType: z.literal('pca'),
  featureCols: z.array(z.string().min(1)).min(2).max(500),
  nComponents: z.number().int().min(1).max(500),
  lagOrder: z.number().int().min(0).max(10).optional().default(0),
  mean: z.array(finiteNum).min(2),
  std: z.array(finiteNum).min(2),
  P: z.array(z.array(finiteNum).min(2)).min(1),
  eigenvalues: z.array(finiteNum.positive()).min(1),
  t2Limit: finiteNum.positive(),
  speLimit: finiteNum.nonnegative(),
  confidence: finiteNum.gt(0.5).lt(1).optional(),
  sourceDatasetId: z.string().max(128).nullable().optional(),
  sourceFilename: z.string().max(260).nullable().optional(),
});

export const savePlsModelPayloadSchema = z.object({
  id: z.string().trim().regex(SAFE_MODEL_ID_RE).optional(),
  name: z.string().trim().min(1).max(120),
  description: z.string().max(1000).optional().default(''),
  modelType: z.literal('pls'),
  featureCols: z.array(z.string().min(1)).min(2).max(500),
  targetCol: z.string().trim().min(1).max(128),
  nComponents: z.number().int().min(1).max(100),
  xMean: z.array(finiteNum).min(2),
  xStd: z.array(finiteNum).min(2),
  yMean: finiteNum,
  yStd: finiteNum.positive(),
  beta: z.array(finiteNum).min(2),
  wStar: z.array(z.array(finiteNum).min(1)).min(1),
  pLoadings: z.array(z.array(finiteNum).min(2)).min(1),
  scoreVar: z.array(finiteNum.positive()).optional(),
  s0: finiteNum.positive().optional(),
  t2Limit: finiteNum.positive(),
  speLimit: finiteNum.nonnegative(),
  dmodxLimit: finiteNum.positive(),
  sourceDatasetId: z.string().max(128).nullable().optional(),
  sourceFilename: z.string().max(260).nullable().optional(),
});

export const saveModelPayloadSchema = z.discriminatedUnion('modelType', [
  savePcaModelPayloadSchema,
  savePlsModelPayloadSchema,
]);

export type SaveModelPayload = z.infer<typeof saveModelPayloadSchema>;

export const scoreModelRequestSchema = z.object({
  dataset_id: z.string().trim().min(1).max(128),
});

function toMetadata(model: SavedModelRecord): SavedModelMetadata {
  return {
    id: model.id,
    name: model.name,
    description: model.description,
    modelType: model.modelType,
    featureCols: model.featureCols,
    targetCol: model.modelType === 'pls' ? model.targetCol : null,
    nComponents: model.nComponents,
    lagOrder: model.modelType === 'pca' ? model.lagOrder : undefined,
    createdAt: model.createdAt,
    updatedAt: model.updatedAt,
    sha256: model.sha256,
    sourceDatasetId: model.sourceDatasetId ?? null,
    sourceFilename: model.sourceFilename ?? null,
  };
}

function validateModelDimensions(payload: SaveModelPayload): void {
  const p = payload.featureCols.length;
  if (payload.modelType === 'pca') {
    const pAug = p * (payload.lagOrder + 1);
    if (payload.mean.length !== p || payload.std.length !== p) {
      throw new ValidationError(
        `PCA mean/std length must match featureCols length (${p}).`
      );
    }
    if (payload.P.length !== payload.nComponents || payload.eigenvalues.length !== payload.nComponents) {
      throw new ValidationError(
        `PCA P rows and eigenvalues length must match nComponents (${payload.nComponents}).`
      );
    }
    for (let c = 0; c < payload.P.length; c++) {
      if (payload.P[c].length !== pAug) {
        throw new ValidationError(
          `PCA loading row ${c} has length ${payload.P[c].length}, expected ${pAug} for lagOrder=${payload.lagOrder}.`
        );
      }
    }
  } else {
    const A = payload.nComponents;
    if (payload.xMean.length !== p || payload.xStd.length !== p || payload.beta.length !== p) {
      throw new ValidationError(
        `PLS xMean/xStd/beta length must match featureCols length (${p}).`
      );
    }
    if (payload.pLoadings.length !== A || payload.pLoadings.some((row) => row.length !== p)) {
      throw new ValidationError(
        `PLS pLoadings must have shape ${A} x ${p}.`
      );
    }
    const validPxA = payload.wStar.length === p && payload.wStar.every((row) => row.length === A);
    const validAxP = payload.wStar.length === A && payload.wStar.every((row) => row.length === p);
    if (!validPxA && !validAxP) {
      throw new ValidationError(
        `PLS wStar must have shape ${p} x ${A} (or ${A} x ${p}).`
      );
    }
    if (payload.scoreVar && payload.scoreVar.length !== A) {
      throw new ValidationError(
        `PLS scoreVar length must match nComponents (${A}).`
      );
    }
  }
}

function buildSavedRecord(payload: SaveModelPayload, existingCreatedAt?: string): SavedModelRecord {
  validateModelDimensions(payload);
  const now = new Date().toISOString();
  const id = payload.id
    ? assertValidModelId(payload.id)
    : `${payload.modelType}_${crypto.randomBytes(5).toString('hex')}`;

  if (payload.modelType === 'pca') {
    const coreParams = {
      modelType: 'pca' as const,
      featureCols: payload.featureCols,
      nComponents: payload.nComponents,
      lagOrder: payload.lagOrder,
      mean: payload.mean,
      std: payload.std,
      P: payload.P,
      eigenvalues: payload.eigenvalues,
      t2Limit: payload.t2Limit,
      speLimit: payload.speLimit,
      confidence: payload.confidence,
    };
    return {
      id,
      name: payload.name,
      description: payload.description ?? '',
      createdAt: existingCreatedAt ?? now,
      updatedAt: now,
      sha256: computeModelSha256(coreParams),
      sourceDatasetId: payload.sourceDatasetId ?? null,
      sourceFilename: payload.sourceFilename ?? null,
      ...coreParams,
    };
  }

  const coreParams = {
    modelType: 'pls' as const,
    featureCols: payload.featureCols,
    targetCol: payload.targetCol,
    nComponents: payload.nComponents,
    xMean: payload.xMean,
    xStd: payload.xStd,
    yMean: payload.yMean,
    yStd: payload.yStd,
    beta: payload.beta,
    wStar: payload.wStar,
    pLoadings: payload.pLoadings,
    scoreVar: payload.scoreVar,
    s0: payload.s0,
    t2Limit: payload.t2Limit,
    speLimit: payload.speLimit,
    dmodxLimit: payload.dmodxLimit,
  };
  return {
    id,
    name: payload.name,
    description: payload.description ?? '',
    createdAt: existingCreatedAt ?? now,
    updatedAt: now,
    sha256: computeModelSha256(coreParams),
    sourceDatasetId: payload.sourceDatasetId ?? null,
    sourceFilename: payload.sourceFilename ?? null,
    ...coreParams,
  };
}

export interface IModelRegistry {
  readonly backendName: 'filesystem' | 'memory';
  saveModel(payload: SaveModelPayload, sessionId?: string): Promise<SavedModelMetadata>;
  listModels(sessionId?: string): Promise<SavedModelMetadata[]>;
  getModel(modelId: string, sessionId?: string): Promise<SavedModelRecord>;
  deleteModel(modelId: string, sessionId?: string): Promise<void>;
}

const SHARED_SCOPE = '__shared__';

/**
 * In-memory model registry used for unit/integration tests (`:memory:`).
 */
export class InMemoryModelRegistry implements IModelRegistry {
  readonly backendName = 'memory' as const;
  private buckets = new Map<string, Map<string, SavedModelRecord>>();

  private getBucket(sessionId?: string, create = false): Map<string, SavedModelRecord> | undefined {
    const scope = sessionId ? assertValidModelId(sessionId) : SHARED_SCOPE;
    let bucket = this.buckets.get(scope);
    if (!bucket && create) {
      bucket = new Map();
      this.buckets.set(scope, bucket);
    }
    return bucket;
  }

  async saveModel(payload: SaveModelPayload, sessionId?: string): Promise<SavedModelMetadata> {
    const bucket = this.getBucket(sessionId, true)!;
    const existing = payload.id ? bucket.get(payload.id) : undefined;
    const record = buildSavedRecord(payload, existing?.createdAt);
    bucket.set(record.id, structuredClone(record));
    return toMetadata(record);
  }

  async listModels(sessionId?: string): Promise<SavedModelMetadata[]> {
    const bucket = this.getBucket(sessionId, false);
    if (!bucket) return [];
    return Array.from(bucket.values())
      .map(toMetadata)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getModel(modelId: string, sessionId?: string): Promise<SavedModelRecord> {
    const id = assertValidModelId(modelId);
    const rec = this.getBucket(sessionId, false)?.get(id);
    if (!rec) {
      throw new NotFoundError(`Saved model '${id}' not found.`);
    }
    return structuredClone(rec);
  }

  async deleteModel(modelId: string, sessionId?: string): Promise<void> {
    const id = assertValidModelId(modelId);
    const bucket = this.getBucket(sessionId, false);
    if (!bucket || !bucket.delete(id)) {
      throw new NotFoundError(`Saved model '${id}' not found.`);
    }
  }
}

/**
 * Durable local-disk JSON model registry with atomic temp-file writes and
 * strict path-traversal confinement under `<dataDir>/models/[<sessionId>/]`.
 */
export class LocalFileModelRegistry implements IModelRegistry {
  readonly backendName = 'filesystem' as const;
  private readonly modelsDir: string;

  constructor(dataDir: string) {
    this.modelsDir = path.resolve(dataDir, 'models');
    fs.mkdirSync(this.modelsDir, { recursive: true });
  }

  private resolveScopeDir(sessionId?: string): string {
    if (!sessionId) return this.modelsDir;
    const safeSession = assertValidModelId(sessionId);
    const scopeDir = path.resolve(this.modelsDir, safeSession);
    if (!scopeDir.startsWith(this.modelsDir + path.sep)) {
      throw new ValidationError('Invalid model session storage path.');
    }
    return scopeDir;
  }

  private resolveSafePath(modelId: string, sessionId?: string): string {
    const scopeDir = this.resolveScopeDir(sessionId);
    const safeId = assertValidModelId(modelId);
    const filePath = path.resolve(scopeDir, `${safeId}.model.json`);
    if (!filePath.startsWith(scopeDir + path.sep)) {
      throw new ValidationError('Invalid model storage path.');
    }
    return filePath;
  }

  async saveModel(payload: SaveModelPayload, sessionId?: string): Promise<SavedModelMetadata> {
    let existingCreatedAt: string | undefined;
    if (payload.id) {
      const existingPath = this.resolveSafePath(payload.id, sessionId);
      if (fs.existsSync(existingPath)) {
        try {
          const prev = JSON.parse(fs.readFileSync(existingPath, 'utf8')) as SavedModelRecord;
          existingCreatedAt = prev?.createdAt;
        } catch {
          // Ignore corrupt previous file and overwrite cleanly
        }
      }
    }

    const record = buildSavedRecord(payload, existingCreatedAt);
    const filePath = this.resolveSafePath(record.id, sessionId);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });

    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(record), 'utf8');
    fs.renameSync(tmpPath, filePath);
    return toMetadata(record);
  }

  async listModels(sessionId?: string): Promise<SavedModelMetadata[]> {
    const scopeDir = this.resolveScopeDir(sessionId);
    if (!fs.existsSync(scopeDir)) return [];
    const items: SavedModelMetadata[] = [];
    for (const name of fs.readdirSync(scopeDir)) {
      if (!name.endsWith('.model.json')) continue;
      const fullPath = path.resolve(scopeDir, name);
      if (!fullPath.startsWith(scopeDir + path.sep)) continue;
      try {
        const raw = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as SavedModelRecord;
        if (raw?.id && (raw.modelType === 'pca' || raw.modelType === 'pls')) {
          items.push(toMetadata(raw));
        }
      } catch {
        // Skip unreadable/corrupt files without crashing listing
      }
    }
    return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getModel(modelId: string, sessionId?: string): Promise<SavedModelRecord> {
    const filePath = this.resolveSafePath(modelId, sessionId);
    if (!fs.existsSync(filePath)) {
      throw new NotFoundError(`Saved model '${modelId}' not found.`);
    }
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as SavedModelRecord;
      if (!raw || !raw.id || (raw.modelType !== 'pca' && raw.modelType !== 'pls')) {
        throw new ValidationError(`Stored model '${modelId}' is corrupted.`);
      }
      return raw;
    } catch (err) {
      if (err instanceof NotFoundError || err instanceof ValidationError) throw err;
      throw new ValidationError(`Stored model '${modelId}' is corrupted.`);
    }
  }

  async deleteModel(modelId: string, sessionId?: string): Promise<void> {
    const filePath = this.resolveSafePath(modelId, sessionId);
    if (!fs.existsSync(filePath)) {
      throw new NotFoundError(`Saved model '${modelId}' not found.`);
    }
    fs.unlinkSync(filePath);
  }
}

export function createModelRegistry(dataDir = process.env.DATA_DIR): IModelRegistry {
  const trimmed = (dataDir ?? '').trim();
  if (trimmed === ':memory:') {
    return new InMemoryModelRegistry();
  }
  const targetDir = trimmed.length > 0 ? trimmed : path.resolve(process.cwd(), '.procsense_data');
  return new LocalFileModelRegistry(targetDir);
}

// ============================================================================
// Pure Out-of-Sample Scoring Engines
// ============================================================================

function extractNumericColumnsForScoring(
  table: TabularDataset,
  columns: string[]
): { matrix: number[][]; missingCellCount: number } {
  const missingCols = columns.filter((c) => !table.columns.includes(c));
  if (missingCols.length > 0) {
    throw new ValidationError(
      `Dataset is missing required model feature column(s): ${missingCols.join(', ')}.`
    );
  }

  const n = table.rows.length;
  if (n === 0) {
    throw new ValidationError('Cannot score an empty dataset.');
  }

  const p = columns.length;
  const colsData: number[][] = Array.from({ length: p }, () => new Array<number>(n).fill(NaN));
  let missingCellCount = 0;

  for (let j = 0; j < p; j++) {
    const col = columns[j];
    const arr = colsData[j];
    for (let i = 0; i < n; i++) {
      const v = table.rows[i][col];
      if (typeof v === 'number' && Number.isFinite(v)) {
        arr[i] = v;
      } else if (typeof v === 'string' && v.trim() !== '') {
        const parsed = Number(v);
        if (Number.isFinite(parsed)) arr[i] = parsed;
        else missingCellCount++;
      } else {
        missingCellCount++;
      }
    }
    let last = NaN;
    for (let i = 0; i < n; i++) {
      if (!Number.isNaN(arr[i])) last = arr[i];
      else if (!Number.isNaN(last)) arr[i] = last;
    }
    let next = NaN;
    for (let i = n - 1; i >= 0; i--) {
      if (!Number.isNaN(arr[i])) next = arr[i];
      else if (!Number.isNaN(next)) arr[i] = next;
      else arr[i] = 0.0;
    }
  }

  const matrix = Array.from({ length: n }, (_, i) =>
    Array.from({ length: p }, (__, j) => colsData[j][i])
  );
  return { matrix, missingCellCount };
}

function extractTimestamps(table: TabularDataset): (string | number)[] {
  const n = table.rows.length;
  const timeCol = table.columns.find((c) => c.toLowerCase().includes('time'));
  if (!timeCol) return Array.from({ length: n }, (_, i) => i);
  return table.rows.map((r, i) => {
    const v = r[timeCol];
    return typeof v === 'number' || typeof v === 'string' ? v : i;
  });
}

/**
 * Pure out-of-sample PCA / Dynamic PCA scoring with Alcala & Qin (2009)
 * Reconstruction-Based Contributions (RBC) for per-point top sensor attribution.
 */
export function scorePcaModel(
  model: SavedPcaModel,
  table: TabularDataset,
  datasetId?: string
): PcaScoreResult {
  const cols = model.featureCols;
  const pBase = cols.length;
  const lagOrder = Math.max(0, Math.floor(model.lagOrder ?? 0));
  const pAug = pBase * (lagOrder + 1);
  const k = model.P.length;

  const { matrix: xRaw, missingCellCount } = extractNumericColumnsForScoring(table, cols);
  const n = xRaw.length;

  // Standardize using persisted calibration mean/std
  const xScaledBase = xRaw.map((row) =>
    row.map((v, j) => {
      const s = Math.abs(model.std[j]) > 1e-12 ? model.std[j] : 1.0;
      return (v - model.mean[j]) / s;
    })
  );

  // Build lag-augmented matrix if DPCA (lagOrder > 0)
  const xModel: number[][] =
    lagOrder === 0
      ? xScaledBase
      : Array.from({ length: n }, (_, t) => {
          const aug = new Array<number>(pAug);
          for (let lag = 0; lag <= lagOrder; lag++) {
            const src = xScaledBase[Math.max(0, t - lag)];
            const offset = lag * pBase;
            for (let j = 0; j < pBase; j++) aug[offset + j] = src[j];
          }
          return aug;
        });

  // Precompute RBC diagonal denominators:
  //   (M_{T^2})_{jj} = sum_c P[c][j]^2 / eig[c]
  //   (C_tilde)_{jj} = 1 - sum_c P[c][j]^2
  const mT2Diag = new Float64Array(pAug);
  const cTildeDiag = new Float64Array(pAug);
  for (let j = 0; j < pAug; j++) {
    let mDiag = 0;
    let pProj = 0;
    for (let c = 0; c < k; c++) {
      const pcj = model.P[c][j];
      const sq = pcj * pcj;
      pProj += sq;
      mDiag += sq / Math.max(model.eigenvalues[c], 1e-12);
    }
    mT2Diag[j] = mDiag;
    cTildeDiag[j] = Math.max(0, 1.0 - pProj);
  }

  const t2Values = new Array<number>(n);
  const speValues = new Array<number>(n);
  const t2Alarm = new Array<boolean>(n);
  const speAlarm = new Array<boolean>(n);
  const topRbcSensors = new Array<string>(n);
  const tScores = new Float64Array(k);
  const tInvEig = new Float64Array(k);
  const t2Contrib = new Float64Array(pBase);
  const speContrib = new Float64Array(pBase);

  let alarmedCount = 0;

  for (let i = 0; i < n; i++) {
    const x = xModel[i];
    let t2 = 0;
    for (let c = 0; c < k; c++) {
      let dot = 0;
      const pc = model.P[c];
      for (let j = 0; j < pAug; j++) dot += x[j] * pc[j];
      tScores[c] = dot;
      const eig = Math.max(model.eigenvalues[c], 1e-12);
      tInvEig[c] = dot / eig;
      t2 += (dot * dot) / eig;
    }

    t2Contrib.fill(0);
    speContrib.fill(0);
    let spe = 0;

    for (let j = 0; j < pAug; j++) {
      let xHat = 0;
      let mT2x = 0;
      for (let c = 0; c < k; c++) {
        const pcj = model.P[c][j];
        xHat += tScores[c] * pcj;
        mT2x += pcj * tInvEig[c];
      }
      const e = x[j] - xHat;
      spe += e * e;

      const baseIdx = j % pBase;
      t2Contrib[baseIdx] += mT2Diag[j] > 1e-12 ? (mT2x * mT2x) / mT2Diag[j] : 0;
      speContrib[baseIdx] += cTildeDiag[j] > 1e-12 ? (e * e) / cTildeDiag[j] : 0;
    }

    const isT2 = t2 > model.t2Limit;
    const isSpe = spe > model.speLimit;
    if (isT2 || isSpe) alarmedCount++;

    t2Values[i] = roundTo(t2, 4);
    speValues[i] = roundTo(spe, 4);
    t2Alarm[i] = isT2;
    speAlarm[i] = isSpe;

    // Weight RBC shares by active UCL exceedance
    let wT2 = 0.5;
    let wSpe = 0.5;
    if (isT2 && !isSpe) {
      wT2 = 1.0;
      wSpe = 0.0;
    } else if (!isT2 && isSpe) {
      wT2 = 0.0;
      wSpe = 1.0;
    } else if (isT2 && isSpe) {
      const rT2 = Math.max(0.01, t2 / Math.max(model.t2Limit, 1e-9) - 1);
      const rSpe = Math.max(0.01, spe / Math.max(model.speLimit, 1e-9) - 1);
      wT2 = rT2 / (rT2 + rSpe);
      wSpe = rSpe / (rT2 + rSpe);
    }

    let t2Sum = 1e-12;
    let speSum = 1e-12;
    for (let j = 0; j < pBase; j++) {
      t2Sum += t2Contrib[j];
      speSum += speContrib[j];
    }

    let bestIdx = 0;
    let bestScore = -1;
    for (let j = 0; j < pBase; j++) {
      const score = wT2 * (t2Contrib[j] / t2Sum) + wSpe * (speContrib[j] / speSum);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = j;
      }
    }
    topRbcSensors[i] = cols[bestIdx];
  }

  return {
    model_id: model.id,
    model_name: model.name,
    model_type: 'pca',
    dataset_id: datasetId,
    n_rows: n,
    feature_columns: cols,
    lag_order: lagOrder,
    t2_limit: roundTo(model.t2Limit, 4),
    spe_limit: roundTo(model.speLimit, 4),
    t2_values: t2Values,
    spe_values: speValues,
    t2_alarm: t2Alarm,
    spe_alarm: speAlarm,
    alarm_rate: roundTo(alarmedCount / n, 4),
    top_rbc_sensors: topRbcSensors,
    timestamps: extractTimestamps(table),
    missing_cell_count: missingCellCount,
  };
}

/**
 * Pure out-of-sample PLS1 Soft-Sensor scoring with T², SPE, DModX extrapolation
 * monitoring and automatic out-of-sample R² / RMSE when `targetCol` is present.
 */
export function scorePlsModel(
  model: SavedPlsModel,
  table: TabularDataset,
  datasetId?: string
): PlsScoreResult {
  const cols = model.featureCols;
  const p = cols.length;
  const A = model.nComponents;

  const { matrix: xRaw, missingCellCount } = extractNumericColumnsForScoring(table, cols);
  const n = xRaw.length;

  // Normalize wStar orientation to p x A
  const wStarIsPxA = model.wStar.length === p && model.wStar[0]?.length === A;
  const getWStar = (j: number, c: number): number =>
    wStarIsPxA ? model.wStar[j][c] : model.wStar[c][j];

  const nuX = Math.max(1, p - A);
  const s0 =
    model.s0 && model.s0 > 1e-12
      ? model.s0
      : Math.sqrt(Math.max(model.speLimit, 1e-12) / nuX) / Math.max(model.dmodxLimit, 1e-6);

  const yPred = new Array<number>(n);
  const t2Values = new Array<number>(n);
  const speValues = new Array<number>(n);
  const dmodxValues = new Array<number>(n);
  const extrapFlags = new Array<boolean>(n);
  const xStdRow = new Float64Array(p);
  const tScores = new Float64Array(A);

  let extrapCount = 0;

  for (let i = 0; i < n; i++) {
    const row = xRaw[i];
    let yHatStd = 0;
    for (let j = 0; j < p; j++) {
      const s = Math.abs(model.xStd[j]) > 1e-12 ? model.xStd[j] : 1.0;
      const xs = (row[j] - model.xMean[j]) / s;
      xStdRow[j] = xs;
      yHatStd += xs * model.beta[j];
    }
    const yHat = model.yMean + yHatStd * model.yStd;
    yPred[i] = roundTo(yHat, 5);

    let t2 = 0;
    for (let c = 0; c < A; c++) {
      let tc = 0;
      for (let j = 0; j < p; j++) {
        tc += xStdRow[j] * getWStar(j, c);
      }
      tScores[c] = tc;
      const sv = Math.max(model.scoreVar?.[c] ?? 1.0, 1e-9);
      t2 += (tc * tc) / sv;
    }

    let spe = 0;
    for (let j = 0; j < p; j++) {
      let xHat = 0;
      for (let c = 0; c < A; c++) {
        xHat += tScores[c] * model.pLoadings[c][j];
      }
      const e = xStdRow[j] - xHat;
      spe += e * e;
    }

    const dmodx = Math.sqrt(spe / nuX) / s0;
    const isExtrap = t2 > model.t2Limit || spe > model.speLimit || dmodx > model.dmodxLimit;
    if (isExtrap) extrapCount++;

    t2Values[i] = roundTo(t2, 4);
    speValues[i] = roundTo(spe, 4);
    dmodxValues[i] = roundTo(dmodx, 4);
    extrapFlags[i] = isExtrap;
  }

  let r2: number | null = null;
  let rmse: number | null = null;
  if (table.columns.includes(model.targetCol)) {
    const validPairs: Array<{ actual: number; pred: number }> = [];
    for (let i = 0; i < n; i++) {
      const raw = table.rows[i][model.targetCol];
      const val =
        typeof raw === 'number'
          ? raw
          : typeof raw === 'string' && raw.trim() !== ''
            ? Number(raw)
            : NaN;
      if (Number.isFinite(val)) {
        validPairs.push({ actual: val, pred: yPred[i] });
      }
    }
    if (validPairs.length > 0) {
      let yMeanActual = 0;
      for (const pair of validPairs) yMeanActual += pair.actual;
      yMeanActual /= validPairs.length;

      let sse = 0;
      let sst = 0;
      for (const pair of validPairs) {
        const err = pair.actual - pair.pred;
        sse += err * err;
        const dy = pair.actual - yMeanActual;
        sst += dy * dy;
      }
      rmse = roundTo(Math.sqrt(sse / validPairs.length), 5);
      r2 = sst > 1e-12 ? roundTo(1 - sse / sst, 4) : 0;
    }
  }

  return {
    model_id: model.id,
    model_name: model.name,
    model_type: 'pls',
    dataset_id: datasetId,
    n_rows: n,
    feature_columns: cols,
    target_column: model.targetCol,
    t2_limit: roundTo(model.t2Limit, 4),
    spe_limit: roundTo(model.speLimit, 4),
    dmodx_limit: roundTo(model.dmodxLimit, 4),
    y_pred: yPred,
    t2_values: t2Values,
    spe_values: speValues,
    dmodx_values: dmodxValues,
    extrapolation_flags: extrapFlags,
    extrapolation_rate: roundTo(extrapCount / n, 4),
    r2,
    rmse,
    timestamps: extractTimestamps(table),
    missing_cell_count: missingCellCount,
  };
}
