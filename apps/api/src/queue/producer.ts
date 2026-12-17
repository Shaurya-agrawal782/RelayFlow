import { Redis } from 'ioredis';
import { Queue } from 'bullmq';
import { QUEUE_NAMES, type StepJobPayload } from '@relayflow/shared';

export interface QueueRuntime {
  redis: Redis;
  stepsQueue: Queue<StepJobPayload>;
  enqueueStep: (job: StepJobPayload, options?: { delayMs?: number; jobId?: string }) => Promise<string>;
  getQueueStats: () => Promise<{ waiting: number; active: number; delayed: number; failed: number }>;
  close: () => Promise<void>;
}

export function createQueueRuntime(
  redisUrl: string,
  queueName: string = QUEUE_NAMES.STEPS,
): QueueRuntime {
  const redis = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: false,
  });

  const stepsQueue = new Queue<StepJobPayload>(queueName, {
    connection: redis,
    defaultJobOptions: {
      removeOnComplete: { age: 3600, count: 1000 },
      removeOnFail: { age: 86400, count: 1000 },
    },
  });

  return {
    redis,
    stepsQueue,
    async enqueueStep(job, options = {}) {
      const added = await stepsQueue.add('execute-step', job, {
        delay: options.delayMs,
        jobId: options.jobId,
      });
      return added.id ?? '';
    },
    async getQueueStats() {
      const counts = await stepsQueue.getJobCounts('waiting', 'active', 'delayed', 'failed');
      return {
        waiting: counts.waiting ?? 0,
        active: counts.active ?? 0,
        delayed: counts.delayed ?? 0,
        failed: counts.failed ?? 0,
      };
    },
    async close() {
      await stepsQueue.close();
      await redis.quit();
    },
  };
}
