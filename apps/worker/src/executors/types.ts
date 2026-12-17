import type { WorkflowNodeType, WorkerEnv } from '@relayflow/shared';
import type { CircuitBreaker } from '../resilience/circuitBreaker.js';
import type { TokenBucketRateLimiter } from '../resilience/rateLimiter.js';

export interface StepExecutionContext {
  runId: string;
  workflowId: string;
  workflowSlug: string;
  workflowRateLimitRps: number;
  nodeKey: string;
  nodeLabel: string;
  nodeType: WorkflowNodeType;
  config: Record<string, unknown>;
  attemptNo: number;
  inputPayload: Record<string, unknown>;
  rootPayload: Record<string, unknown>;
  overrideHeaders?: Record<string, string>;
  env: WorkerEnv;
  rateLimiter: TokenBucketRateLimiter;
  circuitBreaker: CircuitBreaker;
  fetchImpl?: typeof fetch;
}

export type StepExecutionResult =
  | {
      kind: 'SUCCEEDED';
      outputPayload: Record<string, unknown>;
      httpStatus?: number;
      latencyMs: number;
      requestHeaders?: Record<string, unknown>;
      requestBody?: Record<string, unknown>;
      responseBody?: Record<string, unknown>;
      childDelayMs?: number;
      branchMatched?: boolean;
    }
  | {
      kind: 'DEFER';
      reason: 'RATE_LIMITED' | 'CIRCUIT_OPEN';
      delayMs: number;
      targetHost: string;
      errorMessage: string;
    }
  | {
      kind: 'FAILED';
      retryable: boolean;
      httpStatus?: number;
      latencyMs: number;
      requestHeaders?: Record<string, unknown>;
      requestBody?: Record<string, unknown>;
      responseBody?: Record<string, unknown>;
      errorMessage: string;
      retryAfterMs?: number;
      backoffBaseMs?: number;
      maxRetries: number;
    };
