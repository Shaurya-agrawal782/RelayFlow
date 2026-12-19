'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  AuthUserDto,
  ChaosBurstInput,
  LoginAuthInput,
  RegisterAuthInput,
  TraceEvent,
  UserRole,
} from '@relayflow/shared';
import {
  ApiRequestError,
  DEFAULT_API_BASE_URL,
  getStoredAuthToken,
  relayFlowApi,
  setStoredAuthToken,
  type ChaosBurstLaunchResponse,
} from './api-client';
import {
  INITIAL_DLQ_JOBS,
  INITIAL_ENDPOINTS,
  INITIAL_RUNS,
  INITIAL_WORKFLOWS,
  type DlqJobRecord,
  type EndpointHealthRecord,
  type WorkflowRecord,
  type WorkflowRunRecord,
} from './seed-data';

export type BackendStatus = 'connecting' | 'live' | 'offline';

interface ActionResult {
  ok: boolean;
  error?: string;
}

interface RelayFlowStoreValue {
  backendStatus: BackendStatus;
  wsConnected: boolean;
  authUser: AuthUserDto | null;
  authLoading: boolean;
  workflows: WorkflowRecord[];
  runs: WorkflowRunRecord[];
  endpoints: EndpointHealthRecord[];
  dlqJobs: DlqJobRecord[];
  telemetryFeed: TraceEvent[];
  eventsPerMin: number;
  successRatePct: number;
  queueDepth: number;
  refreshAll: () => Promise<void>;
  loginWithPassword: (input: LoginAuthInput) => Promise<AuthUserDto>;
  registerAccount: (input: RegisterAuthInput) => Promise<AuthUserDto>;
  switchDemoRole: (role: UserRole) => Promise<AuthUserDto>;
  signOut: () => void;
  getWorkflow: (idOrSlug: string) => WorkflowRecord | undefined;
  fetchRunTrace: (runId: string) => Promise<WorkflowRunRecord | null>;
  saveWorkflow: (updated: WorkflowRecord) => Promise<ActionResult>;
  toggleWorkflowActive: (id: string) => Promise<void>;
  createWorkflowFromTemplate: (template: 'fanout' | 'retry' | 'blank') => Promise<WorkflowRecord>;
  triggerTestRun: (
    workflowId: string,
    payload: Record<string, unknown>,
    idempotencyKey: string,
  ) => Promise<WorkflowRunRecord>;
  replayDlqJob: (
    dlqId: string,
    editedPayload: Record<string, unknown>,
  ) => Promise<{ runId: string } | null>;
  launchChaosBurst: (
    input: ChaosBurstInput,
  ) => Promise<ChaosBurstLaunchResponse | null>;
  appendChaosRuns: (
    newRuns: WorkflowRunRecord[],
    updatedEndpoints: EndpointHealthRecord[],
    newDlq: DlqJobRecord[],
  ) => void;
}

const RelayFlowContext = createContext<RelayFlowStoreValue | null>(null);

export function RelayFlowProvider({ children }: { children: React.ReactNode }) {
  const [backendStatus, setBackendStatus] = useState<BackendStatus>('connecting');
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [authUser, setAuthUser] = useState<AuthUserDto | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(true);

  const [workflows, setWorkflows] = useState<WorkflowRecord[]>(INITIAL_WORKFLOWS);
  const [runs, setRuns] = useState<WorkflowRunRecord[]>(INITIAL_RUNS);
  const [endpoints, setEndpoints] = useState<EndpointHealthRecord[]>(INITIAL_ENDPOINTS);
  const [dlqJobs, setDlqJobs] = useState<DlqJobRecord[]>(INITIAL_DLQ_JOBS);
  const [telemetryFeed, setTelemetryFeed] = useState<TraceEvent[]>([]);

  const [eventsPerMin, setEventsPerMin] = useState<number>(1420);
  const [totalDelivered, setTotalDelivered] = useState<number>(1412);
  const [liveSuccessRatePct, setLiveSuccessRatePct] = useState<number | null>(null);
  const [liveQueueDepth, setLiveQueueDepth] = useState<number | null>(null);

  const refreshDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refreshAll = useCallback(async () => {
    try {
      const [wfRes, runsRes, epRes, dlqRes] = await Promise.all([
        relayFlowApi.getWorkflows(),
        relayFlowApi.getRuns(60),
        relayFlowApi.getEndpointsHealth(),
        relayFlowApi.getDlqJobs(),
      ]);

      setWorkflows(wfRes.workflows);
      setRuns(runsRes.runs);
      setEndpoints(epRes.endpoints);
      setDlqJobs(dlqRes.dlqJobs);
      setEventsPerMin(runsRes.metrics.eventsPerMin);
      setLiveSuccessRatePct(runsRes.metrics.successRatePct);
      setLiveQueueDepth(runsRes.metrics.queueDepth);
      setBackendStatus('live');
    } catch {
      setBackendStatus((prev) => (prev === 'live' ? 'offline' : 'offline'));
      setLiveSuccessRatePct(null);
      setLiveQueueDepth(null);
    }
  }, []);

  useEffect(() => {
    const token = getStoredAuthToken();
    if (!token) {
      setAuthLoading(false);
      return;
    }

    relayFlowApi
      .getMe()
      .then((res) => {
        setAuthUser(res.user);
      })
      .catch((err) => {
        if (err instanceof ApiRequestError && err.statusCode === 401) {
          setStoredAuthToken(null);
          setAuthUser(null);
        }
      })
      .finally(() => {
        setAuthLoading(false);
      });
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    if (backendStatus !== 'live') {
      setWsConnected(false);
      return;
    }

    const closeWs = relayFlowApi.openWebSocket(
      '/v1/stream/live',
      (event) => {
        setTelemetryFeed((prev) => [event, ...prev].slice(0, 120));

        // Update endpoint card optimistically when circuit transitions arrive
        if (event.targetHost && event.circuitState) {
          setEndpoints((prev) => {
            const exists = prev.some((e) => e.host === event.targetHost);
            if (!exists) {
              return [
                ...prev,
                {
                  host: event.targetHost!,
                  circuitState: event.circuitState!,
                  failRatePct: event.circuitState === 'OPEN' ? 100 : 0,
                },
              ];
            }
            return prev.map((e) =>
              e.host === event.targetHost
                ? { ...e, circuitState: event.circuitState! }
                : e,
            );
          });
        }

        // Debounce authoritative REST snapshot refresh under heavy bursts
        if (!refreshDebounceRef.current) {
          refreshDebounceRef.current = setTimeout(() => {
            refreshDebounceRef.current = null;
            void refreshAll();
          }, 300);
        }
      },
      (connected) => setWsConnected(connected),
    );

    return () => {
      closeWs();
      if (refreshDebounceRef.current) {
        clearTimeout(refreshDebounceRef.current);
        refreshDebounceRef.current = null;
      }
    };
  }, [backendStatus, refreshAll]);

  const fetchRunTrace = useCallback(
    async (runId: string): Promise<WorkflowRunRecord | null> => {
      if (backendStatus !== 'live') {
        return null;
      }
      try {
        const res = await relayFlowApi.getRunTrace(runId);
        setRuns((prev) => {
          const exists = prev.some((r) => r.id === res.run.id);
          return exists
            ? prev.map((r) => (r.id === res.run.id ? res.run : r))
            : [res.run, ...prev];
        });
        return res.run;
      } catch {
        return null;
      }
    },
    [backendStatus],
  );

  const value = useMemo<RelayFlowStoreValue>(() => {
    const getWorkflow = (idOrSlug: string) =>
      workflows.find((w) => w.id === idOrSlug || w.slug === idOrSlug);

    const saveWorkflow = async (updated: WorkflowRecord): Promise<ActionResult> => {
      if (backendStatus === 'live') {
        try {
          const res = await relayFlowApi.updateWorkflow(updated.id, {
            name: updated.name,
            description: updated.description,
            isActive: updated.isActive,
            rateLimitRps: updated.rateLimitRps,
            nodes: updated.nodes,
            edges: updated.edges,
          });
          setWorkflows((prev) =>
            prev.map((w) => (w.id === res.workflow.id ? res.workflow : w)),
          );
          return { ok: true };
        } catch (err) {
          const msg =
            err instanceof ApiRequestError
              ? err.message
              : 'Failed to save workflow to API backend.';
          return { ok: false, error: msg };
        }
      }

      setWorkflows((prev) =>
        prev.map((w) =>
          w.id === updated.id
            ? { ...updated, version: w.version + 1, updatedAt: new Date().toISOString() }
            : w,
        ),
      );
      return { ok: true };
    };

    const toggleWorkflowActive = async (id: string) => {
      const target = workflows.find((w) => w.id === id);
      if (!target) return;
      if (backendStatus === 'live') {
        try {
          const res = await relayFlowApi.updateWorkflow(id, {
            isActive: !target.isActive,
          });
          setWorkflows((prev) =>
            prev.map((w) => (w.id === res.workflow.id ? res.workflow : w)),
          );
          return;
        } catch {
          // fall back cleanly on transient error
        }
      }
      setWorkflows((prev) =>
        prev.map((w) => (w.id === id ? { ...w, isActive: !w.isActive } : w)),
      );
    };

    const createWorkflowFromTemplate = async (
      template: 'fanout' | 'retry' | 'blank',
    ): Promise<WorkflowRecord> => {
      const suffix = Math.floor(100 + Math.random() * 900);
      const healthySinkUrl = `${DEFAULT_API_BASE_URL}/v1/mock-sink/healthy`;
      const flakySinkUrl = `${DEFAULT_API_BASE_URL}/v1/mock-sink/flaky`;

      const templates: Record<'fanout' | 'retry' | 'blank', WorkflowRecord> = {
        fanout: {
          id: `wf_fanout_${suffix}`,
          slug: `fanout-pipeline-${suffix}`,
          name: 'Parallel Fan-Out Pipeline',
          description: 'Receives event and dispatches parallel webhook notifications.',
          version: 1,
          isActive: true,
          rateLimitRps: 30,
          updatedAt: new Date().toISOString(),
          nodes: [
            {
              id: 'n1',
              type: 'TRIGGER',
              label: 'Event Received',
              position: { x: 240, y: 60 },
              config: { path: 'POST /hooks/fanout' },
            },
            {
              id: 'n2',
              type: 'HTTP',
              label: 'CRM Webhook',
              position: { x: 80, y: 220 },
              config: {
                url: healthySinkUrl,
                method: 'POST',
                timeoutMs: 3000,
                rateLimitRps: 25,
                maxRetries: 3,
                signHmac: true,
              },
            },
            {
              id: 'n3',
              type: 'HTTP',
              label: 'Slack Alert',
              position: { x: 380, y: 220 },
              config: {
                url: healthySinkUrl,
                method: 'POST',
                timeoutMs: 2500,
                rateLimitRps: 30,
                maxRetries: 2,
                signHmac: true,
              },
            },
          ],
          edges: [
            { id: 'fe1', source: 'n1', target: 'n2' },
            { id: 'fe2', source: 'n1', target: 'n3' },
          ],
        },
        retry: {
          id: `wf_retry_${suffix}`,
          slug: `resilient-retry-${suffix}`,
          name: 'Resilient Retry & DLQ Flow',
          description: 'Demonstrates backoff retries, circuit protection, and fallback audit.',
          version: 1,
          isActive: true,
          rateLimitRps: 15,
          updatedAt: new Date().toISOString(),
          nodes: [
            {
              id: 'r1',
              type: 'TRIGGER',
              label: 'Payment Hook',
              position: { x: 220, y: 60 },
              config: { path: 'POST /hooks/pay' },
            },
            {
              id: 'r2',
              type: 'DELAY',
              label: 'Cooldown 500ms',
              position: { x: 220, y: 195 },
              config: { delayMs: 500 },
            },
            {
              id: 'r3',
              type: 'HTTP',
              label: 'Settlement API',
              position: { x: 220, y: 330 },
              config: {
                url: flakySinkUrl,
                method: 'POST',
                timeoutMs: 3000,
                rateLimitRps: 15,
                maxRetries: 4,
                signHmac: true,
              },
            },
          ],
          edges: [
            { id: 're1', source: 'r1', target: 'r2' },
            { id: 're2', source: 'r2', target: 'r3' },
          ],
        },
        blank: {
          id: `wf_custom_${suffix}`,
          slug: `workflow-custom-${suffix}`,
          name: 'Custom Workflow',
          description: 'New DAG pipeline ready for authoring.',
          version: 1,
          isActive: true,
          rateLimitRps: 20,
          updatedAt: new Date().toISOString(),
          nodes: [
            {
              id: 'c1',
              type: 'TRIGGER',
              label: 'Webhook Trigger',
              position: { x: 220, y: 120 },
              config: { path: 'POST /hooks/custom' },
            },
          ],
          edges: [],
        },
      };

      const draft = templates[template];
      if (backendStatus === 'live') {
        const res = await relayFlowApi.createWorkflow({
          name: draft.name,
          slug: draft.slug,
          description: draft.description,
          isActive: draft.isActive,
          rateLimitRps: draft.rateLimitRps,
          nodes: draft.nodes,
          edges: draft.edges,
        });
        setWorkflows((prev) => [res.workflow, ...prev]);
        return res.workflow;
      }

      setWorkflows((prev) => [draft, ...prev]);
      return draft;
    };

    const triggerTestRun = async (
      workflowId: string,
      payload: Record<string, unknown>,
      idempotencyKey: string,
    ): Promise<WorkflowRunRecord> => {
      const wf = workflows.find((w) => w.id === workflowId) ?? workflows[0]!;

      if (backendStatus === 'live') {
        const ingestRes = await relayFlowApi.ingestEvent(wf.slug, payload, idempotencyKey);
        const placeholder: WorkflowRunRecord = {
          id: ingestRes.runId,
          workflowId: ingestRes.workflowId,
          workflowSlug: ingestRes.workflowSlug,
          workflowVersion: wf.version,
          idempotencyKey: ingestRes.idempotencyKey,
          status: 'PENDING',
          stepsCompleted: 0,
          stepsTotal: wf.nodes.length,
          retriesUsed: 0,
          maxRetries: 3,
          durationMs: 0,
          timestampUtc: new Date().toISOString().slice(11, 23),
          spans: [],
        };
        setRuns((prev) => {
          const exists = prev.some((r) => r.id === placeholder.id);
          return exists ? prev : [placeholder, ...prev];
        });
        try {
          const traceRes = await relayFlowApi.getRunTrace(ingestRes.runId);
          setRuns((prev) =>
            prev.map((r) => (r.id === traceRes.run.id ? traceRes.run : r)),
          );
          return traceRes.run;
        } catch {
          return placeholder;
        }
      }

      const existing = runs.find(
        (r) => r.workflowId === workflowId && r.idempotencyKey === idempotencyKey,
      );
      if (existing) {
        return existing;
      }
      const runId = `run_${Math.random().toString(16).slice(2, 8)}`;
      const timeUtc = new Date().toISOString().slice(11, 23);
      let cursorMs = 0;

      const spans = wf.nodes.map((node, index) => {
        const dur = node.type === 'HTTP' ? 42 : node.type === 'DELAY' ? 85 : 10;
        const start = cursorMs;
        cursorMs += dur;
        return {
          id: `${runId}_sp_${index + 1}`,
          stepTitle: `Step ${index + 1}`,
          nodeId: node.id,
          kind: 'STEP' as const,
          label: node.label,
          startMs: start,
          durationMs: dur,
          status: 'SUCCEEDED' as const,
          httpStatus: node.type === 'HTTP' || node.type === 'TRIGGER' ? 200 : undefined,
          resultText: `${node.type === 'HTTP' ? '200' : 'OK'} · ${dur} ms`,
          requestMethod: node.type === 'HTTP' ? String(node.config.method ?? 'POST') : undefined,
          requestUrl:
            node.type === 'HTTP'
              ? String(node.config.url ?? `${DEFAULT_API_BASE_URL}/v1/mock-sink/healthy`)
              : undefined,
          headers: {
            'X-RelayFlow-Sig': `t=${Math.floor(Date.now() / 1000)},v1=${runId.slice(4)}a8c2`,
            'Content-Type': 'application/json',
            'Idempotency-Key': idempotencyKey,
          },
          requestBody: payload,
          responseBody: { ok: true, runId, nodeId: node.id },
        };
      });

      const createdRun: WorkflowRunRecord = {
        id: runId,
        workflowId: wf.id,
        workflowSlug: wf.slug,
        workflowVersion: wf.version,
        idempotencyKey,
        status: 'SUCCEEDED',
        stepsCompleted: wf.nodes.length,
        stepsTotal: wf.nodes.length,
        retriesUsed: 0,
        maxRetries: 3,
        durationMs: cursorMs,
        timestampUtc: timeUtc,
        spans,
      };

      setRuns((prev) => [createdRun, ...prev]);
      setEventsPerMin((n) => n + 1);
      setTotalDelivered((n) => n + 1);
      return createdRun;
    };

    const replayDlqJob = async (
      dlqId: string,
      editedPayload: Record<string, unknown>,
    ): Promise<{ runId: string } | null> => {
      if (backendStatus === 'live') {
        const res = await relayFlowApi.replayDlqJob(dlqId, editedPayload);
        setDlqJobs((prev) => prev.filter((d) => d.id !== dlqId));
        void refreshAll();
        return { runId: res.runId };
      }

      const target = dlqJobs.find((d) => d.id === dlqId);
      if (!target) return null;

      const replayedRunId = `run_${Math.random().toString(16).slice(2, 8)}`;
      const timeUtc = new Date().toISOString().slice(11, 23);
      const replayedRun: WorkflowRunRecord = {
        id: replayedRunId,
        workflowId: workflows.find((w) => w.slug === target.workflowSlug)?.id ?? 'wf_billing_sync',
        workflowSlug: target.workflowSlug,
        workflowVersion: 7,
        idempotencyKey: `${String(editedPayload.idempotency_key ?? target.runId)}_replay`,
        status: 'SUCCEEDED',
        stepsCompleted: 3,
        stepsTotal: 3,
        retriesUsed: 0,
        maxRetries: 4,
        durationMs: 52,
        timestampUtc: timeUtc,
        spans: [
          {
            id: `${replayedRunId}_sp_resume`,
            stepTitle: `Resumed @ ${target.failedNodeId}`,
            nodeId: target.failedNodeId,
            kind: 'STEP',
            label: 'Deliver webhook (Replay)',
            startMs: 0,
            durationMs: 52,
            status: 'SUCCEEDED',
            httpStatus: 200,
            resultText: '200 · 52 ms',
            requestMethod: 'POST',
            requestUrl: `${DEFAULT_API_BASE_URL}/v1/mock-sink/healthy`,
            headers: {
              'X-RelayFlow-Sig': `t=${Math.floor(Date.now() / 1000)},v1=${replayedRunId.slice(4)}f01b`,
              'Content-Type': 'application/json',
              'X-RelayFlow-Replay-Of': target.runId,
            },
            requestBody: editedPayload,
            responseBody: { ok: true, replayedFrom: target.failedNodeId },
          },
        ],
      };

      setDlqJobs((prev) => prev.filter((d) => d.id !== dlqId));
      setTotalDelivered((n) => n + 1);
      setRuns((prev) => [
        replayedRun,
        ...prev.map((r) => (r.id === target.runId ? { ...r, status: 'SUCCEEDED' as const } : r)),
      ]);
      return { runId: replayedRunId };
    };

    const launchChaosBurst = async (
      input: ChaosBurstInput,
    ): Promise<ChaosBurstLaunchResponse | null> => {
      if (backendStatus !== 'live') {
        return null;
      }
      const res = await relayFlowApi.launchChaosBurst(input);
      void refreshAll();
      return res;
    };

    const appendChaosRuns = (
      newRuns: WorkflowRunRecord[],
      updatedEndpoints: EndpointHealthRecord[],
      newDlq: DlqJobRecord[],
    ) => {
      setRuns((prev) => [...newRuns, ...prev].slice(0, 60));
      setEndpoints(updatedEndpoints);
      if (newDlq.length > 0) {
        setDlqJobs((prev) => [...newDlq, ...prev].slice(0, 25));
      }
      const succeededDelta = newRuns.filter((r) => r.status === 'SUCCEEDED').length;
      setEventsPerMin((n) => n + newRuns.length);
      setTotalDelivered((n) => n + succeededDelta);
    };

    const fallbackSuccessPct =
      eventsPerMin > 0
        ? Math.min(100, Number(((totalDelivered / eventsPerMin) * 100).toFixed(1)))
        : 100;
    const computedQueueDepth =
      liveQueueDepth ??
      runs.filter(
        (r) => r.status === 'PENDING' || r.status === 'RUNNING' || r.status === 'RETRYING',
      ).length;

    const loginWithPassword = async (input: LoginAuthInput): Promise<AuthUserDto> => {
      const res = await relayFlowApi.login(input);
      setStoredAuthToken(res.token);
      setAuthUser(res.user);
      void refreshAll();
      return res.user;
    };

    const registerAccount = async (input: RegisterAuthInput): Promise<AuthUserDto> => {
      const res = await relayFlowApi.register(input);
      setStoredAuthToken(res.token);
      setAuthUser(res.user);
      void refreshAll();
      return res.user;
    };

    const switchDemoRole = async (role: UserRole): Promise<AuthUserDto> => {
      const res = await relayFlowApi.demoLogin(role);
      setStoredAuthToken(res.token);
      setAuthUser(res.user);
      void refreshAll();
      return res.user;
    };

    const signOut = () => {
      setStoredAuthToken(null);
      setAuthUser(null);
      void refreshAll();
    };

    return {
      backendStatus,
      wsConnected,
      authUser,
      authLoading,
      workflows,
      runs,
      endpoints,
      dlqJobs,
      telemetryFeed,
      eventsPerMin,
      successRatePct: liveSuccessRatePct ?? fallbackSuccessPct,
      queueDepth: computedQueueDepth,
      refreshAll,
      loginWithPassword,
      registerAccount,
      switchDemoRole,
      signOut,
      getWorkflow,
      fetchRunTrace,
      saveWorkflow,
      toggleWorkflowActive,
      createWorkflowFromTemplate,
      triggerTestRun,
      replayDlqJob,
      launchChaosBurst,
      appendChaosRuns,
    };
  }, [
    backendStatus,
    wsConnected,
    authUser,
    authLoading,
    workflows,
    runs,
    endpoints,
    dlqJobs,
    telemetryFeed,
    eventsPerMin,
    totalDelivered,
    liveSuccessRatePct,
    liveQueueDepth,
    refreshAll,
    fetchRunTrace,
  ]);

  return <RelayFlowContext.Provider value={value}>{children}</RelayFlowContext.Provider>;
}

export function useRelayFlowStore() {
  const ctx = useContext(RelayFlowContext);
  if (!ctx) {
    throw new Error('useRelayFlowStore must be used inside RelayFlowProvider');
  }
  return ctx;
}
