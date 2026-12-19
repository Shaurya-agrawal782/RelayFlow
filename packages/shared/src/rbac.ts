import { z } from 'zod';

export const USER_ROLES = ['ADMIN', 'OPERATOR', 'VIEWER'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const TOKEN_SCOPES = [
  'runs:read',
  'ingest:write',
  'workflows:write',
  'dlq:replay',
  'tokens:manage',
] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];

export const ROLE_SCOPES: Record<UserRole, readonly TokenScope[]> = {
  VIEWER: ['runs:read'],
  OPERATOR: ['runs:read', 'ingest:write', 'dlq:replay'],
  ADMIN: ['runs:read', 'ingest:write', 'workflows:write', 'dlq:replay', 'tokens:manage'],
};

export function getScopesForRole(role: UserRole): TokenScope[] {
  return [...ROLE_SCOPES[role]];
}

export function hasScope(grantedScopes: readonly string[], required: TokenScope): boolean {
  return grantedScopes.includes(required);
}

export function roleHasScope(role: UserRole, required: TokenScope): boolean {
  return ROLE_SCOPES[role].includes(required);
}

export const registerAuthSchema = z.object({
  email: z.string().trim().toLowerCase().email('Must be a valid email address').max(120),
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

export const loginAuthSchema = z.object({
  email: z.string().trim().toLowerCase().email('Must be a valid email address').max(120),
  password: z.string().min(1, 'Password is required').max(128),
});

export const createApiTokenSchema = z.object({
  name: z.string().trim().min(2, 'Token name must be at least 2 characters').max(64),
  scopes: z.array(z.enum(TOKEN_SCOPES)).min(1, 'Select at least one scope').max(TOKEN_SCOPES.length),
  expiresInDays: z.coerce.number().int().min(1).max(365).optional(),
});

export type RegisterAuthInput = z.infer<typeof registerAuthSchema>;
export type LoginAuthInput = z.infer<typeof loginAuthSchema>;
export type CreateApiTokenInput = z.infer<typeof createApiTokenSchema>;

export interface AuthUserDto {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  scopes: TokenScope[];
  createdAt?: string;
}

export interface ApiTokenDto {
  id: string;
  name: string;
  tokenPrefix: string;
  scopes: TokenScope[];
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface AuthSessionResponse {
  token: string;
  expiresAt: string;
  user: AuthUserDto;
}
