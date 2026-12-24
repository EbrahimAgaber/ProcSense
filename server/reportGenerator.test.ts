import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildAuditReportHtml,
  escapeHtml,
  sanitizeRasterDataUrl,
  type AuditReportConfig,
  type AuditReportData,
} from '../frontend/src/utils/auditReportGenerator.ts';

describe('P0-5: Branded Diagnostic Audit Report Generator (HTML Security & Air-Gap Compliance)', () => {
  it('escapes untrusted XSS payloads in metadata/tags and rejects SVG/javascript logo URLs', () => {
    assert.equal(escapeHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
    assert.equal(sanitizeRasterDataUrl('javascript:alert(1)'), null);
    assert.equal(sanitizeRasterDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), null);
    assert.equal(sanitizeRasterDataUrl('https://evil.example/logo.png'), null);
    assert.ok(
      sanitizeRasterDataUrl(
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
      )
    );

    const config: AuditReportConfig = {
      reportTitle: 'Audit <script>evil()</script>',
      clientPlantName: 'Acme & Co "Plant"',
      unitArea: 'Unit <b>100</b>',
      preparedBy: 'Lead Eng',
      revision: 'Rev 2.0',
      logoDataUrl: 'data:image/svg+xml;base64,PHN2Zz48c2NyaXB0PmFsZXJ0KDEpPC9zY3JpcHQ+PC9zdmc+',
      includeSections: {
        executiveSummary: true,
        flowsheetRegistry: true,
        dataQuality: true,
        fddDiagnostics: true,
        spcCapability: true,
        doeRsm: true,
        methodology: true,
      },
    };

    const data: AuditReportData = {
      generatedAtIso: '2026-12-24T10:00:00.000Z',
      nodes: [],
      edges: [],
      tagRegistry: {
        'TT-101': {
          tagId: 'TT-101',
          nodeId: 'tt-101',
          kind: 'sensor',
          description: 'Reactor <img src=x onerror=alert(1)>',
          units: 'K',
          instrumentClass: 'TT',
          hi: 360,
        },
      },
      dataset: null,
      pcaResult: null,
      supervisedResult: null,
      noiseResult: null,
      spcResult: null,
      capabilityResult: null,
      regressionResult: null,
      doeDesignType: 'ccd_rotatable',
      doeFactors: [],
      rsmResult: null,
      multiRsmResult: null,
    };

    const html = buildAuditReportHtml(config, data);
    // Must escape all script/img injections
    assert.equal(html.includes('<script>'), false);
    assert.equal(html.includes('<img src=x'), false);
    assert.equal(html.includes('data:image/svg+xml'), false);
    // Must contain zero external http:// or https:// asset links (100% air-gap offline HTML)
    assert.equal(/https?:\/\//i.test(html), false);
    // Must cleanly omit sections whose analyses have not been run
    assert.equal(html.includes('4. Fault Detection'), false);
    assert.equal(html.includes('5. Statistical Process Control'), false);
    assert.equal(html.includes('6. Design of Experiments'), false);
    // Must include executive summary, tag registry, and VALIDATION.md reference
    assert.ok(html.includes('1. Executive Summary'));
    assert.ok(html.includes('2. Process Flowsheet'));
    assert.ok(html.includes('VALIDATION.md'));
  });
});
