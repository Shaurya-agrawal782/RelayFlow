'use client';

import { use } from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/app-shell';
import { WorkflowStudio } from '@/components/dag/workflow-studio';
import { useRelayFlowStore } from '@/lib/relayflow-store';

export default function WorkflowStudioPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const { getWorkflow, backendStatus } = useRelayFlowStore();
  const workflow = getWorkflow(id);

  if (!workflow && backendStatus === 'connecting') {
    return (
      <AppShell breadcrumbs={[{ label: 'Workflows', href: '/workflows' }, { label: id }]}>
        <div className="p-8 text-[13px]" style={{ color: 'var(--rf-secondary)' }}>
          Loading workflow...
        </div>
      </AppShell>
    );
  }

  if (!workflow) {
    return (
      <AppShell breadcrumbs={[{ label: 'Workflows', href: '/workflows' }, { label: 'Not Found' }]}>
        <div className="p-8">
          <h1 className="text-[18px] font-semibold">Workflow not found</h1>
          <Link href="/workflows" className="mt-2 inline-block text-[13px] underline">
            Back to Workflows
          </Link>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell
      breadcrumbs={[
        { label: 'Workflows', href: '/workflows' },
        { label: workflow.slug },
      ]}
    >
      <WorkflowStudio key={workflow.id} workflow={workflow} />
    </AppShell>
  );
}
