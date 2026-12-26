/**
 * Phase 3: Read-Only OT Protocol Connectors (Zero external dependencies, air-gap safe).
 *
 * Implements a native Node.js `node:net` Modbus TCP Read-Only Polling Client
 * (Function Code 03 Read Holding Registers & FC 04 Read Input Registers) with
 * int16, uint16, and IEEE-754 float32 (big-endian ABCD) register decoding,
 * implementing `ITelemetryAdapter` for direct streaming into `LiveMonitorHub`.
 */

import net from 'node:net';
import { ValidationError } from './errors.ts';
import type { ITelemetryAdapter, LiveTelemetrySample } from './liveMonitorService.ts';
import type { CellValue } from './types.ts';

export interface ModbusRegisterTag {
  tag: string;
  address: number; // 0-based register address
  functionCode?: 3 | 4; // 3 = Holding Registers, 4 = Input Registers
  dataType?: 'int16' | 'uint16' | 'float32';
  scale?: number;
  offset?: number;
}

export interface ModbusTcpConfig {
  host: string;
  port?: number; // default 502
  unitId?: number; // default 1
  pollIntervalMs?: number; // default 1000
  timeoutMs?: number; // default 2000
  registers: ModbusRegisterTag[];
}

const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  '169.254.170.2',
  'metadata.google.internal',
  'metadata.goog',
  'metadata.azure.internal',
  '0.0.0.0',
  '::',
]);

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let acc = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n < 0 || n > 255) return null;
    acc = (acc << 8) | n;
  }
  return acc >>> 0;
}

function isIpv4InCidr(ip: string, cidr: string): boolean {
  const [netIp, prefixStr] = cidr.split('/');
  const ipInt = ipv4ToInt(ip);
  const netInt = ipv4ToInt(netIp);
  const prefix = Number(prefixStr);
  if (ipInt === null || netInt === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) {
    return false;
  }
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  return (ipInt & mask) === (netInt & mask);
}

function isLoopbackHost(normalized: string): boolean {
  if (normalized === 'localhost' || normalized === '::1') return true;
  return isIpv4InCidr(normalized, '127.0.0.0/8');
}

function isLinkLocalHost(normalized: string): boolean {
  if (isIpv4InCidr(normalized, '169.254.0.0/16')) return true;
  if (normalized.startsWith('fe80:') || normalized.startsWith('::ffff:169.254.')) return true;
  return false;
}

function isPrivateRfc1918Ipv4(normalized: string): boolean {
  return (
    isIpv4InCidr(normalized, '10.0.0.0/8') ||
    isIpv4InCidr(normalized, '172.16.0.0/12') ||
    isIpv4InCidr(normalized, '192.168.0.0/16')
  );
}

/**
 * Enforces strict SSRF / OT network boundary checks before opening outbound Modbus TCP sockets.
 * - Always blocks cloud metadata & link-local addresses (169.254.0.0/16, fe80::, 0.0.0.0).
 * - If MODBUS_ALLOWED_HOSTS is configured (comma-separated IPs, hostnames, or IPv4 CIDRs),
 *   only targets matching the allowlist are permitted.
 * - Otherwise, CLASSROOM_MODE restricts Modbus TCP to loopback only, while local workstations
 *   permit loopback and RFC1918 private plant LAN IPs (10/8, 172.16/12, 192.168/16).
 */
export function assertAllowedModbusTarget(host: string, port = 502): void {
  const trimmed = String(host ?? '').trim();
  if (!trimmed || /\s/.test(trimmed) || trimmed.length > 253) {
    throw new ValidationError('Invalid Modbus TCP host.');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ValidationError('Modbus TCP port must be an integer between 1 and 65535.');
  }

  const normalized = trimmed.toLowerCase().replace(/^\[|\]$/g, '');
  if (BLOCKED_METADATA_HOSTS.has(normalized) || isLinkLocalHost(normalized)) {
    throw new ValidationError(
      `Modbus TCP target '${trimmed}' is blocked by security policy (link-local/metadata address).`
    );
  }

  const allowlistRaw = (process.env.MODBUS_ALLOWED_HOSTS ?? '').trim();
  if (allowlistRaw.length > 0) {
    const entries = allowlistRaw
      .split(',')
      .map((s) => s.trim().toLowerCase().replace(/^\[|\]$/g, ''))
      .filter(Boolean);
    const matched = entries.some((rule) => {
      if (rule === normalized) return true;
      if (rule.includes('/')) return isIpv4InCidr(normalized, rule);
      return false;
    });
    if (!matched) {
      throw new ValidationError(
        `Modbus TCP host '${trimmed}' is not in MODBUS_ALLOWED_HOSTS.`
      );
    }
    return;
  }

  const classroomMode =
    process.env.CLASSROOM_MODE === '1' || process.env.CLASSROOM_MODE === 'true';
  if (classroomMode) {
    if (!isLoopbackHost(normalized)) {
      throw new ValidationError(
        `Modbus TCP host '${trimmed}' is blocked in CLASSROOM_MODE (loopback only unless MODBUS_ALLOWED_HOSTS is configured).`
      );
    }
    return;
  }

  if (!isLoopbackHost(normalized) && !isPrivateRfc1918Ipv4(normalized)) {
    throw new ValidationError(
      `Modbus TCP host '${trimmed}' is blocked by default SSRF policy. Use loopback, an RFC1918 plant LAN IP, or explicitly allowlist it via MODBUS_ALLOWED_HOSTS.`
    );
  }
}

/**
 * Builds a 12-byte Modbus TCP Read Holding/Input Registers (FC 03 / FC 04) ADU frame.
 */
export function buildModbusReadRequest(
  transactionId: number,
  unitId: number,
  functionCode: 3 | 4,
  startAddress: number,
  quantity: number
): Buffer {
  const buf = Buffer.alloc(12);
  buf.writeUInt16BE(transactionId & 0xffff, 0);
  buf.writeUInt16BE(0, 2); // Protocol ID = 0 (Modbus)
  buf.writeUInt16BE(6, 4); // Length = 6 bytes (unitId + PDU)
  buf.writeUInt8(unitId & 0xff, 6);
  buf.writeUInt8(functionCode, 7);
  buf.writeUInt16BE(startAddress & 0xffff, 8);
  buf.writeUInt16BE(quantity & 0xffff, 10);
  return buf;
}

/**
 * Decodes a Modbus TCP FC 03 / FC 04 response buffer into raw 16-bit register words.
 */
export function parseModbusReadResponse(buf: Buffer, expectedTxId?: number): number[] {
  if (buf.length < 9) {
    throw new Error(`Truncated Modbus TCP frame (${buf.length} bytes).`);
  }
  const txId = buf.readUInt16BE(0);
  if (expectedTxId !== undefined && txId !== (expectedTxId & 0xffff)) {
    throw new Error(`Modbus transaction ID mismatch (expected ${expectedTxId}, got ${txId}).`);
  }
  const fc = buf.readUInt8(7);
  if (fc & 0x80) {
    const excCode = buf.readUInt8(8);
    throw new Error(`Modbus exception response (FC 0x${fc.toString(16)}, code ${excCode}).`);
  }
  const byteCount = buf.readUInt8(8);
  if (buf.length < 9 + byteCount || byteCount % 2 !== 0) {
    throw new Error(`Invalid Modbus payload byte count (${byteCount}).`);
  }
  const words: number[] = [];
  for (let i = 0; i < byteCount; i += 2) {
    words.push(buf.readUInt16BE(9 + i));
  }
  return words;
}

/**
 * Converts 1 or 2 raw 16-bit Modbus registers into an engineering value.
 */
export function decodeModbusRegisterValue(
  words: number[],
  dataType: 'int16' | 'uint16' | 'float32' = 'uint16',
  scale = 1,
  offset = 0
): number {
  let raw = 0;
  if (dataType === 'float32') {
    if (words.length < 2) throw new Error('float32 decoding requires 2 Modbus registers.');
    const b = Buffer.alloc(4);
    b.writeUInt16BE(words[0] & 0xffff, 0);
    b.writeUInt16BE(words[1] & 0xffff, 2);
    raw = b.readFloatBE(0);
  } else if (dataType === 'int16') {
    const u = words[0] & 0xffff;
    raw = u >= 0x8000 ? u - 0x10000 : u;
  } else {
    raw = words[0] & 0xffff;
  }
  return Number((raw * scale + offset).toFixed(5));
}

export async function readModbusRegistersOnce(
  host: string,
  port: number,
  unitId: number,
  functionCode: 3 | 4,
  startAddress: number,
  quantity: number,
  timeoutMs = 2000,
  txId = 1
): Promise<number[]> {
  assertAllowedModbusTarget(host, port);
  return new Promise<number[]>((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const chunks: Buffer[] = [];

    const finish = (err?: Error, words?: number[]) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve(words ?? []);
    };

    socket.setTimeout(timeoutMs);
    socket.on('timeout', () => finish(new Error(`Modbus TCP timeout connecting to ${host}:${port}`)));
    socket.on('error', (err) => finish(err));

    socket.on('connect', () => {
      const frame = buildModbusReadRequest(txId, unitId, functionCode, startAddress, quantity);
      socket.write(frame);
    });

    socket.on('data', (chunk) => {
      chunks.push(chunk);
      const combined = Buffer.concat(chunks);
      if (combined.length >= 9) {
        const expectedLen = 6 + combined.readUInt16BE(4);
        if (combined.length >= expectedLen) {
          try {
            const words = parseModbusReadResponse(combined.subarray(0, expectedLen), txId);
            finish(undefined, words);
          } catch (err) {
            finish(err instanceof Error ? err : new Error(String(err)));
          }
        }
      }
    });
  });
}

export class ModbusTcpTelemetryAdapter implements ITelemetryAdapter {
  readonly kind = 'opcua' as const; // OT read-only adapter
  private timer: NodeJS.Timeout | null = null;
  private socket: net.Socket | null = null;
  private inFlight = false;
  private stopped = false;
  private txCounter = 1;
  private readonly cfg: Required<Pick<ModbusTcpConfig, 'host' | 'port' | 'unitId' | 'pollIntervalMs' | 'timeoutMs'>> & {
    registers: ModbusRegisterTag[];
  };

  constructor(config: ModbusTcpConfig) {
    if (!config.host || !config.host.trim()) {
      throw new ValidationError('Modbus TCP host is required.');
    }
    if (!config.registers || config.registers.length === 0) {
      throw new ValidationError('Modbus TCP adapter requires at least 1 register mapping.');
    }
    const host = config.host.trim();
    const port = config.port ?? 502;
    assertAllowedModbusTarget(host, port);

    this.cfg = {
      host,
      port,
      unitId: config.unitId ?? 1,
      pollIntervalMs: Math.max(250, config.pollIntervalMs ?? 1000),
      timeoutMs: Math.max(300, config.timeoutMs ?? 2000),
      registers: config.registers,
    };
  }

  private resetSocket(): void {
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.destroy();
      this.socket = null;
    }
  }

  private async ensureSocket(): Promise<net.Socket> {
    if (this.socket && !this.socket.destroyed && this.socket.writable) {
      return this.socket;
    }
    this.resetSocket();
    return new Promise<net.Socket>((resolve, reject) => {
      const sock = net.createConnection({ host: this.cfg.host, port: this.cfg.port });
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        sock.destroy();
        reject(new Error(`Modbus TCP connect timeout (${this.cfg.host}:${this.cfg.port})`));
      }, this.cfg.timeoutMs);

      sock.once('connect', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        sock.setKeepAlive(true, 10_000);
        sock.on('close', () => {
          if (this.socket === sock) this.socket = null;
        });
        sock.on('error', () => {
          if (this.socket === sock) this.resetSocket();
        });
        this.socket = sock;
        resolve(sock);
      });

      sock.once('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        sock.destroy();
        reject(err);
      });
    });
  }

  private async readRegisterPooled(
    functionCode: 3 | 4,
    startAddress: number,
    quantity: number,
    txId: number
  ): Promise<number[]> {
    const sock = await this.ensureSocket();
    return new Promise<number[]>((resolve, reject) => {
      let settled = false;
      const chunks: Buffer[] = [];

      const cleanup = () => {
        clearTimeout(timer);
        sock.off('data', onData);
        sock.off('error', onError);
        sock.off('close', onClose);
      };

      const finish = (err?: Error, words?: number[]) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (err) {
          this.resetSocket();
          reject(err);
        } else {
          resolve(words ?? []);
        }
      };

      const timer = setTimeout(() => {
        finish(new Error(`Modbus TCP read timeout (${this.cfg.host}:${this.cfg.port})`));
      }, this.cfg.timeoutMs);

      const onError = (err: Error) => finish(err);
      const onClose = () => finish(new Error('Modbus TCP socket closed mid-request.'));
      const onData = (chunk: Buffer) => {
        chunks.push(chunk);
        const combined = Buffer.concat(chunks);
        if (combined.length >= 9) {
          const expectedLen = 6 + combined.readUInt16BE(4);
          if (combined.length >= expectedLen) {
            try {
              const words = parseModbusReadResponse(combined.subarray(0, expectedLen), txId);
              finish(undefined, words);
            } catch (err) {
              finish(err instanceof Error ? err : new Error(String(err)));
            }
          }
        }
      };

      sock.on('data', onData);
      sock.once('error', onError);
      sock.once('close', onClose);

      const frame = buildModbusReadRequest(txId, this.cfg.unitId, functionCode, startAddress, quantity);
      sock.write(frame);
    });
  }

  start(onSample: (sample: LiveTelemetrySample) => void): void {
    if (this.timer) return;
    this.stopped = false;
    const poll = async () => {
      if (this.inFlight || this.stopped) return;
      this.inFlight = true;
      try {
        const tags: Record<string, CellValue> = {};
        for (const reg of this.cfg.registers) {
          if (this.stopped) return;
          const qty = reg.dataType === 'float32' ? 2 : 1;
          const txId = this.txCounter++ & 0xffff || 1;
          try {
            const words = await this.readRegisterPooled(
              reg.functionCode ?? 3,
              reg.address,
              qty,
              txId
            );
            tags[reg.tag] = decodeModbusRegisterValue(
              words,
              reg.dataType ?? 'uint16',
              reg.scale ?? 1,
              reg.offset ?? 0
            );
          } catch {
            tags[reg.tag] = null; // Bad quality on read error
          }
        }
        if (!this.stopped) {
          onSample({
            timestamp: new Date().toISOString(),
            tags,
            source: `modbus_tcp://${this.cfg.host}:${this.cfg.port}`,
          });
        }
      } finally {
        this.inFlight = false;
      }
    };
    void poll();
    this.timer = setInterval(() => void poll(), this.cfg.pollIntervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.resetSocket();
  }
}

// ---------------------------------------------------------------------------
// OPC-UA REST / Gateway Read-Only Polling Adapter (Zero-dep, Air-Gap Safe)
// ---------------------------------------------------------------------------

export interface OpcUaNodeTag {
  tag: string;
  nodeId: string; // e.g. "ns=2;s=Unit100.TT101" or JSON path key
  scale?: number;
  offset?: number;
}

export interface OpcUaRestConfig {
  endpointUrl: string; // Local OPC-UA HTTP/REST gateway URL (e.g. http://127.0.0.1:4840/v1/values)
  pollIntervalMs?: number; // default 1000
  timeoutMs?: number; // default 2500
  bearerToken?: string;
  nodes: OpcUaNodeTag[];
}

export function assertAllowedOpcUaEndpoint(endpointUrl: string): URL {
  const trimmed = String(endpointUrl ?? '').trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ValidationError('Invalid OPC-UA gateway endpoint URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ValidationError('OPC-UA gateway endpoint must use http:// or https://.');
  }
  const port = parsed.port
    ? Number(parsed.port)
    : parsed.protocol === 'https:'
      ? 443
      : 80;
  // Reuse the exact SSRF / RFC1918 / loopback allowlist guard
  assertAllowedModbusTarget(parsed.hostname, port);
  return parsed;
}

/**
 * Extracts numeric tag readings from common OPC-UA REST/JSON bridge responses:
 * - `{ values: { "ns=2;s=TT101": 351.2 } }`
 * - `{ nodes: [{ nodeId: "ns=2;s=TT101", value: 351.2, statusCode: "Good" }] }`
 * - `{ tags: { "TT-101": 351.2 } }` or flat `{ "ns=2;s=TT101": 351.2 }`
 */
export function extractOpcUaPayloadTags(
  payload: unknown,
  nodes: readonly OpcUaNodeTag[]
): Record<string, CellValue> {
  const rawLookup = new Map<string, number | null>();

  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    const ingestMap = (rec: unknown) => {
      if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return;
      for (const [k, v] of Object.entries(rec as Record<string, unknown>)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          rawLookup.set(k, v);
        } else if (v && typeof v === 'object' && 'value' in (v as Record<string, unknown>)) {
          const inner = (v as Record<string, unknown>).value;
          const status = String((v as Record<string, unknown>).statusCode ?? 'Good');
          if (/^bad/i.test(status)) {
            rawLookup.set(k, null);
          } else if (typeof inner === 'number' && Number.isFinite(inner)) {
            rawLookup.set(k, inner);
          }
        }
      }
    };

    if (Array.isArray(obj.nodes)) {
      for (const item of obj.nodes) {
        if (!item || typeof item !== 'object') continue;
        const rec = item as Record<string, unknown>;
        const id = String(rec.nodeId ?? rec.id ?? rec.tag ?? '').trim();
        if (!id) continue;
        const status = String(rec.statusCode ?? rec.quality ?? 'Good');
        if (/^bad/i.test(status)) {
          rawLookup.set(id, null);
        } else if (typeof rec.value === 'number' && Number.isFinite(rec.value)) {
          rawLookup.set(id, rec.value);
        }
      }
    }

    ingestMap(obj.values);
    ingestMap(obj.tags);
    ingestMap(obj);
  }

  const out: Record<string, CellValue> = {};
  for (const n of nodes) {
    const raw = rawLookup.has(n.nodeId)
      ? rawLookup.get(n.nodeId)
      : rawLookup.has(n.tag)
        ? rawLookup.get(n.tag)
        : undefined;
    if (raw === undefined || raw === null || !Number.isFinite(raw)) {
      out[n.tag] = null;
    } else {
      const scaled = raw * (n.scale ?? 1) + (n.offset ?? 0);
      out[n.tag] = Number(scaled.toFixed(5));
    }
  }
  return out;
}

export class OpcUaRestTelemetryAdapter implements ITelemetryAdapter {
  readonly kind = 'opcua' as const;
  private timer: NodeJS.Timeout | null = null;
  private inFlight = false;
  private stopped = false;
  private readonly url: URL;
  private readonly pollIntervalMs: number;
  private readonly timeoutMs: number;
  private readonly bearerToken?: string;
  private readonly nodes: OpcUaNodeTag[];

  constructor(config: OpcUaRestConfig) {
    if (!config.nodes || config.nodes.length === 0) {
      throw new ValidationError('OPC-UA adapter requires at least 1 nodeId-to-tag mapping.');
    }
    this.url = assertAllowedOpcUaEndpoint(config.endpointUrl);
    this.pollIntervalMs = Math.max(250, Math.min(30_000, config.pollIntervalMs ?? 1000));
    this.timeoutMs = Math.max(300, Math.min(15_000, config.timeoutMs ?? 2500));
    this.bearerToken = config.bearerToken?.trim() || undefined;
    this.nodes = config.nodes;
  }

  start(onSample: (sample: LiveTelemetrySample) => void): void {
    if (this.timer) return;
    this.stopped = false;
    const poll = async () => {
      if (this.inFlight || this.stopped) return;
      this.inFlight = true;
      const ac = new AbortController();
      const t = setTimeout(() => ac.abort(), this.timeoutMs);
      try {
        const headers: Record<string, string> = { Accept: 'application/json' };
        if (this.bearerToken) headers.Authorization = `Bearer ${this.bearerToken}`;
        const res = await fetch(this.url.toString(), {
          method: 'GET',
          headers,
          signal: ac.signal,
        });
        let tags: Record<string, CellValue>;
        if (res.ok) {
          const payload = (await res.json()) as unknown;
          tags = extractOpcUaPayloadTags(payload, this.nodes);
        } else {
          tags = Object.fromEntries(this.nodes.map((n) => [n.tag, null]));
        }
        if (!this.stopped) {
          onSample({
            timestamp: new Date().toISOString(),
            tags,
            source: `opcua_rest://${this.url.host}`,
          });
        }
      } catch {
        if (!this.stopped) {
          onSample({
            timestamp: new Date().toISOString(),
            tags: Object.fromEntries(this.nodes.map((n) => [n.tag, null])),
            source: `opcua_rest://${this.url.host}`,
          });
        }
      } finally {
        clearTimeout(t);
        this.inFlight = false;
      }
    };
    void poll();
    this.timer = setInterval(() => void poll(), this.pollIntervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
