'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Activity,
  ArrowRight,
  Box,
  GitBranch,
  Inbox,
  LayoutGrid,
  Menu,
  Moon,
  ShieldCheck,
  Sun,
  X,
  Zap,
} from 'lucide-react';
import { useTheme } from './theme-provider';
import { useRelayFlowStore } from '@/lib/relayflow-store';

interface AppShellProps {
  breadcrumbs: { label: string; href?: string }[];
  children: React.ReactNode;
}

export function AppShell({ breadcrumbs, children }: AppShellProps) {
  const pathname = usePathname();
  const { theme, setTheme } = useTheme();
  const { dlqJobs, backendStatus, wsConnected, authUser, refreshAll } = useRelayFlowStore();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const navItems = [
    { label: 'Overview', href: '/', icon: LayoutGrid, active: pathname === '/' },
    {
      label: 'Workflows',
      href: '/workflows',
      icon: GitBranch,
      active: pathname.startsWith('/workflows'),
    },
    {
      label: 'Live Runs',
      href: '/runs',
      icon: Activity,
      active: pathname.startsWith('/runs'),
    },
    {
      label: 'DLQ',
      href: '/dlq',
      icon: Inbox,
      active: pathname.startsWith('/dlq'),
      badge: dlqJobs.length,
    },
    {
      label: 'Chaos Simulator',
      href: '/simulator',
      icon: Zap,
      active: pathname.startsWith('/simulator'),
    },
    {
      label: 'Access & Tokens',
      href: '/access',
      icon: ShieldCheck,
      active: pathname.startsWith('/access'),
    },
  ];

  return (
    <div
      className="flex min-h-screen w-full"
      style={{ backgroundColor: 'var(--rf-canvas)', color: 'var(--rf-ink)' }}
    >
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/30 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* Fixed 220px Left Sidebar (drawer on small viewports) */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-[220px] shrink-0 flex-col justify-between border-r px-3 py-3 transition-transform lg:static lg:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
        style={{
          backgroundColor: 'var(--rf-surface)',
          borderColor: 'var(--rf-line)',
        }}
      >
        <div>
          {/* Wordmark */}
          <div className="mb-4 flex items-center justify-between px-2 py-2">
            <Link href="/" className="flex items-center gap-2.5">
              <span
                className="flex h-6 w-6 items-center justify-center rounded-[6px] border"
                style={{
                  backgroundColor: 'var(--rf-ink)',
                  borderColor: 'var(--rf-line)',
                  color: 'var(--rf-surface)',
                }}
              >
                <GitBranch className="h-3.5 w-3.5" />
              </span>
              <span className="font-mono-num text-[14px] font-semibold tracking-tight">
                RelayFlow
              </span>
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: 'var(--rf-green)' }}
                title="Engine Online"
              />
            </Link>
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              className="rounded p-1 lg:hidden"
              aria-label="Close navigation"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div
            className="mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-wider"
            style={{ color: 'var(--rf-muted)' }}
          >
            Workspace
          </div>

          <nav className="flex flex-col gap-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className="flex h-9 items-center justify-between rounded-[6px] px-2.5 text-[13px] transition-colors"
                  style={{
                    backgroundColor: item.active ? 'var(--rf-active)' : 'transparent',
                    color: item.active ? 'var(--rf-active-text)' : 'var(--rf-secondary)',
                    fontWeight: item.active ? 600 : 400,
                  }}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </span>
                  {typeof item.badge === 'number' && item.badge > 0 && (
                    <span
                      className="font-mono-num rounded-[4px] border px-1.5 py-0.5 text-[11px] leading-none"
                      style={{
                        backgroundColor: 'var(--rf-subtle)',
                        borderColor: 'var(--rf-line)',
                        color: 'var(--rf-secondary)',
                      }}
                    >
                      {item.badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Session Role & Theme Footer */}
        <div className="flex flex-col gap-2.5">
          <Link
            href="/access"
            className="flex items-center justify-between gap-2 rounded-[6px] border px-2.5 py-2 text-[12px] font-medium transition-colors"
            style={{
              backgroundColor: 'var(--rf-subtle)',
              borderColor: 'var(--rf-line)',
              color: 'var(--rf-secondary)',
            }}
          >
            <span className="flex min-w-0 items-center gap-2">
              {authUser ? (
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--rf-green)' }} />
              ) : (
                <Box className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="truncate">
                {authUser ? authUser.name : backendStatus === 'live' ? 'Guest Demo' : 'Sandbox Mode'}
              </span>
            </span>
            <span
              className="font-mono-num shrink-0 rounded-[4px] border px-1.5 py-0.5 text-[10px] leading-none"
              style={{
                backgroundColor: 'var(--rf-surface)',
                borderColor: 'var(--rf-line)',
                color: authUser ? 'var(--rf-ink)' : 'var(--rf-muted)',
              }}
            >
              {authUser ? authUser.role : 'DEMO'}
            </span>
          </Link>

          <div
            className="grid grid-cols-2 rounded-[6px] border p-0.5 text-[12px] font-medium"
            style={{
              backgroundColor: 'var(--rf-subtle)',
              borderColor: 'var(--rf-line)',
            }}
          >
            <button
              type="button"
              onClick={() => setTheme('light')}
              className="flex h-7 items-center justify-center gap-1.5 rounded-[4px] transition-colors"
              style={{
                backgroundColor: theme === 'light' ? 'var(--rf-pill-active)' : 'transparent',
                color: theme === 'light' ? 'var(--rf-ink)' : 'var(--rf-muted)',
              }}
            >
              <Sun className="h-3.5 w-3.5" />
              <span>Light</span>
            </button>
            <button
              type="button"
              onClick={() => setTheme('dark')}
              className="flex h-7 items-center justify-center gap-1.5 rounded-[4px] transition-colors"
              style={{
                backgroundColor: theme === 'dark' ? 'var(--rf-pill-active)' : 'transparent',
                color: theme === 'dark' ? 'var(--rf-ink)' : 'var(--rf-muted)',
              }}
            >
              <Moon className="h-3.5 w-3.5" />
              <span>Dark</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top 48px Context Bar */}
        <header
          className="flex h-12 shrink-0 items-center justify-between border-b px-4 lg:px-6"
          style={{
            backgroundColor: 'var(--rf-surface)',
            borderColor: 'var(--rf-line)',
          }}
        >
          <div className="flex items-center gap-2 text-[13px]">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="mr-1 rounded-[6px] border p-1 lg:hidden"
              style={{ borderColor: 'var(--rf-line)' }}
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            {breadcrumbs.map((crumb, idx) => (
              <span key={crumb.label} className="flex items-center gap-2">
                {idx > 0 && (
                  <span className="font-mono-num" style={{ color: 'var(--rf-muted)' }}>
                    /
                  </span>
                )}
                {crumb.href ? (
                  <Link
                    href={crumb.href}
                    className="hover:underline"
                    style={{ color: 'var(--rf-muted)' }}
                  >
                    {crumb.label}
                  </Link>
                ) : (
                  <span className="font-semibold" style={{ color: 'var(--rf-ink)' }}>
                    {crumb.label}
                  </span>
                )}
              </span>
            ))}
          </div>

          <div className="flex items-center gap-4">
            <span className="font-mono-num flex items-center gap-1.5 text-[12px]" style={{ color: 'var(--rf-secondary)' }}>
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{
                  backgroundColor:
                    backendStatus === 'live'
                      ? wsConnected
                        ? 'var(--rf-green)'
                        : 'var(--rf-amber)'
                      : backendStatus === 'connecting'
                        ? 'var(--rf-amber)'
                        : 'var(--rf-muted)',
                }}
              />
              {backendStatus === 'live'
                ? wsConnected
                  ? 'WS Live'
                  : 'API Live'
                : backendStatus === 'connecting'
                  ? 'Connecting...'
                  : 'Offline Fallback'}
            </span>
            <Link
              href="/simulator"
              className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border px-3 text-[12px] font-semibold transition-colors"
              style={{
                backgroundColor: 'var(--rf-surface)',
                borderColor: 'var(--rf-line)',
                color: 'var(--rf-ink)',
              }}
            >
              <Zap className="h-3.5 w-3.5" style={{ color: 'var(--rf-cobalt)' }} />
              <span>Run Chaos Demo</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </header>

        <main className="flex-1 overflow-auto">
          {backendStatus === 'offline' && (
            <div
              className="flex flex-wrap items-center justify-between gap-2 border-b px-6 py-2 text-[12px]"
              style={{
                backgroundColor: 'var(--rf-subtle)',
                borderColor: 'var(--rf-line)',
                color: 'var(--rf-secondary)',
              }}
            >
              <span>
                Backend API offline — displaying local sandbox fallback data until server is reachable.
              </span>
              <button
                type="button"
                onClick={() => void refreshAll()}
                className="font-mono-num rounded-[4px] border px-2 py-0.5 text-[11px] font-medium"
                style={{
                  backgroundColor: 'var(--rf-surface)',
                  borderColor: 'var(--rf-line)',
                  color: 'var(--rf-ink)',
                }}
              >
                Retry connection
              </button>
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
