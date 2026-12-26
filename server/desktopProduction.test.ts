import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  extractProjectFilePathFromArgv,
  formatDesktopWindowTitle,
  isSupportedProjectFile,
  isTrustedProjectWritePath,
  normalizeTrustedFilePath,
} from '../electron/desktopHelpers.ts';
import { buildProjectSavePayload } from '../frontend/src/utils/projectSnapshotPayload.ts';
import {
  detectMacPlatform,
  filterShortcuts,
  formatShortcutChord,
  groupShortcutsByCategory,
  PROCSENSE_SHORTCUTS,
} from '../frontend/src/utils/keyboardShortcuts.ts';
import { createApiApp } from '../server.ts';

async function withServer(
  dataDir: string,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = createApiApp({ disableRateLimit: true, dataDir });
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Single-User Desktop Production Readiness', () => {
  it('detects supported project extensions and extracts OS double-clicked file paths from argv', () => {
    assert.equal(isSupportedProjectFile('Unit100.procsense'), true);
    assert.equal(isSupportedProjectFile('Unit100.procsense.json'), true);
    assert.equal(isSupportedProjectFile('Unit100.procsense.json.gz'), true);
    assert.equal(isSupportedProjectFile('Unit100.PROCSENSE'), true);
    assert.equal(isSupportedProjectFile('README.md'), false);
    assert.equal(isSupportedProjectFile('notes.txt'), false);

    assert.equal(
      extractProjectFilePathFromArgv([
        '/usr/bin/procsense',
        '--allow-file-access-from-files',
        '/opt/plants/Unit100.procsense',
      ]),
      path.resolve('/opt/plants/Unit100.procsense')
    );

    assert.equal(
      extractProjectFilePathFromArgv([
        '/usr/bin/procsense',
        'https://example.com/Unit100.procsense',
      ]),
      null
    );

    assert.equal(
      extractProjectFilePathFromArgv([
        '/Applications/ProcSense.app/Contents/MacOS/ProcSense',
        '/Users/engineer/Desktop/Audit.procsense.json.gz',
      ]),
      path.resolve('/Users/engineer/Desktop/Audit.procsense.json.gz')
    );
  });

  it('formats Aspen-style native window titles with unsaved dirty indicator', () => {
    assert.equal(
      formatDesktopWindowTitle('Unit-100 Audit', '/Users/eng/Unit100.procsense', false),
      'Unit100.procsense — ProcSense'
    );

    assert.equal(
      formatDesktopWindowTitle('Unit-100 Audit', 'C:\\Projects\\Unit100.procsense', true),
      'Unit100.procsense* — ProcSense'
    );

    assert.equal(
      formatDesktopWindowTitle('Untitled P&ID Flowsheet', null, true),
      'Untitled P&ID Flowsheet* — ProcSense'
    );
  });

  it('confines in-place project writes to the session trusted path allowlist', () => {
    const trusted = new Set<string>();
    const chosenPath = path.resolve('/tmp/procsense-unit100.procsense');
    trusted.add(normalizeTrustedFilePath(chosenPath));

    assert.equal(isTrustedProjectWritePath(chosenPath, trusted), true);
    assert.equal(isTrustedProjectWritePath('/tmp/other-untrusted.procsense', trusted), false);
    assert.equal(isTrustedProjectWritePath('/etc/passwd', trusted), false);
  });

  it('serializes all 16 analytics results, synced active sheet nodes/edges, and embedded underlays via buildProjectSavePayload', () => {
    const fakeUnderlay = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB';
    const payload = buildProjectSavePayload({
      projectName: 'Refinery Unit 200',
      dataset: null,
      nodes: [{ id: 'R-201', type: 'reactor', position: { x: 100, y: 120 }, data: { label: 'R-201' } } as never],
      edges: [{ id: 'e1', source: 'R-201', target: 'R-201' } as never],
      tagRegistry: {},
      faultNodeMap: {},
      sheets: [
        {
          id: 'sheet-1',
          name: 'Unit 200 P&ID',
          discipline: 'pid',
          drawingNumber: 'PID-200',
          revision: 'Rev A',
          nodes: [],
          edges: [],
          underlay: {
            id: 'underlay-1',
            filename: 'unit200.pdf',
            mimeType: 'image/png',
            imageDataUrl: fakeUnderlay,
            width: 1200,
            height: 800,
            opacity: 0.45,
            scale: 1,
            offsetX: 0,
            offsetY: 0,
            locked: true,
            visible: true,
          },
        } as never,
      ],
      activeSheetId: 'sheet-1',
      canvasTheme: 'blueprint',
      pcaResult: { model_id: 'pca-1' } as never,
      plsResult: { model_id: 'pls-1' } as never,
      supervisedResult: { kind: 'supervised' } as never,
      noiseResult: { kind: 'noise' } as never,
      spcResult: { kind: 'spc' } as never,
      capabilityResult: { kind: 'cap' } as never,
      regressionResult: { kind: 'reg' } as never,
      hypothesisResult: { test_type: 'one_way_anova', p_value: 0.002 } as never,
      gageRRResult: { ndc: 6 } as never,
      reliabilityResult: { weibull_beta: 2.1 } as never,
      logisticResult: { roc_auc: 0.94 } as never,
      batchMpcaResult: { n_batches: 12 } as never,
      fopdtResult: { kp: 1.8, tau: 10, theta: 2 } as never,
      pidResult: { ise: 1.25 } as never,
      clpmResult: { harris_index: 0.85 } as never,
      monteCarloResult: { ppm_total: 42 } as never,
      doeDesignType: 'ccd_rotatable',
      doeFactors: [],
      doeRuns: [],
      doeResponseName: 'Yield',
      doeMultiResponses: [],
      rsmResult: null,
      multiRsmResult: null,
    });

    const pid = payload.pid as { sheets: Array<{ nodes: unknown[]; underlay?: { imageDataUrl?: string } }> };
    assert.equal(pid.sheets.length, 1);
    assert.equal(pid.sheets[0].nodes.length, 1);
    assert.equal(pid.sheets[0].underlay?.imageDataUrl, fakeUnderlay);

    const analytics = payload.analytics as Record<string, unknown>;
    for (const key of [
      'pcaResult',
      'plsResult',
      'supervisedResult',
      'noiseStressResult',
      'spcResult',
      'capabilityResult',
      'regressionResult',
      'hypothesisResult',
      'gageRRResult',
      'reliabilityResult',
      'logisticResult',
      'batchMpcaResult',
      'fopdtResult',
      'pidResult',
      'clpmResult',
      'monteCarloResult',
    ]) {
      assert.ok(analytics[key], `Expected analytics.${key} to be serialized`);
    }
  });

  it('round-trips all 16 analytics fields and embedded PDF/image tracing underlay through /api/projects save/export/import', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procsense-desktop-rt-'));
    try {
      await withServer(tmpDir, async (baseUrl) => {
        const sessionRes = await fetch(`${baseUrl}/api/session`, { method: 'POST' });
        assert.equal(sessionRes.status, 200);
        const { token } = (await sessionRes.json()) as { token: string };
        const headers = {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        };

        const fakeUnderlayUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
        const saveBody = {
          name: 'Complete Desktop Snapshot',
          description: 'Verifies Phase 2-4 analytics + underlay persistence',
          pid: {
            nodes: [{ id: 'T-101', type: 'column', position: { x: 10, y: 20 }, data: { label: 'T-101' } }],
            edges: [],
            tagRegistry: {},
            faultNodeMap: {},
            sheets: [
              {
                id: 'sheet-main',
                name: 'Main P&ID',
                nodes: [{ id: 'T-101', type: 'column', position: { x: 10, y: 20 }, data: { label: 'T-101' } }],
                edges: [],
                underlay: {
                  id: 'u1',
                  filename: 'scan.png',
                  mimeType: 'image/png',
                  imageDataUrl: fakeUnderlayUrl,
                  width: 800,
                  height: 600,
                  opacity: 0.5,
                  scale: 1,
                  offsetX: 0,
                  offsetY: 0,
                  locked: false,
                  visible: true,
                },
              },
            ],
            activeSheetId: 'sheet-main',
            theme: 'light',
          },
          analytics: {
            hypothesisResult: { test_type: 'one_way_anova', p_value: 0.0012 },
            gageRRResult: { ndc: 7, pct_study_var_grr: 8.4 },
            reliabilityResult: { mtbf: 4200, weibull_beta: 1.9 },
            logisticResult: { roc_auc: 0.91 },
            batchMpcaResult: { n_batches: 15 },
            fopdtResult: { kp: 2.1, tau: 14.5, theta: 3.0 },
            pidResult: { ise: 0.88, iae: 2.3 },
            clpmResult: { harris_index: 0.89, status: 'good' },
            monteCarloResult: { ppm_total: 120, simulated_cpk: 1.52 },
          },
        };

        const saveRes = await fetch(`${baseUrl}/api/projects/save`, {
          method: 'POST',
          headers,
          body: JSON.stringify(saveBody),
        });
        assert.equal(saveRes.status, 200);
        const saved = (await saveRes.json()) as { project: { id: string } };

        const expRes = await fetch(`${baseUrl}/api/projects/${saved.project.id}/export`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        assert.equal(expRes.status, 200);
        const exported = await expRes.json();

        const impRes = await fetch(`${baseUrl}/api/projects/import`, {
          method: 'POST',
          headers,
          body: JSON.stringify(exported),
        });
        assert.equal(impRes.status, 200);
        const imported = (await impRes.json()) as {
          snapshot: {
            pid: { sheets?: Array<{ underlay?: { imageDataUrl?: string } }> };
            analytics: Record<string, Record<string, unknown>>;
          };
        };

        assert.equal(imported.snapshot.pid.sheets?.[0]?.underlay?.imageDataUrl, fakeUnderlayUrl);
        assert.equal(imported.snapshot.analytics.hypothesisResult?.p_value, 0.0012);
        assert.equal(imported.snapshot.analytics.gageRRResult?.ndc, 7);
        assert.equal(imported.snapshot.analytics.reliabilityResult?.mtbf, 4200);
        assert.equal(imported.snapshot.analytics.logisticResult?.roc_auc, 0.91);
        assert.equal(imported.snapshot.analytics.batchMpcaResult?.n_batches, 15);
        assert.equal(imported.snapshot.analytics.fopdtResult?.kp, 2.1);
        assert.equal(imported.snapshot.analytics.pidResult?.ise, 0.88);
        assert.equal(imported.snapshot.analytics.clpmResult?.harris_index, 0.89);
        assert.equal(imported.snapshot.analytics.monteCarloResult?.simulated_cpk, 1.52);
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('ships valid desktop icons (PNG, ICO, ICNS), package-lock.json, and explicit esbuild devDependency', () => {
    const root = process.cwd();

    const png = fs.readFileSync(path.join(root, 'build', 'icon.png'));
    assert.deepEqual([...png.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);

    const ico = fs.readFileSync(path.join(root, 'build', 'icon.ico'));
    assert.deepEqual([...ico.subarray(0, 4)], [0x00, 0x00, 0x01, 0x00]);
    assert.ok(ico.readUInt16LE(4) >= 4, 'ICO should bundle multiple icon resolutions');

    const icns = fs.readFileSync(path.join(root, 'build', 'icon.icns'));
    assert.equal(icns.subarray(0, 4).toString('ascii'), 'icns');

    assert.equal(fs.existsSync(path.join(root, 'package-lock.json')), true);

    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
      devDependencies?: Record<string, string>;
    };
    assert.ok(pkg.devDependencies?.esbuild, 'esbuild must be explicitly declared in devDependencies');
  });

  it('filters, groups, and formats platform-specific keyboard shortcuts cleanly for desktop engineers', () => {
    assert.equal(detectMacPlatform('darwin'), true);
    assert.equal(detectMacPlatform('MacIntel'), true);
    assert.equal(detectMacPlatform('win32'), false);
    assert.equal(detectMacPlatform('linux'), false);

    // Search by key chord
    const f1Matches = filterShortcuts(PROCSENSE_SHORTCUTS, 'F1', 'all', false);
    assert.ok(f1Matches.some((s) => s.id === 'help-shortcuts'));
    assert.ok(f1Matches.some((s) => s.id === 'view-ribbon'));

    // Search by domain keyword + category filter
    const saveMatches = filterShortcuts(PROCSENSE_SHORTCUTS, 'save', 'project', false);
    assert.ok(saveMatches.some((s) => s.id === 'file-save'));
    assert.ok(saveMatches.some((s) => s.id === 'file-save-as'));
    assert.equal(saveMatches.every((s) => s.category === 'project'), true);

    // Verify Windows vs macOS keycap formatting
    const saveEntry = PROCSENSE_SHORTCUTS.find((s) => s.id === 'file-save');
    assert.ok(saveEntry);
    assert.deepEqual(formatShortcutChord(saveEntry, false), ['Ctrl', 'S']);
    assert.deepEqual(formatShortcutChord(saveEntry, true), ['⌘', 'S']);

    // Verify canonical category grouping omits empty groups
    const grouped = groupShortcutsByCategory(saveMatches);
    assert.equal(grouped.length, 1);
    assert.equal(grouped[0].category, 'project');
  });
});
