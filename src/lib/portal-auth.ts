import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';

const derivePortalSecret = (): string => {
  if (process.env.DB_PORTAL_SECRET) return process.env.DB_PORTAL_SECRET;
  const seed = [
    process.env.DB_PORTAL_PASSWORD,
    process.env.DATABASE_URL,
    process.env.POSTGRES_URL,
    process.env.SQL_PASSWORD,
    process.env.GEMINI_API_KEY,
    process.env.WHATSAPP_NUMBER,
  ]
    .filter(Boolean)
    .join('|');
  if (seed) {
    return crypto.createHmac('sha256', 'meet-portfolio-portal-secret').update(seed).digest('hex');
  }
  return crypto.randomBytes(32).toString('hex');
};

const PORTAL_SIGNING_SECRET = derivePortalSecret();

const TOKEN_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

function sha256Equal(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function hashPortalPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPortalPassword(
  candidate: string,
  stored: string,
): { valid: boolean; needsRehash: boolean } {
  if (!candidate || !stored) return { valid: false, needsRehash: false };

  if (stored.startsWith('scrypt:')) {
    const parts = stored.split(':');
    if (parts.length !== 3) return { valid: false, needsRehash: false };
    const [, salt, expectedHex] = parts;
    try {
      const derived = crypto.scryptSync(candidate, salt, 64);
      const expected = Buffer.from(expectedHex, 'hex');
      if (derived.length !== expected.length) return { valid: false, needsRehash: false };
      return { valid: crypto.timingSafeEqual(derived, expected), needsRehash: false };
    } catch {
      return { valid: false, needsRehash: false };
    }
  }

  // Supports initial/manual SQL value inserted directly in DB and upgrades it to scrypt on unlock
  const valid = sha256Equal(candidate, stored);
  return { valid, needsRehash: valid };
}

export function verifyEnvPortalPassword(candidate: string, envPasscode: string): boolean {
  if (!candidate || !envPasscode) return false;
  return sha256Equal(candidate, envPasscode);
}

export function issuePortalToken(): string {
  const payload = Buffer.from(
    JSON.stringify({
      scope: 'db_portal',
      iat: Date.now(),
      exp: Date.now() + TOKEN_TTL_MS,
      nonce: crypto.randomBytes(8).toString('hex'),
    }),
  ).toString('base64url');

  const sig = crypto
    .createHmac('sha256', PORTAL_SIGNING_SECRET)
    .update(payload)
    .digest('base64url');

  return `${payload}.${sig}`;
}

export function verifyPortalToken(token: string): boolean {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return false;

  const expectedSig = crypto
    .createHmac('sha256', PORTAL_SIGNING_SECRET)
    .update(payloadB64)
    .digest('base64url');

  if (!sha256Equal(sigB64, expectedSig)) return false;

  try {
    const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      scope?: string;
      exp?: number;
    };
    if (decoded.scope !== 'db_portal') return false;
    if (typeof decoded.exp !== 'number' || decoded.exp < Date.now()) return false;
    return true;
  } catch {
    return false;
  }
}

export function requireDbPortalToken(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const headerToken = req.headers['x-db-portal-token'];
  const bearerHeader = req.headers.authorization;
  const token =
    typeof headerToken === 'string' && headerToken.trim()
      ? headerToken.trim()
      : bearerHeader && bearerHeader.startsWith('Bearer ')
        ? bearerHeader.slice('Bearer '.length).trim()
        : '';

  if (!verifyPortalToken(token)) {
    res.status(401).json({ error: 'Database Portal is locked. Enter the database password to unlock.' });
    return;
  }

  next();
}
