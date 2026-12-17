import { describe, expect, it } from 'vitest';
import { evaluateCondition, resolvePath } from './condition.js';

describe('Safe Conditional Edge Evaluator', () => {
  const ctx = {
    status: 200,
    payload: {
      amount: 12400,
      currency: 'USD',
      region: 'ap-south-1',
      tags: ['vip', 'priority'],
      flag: true,
    },
    response: {
      ok: true,
      message: 'order accepted cleanly',
    },
  };

  it('treats empty or null expressions as unconditional true', () => {
    expect(evaluateCondition(undefined, ctx)).toBe(true);
    expect(evaluateCondition(null, ctx)).toBe(true);
    expect(evaluateCondition('   ', ctx)).toBe(true);
  });

  it('evaluates numeric, string, boolean, and contains comparisons accurately', () => {
    expect(evaluateCondition('status == 200', ctx)).toBe(true);
    expect(evaluateCondition('status != 500', ctx)).toBe(true);
    expect(evaluateCondition('payload.amount >= 10000', ctx)).toBe(true);
    expect(evaluateCondition('payload.amount < 5000', ctx)).toBe(false);
    expect(evaluateCondition('payload.region == "ap-south-1"', ctx)).toBe(true);
    expect(evaluateCondition('payload.tags contains "vip"', ctx)).toBe(true);
    expect(evaluateCondition('response.message contains "accepted"', ctx)).toBe(true);
    expect(evaluateCondition('response.ok', ctx)).toBe(true);
    expect(evaluateCondition('!response.ok', ctx)).toBe(false);
  });

  it('evaluates compound && and || expressions safely', () => {
    expect(
      evaluateCondition('status == 200 && payload.amount >= 10000', ctx),
    ).toBe(true);
    expect(
      evaluateCondition('status == 503 || payload.currency == "USD"', ctx),
    ).toBe(true);
    expect(
      evaluateCondition('status == 503 && payload.currency == "USD"', ctx),
    ).toBe(false);
  });

  it('blocks prototype pollution paths (__proto__, constructor, prototype)', () => {
    expect(resolvePath(ctx, '__proto__.toString')).toBeUndefined();
    expect(resolvePath(ctx, 'payload.constructor.name')).toBeUndefined();
    expect(resolvePath(ctx, 'response.prototype')).toBeUndefined();
    expect(evaluateCondition('payload.constructor != null', ctx)).toBe(true);
    expect(evaluateCondition('payload.constructor == "Function"', ctx)).toBe(false);
  });
});
