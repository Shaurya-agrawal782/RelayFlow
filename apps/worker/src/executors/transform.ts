import { resolvePath } from '@relayflow/shared';
import type { StepExecutionContext, StepExecutionResult } from './types.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const EXACT_EXPR_REGEX = /^\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}$/;
const INLINE_EXPR_REGEX = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g;

function lookupField(
  sources: { payload: Record<string, unknown>; root: Record<string, unknown> },
  pathExpr: string,
): unknown {
  const fromScoped = resolvePath(sources, pathExpr);
  if (fromScoped !== undefined) return fromScoped;
  return resolvePath(sources.payload, pathExpr);
}

function renderTemplateValue(
  value: unknown,
  sources: { payload: Record<string, unknown>; root: Record<string, unknown> },
): unknown {
  if (typeof value === 'string') {
    const exact = EXACT_EXPR_REGEX.exec(value);
    if (exact && exact[1]) {
      return lookupField(sources, exact[1]);
    }
    return value.replace(INLINE_EXPR_REGEX, (_full, expr: string) => {
      const resolved = lookupField(sources, expr);
      return resolved === undefined || resolved === null ? '' : String(resolved);
    });
  }
  if (Array.isArray(value)) {
    return value.map((item) => renderTemplateValue(item, sources));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      out[k] = renderTemplateValue(v, sources);
    }
    return out;
  }
  return value;
}

/**
 * Applies declarative JSON template / field mapping transformations without eval().
 */
export async function executeTransformStep(
  ctx: StepExecutionContext,
): Promise<StepExecutionResult> {
  const startedAt = performance.now();
  const sources = { payload: ctx.inputPayload, root: ctx.rootPayload };
  const config = ctx.config;

  const replace = config.replace === true;
  let resultPayload: Record<string, unknown> = replace ? {} : { ...ctx.inputPayload };

  if (config.mappings && typeof config.mappings === 'object' && !Array.isArray(config.mappings)) {
    for (const [targetKey, sourcePath] of Object.entries(
      config.mappings as Record<string, unknown>,
    )) {
      if (FORBIDDEN_KEYS.has(targetKey) || typeof sourcePath !== 'string') continue;
      const resolved = lookupField(sources, sourcePath);
      if (resolved !== undefined) {
        resultPayload[targetKey] = resolved;
      }
    }
  }

  if (config.template && typeof config.template === 'object' && !Array.isArray(config.template)) {
    const rendered = renderTemplateValue(config.template, sources) as Record<string, unknown>;
    resultPayload = { ...resultPayload, ...rendered };
  }

  if (Array.isArray(config.omit)) {
    for (const key of config.omit) {
      if (typeof key === 'string' && !FORBIDDEN_KEYS.has(key)) {
        delete resultPayload[key];
      }
    }
  }

  if (!config.mappings && !config.template && !config.omit) {
    resultPayload = {
      ...resultPayload,
      _transformedBy: ctx.nodeKey,
    };
  }

  const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
  return {
    kind: 'SUCCEEDED',
    outputPayload: resultPayload,
    latencyMs,
    requestBody: ctx.inputPayload,
    responseBody: resultPayload,
  };
}
