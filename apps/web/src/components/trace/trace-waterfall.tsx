'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { StatusBadge } from '@/components/ui/status-badge';
import type { TraceAttemptSpan, WorkflowRunRecord } from '@/lib/seed-data';

function spanBarColor(status: TraceAttemptSpan['status']): string {
  if (status === 'FAILED') return 'var(--rf-red)';
  if (status === 'BACKOFF') return 'var(--rf-amber)';
  return 'var(--rf-green)';
}

function spanTextColor(status: TraceAttemptSpan['status']): string {
  if (status === 'FAILED') return 'var(--rf-red-text)';
  if (status === 'BACKOFF') return 'var(--rf-amber-text)';
  return 'var(--rf-green-text)';
}

export function TraceWaterfallView({ run }: { run: WorkflowRunRecord }) {
  const defaultSpan =
    run.spans.find((s) => s.status === 'FAILED') ?? run.spans[0];
  const [selectedSpanId, setSelectedSpanId] = useState<string>(defaultSpan?.id ?? '');

  const selectedSpan = useMemo(
    () => run.spans.find((s) => s.id === selectedSpanId) ?? run.spans[0],
    [run.spans, selectedSpanId],
  );

  const maxAxisMs = useMemo(() => {
    const end = run.spans.reduce(
      (max, sp) => Math.max(max, sp.startMs + sp.durationMs),
      run.durationMs,
    );
    return Math.max(100, Math.ceil(end / 40) * 40);
  }, [run]);

  const ticks = useMemo(
    () => [0, 0.25, 0.5, 0.75, 1].map((ratio) => Math.round(maxAxisMs * ratio)),
    [maxAxisMs],
  );

  const hadRetryRecovery =
    run.status === 'SUCCEEDED' && run.retriesUsed > 0;

  return (
    <div className="flex min-h-[calc(100vh-48px)] flex-col lg:flex-row">
      {/* Left/Center 62%: Summary + Waterfall */}
      <div className="min-w-0 flex-1 space-y-5 px-6 py-5">
        <Link
          href="/runs"
          className="inline-flex items-center gap-1.5 text-[12.5px] font-medium hover:underline"
          style={{ color: 'var(--rf-cobalt)' }}
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Recent runs</span>
        </Link>

        {/* Run Title */}
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-mono-num text-[24px] font-semibold tracking-tight">
              {run.id}
            </h1>
            <StatusBadge status={run.status} />
          </div>
          <div
            className="font-mono-num mt-1 flex flex-wrap items-center gap-2 text-[12px]"
            style={{ color: 'var(--rf-muted)' }}
          >
            <span>{run.workflowSlug}</span>
            <span>/</span>
            <span>v{run.workflowVersion}</span>
            <span>/</span>
            <span>{run.timestampUtc} UTC</span>
          </div>
        </div>

        {/* 4-Metric Run Strip */}
        <div
          className="grid grid-cols-2 gap-4 rounded-[8px] border px-4 py-3 sm:grid-cols-4"
          style={{
            backgroundColor: 'var(--rf-surface)',
            borderColor: 'var(--rf-line)',
          }}
        >
          <div>
            <div className="text-[11px]" style={{ color: 'var(--rf-muted)' }}>
              Total duration
            </div>
            <div className="font-mono-num mt-1 text-[16px] font-semibold">
              {run.durationMs} ms
            </div>
          </div>
          <div>
            <div className="text-[11px]" style={{ color: 'var(--rf-muted)' }}>
              Workflow steps
            </div>
            <div className="font-mono-num mt-1 text-[16px] font-semibold">
              {run.stepsCompleted} / {run.stepsTotal}
            </div>
          </div>
          <div>
            <div className="text-[11px]" style={{ color: 'var(--rf-muted)' }}>
              HTTP retries
            </div>
            <div className="font-mono-num mt-1 text-[16px] font-semibold">
              {run.retriesUsed} of {run.maxRetries}
            </div>
          </div>
          <div>
            <div className="text-[11px]" style={{ color: 'var(--rf-muted)' }}>
              Idempotency key
            </div>
            <div className="font-mono-num mt-1 truncate text-[14px] font-medium">
              {run.idempotencyKey}
            </div>
          </div>
        </div>

        {/* Waterfall Section */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="text-[15px] font-semibold tracking-[-0.01em]">
                Execution waterfall
              </h2>
              <p className="text-[12px]" style={{ color: 'var(--rf-secondary)' }}>
                Elapsed time from webhook receipt. Click any row to inspect payload &amp; HMAC headers.
              </p>
            </div>
            <div className="flex items-center gap-3.5 text-[11.5px]" style={{ color: 'var(--rf-secondary)' }}>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: 'var(--rf-green)' }} />
                Success
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: 'var(--rf-amber)' }} />
                Backoff
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: 'var(--rf-red)' }} />
                Error
              </span>
            </div>
          </div>

          <div
            className="overflow-hidden rounded-[8px] border"
            style={{
              backgroundColor: 'var(--rf-surface)',
              borderColor: 'var(--rf-line)',
            }}
          >
            {/* Axis Header */}
            <div
              className="grid grid-cols-[175px_1fr_115px] items-center border-b px-3.5 py-2 text-[11px] font-medium"
              style={{
                backgroundColor: 'var(--rf-subtle)',
                borderColor: 'var(--rf-line)',
                color: 'var(--rf-muted)',
              }}
            >
              <div>Step / Attempt</div>
              <div className="font-mono-num flex justify-between px-2">
                {ticks.map((t, idx) => (
                  <span key={t}>
                    {idx === ticks.length - 1 ? `${t} ms` : t}
                  </span>
                ))}
              </div>
              <div className="text-right">Result</div>
            </div>

            {/* Rows */}
            <div>
              {run.spans.length === 0 ? (
                <div
                  className="px-4 py-8 text-center text-[12.5px]"
                  style={{ color: 'var(--rf-muted)' }}
                >
                  Waiting for worker step execution spans...
                </div>
              ) : (
                run.spans.map((span) => {
                const isSelected = selectedSpan?.id === span.id;
                const leftPct = (span.startMs / maxAxisMs) * 100;
                const widthPct = Math.max(1.8, (span.durationMs / maxAxisMs) * 100);

                return (
                  <button
                    key={span.id}
                    type="button"
                    onClick={() => setSelectedSpanId(span.id)}
                    className="grid w-full grid-cols-[175px_1fr_115px] items-center border-b px-3.5 py-2.5 text-left transition-colors last:border-b-0"
                    style={{
                      borderColor: 'var(--rf-line)',
                      backgroundColor: isSelected ? 'var(--rf-active)' : 'transparent',
                    }}
                  >
                    <div className="min-w-0 pr-2">
                      <div
                        className="truncate text-[12.5px] font-semibold"
                        style={{
                          color: isSelected ? 'var(--rf-active-text)' : 'var(--rf-ink)',
                        }}
                      >
                        {span.stepTitle}
                      </div>
                      <div className="truncate text-[11px]" style={{ color: 'var(--rf-muted)' }}>
                        {span.label}
                      </div>
                    </div>

                    {/* Timeline Bar Track */}
                    <div className="relative mx-2 h-6">
                      {/* Vertical gridlines */}
                      <div className="pointer-events-none absolute inset-0 flex justify-between">
                        {ticks.map((t) => (
                          <div
                            key={t}
                            className="h-full w-px"
                            style={{ backgroundColor: 'var(--rf-line)' }}
                          />
                        ))}
                      </div>

                      {span.kind === 'BACKOFF' ? (
                        <div
                          className="absolute top-1/2 -translate-y-1/2 border-t-2 border-dashed"
                          style={{
                            left: `${leftPct}%`,
                            width: `${widthPct}%`,
                            borderColor: 'var(--rf-amber)',
                          }}
                        />
                      ) : (
                        <div
                          className="absolute top-1.5 h-3 rounded-[3px]"
                          style={{
                            left: `${leftPct}%`,
                            width: `${widthPct}%`,
                            backgroundColor: spanBarColor(span.status),
                          }}
                        />
                      )}
                    </div>

                    <div className="flex items-center justify-end gap-1.5">
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{ backgroundColor: spanBarColor(span.status) }}
                      />
                      <span
                        className="font-mono-num text-[11.5px] font-medium"
                        style={{ color: spanTextColor(span.status) }}
                      >
                        {span.resultText}
                      </span>
                    </div>
                  </button>
                );
              })
              )}
            </div>

            <div
              className="font-mono-num border-t px-3.5 py-2 text-[11px]"
              style={{
                backgroundColor: 'var(--rf-subtle)',
                borderColor: 'var(--rf-line)',
                color: 'var(--rf-muted)',
              }}
            >
              Trace complete · {run.stepsTotal} steps · {run.durationMs} ms elapsed
            </div>
          </div>
        </div>

        {/* Recovery Banner */}
        {hadRetryRecovery && (
          <div
            className="flex items-start gap-2.5 rounded-[8px] border px-4 py-3"
            style={{
              backgroundColor: 'var(--rf-surface)',
              borderColor: 'var(--rf-line)',
            }}
          >
            <span
              className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: 'var(--rf-green)' }}
            />
            <div>
              <div className="text-[12.5px] font-semibold">
                Delivery recovered on retry attempt #{run.retriesUsed + 1}
              </div>
              <div className="text-[12px]" style={{ color: 'var(--rf-secondary)' }}>
                The original idempotency key (<span className="font-mono-num">{run.idempotencyKey}</span>) was preserved across retries.
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Right 380px Attempt Inspector */}
      <aside
        className="w-full shrink-0 space-y-4 border-t p-5 lg:w-[380px] lg:border-t-0 lg:border-l"
        style={{
          backgroundColor: 'var(--rf-surface)',
          borderColor: 'var(--rf-line)',
        }}
      >
        {selectedSpan ? (
          <>
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-[11.5px] font-medium" style={{ color: 'var(--rf-muted)' }}>
                  Attempt inspector
                </div>
                <h2 className="mt-1 text-[17px] font-semibold tracking-tight">
                  {selectedSpan.stepTitle}
                </h2>
                <div className="font-mono-num mt-0.5 text-[11.5px]" style={{ color: 'var(--rf-muted)' }}>
                  {selectedSpan.nodeId} / {selectedSpan.label}
                </div>
              </div>
              {selectedSpan.httpStatus && (
                <StatusBadge
                  status={selectedSpan.status === 'FAILED' ? 'OPEN' : 'CLOSED'}
                  labelOverride={String(selectedSpan.httpStatus)}
                />
              )}
            </div>

            {selectedSpan.kind === 'BACKOFF' && (
              <div className="space-y-3">
                <div className="text-[11.5px] font-semibold" style={{ color: 'var(--rf-secondary)' }}>
                  Backoff &amp; jitter schedule
                </div>
                <div
                  className="font-mono-num space-y-2 rounded-[6px] border p-3 text-[11.5px]"
                  style={{
                    backgroundColor: 'var(--rf-subtle)',
                    borderColor: 'var(--rf-line)',
                    color: 'var(--rf-ink)',
                  }}
                >
                  <div className="flex justify-between">
                    <span style={{ color: 'var(--rf-muted)' }}>Strategy</span>
                    <span>Exponential + Full Jitter</span>
                  </div>
                  <div className="flex justify-between">
                    <span style={{ color: 'var(--rf-muted)' }}>Computed sleep</span>
                    <span>{selectedSpan.durationMs} ms</span>
                  </div>
                  <div className="flex justify-between">
                    <span style={{ color: 'var(--rf-muted)' }}>Window offset</span>
                    <span>{selectedSpan.startMs} ms → {selectedSpan.startMs + selectedSpan.durationMs} ms</span>
                  </div>
                </div>
                <p className="text-[11.5px] leading-relaxed" style={{ color: 'var(--rf-secondary)' }}>
                  Full jitter randomizes retry timing across the backoff interval to prevent thundering-herd spikes against recovering endpoints.
                </p>
              </div>
            )}

            {selectedSpan.requestUrl && (
              <div>
                <div className="mb-1.5 text-[11.5px] font-semibold" style={{ color: 'var(--rf-secondary)' }}>
                  Request
                </div>
                <div
                  className="font-mono-num break-all rounded-[6px] border px-3 py-2 text-[11.5px]"
                  style={{
                    backgroundColor: 'var(--rf-subtle)',
                    borderColor: 'var(--rf-line)',
                    color: 'var(--rf-ink)',
                  }}
                >
                  {selectedSpan.requestMethod ?? 'POST'} {selectedSpan.requestUrl}
                </div>
              </div>
            )}

            {selectedSpan.headers && (
              <div>
                <div className="mb-1.5 text-[11.5px] font-semibold" style={{ color: 'var(--rf-secondary)' }}>
                  Request headers
                </div>
                <pre
                  className="font-mono-num overflow-x-auto rounded-[6px] border p-3 text-[11px] leading-relaxed"
                  style={{
                    backgroundColor: 'var(--rf-subtle)',
                    borderColor: 'var(--rf-line)',
                    color: 'var(--rf-ink)',
                  }}
                >
                  {Object.entries(selectedSpan.headers)
                    .map(([k, v]) => `${k}: ${v}`)
                    .join('\n')}
                </pre>
              </div>
            )}

            {selectedSpan.requestBody && (
              <div>
                <div className="mb-1.5 text-[11.5px] font-semibold" style={{ color: 'var(--rf-secondary)' }}>
                  JSON body
                </div>
                <pre
                  className="font-mono-num overflow-x-auto rounded-[6px] border p-3 text-[11px] leading-relaxed"
                  style={{
                    backgroundColor: 'var(--rf-subtle)',
                    borderColor: 'var(--rf-line)',
                    color: 'var(--rf-ink)',
                  }}
                >
                  {JSON.stringify(selectedSpan.requestBody, null, 2)}
                </pre>
              </div>
            )}

            {selectedSpan.responseBody && (
              <div>
                <div className="mb-1.5 text-[11.5px] font-semibold" style={{ color: 'var(--rf-secondary)' }}>
                  Response
                </div>
                <pre
                  className="font-mono-num overflow-x-auto rounded-[6px] border p-3 text-[11px] leading-relaxed"
                  style={{
                    backgroundColor: 'var(--rf-subtle)',
                    borderColor: 'var(--rf-line)',
                    color: 'var(--rf-ink)',
                  }}
                >
                  {JSON.stringify(selectedSpan.responseBody, null, 2)}
                </pre>
              </div>
            )}

            {selectedSpan.latencyBreakdown && (
              <div className="border-t pt-3" style={{ borderColor: 'var(--rf-line)' }}>
                <div className="mb-1 text-[11.5px] font-semibold" style={{ color: 'var(--rf-secondary)' }}>
                  Latency breakdown
                </div>
                <div className="font-mono-num flex gap-4 text-[11.5px]" style={{ color: 'var(--rf-muted)' }}>
                  <span>Connect {selectedSpan.latencyBreakdown.connectMs} ms</span>
                  <span>TTFB {selectedSpan.latencyBreakdown.ttfbMs} ms</span>
                  <span>Body {selectedSpan.latencyBreakdown.bodyMs} ms</span>
                </div>
              </div>
            )}
          </>
        ) : null}
      </aside>
    </div>
  );
}
