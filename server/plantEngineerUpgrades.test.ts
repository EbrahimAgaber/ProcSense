import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createApiApp } from '../server.ts';
import {
  filterAndDespikeDatasetTable,
  mergeDatasetTables,
  resampleDatasetTable,
} from './historianTransformService.ts';
import {
  convertMeasurementToSystem,
  convertUnitValue,
  detectUnitDimension,
} from '../frontend/src/utils/unitConversion.ts';
import {
  alignNodesByMode,
  allocateNextTagId,
  classifyEdgeLayer,
  classifyNodeLayer,
  cloneSelectionForPaste,
  distributeNodesByAxis,
} from '../frontend/src/utils/pidCadTools.ts';
import {
  buildDeliverableTocEntries,
  DEFAULT_PDF_EXPORT_OPTIONS,
} from '../frontend/src/utils/pidPdfGeometry.ts';
import type { PIDEdge, PIDNode, TagSpec } from '../frontend/src/types/index.ts';

async function startTestServer(): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const app = createApiApp({ disableRateLimit: true, dataDir: ':memory:' });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind ephemeral port.');
  }
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

async function issueToken(baseUrl: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/session`, { method: 'POST' });
  assert.equal(res.status, 200);
  const body = (await res.json()) as { token: string };
  return body.token;
}

// ---------------------------------------------------------------------------
// 1. Global Engineering Unit-Set Switcher (Metric / SI / Field)
// ---------------------------------------------------------------------------
test('unitConversion: converts temperature, pressure, flow, mass, and preserves dimensionless units', () => {
  assert.equal(detectUnitDimension('K'), 'temperature');
  assert.equal(detectUnitDimension('psig'), 'pressure');
  assert.equal(detectUnitDimension('%'), 'unknown');

  // Temperature: 350 K -> 76.85 °C (Metric), 350 K (SI), 170.33 °F (Field)
  const metricT = convertMeasurementToSystem(350, 'K', 'metric');
  assert.equal(metricT.unit, '°C');
  assert.ok(metricT.value !== null && Math.abs(metricT.value - 76.85) < 1e-3);

  const siT = convertMeasurementToSystem(350, 'K', 'si');
  assert.equal(siT.unit, 'K');
  assert.ok(siT.value !== null && Math.abs(siT.value - 350) < 1e-6);

  const fieldT = convertMeasurementToSystem(350, 'K', 'field');
  assert.equal(fieldT.unit, '°F');
  assert.ok(fieldT.value !== null && Math.abs(fieldT.value - 170.33) < 1e-2);

  // Pressure: 2.1 bar -> 210 kPa (SI), 30.4579 psia (Field)
  const siP = convertMeasurementToSystem(2.1, 'bar', 'si');
  assert.equal(siP.unit, 'kPa');
  assert.ok(siP.value !== null && Math.abs(siP.value - 210) < 1e-3);

  const fieldP = convertMeasurementToSystem(2.1, 'bar', 'field');
  assert.equal(fieldP.unit, 'psia');
  assert.ok(fieldP.value !== null && Math.abs(fieldP.value - 30.4579) < 0.01);

  // Gauge-to-absolute pressure: 0 psig -> 14.6959 psia
  const psigToPsia = convertUnitValue(0, 'psig', 'psia');
  assert.ok(psigToPsia !== null && Math.abs(psigToPsia - 14.6959) < 0.01);

  // Volumetric Flow: 100 L/min -> 6 m³/h (SI), 26.4172 gpm (Field)
  const siF = convertMeasurementToSystem(100, 'L/min', 'si');
  assert.equal(siF.unit, 'm³/h');
  assert.ok(siF.value !== null && Math.abs(siF.value - 6) < 1e-6);

  const fieldF = convertMeasurementToSystem(100, 'L/min', 'field');
  assert.equal(fieldF.unit, 'gpm');
  assert.ok(fieldF.value !== null && Math.abs(fieldF.value - 26.4172) < 0.01);

  // Mass Flow: 3600 kg/h -> 1 kg/s (SI)
  const kgS = convertUnitValue(3600, 'kg/h', 'kg/s');
  assert.ok(kgS !== null && Math.abs(kgS - 1) < 1e-6);

  // Dimensionless passthrough
  const pct = convertMeasurementToSystem(54.2, '%', 'field');
  assert.equal(pct.unit, '%');
  assert.equal(pct.value, 54.2);
});

// ---------------------------------------------------------------------------
// 2. P&ID CAD Power Tools (Layers, Align, Distribute, Copy/Paste/Duplicate)
// ---------------------------------------------------------------------------
test('pidCadTools: layer classification, align, distribute, and paste cloning', () => {
  const mkNode = (id: string, tagId: string, kind: PIDNode['data']['kind'], x: number, y: number): PIDNode => ({
    id,
    type: kind,
    position: { x, y },
    measured: { width: 80, height: 60 },
    data: { tagId, kind, label: tagId },
  });

  const r101 = mkNode('r-101', 'R-101', 'cstr', 100, 100);
  const p101 = mkNode('p-101', 'P-101', 'pump', 220, 180);
  const tt101 = mkNode('tt-101', 'TT-101', 'sensor', 400, 260);
  const edgePipe: PIDEdge = {
    id: 'e1',
    source: 'r-101',
    target: 'p-101',
    data: { streamType: 'process' },
  };
  const edgeSig: PIDEdge = {
    id: 'e2',
    source: 'r-101',
    target: 'tt-101',
    data: { streamType: 'signal' },
  };

  assert.equal(classifyNodeLayer(r101), 'equipment');
  assert.equal(classifyNodeLayer(tt101), 'instrumentation');
  assert.equal(classifyEdgeLayer(edgePipe), 'piping');
  assert.equal(classifyEdgeLayer(edgeSig), 'instrumentation');

  // Align left
  const alignedLeft = alignNodesByMode([r101, p101, tt101], ['r-101', 'p-101'], 'left');
  assert.equal(alignedLeft.find((n) => n.id === 'p-101')?.position.x, 100);
  assert.equal(alignedLeft.find((n) => n.id === 'tt-101')?.position.x, 400);

  // Align top
  const alignedTop = alignNodesByMode([r101, p101, tt101], ['r-101', 'p-101'], 'top');
  assert.equal(alignedTop.find((n) => n.id === 'p-101')?.position.y, 100);

  // Distribute horizontally across 3 nodes (100, 220, 400 -> middle becomes 250)
  const distH = distributeNodesByAxis([r101, p101, tt101], ['r-101', 'p-101', 'tt-101'], 'horizontal');
  assert.equal(distH.find((n) => n.id === 'p-101')?.position.x, 250);

  // Tag allocation & paste cloning preserves internal edges and increments tags cleanly
  const nextTag = allocateNextTagId('TT-101', new Set(['TT-101', 'TT-102']));
  assert.equal(nextTag, 'TT-103');

  const specs: Record<string, TagSpec> = {
    'R-101': {
      tagId: 'R-101',
      nodeId: 'r-101',
      kind: 'cstr',
      description: 'CSTR Reactor',
      units: '',
      instrumentClass: 'CUSTOM',
    },
    'P-101': {
      tagId: 'P-101',
      nodeId: 'p-101',
      kind: 'pump',
      description: 'Feed Pump',
      units: '',
      instrumentClass: 'CUSTOM',
    },
  };

  const cloned = cloneSelectionForPaste({
    sourceNodes: [r101, p101],
    sourceEdges: [edgePipe, edgeSig], // edgeSig goes to unselected tt-101 and must be omitted
    sourceTagSpecs: specs,
    existingNodeIds: new Set(['r-101', 'p-101', 'tt-101']),
    existingTagIds: new Set(['R-101', 'P-101', 'TT-101']),
    offsetX: 48,
    offsetY: 48,
  });

  assert.equal(cloned.newNodes.length, 2);
  assert.equal(cloned.newNodes[0].data.tagId, 'R-102');
  assert.equal(cloned.newNodes[0].position.x, 148);
  assert.equal(cloned.newEdges.length, 1);
  assert.equal(cloned.newEdges[0].source, cloned.newNodes[0].id);
  assert.equal(cloned.newEdges[0].target, cloned.newNodes[1].id);
  assert.ok(cloned.newTagSpecs['R-102']);
  assert.ok(cloned.newTagSpecs['P-102']);
});

// ---------------------------------------------------------------------------
// 3. Historian Cleaning, Resampling & CSV Merge Engine
// ---------------------------------------------------------------------------
test('historianTransformService: regime filter, outlier despiking, resampling, and merge_asof', () => {
  const sampleTable = {
    columns: ['time_min', 'FT-101', 'TT-101', 'status'],
    rows: [
      { time_min: 0, 'FT-101': 0, 'TT-101': 300, status: 'Shutdown' },
      { time_min: 1, 'FT-101': 100, 'TT-101': 350, status: 'Run' },
      { time_min: 2, 'FT-101': 101, 'TT-101': 351, status: 'Run' },
      { time_min: 3, 'FT-101': 99, 'TT-101': 349, status: 'Run' },
      { time_min: 4, 'FT-101': 100, 'TT-101': 350, status: 'Run' },
      { time_min: 5, 'FT-101': 100, 'TT-101': 350, status: 'Run' },
      { time_min: 6, 'FT-101': 100, 'TT-101': 350, status: 'Run' },
      { time_min: 7, 'FT-101': 100, 'TT-101': 350, status: 'Run' },
      { time_min: 8, 'FT-101': 100, 'TT-101': 350, status: 'Run' },
      { time_min: 9, 'FT-101': 100, 'TT-101': 999, status: 'Run' }, // huge sensor spike
    ],
  };

  const filtered = filterAndDespikeDatasetTable(sampleTable, {
    conditionColumn: 'FT-101',
    conditionOp: '>',
    conditionValue: '20',
    trimOutliersSigma: 2.5,
    outlierAction: 'clip',
    columns: ['TT-101'],
  });
  assert.equal(filtered.summary.remainingRows, 9);
  assert.equal(filtered.summary.rowsRemoved, 1);
  assert.ok(filtered.summary.outliersHandled >= 1);
  const clippedVal = Number(filtered.table.rows[8]['TT-101']);
  assert.ok(clippedVal < 999, `Expected spike 999 to be clipped, got ${clippedVal}`);

  // Resample ISO timestamps with gap + linear fill
  const isoTable = {
    columns: ['timestamp', 'TT-101'],
    rows: [
      { timestamp: '2026-01-01T00:00:00Z', 'TT-101': 100 },
      { timestamp: '2026-01-01T00:00:30Z', 'TT-101': 104 },
      { timestamp: '2026-01-01T00:02:00Z', 'TT-101': 110 }, // 00:01 bucket is empty -> interpolated to 106
    ],
  };
  const resampled = resampleDatasetTable(isoTable, {
    timeColumn: 'timestamp',
    interval: 60,
    aggregation: 'mean',
    fillMode: 'linear',
  });
  assert.equal(resampled.summary.isIsoAxis, true);
  assert.equal(resampled.table.rows.length, 3);
  assert.equal(resampled.table.rows[0]['TT-101'], 102);
  assert.equal(resampled.table.rows[1]['TT-101'], 106);
  assert.equal(resampled.table.rows[2]['TT-101'], 110);
  assert.equal(resampled.summary.filledCells, 1);

  // Merge by nearest timestamp with tolerance
  const primary = {
    columns: ['time_min', 'TT-101'],
    rows: [
      { time_min: 0, 'TT-101': 350 },
      { time_min: 10, 'TT-101': 352 },
      { time_min: 20, 'TT-101': 355 },
    ],
  };
  const labCsv = {
    columns: ['sample_time', 'Lab_Purity', 'TT-101'],
    rows: [
      { sample_time: 1, Lab_Purity: 98.5, 'TT-101': 350.1 },
      { sample_time: 19, Lab_Purity: 96.2, 'TT-101': 354.9 },
    ],
  };
  const merged = mergeDatasetTables(primary, labCsv, {
    mode: 'columns_by_time',
    primaryTimeCol: 'time_min',
    secondaryTimeCol: 'sample_time',
    tolerance: 2,
    suffix: '_lab',
  });
  assert.equal(merged.summary.matchedRows, 2);
  assert.equal(merged.summary.addedColumns, 2);
  assert.equal(merged.table.rows[0]['Lab_Purity'], 98.5);
  assert.equal(merged.table.rows[1]['Lab_Purity'], null); // t=10 outside tol=2
  assert.equal(merged.table.rows[2]['Lab_Purity'], 96.2);
  assert.ok(merged.table.columns.includes('TT-101_lab'));
});

// ---------------------------------------------------------------------------
// 4. Client Deliverable PDF TOC Builder
// ---------------------------------------------------------------------------
test('pidPdfGeometry: buildDeliverableTocEntries compiles multi-sheet drawings and appendices', () => {
  const toc = buildDeliverableTocEntries(
    [
      {
        name: 'Reaction Section',
        discipline: 'pid',
        titleBlock: { drawingNumber: 'PID-100', sheetTitle: 'Exothermic CSTR', revision: 'Rev A' },
      },
      {
        name: 'Distillation',
        discipline: 'pid',
        titleBlock: { drawingNumber: 'PID-200', sheetTitle: 'Product Column', revision: 'Rev A' },
      },
    ],
    {
      ...DEFAULT_PDF_EXPORT_OPTIONS,
      includeCoverPage: true,
      includeStreamTable: true,
      includeEquipmentIndex: true,
      includeInstrumentIndex: true,
      includeAnalyticsSummary: true,
    }
  );
  assert.equal(toc.length, 6);
  assert.equal(toc[0].docNumber, 'PID-100');
  assert.equal(toc[1].docNumber, 'PID-200');
  assert.deepEqual(
    toc.slice(2).map((e) => e.docNumber),
    ['APP-HMB', 'APP-EQP', 'APP-INS', 'APP-ANL']
  );
});

// ---------------------------------------------------------------------------
// 5. Express HTTP Integration Tests for /api/data/filter, /resample, /merge
// ---------------------------------------------------------------------------
test('HTTP API: /api/data/filter, /api/data/resample, and /api/data/merge work end-to-end', async () => {
  const srv = await startTestServer();
  try {
    const token = await issueToken(srv.baseUrl);
    const headers = { Authorization: `Bearer ${token}` };

    // Load built-in sample CSTR (1,500 rows)
    const loadRes = await fetch(`${srv.baseUrl}/api/data/load-sample`, {
      method: 'POST',
      headers,
    });
    assert.equal(loadRes.status, 200);
    const ds = (await loadRes.json()) as { dataset_id: string; rows: number; cols: number };
    assert.equal(ds.rows, 1500);

    // 1. Filter + Despike
    const filterRes = await fetch(`${srv.baseUrl}/api/data/filter`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dataset_id: ds.dataset_id,
        condition_column: 'FT-101',
        condition_op: '>',
        condition_value: '50',
        trim_outliers_sigma: 4,
        outlier_action: 'clip',
      }),
    });
    assert.equal(filterRes.status, 200);
    const filteredBody = (await filterRes.json()) as {
      rows: number;
      transform_summary: { remainingRows: number };
    };
    assert.ok(filteredBody.rows > 500 && filteredBody.rows <= 1500);
    assert.equal(filteredBody.rows, filteredBody.transform_summary.remainingRows);

    // 2. Resample to 5-minute buckets
    const resampRes = await fetch(`${srv.baseUrl}/api/data/resample`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dataset_id: ds.dataset_id,
        time_column: 'timestamp_min',
        interval: 5,
        aggregation: 'mean',
        fill_mode: 'ffill',
      }),
    });
    assert.equal(resampRes.status, 200);
    const resampBody = (await resampRes.json()) as {
      rows: number;
      transform_summary: { resampledRows: number };
    };
    assert.ok(resampBody.rows >= 250 && resampBody.rows <= 320);

    // 3. Merge secondary CSV file via multipart/form-data
    const labCsvText = 'timestamp_min,Lab_Conversion\n0,0.88\n5,0.89\n10,0.91\n';
    const form = new FormData();
    form.append('file', new Blob([labCsvText], { type: 'text/csv' }), 'lab_assays.csv');
    form.append('dataset_id', ds.dataset_id);
    form.append('mode', 'columns_by_time');
    form.append('primary_time_column', 'timestamp_min');
    form.append('secondary_time_column', 'timestamp_min');
    form.append('tolerance', '2');

    const mergeRes = await fetch(`${srv.baseUrl}/api/data/merge`, {
      method: 'POST',
      headers,
      body: form,
    });
    assert.equal(mergeRes.status, 200);
    const mergeBody = (await mergeRes.json()) as {
      columns: Array<{ name: string }>;
      transform_summary: { matchedRows: number; addedColumns: number };
    };
    assert.equal(mergeBody.transform_summary.addedColumns, 1);
    assert.ok(mergeBody.transform_summary.matchedRows >= 2);
    assert.ok(mergeBody.columns.some((c) => c.name === 'Lab_Conversion'));
  } finally {
    await srv.close();
  }
});
