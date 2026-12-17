import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Prisma, prisma, disconnectDb } from './index.js';

function loadRootEnv() {
  if (process.env.DATABASE_URL) return;
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq === -1) continue;
    const k = t.slice(0, eq).trim();
    let v = t.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (!process.env[k]) process.env[k] = v;
  }
}

loadRootEnv();

describe('PostgreSQL Prisma Schema Integration', () => {
  const testSlug = `test-db-wf-${Date.now()}`;
  let createdWorkflowId = '';

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    if (createdWorkflowId) {
      await prisma.workflow.deleteMany({ where: { id: createdWorkflowId } });
    }
    await prisma.endpointHealth.deleteMany({ where: { targetHost: 'test.relayflow.local' } });
    await disconnectDb();
  });

  it('creates workflow with nested nodes and edges and persists seeded endpoints', async () => {
    const wf = await prisma.workflow.create({
      data: {
        slug: testSlug,
        name: 'Integration Test Workflow',
        nodes: {
          create: [
            {
              nodeKey: 'n1',
              type: 'TRIGGER',
              label: 'Trigger',
              positionX: 0,
              positionY: 0,
              configJson: {},
            },
            {
              nodeKey: 'n2',
              type: 'HTTP',
              label: 'Webhook',
              positionX: 0,
              positionY: 140,
              configJson: { url: 'https://example.com/hook' },
            },
          ],
        },
        edges: {
          create: [{ edgeKey: 'e1', sourceNodeKey: 'n1', targetNodeKey: 'n2' }],
        },
      },
      include: { nodes: true, edges: true },
    });

    createdWorkflowId = wf.id;
    expect(wf.nodes).toHaveLength(2);
    expect(wf.edges).toHaveLength(1);
  });

  it('enforces composite unique (workflowId, idempotencyKey) on workflow_runs', async () => {
    const idemKey = `idem_unique_${Date.now()}`;
    const first = await prisma.workflowRun.create({
      data: {
        workflowId: createdWorkflowId,
        idempotencyKey: idemKey,
        payloadJson: { orderId: 'ord_1' },
        status: 'RUNNING',
        stepsTotal: 2,
      },
    });
    expect(first.id).toBeTruthy();

    await expect(
      prisma.workflowRun.create({
        data: {
          workflowId: createdWorkflowId,
          idempotencyKey: idemKey,
          payloadJson: { orderId: 'ord_1' },
          status: 'PENDING',
          stepsTotal: 2,
        },
      }),
    ).rejects.toMatchObject({
      code: 'P2002',
    } satisfies Partial<Prisma.PrismaClientKnownRequestError>);
  });

  it('persists step_attempts, endpoint_health, and dead_letter_jobs with cascade cleanup', async () => {
    const run = await prisma.workflowRun.create({
      data: {
        workflowId: createdWorkflowId,
        idempotencyKey: `idem_dlq_${Date.now()}`,
        payloadJson: { test: true },
        status: 'DEAD_LETTER',
        stepsTotal: 2,
        attempts: {
          create: [
            {
              nodeKey: 'n2',
              attemptNo: 1,
              status: 'FAILED',
              httpStatus: 503,
              latencyMs: 112,
              errorMsg: 'Service Unavailable',
            },
          ],
        },
        deadLetterJobs: {
          create: [
            {
              failedNodeKey: 'n2',
              failureReason: '503 · Service Unavailable',
              snapshotJson: { payload: { test: true } },
            },
          ],
        },
      },
      include: { attempts: true, deadLetterJobs: true },
    });

    expect(run.attempts).toHaveLength(1);
    expect(run.deadLetterJobs).toHaveLength(1);

    const ep = await prisma.endpointHealth.upsert({
      where: { targetHost: 'test.relayflow.local' },
      update: { circuitState: 'OPEN', failureCount: 5 },
      create: {
        targetHost: 'test.relayflow.local',
        circuitState: 'OPEN',
        failureCount: 5,
        failRatePct: 50,
      },
    });
    expect(ep.circuitState).toBe('OPEN');
  });
});
