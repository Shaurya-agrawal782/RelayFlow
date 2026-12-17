'use client';

import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { TraceWaterfallView } from '@/components/trace/trace-waterfall';
import { relayFlowApi } from '@/lib/api-client';
import { useRelayFlowStore } from '@/lib/relayflow-store';

export default function RunTracePage({
  params,
}: {
  params: Promise<{ runId: string }>;
}) {
  const { runId } = use(params);
  const { runs, backendStatus, fetchRunTrace } = useRelayFlowStore();
  const [loading, setLoading] = useState(true);
  const run = runs.find((r) => r.id === runId);
  const runStatus = run?.status;
  const spanCount = run?.spans.length ?? 0;

  useEffect(() => {
    let active = true;
    setLoading(true);
    void fetchRunTrace(runId).finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [runId, backendStatus, fetchRunTrace]);

  useEffect(() => {
    if (backendStatus !== 'live') return;
    if ((runStatus === 'SUCCEEDED' || runStatus === 'DEAD_LETTER') && spanCount > 0) {
      return;
    }

    const closeWs = relayFlowApi.openWebSocket(
      `/v1/stream/runs/${encodeURIComponent(runId)}`,
      () => {
        void fetchRunTrace(runId);
      },
    );

    const pollTimer = setInterval(() => {
      void fetchRunTrace(runId);
    }, 1000);

    return () => {
      closeWs();
      clearInterval(pollTimer);
    };
  }, [runId, backendStatus, runStatus, spanCount, fetchRunTrace]);

  if (!run && loading) {
    return (
      <AppShell breadcrumbs={[{ label: 'Live Runs', href: '/runs' }, { label: runId }]}>
        <div className="p-8 text-[13px]" style={{ color: 'var(--rf-secondary)' }}>
          Loading execution trace for <span className="font-mono-num">{runId}</span>...
        </div>
      </AppShell>
    );
  }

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
