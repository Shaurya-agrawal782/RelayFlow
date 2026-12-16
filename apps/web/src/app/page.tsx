import { WORKFLOW_NODE_TYPES } from '@relayflow/shared';

export default function HomePage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center p-8">
      <h1 className="text-3xl font-bold tracking-tight">RelayFlow</h1>
      <p className="mt-2 text-slate-400">
        Distributed Webhook &amp; DAG Workflow Execution Engine · Supported Nodes:{' '}
        {WORKFLOW_NODE_TYPES.join(', ')}
      </p>
    </main>
  );
}
