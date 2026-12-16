'use client';

import { AppShell } from '@/components/app-shell';
import { StatusBadge } from '@/components/ui/status-badge';

export default function SimulatorPlaceholderPage() {
  return (
    <AppShell breadcrumbs={[{ label: 'Workbench', href: '/' }, { label: 'Chaos Simulator' }]}>
      <div className="mx-auto max-w-[1220px] space-y-3 px-6 py-6">
        <div className="flex items-center gap-3">
          <h1 className="text-[22px] font-semibold tracking-tight">Chaos Simulator</h1>
          <StatusBadge status="INFO" labelOverride="Phase 2 · M18" />
        </div>
        <p className="text-[13px]" style={{ color: 'var(--rf-secondary)' }}>
          Interactive Burst &amp; Failure Injection Workbench will be built in Phase 2 (`M18`).
        </p>
      </div>
    </AppShell>
  );
}
