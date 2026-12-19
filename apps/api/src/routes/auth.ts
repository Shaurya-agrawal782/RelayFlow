import type { FastifyInstance } from 'fastify';
import { prisma, type UserRole } from '@relayflow/db';
import {
  getScopesForRole,
  loginAuthSchema,
  registerAuthSchema,
  USER_ROLES,
  type ApiEnv,
  type AuthSessionResponse,
} from '@relayflow/shared';
import {
  deriveJwtSecret,
  hashPassword,
  signJwt,
  verifyPassword,
} from '@relayflow/shared/security';
import { z } from 'zod';
import { AuthRejectionError, resolveAuthContext } from '../plugins/auth.js';

const JWT_TTL_SECONDS = 86_400; // 24 hours

const demoLoginSchema = z.object({
  role: z.enum(USER_ROLES),
});

function buildSessionResponse(
  user: { id: string; email: string; name: string; role: UserRole; createdAt: Date },
  env: ApiEnv,
): AuthSessionResponse {
  const scopes = getScopesForRole(user.role);
  const secret = deriveJwtSecret(env.HMAC_MASTER_SECRET, env.JWT_SECRET);
  const nowSec = Math.floor(Date.now() / 1000);
  const token = signJwt(
    {
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      scopes,
    },
    secret,
    JWT_TTL_SECONDS,
    nowSec,
  );

  return {
    token,
    expiresAt: new Date((nowSec + JWT_TTL_SECONDS) * 1000).toISOString(),
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      scopes,
      createdAt: user.createdAt.toISOString(),
    },
  };
}

export async function registerAuthRoutes(
  app: FastifyInstance,
  options: { env: ApiEnv },
): Promise<void> {
  app.get('/v1/auth/providers', async () => ({
    password: true,
    demoRoleSwitch: options.env.DEMO_MODE,
    scopedTokens: true,
  }));

  app.post('/v1/auth/register', async (request, reply) => {
    const body = registerAuthSchema.parse(request.body ?? {});

    const existing = await prisma.user.findUnique({ where: { email: body.email } });
    if (existing) {
      return reply.status(409).send({
        error: 'EMAIL_EXISTS',
        message: 'An account with this email already exists.',
      });
    }

    const passwordHash = await hashPassword(body.password);
    // Public registrations always receive OPERATOR role; ADMIN elevation is never self-assigned.
    const created = await prisma.user.create({
      data: {
        email: body.email,
        name: body.name,
        passwordHash,
        role: 'OPERATOR',
      },
    });

    return reply.status(201).send(buildSessionResponse(created, options.env));
  });

  app.post('/v1/auth/login', async (request, reply) => {
    const body = loginAuthSchema.parse(request.body ?? {});
    const user = await prisma.user.findUnique({ where: { email: body.email } });
    if (!user) {
      return reply.status(401).send({
        error: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      });
    }

    const valid = await verifyPassword(body.password, user.passwordHash);
    if (!valid) {
      return reply.status(401).send({
        error: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      });
    }

    return buildSessionResponse(user, options.env);
  });

  app.post('/v1/auth/demo-login', async (request, reply) => {
    if (!options.env.DEMO_MODE) {
      return reply.status(403).send({
        error: 'DEMO_MODE_DISABLED',
        message: 'One-click demo sign-in is disabled when DEMO_MODE=false.',
      });
    }

    const { role } = demoLoginSchema.parse(request.body ?? {});
    const demoEmailMap: Record<UserRole, string> = {
      ADMIN: 'admin@relayflow.dev',
      OPERATOR: 'operator@relayflow.dev',
      VIEWER: 'viewer@relayflow.dev',
    };

    const user = await prisma.user.findUnique({
      where: { email: demoEmailMap[role] },
    });

    if (!user) {
      return reply.status(404).send({
        error: 'DEMO_USER_NOT_SEEDED',
        message: `Demo user for role "${role}" is not seeded yet. Run database seed first.`,
      });
    }

    return buildSessionResponse(user, options.env);
  });

  app.get('/v1/auth/me', async (request, reply) => {
    try {
      const ctx = await resolveAuthContext(request, options.env, { allowGuestDemo: false });
      return {
        authenticated: true,
        mode: ctx.mode,
        user: {
          id: ctx.userId,
          email: ctx.email,
          name: ctx.name,
          role: ctx.role,
          scopes: ctx.scopes,
        },
      };
    } catch (err) {
      if (err instanceof AuthRejectionError) {
        return reply.status(err.statusCode).send({
          error: err.code,
          message: err.message,
        });
      }
      throw err;
    }
  });
}
