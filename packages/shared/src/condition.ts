export interface ConditionContext {
  status?: number;
  payload?: Record<string, unknown>;
  response?: Record<string, unknown>;
  [key: string]: unknown;
}

const FORBIDDEN_PATH_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Safely resolves a dotted property path against context without prototype traversal.
 */
export function resolvePath(context: Record<string, unknown>, rawPath: string): unknown {
  const parts = rawPath
    .trim()
    .split('.')
    .filter((p) => p.length > 0);
  if (parts.length === 0) return undefined;

  let current: unknown = context;
  for (const seg of parts) {
    if (FORBIDDEN_PATH_SEGMENTS.has(seg)) {
      return undefined;
    }
    if (current === null || typeof current !== 'object') {
      return undefined;
    }
    const record = current as Record<string, unknown>;
    if (!Object.prototype.hasOwnProperty.call(record, seg)) {
      return undefined;
    }
    current = record[seg];
  }
  return current;
}

function parseLiteral(raw: string): string | number | boolean | null {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null') return null;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
    return Number(trimmed);
  }
  return trimmed;
}

function splitTopLevel(expr: string, delimiter: '&&' | '||'): string[] {
  const parts: string[] = [];
  let inSingle = false;
  let inDouble = false;
  let start = 0;

  for (let i = 0; i < expr.length; i += 1) {
    const ch = expr[i]!;
    const prev = i > 0 ? expr[i - 1] : '';
    if (ch === "'" && !inDouble && prev !== '\\') {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle && prev !== '\\') {
      inDouble = !inDouble;
    } else if (!inSingle && !inDouble && expr.slice(i, i + delimiter.length) === delimiter) {
      parts.push(expr.slice(start, i).trim());
      i += delimiter.length - 1;
      start = i + 1;
    }
  }
  parts.push(expr.slice(start).trim());
  return parts.filter(Boolean);
}

const ATOM_REGEX = /^([a-zA-Z_][a-zA-Z0-9_.]*)\s*(==|!=|>=|<=|>|<|contains)\s*(.+)$/;

function evaluateAtom(atom: string, context: ConditionContext): boolean {
  const trimmed = atom.trim();
  if (!trimmed) return true;

  const match = ATOM_REGEX.exec(trimmed);
  if (!match) {
    if (trimmed.startsWith('!')) {
      return !resolvePath(context, trimmed.slice(1));
    }
    if (/^[a-zA-Z_][a-zA-Z0-9_.]*$/.test(trimmed)) {
      return Boolean(resolvePath(context, trimmed));
    }
    return false;
  }

  const [, pathStr, op, rawLiteral] = match;
  if (!pathStr || !op || rawLiteral === undefined) return false;

  const left = resolvePath(context, pathStr);
  const right = parseLiteral(rawLiteral);

  switch (op) {
    case '==':
      return left === right;
    case '!=':
      return left !== right;
    case '>':
      return typeof left === 'number' && typeof right === 'number' && left > right;
    case '<':
      return typeof left === 'number' && typeof right === 'number' && left < right;
    case '>=':
      return typeof left === 'number' && typeof right === 'number' && left >= right;
    case '<=':
      return typeof left === 'number' && typeof right === 'number' && left <= right;
    case 'contains':
      if (typeof left === 'string' && typeof right === 'string') {
        return left.includes(right);
      }
      if (Array.isArray(left)) {
        return left.includes(right);
      }
      return false;
    default:
      return false;
  }
}

/**
 * Evaluates a conditional edge expression safely without eval() or dynamic code execution.
 * Empty/null expressions always evaluate to true (unconditional edge).
 */
export function evaluateCondition(
  expression: string | null | undefined,
  context: ConditionContext,
): boolean {
  if (!expression || expression.trim().length === 0) {
    return true;
  }

  const orBranches = splitTopLevel(expression, '||');
  return orBranches.some((branch) => {
    const andClauses = splitTopLevel(branch, '&&');
    return andClauses.every((atom) => evaluateAtom(atom, context));
  });
}
