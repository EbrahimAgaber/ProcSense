/**
 * Deterministic SHA-256 Provenance & Audit Trail Utilities (21 CFR Part 11 / ISO 9001).
 * Uses Node.js built-in node:crypto with zero external dependencies.
 */

import crypto from 'node:crypto';

export const PROCSENSE_SOFTWARE_VERSION = '0.2.0';

export interface ProvenanceStampInput {
  datasetId?: string;
  datasetHash: string;
  algorithm: string;
  params: unknown;
  softwareVersion?: string;
}

export interface ProvenanceStamp {
  timestamp_utc: string;
  algorithm: string;
  dataset_id?: string;
  dataset_sha256: string;
  params_sha256: string;
  software_version: string;
}

/**
 * Compute lowercase hexadecimal SHA-256 digest of a string or binary buffer.
 */
export function sha256Hex(input: string | Buffer | Uint8Array): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function canonicalizeValue(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    if (Object.is(value, -0)) return 0;
    return Number.isFinite(value) ? value : String(value);
  }
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map((item) => canonicalizeValue(item));
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const sortedKeys = Object.keys(obj).sort();
    const out: Record<string, unknown> = {};
    for (const key of sortedKeys) {
      if (obj[key] !== undefined) {
        out[key] = canonicalizeValue(obj[key]);
      }
    }
    return out;
  }
  return String(value);
}

/**
 * Compute a deterministic, key-order-invariant SHA-256 hash of any JSON-serializable object.
 */
export function hashCanonicalObject(obj: unknown): string {
  const canonicalJson = JSON.stringify(canonicalizeValue(obj));
  return sha256Hex(canonicalJson);
}

/**
 * Build a reproducible provenance stamp linking dataset hash, algorithm, parameters, and software version.
 */
export function buildProvenanceStamp(input: ProvenanceStampInput): ProvenanceStamp {
  const stamp: ProvenanceStamp = {
    timestamp_utc: new Date().toISOString(),
    algorithm: input.algorithm,
    dataset_sha256: input.datasetHash,
    params_sha256: hashCanonicalObject(input.params ?? {}),
    software_version: input.softwareVersion ?? PROCSENSE_SOFTWARE_VERSION,
  };
  if (input.datasetId !== undefined) {
    stamp.dataset_id = input.datasetId;
  }
  return stamp;
}
