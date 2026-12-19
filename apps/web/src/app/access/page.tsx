'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Lock,
  LogOut,
  ShieldCheck,
  Trash2,
  UserCheck,
} from 'lucide-react';
import {
  ROLE_SCOPES,
  TOKEN_SCOPES,
  USER_ROLES,
  type ApiTokenDto,
  type TokenScope,
  type UserRole,
} from '@relayflow/shared';
import { AppShell } from '@/components/app-shell';
import { ApiRequestError, relayFlowApi } from '@/lib/api-client';
import { useRelayFlowStore } from '@/lib/relayflow-store';

interface ProbeResult {
  label: string;
  requiredScope: TokenScope;
  statusCode: number;
  ok: boolean;
  message: string;
  timestamp: string;
}

export default function AccessControlPage() {
  const {
    backendStatus,
    authUser,
    authLoading,
    loginWithPassword,
    registerAccount,
    switchDemoRole,
    signOut,
  } = useRelayFlowStore();

  const [authTab, setAuthTab] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [tokens, setTokens] = useState<ApiTokenDto[]>([]);
  const [tokensLoading, setTokensLoading] = useState(false);
  const [tokensError, setTokensError] = useState<string | null>(null);

  const [tokenName, setTokenName] = useState('');
  const [selectedScopes, setSelectedScopes] = useState<TokenScope[]>([
    'runs:read',
    'ingest:write',
  ]);
  const [expiresInDays, setExpiresInDays] = useState<number>(30);
  const [mintBusy, setMintBusy] = useState(false);
  const [mintedSecret, setMintedSecret] = useState<string | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);

  const [probeResult, setProbeResult] = useState<ProbeResult | null>(null);
  const [probeBusy, setProbeBusy] = useState(false);

  const loadTokens = useCallback(async () => {
    if (backendStatus !== 'live' || !authUser) {
      setTokens([]);
      setTokensError(null);
      return;
    }

    setTokensLoading(true);
    setTokensError(null);
    try {
      const res = await relayFlowApi.getTokens();
      setTokens(res.tokens);
    } catch (err) {
      setTokens([]);
      setTokensError(
        err instanceof ApiRequestError
          ? `${err.statusCode} ${err.code ?? 'ERROR'}: ${err.message}`
          : 'Unable to load API tokens.',
      );
    } finally {
      setTokensLoading(false);
    }
  }, [backendStatus, authUser]);

  useEffect(() => {
    void loadTokens();
  }, [loadTokens]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      const user =
        authTab === 'login'
          ? await loginWithPassword({ email, password })
          : await registerAccount({ email, name, password });
      setAuthNotice(`Authenticated as ${user.email} (${user.role})`);
      setPassword('');
    } catch (err) {
      setAuthError(
        err instanceof ApiRequestError ? err.message : 'Authentication failed.',
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const handleDemoSwitch = async (role: UserRole) => {
    setAuthBusy(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      const user = await switchDemoRole(role);
      setAuthNotice(`Switched active session to ${user.name} (${user.role})`);
    } catch (err) {
      setAuthError(
        err instanceof ApiRequestError ? err.message : 'Demo login failed.',
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const toggleScope = (scope: TokenScope) => {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    );
  };

  const handleCreateToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedScopes.length === 0) {
      setTokensError('Select at least one permission scope.');
      return;
    }

    setMintBusy(true);
    setTokensError(null);
    setMintedSecret(null);
    setCopiedSecret(false);
    try {
      const res = await relayFlowApi.createToken({
        name: tokenName.trim(),
        scopes: selectedScopes,
        expiresInDays,
      });
      setMintedSecret(res.token);
      setTokenName('');
      setTokens((prev) => [res.record, ...prev]);
    } catch (err) {
      setTokensError(
        err instanceof ApiRequestError
          ? `${err.statusCode} ${err.code ?? 'ERROR'}: ${err.message}`
          : 'Failed to create API token.',
      );
    } finally {
      setMintBusy(false);
    }
  };

  const handleRevokeToken = async (id: string) => {
    setTokensError(null);
    try {
      const res = await relayFlowApi.revokeToken(id);
      setTokens((prev) => prev.map((t) => (t.id === id ? res.token : t)));
    } catch (err) {
      setTokensError(
        err instanceof ApiRequestError
          ? `${err.statusCode} ${err.code ?? 'ERROR'}: ${err.message}`
          : 'Failed to revoke API token.',
      );
    }
  };

  const runPermissionProbe = async (kind: 'read' | 'ingest' | 'tokens') => {
    setProbeBusy(true);
    const nowUtc = new Date().toISOString().slice(11, 19);
    try {
      if (kind === 'read') {
        const res = await relayFlowApi.getWorkflows();
        setProbeResult({
          label: 'GET /v1/workflows',
          requiredScope: 'runs:read',
          statusCode: 200,
          ok: true,
          message: `200 OK · Returned ${res.workflows.length} workflows`,
          timestamp: nowUtc,
        });
      } else if (kind === 'ingest') {
        const res = await relayFlowApi.ingestEvent(
          'orders.ingest',
          { source: 'rbac-probe', checkedAtUtc: nowUtc },
          `rbac_probe_${Date.now()}`,
        );
        setProbeResult({
          label: 'POST /v1/ingest/orders.ingest',
          requiredScope: 'ingest:write',
          statusCode: 202,
          ok: true,
          message: `202 Accepted · Queued run ${res.runId}`,
          timestamp: nowUtc,
        });
      } else {
        const res = await relayFlowApi.getTokens();
        setProbeResult({
          label: 'GET /v1/tokens',
          requiredScope: 'tokens:manage',
          statusCode: 200,
          ok: true,
          message: `200 OK · Listed ${res.tokens.length} workspace API tokens`,
          timestamp: nowUtc,
        });
      }
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setProbeResult({
          label:
            kind === 'read'
              ? 'GET /v1/workflows'
              : kind === 'ingest'
                ? 'POST /v1/ingest/orders.ingest'
                : 'GET /v1/tokens',
          requiredScope:
            kind === 'read' ? 'runs:read' : kind === 'ingest' ? 'ingest:write' : 'tokens:manage',
          statusCode: err.statusCode,
          ok: false,
          message: `${err.statusCode} ${err.code ?? 'DENIED'} · ${err.message}`,
          timestamp: nowUtc,
        });
      }
    } finally {
      setProbeBusy(false);
    }
  };

  return (
    <AppShell breadcrumbs={[{ label: 'Workbench', href: '/' }, { label: 'Access & Tokens' }]}>
      <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-6 p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-[20px] font-semibold tracking-tight">
              Access Control, JWT Auth &amp; Scoped API Tokens
            </h1>
            <p className="mt-1 text-[13px]" style={{ color: 'var(--rf-secondary)' }}>
              Test scrypt password auth, signed HS256 JWT sessions, role-based access control
              (ADMIN / OPERATOR / VIEWER), and SHA-256 hashed scoped API tokens.
            </p>
          </div>
          {authUser && (
            <button
              type="button"
              onClick={signOut}
              className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border px-3 text-[12px] font-medium"
              style={{
                backgroundColor: 'var(--rf-surface)',
                borderColor: 'var(--rf-line)',
                color: 'var(--rf-ink)',
              }}
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out ({authUser.role})</span>
            </button>
          )}
        </div>

        {/* Row 1: Session + Login/Register */}
        <div className="grid gap-5 lg:grid-cols-2">
          {/* Active Session Card */}
          <section
            className="flex flex-col justify-between rounded-[8px] border p-5"
            style={{
              backgroundColor: 'var(--rf-surface)',
              borderColor: 'var(--rf-line)',
            }}
          >
            <div>
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4" style={{ color: 'var(--rf-cobalt)' }} />
                  <h2 className="text-[14px] font-semibold">Current Session Identity</h2>
                </div>
                <span
                  className="font-mono-num rounded-[4px] border px-2 py-0.5 text-[11px] font-semibold"
                  style={{
                    backgroundColor: authUser ? 'var(--rf-green-bg)' : 'var(--rf-subtle)',
                    borderColor: authUser ? 'var(--rf-green-border)' : 'var(--rf-line)',
                    color: authUser ? 'var(--rf-green-text)' : 'var(--rf-secondary)',
                  }}
                >
                  {authLoading
                    ? 'LOADING...'
                    : authUser
                      ? `JWT · ${authUser.role}`
                      : 'GUEST DEMO'}
                </span>
              </div>

              <div
                className="mt-4 rounded-[6px] border p-3.5 text-[12px]"
                style={{
                  backgroundColor: 'var(--rf-subtle)',
                  borderColor: 'var(--rf-line)',
                }}
              >
                {authUser ? (
                  <div className="space-y-1.5">
                    <div className="flex justify-between gap-2">
                      <span style={{ color: 'var(--rf-muted)' }}>Account</span>
                      <span className="font-mono-num font-medium">
                        {authUser.name} ({authUser.email})
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span style={{ color: 'var(--rf-muted)' }}>RBAC Role</span>
                      <span className="font-mono-num font-semibold">{authUser.role}</span>
                    </div>
                    <div className="pt-1">
                      <div className="mb-1.5" style={{ color: 'var(--rf-muted)' }}>
                        Granted Scopes
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {authUser.scopes.map((scope) => (
                          <span
                            key={scope}
                            className="font-mono-num rounded-[4px] border px-2 py-0.5 text-[11px]"
                            style={{
                              backgroundColor: 'var(--rf-surface)',
                              borderColor: 'var(--rf-line)',
                              color: 'var(--rf-ink)',
                            }}
                          >
                            {scope}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  <p style={{ color: 'var(--rf-secondary)' }}>
                    Anonymous visitors operate in <strong>Guest Demo</strong> mode so workflows and
                    traces can be explored immediately. Sign in below to test strict RBAC roles
                    and mint SHA-256 hashed scoped API tokens.
                  </p>
                )}
              </div>

              <div className="mt-4">
                <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--rf-muted)' }}>
                  1-Click Demo Role Switcher
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {USER_ROLES.map((role) => {
                    const active = authUser?.role === role;
                    return (
                      <button
                        key={role}
                        type="button"
                        disabled={authBusy || backendStatus !== 'live'}
                        onClick={() => void handleDemoSwitch(role)}
                        className="font-mono-num flex h-9 items-center justify-center gap-1.5 rounded-[6px] border text-[12px] font-semibold transition-colors disabled:opacity-50"
                        style={{
                          backgroundColor: active ? 'var(--rf-active)' : 'var(--rf-surface)',
                          borderColor: active ? 'var(--rf-cobalt)' : 'var(--rf-line)',
                          color: active ? 'var(--rf-active-text)' : 'var(--rf-ink)',
                        }}
                      >
                        <UserCheck className="h-3.5 w-3.5" />
                        <span>{role}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {(authError || authNotice) && (
              <div
                className="mt-4 rounded-[6px] border px-3 py-2 text-[12px]"
                style={{
                  backgroundColor: authError ? 'var(--rf-red-bg)' : 'var(--rf-green-bg)',
                  borderColor: authError ? 'var(--rf-red-border)' : 'var(--rf-green-border)',
                  color: authError ? 'var(--rf-red-text)' : 'var(--rf-green-text)',
                }}
              >
                {authError ?? authNotice}
              </div>
            )}
          </section>

          {/* Email/Password Sign In & Sign Up */}
          <section
            className="rounded-[8px] border p-5"
            style={{
              backgroundColor: 'var(--rf-surface)',
              borderColor: 'var(--rf-line)',
            }}
          >
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4" style={{ color: 'var(--rf-cobalt)' }} />
                <h2 className="text-[14px] font-semibold">Password Authentication (scrypt + JWT)</h2>
              </div>
              <div
                className="inline-grid grid-cols-2 rounded-[6px] border p-0.5 text-[12px]"
                style={{
                  backgroundColor: 'var(--rf-subtle)',
                  borderColor: 'var(--rf-line)',
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('login');
                    setAuthError(null);
                  }}
                  className="rounded-[4px] px-2.5 py-1 font-medium"
                  style={{
                    backgroundColor:
                      authTab === 'login' ? 'var(--rf-pill-active)' : 'transparent',
                  }}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('register');
                    setAuthError(null);
                  }}
                  className="rounded-[4px] px-2.5 py-1 font-medium"
                  style={{
                    backgroundColor:
                      authTab === 'register' ? 'var(--rf-pill-active)' : 'transparent',
                  }}
                >
                  Create Account
                </button>
              </div>
            </div>

            <form onSubmit={(e) => void handleAuthSubmit(e)} className="space-y-3">
              {authTab === 'register' && (
                <div>
                  <label htmlFor="auth-name" className="mb-1 block text-[12px] font-medium">
                    Full Name
                  </label>
                  <input
                    id="auth-name"
                    name="name"
                    type="text"
                    required
                    minLength={2}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Shaurya Agrawal"
                    className="h-9 w-full rounded-[6px] border px-3 text-[13px] outline-none"
                    style={{
                      backgroundColor: 'var(--rf-canvas)',
                      borderColor: 'var(--rf-line)',
                    }}
                  />
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="mb-1 block text-[12px] font-medium">
                  Work Email
                </label>
                <input
                  id="auth-email"
                  name="email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="developer@relayflow.dev"
                  className="h-9 w-full rounded-[6px] border px-3 text-[13px] outline-none"
                  style={{
                    backgroundColor: 'var(--rf-canvas)',
                    borderColor: 'var(--rf-line)',
                  }}
                />
              </div>

              <div>
                <label htmlFor="auth-password" className="mb-1 block text-[12px] font-medium">
                  Password (min 8 chars)
                </label>
                <input
                  id="auth-password"
                  name="password"
                  type="password"
                  required
                  minLength={authTab === 'register' ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="h-9 w-full rounded-[6px] border px-3 text-[13px] outline-none"
                  style={{
                    backgroundColor: 'var(--rf-canvas)',
                    borderColor: 'var(--rf-line)',
                  }}
                />
              </div>

              <button
                type="submit"
                disabled={authBusy || backendStatus !== 'live'}
                className="inline-flex h-9 w-full items-center justify-center rounded-[6px] text-[13px] font-semibold text-white transition-colors disabled:opacity-50"
                style={{ backgroundColor: 'var(--rf-cobalt)' }}
              >
                {authBusy
                  ? 'Verifying...'
                  : authTab === 'login'
                    ? 'Sign In & Issue JWT'
                    : 'Register Operator Account'}
              </button>
              <p className="text-[11px]" style={{ color: 'var(--rf-muted)' }}>
                New registrations receive the <code className="font-mono-num">OPERATOR</code> role
                by default; password hashes use per-user salted <code className="font-mono-num">scrypt</code>.
              </p>
            </form>
          </section>
        </div>

        {/* Row 2: RBAC Matrix & Live Enforcement Tester */}
        <section
          className="rounded-[8px] border p-5"
          style={{
            backgroundColor: 'var(--rf-surface)',
            borderColor: 'var(--rf-line)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[14px] font-semibold">
                RBAC Permission Matrix &amp; Live Enforcement Probe
              </h2>
              <p className="mt-0.5 text-[12px]" style={{ color: 'var(--rf-secondary)' }}>
                Switch between <code className="font-mono-num">VIEWER</code>,{' '}
                <code className="font-mono-num">OPERATOR</code>, and{' '}
                <code className="font-mono-num">ADMIN</code> above, then probe live API routes to
                observe <code className="font-mono-num">401</code> vs{' '}
                <code className="font-mono-num">403 FORBIDDEN</code> enforcement.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={probeBusy || backendStatus !== 'live'}
                onClick={() => void runPermissionProbe('read')}
                className="font-mono-num h-8 rounded-[6px] border px-2.5 text-[12px] font-medium disabled:opacity-50"
                style={{ borderColor: 'var(--rf-line)', backgroundColor: 'var(--rf-subtle)' }}
              >
                Probe runs:read
              </button>
              <button
                type="button"
                disabled={probeBusy || backendStatus !== 'live'}
                onClick={() => void runPermissionProbe('ingest')}
                className="font-mono-num h-8 rounded-[6px] border px-2.5 text-[12px] font-medium disabled:opacity-50"
                style={{ borderColor: 'var(--rf-line)', backgroundColor: 'var(--rf-subtle)' }}
              >
                Probe ingest:write
              </button>
              <button
                type="button"
                disabled={probeBusy || backendStatus !== 'live'}
                onClick={() => void runPermissionProbe('tokens')}
                className="font-mono-num h-8 rounded-[6px] border px-2.5 text-[12px] font-medium disabled:opacity-50"
                style={{ borderColor: 'var(--rf-line)', backgroundColor: 'var(--rf-subtle)' }}
              >
                Probe tokens:manage
              </button>
            </div>
          </div>

          {probeResult && (
            <div
              className="font-mono-num mt-3 flex flex-wrap items-center justify-between gap-2 rounded-[6px] border px-3 py-2 text-[12px]"
              style={{
                backgroundColor: probeResult.ok ? 'var(--rf-green-bg)' : 'var(--rf-red-bg)',
                borderColor: probeResult.ok ? 'var(--rf-green-border)' : 'var(--rf-red-border)',
                color: probeResult.ok ? 'var(--rf-green-text)' : 'var(--rf-red-text)',
              }}
            >
              <span>
                {probeResult.label} (requires {probeResult.requiredScope}) →{' '}
                <strong>{probeResult.message}</strong>
              </span>
              <span className="text-[11px]">{probeResult.timestamp} UTC</span>
            </div>
          )}

          <div className="mt-4 overflow-x-auto">
            <table className="w-full border-collapse text-left text-[12px]">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--rf-line)', color: 'var(--rf-muted)' }}>
                  <th className="py-2 pr-4 font-semibold">Role</th>
                  {TOKEN_SCOPES.map((scope) => (
                    <th key={scope} className="font-mono-num px-3 py-2 font-semibold">
                      {scope}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {USER_ROLES.map((role) => (
                  <tr key={role} className="border-b last:border-b-0" style={{ borderColor: 'var(--rf-line)' }}>
                    <td className="font-mono-num py-2.5 pr-4 font-semibold">{role}</td>
                    {TOKEN_SCOPES.map((scope) => {
                      const allowed = ROLE_SCOPES[role].includes(scope);
                      return (
                        <td key={scope} className="font-mono-num px-3 py-2.5">
                          <span
                            className="inline-block rounded-[4px] border px-1.5 py-0.5 text-[11px]"
                            style={{
                              backgroundColor: allowed ? 'var(--rf-green-bg)' : 'var(--rf-subtle)',
                              borderColor: allowed ? 'var(--rf-green-border)' : 'var(--rf-line)',
                              color: allowed ? 'var(--rf-green-text)' : 'var(--rf-muted)',
                            }}
                          >
                            {allowed ? 'ALLOW' : '403 DENY'}
                          </span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Row 3: Scoped API Access Tokens */}
        <section
          className="rounded-[8px] border p-5"
          style={{
            backgroundColor: 'var(--rf-surface)',
            borderColor: 'var(--rf-line)',
          }}
        >
          <div className="mb-4 flex items-center gap-2">
            <KeyRound className="h-4 w-4" style={{ color: 'var(--rf-cobalt)' }} />
            <div>
              <h2 className="text-[14px] font-semibold">
                Scoped API Access Tokens (<code className="font-mono-num">rf_tok_*</code>)
              </h2>
              <p className="text-[12px]" style={{ color: 'var(--rf-secondary)' }}>
                Requires <code className="font-mono-num">ADMIN</code> role (
                <code className="font-mono-num">tokens:manage</code>). Raw tokens are displayed once
                and stored strictly as SHA-256 digests in PostgreSQL.
              </p>
            </div>
          </div>

          <form
            onSubmit={(e) => void handleCreateToken(e)}
            className="rounded-[6px] border p-4"
            style={{ backgroundColor: 'var(--rf-subtle)', borderColor: 'var(--rf-line)' }}
          >
            <div className="grid gap-3 md:grid-cols-3">
              <div className="md:col-span-2">
                <label htmlFor="token-name" className="mb-1 block text-[12px] font-medium">
                  Token Label
                </label>
                <input
                  id="token-name"
                  name="tokenName"
                  type="text"
                  required
                  minLength={2}
                  value={tokenName}
                  onChange={(e) => setTokenName(e.target.value)}
                  placeholder="ci-webhook-ingest"
                  className="h-9 w-full rounded-[6px] border px-3 text-[13px] outline-none"
                  style={{
                    backgroundColor: 'var(--rf-surface)',
                    borderColor: 'var(--rf-line)',
                  }}
                />
              </div>

              <div>
                <label htmlFor="token-expiry" className="mb-1 block text-[12px] font-medium">
                  Expiration
                </label>
                <select
                  id="token-expiry"
                  name="expiresInDays"
                  value={expiresInDays}
                  onChange={(e) => setExpiresInDays(Number(e.target.value))}
                  className="h-9 w-full rounded-[6px] border px-2.5 text-[13px] outline-none"
                  style={{
                    backgroundColor: 'var(--rf-surface)',
                    borderColor: 'var(--rf-line)',
                  }}
                >
                  <option value={7}>7 days</option>
                  <option value={30}>30 days</option>
                  <option value={90}>90 days</option>
                </select>
              </div>
            </div>

            <div className="mt-3">
              <div className="mb-1.5 text-[12px] font-medium">Permission Scopes</div>
              <div className="flex flex-wrap gap-2">
                {TOKEN_SCOPES.map((scope) => {
                  const checked = selectedScopes.includes(scope);
                  return (
                    <label
                      key={scope}
                      htmlFor={`scope-${scope}`}
                      className="font-mono-num flex cursor-pointer items-center gap-1.5 rounded-[6px] border px-2.5 py-1 text-[12px]"
                      style={{
                        backgroundColor: checked ? 'var(--rf-active)' : 'var(--rf-surface)',
                        borderColor: checked ? 'var(--rf-cobalt)' : 'var(--rf-line)',
                        color: checked ? 'var(--rf-active-text)' : 'var(--rf-ink)',
                      }}
                    >
                      <input
                        id={`scope-${scope}`}
                        name={`scope-${scope}`}
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleScope(scope)}
                      />
                      <span>{scope}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <span className="text-[11px]" style={{ color: 'var(--rf-muted)' }}>
                {authUser
                  ? `Issuing as ${authUser.email} (${authUser.role})`
                  : 'Sign in as ADMIN (1-Click Demo Role above) to mint tokens.'}
              </span>
              <button
                type="submit"
                disabled={mintBusy || !authUser || backendStatus !== 'live'}
                className="inline-flex h-8 items-center gap-1.5 rounded-[6px] px-3 text-[12px] font-semibold text-white disabled:opacity-50"
                style={{ backgroundColor: 'var(--rf-cobalt)' }}
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>{mintBusy ? 'Minting...' : 'Generate Scoped Token'}</span>
              </button>
            </div>
          </form>

          {mintedSecret && (
            <div
              className="mt-4 rounded-[6px] border p-3.5"
              style={{
                backgroundColor: 'var(--rf-green-bg)',
                borderColor: 'var(--rf-green-border)',
                color: 'var(--rf-green-text)',
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] font-semibold">
                <span>Token Created — Copy Now (Will Not Be Shown Again)</span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(mintedSecret);
                    setCopiedSecret(true);
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded-[4px] border px-2 text-[11px]"
                  style={{
                    backgroundColor: 'var(--rf-surface)',
                    borderColor: 'var(--rf-green-border)',
                    color: 'var(--rf-ink)',
                  }}
                >
                  {copiedSecret ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  <span>{copiedSecret ? 'Copied' : 'Copy Token'}</span>
                </button>
              </div>
              <code className="font-mono-num mt-2 block break-all text-[12px]">{mintedSecret}</code>
            </div>
          )}

          {tokensError && (
            <div
              className="mt-3 rounded-[6px] border px-3 py-2 text-[12px]"
              style={{
                backgroundColor: 'var(--rf-red-bg)',
                borderColor: 'var(--rf-red-border)',
                color: 'var(--rf-red-text)',
              }}
            >
              {tokensError}
            </div>
          )}

          <div className="mt-4 overflow-x-auto">
            {!authUser ? (
              <p className="text-[12px]" style={{ color: 'var(--rf-muted)' }}>
                Sign in with an <code className="font-mono-num">ADMIN</code> session above to inspect
                and revoke scoped API access tokens.
              </p>
            ) : tokensLoading ? (
              <p className="text-[12px]" style={{ color: 'var(--rf-muted)' }}>
                Loading issued API tokens...
              </p>
            ) : tokens.length === 0 ? (
              <p className="text-[12px]" style={{ color: 'var(--rf-muted)' }}>
                No scoped API tokens created yet for this account.
              </p>
            ) : (
              <table className="w-full border-collapse text-left text-[12px]">
                <thead>
                  <tr
                    className="border-b"
                    style={{ borderColor: 'var(--rf-line)', color: 'var(--rf-muted)' }}
                  >
                    <th className="py-2 pr-3 font-semibold">Name</th>
                    <th className="py-2 pr-3 font-semibold">Prefix</th>
                    <th className="py-2 pr-3 font-semibold">Scopes</th>
                    <th className="py-2 pr-3 font-semibold">Last Used</th>
                    <th className="py-2 pr-3 font-semibold">Status</th>
                    <th className="py-2 text-right font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {tokens.map((tok) => {
                    const revoked = Boolean(tok.revokedAt);
                    return (
                      <tr
                        key={tok.id}
                        className="border-b last:border-b-0"
                        style={{ borderColor: 'var(--rf-line)' }}
                      >
                        <td className="py-2.5 pr-3 font-medium">{tok.name}</td>
                        <td className="font-mono-num py-2.5 pr-3">{tok.tokenPrefix}…</td>
                        <td className="py-2.5 pr-3">
                          <div className="flex flex-wrap gap-1">
                            {tok.scopes.map((s) => (
                              <span
                                key={s}
                                className="font-mono-num rounded-[4px] border px-1.5 py-0.5 text-[10px]"
                                style={{
                                  backgroundColor: 'var(--rf-subtle)',
                                  borderColor: 'var(--rf-line)',
                                }}
                              >
                                {s}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="font-mono-num py-2.5 pr-3" style={{ color: 'var(--rf-secondary)' }}>
                          {tok.lastUsedAt ? tok.lastUsedAt.slice(0, 19).replace('T', ' ') : 'Never'}
                        </td>
                        <td className="font-mono-num py-2.5 pr-3">
                          <span
                            className="rounded-[4px] border px-1.5 py-0.5 text-[11px]"
                            style={{
                              backgroundColor: revoked ? 'var(--rf-red-bg)' : 'var(--rf-green-bg)',
                              borderColor: revoked
                                ? 'var(--rf-red-border)'
                                : 'var(--rf-green-border)',
                              color: revoked ? 'var(--rf-red-text)' : 'var(--rf-green-text)',
                            }}
                          >
                            {revoked ? 'REVOKED' : 'ACTIVE'}
                          </span>
                        </td>
                        <td className="py-2.5 text-right">
                          {!revoked && (
                            <button
                              type="button"
                              onClick={() => void handleRevokeToken(tok.id)}
                              className="inline-flex h-7 items-center gap-1 rounded-[4px] border px-2 text-[11px]"
                              style={{
                                borderColor: 'var(--rf-line)',
                                color: 'var(--rf-red-text)',
                              }}
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>Revoke</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>
    </AppShell>
  );
}
