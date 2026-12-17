'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, GitBranch, Plus } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { StatusBadge } from '@/components/ui/status-badge';
import { useRelayFlowStore } from '@/lib/relayflow-store';

export default function WorkflowsPage() {
  const router = useRouter();
  const { workflows, toggleWorkflowActive, createWorkflowFromTemplate } = useRelayFlowStore();
  const [creating, setCreating] = useState(false);

  const handleCreate = async (template: 'fanout' | 'retry' | 'blank') => {
    if (creating) return;
    setCreating(true);
    try {
      const created = await createWorkflowFromTemplate(template);
      router.push(`/workflows/${created.id}`);
    } finally {
      setCreating(false);
    }
  };

  return (
    <AppShell breadcrumbs={[{ label: 'Workbench', href: '/' }, { label: 'Workflows' }]}>
      <div className="mx-auto max-w-[1220px] space-y-6 px-6 py-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Workflows</h1>
            <p className="mt-1 text-[13px]" style={{ color: 'var(--rf-secondary)' }}>
              Author Directed Acyclic Graph (DAG) pipelines with rate limits, retries, and HMAC signing.
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleCreate('blank')}
            className="inline-flex h-9 items-center gap-1.5 rounded-[6px] px-3.5 text-[13px] font-semibold text-white transition-colors"
            style={{ backgroundColor: 'var(--rf-cobalt)' }}
          >
            <Plus className="h-4 w-4" />
            <span>New Workflow</span>
          </button>
        </div>

        {/* Starter Templates */}
        <section className="space-y-2.5">
          <div className="text-[12px] font-semibold uppercase tracking-wider" style={{ color: 'var(--rf-muted)' }}>
            Starter Templates
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {[
              {
                key: 'fanout' as const,
                title: 'Parallel Fan-Out Pipeline',
                desc: '1 trigger fanning out concurrently to CRM + Slack webhook endpoints.',
                meta: '3 nodes · 2 branches',
              },
              {
                key: 'retry' as const,
                title: 'Resilient Retry & Delay Flow',
                desc: 'Delayed dispatch with exponential backoff + full jitter protection.',
                meta: '3 nodes · 4 retries',
              },
              {
                key: 'blank' as const,
                title: 'Blank DAG Canvas',
                desc: 'Start with a single Webhook Trigger node and compose your own graph.',
                meta: '1 entry trigger',
              },
            ].map((tpl) => (
              <button
                key={tpl.key}
                type="button"
                onClick={() => handleCreate(tpl.key)}
                className="flex flex-col justify-between rounded-[8px] border p-4 text-left transition-colors"
                style={{
                  backgroundColor: 'var(--rf-surface)',
                  borderColor: 'var(--rf-line)',
                }}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13.5px] font-semibold" style={{ color: 'var(--rf-ink)' }}>
                      {tpl.title}
                    </span>
                    <GitBranch className="h-4 w-4 shrink-0" style={{ color: 'var(--rf-cobalt)' }} />
                  </div>
                  <p className="mt-1 text-[12px] leading-relaxed" style={{ color: 'var(--rf-secondary)' }}>
                    {tpl.desc}
                  </p>
                </div>
                <div className="mt-3 flex items-center justify-between">
                  <span className="font-mono-num text-[11px]" style={{ color: 'var(--rf-muted)' }}>
                    {tpl.meta}
                  </span>
                  <span className="text-[12px] font-medium" style={{ color: 'var(--rf-cobalt)' }}>
                    Use template →
                  </span>
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* Workflows Table */}
        <section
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
                <th className="px-4 py-2.5">Workflow</th>
                <th className="px-4 py-2.5">Graph</th>
                <th className="px-4 py-2.5">Rate Limit</th>
                <th className="px-4 py-2.5">Version</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5 text-right">Studio</th>
              </tr>
            </thead>
            <tbody>
              {workflows.map((wf) => (
                <tr key={wf.id} className="border-b last:border-b-0" style={{ borderColor: 'var(--rf-line)' }}>
                  <td className="px-4 py-3">
                    <Link
                      href={`/workflows/${wf.id}`}
                      className="font-mono-num text-[13px] font-semibold hover:underline"
                      style={{ color: 'var(--rf-ink)' }}
                    >
                      {wf.slug}
                    </Link>
                    <div className="mt-0.5 text-[12px]" style={{ color: 'var(--rf-secondary)' }}>
                      {wf.name}
                    </div>
                  </td>
                  <td className="font-mono-num px-4 py-3 text-[12px]" style={{ color: 'var(--rf-secondary)' }}>
                    {wf.nodes.length} nodes / {wf.edges.length} edges
                  </td>
                  <td className="font-mono-num px-4 py-3 text-[12px]" style={{ color: 'var(--rf-ink)' }}>
                    {wf.rateLimitRps} rps
                  </td>
                  <td className="font-mono-num px-4 py-3 text-[12px]" style={{ color: 'var(--rf-muted)' }}>
                    v{wf.version}
                  </td>
                  <td className="px-4 py-3">
                    <button type="button" onClick={() => void toggleWorkflowActive(wf.id)} title="Toggle status">
                      <StatusBadge status={wf.isActive ? 'PUBLISHED' : 'PAUSED'} />
                    </button>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/workflows/${wf.id}`}
                      className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border px-2.5 text-[12px] font-medium"
                      style={{
                        backgroundColor: 'var(--rf-subtle)',
                        borderColor: 'var(--rf-line)',
                        color: 'var(--rf-ink)',
                      }}
                    >
                      <span>Open Studio</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </AppShell>
  );
}
