import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'RelayFlow — Distributed Workflow & Webhook Engine',
  description: 'Reliable event orchestration, DAG execution, rate limiting, and live telemetry.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-slate-950 text-slate-100 antialiased">{children}</body>
    </html>
  );
}
