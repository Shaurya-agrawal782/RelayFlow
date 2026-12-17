import { evaluateCondition, type ConditionContext } from './condition.js';
import {
  DAG_REDIS_KEYS,
  type WorkflowEdgeInput,
  type WorkflowNodeInput,
} from './types.js';

export interface RedisPipelineLike {
  del: (...keys: string[]) => unknown;
  srem: (key: string, ...members: string[]) => unknown;
  sadd: (key: string, ...members: string[]) => unknown;
  expire: (key: string, seconds: number) => unknown;
  exec: () => Promise<unknown>;
}

export interface RedisReplayClientLike {
  multi: () => RedisPipelineLike;
  scard: (key: string) => Promise<number>;
}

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

/**
 * Resets Redis DAG tracking strictly from failedNodeId downstream so DLQ partial replay
 * never re-runs already-completed upstream nodes. Returns completed upstream node count.
 */
export async function resetDagStateForPartialReplay(
  redis: RedisReplayClientLike,
  runId: string,
  failedNodeId: string,
  edges: Pick<WorkflowEdgeInput, 'source' | 'target'>[],
): Promise<number> {
  const keys = DAG_REDIS_KEYS.runKeys(runId);
  const reachable = getReachableNodeIds(failedNodeId, edges);
  const reachableSet = new Set(reachable);

  const multi = redis.multi();
  multi.del(keys.failed);
  multi.srem(keys.enqueued, ...reachable);
  multi.srem(keys.resolved, ...reachable);
  multi.srem(keys.executed, ...reachable);
  multi.srem(keys.inflight, ...reachable);

  for (const edge of edges) {
    if (reachableSet.has(edge.source)) {
      multi.srem(keys.takenEdges, `${edge.source}->${edge.target}`);
    }
  }

  multi.sadd(keys.enqueued, failedNodeId);
  multi.sadd(keys.inflight, failedNodeId);
  multi.expire(keys.enqueued, DAG_REDIS_KEYS.ttlSec);
  multi.expire(keys.inflight, DAG_REDIS_KEYS.ttlSec);
  await multi.exec();

  return redis.scard(keys.executed);
}
