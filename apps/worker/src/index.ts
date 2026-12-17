import { loadEnvIfMissing } from './lib/env.js';

loadEnvIfMissing();

const { disconnectDb } = await import('@relayflow/db');
const { createStepWorker } = await import('./worker.js');

export { createStepWorker } from './worker.js';
export type { CreateStepWorkerOptions, StepWorkerRuntime } from './worker.js';
export { createTokenBucketRateLimiter } from './resilience/rateLimiter.js';
export { createCircuitBreaker } from './resilience/circuitBreaker.js';
export { executeStep } from './executors/index.js';
export { createDagTracker } from './engine/dagTracker.js';
export { processStepJob } from './engine/dagRunner.js';
export { reconcileStuckRunsOnce, startReconciler } from './engine/reconciler.js';

async function startWorkerProcess(): Promise<void> {
  const runtime = createStepWorker();
  await runtime.waitUntilReady();

  runtime.logger.info(
    {
      service: 'relayflow-worker',
      concurrency: runtime.env.WORKER_CONCURRENCY,
    },
    'RelayFlow BullMQ worker ready and listening for step jobs',
  );

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    runtime.logger.info({ signal }, 'Draining in-flight step jobs before worker exit...');
    await runtime.close();
    await disconnectDb();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

// Start worker loop only when executed directly as the worker process
const isEntrypoint =
  typeof process.argv[1] === 'string' &&
  (process.argv[1].endsWith('index.ts') || process.argv[1].endsWith('index.js'));

if (isEntrypoint) {
  startWorkerProcess().catch((err) => {
    console.error('Failed to start RelayFlow Worker:', err);
    process.exit(1);
  });
}
