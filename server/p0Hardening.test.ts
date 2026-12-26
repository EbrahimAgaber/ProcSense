import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import test from 'node:test';
import express from 'express';
import {
  assertAllowedModbusTarget,
  ModbusTcpTelemetryAdapter,
} from './otConnectors.ts';
import { createApiRouter } from './routes.ts';

test('P0-SSRF: assertAllowedModbusTarget blocks metadata/public hosts and enforces CLASSROOM_MODE & MODBUS_ALLOWED_HOSTS', () => {
  const prevAllowlist = process.env.MODBUS_ALLOWED_HOSTS;
  const prevClassroom = process.env.CLASSROOM_MODE;

  try {
    delete process.env.MODBUS_ALLOWED_HOSTS;
    delete process.env.CLASSROOM_MODE;

    // Default local workstation mode: loopback & RFC1918 allowed
    assert.doesNotThrow(() => assertAllowedModbusTarget('127.0.0.1', 502));
    assert.doesNotThrow(() => assertAllowedModbusTarget('localhost', 502));
    assert.doesNotThrow(() => assertAllowedModbusTarget('192.168.1.50', 502));
    assert.doesNotThrow(() => assertAllowedModbusTarget('10.10.0.5', 502));
    assert.doesNotThrow(() => assertAllowedModbusTarget('172.16.4.2', 502));

    // Cloud metadata, link-local, unspecified, and public hosts always blocked
    assert.throws(() => assertAllowedModbusTarget('169.254.169.254', 80), /blocked by security policy/);
    assert.throws(() => assertAllowedModbusTarget('metadata.google.internal', 80), /blocked by security policy/);
    assert.throws(() => assertAllowedModbusTarget('0.0.0.0', 502), /blocked by security policy/);
    assert.throws(() => assertAllowedModbusTarget('fe80::1', 502), /blocked by security policy/);
    assert.throws(() => assertAllowedModbusTarget('8.8.8.8', 502), /SSRF policy/);
    assert.throws(() => assertAllowedModbusTarget('example.com', 502), /SSRF policy/);

    // Classroom mode restricts to loopback only
    process.env.CLASSROOM_MODE = 'true';
    assert.doesNotThrow(() => assertAllowedModbusTarget('127.0.0.1', 502));
    assert.throws(() => assertAllowedModbusTarget('192.168.1.50', 502), /CLASSROOM_MODE/);

    // Explicit MODBUS_ALLOWED_HOSTS overrides default policy (CIDR + exact hostname)
    process.env.MODBUS_ALLOWED_HOSTS = '192.168.10.0/24, plc-unit1.local';
    assert.doesNotThrow(() => assertAllowedModbusTarget('192.168.10.42', 502));
    assert.doesNotThrow(() => assertAllowedModbusTarget('plc-unit1.local', 502));
    assert.throws(() => assertAllowedModbusTarget('192.168.11.1', 502), /MODBUS_ALLOWED_HOSTS/);
    assert.throws(() => assertAllowedModbusTarget('127.0.0.1', 502), /MODBUS_ALLOWED_HOSTS/);
    // Metadata remains unconditionally blocked even if allowlist is configured
    assert.throws(() => assertAllowedModbusTarget('169.254.169.254', 80), /blocked by security policy/);
  } finally {
    if (prevAllowlist === undefined) delete process.env.MODBUS_ALLOWED_HOSTS;
    else process.env.MODBUS_ALLOWED_HOSTS = prevAllowlist;
    if (prevClassroom === undefined) delete process.env.CLASSROOM_MODE;
    else process.env.CLASSROOM_MODE = prevClassroom;
  }
});

test('P0-ModbusPool: ModbusTcpTelemetryAdapter reuses a single persistent TCP socket across registers and polls', async () => {
  let connectionCount = 0;
  const mockPlc = net.createServer((socket) => {
    connectionCount++;
    socket.on('data', (req) => {
      // Respond to 12-byte Modbus FC03/FC04 requests on the persistent socket
      let offset = 0;
      while (offset + 12 <= req.length) {
        const txId = req.readUInt16BE(offset);
        const unitId = req.readUInt8(offset + 6);
        const fc = req.readUInt8(offset + 7);
        const startAddr = req.readUInt16BE(offset + 8);
        const resp = Buffer.alloc(11);
        resp.writeUInt16BE(txId, 0);
        resp.writeUInt16BE(0, 2);
        resp.writeUInt16BE(5, 4);
        resp.writeUInt8(unitId, 6);
        resp.writeUInt8(fc, 7);
        resp.writeUInt8(2, 8);
        resp.writeUInt16BE(startAddr === 0 ? 3500 : 1200, 9);
        socket.write(resp);
        offset += 12;
      }
    });
  });

  await new Promise<void>((resolve) => mockPlc.listen(0, '127.0.0.1', () => resolve()));
  const addr = mockPlc.address();
  assert.ok(addr && typeof addr === 'object');

  const samples: Array<Record<string, unknown>> = [];
  const adapter = new ModbusTcpTelemetryAdapter({
    host: '127.0.0.1',
    port: addr.port,
    pollIntervalMs: 250,
    timeoutMs: 1000,
    registers: [
      { tag: 'TT-101', address: 0, dataType: 'uint16', scale: 0.1 },
      { tag: 'PT-101', address: 1, dataType: 'uint16', scale: 0.01 },
    ],
  });

  try {
    adapter.start((s) => samples.push(s.tags));
    await new Promise((r) => setTimeout(r, 650));
    adapter.stop();

    assert.ok(samples.length >= 2, `Expected >= 2 polled samples, got ${samples.length}`);
    assert.equal(samples[0]['TT-101'], 350);
    assert.equal(samples[0]['PT-101'], 12);
    assert.equal(
      connectionCount,
      1,
      `Expected 1 persistent TCP connection reused across registers/polls, got ${connectionCount}`
    );
  } finally {
    adapter.stop();
    await new Promise<void>((resolve) => mockPlc.close(() => resolve()));
  }
});

test('P0-Session: POST /api/session renews existing valid Bearer sessionId and supports single-tenant persistence', async () => {
  const prevSingleTenant = process.env.PROCSENSE_SINGLE_TENANT;
  delete process.env.PROCSENSE_SINGLE_TENANT;

  const app = express();
  app.use(express.json());
  app.use('/api', createApiRouter({ disableRateLimit: true, dataDir: ':memory:' }));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const base = `http://127.0.0.1:${addr.port}/api`;

  try {
    // 1. Fresh multi-tenant session
    const r1 = await fetch(`${base}/session`, { method: 'POST' });
    const s1 = (await r1.json()) as { token: string; session_id: string; expires_at: number };
    assert.ok(s1.session_id.startsWith('sess_'));

    // 2. Renewing with valid Bearer token preserves the exact same session_id
    const r2 = await fetch(`${base}/session`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${s1.token}` },
    });
    const s2 = (await r2.json()) as { token: string; session_id: string; expires_at: number };
    assert.equal(s2.session_id, s1.session_id);
    assert.ok(s2.expires_at >= s1.expires_at);

    // 3. Invalid Bearer token issues a brand new isolated session_id
    const r3 = await fetch(`${base}/session`, {
      method: 'POST',
      headers: { Authorization: 'Bearer invalid.signature' },
    });
    const s3 = (await r3.json()) as { token: string; session_id: string };
    assert.notEqual(s3.session_id, s1.session_id);

    // 4. Single-tenant mode always maps to stable local workstation session
    process.env.PROCSENSE_SINGLE_TENANT = '1';
    const r4 = await fetch(`${base}/session`, { method: 'POST' });
    const s4 = (await r4.json()) as { session_id: string };
    assert.equal(s4.session_id, 'sess_local_workstation');
  } finally {
    if (prevSingleTenant === undefined) delete process.env.PROCSENSE_SINGLE_TENANT;
    else process.env.PROCSENSE_SINGLE_TENANT = prevSingleTenant;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Sprint2-Snapshot: POST /api/projects/save preserves createdAt on update and persists extended analytics', async () => {
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use('/api', createApiRouter({ disableRateLimit: true, dataDir: ':memory:' }));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const base = `http://127.0.0.1:${addr.port}/api`;

  try {
    const sessRes = await fetch(`${base}/session`, { method: 'POST' });
    const { token } = (await sessRes.json()) as { token: string };
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

    const firstSaveRes = await fetch(`${base}/projects/save`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        id: 'proj_audit_preserve',
        name: 'Audit Snapshot v1',
        pid: { nodes: [], edges: [], tagRegistry: {} },
        analytics: {
          fopdtResult: { kp: 1.8, tau: 10, theta: 2 },
          hypothesisResult: { test: 'welch_t', p_value: 0.012 },
        },
      }),
    });
    assert.equal(firstSaveRes.status, 200);
    const first = (await firstSaveRes.json()) as {
      project: { id: string; createdAt: string; updatedAt: string };
    };

    await new Promise((r) => setTimeout(r, 25));

    const secondSaveRes = await fetch(`${base}/projects/save`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        id: 'proj_audit_preserve',
        name: 'Audit Snapshot v2',
        pid: { nodes: [], edges: [], tagRegistry: {} },
        analytics: {
          fopdtResult: { kp: 1.8, tau: 10, theta: 2 },
          hypothesisResult: { test: 'welch_t', p_value: 0.012 },
          monteCarloResult: { draws: 10000, prob_in_spec: 0.94 },
        },
      }),
    });
    assert.equal(secondSaveRes.status, 200);
    const second = (await secondSaveRes.json()) as {
      project: { id: string; createdAt: string; updatedAt: string };
    };

    assert.equal(second.project.createdAt, first.project.createdAt, 'createdAt must be preserved on update');
    assert.notEqual(second.project.updatedAt, first.project.updatedAt, 'updatedAt must advance on update');

    const exportRes = await fetch(`${base}/projects/proj_audit_preserve/export`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(exportRes.status, 200);
    const exported = (await exportRes.json()) as {
      analytics: { fopdtResult?: { kp: number }; monteCarloResult?: { draws: number } };
    };
    assert.equal(exported.analytics.fopdtResult?.kp, 1.8);
    assert.equal(exported.analytics.monteCarloResult?.draws, 10000);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Sprint3-Workers: /doe/custom-optimal and /doe/monte-carlo execute cleanly in worker_threads', async () => {
  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use('/api', createApiRouter({ disableRateLimit: true, dataDir: ':memory:' }));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const base = `http://127.0.0.1:${addr.port}/api`;

  try {
    const sessRes = await fetch(`${base}/session`, { method: 'POST' });
    const { token } = (await sessRes.json()) as { token: string };
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

    const factors = [
      { id: 'A', name: 'Temp', low: 330, high: 370, units: 'K' },
      { id: 'B', name: 'Flow', low: 80, high: 120, units: 'L/min' },
    ];

    const optRes = await fetch(`${base}/doe/custom-optimal`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        factors,
        n_runs: 10,
        criterion: 'D',
        model_order: 'quadratic',
      }),
    });
    assert.equal(optRes.status, 200);
    const optJson = (await optRes.json()) as { runs: unknown[]; d_efficiency_pct: number };
    assert.equal(optJson.runs.length, 10);
    assert.ok(optJson.d_efficiency_pct > 0);

    const mcRes = await fetch(`${base}/doe/monte-carlo`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        factors,
        terms: [
          { term: 'Intercept', coef: 85 },
          { term: 'A', coef: 3.5 },
          { term: 'B', coef: -1.2 },
        ],
        rmse: 0.45,
        nominal_natural: { A: 350, B: 100 },
        factor_noise_std_natural: { A: 1.5, B: 2.0 },
        lsl: 78,
        usl: 92,
        n_samples: 2000,
      }),
    });
    assert.equal(mcRes.status, 200);
    const mcJson = (await mcRes.json()) as { n_samples: number; defect_rate_pct: number };
    assert.equal(mcJson.n_samples, 2000);
    assert.ok(mcJson.defect_rate_pct >= 0 && mcJson.defect_rate_pct <= 100);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
