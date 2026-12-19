import type {
  ApiTokenDto,
  AuthSessionResponse,
  AuthUserDto,
  ChaosBurstInput,
  CreateApiTokenInput,
  DlqJobDto,
  EndpointHealthDto,
  LoginAuthInput,
  OverviewMetricsDto,
  RegisterAuthInput,
  TraceEvent,
  UserRole,
  WorkflowEdgeInput,
  WorkflowNodeInput,
  WorkflowRecordDto,
  WorkflowRunDto,
} from '@relayflow/shared';

const AUTH_TOKEN_STORAGE_KEY = 'relayflow.auth.token';

export function getStoredAuthToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredAuthToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (token) {
      window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

export const DEFAULT_API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, '') || 'http://localhost:4000';

export const DEFAULT_WS_BASE_URL =
  process.env.NEXT_PUBLIC_WS_URL?.replace(/\/+$/, '') ||
  DEFAULT_API_BASE_URL.replace(/^http:/, 'ws:').replace(/^https:/, 'wss:');

export interface ChaosBurstLaunchResponse {
  accepted: boolean;
  burstId: string;
  queuedCount: number;
  workflowId: string;
  workflowSlug: string;
  targetHost: string;
  runIds: string[];
}

export class ApiRequestError extends Error {
  statusCode: number;
  code?: string;

  constructor(message: string, statusCode: number, code?: string) {
    super(message);
    this.name = 'ApiRequestError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const storedToken = getStoredAuthToken();
  const baseHeaders: Record<string, string> = {};
  if (init?.body) {
    baseHeaders['content-type'] = 'application/json';
  }
  const extraHeaders = (init?.headers ?? {}) as Record<string, string>;
  const hasExplicitAuth = Boolean(extraHeaders.authorization || extraHeaders.Authorization || extraHeaders['x-api-key']);
  if (storedToken && !hasExplicitAuth) {
    baseHeaders.authorization = `Bearer ${storedToken}`;
  }

  const res = await fetch(`${DEFAULT_API_BASE_URL}${path}`, {
    ...init,
    headers: {
      ...baseHeaders,
      ...extraHeaders,
    },
    cache: 'no-store',
  });

  const text = await res.text();
  let parsed: unknown = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = { message: text };
  }

  if (!res.ok) {
    const errObj = (parsed ?? {}) as { message?: string; error?: string };
    throw new ApiRequestError(
      errObj.message || `API request failed (${res.status})`,
      res.status,
      errObj.error,
    );
  }

  return parsed as T;
}

export const relayFlowApi = {
  getWorkflows: () => requestJson<{ workflows: WorkflowRecordDto[] }>('/v1/workflows'),

  createWorkflow: (payload: {
    name: string;
    slug: string;
    description?: string;
    isActive: boolean;
    rateLimitRps: number;
    nodes: WorkflowNodeInput[];
    edges: WorkflowEdgeInput[];
  }) =>
    requestJson<{ workflow: WorkflowRecordDto }>('/v1/workflows', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateWorkflow: (
    id: string,
    payload: {
      name?: string;
      description?: string;
      isActive?: boolean;
      rateLimitRps?: number;
      nodes?: WorkflowNodeInput[];
      edges?: WorkflowEdgeInput[];
    },
  ) =>
    requestJson<{ workflow: WorkflowRecordDto }>(`/v1/workflows/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  getRuns: (limit = 50) =>
    requestJson<{ runs: WorkflowRunDto[]; metrics: OverviewMetricsDto }>(
      `/v1/runs?limit=${limit}`,
    ),

  getRunTrace: (runId: string) =>
    requestJson<{ run: WorkflowRunDto }>(`/v1/runs/${encodeURIComponent(runId)}/trace`),

  getDlqJobs: () => requestJson<{ dlqJobs: DlqJobDto[] }>('/v1/dlq'),

  getEndpointsHealth: () =>
    requestJson<{ endpoints: EndpointHealthDto[] }>('/v1/endpoints/health'),

  ingestEvent: (
    slug: string,
    payload: Record<string, unknown>,
    idempotencyKey?: string,
  ) =>
    requestJson<{
      accepted: boolean;
      deduplicated: boolean;
      runId: string;
      workflowId: string;
      workflowSlug: string;
      idempotencyKey: string;
      status: string;
    }>(`/v1/ingest/${encodeURIComponent(slug)}`, {
      method: 'POST',
      headers: idempotencyKey ? { 'idempotency-key': idempotencyKey } : undefined,
      body: JSON.stringify({ payload }),
    }),

  replayDlqJob: (
    dlqId: string,
    overridePayload?: Record<string, unknown>,
    overrideHeaders?: Record<string, string>,
  ) =>
    requestJson<{
      accepted: boolean;
      dlqJobId: string;
      runId: string;
      resumeFromNodeKey: string;
      attemptNo: number;
      replayCount: number;
      status: string;
    }>(`/v1/dlq/${encodeURIComponent(dlqId)}/replay`, {
      method: 'POST',
      body: JSON.stringify({ overridePayload, overrideHeaders }),
    }),

  launchChaosBurst: (input: ChaosBurstInput) =>
    requestJson<ChaosBurstLaunchResponse>('/v1/simulator/burst', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  openWebSocket(
    path: string,
    onEvent: (event: TraceEvent) => void,
    onStatus?: (connected: boolean) => void,
  ): () => void {
    if (typeof window === 'undefined' || typeof WebSocket === 'undefined') {
      return () => undefined;
    }

    let closedIntentionally = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (closedIntentionally) return;
      try {
        const storedToken = getStoredAuthToken();
        const wsPath = storedToken
          ? `${path}${path.includes('?') ? '&' : '?'}token=${encodeURIComponent(storedToken)}`
          : path;
        socket = new WebSocket(`${DEFAULT_WS_BASE_URL}${wsPath}`);
      } catch {
        onStatus?.(false);
        return;
      }

      socket.onopen = () => {
        if (closedIntentionally) {
          socket?.close();
          return;
        }
        onStatus?.(true);
      };

      socket.onmessage = (msg) => {
        if (closedIntentionally || typeof msg.data !== 'string') return;
        try {
          const parsed = JSON.parse(msg.data) as TraceEvent | { type?: string };
          if ('eventType' in parsed && typeof parsed.eventType === 'string') {
            onEvent(parsed);
          }
        } catch {
          // ignore malformed non-JSON frame
        }
      };

      socket.onerror = () => {
        if (!closedIntentionally) {
          onStatus?.(false);
        }
      };

      socket.onclose = () => {
        onStatus?.(false);
        if (!closedIntentionally) {
          reconnectTimer = setTimeout(connect, 2000);
        }
      };
    };

    connect();

    return () => {
      closedIntentionally = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (socket) {
        if (socket.readyState === WebSocket.OPEN) {
          socket.close();
        } else if (socket.readyState === WebSocket.CONNECTING) {
          const pending = socket;
          pending.addEventListener('open', () => pending.close(), { once: true });
        }
      }
    };
  },

  register: (payload: RegisterAuthInput) =>
    requestJson<AuthSessionResponse>('/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: LoginAuthInput) =>
    requestJson<AuthSessionResponse>('/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  demoLogin: (role: UserRole) =>
    requestJson<AuthSessionResponse>('/v1/auth/demo-login', {
      method: 'POST',
      body: JSON.stringify({ role }),
    }),

  getMe: () =>
    requestJson<{
      authenticated: boolean;
      mode: string;
      user: AuthUserDto;
    }>('/v1/auth/me'),

  getTokens: () => requestJson<{ tokens: ApiTokenDto[] }>('/v1/tokens'),

  createToken: (payload: CreateApiTokenInput) =>
    requestJson<{ token: string; record: ApiTokenDto }>('/v1/tokens', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  revokeToken: (id: string) =>
    requestJson<{ token: ApiTokenDto }>(`/v1/tokens/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
};
