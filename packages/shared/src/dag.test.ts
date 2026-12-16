import { describe, expect, it } from 'vitest';
import { validateWorkflowDag } from './dag.js';

describe('Kahn DAG Validator', () => {
  it('accepts a valid linear & diamond DAG and returns topological order', () => {
    const result = validateWorkflowDag(
      [
        { id: 'n1', type: 'TRIGGER' },
        { id: 'n2', type: 'TRANSFORM' },
        { id: 'n3', type: 'HTTP' },
        { id: 'n4', type: 'HTTP' },
      ],
      [
        { id: 'e1', source: 'n1', target: 'n2' },
        { id: 'e2', source: 'n1', target: 'n3' },
        { id: 'e3', source: 'n2', target: 'n4' },
        { id: 'e4', source: 'n3', target: 'n4' },
      ],
    );

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.topologicalOrder[0]).toBe('n1');
    expect(result.topologicalOrder[3]).toBe('n4');
  });

  it('rejects cycles and self-loops', () => {
    const cycleResult = validateWorkflowDag(
      [
        { id: 'n1', type: 'TRIGGER' },
        { id: 'n2', type: 'HTTP' },
        { id: 'n3', type: 'DELAY' },
      ],
      [
        { id: 'e1', source: 'n1', target: 'n2' },
        { id: 'e2', source: 'n2', target: 'n3' },
        { id: 'e3', source: 'n3', target: 'n2' },
      ],
    );
    expect(cycleResult.valid).toBe(false);
    expect(cycleResult.errors.some((e) => e.includes('Cycle detected'))).toBe(true);

    const selfLoop = validateWorkflowDag(
      [{ id: 'n1', type: 'TRIGGER' }],
      [{ id: 'e1', source: 'n1', target: 'n1' }],
    );
    expect(selfLoop.valid).toBe(false);
    expect(selfLoop.errors.some((e) => e.includes('Self-loop'))).toBe(true);
  });
});
