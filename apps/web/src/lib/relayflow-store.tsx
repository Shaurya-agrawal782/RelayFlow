'use client';

import { createContext, useContext, useMemo, useState } from 'react';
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

interface RelayFlowStoreValue {
  workflows: WorkflowRecord[];
  runs: WorkflowRunRecord[];
  endpoints: EndpointHealthRecord[];
  dlqJobs: DlqJobRecord[];
  eventsPerMin: number;
  successRatePct: number;
  getWorkflow: (idOrSlug: string) => WorkflowRecord | undefined;
  saveWorkflow: (updated: WorkflowRecord) => void;
  toggleWorkflowActive: (id: string) => void;
  createWorkflowFromTemplate: (template: 'fanout' | 'retry' | 'blank') => WorkflowRecord;
  triggerTestRun: (workflowId: string, payload: Record<string, unknown>, idempotencyKey: string) => WorkflowRunRecord;
  replayDlqJob: (dlqId: string, editedPayload: Record<string, unknown>) => WorkflowRunRecord | null;
  appendChaosRuns: (newRuns: WorkflowRunRecord[], updatedEndpoints: EndpointHealthRecord[], newDlq: DlqJobRecord[]) => void;
}

const RelayFlowContext = createContext<RelayFlowStoreValue | null>(null);

export function RelayFlowProvider({ children }: { children: React.ReactNode }) {
  const [workflows, setWorkflows] = useState<WorkflowRecord[]>(INITIAL_WORKFLOWS);
  const [runs, setRuns] = useState<WorkflowRunRecord[]>(INITIAL_RUNS);
  const [endpoints, setEndpoints] = useState<EndpointHealthRecord[]>(INITIAL_ENDPOINTS);
  const [dlqJobs, setDlqJobs] = useState<DlqJobRecord[]>(INITIAL_DLQ_JOBS);
  const [eventsPerMin, setEventsPerMin] = useState<number>(1420);
  const [totalDelivered, setTotalDelivered] = useState<number>(1412);

  const value = useMemo<RelayFlowStoreValue>(() => {
    const getWorkflow = (idOrSlug: string) =>
      workflows.find((w) => w.id === idOrSlug || w.slug === idOrSlug);

    const saveWorkflow = (updated: WorkflowRecord) => {
      setWorkflows((prev) =>
        prev.map((w) =>
          w.id === updated.id
            ? { ...updated, version: w.version + 1, updatedAt: new Date().toISOString() }
            : w,
        ),
      );
    };

    const toggleWorkflowActive = (id: string) => {
      setWorkflows((prev) =>
        prev.map((w) => (w.id === id ? { ...w, isActive: !w.isActive } : w)),
      );
    };

    const createWorkflowFromTemplate = (template: 'fanout' | 'retry' | 'blank'): WorkflowRecord => {
      const suffix = Math.floor(100 + Math.random() * 900);
      const templates: Record<'fanout' | 'retry' | 'blank', WorkflowRecord> = {
        fanout: {
          id: `wf_fanout_${suffix}`,
          slug: `fanout.pipeline-${suffix}`,
          name: 'Parallel Fan-Out Pipeline',
          description: 'Receives event and dispatches parallel webhook notifications.',
          version: 1,
          isActive: true,
          rateLimitRps: 30,
          updatedAt: new Date().toISOString(),
          nodes: [
            { id: 'n1', type: 'TRIGGER', label: 'Event Received', position: { x: 240, y: 60 }, config: { path: 'POST /hooks/fanout' } },
            { id: 'n2', type: 'HTTP', label: 'CRM Webhook', position: { x: 80, y: 220 }, config: { url: 'https://api.fulfillment.io/crm', method: 'POST', timeoutMs: 3000, rateLimitRps: 25, maxRetries: 3, signHmac: true } },
            { id: 'n3', type: 'HTTP', label: 'Slack Alert', position: { x: 380, y: 220 }, config: { url: 'https://events.partner.io/slack', method: 'POST', timeoutMs: 2500, rateLimitRps: 30, maxRetries: 2, signHmac: true } },
          ],
          edges: [
            { id: 'fe1', source: 'n1', target: 'n2' },
            { id: 'fe2', source: 'n1', target: 'n3' },
          ],
        },
        retry: {
          id: `wf_retry_${suffix}`,
          slug: `resilient.retry-${suffix}`,
          name: 'Resilient Retry & DLQ Flow',
          description: 'Demonstrates backoff retries, circuit protection, and fallback audit.',
          version: 1,
          isActive: true,
          rateLimitRps: 15,
          updatedAt: new Date().toISOString(),
          nodes: [
            { id: 'r1', type: 'TRIGGER', label: 'Payment Hook', position: { x: 220, y: 60 }, config: { path: 'POST /hooks/pay' } },
            { id: 'r2', type: 'DELAY', label: 'Cooldown 500ms', position: { x: 220, y: 195 }, config: { delayMs: 500 } },
            { id: 'r3', type: 'HTTP', label: 'Settlement API', position: { x: 220, y: 330 }, config: { url: 'https://hooks.billing.io/settle', method: 'POST', timeoutMs: 3000, rateLimitRps: 15, maxRetries: 4, signHmac: true } },
          ],
          edges: [
            { id: 're1', source: 'r1', target: 'r2' },
            { id: 're2', source: 'r2', target: 'r3' },
          ],
        },
        blank: {
          id: `wf_custom_${suffix}`,
          slug: `workflow.custom-${suffix}`,
          name: 'Custom Workflow',
          description: 'New DAG pipeline ready for authoring.',
          version: 1,
          isActive: false,
          rateLimitRps: 20,
          updatedAt: new Date().toISOString(),
          nodes: [
            { id: 'c1', type: 'TRIGGER', label: 'Webhook Trigger', position: { x: 220, y: 120 }, config: { path: 'POST /hooks/custom' } },
          ],
          edges: [],
        },
      };

      const created = templates[template];
      setWorkflows((prev) => [created, ...prev]);
      return created;
    };

    const triggerTestRun = (
      workflowId: string,
      payload: Record<string, unknown>,
      idempotencyKey: string,
    ): WorkflowRunRecord => {
      const existing = runs.find(
        (r) => r.workflowId === workflowId && r.idempotencyKey === idempotencyKey,
      );
      if (existing) {
        return existing;
      }
      const wf = workflows.find((w) => w.id === workflowId) ?? workflows[0]!;
      const runId = `run_${Math.random().toString(16).slice(2, 8)}`;
      const now = new Date();
      const timeUtc = now.toISOString().slice(11, 23);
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
          requestUrl: node.type === 'HTTP' ? String(node.config.url ?? 'https://api.fulfillment.io/v1/hook') : undefined,
          headers: {
            'X-RelayFlow-Sig': `t=${Math.floor(Date.now() / 1000)},v1=${runId.slice(4)}a8c2`,
            'Content-Type': 'application/json',
            'Idempotency-Key': idempotencyKey,
          },
          requestBody: payload,
          responseBody: { ok: true, runId, nodeId: node.id },
          latencyBreakdown: { connectMs: 4, ttfbMs: Math.max(2, dur - 6), bodyMs: 2 },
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

    const replayDlqJob = (
      dlqId: string,
      editedPayload: Record<string, unknown>,
    ): WorkflowRunRecord | null => {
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
            requestUrl: 'https://hooks.billing.io/v2/invoices',
            headers: {
              'X-RelayFlow-Sig': `t=${Math.floor(Date.now() / 1000)},v1=${replayedRunId.slice(4)}f01b`,
              'Content-Type': 'application/json',
              'X-RelayFlow-Replay-Of': target.runId,
            },
            requestBody: editedPayload,
            responseBody: { ok: true, replayedFrom: target.failedNodeId },
            latencyBreakdown: { connectMs: 6, ttfbMs: 41, bodyMs: 5 },
          },
        ],
      };

      setDlqJobs((prev) => prev.filter((d) => d.id !== dlqId));
      setTotalDelivered((n) => n + 1);
      setRuns((prev) => [
        replayedRun,
        ...prev.map((r) => (r.id === target.runId ? { ...r, status: 'SUCCEEDED' as const } : r)),
      ]);
      return replayedRun;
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

    const successRatePct =
      eventsPerMin > 0 ? Math.min(100, Number(((totalDelivered / eventsPerMin) * 100).toFixed(1))) : 100;

    return {
      workflows,
      runs,
      endpoints,
      dlqJobs,
      eventsPerMin,
      successRatePct,
      getWorkflow,
      saveWorkflow,
      toggleWorkflowActive,
      createWorkflowFromTemplate,
      triggerTestRun,
      replayDlqJob,
      appendChaosRuns,
    };
  }, [workflows, runs, endpoints, dlqJobs, eventsPerMin, totalDelivered]);

  return <RelayFlowContext.Provider value={value}>{children}</RelayFlowContext.Provider>;
}

export function useRelayFlowStore() {
  const ctx = useContext(RelayFlowContext);
  if (!ctx) {
    throw new Error('useRelayFlowStore must be used inside RelayFlowProvider');
  }
  return ctx;
}
