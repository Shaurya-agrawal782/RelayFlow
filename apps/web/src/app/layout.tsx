import type { Metadata } from 'next';
import { ThemeProvider } from '@/components/theme-provider';
import { RelayFlowProvider } from '@/lib/relayflow-store';
import './globals.css';

export const metadata: Metadata = {
  title: 'RelayFlow — Distributed Webhook & DAG Workflow Engine',
  description:
    'Reliable event-driven DAG orchestration, Redis Lua rate limiting, circuit breakers, DLQ replay, and live execution telemetry.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <body>
        <ThemeProvider>
          <RelayFlowProvider>{children}</RelayFlowProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
