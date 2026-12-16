'use client';

import { use } from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { TraceWaterfallView } from '@/components/trace/trace-waterfall';
import { useRelayFlowStore } from '@/lib/relayflow-store';

export default function RunTracePage({
  params,
}: {
  params: Promise<{ runId: string }>;
}) {
  const { runId } = use(params);
  const { runs } = useRelayFlowStore();
  const run = runs.find((r) => r.id === runId);

  if (!run) {
    return (
      <AppShell breadcrumbs={[{ label: 'Live Runs', href: '/runs' }, { label: runId }]}>
        <div className="p-8">
          <h1 className="font-mono-num text-[18px] font-semibold">Run {runId} not found</h1>
          <Link href="/runs" className="mt-2 inline-block text-[13px] underline" style={{ color: 'var(--rf-cobalt)' }}>
            ← Back to Live Runs
          </Link>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell breadcrumbs={[{ label: 'Live Runs', href: '/runs' }, { label: run.id }]}>
      <TraceWaterfallView run={run} />
    </AppShell>
  );
}
