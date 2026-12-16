'use client';

import { AppShell } from '@/components/app-shell';
import { StatusBadge } from '@/components/ui/status-badge';

export default function DlqPlaceholderPage() {
  return (
    <AppShell breadcrumbs={[{ label: 'Workbench', href: '/' }, { label: 'Dead Letter Queue' }]}>
      <div className="mx-auto max-w-[1220px] space-y-3 px-6 py-6">
        <div className="flex items-center gap-3">
          <h1 className="text-[22px] font-semibold tracking-tight">Dead Letter Queue</h1>
          <StatusBadge status="INFO" labelOverride="Phase 2 · M17" />
        </div>
        <p className="text-[13px]" style={{ color: 'var(--rf-secondary)' }}>
          DLQ Diff Editor &amp; 1-Click Partial Replay UI will be built in Phase 2 (`M17`).
        </p>
      </div>
    </AppShell>
  );
}
