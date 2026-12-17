import type { Redis } from 'ioredis';
import {
  DAG_REDIS_KEYS,
  getEligibleNextNodeIds,
  resetDagStateForPartialReplay,
  type ConditionContext,
} from '@relayflow/shared';

export interface DagEdgeDescriptor {
  source: string;
  target: string;
  condition?: string | null;
}

interface RedisWithDagComplete extends Redis {
  completeRelayFlowNode?: (
    inflightKey: string,
    executedKey: string,
    resolvedKey: string,
    failedKey: string,
    nodeKey: string,
  ) => Promise<[number, number, number, number, number]>;
}

const COMPLETE_NODE_LUA = `
redis.call('SREM', KEYS[1], ARGV[1])
local addedExec = redis.call('SADD', KEYS[2], ARGV[1])
redis.call('SADD', KEYS[3], ARGV[1])
local failed = redis.call('EXISTS', KEYS[4])
local remaining = redis.call('SCARD', KEYS[1])
local executedCount = redis.call('SCARD', KEYS[2])
local resolvedCount = redis.call('SCARD', KEYS[3])
redis.call('EXPIRE', KEYS[1], 604800)
redis.call('EXPIRE', KEYS[2], 604800)
redis.call('EXPIRE', KEYS[3], 604800)
return { addedExec, remaining, failed, executedCount, resolvedCount }
`;

const RUN_KEY_TTL_SEC = DAG_REDIS_KEYS.ttlSec;

function keysForRun(runId: string) {
  return DAG_REDIS_KEYS.runKeys(runId);
}

export interface CompleteNodeResult {
  firstExecution: boolean;
  remainingInflight: number;
  runFailed: boolean;
  executedCount: number;
}

/**
 * Coordinates atomic DAG branching, fan-in readiness, completion detection, and replay reset in Redis.
 */
export function createDagTracker(redis: Redis) {
  const typedRedis = redis as RedisWithDagComplete;
  if (typeof typedRedis.completeRelayFlowNode !== 'function') {
    redis.defineCommand('completeRelayFlowNode', {
      numberOfKeys: 4,
      lua: COMPLETE_NODE_LUA,
    });
  }

  return {
    async ensureNodeTracked(runId: string, nodeKey: string): Promise<void> {
      const k = keysForRun(runId);
      await redis
        .multi()
        .sadd(k.enqueued, nodeKey)
        .sadd(k.inflight, nodeKey)
        .expire(k.enqueued, RUN_KEY_TTL_SEC)
        .expire(k.inflight, RUN_KEY_TTL_SEC)
        .exec();
    },

    /**
     * Evaluates outgoing edges from a completed node, resolves skipped paths for fan-in safety,
     * and atomically reserves newly ready child nodes into Redis inflight/enqueued sets.
     */
    async resolveAndReserveChildren(params: {
      runId: string;
      completedNodeKey: string;
      edges: DagEdgeDescriptor[];
      context: ConditionContext;
    }): Promise<string[]> {
      const { runId, completedNodeKey, edges, context } = params;
      const k = keysForRun(runId);

      // Mark current node resolved first so fan-in checks see it as settled
      await redis
        .multi()
        .sadd(k.resolved, completedNodeKey)
        .expire(k.resolved, RUN_KEY_TTL_SEC)
        .exec();

      const eligibleTargets = new Set(getEligibleNextNodeIds(completedNodeKey, edges, context));
      const outgoing = edges.filter((e) => e.source === completedNodeKey);

      if (outgoing.length === 0) {
        return [];
      }

      const takenToRecord: string[] = [];
      for (const edge of outgoing) {
        if (eligibleTargets.has(edge.target)) {
          takenToRecord.push(`${edge.source}->${edge.target}`);
        }
      }
      if (takenToRecord.length > 0) {
        await redis.sadd(k.takenEdges, ...takenToRecord);
        await redis.expire(k.takenEdges, RUN_KEY_TTL_SEC);
      }

      // Build incoming parent lookup for all targets
      const incomingByTarget = new Map<string, string[]>();
      for (const e of edges) {
        const list = incomingByTarget.get(e.target) ?? [];
        list.push(e.source);
        incomingByTarget.set(e.target, list);
      }

      const [resolvedMembers, takenMembers] = await Promise.all([
        redis.smembers(k.resolved),
        redis.smembers(k.takenEdges),
      ]);
      const resolvedSet = new Set(resolvedMembers);
      const takenSet = new Set(takenMembers);

      // Propagate skipped nodes forward so fan-in children are never deadlocked by pruned branches
      const candidateQueue: string[] = outgoing.map((e) => e.target);
      const readyTargets: string[] = [];
      const seenCandidates = new Set<string>();

      let head = 0;
      while (head < candidateQueue.length) {
        const target = candidateQueue[head++]!;
        if (seenCandidates.has(target)) continue;
        seenCandidates.add(target);

        const parents = incomingByTarget.get(target) ?? [];
        const allParentsResolved = parents.every((p) => resolvedSet.has(p));
        if (!allParentsResolved) {
          continue;
        }

        const hasTakenIncoming = parents.some((p) => takenSet.has(`${p}->${target}`));
        if (hasTakenIncoming) {
          readyTargets.push(target);
        } else {
          // Every incoming branch resolved as false/skipped -> mark this child skipped too
          resolvedSet.add(target);
          await redis.sadd(k.resolved, target);
          for (const nextEdge of edges) {
            if (nextEdge.source === target) {
              candidateQueue.push(nextEdge.target);
            }
          }
        }
      }

      if (readyTargets.length === 0) {
        return [];
      }

      const reserved: string[] = [];
      for (const target of readyTargets) {
        const added = await redis.sadd(k.enqueued, target);
        if (added === 1) {
          await redis.sadd(k.inflight, target);
          reserved.push(target);
        }
      }

      await redis
        .multi()
        .expire(k.enqueued, RUN_KEY_TTL_SEC)
        .expire(k.inflight, RUN_KEY_TTL_SEC)
        .exec();

      return reserved;
    },

    async completeNodeAndCheckDone(runId: string, nodeKey: string): Promise<CompleteNodeResult> {
      const k = keysForRun(runId);
      const raw = await typedRedis.completeRelayFlowNode!(
        k.inflight,
        k.executed,
        k.resolved,
        k.failed,
        nodeKey,
      );
      return {
        firstExecution: Number(raw[0]) === 1,
        remainingInflight: Number(raw[1]),
        runFailed: Number(raw[2]) === 1,
        executedCount: Number(raw[3]),
      };
    },

    async markRunDeadLetter(runId: string, nodeKey: string): Promise<void> {
      const k = keysForRun(runId);
      await redis
        .multi()
        .set(k.failed, '1', 'EX', RUN_KEY_TTL_SEC)
        .srem(k.inflight, nodeKey)
        .sadd(k.resolved, nodeKey)
        .expire(k.resolved, RUN_KEY_TTL_SEC)
        .exec();
    },

    /**
     * Resets Redis DAG state from failedNodeKey downstream for strict partial DLQ replay.
     */
    async preparePartialReplay(
      runId: string,
      failedNodeKey: string,
      edges: Pick<DagEdgeDescriptor, 'source' | 'target'>[],
    ): Promise<number> {
      return resetDagStateForPartialReplay(redis, runId, failedNodeKey, edges);
    },
  };
}

export type DagTracker = ReturnType<typeof createDagTracker>;
