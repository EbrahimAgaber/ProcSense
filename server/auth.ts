import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { UnauthorizedError } from './errors.ts';

const SECRET_KEY =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

export interface AuthenticatedRequest extends Request {
  sessionId?: string;
}

function signPayload(payloadB64: string): string {
  return crypto.createHmac('sha256', SECRET_KEY).update(payloadB64).digest('base64url');
}

export function createSessionToken(): { token: string; sessionId: string; expiresAt: number } {
  const sessionId = `sess_${crypto.randomBytes(12).toString('hex')}`;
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
