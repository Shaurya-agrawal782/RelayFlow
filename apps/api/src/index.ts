import { parseApiEnv } from '@relayflow/shared';

export function bootstrapPlaceholder() {
  const env = parseApiEnv(process.env);
  return { service: 'relayflow-api', port: env.API_PORT };
}
