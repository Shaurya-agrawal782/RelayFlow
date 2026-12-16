import type { WorkflowEdgeInput, WorkflowNodeInput } from './types.js';

export interface DagValidationResult {
  valid: boolean;
  errors: string[];
  topologicalOrder: string[];
  rootNodeIds: string[];
}

/**
 * Validates a workflow graph using Kahn's topological sort in O(V + E).
 * Ensures no cycles, no self-loops, valid edge endpoints, and a valid entry node.
 */
export function validateWorkflowDag(
  nodes: Pick<WorkflowNodeInput, 'id' | 'type'>[],
  edges: Pick<WorkflowEdgeInput, 'id' | 'source' | 'target'>[],
): DagValidationResult {
  const errors: string[] = [];
  if (nodes.length === 0) {
    return { valid: false, errors: ['Workflow must contain at least 1 node.'], topologicalOrder: [], rootNodeIds: [] };
  }

  const nodeMap = new Map<string, Pick<WorkflowNodeInput, 'id' | 'type'>>();
  const inDegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();

  for (const node of nodes) {
    if (nodeMap.has(node.id)) {
      errors.push(`Duplicate node ID detected: "${node.id}".`);
      continue;
    }
    nodeMap.set(node.id, node);
    inDegree.set(node.id, 0);
    adjacency.set(node.id, []);
  }

  for (const edge of edges) {
    if (!nodeMap.has(edge.source)) {
      errors.push(`Edge "${edge.id}" references missing source node "${edge.source}".`);
      continue;
    }
    if (!nodeMap.has(edge.target)) {
      errors.push(`Edge "${edge.id}" references missing target node "${edge.target}".`);
      continue;
    }
    if (edge.source === edge.target) {
      errors.push(`Self-loop detected on node "${edge.source}".`);
      continue;
    }
    adjacency.get(edge.source)!.push(edge.target);
    inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
  }

  const rootNodeIds: string[] = [];
  const queue: string[] = [];
  for (const [nodeId, deg] of inDegree.entries()) {
    if (deg === 0) {
      rootNodeIds.push(nodeId);
      queue.push(nodeId);
    }
  }

  const topologicalOrder: string[] = [];
  let head = 0;
  while (head < queue.length) {
    const current = queue[head++]!;
    topologicalOrder.push(current);
    for (const neighbor of adjacency.get(current) ?? []) {
      const nextDeg = (inDegree.get(neighbor) ?? 0) - 1;
      inDegree.set(neighbor, nextDeg);
      if (nextDeg === 0) {
        queue.push(neighbor);
      }
    }
  }

  if (topologicalOrder.length !== nodeMap.size) {
    errors.push('Cycle detected: workflow graph must be a Directed Acyclic Graph (DAG).');
  }

  const triggerNodes = nodes.filter((n) => n.type === 'TRIGGER');
  if (triggerNodes.length === 0) {
    errors.push('Workflow must include at least one TRIGGER entry node.');
  }

  return {
    valid: errors.length === 0,
    errors,
    topologicalOrder: errors.length === 0 ? topologicalOrder : [],
    rootNodeIds,
  };
}
