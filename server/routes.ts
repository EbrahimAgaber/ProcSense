import fs from 'node:fs';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import {
  buildUploadResponse,
  cleanTable,
  loadCsvFromFile,
  parseUploadedFile,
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
import { SAMPLE_DATA_PATH, store } from './store.ts';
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

export function createApiRouter(): Router {
  const router = Router();

  router.get('/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', service: 'process-intelligence-workbench' });
  });

  // --- Data endpoints ---
  router.post('/data/upload', upload.single('file'), (req: Request, res: Response) => {
    const file = req.file;
    if (!file || !file.originalname) {
      res.status(400).json({ detail: 'Missing file upload.' });
      return;
    }
    try {
      const table = parseUploadedFile(file.originalname, file.buffer);
      if (table.rows.length === 0) {
        res.status(400).json({ detail: 'Uploaded dataset is empty.' });
        return;
      }
      const entry = store.putDataset(file.originalname, table);
      res.json(buildUploadResponse(entry.datasetId, entry.filename, entry.table));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({ detail: msg });
    }
  });

  router.post('/data/load-sample', (_req: Request, res: Response) => {
    if (!fs.existsSync(SAMPLE_DATA_PATH)) {
      res.status(404).json({
        detail: `Sample dataset not found at ${SAMPLE_DATA_PATH}.`,
      });
      return;
    }
    try {
      const table = loadCsvFromFile(SAMPLE_DATA_PATH);
      const entry = store.putDataset('cstr_fault_dataset_ready.csv', table, 'sample_cstr_v1');
      res.json(buildUploadResponse(entry.datasetId, entry.filename, entry.table));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ detail: msg });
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
      const msg = err instanceof Error ? err.message : String(err);
      res.status(404).json({ detail: msg });
    }
  });

  router.post('/data/clean', (req: Request, res: Response) => {
    const body = req.body as DataCleanRequest;
    if (!body?.dataset_id) {
      res.status(400).json({ detail: 'Missing dataset_id.' });
      return;
    }
    try {
      const entry = store.getDataset(body.dataset_id);
      const strategy = body.strategy ?? 'ffill';
      const cleaned = cleanTable(entry.table, strategy, body.columns);
      const updated = store.putDataset(entry.filename, cleaned, entry.datasetId);
      res.json(buildUploadResponse(updated.datasetId, updated.filename, updated.table));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(404).json({ detail: msg });
    }
  });

  // --- FDD endpoints ---
  router.post('/fdd/pca', (req: Request, res: Response) => {
    try {
      const result = fitPcaMonitoring(req.body as PCARequest);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({ detail: msg });
    }
  });

  router.post('/fdd/pca/contributions', (req: Request, res: Response) => {
    const body = req.body as PCAContributionRequest;
    try {
      const result = computePcaContributions(body.model_id, Number(body.row_index));
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({ detail: msg });
    }
  });

  router.post('/fdd/supervised/train', (req: Request, res: Response) => {
    try {
      const result = trainSupervisedFdd(req.body as SupervisedFDDRequest);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({ detail: msg });
    }
  });

  router.post('/fdd/noise-stress-test', (req: Request, res: Response) => {
    try {
      const result = runNoiseStressTest(req.body as NoiseStressTestRequest);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({ detail: msg });
    }
  });

  // --- Phase 3: SPC & Stats endpoints ---
  router.post('/stats/spc', (req: Request, res: Response) => {
    try {
      const result = runSpcAnalysis(req.body as SPCRequest);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({ detail: msg });
    }
  });

  router.post('/stats/capability', (req: Request, res: Response) => {
    try {
      const result = runCapabilityAnalysis(req.body as CapabilityRequest);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({ detail: msg });
    }
  });

  router.post('/stats/regression', (req: Request, res: Response) => {
    try {
      const result = runRegressionAnalysis(req.body as RegressionRequest);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({ detail: msg });
    }
  });

  // --- Phase 4: DOE & RSM endpoints ---
  router.post('/doe/generate', (req: Request, res: Response) => {
    try {
      const result = generateDoeDesign(req.body as DOEGenerateRequest);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({ detail: msg });
    }
  });

  router.post('/doe/simulate', (req: Request, res: Response) => {
    try {
      const result = simulatePilotResponses(req.body as DOESimulateRequest);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({ detail: msg });
    }
  });

  router.post('/doe/analyze', (req: Request, res: Response) => {
    try {
      const result = analyzeRsmModel(req.body as RSMAnalyzeRequest);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(400).json({ detail: msg });
    }
  });

  return router;
}
