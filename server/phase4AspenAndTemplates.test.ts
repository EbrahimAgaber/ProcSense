import assert from 'node:assert/strict';
import test from 'node:test';
import { EXAMPLE_TEMPLATES, SAMPLE_ASPEN_INP_TEXT } from '../frontend/src/data/exampleTemplates.ts';
import { parseAspenInpToFlowsheet } from '../frontend/src/utils/aspenInpParser.ts';
import { validateFlowsheetPayload } from '../frontend/src/utils/flowsheetValidation.ts';
import { runPidDesignRuleCheck } from '../frontend/src/utils/pidEngineeringAudit.ts';

test('Phase 4: Aspen Plus .inp parser maps blocks, streams, unit conversions, and DAG layout accurately', () => {
  const res = parseAspenInpToFlowsheet(SAMPLE_ASPEN_INP_TEXT, 'hda_demo.inp');

  assert.equal(res.summary.blocksParsed, 7);
  assert.equal(res.summary.streamsParsed, 12);
  assert.equal(res.summary.unmappedModels.length, 0);
  assert.equal(res.sheet.discipline, 'pfd');

  // Verify specific Aspen model -> ProcSense ISA/Lab symbol mappings
  const byTag = new Map(res.sheet.nodes.map((n) => [n.data.tagId, n]));
  assert.equal(byTag.get('M-101')?.data.kind, 'mixer');
  assert.equal(byTag.get('P-101')?.data.kind, 'pump');
  assert.equal(byTag.get('E-101')?.data.kind, 'heater');
  assert.equal(byTag.get('R-101')?.data.kind, 'fixedBedReactor');
  assert.equal(byTag.get('E-102')?.data.kind, 'heatExchanger');
  assert.equal(byTag.get('V-101')?.data.kind, 'separator');
  assert.equal(byTag.get('T-101')?.data.kind, 'column');

  // Verify left-to-right DAG progression: M-101 -> P-101 -> E-101 -> R-101 -> T-101
  assert.ok((byTag.get('M-101')?.position.x ?? 0) < (byTag.get('P-101')?.position.x ?? 0));
  assert.ok((byTag.get('P-101')?.position.x ?? 0) < (byTag.get('R-101')?.position.x ?? 0));
  assert.ok((byTag.get('R-101')?.position.x ?? 0) < (byTag.get('T-101')?.position.x ?? 0));

  // Verify H&MB StreamData populated on edges
  const benEdge = res.sheet.edges.find((e) => e.data?.stream?.streamNo === 'BENZENE-PROD');
  assert.ok(benEdge, 'Expected BENZENE-PROD stream edge');
  assert.equal(benEdge.data?.stream?.temperatureC, 80.2);
  assert.equal(benEdge.data?.stream?.pressureBar, 1.2);
  assert.equal(benEdge.data?.stream?.massFlowKgH, 7120);
  assert.ok(benEdge.data?.stream?.compositionSummary?.includes('BENZENE:100%'));
});

test('Phase 4: Aspen Plus .inp parser converts K->C, psia->bar, lb/hr->kg/h and rejects empty/non-Aspen text', () => {
  const imperialInp = `TITLE 'Imperial Units Test'
FLOWSHEET
  BLOCK R1 IN=F1 OUT=P1
BLOCK R1 RCSTR
STREAM F1
  SUBSTREAM MIXED TEMP=373.15 <K> PRES=145.038 <psia> MASS-FLOW=220.462 <lb/hr>
`;
  const res = parseAspenInpToFlowsheet(imperialInp, 'imp.inp');
  const f1 = res.sheet.edges.find((e) => e.data?.stream?.streamNo === 'F1');
  assert.ok(f1);
  assert.ok(Math.abs((f1.data?.stream?.temperatureC ?? 0) - 100) < 0.1);
  assert.ok(Math.abs((f1.data?.stream?.pressureBar ?? 0) - 10) < 0.1);
  assert.ok(Math.abs((f1.data?.stream?.massFlowKgH ?? 0) - 100) < 0.2);

  assert.throws(() => parseAspenInpToFlowsheet('not an aspen file at all', 'bad.txt'), /No Aspen Plus/);
});

test('Phase 4: All 4 built-in industry example templates validate cleanly and Lab Rig passes ISA-5.1 DRC with zero errors', () => {
  assert.equal(EXAMPLE_TEMPLATES.length, 4);
  for (const tpl of EXAMPLE_TEMPLATES) {
    const built = tpl.build();
    const validation = validateFlowsheetPayload({
      sheets: built.sheets,
      activeSheetId: built.activeSheetId,
      tagRegistry: built.tagRegistry,
    });
    assert.equal(validation.ok, true, `Template ${tpl.id} failed validation`);
    assert.ok(built.nodes.length >= 5, `Template ${tpl.id} should have >= 5 nodes`);
    assert.ok(built.edges.length >= 4, `Template ${tpl.id} should have >= 4 edges`);

    if (tpl.id === 'catalytic_lab_rig') {
      const findings = runPidDesignRuleCheck(built.sheets, built.tagRegistry);
      const errors = findings.filter((f) => f.severity === 'error');
      assert.equal(errors.length, 0, `Template ${tpl.id} had DRC errors: ${errors.map((e) => e.message).join('; ')}`);
    }
  }
});
