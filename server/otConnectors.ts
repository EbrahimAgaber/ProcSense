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
    this.cfg = {
      host: config.host.trim(),
      port: config.port ?? 502,
      unitId: config.unitId ?? 1,
      pollIntervalMs: Math.max(250, config.pollIntervalMs ?? 1000),
      timeoutMs: Math.max(300, config.timeoutMs ?? 2000),
      registers: config.registers,
    };
  }

  start(onSample: (sample: LiveTelemetrySample) => void): void {
    if (this.timer) return;
    const poll = async () => {
      const tags: Record<string, CellValue> = {};
      for (const reg of this.cfg.registers) {
        const qty = reg.dataType === 'float32' ? 2 : 1;
        try {
          const words = await readModbusRegistersOnce(
            this.cfg.host,
            this.cfg.port,
            this.cfg.unitId,
            reg.functionCode ?? 3,
            reg.address,
            qty,
            this.cfg.timeoutMs,
            this.txCounter++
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
      onSample({
        timestamp: new Date().toISOString(),
        tags,
        source: `modbus_tcp://${this.cfg.host}:${this.cfg.port}`,
      });
    };
    void poll();
    this.timer = setInterval(() => void poll(), this.cfg.pollIntervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
