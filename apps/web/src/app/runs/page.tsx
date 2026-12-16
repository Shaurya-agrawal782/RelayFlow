'use client';

import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { StatusBadge } from '@/components/ui/status-badge';
import { useRelayFlowStore } from '@/lib/relayflow-store';

export default function RunsPlaceholderPage() {
  const { runs } = useRelayFlowStore();
  return (
    <AppShell breadcrumbs={[{ label: 'Workbench', href: '/' }, { label: 'Live Runs' }]}>
      <div className="mx-auto max-w-[1220px] space-y-4 px-6 py-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight">Live Runs</h1>
            <p className="mt-1 text-[13px]" style={{ color: 'var(--rf-secondary)' }}>
              Full filter console &amp; real-time Trace Waterfall arrive in Phase 2 (`M14`–`M16`).
            </p>
          </div>
          <StatusBadge status="INFO" labelOverride="Phase 2 Target" />
        </div>
        <div
          className="overflow-hidden rounded-[8px] border"
          style={{ backgroundColor: 'var(--rf-surface)', borderColor: 'var(--rf-line)' }}
        >
          <table className="w-full border-collapse text-left text-[13px]">
            <tbody>
              {runs.map((r) => (
                <tr key={r.id} className="border-b last:border-b-0" style={{ borderColor: 'var(--rf-line)' }}>
                  <td className="font-mono-num px-4 py-2.5 text-[12.5px] font-medium">
                    <Link href={`/runs/${r.id}`} className="underline" style={{ color: 'var(--rf-cobalt)' }}>
                      {r.id}
                    </Link>
                  </td>
                  <td className="font-mono-num px-4 py-2.5 text-[12.5px]">{r.workflowSlug}</td>
                  <td className="px-4 py-2.5">
                    <StatusBadge status={r.status} />
                  </td>
                  <td className="font-mono-num px-4 py-2.5 text-[12.5px]">{r.durationMs} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
