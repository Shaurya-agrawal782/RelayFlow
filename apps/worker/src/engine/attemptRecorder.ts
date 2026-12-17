import { prisma, type AttemptStatus, type Prisma } from '@relayflow/db';

export interface RecordAttemptInput {
  runId: string;
  nodeKey: string;
  attemptNo: number;
  status: AttemptStatus;
  httpStatus?: number;
  latencyMs?: number;
  requestHeaders?: Record<string, unknown>;
  requestBody?: Record<string, unknown>;
  responseBody?: Record<string, unknown>;
  errorMsg?: string;
  nextRetryAt?: Date | null;
}

/**
 * Persists every step execution attempt, latency, HTTP status, and error snapshot in PostgreSQL.
 */
export async function recordStepAttempt(input: RecordAttemptInput): Promise<void> {
  await prisma.stepAttempt.create({
    data: {
      runId: input.runId,
      nodeKey: input.nodeKey,
      attemptNo: input.attemptNo,
      status: input.status,
      httpStatus: input.httpStatus ?? null,
      latencyMs: input.latencyMs ?? null,
      requestHeaders:
        input.requestHeaders !== undefined
          ? (input.requestHeaders as Prisma.InputJsonValue)
          : undefined,
      requestBody:
        input.requestBody !== undefined
          ? (input.requestBody as Prisma.InputJsonValue)
          : undefined,
      responseBody:
        input.responseBody !== undefined
          ? (input.responseBody as Prisma.InputJsonValue)
          : undefined,
      errorMsg: input.errorMsg ?? null,
      nextRetryAt: input.nextRetryAt ?? null,
    },
  });
}
