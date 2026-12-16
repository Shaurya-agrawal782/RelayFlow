import { parseWorkerEnv } from '@relayflow/shared';

export function workerPlaceholder() {
  const env = parseWorkerEnv(process.env);
  return { service: 'relayflow-worker', concurrency: env.WORKER_CONCURRENCY };
}
