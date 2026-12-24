import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import {
  createSessionToken,
  requireSession,
  type AuthenticatedRequest,
} from './auth.ts';
import {
  runNoiseStressTestInWorker,
  trainSupervisedInWorker,
} from './computeWorker.ts';
import {
  buildUploadResponse,
  cleanTable,
  loadCsvFromFile,
  parseUploadedFile,
  tableToCsv,
  tableToRecords,
} from './dataService.ts';
import {
  analyzeRsmModel,
  generateDoeDesign,
  simulatePilotResponses,
} from './doeService.ts';
import {
  HttpError,
  NotFoundError,
  PayloadTooLargeError,
  ValidationError,
} from './errors.ts';
import {
  computePcaContributions,
  fitPcaMonitoring,
} from './fddService.ts';
import {
  runCapabilityAnalysis,
  runRegressionAnalysis,
  runSpcAnalysis,
} from './statsService.ts';
import { SAMPLE_DATA_PATH, store } from './store.ts';
import {
  capabilityRequestSchema,
  dataCleanSchema,
  doeGenerateSchema,
  doeSimulateSchema,
  noiseStressTestSchema,
  parseOrThrow,
  pcaContributionSchema,
  pcaRequestSchema,
  regressionRequestSchema,
  rsmAnalyzeSchema,
  spcRequestSchema,
  supervisedFddSchema,
} from './validation.ts';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 },
});

export interface ApiRouterOptions {
  disableRateLimit?: boolean;
}

export function createApiRouter(options: ApiRouterOptions = {}): Router {
  const router = Router();

  const heavyComputeLimiter = options.disableRateLimit
    ? (_req: Request, _res: Response, next: NextFunction) => next()
    : rateLimit({
        windowMs: 60_000,
        limit: 60,
        standardHeaders: true,
        legacyHeaders: false,
        message: { detail: 'Too many compute requests; please retry shortly.' },
      });

  // Public health & session endpoints
  router.get('/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', service: 'process-intelligence-workbench' });
  });

  router.post('/session', (_req: Request, res: Response) => {
    const issued = createSessionToken();
    res.json({
      token: issued.token,
      session_id: issued.sessionId,
      expires_at: issued.expiresAt,
    });
  });

  // All remaining API routes require a valid signed Bearer session token for tenant isolation
  router.use(requireSession);

  // --- Data endpoints (session-scoped) ---
  router.get('/data', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      res.json({ datasets: store.listDatasets(req.sessionId) });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/data/upload',
    upload.single('file'),
    (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const file = req.file;
        if (!file || !file.originalname) {
          throw new ValidationError('Missing file upload.');
        }
        const table = parseUploadedFile(file.originalname, file.buffer);
        if (table.rows.length === 0) {
          throw new ValidationError('Uploaded dataset is empty.');
        }
        const entry = store.putDataset(file.originalname, table, undefined, req.sessionId);
        res.json(buildUploadResponse(entry.datasetId, entry.filename, entry.table));
      } catch (err) {
        next(err);
      }
    }
  );

  router.post('/data/load-sample', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!fs.existsSync(SAMPLE_DATA_PATH)) {
        throw new NotFoundError('Built-in CSTR sample dataset is unavailable.');
      }
      const table = loadCsvFromFile(SAMPLE_DATA_PATH);
      const entry = store.putDataset(
        'cstr_fault_dataset_ready.csv',
        table,
        'sample_cstr_v1',
        req.sessionId
      );
      res.json(buildUploadResponse(entry.datasetId, entry.filename, entry.table));
    } catch (err) {
      next(err);
    }
  });

  router.get('/data/:datasetId/rows', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const datasetId = String(req.params.datasetId);
      const offsetRaw = Number(req.query.offset ?? 0);
      const limitRaw = Number(req.query.limit ?? 200);
      const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.floor(offsetRaw)) : 0;
      const limit = Number.isFinite(limitRaw)
        ? Math.max(1, Math.min(5000, Math.floor(limitRaw)))
        : 200;

      const entry = store.getDataset(datasetId, req.sessionId);
      const rows = tableToRecords(entry.table, offset, limit);
      res.json({
        dataset_id: datasetId,
        total_rows: entry.table.rows.length,
        offset,
        limit,
        rows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/data/:datasetId/export', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const datasetId = String(req.params.datasetId);
      const entry = store.getDataset(datasetId, req.sessionId);
      const csv = tableToCsv(entry.table);
      const safeName = entry.filename.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.[^.]+$/, '') || 'dataset';
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}.csv"`);
      res.send(csv);
    } catch (err) {
      next(err);
    }
  });

  router.delete('/data/:datasetId', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const datasetId = String(req.params.datasetId);
      store.deleteDataset(datasetId, req.sessionId);
      res.json({ deleted: true, dataset_id: datasetId });
    } catch (err) {
      next(err);
    }
  });

  router.post('/data/clean', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = parseOrThrow(dataCleanSchema, req.body);
      const entry = store.getDataset(body.dataset_id, req.sessionId);
      const cleaned = cleanTable(entry.table, body.strategy, body.columns);
      const updated = store.putDataset(entry.filename, cleaned, entry.datasetId, req.sessionId);
      res.json(buildUploadResponse(updated.datasetId, updated.filename, updated.table));
    } catch (err) {
      next(err);
    }
  });

  // --- FDD endpoints ---
  router.post('/fdd/pca', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = parseOrThrow(pcaRequestSchema, req.body);
      const result = fitPcaMonitoring(body, req.sessionId);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/fdd/pca/contributions', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = parseOrThrow(pcaContributionSchema, req.body);
      const result = computePcaContributions(body.model_id, body.row_index, req.sessionId);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/fdd/supervised/train',
    heavyComputeLimiter,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const body = parseOrThrow(supervisedFddSchema, req.body);
        const ds = store.getDataset(body.dataset_id, req.sessionId);
        const core = await trainSupervisedInWorker(ds.table, body);
        const modelId = `fdd_${crypto.randomBytes(5).toString('hex')}`;
        store.putSupervisedModel(
          {
            modelId,
            datasetId: body.dataset_id,
            modelType: body.model_type,
            featureColumns: core.featureColsUsed,
            labelColumn: body.label_column,
            classes: core.classes,
          },
          req.sessionId
        );
        const { featureColsUsed: _omit, ...response } = core;
        res.json({
          model_id: modelId,
          ...response,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/fdd/noise-stress-test',
    heavyComputeLimiter,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const body = parseOrThrow(noiseStressTestSchema, req.body);
        const ds = store.getDataset(body.dataset_id, req.sessionId);
        const result = await runNoiseStressTestInWorker(ds.table, body);
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  // --- Phase 3: SPC & Stats endpoints ---
  router.post('/stats/spc', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = parseOrThrow(spcRequestSchema, req.body);
      const result = runSpcAnalysis(body, req.sessionId);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/stats/capability', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = parseOrThrow(capabilityRequestSchema, req.body);
      const result = runCapabilityAnalysis(body, req.sessionId);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/stats/regression', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = parseOrThrow(regressionRequestSchema, req.body);
      const result = runRegressionAnalysis(body, req.sessionId);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // --- Phase 4: DOE & RSM endpoints ---
  router.post('/doe/generate', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = parseOrThrow(doeGenerateSchema, req.body);
      const result = generateDoeDesign(body);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/doe/simulate', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = parseOrThrow(doeSimulateSchema, req.body);
      const result = simulatePilotResponses(body);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/doe/analyze',
    heavyComputeLimiter,
    (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const body = parseOrThrow(rsmAnalyzeSchema, req.body);
        const result = analyzeRsmModel(body);
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  // Centralized error handler — maps typed errors cleanly and logs all unexpected 500s
  router.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.statusCode).json({ detail: err.message });
      return;
    }

    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        const payloadErr = new PayloadTooLargeError('Uploaded file exceeds maximum allowed size (15 MB).');
        res.status(payloadErr.statusCode).json({ detail: payloadErr.message });
        return;
      }
      res.status(400).json({ detail: `File upload error: ${err.message}` });
      return;
    }

    // Worker-propagated typed status codes
    if (
      err instanceof Error &&
      'statusCode' in err &&
      typeof (err as Error & { statusCode?: unknown }).statusCode === 'number'
    ) {
      const code = (err as Error & { statusCode: number }).statusCode;
      if (code >= 400 && code < 500) {
        res.status(code).json({ detail: err.message });
        return;
      }
    }

    console.error(`[API 500] ${req.method} ${req.originalUrl}`, err);
    res.status(500).json({ detail: 'An unexpected internal error occurred.' });
  });

  return router;
}
