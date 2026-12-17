import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ApiEnv } from '@relayflow/shared';

function safeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export type AuthPreHandler = (
  request: FastifyRequest,
  reply: FastifyReply,
) => Promise<void>;

/**
 * Verifies API key authentication or permits sandboxed demo traffic when DEMO_MODE=true.
 * If a caller explicitly sends an invalid API key, it is always rejected with 401.
 */
export function createAuthPreHandler(env: ApiEnv): AuthPreHandler {
  return async function authPreHandler(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> {
    const headerApiKey = request.headers['x-api-key'];
    const authHeader = request.headers.authorization;

    let presentedKey: string | undefined;
    if (typeof headerApiKey === 'string' && headerApiKey.trim().length > 0) {
      presentedKey = headerApiKey.trim();
    } else if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      presentedKey = authHeader.slice('Bearer '.length).trim();
    }

    if (presentedKey) {
      if (!safeEquals(presentedKey, env.RELAYFLOW_API_KEY)) {
        return reply.status(401).send({
          error: 'UNAUTHORIZED',
          message: 'Invalid API key provided.',
        });
      }
      return;
    }

    if (env.DEMO_MODE) {
      return;
    }

    return reply.status(401).send({
      error: 'UNAUTHORIZED',
      message: 'Missing x-api-key or Bearer token.',
    });
  };
}
