import type { FastifyInstance } from 'fastify';
import { prisma, type RunStatus, type StepAttempt, type WorkflowNode } from '@relayflow/db';
import {
  RUN_STATUSES,
  redactSensitiveHeaders,
  type DlqJobDto,
  type EndpointHealthDto,
  type OverviewMetricsDto,
  type TraceAttemptSpanDto,
  type WorkflowRunDto,
} from '@relayflow/shared';
import type { AuthPreHandler } from '../plugins/auth.js';
import type { QueueRuntime } from '../queue/producer.js';

function stringHeaders(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v !== undefined && v !== null) {
      out[k] = String(v);
    }
  }
  return Object.keys(out).length > 0 ? redactSensitiveHeaders(out) : undefined;
}

function asRecord(raw: unknown): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  return raw as Record<string, unknown>;
}

function buildTraceSpans(
  startedAt: Date,
  attempts: StepAttempt[],
  nodesByKey: Map<string, WorkflowNode>,
): TraceAttemptSpanDto[] {
  const ordered = [...attempts].sort((a, b) => {
    const dt = a.createdAt.getTime() - b.createdAt.getTime();
    return dt !== 0 ? dt : a.attemptNo - b.attemptNo;
  });

  const spans: TraceAttemptSpanDto[] = [];
  let cursorMs = 0;

  ordered.forEach((attempt, idx) => {
    const node = nodesByKey.get(attempt.nodeKey);
    const config = asRecord(node?.configJson) ?? {};
    const durationMs = Math.max(2, attempt.latencyMs ?? 8);
    const relStart = attempt.createdAt.getTime() - startedAt.getTime() - durationMs;
    const startMs = Math.max(0, relStart > 0 ? relStart : cursorMs);
    cursorMs = Math.max(cursorMs, startMs + durationMs);

    const isBackoffStatus =
      attempt.status === 'RATE_LIMITED' || attempt.status === 'CIRCUIT_OPEN';
    const spanStatus: TraceAttemptSpanDto['status'] = isBackoffStatus
      ? 'BACKOFF'
      : attempt.status === 'FAILED'
        ? 'FAILED'
        : 'SUCCEEDED';

    let resultText = `OK · ${durationMs} ms`;
    if (attempt.status === 'RATE_LIMITED') {
      resultText = 'RATE_LIMIT';
    } else if (attempt.status === 'CIRCUIT_OPEN') {
      resultText = 'CIRCUIT_OPEN';
    } else if (attempt.httpStatus !== null) {
      resultText = `${attempt.httpStatus} · ${durationMs} ms`;
    } else if (attempt.status === 'FAILED') {
      resultText = `ERR · ${durationMs} ms`;
    }

    const requestMethod =
      node?.type === 'HTTP' && typeof config.method === 'string'
        ? config.method
        : node?.type === 'HTTP'
          ? 'POST'
          : undefined;
    const requestUrl =
      node?.type === 'HTTP' && typeof config.url === 'string' ? config.url : undefined;

    spans.push({
      id: attempt.id,
      stepTitle:
        attempt.attemptNo > 1
          ? `Step ${idx + 1} · Attempt #${attempt.attemptNo}`
          : `Step ${idx + 1}`,
      nodeId: attempt.nodeKey,
      kind: isBackoffStatus ? 'BACKOFF' : 'STEP',
      label: node?.label ?? attempt.nodeKey,
      startMs,
      durationMs,
      status: spanStatus,
      httpStatus: attempt.httpStatus ?? undefined,
      resultText,
      requestMethod,
      requestUrl,
      headers: stringHeaders(attempt.requestHeaders),
      requestBody: asRecord(attempt.requestBody),
      responseBody:
        asRecord(attempt.responseBody) ??
        (attempt.errorMsg ? { error: attempt.errorMsg } : undefined),
    });

    if (attempt.status === 'FAILED' && attempt.nextRetryAt) {
      const backoffDuration = Math.max(
        20,
        attempt.nextRetryAt.getTime() - attempt.createdAt.getTime(),
      );
      const backoffStart = startMs + durationMs;
      cursorMs = Math.max(cursorMs, backoffStart + backoffDuration);
      spans.push({
        id: `${attempt.id}_backoff`,
        stepTitle: 'Retry backoff',
        nodeId: attempt.nodeKey,
        kind: 'BACKOFF',
        label: 'Exponential + jitter',
        startMs: backoffStart,
        durationMs: backoffDuration,
        status: 'BACKOFF',
        resultText: `WAIT · ${backoffDuration} ms`,
      });
    }
  });

  return spans;
}

function serializeWorkflowRun(run: {
  id: string;
  workflowId: string;
  workflowVersion: number;
  idempotencyKey: string;
  status: RunStatus;
  stepsCompleted: number;
  stepsTotal: number;
  startedAt: Date;
  finishedAt: Date | null;
  workflow: {
    slug: string;
    nodes: WorkflowNode[];
  };
  attempts: StepAttempt[];
}): WorkflowRunDto {
  const nodesByKey = new Map(run.workflow.nodes.map((n) => [n.nodeKey, n]));
  const spans = buildTraceSpans(run.startedAt, run.attempts, nodesByKey);

  const uniqueDispatchRetries = new Set(
    run.attempts
      .filter(
        (a) =>
          (a.status === 'FAILED' || a.status === 'SUCCEEDED') && a.attemptNo > 1,
      )
      .map((a) => `${a.nodeKey}:${a.attemptNo}`),
  );
  const retriesUsed = uniqueDispatchRetries.size;
  const maxRetries = run.workflow.nodes.reduce((max, n) => {
    const cfg = asRecord(n.configJson);
    const val = typeof cfg?.maxRetries === 'number' ? cfg.maxRetries : 3;
    return Math.max(max, val);
  }, 3);

  const lastSpanEnd = spans.reduce((m, s) => Math.max(m, s.startMs + s.durationMs), 0);
  const rawDuration = run.finishedAt
    ? Math.max(1, run.finishedAt.getTime() - run.startedAt.getTime())
    : Math.max(1, lastSpanEnd || Date.now() - run.startedAt.getTime());

  return {
    id: run.id,
    workflowId: run.workflowId,
    workflowSlug: run.workflow.slug,
    workflowVersion: run.workflowVersion,
    idempotencyKey: run.idempotencyKey,
    status: run.status,
    stepsCompleted: run.stepsCompleted,
    stepsTotal: run.stepsTotal,
    retriesUsed,
    maxRetries,
    durationMs: rawDuration,
    timestampUtc: run.startedAt.toISOString().slice(11, 23),
    spans,
  };
}

export async function registerRunRoutes(
  app: FastifyInstance,
  options: { queueRuntime: QueueRuntime; authPreHandler?: AuthPreHandler },
): Promise<void> {
  const readOpts = options.authPreHandler ? { preHandler: options.authPreHandler } : {};

  app.get<{
    Querystring: { status?: string; workflowSlug?: string; q?: string; limit?: string };
  }>('/v1/runs', readOpts, async (request) => {
    const limit = Math.min(200, Math.max(1, Number(request.query.limit ?? 50) || 50));
    const statusParam = request.query.status?.toUpperCase();
    const validStatus = RUN_STATUSES.find((s) => s === statusParam);
    const workflowSlug = request.query.workflowSlug?.trim();
    const q = request.query.q?.trim();

    const fifteenMinAgo = new Date(Date.now() - 15 * 60_000);

    const [runs, queueStats, recentCount15m, statusGroups] = await Promise.all([
      prisma.workflowRun.findMany({
        where: {
          ...(validStatus ? { status: validStatus } : {}),
          ...(workflowSlug && workflowSlug !== 'ALL'
            ? { workflow: { slug: workflowSlug } }
            : {}),
          ...(q
            ? {
                OR: [
                  { id: { contains: q, mode: 'insensitive' } },
                  { idempotencyKey: { contains: q, mode: 'insensitive' } },
                  { workflow: { slug: { contains: q, mode: 'insensitive' } } },
                ],
              }
            : {}),
        },
        include: {
          workflow: { include: { nodes: true } },
          attempts: { orderBy: [{ createdAt: 'asc' }, { attemptNo: 'asc' }] },
        },
        orderBy: { startedAt: 'desc' },
        take: limit,
      }),
      options.queueRuntime.getQueueStats(),
      prisma.workflowRun.count({
        where: { startedAt: { gte: fifteenMinAgo } },
      }),
      prisma.workflowRun.groupBy({
        by: ['status'],
        _count: { _all: true },
      }),
    ]);

    const countByStatus = new Map<RunStatus, number>();
    for (const row of statusGroups) {
      countByStatus.set(row.status, row._count._all);
    }

    const succeeded = countByStatus.get('SUCCEEDED') ?? 0;
    const deadLetter = countByStatus.get('DEAD_LETTER') ?? 0;
    const terminalTotal = succeeded + deadLetter;

    const metrics: OverviewMetricsDto = {
      eventsPerMin: Number((recentCount15m / 15).toFixed(1)),
      successRatePct:
        terminalTotal > 0 ? Number(((succeeded / terminalTotal) * 100).toFixed(1)) : 100,
      queueDepth: queueStats.waiting + queueStats.active + queueStats.delayed,
    };

    return {
      runs: runs.map(serializeWorkflowRun),
      metrics,
    };
  });

  app.get<{ Params: { runId: string } }>(
    '/v1/runs/:runId/trace',
    readOpts,
    async (request, reply) => {
      const { runId } = request.params;
      const run = await prisma.workflowRun.findUnique({
        where: { id: runId },
        include: {
          workflow: { include: { nodes: true } },
          attempts: { orderBy: [{ createdAt: 'asc' }, { attemptNo: 'asc' }] },
        },
      });

      if (!run) {
        return reply.status(404).send({
          error: 'RUN_NOT_FOUND',
          message: `Workflow run "${runId}" was not found.`,
        });
      }

      return { run: serializeWorkflowRun(run) };
    },
  );

  app.get<{ Querystring: { includeReplayed?: string } }>(
    '/v1/dlq',
    readOpts,
    async (request) => {
      const includeReplayed = request.query.includeReplayed === 'true';
      const rows = await prisma.deadLetterJob.findMany({
        where: includeReplayed ? undefined : { run: { status: 'DEAD_LETTER' } },
        include: {
          run: {
            include: {
              workflow: { include: { nodes: true } },
              attempts: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 100,
      });

      const dlqJobs: DlqJobDto[] = rows.map((row) => {
        const failedNode = row.run.workflow.nodes.find(
          (n) => n.nodeKey === row.failedNodeKey,
        );
        const config = asRecord(failedNode?.configJson) ?? {};
        const maxRetries = typeof config.maxRetries === 'number' ? config.maxRetries : 3;
        const nodeAttempts = row.run.attempts.filter(
          (a) =>
            a.nodeKey === row.failedNodeKey &&
            (a.status === 'FAILED' || a.status === 'SUCCEEDED'),
        );
        const snapshot = asRecord(row.snapshotJson) ?? {};
        const originalPayload =
          asRecord(snapshot.inputPayload) ??
          asRecord(row.run.payloadJson) ??
          {};

        return {
          id: row.id,
          runId: row.runId,
          workflowSlug: row.run.workflow.slug,
          failedNodeId: row.failedNodeKey,
          failedNodeType: failedNode?.type ?? 'HTTP',
          failureReason: row.failureReason,
          attempts: Math.max(1, nodeAttempts.length || Number(snapshot.attemptNo ?? 1)),
          maxAttempts: maxRetries + 1,
          lastAttemptUtc: row.createdAt.toISOString().slice(11, 23),
          originalPayload,
          replayed: row.run.status !== 'DEAD_LETTER' && row.replayCount > 0,
        };
      });

      return { dlqJobs };
    },
  );

  app.get('/v1/endpoints/health', readOpts, async () => {
    const rows = await prisma.endpointHealth.findMany({
      orderBy: { targetHost: 'asc' },
    });

    const nowMs = Date.now();
    const endpoints: EndpointHealthDto[] = rows.map((row) => ({
      host: row.targetHost,
      circuitState: row.circuitState,
      failRatePct: Number(row.failRatePct.toFixed(1)),
      failureCount: row.failureCount,
      successCount: row.successCount,
      cooldownSec:
        row.openedUntil && row.openedUntil.getTime() > nowMs
          ? Math.ceil((row.openedUntil.getTime() - nowMs) / 1000)
          : undefined,
    }));

    return { endpoints };
  });
}
