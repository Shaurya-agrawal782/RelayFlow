import { evaluateCondition, type ConditionContext } from './condition.js';
import type { WorkflowEdgeInput, WorkflowNodeInput } from './types.js';

/**
 * Returns entry trigger node IDs (roots with zero incoming edges and type TRIGGER).
 */
export function getEntryNodeIds(
  nodes: Pick<WorkflowNodeInput, 'id' | 'type'>[],
  edges: Pick<WorkflowEdgeInput, 'source' | 'target'>[],
): string[] {
  const hasIncoming = new Set<string>(edges.map((e) => e.target));
  const triggerRoots = nodes
    .filter((n) => n.type === 'TRIGGER' && !hasIncoming.has(n.id))
    .map((n) => n.id);
  if (triggerRoots.length > 0) return triggerRoots;
  return nodes.filter((n) => n.type === 'TRIGGER').map((n) => n.id);
}

/**
 * Evaluates outgoing edges from a completed node and returns eligible downstream node IDs.
 */
export function getEligibleNextNodeIds(
  currentNodeId: string,
  edges: Pick<WorkflowEdgeInput, 'source' | 'target' | 'condition'>[],
  context: ConditionContext,
): string[] {
  const nextIds = new Set<string>();
  for (const edge of edges) {
    if (edge.source !== currentNodeId) continue;
    if (evaluateCondition(edge.condition, context)) {
      nextIds.add(edge.target);
    }
  }
  return [...nextIds];
}

/**
 * Computes all reachable node IDs from a starting node (used by DLQ partial replay).
 */
export function getReachableNodeIds(
  startNodeId: string,
  edges: Pick<WorkflowEdgeInput, 'source' | 'target'>[],
): string[] {
  const visited = new Set<string>([startNodeId]);
  const queue: string[] = [startNodeId];
  let head = 0;

  while (head < queue.length) {
    const current = queue[head++]!;
    for (const edge of edges) {
      if (edge.source === current && !visited.has(edge.target)) {
        visited.add(edge.target);
        queue.push(edge.target);
      }
    }
  }

  return [...visited];
}
