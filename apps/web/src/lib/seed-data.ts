import type {
  CircuitState,
  RunStatus,
  WorkflowEdgeInput,
  WorkflowNodeInput,
} from '@relayflow/shared';

export interface WorkflowRecord {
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

export interface EndpointHealthRecord {
  host: string;
  circuitState: CircuitState;
  failRatePct: number;
  cooldownSec?: number;
}

export interface TraceAttemptSpan {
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

export interface WorkflowRunRecord {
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
  spans: TraceAttemptSpan[];
}

export interface DlqJobRecord {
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

export const INITIAL_WORKFLOWS: WorkflowRecord[] = [
  {
    id: 'wf_orders_ingest',
    slug: 'orders.ingest',
    name: 'Order Fulfillment Pipeline',
    description: 'Validate incoming orders, normalize the payload, and deliver downstream.',
    version: 12,
    isActive: true,
    rateLimitRps: 25,
    updatedAt: '2026-12-16T19:42:00Z',
    nodes: [
      {
        id: 'node_01',
        type: 'TRIGGER',
        label: 'Receive order',
        position: { x: 220, y: 70 },
        config: { path: 'POST /hooks/orders' },
      },
      {
        id: 'node_02',
        type: 'TRANSFORM',
        label: 'Normalize payload',
        position: { x: 220, y: 205 },
        config: { mapping: 'Map 6 fields · JSON', template: '{"orderId": "{{payload.id}}", "total": "{{payload.total}}"}' },
      },
      {
        id: 'node_03',
        type: 'HTTP',
        label: 'Deliver webhook',
        position: { x: 220, y: 340 },
        config: {
          url: 'https://api.fulfillment.io/v1/orders',
          method: 'POST',
          timeoutMs: 3000,
          contentType: 'application/json',
          rateLimitRps: 25,
          maxRetries: 3,
          backoffStrategy: 'Exponential + jitter',
          signHmac: true,
        },
      },
      {
        id: 'node_04',
        type: 'HTTP',
        label: 'Write audit event',
        position: { x: 220, y: 475 },
        config: {
          url: 'https://ingest.audit.io/v1/events',
          method: 'POST',
          timeoutMs: 2000,
          contentType: 'application/json',
          rateLimitRps: 20,
          maxRetries: 1,
          backoffStrategy: 'Exponential + jitter',
          signHmac: true,
        },
      },
    ],
    edges: [
      { id: 'e1', source: 'node_01', target: 'node_02' },
      { id: 'e2', source: 'node_02', target: 'node_03' },
      { id: 'e3', source: 'node_03', target: 'node_04', condition: 'status == 200' },
    ],
  },
  {
    id: 'wf_billing_sync',
    slug: 'billing.sync',
    name: 'Billing Invoice Sync',
    description: 'Sync finalized invoices with payment ledger and retry on downstream 5xx.',
    version: 7,
    isActive: true,
    rateLimitRps: 15,
    updatedAt: '2026-12-16T19:30:00Z',
    nodes: [
      {
        id: 'b_01',
        type: 'TRIGGER',
        label: 'Invoice finalized',
        position: { x: 220, y: 70 },
        config: { path: 'POST /hooks/billing' },
      },
      {
        id: 'b_02',
        type: 'BRANCH',
        label: 'Amount threshold',
        position: { x: 220, y: 205 },
        config: { expression: 'payload.amount >= 10000' },
      },
      {
        id: 'b_03',
        type: 'HTTP',
        label: 'Sync billing webhook',
        position: { x: 220, y: 340 },
        config: {
          url: 'https://hooks.billing.io/v2/invoices',
          method: 'POST',
          timeoutMs: 4000,
          contentType: 'application/json',
          rateLimitRps: 15,
          maxRetries: 4,
          backoffStrategy: 'Exponential + jitter',
          signHmac: true,
        },
      },
    ],
    edges: [
      { id: 'be1', source: 'b_01', target: 'b_02' },
      { id: 'be2', source: 'b_02', target: 'b_03', condition: 'amount >= 10000' },
    ],
  },
  {
    id: 'wf_events_forward',
    slug: 'events.forward',
    name: 'Partner Event Forwarder',
    description: 'Rate-limited fan-out pipeline to external partner webhooks with delay step.',
    version: 4,
    isActive: true,
    rateLimitRps: 30,
    updatedAt: '2026-12-16T18:55:00Z',
    nodes: [
      {
        id: 'ev_01',
        type: 'TRIGGER',
        label: 'Partner event',
        position: { x: 220, y: 70 },
        config: { path: 'POST /hooks/events' },
      },
      {
        id: 'ev_02',
        type: 'DELAY',
        label: 'Debounce 500ms',
        position: { x: 220, y: 205 },
        config: { delayMs: 500 },
      },
      {
        id: 'ev_03',
        type: 'HTTP',
        label: 'Forward to partner',
        position: { x: 220, y: 340 },
        config: {
          url: 'https://events.partner.io/ingest',
          method: 'POST',
          timeoutMs: 3000,
          contentType: 'application/json',
          rateLimitRps: 30,
          maxRetries: 3,
          backoffStrategy: 'Exponential + jitter',
          signHmac: true,
        },
      },
    ],
    edges: [
      { id: 'ee1', source: 'ev_01', target: 'ev_02' },
      { id: 'ee2', source: 'ev_02', target: 'ev_03' },
    ],
  },
  {
    id: 'wf_audit_log',
    slug: 'audit.log',
    name: 'Compliance Audit Sink',
    description: 'Immutable security event ingestion into audit storage.',
    version: 2,
    isActive: false,
    rateLimitRps: 50,
    updatedAt: '2026-12-16T17:10:00Z',
    nodes: [
      {
        id: 'au_01',
        type: 'TRIGGER',
        label: 'Audit event',
        position: { x: 220, y: 80 },
        config: { path: 'POST /hooks/audit' },
      },
      {
        id: 'au_02',
        type: 'HTTP',
        label: 'Persist audit log',
        position: { x: 220, y: 230 },
        config: {
          url: 'https://ingest.audit.io/v1/logs',
          method: 'POST',
          timeoutMs: 1500,
          contentType: 'application/json',
          rateLimitRps: 50,
          maxRetries: 2,
          backoffStrategy: 'Exponential + jitter',
          signHmac: true,
        },
      },
    ],
    edges: [{ id: 'ae1', source: 'au_01', target: 'au_02' }],
  },
];

export const INITIAL_ENDPOINTS: EndpointHealthRecord[] = [
  { host: 'api.fulfillment.io', circuitState: 'CLOSED', failRatePct: 0.2 },
  { host: 'hooks.billing.io', circuitState: 'OPEN', failRatePct: 35.0, cooldownSec: 18 },
  { host: 'events.partner.io', circuitState: 'HALF_OPEN', failRatePct: 8.4 },
  { host: 'ingest.audit.io', circuitState: 'CLOSED', failRatePct: 0.0 },
];

const DEFAULT_SPANS: TraceAttemptSpan[] = [
  {
    id: 'sp_1',
    stepTitle: 'Step 1',
    nodeId: 'node_01',
    kind: 'STEP',
    label: 'Receive order',
    startMs: 0,
    durationMs: 14,
    status: 'SUCCEEDED',
    httpStatus: 202,
    resultText: '202 · 14 ms',
    requestMethod: 'POST',
    requestUrl: 'https://relayflow.local/v1/ingest/orders.ingest',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': 'idem_ord_10482',
    },
    requestBody: { event: 'order.created', order_id: 'ord_10482', currency: 'USD', total: 12400 },
    responseBody: { accepted: true, runId: 'run_8f21c4' },
    latencyBreakdown: { connectMs: 2, ttfbMs: 10, bodyMs: 2 },
  },
  {
    id: 'sp_2',
    stepTitle: 'Step 2',
    nodeId: 'node_02',
    kind: 'STEP',
    label: 'Normalize payload',
    startMs: 14,
    durationMs: 6,
    status: 'SUCCEEDED',
    resultText: 'OK · 6 ms',
    requestBody: { order_id: 'ord_10482', total: 12400 },
    responseBody: { normalized: true, fieldsMapped: 6 },
    latencyBreakdown: { connectMs: 0, ttfbMs: 4, bodyMs: 2 },
  },
  {
    id: 'sp_3_1',
    stepTitle: 'Step 3 · Attempt #1',
    nodeId: 'node_03',
    kind: 'STEP',
    label: 'Deliver webhook',
    startMs: 20,
    durationMs: 112,
    status: 'FAILED',
    httpStatus: 503,
    resultText: '503 · 112 ms',
    requestMethod: 'POST',
    requestUrl: 'https://api.fulfillment.io/v1/orders',
    headers: {
      'X-RelayFlow-Sig': 't=1797500000,v1=8b52a7c04e',
      'Content-Type': 'application/json',
      'Idempotency-Key': 'idem_ord_10482',
    },
    requestBody: { event: 'order.created', order_id: 'ord_10482', currency: 'USD', total: 12400 },
    responseBody: { error: 'service_unavailable' },
    latencyBreakdown: { connectMs: 9, ttfbMs: 96, bodyMs: 7 },
  },
  {
    id: 'sp_backoff',
    stepTitle: 'Retry backoff',
    nodeId: 'node_03',
    kind: 'BACKOFF',
    label: 'Exponential + jitter',
    startMs: 132,
    durationMs: 134,
    status: 'BACKOFF',
    resultText: 'WAIT · 134 ms',
  },
  {
    id: 'sp_3_2',
    stepTitle: 'Step 3 · Attempt #2',
    nodeId: 'node_03',
    kind: 'STEP',
    label: 'Deliver webhook',
    startMs: 266,
    durationMs: 48,
    status: 'SUCCEEDED',
    httpStatus: 200,
    resultText: '200 · 48 ms',
    requestMethod: 'POST',
    requestUrl: 'https://api.fulfillment.io/v1/orders',
    headers: {
      'X-RelayFlow-Sig': 't=1797500000,v1=8b52a7c04e',
      'Content-Type': 'application/json',
      'Idempotency-Key': 'idem_ord_10482',
    },
    requestBody: { event: 'order.created', order_id: 'ord_10482', currency: 'USD', total: 12400 },
    responseBody: { ok: true, fulfillmentId: 'ful_99182' },
    latencyBreakdown: { connectMs: 6, ttfbMs: 37, bodyMs: 5 },
  },
  {
    id: 'sp_4',
    stepTitle: 'Step 4',
    nodeId: 'node_04',
    kind: 'STEP',
    label: 'Write audit event',
    startMs: 314,
    durationMs: 6,
    status: 'SUCCEEDED',
    httpStatus: 200,
    resultText: '200 · 6 ms',
    requestMethod: 'POST',
    requestUrl: 'https://ingest.audit.io/v1/events',
    headers: {
      'X-RelayFlow-Sig': 't=1797500000,v1=3c19d4a021',
      'Content-Type': 'application/json',
    },
    requestBody: { runId: 'run_8f21c4', status: 'SUCCEEDED' },
    responseBody: { logged: true },
    latencyBreakdown: { connectMs: 1, ttfbMs: 4, bodyMs: 1 },
  },
];

export const INITIAL_RUNS: WorkflowRunRecord[] = [
  {
    id: 'run_8f21c4',
    workflowId: 'wf_orders_ingest',
    workflowSlug: 'orders.ingest',
    workflowVersion: 12,
    idempotencyKey: 'idem_ord_10482',
    status: 'SUCCEEDED',
    stepsCompleted: 4,
    stepsTotal: 4,
    retriesUsed: 1,
    maxRetries: 3,
    durationMs: 320,
    timestampUtc: '19:48:34.218',
    spans: DEFAULT_SPANS,
  },
  {
    id: 'run_8f21b7',
    workflowId: 'wf_billing_sync',
    workflowSlug: 'billing.sync',
    workflowVersion: 7,
    idempotencyKey: 'idem_inv_80319',
    status: 'RETRYING',
    stepsCompleted: 2,
    stepsTotal: 3,
    retriesUsed: 2,
    maxRetries: 4,
    durationMs: 246,
    timestampUtc: '19:48:33.891',
    spans: DEFAULT_SPANS.slice(0, 4),
  },
  {
    id: 'run_8f21a2',
    workflowId: 'wf_orders_ingest',
    workflowSlug: 'orders.ingest',
    workflowVersion: 12,
    idempotencyKey: 'idem_ord_10481',
    status: 'SUCCEEDED',
    stepsCompleted: 4,
    stepsTotal: 4,
    retriesUsed: 0,
    maxRetries: 3,
    durationMs: 64,
    timestampUtc: '19:48:33.402',
    spans: [DEFAULT_SPANS[0]!, DEFAULT_SPANS[1]!, DEFAULT_SPANS[4]!, DEFAULT_SPANS[5]!],
  },
  {
    id: 'run_8f219e',
    workflowId: 'wf_billing_sync',
    workflowSlug: 'billing.sync',
    workflowVersion: 7,
    idempotencyKey: 'idem_inv_80318',
    status: 'DEAD_LETTER',
    stepsCompleted: 2,
    stepsTotal: 3,
    retriesUsed: 4,
    maxRetries: 4,
    durationMs: 1024,
    timestampUtc: '19:48:32.774',
    spans: DEFAULT_SPANS.slice(0, 4),
  },
  {
    id: 'run_8f218d',
    workflowId: 'wf_events_forward',
    workflowSlug: 'events.forward',
    workflowVersion: 4,
    idempotencyKey: 'idem_evt_60024',
    status: 'SUCCEEDED',
    stepsCompleted: 3,
    stepsTotal: 3,
    retriesUsed: 0,
    maxRetries: 3,
    durationMs: 82,
    timestampUtc: '19:48:31.956',
    spans: [DEFAULT_SPANS[0]!, DEFAULT_SPANS[4]!],
  },
  {
    id: 'run_8f217f',
    workflowId: 'wf_audit_log',
    workflowSlug: 'audit.log',
    workflowVersion: 2,
    idempotencyKey: 'idem_evt_60023',
    status: 'SUCCEEDED',
    stepsCompleted: 2,
    stepsTotal: 2,
    retriesUsed: 0,
    maxRetries: 2,
    durationMs: 27,
    timestampUtc: '19:48:31.203',
    spans: [DEFAULT_SPANS[0]!, DEFAULT_SPANS[5]!],
  },
  {
    id: 'run_8f216c',
    workflowId: 'wf_billing_sync',
    workflowSlug: 'billing.sync',
    workflowVersion: 7,
    idempotencyKey: 'idem_inv_80317',
    status: 'DEAD_LETTER',
    stepsCompleted: 2,
    stepsTotal: 3,
    retriesUsed: 4,
    maxRetries: 4,
    durationMs: 1110,
    timestampUtc: '19:48:30.634',
    spans: DEFAULT_SPANS.slice(0, 4),
  },
];

export const INITIAL_DLQ_JOBS: DlqJobRecord[] = [
  {
    id: 'dlq_01',
    runId: 'run_8f219e',
    workflowSlug: 'billing.sync',
    failedNodeId: 'node_03',
    failedNodeType: 'HTTP',
    failureReason: '503 · Service Unavailable',
    attempts: 4,
    maxAttempts: 4,
    lastAttemptUtc: '19:48:32.774',
    originalPayload: {
      event: 'invoice.finalized',
      invoice_id: 'inv_80318',
      currency: 'USD',
      delivery_profile: 'legacy',
      idempotency_key: 'idem_inv_80318',
    },
  },
  {
    id: 'dlq_02',
    runId: 'run_8f216c',
    workflowSlug: 'billing.sync',
    failedNodeId: 'node_03',
    failedNodeType: 'HTTP',
    failureReason: '503 · Service Unavailable',
    attempts: 4,
    maxAttempts: 4,
    lastAttemptUtc: '19:48:30.634',
    originalPayload: {
      event: 'invoice.finalized',
      invoice_id: 'inv_80317',
      currency: 'USD',
      delivery_profile: 'legacy',
      idempotency_key: 'idem_inv_80317',
    },
  },
  {
    id: 'dlq_03',
    runId: 'run_8f211a',
    workflowSlug: 'events.forward',
    failedNodeId: 'node_03',
    failedNodeType: 'HTTP',
    failureReason: '504 · Gateway Timeout',
    attempts: 4,
    maxAttempts: 4,
    lastAttemptUtc: '19:47:52.180',
    originalPayload: {
      event: 'partner.webhook.sync',
      partner_id: 'prt_4021',
      region: 'ap-south-1',
      idempotency_key: 'idem_evt_59910',
    },
  },
];
