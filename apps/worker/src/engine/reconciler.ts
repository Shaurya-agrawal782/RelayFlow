import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { prisma } from '@relayflow/db';
import {
  DAG_REDIS_KEYS,
  getEligibleNextNodeIds,
  getEntryNodeIds,
  type StepJobPayload,
} from '@relayflow/shared';
import type { TelemetryPublisher } from '../telemetry/publisher.js';

export interface ReconcileOptions {
  /** Minimum idle age in ms before a PENDING/RUNNING/RETRYING run is deemed stuck (default 90s). */
  staleAfterMs?: number;
  /** Periodic sweep interval in ms (default 30s). */
  intervalMs?: number;
  /** Distributed Redis NX lock TTL in ms (default 25s). */
  lockTtlMs?: number;
  /** Maximum stuck runs processed per sweep (default 50). */
  batchSize?: number;
  /** Enable background interval timer (default true in non-test environments). */
  enabled?: boolean;
}

export interface ReconcileSummary {
  acquiredLock: boolean;
  inspectedRuns: number;
  recoveredSteps: number;
  finalizedRuns: number;
}

export interface ReconcilerDeps {
  redis: Redis;
  stepsQueue: Queue<StepJobPayload>;
  queueName: string;
  logger: Logger;
  telemetry?: TelemetryPublisher;
}

/**
 * Detects runs stuck in PENDING/RUNNING/RETRYING past lease/idle threshold (e.g., after an abrupt
 * Redis/worker crash) and safely re-enqueues lost frontier steps or finalizes finished runs.
 */
export async function reconcileStuckRunsOnce(
  deps: ReconcilerDeps,
  options: ReconcileOptions = {},
): Promise<ReconcileSummary> {
  const staleAfterMs = options.staleAfterMs ?? 90_000;
  const lockTtlMs = options.lockTtlMs ?? 25_000;
  const batchSize = options.batchSize ?? 50;
  const lockKey = `rf:reconciler:lock:${deps.queueName}`;

  const acquired = await deps.redis.set(lockKey, '1', 'PX', lockTtlMs, 'NX');
  if (acquired !== 'OK') {
    return {
      acquiredLock: false,
      inspectedRuns: 0,
      recoveredSteps: 0,
      finalizedRuns: 0,
    };
  }

  let recoveredSteps = 0;
  let finalizedRuns = 0;

  try {
    const staleCutoff = new Date(Date.now() - staleAfterMs);
    const stuckRuns = await prisma.workflowRun.findMany({
      where: {
        status: { in: ['PENDING', 'RUNNING', 'RETRYING'] },
        updatedAt: { lt: staleCutoff },
      },
      include: {
        workflow: {
          include: {
            nodes: true,
            edges: true,
          },
        },
        attempts: {
          orderBy: [{ createdAt: 'desc' }, { attemptNo: 'desc' }],
        },
      },
      orderBy: { updatedAt: 'asc' },
      take: batchSize,
    });

    if (stuckRuns.length === 0) {
      return {
        acquiredLock: true,
        inspectedRuns: 0,
        recoveredSteps: 0,
        finalizedRuns: 0,
      };
    }

    const activeJobs = await deps.stepsQueue.getJobs([
      'waiting',
      'active',
      'delayed',
      'prioritized',
    ]);
    const queuedRunIds = new Set<string>();
    const queuedStepKeys = new Set<string>();
    for (const job of activeJobs) {
      if (job?.data?.runId && job?.data?.nodeKey) {
        queuedRunIds.add(job.data.runId);
        queuedStepKeys.add(`${job.data.runId}:${job.data.nodeKey}`);
      }
    }

    for (const run of stuckRuns) {
      if (!run.workflow || run.workflow.nodes.length === 0) continue;

      const nodesByKey = new Map(run.workflow.nodes.map((n) => [n.nodeKey, n]));
      const simpleNodes = run.workflow.nodes.map((n) => ({ id: n.nodeKey, type: n.type }));
      const simpleEdges = run.workflow.edges.map((e) => ({
        source: e.sourceNodeKey,
        target: e.targetNodeKey,
        condition: e.conditionExpr,
      }));

      const latestSuccessByNode = new Map<string, (typeof run.attempts)[number]>();
      const maxAttemptByNode = new Map<string, number>();

      for (const att of run.attempts) {
        const prevMax = maxAttemptByNode.get(att.nodeKey) ?? 0;
        if (att.attemptNo > prevMax) {
          maxAttemptByNode.set(att.nodeKey, att.attemptNo);
        }
        if (att.status === 'SUCCEEDED' && !latestSuccessByNode.has(att.nodeKey)) {
          latestSuccessByNode.set(att.nodeKey, att);
        }
      }

      const rootPayload =
        run.payloadJson && typeof run.payloadJson === 'object' && !Array.isArray(run.payloadJson)
          ? (run.payloadJson as Record<string, unknown>)
          : {};

      const entryKeys = getEntryNodeIds(simpleNodes, simpleEdges);
      const frontier = new Map<string, Record<string, unknown>>();
      const visited = new Set<string>();
      const walkQueue: Array<{ nodeKey: string; payload: Record<string, unknown> }> = entryKeys.map(
        (k) => ({ nodeKey: k, payload: rootPayload }),
      );

      let head = 0;
      while (head < walkQueue.length) {
        const current = walkQueue[head++]!;
        if (visited.has(current.nodeKey)) continue;
        visited.add(current.nodeKey);

        const successAttempt = latestSuccessByNode.get(current.nodeKey);
        if (!successAttempt) {
          frontier.set(current.nodeKey, current.payload);
          continue;
        }

        const currentNode = nodesByKey.get(current.nodeKey);
        const respObj =
          successAttempt.responseBody &&
          typeof successAttempt.responseBody === 'object' &&
          !Array.isArray(successAttempt.responseBody)
            ? (successAttempt.responseBody as Record<string, unknown>)
            : undefined;

        const nextPayload =
          currentNode?.type === 'TRANSFORM' && respObj ? respObj : current.payload;

        const childKeys = getEligibleNextNodeIds(current.nodeKey, simpleEdges, {
          status: successAttempt.httpStatus ?? 200,
          payload: nextPayload,
          root: rootPayload,
          response: respObj,
        });

        for (const childKey of childKeys) {
          if (!visited.has(childKey)) {
            walkQueue.push({ nodeKey: childKey, payload: nextPayload });
          }
        }
      }

      // Exclude steps already legitimately sitting in BullMQ waiting/active/delayed queues
      const missingSteps = [...frontier.entries()].filter(
        ([nodeKey]) => !queuedStepKeys.has(`${run.id}:${nodeKey}`),
      );

      if (missingSteps.length === 0) {
        if (!queuedRunIds.has(run.id) && latestSuccessByNode.size > 0 && frontier.size === 0) {
          await prisma.workflowRun.updateMany({
            where: { id: run.id, status: { in: ['PENDING', 'RUNNING', 'RETRYING'] } },
            data: {
              status: 'SUCCEEDED',
              finishedAt: new Date(),
              stepsCompleted: latestSuccessByNode.size,
              stepsTotal: Math.max(run.stepsTotal, latestSuccessByNode.size),
            },
          });
          finalizedRuns += 1;
          deps.logger.info({ runId: run.id }, 'Reconciler finalized already-completed stuck run');
          if (deps.telemetry) {
            await deps.telemetry.publish({
              runId: run.id,
              workflowId: run.workflowId,
              workflowSlug: run.workflow.slug,
              nodeId: entryKeys[0] ?? 'reconciler',
              attemptNo: 1,
              eventType: 'RUN_SUCCEEDED',
              timestamp: new Date().toISOString(),
              message: `Reconciler finalized run ${run.id}`,
            });
          }
        }
        continue;
      }

      const keys = DAG_REDIS_KEYS.runKeys(run.id);
      const multi = deps.redis
        .multi()
        .del(keys.failed)
        .sadd(keys.enqueued, ...missingSteps.map(([k]) => k))
        .sadd(keys.inflight, ...missingSteps.map(([k]) => k))
        .expire(keys.enqueued, DAG_REDIS_KEYS.ttlSec)
        .expire(keys.inflight, DAG_REDIS_KEYS.ttlSec);

      if (latestSuccessByNode.size > 0) {
        const doneKeys = [...latestSuccessByNode.keys()];
        multi.sadd(keys.executed, ...doneKeys);
        multi.sadd(keys.resolved, ...doneKeys);
        multi.sadd(keys.enqueued, ...doneKeys);
      }
      await multi.exec();

      // Touch updatedAt before enqueuing so subsequent sweeps ignore this run while active
      await prisma.workflowRun.update({
        where: { id: run.id },
        data: {
          status: 'RUNNING',
          stepsCompleted: latestSuccessByNode.size,
          updatedAt: new Date(),
        },
      });

      const sweepEpoch = Date.now();
      for (const [nodeKey, inputPayload] of missingSteps) {
        const nextAttemptNo = (maxAttemptByNode.get(nodeKey) ?? 0) + 1;
        await deps.stepsQueue.add(
          'execute-step',
          {
            runId: run.id,
            workflowId: run.workflowId,
            workflowSlug: run.workflow.slug,
            nodeKey,
            attemptNo: nextAttemptNo,
            inputPayload,
            rootPayload,
          },
          {
            jobId: `step_${run.id}_${nodeKey}_rec_${nextAttemptNo}_${sweepEpoch}`,
          },
        );
        recoveredSteps += 1;
      }

      deps.logger.warn(
        {
          runId: run.id,
          workflowSlug: run.workflow.slug,
          recoveredNodes: missingSteps.map(([k]) => k),
        },
        'Reconciler recovered stuck workflow run steps after lease expiry',
      );
    }

    return {
      acquiredLock: true,
      inspectedRuns: stuckRuns.length,
      recoveredSteps,
      finalizedRuns,
    };
  } finally {
    await deps.redis.del(lockKey).catch(() => undefined);
  }
}

export function startReconciler(
  deps: ReconcilerDeps,
  options: ReconcileOptions = {},
): {
  sweepOnce: () => Promise<ReconcileSummary>;
  stop: () => void;
} {
  const intervalMs = options.intervalMs ?? 30_000;
  let stopped = false;

  const sweepOnce = () => reconcileStuckRunsOnce(deps, options);

  const timer =
    options.enabled === false
      ? null
      : setInterval(() => {
          if (stopped) return;
          sweepOnce().catch((err) => {
            deps.logger.error(
              { err: err instanceof Error ? err.message : String(err) },
              'Reconciliation sweep failed',
            );
          });
        }, intervalMs);

  if (timer && typeof timer.unref === 'function') {
    timer.unref();
  }

  return {
    sweepOnce,
    stop() {
      stopped = true;
      if (timer) clearInterval(timer);
    },
  };
}
