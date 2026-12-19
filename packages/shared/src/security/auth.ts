import crypto from 'node:crypto';
import {
  TOKEN_SCOPES,
  USER_ROLES,
  type TokenScope,
  type UserRole,
} from '../rbac.js';

const SCRYPT_KEY_BYTES = 64;
const SCRYPT_SALT_BYTES = 16;
const SCRYPT_COST = 16_384;
const SCRYPT_BLOCK_SIZE = 8;
const SCRYPT_PARALLELIZATION = 1;

function scryptAsync(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(
      password,
      salt,
      SCRYPT_KEY_BYTES,
      { N: SCRYPT_COST, r: SCRYPT_BLOCK_SIZE, p: SCRYPT_PARALLELIZATION },
      (err, derivedKey) => {
        if (err) reject(err);
        else resolve(derivedKey);
      },
    );
  });
}

/**
 * Hashes a plaintext password using per-user random salt and Node scrypt.
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(SCRYPT_SALT_BYTES);
  const derived = await scryptAsync(password, salt);
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}

/**
 * Verifies a plaintext password against a stored `scrypt$salt$hash` record in constant time.
 */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, saltHex, hashHex] = parts;
  if (!saltHex || !hashHex) return false;

  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(hashHex, 'hex');
  if (salt.length !== SCRYPT_SALT_BYTES || expected.length !== SCRYPT_KEY_BYTES) {
    return false;
  }

  const actual = await scryptAsync(password, salt);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export interface JwtSignInput {
  sub: string;
  email: string;
  name: string;
  role: UserRole;
  scopes: TokenScope[];
}

export interface VerifiedJwtClaims extends JwtSignInput {
  iat: number;
  exp: number;
}

/**
 * Derives an isolated HS256 signing key when an explicit JWT_SECRET override is unset.
 */
export function deriveJwtSecret(hmacMasterSecret: string, explicitJwtSecret?: string): string {
  if (explicitJwtSecret && explicitJwtSecret.length >= 32) {
    return explicitJwtSecret;
  }
  return crypto
    .createHmac('sha256', hmacMasterSecret)
    .update('relayflow:jwt-hs256:v1')
    .digest('hex');
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecodeJson<T>(segment: string): T | null {
  try {
    const raw = Buffer.from(segment, 'base64url').toString('utf8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function signJwt(
  claims: JwtSignInput,
  secret: string,
  ttlSeconds = 86_400,
  nowSec = Math.floor(Date.now() / 1000),
): string {
  const headerB64 = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload: VerifiedJwtClaims = {
    ...claims,
    iat: nowSec,
    exp: nowSec + ttlSeconds,
  };
  const payloadB64 = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${headerB64}.${payloadB64}`;
  const sigB64 = crypto.createHmac('sha256', secret).update(signingInput).digest('base64url');
  return `${signingInput}.${sigB64}`;
}

export function verifyJwt(
  token: string,
  secret: string,
  nowSec = Math.floor(Date.now() / 1000),
): VerifiedJwtClaims | null {
  const segments = token.split('.');
  if (segments.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = segments;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  const header = base64UrlDecodeJson<{ alg?: unknown; typ?: unknown }>(headerB64);
  if (!header || header.alg !== 'HS256' || header.typ !== 'JWT') return null;

  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(`${headerB64}.${payloadB64}`)
    .digest();
  const actualSig = Buffer.from(sigB64, 'base64url');
  if (actualSig.length !== expectedSig.length || !crypto.timingSafeEqual(actualSig, expectedSig)) {
    return null;
  }

  const payload = base64UrlDecodeJson<Partial<VerifiedJwtClaims>>(payloadB64);
  if (!payload || typeof payload.sub !== 'string' || typeof payload.email !== 'string') {
    return null;
  }
  if (typeof payload.exp !== 'number' || typeof payload.iat !== 'number' || payload.exp <= nowSec) {
    return null;
  }
  if (!payload.role || !USER_ROLES.includes(payload.role)) {
    return null;
  }
  if (
    !Array.isArray(payload.scopes) ||
    payload.scopes.some((s) => !TOKEN_SCOPES.includes(s as TokenScope))
  ) {
    return null;
  }

  return {
    sub: payload.sub,
    email: payload.email,
    name: typeof payload.name === 'string' ? payload.name : payload.email,
    role: payload.role,
    scopes: payload.scopes,
    iat: payload.iat,
    exp: payload.exp,
  };
}

export const API_TOKEN_PREFIX = 'rf_tok_';

export function hashApiToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

/**
 * Creates a cryptographically random scoped API token (`rf_tok_...`), its display prefix,
 * and its SHA-256 hash so plaintext tokens never touch database storage.
 */
export function generateApiToken(): {
  rawToken: string;
  tokenPrefix: string;
  tokenHash: string;
} {
  const rawToken = `${API_TOKEN_PREFIX}${crypto.randomBytes(24).toString('hex')}`;
  return {
    rawToken,
    tokenPrefix: rawToken.slice(0, 15),
    tokenHash: hashApiToken(rawToken),
  };
}
