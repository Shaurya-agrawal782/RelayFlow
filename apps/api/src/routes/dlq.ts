import type { FastifyInstance } from 'fastify';
import { prisma } from '@relayflow/db';
import {
  dlqReplaySchema,
  resetDagStateForPartialReplay,
} from '@relayflow/shared';
import type { AuthPreHandler } from '../plugins/auth.js';
import type { QueueRuntime } from '../queue/producer.js';

interface SnapshotPayloadShape {
  inputPayload?: Record<string, unknown>;
  rootPayload?: Record<string, unknown>;
  overrideHeaders?: Record<string, string> | null;
}

export async function registerDlqRoutes(
  app: FastifyInstance,
  options: {
    queueRuntime: QueueRuntime;
    authPreHandler: AuthPreHandler;
  },
): Promise<void> {
  app.post<{ Params: { id: string } }>(
    '/v1/dlq/:id/replay',
    { preHandler: options.authPreHandler },
    async (request, reply) => {
      const { id } = request.params;
      const body = dlqReplaySchema.parse(request.body ?? {});

      const dlqJob = await prisma.deadLetterJob.findUnique({
        where: { id },
        include: {
          run: {
            include: {
              workflow: {
                include: { edges: true },
              },
            },
          },
        },
      });

      if (!dlqJob) {
        return reply.status(404).send({
          error: 'DLQ_JOB_NOT_FOUND',
          message: `Dead letter job "${id}" does not exist.`,
        });
      }

      if (!dlqJob.run || !dlqJob.run.workflow) {
        return reply.status(404).send({
          error: 'WORKFLOW_NOT_FOUND',
          message: `Associated workflow run for DLQ job "${id}" was not found.`,
        });
      }

      const lastAttempt = await prisma.stepAttempt.findFirst({
        where: { runId: dlqJob.runId, nodeKey: dlqJob.failedNodeKey },
        orderBy: { attemptNo: 'desc' },
        select: { attemptNo: true },
      });

      const nextAttemptNo = (lastAttempt?.attemptNo ?? 0) + 1;
      const nextReplayCount = dlqJob.replayCount + 1;

      const snapshot = (dlqJob.snapshotJson ?? {}) as SnapshotPayloadShape;
      const inputPayload =
        body.overridePayload ??
        snapshot.inputPayload ??
        (dlqJob.run.payloadJson as Record<string, unknown>);
      const rootPayload =
        snapshot.rootPayload ?? (dlqJob.run.payloadJson as Record<string, unknown>);
      const overrideHeaders = body.overrideHeaders ?? snapshot.overrideHeaders ?? undefined;

      // Reset Redis DAG state strictly from the failed node downstream so upstream nodes never re-run
      const edges = dlqJob.run.workflow.edges.map((e) => ({
        source: e.sourceNodeKey,
        target: e.targetNodeKey,
      }));
      const upstreamCompletedCount = await resetDagStateForPartialReplay(
        options.queueRuntime.redis,
        dlqJob.runId,
        dlqJob.failedNodeKey,
        edges,
      );

      await prisma.$transaction([
        prisma.deadLetterJob.update({
          where: { id: dlqJob.id },
          data: {
            replayedAt: new Date(),
            replayCount: nextReplayCount,
          },
        }),
        prisma.workflowRun.update({
          where: { id: dlqJob.runId },
          data: {
            status: 'RUNNING',
            finishedAt: null,
            stepsCompleted: upstreamCompletedCount,
          },
        }),
      ]);

      await options.queueRuntime.enqueueStep(
        {
          runId: dlqJob.runId,
          workflowId: dlqJob.run.workflowId,
          workflowSlug: dlqJob.run.workflow.slug,
          nodeKey: dlqJob.failedNodeKey,
          attemptNo: nextAttemptNo,
          inputPayload,
          rootPayload,
          overrideHeaders,
          isReplay: true,
          replayCount: nextReplayCount,
        },
        {
          jobId: `step_${dlqJob.runId}_${dlqJob.failedNodeKey}_r${nextReplayCount}_${nextAttemptNo}`,
        },
      );

      return reply.status(202).send({
        accepted: true,
        dlqJobId: dlqJob.id,
        runId: dlqJob.runId,
        resumeFromNodeKey: dlqJob.failedNodeKey,
        attemptNo: nextAttemptNo,
        replayCount: nextReplayCount,
        status: 'RUNNING',
      });
    },
  );
}
