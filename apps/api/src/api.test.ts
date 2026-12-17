import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { disconnectDb, prisma } from '@relayflow/db';
import { DAG_REDIS_KEYS, TELEMETRY_CHANNELS, parseApiEnv } from '@relayflow/shared';
import { SIGNATURE_HEADER_NAME, signWebhookPayload } from '@relayflow/shared/security';
import { buildApiServer, type RelayFlowApiServer } from './app.js';
import { loadEnvIfMissing } from './lib/env.js';

loadEnvIfMissing();

describe('RelayFlow Fastify API & Concurrency Integration', () => {
  let server: RelayFlowApiServer;
  const createdWorkflowIds: string[] = [];
  const createdRunIds: string[] = [];
  const testSlug = `api-test-wf-${Date.now()}`;
  const testQueueName = `relayflow-api-test-${Date.now()}`;

  beforeAll(async () => {
    const env = parseApiEnv(process.env);
    server = await buildApiServer({ env, logger: false, queueName: testQueueName });
  });

  afterAll(async () => {
    await server.queueRuntime.stepsQueue.obliterate({ force: true }).catch(() => undefined);
    if (createdRunIds.length > 0) {
      await prisma.workflowRun.deleteMany({
        where: { id: { in: createdRunIds } },
      });
    }
    if (createdWorkflowIds.length > 0) {
      await prisma.workflow.deleteMany({
        where: { id: { in: createdWorkflowIds } },
      });
    }
    await server.close();
    await disconnectDb();
  });

  it('reports postgres and redis healthy on GET /health', async () => {
    const res = await server.app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.status).toBe('ok');
    expect(body.postgres).toBe('up');
    expect(body.redis).toBe('up');
  });

  it('rejects invalid API key even in DEMO_MODE', async () => {
    const res = await server.app.inject({
      method: 'POST',
      url: '/v1/workflows',
      headers: { 'x-api-key': 'wrong_key_attempt' },
      payload: {},
    });
    expect(res.statusCode).toBe(401);
  });

  it('rejects cyclic DAGs and SSRF URLs while supporting full Workflow CRUD', async () => {
    // 1. Cycle rejection (Kahn's algorithm)
    const cyclic = await server.app.inject({
      method: 'POST',
      url: '/v1/workflows',
      headers: { 'x-api-key': server.env.RELAYFLOW_API_KEY },
      payload: {
        name: 'Cyclic Test',
        slug: `${testSlug}-cycle`,
        nodes: [
          { id: 'n1', type: 'TRIGGER', label: 'Start', position: { x: 0, y: 0 }, config: {} },
          { id: 'n2', type: 'HTTP', label: 'Step A', position: { x: 0, y: 100 }, config: { url: 'https://example.com/a' } },
          { id: 'n3', type: 'DELAY', label: 'Step B', position: { x: 0, y: 200 }, config: { delayMs: 100 } },
        ],
        edges: [
          { id: 'e1', source: 'n1', target: 'n2' },
          { id: 'e2', source: 'n2', target: 'n3' },
          { id: 'e3', source: 'n3', target: 'n2' },
        ],
      },
    });
    expect(cyclic.statusCode).toBe(400);
    expect(cyclic.json().error).toBe('INVALID_DAG');

    // 2. SSRF rejection (AWS metadata & local Postgres port)
    const ssrfMeta = await server.app.inject({
      method: 'POST',
      url: '/v1/workflows',
      headers: { 'x-api-key': server.env.RELAYFLOW_API_KEY },
      payload: {
        name: 'SSRF Test',
        slug: `${testSlug}-ssrf`,
        nodes: [
          { id: 'n1', type: 'TRIGGER', label: 'Start', position: { x: 0, y: 0 }, config: {} },
          { id: 'n2', type: 'HTTP', label: 'Evil', position: { x: 0, y: 100 }, config: { url: 'http://169.254.169.254/latest/meta-data' } },
        ],
        edges: [{ id: 'e1', source: 'n1', target: 'n2' }],
      },
    });
    expect(ssrfMeta.statusCode).toBe(422);
    expect(ssrfMeta.json().error).toBe('SSRF_BLOCKED');

    // 3. Valid create -> get -> patch
    const created = await server.app.inject({
      method: 'POST',
      url: '/v1/workflows',
      headers: { 'x-api-key': server.env.RELAYFLOW_API_KEY },
      payload: {
        name: 'API Integration Pipeline',
        slug: testSlug,
        rateLimitRps: 30,
        nodes: [
          { id: 'n1', type: 'TRIGGER', label: 'Order Event', position: { x: 0, y: 0 }, config: { path: 'POST /hooks/test' } },
          {
            id: 'n2',
            type: 'HTTP',
            label: 'Mock Sink',
            position: { x: 0, y: 120 },
            config: { url: `${server.env.PUBLIC_API_URL}/v1/mock-sink/healthy`, method: 'POST' },
          },
        ],
        edges: [{ id: 'e1', source: 'n1', target: 'n2' }],
      },
    });
    expect(created.statusCode).toBe(201);
    const wf = created.json().workflow;
    createdWorkflowIds.push(wf.id);
    expect(wf.version).toBe(1);

    const patched = await server.app.inject({
      method: 'PATCH',
      url: `/v1/workflows/${wf.id}`,
      payload: { rateLimitRps: 45 },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().workflow.version).toBe(2);
    expect(patched.json().workflow.rateLimitRps).toBe(45);
  });

  it('guarantees atomic Idempotency-Key deduplication across 50 parallel ingest requests', async () => {
    const idemKey = `idem_storm_${Date.now()}`;
    const requests = Array.from({ length: 50 }, () =>
      server.app.inject({
        method: 'POST',
        url: `/v1/ingest/${testSlug}`,
        headers: {
          'idempotency-key': idemKey,
        },
        payload: {
          payload: { orderId: 'ord_storm_1', amount: 5000 },
        },
      }),
    );

    const responses = await Promise.all(requests);
    expect(responses.every((r) => r.statusCode === 202)).toBe(true);

    const bodies = responses.map((r) => r.json() as { runId: string; deduplicated: boolean });
    const uniqueRunIds = new Set(bodies.map((b) => b.runId));
    expect(uniqueRunIds.size).toBe(1);

    const [onlyRunId] = [...uniqueRunIds];
    expect(onlyRunId).toBeTruthy();
    if (onlyRunId) createdRunIds.push(onlyRunId);

    const nonDeduplicatedCount = bodies.filter((b) => !b.deduplicated).length;
    expect(nonDeduplicatedCount).toBe(1);

    const dbRuns = await prisma.workflowRun.findMany({
      where: { workflow: { slug: testSlug }, idempotencyKey: idemKey },
    });
    expect(dbRuns).toHaveLength(1);

    const jobs = await server.queueRuntime.stepsQueue.getJobs(['waiting', 'delayed', 'active', 'completed', 'failed']);
    const jobsForRun = jobs.filter((j) => j.data.runId === onlyRunId);
    expect(jobsForRun).toHaveLength(1);
  });

  it('handles Mock Webhook Sink verification and simulated chaos failure codes', async () => {
    const payload = { hello: 'relayflow' };
    const rawBody = JSON.stringify(payload);
    const ts = Math.floor(Date.now() / 1000);
    const sig = signWebhookPayload(server.env.HMAC_MASTER_SECRET, ts, rawBody);

    const okRes = await server.app.inject({
      method: 'POST',
      url: '/v1/mock-sink/healthy?verifySig=true',
      headers: { [SIGNATURE_HEADER_NAME]: sig },
      payload,
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json().signatureVerified).toBe(true);

    const badSig = await server.app.inject({
      method: 'POST',
      url: '/v1/mock-sink/healthy?verifySig=true',
      headers: { [SIGNATURE_HEADER_NAME]: `t=${ts},v1=${'0'.repeat(64)}` },
      payload,
    });
    expect(badSig.statusCode).toBe(401);

    const chaosFail = await server.app.inject({
      method: 'POST',
      url: '/v1/mock-sink/chaos?failRatePct=100',
      payload,
    });
    expect(chaosFail.statusCode).toBe(503);
  });

  it('replays DLQ jobs strictly from failedNodeKey via POST /v1/dlq/:id/replay', async () => {
    const wfRes = await server.app.inject({
      method: 'POST',
      url: '/v1/workflows',
      headers: { 'x-api-key': server.env.RELAYFLOW_API_KEY },
      payload: {
        name: 'DLQ Replay API Test',
        slug: `${testSlug}-dlq-replay`,
        nodes: [
          { id: 'n1', type: 'TRIGGER', label: 'Trigger', position: { x: 0, y: 0 }, config: {} },
          { id: 'n2', type: 'TRANSFORM', label: 'Transform', position: { x: 0, y: 100 }, config: {} },
          {
            id: 'n3',
            type: 'HTTP',
            label: 'Failing Sink',
            position: { x: 0, y: 200 },
            config: { url: `${server.env.PUBLIC_API_URL}/v1/mock-sink/healthy` },
          },
        ],
        edges: [
          { id: 'e1', source: 'n1', target: 'n2' },
          { id: 'e2', source: 'n2', target: 'n3' },
        ],
      },
    });
    expect(wfRes.statusCode).toBe(201);
    const wf = wfRes.json().workflow as { id: string; slug: string };
    createdWorkflowIds.push(wf.id);

    const run = await prisma.workflowRun.create({
      data: {
        workflowId: wf.id,
        workflowVersion: 1,
        idempotencyKey: `dlq_api_${Date.now()}`,
        payloadJson: { orderId: 'ord_dlq_1', valid: false },
        status: 'DEAD_LETTER',
        stepsTotal: 3,
        stepsCompleted: 2,
        finishedAt: new Date(),
      },
    });
    createdRunIds.push(run.id);

    const keys = DAG_REDIS_KEYS.runKeys(run.id);
    await server.queueRuntime.redis
      .multi()
      .sadd(keys.enqueued, 'n1', 'n2', 'n3')
      .sadd(keys.resolved, 'n1', 'n2', 'n3')
      .sadd(keys.executed, 'n1', 'n2')
      .set(keys.failed, '1')
      .exec();

    await prisma.stepAttempt.createMany({
      data: [
        { runId: run.id, nodeKey: 'n1', attemptNo: 1, status: 'SUCCEEDED', latencyMs: 1 },
        { runId: run.id, nodeKey: 'n2', attemptNo: 1, status: 'SUCCEEDED', latencyMs: 2 },
        {
          runId: run.id,
          nodeKey: 'n3',
          attemptNo: 1,
          status: 'FAILED',
          httpStatus: 503,
          errorMsg: 'Simulated failure',
        },
      ],
    });

    const dlq = await prisma.deadLetterJob.create({
      data: {
        runId: run.id,
        failedNodeKey: 'n3',
        failureReason: 'Simulated failure',
        snapshotJson: {
          inputPayload: { orderId: 'ord_dlq_1', transformed: true },
          rootPayload: { orderId: 'ord_dlq_1', valid: false },
        },
      },
    });

    const replayRes = await server.app.inject({
      method: 'POST',
      url: `/v1/dlq/${dlq.id}/replay`,
      headers: { 'x-api-key': server.env.RELAYFLOW_API_KEY },
      payload: {
        overridePayload: { orderId: 'ord_dlq_1', fixed: true },
        overrideHeaders: { 'x-override-test': 'active' },
      },
    });

    expect(replayRes.statusCode).toBe(202);
    const replayBody = replayRes.json();
    expect(replayBody.resumeFromNodeKey).toBe('n3');
    expect(replayBody.attemptNo).toBe(2);
    expect(replayBody.replayCount).toBe(1);
    expect(replayBody.status).toBe('RUNNING');

    const updatedRun = await prisma.workflowRun.findUnique({ where: { id: run.id } });
    expect(updatedRun?.status).toBe('RUNNING');
    expect(updatedRun?.stepsCompleted).toBe(2);

    const updatedDlq = await prisma.deadLetterJob.findUnique({ where: { id: dlq.id } });
    expect(updatedDlq?.replayCount).toBe(1);
    expect(updatedDlq?.replayedAt).not.toBeNull();

    const enqueuedJobs = await server.queueRuntime.stepsQueue.getJobs(['waiting', 'delayed', 'active']);
    const runReplayJobs = enqueuedJobs.filter((j) => j.data.runId === run.id);
    expect(runReplayJobs).toHaveLength(1);
    expect(runReplayJobs[0]?.data.nodeKey).toBe('n3');
    expect(runReplayJobs[0]?.data.isReplay).toBe(true);
    expect(runReplayJobs[0]?.data.inputPayload).toMatchObject({ fixed: true });
    expect(runReplayJobs[0]?.data.overrideHeaders).toMatchObject({ 'x-override-test': 'active' });

    await server.queueRuntime.redis.del(
      keys.inflight,
      keys.enqueued,
      keys.resolved,
      keys.executed,
      keys.takenEdges,
      keys.failed,
    );
  });

  it('serves GET /v1/runs, trace waterfall spans, /v1/dlq, /v1/endpoints/health, and Prometheus /metrics', async () => {
    const runsRes = await server.app.inject({ method: 'GET', url: '/v1/runs?limit=10' });
    expect(runsRes.statusCode).toBe(200);
    const runsBody = runsRes.json() as {
      runs: Array<{ id: string }>;
      metrics: { eventsPerMin: number; successRatePct: number; queueDepth: number };
    };
    expect(Array.isArray(runsBody.runs)).toBe(true);
    expect(typeof runsBody.metrics.eventsPerMin).toBe('number');
    expect(typeof runsBody.metrics.queueDepth).toBe('number');

    if (runsBody.runs[0]) {
      const traceRes = await server.app.inject({
        method: 'GET',
        url: `/v1/runs/${runsBody.runs[0].id}/trace`,
      });
      expect(traceRes.statusCode).toBe(200);
      expect(traceRes.json().run.id).toBe(runsBody.runs[0].id);
    }

    const dlqRes = await server.app.inject({ method: 'GET', url: '/v1/dlq?includeReplayed=true' });
    expect(dlqRes.statusCode).toBe(200);
    expect(Array.isArray(dlqRes.json().dlqJobs)).toBe(true);

    const epRes = await server.app.inject({ method: 'GET', url: '/v1/endpoints/health' });
    expect(epRes.statusCode).toBe(200);
    expect(Array.isArray(epRes.json().endpoints)).toBe(true);

    const metricsRes = await server.app.inject({ method: 'GET', url: '/metrics' });
    expect(metricsRes.statusCode).toBe(200);
    expect(metricsRes.headers['content-type']).toContain('text/plain');
    expect(metricsRes.body).toContain('relayflow_up 1');
    expect(metricsRes.body).toContain('relayflow_runs_total');
    expect(metricsRes.body).toContain('relayflow_queue_jobs');
    expect(metricsRes.body).toContain('relayflow_dlq_pending');
  });

  it('streams live Redis Pub/Sub TraceEvents over WebSocket channels', async () => {
    const targetRunId = `ws_run_${Date.now()}`;
    const receivedLive: Array<Record<string, unknown>> = [];
    const receivedRun: Array<Record<string, unknown>> = [];

    const liveWs = await server.app.injectWS('/v1/stream/live', {}, {
      onInit: (ws) => {
        ws.on('message', (data) => {
          receivedLive.push(JSON.parse(String(data)) as Record<string, unknown>);
        });
      },
    });
    const runWs = await server.app.injectWS(`/v1/stream/runs/${targetRunId}`, {}, {
      onInit: (ws) => {
        ws.on('message', (data) => {
          receivedRun.push(JSON.parse(String(data)) as Record<string, unknown>);
        });
      },
    });

    try {
      const sampleEvent = {
        runId: targetRunId,
        workflowId: 'wf_ws_test',
        nodeId: 'n1',
        attemptNo: 1,
        eventType: 'STEP_SUCCEEDED',
        timestamp: new Date().toISOString(),
        httpStatus: 200,
        latencyMs: 14,
        message: 'Webhook delivered',
      };

      await new Promise((r) => setTimeout(r, 80));
      await server.queueRuntime.redis.publish(
        TELEMETRY_CHANNELS.LIVE_EVENTS,
        JSON.stringify(sampleEvent),
      );
      await server.queueRuntime.redis.publish(
        TELEMETRY_CHANNELS.runChannel(targetRunId),
        JSON.stringify(sampleEvent),
      );

      const deadline = Date.now() + 3000;
      while (
        Date.now() < deadline &&
        (!receivedLive.some((m) => m.eventType === 'STEP_SUCCEEDED') ||
          !receivedRun.some((m) => m.eventType === 'STEP_SUCCEEDED'))
      ) {
        await new Promise((r) => setTimeout(r, 30));
      }

      expect(receivedLive.some((m) => m.type === 'CONNECTED')).toBe(true);
      expect(receivedLive.some((m) => m.runId === targetRunId && m.eventType === 'STEP_SUCCEEDED')).toBe(true);
      expect(receivedRun.some((m) => m.type === 'CONNECTED')).toBe(true);
      expect(receivedRun.some((m) => m.runId === targetRunId && m.eventType === 'STEP_SUCCEEDED')).toBe(true);
    } finally {
      liveWs.terminate();
      runWs.terminate();
    }
  });

  it('launches sandbox Chaos Bursts via POST /v1/simulator/burst and enforces burst/demo guards', async () => {
    const overLimit = await server.app.inject({
      method: 'POST',
      url: '/v1/simulator/burst',
      headers: { 'x-api-key': server.env.RELAYFLOW_API_KEY },
      payload: {
        burstSize: server.env.CHAOS_MAX_BURST + 50,
        failureRatePct: 20,
        targetLatencyMs: 25,
        rateLimitRps: 20,
      },
    });
    // Schema caps at 500 or server rejects > CHAOS_MAX_BURST with 400
    expect(overLimit.statusCode).toBe(400);

    const okBurst = await server.app.inject({
      method: 'POST',
      url: '/v1/simulator/burst',
      headers: { 'x-api-key': server.env.RELAYFLOW_API_KEY },
      payload: {
        burstSize: 5,
        failureRatePct: 20,
        targetLatencyMs: 10,
        rateLimitRps: 25,
      },
    });
    expect(okBurst.statusCode).toBe(202);
    const body = okBurst.json() as {
      accepted: boolean;
      burstId: string;
      queuedCount: number;
      runIds: string[];
    };
    expect(body.accepted).toBe(true);
    expect(body.queuedCount).toBe(5);
    expect(body.runIds).toHaveLength(5);
    createdRunIds.push(...body.runIds);
  });
});
