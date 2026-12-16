'use client';

import { use } from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { StatusBadge } from '@/components/ui/status-badge';
import { useRelayFlowStore } from '@/lib/relayflow-store';

export default function RunTracePlaceholderPage({
  params,
}: {
  params: Promise<{ runId: string }>;
}) {
  const { runId } = use(params);
  const { runs } = useRelayFlowStore();
  const run = runs.find((r) => r.id === runId);

  return (
    <AppShell breadcrumbs={[{ label: 'Live Runs', href: '/runs' }, { label: runId }]}>
      <div className="mx-auto max-w-[1220px] space-y-4 px-6 py-6">
        <div className="flex items-center gap-3">
          <h1 className="font-mono-num text-[22px] font-semibold">{runId}</h1>
          {run && <StatusBadge status={run.status} />}
        </div>
        <p className="text-[13px]" style={{ color: 'var(--rf-secondary)' }}>
          Interactive millisecond Trace Waterfall &amp; Attempt Inspector will be built in Phase 2 (`M15`–`M16`).
        </p>
        <Link href="/" className="text-[13px] underline" style={{ color: 'var(--rf-cobalt)' }}>
          ← Back to Overview
        </Link>
      </div>
    </AppShell>
  );
}
