import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import test from 'node:test';
import express from 'express';
import { computeAlarmRationalization } from './alarmAnalyticsService.ts';
import {
  assessControlLoopPerformance,
  identifyFopdtModel,
  simulatePidClosedLoop,
} from './controlLoopService.ts';
import { SeededRandom } from './mathStats.ts';
import {
  decodeModbusRegisterValue,
  parseModbusReadResponse,
  readModbusRegistersOnce,
} from './otConnectors.ts';
import { createApiRouter } from './routes.ts';
import type { TabularDataset } from './types.ts';

test('Phase 3A: FOPDT step-test identification recovers true Kp, tau, theta and produces SIMC/Lambda/Cohen-Coon tunings', () => {
  const trueKp = 2.0;
  const trueTau = 10.0;
  const trueTheta = 3.0;
  const dt = 1.0;
  const n = 90;
  const delaySteps = Math.round(trueTheta / dt);
  const alpha = Math.exp(-dt / trueTau);

  const mv: number[] = [];
  const pv: number[] = [];
  let y = 50;
  for (let i = 0; i < n; i++) {
    const u = i >= 10 ? 20 : 10; // delta_mv = +10
    mv.push(u);
    pv.push(y);
    const uDelayed = i - delaySteps >= 0 ? mv[i - delaySteps] - 10 : 0;
    y = alpha * y + (1 - alpha) * (50 + trueKp * uDelayed);
  }
  const table: TabularDataset = {
    columns: ['t', 'op', 'pv'],
    rows: mv.map((u, i) => ({ t: i * dt, op: u, pv: Number(pv[i].toFixed(4)) })),
  };

  const res = identifyFopdtModel(table, {
    mv_column: 'op',
    pv_column: 'pv',
    time_column: 't',
  });

  assert.ok(Math.abs(res.kp - trueKp) < 0.15, `Expected Kp≈2.0, got ${res.kp}`);
  assert.ok(Math.abs(res.tau - trueTau) < 1.5, `Expected tau≈10.0, got ${res.tau}`);
  assert.ok(Math.abs(res.theta - trueTheta) <= 1.0, `Expected theta≈3.0, got ${res.theta}`);
  assert.ok(res.r_squared > 0.99);
  assert.ok(res.tuning_rules.length >= 4);
});

test('Phase 3A: Closed-Loop PID Simulator achieves stable setpoint tracking and computes positive Bode stability margins', () => {
  const sim = simulatePidClosedLoop({
    kp: 1.5,
    tau: 10,
    theta: 2,
    kc: 1.66, // SIMC PI
    tau_i: 10,
    tau_d: 0,
    sp_step: 1.0,
    disturbance_step: -0.3,
    sim_duration: 80,
  });

  assert.equal(sim.metrics.stable, true);
  assert.ok(Math.abs(sim.metrics.steady_state_error) < 0.08);
  assert.ok(sim.bode.gain_margin_db !== null && sim.bode.gain_margin_db > 4, `GM=${sim.bode.gain_margin_db}`);
  assert.ok(sim.bode.phase_margin_deg !== null && sim.bode.phase_margin_deg > 35, `PM=${sim.bode.phase_margin_deg}`);
});

test('Phase 3A: CLPM detects sustained oscillation and OP saturation cleanly', () => {
  const rng = new SeededRandom(88);
  // Oscillatory PV around SP=100 with period = 12 samples
  const oscRows = Array.from({ length: 120 }, (_, i) => ({
    pv: Number((100 + 6 * Math.sin((2 * Math.PI * i) / 12) + rng.normal(0, 0.2)).toFixed(3)),
    sp: 100,
    op: Number((50 + 20 * Math.cos((2 * Math.PI * i) / 12)).toFixed(3)),
  }));
  const oscRes = assessControlLoopPerformance(
    { columns: ['pv', 'sp', 'op'], rows: oscRows },
    { pv_column: 'pv', sp_column: 'sp', op_column: 'op' }
  );
  assert.ok(oscRes.oscillation_index > 0.5, `oscIndex=${oscRes.oscillation_index}`);
  assert.ok(oscRes.dominant_period_samples !== null && Math.abs(oscRes.dominant_period_samples - 12) <= 2);

  // Saturated OP pinned at 100%
  const satRows = Array.from({ length: 60 }, (_, i) => ({
    pv: 92 + rng.normal(0, 0.2),
    sp: 100,
    op: i > 5 ? 100 : 80,
  }));
  const satRes = assessControlLoopPerformance(
    { columns: ['pv', 'sp', 'op'], rows: satRows },
    { pv_column: 'pv', sp_column: 'sp', op_column: 'op', op_min: 0, op_max: 100 }
  );
  assert.equal(satRes.verdict, 'Valve Saturated / Windup');
  assert.ok((satRes.op_saturation_pct ?? 0) > 80);
});

test('Phase 3B: ISA-18.2 Alarm Rationalization detects flood episodes, chattering tags, and bad actors', () => {
  const baseMs = Date.parse('2026-12-25T10:00:00Z');
  const journal = [];
  // 14 rapid alarms in 40 seconds on TT-101 (both flood > 10/10min and chattering >= 3/60s)
  for (let i = 0; i < 14; i++) {
    journal.push({
      timestamp: new Date(baseMs + i * 3000).toISOString(),
      tagId: i < 11 ? 'TT-101' : 'PT-101',
    });
  }
  const report = computeAlarmRationalization(journal, [], { nowMs: baseMs + 600_000 });
  assert.equal(report.total_events, 14);
  assert.ok(report.flood_episodes >= 1, 'Expected >= 1 alarm flood episode');
  assert.ok(report.chattering_tags.includes('TT-101'), 'Expected TT-101 flagged as chattering');
  assert.equal(report.top_bad_actors[0].tagId, 'TT-101');
  assert.equal(report.eemua_191_grade, 'Overloaded');
});

test('Phase 3C: Native Node.js Modbus TCP read-only client decodes IEEE-754 float32 registers from local TCP server', async () => {
  // Spin up an in-process mock Modbus TCP server responding to FC 03 with float32 = 345.25
  const floatBuf = Buffer.alloc(4);
  floatBuf.writeFloatBE(345.25, 0);

  const mockPlc = net.createServer((socket) => {
    socket.on('data', (req) => {
      const txId = req.readUInt16BE(0);
      const unitId = req.readUInt8(6);
      const fc = req.readUInt8(7);
      const resp = Buffer.alloc(9 + 4);
      resp.writeUInt16BE(txId, 0);
      resp.writeUInt16BE(0, 2);
      resp.writeUInt16BE(7, 4); // unitId + fc + byteCount + 4 data bytes
      resp.writeUInt8(unitId, 6);
      resp.writeUInt8(fc, 7);
      resp.writeUInt8(4, 8);
      floatBuf.copy(resp, 9);
      socket.write(resp);
    });
  });

  await new Promise<void>((resolve) => mockPlc.listen(0, '127.0.0.1', () => resolve()));
  const addr = mockPlc.address();
  assert.ok(addr && typeof addr === 'object');

  try {
    const words = await readModbusRegistersOnce('127.0.0.1', addr.port, 1, 3, 100, 2, 1500, 42);
    assert.equal(words.length, 2);
    const val = decodeModbusRegisterValue(words, 'float32', 1, 0);
    assert.ok(Math.abs(val - 345.25) < 1e-3, `Expected 345.25, got ${val}`);

    // Verify exception frame rejection
    const excFrame = Buffer.from([0, 1, 0, 0, 0, 3, 1, 0x83, 0x02]);
    assert.throws(() => parseModbusReadResponse(excFrame, 1), /Modbus exception/);
  } finally {
    await new Promise<void>((resolve) => mockPlc.close(() => resolve()));
  }
});

test('Phase 3 HTTP E2E: /control/pid-simulate and /live/streams/:id/alarm-rationalization return 200', async () => {
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/api', createApiRouter({ disableRateLimit: true }));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const base = `http://127.0.0.1:${addr.port}/api`;

  try {
    const sessRes = await fetch(`${base}/session`, { method: 'POST' });
    const { token } = (await sessRes.json()) as { token: string };
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

    const simRes = await fetch(`${base}/control/pid-simulate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ kp: 1.8, tau: 12, theta: 2, kc: 1.5, tau_i: 12 }),
    });
    assert.equal(simRes.status, 200);
    const simJson = (await simRes.json()) as { metrics: { stable: boolean } };
    assert.equal(simJson.metrics.stable, true);

    // Create a live stream and query ISA-18.2 alarm rationalization
    const stRes = await fetch(`${base}/live/streams`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ kind: 'http_push', name: 'OT Test Stream' }),
    });
    assert.equal(stRes.status, 200);
    const { stream } = (await stRes.json()) as { stream: { streamId: string } };

    const ratRes = await fetch(`${base}/live/streams/${stream.streamId}/alarm-rationalization`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(ratRes.status, 200);
    const ratJson = (await ratRes.json()) as { eemua_191_grade: string };
    assert.ok(Boolean(ratJson.eemua_191_grade));

    await fetch(`${base}/live/streams/${stream.streamId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
