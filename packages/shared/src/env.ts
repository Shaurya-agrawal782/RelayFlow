import { z } from 'zod';

const baseEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().url('DATABASE_URL must be a valid PostgreSQL connection URI'),
  REDIS_URL: z.string().url('REDIS_URL must be a valid Redis connection URI'),
});

export const apiEnvSchema = baseEnvSchema.extend({
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  API_HOST: z.string().min(1).default('0.0.0.0'),
  PUBLIC_API_URL: z.string().url().default('http://localhost:4000'),
  CORS_ORIGIN: z.string().min(1).default('http://localhost:3000'),
  HMAC_MASTER_SECRET: z
    .string()
    .min(32, 'HMAC_MASTER_SECRET must be at least 32 characters long'),
  JWT_SECRET: z.string().min(32).optional(),
  RELAYFLOW_API_KEY: z.string().min(8, 'RELAYFLOW_API_KEY must be at least 8 characters long'),
  DEMO_MODE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  CHAOS_MAX_BURST: z.coerce.number().int().min(1).max(2000).default(500),
});

export const workerEnvSchema = baseEnvSchema.extend({
  HMAC_MASTER_SECRET: z
    .string()
    .min(32, 'HMAC_MASTER_SECRET must be at least 32 characters long'),
  PUBLIC_API_URL: z.string().url().default('http://localhost:4000'),
  DEMO_MODE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(10),
});

export type ApiEnv = z.infer<typeof apiEnvSchema>;
export type WorkerEnv = z.infer<typeof workerEnvSchema>;

function formatZodErrors(issues: z.ZodIssue[]): string {
  return issues.map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`).join('; ');
}

function parseEnvWithPublicFallback<T extends z.ZodTypeAny>(
  schema: T,
  label: string,
  raw: Record<string, string | undefined>,
): z.infer<T> {
  const normalized = {
    ...raw,
    PUBLIC_API_URL: raw.PUBLIC_API_URL || raw.RENDER_EXTERNAL_URL,
  };
  const result = schema.safeParse(normalized);
  if (!result.success) {
    throw new Error(`Invalid ${label} environment configuration: ${formatZodErrors(result.error.issues)}`);
  }
  return result.data;
}

export function parseApiEnv(raw: Record<string, string | undefined>): ApiEnv {
  return parseEnvWithPublicFallback(apiEnvSchema, 'API', raw);
}

export function parseWorkerEnv(raw: Record<string, string | undefined>): WorkerEnv {
  return parseEnvWithPublicFallback(workerEnvSchema, 'Worker', raw);
}
