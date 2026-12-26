import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';
import {
  Router,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { rateLimit } from 'express-rate-limit';
import multer from 'multer';
import writeXlsxFile, { type Row as XlsxRow } from 'write-excel-file/node';
import {
  buildProvenanceStamp,
  PROCSENSE_SOFTWARE_VERSION,
  sha256Hex,
} from './provenance.ts';
import {
  createSessionToken,
  extractBearerToken,
  requireSession,
  verifySessionToken,
  type AuthenticatedRequest,
} from './auth.ts';
import {
  generateCustomOptimalDesignInWorker,
  identifyFopdtInWorker,
  runBatchMpcaInWorker,
  runMonteCarloRsmInWorker,
  runNoiseStressTestInWorker,
  trainSupervisedInWorker,
} from './computeWorker.ts';
import {
  buildUploadResponse,
  cleanTable,
  downsampleSeriesM4,
  loadCsvFromFile,
  parseUploadedFile,
  queryTableWindow,
  tableToCsv,
  tableToRecords,
} from './dataService.ts';
import {
  analyzeMultiResponseRsm,
  analyzeRsmModel,
  generateDoeDesign,
  simulateMultiResponsePilot,
  simulatePilotResponses,
} from './doeService.ts';
import {
  HttpError,
  NotFoundError,
  PayloadTooLargeError,
  UnauthorizedError,
  ValidationError,
} from './errors.ts';
import {
  computePcaContributions,
  fitPcaMonitoring,
} from './fddService.ts';
import { fitPlsSoftSensor } from './plsService.ts';
import {
  createModelRegistry,
  saveModelPayloadSchema,
  scoreModelRequestSchema,
  scorePcaModel,
  scorePlsModel,
  type IModelRegistry,
  type SaveModelPayload,
} from './modelRegistry.ts';
import { SeededRandom } from './mathStats.ts';
import { applyFormulaColumn } from './formulaEngine.ts';
import {
  filterAndDespikeDatasetTable,
  mergeDatasetTables,
  resampleDatasetTable,
  type MergeMode,
} from './historianTransformService.ts';
import { computePowerAnalysis, runHypothesisTest } from './hypothesisService.ts';
import { LiveMonitorHub, type LiveTelemetrySample } from './liveMonitorService.ts';
import { runGageRRAnalysis } from './msaService.ts';
import {
  runCapabilityAnalysis,
  runRegressionAnalysis,
  runSpcAnalysis,
} from './statsService.ts';
import {
  computeAlarmRationalization,
  evaluateDatasetAlarmHistory,
} from './alarmAnalyticsService.ts';
import {
  assessControlLoopPerformance,
  simulatePidClosedLoop,
} from './controlLoopService.ts';
import {
  computeAttributeAgreement,
  computeLogisticRegression,
  computeReliabilityAnalysis,
} from './reliabilityService.ts';
import { createProjectStore, type IProjectStore } from './storage/ProjectStore.ts';
import { SAMPLE_DATA_PATH, store } from './store.ts';
import type { ProjectSnapshot } from './types.ts';
import {
  attributeAgreementSchema,
  alarmAuditSchema,
  batchMpcaSchema,
  capabilityRequestSchema,
  clpmSchema,
  createLiveStreamSchema,
  customOptimalDoeSchema,
  dataCleanSchema,
  doeGenerateSchema,
  doeMultiSimulateSchema,
  doeSimulateSchema,
  downsampleRequestSchema,
  fopdtIdSchema,
  formulaColumnSchema,
  gageRRSchema,
  hypothesisRequestSchema,
  liveAckAlarmSchema,
  liveBindModelsSchema,
  liveFaultSchema,
  liveIngestSchema,
  liveShelveAlarmSchema,
  logisticRegressionSchema,
  monteCarloRsmSchema,
  multiResponseRsmSchema,
  noiseStressTestSchema,
  parseOrThrow,
  dataFilterSchema,
  dataResampleSchema,
  pcaContributionSchema,
  pcaRequestSchema,
  pidSimulateSchema,
  plsRequestSchema,
  powerAnalysisSchema,
  projectSaveRequestSchema,
  projectSnapshotSchema,
  regressionRequestSchema,
  reliabilityRequestSchema,
  rsmAnalyzeSchema,
  spcRequestSchema,
  supervisedFddSchema,
} from './validation.ts';

function getMaxUploadMb(): number {
  const parsed = Number(process.env.MAX_UPLOAD_MB);
  if (Number.isFinite(parsed) && parsed >= 1) {
    return Math.min(200, Math.floor(parsed));
  }
  return 50;
}

export interface ApiRouterOptions {
  disableRateLimit?: boolean;
  dataDir?: string;
  projectStore?: IProjectStore;
  modelRegistry?: IModelRegistry;
  liveHub?: LiveMonitorHub;
  trainingTimeoutMs?: number;
}

export type ApiRouterWithCleanup = Router & {
  stopLiveStreams?: () => void;
};

export function createApiRouter(options: ApiRouterOptions = {}): ApiRouterWithCleanup {
  const router: ApiRouterWithCleanup = Router();
  const maxUploadMb = getMaxUploadMb();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxUploadMb * 1024 * 1024, files: 1 },
  });
  const projectStore: IProjectStore =
    options.projectStore ?? createProjectStore(options.dataDir ?? process.env.DATA_DIR);
  const modelRegistry: IModelRegistry =
    options.modelRegistry ?? createModelRegistry(options.dataDir ?? process.env.DATA_DIR);
  const liveHub: LiveMonitorHub =
    options.liveHub ?? new LiveMonitorHub(modelRegistry, options.dataDir ?? process.env.DATA_DIR);
  router.stopLiveStreams = () => liveHub.stopAll();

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
    res.json({
      status: 'ok',
      service: 'process-intelligence-workbench',
      storage_backend: projectStore.backendName,
      max_upload_mb: maxUploadMb,
    });
  });

  router.post('/session', (req: Request, res: Response) => {
    let existingSessionId: string | undefined;
    const bearer = extractBearerToken(req);
    if (bearer) {
      try {
        existingSessionId = verifySessionToken(bearer);
      } catch {
        // Expired or invalid token: issue a fresh session cleanly
      }
    }
    const issued = createSessionToken(existingSessionId);
    res.json({
      token: issued.token,
      session_id: issued.sessionId,
      expires_at: issued.expiresAt,
    });
  });

  // External HTTP/JSON Telemetry Push endpoint: authenticates via EITHER X-Stream-Key OR Bearer token
  router.post('/live/streams/:streamId/ingest', (req: Request, res: Response, next: NextFunction) => {
    try {
      const streamId = String(req.params.streamId);
      const streamKeyHeader = req.headers['x-stream-key'];
      const bearer = extractBearerToken(req);

      let ownerSessionId: string;
      if (typeof streamKeyHeader === 'string' && streamKeyHeader.trim().length > 0) {
        ownerSessionId = liveHub.verifyStreamKey(streamId, streamKeyHeader.trim());
      } else if (bearer) {
        ownerSessionId = verifySessionToken(bearer);
      } else {
        throw new UnauthorizedError('Provide X-Stream-Key header or Authorization Bearer token.');
      }

      const body = parseOrThrow(liveIngestSchema, req.body);
      const rawSamples = 'samples' in body ? body.samples : [body];
      const samples: LiveTelemetrySample[] = rawSamples.map((s) => ({
        timestamp: s.timestamp || new Date().toISOString(),
        tags: s.tags,
        source: s.source || 'http_push',
      }));
      const result = liveHub.ingestPush(streamId, samples, ownerSessionId);
      res.json(result);
    } catch (err) {
      next(err);
    }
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
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const file = req.file;
        if (!file || !file.originalname) {
          throw new ValidationError('Missing file upload.');
        }
        const table = await parseUploadedFile(file.originalname, file.buffer);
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

  /**
   * Quick-Start Scenario 2: Realistic unlabeled plant historian extract with
   * SCADA bad-quality tokens (BAD, #N/A, CommFail, I/O Timeout), a frozen transmitter (PT-101),
   * and an unlabelled fouling/cooling-degradation drift starting at minute 360.
   */
  router.post(
    '/data/load-sample-historian',
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const rng = new SeededRandom(202604);
        const header = 'time_min,TT-101,TT-102,LT-101,FT-101,FT-102,PT-101,AT-101,TC-101.OP,LC-101.OP';
        const lines: string[] = [header];
        const badTokens = ['BAD', '#N/A', 'CommFail', 'I/O Timeout', 'Shutdown'];
        let ttPrev = 350.0;
        let tjPrev = 316.8;
        for (let t = 0; t < 600; t++) {
          const drift = t >= 360 ? (t - 360) * 0.045 : 0;
          const ft101 = 100 + 1.1 * Math.sin(t / 18) + rng.normal(0, 0.45);
          const ttTarget = 350.0 + drift + 0.08 * (ft101 - 100);
          const tt101 = 0.72 * ttPrev + 0.28 * ttTarget + rng.normal(0, 0.28);
          ttPrev = tt101;
          const tcOp = Math.min(98, Math.max(10, 50 + 2.4 * (tt101 - 350.0) + rng.normal(0, 0.4)));
          const ft102 = 80 + 0.45 * (tcOp - 50) - (t >= 360 ? (t - 360) * 0.04 : 0) + rng.normal(0, 0.4);
          const tjTarget = 316.8 + 0.55 * (tt101 - 350.0) - 0.12 * (ft102 - 80);
          const tt102 = 0.75 * tjPrev + 0.25 * tjTarget + rng.normal(0, 0.22);
          tjPrev = tt102;
          const lt101 = 60.0 + 0.04 * (ft101 - 100) + rng.normal(0, 0.35);
          const lcOp = 50.0 + 1.2 * (lt101 - 60.0) + rng.normal(0, 0.35);
          const pt101 = 2.105; // Frozen / stuck transmitter!
          const at101 = Math.max(
            0.05,
            0.262 - 0.0085 * (tt101 - 350.0) + 0.0012 * (ft101 - 100) + rng.normal(0, 0.003)
          );

          const cells = [
            String(t),
            t === 42 || t === 412 ? badTokens[t % badTokens.length] : tt101.toFixed(3),
            t === 188 ? 'CommFail' : tt102.toFixed(3),
            lt101.toFixed(3),
            t === 295 || t === 510 ? badTokens[(t + 1) % badTokens.length] : ft101.toFixed(3),
            ft102.toFixed(3),
            pt101.toFixed(3),
            t === 115 ? 'I/O Timeout' : at101.toFixed(4),
            tcOp.toFixed(2),
            lcOp.toFixed(2),
          ];
          lines.push(cells.join(','));
        }
        const csvBuffer = Buffer.from(lines.join('\n'), 'utf8');
        const table = await parseUploadedFile('plant_historian_unlabeled_audit.csv', csvBuffer);
        const entry = store.putDataset(
          'plant_historian_unlabeled_audit.csv',
          table,
          'sample_historian_unlabeled_v1',
          req.sessionId
        );
        res.json(buildUploadResponse(entry.datasetId, entry.filename, entry.table));
      } catch (err) {
        next(err);
      }
    }
  );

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

  router.get('/data/:datasetId/window', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const datasetId = String(req.params.datasetId);
      const offsetRaw = Number(req.query.offset ?? 0);
      const limitRaw = Number(req.query.limit ?? 200);
      const sortBy = typeof req.query.sortBy === 'string' && req.query.sortBy.trim() ? req.query.sortBy.trim() : undefined;
      const sortDirRaw = typeof req.query.sortDir === 'string' ? req.query.sortDir.trim().toLowerCase() : 'asc';
      const sortDir: 'asc' | 'desc' = sortDirRaw === 'desc' ? 'desc' : 'asc';
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;

      const entry = store.getDataset(datasetId, req.sessionId);
      const result = queryTableWindow(entry.table, {
        offset: Number.isFinite(offsetRaw) ? offsetRaw : 0,
        limit: Number.isFinite(limitRaw) ? limitRaw : 200,
        sortBy,
        sortDir,
        search,
      });
      res.json({
        dataset_id: datasetId,
        ...result,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/data/:datasetId/downsample', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const datasetId = String(req.params.datasetId);
      const body = parseOrThrow(downsampleRequestSchema, req.body);
      const entry = store.getDataset(datasetId, req.sessionId);

      const series: Record<string, { indices: number[]; values: Array<number | null> }> = {};
      for (const col of body.columns) {
        if (!entry.table.columns.includes(col)) {
          throw new ValidationError(`Column '${col}' not found in dataset.`);
        }
        const rawVals: Array<number | null> = entry.table.rows.map((row) => {
          const v = row[col];
          if (typeof v === 'number' && Number.isFinite(v)) return v;
          return null;
        });
        series[col] = downsampleSeriesM4(rawVals, body.target_points);
      }

      res.json({
        dataset_id: datasetId,
        original_rows: entry.table.rows.length,
        target_points: body.target_points,
        series,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/data/:datasetId/export', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const datasetId = String(req.params.datasetId);
      const format = String(req.query.format ?? 'csv').trim().toLowerCase();
      const entry = store.getDataset(datasetId, req.sessionId);
      const safeName = entry.filename.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.[^.]+$/, '') || 'dataset';

      if (format === 'xlsx') {
        const formulaPrefixes = new Set(['=', '+', '-', '@', '\t', '\r']);
        const sanitizeExcelCell = (val: unknown): string | number | boolean | null => {
          if (val === null || val === undefined) return null;
          if (typeof val === 'number') return Number.isFinite(val) ? val : null;
          if (typeof val === 'boolean') return val;
          const s = String(val);
          if (s.length > 0 && formulaPrefixes.has(s[0])) {
            return `'${s}`;
          }
          return s;
        };
        const sheetRows: XlsxRow[] = [
          entry.table.columns.map((c) => sanitizeExcelCell(c)),
          ...entry.table.rows.map((row) =>
            entry.table.columns.map((col) => sanitizeExcelCell(row[col]))
          ),
        ];
        const buf = await writeXlsxFile(sheetRows, { sheet: 'Dataset' }).toBuffer();
        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}.xlsx"`);
        res.send(buf);
        return;
      }

      const csv = tableToCsv(entry.table);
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

  router.post('/data/formula', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = parseOrThrow(formulaColumnSchema, req.body);
      const entry = store.getDataset(body.dataset_id, req.sessionId);
      const withCol = applyFormulaColumn(entry.table, body.new_column, body.expression);
      const updated = store.putDataset(entry.filename, withCol, entry.datasetId, req.sessionId);
      res.json(buildUploadResponse(updated.datasetId, updated.filename, updated.table));
    } catch (err) {
      next(err);
    }
  });

  router.post('/data/filter', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = parseOrThrow(dataFilterSchema, req.body);
      const entry = store.getDataset(body.dataset_id, req.sessionId);
      const { table, summary } = filterAndDespikeDatasetTable(entry.table, {
        conditionColumn: body.condition_column,
        conditionOp: body.condition_op,
        conditionValue: body.condition_value,
        trimOutliersSigma: body.trim_outliers_sigma,
        outlierAction: body.outlier_action,
        columns: body.columns,
      });
      const updated = store.putDataset(entry.filename, table, entry.datasetId, req.sessionId);
      res.json({
        ...buildUploadResponse(updated.datasetId, updated.filename, updated.table),
        transform_summary: summary,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/data/resample', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = parseOrThrow(dataResampleSchema, req.body);
      const entry = store.getDataset(body.dataset_id, req.sessionId);
      const { table, summary } = resampleDatasetTable(entry.table, {
        timeColumn: body.time_column,
        interval: body.interval,
        aggregation: body.aggregation,
        fillMode: body.fill_mode,
      });
      const updated = store.putDataset(entry.filename, table, entry.datasetId, req.sessionId);
      res.json({
        ...buildUploadResponse(updated.datasetId, updated.filename, updated.table),
        transform_summary: summary,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/data/merge',
    upload.single('file'),
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const file = req.file;
        if (!file || !file.originalname) {
          throw new ValidationError('Select a second CSV or Excel file to merge.');
        }
        const datasetId = String(req.body?.dataset_id ?? '').trim();
        if (!datasetId) {
          throw new ValidationError('Missing primary dataset_id.');
        }
        const modeRaw = String(req.body?.mode ?? 'columns_by_time').trim();
        if (
          modeRaw !== 'columns_by_time' &&
          modeRaw !== 'columns_by_row' &&
          modeRaw !== 'append_rows'
        ) {
          throw new ValidationError(`Unsupported merge mode '${modeRaw}'.`);
        }
        const mode: MergeMode = modeRaw;
        const primaryTimeCol =
          typeof req.body?.primary_time_column === 'string' && req.body.primary_time_column.trim()
            ? req.body.primary_time_column.trim()
            : undefined;
        const secondaryTimeCol =
          typeof req.body?.secondary_time_column === 'string' &&
          req.body.secondary_time_column.trim()
            ? req.body.secondary_time_column.trim()
            : undefined;
        const tolRaw = req.body?.tolerance;
        const tolerance =
          tolRaw !== undefined && tolRaw !== null && String(tolRaw).trim() !== ''
            ? Number(tolRaw)
            : undefined;
        if (tolerance !== undefined && (!Number.isFinite(tolerance) || tolerance < 0)) {
          throw new ValidationError('Merge tolerance must be a non-negative number.');
        }
        const suffix =
          typeof req.body?.suffix === 'string' && req.body.suffix.trim()
            ? req.body.suffix.trim().slice(0, 24)
            : '_2';

        const primaryEntry = store.getDataset(datasetId, req.sessionId);
        const secondaryTable = await parseUploadedFile(file.originalname, file.buffer);
        const { table, summary } = mergeDatasetTables(primaryEntry.table, secondaryTable, {
          mode,
          primaryTimeCol,
          secondaryTimeCol: secondaryTimeCol ?? primaryTimeCol,
          tolerance,
          suffix,
        });
        const updated = store.putDataset(
          primaryEntry.filename,
          table,
          primaryEntry.datasetId,
          req.sessionId
        );
        res.json({
          ...buildUploadResponse(updated.datasetId, updated.filename, updated.table),
          transform_summary: summary,
        });
      } catch (err) {
        next(err);
      }
    }
  );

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

  router.post('/fdd/pls', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = parseOrThrow(plsRequestSchema, req.body);
      const result = fitPlsSoftSensor(body, req.sessionId);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/fdd/batch-mpca',
    heavyComputeLimiter,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      const ac = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) ac.abort();
      };
      res.on('close', onClose);
      try {
        const body = parseOrThrow(batchMpcaSchema, req.body);
        const ds = store.getDataset(body.dataset_id, req.sessionId);
        const result = await runBatchMpcaInWorker(ds.table, body, {
          timeoutMs: options.trainingTimeoutMs,
          signal: ac.signal,
        });
        res.json(result);
      } catch (err) {
        if (!res.headersSent) next(err);
      } finally {
        res.off('close', onClose);
      }
    }
  );

  // --- Sprint 2: Persistent Local Model Registry & Out-of-Sample Scoring (Session-Isolated) ---
  router.get('/fdd/models', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const models = await modelRegistry.listModels(req.sessionId);
      res.json({ models, storage_backend: modelRegistry.backendName });
    } catch (err) {
      next(err);
    }
  });

  router.post('/fdd/models', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      let payload: SaveModelPayload;
      const raw = req.body as Record<string, unknown> | null;
      if (raw && typeof raw.pca_model_id === 'string' && raw.pca_model_id.trim().length > 0 && !raw.P) {
        const pcaEntry = store.getPcaModel(raw.pca_model_id.trim(), req.sessionId);
        let sourceFilename: string | null = null;
        try {
          sourceFilename = store.getDataset(pcaEntry.datasetId, req.sessionId).filename;
        } catch {
          sourceFilename = null;
        }
        payload = parseOrThrow(saveModelPayloadSchema, {
          id: typeof raw.id === 'string' ? raw.id : undefined,
          name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : `PCA Model (${pcaEntry.modelId})`,
          description: typeof raw.description === 'string' ? raw.description : '',
          modelType: 'pca',
          featureCols: pcaEntry.featureColumns,
          nComponents: pcaEntry.components.length,
          lagOrder: pcaEntry.lagOrder ?? 0,
          mean: pcaEntry.mean,
          std: pcaEntry.std,
          P: pcaEntry.components,
          eigenvalues: pcaEntry.eigenvalues,
          t2Limit: pcaEntry.t2Limit,
          speLimit: pcaEntry.speLimit,
          sourceDatasetId: pcaEntry.datasetId,
          sourceFilename,
        });
      } else if (raw && typeof raw.pls_model_id === 'string' && raw.pls_model_id.trim().length > 0 && !raw.pLoadings) {
        const plsEntry = store.getPlsModel(raw.pls_model_id.trim(), req.sessionId);
        let sourceFilename: string | null = null;
        try {
          sourceFilename = store.getDataset(plsEntry.datasetId, req.sessionId).filename;
        } catch {
          sourceFilename = null;
        }
        payload = parseOrThrow(saveModelPayloadSchema, {
          id: typeof raw.id === 'string' ? raw.id : undefined,
          name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : `PLS Soft Sensor (${plsEntry.targetColumn})`,
          description: typeof raw.description === 'string' ? raw.description : '',
          modelType: 'pls',
          featureCols: plsEntry.featureColumns,
          targetCol: plsEntry.targetColumn,
          nComponents: plsEntry.nComponents,
          xMean: plsEntry.xMean,
          xStd: plsEntry.xStd,
          yMean: plsEntry.yMean,
          yStd: plsEntry.yStd,
          beta: plsEntry.beta,
          wStar: plsEntry.wStar,
          pLoadings: plsEntry.pLoadings,
          scoreVar: plsEntry.scoreVar,
          s0: plsEntry.s0,
          t2Limit: plsEntry.t2Limit,
          speLimit: plsEntry.speLimit,
          dmodxLimit: plsEntry.dmodxLimit,
          sourceDatasetId: plsEntry.datasetId,
          sourceFilename,
        });
      } else {
        payload = parseOrThrow(saveModelPayloadSchema, req.body);
      }
      const saved = await modelRegistry.saveModel(payload, req.sessionId);
      res.json({ model: saved, storage_backend: modelRegistry.backendName });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/fdd/models/:modelId', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const modelId = String(req.params.modelId);
      await modelRegistry.deleteModel(modelId, req.sessionId);
      res.json({ deleted: true, id: modelId });
    } catch (err) {
      next(err);
    }
  });

  router.post('/fdd/models/:modelId/score', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const modelId = String(req.params.modelId);
      const body = parseOrThrow(scoreModelRequestSchema, req.body);
      const ds = store.getDataset(body.dataset_id, req.sessionId);
      const model = await modelRegistry.getModel(modelId, req.sessionId);
      const result =
        model.modelType === 'pca'
          ? scorePcaModel(model, ds.table, ds.datasetId)
          : scorePlsModel(model, ds.table, ds.datasetId);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/fdd/supervised/train',
    heavyComputeLimiter,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      const ac = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) ac.abort();
      };
      res.on('close', onClose);
      try {
        const body = parseOrThrow(supervisedFddSchema, req.body);
        const ds = store.getDataset(body.dataset_id, req.sessionId);
        const core = await trainSupervisedInWorker(ds.table, body, {
          timeoutMs: options.trainingTimeoutMs,
          signal: ac.signal,
        });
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
        if (!res.headersSent) next(err);
      } finally {
        res.off('close', onClose);
      }
    }
  );

  router.post(
    '/fdd/noise-stress-test',
    heavyComputeLimiter,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      const ac = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) ac.abort();
      };
      res.on('close', onClose);
      try {
        const body = parseOrThrow(noiseStressTestSchema, req.body);
        const ds = store.getDataset(body.dataset_id, req.sessionId);
        const result = await runNoiseStressTestInWorker(ds.table, body, {
          timeoutMs: options.trainingTimeoutMs,
          signal: ac.signal,
        });
        res.json(result);
      } catch (err) {
        if (!res.headersSent) next(err);
      } finally {
        res.off('close', onClose);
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

  router.post('/stats/hypothesis', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = parseOrThrow(hypothesisRequestSchema, req.body);
      const result = runHypothesisTest(body, req.sessionId);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/stats/power', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = parseOrThrow(powerAnalysisSchema, req.body);
      const result = computePowerAnalysis(body);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/stats/gage-rr', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = parseOrThrow(gageRRSchema, req.body);
      const result = runGageRRAnalysis(body, req.sessionId);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/stats/reliability', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = parseOrThrow(reliabilityRequestSchema, req.body);
      const ds = store.getDataset(body.dataset_id, req.sessionId);
      const result = computeReliabilityAnalysis(ds.table, body);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/stats/logistic', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = parseOrThrow(logisticRegressionSchema, req.body);
      const ds = store.getDataset(body.dataset_id, req.sessionId);
      const result = computeLogisticRegression(ds.table, body);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/stats/attribute-msa', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = parseOrThrow(attributeAgreementSchema, req.body);
      const ds = store.getDataset(body.dataset_id, req.sessionId);
      const result = computeAttributeAgreement(ds.table, body);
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

  router.post(
    '/doe/simulate-multi',
    (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const body = parseOrThrow(doeMultiSimulateSchema, req.body);
        const result = simulateMultiResponsePilot(body);
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/doe/analyze-multi',
    heavyComputeLimiter,
    (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const body = parseOrThrow(multiResponseRsmSchema, req.body);
        const result = analyzeMultiResponseRsm(body);
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/doe/custom-optimal',
    heavyComputeLimiter,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      const ac = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) ac.abort();
      };
      res.on('close', onClose);
      try {
        const body = parseOrThrow(customOptimalDoeSchema, req.body);
        const result = await generateCustomOptimalDesignInWorker(body, {
          timeoutMs: options.trainingTimeoutMs,
          signal: ac.signal,
        });
        res.json(result);
      } catch (err) {
        if (!res.headersSent) next(err);
      } finally {
        res.off('close', onClose);
      }
    }
  );

  router.post(
    '/doe/monte-carlo',
    heavyComputeLimiter,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      const ac = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) ac.abort();
      };
      res.on('close', onClose);
      try {
        const body = parseOrThrow(monteCarloRsmSchema, req.body);
        const result = await runMonteCarloRsmInWorker(body, {
          timeoutMs: options.trainingTimeoutMs,
          signal: ac.signal,
        });
        res.json(result);
      } catch (err) {
        if (!res.headersSent) next(err);
      } finally {
        res.off('close', onClose);
      }
    }
  );

  // --- P0-4: Persistent Project Save / Export / Import endpoints ---
  router.get('/projects', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projects = await projectStore.listProjects(req.sessionId!);
      res.json({ projects, storage_backend: projectStore.backendName });
    } catch (err) {
      next(err);
    }
  });

  router.post('/projects/save', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = parseOrThrow(projectSaveRequestSchema, req.body);
      const now = new Date().toISOString();
      const projectId = body.id || `proj_${crypto.randomBytes(5).toString('hex')}`;

      let preservedCreatedAt = now;
      if (body.id) {
        try {
          const existing = await projectStore.getProject(req.sessionId!, projectId);
          if (existing?.metadata?.createdAt) {
            preservedCreatedAt = existing.metadata.createdAt;
          }
        } catch {
          // New project ID
        }
      }

      let datasetBlock: ProjectSnapshot['dataset'] = null;
      if (body.dataset_id) {
        const ds = store.getDataset(body.dataset_id, req.sessionId);
        datasetBlock = {
          datasetId: ds.datasetId,
          filename: ds.filename,
          table: ds.table,
          cleaningStrategy: body.cleaning_strategy ?? null,
        };
      }

      let pcaModelEntry: ProjectSnapshot['analytics']['pcaModel'] = null;
      if (body.pca_model_id) {
        try {
          pcaModelEntry = store.getPcaModel(body.pca_model_id, req.sessionId);
        } catch {
          pcaModelEntry = null;
        }
      }

      let plsModelEntry: ProjectSnapshot['analytics']['plsModel'] = null;
      if (body.pls_model_id) {
        try {
          plsModelEntry = store.getPlsModel(body.pls_model_id, req.sessionId);
        } catch {
          plsModelEntry = null;
        }
      }

      const snapshot: ProjectSnapshot = {
        schemaVersion: body.pid.sheets && body.pid.sheets.length > 0 ? '1.1' : '1.0',
        metadata: {
          id: projectId,
          name: body.name,
          description: body.description,
          createdAt: preservedCreatedAt,
          updatedAt: now,
          appVersion: PROCSENSE_SOFTWARE_VERSION,
        },
        pid: body.pid,
        dataset: datasetBlock,
        analytics: {
          pcaResult: body.analytics?.pcaResult ?? null,
          pcaModel: pcaModelEntry,
          plsResult: body.analytics?.plsResult ?? null,
          plsModel: plsModelEntry,
          supervisedResult: body.analytics?.supervisedResult ?? null,
          noiseStressResult: body.analytics?.noiseStressResult ?? null,
          spcResult: body.analytics?.spcResult ?? null,
          capabilityResult: body.analytics?.capabilityResult ?? null,
          regressionResult: body.analytics?.regressionResult ?? null,
          hypothesisResult: body.analytics?.hypothesisResult ?? null,
          gageRRResult: body.analytics?.gageRRResult ?? null,
          reliabilityResult: body.analytics?.reliabilityResult ?? null,
          logisticResult: body.analytics?.logisticResult ?? null,
          batchMpcaResult: body.analytics?.batchMpcaResult ?? null,
          fopdtResult: body.analytics?.fopdtResult ?? null,
          pidResult: body.analytics?.pidResult ?? null,
          clpmResult: body.analytics?.clpmResult ?? null,
          monteCarloResult: body.analytics?.monteCarloResult ?? null,
        },
        doe: body.doe ?? null,
      };

      const saved = await projectStore.saveProject(req.sessionId!, snapshot);
      const provenance = buildProvenanceStamp({
        datasetId: datasetBlock?.datasetId,
        datasetHash: datasetBlock
          ? sha256Hex(JSON.stringify({ cols: datasetBlock.table.columns, rows: datasetBlock.table.rows.length }))
          : sha256Hex('no_dataset'),
        algorithm: 'project_snapshot_v1',
        params: {
          projectId: saved.id,
          schemaVersion: snapshot.schemaVersion,
          hasPca: Boolean(snapshot.analytics.pcaResult),
          hasPls: Boolean(snapshot.analytics.plsResult),
          hasDoe: Boolean(snapshot.doe),
        },
      });
      res.json({
        project: saved,
        storage_backend: projectStore.backendName,
        provenance,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/projects/:id/export', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = String(req.params.id);
      const snapshot = await projectStore.getProject(req.sessionId!, projectId);
      const safeName =
        snapshot.metadata.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64) || projectId;
      const jsonStr = JSON.stringify(snapshot, null, 2);
      const useGzip = String(req.query.gzip ?? '') === '1' || String(req.query.gzip ?? '') === 'true';

      if (useGzip) {
        const gz = zlib.gzipSync(Buffer.from(jsonStr, 'utf8'));
        res.setHeader('Content-Type', 'application/gzip');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${safeName}.procsense.json.gz"`
        );
        res.send(gz);
        return;
      }

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${safeName}.procsense.json"`
      );
      res.send(jsonStr);
    } catch (err) {
      next(err);
    }
  });

  router.post('/projects/import', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const snapshot = parseOrThrow(projectSnapshotSchema, req.body) as ProjectSnapshot;

      let restoredDatasetInfo: ReturnType<typeof buildUploadResponse> | null = null;
      let restoredRows: Record<string, unknown>[] = [];

      if (snapshot.dataset) {
        const entry = store.putDataset(
          snapshot.dataset.filename,
          snapshot.dataset.table,
          snapshot.dataset.datasetId,
          req.sessionId
        );
        restoredDatasetInfo = buildUploadResponse(entry.datasetId, entry.filename, entry.table);
        restoredRows = tableToRecords(entry.table, 0, Math.min(entry.table.rows.length, 5000));
      }

      if (snapshot.analytics?.pcaModel) {
        store.putPcaModel(snapshot.analytics.pcaModel, req.sessionId);
      }
      if (snapshot.analytics?.plsModel) {
        store.putPlsModel(snapshot.analytics.plsModel, req.sessionId);
      }

      const saved = await projectStore.saveProject(req.sessionId!, snapshot);
      res.json({
        project: saved,
        storage_backend: projectStore.backendName,
        snapshot: {
          ...snapshot,
          // Omit heavy raw table rows from the snapshot mirror since dataset_info + rows are returned cleanly
          dataset: snapshot.dataset
            ? {
                datasetId: snapshot.dataset.datasetId,
                filename: snapshot.dataset.filename,
                cleaningStrategy: snapshot.dataset.cleaningStrategy ?? null,
              }
            : null,
        },
        dataset_info: restoredDatasetInfo,
        rows: restoredRows,
      });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/projects/:id', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const projectId = String(req.params.id);
      await projectStore.deleteProject(req.sessionId!, projectId);
      res.json({ deleted: true, id: projectId });
    } catch (err) {
      next(err);
    }
  });

  // --- Phase 3: Live Real-Time Equipment Monitoring & SSE Streaming ---
  router.post('/live/streams', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = parseOrThrow(createLiveStreamSchema, req.body);
      const summary = await liveHub.createStream({
        sessionId: req.sessionId!,
        name: body.name,
        kind: body.kind,
        intervalMs: body.interval_ms,
        maxBuffer: body.max_buffer,
        alarmLimits: body.alarm_limits,
        pcaModelId: body.pca_model_id,
        plsModelId: body.pls_model_id,
        customTags: body.custom_tags,
        modbusConfig: body.modbus_config,
        opcuaConfig: body.opcua_config,
      });
      res.json({ stream: summary });
    } catch (err) {
      next(err);
    }
  });

  router.get('/live/streams', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      res.json({ streams: liveHub.listStreams(req.sessionId) });
    } catch (err) {
      next(err);
    }
  });

  router.get('/live/streams/:streamId/events', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const streamId = String(req.params.streamId);
      const recent = liveHub.getRecentRows(streamId, 200, req.sessionId);
      const streams = liveHub.listStreams(req.sessionId);
      const summary = streams.find((s) => s.streamId === streamId) ?? null;

      // Disable HTTP request/response timeout for long-lived SSE connections
      req.setTimeout(0);
      res.setTimeout(0);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const writeEvent = (eventName: string, payload: unknown) => {
        if (res.writableEnded) return;
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
      };

      writeEvent('init', {
        stream: summary,
        recentRows: recent,
        alarmJournal: liveHub.getAlarmJournal(streamId, req.sessionId),
      });

      const unsubscribe = liveHub.subscribe(
        streamId,
        (tickEvt) => {
          writeEvent('tick', tickEvt);
        },
        req.sessionId
      );

      const heartbeat = setInterval(() => {
        if (!res.writableEnded) {
          res.write(': heartbeat\n\n');
        }
      }, 15_000);

      req.on('close', () => {
        clearInterval(heartbeat);
        unsubscribe();
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/live/streams/:streamId/fault', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const streamId = String(req.params.streamId);
      const body = parseOrThrow(liveFaultSchema, req.body);
      const summary = liveHub.injectFault(streamId, body.fault, req.sessionId);
      res.json({ stream: summary });
    } catch (err) {
      next(err);
    }
  });

  router.post('/live/streams/:streamId/models', async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const streamId = String(req.params.streamId);
      const body = parseOrThrow(liveBindModelsSchema, req.body);
      const summary = await liveHub.bindModels(
        streamId,
        {
          pcaModelId: body.pca_model_id,
          plsModelId: body.pls_model_id,
          alarmLimits: body.alarm_limits,
        },
        req.sessionId
      );
      res.json({ stream: summary });
    } catch (err) {
      next(err);
    }
  });

  router.get('/live/streams/:streamId/alarms', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const streamId = String(req.params.streamId);
      const journal = liveHub.getAlarmJournal(streamId, req.sessionId);
      res.json({ alarms: journal });
    } catch (err) {
      next(err);
    }
  });

  router.get(
    '/live/streams/:streamId/alarm-rationalization',
    (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const streamId = String(req.params.streamId);
        const journal = liveHub.getAlarmJournal(streamId, req.sessionId);
        const activeAlarms = liveHub.getActiveAlarms(streamId, req.sessionId);
        const report = computeAlarmRationalization(
          journal.map((j) => ({
            timestamp: j.triggeredAt,
            tagId: j.tagId,
            column: j.column,
            severity: j.severity,
            message: j.message,
          })),
          activeAlarms
        );
        res.json(report);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/analytics/alarm-audit',
    (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        const body = parseOrThrow(alarmAuditSchema, req.body);
        if (body.stream_id) {
          const journal = liveHub.getAlarmJournal(body.stream_id, req.sessionId);
          const activeAlarms = liveHub.getActiveAlarms(body.stream_id, req.sessionId);
          const report = computeAlarmRationalization(
            journal.map((j) => ({
              timestamp: j.triggeredAt,
              tagId: j.tagId,
              column: j.column,
              severity: j.severity,
              value: j.value,
              limit: j.limit,
              message: j.message,
            })),
            activeAlarms,
            { staleThresholdMinutes: body.stale_threshold_minutes }
          );
          res.json(report);
          return;
        }
        if (body.dataset_id) {
          const ds = store.getDataset(body.dataset_id, req.sessionId);
          const report = evaluateDatasetAlarmHistory(ds.table, body.tag_limits, {
            deadbandPct: body.deadband_pct,
            samplePeriodSec: body.sample_period_sec,
            staleThresholdMinutes: body.stale_threshold_minutes,
          });
          res.json(report);
          return;
        }
        throw new ValidationError('Provide either dataset_id or stream_id for ISA-18.2 alarm audit.');
      } catch (err) {
        next(err);
      }
    }
  );

  // --- Phase 3: Process Control & Loop Diagnostics Lab ---
  router.post(
    '/control/fopdt-id',
    heavyComputeLimiter,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      const ac = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) ac.abort();
      };
      res.on('close', onClose);
      try {
        const body = parseOrThrow(fopdtIdSchema, req.body);
        const ds = store.getDataset(body.dataset_id, req.sessionId);
        const result = await identifyFopdtInWorker(ds.table, body, {
          timeoutMs: options.trainingTimeoutMs,
          signal: ac.signal,
        });
        res.json(result);
      } catch (err) {
        if (!res.headersSent) next(err);
      } finally {
        res.off('close', onClose);
      }
    }
  );

  router.post('/control/pid-simulate', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = parseOrThrow(pidSimulateSchema, req.body);
      const result = simulatePidClosedLoop(body);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/control/clpm', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const body = parseOrThrow(clpmSchema, req.body);
      const ds = store.getDataset(body.dataset_id, req.sessionId);
      const result = assessControlLoopPerformance(ds.table, body);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/live/streams/:streamId/alarms/ack', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const streamId = String(req.params.streamId);
      const body = parseOrThrow(liveAckAlarmSchema, req.body ?? {});
      const activeAlarms = liveHub.acknowledgeAlarm(streamId, body.tag_id, req.sessionId);
      res.json({ active_alarms: activeAlarms });
    } catch (err) {
      next(err);
    }
  });

  router.post('/live/streams/:streamId/alarms/shelve', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const streamId = String(req.params.streamId);
      const body = parseOrThrow(liveShelveAlarmSchema, req.body);
      const activeAlarms = liveHub.shelveAlarm(streamId, body.tag_id, body.minutes, req.sessionId);
      res.json({ active_alarms: activeAlarms });
    } catch (err) {
      next(err);
    }
  });

  router.post('/live/streams/:streamId/snapshot', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const streamId = String(req.params.streamId);
      const { filename, table } = liveHub.snapshotToTable(streamId, req.sessionId);
      const entry = store.putDataset(filename, table, undefined, req.sessionId);
      res.json({
        dataset_info: buildUploadResponse(entry.datasetId, entry.filename, entry.table),
        rows: tableToRecords(entry.table, 0, Math.min(entry.table.rows.length, 5000)),
      });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/live/streams/:streamId', (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const streamId = String(req.params.streamId);
      liveHub.stopAndDeleteStream(streamId, req.sessionId);
      res.json({ deleted: true, stream_id: streamId });
    } catch (err) {
      next(err);
    }
  });

  // Centralized error handler — maps typed errors cleanly and logs all unexpected 500s
  router.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.statusCode).json({ detail: err.message });
      return;
    }

    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        const payloadErr = new PayloadTooLargeError(
          `Uploaded file exceeds maximum allowed size (${maxUploadMb} MB).`
        );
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
