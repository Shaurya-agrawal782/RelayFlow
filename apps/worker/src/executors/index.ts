import { executeBranchStep } from './branch.js';
import { executeDelayStep } from './delay.js';
import { executeHttpStep } from './http.js';
import { executeTransformStep } from './transform.js';
import type { StepExecutionContext, StepExecutionResult } from './types.js';

export type { StepExecutionContext, StepExecutionResult } from './types.js';

/**
 * Dispatches step execution to the modular handler matching the workflow node type.
 */
export async function executeStep(ctx: StepExecutionContext): Promise<StepExecutionResult> {
  switch (ctx.nodeType) {
    case 'TRIGGER':
      return {
        kind: 'SUCCEEDED',
        outputPayload: ctx.inputPayload,
        latencyMs: 0,
        requestBody: ctx.inputPayload,
        responseBody: { triggered: true },
      };
    case 'HTTP':
      return executeHttpStep(ctx);
    case 'TRANSFORM':
      return executeTransformStep(ctx);
    case 'DELAY':
      return executeDelayStep(ctx);
    case 'BRANCH':
      return executeBranchStep(ctx);
    default: {
      const unknownType: string = ctx.nodeType;
      return {
        kind: 'FAILED',
        retryable: false,
        latencyMs: 0,
        maxRetries: 0,
        errorMessage: `Unsupported workflow node type "${unknownType}".`,
      };
    }
  }
}
