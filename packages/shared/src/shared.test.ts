import { describe, expect, it } from 'vitest';
import { chaosBurstSchema, createWorkflowSchema, parseApiEnv, parseWorkerEnv } from './index.js';

describe('Environment & Shared Schema Validation', () => {
  const validEnv = {
    NODE_ENV: 'development',
    DATABASE_URL: 'postgresql://relayflow:pass@localhost:5432/relayflow',
    REDIS_URL: 'redis://localhost:6379',
    API_PORT: '4000',
    HMAC_MASTER_SECRET: 'a'.repeat(64),
    RELAYFLOW_API_KEY: 'rf_dev_secret_key_123',
  };

  it('parses valid API and Worker env configs with defaults', () => {
    const apiEnv = parseApiEnv(validEnv);
    expect(apiEnv.API_PORT).toBe(4000);
    expect(apiEnv.DEMO_MODE).toBe(true);
    expect(apiEnv.CHAOS_MAX_BURST).toBe(500);

    const workerEnv = parseWorkerEnv(validEnv);
    expect(workerEnv.WORKER_CONCURRENCY).toBe(10);
  });

  it('rejects missing or short HMAC_MASTER_SECRET', () => {
    expect(() =>
      parseApiEnv({
        ...validEnv,
        HMAC_MASTER_SECRET: 'too-short',
      }),
    ).toThrow(/HMAC_MASTER_SECRET/);
  });

  it('falls back PUBLIC_API_URL to RENDER_EXTERNAL_URL when unset', () => {
    const withRender = parseApiEnv({
      ...validEnv,
      RENDER_EXTERNAL_URL: 'https://relayflow-api.onrender.com',
    });
    expect(withRender.PUBLIC_API_URL).toBe('https://relayflow-api.onrender.com');

    const withExplicit = parseWorkerEnv({
      ...validEnv,
      PUBLIC_API_URL: 'https://api.relayflow.example.com',
      RENDER_EXTERNAL_URL: 'https://relayflow-api.onrender.com',
    });
    expect(withExplicit.PUBLIC_API_URL).toBe('https://api.relayflow.example.com');
  });

  it('validates createWorkflowSchema slug and nodes', () => {
    const parsed = createWorkflowSchema.parse({
      name: 'Order Pipeline',
      slug: 'order-pipeline',
      nodes: [
        {
          id: 'n1',
          type: 'TRIGGER',
          label: 'Order Placed',
          position: { x: 0, y: 0 },
          config: {},
        },
      ],
      edges: [],
    });

    expect(parsed.rateLimitRps).toBe(20);
    expect(() =>
      createWorkflowSchema.parse({
        name: 'Bad Slug',
        slug: 'Bad Slug!',
        nodes: [
          {
            id: 'n1',
            type: 'TRIGGER',
            label: 'Trigger',
            position: { x: 0, y: 0 },
          },
        ],
      }),
    ).toThrow();
  });

  it('enforces Chaos burst safety limits', () => {
    expect(chaosBurstSchema.parse({}).burstSize).toBe(100);
    expect(() => chaosBurstSchema.parse({ burstSize: 5000 })).toThrow();
  });
});
