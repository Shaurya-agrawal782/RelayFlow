'use client';

import { useCallback, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  addEdge,
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
} from '@xyflow/react';
import {
  ArrowRight,
  Braces,
  Check,
  Clock,
  GitFork,
  Globe,
  Play,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { validateWorkflowDag, type WorkflowNodeType } from '@relayflow/shared';
import { StatusBadge } from '@/components/ui/status-badge';
import { DEFAULT_API_BASE_URL } from '@/lib/api-client';
import { useRelayFlowStore } from '@/lib/relayflow-store';
import type { WorkflowRecord } from '@/lib/seed-data';
import { DagNodeCard, type DagFlowNode } from './dag-node';

const NODE_TYPES = {
  relayNode: DagNodeCard,
};

const PALETTE_ITEMS: {
  type: WorkflowNodeType;
  title: string;
  subtitle: string;
  Icon: typeof Zap;
}[] = [
  { type: 'TRIGGER', title: 'Trigger', subtitle: 'Receive a webhook', Icon: Zap },
  { type: 'HTTP', title: 'HTTP', subtitle: 'Call an endpoint', Icon: Globe },
  { type: 'TRANSFORM', title: 'Transform', subtitle: 'Map event fields', Icon: Braces },
  { type: 'DELAY', title: 'Delay', subtitle: 'Wait before continuing', Icon: Clock },
  { type: 'BRANCH', title: 'Branch', subtitle: 'Route by condition', Icon: GitFork },
];

function summarizeNodeConfig(type: WorkflowNodeType, config: Record<string, unknown>): string {
  switch (type) {
    case 'TRIGGER':
      return String(config.path ?? 'POST /hooks/events');
    case 'TRANSFORM':
      return String(config.mapping ?? 'Map JSON fields');
    case 'DELAY':
      return `Wait ${String(config.delayMs ?? 500)} ms · Backoff`;
    case 'BRANCH':
      return `If ${String(config.expression ?? 'status == 200')}`;
    case 'HTTP':
    default: {
      const method = String(config.method ?? 'POST');
      const rps = String(config.rateLimitRps ?? 20);
      const retries = Number(config.maxRetries ?? 3);
      return `${method} · ${rps} rps · ${retries} ${retries === 1 ? 'retry' : 'retries'}`;
    }
  }
}

export function WorkflowStudio({ workflow }: { workflow: WorkflowRecord }) {
  const router = useRouter();
  const { saveWorkflow, triggerTestRun } = useRelayFlowStore();

  const initialFlowNodes: DagFlowNode[] = useMemo(
    () =>
      workflow.nodes.map((n, index) => ({
        id: n.id,
        type: 'relayNode',
        position: n.position,
        data: {
          label: n.label,
          nodeType: n.type,
          orderIndex: index,
          summary: summarizeNodeConfig(n.type, n.config),
          config: n.config,
        },
      })),
    [workflow.nodes],
  );

  const initialFlowEdges: Edge[] = useMemo(
    () =>
      workflow.edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        label: e.condition ?? undefined,
        markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: '#71717A' },
        style: { stroke: '#71717A', strokeWidth: 1.5 },
        labelStyle: { fontSize: 11, fontFamily: 'var(--rf-font-mono)', fill: '#52525B' },
      })),
    [workflow.edges],
  );

  const [nodes, setNodes, onNodesChange] = useNodesState<DagFlowNode>(initialFlowNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialFlowEdges);
  const [selectedNodeId, setSelectedNodeId] = useState<string>(
    workflow.nodes[2]?.id ?? workflow.nodes[0]?.id ?? '',
  );
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isDispatching, setIsDispatching] = useState(false);
  const [showTriggerDrawer, setShowTriggerDrawer] = useState(false);
  const [testPayloadText, setTestPayloadText] = useState(
    JSON.stringify(
      {
        event: 'order.created',
        order_id: 'ord_10499',
        currency: 'USD',
        total: 14900,
      },
      null,
      2,
    ),
  );
  const [testIdemKey, setTestIdemKey] = useState(
    `idem_${Math.random().toString(36).slice(2, 10)}`,
  );
  const [payloadError, setPayloadError] = useState<string | null>(null);

  const dagValidation = useMemo(() => {
    const simpleNodes = nodes.map((n) => ({ id: n.id, type: n.data.nodeType }));
    const simpleEdges = edges.map((e) => ({ id: e.id, source: e.source, target: e.target }));
    return validateWorkflowDag(simpleNodes, simpleEdges);
  }, [nodes, edges]);

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) ?? nodes[0],
    [nodes, selectedNodeId],
  );

  const selectedEdge = useMemo(
    () => (selectedEdgeId ? edges.find((e) => e.id === selectedEdgeId) ?? null : null),
    [edges, selectedEdgeId],
  );

  const styledEdges = useMemo(
    () =>
      edges.map((e) => {
        const isHighlighted =
          e.id === selectedEdgeId || (selectedEdgeId === null && e.target === selectedNodeId);
        const stroke = isHighlighted ? '#2563EB' : '#71717A';
        return {
          ...e,
          markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: stroke },
          style: { stroke, strokeWidth: isHighlighted ? 2 : 1.5 },
        };
      }),
    [edges, selectedEdgeId, selectedNodeId],
  );

  const onConnect = useCallback(
    (connection: Connection) => {
      setEdges((eds) =>
        addEdge(
          {
            ...connection,
            id: `e_${Date.now()}`,
            markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: '#2563EB' },
            style: { stroke: '#2563EB', strokeWidth: 1.5 },
          },
          eds,
        ),
      );
    },
    [setEdges],
  );

  const handleAddNode = (nodeType: WorkflowNodeType) => {
    const nextIdx = nodes.length + 1;
    const newId = `node_${String(nextIdx).padStart(2, '0')}`;
    const defaultConfigs: Record<WorkflowNodeType, Record<string, unknown>> = {
      TRIGGER: { path: 'POST /hooks/custom' },
      HTTP: {
        url: `${DEFAULT_API_BASE_URL}/v1/mock-sink/healthy`,
        method: 'POST',
        timeoutMs: 3000,
        contentType: 'application/json',
        rateLimitRps: 20,
        maxRetries: 3,
        backoffStrategy: 'Exponential + jitter',
        signHmac: true,
      },
      TRANSFORM: { mapping: 'Normalize JSON fields', template: '{}' },
      DELAY: { delayMs: 1000 },
      BRANCH: { expression: 'status == 200' },
    };

    const titles: Record<WorkflowNodeType, string> = {
      TRIGGER: 'Webhook trigger',
      HTTP: 'HTTP webhook',
      TRANSFORM: 'Transform payload',
      DELAY: 'Wait delay',
      BRANCH: 'Condition branch',
    };

    const lastNode = nodes[nodes.length - 1];
    const newNode: DagFlowNode = {
      id: newId,
      type: 'relayNode',
      position: {
        x: lastNode ? lastNode.position.x : 220,
        y: lastNode ? lastNode.position.y + 135 : 80,
      },
      data: {
        label: titles[nodeType],
        nodeType,
        orderIndex: nodes.length,
        summary: summarizeNodeConfig(nodeType, defaultConfigs[nodeType]),
        config: defaultConfigs[nodeType],
      },
    };

    setNodes((nds) => [...nds, newNode]);
    setSelectedNodeId(newId);
  };

  const updateSelectedNode = (patch: {
    label?: string;
    configPatch?: Record<string, unknown>;
  }) => {
    if (!selectedNode) return;
    setNodes((nds) =>
      nds.map((n) => {
        if (n.id !== selectedNode.id) return n;
        const nextConfig = patch.configPatch
          ? { ...n.data.config, ...patch.configPatch }
          : n.data.config;
        const nextLabel = patch.label ?? n.data.label;
        return {
          ...n,
          data: {
            ...n.data,
            label: nextLabel,
            config: nextConfig,
            summary: summarizeNodeConfig(n.data.nodeType, nextConfig),
          },
        };
      }),
    );
  };

  const handleDeleteSelectedNode = () => {
    if (!selectedNode || selectedNode.data.nodeType === 'TRIGGER') return;
    const remaining = nodes.filter((n) => n.id !== selectedNode.id);
    setNodes(remaining);
    setEdges((eds) =>
      eds.filter((e) => e.source !== selectedNode.id && e.target !== selectedNode.id),
    );
    setSelectedNodeId(remaining[0]?.id ?? '');
  };

  const handleSave = async () => {
    if (!dagValidation.valid || isSaving) return;
    setIsSaving(true);
    setSaveError(null);
    try {
      const result = await saveWorkflow({
        ...workflow,
        nodes: nodes.map((n) => ({
          id: n.id,
          type: n.data.nodeType,
          label: n.data.label,
          position: n.position,
          config: n.data.config,
        })),
        edges: edges.map((e) => ({
          id: e.id,
          source: e.source,
          target: e.target,
          condition: typeof e.label === 'string' ? e.label : undefined,
        })),
      });
      if (!result.ok) {
        setSaveError(result.error ?? 'Failed to save workflow.');
        return;
      }
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
    } finally {
      setIsSaving(false);
    }
  };

  const handleDispatchTestRun = async () => {
    if (isDispatching) return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(testPayloadText) as Record<string, unknown>;
    } catch {
      setPayloadError('Invalid JSON payload. Fix syntax before dispatching.');
      return;
    }
    setPayloadError(null);
    setIsDispatching(true);
    try {
      const run = await triggerTestRun(
        workflow.id,
        parsed,
        testIdemKey.trim() || `idem_${Date.now()}`,
      );
      setShowTriggerDrawer(false);
      router.push(`/runs/${run.id}`);
    } catch (err) {
      setPayloadError(
        err instanceof Error ? err.message : 'Failed to dispatch test event.',
      );
    } finally {
      setIsDispatching(false);
    }
  };

  return (
    <div className="flex h-[calc(100vh-48px)] flex-col">
      {/* Workflow Header Bar */}
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-4 border-b px-6 py-3.5"
        style={{
          backgroundColor: 'var(--rf-surface)',
          borderColor: 'var(--rf-line)',
        }}
      >
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="font-mono-num text-[20px] font-semibold tracking-tight">
              {workflow.slug}
            </h1>
            <StatusBadge status={workflow.isActive ? 'PUBLISHED' : 'PAUSED'} />
          </div>
          <p className="mt-0.5 text-[12.5px]" style={{ color: 'var(--rf-secondary)' }}>
            {workflow.description}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <span className="font-mono-num text-[12px]" style={{ color: 'var(--rf-muted)' }}>
            v{workflow.version}
          </span>
          <Link
            href="/runs"
            className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border px-3 text-[12.5px] font-medium"
            style={{
              backgroundColor: 'var(--rf-surface)',
              borderColor: 'var(--rf-line)',
              color: 'var(--rf-ink)',
            }}
          >
            <span>View runs</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={!dagValidation.valid || isSaving}
            className="inline-flex h-8 items-center gap-1.5 rounded-[6px] px-3.5 text-[12.5px] font-semibold text-white transition-opacity disabled:opacity-45"
            style={{ backgroundColor: 'var(--rf-cobalt)' }}
          >
            {savedNotice ? (
              <>
                <Check className="h-3.5 w-3.5" />
                <span>Saved</span>
              </>
            ) : (
              <span>{isSaving ? 'Saving...' : 'Save workflow'}</span>
            )}
          </button>
        </div>
      </div>

      {saveError && (
        <div
          className="border-b px-6 py-2 text-[12px]"
          style={{
            backgroundColor: 'var(--rf-red-bg)',
            borderColor: 'var(--rf-red-border)',
            color: 'var(--rf-red-text)',
          }}
        >
          Save blocked: {saveError}
        </div>
      )}

      {/* 3-Pane Studio */}
      <div className="flex min-h-0 flex-1">
        {/* Left 200px Node Palette */}
        <aside
          className="flex w-[200px] shrink-0 flex-col border-r p-3.5"
          style={{
            backgroundColor: 'var(--rf-surface)',
            borderColor: 'var(--rf-line)',
          }}
        >
          <div className="text-[13px] font-semibold" style={{ color: 'var(--rf-ink)' }}>
            Node palette
          </div>
          <div className="mt-0.5 mb-3 text-[11.5px]" style={{ color: 'var(--rf-muted)' }}>
            Click to add step
          </div>

          <div className="flex flex-col gap-2">
            {PALETTE_ITEMS.map(({ type, title, subtitle, Icon }) => (
              <button
                key={type}
                type="button"
                onClick={() => handleAddNode(type)}
                className="flex items-start gap-2.5 rounded-[6px] border px-2.5 py-2 text-left transition-colors hover:border-[var(--rf-strong)]"
                style={{
                  backgroundColor: 'var(--rf-surface)',
                  borderColor: 'var(--rf-line)',
                }}
              >
                <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: 'var(--rf-secondary)' }} />
                <div className="min-w-0">
                  <div className="text-[12.5px] font-semibold leading-tight" style={{ color: 'var(--rf-ink)' }}>
                    {title}
                  </div>
                  <div className="mt-0.5 text-[11px] leading-tight" style={{ color: 'var(--rf-muted)' }}>
                    {subtitle}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </aside>

        {/* Center Editable DAG Canvas */}
        <div className="relative min-w-0 flex-1" style={{ backgroundColor: 'var(--rf-canvas)' }}>
          {/* Top Floating Graph Metadata & Kahn Cycle Validation Pills */}
          <div className="pointer-events-none absolute top-4 left-4 z-10 flex flex-wrap items-center gap-2">
            <div
              className="font-mono-num rounded-[6px] border px-2.5 py-1 text-[11.5px]"
              style={{
                backgroundColor: 'var(--rf-surface)',
                borderColor: 'var(--rf-line)',
                color: 'var(--rf-secondary)',
              }}
            >
              {nodes.length} nodes &nbsp;/&nbsp; {edges.length} edges
            </div>

            {dagValidation.valid ? (
              <StatusBadge
                status="CLOSED"
                labelOverride="DAG Valid · 0 cycles (Kahn)"
              />
            ) : (
              <StatusBadge
                status="OPEN"
                labelOverride={dagValidation.errors[0] ?? 'Cycle detected'}
              />
            )}
          </div>

          <ReactFlow
            nodes={nodes}
            edges={styledEdges}
            nodeTypes={NODE_TYPES}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={(_evt, node) => {
              setSelectedEdgeId(null);
              setSelectedNodeId(node.id);
            }}
            onEdgeClick={(_evt, edge) => {
              setSelectedEdgeId(edge.id);
            }}
            fitView
            fitViewOptions={{ padding: 0.22 }}
            deleteKeyCode={['Backspace', 'Delete']}
          >
            <Background
              variant={BackgroundVariant.Dots}
              gap={16}
              size={1}
              color="var(--rf-grid-dot)"
            />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>

        {/* Right 340px Inspector */}
        <aside
          className="flex w-[340px] shrink-0 flex-col justify-between overflow-y-auto border-l p-4"
          style={{
            backgroundColor: 'var(--rf-surface)',
            borderColor: 'var(--rf-line)',
          }}
        >
          {selectedEdge ? (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[11.5px] font-medium" style={{ color: 'var(--rf-muted)' }}>
                    Edge Inspector
                  </div>
                  <div className="font-mono-num mt-0.5 text-[11px]" style={{ color: 'var(--rf-muted)' }}>
                    {selectedEdge.source} → {selectedEdge.target}
                  </div>
                  <h2 className="mt-1 text-[16px] font-semibold tracking-tight">
                    Transition Rule
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEdges((eds) => eds.filter((e) => e.id !== selectedEdge.id));
                    setSelectedEdgeId(null);
                  }}
                  title="Delete edge"
                  className="rounded-[6px] border p-1.5"
                  style={{ borderColor: 'var(--rf-line)', color: 'var(--rf-red-text)' }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              <div>
                <label className="mb-1 block text-[11.5px] font-medium" style={{ color: 'var(--rf-secondary)' }}>
                  Condition expression (optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. status == 200"
                  value={typeof selectedEdge.label === 'string' ? selectedEdge.label : ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    setEdges((eds) =>
                      eds.map((ed) =>
                        ed.id === selectedEdge.id ? { ...ed, label: val || undefined } : ed,
                      ),
                    );
                  }}
                  className="font-mono-num h-8 w-full rounded-[6px] border px-2.5 text-[12px] outline-none"
                  style={{
                    backgroundColor: 'var(--rf-subtle)',
                    borderColor: 'var(--rf-line)',
                    color: 'var(--rf-ink)',
                  }}
                />
                <p className="mt-1.5 text-[11px]" style={{ color: 'var(--rf-muted)' }}>
                  Evaluated safely before enqueueing downstream node. Leave blank for unconditional edge.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedEdgeId(null)}
                className="h-8 rounded-[6px] border px-3 text-[12px] font-medium"
                style={{ borderColor: 'var(--rf-line)', color: 'var(--rf-secondary)' }}
              >
                ← Back to Node Inspector
              </button>
            </div>
          ) : selectedNode ? (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[11.5px] font-medium" style={{ color: 'var(--rf-muted)' }}>
                    Inspector
                  </div>
                  <div className="font-mono-num mt-0.5 text-[11px]" style={{ color: 'var(--rf-muted)' }}>
                    {selectedNode.id} / {selectedNode.data.nodeType}
                  </div>
                  <h2 className="mt-1 text-[16px] font-semibold tracking-tight">
                    {selectedNode.data.label}
                  </h2>
                </div>
                {selectedNode.data.nodeType !== 'TRIGGER' && (
                  <button
                    type="button"
                    onClick={handleDeleteSelectedNode}
                    title="Remove node"
                    className="rounded-[6px] border p-1.5"
                    style={{
                      borderColor: 'var(--rf-line)',
                      color: 'var(--rf-red-text)',
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {/* Label Field */}
              <div>
                <label className="mb-1 block text-[11.5px] font-medium" style={{ color: 'var(--rf-secondary)' }}>
                  Step label
                </label>
                <input
                  type="text"
                  value={selectedNode.data.label}
                  onChange={(e) => updateSelectedNode({ label: e.target.value })}
                  className="h-8 w-full rounded-[6px] border px-2.5 text-[12.5px] outline-none"
                  style={{
                    backgroundColor: 'var(--rf-subtle)',
                    borderColor: 'var(--rf-line)',
                    color: 'var(--rf-ink)',
                  }}
                />
              </div>

              {selectedNode.data.nodeType === 'HTTP' && (
                <>
                  <div
                    className="border-t pt-3 text-[12px] font-semibold"
                    style={{ borderColor: 'var(--rf-line)', color: 'var(--rf-ink)' }}
                  >
                    Request
                  </div>
                  <div>
                    <label className="mb-1 block text-[11.5px]" style={{ color: 'var(--rf-secondary)' }}>
                      Destination URL
                    </label>
                    <input
                      type="text"
                      value={String(selectedNode.data.config.url ?? '')}
                      onChange={(e) => updateSelectedNode({ configPatch: { url: e.target.value } })}
                      className="font-mono-num h-8 w-full rounded-[6px] border px-2.5 text-[12px] outline-none"
                      style={{
                        backgroundColor: 'var(--rf-subtle)',
                        borderColor: 'var(--rf-line)',
                        color: 'var(--rf-ink)',
                      }}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="mb-1 block text-[11.5px]" style={{ color: 'var(--rf-secondary)' }}>
                        Method
                      </label>
                      <select
                        value={String(selectedNode.data.config.method ?? 'POST')}
                        onChange={(e) => updateSelectedNode({ configPatch: { method: e.target.value } })}
                        className="font-mono-num h-8 w-full rounded-[6px] border px-2 text-[12px] outline-none"
                        style={{
                          backgroundColor: 'var(--rf-subtle)',
                          borderColor: 'var(--rf-line)',
                          color: 'var(--rf-ink)',
                        }}
                      >
                        <option value="POST">POST</option>
                        <option value="PUT">PUT</option>
                        <option value="PATCH">PATCH</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11.5px]" style={{ color: 'var(--rf-secondary)' }}>
                        Timeout (ms)
                      </label>
                      <input
                        type="number"
                        value={Number(selectedNode.data.config.timeoutMs ?? 3000)}
                        onChange={(e) =>
                          updateSelectedNode({ configPatch: { timeoutMs: Number(e.target.value) } })
                        }
                        className="font-mono-num h-8 w-full rounded-[6px] border px-2.5 text-[12px] outline-none"
                        style={{
                          backgroundColor: 'var(--rf-subtle)',
                          borderColor: 'var(--rf-line)',
                          color: 'var(--rf-ink)',
                        }}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11.5px]" style={{ color: 'var(--rf-secondary)' }}>
                      Content type
                    </label>
                    <input
                      type="text"
                      value={String(selectedNode.data.config.contentType ?? 'application/json')}
                      onChange={(e) =>
                        updateSelectedNode({ configPatch: { contentType: e.target.value } })
                      }
                      className="font-mono-num h-8 w-full rounded-[6px] border px-2.5 text-[12px] outline-none"
                      style={{
                        backgroundColor: 'var(--rf-subtle)',
                        borderColor: 'var(--rf-line)',
                        color: 'var(--rf-ink)',
                      }}
                    />
                  </div>

                  <div
                    className="border-t pt-3 text-[12px] font-semibold"
                    style={{ borderColor: 'var(--rf-line)', color: 'var(--rf-ink)' }}
                  >
                    Delivery policy
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="mb-1 block text-[11.5px]" style={{ color: 'var(--rf-secondary)' }}>
                        Rate limit (rps)
                      </label>
                      <input
                        type="number"
                        value={Number(selectedNode.data.config.rateLimitRps ?? 25)}
                        onChange={(e) =>
                          updateSelectedNode({
                            configPatch: { rateLimitRps: Number(e.target.value) },
                          })
                        }
                        className="font-mono-num h-8 w-full rounded-[6px] border px-2.5 text-[12px] outline-none"
                        style={{
                          backgroundColor: 'var(--rf-subtle)',
                          borderColor: 'var(--rf-line)',
                          color: 'var(--rf-ink)',
                        }}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11.5px]" style={{ color: 'var(--rf-secondary)' }}>
                        Max retries
                      </label>
                      <input
                        type="number"
                        value={Number(selectedNode.data.config.maxRetries ?? 3)}
                        onChange={(e) =>
                          updateSelectedNode({
                            configPatch: { maxRetries: Number(e.target.value) },
                          })
                        }
                        className="font-mono-num h-8 w-full rounded-[6px] border px-2.5 text-[12px] outline-none"
                        style={{
                          backgroundColor: 'var(--rf-subtle)',
                          borderColor: 'var(--rf-line)',
                          color: 'var(--rf-ink)',
                        }}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11.5px]" style={{ color: 'var(--rf-secondary)' }}>
                      Backoff strategy
                    </label>
                    <select
                      value={String(selectedNode.data.config.backoffStrategy ?? 'Exponential + jitter')}
                      onChange={(e) =>
                        updateSelectedNode({ configPatch: { backoffStrategy: e.target.value } })
                      }
                      className="font-mono-num h-8 w-full rounded-[6px] border px-2 text-[12px] outline-none"
                      style={{
                        backgroundColor: 'var(--rf-subtle)',
                        borderColor: 'var(--rf-line)',
                        color: 'var(--rf-ink)',
                      }}
                    >
                      <option value="Exponential + jitter">Exponential + jitter</option>
                      <option value="Linear backoff">Linear backoff</option>
                      <option value="Fixed delay">Fixed delay</option>
                    </select>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <div>
                      <div className="text-[12px] font-medium" style={{ color: 'var(--rf-ink)' }}>
                        Sign requests with HMAC
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--rf-muted)' }}>
                        Adds X-RelayFlow-Sig header
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        updateSelectedNode({
                          configPatch: { signHmac: !selectedNode.data.config.signHmac },
                        })
                      }
                      className="flex h-5 w-9 items-center rounded-full p-0.5 transition-colors"
                      style={{
                        backgroundColor: selectedNode.data.config.signHmac
                          ? 'var(--rf-cobalt)'
                          : 'var(--rf-strong)',
                      }}
                    >
                      <span
                        className="h-4 w-4 rounded-full bg-white transition-transform"
                        style={{
                          transform: selectedNode.data.config.signHmac
                            ? 'translateX(16px)'
                            : 'translateX(0px)',
                        }}
                      />
                    </button>
                  </div>
                </>
              )}

              {selectedNode.data.nodeType === 'TRIGGER' && (
                <div>
                  <label className="mb-1 block text-[11.5px]" style={{ color: 'var(--rf-secondary)' }}>
                    Ingest route
                  </label>
                  <input
                    type="text"
                    value={String(selectedNode.data.config.path ?? 'POST /hooks/orders')}
                    onChange={(e) => updateSelectedNode({ configPatch: { path: e.target.value } })}
                    className="font-mono-num h-8 w-full rounded-[6px] border px-2.5 text-[12px]"
                    style={{
                      backgroundColor: 'var(--rf-subtle)',
                      borderColor: 'var(--rf-line)',
                      color: 'var(--rf-ink)',
                    }}
                  />
                </div>
              )}

              {selectedNode.data.nodeType === 'TRANSFORM' && (
                <div>
                  <label className="mb-1 block text-[11.5px]" style={{ color: 'var(--rf-secondary)' }}>
                    Mapping summary
                  </label>
                  <input
                    type="text"
                    value={String(selectedNode.data.config.mapping ?? 'Map 6 fields · JSON')}
                    onChange={(e) =>
                      updateSelectedNode({ configPatch: { mapping: e.target.value } })
                    }
                    className="font-mono-num h-8 w-full rounded-[6px] border px-2.5 text-[12px]"
                    style={{
                      backgroundColor: 'var(--rf-subtle)',
                      borderColor: 'var(--rf-line)',
                      color: 'var(--rf-ink)',
                    }}
                  />
                </div>
              )}

              {selectedNode.data.nodeType === 'DELAY' && (
                <div>
                  <label className="mb-1 block text-[11.5px]" style={{ color: 'var(--rf-secondary)' }}>
                    Delay duration (ms)
                  </label>
                  <input
                    type="number"
                    value={Number(selectedNode.data.config.delayMs ?? 500)}
                    onChange={(e) =>
                      updateSelectedNode({ configPatch: { delayMs: Number(e.target.value) } })
                    }
                    className="font-mono-num h-8 w-full rounded-[6px] border px-2.5 text-[12px]"
                    style={{
                      backgroundColor: 'var(--rf-subtle)',
                      borderColor: 'var(--rf-line)',
                      color: 'var(--rf-ink)',
                    }}
                  />
                </div>
              )}

              {selectedNode.data.nodeType === 'BRANCH' && (
                <div>
                  <label className="mb-1 block text-[11.5px]" style={{ color: 'var(--rf-secondary)' }}>
                    Condition expression
                  </label>
                  <input
                    type="text"
                    value={String(selectedNode.data.config.expression ?? 'status == 200')}
                    onChange={(e) =>
                      updateSelectedNode({ configPatch: { expression: e.target.value } })
                    }
                    className="font-mono-num h-8 w-full rounded-[6px] border px-2.5 text-[12px]"
                    style={{
                      backgroundColor: 'var(--rf-subtle)',
                      borderColor: 'var(--rf-line)',
                      color: 'var(--rf-ink)',
                    }}
                  />
                </div>
              )}
            </div>
          ) : null}

          <div className="mt-6 border-t pt-4" style={{ borderColor: 'var(--rf-line)' }}>
            <button
              type="button"
              onClick={() => setShowTriggerDrawer(true)}
              className="flex h-9 w-full items-center justify-center gap-2 rounded-[6px] text-[13px] font-semibold text-white"
              style={{ backgroundColor: 'var(--rf-cobalt)' }}
            >
              <Play className="h-3.5 w-3.5" />
              <span>Test Trigger</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <p className="mt-2 text-[11px]" style={{ color: 'var(--rf-muted)' }}>
              Dispatches a sample run and opens the live execution trace.
            </p>
          </div>
        </aside>
      </div>

      {/* Inline Test Trigger Modal Drawer */}
      {showTriggerDrawer && (
        <div className="fixed inset-0 z-50 flex items-center justify-end bg-black/30">
          <div
            className="flex h-full w-full max-w-[420px] flex-col justify-between border-l p-5"
            style={{
              backgroundColor: 'var(--rf-surface)',
              borderColor: 'var(--rf-line)',
            }}
          >
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-[15px] font-semibold">Dispatch Test Event</h3>
                  <p className="font-mono-num text-[11.5px]" style={{ color: 'var(--rf-muted)' }}>
                    POST /v1/ingest/{workflow.slug}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowTriggerDrawer(false)}
                  className="rounded-[6px] border p-1"
                  style={{ borderColor: 'var(--rf-line)' }}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div>
                <label className="mb-1 block text-[11.5px] font-medium" style={{ color: 'var(--rf-secondary)' }}>
                  Idempotency-Key
                </label>
                <input
                  type="text"
                  value={testIdemKey}
                  onChange={(e) => setTestIdemKey(e.target.value)}
                  className="font-mono-num h-8 w-full rounded-[6px] border px-2.5 text-[12px]"
                  style={{
                    backgroundColor: 'var(--rf-subtle)',
                    borderColor: 'var(--rf-line)',
                    color: 'var(--rf-ink)',
                  }}
                />
              </div>

              <div>
                <label className="mb-1 block text-[11.5px] font-medium" style={{ color: 'var(--rf-secondary)' }}>
                  Event JSON Payload
                </label>
                <textarea
                  rows={10}
                  value={testPayloadText}
                  onChange={(e) => setTestPayloadText(e.target.value)}
                  className="font-mono-num w-full rounded-[6px] border p-3 text-[12px] outline-none"
                  style={{
                    backgroundColor: 'var(--rf-subtle)',
                    borderColor: 'var(--rf-line)',
                    color: 'var(--rf-ink)',
                  }}
                />
                {payloadError && (
                  <p className="mt-1 text-[11.5px]" style={{ color: 'var(--rf-red-text)' }}>
                    {payloadError}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t pt-4" style={{ borderColor: 'var(--rf-line)' }}>
              <button
                type="button"
                onClick={() => setShowTriggerDrawer(false)}
                className="h-8 rounded-[6px] border px-3 text-[12.5px] font-medium"
                style={{ borderColor: 'var(--rf-line)', color: 'var(--rf-secondary)' }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleDispatchTestRun()}
                disabled={isDispatching}
                className="h-8 rounded-[6px] px-4 text-[12.5px] font-semibold text-white disabled:opacity-50"
                style={{ backgroundColor: 'var(--rf-cobalt)' }}
              >
                {isDispatching ? 'Sending...' : 'Send Event →'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
