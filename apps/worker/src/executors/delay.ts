import type { StepExecutionContext, StepExecutionResult } from './types.js';

const MAX_DELAY_MS = 300_000;

/**
 * Schedules downstream BullMQ child jobs with a configured delay instead of blocking worker slots.
 */
export async function executeDelayStep(ctx: StepExecutionContext): Promise<StepExecutionResult> {
  let rawDelayMs = 0;
  if (typeof ctx.config.delayMs === 'number' || typeof ctx.config.delayMs === 'string') {
    const parsed = Number(ctx.config.delayMs);
    if (Number.isFinite(parsed)) rawDelayMs = parsed;
  } else if (typeof ctx.config.seconds === 'number' || typeof ctx.config.seconds === 'string') {
    const parsed = Number(ctx.config.seconds);
    if (Number.isFinite(parsed)) rawDelayMs = parsed * 1000;
  }

  const delayMs = Math.min(MAX_DELAY_MS, Math.max(0, Math.round(rawDelayMs)));

  return {
    kind: 'SUCCEEDED',
    outputPayload: ctx.inputPayload,
    childDelayMs: delayMs,
    latencyMs: 0,
    responseBody: { scheduledDelayMs: delayMs },
  };
}
