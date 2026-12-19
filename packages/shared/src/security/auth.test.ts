import { describe, expect, it } from 'vitest';
import { getScopesForRole, hasScope, roleHasScope } from '../rbac.js';
import {
  deriveJwtSecret,
  generateApiToken,
  hashApiToken,
  hashPassword,
  signJwt,
  verifyJwt,
  verifyPassword,
} from './auth.js';

describe('Auth, Scrypt, JWT & RBAC Primitives', () => {
  it('hashes and verifies passwords with unique random salts', async () => {
    const h1 = await hashPassword('RelayFlow#2026');
    const h2 = await hashPassword('RelayFlow#2026');
    expect(h1).not.toBe(h2);
    expect(h1.startsWith('scrypt$')).toBe(true);
    await expect(verifyPassword('RelayFlow#2026', h1)).resolves.toBe(true);
    await expect(verifyPassword('WrongPassword', h1)).resolves.toBe(false);
    await expect(verifyPassword('RelayFlow#2026', 'malformed')).resolves.toBe(false);
  });

  it('signs and verifies HS256 JWTs and rejects tampered or expired tokens', () => {
    const secret = deriveJwtSecret('a'.repeat(64));
    const now = 1_700_000_000;
    const token = signJwt(
      {
        sub: 'user_123',
        email: 'ops@relayflow.dev',
        name: 'Ops User',
        role: 'OPERATOR',
        scopes: getScopesForRole('OPERATOR'),
      },
      secret,
      3600,
      now,
    );

    const decoded = verifyJwt(token, secret, now + 100);
    expect(decoded?.sub).toBe('user_123');
    expect(decoded?.role).toBe('OPERATOR');
    expect(decoded?.scopes).toEqual(['runs:read', 'ingest:write', 'dlq:replay']);

    // Tampered payload rejected
    const parts = token.split('.');
    const forgedPayload = Buffer.from(
      JSON.stringify({ ...decoded, role: 'ADMIN', scopes: getScopesForRole('ADMIN') }),
    ).toString('base64url');
    expect(verifyJwt(`${parts[0]}.${forgedPayload}.${parts[2]}`, secret, now + 100)).toBeNull();

    // Expired token rejected
    expect(verifyJwt(token, secret, now + 3601)).toBeNull();
  });

  it('generates prefixed scoped API tokens and hashes them deterministically', () => {
    const generated = generateApiToken();
    expect(generated.rawToken.startsWith('rf_tok_')).toBe(true);
    expect(generated.tokenPrefix).toBe(generated.rawToken.slice(0, 15));
    expect(hashApiToken(generated.rawToken)).toBe(generated.tokenHash);
    expect(generated.tokenHash).not.toContain(generated.rawToken);
  });

  it('enforces RBAC role scope hierarchy accurately', () => {
    expect(roleHasScope('VIEWER', 'runs:read')).toBe(true);
    expect(roleHasScope('VIEWER', 'dlq:replay')).toBe(false);
    expect(roleHasScope('OPERATOR', 'dlq:replay')).toBe(true);
    expect(roleHasScope('OPERATOR', 'workflows:write')).toBe(false);
    expect(roleHasScope('ADMIN', 'tokens:manage')).toBe(true);
    expect(hasScope(['runs:read', 'ingest:write'], 'ingest:write')).toBe(true);
    expect(hasScope(['runs:read'], 'workflows:write')).toBe(false);
  });
});
