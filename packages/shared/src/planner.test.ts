import { describe, expect, it } from 'vitest';
import { getEligibleNextNodeIds, getEntryNodeIds, getReachableNodeIds } from './planner.js';

describe('Topological Execution Planner', () => {
  const nodes = [
    { id: 'n1', type: 'TRIGGER' as const },
    { id: 'n2', type: 'TRANSFORM' as const },
    { id: 'n3', type: 'HTTP' as const },
    { id: 'n4', type: 'HTTP' as const },
    { id: 'n5', type: 'DELAY' as const },
  ];

  const edges = [
    { id: 'e1', source: 'n1', target: 'n2' },
    { id: 'e2', source: 'n2', target: 'n3', condition: 'payload.amount >= 1000' },
    { id: 'e3', source: 'n2', target: 'n4', condition: 'payload.amount < 1000' },
    { id: 'e4', source: 'n3', target: 'n5' },
  ];

  it('identifies trigger root entry nodes', () => {
    expect(getEntryNodeIds(nodes, edges)).toEqual(['n1']);
  });

  it('routes conditional branches and fan-out steps cleanly', () => {
    expect(
      getEligibleNextNodeIds('n2', edges, { payload: { amount: 2500 } }),
    ).toEqual(['n3']);
    expect(
      getEligibleNextNodeIds('n2', edges, { payload: { amount: 500 } }),
    ).toEqual(['n4']);
  });

  it('computes reachable subgraph for DLQ partial replay', () => {
    expect(getReachableNodeIds('n3', edges)).toEqual(['n3', 'n5']);
    expect(getReachableNodeIds('n4', edges)).toEqual(['n4']);
  });
});
