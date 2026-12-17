'use client';

import Link from 'next/link';
import { ArrowRight, ChevronRight } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { KpiCard } from '@/components/ui/kpi-card';
import { StatusBadge } from '@/components/ui/status-badge';
import { useRelayFlowStore } from '@/lib/relayflow-store';

export default function OverviewPage() {
  const {
    runs,
    endpoints,
    eventsPerMin,
    successRatePct,
    queueDepth,
    backendStatus,
    wsConnected,
  } = useRelayFlowStore();

  const openCircuits = endpoints.filter((e) => e.circuitState === 'OPEN').length;

  return (
    <AppShell breadcrumbs={[{ label: 'Workbench' }, { label: 'Overview' }]}>
      <div className="mx-auto max-w-[1220px] space-y-6 px-6 py-6">
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Overview</h1>
            <p className="mt-1 text-[13px]" style={{ color: 'var(--rf-secondary)' }}>
              Monitor webhook delivery, queue pressure, and endpoint health.
            </p>
          </div>
          <span
            className="font-mono-num rounded-[6px] border px-2.5 py-1 text-[12px]"
            style={{
              backgroundColor: 'var(--rf-surface)',
              borderColor: 'var(--rf-line)',
              color: 'var(--rf-secondary)',
            }}
          >
            Last 15 minutes
          </span>
        </div>

        {/* 4-Card KPI Strip */}
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <KpiCard
            label="Events / min"
            value={eventsPerMin.toLocaleString()}
            unit="/min"
            subtext="15 min avg"
          />
          <KpiCard
            label="Success rate"
            value={`${successRatePct.toFixed(1)}%`}
            subtext="2xx responses"
            dotColor="green"
          />
          <KpiCard
            label="Queue depth"
            value={String(queueDepth)}
            unit="queued"
            subtext="Across all hosts"
          />
          <KpiCard
            label="Open circuits"
            value={`${openCircuits}/${endpoints.length}`}
            unit="open"
            subtext={openCircuits > 0 ? 'Requires attention' : 'All healthy'}
            dotColor={openCircuits > 0 ? 'red' : 'green'}
          />
        </section>

        {/* Endpoint Health & Circuit Breakers */}
        <section className="space-y-3">
          <div className="flex items-end justify-between">
            <div>
              <h2 className="text-[15px] font-semibold tracking-[-0.01em]">Endpoint health</h2>
              <p className="text-[12px]" style={{ color: 'var(--rf-secondary)' }}>
                Circuit breaker state by destination host.
              </p>
            </div>
            <span className="font-mono-num text-[12px]" style={{ color: 'var(--rf-muted)' }}>
              {endpoints.length} monitored hosts
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {endpoints.map((ep) => (
              <div
                key={ep.host}
                className="flex flex-col justify-between gap-3 rounded-[8px] border p-3.5"
                style={{
                  backgroundColor: 'var(--rf-surface)',
                  borderColor: 'var(--rf-line)',
                }}
              >
                <div
                  className="font-mono-num truncate text-[12.5px] font-medium"
                  style={{ color: 'var(--rf-ink)' }}
                >
                  {ep.host}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <StatusBadge status={ep.circuitState} />
                  <span className="font-mono-num text-[12px]" style={{ color: 'var(--rf-muted)' }}>
                    {ep.failRatePct.toFixed(1)}% fail
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Recent Runs Table */}
        <section className="space-y-3">
          <div className="flex items-end justify-between gap-4">
            <div>
              <h2 className="text-[15px] font-semibold tracking-[-0.01em]">Recent runs</h2>
              <p className="text-[12px]" style={{ color: 'var(--rf-secondary)' }}>
                Latest executions across all workflows.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <span
                className="font-mono-num flex items-center gap-1.5 text-[12px]"
                style={{ color: 'var(--rf-secondary)' }}
              >
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{
                    backgroundColor:
                      backendStatus === 'live' && wsConnected
                        ? 'var(--rf-green)'
                        : 'var(--rf-amber)',
                  }}
                />
                {backendStatus === 'live'
                  ? wsConnected
                    ? 'Streaming'
                    : 'Synced'
                  : 'Fallback'}
              </span>
              <Link
                href="/runs"
                className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border px-3 text-[12px] font-semibold"
                style={{
                  backgroundColor: 'var(--rf-surface)',
                  borderColor: 'var(--rf-line)',
                  color: 'var(--rf-ink)',
                }}
              >
                <span>View live runs</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>

          <div
            className="overflow-hidden rounded-[8px] border"
            style={{
              backgroundColor: 'var(--rf-surface)',
              borderColor: 'var(--rf-line)',
            }}
          >
            <table className="w-full border-collapse text-left text-[13px]">
              <thead>
                <tr
                  className="border-b text-[11px] font-semibold uppercase tracking-wider"
                  style={{
                    backgroundColor: 'var(--rf-subtle)',
                    borderColor: 'var(--rf-line)',
                    color: 'var(--rf-muted)',
                  }}
                >
                  <th className="px-4 py-2.5">Run ID</th>
                  <th className="px-4 py-2.5">Workflow</th>
                  <th className="px-4 py-2.5">Idempotency key</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Duration</th>
                  <th className="px-4 py-2.5">Time (UTC)</th>
                  <th className="w-8 px-3 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {runs.slice(0, 8).map((run, idx) => (
                  <tr
                    key={run.id}
                    className="border-b last:border-b-0 transition-colors"
                    style={{ borderColor: 'var(--rf-line)' }}
                  >
                    <td className="px-4 py-2.5">
                      <Link
                        href={`/runs/${run.id}`}
                        className="font-mono-num text-[12.5px] font-medium hover:underline"
                        style={{
                          color: idx === 0 ? 'var(--rf-cobalt)' : 'var(--rf-ink)',
                        }}
                      >
                        {run.id}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5">
                      <Link
                        href={`/workflows/${run.workflowId}`}
                        className="font-mono-num text-[12.5px] hover:underline"
                        style={{ color: 'var(--rf-secondary)' }}
                      >
                        {run.workflowSlug}
                      </Link>
                    </td>
                    <td
                      className="font-mono-num px-4 py-2.5 text-[12px]"
                      style={{ color: 'var(--rf-muted)' }}
                    >
                      {run.idempotencyKey}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={run.status} />
                    </td>
                    <td
                      className="font-mono-num px-4 py-2.5 text-[12.5px]"
                      style={{ color: 'var(--rf-ink)' }}
                    >
                      {run.durationMs.toLocaleString()} ms
                    </td>
                    <td
                      className="font-mono-num px-4 py-2.5 text-[12px]"
                      style={{ color: 'var(--rf-muted)' }}
                    >
                      {run.timestampUtc}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <Link href={`/runs/${run.id}`} aria-label={`Inspect ${run.id}`}>
                        <ChevronRight className="h-4 w-4" style={{ color: 'var(--rf-muted)' }} />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div
              className="flex items-center justify-between border-t px-4 py-2 text-[11.5px]"
              style={{
                backgroundColor: 'var(--rf-subtle)',
                borderColor: 'var(--rf-line)',
                color: 'var(--rf-muted)',
              }}
            >
              <span>Showing {Math.min(runs.length, 8)} most recent runs</span>
              <span className="font-mono-num">All timestamps in UTC</span>
            </div>
          </div>
        </section>
      </div>
    </AppShell>
  );
}
