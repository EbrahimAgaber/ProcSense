import assert from 'node:assert/strict';
import test from 'node:test';
import { FlowsheetDynamicSimulator } from './distillationSimulator.ts';
import { LiveMonitorHub } from './liveMonitorService.ts';
import { createModelRegistry } from './modelRegistry.ts';

test('Phase D: FlowsheetDynamicSimulator generates coupled live ticks and fault responses for custom Aspen tags', () => {
  const sim = new FlowsheetDynamicSimulator([
    { tagId: 'TT-FEED', nominal: 120, units: '°C' },
    { tagId: 'PT-FEED', nominal: 5.0, units: 'bar' },
    { tagId: 'FT-FEED', nominal: 1000, units: 'kg/h' },
  ]);

  assert.equal(sim.kind, 'simulator_flowsheet');
  assert.equal(sim.getFault(), 'Normal');

  const t1 = sim.step();
  assert.equal(t1.fault, 'Normal');
  assert.ok(typeof t1.tags['TT-FEED'] === 'number');
  assert.ok(Math.abs((t1.tags['TT-FEED'] as number) - 120) < 10);
  assert.ok(Math.abs((t1.tags['FT-FEED'] as number) - 1000) < 80);

  // Inject Sensor_Drift on primary tag and advance 15 steps
  sim.setFault('Sensor_Drift');
  let last = t1;
  for (let i = 0; i < 15; i++) {
    last = sim.step();
  }
  assert.equal(last.fault, 'Sensor_Drift');
  assert.ok((last.tags['TT-FEED'] as number) > 130, 'Primary tag should drift upward under Sensor_Drift');

  // Inject Sensor_Freeze and confirm primary tag stays constant
  sim.setFault('Sensor_Freeze');
  const f1 = sim.step();
  const f2 = sim.step();
  assert.equal(f1.tags['TT-FEED'], f2.tags['TT-FEED']);
});

test('Phase D: LiveMonitorHub supports simulator_flowsheet and validates modbus_tcp config locally', async () => {
  const modelRegistry = createModelRegistry(':memory:');
  const liveHub = new LiveMonitorHub(modelRegistry, ':memory:');

  try {
    // Missing customTags should throw ValidationError
    await assert.rejects(
      () =>
        liveHub.createStream({
          sessionId: 'sess_phase_d',
          kind: 'simulator_flowsheet',
        }),
      /custom_tags/
    );

    // Valid Aspen flowsheet live twin stream
    const summary = await liveHub.createStream({
      sessionId: 'sess_phase_d',
      name: 'Live Twin: HDA Aspen Unit',
      kind: 'simulator_flowsheet',
      intervalMs: 1000,
      customTags: [
        { tagId: 'TT-RXOUT', nominal: 620, units: '°C' },
        { tagId: 'FT-FEED', nominal: 1500, units: 'kg/h' },
      ],
      alarmLimits: [
        { column: 'TT-RXOUT', tag_id: 'TT-RXOUT', lo: 550, hi: 680, lolo: null, hihi: null },
      ],
    });

    assert.equal(summary.kind, 'simulator_flowsheet');
    assert.ok(summary.sampleCount >= 1, 'Should emit immediate initial sample');
    assert.ok(summary.availableFaults.includes('Sensor_Drift'));

    // Missing modbusConfig should throw ValidationError
    await assert.rejects(
      () =>
        liveHub.createStream({
          sessionId: 'sess_phase_d',
          kind: 'modbus_tcp',
        }),
      /modbus_config/
    );
  } finally {
    liveHub.stopAll();
  }
});
