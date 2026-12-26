/**
 * Phase 3: Live Real-Time Equipment Monitoring & Streaming FDD Hub.
 *
 * Features:
 * - Pluggable ITelemetryAdapter interface (built-in CSTR & Binary Distillation simulators,
 *   HTTP/JSON Telemetry Push API, ready for external MQTT / OPC-UA gateway bridges).
 * - Sliding ring buffer (default 2,000 samples) + optional NDJSON persistence under DATA_DIR/live/.
 * - Real-time online scoring against saved PCA/DPCA & PLS1 models from IModelRegistry.
 * - ISA-18.2 Alarm State Machine (NORMAL -> UNACK_ALARM -> ACK_ALARM -> RTN_UNACK -> NORMAL),
 *   alarm shelving with TTL, frozen-sensor detection, and timestamped Alarm Journal.
 * - Server-Sent Events (SSE) broadcaster & Snapshot-to-Worksheet materialization.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  BinaryDistillationSimulator,
  ExothermicCstrLiveSimulator,
  FlowsheetDynamicSimulator,
  type CustomFlowsheetTagSpec,
  type DynamicEquipmentSimulator,
} from './distillationSimulator.ts';
import { NotFoundError, UnauthorizedError, ValidationError } from './errors.ts';
import { roundTo } from './mathStats.ts';
import {
  scorePcaModel,
  scorePlsModel,
  type IModelRegistry,
  type SavedPcaModel,
  type SavedPlsModel,
} from './modelRegistry.ts';
import {
  ModbusTcpTelemetryAdapter,
  OpcUaRestTelemetryAdapter,
  type ModbusTcpConfig,
  type OpcUaRestConfig,
} from './otConnectors.ts';
import type { CellValue, TabularDataset, TagAlarmLimit } from './types.ts';

export type LiveStreamKind =
  | 'simulator_cstr'
  | 'simulator_column'
  | 'simulator_flowsheet'
  | 'http_push'
  | 'modbus_tcp'
  | 'opcua_rest';

export interface LiveTelemetrySample {
  timestamp: string;
  tags: Record<string, CellValue>;
  source?: string;
}

export interface ITelemetryAdapter {
  readonly kind: LiveStreamKind | 'mqtt' | 'opcua';
  start(onSample: (sample: LiveTelemetrySample) => void): void;
  stop(): void;
  injectFault?(faultName: string): void;
  getFault?(): string;
  getAvailableFaults?(): string[];
}

export type ISA182State = 'NORMAL' | 'UNACK_ALARM' | 'ACK_ALARM' | 'RTN_UNACK';
export type LiveAlarmSeverity = 'normal' | 'lo' | 'hi' | 'lolo' | 'hihi' | 'bad_quality' | 'frozen';

export interface LiveAlarmRecord {
  id: string;
  tagId: string;
  column: string;
  severity: LiveAlarmSeverity;
  state: ISA182State;
  value: number | null;
  limit: number | null;
  message: string;
  triggeredAt: string;
  updatedAt: string;
  acknowledgedAt: string | null;
  shelvedUntil: string | null;
}

export interface LiveOnlineScore {
  pca?: {
    modelId: string;
    modelName: string;
    t2: number;
    t2Limit: number;
    spe: number;
    speLimit: number;
    isAlarmed: boolean;
    topSensor: string | null;
  };
  pcaError?: string;
  pls?: {
    modelId: string;
    modelName: string;
    targetColumn: string;
    predicted: number;
    t2: number;
    t2Limit: number;
    extrapolating: boolean;
  };
  plsError?: string;
}

export interface LiveTickEvent {
  type: 'tick';
  streamId: string;
  seq: number;
  timestamp: string;
  fault: string;
  tags: Record<string, CellValue>;
  score: LiveOnlineScore | null;
  activeAlarms: LiveAlarmRecord[];
  alarmSummary: {
    unacked: number;
    active: number;
    shelved: number;
  };
}

export interface CreateLiveStreamParams {
  sessionId: string;
  name?: string;
  kind: LiveStreamKind;
  intervalMs?: number;
  maxBuffer?: number;
  alarmLimits?: TagAlarmLimit[];
  pcaModelId?: string | null;
  plsModelId?: string | null;
  customTags?: CustomFlowsheetTagSpec[];
  modbusConfig?: ModbusTcpConfig;
  opcuaConfig?: OpcUaRestConfig;
}

export interface LiveStreamSummary {
  streamId: string;
  name: string;
  kind: LiveStreamKind;
  running: boolean;
  intervalMs: number;
  sampleCount: number;
  maxBuffer: number;
  activeFault: string;
  availableFaults: string[];
  pcaModelId: string | null;
  plsModelId: string | null;
  streamKey: string;
  createdAt: string;
  lastTickAt: string | null;
  activeAlarmsCount: number;
  unackedAlarmsCount: number;
}

class SimulatorTelemetryAdapter implements ITelemetryAdapter {
  readonly kind: 'simulator_cstr' | 'simulator_column' | 'simulator_flowsheet';
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly sim: DynamicEquipmentSimulator,
    private readonly intervalMs: number
  ) {
    this.kind = sim.kind;
  }

  start(onSample: (sample: LiveTelemetrySample) => void): void {
    if (this.timer) return;
    // Emit initial sample immediately so UI lights up right away
    const first = this.sim.step();
    onSample({ timestamp: first.timestamp, tags: first.tags, source: this.kind });
    this.timer = setInterval(() => {
      const tick = this.sim.step();
      onSample({ timestamp: tick.timestamp, tags: tick.tags, source: this.kind });
    }, Math.max(250, Math.min(30_000, this.intervalMs)));
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  injectFault(faultName: string): void {
    this.sim.setFault(faultName);
  }

  getFault(): string {
    return this.sim.getFault();
  }

  getAvailableFaults(): string[] {
    return this.sim.availableFaults;
  }
}

class HttpPushTelemetryAdapter implements ITelemetryAdapter {
  readonly kind = 'http_push' as const;
  start(): void {
    // Passive push receiver via POST /api/live/streams/:streamId/ingest
  }
  stop(): void {
    // No background timer
  }
  getFault(): string {
    return 'External_Live';
  }
  getAvailableFaults(): string[] {
    return [];
  }
}

const MAX_NDJSON_BYTES = 10 * 1024 * 1024; // 10 MB per live stream segment before rotation to .prev.ndjson
const IDLE_SIMULATOR_TTL_MS = 30 * 60 * 1000; // 30 min idle auto-stop when no SSE listeners attached
const IDLE_HTTP_PUSH_TTL_MS = 24 * 60 * 60 * 1000; // 24 h idle reap for abandoned http_push streams
const MAX_GLOBAL_STREAMS = 50;
const ALARM_DEADBAND_FRACTION = 0.01; // 1% hysteresis band to prevent alarm chattering at limit boundaries

interface LiveStreamContext {
  streamId: string;
  sessionId: string;
  streamKey: string;
  name: string;
  kind: LiveStreamKind;
  intervalMs: number;
  maxBuffer: number;
  running: boolean;
  createdAt: string;
  lastTickAt: string | null;
  lastClientActivityMs: number;
  seq: number;
  adapter: ITelemetryAdapter;
  columns: Set<string>;
  buffer: Array<Record<string, CellValue>>;
  alarmLimits: TagAlarmLimit[];
  alarmsByKey: Map<string, LiveAlarmRecord>;
  alarmJournal: LiveAlarmRecord[];
  frozenTracker: Map<string, { lastVal: number; runLen: number }>;
  pcaModel: SavedPcaModel | null;
  plsModel: SavedPlsModel | null;
  listeners: Set<(evt: LiveTickEvent) => void>;
  ndjsonPath: string | null;
  ndjsonBytes: number;
  ndjsonWriteChain: Promise<void>;
}

function evaluateLimitSeverity(
  val: number | null,
  lim: TagAlarmLimit,
  previousSeverity?: LiveAlarmSeverity
): { severity: LiveAlarmSeverity; limit: number | null; message: string } {
  if (val === null || !Number.isFinite(val)) {
    return { severity: 'bad_quality', limit: null, message: `${lim.tag_id} bad / missing signal` };
  }
  const hiRef = lim.hihi ?? lim.hi ?? null;
  const loRef = lim.lolo ?? lim.lo ?? null;
  const span =
    hiRef !== null && loRef !== null && hiRef > loRef
      ? hiRef - loRef
      : Math.max(Math.abs(hiRef ?? loRef ?? 1), 1);
  const deadband = span * ALARM_DEADBAND_FRACTION;

  if (lim.hihi !== null && lim.hihi !== undefined) {
    const threshold = previousSeverity === 'hihi' ? lim.hihi - deadband : lim.hihi;
    if (val >= threshold) {
      return { severity: 'hihi', limit: lim.hihi, message: `${lim.tag_id} exceeded HIHI (${lim.hihi})` };
    }
  }
  if (lim.lolo !== null && lim.lolo !== undefined) {
    const threshold = previousSeverity === 'lolo' ? lim.lolo + deadband : lim.lolo;
    if (val <= threshold) {
      return { severity: 'lolo', limit: lim.lolo, message: `${lim.tag_id} fell below LOLO (${lim.lolo})` };
    }
  }
  if (lim.hi !== null && lim.hi !== undefined) {
    const threshold = previousSeverity === 'hi' || previousSeverity === 'hihi' ? lim.hi - deadband : lim.hi;
    if (val >= threshold) {
      return { severity: 'hi', limit: lim.hi, message: `${lim.tag_id} exceeded HI (${lim.hi})` };
    }
  }
  if (lim.lo !== null && lim.lo !== undefined) {
    const threshold = previousSeverity === 'lo' || previousSeverity === 'lolo' ? lim.lo + deadband : lim.lo;
    if (val <= threshold) {
      return { severity: 'lo', limit: lim.lo, message: `${lim.tag_id} fell below LO (${lim.lo})` };
    }
  }
  return { severity: 'normal', limit: null, message: '' };
}

export class LiveMonitorHub {
  private streams = new Map<string, LiveStreamContext>();
  private readonly liveDir: string | null;
  private reaperTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly modelRegistry: IModelRegistry,
    dataDir?: string
  ) {
    if (dataDir && dataDir !== ':memory:') {
      this.liveDir = path.resolve(dataDir, 'live');
      try {
        fs.mkdirSync(this.liveDir, { recursive: true });
      } catch {
        this.liveDir = null;
      }
    } else {
      this.liveDir = null;
    }

    // Periodically reap orphaned simulator and stale http_push streams to prevent runaway timers/memory leaks
    this.reaperTimer = setInterval(() => {
      const now = Date.now();
      for (const [id, ctx] of this.streams.entries()) {
        const ttl = ctx.kind === 'http_push' ? IDLE_HTTP_PUSH_TTL_MS : IDLE_SIMULATOR_TTL_MS;
        if (ctx.listeners.size === 0 && now - ctx.lastClientActivityMs > ttl) {
          this.stopAndDeleteStream(id);
        }
      }
    }, 60_000);
    this.reaperTimer.unref?.();
  }

  private getOwnedStream(streamId: string, sessionId?: string): LiveStreamContext {
    const ctx = this.streams.get(streamId);
    if (!ctx) throw new NotFoundError(`Live stream '${streamId}' not found.`);
    if (sessionId && ctx.sessionId !== sessionId) {
      throw new NotFoundError(`Live stream '${streamId}' not found in your session.`);
    }
    return ctx;
  }

  verifyStreamKey(streamId: string, providedKey: string): string {
    const ctx = this.streams.get(streamId);
    if (!ctx) throw new NotFoundError(`Live stream '${streamId}' not found.`);
    const a = Buffer.from(providedKey, 'utf8');
    const b = Buffer.from(ctx.streamKey, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new UnauthorizedError('Invalid X-Stream-Key for live telemetry ingest.');
    }
    return ctx.sessionId;
  }

  async createStream(params: CreateLiveStreamParams): Promise<LiveStreamSummary> {
    if (this.streams.size >= MAX_GLOBAL_STREAMS) {
      throw new ValidationError(
        `Maximum global limit of ${MAX_GLOBAL_STREAMS} active live monitoring streams reached.`
      );
    }
    // Limit active streams per session to 5 to avoid runaway timers
    let sessionCount = 0;
    for (const st of this.streams.values()) {
      if (st.sessionId === params.sessionId) sessionCount++;
    }
    if (sessionCount >= 5) {
      throw new ValidationError('Maximum of 5 concurrent live monitoring streams per session reached.');
    }

    const streamId = `live_${crypto.randomBytes(5).toString('hex')}`;
    const streamKey = `psk_${crypto.randomBytes(12).toString('hex')}`;
    const intervalMs = Math.max(250, Math.min(30_000, Math.round(params.intervalMs ?? 1000)));
    const maxBuffer = Math.max(100, Math.min(20_000, Math.round(params.maxBuffer ?? 2000)));

    let adapter: ITelemetryAdapter;
    let defaultName: string;
    if (params.kind === 'simulator_column') {
      adapter = new SimulatorTelemetryAdapter(new BinaryDistillationSimulator(), intervalMs);
      defaultName = 'Live Distillation Column (T-201)';
    } else if (params.kind === 'simulator_cstr') {
      adapter = new SimulatorTelemetryAdapter(new ExothermicCstrLiveSimulator(), intervalMs);
      defaultName = 'Live Exothermic CSTR (CSTR-101)';
    } else if (params.kind === 'simulator_flowsheet') {
      if (!params.customTags || params.customTags.length === 0) {
        throw new ValidationError(
          'simulator_flowsheet requires at least one tag baseline in custom_tags.'
        );
      }
      adapter = new SimulatorTelemetryAdapter(
        new FlowsheetDynamicSimulator(params.customTags),
        intervalMs
      );
      defaultName = 'Live Flowsheet Twin (Aspen / Custom P&ID)';
    } else if (params.kind === 'modbus_tcp') {
      if (!params.modbusConfig) {
        throw new ValidationError(
          'modbus_tcp requires a valid modbus_config (host, port, unitId, registers).'
        );
      }
      adapter = new ModbusTcpTelemetryAdapter({
        ...params.modbusConfig,
        pollIntervalMs: params.modbusConfig.pollIntervalMs ?? intervalMs,
      });
      defaultName = `Modbus TCP (${params.modbusConfig.host}:${params.modbusConfig.port ?? 502})`;
    } else if (params.kind === 'opcua_rest') {
      if (!params.opcuaConfig) {
        throw new ValidationError(
          'opcua_rest requires a valid opcua_config (endpointUrl, nodes).'
        );
      }
      adapter = new OpcUaRestTelemetryAdapter({
        ...params.opcuaConfig,
        pollIntervalMs: params.opcuaConfig.pollIntervalMs ?? intervalMs,
      });
      defaultName = `OPC-UA Poller (${new URL(params.opcuaConfig.endpointUrl).host})`;
    } else {
      adapter = new HttpPushTelemetryAdapter();
      defaultName = 'External Plant HTTP/JSON Push';
    }

    let pcaModel: SavedPcaModel | null = null;
    if (params.pcaModelId) {
      const m = await this.modelRegistry.getModel(params.pcaModelId, params.sessionId);
      if (m.modelType === 'pca') pcaModel = m;
    }
    let plsModel: SavedPlsModel | null = null;
    if (params.plsModelId) {
      const m = await this.modelRegistry.getModel(params.plsModelId, params.sessionId);
      if (m.modelType === 'pls') plsModel = m;
    }

    const ctx: LiveStreamContext = {
      streamId,
      sessionId: params.sessionId,
      streamKey,
      name: params.name?.trim() || defaultName,
      kind: params.kind,
      intervalMs,
      maxBuffer,
      running: true,
      createdAt: new Date().toISOString(),
      lastTickAt: null,
      lastClientActivityMs: Date.now(),
      seq: 0,
      adapter,
      columns: new Set<string>(['timestamp']),
      buffer: [],
      alarmLimits: params.alarmLimits ?? [],
      alarmsByKey: new Map(),
      alarmJournal: [],
      frozenTracker: new Map(),
      pcaModel,
      plsModel,
      listeners: new Set(),
      ndjsonPath: this.liveDir ? path.join(this.liveDir, `${streamId}.ndjson`) : null,
      ndjsonBytes: 0,
      ndjsonWriteChain: Promise.resolve(),
    };

    this.streams.set(streamId, ctx);
    adapter.start((sample) => {
      this.processSample(ctx, sample);
    });

    return this.toSummary(ctx);
  }

  private processSample(ctx: LiveStreamContext, sample: LiveTelemetrySample): LiveTickEvent {
    ctx.seq += 1;
    const ts = sample.timestamp || new Date().toISOString();
    ctx.lastTickAt = ts;
    if (ctx.kind === 'http_push') {
      ctx.lastClientActivityMs = Date.now();
    }

    const row: Record<string, CellValue> = {
      timestamp: ts,
      ...sample.tags,
    };
    for (const key of Object.keys(row)) ctx.columns.add(key);

    ctx.buffer.push(row);
    if (ctx.buffer.length > ctx.maxBuffer) {
      ctx.buffer.shift();
    }

    if (ctx.ndjsonPath) {
      const targetPath = ctx.ndjsonPath;
      const rotatedPath = `${targetPath.replace(/\.ndjson$/, '')}.prev.ndjson`;
      const line = `${JSON.stringify(row)}\n`;
      const lineBytes = Buffer.byteLength(line, 'utf8');
      const shouldRotate = ctx.ndjsonBytes + lineBytes > MAX_NDJSON_BYTES;
      ctx.ndjsonBytes = shouldRotate ? lineBytes : ctx.ndjsonBytes + lineBytes;
      ctx.ndjsonWriteChain = ctx.ndjsonWriteChain
        .then(async () => {
          if (!ctx.running) return;
          if (shouldRotate) {
            // Preserve the completed segment as .prev.ndjson instead of destructively wiping telemetry
            await fs.promises.rename(targetPath, rotatedPath).catch(() => {});
            await fs.promises.writeFile(targetPath, line, 'utf8');
          } else {
            await fs.promises.appendFile(targetPath, line, 'utf8');
          }
        })
        .catch(() => {
          // Non-fatal disk write error
        });
    }

    // 1. Evaluate ISA-18.2 Alarm Limits (with hysteresis deadband) & Frozen Sensors
    const nowMs = Date.now();
    for (const lim of ctx.alarmLimits) {
      const raw = row[lim.column];
      const numVal =
        typeof raw === 'number' && Number.isFinite(raw)
          ? raw
          : typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Number(raw))
            ? Number(raw)
            : null;

      // Check frozen transmitter (8 consecutive identical finite readings)
      let isFrozen = false;
      if (numVal !== null) {
        const prev = ctx.frozenTracker.get(lim.column);
        if (prev && Math.abs(prev.lastVal - numVal) < 1e-9) {
          prev.runLen += 1;
          if (prev.runLen >= 8) isFrozen = true;
        } else {
          ctx.frozenTracker.set(lim.column, { lastVal: numVal, runLen: 1 });
        }
      }

      const alarmKey = lim.tag_id;
      const existing = ctx.alarmsByKey.get(alarmKey);
      const prevSeverity =
        existing && existing.state !== 'NORMAL' ? existing.severity : undefined;

      const evalRes = isFrozen
        ? {
            severity: 'frozen' as LiveAlarmSeverity,
            limit: null,
            message: `${lim.tag_id} sensor flatlined (frozen at ${numVal})`,
          }
        : evaluateLimitSeverity(numVal, lim, prevSeverity);

      const isShelved =
        existing?.shelvedUntil ? new Date(existing.shelvedUntil).getTime() > nowMs : false;

      if (evalRes.severity !== 'normal') {
        if (!existing || existing.state === 'NORMAL') {
          const rec: LiveAlarmRecord = {
            id: `alm_${crypto.randomBytes(4).toString('hex')}`,
            tagId: lim.tag_id,
            column: lim.column,
            severity: evalRes.severity,
            state: 'UNACK_ALARM',
            value: numVal !== null ? roundTo(numVal, 4) : null,
            limit: evalRes.limit,
            message: evalRes.message,
            triggeredAt: ts,
            updatedAt: ts,
            acknowledgedAt: null,
            shelvedUntil: isShelved ? existing?.shelvedUntil ?? null : null,
          };
          ctx.alarmsByKey.set(alarmKey, rec);
          ctx.alarmJournal.unshift({ ...rec });
          if (ctx.alarmJournal.length > 500) ctx.alarmJournal.pop();
        } else {
          // Escalate severity -> re-enter UNACK_ALARM if previously acknowledged
          const escalated =
            (evalRes.severity === 'hihi' || evalRes.severity === 'lolo') &&
            (existing.severity === 'hi' || existing.severity === 'lo');
          existing.severity = evalRes.severity;
          existing.value = numVal !== null ? roundTo(numVal, 4) : null;
          existing.limit = evalRes.limit;
          existing.message = evalRes.message;
          existing.updatedAt = ts;
          if (existing.state === 'RTN_UNACK' || escalated) {
            existing.state = 'UNACK_ALARM';
            existing.acknowledgedAt = null;
          }
        }
      } else if (existing && existing.state !== 'NORMAL') {
        existing.value = numVal !== null ? roundTo(numVal, 4) : null;
        existing.updatedAt = ts;
        if (existing.state === 'ACK_ALARM') {
          existing.state = 'NORMAL';
          existing.severity = 'normal';
        } else if (existing.state === 'UNACK_ALARM') {
          existing.state = 'RTN_UNACK';
        }
      }
    }

    // 2. Online Saved PCA / PLS Scoring over trailing lag window
    let score: LiveOnlineScore | null = null;
    if (ctx.pcaModel || ctx.plsModel) {
      score = {};
      if (ctx.pcaModel) {
        try {
          const lag = Math.max(0, ctx.pcaModel.lagOrder ?? 0);
          const sliceRows = ctx.buffer.slice(-(lag + 2));
          const miniTable: TabularDataset = {
            columns: Array.from(ctx.columns),
            rows: sliceRows,
          };
          const res = scorePcaModel(ctx.pcaModel, miniTable);
          const last = res.n_rows - 1;
          if (last >= 0) {
            score.pca = {
              modelId: ctx.pcaModel.id,
              modelName: ctx.pcaModel.name,
              t2: roundTo(res.t2_values[last], 3),
              t2Limit: roundTo(res.t2_limit, 3),
              spe: roundTo(res.spe_values[last], 3),
              speLimit: roundTo(res.spe_limit, 3),
              isAlarmed: Boolean(res.t2_alarm[last] || res.spe_alarm[last]),
              topSensor: res.top_rbc_sensors[last] || null,
            };
          }
        } catch (err) {
          score.pcaError = err instanceof Error ? err.message : 'Online PCA scoring failed.';
        }
      }
      if (ctx.plsModel) {
        try {
          const sliceRows = ctx.buffer.slice(-2);
          const miniTable: TabularDataset = {
            columns: Array.from(ctx.columns),
            rows: sliceRows,
          };
          const res = scorePlsModel(ctx.plsModel, miniTable);
          const last = res.n_rows - 1;
          if (last >= 0) {
            score.pls = {
              modelId: ctx.plsModel.id,
              modelName: ctx.plsModel.name,
              targetColumn: ctx.plsModel.targetCol,
              predicted: roundTo(res.y_pred[last], 4),
              t2: roundTo(res.t2_values[last], 3),
              t2Limit: roundTo(res.t2_limit, 3),
              extrapolating: Boolean(res.extrapolation_flags[last]),
            };
          }
        } catch (err) {
          score.plsError = err instanceof Error ? err.message : 'Online PLS scoring failed.';
        }
      }
      if (!score.pca && !score.pls && !score.pcaError && !score.plsError) score = null;
    }

    const activeAlarms = Array.from(ctx.alarmsByKey.values()).filter((a) => a.state !== 'NORMAL');
    const unacked = activeAlarms.filter(
      (a) =>
        (a.state === 'UNACK_ALARM' || a.state === 'RTN_UNACK') &&
        (!a.shelvedUntil || new Date(a.shelvedUntil).getTime() <= nowMs)
    ).length;
    const shelved = activeAlarms.filter(
      (a) => a.shelvedUntil && new Date(a.shelvedUntil).getTime() > nowMs
    ).length;

    const evt: LiveTickEvent = {
      type: 'tick',
      streamId: ctx.streamId,
      seq: ctx.seq,
      timestamp: ts,
      fault: ctx.adapter.getFault?.() ?? 'External_Live',
      tags: row,
      score,
      activeAlarms,
      alarmSummary: {
        unacked,
        active: activeAlarms.length,
        shelved,
      },
    };

    for (const listener of ctx.listeners) {
      try {
        listener(evt);
      } catch {
        // Ignore individual broken SSE subscriber
      }
    }
    return evt;
  }

  ingestPush(
    streamId: string,
    samples: LiveTelemetrySample[],
    sessionId?: string
  ): { accepted: number; latest: LiveTickEvent | null } {
    const ctx = this.getOwnedStream(streamId, sessionId);
    if (!Array.isArray(samples) || samples.length === 0) {
      throw new ValidationError('Provide at least one telemetry sample to ingest.');
    }
    if (samples.length > 500) {
      throw new ValidationError('Batch ingest supports at most 500 samples per HTTP request.');
    }
    let latest: LiveTickEvent | null = null;
    for (const s of samples) {
      latest = this.processSample(ctx, {
        timestamp: s.timestamp || new Date().toISOString(),
        tags: s.tags ?? {},
        source: s.source || 'http_push',
      });
    }
    return { accepted: samples.length, latest };
  }

  injectFault(streamId: string, faultName: string, sessionId?: string): LiveStreamSummary {
    const ctx = this.getOwnedStream(streamId, sessionId);
    if (!ctx.adapter.injectFault) {
      throw new ValidationError('Fault injection is only supported on live simulator streams.');
    }
    ctx.adapter.injectFault(faultName);
    return this.toSummary(ctx);
  }

  async bindModels(
    streamId: string,
    patch: { pcaModelId?: string | null; plsModelId?: string | null; alarmLimits?: TagAlarmLimit[] },
    sessionId?: string
  ): Promise<LiveStreamSummary> {
    const ctx = this.getOwnedStream(streamId, sessionId);
    const scopeSession = sessionId ?? ctx.sessionId;
    if (patch.pcaModelId !== undefined) {
      if (!patch.pcaModelId) {
        ctx.pcaModel = null;
      } else {
        const m = await this.modelRegistry.getModel(patch.pcaModelId, scopeSession);
        if (m.modelType !== 'pca') throw new ValidationError('Specified model is not a PCA model.');
        ctx.pcaModel = m;
      }
    }
    if (patch.plsModelId !== undefined) {
      if (!patch.plsModelId) {
        ctx.plsModel = null;
      } else {
        const m = await this.modelRegistry.getModel(patch.plsModelId, scopeSession);
        if (m.modelType !== 'pls') throw new ValidationError('Specified model is not a PLS model.');
        ctx.plsModel = m;
      }
    }
    if (patch.alarmLimits) {
      ctx.alarmLimits = patch.alarmLimits;
    }
    return this.toSummary(ctx);
  }

  acknowledgeAlarm(streamId: string, tagId?: string, sessionId?: string): LiveAlarmRecord[] {
    const ctx = this.getOwnedStream(streamId, sessionId);
    const nowIso = new Date().toISOString();
    const ackOne = (rec: LiveAlarmRecord) => {
      if (rec.state === 'UNACK_ALARM') {
        rec.state = 'ACK_ALARM';
        rec.acknowledgedAt = nowIso;
      } else if (rec.state === 'RTN_UNACK') {
        rec.state = 'NORMAL';
        rec.severity = 'normal';
        rec.acknowledgedAt = nowIso;
      }
    };
    if (tagId) {
      const rec = ctx.alarmsByKey.get(tagId);
      if (rec) ackOne(rec);
    } else {
      for (const rec of ctx.alarmsByKey.values()) ackOne(rec);
    }
    return Array.from(ctx.alarmsByKey.values()).filter((a) => a.state !== 'NORMAL');
  }

  shelveAlarm(streamId: string, tagId: string, minutes: number, sessionId?: string): LiveAlarmRecord[] {
    const ctx = this.getOwnedStream(streamId, sessionId);
    const rec = ctx.alarmsByKey.get(tagId);
    if (!rec) throw new NotFoundError(`Alarm for tag '${tagId}' not found.`);
    const clampedMin = Math.max(0, Math.min(1440, minutes));
    rec.shelvedUntil = clampedMin > 0 ? new Date(Date.now() + clampedMin * 60_000).toISOString() : null;
    return Array.from(ctx.alarmsByKey.values()).filter((a) => a.state !== 'NORMAL');
  }

  getAlarmJournal(streamId: string, sessionId?: string): LiveAlarmRecord[] {
    const ctx = this.getOwnedStream(streamId, sessionId);
    return ctx.alarmJournal.slice(0, 200);
  }

  getActiveAlarms(streamId: string, sessionId?: string): LiveAlarmRecord[] {
    const ctx = this.getOwnedStream(streamId, sessionId);
    return Array.from(ctx.alarmsByKey.values()).filter((a) => a.state !== 'NORMAL');
  }

  getRecentRows(streamId: string, limit = 200, sessionId?: string): Record<string, CellValue>[] {
    const ctx = this.getOwnedStream(streamId, sessionId);
    return ctx.buffer.slice(-Math.max(1, Math.min(ctx.maxBuffer, limit)));
  }

  snapshotToTable(streamId: string, sessionId?: string): { filename: string; table: TabularDataset } {
    const ctx = this.getOwnedStream(streamId, sessionId);
    if (ctx.buffer.length === 0) {
      throw new ValidationError('Live buffer is empty; wait for samples before creating a snapshot.');
    }
    const columns = Array.from(ctx.columns);
    const rows = ctx.buffer.map((r) => {
      const out: Record<string, CellValue> = {};
      for (const c of columns) out[c] = r[c] ?? null;
      return out;
    });
    const safeName = ctx.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 48) || ctx.streamId;
    return {
      filename: `${safeName}_snapshot_${ctx.buffer.length}rows.csv`,
      table: { columns, rows },
    };
  }

  subscribe(streamId: string, listener: (evt: LiveTickEvent) => void, sessionId?: string): () => void {
    const ctx = this.getOwnedStream(streamId, sessionId);
    ctx.lastClientActivityMs = Date.now();
    ctx.listeners.add(listener);
    return () => {
      ctx.listeners.delete(listener);
      ctx.lastClientActivityMs = Date.now();
    };
  }

  listStreams(sessionId?: string): LiveStreamSummary[] {
    const out: LiveStreamSummary[] = [];
    for (const ctx of this.streams.values()) {
      if (!sessionId || ctx.sessionId === sessionId) {
        out.push(this.toSummary(ctx));
      }
    }
    return out;
  }

  stopAndDeleteStream(streamId: string, sessionId?: string): void {
    const ctx = this.getOwnedStream(streamId, sessionId);
    ctx.running = false;
    ctx.adapter.stop();
    ctx.listeners.clear();
    this.streams.delete(streamId);
    if (ctx.ndjsonPath) {
      const p = ctx.ndjsonPath;
      void ctx.ndjsonWriteChain.finally(() => {
        fs.promises.unlink(p).catch(() => {});
      });
    }
  }

  stopAll(): void {
    if (this.reaperTimer) {
      clearInterval(this.reaperTimer);
      this.reaperTimer = null;
    }
    for (const ctx of this.streams.values()) {
      ctx.running = false;
      ctx.adapter.stop();
      ctx.listeners.clear();
    }
    this.streams.clear();
  }

  private toSummary(ctx: LiveStreamContext): LiveStreamSummary {
    const active = Array.from(ctx.alarmsByKey.values()).filter((a) => a.state !== 'NORMAL');
    const unacked = active.filter((a) => a.state === 'UNACK_ALARM' || a.state === 'RTN_UNACK').length;
    return {
      streamId: ctx.streamId,
      name: ctx.name,
      kind: ctx.kind,
      running: ctx.running,
      intervalMs: ctx.intervalMs,
      sampleCount: ctx.buffer.length,
      maxBuffer: ctx.maxBuffer,
      activeFault: ctx.adapter.getFault?.() ?? 'External_Live',
      availableFaults: ctx.adapter.getAvailableFaults?.() ?? [],
      pcaModelId: ctx.pcaModel?.id ?? null,
      plsModelId: ctx.plsModel?.id ?? null,
      streamKey: ctx.streamKey,
      createdAt: ctx.createdAt,
      lastTickAt: ctx.lastTickAt,
      activeAlarmsCount: active.length,
      unackedAlarmsCount: unacked,
    };
  }
}
