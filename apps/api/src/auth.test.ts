import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { disconnectDb, prisma } from '@relayflow/db';
import { parseApiEnv } from '@relayflow/shared';
import { buildApiServer, type RelayFlowApiServer } from './app.js';
import { loadEnvIfMissing } from './lib/env.js';

loadEnvIfMissing();

describe('Authentication, Scoped API Tokens & RBAC Authorization', () => {
  let demoServer: RelayFlowApiServer;
  let strictServer: RelayFlowApiServer;
  const createdUserIds: string[] = [];
  const createdWorkflowIds: string[] = [];
  const createdTokenIds: string[] = [];
  const suffix = Date.now();
  const demoQueue = `relayflow-auth-demo-${suffix}`;
  const strictQueue = `relayflow-auth-strict-${suffix}`;

  beforeAll(async () => {
    const baseEnv = parseApiEnv({
      ...process.env,
      DEMO_MODE: 'true',
      RELAYFLOW_API_KEY: 'rf_test_root_key_12345',
    });
    const strictEnv = parseApiEnv({
      ...process.env,
      DEMO_MODE: 'false',
      RELAYFLOW_API_KEY: 'rf_test_root_key_12345',
    });

    demoServer = await buildApiServer({ env: baseEnv, logger: false, queueName: demoQueue });
    strictServer = await buildApiServer({ env: strictEnv, logger: false, queueName: strictQueue });
  });

  afterAll(async () => {
    await demoServer.queueRuntime.stepsQueue.obliterate({ force: true }).catch(() => undefined);
    await strictServer.queueRuntime.stepsQueue.obliterate({ force: true }).catch(() => undefined);

    if (createdTokenIds.length > 0) {
      await prisma.apiToken.deleteMany({ where: { id: { in: createdTokenIds } } });
    }
    if (createdWorkflowIds.length > 0) {
      await prisma.workflow.deleteMany({ where: { id: { in: createdWorkflowIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }

    await demoServer.close();
    await strictServer.close();
    await disconnectDb();
  });

  it('registers user as OPERATOR (ignoring role injection), verifies scrypt login, and protects /v1/auth/me', async () => {
    const email = `op-${suffix}@example.com`;
    const reg = await demoServer.app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: {
        email,
        name: 'Test Operator',
        password: 'StrongPassword123',
        role: 'ADMIN', // attempt privilege escalation; must stay OPERATOR
      },
    });

    expect(reg.statusCode).toBe(201);
    const regBody = reg.json() as {
      token: string;
      user: { id: string; email: string; role: string; scopes: string[] };
    };
    createdUserIds.push(regBody.user.id);
    expect(regBody.user.email).toBe(email);
    expect(regBody.user.role).toBe('OPERATOR');
    expect(regBody.user.scopes).not.toContain('workflows:write');
    expect(regBody.user.scopes).not.toContain('tokens:manage');

    const dup = await demoServer.app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { email, name: 'Dup', password: 'StrongPassword123' },
    });
    expect(dup.statusCode).toBe(409);

    const badLogin = await demoServer.app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email, password: 'WrongPassword!' },
    });
    expect(badLogin.statusCode).toBe(401);

    const okLogin = await demoServer.app.inject({
      method: 'POST',
      url: '/v1/auth/login',
      payload: { email, password: 'StrongPassword123' },
    });
    expect(okLogin.statusCode).toBe(200);
    const loginToken = (okLogin.json() as { token: string }).token;

    const meAnon = await demoServer.app.inject({ method: 'GET', url: '/v1/auth/me' });
    expect(meAnon.statusCode).toBe(401);

    const meAuth = await demoServer.app.inject({
      method: 'GET',
      url: '/v1/auth/me',
      headers: { authorization: `Bearer ${loginToken}` },
    });
    expect(meAuth.statusCode).toBe(200);
    expect((meAuth.json() as { user: { role: string } }).user.role).toBe('OPERATOR');
  });

  it('enforces RBAC roles across VIEWER, OPERATOR, and ADMIN and disables demo-login when DEMO_MODE=false', async () => {
    const strictDemoRes = await strictServer.app.inject({
      method: 'POST',
      url: '/v1/auth/demo-login',
      payload: { role: 'ADMIN' },
    });
    expect(strictDemoRes.statusCode).toBe(403);

    const strictAnonWorkflows = await strictServer.app.inject({
      method: 'GET',
      url: '/v1/workflows',
    });
    expect(strictAnonWorkflows.statusCode).toBe(401);

    const viewerLogin = await demoServer.app.inject({
      method: 'POST',
      url: '/v1/auth/demo-login',
      payload: { role: 'VIEWER' },
    });
    expect(viewerLogin.statusCode).toBe(200);
    const viewerJwt = (viewerLogin.json() as { token: string }).token;

    // VIEWER can read workflows on strict server (has runs:read)
    const viewerRead = await strictServer.app.inject({
      method: 'GET',
      url: '/v1/workflows',
      headers: { authorization: `Bearer ${viewerJwt}` },
    });
    expect(viewerRead.statusCode).toBe(200);

    // VIEWER is forbidden from ingesting events or mutating workflows (403)
    const viewerIngest = await strictServer.app.inject({
      method: 'POST',
      url: '/v1/ingest/orders.ingest',
      headers: { authorization: `Bearer ${viewerJwt}` },
      payload: { payload: { test: true } },
    });
    expect(viewerIngest.statusCode).toBe(403);

    const adminLogin = await demoServer.app.inject({
      method: 'POST',
      url: '/v1/auth/demo-login',
      payload: { role: 'ADMIN' },
    });
    expect(adminLogin.statusCode).toBe(200);
    const adminJwt = (adminLogin.json() as { token: string }).token;

    const wfCreate = await strictServer.app.inject({
      method: 'POST',
      url: '/v1/workflows',
      headers: { authorization: `Bearer ${adminJwt}` },
      payload: {
        name: 'RBAC Protected Pipeline',
        slug: `rbac-wf-${suffix}`,
        rateLimitRps: 10,
        isActive: true,
        nodes: [
          {
            id: 't1',
            type: 'TRIGGER',
            label: 'Trigger',
            position: { x: 0, y: 0 },
            config: {},
          },
        ],
        edges: [],
      },
    });
    expect(wfCreate.statusCode).toBe(201);
    createdWorkflowIds.push((wfCreate.json() as { workflow: { id: string } }).workflow.id);
  });

  it('issues SHA-256 hashed scoped API tokens, enforces scopes with 403, and rejects revoked tokens with 401', async () => {
    const adminLogin = await demoServer.app.inject({
      method: 'POST',
      url: '/v1/auth/demo-login',
      payload: { role: 'ADMIN' },
    });
    const adminJwt = (adminLogin.json() as { token: string }).token;

    // Guest demo traffic cannot mint tokens (401)
    const guestCreate = await demoServer.app.inject({
      method: 'POST',
      url: '/v1/tokens',
      payload: { name: 'Guest Attempt', scopes: ['runs:read'] },
    });
    expect(guestCreate.statusCode).toBe(401);

    // ADMIN creates a read-only API token
    const tokenRes = await demoServer.app.inject({
      method: 'POST',
      url: '/v1/tokens',
      headers: { authorization: `Bearer ${adminJwt}` },
      payload: {
        name: `CI Read Token ${suffix}`,
        scopes: ['runs:read'],
        expiresInDays: 30,
      },
    });
    expect(tokenRes.statusCode).toBe(201);
    const { token: rawApiToken, record } = tokenRes.json() as {
      token: string;
      record: { id: string; tokenPrefix: string; scopes: string[] };
    };
    expect(rawApiToken.startsWith('rf_tok_')).toBe(true);
    expect(record.scopes).toEqual(['runs:read']);
    createdTokenIds.push(record.id);

    // Verify DB stores SHA-256 hash, never plaintext
    const dbRow = await prisma.apiToken.findUnique({ where: { id: record.id } });
    expect(dbRow).toBeTruthy();
    expect(dbRow?.tokenHash).not.toBe(rawApiToken);
    expect(dbRow?.tokenHash).toMatch(/^[a-f0-9]{64}$/);

    // Valid scoped token succeeds for GET /v1/workflows on strict server
    const allowedRead = await strictServer.app.inject({
      method: 'GET',
      url: '/v1/workflows',
      headers: { 'x-api-key': rawApiToken },
    });
    expect(allowedRead.statusCode).toBe(200);

    // Same read-only token fails with 403 FORBIDDEN when hitting ingest:write endpoint
    const deniedWrite = await strictServer.app.inject({
      method: 'POST',
      url: '/v1/ingest/orders.ingest',
      headers: { 'x-api-key': rawApiToken },
      payload: { payload: { order: 1 } },
    });
    expect(deniedWrite.statusCode).toBe(403);
    expect((deniedWrite.json() as { error: string }).error).toBe('FORBIDDEN');

    // WebSocket upgrade check rejects unprivileged token missing runs:read
    const ingestOnlyRes = await demoServer.app.inject({
      method: 'POST',
      url: '/v1/tokens',
      headers: { authorization: `Bearer ${adminJwt}` },
      payload: { name: `Ingest Only ${suffix}`, scopes: ['ingest:write'] },
    });
    const ingestOnlyJson = ingestOnlyRes.json() as { token: string; record: { id: string } };
    const ingestOnlyToken = ingestOnlyJson.token;
    createdTokenIds.push(ingestOnlyJson.record.id);

    const wsDenied = await strictServer.app.inject({
      method: 'GET',
      url: `/v1/stream/live?token=${encodeURIComponent(ingestOnlyToken)}`,
    });
    expect(wsDenied.statusCode).toBe(403);

    // Revoke the read-only token and confirm immediate 401 rejection
    const revokeRes = await demoServer.app.inject({
      method: 'DELETE',
      url: `/v1/tokens/${record.id}`,
      headers: { authorization: `Bearer ${adminJwt}` },
    });
    expect(revokeRes.statusCode).toBe(200);

    const revokedAttempt = await strictServer.app.inject({
      method: 'GET',
      url: '/v1/workflows',
      headers: { 'x-api-key': rawApiToken },
    });
    expect(revokedAttempt.statusCode).toBe(401);
    expect((revokedAttempt.json() as { error: string }).error).toBe('TOKEN_REVOKED');
  });
});
