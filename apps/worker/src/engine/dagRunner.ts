import type { Job, Queue } from 'bullmq';
import { DelayedError } from 'bullmq';
import type { Prisma } from '@relayflow/db';
import { prisma } from '@relayflow/db';
import {
  computeBackoffDelay,
  type StepJobPayload,
  type WorkerEnv,
} from '@relayflow/shared';
import type { Logger } from 'pino';
import { executeStep } from '../executors/index.js';
import type { CircuitBreaker } from '../resilience/circuitBreaker.js';
import type { TokenBucketRateLimiter } from '../resilience/rateLimiter.js';
import type { TelemetryPublisher } from '../telemetry/publisher.js';
import { recordStepAttempt } from './attemptRecorder.js';
import type { DagTracker } from './dagTracker.js';

export interface DagRunnerDeps {
  env: WorkerEnv;
  stepsQueue: Queue<StepJobPayload>;
  rateLimiter: TokenBucketRateLimiter;
  circuitBreaker: CircuitBreaker;
  dagTracker: DagTracker;
  telemetry?: TelemetryPublisher;
  logger: Logger;
  fetchImpl?: typeof fetch;
  /** Cap consecutive rate-limit deferrals per step before failing (default 200). */
  maxRateLimitDeferrals?: number;
  /** Cap consecutive circuit-open deferrals before sending to DLQ (default 8). */
  maxCircuitDeferrals?: number;
  /** Deterministic RNG hook for testing retry backoff calculation. */
  rng?: () => number;
}

function extractTargetHost(config: Record<string, unknown>): string | undefined {
  if (typeof config.url !== 'string') return undefined;
  try {
    return new URL(config.url).host;
  } catch {
    return undefined;
  }
}

function extractBurstId(rootPayload: Record<string, unknown>): string | undefined {
  const val = rootPayload._burstId ?? rootPayload.burstId ?? rootPayload.burst_id;
  return typeof val === 'string' && val.length > 0 ? val : undefined;
}

async function captureDeadLetter(params: {
  runId: string;
  workflowId: string;
  workflowSlug: string;
  workflowVersion: number;
  nodeKey: string;
  attemptNo: number;
  errorMessage: string;
  httpStatus?: number;
  responseBody?: Record<string, unknown>;
  payload: StepJobPayload;
  dagTracker: DagTracker;
}): Promise<void> {
  await params.dagTracker.markRunDeadLetter(params.runId, params.nodeKey);

  const snapshot = {
    workflowId: params.workflowId,
    workflowSlug: params.workflowSlug,
    workflowVersion: params.workflowVersion,
    failedNodeKey: params.nodeKey,
    attemptNo: params.attemptNo,
    inputPayload: params.payload.inputPayload,
    rootPayload: params.payload.rootPayload,
    overrideHeaders: params.payload.overrideHeaders ?? null,
    lastHttpStatus: params.httpStatus ?? null,
    lastResponseBody: params.responseBody ?? null,
    capturedAt: new Date().toISOString(),
  };

  await prisma.$transaction([
    prisma.workflowRun.update({
      where: { id: params.runId },
      data: {
        status: 'DEAD_LETTER',
        finishedAt: new Date(),
      },
    }),
    prisma.deadLetterJob.create({
      data: {
        runId: params.runId,
        failedNodeKey: params.nodeKey,
        failureReason: params.errorMessage,
        snapshotJson: snapshot as Prisma.InputJsonValue,
      },
    }),
  ]);
}

/**
 * Executes a single BullMQ step job: resilience guards, step runner, retries, DAG progression, or DLQ capture.
 */
export async function processStepJob(
  job: Job<StepJobPayload>,
  token: string | undefined,
  deps: DagRunnerDeps,
): Promise<void> {
  const { runId, workflowId, workflowSlug, nodeKey, attemptNo } = job.data;
  const maxRateLimitDeferrals = deps.maxRateLimitDeferrals ?? 200;
  const maxCircuitDeferrals = deps.maxCircuitDeferrals ?? 8;

  const run = await prisma.workflowRun.findUnique({
    where: { id: runId },
    include: {
      workflow: {
        include: {
          nodes: true,
          edges: true,
        },
      },
    },
  });

  if (!run || !run.workflow) {
    deps.logger.warn({ runId, workflowId, nodeKey }, 'Skipping job for missing workflow run');
    return;
  }

  if (run.status === 'DEAD_LETTER' && !job.data.isReplay) {
    deps.logger.info({ runId, nodeKey }, 'Skipping step because run is already DEAD_LETTER');
    await deps.dagTracker.markRunDeadLetter(runId, nodeKey);
    return;
  }

  await deps.dagTracker.ensureNodeTracked(runId, nodeKey);

  const burstId = extractBurstId(job.data.rootPayload);
  const emit = async (
    partial: Parameters<TelemetryPublisher['publish']>[0] extends infer E
      ? Omit<E, 'runId' | 'workflowId' | 'workflowSlug' | 'nodeId' | 'attemptNo' | 'timestamp' | 'burstId'>
      : never,
  ) => {
    if (!deps.telemetry) return;
    await deps.telemetry.publish({
      runId,
      workflowId,
      workflowSlug,
      nodeId: nodeKey,
      attemptNo,
      burstId,
      timestamp: new Date().toISOString(),
      ...partial,
    });
  };

  if (run.status === 'PENDING' || run.status === 'RETRYING') {
    await prisma.workflowRun.updateMany({
      where: { id: runId, status: { in: ['PENDING', 'RETRYING'] } },
      data: { status: 'RUNNING', finishedAt: null },
    });
    if (run.status === 'PENDING') {
      await emit({
        eventType: 'RUN_STARTED',
        message: `Run ${runId} started on workflow ${workflowSlug}`,
      });
    }
  }

  const node = run.workflow.nodes.find((n) => n.nodeKey === nodeKey);
  if (!node) {
    const errorMessage = `Node "${nodeKey}" no longer exists in workflow "${run.workflow.slug}".`;
    await recordStepAttempt({
      runId,
      nodeKey,
      attemptNo,
      status: 'FAILED',
      errorMsg: errorMessage,
    });
    await captureDeadLetter({
      runId,
      workflowId,
      workflowSlug,
      workflowVersion: run.workflow.version,
      nodeKey,
      attemptNo,
      errorMessage,
      payload: job.data,
      dagTracker: deps.dagTracker,
    });
    await emit({
      eventType: 'RUN_DEAD_LETTER',
      message: errorMessage,
    });
    return;
  }

  const nodeConfig = (node.configJson ?? {}) as Record<string, unknown>;
  const targetHost = extractTargetHost(nodeConfig);

  await emit({
    eventType: 'STEP_STARTED',
    nodeType: node.type,
    targetHost,
    message: `Executing ${node.type} step "${node.label}" (attempt #${attemptNo})`,
  });

  const result = await executeStep({
    runId,
    workflowId,
    workflowSlug,
    workflowRateLimitRps: run.workflow.rateLimitRps,
    nodeKey: node.nodeKey,
    nodeLabel: node.label,
    nodeType: node.type,
    config: nodeConfig,
    attemptNo,
    inputPayload: job.data.inputPayload,
    rootPayload: job.data.rootPayload,
    overrideHeaders: job.data.overrideHeaders,
    env: deps.env,
    rateLimiter: deps.rateLimiter,
    circuitBreaker: deps.circuitBreaker,
    fetchImpl: deps.fetchImpl,
  });

  if (result.kind === 'DEFER') {
    const nextRlDeferrals =
      result.reason === 'RATE_LIMITED'
        ? (job.data.rateLimitDeferrals ?? 0) + 1
        : (job.data.rateLimitDeferrals ?? 0);
    const nextCbDeferrals =
      result.reason === 'CIRCUIT_OPEN'
        ? (job.data.circuitDeferrals ?? 0) + 1
        : (job.data.circuitDeferrals ?? 0);

    const exceeded =
      (result.reason === 'RATE_LIMITED' && nextRlDeferrals > maxRateLimitDeferrals) ||
      (result.reason === 'CIRCUIT_OPEN' && nextCbDeferrals > maxCircuitDeferrals);

    if (exceeded) {
      await recordStepAttempt({
        runId,
        nodeKey,
        attemptNo,
        status: result.reason,
        errorMsg: `${result.errorMessage} (max deferrals exceeded)`,
      });
      await captureDeadLetter({
        runId,
        workflowId,
        workflowSlug,
        workflowVersion: run.workflow.version,
        nodeKey,
        attemptNo,
        errorMessage: `${result.errorMessage} (max deferrals exceeded)`,
        payload: job.data,
        dagTracker: deps.dagTracker,
      });
      await emit({
        eventType: 'RUN_DEAD_LETTER',
        nodeType: node.type,
        targetHost: result.targetHost,
        message: `${result.errorMessage} (max deferrals exceeded)`,
      });
      return;
    }

    const nextRetryAt = new Date(Date.now() + result.delayMs);
    await recordStepAttempt({
      runId,
      nodeKey,
      attemptNo,
      status: result.reason,
      errorMsg: result.errorMessage,
      nextRetryAt,
    });

    await emit({
      eventType: result.reason === 'RATE_LIMITED' ? 'STEP_RATE_LIMITED' : 'STEP_CIRCUIT_OPEN',
      nodeType: node.type,
      targetHost: result.targetHost,
      circuitState: result.reason === 'CIRCUIT_OPEN' ? 'OPEN' : undefined,
      message: result.errorMessage,
    });

    if (result.reason === 'CIRCUIT_OPEN') {
      await prisma.workflowRun.updateMany({
        where: { id: runId, status: { in: ['PENDING', 'RUNNING'] } },
        data: { status: 'RETRYING' },
      });
    }

    // Reschedule cleanly in BullMQ without incrementing attemptsMade or counting as failure
    if (token) {
      await job.updateData({
        ...job.data,
        rateLimitDeferrals: nextRlDeferrals,
        circuitDeferrals: nextCbDeferrals,
      });
      await job.moveToDelayed(Date.now() + result.delayMs, token);
      throw new DelayedError();
    }

    // Fallback when invoked without Worker lock token (unit harness)
    const deferTag = nextRlDeferrals + nextCbDeferrals;
    await deps.stepsQueue.add(
      'execute-step',
      {
        ...job.data,
        rateLimitDeferrals: nextRlDeferrals,
        circuitDeferrals: nextCbDeferrals,
      },
      {
        delay: result.delayMs,
        jobId: `step_${runId}_${nodeKey}_defer_${attemptNo}_${deferTag}`,
      },
    );
    return;
  }

  if (result.kind === 'FAILED') {
    const canRetry = result.retryable && attemptNo <= result.maxRetries;

    if (canRetry) {
      const jitterMs = computeBackoffDelay({
        attempt: attemptNo,
        baseMs: result.backoffBaseMs ?? 500,
        rng: deps.rng,
      });
      const delayMs = Math.max(jitterMs, result.retryAfterMs ?? 0);
      const nextAttemptNo = attemptNo + 1;
      const nextRetryAt = new Date(Date.now() + delayMs);

      await recordStepAttempt({
        runId,
        nodeKey,
        attemptNo,
        status: 'FAILED',
        httpStatus: result.httpStatus,
        latencyMs: result.latencyMs,
        requestHeaders: result.requestHeaders,
        requestBody: result.requestBody,
        responseBody: result.responseBody,
        errorMsg: result.errorMessage,
        nextRetryAt,
      });

      await prisma.workflowRun.updateMany({
        where: { id: runId, status: { not: 'DEAD_LETTER' } },
        data: { status: 'RETRYING' },
      });

      const cbSnapshot = targetHost
        ? await deps.circuitBreaker.getSnapshot(targetHost)
        : undefined;

      await emit({
        eventType: 'STEP_RETRY_SCHEDULED',
        nodeType: node.type,
        httpStatus: result.httpStatus,
        latencyMs: result.latencyMs,
        targetHost,
        circuitState: cbSnapshot?.circuitState,
        message: `${result.errorMessage}; scheduled attempt #${nextAttemptNo} in ${delayMs}ms`,
      });

      const replaySeg = job.data.replayCount ? `_r${job.data.replayCount}` : '';
      await deps.stepsQueue.add(
        'execute-step',
        {
          ...job.data,
          attemptNo: nextAttemptNo,
          rateLimitDeferrals: 0,
          circuitDeferrals: 0,
        },
        {
          delay: delayMs,
          jobId: `step_${runId}_${nodeKey}${replaySeg}_${nextAttemptNo}`,
        },
      );
      return;
    }

    // Retry exhaustion or permanent 4xx / SSRF failure -> Dead Letter Queue
    await recordStepAttempt({
      runId,
      nodeKey,
      attemptNo,
      status: 'FAILED',
      httpStatus: result.httpStatus,
      latencyMs: result.latencyMs,
      requestHeaders: result.requestHeaders,
      requestBody: result.requestBody,
      responseBody: result.responseBody,
      errorMsg: result.errorMessage,
      nextRetryAt: null,
    });

    await captureDeadLetter({
      runId,
      workflowId,
      workflowSlug,
      workflowVersion: run.workflow.version,
      nodeKey,
      attemptNo,
      errorMessage: result.errorMessage,
      httpStatus: result.httpStatus,
      responseBody: result.responseBody,
      payload: job.data,
      dagTracker: deps.dagTracker,
    });

    const cbSnapshot = targetHost
      ? await deps.circuitBreaker.getSnapshot(targetHost)
      : undefined;

    await emit({
      eventType: 'RUN_DEAD_LETTER',
      nodeType: node.type,
      httpStatus: result.httpStatus,
      latencyMs: result.latencyMs,
      targetHost,
      circuitState: cbSnapshot?.circuitState,
      message: result.errorMessage,
    });
    return;
  }

  // Step SUCCEEDED
  await recordStepAttempt({
    runId,
    nodeKey,
    attemptNo,
    status: 'SUCCEEDED',
    httpStatus: result.httpStatus,
    latencyMs: result.latencyMs,
    requestHeaders: result.requestHeaders,
    requestBody: result.requestBody,
    responseBody: result.responseBody,
  });

  const cbSnapshotOnOk = targetHost
    ? await deps.circuitBreaker.getSnapshot(targetHost)
    : undefined;

  await emit({
    eventType: 'STEP_SUCCEEDED',
    nodeType: node.type,
    httpStatus: result.httpStatus,
    latencyMs: result.latencyMs,
    targetHost,
    circuitState: cbSnapshotOnOk?.circuitState,
    message: `Step "${node.label}" completed${result.httpStatus ? ` (${result.httpStatus})` : ''}`,
  });

  const conditionContext = {
    status: result.httpStatus ?? 200,
    payload: result.outputPayload,
    root: job.data.rootPayload,
    response:
      result.responseBody ??
      (result.branchMatched !== undefined ? { matched: result.branchMatched } : undefined),
  };

  // Reserve eligible children BEFORE releasing current node from inflight to prevent race on run completion
  const nextChildKeys = await deps.dagTracker.resolveAndReserveChildren({
    runId,
    completedNodeKey: nodeKey,
    edges: run.workflow.edges.map((e) => ({
      source: e.sourceNodeKey,
      target: e.targetNodeKey,
      condition: e.conditionExpr,
    })),
    context: conditionContext,
  });

  const replaySeg = job.data.replayCount ? `_r${job.data.replayCount}` : '';
  await Promise.all(
    nextChildKeys.map((childKey) =>
      deps.stepsQueue.add(
        'execute-step',
        {
          runId,
          workflowId,
          workflowSlug,
          nodeKey: childKey,
          attemptNo: 1,
          inputPayload: result.outputPayload,
          rootPayload: job.data.rootPayload,
          overrideHeaders: job.data.overrideHeaders,
          isReplay: job.data.isReplay,
          replayCount: job.data.replayCount,
        },
        {
          delay: result.childDelayMs,
          jobId: `step_${runId}_${childKey}${replaySeg}_1`,
        },
      ),
    ),
  );

  const completion = await deps.dagTracker.completeNodeAndCheckDone(runId, nodeKey);

  if (completion.firstExecution && completion.executedCount > 0) {
    await prisma.workflowRun.updateMany({
      where: {
        id: runId,
        stepsCompleted: { lt: completion.executedCount },
      },
      data: {
        stepsCompleted: completion.executedCount,
      },
    });
  }

  if (completion.remainingInflight === 0 && !completion.runFailed) {
    await prisma.workflowRun.updateMany({
      where: { id: runId, status: { not: 'DEAD_LETTER' } },
      data: {
        status: 'SUCCEEDED',
        finishedAt: new Date(),
        stepsTotal: completion.executedCount,
      },
    });
    await emit({
      eventType: 'RUN_SUCCEEDED',
      nodeType: node.type,
      httpStatus: result.httpStatus,
      latencyMs: result.latencyMs,
      targetHost,
      message: `Run ${runId} completed (${completion.executedCount} steps)`,
    });
  }
}
