import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildAuditReportHtml,
  computeReportFingerprint,
  escapeHtml,
  sanitizeRasterDataUrl,
  type AuditReportConfig,
  type AuditReportData,
} from '../frontend/src/utils/auditReportGenerator.ts';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

describe('P0-5: Branded Diagnostic Audit Report Generator (HTML Security & Air-Gap Compliance)', () => {
  it('escapes untrusted XSS payloads in metadata/tags and rejects SVG/javascript logo URLs', () => {
    assert.equal(escapeHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
    assert.equal(sanitizeRasterDataUrl('javascript:alert(1)'), null);
    assert.equal(sanitizeRasterDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), null);
    assert.equal(sanitizeRasterDataUrl('https://evil.example/logo.png'), null);
    assert.ok(sanitizeRasterDataUrl(TINY_PNG_DATA_URL));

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
    // Must include executive summary, tag registry, VALIDATION.md, and engineering provenance block
    assert.ok(html.includes('1. Executive Summary'));
    assert.ok(html.includes('2. Process Flowsheet'));
    assert.ok(html.includes('VALIDATION.md'));
    assert.ok(html.includes('8. Engineering Provenance'));
    assert.ok(html.includes('Not validated for 21 CFR Part 11'));
  });

  it('includes provenance/sign-off, PLS DModX, noise stress-test, SPC ACF1, DOE aliasing, and chartSnapshots', () => {
    const config: AuditReportConfig = {
      reportTitle: 'CSTR Q4 Regulatory Audit',
      clientPlantName: 'Gulf Coast Petrochemicals',
      unitArea: 'Reactor Area 100',
      preparedBy: 'Dr. Jane Process, PE',
      revision: 'Rev 3.1',
      chartSnapshots: [
        { title: 'TT-101 I-MR Control Chart', dataUrl: TINY_PNG_DATA_URL },
        { title: 'Blocked SVG Chart', dataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' },
      ],
      includeSections: {
        executiveSummary: true,
        flowsheetRegistry: false,
        dataQuality: false,
        fddDiagnostics: true,
        spcCapability: true,
        doeRsm: true,
        methodology: true,
      },
    };

    const data: AuditReportData = {
      generatedAtIso: '2026-12-25T09:00:00.000Z',
      nodes: [],
      edges: [],
      tagRegistry: {},
      dataset: null,
      pcaResult: null,
      plsResult: {
        dataset_id: 'ds1',
        target_column: 'AT-101',
        predictor_columns: ['TT-101', 'FT-102'],
        n_components: 2,
        n_train: 800,
        n_val: 200,
        n_total: 1000,
        r2_cal: 0.94,
        q2_val: 0.91,
        rmsec: 0.012,
        rmsep: 0.015,
        mae_val: 0.01,
        bias_val: 0.001,
        x_var_explained: [0.6, 0.25],
        y_var_explained: [0.7, 0.24],
        vip_scores: [{ feature: 'TT-101', vip: 1.42, coef_std: 0.8, coef_natural: 0.02 }],
        intercept_natural: 0.1,
        timestamps: [0, 1],
        actual: [1, 2],
        predicted: [1, 2],
        residuals: [0, 0],
        is_val: [false, true],
        t2_values: [1, 2],
        t2_limit: 6.5,
        dmodx_values: [0.8, 2.5],
        dmodx_limit: 1.5,
        extrapolation_rate_val: 0.05,
        equation_summary: 'AT-101 = 0.1 + 0.02*TT-101',
        warning: null,
      } as AuditReportData['plsResult'],
      supervisedResult: null,
      noiseResult: {
        model_type: 'random_forest',
        noise_multiplier: 2,
        clean_on_clean: { accuracy: 0.98, macro_f1: 0.97, far: 0.01, mdr: 0.02 },
        clean_on_noisy: { accuracy: 0.84, macro_f1: 0.81, far: 0.09, mdr: 0.12 },
        augmented_on_noisy: { accuracy: 0.94, macro_f1: 0.93, far: 0.03, mdr: 0.04 },
      } as AuditReportData['noiseResult'],
      spcResult: {
        column: 'TT-101',
        chart_type: 'imr',
        n_points: 500,
        baseline_count: 200,
        mean: 350.0,
        sigma_within: 0.35,
        sigma_overall: 0.95,
        ooc_count: 42,
        ooc_rate: 0.084,
        primary_chart: {
          title: 'I Chart',
          y_label: 'TT-101',
          x: [0],
          row_indices: [0],
          values: [350],
          cl: 350,
          ucl: 351,
          lcl: 349,
          ooc_mask: [false],
        },
        secondary_chart: null,
        violations: [],
        acf1: 0.842,
        autocorrelation_warning: 'High lag-1 autocorrelation detected (r1 = 0.842).',
      } as AuditReportData['spcResult'],
      capabilityResult: null,
      regressionResult: null,
      doeDesignType: 'fractional_factorial',
      doeFactors: [],
      rsmResult: {
        response_name: 'Yield (%)',
        model_order: 'linear',
        n_runs: 7,
        r_squared: 0.91,
        adj_r_squared: 0.85,
        pred_r_squared: 0.72,
        rmse: 0.4,
        f_stat: 18.2,
        f_pvalue: 0.004,
        lack_of_fit_f: null,
        lack_of_fit_p: null,
        t_critical_05: 2.776,
        coded_equation: 'Yield = 82.0 + 3.1·A',
        terms: [],
        anova: [],
        actual: [80],
        predicted: [80],
        residuals: [0],
        run_orders: [1],
        main_effects: [],
        surface_x_id: 'A',
        surface_y_id: 'B',
        surface_x_natural: [300],
        surface_y_natural: [80],
        surface_z: [[80]],
        optimization: {
          goal: 'maximize',
          target_value: null,
          optimal_coded: { A: 1 },
          optimal_natural: { A: 345 },
          predicted_response: 85.1,
          ci_low_95: 83.2,
          ci_high_95: 87.0,
          desirability: 0.92,
        },
        profiler_slices: [],
        aliasing_note: 'Resolution III fractional factorial (2^(3−1), defining relation I = +ABC).',
      } as AuditReportData['rsmResult'],
      multiRsmResult: null,
    };

    const fp1 = computeReportFingerprint(config, data);
    const fp2 = computeReportFingerprint(config, data);
    assert.equal(fp1, fp2, 'SHA-256 provenance fingerprint must be deterministic');
    assert.match(fp1, /^[0-9a-f]{64}$/);

    const html = buildAuditReportHtml(config, data);
    // Provenance & Sign-Off
    assert.ok(html.includes('ProcSense Desktop v0.2.0'));
    assert.ok(html.includes(fp1));
    assert.ok(html.includes('Prepared By'));
    assert.ok(html.includes('Process Reviewer'));
    assert.ok(html.includes('QA Approval'));
    // PLS + DModX, Noise Stress-Test, SPC ACF1, DOE Aliasing
    assert.ok(html.includes('NIPALS PLS1 Soft Sensor'));
    assert.ok(html.includes('DModX Extrapolation'));
    assert.ok(html.includes('Sim-to-Real Instrument Noise Stress-Test'));
    assert.ok(html.includes('0.842'));
    assert.ok(html.includes('Autocorrelation Warning'));
    assert.ok(html.includes('Resolution III fractional factorial'));
    // Chart snapshots: PNG embedded, SVG rejected
    assert.ok(html.includes('Diagnostic Chart Snapshots'));
    assert.ok(html.includes('TT-101 I-MR Control Chart'));
    assert.ok(html.includes(TINY_PNG_DATA_URL));
    assert.equal(html.includes('Blocked SVG Chart'), false);
    assert.equal(html.includes('data:image/svg+xml'), false);
  });
});
