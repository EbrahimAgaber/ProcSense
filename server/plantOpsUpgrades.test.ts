import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { startApiServer } from '../server.ts';
import {
  assertAllowedOpcUaEndpoint,
  extractOpcUaPayloadTags,
  OpcUaRestTelemetryAdapter,
} from './otConnectors.ts';
import { evaluateDatasetAlarmHistory } from './alarmAnalyticsService.ts';
import type { TabularDataset } from './types.ts';
import {
  auditFlowsheetMassBalance,
  calculateHeatExchangerSizing,
  calculateLiquidValveCv,
  calculatePipeHydraulics,
  calculatePumpSizing,
  calculateVesselSizing,
} from '../frontend/src/utils/processCalculations.ts';
import {
  buildSyncedCursorOverlay,
  resolveCursorXValue,
} from '../frontend/src/utils/timeCursor.ts';
import {
  BUILTIN_TITLE_BLOCK_PRESETS,
  buildTitleBlockFromPreset,
  DEFAULT_COMPANY_BRANDING,
  hexToRgbTuple,
  validateSafeLogoDataUrl,
} from '../frontend/src/utils/titleBlockPresets.ts';
import type { FlowsheetSheet } from '../frontend/src/types/index.ts';

test('Pillar 1: OPC-UA SSRF guard blocks public/metadata endpoints and allows private/loopback', () => {
  assert.doesNotThrow(() => assertAllowedOpcUaEndpoint('http://127.0.0.1:4840/opcua/read'));
  assert.doesNotThrow(() => assertAllowedOpcUaEndpoint('http://10.20.30.40:8080/api/nodes'));
  assert.doesNotThrow(() => assertAllowedOpcUaEndpoint('https://192.168.1.50/opcua/values'));
  assert.doesNotThrow(() => assertAllowedOpcUaEndpoint('http://localhost:8443/read'));

  assert.throws(
    () => assertAllowedOpcUaEndpoint('http://169.254.169.254/latest/meta-data'),
    /link-local|metadata|blocked/i
  );
  assert.throws(
    () => assertAllowedOpcUaEndpoint('https://8.8.8.8/opcua'),
    /SSRF|loopback|RFC1918|blocked/i
  );
  assert.throws(() => assertAllowedOpcUaEndpoint('file:///etc/passwd'), /http/i);
});

test('Pillar 1: extractOpcUaPayloadTags parses values maps and nodes arrays with quality filtering and scaling', () => {
  const nodes = [
    { nodeId: 'ns=2;s=TT101', tag: 'TT-101', scale: 0.1, offset: 273.15 },
    { nodeId: 'ns=2;s=PT101', tag: 'PT-101', scale: 1, offset: 0 },
  ];

  // Format A: values dictionary
  const fromValues = extractOpcUaPayloadTags(
    { values: { 'ns=2;s=TT101': 800, 'ns=2;s=PT101': 4.5 } },
    nodes
  );
  assert.ok(Math.abs(Number(fromValues['TT-101']) - 353.15) < 1e-4);
  assert.equal(fromValues['PT-101'], 4.5);

  // Format B: nodes array with Good vs Bad statusCode
  const fromArray = extractOpcUaPayloadTags(
    {
      nodes: [
        { nodeId: 'ns=2;s=TT101', value: 750, statusCode: 'Good' },
        { nodeId: 'ns=2;s=PT101', value: 999, statusCode: 'BadSensorFailure' },
      ],
    },
    nodes
  );
  assert.ok(Math.abs(Number(fromArray['TT-101']) - 348.15) < 1e-4);
  assert.equal(fromArray['PT-101'], null, 'Bad-quality OPC-UA node must map to null');
});

test('Pillar 1: OpcUaRestTelemetryAdapter polls a local OPC-UA HTTP gateway and emits live samples', async () => {
  let tick = 0;
  const gateway = http.createServer((_req, res) => {
    tick++;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        nodes: [
          { nodeId: 'ns=2;s=TT101', value: 350 + tick * 0.5, statusCode: 'Good' },
          { nodeId: 'ns=2;s=FT101', value: 120.2, statusCode: 'Good' },
        ],
      })
    );
  });

  await new Promise<void>((resolve) => gateway.listen(0, '127.0.0.1', () => resolve()));
  const addr = gateway.address();
  assert.ok(addr && typeof addr === 'object');
  const endpointUrl = `http://127.0.0.1:${addr.port}/opcua/read`;

  const received: Array<Record<string, unknown>> = [];
  const adapter = new OpcUaRestTelemetryAdapter({
    endpointUrl,
    pollIntervalMs: 250,
    timeoutMs: 2000,
    nodes: [
      { nodeId: 'ns=2;s=TT101', tag: 'TT-101' },
      { nodeId: 'ns=2;s=FT101', tag: 'FT-101' },
    ],
  });

  try {
    adapter.start((sample) => {
      received.push(sample.tags);
    });
    for (let i = 0; i < 30 && received.length < 2; i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(received.length >= 2, `Expected >=2 polled OPC-UA ticks, got ${received.length}`);
    assert.ok(Number(received[0]['TT-101']) >= 350.5);
    assert.equal(received[0]['FT-101'], 120.2);
  } finally {
    adapter.stop();
    await new Promise<void>((resolve) => gateway.close(() => resolve()));
  }
});

test('Pillar 2: Flowsheet mass balance audit detects balanced vs imbalanced process units', () => {
  const sheet: FlowsheetSheet = {
    id: 'sheet-1',
    name: 'Reaction Unit 100',
    discipline: 'pid',
    titleBlock: {
      plantName: 'Test Plant',
      sheetTitle: 'Reaction Unit 100',
      drawingNumber: 'PID-100-001',
      revision: 'Rev A',
      drawnBy: 'Eng',
      checkedBy: 'Lead',
      approvedBy: 'Mgr',
      scale: 'NTS',
      issueDate: '2026-01-01',
    },
    nodes: [
      {
        id: 'feed',
        type: 'pidNode',
        position: { x: 0, y: 0 },
        data: { kind: 'tank', tagId: 'TK-101', label: 'Feed Tank' },
      },
      {
        id: 'r101',
        type: 'pidNode',
        position: { x: 200, y: 0 },
        data: { kind: 'cstr', tagId: 'R-101', label: 'Exothermic CSTR' },
      },
      {
        id: 'sep',
        type: 'pidNode',
        position: { x: 400, y: 0 },
        data: { kind: 'separator', tagId: 'V-101', label: 'Flash Drum' },
      },
    ],
    edges: [
      {
        id: 'e1',
        source: 'feed',
        target: 'r101',
        data: { streamType: 'process', stream: { streamNo: 'S-1', massFlowKgH: 1000 } },
      },
      {
        id: 'e2',
        source: 'r101',
        target: 'sep',
        data: { streamType: 'process', stream: { streamNo: 'S-2', massFlowKgH: 850 } },
      },
    ],
  };

  const report = auditFlowsheetMassBalance([sheet], 1.0);
  const cstrRow = report.units.find((u) => u.tagId === 'R-101');
  assert.ok(cstrRow);
  assert.equal(cstrRow.status, 'unbalanced');
  assert.equal(cstrRow.massInKgH, 1000);
  assert.equal(cstrRow.massOutKgH, 850);
  assert.equal(cstrRow.imbalanceKgH, -150);
  assert.equal(report.unbalancedUnits, 1);
  assert.equal(report.envelopeStatus, 'unbalanced');

  // Balance R-101 with a second outlet stream of 150 kg/h
  sheet.edges.push({
    id: 'e3',
    source: 'r101',
    target: 'sep',
    data: { streamType: 'process', stream: { streamNo: 'S-3', massFlowKgH: 150 } },
  });
  const balanced = auditFlowsheetMassBalance([sheet], 1.0);
  assert.equal(balanced.units.find((u) => u.tagId === 'R-101')?.status, 'balanced');
  assert.equal(balanced.unbalancedUnits, 0);
  assert.equal(balanced.envelopeStatus, 'balanced');
});

test('Pillar 2: Equipment sizing calculators (Valve Cv, Pump, Pipe, HX, Vessel) match textbook engineering formulas', () => {
  // 1. Liquid Valve Cv (ISA-75.01): Q=50 m3/h water (SG=1), ΔP=1 bar -> Kv = 50, Cv = 57.80
  const valve = calculateLiquidValveCv({
    flowM3H: 50,
    specificGravity: 1.0,
    inletPressureBar: 5.0,
    outletPressureBar: 4.0,
    vaporPressureBar: 0.1,
    recoveryFactorFl: 0.85,
  });
  assert.ok(Math.abs(valve.requiredCv - 57.8) < 0.1, `Unexpected Cv: ${valve.requiredCv}`);
  assert.equal(valve.isChoked, false);

  // Choked flashing condition when ΔP >= FL^2 * (P1 - FF * Pv)
  const chokedValve = calculateLiquidValveCv({
    flowM3H: 50,
    specificGravity: 1.0,
    inletPressureBar: 3.0,
    outletPressureBar: 0.2,
    vaporPressureBar: 0.5,
    recoveryFactorFl: 0.85,
  });
  assert.equal(chokedValve.isChoked, true);
  assert.equal(chokedValve.cavitationRisk, 'choked');

  // 2. Pump Sizing: Q=100 m3/h, ΔP=4 bar, ρ=1000 kg/m3, η=75%
  const pump = calculatePumpSizing({
    flowM3H: 100,
    densityKgM3: 1000,
    differentialPressureBar: 4.0,
    pumpEfficiencyPct: 75,
    suctionPressureBar: 1.5,
    vaporPressureBar: 0.1,
    npshRequiredM: 3.0,
  });
  assert.ok(Math.abs(pump.hydraulicPowerKw - 11.111) < 0.05);
  assert.ok(Math.abs(pump.shaftPowerKw - 14.815) < 0.05);
  assert.ok((pump.npshMarginM ?? 0) > 5);

  // Low NPSH margin cavitation warning
  const cavPump = calculatePumpSizing({
    flowM3H: 100,
    densityKgM3: 1000,
    differentialPressureBar: 4.0,
    pumpEfficiencyPct: 75,
    suctionPressureBar: 0.4,
    vaporPressureBar: 0.2,
    npshRequiredM: 3.0,
  });
  assert.ok(cavPump.warnings.some((w) => /cavitation|NPSH/i.test(w)));

  // 3. Pipe Hydraulics (Darcy-Weisbach)
  const pipe = calculatePipeHydraulics({
    massFlowKgH: 80_000,
    densityKgM3: 1000,
    viscosityCp: 1.0,
    innerDiameterMm: 100,
    pipeLengthM: 100,
    roughnessMm: 0.045,
  });
  assert.equal(pipe.flowRegime, 'Turbulent');
  assert.ok(pipe.velocityMS > 2.5 && pipe.velocityMS < 3.1);
  assert.ok(pipe.pressureDropBar > 0.4 && pipe.pressureDropBar < 1.2);

  // 4. Heat Exchanger Sizing (LMTD): Q=500 kW via mDot=45,000 kg/h, Cp=1 kJ/kg-K, ΔT=40°C => 500 kW; LMTD=50, U=500, Ft=1 => A=20 m2
  const hx = calculateHeatExchangerSizing({
    hotMassFlowKgH: 45_000,
    hotCpKjKgK: 1.0,
    hotInC: 120,
    hotOutC: 80,
    coldInC: 30,
    coldOutC: 70,
    overallUWm2K: 500,
    correctionFactorFt: 1.0,
  });
  assert.equal(hx.temperatureCross, false);
  assert.ok(Math.abs(hx.dutyKw - 500) < 0.1);
  assert.ok(Math.abs(hx.lmtdC - 50) < 1e-4);
  assert.ok(Math.abs(hx.requiredAreaM2 - 20) < 0.05);

  // 5. Vessel Sizing: 60 m3/h, 10 min residence = 10 m3 liquid, 50% fill = 20 m3 vessel
  const vessel = calculateVesselSizing({
    volumetricFlowM3H: 60,
    residenceTimeMin: 10,
    liquidFillFraction: 0.5,
    aspectRatioLD: 3.0,
  });
  assert.ok(Math.abs(vessel.liquidVolumeM3 - 10) < 1e-6);
  assert.ok(Math.abs(vessel.totalVolumeM3 - 20) < 1e-6);
  assert.ok(vessel.diameterM > 1.8 && vessel.diameterM < 2.2);
});

test('Pillar 3: ISA-18.2 alarm rationalization detects floods, chattering, and Pareto bad actors via API', async () => {
  // Build synthetic historian dataset: TT-101 chatters repeatedly; PT-101 triggers sustained high alarm
  const rows: Record<string, number | string | null>[] = [];
  const startMs = Date.parse('2026-01-01T00:00:00Z');
  for (let i = 0; i < 90; i++) {
    const tIso = new Date(startMs + i * 10_000).toISOString(); // 10s per sample -> 15 minutes total
    const tt = i % 2 === 0 ? 375 : 345; // rapid chattering (3 alarms / 40s <= 60s)
    const pt = i >= 10 && i < 25 ? 6.2 : 3.5; // sustained high alarm
    const ft = 100 + Math.sin(i * 0.2) * 2; // healthy normal tag
    rows.push({ timestamp: tIso, 'TT-101': tt, 'PT-101': pt, 'FT-101': ft });
  }
  const table: TabularDataset = {
    columns: ['timestamp', 'TT-101', 'PT-101', 'FT-101'],
    rows,
  };

  const report = evaluateDatasetAlarmHistory(
    table,
    [
      { tag_id: 'TT-101', column: 'TT-101', hi: 365, hihi: 372 },
      { tag_id: 'PT-101', column: 'PT-101', hi: 5.5, hihi: 6.0 },
      { tag_id: 'FT-101', column: 'FT-101', lo: 80, hi: 120 },
    ],
    { deadbandPct: 1, samplePeriodSec: 10 }
  );

  assert.ok(report.total_events >= 25, `Expected >=25 alarms, got ${report.total_events}`);
  assert.equal(report.top_bad_actors[0]?.tagId, 'TT-101');
  assert.ok(report.chattering_tags.includes('TT-101'), 'TT-101 should be flagged as chattering');
  assert.ok(report.flood_episodes >= 1, 'Expected at least 1 ISA-18.2 flood episode');
  assert.ok(report.alarm_rate_timeline.length >= 2);
  assert.ok(report.priority_distribution.total >= 25);
  assert.equal(
    Math.round(report.top_bad_actors[report.top_bad_actors.length - 1].cumulative_pct),
    100
  );

  // Also test POST /api/analytics/alarm-audit integration endpoint on sample CSTR dataset
  const srv = await startApiServer({
    port: 0,
    host: '127.0.0.1',
    serveStaticDist: false,
    disableRateLimit: true,
    dataDir: ':memory:',
  });
  try {
    const sess = await fetch(`${srv.url}/api/session`, { method: 'POST' });
    const { token } = (await sess.json()) as { token: string };
    const headers = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };
    const sampleRes = await fetch(`${srv.url}/api/data/load-sample`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
    });
    assert.equal(sampleRes.status, 200);
    const { dataset_id } = (await sampleRes.json()) as { dataset_id: string };

    const auditRes = await fetch(`${srv.url}/api/analytics/alarm-audit`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        dataset_id,
        deadband_pct: 2,
        stale_threshold_minutes: 30,
      }),
    });
    assert.equal(auditRes.status, 200);
    const auditJson = (await auditRes.json()) as {
      total_events: number;
      eemua_191_grade: string;
      alarm_rate_timeline: unknown[];
    };
    assert.ok(auditJson.total_events > 0, 'Sample CSTR fault dataset should trigger alarms');
    assert.ok(Array.isArray(auditJson.alarm_rate_timeline) && auditJson.alarm_rate_timeline.length > 0);
  } finally {
    await srv.close();
  }
});

test('Pillar 4: Synced time cursor resolves raw, timestamp, and subgrouped coordinates cleanly', () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ timestamp_min: i * 5 }));
  assert.equal(resolveCursorXValue({ replayIndex: 3, replayRows: rows }), 15);
  assert.equal(
    resolveCursorXValue({
      replayIndex: 12,
      replayRows: rows,
      chartTimestamps: [1, 2, 3, 4],
      subgroupSize: 5,
    }),
    3
  );
  assert.equal(
    resolveCursorXValue({
      replayIndex: 2,
      replayRows: rows,
      chartTimestamps: ['t0', 't1', 't2', 't3', 't4'],
    }),
    't2'
  );
  assert.equal(resolveCursorXValue({ replayIndex: -1, replayRows: rows }), null);

  const overlay = buildSyncedCursorOverlay(15, 'Row #15');
  assert.equal(overlay.shape.x0, 15);
  assert.equal(overlay.annotation.text, 'Row #15');
});

test('Pillar 5: Company logo validation blocks SVG/XSS & oversize, and ISO presets build clean title blocks', () => {
  const validPng =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  assert.equal(validateSafeLogoDataUrl(validPng).ok, true);
  assert.equal(validateSafeLogoDataUrl(null).ok, true);
  assert.equal(
    validateSafeLogoDataUrl('data:image/svg+xml;base64,PHN2Zy8+').ok,
    false,
    'SVG data URLs must be rejected'
  );
  assert.equal(
    validateSafeLogoDataUrl('javascript:alert(1)').ok,
    false,
    'Non-image URIs must be rejected'
  );

  const gmpPreset = BUILTIN_TITLE_BLOCK_PRESETS.find((p) => p.id === 'gmp-pharma')!;
  const tb = buildTitleBlockFromPreset(gmpPreset, DEFAULT_COMPANY_BRANDING, 1);
  assert.equal(tb.drawingNumber, 'VAL-PID-002');
  assert.equal(tb.revision, 'Rev 1.0');

  assert.deepEqual(hexToRgbTuple('#0F766E'), [15, 118, 110]);
  assert.deepEqual(hexToRgbTuple('invalid'), [30, 64, 175]);
});

test('Reverse proxy headers (X-Forwarded-For and Forwarded) do not trigger express-rate-limit ValidationError', async () => {
  const srv = await startApiServer({
    port: 0,
    host: '127.0.0.1',
    serveStaticDist: false,
    disableRateLimit: false,
    dataDir: ':memory:',
  });
  try {
    const res = await fetch(`${srv.url}/api/session`, {
      method: 'POST',
      headers: {
        'X-Forwarded-For': '203.0.113.10',
        Forwarded: 'for=203.0.113.10;proto=https',
      },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { token?: string };
    assert.ok(typeof body.token === 'string' && body.token.length > 0);
  } finally {
    await srv.close();
  }
});

