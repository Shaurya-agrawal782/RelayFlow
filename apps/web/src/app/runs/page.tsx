'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, Search } from 'lucide-react';
import type { RunStatus } from '@relayflow/shared';
import { AppShell } from '@/components/app-shell';
import { StatusBadge } from '@/components/ui/status-badge';
import { useRelayFlowStore } from '@/lib/relayflow-store';

type StatusFilter = 'ALL' | RunStatus;

const STATUS_FILTERS: StatusFilter[] = [
  'ALL',
  'RUNNING',
  'RETRYING',
  'SUCCEEDED',
  'DEAD_LETTER',
];

export default function LiveRunsPage() {
  const { runs, workflows } = useRelayFlowStore();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [workflowFilter, setWorkflowFilter] = useState<string>('ALL');
  const [query, setQuery] = useState<string>('');

  const filteredRuns = useMemo(() => {
    const q = query.trim().toLowerCase();
    return runs.filter((run) => {
      if (statusFilter !== 'ALL' && run.status !== statusFilter) return false;
      if (workflowFilter !== 'ALL' && run.workflowSlug !== workflowFilter) return false;
      if (
        q &&
        !run.id.toLowerCase().includes(q) &&
        !run.idempotencyKey.toLowerCase().includes(q) &&
        !run.workflowSlug.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [runs, statusFilter, workflowFilter, query]);

  return (
    <AppShell breadcrumbs={[{ label: 'Workbench', href: '/' }, { label: 'Live Runs' }]}>
      <div className="mx-auto max-w-[1220px] space-y-5 px-6 py-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Live Runs</h1>
            <p className="mt-1 text-[13px]" style={{ color: 'var(--rf-secondary)' }}>
              Inspect real-time workflow executions, retries, and idempotent deduplication keys.
            </p>
          </div>
          <span
            className="font-mono-num inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1 text-[12px]"
            style={{
              backgroundColor: 'var(--rf-surface)',
              borderColor: 'var(--rf-line)',
              color: 'var(--rf-secondary)',
            }}
          >
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: 'var(--rf-green)' }} />
            {runs.length} tracked runs
          </span>
        </div>

        {/* Filter Bar */}
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border p-3"
          style={{
            backgroundColor: 'var(--rf-surface)',
            borderColor: 'var(--rf-line)',
          }}
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {STATUS_FILTERS.map((st) => {
              const active = statusFilter === st;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className="font-mono-num h-7 rounded-[6px] border px-2.5 text-[11.5px] font-medium transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--rf-active)' : 'transparent',
                    borderColor: active ? 'var(--rf-cobalt)' : 'var(--rf-line)',
                    color: active ? 'var(--rf-active-text)' : 'var(--rf-secondary)',
                  }}
                >
                  {st}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={workflowFilter}
              onChange={(e) => setWorkflowFilter(e.target.value)}
              className="font-mono-num h-8 rounded-[6px] border px-2.5 text-[12px] outline-none"
              style={{
                backgroundColor: 'var(--rf-subtle)',
                borderColor: 'var(--rf-line)',
                color: 'var(--rf-ink)',
              }}
            >
              <option value="ALL">All workflows</option>
              {workflows.map((wf) => (
                <option key={wf.id} value={wf.slug}>
                  {wf.slug}
                </option>
              ))}
            </select>

            <div
              className="flex h-8 w-64 items-center gap-2 rounded-[6px] border px-2.5"
              style={{
                backgroundColor: 'var(--rf-subtle)',
                borderColor: 'var(--rf-line)',
              }}
            >
              <Search className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--rf-muted)' }} />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search run_id or idem_key..."
                className="font-mono-num w-full bg-transparent text-[12px] outline-none"
                style={{ color: 'var(--rf-ink)' }}
              />
            </div>
          </div>
        </div>

        {/* Runs Table */}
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
                <th className="px-4 py-2.5">Steps</th>
                <th className="px-4 py-2.5">Retries</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Duration</th>
                <th className="px-4 py-2.5">Time (UTC)</th>
                <th className="w-8 px-3 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {filteredRuns.length === 0 ? (
                <tr>
                  <td
                    colSpan={9}
                    className="px-4 py-8 text-center text-[13px]"
                    style={{ color: 'var(--rf-muted)' }}
                  >
                    No workflow runs match the current filter.
                  </td>
                </tr>
              ) : (
                filteredRuns.map((run) => (
                  <tr
                    key={run.id}
                    className="border-b last:border-b-0 transition-colors"
                    style={{ borderColor: 'var(--rf-line)' }}
                  >
                    <td className="px-4 py-2.5">
                      <Link
                        href={`/runs/${run.id}`}
                        className="font-mono-num text-[12.5px] font-medium hover:underline"
                        style={{ color: 'var(--rf-cobalt)' }}
                      >
                        {run.id}
                      </Link>
                    </td>
                    <td className="font-mono-num px-4 py-2.5 text-[12.5px]" style={{ color: 'var(--rf-secondary)' }}>
                      {run.workflowSlug}
                    </td>
                    <td className="font-mono-num px-4 py-2.5 text-[12px]" style={{ color: 'var(--rf-muted)' }}>
                      {run.idempotencyKey}
                    </td>
                    <td className="font-mono-num px-4 py-2.5 text-[12px]" style={{ color: 'var(--rf-ink)' }}>
                      {run.stepsCompleted} / {run.stepsTotal}
                    </td>
                    <td className="font-mono-num px-4 py-2.5 text-[12px]" style={{ color: 'var(--rf-secondary)' }}>
                      {run.retriesUsed} / {run.maxRetries}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusBadge status={run.status} />
                    </td>
                    <td className="font-mono-num px-4 py-2.5 text-[12.5px]" style={{ color: 'var(--rf-ink)' }}>
                      {run.durationMs.toLocaleString()} ms
                    </td>
                    <td className="font-mono-num px-4 py-2.5 text-[12px]" style={{ color: 'var(--rf-muted)' }}>
                      {run.timestampUtc}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <Link href={`/runs/${run.id}`} aria-label={`Inspect ${run.id}`}>
                        <ChevronRight className="h-4 w-4" style={{ color: 'var(--rf-muted)' }} />
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
