import type { FastifyInstance } from 'fastify';
import { prisma, RUN_STATUSES_MAP } from '../lib/promConstants.js';
import type { QueueRuntime } from '../queue/producer.js';

function escapePromLabel(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

export async function registerMetricsRoutes(
  app: FastifyInstance,
  options: { queueRuntime: QueueRuntime },
): Promise<void> {
  app.get('/metrics', async (_request, reply) => {
    const [runGroups, attemptGroups, pendingDlq, endpoints, queueStats, latencyAgg] =
      await Promise.all([
        prisma.workflowRun.groupBy({ by: ['status'], _count: { _all: true } }),
        prisma.stepAttempt.groupBy({ by: ['status'], _count: { _all: true } }),
        prisma.deadLetterJob.count({ where: { run: { status: 'DEAD_LETTER' } } }),
        prisma.endpointHealth.findMany({ orderBy: { targetHost: 'asc' } }),
        options.queueRuntime.getQueueStats(),
        prisma.stepAttempt.aggregate({
          where: { latencyMs: { not: null } },
          _avg: { latencyMs: true },
        }),
      ]);

    const runCounts = new Map(runGroups.map((g) => [g.status, g._count._all]));
    const attemptCounts = new Map(attemptGroups.map((g) => [g.status, g._count._all]));

    const lines: string[] = [
      '# HELP relayflow_up Process health indicator (1 = up).',
      '# TYPE relayflow_up gauge',
      'relayflow_up 1',
      '',
      '# HELP relayflow_runs_total Total workflow runs grouped by current status.',
      '# TYPE relayflow_runs_total gauge',
    ];

    for (const status of RUN_STATUSES_MAP.runs) {
      lines.push(`relayflow_runs_total{status="${status}"} ${runCounts.get(status) ?? 0}`);
    }

    lines.push(
      '',
      '# HELP relayflow_step_attempts_total Total recorded step attempts grouped by status.',
      '# TYPE relayflow_step_attempts_total counter',
    );
    for (const status of RUN_STATUSES_MAP.attempts) {
      lines.push(`relayflow_step_attempts_total{status="${status}"} ${attemptCounts.get(status) ?? 0}`);
    }

    lines.push(
      '',
      '# HELP relayflow_queue_jobs Current BullMQ jobs per queue state.',
      '# TYPE relayflow_queue_jobs gauge',
      `relayflow_queue_jobs{state="waiting"} ${queueStats.waiting}`,
      `relayflow_queue_jobs{state="active"} ${queueStats.active}`,
      `relayflow_queue_jobs{state="delayed"} ${queueStats.delayed}`,
      `relayflow_queue_jobs{state="failed"} ${queueStats.failed}`,
      '',
      '# HELP relayflow_dlq_pending Pending unresolved dead-letter jobs.',
      '# TYPE relayflow_dlq_pending gauge',
      `relayflow_dlq_pending ${pendingDlq}`,
      '',
      '# HELP relayflow_step_latency_ms_avg Average step execution latency in milliseconds.',
      '# TYPE relayflow_step_latency_ms_avg gauge',
      `relayflow_step_latency_ms_avg ${Number(latencyAgg._avg.latencyMs ?? 0).toFixed(2)}`,
      '',
      '# HELP relayflow_circuit_state Endpoint circuit breaker state (0=CLOSED, 1=HALF_OPEN, 2=OPEN).',
      '# TYPE relayflow_circuit_state gauge',
    );

    for (const ep of endpoints) {
      const code = ep.circuitState === 'OPEN' ? 2 : ep.circuitState === 'HALF_OPEN' ? 1 : 0;
      const hostLabel = escapePromLabel(ep.targetHost);
      lines.push(`relayflow_circuit_state{host="${hostLabel}"} ${code}`);
    }

    return reply
      .header('content-type', 'text/plain; version=0.0.4; charset=utf-8')
      .send(`${lines.join('\n')}\n`);
  });
}
