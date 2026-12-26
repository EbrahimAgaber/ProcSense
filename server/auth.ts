import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { UnauthorizedError } from './errors.ts';

function resolveSessionSecret(): string {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16) {
    return process.env.SESSION_SECRET.trim();
  }
  const dataDir = (process.env.DATA_DIR ?? '').trim();
  if (dataDir && dataDir !== ':memory:') {
    try {
      const secretPath = path.resolve(dataDir, '.session_secret');
      if (fs.existsSync(secretPath)) {
        const stored = fs.readFileSync(secretPath, 'utf8').trim();
        if (stored.length >= 16) return stored;
      }
      fs.mkdirSync(path.dirname(secretPath), { recursive: true });
      const generated = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(secretPath, generated, { encoding: 'utf8', mode: 0o600 });
      return generated;
    } catch {
      // Fallback to ephemeral secret if DATA_DIR is read-only
    }
  }
  return crypto.randomBytes(32).toString('hex');
}

const SECRET_KEY = resolveSessionSecret();

const SESSION_TTL_HOURS = Math.max(1, Math.min(168, Number(process.env.SESSION_TTL_HOURS) || 12));
export const SESSION_TTL_MS = SESSION_TTL_HOURS * 60 * 60 * 1000; // Default 12 hours
const LOCAL_WORKSTATION_SESSION_ID = 'sess_local_workstation';

export interface AuthenticatedRequest extends Request {
  sessionId?: string;
}

function signPayload(payloadB64: string): string {
  return crypto.createHmac('sha256', SECRET_KEY).update(payloadB64).digest('base64url');
}

export function createSessionToken(existingSessionId?: string): {
  token: string;
  sessionId: string;
  expiresAt: number;
} {
  const isSingleTenant =
    process.env.PROCSENSE_SINGLE_TENANT === '1' || process.env.PROCSENSE_SINGLE_TENANT === 'true';
  const sessionId = isSingleTenant
    ? LOCAL_WORKSTATION_SESSION_ID
    : existingSessionId && existingSessionId.startsWith('sess_')
      ? existingSessionId
      : `sess_${crypto.randomBytes(12).toString('hex')}`;
  const expiresAt = Date.now() + SESSION_TTL_MS;
  const payloadB64 = Buffer.from(JSON.stringify({ sid: sessionId, exp: expiresAt })).toString('base64url');
  const sig = signPayload(payloadB64);
  return {
    token: `${payloadB64}.${sig}`,
    sessionId,
    expiresAt,
  };
}

export function verifySessionToken(token: string): string {
  if (!token || typeof token !== 'string') {
    throw new UnauthorizedError('Missing session token.');
  }
  const parts = token.split('.');
  if (parts.length !== 2) {
    throw new UnauthorizedError('Malformed session token.');
  }
  const [payloadB64, providedSig] = parts;
  const expectedSig = signPayload(payloadB64);

  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    throw new UnauthorizedError('Invalid session token signature.');
  }

  let parsed: { sid?: unknown; exp?: unknown };
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      sid?: unknown;
      exp?: unknown;
    };
  } catch {
    throw new UnauthorizedError('Corrupted session token payload.');
  }

  if (typeof parsed.sid !== 'string' || !parsed.sid.startsWith('sess_')) {
    throw new UnauthorizedError('Invalid session identifier.');
  }
  if (typeof parsed.exp !== 'number' || !Number.isFinite(parsed.exp) || Date.now() > parsed.exp) {
    throw new UnauthorizedError('Session token expired.');
  }

  return parsed.sid;
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    const token = header.slice(7).trim();
    return token.length > 0 ? token : null;
  }
  // Browser EventSource cannot send custom Authorization headers: permit ?token= on SSE endpoints only
  if (req.method === 'GET' && req.path.endsWith('/events') && typeof req.query.token === 'string') {
    const qTok = req.query.token.trim();
    return qTok.length > 0 ? qTok : null;
  }
  return null;
}

export function requireSession(req: AuthenticatedRequest, _res: Response, next: NextFunction): void {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      throw new UnauthorizedError('Authorization Bearer session token required.');
    }
    req.sessionId = verifySessionToken(token);
    next();
  } catch (err) {
    next(err);
  }
}
