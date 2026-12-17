'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, ChevronRight, Zap } from 'lucide-react';
import type { CircuitState } from '@relayflow/shared';
import { AppShell } from '@/components/app-shell';
import { StatusBadge } from '@/components/ui/status-badge';
import { useRelayFlowStore } from '@/lib/relayflow-store';
import type { DlqJobRecord, WorkflowRunRecord } from '@/lib/seed-data';

interface ActivityEntry {
  id: string;
  timeUtc: string;
  tone: 'green' | 'amber' | 'red';
  message: string;
  runId?: string;
}

interface TelemetrySnapshot {
  burstId: string;
  total: number;
  queued: number;
  rateLimited: number;
  retrying: number;
  succeeded: number;
  deadLetter: number;
}

export default function ChaosSimulatorPage() {
  const {
    backendStatus,
    endpoints,
    runs,
    telemetryFeed,
    launchChaosBurst,
    appendChaosRuns,
  } = useRelayFlowStore();

  const [targetHost, setTargetHost] = useState<string>('localhost:4000');
  const [burstSize, setBurstSize] = useState<number>(60);
  const [failureRatePct, setFailureRatePct] = useState<number>(35);
  const [targetLatencyMs, setTargetLatencyMs] = useState<number>(100);
  const [rateLimitRps, setRateLimitRps] = useState<number>(20);
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [activeBurstId, setActiveBurstId] = useState<string | null>(null);
  const [activeBurstRunIds, setActiveBurstRunIds] = useState<string[]>([]);
  const [activeSandboxHost, setActiveSandboxHost] = useState<string>('localhost:4000');
  const [burstError, setBurstError] = useState<string | null>(null);

  const [circuitState, setCircuitState] = useState<CircuitState>('HALF_OPEN');
  const [transitions, setTransitions] = useState<{
    closedAt: string;
    openAt: string;
    halfOpenAt: string;
  }>({
    closedAt: '19:48:31.204',
    openAt: '19:48:32.603',
    halfOpenAt: '19:48:34.204',
  });

  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>({
    burstId: 'burst_041',
    total: 250,
    queued: 14,
    rateLimited: 16,
    retrying: 18,
    succeeded: 199,
    deadLetter: 3,
  });

  const [activity, setActivity] = useState<ActivityEntry[]>([
    {
      id: 'act_1',
      timeUtc: '19:48:34.538',
      tone: 'green',
      message: 'Delivery recovered on retry',
      runId: 'run_8f21c4',
    },
    {
      id: 'act_2',
      timeUtc: '19:48:34.204',
      tone: 'amber',
      message: 'Probe released; circuit half-open',
    },
    {
      id: 'act_3',
      timeUtc: '19:48:32.603',
      tone: 'red',
      message: 'Failure threshold reached; circuit opened',
    },
  ]);

  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    const refCopy = timersRef;
    return () => {
      refCopy.current.forEach(clearTimeout);
    };
  }, []);

  // Live WebSocket + DB run synchronization for active Chaos Burst
  useEffect(() => {
    if (backendStatus !== 'live' || !activeBurstId) return;

    const matchingEvents = telemetryFeed.filter(
      (ev) =>
        ev.burstId === activeBurstId || activeBurstRunIds.includes(ev.runId),
    );
    const runIdSet = new Set(activeBurstRunIds);
    const burstRuns = runs.filter((r) => runIdSet.has(r.id));

    const rateLimitedRunIds = new Set(
      matchingEvents
        .filter((e) => e.eventType === 'STEP_RATE_LIMITED')
        .map((e) => e.runId),
    );
    const retryingNow = burstRuns.filter((r) => r.status === 'RETRYING').length;
    const succeededNow = burstRuns.filter((r) => r.status === 'SUCCEEDED').length;
    const deadNow = burstRuns.filter((r) => r.status === 'DEAD_LETTER').length;
    const total = activeBurstRunIds.length || burstSize;
    const queuedNow = Math.max(0, total - succeededNow - deadNow - retryingNow);

    setTelemetry({
      burstId: activeBurstId,
      total,
      queued: queuedNow,
      rateLimited: rateLimitedRunIds.size,
      retrying: retryingNow,
      succeeded: succeededNow,
      deadLetter: deadNow,
    });

    const liveEndpoint = endpoints.find((e) => e.host === activeSandboxHost);
    if (liveEndpoint) {
      setCircuitState(liveEndpoint.circuitState);
      if (liveEndpoint.circuitState === 'OPEN') {
        setTransitions((prev) => ({
          ...prev,
          openAt: prev.openAt === '—' ? new Date().toISOString().slice(11, 23) : prev.openAt,
        }));
      } else if (liveEndpoint.circuitState === 'HALF_OPEN') {
        setTransitions((prev) => ({
          ...prev,
          halfOpenAt:
            prev.halfOpenAt === '—' ? new Date().toISOString().slice(11, 23) : prev.halfOpenAt,
        }));
      }
    }

    if (matchingEvents.length > 0) {
      const interesting = matchingEvents
        .filter((e) => e.eventType !== 'STEP_STARTED')
        .slice(0, 12)
        .map((e, idx) => ({
          id: `${e.runId}_${e.eventType}_${e.attemptNo}_${idx}`,
          timeUtc: e.timestamp.slice(11, 23),
          tone:
            e.eventType === 'RUN_DEAD_LETTER' || e.eventType === 'STEP_CIRCUIT_OPEN'
              ? ('red' as const)
              : e.eventType === 'STEP_RATE_LIMITED' || e.eventType === 'STEP_RETRY_SCHEDULED'
                ? ('amber' as const)
                : ('green' as const),
          message: e.message ?? e.eventType,
          runId: e.runId,
        }));
      if (interesting.length > 0) {
        setActivity(interesting);
      }
    }

    if (isRunning && total > 0 && succeededNow + deadNow >= total) {
      setIsRunning(false);
    }
  }, [
    backendStatus,
    activeBurstId,
    activeBurstRunIds,
    activeSandboxHost,
    burstSize,
    telemetryFeed,
    runs,
    endpoints,
    isRunning,
  ]);

  const handleLaunchBurst = async () => {
    if (isRunning) return;
    timersRef.current.forEach(clearTimeout);
    timersRef.current = [];
    setBurstError(null);
    setIsRunning(true);

    const nowUtc = () => new Date().toISOString().slice(11, 23);

    if (backendStatus === 'live') {
      try {
        const res = await launchChaosBurst({
          burstSize,
          failureRatePct,
          targetLatencyMs,
          rateLimitRps,
          targetHost,
        });
        if (res) {
          setActiveBurstId(res.burstId);
          setActiveBurstRunIds(res.runIds);
          setActiveSandboxHost(res.targetHost);
          setCircuitState('CLOSED');
          setTransitions({ closedAt: nowUtc(), openAt: '—', halfOpenAt: '—' });
          setTelemetry({
            burstId: res.burstId,
            total: res.queuedCount,
            queued: res.queuedCount,
            rateLimited: 0,
            retrying: 0,
            succeeded: 0,
            deadLetter: 0,
          });
          setActivity([
            {
              id: `live_launch_${Date.now()}`,
              timeUtc: nowUtc(),
              tone: 'amber',
              message: `Dispatched ${res.queuedCount} BullMQ jobs to ${res.targetHost} (${rateLimitRps} rps)`,
              runId: res.runIds[0],
            },
          ]);
          return;
        }
      } catch (err) {
        setBurstError(err instanceof Error ? err.message : 'Failed to launch chaos burst.');
        setIsRunning(false);
        return;
      }
    }

    const burstNum = Math.floor(42 + Math.random() * 900);
    const burstId = `burst_${burstNum}`;

    const expectedDead = Math.max(
      1,
      Math.round(burstSize * (failureRatePct / 100) * 0.08),
    );
    const expectedRateLimited = Math.max(
      0,
      Math.round(burstSize * Math.max(0, (100 - rateLimitRps) / 400)),
    );
    const expectedSuccess = Math.max(0, burstSize - expectedDead);
    const tripsCircuit = failureRatePct >= 25;

    setCircuitState('CLOSED');
    setTransitions({ closedAt: nowUtc(), openAt: '—', halfOpenAt: '—' });
    setTelemetry({
      burstId,
      total: burstSize,
      queued: burstSize,
      rateLimited: 0,
      retrying: 0,
      succeeded: 0,
      deadLetter: 0,
    });
    setActivity([
      {
        id: `a_${Date.now()}_0`,
        timeUtc: nowUtc(),
        tone: 'amber',
        message: `Dispatched ${burstSize} events to ${targetHost} (${rateLimitRps} rps cap)`,
      },
    ]);

    const t1 = setTimeout(() => {
      if (tripsCircuit) {
        setCircuitState('OPEN');
        setTransitions((prev) => ({ ...prev, openAt: nowUtc() }));
        setActivity((prev) => [
          {
            id: `a_${Date.now()}_1`,
            timeUtc: nowUtc(),
            tone: 'red',
            message: `Failure threshold exceeded (${failureRatePct}% fail); circuit opened`,
          },
          ...prev,
        ]);
      }
      setTelemetry({
        burstId,
        total: burstSize,
        queued: Math.round(burstSize * 0.55),
        rateLimited: expectedRateLimited,
        retrying: Math.round(burstSize * (failureRatePct / 100) * 0.4),
        succeeded: Math.round(expectedSuccess * 0.35),
        deadLetter: 0,
      });
    }, 650);

    const t2 = setTimeout(() => {
      if (tripsCircuit) {
        setCircuitState('HALF_OPEN');
        setTransitions((prev) => ({ ...prev, halfOpenAt: nowUtc() }));
        setActivity((prev) => [
          {
            id: `a_${Date.now()}_2`,
            timeUtc: nowUtc(),
            tone: 'amber',
            message: 'Cooldown elapsed; probe released (HALF-OPEN)',
          },
          ...prev,
        ]);
      }
      setTelemetry({
        burstId,
        total: burstSize,
        queued: Math.round(burstSize * 0.15),
        rateLimited: Math.round(expectedRateLimited * 0.5),
        retrying: Math.round(burstSize * (failureRatePct / 100) * 0.2),
        succeeded: Math.round(expectedSuccess * 0.78),
        deadLetter: Math.max(0, expectedDead - 1),
      });
    }, 1450);

    const t3 = setTimeout(() => {
      const finalState: CircuitState = failureRatePct >= 60 ? 'OPEN' : 'CLOSED';
      setCircuitState(finalState);
      const sampleRunId = `run_${Math.random().toString(16).slice(2, 8)}`;
      const failedRunId = `run_${Math.random().toString(16).slice(2, 8)}`;
      const ts = nowUtc();

      const generatedSuccessRun: WorkflowRunRecord = {
        id: sampleRunId,
        workflowId: 'wf_orders_ingest',
        workflowSlug: 'orders.ingest',
        workflowVersion: 12,
        idempotencyKey: `idem_${burstId}_ok`,
        status: 'SUCCEEDED',
        stepsCompleted: 4,
        stepsTotal: 4,
        retriesUsed: failureRatePct > 0 ? 1 : 0,
        maxRetries: 3,
        durationMs: Math.max(40, targetLatencyMs + 140),
        timestampUtc: ts,
        spans: [
          {
            id: `${sampleRunId}_1`,
            stepTitle: 'Step 1',
            nodeId: 'node_01',
            kind: 'STEP',
            label: 'Receive order',
            startMs: 0,
            durationMs: 12,
            status: 'SUCCEEDED',
            httpStatus: 202,
            resultText: '202 · 12 ms',
          },
          {
            id: `${sampleRunId}_2`,
            stepTitle: 'Step 3 · Attempt #1',
            nodeId: 'node_03',
            kind: 'STEP',
            label: 'Deliver webhook',
            startMs: 12,
            durationMs: Math.max(30, targetLatencyMs),
            status: failureRatePct > 0 ? 'FAILED' : 'SUCCEEDED',
            httpStatus: failureRatePct > 0 ? 503 : 200,
            resultText: `${failureRatePct > 0 ? 503 : 200} · ${Math.max(30, targetLatencyMs)} ms`,
            requestMethod: 'POST',
            requestUrl: `https://${targetHost}/v1/webhook`,
            headers: {
              'X-RelayFlow-Sig': `t=${Math.floor(Date.now() / 1000)},v1=${sampleRunId.slice(4)}c49e`,
              'Idempotency-Key': `idem_${burstId}_ok`,
            },
            requestBody: { burstId, event: 'chaos.probe' },
            responseBody: failureRatePct > 0 ? { error: 'injected_chaos_503' } : { ok: true },
            latencyBreakdown: { connectMs: 6, ttfbMs: Math.max(18, targetLatencyMs - 10), bodyMs: 4 },
          },
          ...(failureRatePct > 0
            ? [
                {
                  id: `${sampleRunId}_b`,
                  stepTitle: 'Retry backoff',
                  nodeId: 'node_03',
                  kind: 'BACKOFF' as const,
                  label: 'Exponential + jitter',
                  startMs: 12 + Math.max(30, targetLatencyMs),
                  durationMs: 90,
                  status: 'BACKOFF' as const,
                  resultText: 'WAIT · 90 ms',
                },
                {
                  id: `${sampleRunId}_3`,
                  stepTitle: 'Step 3 · Attempt #2',
                  nodeId: 'node_03',
                  kind: 'STEP' as const,
                  label: 'Deliver webhook',
                  startMs: 102 + Math.max(30, targetLatencyMs),
                  durationMs: 38,
                  status: 'SUCCEEDED' as const,
                  httpStatus: 200,
                  resultText: '200 · 38 ms',
                  requestMethod: 'POST',
                  requestUrl: `https://${targetHost}/v1/webhook`,
                  headers: {
                    'X-RelayFlow-Sig': `t=${Math.floor(Date.now() / 1000)},v1=${sampleRunId.slice(4)}c49e`,
                    'Idempotency-Key': `idem_${burstId}_ok`,
                  },
                  requestBody: { burstId, event: 'chaos.probe' },
                  responseBody: { ok: true, recovered: true },
                  latencyBreakdown: { connectMs: 5, ttfbMs: 28, bodyMs: 5 },
                },
              ]
            : []),
        ],
      };

      const generatedDlqRun: WorkflowRunRecord = {
        id: failedRunId,
        workflowId: 'wf_billing_sync',
        workflowSlug: 'billing.sync',
        workflowVersion: 7,
        idempotencyKey: `idem_${burstId}_dlq`,
        status: 'DEAD_LETTER',
        stepsCompleted: 2,
        stepsTotal: 3,
        retriesUsed: 4,
        maxRetries: 4,
        durationMs: 980,
        timestampUtc: ts,
        spans: generatedSuccessRun.spans.slice(0, 2),
      };

      const generatedDlqJob: DlqJobRecord = {
        id: `dlq_${burstNum}`,
        runId: failedRunId,
        workflowSlug: 'billing.sync',
        failedNodeId: 'node_03',
        failedNodeType: 'HTTP',
        failureReason: '503 · Chaos Injected Failure',
        attempts: 4,
        maxAttempts: 4,
        lastAttemptUtc: ts,
        originalPayload: {
          event: 'chaos.burst.event',
          burst_id: burstId,
          target_host: targetHost,
          delivery_profile: 'legacy',
          idempotency_key: `idem_${burstId}_dlq`,
        },
      };

      const updatedEndpoints = endpoints.map((ep) =>
        ep.host === targetHost
          ? { ...ep, circuitState: finalState, failRatePct: failureRatePct }
          : ep,
      );

      appendChaosRuns(
        expectedDead > 0 ? [generatedSuccessRun, generatedDlqRun] : [generatedSuccessRun],
        updatedEndpoints,
        expectedDead > 0 ? [generatedDlqJob] : [],
      );

      setTelemetry({
        burstId,
        total: burstSize,
        queued: 0,
        rateLimited: 0,
        retrying: 0,
        succeeded: expectedSuccess,
        deadLetter: expectedDead,
      });

      setActivity((prev) => [
        {
          id: `a_${Date.now()}_3`,
          timeUtc: ts,
          tone: 'green',
          message: `Burst complete: ${expectedSuccess} succeeded, ${expectedDead} moved to DLQ`,
          runId: sampleRunId,
        },
        ...prev,
      ]);

      setIsRunning(false);
    }, 2350);

    timersRef.current = [t1, t2, t3];
  };

  const telemetryRows = [
    { label: 'Queued', count: telemetry.queued, dot: 'var(--rf-muted)' },
    { label: 'Rate limited', count: telemetry.rateLimited, dot: 'var(--rf-amber)' },
    { label: 'Retrying', count: telemetry.retrying, dot: 'var(--rf-amber)' },
    { label: 'Succeeded', count: telemetry.succeeded, dot: 'var(--rf-green)' },
    { label: 'Dead letter', count: telemetry.deadLetter, dot: 'var(--rf-red)' },
  ];

  return (
    <AppShell breadcrumbs={[{ label: 'Workbench', href: '/' }, { label: 'Chaos Simulator' }]}>
      <div className="mx-auto max-w-[1220px] space-y-5 px-6 py-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Chaos Simulator</h1>
            <p className="mt-1 text-[13px]" style={{ color: 'var(--rf-secondary)' }}>
              Stress-test webhook delivery, token-bucket rate limiting, and circuit recovery in a sandbox.
            </p>
          </div>
          <span
            className="font-mono-num rounded-[6px] border px-2.5 py-1 text-[11px] font-semibold"
            style={{
              backgroundColor: 'var(--rf-surface)',
              borderColor: 'var(--rf-line)',
              color: 'var(--rf-secondary)',
            }}
          >
            SANDBOX ONLY
          </span>
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[340px_1fr]">
          {/* Left Configuration Panel */}
          <section
            className="flex flex-col justify-between rounded-[8px] border p-5"
            style={{
              backgroundColor: 'var(--rf-surface)',
              borderColor: 'var(--rf-line)',
            }}
          >
            <div className="space-y-5">
              <div>
                <h2 className="text-[15px] font-semibold">Burst configuration</h2>
                <p className="mt-0.5 text-[12px]" style={{ color: 'var(--rf-secondary)' }}>
                  Choose the conditions for the next burst.
                </p>
              </div>

              <div>
                <label className="mb-1.5 block text-[12px] font-medium">Target endpoint</label>
                <select
                  value={targetHost}
                  onChange={(e) => setTargetHost(e.target.value)}
                  className="font-mono-num h-9 w-full rounded-[6px] border px-2.5 text-[12.5px] outline-none"
                  style={{
                    backgroundColor: 'var(--rf-subtle)',
                    borderColor: 'var(--rf-line)',
                    color: 'var(--rf-ink)',
                  }}
                >
                  {endpoints.length === 0 ? (
                    <option value="localhost:4000">localhost:4000</option>
                  ) : (
                    <>
                      {!endpoints.some((e) => e.host === 'localhost:4000') && (
                        <option value="localhost:4000">localhost:4000 (Mock Sink)</option>
                      )}
                      {endpoints.map((ep) => (
                        <option key={ep.host} value={ep.host}>
                          {ep.host}
                        </option>
                      ))}
                    </>
                  )}
                </select>
              </div>

              {/* Burst size */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[12px] font-medium">Burst size</span>
                  <span
                    className="font-mono-num rounded-[4px] border px-2 py-0.5 text-[11.5px]"
                    style={{
                      backgroundColor: 'var(--rf-subtle)',
                      borderColor: 'var(--rf-line)',
                    }}
                  >
                    {burstSize} events
                  </span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={500}
                  step={5}
                  value={burstSize}
                  onChange={(e) => setBurstSize(Number(e.target.value))}
                  className="w-full accent-[var(--rf-cobalt)]"
                />
                <div className="font-mono-num mt-1 flex justify-between text-[11px]" style={{ color: 'var(--rf-muted)' }}>
                  <span>10</span>
                  <span>500</span>
                </div>
              </div>

              {/* Injected failure rate */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[12px] font-medium">Injected failure rate</span>
                  <span
                    className="font-mono-num rounded-[4px] border px-2 py-0.5 text-[11.5px]"
                    style={{
                      backgroundColor: 'var(--rf-subtle)',
                      borderColor: 'var(--rf-line)',
                    }}
                  >
                    {failureRatePct}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={80}
                  step={5}
                  value={failureRatePct}
                  onChange={(e) => setFailureRatePct(Number(e.target.value))}
                  className="w-full accent-[var(--rf-cobalt)]"
                />
                <div className="font-mono-num mt-1 flex justify-between text-[11px]" style={{ color: 'var(--rf-muted)' }}>
                  <span>0%</span>
                  <span>80%</span>
                </div>
              </div>

              {/* Target latency */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[12px] font-medium">Target latency</span>
                  <span
                    className="font-mono-num rounded-[4px] border px-2 py-0.5 text-[11.5px]"
                    style={{
                      backgroundColor: 'var(--rf-subtle)',
                      borderColor: 'var(--rf-line)',
                    }}
                  >
                    {targetLatencyMs} ms
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1500}
                  step={20}
                  value={targetLatencyMs}
                  onChange={(e) => setTargetLatencyMs(Number(e.target.value))}
                  className="w-full accent-[var(--rf-cobalt)]"
                />
                <div className="font-mono-num mt-1 flex justify-between text-[11px]" style={{ color: 'var(--rf-muted)' }}>
                  <span>0 ms</span>
                  <span>1,500 ms</span>
                </div>
              </div>

              {/* Token bucket rate limit */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[12px] font-medium">Token bucket rate limit</span>
                  <span
                    className="font-mono-num rounded-[4px] border px-2 py-0.5 text-[11.5px]"
                    style={{
                      backgroundColor: 'var(--rf-subtle)',
                      borderColor: 'var(--rf-line)',
                    }}
                  >
                    {rateLimitRps} rps
                  </span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={280}
                  step={5}
                  value={rateLimitRps}
                  onChange={(e) => setRateLimitRps(Number(e.target.value))}
                  className="w-full accent-[var(--rf-cobalt)]"
                />
                <div className="font-mono-num mt-1 flex justify-between text-[11px]" style={{ color: 'var(--rf-muted)' }}>
                  <span>5 rps</span>
                  <span>280 rps</span>
                </div>
              </div>
            </div>

            <div className="mt-6">
              <button
                type="button"
                onClick={() => void handleLaunchBurst()}
                disabled={isRunning}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-[6px] text-[13px] font-semibold text-white transition-opacity disabled:opacity-60"
                style={{ backgroundColor: 'var(--rf-cobalt)' }}
              >
                <Zap className="h-4 w-4" />
                <span>{isRunning ? 'Streaming Chaos Burst...' : 'Launch Chaos Burst'}</span>
                {!isRunning && <ArrowRight className="h-4 w-4" />}
              </button>
              {burstError && (
                <p className="mt-2 text-center text-[11.5px]" style={{ color: 'var(--rf-red-text)' }}>
                  {burstError}
                </p>
              )}
              <p className="mt-2 text-center text-[11px]" style={{ color: 'var(--rf-muted)' }}>
                Sandbox traffic only. Production is not affected.
              </p>
            </div>
          </section>

          {/* Right Live Telemetry Stack */}
          <div className="space-y-4">
            {/* Circuit Breaker State Transitions */}
            <section
              className="rounded-[8px] border p-4"
              style={{
                backgroundColor: 'var(--rf-surface)',
                borderColor: 'var(--rf-line)',
              }}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-[14.5px] font-semibold">Circuit breaker</h2>
                  <p className="font-mono-num mt-0.5 text-[11.5px]" style={{ color: 'var(--rf-muted)' }}>
                    {targetHost} / isolated sandbox
                  </p>
                </div>
                <StatusBadge status={circuitState} />
              </div>

              <div className="mt-3.5 flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
                {[
                  {
                    state: 'CLOSED' as CircuitState,
                    dot: 'var(--rf-green)',
                    time: transitions.closedAt,
                  },
                  {
                    state: 'OPEN' as CircuitState,
                    dot: 'var(--rf-red)',
                    time: transitions.openAt,
                  },
                  {
                    state: 'HALF_OPEN' as CircuitState,
                    dot: 'var(--rf-amber)',
                    time: transitions.halfOpenAt,
                  },
                ].map((stage, idx) => {
                  const active = circuitState === stage.state;
                  return (
                    <div key={stage.state} className="flex flex-1 items-center gap-2">
                      {idx > 0 && (
                        <ArrowRight
                          className="hidden h-3.5 w-3.5 shrink-0 sm:block"
                          style={{ color: 'var(--rf-muted)' }}
                        />
                      )}
                      <div
                        className="flex-1 rounded-[6px] border px-3 py-2.5 transition-colors"
                        style={{
                          backgroundColor: active ? 'var(--rf-subtle)' : 'var(--rf-surface)',
                          borderColor: active ? 'var(--rf-strong)' : 'var(--rf-line)',
                        }}
                      >
                        <div className="font-mono-num flex items-center gap-1.5 text-[11.5px] font-semibold">
                          <span
                            className="h-1.5 w-1.5 rounded-full"
                            style={{ backgroundColor: stage.dot }}
                          />
                          <span>{stage.state.replace('_', '-')}</span>
                        </div>
                        <div className="font-mono-num mt-1 text-[11px]" style={{ color: 'var(--rf-muted)' }}>
                          {stage.time}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Delivery Telemetry Bars */}
            <section
              className="rounded-[8px] border p-4"
              style={{
                backgroundColor: 'var(--rf-surface)',
                borderColor: 'var(--rf-line)',
              }}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-[14.5px] font-semibold">Delivery telemetry</h2>
                  <p className="font-mono-num mt-0.5 text-[11.5px]" style={{ color: 'var(--rf-muted)' }}>
                    {telemetry.burstId} / {telemetry.total} events
                  </p>
                </div>
                <span className="font-mono-num flex items-center gap-1.5 text-[11.5px]" style={{ color: 'var(--rf-secondary)' }}>
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: 'var(--rf-green)' }}
                  />
                  {isRunning ? 'Streaming' : 'Ready'}
                </span>
              </div>

              <div className="mt-4 space-y-3">
                {telemetryRows.map((row) => {
                  const pct = telemetry.total > 0 ? Math.min(100, (row.count / telemetry.total) * 100) : 0;
                  return (
                    <div
                      key={row.label}
                      className="grid grid-cols-[120px_1fr_48px] items-center gap-3 text-[12.5px]"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full"
                          style={{ backgroundColor: row.dot }}
                        />
                        <span style={{ color: 'var(--rf-secondary)' }}>{row.label}</span>
                      </div>

                      <div
                        className="h-2 overflow-hidden rounded-full"
                        style={{ backgroundColor: 'var(--rf-subtle)' }}
                      >
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${pct}%`,
                            backgroundColor: 'var(--rf-secondary)',
                          }}
                        />
                      </div>

                      <div className="font-mono-num text-right text-[12px] font-medium">
                        {row.count}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Recent Activity Stream */}
            <section
              className="rounded-[8px] border p-4"
              style={{
                backgroundColor: 'var(--rf-surface)',
                borderColor: 'var(--rf-line)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-[14.5px] font-semibold">Recent activity</h2>
                  <p className="font-mono-num mt-0.5 text-[11.5px]" style={{ color: 'var(--rf-muted)' }}>
                    Live events for {telemetry.burstId}.
                  </p>
                </div>
                <Link
                  href="/runs"
                  className="inline-flex items-center gap-1 text-[12px] font-semibold hover:underline"
                  style={{ color: 'var(--rf-cobalt)' }}
                >
                  <span>View run trace</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>

              <div className="mt-3 divide-y" style={{ borderColor: 'var(--rf-line)' }}>
                {activity.slice(0, 5).map((item) => {
                  const dotColor =
                    item.tone === 'red'
                      ? 'var(--rf-red)'
                      : item.tone === 'amber'
                        ? 'var(--rf-amber)'
                        : 'var(--rf-green)';
                  return (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 py-2.5 text-[12.5px]"
                      style={{ borderColor: 'var(--rf-line)' }}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="font-mono-num shrink-0 text-[11.5px]" style={{ color: 'var(--rf-muted)' }}>
                          {item.timeUtc}
                        </span>
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full"
                          style={{ backgroundColor: dotColor }}
                        />
                        <span className="truncate" style={{ color: 'var(--rf-ink)' }}>
                          {item.message}
                        </span>
                      </div>

                      {item.runId && (
                        <Link
                          href={`/runs/${item.runId}`}
                          className="font-mono-num inline-flex shrink-0 items-center gap-1 text-[11.5px] hover:underline"
                          style={{ color: 'var(--rf-cobalt)' }}
                        >
                          <span>{item.runId}</span>
                          <ChevronRight className="h-3.5 w-3.5" />
                        </Link>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
