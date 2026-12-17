import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import pino, { type Logger } from 'pino';
import {
  QUEUE_NAMES,
  parseWorkerEnv,
  type StepJobPayload,
  type WorkerEnv,
} from '@relayflow/shared';
import { processStepJob } from './engine/dagRunner.js';
import { createDagTracker, type DagTracker } from './engine/dagTracker.js';
import {
  startReconciler,
  type ReconcileOptions,
  type ReconcileSummary,
} from './engine/reconciler.js';
import {
  createCircuitBreaker,
  type CircuitBreaker,
  type CircuitBreakerOptions,
} from './resilience/circuitBreaker.js';
import {
  createTokenBucketRateLimiter,
  type TokenBucketRateLimiter,
} from './resilience/rateLimiter.js';
import {
  createTelemetryPublisher,
  type TelemetryPublisher,
} from './telemetry/publisher.js';

export interface CreateStepWorkerOptions {
  env?: WorkerEnv;
  concurrency?: number;
  queueName?: string;
  circuitBreakerOptions?: CircuitBreakerOptions;
  reconcilerOptions?: ReconcileOptions;
  maxRateLimitDeferrals?: number;
  maxCircuitDeferrals?: number;
  fetchImpl?: typeof fetch;
  logger?: Logger;
  rng?: () => number;
}

export interface StepWorkerRuntime {
  env: WorkerEnv;
  worker: Worker<StepJobPayload>;
  stepsQueue: Queue<StepJobPayload>;
  opsRedis: Redis;
  workerRedis: Redis;
  rateLimiter: TokenBucketRateLimiter;
  circuitBreaker: CircuitBreaker;
  dagTracker: DagTracker;
  telemetry: TelemetryPublisher;
  logger: Logger;
  reconcileOnce: () => Promise<ReconcileSummary>;
  waitUntilReady: () => Promise<void>;
  close: () => Promise<void>;
}

/**
 * Bootstraps a stateless multi-concurrency BullMQ Worker runtime with graceful job draining.
 */
export function createStepWorker(options: CreateStepWorkerOptions = {}): StepWorkerRuntime {
  const env = options.env ?? parseWorkerEnv(process.env);
  const concurrency = options.concurrency ?? env.WORKER_CONCURRENCY;
  const logger =
    options.logger ??
    pino({
      level: env.NODE_ENV === 'production' ? 'info' : env.NODE_ENV === 'test' ? 'silent' : 'debug',
    });

  // BullMQ Workers require maxRetriesPerRequest: null and a dedicated connection
  const workerRedis = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: false,
  });

  const opsRedis = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: false,
  });

  const queueName = options.queueName ?? QUEUE_NAMES.STEPS;

  const stepsQueue = new Queue<StepJobPayload>(queueName, {
    connection: opsRedis,
    defaultJobOptions: {
      removeOnComplete: { age: 3600, count: 1000 },
      removeOnFail: { age: 86400, count: 1000 },
    },
  });

  const rateLimiter = createTokenBucketRateLimiter(opsRedis);
  const circuitBreaker = createCircuitBreaker(opsRedis, options.circuitBreakerOptions);
  const dagTracker = createDagTracker(opsRedis);
  const telemetry = createTelemetryPublisher(opsRedis, logger);

  const worker = new Worker<StepJobPayload>(
    queueName,
    async (job, token) => {
      await processStepJob(job, token, {
        env,
        stepsQueue,
        rateLimiter,
        circuitBreaker,
        dagTracker,
        telemetry,
        logger,
        fetchImpl: options.fetchImpl,
        maxRateLimitDeferrals: options.maxRateLimitDeferrals,
        maxCircuitDeferrals: options.maxCircuitDeferrals,
        rng: options.rng,
      });
    },
    {
      connection: workerRedis,
      concurrency,
      lockDuration: 30_000,
    },
  );

  worker.on('failed', (job, err) => {
    logger.error(
      {
        jobId: job?.id,
        runId: job?.data?.runId,
        nodeKey: job?.data?.nodeKey,
        err: err.message,
      },
      'BullMQ worker job failed unexpectedly',
    );
  });

  const reconciler = startReconciler(
    {
      redis: opsRedis,
      stepsQueue,
      queueName,
      logger,
      telemetry,
    },
    {
      enabled: env.NODE_ENV !== 'test',
      ...options.reconcilerOptions,
    },
  );

  return {
    env,
    worker,
    stepsQueue,
    opsRedis,
    workerRedis,
    rateLimiter,
    circuitBreaker,
    dagTracker,
    telemetry,
    logger,
    reconcileOnce: reconciler.sweepOnce,
    async waitUntilReady() {
      await Promise.all([worker.waitUntilReady(), stepsQueue.waitUntilReady()]);
    },
    async close() {
      // Stop background sweeper and wait for all in-flight step HTTP requests & DB writes
      reconciler.stop();
      await worker.close();
      await stepsQueue.close();
      await workerRedis.quit();
      await opsRedis.quit();
    },
  };
}
