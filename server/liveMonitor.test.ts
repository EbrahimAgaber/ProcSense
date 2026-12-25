import assert from 'node:assert/strict';
import test from 'node:test';
import { startApiServer } from '../server.ts';
import {
  BinaryDistillationSimulator,
  ExothermicCstrLiveSimulator,
} from './distillationSimulator.ts';

test('Phase 3: BinaryDistillationSimulator models normal steady state, Column_Flooding, and Tray_Sensor_Freeze', () => {
  const sim = new BinaryDistillationSimulator(42);
  let normalDpSum = 0;
  let normalPuritySum = 0;
  for (let i = 0; i < 15; i++) {
    const s = sim.step();
    normalDpSum += Number(s.tags['PT-201']);
    normalPuritySum += Number(s.tags['AT-201']);
  }
  const normalDp = normalDpSum / 15;
  const normalPurity = normalPuritySum / 15;
  assert.ok(normalDp > 15 && normalDp < 30, `Expected steady ΔP near 22 kPa, got ${normalDp}`);
  assert.ok(normalPurity > 95, `Expected steady distillate purity >95%, got ${normalPurity}`);

  // Inject Column_Flooding -> ΔP should surge and purity should drop
  sim.setFault('Column_Flooding');
  let floodedSample = sim.step();
  for (let i = 0; i < 25; i++) floodedSample = sim.step();
  assert.ok(
    Number(floodedSample.tags['PT-201']) > normalDp + 10,
    `Expected flooding ΔP surge, got ${floodedSample.tags['PT-201']} vs normal ${normalDp}`
  );
  assert.ok(
    Number(floodedSample.tags['AT-201']) < normalPurity - 2,
    `Expected distillate purity degradation under flooding, got ${floodedSample.tags['AT-201']}`
  );

  // Inject Tray_Sensor_Freeze -> TT-202 must stay flat across consecutive steps
  sim.setFault('Tray_Sensor_Freeze');
  const freezeVals = new Set<number>();
  for (let i = 0; i < 6; i++) {
    freezeVals.add(Number(sim.step().tags['TT-202']));
  }
  assert.equal(freezeVals.size, 1, 'Expected TT-202 to flatline identically during Tray_Sensor_Freeze');
});

test('Phase 3: ExothermicCstrLiveSimulator responds to Cooling_Valve_Stuck with reactor heating', () => {
  const sim = new ExothermicCstrLiveSimulator(101);
  let normalTempSum = 0;
  for (let i = 0; i < 10; i++) normalTempSum += Number(sim.step().tags['TT-101']);
  const normalTemp = normalTempSum / 10;
  assert.ok(normalTemp > 345 && normalTemp < 355);

  sim.setFault('Cooling_Valve_Stuck');
  let faultTick = sim.step();
  for (let i = 0; i < 20; i++) faultTick = sim.step();
  assert.ok(
    Number(faultTick.tags['TT-101']) > normalTemp + 8,
    `Expected TT-101 rise under Cooling_Valve_Stuck, got ${faultTick.tags['TT-101']}`
  );
  assert.ok(
    Number(faultTick.tags['TC-101.OP']) > 75,
    `Expected direct-acting PI controller TC-101.OP to wind up (>75%) during Cooling_Valve_Stuck, got ${faultTick.tags['TC-101.OP']}`
  );
  assert.ok(
    Number(faultTick.tags['FT-102']) < 65,
    `Expected stuck coolant flow FT-102 to stay low (<65) despite high TC-101.OP, got ${faultTick.tags['FT-102']}`
  );
});

test('Phase 3: Live HTTP Push, X-Stream-Key auth, SSE delivery, online PCA scoring, ISA-18.2 alarms & Snapshot-to-Worksheet', async () => {
  const srv = await startApiServer({
    port: 0,
    host: '127.0.0.1',
    serveStaticDist: false,
    disableRateLimit: true,
    dataDir: ':memory:',
  });

  let streamId: string | null = null;
  const sseAbort = new AbortController();

  try {
    // 1. Acquire session token
    const sessRes = await fetch(`${srv.url}/api/session`, { method: 'POST' });
    assert.equal(sessRes.status, 200);
    const { token } = (await sessRes.json()) as { token: string };
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    // 2. Fit & save a PCA model on a quick uploaded normal dataset so we can test online live PCA scoring
    const csvLines = ['time,PT-201,TT-201,AT-201'];
    for (let i = 0; i < 40; i++) {
      csvLines.push(
        `${i},${(22 + Math.sin(i * 0.3) * 0.6).toFixed(3)},${(68.5 + Math.cos(i * 0.2) * 0.4).toFixed(3)},${(98.3 + Math.sin(i * 0.5) * 0.2).toFixed(3)}`
      );
    }
    const form = new FormData();
    form.append('file', new Blob([csvLines.join('\n')], { type: 'text/csv' }), 'col_baseline.csv');
    const upRes = await fetch(`${srv.url}/api/data/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    assert.equal(upRes.status, 200);
    const upJson = (await upRes.json()) as { dataset_id: string };

    const pcaRes = await fetch(`${srv.url}/api/fdd/pca`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        dataset_id: upJson.dataset_id,
        feature_columns: ['PT-201', 'TT-201', 'AT-201'],
        n_components: 2,
      }),
    });
    assert.equal(pcaRes.status, 200);
    const pcaJson = (await pcaRes.json()) as { model_id: string };

    const saveModelRes = await fetch(`${srv.url}/api/fdd/models`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'T-201 Online PCA Guard',
        pca_model_id: pcaJson.model_id,
      }),
    });
    assert.equal(saveModelRes.status, 200);
    const savedModel = (await saveModelRes.json()) as { model: { id: string } };

    // 3. Create an HTTP Push live stream with ISA-18.2 alarm limits & bound PCA model
    const createRes = await fetch(`${srv.url}/api/live/streams`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Column T-201 Push Bridge',
        kind: 'http_push',
        pca_model_id: savedModel.model.id,
        alarm_limits: [
          { column: 'PT-201', tag_id: 'PT-201', lo: 15, hi: 30, lolo: 10, hihi: 38 },
          { column: 'TT-201', tag_id: 'TT-201', lo: 60, hi: 75, lolo: 55, hihi: 82 },
        ],
      }),
    });
    assert.equal(createRes.status, 200);
    const { stream } = (await createRes.json()) as {
      stream: { streamId: string; streamKey: string };
    };
    streamId = stream.streamId;

    // 4. Reject invalid X-Stream-Key with 401
    const badPush = await fetch(`${srv.url}/api/live/streams/${streamId}/ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Stream-Key': 'psk_wrong_key',
      },
      body: JSON.stringify({ tags: { 'PT-201': 22.1, 'TT-201': 68.5, 'AT-201': 98.3 } }),
    });
    assert.equal(badPush.status, 401);

    // 5. Open SSE subscription via ?token= query param (same path EventSource uses in browsers)
    const sseRes = await fetch(
      `${srv.url}/api/live/streams/${streamId}/events?token=${encodeURIComponent(token)}`,
      { signal: sseAbort.signal }
    );
    assert.equal(sseRes.status, 200);
    assert.ok(sseRes.headers.get('content-type')?.includes('text/event-stream'));

    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    let sseBuf = '';
    const receivedEvents: Array<{ event: string; data: unknown }> = [];

    const readUntil = async (predicate: () => boolean, timeoutMs = 4000) => {
      const deadline = Date.now() + timeoutMs;
      while (!predicate() && Date.now() < deadline) {
        const chunk = await reader.read();
        if (chunk.done) break;
        sseBuf += decoder.decode(chunk.value, { stream: true });
        let sepIdx: number;
        while ((sepIdx = sseBuf.indexOf('\n\n')) !== -1) {
          const frame = sseBuf.slice(0, sepIdx);
          sseBuf = sseBuf.slice(sepIdx + 2);
          let evName = 'message';
          let dataStr = '';
          for (const line of frame.split('\n')) {
            if (line.startsWith('event:')) evName = line.slice(6).trim();
            if (line.startsWith('data:')) dataStr += line.slice(5).trim();
          }
          if (dataStr) {
            receivedEvents.push({ event: evName, data: JSON.parse(dataStr) });
          }
        }
      }
    };

    // Read initial 'init' frame
    await readUntil(() => receivedEvents.some((e) => e.event === 'init'));
    assert.ok(receivedEvents.some((e) => e.event === 'init'));

    // 6. Push a normal sample + an anomalous flooding spike via X-Stream-Key
    const pushOk = await fetch(`${srv.url}/api/live/streams/${streamId}/ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Stream-Key': stream.streamKey,
      },
      body: JSON.stringify({
        samples: [
          { tags: { 'PT-201': 22.4, 'TT-201': 68.5, 'AT-201': 98.3 } },
          { tags: { 'PT-201': 42.5, 'TT-201': 79.0, 'AT-201': 91.0 } },
        ],
      }),
    });
    assert.equal(pushOk.status, 200);
    const pushJson = (await pushOk.json()) as {
      accepted: number;
      latest: {
        score: { pca?: { isAlarmed: boolean; topSensor: string | null; t2: number } } | null;
        activeAlarms: Array<{ tagId: string; severity: string; state: string }>;
      };
    };
    assert.equal(pushJson.accepted, 2);
    assert.ok(pushJson.latest.score?.pca, 'Expected online PCA score on pushed live tick');
    assert.equal(pushJson.latest.score?.pca?.isAlarmed, true, 'Anomalous spike must trigger online PCA alarm');

    const ptAlarm = pushJson.latest.activeAlarms.find((a) => a.tagId === 'PT-201');
    assert.ok(ptAlarm, 'PT-201 should trigger active alarm');
    assert.equal(ptAlarm.severity, 'hihi');
    assert.equal(ptAlarm.state, 'UNACK_ALARM');

    // Confirm SSE client received both tick frames
    await readUntil(() => receivedEvents.filter((e) => e.event === 'tick').length >= 2);
    assert.ok(receivedEvents.filter((e) => e.event === 'tick').length >= 2);

    // 7. Acknowledge & Shelve ISA-18.2 alarm
    const ackRes = await fetch(`${srv.url}/api/live/streams/${streamId}/alarms/ack`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ tag_id: 'PT-201' }),
    });
    assert.equal(ackRes.status, 200);
    const ackJson = (await ackRes.json()) as {
      active_alarms: Array<{ tagId: string; state: string; shelvedUntil: string | null }>;
    };
    assert.equal(ackJson.active_alarms.find((a) => a.tagId === 'PT-201')?.state, 'ACK_ALARM');

    const shelveRes = await fetch(`${srv.url}/api/live/streams/${streamId}/alarms/shelve`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ tag_id: 'PT-201', minutes: 15 }),
    });
    assert.equal(shelveRes.status, 200);
    const shelveJson = (await shelveRes.json()) as {
      active_alarms: Array<{ tagId: string; shelvedUntil: string | null }>;
    };
    assert.ok(shelveJson.active_alarms.find((a) => a.tagId === 'PT-201')?.shelvedUntil);

    // 8. Push 8 identical readings on TT-201 -> frozen-sensor alarm triggers
    const frozenSamples = Array.from({ length: 8 }, () => ({
      tags: { 'PT-201': 22.0, 'TT-201': 68.5, 'AT-201': 98.3 },
    }));
    const frozenPush = await fetch(`${srv.url}/api/live/streams/${streamId}/ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Stream-Key': stream.streamKey,
      },
      body: JSON.stringify({ samples: frozenSamples }),
    });
    assert.equal(frozenPush.status, 200);
    const frozenJson = (await frozenPush.json()) as {
      latest: { activeAlarms: Array<{ tagId: string; severity: string }> };
    };
    assert.equal(
      frozenJson.latest.activeAlarms.find((a) => a.tagId === 'TT-201')?.severity,
      'frozen',
      '8 consecutive identical readings must trigger frozen-sensor alarm'
    );

    // 9. Snapshot live buffer -> Worksheet dataset
    const snapRes = await fetch(`${srv.url}/api/live/streams/${streamId}/snapshot`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(snapRes.status, 200);
    const snapJson = (await snapRes.json()) as {
      dataset_info: { dataset_id: string; rows: number };
      rows: Record<string, unknown>[];
    };
    assert.equal(snapJson.dataset_info.rows, 10);
    assert.equal(snapJson.rows.length, 10);
  } finally {
    sseAbort.abort();
    if (streamId) {
      // Stop & delete stream cleanly
      const sRes = await fetch(`${srv.url}/api/session`, { method: 'POST' }).catch(() => null);
      if (sRes?.ok) {
        const { token } = (await sRes.json()) as { token: string };
        await fetch(`${srv.url}/api/live/streams/${streamId}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        }).catch(() => {});
      }
    }
    await srv.close();
  }
});

test('Phase 3: Disk-backed live stream writes NDJSON asynchronously and cleans up file on DELETE', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'procsense-live-ndjson-'));
  const srv = await startApiServer({
    port: 0,
    host: '127.0.0.1',
    serveStaticDist: false,
    disableRateLimit: true,
    dataDir: tmpDir,
  });

  try {
    const sessRes = await fetch(`${srv.url}/api/session`, { method: 'POST' });
    const { token } = (await sessRes.json()) as { token: string };
    const authHeaders = {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    const createRes = await fetch(`${srv.url}/api/live/streams`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: 'Disk Cleanup Test', kind: 'http_push' }),
    });
    assert.equal(createRes.status, 200);
    const { stream } = (await createRes.json()) as {
      stream: { streamId: string; streamKey: string };
    };

    const pushRes = await fetch(`${srv.url}/api/live/streams/${stream.streamId}/ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Stream-Key': stream.streamKey,
      },
      body: JSON.stringify({ tags: { 'PT-201': 22.4, 'TT-201': 68.5, 'AT-201': 98.3 } }),
    });
    assert.equal(pushRes.status, 200);

    // Wait briefly for serialized async NDJSON append to flush
    const ndjsonPath = path.join(tmpDir, 'live', `${stream.streamId}.ndjson`);
    for (let i = 0; i < 20 && !fs.existsSync(ndjsonPath); i++) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(fs.existsSync(ndjsonPath), true, 'Expected live stream NDJSON file to be created on disk');

    const delRes = await fetch(`${srv.url}/api/live/streams/${stream.streamId}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    assert.equal(delRes.status, 200);

    // Confirm NDJSON artifact is cleaned up after stream stop/delete
    for (let i = 0; i < 20 && fs.existsSync(ndjsonPath); i++) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(fs.existsSync(ndjsonPath), false, 'Expected NDJSON file to be deleted when stream is deleted');
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
