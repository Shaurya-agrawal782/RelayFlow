import { evaluateCondition } from '@relayflow/shared';
import type { StepExecutionContext, StepExecutionResult } from './types.js';

/**
 * Evaluates a safe declarative branch expression against incoming/root payload context.
 */
export async function executeBranchStep(ctx: StepExecutionContext): Promise<StepExecutionResult> {
  const startedAt = performance.now();
  const expression =
    typeof ctx.config.expression === 'string' ? ctx.config.expression : undefined;

  const matched = evaluateCondition(expression, {
    payload: ctx.inputPayload,
    root: ctx.rootPayload,
  });

  const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
  return {
    kind: 'SUCCEEDED',
    outputPayload: ctx.inputPayload,
    branchMatched: matched,
    latencyMs,
    responseBody: {
      matched,
      expression: expression ?? null,
    },
  };
}
