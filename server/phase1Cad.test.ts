import assert from 'node:assert/strict';
import test from 'node:test';
import {
  exportFlowsheetToDxf,
  exportFlowsheetToVectorSvg,
} from '../frontend/src/utils/pidCadExporter.ts';
import {
  buildEquipmentList,
  buildInstrumentIndex,
  buildLineList,
  rowsToSafeCsv,
  runPidDesignRuleCheck,
} from '../frontend/src/utils/pidEngineeringAudit.ts';
import {
  buildOrthogonalPolyline,
  extractVerticalSegments,
  polylineToSvgPathWithJumps,
} from '../frontend/src/utils/pidRouting.ts';
import type { FlowsheetSheet, TagSpec } from '../frontend/src/types/index.ts';

function makeSampleSheet(): FlowsheetSheet {
  return {
    id: 'sheet-1',
    name: 'Unit 100 Pilot Rig',
    discipline: 'pid',
    titleBlock: {
      drawingNumber: 'PID-100-001',
      sheetTitle: 'Catalytic Fixed-Bed Pilot Setup',
      plantName: 'ProcSense R&D Lab',
      revision: 'Rev A',
      drawnBy: 'Process Eng.',
      checkedBy: 'Lead Eng.',
      approvedBy: 'Lab Dir.',
      issueDate: '2026-12-25',
      scale: 'NTS',
    },
    nodes: [
      {
        id: 'n-ac',
        type: 'autoclave',
        position: { x: 100, y: 120 },
        data: { kind: 'autoclave', tagId: 'AC-101', label: 'High-P Autoclave' },
      },
      {
        id: 'n-valve',
        type: 'valve',
        position: { x: 300, y: 120 },
        data: { kind: 'valve', tagId: 'V-101', label: 'Feed Control Valve' },
      },
      {
        id: 'n-mfc',
        type: 'mfc',
        position: { x: 100, y: 280 },
        data: { kind: 'mfc', tagId: 'MFC-101', label: 'H2 Mass Flow' },
      },
      {
        id: 'n-dup',
        type: 'gcAnalyzer',
        position: { x: 520, y: 120 },
        data: { kind: 'gcAnalyzer', tagId: 'MFC-101', label: 'Duplicate Tag GC' },
      },
      {
        id: 'n-opc',
        type: 'offPageConnector',
        position: { x: 520, y: 280 },
        data: { kind: 'offPageConnector', tagId: 'OPC-1', label: 'To Missing Sheet', linkedSheetId: 'does-not-exist' },
      },
    ],
    edges: [
      {
        id: 'e-1',
        source: 'n-ac',
        target: 'n-valve',
        data: {
          streamType: 'process',
          stream: {
            streamNo: 'S-1',
            name: 'Reactor Feed',
            phase: 'Liquid',
            massFlowKgH: 12.5,
            temperatureC: 180,
            pressureBar: 25,
          },
        },
      },
    ],
  };
}

test('Phase 1: Orthogonal pipe router inserts semicircular jump arcs when horizontal pipes cross vertical pipes', () => {
  const horiz = buildOrthogonalPolyline(0, 100, 300, 100, 'right', 'left', 20);
  const vert = buildOrthogonalPolyline(150, 0, 150, 200, 'bottom', 'top', 20);
  const vSegs = extractVerticalSegments([vert]);
  const res = polylineToSvgPathWithJumps(horiz, vSegs, 6);

  assert.equal(res.jumpCount, 1, 'Expected 1 semicircular line jump at x=150');
  assert.match(res.path, /A 6 6 0 0 [01] /, 'Expected SVG arc command in path');
});

test('Phase 1: ISA-5.1 Design Rule Checker detects duplicate tags, missing PSV, dangling nodes, missing fail-safe, broken OPC, and missing line numbers', () => {
  const sheet = makeSampleSheet();
  const registry: Record<string, TagSpec> = {
    'MFC-101': {
      tagId: 'MFC-101',
      nodeId: 'n-mfc',
      kind: 'mfc',
      description: 'Hydrogen MFC',
      units: 'sccm',
      instrumentClass: 'FT',
      lo: 5,
      hi: 500,
    },
  };
  const findings = runPidDesignRuleCheck([sheet], registry);
  const codes = new Set(findings.map((f) => f.code));

  assert.ok(codes.has('ISA-TAG-01'), 'Should detect duplicate tag MFC-101');
  assert.ok(codes.has('PID-SAFE-01'), 'Should detect pressurized autoclave AC-101 missing PSV');
  assert.ok(codes.has('PID-VALVE-01'), 'Should detect control valve V-101 missing fail-safe');
  assert.ok(codes.has('PID-CONN-01'), 'Should detect unconnected nodes');
  assert.ok(codes.has('PID-OPC-01'), 'Should detect broken off-page connector');
  assert.ok(codes.has('PID-LINE-01'), 'Should detect P&ID process line missing lineNumber/nominalSize');
});

test('Phase 1: Engineering Schedule builders & CSV export neutralize spreadsheet formulas', () => {
  const sheet = makeSampleSheet();
  const registry: Record<string, TagSpec> = {
    'AC-101': {
      tagId: 'AC-101',
      nodeId: 'n-ac',
      kind: 'autoclave',
      description: '=CMD("calc")',
      units: 'bar',
      instrumentClass: 'CUSTOM',
    },
    'MFC-101': {
      tagId: 'MFC-101',
      nodeId: 'n-mfc',
      kind: 'mfc',
      description: 'H2 Flow',
      units: 'sccm',
      instrumentClass: 'FT',
      lo: 10,
      hi: 200,
    },
  };

  const eq = buildEquipmentList([sheet], registry);
  const inst = buildInstrumentIndex([sheet], registry);
  const lines = buildLineList([sheet]);

  assert.ok(eq.some((r) => r.tag === 'AC-101'));
  assert.ok(inst.some((r) => r.tag === 'MFC-101' && r.units === 'sccm'));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].fromTag, 'AC-101');
  assert.equal(lines[0].toTag, 'V-101');

  const csv = rowsToSafeCsv(
    [
      { key: 'tag', label: 'Tag' },
      { key: 'description', label: 'Description' },
    ],
    eq
  );
  assert.ok(csv.includes("'=CMD"), 'Expected leading = formula to be neutralized with single quote');
});

test('Phase 1: AutoCAD R12 DXF and pure Vector SVG exporters produce valid CAD outputs', () => {
  const sheet = makeSampleSheet();
  const dxf = exportFlowsheetToDxf(sheet);
  assert.ok(dxf.includes('AC1009'), 'Expected AutoCAD R12 header');
  assert.ok(dxf.includes('EQUIPMENT') && dxf.includes('PIPING') && dxf.includes('TITLEBLOCK'));
  assert.ok(dxf.includes('AC-101') && dxf.includes('V-101'));
  assert.ok(dxf.trim().endsWith('EOF'));

  const svg = exportFlowsheetToVectorSvg(sheet);
  assert.ok(svg.startsWith('<svg ') && svg.trim().endsWith('</svg>'));
  assert.ok(!svg.includes('<foreignObject'), 'Pure vector SVG must not contain <foreignObject>');
  assert.ok(svg.includes('AC-101') && svg.includes('PID-100-001'));
});
