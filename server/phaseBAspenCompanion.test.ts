import assert from 'node:assert/strict';
import test from 'node:test';
import type { FlowsheetSheet } from '../frontend/src/types/index.ts';
import { parseAspenInpToFlowsheet } from '../frontend/src/utils/aspenInpParser.ts';
import {
  parseAspenPdfTextToStreams,
  parseAspenStreamTableMatrix,
  parseCsvMatrix,
} from '../frontend/src/utils/aspenStreamTableParser.ts';
import { createDefaultTitleBlock } from '../frontend/src/utils/flowsheetValidation.ts';
import { runMassBalanceCheck, runPidDesignRuleCheck } from '../frontend/src/utils/pidEngineeringAudit.ts';

test('Phase B: Aspen .inp parser handles IN-UNITS ENG, multi-line FLOWSHEET, MOLE-FLOW, VFRAC, and recycle loops', () => {
  const inp = `
TITLE 'Recycle Loop HDA Unit'
IN-UNITS ENG

FLOWSHEET
    BLOCK M-101 IN=FEED REC
        OUT=RXIN
    BLOCK R-101 IN=RXIN
        OUT=RXOUT Q-RX (Q-OUT)
    BLOCK V-101 IN=RXOUT OUT=VAP REC PROD

BLOCK M-101 MIXER
BLOCK R-101 RCSTR
BLOCK V-101 FLASH2

STREAM FEED
    SUBSTREAM MIXED TEMP=212 PRES=146.96 MASS-FLOW=2204.62 MOLE-FLOW=100 VFRAC=0.0
    MOLE-FRAC BENZENE 0.6 / TOLUENE 0.4

STREAM VAP
    SUBSTREAM MIXED TEMP=302 PRES=146.96 VFRAC=1.0
`;

  const res = parseAspenInpToFlowsheet(inp, 'hda_recycle.inp');
  assert.equal(res.summary.unitSet, 'ENG');
  assert.equal(res.summary.blocksParsed, 3);
  assert.ok(res.summary.recycleStreams.includes('REC'), 'Should detect REC as recycle loop');

  // Verify left-to-right column ranks are preserved despite recycle loop: M-101 < R-101 < V-101
  const mNode = res.sheet.nodes.find((n) => n.data.tagId === 'M-101')!;
  const rNode = res.sheet.nodes.find((n) => n.data.tagId === 'R-101')!;
  const vNode = res.sheet.nodes.find((n) => n.data.tagId === 'V-101')!;
  assert.ok(mNode.position.x < rNode.position.x, 'M-101 should be left of R-101');
  assert.ok(rNode.position.x < vNode.position.x, 'R-101 should be left of V-101');

  // Verify IN-UNITS ENG conversion on FEED without inline <unit> tags
  const feedEdge = res.sheet.edges.find((e) => e.data?.stream?.streamNo === 'FEED')!;
  assert.ok(Math.abs((feedEdge.data?.stream?.temperatureC ?? 0) - 100) < 0.2, '212 F -> 100 C');
  assert.ok(Math.abs((feedEdge.data?.stream?.pressureBar ?? 0) - 10.13) < 0.1, '146.96 psi -> ~10.13 bar');
  assert.ok(Math.abs((feedEdge.data?.stream?.massFlowKgH ?? 0) - 1000) < 1, '2204.62 lb/hr -> ~1000 kg/h');
  assert.ok(Math.abs((feedEdge.data?.stream?.moleFlowKmolH ?? 0) - 45.359) < 0.1, '100 lbmol/hr -> 45.359 kmol/h');
  assert.equal(feedEdge.data?.stream?.phase, 'Liquid');

  // Verify Vapor phase inference from VFRAC=1.0
  const vapEdge = res.sheet.edges.find((e) => e.data?.stream?.streamNo === 'VAP')!;
  assert.equal(vapEdge.data?.stream?.phase, 'Vapor');

  // Verify heat stream Q-RX classified as utility
  const qEdge = res.sheet.edges.find((e) => e.data?.stream?.streamNo === 'Q-RX')!;
  assert.equal(qEdge.data?.streamType, 'utility');
});

test('Phase B: Aspen/HYSYS Stream Table parser supports column-oriented, row-oriented, and PDF text tables', () => {
  // 1. Column-oriented Aspen/HYSYS H&MB matrix
  const colMatrix = [
    ['Stream', 'Units', 'S-101', 'S-102'],
    ['Temperature', 'F', 212, 392],
    ['Pressure', 'psia', 14.696, 146.96],
    ['Mass Flow', 'lb/hr', 2204.62, 1102.31],
    ['Mole Flow', 'lbmol/hr', 100, 50],
    ['Vapor Fraction', '', 0.0, 1.0],
  ];
  const parsedCol = parseAspenStreamTableMatrix(colMatrix);
  assert.equal(parsedCol.format, 'column-oriented');
  assert.equal(parsedCol.streams.length, 2);
  assert.ok(Math.abs((parsedCol.streams[0].temperatureC ?? 0) - 100) < 0.2);
  assert.equal(parsedCol.streams[0].phase, 'Liquid');
  assert.ok(Math.abs((parsedCol.streams[1].temperatureC ?? 0) - 200) < 0.2);
  assert.equal(parsedCol.streams[1].phase, 'Vapor');

  // 2. Row-oriented CSV stream table
  const csv = `Stream,Temperature (C),Pressure (bar),Mass Flow (kg/h),Mole Flow (kmol/h),Phase
S1,85.5,4.2,1250,42.5,Liquid
S2,140.0,4.0,1250,42.5,Vapor`;
  const parsedRow = parseAspenStreamTableMatrix(parseCsvMatrix(csv));
  assert.equal(parsedRow.format, 'row-oriented');
  assert.equal(parsedRow.streams.length, 2);
  assert.equal(parsedRow.streams[0].massFlowKgH, 1250);
  assert.equal(parsedRow.streams[1].phase, 'Vapor');

  // 3. PDF text stream summary extraction
  const pdfLines = [
    'Aspen Plus Stream Summary Report',
    'Stream ID Units FEED DIST BOTT',
    'Temperature C 80.0 65.2 110.5',
    'Pressure bar 2.0 1.2 1.5',
    'Mass Flow kg/hr 1000 400 600',
    'Vapor Frac 0.0 1.0 0.0',
  ];
  const parsedPdf = parseAspenPdfTextToStreams(pdfLines);
  assert.equal(parsedPdf.format, 'pdf-text');
  assert.equal(parsedPdf.streams.length, 3);
  assert.equal(parsedPdf.streams[1].streamNo, 'DIST');
  assert.equal(parsedPdf.streams[1].massFlowKgH, 400);
  assert.equal(parsedPdf.streams[1].phase, 'Vapor');
});

test('Phase B: Mass-Balance Closure Check flags 3% warning (PID-MB-01) and 12% error (PID-MB-02) while passing closed blocks', () => {
  const sheet: FlowsheetSheet = {
    id: 'sheet-mb',
    name: 'MB Check',
    discipline: 'pfd',
    titleBlock: createDefaultTitleBlock(),
    nodes: [
      { id: 'f1', type: 'streamFlag', position: { x: 0, y: 0 }, data: { kind: 'streamFlag', tagId: 'F1', label: 'Feed' } },
      { id: 'r1', type: 'cstr', position: { x: 200, y: 0 }, data: { kind: 'cstr', tagId: 'R-101', label: 'Closed Reactor' } },
      { id: 's1', type: 'separator', position: { x: 400, y: 0 }, data: { kind: 'separator', tagId: 'V-101', label: 'Warn Flash' } },
      { id: 's2', type: 'column', position: { x: 600, y: 0 }, data: { kind: 'column', tagId: 'T-101', label: 'Error Column' } },
      { id: 'p1', type: 'streamFlag', position: { x: 800, y: 0 }, data: { kind: 'streamFlag', tagId: 'P1', label: 'Prod' } },
    ],
    edges: [
      { id: 'e1', source: 'f1', target: 'r1', data: { streamType: 'process', stream: { streamNo: 'S1', massFlowKgH: 1000 } } },
      { id: 'e2', source: 'r1', target: 's1', data: { streamType: 'process', stream: { streamNo: 'S2', massFlowKgH: 1000 } } },
      // V-101: 1000 in, 970 out -> 3% imbalance (warning)
      { id: 'e3', source: 's1', target: 's2', data: { streamType: 'process', stream: { streamNo: 'S3', massFlowKgH: 970 } } },
      // T-101: 970 in, 850 out -> 12.37% imbalance (error)
      { id: 'e4', source: 's2', target: 'p1', data: { streamType: 'process', stream: { streamNo: 'S4', massFlowKgH: 850 } } },
    ],
  };

  const mb = runMassBalanceCheck([sheet]);
  assert.equal(mb.length, 3);
  assert.equal(mb.find((b) => b.tag === 'R-101')?.status, 'closed');
  assert.equal(mb.find((b) => b.tag === 'V-101')?.status, 'warning');
  assert.equal(mb.find((b) => b.tag === 'T-101')?.status, 'error');

  const findings = runPidDesignRuleCheck([sheet], {});
  assert.ok(findings.some((f) => f.code === 'PID-MB-01' && f.tag === 'V-101' && f.severity === 'warning'));
  assert.ok(findings.some((f) => f.code === 'PID-MB-02' && f.tag === 'T-101' && f.severity === 'error'));
  assert.ok(!findings.some((f) => f.tag === 'R-101' && f.code.startsWith('PID-MB')));
});
