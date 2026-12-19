import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '@relayflow/db';
import {
  getScopesForRole,
  TOKEN_SCOPES,
  type ApiEnv,
  type TokenScope,
  type UserRole,
} from '@relayflow/shared';
import {
  API_TOKEN_PREFIX,
  deriveJwtSecret,
  hashApiToken,
  verifyJwt,
} from '@relayflow/shared/security';

export interface AuthContext {
  mode: 'root-key' | 'api-token' | 'jwt' | 'guest-demo';
  userId: string;
  email: string;
  name: string;
  role: UserRole;
  scopes: TokenScope[];
  tokenId?: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    authContext?: AuthContext;
  }
}

export class AuthRejectionError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'AuthRejectionError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const GUEST_DEMO_SCOPES: readonly TokenScope[] = [
  'runs:read',
  'ingest:write',
  'workflows:write',
  'dlq:replay',
];

function safeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function extractPresentedCredential(
  request: FastifyRequest,
  allowQueryToken = false,
): string | undefined {
  const headerApiKey = request.headers['x-api-key'];
  if (typeof headerApiKey === 'string' && headerApiKey.trim().length > 0) {
    return headerApiKey.trim();
  }

  const authHeader = request.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice('Bearer '.length).trim();
    if (bearer.length > 0) return bearer;
  }

  if (allowQueryToken) {
    const query = (request.query ?? {}) as Record<string, unknown>;
    if (typeof query.token === 'string' && query.token.trim().length > 0) {
      return query.token.trim();
    }
  }

  return undefined;
}

/**
 * Resolves a request credential into an authenticated AuthContext (or Guest Demo context
 * when `DEMO_MODE=true` and `allowGuestDemo=true`), throwing `AuthRejectionError` on
 * invalid/expired/revoked credentials or missing required auth.
 */
export async function resolveAuthContext(
  request: FastifyRequest,
  env: ApiEnv,
  options: { allowGuestDemo?: boolean; allowQueryToken?: boolean } = {},
): Promise<AuthContext> {
  const { allowGuestDemo = true, allowQueryToken = false } = options;
  const credential = extractPresentedCredential(request, allowQueryToken);

  if (!credential) {
    if (env.DEMO_MODE && allowGuestDemo) {
      return {
        mode: 'guest-demo',
        userId: 'guest-demo',
        email: 'guest@relayflow.dev',
        name: 'Sandbox Guest',
        role: 'OPERATOR',
        scopes: [...GUEST_DEMO_SCOPES],
      };
    }
    throw new AuthRejectionError(
      401,
      'UNAUTHORIZED',
      'Authentication required: provide Authorization Bearer JWT or x-api-key.',
    );
  }

  if (safeEquals(credential, env.RELAYFLOW_API_KEY)) {
    return {
      mode: 'root-key',
      userId: 'system',
      email: 'system@relayflow.dev',
      name: 'Root API Key',
      role: 'ADMIN',
      scopes: getScopesForRole('ADMIN'),
    };
  }

  if (credential.startsWith(API_TOKEN_PREFIX)) {
    const tokenHash = hashApiToken(credential);
    const tokenRow = await prisma.apiToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!tokenRow) {
      throw new AuthRejectionError(401, 'UNAUTHORIZED', 'Invalid API access token.');
    }
    if (tokenRow.revokedAt) {
      throw new AuthRejectionError(401, 'TOKEN_REVOKED', 'API access token has been revoked.');
    }
    if (tokenRow.expiresAt && tokenRow.expiresAt.getTime() <= Date.now()) {
      throw new AuthRejectionError(401, 'TOKEN_EXPIRED', 'API access token has expired.');
    }

    prisma.apiToken
      .update({
        where: { id: tokenRow.id },
        data: { lastUsedAt: new Date() },
      })
      .catch(() => undefined);

    const roleMaxScopes = getScopesForRole(tokenRow.user.role);
    const granted = tokenRow.scopes.filter(
      (s): s is TokenScope =>
        TOKEN_SCOPES.includes(s as TokenScope) && roleMaxScopes.includes(s as TokenScope),
    );

    return {
      mode: 'api-token',
      tokenId: tokenRow.id,
      userId: tokenRow.user.id,
      email: tokenRow.user.email,
      name: tokenRow.user.name,
      role: tokenRow.user.role,
      scopes: granted,
    };
  }

  const jwtSecret = deriveJwtSecret(env.HMAC_MASTER_SECRET, env.JWT_SECRET);
  const claims = verifyJwt(credential, jwtSecret);
  if (!claims) {
    throw new AuthRejectionError(401, 'UNAUTHORIZED', 'Invalid or expired authentication token.');
  }

  const user = await prisma.user.findUnique({ where: { id: claims.sub } });
  if (!user) {
    throw new AuthRejectionError(401, 'UNAUTHORIZED', 'Authenticated account no longer exists.');
  }

  return {
    mode: 'jwt',
    userId: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    scopes: getScopesForRole(user.role),
  };
}

export type AuthPreHandler = (
  request: FastifyRequest,
  reply: FastifyReply,
) => Promise<void>;

export interface AuthGuards {
  requireScope: (scope?: TokenScope, opts?: { allowGuestDemo?: boolean }) => AuthPreHandler;
  legacyDefaultGuard: AuthPreHandler;
}

export function createAuthGuards(env: ApiEnv): AuthGuards {
  const requireScope = (
    requiredScope?: TokenScope,
    opts: { allowGuestDemo?: boolean } = {},
  ): AuthPreHandler => {
    const { allowGuestDemo = true } = opts;
    return async function scopeAuthPreHandler(request, reply) {
      let ctx: AuthContext;
      try {
        ctx = await resolveAuthContext(request, env, { allowGuestDemo });
      } catch (err) {
        if (err instanceof AuthRejectionError) {
          return reply.status(err.statusCode).send({
            error: err.code,
            message: err.message,
          });
        }
        throw err;
      }

      request.authContext = ctx;

      if (requiredScope && !ctx.scopes.includes(requiredScope)) {
        return reply.status(403).send({
          error: 'FORBIDDEN',
          message: `Insufficient permissions: missing required scope "${requiredScope}" for role "${ctx.role}".`,
          requiredScope,
          grantedScopes: ctx.scopes,
        });
      }
    };
  };

  return {
    requireScope,
    legacyDefaultGuard: requireScope('ingest:write'),
  };
}

/**
 * Legacy helper preserving backwards compatibility for tests/routes expecting a single preHandler.
 */
export function createAuthPreHandler(env: ApiEnv): AuthPreHandler {
  return createAuthGuards(env).legacyDefaultGuard;
}
