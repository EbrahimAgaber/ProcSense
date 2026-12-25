/**
 * P0-5: Unified Branded Diagnostic Audit Report Export (Offline HTML + Multi-Page PDF).
 *
 * Security & Air-Gap Guarantees:
 * - Zero external URLs, Google Fonts, or CDN links (100% self-contained offline HTML).
 * - Strict HTML escaping on every user-entered string and tag/column name.
 * - Strict raster Data-URL validation for firm logos (PNG/JPEG/WebP only; blocks SVG/javascript:).
 * - Pure data-driven builder so it is directly unit-tested via node:test.
 */

import type {
  CapabilityResult,
  DatasetInfo,
  DOEDesignType,
  DOEFactorSpec,
  MultiResponseRSMResult,
  NoiseStressTestResult,
  PCAResult,
  PIDEdge,
  PIDNode,
  PLSResult,
  RegressionResult,
  RSMResult,
  SPCResult,
  SupervisedFDDResult,
  TagSpec,
} from '../types';

export interface AuditChartSnapshot {
  title: string;
  dataUrl: string;
}

export interface AuditReportConfig {
  reportTitle: string;
  clientPlantName: string;
  unitArea: string;
  preparedBy: string;
  revision: string;
  softwareVersion?: string;
  logoDataUrl?: string | null;
  pidImageDataUrl?: string | null;
  chartSnapshots?: AuditChartSnapshot[];
  includeSections: {
    executiveSummary: boolean;
    flowsheetRegistry: boolean;
    dataQuality: boolean;
    fddDiagnostics: boolean;
    spcCapability: boolean;
    doeRsm: boolean;
    methodology: boolean;
  };
}

const DEFAULT_SOFTWARE_VERSION = 'ProcSense Desktop v0.2.0';

type PlsExtended = PLSResult & {
  dmodx_values?: number[];
  dmodx_limit?: number;
};

type SpcExtended = SPCResult & {
  acf1?: number;
  autocorrelation_warning?: string | null;
};

type RsmExtended = RSMResult & {
  aliasing_note?: string;
};

/**
 * Pure-JS synchronous SHA-256 (FIPS 180-4) for browser + Node air-gapped provenance hashing.
 */
function sha256Hex(message: string): string {
  const bytes = new TextEncoder().encode(message);
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((v) => v.toString(16).padStart(8, '0')).join('');
}

export function computeReportFingerprint(config: AuditReportConfig, data: AuditReportData): string {
  const payload = JSON.stringify({
    v: config.softwareVersion || DEFAULT_SOFTWARE_VERSION,
    ts: data.generatedAtIso,
    title: config.reportTitle,
    plant: config.clientPlantName,
    unit: config.unitArea,
    by: config.preparedBy,
    rev: config.revision,
    ds: data.dataset
      ? { id: data.dataset.dataset_id, file: data.dataset.filename, rows: data.dataset.rows, cols: data.dataset.cols }
      : null,
    pca: data.pcaResult ? { n: data.pcaResult.n_components, t2: data.pcaResult.t2_limit, spe: data.pcaResult.spe_limit } : null,
    pls: data.plsResult ? { col: data.plsResult.target_column, a: data.plsResult.n_components, q2: data.plsResult.q2_val } : null,
    sup: data.supervisedResult ? { t: data.supervisedResult.model_type, acc: data.supervisedResult.accuracy } : null,
    spc: data.spcResult ? { col: data.spcResult.column, type: data.spcResult.chart_type, ooc: data.spcResult.ooc_count } : null,
    cap: data.capabilityResult ? { col: data.capabilityResult.column, cpk: data.capabilityResult.cpk } : null,
    rsm: data.rsmResult ? { resp: data.rsmResult.response_name, r2: data.rsmResult.r_squared } : null,
    mrsm: data.multiRsmResult ? { D: data.multiRsmResult.composite_desirability, feas: data.multiRsmResult.feasible } : null,
  });
  return sha256Hex(payload);
}

function computeDmodxExtrapolationRate(pls: PlsExtended): number | null {
  if (!Array.isArray(pls.dmodx_values) || pls.dmodx_values.length === 0 || !Number.isFinite(pls.dmodx_limit)) {
    return null;
  }
  const lim = pls.dmodx_limit!;
  const valIndices: number[] = [];
  for (let i = 0; i < pls.dmodx_values.length; i++) {
    if (!pls.is_val || pls.is_val[i]) valIndices.push(i);
  }
  const indices = valIndices.length > 0 ? valIndices : pls.dmodx_values.map((_, i) => i);
  const exceed = indices.filter((i) => pls.dmodx_values![i] > lim).length;
  return exceed / indices.length;
}

export interface AuditReportData {
  generatedAtIso: string;
  nodes: PIDNode[];
  edges: PIDEdge[];
  tagRegistry: Record<string, TagSpec>;
  dataset: DatasetInfo | null;
  pcaResult: PCAResult | null;
  plsResult?: PLSResult | null;
  supervisedResult: SupervisedFDDResult | null;
  noiseResult: NoiseStressTestResult | null;
  spcResult: SPCResult | null;
  capabilityResult: CapabilityResult | null;
  regressionResult: RegressionResult | null;
  doeDesignType: DOEDesignType;
  doeFactors: DOEFactorSpec[];
  rsmResult: RSMResult | null;
  multiRsmResult: MultiResponseRSMResult | null;
}

const SAFE_RASTER_DATA_URL_RE =
  /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]{16,3000000}$/;

export function escapeHtml(input: unknown): string {
  const s = String(input ?? '');
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeRasterDataUrl(url: string | null | undefined): string | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!SAFE_RASTER_DATA_URL_RE.test(trimmed)) return null;
  return trimmed;
}

function fmtNum(val: number | null | undefined, digits = 3): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return val.toFixed(digits);
}

function fmtPct(val: number | null | undefined, digits = 1): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return `${(val * 100).toFixed(digits)}%`;
}

/**
 * Generates a 100% self-contained, air-gapped, print-ready HTML diagnostic audit report.
 */
export function buildAuditReportHtml(
  config: AuditReportConfig,
  data: AuditReportData
): string {
  const safeLogo = sanitizeRasterDataUrl(config.logoDataUrl);
  const safePidImg = sanitizeRasterDataUrl(config.pidImageDataUrl);
  const inc = config.includeSections;

  const tags = Object.values(data.tagRegistry);
  const mappedTagsCount = tags.filter((t) => Boolean(t.mappedColumn)).length;
  const pcaTotalAlarms = data.pcaResult
    ? data.pcaResult.t2_alarms.filter((a, i) => a || data.pcaResult!.spe_alarms[i]).length
    : null;

  const sections: string[] = [];

  // 1. Executive Summary
  if (inc.executiveSummary) {
    const kpiCards: Array<{ label: string; value: string; sub: string }> = [
      {
        label: 'Flowsheet Scope',
        value: `${data.nodes.length} Nodes / ${tags.length} Tags`,
        sub: `${mappedTagsCount} mapped to historian columns`,
      },
      {
        label: 'Historian Dataset',
        value: data.dataset ? `${data.dataset.rows.toLocaleString()} × ${data.dataset.cols}` : 'Not Loaded',
        sub: data.dataset ? data.dataset.filename : 'No historian table attached',
      },
    ];

    if (data.pcaResult) {
      kpiCards.push({
        label: 'PCA Multivariate FDD',
        value: `${data.pcaResult.n_components} PCs (${fmtPct(
          data.pcaResult.cumulative_variance[data.pcaResult.cumulative_variance.length - 1]
        )})`,
        sub: `T² UCL ${fmtNum(data.pcaResult.t2_limit, 2)} · SPE UCL ${fmtNum(data.pcaResult.spe_limit, 2)} · ${pcaTotalAlarms} alarms`,
      });
    }
    if (data.supervisedResult) {
      kpiCards.push({
        label: `Supervised FDD (${data.supervisedResult.model_type.toUpperCase()})`,
        value: `Acc ${fmtPct(data.supervisedResult.accuracy)} · F1 ${fmtPct(data.supervisedResult.macro_f1)}`,
        sub: `FAR ${fmtPct(data.supervisedResult.far)} · MDR ${fmtPct(data.supervisedResult.mdr)}`,
      });
    }
    if (data.capabilityResult) {
      kpiCards.push({
        label: `Capability (${data.capabilityResult.column})`,
        value: `Cpk ${fmtNum(data.capabilityResult.cpk, 3)} · Cp ${fmtNum(data.capabilityResult.cp, 3)}`,
        sub: `Ppk ${fmtNum(data.capabilityResult.ppk, 3)} · AD p=${fmtNum(data.capabilityResult.ad_pvalue, 4)}`,
      });
    }
    if (data.multiRsmResult) {
      kpiCards.push({
        label: 'Multi-Response DOE Optimum',
        value: data.multiRsmResult.feasible
          ? `Composite D = ${fmtNum(data.multiRsmResult.composite_desirability, 3)}`
          : 'Infeasible (D = 0)',
        sub: `${data.multiRsmResult.models.length} responses · ${fmtPct(data.multiRsmResult.feasible_fraction)} sweet-spot area`,
      });
    } else if (data.rsmResult) {
      kpiCards.push({
        label: `RSM Optimum (${data.rsmResult.response_name})`,
        value: fmtNum(data.rsmResult.optimization.predicted_response, 2),
        sub: `R² ${fmtPct(data.rsmResult.r_squared)} · Pred R² ${fmtPct(data.rsmResult.pred_r_squared)} · D=${fmtNum(data.rsmResult.optimization.desirability, 3)}`,
      });
    }

    sections.push(`
      <section class="report-section">
        <h2>1. Executive Summary</h2>
        <div class="kpi-grid">
          ${kpiCards
            .map(
              (c) => `
            <div class="kpi-card">
              <div class="kpi-label">${escapeHtml(c.label)}</div>
              <div class="kpi-value">${escapeHtml(c.value)}</div>
              <div class="kpi-sub">${escapeHtml(c.sub)}</div>
            </div>`
            )
            .join('')}
        </div>
      </section>
    `);
  }

  // 2. Process Flowsheet & Tag/Alarm Registry
  if (inc.flowsheetRegistry) {
    sections.push(`
      <section class="report-section">
        <h2>2. Process Flowsheet &amp; ISA-5.1 Tag / Alarm Registry</h2>
        ${
          safePidImg
            ? `<div class="pid-frame"><img src="${safePidImg}" alt="P&amp;ID Flowsheet Snapshot" /></div>`
            : `<p class="muted">Topology contains ${data.nodes.length} process/instrument nodes and ${data.edges.length} directed stream/signal connections.</p>`
        }
        <table>
          <thead>
            <tr>
              <th>Tag ID</th>
              <th>Class</th>
              <th>Description</th>
              <th>Units</th>
              <th>Mapped Column</th>
              <th class="num">LOLO</th>
              <th class="num">LO</th>
              <th class="num">HI</th>
              <th class="num">HIHI</th>
            </tr>
          </thead>
          <tbody>
            ${tags
              .map(
                (t) => `
              <tr>
                <td class="mono">${escapeHtml(t.tagId)}</td>
                <td>${escapeHtml(t.instrumentClass)}</td>
                <td>${escapeHtml(t.description)}</td>
                <td>${escapeHtml(t.units || '—')}</td>
                <td class="mono">${escapeHtml(t.mappedColumn || '—')}</td>
                <td class="num">${t.lolo !== undefined ? fmtNum(t.lolo, 2) : '—'}</td>
                <td class="num">${t.lo !== undefined ? fmtNum(t.lo, 2) : '—'}</td>
                <td class="num">${t.hi !== undefined ? fmtNum(t.hi, 2) : '—'}</td>
                <td class="num">${t.hihi !== undefined ? fmtNum(t.hihi, 2) : '—'}</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </section>
    `);
  }

  // 3. Data Quality & Profiling
  if (inc.dataQuality && data.dataset) {
    const ds = data.dataset;
    const totalMissing = ds.columns.reduce((acc, c) => acc + c.missing_count, 0);
    const badQual = ds.bad_quality_total ?? 0;
    const frozenList = ds.frozen_columns ?? [];

    sections.push(`
      <section class="report-section">
        <h2>3. Historian Data Quality &amp; Statistical Profiling</h2>
        <p class="summary-line">
          Dataset: <strong class="mono">${escapeHtml(ds.filename)}</strong> —
          ${ds.rows.toLocaleString()} rows × ${ds.cols} columns ·
          Missing cells: <strong>${totalMissing.toLocaleString()}</strong> ·
          Sanitized SCADA bad-quality tokens: <strong>${badQual.toLocaleString()}</strong> ·
          Frozen/Constant sensors: <strong>${frozenList.length > 0 ? escapeHtml(frozenList.join(', ')) : 'None'}</strong>
        </p>
        <table>
          <thead>
            <tr>
              <th>Column</th>
              <th>Type</th>
              <th class="num">Missing</th>
              <th class="num">Bad Qual.</th>
              <th>Status</th>
              <th class="num">Mean</th>
              <th class="num">Std</th>
              <th class="num">Min</th>
              <th class="num">Median</th>
              <th class="num">Max</th>
            </tr>
          </thead>
          <tbody>
            ${ds.columns
              .map(
                (c) => `
              <tr>
                <td class="mono">${escapeHtml(c.name)}</td>
                <td>${escapeHtml(c.dtype)}</td>
                <td class="num">${c.missing_count}</td>
                <td class="num">${c.bad_quality_count ?? 0}</td>
                <td>${c.is_frozen ? '<span class="badge-warn">FROZEN</span>' : 'OK'}</td>
                <td class="num">${fmtNum(c.mean, 3)}</td>
                <td class="num">${fmtNum(c.std, 3)}</td>
                <td class="num">${fmtNum(c.min, 3)}</td>
                <td class="num">${fmtNum(c.median, 3)}</td>
                <td class="num">${fmtNum(c.max, 3)}</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </section>
    `);
  }

  // 4. Fault Detection & Diagnosis (FDD)
  if (inc.fddDiagnostics && (data.pcaResult || data.plsResult || data.supervisedResult || data.noiseResult)) {
    const blocks: string[] = [];

    if (data.pcaResult) {
      const p = data.pcaResult;
      const t2Count = p.t2_alarms.filter(Boolean).length;
      const speCount = p.spe_alarms.filter(Boolean).length;
      const isDpca = (p.lag_order ?? 0) > 0;
      blocks.push(`
        <h3>4.1 ${isDpca ? `Dynamic PCA Monitoring (Lag h = ${p.lag_order}, ${p.augmented_feature_count} Lag-Vars)` : 'Unsupervised Multivariate PCA Monitoring'}</h3>
        <p class="summary-line">
          Components: <strong>${p.n_components}</strong> (${fmtPct(p.cumulative_variance[p.cumulative_variance.length - 1])} cumulative variance) ·
          Hotelling T² UCL: <strong>${fmtNum(p.t2_limit, 3)}</strong> (${t2Count} exceedances) ·
          Jackson–Mudholkar SPE UCL: <strong>${fmtNum(p.spe_limit, 3)}</strong> (${speCount} exceedances)
          ${p.alarm_rate_normal !== null && p.alarm_rate_normal !== undefined ? ` · Normal FAR: <strong>${fmtPct(p.alarm_rate_normal)}</strong>` : ''}
          ${p.detection_rate_fault !== null && p.detection_rate_fault !== undefined ? ` · Fault Detection Rate: <strong>${fmtPct(p.detection_rate_fault)}</strong>` : ''}
        </p>
        <p class="muted">Features (${p.feature_columns.length}): ${escapeHtml(p.feature_columns.join(', '))}</p>
      `);
    }

    if (data.plsResult) {
      const pls = data.plsResult as PlsExtended;
      const topVip = pls.vip_scores.slice(0, 6);
      const dmodxRate = computeDmodxExtrapolationRate(pls);
      blocks.push(`
        <h3>4.1b NIPALS PLS1 Soft Sensor (${escapeHtml(pls.target_column)})</h3>
        <p class="summary-line">
          Latent Variables (A): <strong>${pls.n_components}</strong> ·
          R² (Cal, n=${pls.n_train}): <strong>${fmtPct(pls.r2_cal)}</strong> ·
          Q² (Val, n=${pls.n_val}): <strong>${fmtPct(pls.q2_val)}</strong> ·
          RMSEC / RMSEP: <strong>${fmtNum(pls.rmsec, 4)} / ${fmtNum(pls.rmsep, 4)}</strong> ·
          Domain Extrapolation (T² &gt; ${fmtNum(pls.t2_limit, 1)}): <strong>${fmtPct(pls.extrapolation_rate_val)}</strong>
          ${dmodxRate !== null ? ` · DModX Extrapolation (&gt; ${fmtNum(pls.dmodx_limit, 2)}): <strong>${fmtPct(dmodxRate)}</strong>` : ''}
        </p>
        <p class="muted">Model: <code>${escapeHtml(pls.equation_summary)}</code></p>
        <p class="muted">Top VIP Drivers: ${topVip
          .map((v) => `${escapeHtml(v.feature)} (VIP=${fmtNum(v.vip, 2)})`)
          .join(', ')}</p>
      `);
    }

    if (data.supervisedResult) {
      const s = data.supervisedResult;
      const topFeats = Object.entries(s.feature_importance)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6);
      blocks.push(`
        <h3>4.2 Supervised Classification &amp; Plant Alarm Lead-Time Benchmark</h3>
        <p class="summary-line">
          Model: <strong>${escapeHtml(s.model_description || s.model_type)}</strong> ·
          Split: <strong>${escapeHtml(s.effective_split_mode || s.split_strategy)}</strong> ·
          Accuracy: <strong>${fmtPct(s.accuracy)}</strong> ·
          Macro F1: <strong>${fmtPct(s.macro_f1)}</strong> ·
          FAR: <strong>${fmtPct(s.far)}</strong> ·
          MDR: <strong>${fmtPct(s.mdr)}</strong>
        </p>
        <p class="muted">Top Feature Importances: ${topFeats
          .map(([k, v]) => `${escapeHtml(k)} (${fmtPct(v)})`)
          .join(', ')}</p>
        ${
          s.detection_delays.length > 0
            ? `<table>
                <thead>
                  <tr>
                    <th>Fault Episode</th>
                    <th class="num">Onset Row</th>
                    <th>Scope</th>
                    <th class="num">ML Delay (steps)</th>
                    <th class="num">DCS Alarm Delay</th>
                    <th class="num">ML Lead-Time Gain</th>
                  </tr>
                </thead>
                <tbody>
                  ${s.detection_delays
                    .map(
                      (d) => `
                    <tr>
                      <td>${escapeHtml(d.fault_label)}</td>
                      <td class="num">${d.episode_start_idx}</td>
                      <td>${escapeHtml(d.evaluation_scope || 'test_only')}</td>
                      <td class="num">${d.ml_delay_steps ?? '—'}</td>
                      <td class="num">${d.alarm_delay_steps ?? '—'}</td>
                      <td class="num">${d.lead_time_advantage !== null && d.lead_time_advantage !== undefined ? `${d.lead_time_advantage > 0 ? '+' : ''}${d.lead_time_advantage}` : '—'}</td>
                    </tr>`
                    )
                    .join('')}
                </tbody>
              </table>`
            : ''
        }
      `);
    }

    if (data.noiseResult) {
      const n = data.noiseResult;
      blocks.push(`
        <h3>4.3 Sim-to-Real Instrument Noise Stress-Test (${n.noise_multiplier}× σ)</h3>
        <table>
          <thead>
            <tr>
              <th>Evaluation Regime</th>
              <th class="num">Accuracy</th>
              <th class="num">Macro F1</th>
              <th class="num">FAR</th>
              <th class="num">MDR</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Clean Model on Clean Test</td>
              <td class="num">${fmtPct(n.clean_on_clean.accuracy)}</td>
              <td class="num">${fmtPct(n.clean_on_clean.macro_f1)}</td>
              <td class="num">${fmtPct(n.clean_on_clean.far)}</td>
              <td class="num">${fmtPct(n.clean_on_clean.mdr)}</td>
            </tr>
            <tr>
              <td>Clean Model on Noisy Test (${n.noise_multiplier}× σ)</td>
              <td class="num">${fmtPct(n.clean_on_noisy.accuracy)}</td>
              <td class="num">${fmtPct(n.clean_on_noisy.macro_f1)}</td>
              <td class="num">${fmtPct(n.clean_on_noisy.far)}</td>
              <td class="num">${fmtPct(n.clean_on_noisy.mdr)}</td>
            </tr>
            <tr>
              <td>Noise-Augmented Model on Noisy Test</td>
              <td class="num">${fmtPct(n.augmented_on_noisy.accuracy)}</td>
              <td class="num">${fmtPct(n.augmented_on_noisy.macro_f1)}</td>
              <td class="num">${fmtPct(n.augmented_on_noisy.far)}</td>
              <td class="num">${fmtPct(n.augmented_on_noisy.mdr)}</td>
            </tr>
          </tbody>
        </table>
      `);
    }

    sections.push(`
      <section class="report-section">
        <h2>4. Fault Detection &amp; Diagnosis (FDD)</h2>
        ${blocks.join('')}
      </section>
    `);
  }

  // 5. SPC, Capability & Regression
  if (inc.spcCapability && (data.spcResult || data.capabilityResult || data.regressionResult)) {
    const blocks: string[] = [];

    if (data.spcResult) {
      const spc = data.spcResult as SpcExtended;
      blocks.push(`
        <h3>5.1 Statistical Process Control (${escapeHtml(spc.chart_type.toUpperCase())} — ${escapeHtml(spc.column)})</h3>
        <p class="summary-line">
          Samples: <strong>${spc.n_points}</strong> (baseline ${spc.baseline_count}) ·
          Mean: <strong>${fmtNum(spc.mean, 4)}</strong> ·
          σ_within: <strong>${fmtNum(spc.sigma_within, 4)}</strong> ·
          σ_overall: <strong>${fmtNum(spc.sigma_overall, 4)}</strong> ·
          Out-of-Control: <strong>${spc.ooc_count} (${fmtPct(spc.ooc_rate)})</strong>
          ${spc.acf1 !== undefined && Number.isFinite(spc.acf1) ? ` · Lag-1 ACF (r₁): <strong>${fmtNum(spc.acf1, 3)}</strong>` : ''}
        </p>
        ${spc.autocorrelation_warning ? `<p class="warn-box"><strong>Autocorrelation Warning:</strong> ${escapeHtml(spc.autocorrelation_warning)}</p>` : ''}
      `);
    }

    if (data.capabilityResult) {
      const cap = data.capabilityResult;
      blocks.push(`
        <h3>5.2 Process Capability &amp; Normality (${escapeHtml(cap.column)})</h3>
        <table>
          <thead>
            <tr>
              <th class="num">LSL</th>
              <th class="num">Target</th>
              <th class="num">USL</th>
              <th class="num">Cp</th>
              <th class="num">Cpk</th>
              <th class="num">Pp</th>
              <th class="num">Ppk</th>
              <th class="num">Cpm</th>
              <th class="num">Expected PPM</th>
              <th class="num">AD A² (p)</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td class="num">${fmtNum(cap.lsl, 3)}</td>
              <td class="num">${fmtNum(cap.target, 3)}</td>
              <td class="num">${fmtNum(cap.usl, 3)}</td>
              <td class="num">${fmtNum(cap.cp, 3)}</td>
              <td class="num"><strong>${fmtNum(cap.cpk, 3)}</strong></td>
              <td class="num">${fmtNum(cap.pp, 3)}</td>
              <td class="num">${fmtNum(cap.ppk, 3)}</td>
              <td class="num">${fmtNum(cap.cpm, 3)}</td>
              <td class="num">${fmtNum(cap.ppm_total_expected, 1)}</td>
              <td class="num">${fmtNum(cap.ad_statistic, 3)} (p=${fmtNum(cap.ad_pvalue, 4)})</td>
            </tr>
          </tbody>
        </table>
      `);
    }

    if (data.regressionResult) {
      const reg = data.regressionResult;
      blocks.push(`
        <h3>5.3 Multiple Linear Regression (${escapeHtml(reg.response_column)})</h3>
        <p class="summary-line">
          R²: <strong>${fmtNum(reg.r_squared, 4)}</strong> ·
          Adj R²: <strong>${fmtNum(reg.adj_r_squared, 4)}</strong> ·
          RMSE: <strong>${fmtNum(reg.rmse, 4)}</strong> ·
          F: <strong>${fmtNum(reg.f_stat, 2)}</strong> (p=${fmtNum(reg.f_pvalue, 5)})
        </p>
        <p class="mono small">${escapeHtml(reg.equation)}</p>
      `);
    }

    sections.push(`
      <section class="report-section">
        <h2>5. Statistical Process Control &amp; Capability</h2>
        ${blocks.join('')}
      </section>
    `);
  }

  // 6. DOE & RSM Optimization
  if (inc.doeRsm && (data.rsmResult || data.multiRsmResult)) {
    const blocks: string[] = [];

    if (data.multiRsmResult) {
      const mr = data.multiRsmResult;
      blocks.push(`
        <h3>6.1 Multi-Response Derringer–Suich Desirability Optimization</h3>
        <p class="summary-line">
          Status: <strong>${mr.feasible ? 'Feasible Sweet-Spot Found' : 'Infeasible Constraints (D = 0)'}</strong> ·
          Composite Desirability D: <strong>${fmtNum(mr.composite_desirability, 4)}</strong> ·
          Feasible Surface Fraction: <strong>${fmtPct(mr.feasible_fraction)}</strong>
        </p>
        ${mr.feasibility_message ? `<p class="warn-box">${escapeHtml(mr.feasibility_message)}</p>` : ''}
        <p class="summary-line">
          Optimal Setpoints: ${Object.entries(mr.optimal_natural)
            .map(([fid, val]) => {
              const fac = data.doeFactors.find((f) => f.id === fid);
              return `<strong>${escapeHtml(fac ? `${fac.name} (${fid})` : fid)} = ${fmtNum(val, 3)} ${escapeHtml(fac?.units || '')}</strong>`;
            })
            .join(' · ')}
        </p>
        <table>
          <thead>
            <tr>
              <th>Response</th>
              <th>Goal</th>
              <th class="num">Bounds [L, U]</th>
              <th class="num">Weight</th>
              <th class="num">R²</th>
              <th class="num">Pred R²</th>
              <th class="num">Predicted @ Opt (95% CI)</th>
              <th class="num">dᵢ</th>
            </tr>
          </thead>
          <tbody>
            ${mr.models
              .map(
                (m) => `
              <tr>
                <td>${escapeHtml(m.response_name)} ${m.units ? `(${escapeHtml(m.units)})` : ''}</td>
                <td>${escapeHtml(m.goal)}</td>
                <td class="num">[${fmtNum(m.lower, 2)}, ${fmtNum(m.upper, 2)}]</td>
                <td class="num">${fmtNum(m.weight, 2)}</td>
                <td class="num">${fmtNum(m.r_squared, 4)}</td>
                <td class="num">${fmtNum(m.pred_r_squared, 4)}</td>
                <td class="num"><strong>${fmtNum(m.predicted_at_optimum, 3)}</strong> [${fmtNum(m.ci_low_95, 2)}, ${fmtNum(m.ci_high_95, 2)}]</td>
                <td class="num">${fmtNum(m.individual_desirability, 4)}</td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      `);
    } else if (data.rsmResult) {
      const rsm = data.rsmResult as RsmExtended;
      blocks.push(`
        <h3>6.1 Single-Response RSM Model (${escapeHtml(rsm.response_name)} — ${escapeHtml(data.doeDesignType)})</h3>
        <p class="summary-line">
          Order: <strong>${escapeHtml(rsm.model_order)}</strong> ·
          R²: <strong>${fmtNum(rsm.r_squared, 4)}</strong> ·
          Adj R²: <strong>${fmtNum(rsm.adj_r_squared, 4)}</strong> ·
          PRESS Pred R²: <strong>${fmtNum(rsm.pred_r_squared, 4)}</strong> ·
          Lack-of-Fit p: <strong>${rsm.lack_of_fit_p !== null ? fmtNum(rsm.lack_of_fit_p, 4) : 'N/A'}</strong>
        </p>
        ${rsm.aliasing_note ? `<p class="warn-box"><strong>Design Aliasing &amp; Resolution Note:</strong> ${escapeHtml(rsm.aliasing_note)}</p>` : ''}
        <p class="summary-line">
          Optimal Predicted ${escapeHtml(rsm.response_name)}: <strong>${fmtNum(rsm.optimization.predicted_response, 3)}</strong>
          (95% CI [${fmtNum(rsm.optimization.ci_low_95, 3)}, ${fmtNum(rsm.optimization.ci_high_95, 3)}], D=${fmtNum(rsm.optimization.desirability, 3)})
        </p>
        <p class="mono small">${escapeHtml(rsm.coded_equation)}</p>
      `);
    }

    sections.push(`
      <section class="report-section">
        <h2>6. Design of Experiments (DOE) &amp; Response Surface Optimization</h2>
        ${blocks.join('')}
      </section>
    `);
  }

  // Optional Embedded Diagnostic Chart Snapshots
  const safeChartSnapshots = (config.chartSnapshots ?? [])
    .map((snap) => ({
      title: snap.title,
      safeUrl: sanitizeRasterDataUrl(snap.dataUrl),
    }))
    .filter((snap): snap is { title: string; safeUrl: string } => Boolean(snap.safeUrl));

  if (safeChartSnapshots.length > 0) {
    sections.push(`
      <section class="report-section">
        <h2>Diagnostic Chart Snapshots</h2>
        ${safeChartSnapshots
          .map(
            (snap) => `
          <div class="pid-frame">
            <div class="kpi-label" style="margin-bottom:6px;">${escapeHtml(snap.title)}</div>
            <img src="${snap.safeUrl}" alt="${escapeHtml(snap.title)}" />
          </div>`
          )
          .join('')}
      </section>
    `);
  }

  // 7. Methodology & Limitations Appendix
  if (inc.methodology) {
    sections.push(`
      <section class="report-section">
        <h2>7. Methodology, Numerical Validation &amp; Engineering Notes</h2>
        <ul class="notes-list">
          <li><strong>Numerical Engine Verification:</strong> All linear algebra (Jacobi eigendecomposition, Householder QR OLS, Gauss–Jordan inversion), probability distributions (Student-t, F, χ², Acklam Normal), PCA control limits (Hotelling's T² and Jackson–Mudholkar SPE), Alcala–Qin (2009) Reconstruction-Based Contributions (RBC), ASTM/Minitab SPC constants, Anderson–Darling normality, and Derringer–Suich desirability routines are verified against NIST StRD and SciPy/statsmodels reference benchmarks in <code>VALIDATION.md</code>.</li>
          <li><strong>Data Privacy &amp; Air-Gapped Execution:</strong> Generated locally by ProcSense Process Intelligence Workbench with zero outbound network requests and zero third-party telemetry.</li>
          <li><strong>Engineering Review Disclaimer:</strong> Statistical fault diagnoses, capability indices, and RSM optimal setpoints should be verified against plant interlocks, HAZOP limits, and physical operating envelopes before applying setpoint changes in production DCS control loops.</li>
        </ul>
      </section>
    `);
  }

  // 8. Engineering Provenance & Draft Review Sign-Off Block (Non-Part-11)
  const softwareVersion = config.softwareVersion || DEFAULT_SOFTWARE_VERSION;
  const fingerprint = computeReportFingerprint(config, data);
  sections.push(`
    <section class="report-section">
      <h2>8. Engineering Provenance &amp; Review Sign-Off</h2>
      <div class="meta-grid" style="margin-bottom:10px;">
        <div><strong>Software Build:</strong> <span class="mono">${escapeHtml(softwareVersion)}</span></div>
        <div><strong>Generated (UTC ISO-8601):</strong> <span class="mono">${escapeHtml(data.generatedAtIso)}</span></div>
        <div style="grid-column: 1 / -1;"><strong>Report Fingerprint (SHA-256):</strong> <span class="mono">${escapeHtml(fingerprint)}</span></div>
        <div style="grid-column: 1 / -1; font-size:11px; color:#64748b;"><em>Note: Draft engineering review record for internal/consultancy workflows. Not validated for 21 CFR Part 11 electronic signatures (requires enterprise ALCOA+ immutable audit log and PKI signing).</em></div>
      </div>
      <table>
        <thead>
          <tr>
            <th>Approval Role</th>
            <th>Name</th>
            <th>Date (UTC)</th>
            <th>Review Signature</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>Prepared By</strong></td>
            <td>${escapeHtml(config.preparedBy || '____________________________')}</td>
            <td class="mono">${escapeHtml(data.generatedAtIso.slice(0, 10))}</td>
            <td>____________________________</td>
          </tr>
          <tr>
            <td><strong>Process Reviewer</strong></td>
            <td>____________________________</td>
            <td>________________</td>
            <td>____________________________</td>
          </tr>
          <tr>
            <td><strong>QA Approval</strong></td>
            <td>____________________________</td>
            <td>________________</td>
            <td>____________________________</td>
          </tr>
        </tbody>
      </table>
    </section>
  `);

  const generatedDisplay = data.generatedAtIso.replace('T', ' ').slice(0, 19) + ' UTC';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(config.reportTitle)} — ProcSense Diagnostic Audit Report</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 32px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    color: #0f172a;
    background: #ffffff;
    font-size: 12px;
    line-height: 1.5;
  }
  .report-shell { max-width: 960px; margin: 0 auto; }
  .report-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 24px;
    border-bottom: 2px solid #0f172a;
    padding-bottom: 16px;
    margin-bottom: 24px;
  }
  .header-left { flex: 1; }
  .brand-kicker {
    font-size: 10px;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: #0369a1;
    font-weight: 700;
    margin-bottom: 4px;
  }
  h1 { margin: 0 0 8px 0; font-size: 22px; line-height: 1.2; color: #0f172a; }
  .meta-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4px 18px;
    font-size: 11px;
    color: #334155;
  }
  .meta-grid strong { color: #0f172a; }
  .logo-box img { max-height: 58px; max-width: 180px; object-fit: contain; }
  .report-section { margin-bottom: 24px; page-break-inside: avoid; }
  h2 {
    font-size: 14px;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: #0f172a;
    border-bottom: 1px solid #cbd5e1;
    padding-bottom: 4px;
    margin: 0 0 12px 0;
  }
  h3 { font-size: 12.5px; color: #1e293b; margin: 14px 0 6px 0; }
  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px;
  }
  .kpi-card {
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    padding: 10px 12px;
    background: #f8fafc;
  }
  .kpi-label { font-size: 10px; text-transform: uppercase; letter-spacing: 0.05em; color: #475569; font-weight: 600; }
  .kpi-value { font-size: 15px; font-weight: 700; color: #0f172a; margin: 3px 0; font-variant-numeric: tabular-nums; }
  .kpi-sub { font-size: 10.5px; color: #475569; }
  .pid-frame {
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    padding: 8px;
    margin-bottom: 12px;
    text-align: center;
    background: #f8fafc;
  }
  .pid-frame img { max-width: 100%; max-height: 360px; object-fit: contain; }
  table {
    width: 100%;
    border-collapse: collapse;
    margin: 8px 0 12px 0;
    font-size: 11px;
    font-variant-numeric: tabular-nums;
  }
  th, td {
    border: 1px solid #cbd5e1;
    padding: 5px 7px;
    text-align: left;
  }
  th { background: #f1f5f9; font-weight: 600; color: #0f172a; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
  .small { font-size: 10.5px; }
  .muted { color: #475569; margin: 4px 0 8px 0; }
  .summary-line { margin: 4px 0 8px 0; color: #1e293b; }
  .badge-warn {
    display: inline-block;
    padding: 1px 5px;
    border: 1px solid #b45309;
    color: #92400e;
    background: #fef3c7;
    border-radius: 3px;
    font-size: 9.5px;
    font-weight: 700;
  }
  .warn-box {
    border: 1px solid #d97706;
    background: #fffbeb;
    color: #92400e;
    padding: 8px 10px;
    border-radius: 4px;
    font-size: 11px;
  }
  .notes-list { margin: 6px 0; padding-left: 18px; color: #334155; }
  .notes-list li { margin-bottom: 6px; }
  .report-footer {
    margin-top: 28px;
    padding-top: 10px;
    border-top: 1px solid #cbd5e1;
    display: flex;
    justify-content: space-between;
    font-size: 10px;
    color: #64748b;
  }
  @media print {
    body { padding: 12px; }
    .report-section { page-break-inside: avoid; }
    @page { margin: 14mm; }
  }
</style>
</head>
<body>
  <div class="report-shell">
    <header class="report-header">
      <div class="header-left">
        <div class="brand-kicker">ProcSense · Process Intelligence Diagnostic Audit</div>
        <h1>${escapeHtml(config.reportTitle)}</h1>
        <div class="meta-grid">
          <div><strong>Client / Plant:</strong> ${escapeHtml(config.clientPlantName || '—')}</div>
          <div><strong>Unit / Area:</strong> ${escapeHtml(config.unitArea || '—')}</div>
          <div><strong>Prepared By:</strong> ${escapeHtml(config.preparedBy || '—')}</div>
          <div><strong>Revision:</strong> ${escapeHtml(config.revision || 'Rev 1.0')} · <strong>Generated:</strong> ${escapeHtml(generatedDisplay)}</div>
        </div>
      </div>
      ${safeLogo ? `<div class="logo-box"><img src="${safeLogo}" alt="Firm Logo" /></div>` : ''}
    </header>

    ${sections.join('\n')}

    <footer class="report-footer">
      <span>Generated offline by ProcSense Process Intelligence Workbench</span>
      <span>${escapeHtml(config.clientPlantName || 'Confidential Engineering Audit')} · ${escapeHtml(config.revision || 'Rev 1.0')}</span>
    </footer>
  </div>
</body>
</html>`;
}

/**
 * Generates and downloads a clean multi-page branded PDF using jsPDF.
 */
export async function exportAuditReportPdf(
  config: AuditReportConfig,
  data: AuditReportData
): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 15;
  const maxW = pageW - 2 * margin;
  let y = 16;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageH - 16) {
      doc.addPage();
      y = 18;
    }
  };

  const addSectionHeading = (title: string) => {
    ensureSpace(14);
    y += 4;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(title.toUpperCase(), margin, y);
    y += 2;
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.3);
    doc.line(margin, y, pageW - margin, y);
    y += 5;
  };

  const addBodyLines = (text: string, fontSize = 9, color: [number, number, number] = [30, 41, 59]) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(fontSize);
    doc.setTextColor(color[0], color[1], color[2]);
    const lines = doc.splitTextToSize(text, maxW) as string[];
    for (const line of lines) {
      ensureSpace(5);
      doc.text(line, margin, y);
      y += 4.3;
    }
  };

  const addTable = (headers: string[], rows: string[][], colWidths?: number[]) => {
    const nCols = headers.length;
    const widths = colWidths ?? headers.map(() => maxW / nCols);
    const lineH = 3.5;

    const wrapCells = (cells: string[], fontSize: number, bold: boolean): string[][] => {
      doc.setFont('helvetica', bold ? 'bold' : 'normal');
      doc.setFontSize(fontSize);
      return cells.map((cell, i) => {
        const text = String(cell ?? '—');
        const cellW = Math.max(8, widths[i] - 3);
        return doc.splitTextToSize(text, cellW) as string[];
      });
    };

    const drawHeader = () => {
      const wrapped = wrapCells(headers, 7.5, true);
      const maxLines = Math.max(1, ...wrapped.map((lines) => lines.length));
      const headerH = maxLines * lineH + 2.4;
      ensureSpace(headerH + 4);
      doc.setFillColor(241, 245, 249);
      doc.rect(margin, y - 3.6, maxW, headerH, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(15, 23, 42);
      let x = margin + 1.5;
      for (let i = 0; i < nCols; i++) {
        wrapped[i].forEach((ln, li) => {
          doc.text(ln, x, y + li * lineH);
        });
        x += widths[i];
      }
      y += headerH - 0.6;
    };

    drawHeader();

    for (const row of rows) {
      const wrapped = wrapCells(row, 7.5, false);
      const maxLines = Math.max(1, ...wrapped.map((lines) => lines.length));
      const rowH = maxLines * lineH + 2.2;
      if (y + rowH > pageH - 16) {
        doc.addPage();
        y = 18;
        drawHeader();
      }
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(30, 41, 59);
      let x = margin + 1.5;
      for (let i = 0; i < nCols; i++) {
        wrapped[i].forEach((ln, li) => {
          doc.text(ln, x, y + li * lineH);
        });
        x += widths[i];
      }
      doc.setDrawColor(226, 232, 240);
      doc.line(margin, y + rowH - 2.4, pageW - margin, y + rowH - 2.4);
      y += rowH;
    }
    y += 2;
  };

  // Header Banner
  const safeLogo = sanitizeRasterDataUrl(config.logoDataUrl);
  if (safeLogo) {
    try {
      const fmt = safeLogo.startsWith('data:image/png')
        ? 'PNG'
        : safeLogo.startsWith('data:image/webp')
          ? 'WEBP'
          : 'JPEG';
      doc.addImage(safeLogo, fmt, pageW - margin - 34, 12, 34, 14);
    } catch {
      // Ignore malformed image decoding errors safely
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(3, 105, 161);
  doc.text('PROCSENSE · PROCESS INTELLIGENCE DIAGNOSTIC AUDIT', margin, y);
  y += 6;

  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text(config.reportTitle || 'Process Diagnostic Audit Report', margin, y);
  y += 6;

  const genDisplay = data.generatedAtIso.replace('T', ' ').slice(0, 19) + ' UTC';
  addBodyLines(
    `Client / Plant: ${config.clientPlantName || '—'}   |   Unit / Area: ${config.unitArea || '—'}`,
    8.5,
    [51, 65, 85]
  );
  addBodyLines(
    `Prepared By: ${config.preparedBy || '—'}   |   Revision: ${config.revision || 'Rev 1.0'}   |   Generated: ${genDisplay}`,
    8.5,
    [51, 65, 85]
  );

  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.6);
  doc.line(margin, y + 1, pageW - margin, y + 1);
  y += 6;

  const inc = config.includeSections;

  if (inc.executiveSummary) {
    addSectionHeading('1. Executive Summary');
    const summaryRows: string[][] = [
      [
        'Flowsheet Topology',
        `${data.nodes.length} nodes, ${data.edges.length} connections, ${Object.keys(data.tagRegistry).length} tags`,
      ],
      [
        'Historian Dataset',
        data.dataset
          ? `${data.dataset.filename} (${data.dataset.rows.toLocaleString()} rows × ${data.dataset.cols} cols)`
          : 'Not loaded',
      ],
    ];
    if (data.pcaResult) {
      summaryRows.push([
        'PCA Multivariate FDD',
        `${data.pcaResult.n_components} PCs (${fmtPct(
          data.pcaResult.cumulative_variance[data.pcaResult.cumulative_variance.length - 1]
        )} var), T² UCL=${fmtNum(data.pcaResult.t2_limit, 2)}, SPE UCL=${fmtNum(data.pcaResult.spe_limit, 2)}`,
      ]);
    }
    if (data.supervisedResult) {
      summaryRows.push([
        'Supervised FDD',
        `${data.supervisedResult.model_type.toUpperCase()} — Acc ${fmtPct(data.supervisedResult.accuracy)}, F1 ${fmtPct(data.supervisedResult.macro_f1)}, FAR ${fmtPct(data.supervisedResult.far)}, MDR ${fmtPct(data.supervisedResult.mdr)}`,
      ]);
    }
    if (data.capabilityResult) {
      summaryRows.push([
        'Process Capability',
        `${data.capabilityResult.column}: Cp=${fmtNum(data.capabilityResult.cp, 3)}, Cpk=${fmtNum(data.capabilityResult.cpk, 3)}, Ppk=${fmtNum(data.capabilityResult.ppk, 3)}, AD p=${fmtNum(data.capabilityResult.ad_pvalue, 4)}`,
      ]);
    }
    if (data.multiRsmResult) {
      summaryRows.push([
        'Multi-Response DOE',
        data.multiRsmResult.feasible
          ? `Composite D=${fmtNum(data.multiRsmResult.composite_desirability, 4)} (${fmtPct(data.multiRsmResult.feasible_fraction)} sweet-spot)`
          : 'Infeasible constraints (D=0)',
      ]);
    } else if (data.rsmResult) {
      summaryRows.push([
        'RSM Optimization',
        `${data.rsmResult.response_name}: Opt=${fmtNum(data.rsmResult.optimization.predicted_response, 3)}, R²=${fmtNum(data.rsmResult.r_squared, 4)}, Pred R²=${fmtNum(data.rsmResult.pred_r_squared, 4)}`,
      ]);
    }
    addTable(['Metric Domain', 'Audit Finding'], summaryRows, [48, maxW - 48]);
  }

  if (inc.flowsheetRegistry) {
    addSectionHeading('2. Process Flowsheet & Tag / Alarm Registry');
    const safePid = sanitizeRasterDataUrl(config.pidImageDataUrl);
    if (safePid) {
      ensureSpace(64);
      try {
        doc.addImage(safePid, 'PNG', margin, y, maxW, 60);
        y += 64;
      } catch {
        // Ignore image failure safely
      }
    }
    const tags = Object.values(data.tagRegistry);
    addTable(
      ['Tag ID', 'Class', 'Mapped Col', 'Units', 'LO / HI', 'LOLO / HIHI'],
      tags.map((t) => [
        t.tagId,
        t.instrumentClass,
        t.mappedColumn || '—',
        t.units || '—',
        `${t.lo ?? '—'} / ${t.hi ?? '—'}`,
        `${t.lolo ?? '—'} / ${t.hihi ?? '—'}`,
      ]),
      [28, 18, 34, 20, 40, maxW - 140]
    );
  }

  if (inc.dataQuality && data.dataset) {
    addSectionHeading('3. Historian Data Quality & Profiling');
    const ds = data.dataset;
    addBodyLines(
      `File: ${ds.filename} | ${ds.rows.toLocaleString()} rows × ${ds.cols} cols | Sanitized SCADA bad-quality tokens: ${ds.bad_quality_total ?? 0} | Frozen sensors: ${(ds.frozen_columns ?? []).join(', ') || 'None'}`
    );
    addTable(
      ['Column', 'Type', 'Missing', 'BadQual', 'Mean', 'Std', 'Min / Max'],
      ds.columns.map((c) => [
        c.name,
        c.dtype,
        String(c.missing_count),
        String(c.bad_quality_count ?? 0),
        fmtNum(c.mean, 3),
        fmtNum(c.std, 3),
        `${fmtNum(c.min, 2)} / ${fmtNum(c.max, 2)}`,
      ]),
      [34, 18, 16, 18, 26, 26, maxW - 138]
    );
  }

  if (inc.fddDiagnostics && (data.pcaResult || data.plsResult || data.supervisedResult || data.noiseResult)) {
    addSectionHeading('4. Fault Detection & Diagnosis (FDD)');
    if (data.pcaResult) {
      const p = data.pcaResult;
      addBodyLines(
        `PCA Model: ${p.n_components} PCs explaining ${fmtPct(p.cumulative_variance[p.cumulative_variance.length - 1])} variance. T² UCL = ${fmtNum(p.t2_limit, 3)} (${p.t2_alarms.filter(Boolean).length} alarms), SPE UCL = ${fmtNum(p.spe_limit, 3)} (${p.spe_alarms.filter(Boolean).length} alarms).`
      );
    }
    if (data.plsResult) {
      const pls = data.plsResult as PlsExtended;
      const dmodxRate = computeDmodxExtrapolationRate(pls);
      addBodyLines(
        `NIPALS PLS1 Soft Sensor (${pls.target_column}): ${pls.n_components} LVs · R²(Cal)=${fmtPct(pls.r2_cal)} · Q²(Val)=${fmtPct(pls.q2_val)} · RMSEC/RMSEP=${fmtNum(pls.rmsec, 4)}/${fmtNum(pls.rmsep, 4)} · T² Extrap=${fmtPct(pls.extrapolation_rate_val)}${dmodxRate !== null ? ` · DModX Extrap=${fmtPct(dmodxRate)}` : ''}.`
      );
      addBodyLines(`PLS Equation: ${pls.equation_summary}`, 8);
    }
    if (data.supervisedResult) {
      const s = data.supervisedResult;
      addBodyLines(
        `Supervised ${s.model_description || s.model_type}: Accuracy=${fmtPct(s.accuracy)}, Macro F1=${fmtPct(s.macro_f1)}, FAR=${fmtPct(s.far)}, MDR=${fmtPct(s.mdr)} (${s.effective_split_mode || s.split_strategy}).`
      );
      if (s.detection_delays.length > 0) {
        addTable(
          ['Fault Label', 'Onset', 'Scope', 'ML Delay', 'Alarm Delay', 'Lead Gain'],
          s.detection_delays.map((d) => [
            d.fault_label,
            String(d.episode_start_idx),
            d.evaluation_scope || 'test_only',
            d.ml_delay_steps !== null && d.ml_delay_steps !== undefined ? String(d.ml_delay_steps) : '—',
            d.alarm_delay_steps !== null && d.alarm_delay_steps !== undefined ? String(d.alarm_delay_steps) : '—',
            d.lead_time_advantage !== null && d.lead_time_advantage !== undefined ? String(d.lead_time_advantage) : '—',
          ])
        );
      }
    }
    if (data.noiseResult) {
      const nr = data.noiseResult;
      addBodyLines(`Sim-to-Real Instrument Noise Stress-Test (${nr.noise_multiplier}× σ):`, 8.5);
      addTable(
        ['Evaluation Regime', 'Accuracy', 'Macro F1', 'FAR', 'MDR'],
        [
          [
            'Clean Model on Clean Test',
            fmtPct(nr.clean_on_clean.accuracy),
            fmtPct(nr.clean_on_clean.macro_f1),
            fmtPct(nr.clean_on_clean.far),
            fmtPct(nr.clean_on_clean.mdr),
          ],
          [
            `Clean Model on Noisy Test (${nr.noise_multiplier}× σ)`,
            fmtPct(nr.clean_on_noisy.accuracy),
            fmtPct(nr.clean_on_noisy.macro_f1),
            fmtPct(nr.clean_on_noisy.far),
            fmtPct(nr.clean_on_noisy.mdr),
          ],
          [
            'Noise-Augmented on Noisy Test',
            fmtPct(nr.augmented_on_noisy.accuracy),
            fmtPct(nr.augmented_on_noisy.macro_f1),
            fmtPct(nr.augmented_on_noisy.far),
            fmtPct(nr.augmented_on_noisy.mdr),
          ],
        ],
        [72, 27, 27, 27, maxW - 153]
      );
    }
  }

  if (inc.spcCapability && (data.spcResult || data.capabilityResult || data.regressionResult)) {
    addSectionHeading('5. Statistical Process Control & Capability');
    if (data.spcResult) {
      const spc = data.spcResult as SpcExtended;
      addBodyLines(
        `SPC ${spc.chart_type.toUpperCase()} (${spc.column}): Mean=${fmtNum(spc.mean, 4)}, σ_within=${fmtNum(spc.sigma_within, 4)}, OOC=${spc.ooc_count}/${spc.n_points} (${fmtPct(spc.ooc_rate)})${spc.acf1 !== undefined && Number.isFinite(spc.acf1) ? `, Lag-1 ACF=${fmtNum(spc.acf1, 3)}` : ''}.`
      );
      if (spc.autocorrelation_warning) {
        addBodyLines(`Autocorrelation Warning: ${spc.autocorrelation_warning}`, 8.5, [146, 64, 14]);
      }
    }
    if (data.capabilityResult) {
      const c = data.capabilityResult;
      addTable(
        ['Column', 'LSL / USL', 'Cp / Cpk', 'Pp / Ppk', 'Cpm', 'Exp. PPM', 'AD A² (p)'],
        [
          [
            c.column,
            `${fmtNum(c.lsl, 2)} / ${fmtNum(c.usl, 2)}`,
            `${fmtNum(c.cp, 3)} / ${fmtNum(c.cpk, 3)}`,
            `${fmtNum(c.pp, 3)} / ${fmtNum(c.ppk, 3)}`,
            fmtNum(c.cpm, 3),
            fmtNum(c.ppm_total_expected, 1),
            `${fmtNum(c.ad_statistic, 3)} (${fmtNum(c.ad_pvalue, 4)})`,
          ],
        ]
      );
    }
    if (data.regressionResult) {
      const reg = data.regressionResult;
      addBodyLines(
        `OLS Regression (${reg.response_column}): R²=${fmtNum(reg.r_squared, 4)}, Adj R²=${fmtNum(reg.adj_r_squared, 4)}, RMSE=${fmtNum(reg.rmse, 4)}, F=${fmtNum(reg.f_stat, 2)} (p=${fmtNum(reg.f_pvalue, 5)}).`
      );
      addBodyLines(`Equation: ${reg.equation}`, 8);
    }
  }

  if (inc.doeRsm && (data.rsmResult || data.multiRsmResult)) {
    addSectionHeading('6. DOE & Response Surface Optimization');
    if (data.multiRsmResult) {
      const mr = data.multiRsmResult;
      addBodyLines(
        `Multi-Response Composite Desirability D = ${fmtNum(mr.composite_desirability, 4)} (${mr.feasible ? 'Feasible' : 'Infeasible'}). Sweet-spot coverage: ${fmtPct(mr.feasible_fraction)}.`
      );
      if (mr.feasibility_message) addBodyLines(mr.feasibility_message, 8.5, [146, 64, 14]);
      addTable(
        ['Response', 'Goal', 'Bounds', 'R²', 'Pred R²', 'Opt (95% CI)', 'dᵢ'],
        mr.models.map((m) => [
          m.response_name,
          m.goal,
          `[${m.lower}, ${m.upper}]`,
          fmtNum(m.r_squared, 4),
          fmtNum(m.pred_r_squared, 4),
          `${fmtNum(m.predicted_at_optimum, 2)} [${fmtNum(m.ci_low_95, 1)}, ${fmtNum(m.ci_high_95, 1)}]`,
          fmtNum(m.individual_desirability, 3),
        ])
      );
    } else if (data.rsmResult) {
      const r = data.rsmResult as RsmExtended;
      addBodyLines(
        `RSM (${r.response_name}, ${r.model_order}): R²=${fmtNum(r.r_squared, 4)}, Pred R²=${fmtNum(r.pred_r_squared, 4)}, LOF p=${r.lack_of_fit_p !== null ? fmtNum(r.lack_of_fit_p, 4) : 'N/A'}, Optimal=${fmtNum(r.optimization.predicted_response, 3)} (D=${fmtNum(r.optimization.desirability, 3)}).`
      );
      if (r.aliasing_note) {
        addBodyLines(`Aliasing Note: ${r.aliasing_note}`, 8.5, [146, 64, 14]);
      }
      addBodyLines(`Coded Equation: ${r.coded_equation}`, 8);
    }
  }

  // Optional Embedded Diagnostic Chart Snapshots in PDF
  const pdfSnapshots = (config.chartSnapshots ?? [])
    .map((s) => ({ title: s.title, safeUrl: sanitizeRasterDataUrl(s.dataUrl) }))
    .filter((s): s is { title: string; safeUrl: string } => Boolean(s.safeUrl));

  if (pdfSnapshots.length > 0) {
    addSectionHeading('Diagnostic Chart Snapshots');
    for (const snap of pdfSnapshots) {
      ensureSpace(68);
      addBodyLines(snap.title, 8.5, [15, 23, 42]);
      try {
        const fmt = snap.safeUrl.startsWith('data:image/png')
          ? 'PNG'
          : snap.safeUrl.startsWith('data:image/webp')
            ? 'WEBP'
            : 'JPEG';
        doc.addImage(snap.safeUrl, fmt, margin, y, maxW, 58);
        y += 62;
      } catch {
        // Ignore malformed image decoding errors safely
      }
    }
  }

  if (inc.methodology) {
    addSectionHeading('7. Methodology & Validation Notes');
    addBodyLines(
      'All numerical routines (Jacobi eigendecomposition, Householder QR OLS, Hotelling T² / Jackson–Mudholkar SPE, Alcala–Qin contributions, ASTM SPC constants, Anderson–Darling normality, and Derringer–Suich desirability) are independently verified against NIST StRD & SciPy benchmarks in VALIDATION.md. Generated offline with zero outbound telemetry.',
      8.5,
      [71, 85, 105]
    );
  }

  // 8. Regulatory Provenance & Electronic Sign-Off Block
  addSectionHeading('8. Regulatory Provenance & Electronic Sign-Off');
  const pdfSoftwareVersion = config.softwareVersion || DEFAULT_SOFTWARE_VERSION;
  const pdfFingerprint = computeReportFingerprint(config, data);
  addBodyLines(
    `Software Build: ${pdfSoftwareVersion}   |   Generated (UTC ISO-8601): ${data.generatedAtIso}`,
    8,
    [51, 65, 85]
  );
  addBodyLines(`Report Fingerprint (SHA-256): ${pdfFingerprint}`, 7.5, [51, 65, 85]);
  addTable(
    ['Approval Role', 'Name', 'Date (UTC)', 'Signature / Electronic Approval'],
    [
      ['Prepared By', config.preparedBy || '________________', data.generatedAtIso.slice(0, 10), '______________________'],
      ['Process Reviewer', '________________', '____________', '______________________'],
      ['QA Approval', '________________', '____________', '______________________'],
    ],
    [36, 48, 30, maxW - 114]
  );

  // Page numbering footer ("Page X of Y")
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `ProcSense Diagnostic Audit · ${config.clientPlantName || 'Confidential'} · ${config.revision || 'Rev 1.0'}`,
      margin,
      pageH - 8
    );
    doc.text(`Page ${p} of ${totalPages}`, pageW - margin, pageH - 8, { align: 'right' });
  }

  const safeFile =
    (config.reportTitle || 'procsense_audit_report')
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .slice(0, 64) || 'procsense_audit_report';
  doc.save(`${safeFile}.pdf`);
}
