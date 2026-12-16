'use client';

import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { Braces, Clock, GitFork, Globe, Zap } from 'lucide-react';
import type { WorkflowNodeType } from '@relayflow/shared';

export interface DagNodeData extends Record<string, unknown> {
  label: string;
  nodeType: WorkflowNodeType;
  orderIndex: number;
  summary: string;
  config: Record<string, unknown>;
}

export type DagFlowNode = Node<DagNodeData, 'relayNode'>;

const NODE_META: Record<
  WorkflowNodeType,
  { accent: string; Icon: typeof Zap }
> = {
  TRIGGER: { accent: 'var(--rf-muted)', Icon: Zap },
  TRANSFORM: { accent: 'var(--rf-green)', Icon: Braces },
  HTTP: { accent: 'var(--rf-cobalt)', Icon: Globe },
  DELAY: { accent: 'var(--rf-amber)', Icon: Clock },
  BRANCH: { accent: 'var(--rf-amber)', Icon: GitFork },
};

export function DagNodeCard({ id, data, selected }: NodeProps<DagFlowNode>) {
  const { accent, Icon } = NODE_META[data.nodeType] ?? NODE_META.HTTP;
  const orderLabel = String(data.orderIndex + 1).padStart(2, '0');

  return (
    <div
      className="relative w-[248px] overflow-hidden rounded-[8px] border px-4 py-2.5 transition-colors"
      style={{
        backgroundColor: 'var(--rf-surface)',
        borderColor: selected ? 'var(--rf-cobalt)' : 'var(--rf-line)',
        borderWidth: selected ? '1.5px' : '1px',
      }}
    >
      {/* Left 4px Semantic Accent Stripe */}
      <div
        className="absolute inset-y-0 left-0 w-1"
        style={{ backgroundColor: accent }}
      />

      {data.nodeType !== 'TRIGGER' && (
        <Handle
          type="target"
          position={Position.Top}
          className="!h-2 !w-2 !border !border-[var(--rf-surface)] !bg-[var(--rf-strong)]"
        />
      )}

      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Icon
            className="h-3.5 w-3.5 shrink-0"
            style={{ color: selected ? 'var(--rf-cobalt)' : 'var(--rf-secondary)' }}
          />
          <span
            className="truncate text-[13px] font-semibold"
            style={{ color: 'var(--rf-ink)' }}
          >
            {data.label}
          </span>
        </div>
        <span
          className="font-mono-num shrink-0 text-[11px]"
          style={{ color: 'var(--rf-muted)' }}
        >
          {orderLabel}
        </span>
      </div>

      <div
        className="font-mono-num mt-1 text-[11px]"
        style={{ color: 'var(--rf-muted)' }}
      >
        {id} &nbsp;/&nbsp; {data.nodeType}
      </div>

      <div
        className="font-mono-num mt-1.5 truncate text-[11.5px]"
        style={{ color: 'var(--rf-secondary)' }}
      >
        {data.summary}
      </div>

      <Handle
        type="source"
        position={Position.Bottom}
        className="!h-2 !w-2 !border !border-[var(--rf-surface)] !bg-[var(--rf-cobalt)]"
      />
    </div>
  );
}
