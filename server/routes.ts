import fs from 'node:fs';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import {
  buildUploadResponse,
  cleanTable,
  parseCsvBuffer,
  parseUploadedFile,
  serializeTableToCsv,
  serializeTableToXlsxBuffer,
  tableToRecords,
} from './dataService.ts';
import {
  computePcaContributions,
  fitPcaMonitoring,
  runNoiseStressTest,
  trainSupervisedFdd,
} from './fddService.ts';
import {
  analyzeRsmModel,
  generateDoeDesign,
  simulatePilotResponses,
} from './doeService.ts';
import {
  runCapabilityAnalysis,
  runRegressionAnalysis,
  runSpcAnalysis,
} from './statsService.ts';
import { NotFoundError, SAMPLE_DATA_PATH, store } from './store.ts';
import type {
  CapabilityRequest,
  DataCleanRequest,
  DOEGenerateRequest,
  DOESimulateRequest,
  NoiseStressTestRequest,
  PCAContributionRequest,
  PCARequest,
  RegressionRequest,
  RSMAnalyzeRequest,
  SPCRequest,
  SupervisedFDDRequest,
} from './types.ts';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

const serverStartedAt = Date.now();

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function sanitizeExportFilename(filename: string, fallbackId: string, ext: 'csv' | 'xlsx'): string {
  const withoutExt = filename.replace(/\.(csv|xlsx|xls|txt)$/i, '');
  const cleaned = withoutExt
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^[_.-]+|[_.-]+$/g, '')
    .slice(0, 100);
  const base = cleaned || fallbackId.replace(/[^a-zA-Z0-9._-]+/g, '_') || 'dataset';
  return `${base}.${ext}`;
}

function handleRouteError(res: Response, err: unknown): void {
  if (err instanceof NotFoundError) {
    res.status(404).json({ detail: err.message });
    return;
  }
  if (
    err instanceof TypeError ||
    err instanceof RangeError ||
    err instanceof ReferenceError ||
    err instanceof URIError
  ) {
    res.status(500).json({ detail: 'Internal server error.' });
    return;
  }
  if (err instanceof Error) {
    res.status(400).json({ detail: err.message });
    return;
  }
  res.status(500).json({ detail: 'Internal server error.' });
}

export function createApiRouter(): Router {
  const router = Router();

  router.get('/health', (_req: Request, res: Response) => {
    const stats = store.getStats();
    res.json({
      status: 'ok',
      service: 'process-intelligence-workbench',
      uptime_s: Math.round((Date.now() - serverStartedAt) / 1000),
      datasets: stats.datasets,
      pca_models: stats.pca_models,
      supervised_models: stats.supervised_models,
    });
  });

  // --- Data endpoints ---
  router.get('/data', (_req: Request, res: Response) => {
    res.json({ datasets: store.listDatasets() });
  });

  router.post('/data/upload', upload.single('file'), async (req: Request, res: Response) => {
    const file = req.file;
    if (!file || !file.originalname) {
      res.status(400).json({ detail: 'Missing file upload.' });
      return;
    }
    try {
      const table = await parseUploadedFile(file.originalname, file.buffer);
      if (table.rows.length === 0) {
        res.status(400).json({ detail: 'Uploaded dataset is empty.' });
        return;
      }
      const entry = store.putDataset(file.originalname, table);
      res.json(buildUploadResponse(entry.datasetId, entry.filename, entry.table));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.post('/data/load-sample', async (_req: Request, res: Response) => {
    try {
      const content = await fs.promises.readFile(SAMPLE_DATA_PATH);
      const table = parseCsvBuffer(content);
      const entry = store.putDataset('cstr_fault_dataset_ready.csv', table, 'sample_cstr_v1');
      res.json(buildUploadResponse(entry.datasetId, entry.filename, entry.table));
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code === 'ENOENT') {
        res.status(404).json({ detail: 'Sample dataset is not available.' });
        return;
      }
      res.status(500).json({ detail: 'Failed to load sample dataset.' });
    }
  });

  router.get('/data/:datasetId/export', async (req: Request, res: Response) => {
    const datasetId = String(req.params.datasetId);
    const rawFormat = req.query.format;
    let format: 'csv' | 'xlsx';

    if (rawFormat === undefined || rawFormat === '') {
      format = 'csv';
    } else if (typeof rawFormat === 'string') {
      const normalized = rawFormat.trim().toLowerCase();
      if (normalized === 'csv' || normalized === 'xlsx') {
        format = normalized;
      } else {
        res.status(400).json({ detail: `Invalid export format '${rawFormat}'. Expected 'csv' or 'xlsx'.` });
        return;
      }
    } else {
      res.status(400).json({ detail: "Invalid export format. Expected 'csv' or 'xlsx'." });
      return;
    }

    try {
      const entry = store.getDataset(datasetId);
      const outFilename = sanitizeExportFilename(entry.filename, entry.datasetId, format);
      if (format === 'csv') {
        const csv = serializeTableToCsv(entry.table);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${outFilename}"`);
        res.send(csv);
        return;
      }
      const buffer = await serializeTableToXlsxBuffer(entry.table);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Content-Disposition', `attachment; filename="${outFilename}"`);
      res.send(buffer);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.get('/data/:datasetId/rows', (req: Request, res: Response) => {
    const datasetId = String(req.params.datasetId);
    const offsetRaw = Number(req.query.offset ?? 0);
    const limitRaw = Number(req.query.limit ?? 200);
    const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.floor(offsetRaw)) : 0;
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(5000, Math.floor(limitRaw))) : 200;

    try {
      const entry = store.getDataset(datasetId);
      const rows = tableToRecords(entry.table, offset, limit);
      res.json({
        dataset_id: datasetId,
        total_rows: entry.table.rows.length,
        offset,
        limit,
        rows,
      });
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.delete('/data/:datasetId', (req: Request, res: Response) => {
    const datasetId = String(req.params.datasetId);
    const deleted = store.deleteDataset(datasetId);
    if (!deleted) {
      res.status(404).json({ detail: `Dataset '${datasetId}' not found in session store.` });
      return;
    }
    res.json({ deleted: true, dataset_id: datasetId });
  });

  router.post('/data/clean', (req: Request, res: Response) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({ detail: 'Invalid request body.' });
      return;
    }
    const body = req.body as unknown as DataCleanRequest;
    if (typeof body.dataset_id !== 'string' || body.dataset_id.trim() === '') {
      res.status(400).json({ detail: 'Missing dataset_id.' });
      return;
    }
    if (body.columns !== undefined && body.columns !== null && !Array.isArray(body.columns)) {
      res.status(400).json({ detail: 'columns must be an array of column names.' });
      return;
    }
    try {
      const entry = store.getDataset(body.dataset_id);
      const strategy = body.strategy ?? 'ffill';
      const cleaned = cleanTable(entry.table, strategy, body.columns);
      // Store cleaned dataset under a new ID to avoid mutating shared/existing datasets in place
      const created = store.putDataset(entry.filename, cleaned);
      res.json(buildUploadResponse(created.datasetId, created.filename, created.table));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // --- FDD endpoints ---
  router.post('/fdd/pca', (req: Request, res: Response) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({ detail: 'Invalid request body.' });
      return;
    }
    const body = req.body as unknown as PCARequest;
    if (typeof body.dataset_id !== 'string' || body.dataset_id.trim() === '') {
      res.status(400).json({ detail: 'Missing dataset_id.' });
      return;
    }
    if (!Array.isArray(body.feature_columns)) {
      res.status(400).json({ detail: 'feature_columns must be an array.' });
      return;
    }
    try {
      const result = fitPcaMonitoring(body);
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.post('/fdd/pca/contributions', (req: Request, res: Response) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({ detail: 'Invalid request body.' });
      return;
    }
    const body = req.body as unknown as PCAContributionRequest;
    if (typeof body.model_id !== 'string' || body.model_id.trim() === '') {
      res.status(400).json({ detail: 'Missing model_id.' });
      return;
    }
    const rowIndex = Number(body.row_index);
    if (
      body.row_index === undefined ||
      body.row_index === null ||
      typeof body.row_index === 'boolean' ||
      !Number.isInteger(rowIndex) ||
      rowIndex < 0
    ) {
      res.status(400).json({ detail: 'row_index must be a non-negative integer.' });
      return;
    }
    try {
      const result = computePcaContributions(body.model_id, rowIndex);
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.post('/fdd/supervised/train', (req: Request, res: Response) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({ detail: 'Invalid request body.' });
      return;
    }
    const body = req.body as unknown as SupervisedFDDRequest;
    if (typeof body.dataset_id !== 'string' || body.dataset_id.trim() === '') {
      res.status(400).json({ detail: 'Missing dataset_id.' });
      return;
    }
    if (!Array.isArray(body.feature_columns)) {
      res.status(400).json({ detail: 'feature_columns must be an array.' });
      return;
    }
    if (typeof body.label_column !== 'string' || body.label_column.trim() === '') {
      res.status(400).json({ detail: 'Missing label_column.' });
      return;
    }
    try {
      const result = trainSupervisedFdd(body);
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.post('/fdd/noise-stress-test', (req: Request, res: Response) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({ detail: 'Invalid request body.' });
      return;
    }
    const body = req.body as unknown as NoiseStressTestRequest;
    if (typeof body.dataset_id !== 'string' || body.dataset_id.trim() === '') {
      res.status(400).json({ detail: 'Missing dataset_id.' });
      return;
    }
    if (!Array.isArray(body.feature_columns)) {
      res.status(400).json({ detail: 'feature_columns must be an array.' });
      return;
    }
    if (typeof body.label_column !== 'string' || body.label_column.trim() === '') {
      res.status(400).json({ detail: 'Missing label_column.' });
      return;
    }
    if (!Array.isArray(body.noise_configs)) {
      res.status(400).json({ detail: 'noise_configs must be an array.' });
      return;
    }
    if (body.augmentation_copies !== undefined && body.augmentation_copies !== null) {
      const aug = Number(body.augmentation_copies);
      if (!Number.isInteger(aug) || aug < 0 || aug > 10) {
        res.status(400).json({ detail: 'augmentation_copies must be an integer between 0 and 10.' });
        return;
      }
      body.augmentation_copies = aug;
    }
    try {
      const result = runNoiseStressTest(body);
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // --- Phase 3: SPC & Stats endpoints ---
  router.post('/stats/spc', (req: Request, res: Response) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({ detail: 'Invalid request body.' });
      return;
    }
    const body = req.body as unknown as SPCRequest;
    if (typeof body.dataset_id !== 'string' || body.dataset_id.trim() === '') {
      res.status(400).json({ detail: 'Missing dataset_id.' });
      return;
    }
    if (typeof body.column !== 'string' || body.column.trim() === '') {
      res.status(400).json({ detail: 'Missing column.' });
      return;
    }
    try {
      const result = runSpcAnalysis(body);
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.post('/stats/capability', (req: Request, res: Response) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({ detail: 'Invalid request body.' });
      return;
    }
    const body = req.body as unknown as CapabilityRequest;
    if (typeof body.dataset_id !== 'string' || body.dataset_id.trim() === '') {
      res.status(400).json({ detail: 'Missing dataset_id.' });
      return;
    }
    if (typeof body.column !== 'string' || body.column.trim() === '') {
      res.status(400).json({ detail: 'Missing column.' });
      return;
    }
    if (typeof body.lsl !== 'number' || !Number.isFinite(body.lsl) || typeof body.usl !== 'number' || !Number.isFinite(body.usl)) {
      res.status(400).json({ detail: 'lsl and usl must be finite numbers.' });
      return;
    }
    try {
      const result = runCapabilityAnalysis(body);
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.post('/stats/regression', (req: Request, res: Response) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({ detail: 'Invalid request body.' });
      return;
    }
    const body = req.body as unknown as RegressionRequest;
    if (typeof body.dataset_id !== 'string' || body.dataset_id.trim() === '') {
      res.status(400).json({ detail: 'Missing dataset_id.' });
      return;
    }
    if (typeof body.response_column !== 'string' || body.response_column.trim() === '') {
      res.status(400).json({ detail: 'Missing response_column.' });
      return;
    }
    if (!Array.isArray(body.predictor_columns)) {
      res.status(400).json({ detail: 'predictor_columns must be an array.' });
      return;
    }
    try {
      const result = runRegressionAnalysis(body);
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // --- Phase 4: DOE & RSM endpoints ---
  router.post('/doe/generate', (req: Request, res: Response) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({ detail: 'Invalid request body.' });
      return;
    }
    const body = req.body as unknown as DOEGenerateRequest;
    if (!Array.isArray(body.factors)) {
      res.status(400).json({ detail: 'factors must be an array.' });
      return;
    }
    try {
      const result = generateDoeDesign(body);
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.post('/doe/simulate', (req: Request, res: Response) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({ detail: 'Invalid request body.' });
      return;
    }
    const body = req.body as unknown as DOESimulateRequest;
    if (!Array.isArray(body.factors) || !Array.isArray(body.runs)) {
      res.status(400).json({ detail: 'factors and runs must be arrays.' });
      return;
    }
    try {
      const result = simulatePilotResponses(body);
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  router.post('/doe/analyze', (req: Request, res: Response) => {
    if (!isPlainObject(req.body)) {
      res.status(400).json({ detail: 'Invalid request body.' });
      return;
    }
    const body = req.body as unknown as RSMAnalyzeRequest;
    if (!Array.isArray(body.factors) || !Array.isArray(body.runs)) {
      res.status(400).json({ detail: 'factors and runs must be arrays.' });
      return;
    }
    try {
      const result = analyzeRsmModel(body);
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  return router;
}
