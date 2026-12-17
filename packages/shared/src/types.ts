import { z } from 'zod';

export const WORKFLOW_NODE_TYPES = ['TRIGGER', 'HTTP', 'TRANSFORM', 'DELAY', 'BRANCH'] as const;
export type WorkflowNodeType = (typeof WORKFLOW_NODE_TYPES)[number];

export const RUN_STATUSES = [
  'PENDING',
  'RUNNING',
  'RETRYING',
  'SUCCEEDED',
  'DEAD_LETTER',
] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const ATTEMPT_STATUSES = [
  'STARTED',
  'SUCCEEDED',
  'FAILED',
  'RATE_LIMITED',
  'CIRCUIT_OPEN',
] as const;
export type AttemptStatus = (typeof ATTEMPT_STATUSES)[number];

export const CIRCUIT_STATES = ['CLOSED', 'OPEN', 'HALF_OPEN'] as const;
export type CircuitState = (typeof CIRCUIT_STATES)[number];

export const workflowNodeSchema = z.object({
  id: z.string().min(1).max(64),
  type: z.enum(WORKFLOW_NODE_TYPES),
  label: z.string().min(1).max(100),
  position: z.object({
    x: z.number(),
    y: z.number(),
  }),
  config: z.record(z.unknown()).default({}),
});

export const workflowEdgeSchema = z.object({
  id: z.string().min(1).max(64),
  source: z.string().min(1).max(64),
  target: z.string().min(1).max(64),
  condition: z.string().max(256).optional().nullable(),
});

export const createWorkflowSchema = z.object({
  name: z.string().min(2).max(100),
  slug: z
    .string()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9-]+$/, 'Slug must contain lowercase letters, numbers, and hyphens only'),
  rateLimitRps: z.coerce.number().int().min(1).max(1000).default(20),
  isActive: z.boolean().default(true),
  nodes: z.array(workflowNodeSchema).min(1).max(100),
  edges: z.array(workflowEdgeSchema).max(300).default([]),
});

export const ingestEventSchema = z.object({
  payload: z.record(z.unknown()),
});

export const chaosBurstSchema = z.object({
  burstSize: z.coerce.number().int().min(1).max(500).default(100),
  failureRatePct: z.coerce.number().min(0).max(100).default(30),
  targetLatencyMs: z.coerce.number().int().min(0).max(5000).default(80),
  rateLimitRps: z.coerce.number().int().min(1).max(500).default(25),
  targetHost: z.string().min(1).max(255).optional(),
});

export const dlqReplaySchema = z.object({
  overridePayload: z.record(z.unknown()).optional(),
  overrideHeaders: z.record(z.string()).optional(),
});

export type WorkflowNodeInput = z.infer<typeof workflowNodeSchema>;
export type WorkflowEdgeInput = z.infer<typeof workflowEdgeSchema>;
export type CreateWorkflowInput = z.infer<typeof createWorkflowSchema>;
export type IngestEventInput = z.infer<typeof ingestEventSchema>;
export type ChaosBurstInput = z.infer<typeof chaosBurstSchema>;
export type DlqReplayInput = z.infer<typeof dlqReplaySchema>;

export interface TraceEvent {
  runId: string;
  workflowId: string;
  workflowSlug?: string;
  nodeId: string;
  nodeType?: WorkflowNodeType;
  attemptNo: number;
  eventType:
    | 'RUN_STARTED'
    | 'STEP_STARTED'
    | 'STEP_RATE_LIMITED'
    | 'STEP_RETRY_SCHEDULED'
    | 'STEP_CIRCUIT_OPEN'
    | 'STEP_SUCCEEDED'
    | 'RUN_SUCCEEDED'
    | 'RUN_DEAD_LETTER';
  timestamp: string;
  latencyMs?: number;
  httpStatus?: number;
  targetHost?: string;
  circuitState?: CircuitState;
  burstId?: string;
  message?: string;
}

export interface WorkflowRecordDto {
  id: string;
  slug: string;
  name: string;
  description: string;
  version: number;
  isActive: boolean;
  rateLimitRps: number;
  nodes: WorkflowNodeInput[];
  edges: WorkflowEdgeInput[];
  updatedAt: string;
}

export interface EndpointHealthDto {
  host: string;
  circuitState: CircuitState;
  failRatePct: number;
  failureCount?: number;
  successCount?: number;
  cooldownSec?: number;
}

export interface TraceAttemptSpanDto {
  id: string;
  stepTitle: string;
  nodeId: string;
  kind: 'STEP' | 'BACKOFF';
  label: string;
  startMs: number;
  durationMs: number;
  status: 'SUCCEEDED' | 'FAILED' | 'BACKOFF';
  httpStatus?: number;
  resultText: string;
  requestMethod?: string;
  requestUrl?: string;
  headers?: Record<string, string>;
  requestBody?: Record<string, unknown>;
  responseBody?: Record<string, unknown>;
  latencyBreakdown?: { connectMs: number; ttfbMs: number; bodyMs: number };
}

export interface WorkflowRunDto {
  id: string;
  workflowId: string;
  workflowSlug: string;
  workflowVersion: number;
  idempotencyKey: string;
  status: RunStatus;
  stepsCompleted: number;
  stepsTotal: number;
  retriesUsed: number;
  maxRetries: number;
  durationMs: number;
  timestampUtc: string;
  spans: TraceAttemptSpanDto[];
}

export interface DlqJobDto {
  id: string;
  runId: string;
  workflowSlug: string;
  failedNodeId: string;
  failedNodeType: string;
  failureReason: string;
  attempts: number;
  maxAttempts: number;
  lastAttemptUtc: string;
  originalPayload: Record<string, unknown>;
  replayed?: boolean;
}

export interface OverviewMetricsDto {
  eventsPerMin: number;
  successRatePct: number;
  queueDepth: number;
}

export const QUEUE_NAMES = {
  STEPS: 'relayflow-steps',
} as const;

export const TELEMETRY_CHANNELS = {
  LIVE_EVENTS: 'relayflow:telemetry:live',
  runChannel: (runId: string) => `relayflow:telemetry:run:${runId}`,
} as const;

export const DAG_REDIS_KEYS = {
  ttlSec: 604_800,
  runKeys: (runId: string) => ({
    inflight: `rf:run:${runId}:inflight`,
    enqueued: `rf:run:${runId}:enqueued`,
    resolved: `rf:run:${runId}:resolved`,
    executed: `rf:run:${runId}:executed`,
    takenEdges: `rf:run:${runId}:taken_edges`,
    failed: `rf:run:${runId}:failed`,
  }),
} as const;

export interface StepJobPayload {
  runId: string;
  workflowId: string;
  workflowSlug: string;
  nodeKey: string;
  attemptNo: number;
  /** Payload carried into this step (transformed or root event payload). */
  inputPayload: Record<string, unknown>;
  /** Original root event payload for condition evaluation. */
  rootPayload: Record<string, unknown>;
  /** Optional header overrides (e.g., from DLQ replay). */
  overrideHeaders?: Record<string, string>;
  /** True when resuming from DLQ failed node (skips upstream steps). */
  isReplay?: boolean;
  /** Optional replay generation counter to avoid BullMQ jobId collisions across replays. */
  replayCount?: number;
  /** Bounded consecutive deferrals due to rate limiting. */
  rateLimitDeferrals?: number;
  /** Bounded consecutive deferrals due to OPEN circuit breaker. */
  circuitDeferrals?: number;
}

