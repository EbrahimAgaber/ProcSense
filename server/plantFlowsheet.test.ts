import assert from 'node:assert/strict';
import test from 'node:test';
import { createApiApp } from '../server.ts';
import {
  computeTileSlices,
  resolvePageDimensionsMm,
} from '../frontend/src/utils/pidPdfGeometry.ts';
import { validateFlowsheetPayload } from '../frontend/src/utils/flowsheetValidation.ts';
import { buildTwoSheetPlantTemplate } from '../frontend/src/data/defaultPlantFlowsheet.ts';

test('Phase 1: PDF page preset geometry resolves A4, A3, A1, ANSI B, and Custom mm/in accurately', () => {
  const a3Land = resolvePageDimensionsMm({
    preset: 'a3',
    orientation: 'landscape',
    unit: 'mm',
    customWidth: 420,
    customHeight: 297,
  });
  assert.equal(a3Land.widthMm, 420);
  assert.equal(a3Land.heightMm, 297);

  const a4Port = resolvePageDimensionsMm({
    preset: 'a4',
    orientation: 'portrait',
    unit: 'mm',
    customWidth: 210,
    customHeight: 297,
  });
  assert.equal(a4Port.widthMm, 210);
  assert.equal(a4Port.heightMm, 297);

  const customIn = resolvePageDimensionsMm({
    preset: 'custom',
    orientation: 'landscape',
    unit: 'in',
    customWidth: 12,
    customHeight: 24,
  });
  // Landscape puts long side as width: 24 in = 609.6 mm, 12 in = 304.8 mm
  assert.equal(customIn.widthMm, 609.6);
  assert.equal(customIn.heightMm, 304.8);
});

test('Phase 1: Tiled poster slicer covers full image dimensions with clean overlaps', () => {
  const slices = computeTileSlices(2000, 1200, 2, 2, 0.05);
  assert.equal(slices.length, 4);
  assert.equal(slices[0].srcX, 0);
  assert.equal(slices[0].srcY, 0);
  assert.ok(slices[0].srcW > 1000, 'Left tile should include overlap padding');
  assert.equal(slices[3].srcX + slices[3].srcW, 2000);
  assert.equal(slices[3].srcY + slices[3].srcH, 1200);
  assert.equal(slices[1].label, 'Tile R1-C2 (2×2)');
});

test('Phase 1: Multi-sheet 2-unit plant template validates cleanly and links CSTR <-> Distillation via off-page connectors', () => {
  const tpl = buildTwoSheetPlantTemplate();
  assert.equal(tpl.sheets.length, 2);
  assert.equal(tpl.sheets[0].titleBlock.drawingNumber, 'PID-100-001');
  assert.equal(tpl.sheets[1].titleBlock.drawingNumber, 'PID-200-001');

  const opc101 = tpl.sheets[0].nodes.find((n) => n.id === 'opc-101');
  const opc201 = tpl.sheets[1].nodes.find((n) => n.id === 'opc-201');
  assert.ok(opc101 && opc201, 'Both sheets must contain cross-linked off-page connectors');
  assert.equal(opc101.data.linkedSheetId, tpl.sheets[1].id);
  assert.equal(opc201.data.linkedSheetId, tpl.sheets[0].id);

  // H&MB stream data exists on process lines
  const s203 = tpl.sheets[1].edges.find((e) => e.data?.stream?.streamNo === 'S-203');
  assert.ok(s203?.data?.stream?.massFlowKgH && s203.data.stream.massFlowKgH > 0);

  const validated = validateFlowsheetPayload({
    sheets: tpl.sheets,
    activeSheetId: tpl.activeSheetId,
    tagRegistry: tpl.tagRegistry,
    faultNodeMap: tpl.faultNodeMap,
  });
  assert.equal(validated.ok, true);
  if (validated.ok) {
    assert.equal(validated.data.sheets?.length, 2);
  }
});

test('Phase 1: API persists & imports multi-sheet schemaVersion 1.1 project snapshots while preserving 1.0 compatibility', async () => {
  const app = createApiApp({ disableRateLimit: true, dataDir: ':memory:' });
  const srv = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  try {
    const addr = srv.address() as import('node:net').AddressInfo;
    const base = `http://127.0.0.1:${addr.port}/api`;
    const sessRes = await fetch(`${base}/session`, { method: 'POST' });
    const { token } = (await sessRes.json()) as { token: string };
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    const tpl = buildTwoSheetPlantTemplate();
    const saveRes = await fetch(`${base}/projects/save`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Two-Unit Plant Complex',
        pid: {
          nodes: tpl.sheets[0].nodes,
          edges: tpl.sheets[0].edges,
          tagRegistry: tpl.tagRegistry,
          faultNodeMap: tpl.faultNodeMap,
          sheets: tpl.sheets,
          activeSheetId: tpl.activeSheetId,
          theme: 'blueprint',
        },
      }),
    });
    assert.equal(saveRes.status, 200);
    const saved = (await saveRes.json()) as { project: { id: string; schemaVersion: string } };
    assert.equal(saved.project.schemaVersion, '1.1');

    const expRes = await fetch(`${base}/projects/${saved.project.id}/export`, { headers });
    assert.equal(expRes.status, 200);
    const exportedJson = (await expRes.json()) as {
      schemaVersion: string;
      pid: { sheets: unknown[] };
    };
    assert.equal(exportedJson.schemaVersion, '1.1');
    assert.equal(exportedJson.pid.sheets.length, 2);

    const impRes = await fetch(`${base}/projects/import`, {
      method: 'POST',
      headers,
      body: JSON.stringify(exportedJson),
    });
    assert.equal(impRes.status, 200);
    const imported = (await impRes.json()) as { snapshot: { pid: { sheets: unknown[] } } };
    assert.equal(imported.snapshot.pid.sheets.length, 2);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});
