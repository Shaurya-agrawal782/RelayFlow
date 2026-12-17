import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { disconnectDb, prisma, type WorkflowNodeType } from '@relayflow/db';
import {
  DAG_REDIS_KEYS,
  TELEMETRY_CHANNELS,
  parseWorkerEnv,
  resetDagStateForPartialReplay,
  type StepJobPayload,
  type TraceEvent,
  type WorkerEnv,
} from '@relayflow/shared';
import { SIGNATURE_HEADER_NAME, verifyWebhookSignature } from '@relayflow/shared/security';
import { createStepWorker, type StepWorkerRuntime } from './worker.js';
import { reconcileStuckRunsOnce } from './engine/reconciler.js';

interface RecordedSinkCall {
  path: string;
  headers: http.IncomingHttpHeaders;
  rawBody: string;
  parsedBody: unknown;
  signatureValid: boolean;
}

async function waitFor<T>(
  check: () => Promise<T | null | undefined | false>,
  timeoutMs = 15_000,
  intervalMs = 50,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await check();
    if (val) return val;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

function makeTestEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  const base = parseWorkerEnv(process.env);
  return {
    ...base,
    NODE_ENV: 'test',
    DEMO_MODE: true,
    ...overrides,
  };
}

describe('RelayFlow Worker, Resilience & DAG Integration', () => {
  let sinkServer: http.Server;
  let sinkOrigin: string;
  let sinkHost: string;

  const sinkCounters = new Map<string, number>();
  const sinkCalls: RecordedSinkCall[] = [];
  let forceCircuitSinkDown = true;
  let slowSinkDelayMs = 0;

  let workerRuntime: StepWorkerRuntime;
  let hmacSecret: string;
  const testQueueName = `relayflow-worker-test-${Date.now()}`;
  const createdWorkflowIds: string[] = [];
  const createdRunIds: string[] = [];
  const createdEndpointHosts: string[] = [];

  async function createTestWorkflow(params: {
    slugSuffix: string;
    rateLimitRps?: number;
    nodes: Array<{
      nodeKey: string;
      type: WorkflowNodeType;
      label: string;
      configJson?: Record<string, unknown>;
    }>;
    edges: Array<{
      edgeKey: string;
      sourceNodeKey: string;
      targetNodeKey: string;
      conditionExpr?: string | null;
    }>;
  }) {
    const wf = await prisma.workflow.create({
      data: {
        name: `Worker Test ${params.slugSuffix}`,
        slug: `wk-test-${Date.now()}-${params.slugSuffix}`,
        rateLimitRps: params.rateLimitRps ?? 50,
        isActive: true,
        nodes: {
          create: params.nodes.map((n, idx) => ({
            nodeKey: n.nodeKey,
            type: n.type,
            label: n.label,
            positionX: 0,
            positionY: idx * 100,
            configJson: (n.configJson ?? {}) as object,
          })),
        },
        edges: {
          create: params.edges.map((e) => ({
            edgeKey: e.edgeKey,
            sourceNodeKey: e.sourceNodeKey,
            targetNodeKey: e.targetNodeKey,
            conditionExpr: e.conditionExpr ?? null,
          })),
        },
      },
      include: { nodes: true, edges: true },
    });
    createdWorkflowIds.push(wf.id);
    return wf;
  }

  async function startTestRun(params: {
    workflow: { id: string; slug: string; version: number; nodes: Array<{ nodeKey: string }> };
    entryNodeKey: string;
    payload: Record<string, unknown>;
    idemSuffix: string;
  }) {
    const run = await prisma.workflowRun.create({
      data: {
        workflowId: params.workflow.id,
        workflowVersion: params.workflow.version,
        idempotencyKey: `wk_idem_${Date.now()}_${params.idemSuffix}`,
        payloadJson: params.payload as object,
        status: 'PENDING',
        stepsTotal: params.workflow.nodes.length,
        stepsCompleted: 0,
      },
    });
    createdRunIds.push(run.id);

    const jobPayload: StepJobPayload = {
      runId: run.id,
      workflowId: params.workflow.id,
      workflowSlug: params.workflow.slug,
      nodeKey: params.entryNodeKey,
      attemptNo: 1,
      inputPayload: params.payload,
      rootPayload: params.payload,
    };

    await workerRuntime.stepsQueue.add('execute-step', jobPayload, {
      jobId: `step_${run.id}_${params.entryNodeKey}_1`,
    });

    return run;
  }

  beforeAll(async () => {
    const baseEnv = makeTestEnv();
    hmacSecret = baseEnv.HMAC_MASTER_SECRET;

    sinkServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const rawBody = Buffer.concat(chunks).toString('utf8');
        let parsedBody: unknown = {};
        try {
          parsedBody = rawBody ? JSON.parse(rawBody) : {};
        } catch {
          parsedBody = rawBody;
        }

        const sigHeader = req.headers[SIGNATURE_HEADER_NAME];
        const sigCheck = verifyWebhookSignature({
          secret: hmacSecret,
          signatureHeader: typeof sigHeader === 'string' ? sigHeader : undefined,
          rawBody,
        });

        const urlPath = req.url ?? '/';
        sinkCalls.push({
          path: urlPath,
          headers: req.headers,
          rawBody,
          parsedBody,
          signatureValid: sigCheck.valid,
        });

        const respond = () => {
          res.setHeader('content-type', 'application/json');

          if (urlPath.startsWith('/v1/mock-sink/recover-after-two')) {
            const count = (sinkCounters.get('recover') ?? 0) + 1;
            sinkCounters.set('recover', count);
            if (count <= 2) {
              res.statusCode = 503;
              res.end(JSON.stringify({ ok: false, attempt: count }));
              return;
            }
            res.statusCode = 200;
            res.end(JSON.stringify({ ok: true, attempt: count }));
            return;
          }

          if (urlPath.startsWith('/v1/mock-sink/circuit-target')) {
            const count = (sinkCounters.get('circuit') ?? 0) + 1;
            sinkCounters.set('circuit', count);
            if (forceCircuitSinkDown) {
              res.statusCode = 503;
              res.end(JSON.stringify({ ok: false, error: 'downstream outage' }));
              return;
            }
            res.statusCode = 200;
            res.end(JSON.stringify({ ok: true, recovered: true }));
            return;
          }

          if (urlPath.startsWith('/v1/mock-sink/always-fail')) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: 'invalid_customer_payload' }));
            return;
          }

          if (urlPath.startsWith('/v1/mock-sink/dlq-fixable')) {
            const obj = (parsedBody ?? {}) as { fixed?: boolean };
            if (!obj.fixed) {
              res.statusCode = 503;
              res.end(JSON.stringify({ error: 'missing fixed flag' }));
              return;
            }
            res.statusCode = 200;
            res.end(JSON.stringify({ ok: true, replayed: true }));
            return;
          }

          if (urlPath.startsWith('/v1/mock-sink/slow') && slowSinkDelayMs > 0) {
            setTimeout(() => {
              res.statusCode = 200;
              res.end(JSON.stringify({ ok: true, slow: true }));
            }, slowSinkDelayMs);
            return;
          }

          if (urlPath.startsWith('/v1/mock-sink/redirect-ssrf')) {
            res.statusCode = 302;
            res.setHeader('location', 'http://169.254.169.254/latest/meta-data/');
            res.end();
            return;
          }

          res.statusCode = 200;
          res.end(JSON.stringify({ ok: true, signatureVerified: sigCheck.valid }));
        };

        respond();
      });
    });

    await new Promise<void>((resolve) => {
      sinkServer.listen(0, '127.0.0.1', () => resolve());
    });

    const address = sinkServer.address();
    if (!address || typeof address === 'string') {
      throw new Error('Failed to bind test mock sink server');
    }
    sinkHost = `127.0.0.1:${address.port}`;
    sinkOrigin = `http://${sinkHost}`;
    createdEndpointHosts.push(sinkHost);

    workerRuntime = createStepWorker({
      env: makeTestEnv({ PUBLIC_API_URL: sinkOrigin }),
      concurrency: 6,
      queueName: testQueueName,
      circuitBreakerOptions: {
        windowMs: 30_000,
        failureCountThreshold: 3,
        failureRateThresholdPct: 50,
        cooldownMs: 700,
        probeLockTtlMs: 3_000,
      },
      rng: () => 0.1, // Fast deterministic jitter in integration suite
    });
    await workerRuntime.waitUntilReady();
  });

  afterAll(async () => {
    for (const runId of createdRunIds) {
      const k = DAG_REDIS_KEYS.runKeys(runId);
      await workerRuntime.opsRedis
        .del(k.inflight, k.enqueued, k.resolved, k.executed, k.takenEdges, k.failed)
        .catch(() => undefined);
    }
    await workerRuntime.stepsQueue.obliterate({ force: true }).catch(() => undefined);
    await workerRuntime.close();

    if (createdWorkflowIds.length > 0) {
      await prisma.workflow.deleteMany({ where: { id: { in: createdWorkflowIds } } });
    }
    if (createdEndpointHosts.length > 0) {
      await prisma.endpointHealth.deleteMany({
        where: { targetHost: { in: createdEndpointHosts } },
      });
    }
    await new Promise<void>((resolve) => sinkServer.close(() => resolve()));
    await disconnectDb();
  });

  it('enforces atomic Redis Lua Token-Bucket rate limiting and drains bursts cleanly', async () => {
    const scope = `unit_rl_${Date.now()}`;
    const fixedNow = 1_700_000_000_000;

    // Capacity defaults to ratePerSec = 4; first 4 succeed, 5th & 6th throttle cleanly
    const results = [];
    for (let i = 0; i < 6; i += 1) {
      results.push(await workerRuntime.rateLimiter.consume(scope, 4, { nowMs: fixedNow }));
    }
    expect(results.slice(0, 4).every((r) => r.allowed)).toBe(true);
    expect(results[4]?.allowed).toBe(false);
    expect(results[4]?.retryAfterMs).toBeGreaterThanOrEqual(15);
    expect(results[5]?.allowed).toBe(false);

    // Advance clock by 500ms -> 2 tokens refill at 4 req/s
    const afterRefill = await workerRuntime.rateLimiter.consume(scope, 4, {
      nowMs: fixedNow + 500,
    });
    expect(afterRefill.allowed).toBe(true);

    // Live worker burst: 6 parallel runs at 3 RPS -> RATE_LIMITED deferrals logged, all 6 SUCCEED
    const wf = await createTestWorkflow({
      slugSuffix: 'ratelimit-burst',
      rateLimitRps: 3,
      nodes: [
        { nodeKey: 't1', type: 'TRIGGER', label: 'Start' },
        {
          nodeKey: 'h1',
          type: 'HTTP',
          label: 'Burst Target',
          configJson: {
            url: `${sinkOrigin}/v1/mock-sink/healthy`,
            rateLimitRps: 3,
            maxRetries: 2,
          },
        },
      ],
      edges: [{ edgeKey: 'e1', sourceNodeKey: 't1', targetNodeKey: 'h1' }],
    });

    const runs = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        startTestRun({
          workflow: wf,
          entryNodeKey: 't1',
          payload: { batchIndex: i },
          idemSuffix: `rl_${i}`,
        }),
      ),
    );

    const runIds = runs.map((r) => r.id);
    await waitFor(async () => {
      const dbRuns = await prisma.workflowRun.findMany({
        where: { id: { in: runIds }, status: 'SUCCEEDED' },
      });
      return dbRuns.length === runIds.length;
    }, 15_000);

    const rateLimitedAttempts = await prisma.stepAttempt.findMany({
      where: { runId: { in: runIds }, status: 'RATE_LIMITED' },
    });
    expect(rateLimitedAttempts.length).toBeGreaterThan(0);

    await workerRuntime.opsRedis.del(`rf:ratelimit:${scope}`);
  }, 20_000);

  it('recovers from transient 503 failures with exponential jitter backoff and records StepAttempts', async () => {
    sinkCounters.set('recover', 0);

    const wf = await createTestWorkflow({
      slugSuffix: 'retry-recover',
      rateLimitRps: 50,
      nodes: [
        { nodeKey: 't1', type: 'TRIGGER', label: 'Start' },
        {
          nodeKey: 'h1',
          type: 'HTTP',
          label: 'Flaky Target',
          configJson: {
            url: `${sinkOrigin}/v1/mock-sink/recover-after-two`,
            maxRetries: 3,
            backoffBaseMs: 80,
            signHmac: true,
          },
        },
      ],
      edges: [{ edgeKey: 'e1', sourceNodeKey: 't1', targetNodeKey: 'h1' }],
    });

    const run = await startTestRun({
      workflow: wf,
      entryNodeKey: 't1',
      payload: { orderId: 'ord_retry_1' },
      idemSuffix: 'retry_recover',
    });

    const finishedRun = await waitFor(async () => {
      const r = await prisma.workflowRun.findUnique({ where: { id: run.id } });
      return r?.status === 'SUCCEEDED' ? r : null;
    });

    expect(finishedRun.stepsCompleted).toBe(2);
    expect(finishedRun.stepsTotal).toBe(2);

    const attempts = await prisma.stepAttempt.findMany({
      where: { runId: run.id, nodeKey: 'h1' },
      orderBy: { attemptNo: 'asc' },
    });
    expect(attempts).toHaveLength(3);
    expect(attempts[0]?.status).toBe('FAILED');
    expect(attempts[0]?.httpStatus).toBe(503);
    expect(attempts[0]?.nextRetryAt).not.toBeNull();
    expect(attempts[1]?.status).toBe('FAILED');
    expect(attempts[1]?.httpStatus).toBe(503);
    expect(attempts[2]?.status).toBe('SUCCEEDED');
    expect(attempts[2]?.httpStatus).toBe(200);
    expect(attempts[2]?.latencyMs).toBeGreaterThanOrEqual(0);

    const delivered = sinkCalls.filter((c) => c.path.includes('recover-after-two'));
    expect(delivered).toHaveLength(3);
    expect(delivered.every((d) => d.signatureValid)).toBe(true);
  }, 15_000);

  it('executes TRANSFORM, BRANCH pruning, DELAY job scheduling, and Diamond fan-out/fan-in accurately', async () => {
    const callsBefore = sinkCalls.length;

    const wf = await createTestWorkflow({
      slugSuffix: 'dag-diamond',
      nodes: [
        { nodeKey: 'start', type: 'TRIGGER', label: 'Start' },
        {
          nodeKey: 'tx',
          type: 'TRANSFORM',
          label: 'Enrich Payload',
          configJson: {
            mappings: { customerId: 'payload.user.id' },
            template: { plan: 'enterprise', summary: 'Order {{payload.orderId}}' },
          },
        },
        {
          nodeKey: 'br',
          type: 'BRANCH',
          label: 'Check Tier',
          configJson: { expression: "payload.tier == 'pro'" },
        },
        {
          nodeKey: 'dl',
          type: 'DELAY',
          label: 'Cool Wait',
          configJson: { delayMs: 120 },
        },
        {
          nodeKey: 'fanA',
          type: 'TRANSFORM',
          label: 'Fan A',
          configJson: { template: { sideA: true } },
        },
        {
          nodeKey: 'fanB',
          type: 'TRANSFORM',
          label: 'Fan B',
          configJson: { template: { sideB: true } },
        },
        {
          nodeKey: 'joinHttp',
          type: 'HTTP',
          label: 'Join Sink',
          configJson: { url: `${sinkOrigin}/v1/mock-sink/healthy?from=diamond` },
        },
        {
          nodeKey: 'skippedHttp',
          type: 'HTTP',
          label: 'Skipped Free Branch',
          configJson: { url: `${sinkOrigin}/v1/mock-sink/healthy?from=skipped` },
        },
      ],
      edges: [
        { edgeKey: 'e1', sourceNodeKey: 'start', targetNodeKey: 'tx' },
        { edgeKey: 'e2', sourceNodeKey: 'tx', targetNodeKey: 'br' },
        {
          edgeKey: 'e3',
          sourceNodeKey: 'br',
          targetNodeKey: 'dl',
          conditionExpr: 'response.matched == true',
        },
        {
          edgeKey: 'e4',
          sourceNodeKey: 'br',
          targetNodeKey: 'skippedHttp',
          conditionExpr: 'response.matched == false',
        },
        { edgeKey: 'e5', sourceNodeKey: 'dl', targetNodeKey: 'fanA' },
        { edgeKey: 'e6', sourceNodeKey: 'dl', targetNodeKey: 'fanB' },
        { edgeKey: 'e7', sourceNodeKey: 'fanA', targetNodeKey: 'joinHttp' },
        { edgeKey: 'e8', sourceNodeKey: 'fanB', targetNodeKey: 'joinHttp' },
      ],
    });

    const run = await startTestRun({
      workflow: wf,
      entryNodeKey: 'start',
      payload: { orderId: 'ord_77', tier: 'pro', user: { id: 'usr_9' } },
      idemSuffix: 'diamond',
    });

    const finished = await waitFor(async () => {
      const r = await prisma.workflowRun.findUnique({ where: { id: run.id } });
      return r?.status === 'SUCCEEDED' ? r : null;
    });

    // 7 of 8 nodes execute (skippedHttp pruned cleanly) -> stepsTotal synced to 7
    expect(finished.stepsCompleted).toBe(7);
    expect(finished.stepsTotal).toBe(7);

    const attempts = await prisma.stepAttempt.findMany({ where: { runId: run.id } });
    const executedNodeKeys = attempts.map((a) => a.nodeKey);
    expect(executedNodeKeys).not.toContain('skippedHttp');
    expect(attempts.filter((a) => a.nodeKey === 'joinHttp')).toHaveLength(1);

    const newCalls = sinkCalls.slice(callsBefore);
    const joinCall = newCalls.find((c) => c.path.includes('from=diamond'));
    expect(joinCall).toBeTruthy();
    expect(joinCall?.parsedBody).toMatchObject({
      orderId: 'ord_77',
      customerId: 'usr_9',
      plan: 'enterprise',
      summary: 'Order ord_77',
    });
    expect(newCalls.some((c) => c.path.includes('from=skipped'))).toBe(false);
  }, 15_000);

  it('trips Circuit Breaker CLOSED -> OPEN -> HALF_OPEN -> CLOSED and blocks traffic while OPEN', async () => {
    forceCircuitSinkDown = true;
    sinkCounters.set('circuit', 0);

    // Clear any prior circuit state for sinkHost
    await workerRuntime.opsRedis.del(
      `rf:cb:${sinkHost}:state`,
      `rf:cb:${sinkHost}:events`,
      `rf:cb:${sinkHost}:probe`,
    );

    const wf = await createTestWorkflow({
      slugSuffix: 'cb-trip',
      nodes: [
        { nodeKey: 't1', type: 'TRIGGER', label: 'Start' },
        {
          nodeKey: 'h1',
          type: 'HTTP',
          label: 'Circuit Target',
          configJson: {
            url: `${sinkOrigin}/v1/mock-sink/circuit-target`,
            maxRetries: 0, // Each run does 1 HTTP call for deterministic trip at 3rd run
          },
        },
      ],
      edges: [{ edgeKey: 'e1', sourceNodeKey: 't1', targetNodeKey: 'h1' }],
    });

    // 3 failing runs trip threshold=3 -> OPEN
    for (let i = 0; i < 3; i += 1) {
      const r = await startTestRun({
        workflow: wf,
        entryNodeKey: 't1',
        payload: { tripIdx: i },
        idemSuffix: `cb_trip_${i}`,
      });
      await waitFor(async () => {
        const row = await prisma.workflowRun.findUnique({ where: { id: r.id } });
        return row?.status === 'DEAD_LETTER' ? row : null;
      });
    }

    expect(sinkCounters.get('circuit')).toBe(3);

    const healthOpen = await prisma.endpointHealth.findUnique({
      where: { targetHost: sinkHost },
    });
    expect(healthOpen?.circuitState).toBe('OPEN');
    expect(healthOpen?.openedUntil).not.toBeNull();

    // Now simulate upstream recovery BEFORE cooldown expires:
    // Run 4 MUST see CIRCUIT_OPEN first (zero HTTP hits during cooldown), then probe HALF_OPEN -> CLOSED after 700ms!
    forceCircuitSinkDown = false;
    const callsAtOpen = sinkCounters.get('circuit') ?? 0;

    const recoveryRun = await startTestRun({
      workflow: wf,
      entryNodeKey: 't1',
      payload: { probe: true },
      idemSuffix: 'cb_probe',
    });

    // Wait for CIRCUIT_OPEN attempt first while cooldown hasn't completed
    await waitFor(async () => {
      const row = await prisma.stepAttempt.findFirst({
        where: { runId: recoveryRun.id, status: 'CIRCUIT_OPEN' },
      });
      return row ?? null;
    });
    expect(sinkCounters.get('circuit')).toBe(callsAtOpen);

    // Wait for cooldown (700ms) -> HALF_OPEN single probe succeeds -> run SUCCEEDED & CB CLOSED
    const completedProbeRun = await waitFor(async () => {
      const row = await prisma.workflowRun.findUnique({ where: { id: recoveryRun.id } });
      return row?.status === 'SUCCEEDED' ? row : null;
    }, 15_000);
    expect(completedProbeRun.status).toBe('SUCCEEDED');

    const healthClosed = await prisma.endpointHealth.findUnique({
      where: { targetHost: sinkHost },
    });
    expect(healthClosed?.circuitState).toBe('CLOSED');
    expect(sinkCounters.get('circuit')).toBe(callsAtOpen + 1);
  }, 20_000);

  it('captures DeadLetterJob on retry exhaustion and completes partial replay without re-running upstream nodes', async () => {
    // Ensure CB closed for sinkHost before this test
    await workerRuntime.opsRedis.del(
      `rf:cb:${sinkHost}:state`,
      `rf:cb:${sinkHost}:events`,
      `rf:cb:${sinkHost}:probe`,
    );

    const wf = await createTestWorkflow({
      slugSuffix: 'dlq-partial-replay',
      nodes: [
        { nodeKey: 't1', type: 'TRIGGER', label: 'Trigger' },
        {
          nodeKey: 'tx1',
          type: 'TRANSFORM',
          label: 'Transform',
          configJson: { template: { transformedFlag: true } },
        },
        {
          nodeKey: 'h1',
          type: 'HTTP',
          label: 'Fixable Target',
          configJson: {
            url: `${sinkOrigin}/v1/mock-sink/dlq-fixable`,
            maxRetries: 1,
            backoffBaseMs: 60,
          },
        },
      ],
      edges: [
        { edgeKey: 'e1', sourceNodeKey: 't1', targetNodeKey: 'tx1' },
        { edgeKey: 'e2', sourceNodeKey: 'tx1', targetNodeKey: 'h1' },
      ],
    });

    const run = await startTestRun({
      workflow: wf,
      entryNodeKey: 't1',
      payload: { customer: 'acme', fixed: false },
      idemSuffix: 'dlq_capture',
    });

    const dlqJob = await waitFor(async () => {
      const deadRun = await prisma.workflowRun.findUnique({ where: { id: run.id } });
      if (deadRun?.status !== 'DEAD_LETTER') return null;
      return prisma.deadLetterJob.findFirst({ where: { runId: run.id } });
    });

    expect(dlqJob.failedNodeKey).toBe('h1');
    expect((dlqJob.snapshotJson as Record<string, unknown>).inputPayload).toMatchObject({
      customer: 'acme',
      fixed: false,
      transformedFlag: true,
    });

    // Upstream attempts before replay: t1 (1), tx1 (1)
    const upstreamBeforeReplay = await prisma.stepAttempt.count({
      where: { runId: run.id, nodeKey: { in: ['t1', 'tx1'] } },
    });
    expect(upstreamBeforeReplay).toBe(2);

    // Partial replay strictly from h1 with fixed overridePayload
    const completedUpstream = await resetDagStateForPartialReplay(
      workerRuntime.opsRedis,
      run.id,
      'h1',
      wf.edges.map((e) => ({ source: e.sourceNodeKey, target: e.targetNodeKey })),
    );
    expect(completedUpstream).toBe(2);

    await prisma.workflowRun.update({
      where: { id: run.id },
      data: { status: 'RUNNING', finishedAt: null, stepsCompleted: completedUpstream },
    });

    const callsBeforeReplay = sinkCalls.length;
    await workerRuntime.stepsQueue.add(
      'execute-step',
      {
        runId: run.id,
        workflowId: wf.id,
        workflowSlug: wf.slug,
        nodeKey: 'h1',
        attemptNo: 3,
        inputPayload: { customer: 'acme', fixed: true, transformedFlag: true },
        rootPayload: { customer: 'acme', fixed: false },
        overrideHeaders: { 'x-replay-header': 'yes' },
        isReplay: true,
        replayCount: 1,
      },
      { jobId: `step_${run.id}_h1_r1_3` },
    );

    const replayedRun = await waitFor(async () => {
      const r = await prisma.workflowRun.findUnique({ where: { id: run.id } });
      return r?.status === 'SUCCEEDED' ? r : null;
    });

    expect(replayedRun.stepsCompleted).toBe(3);
    expect(replayedRun.stepsTotal).toBe(3);

    // Strictly verify upstream t1 & tx1 NEVER re-executed during partial replay
    const upstreamAfterReplay = await prisma.stepAttempt.count({
      where: { runId: run.id, nodeKey: { in: ['t1', 'tx1'] } },
    });
    expect(upstreamAfterReplay).toBe(2);

    const replayCall = sinkCalls.slice(callsBeforeReplay).find((c) => c.path.includes('dlq-fixable'));
    expect(replayCall?.headers['x-replay-header']).toBe('yes');
    expect(replayCall?.parsedBody).toMatchObject({ fixed: true, transformedFlag: true });
  }, 15_000);

  it('drains in-flight HTTP jobs cleanly during graceful worker close()', async () => {
    const drainQueueName = `relayflow-drain-test-${Date.now()}`;
    const drainRuntime = createStepWorker({
      env: makeTestEnv({ PUBLIC_API_URL: sinkOrigin }),
      concurrency: 2,
      queueName: drainQueueName,
    });
    await drainRuntime.waitUntilReady();

    await drainRuntime.opsRedis.del(
      `rf:cb:${sinkHost}:state`,
      `rf:cb:${sinkHost}:events`,
      `rf:cb:${sinkHost}:probe`,
    );

    slowSinkDelayMs = 250;

    const wf = await createTestWorkflow({
      slugSuffix: 'graceful-drain',
      nodes: [
        { nodeKey: 't1', type: 'TRIGGER', label: 'Start' },
        {
          nodeKey: 'h1',
          type: 'HTTP',
          label: 'Slow Endpoint',
          configJson: { url: `${sinkOrigin}/v1/mock-sink/slow` },
        },
      ],
      edges: [{ edgeKey: 'e1', sourceNodeKey: 't1', targetNodeKey: 'h1' }],
    });

    const run = await prisma.workflowRun.create({
      data: {
        workflowId: wf.id,
        workflowVersion: wf.version,
        idempotencyKey: `drain_${Date.now()}`,
        payloadJson: { drain: true },
        status: 'PENDING',
        stepsTotal: 2,
        stepsCompleted: 0,
      },
    });
    createdRunIds.push(run.id);

    await drainRuntime.stepsQueue.add('execute-step', {
      runId: run.id,
      workflowId: wf.id,
      workflowSlug: wf.slug,
      nodeKey: 't1',
      attemptNo: 1,
      inputPayload: { drain: true },
      rootPayload: { drain: true },
    });

    // Wait until slow HTTP step is actively in-flight at sink before triggering close()
    await waitFor(async () => {
      const slowCall = sinkCalls.find((c) => c.path.includes('/slow'));
      return slowCall ? true : null;
    });

    await drainRuntime.close();
    slowSinkDelayMs = 0;

    const finalRun = await prisma.workflowRun.findUnique({ where: { id: run.id } });
    expect(finalRun?.status).toBe('SUCCEEDED');
    await drainRuntime.stepsQueue.obliterate({ force: true }).catch(() => undefined);
  }, 15_000);

  it('publishes structured Redis Pub/Sub TraceEvents for run and step state transitions', async () => {
    sinkCounters.set('recover', 0);

    const subscriber = workerRuntime.opsRedis.duplicate();
    const liveEvents: TraceEvent[] = [];
    const runEvents: TraceEvent[] = [];

    const wf = await createTestWorkflow({
      slugSuffix: 'telemetry-pubsub',
      nodes: [
        { nodeKey: 't1', type: 'TRIGGER', label: 'Start' },
        {
          nodeKey: 'h1',
          type: 'HTTP',
          label: 'Flaky Telemetry Target',
          configJson: {
            url: `${sinkOrigin}/v1/mock-sink/recover-after-two`,
            maxRetries: 3,
            backoffBaseMs: 50,
          },
        },
      ],
      edges: [{ edgeKey: 'e1', sourceNodeKey: 't1', targetNodeKey: 'h1' }],
    });

    const run = await prisma.workflowRun.create({
      data: {
        workflowId: wf.id,
        workflowVersion: wf.version,
        idempotencyKey: `telemetry_${Date.now()}`,
        payloadJson: { hello: 'telemetry' },
        status: 'PENDING',
        stepsTotal: 2,
        stepsCompleted: 0,
      },
    });
    createdRunIds.push(run.id);

    subscriber.on('message', (channel, msg) => {
      const parsed = JSON.parse(msg) as TraceEvent;
      if (parsed.runId !== run.id) return;
      if (channel === TELEMETRY_CHANNELS.LIVE_EVENTS) liveEvents.push(parsed);
      if (channel === TELEMETRY_CHANNELS.runChannel(run.id)) runEvents.push(parsed);
    });

    await Promise.all([
      subscriber.subscribe(TELEMETRY_CHANNELS.LIVE_EVENTS),
      subscriber.subscribe(TELEMETRY_CHANNELS.runChannel(run.id)),
    ]);

    try {
      await workerRuntime.stepsQueue.add(
        'execute-step',
        {
          runId: run.id,
          workflowId: wf.id,
          workflowSlug: wf.slug,
          nodeKey: 't1',
          attemptNo: 1,
          inputPayload: { hello: 'telemetry' },
          rootPayload: { hello: 'telemetry' },
        },
        { jobId: `step_${run.id}_t1_1` },
      );

      await waitFor(
        async () => runEvents.some((e) => e.eventType === 'RUN_SUCCEEDED'),
        15_000,
      );

      const types = runEvents.map((e) => e.eventType);
      expect(types).toContain('RUN_STARTED');
      expect(types).toContain('STEP_STARTED');
      expect(types).toContain('STEP_RETRY_SCHEDULED');
      expect(types).toContain('STEP_SUCCEEDED');
      expect(types).toContain('RUN_SUCCEEDED');
      expect(liveEvents.some((e) => e.eventType === 'RUN_SUCCEEDED')).toBe(true);
    } finally {
      await subscriber.unsubscribe().catch(() => undefined);
      await subscriber.quit().catch(() => undefined);
    }
  }, 15_000);

  it('reconciles stuck PENDING/RUNNING runs past lease timeout without re-running completed upstream steps', async () => {
    const callsBefore = sinkCalls.length;
    const wf = await createTestWorkflow({
      slugSuffix: 'reconciler-recovery',
      nodes: [
        { nodeKey: 't1', type: 'TRIGGER', label: 'Start' },
        {
          nodeKey: 'tx1',
          type: 'TRANSFORM',
          label: 'Enrich',
          configJson: { template: { recoveredBySweeper: true } },
        },
        {
          nodeKey: 'h1',
          type: 'HTTP',
          label: 'Downstream Sink',
          configJson: { url: `${sinkOrigin}/v1/mock-sink/healthy?from=reconcile` },
        },
      ],
      edges: [
        { edgeKey: 'e1', sourceNodeKey: 't1', targetNodeKey: 'tx1' },
        { edgeKey: 'e2', sourceNodeKey: 'tx1', targetNodeKey: 'h1' },
      ],
    });

    // Simulate a run whose t1 + tx1 succeeded, then Redis restarted losing the h1 job
    const staleDate = new Date(Date.now() - 120_000);
    const stuckRun = await prisma.workflowRun.create({
      data: {
        workflowId: wf.id,
        workflowVersion: wf.version,
        idempotencyKey: `reconcile_stuck_${Date.now()}`,
        payloadJson: { orderId: 'ord_stuck_1' },
        status: 'RUNNING',
        stepsTotal: 3,
        stepsCompleted: 2,
        startedAt: staleDate,
      },
    });
    createdRunIds.push(stuckRun.id);

    // Manually backdate updatedAt beyond stale cutoff
    await prisma.$executeRaw`UPDATE workflow_runs SET updated_at = ${staleDate} WHERE id = ${stuckRun.id}`;

    await prisma.stepAttempt.createMany({
      data: [
        {
          runId: stuckRun.id,
          nodeKey: 't1',
          attemptNo: 1,
          status: 'SUCCEEDED',
          latencyMs: 1,
          responseBody: { triggered: true },
        },
        {
          runId: stuckRun.id,
          nodeKey: 'tx1',
          attemptNo: 1,
          status: 'SUCCEEDED',
          latencyMs: 2,
          responseBody: { orderId: 'ord_stuck_1', recoveredBySweeper: true },
        },
      ],
    });

    const summary = await reconcileStuckRunsOnce(
      {
        redis: workerRuntime.opsRedis,
        stepsQueue: workerRuntime.stepsQueue,
        queueName: testQueueName,
        logger: workerRuntime.logger,
        telemetry: workerRuntime.telemetry,
      },
      { staleAfterMs: 30_000 },
    );

    expect(summary.acquiredLock).toBe(true);
    expect(summary.recoveredSteps).toBeGreaterThanOrEqual(1);

    const recovered = await waitFor(async () => {
      const r = await prisma.workflowRun.findUnique({ where: { id: stuckRun.id } });
      return r?.status === 'SUCCEEDED' ? r : null;
    });
    expect(recovered.stepsCompleted).toBe(3);

    // Upstream t1 and tx1 must NOT have re-executed
    const upstreamCount = await prisma.stepAttempt.count({
      where: { runId: stuckRun.id, nodeKey: { in: ['t1', 'tx1'] } },
    });
    expect(upstreamCount).toBe(2);

    const reconcileCall = sinkCalls.slice(callsBefore).find((c) => c.path.includes('from=reconcile'));
    expect(reconcileCall?.parsedBody).toMatchObject({
      orderId: 'ord_stuck_1',
      recoveredBySweeper: true,
    });
  }, 15_000);

  it('blocks HTTP 302 redirect SSRF bypasses and redacts sensitive headers from Postgres logs', async () => {
    const wf = await createTestWorkflow({
      slugSuffix: 'hardening-redirect-redact',
      nodes: [
        { nodeKey: 't1', type: 'TRIGGER', label: 'Start' },
        {
          nodeKey: 'h1',
          type: 'HTTP',
          label: 'Redirect Attempt',
          configJson: {
            url: `${sinkOrigin}/v1/mock-sink/redirect-ssrf`,
            headers: {
              authorization: 'Bearer super_secret_token_value',
              'x-custom-tag': 'visible_value',
            },
            maxRetries: 2,
          },
        },
      ],
      edges: [{ edgeKey: 'e1', sourceNodeKey: 't1', targetNodeKey: 'h1' }],
    });

    const run = await startTestRun({
      workflow: wf,
      entryNodeKey: 't1',
      payload: { test: 'ssrf-redirect' },
      idemSuffix: 'hardening_redir',
    });

    const deadRun = await waitFor(async () => {
      const r = await prisma.workflowRun.findUnique({ where: { id: run.id } });
      return r?.status === 'DEAD_LETTER' ? r : null;
    });
    expect(deadRun.status).toBe('DEAD_LETTER');

    const attempts = await prisma.stepAttempt.findMany({
      where: { runId: run.id, nodeKey: 'h1' },
    });
    // Redirect must NEVER retry even when maxRetries=2
    expect(attempts).toHaveLength(1);
    expect(attempts[0]?.httpStatus).toBe(302);
    expect(attempts[0]?.errorMsg).toContain('redirect blocked by RelayFlow SSRF policy');
    const savedHeaders = attempts[0]?.requestHeaders as Record<string, string>;
    expect(savedHeaders.authorization).toBe('***redacted***');
    expect(savedHeaders['x-custom-tag']).toBe('visible_value');
  }, 15_000);
});
