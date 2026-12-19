import type { FastifyInstance } from 'fastify';
import { prisma } from '@relayflow/db';
import {
  createApiTokenSchema,
  TOKEN_SCOPES,
  type ApiTokenDto,
  type TokenScope,
} from '@relayflow/shared';
import { generateApiToken } from '@relayflow/shared/security';
import type { AuthPreHandler } from '../plugins/auth.js';

function serializeToken(row: {
  id: string;
  name: string;
  tokenPrefix: string;
  scopes: string[];
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}): ApiTokenDto {
  return {
    id: row.id,
    name: row.name,
    tokenPrefix: row.tokenPrefix,
    scopes: row.scopes.filter((s): s is TokenScope => TOKEN_SCOPES.includes(s as TokenScope)),
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function registerTokenRoutes(
  app: FastifyInstance,
  options: { requireTokenManager: AuthPreHandler },
): Promise<void> {
  app.get(
    '/v1/tokens',
    { preHandler: options.requireTokenManager },
    async (request) => {
      const auth = request.authContext!;
      const rows = await prisma.apiToken.findMany({
        where: auth.mode === 'root-key' ? undefined : { userId: auth.userId },
        orderBy: { createdAt: 'desc' },
        take: 100,
      });

      return { tokens: rows.map(serializeToken) };
    },
  );

  app.post(
    '/v1/tokens',
    { preHandler: options.requireTokenManager },
    async (request, reply) => {
      const auth = request.authContext!;
      const body = createApiTokenSchema.parse(request.body ?? {});

      let ownerUserId = auth.userId;
      if (auth.mode === 'root-key') {
        const admin = await prisma.user.findFirst({
          where: { role: 'ADMIN' },
          orderBy: { createdAt: 'asc' },
        });
        if (!admin) {
          return reply.status(400).send({
            error: 'NO_ADMIN_USER',
            message: 'Sign in with a user account or run seed before issuing DB tokens.',
          });
        }
        ownerUserId = admin.id;
      }

      const generated = generateApiToken();
      const expiresAt =
        typeof body.expiresInDays === 'number'
          ? new Date(Date.now() + body.expiresInDays * 86_400_000)
          : null;

      const created = await prisma.apiToken.create({
        data: {
          userId: ownerUserId,
          name: body.name,
          tokenPrefix: generated.tokenPrefix,
          tokenHash: generated.tokenHash,
          scopes: Array.from(new Set(body.scopes)),
          expiresAt,
        },
      });

      return reply.status(201).send({
        token: generated.rawToken,
        record: serializeToken(created),
      });
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/v1/tokens/:id',
    { preHandler: options.requireTokenManager },
    async (request, reply) => {
      const auth = request.authContext!;
      const { id } = request.params;

      const existing = await prisma.apiToken.findUnique({ where: { id } });
      if (!existing || (auth.mode !== 'root-key' && existing.userId !== auth.userId)) {
        return reply.status(404).send({
          error: 'TOKEN_NOT_FOUND',
          message: `API token "${id}" was not found.`,
        });
      }

      const updated = await prisma.apiToken.update({
        where: { id },
        data: { revokedAt: existing.revokedAt ?? new Date() },
      });

      return { token: serializeToken(updated) };
    },
  );
}
