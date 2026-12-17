'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, CheckCircle2, ChevronRight } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { StatusBadge } from '@/components/ui/status-badge';
import { useRelayFlowStore } from '@/lib/relayflow-store';

export default function DlqPage() {
  const { dlqJobs, replayDlqJob } = useRelayFlowStore();
  const [selectedId, setSelectedId] = useState<string>(dlqJobs[0]?.id ?? '');
  const [candidateText, setCandidateText] = useState<string>('');
  const [isEditingJson, setIsEditingJson] = useState<boolean>(false);
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [isReplaying, setIsReplaying] = useState<boolean>(false);
  const [replayedRunId, setReplayedRunId] = useState<string | null>(null);

  const selectedJob = useMemo(
    () => dlqJobs.find((j) => j.id === selectedId) ?? dlqJobs[0] ?? null,
    [dlqJobs, selectedId],
  );

  useEffect(() => {
    if (!selectedJob) {
      setCandidateText('');
      return;
    }
    const candidateDefault =
      selectedJob.originalPayload.delivery_profile === 'legacy'
        ? { ...selectedJob.originalPayload, delivery_profile: 'primary' }
        : selectedJob.originalPayload;
    setCandidateText(JSON.stringify(candidateDefault, null, 2));
    setJsonError(null);
  }, [selectedJob]);

  const originalLines = useMemo(
    () => (selectedJob ? JSON.stringify(selectedJob.originalPayload, null, 2).split('\n') : []),
    [selectedJob],
  );

  const candidateLines = useMemo(() => candidateText.split('\n'), [candidateText]);

  const changedLineCount = useMemo(() => {
    const maxLen = Math.max(originalLines.length, candidateLines.length);
    let count = 0;
    for (let i = 0; i < maxLen; i += 1) {
      if ((originalLines[i] ?? '') !== (candidateLines[i] ?? '')) count += 1;
    }
    return count;
  }, [originalLines, candidateLines]);

  const handleReplay = async () => {
    if (!selectedJob || isReplaying) return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(candidateText) as Record<string, unknown>;
    } catch {
      setJsonError('Invalid JSON payload. Fix syntax before replaying.');
      return;
    }

    setJsonError(null);
    setIsReplaying(true);
    try {
      const replayed = await replayDlqJob(selectedJob.id, parsed);
      if (replayed) {
        setReplayedRunId(replayed.runId);
        if (typeof window !== 'undefined') {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      }
    } catch (err) {
      setJsonError(
        err instanceof Error ? err.message : 'Failed to enqueue DLQ partial replay.',
      );
    } finally {
      setIsReplaying(false);
    }
  };

  return (
    <AppShell breadcrumbs={[{ label: 'Workbench', href: '/' }, { label: 'Dead Letter Queue' }]}>
      <div className="mx-auto max-w-[1220px] space-y-5 px-6 py-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-[22px] font-semibold tracking-[-0.02em]">Dead Letter Queue</h1>
            <p className="mt-1 text-[13px]" style={{ color: 'var(--rf-secondary)' }}>
              Inspect exhausted deliveries, correct the payload, and replay from the failed node.
            </p>
          </div>
          <StatusBadge
            status={dlqJobs.length > 0 ? 'OPEN' : 'CLOSED'}
            labelOverride={
              dlqJobs.length > 0 ? `${dlqJobs.length} FAILED RUNS` : '0 FAILED RUNS'
            }
          />
        </div>

        {replayedRunId && (
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border px-4 py-3"
            style={{
              backgroundColor: 'var(--rf-green-bg)',
              borderColor: 'var(--rf-green-border)',
              color: 'var(--rf-green-text)',
            }}
          >
            <div className="flex items-center gap-2 text-[13px] font-medium">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>
                Replayed successfully from failed node as{' '}
                <span className="font-mono-num font-semibold">{replayedRunId}</span>.
              </span>
            </div>
            <Link
              href={`/runs/${replayedRunId}`}
              className="font-mono-num inline-flex items-center gap-1 text-[12px] font-semibold underline"
            >
              <span>Inspect replayed trace</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        )}

        {/* Failed Runs Table */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-semibold tracking-[-0.01em]">Failed runs</h2>
            <span className="font-mono-num text-[11.5px]" style={{ color: 'var(--rf-muted)' }}>
              Newest first ↓
            </span>
          </div>

          <div
            className="overflow-hidden rounded-[8px] border"
            style={{
              backgroundColor: 'var(--rf-surface)',
              borderColor: 'var(--rf-line)',
            }}
          >
            <table className="w-full border-collapse text-left text-[13px]">
              <thead>
                <tr
                  className="border-b text-[11px] font-semibold uppercase tracking-wider"
                  style={{
                    backgroundColor: 'var(--rf-subtle)',
                    borderColor: 'var(--rf-line)',
                    color: 'var(--rf-muted)',
                  }}
                >
                  <th className="px-4 py-2.5">Run ID</th>
                  <th className="px-4 py-2.5">Workflow</th>
                  <th className="px-4 py-2.5">Failed node</th>
                  <th className="px-4 py-2.5">Failure reason</th>
                  <th className="px-4 py-2.5">Attempts</th>
                  <th className="px-4 py-2.5">Last attempt (UTC)</th>
                  <th className="w-8 px-3 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {dlqJobs.length === 0 ? (
                  <tr>
                    <td
                      colSpan={7}
                      className="px-4 py-8 text-center text-[13px]"
                      style={{ color: 'var(--rf-muted)' }}
                    >
                      Dead Letter Queue is empty. Launch a Chaos Burst to simulate exhausted runs.
                    </td>
                  </tr>
                ) : (
                  dlqJobs.map((job) => {
                    const active = selectedJob?.id === job.id;
                    return (
                      <tr
                        key={job.id}
                        onClick={() => setSelectedId(job.id)}
                        className="cursor-pointer border-b last:border-b-0 transition-colors"
                        style={{
                          borderColor: 'var(--rf-line)',
                          backgroundColor: active ? 'var(--rf-active)' : 'transparent',
                        }}
                      >
                        <td
                          className="font-mono-num px-4 py-2.5 text-[12.5px] font-medium"
                          style={{ color: active ? 'var(--rf-cobalt)' : 'var(--rf-ink)' }}
                        >
                          {job.runId}
                        </td>
                        <td
                          className="font-mono-num px-4 py-2.5 text-[12.5px]"
                          style={{ color: 'var(--rf-secondary)' }}
                        >
                          {job.workflowSlug}
                        </td>
                        <td
                          className="font-mono-num px-4 py-2.5 text-[12px]"
                          style={{ color: 'var(--rf-ink)' }}
                        >
                          {job.failedNodeId} / {job.failedNodeType}
                        </td>
                        <td className="px-4 py-2.5">
                          <span
                            className="font-mono-num inline-flex items-center gap-1.5 text-[12px]"
                            style={{ color: 'var(--rf-ink)' }}
                          >
                            <span
                              className="h-1.5 w-1.5 rounded-full"
                              style={{ backgroundColor: 'var(--rf-red)' }}
                            />
                            {job.failureReason}
                          </span>
                        </td>
                        <td
                          className="font-mono-num px-4 py-2.5 text-[12px]"
                          style={{ color: 'var(--rf-ink)' }}
                        >
                          {job.attempts} / {job.maxAttempts}
                        </td>
                        <td
                          className="font-mono-num px-4 py-2.5 text-[12px]"
                          style={{ color: 'var(--rf-muted)' }}
                        >
                          {job.lastAttemptUtc}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <ChevronRight className="h-4 w-4" style={{ color: 'var(--rf-muted)' }} />
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Split-Pane JSON Diff & Replay Editor */}
        {selectedJob && (
          <section
            className="overflow-hidden rounded-[8px] border"
            style={{
              backgroundColor: 'var(--rf-surface)',
              borderColor: 'var(--rf-line)',
            }}
          >
            {/* Header */}
            <div
              className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3"
              style={{ borderColor: 'var(--rf-line)' }}
            >
              <div>
                <div className="text-[14px] font-semibold">Replay payload</div>
                <div className="font-mono-num mt-0.5 text-[11.5px]" style={{ color: 'var(--rf-muted)' }}>
                  {selectedJob.runId} / {selectedJob.workflowSlug} / {selectedJob.failedNodeId}
                </div>
              </div>
              <StatusBadge status="DEAD_LETTER" />
            </div>

            {/* Sub-bar */}
            <div
              className="flex items-center justify-between border-b px-4 py-2 text-[11.5px]"
              style={{
                backgroundColor: 'var(--rf-subtle)',
                borderColor: 'var(--rf-line)',
              }}
            >
              <span className="font-semibold">JSON body</span>
              <span className="font-mono-num" style={{ color: 'var(--rf-muted)' }}>
                {changedLineCount} {changedLineCount === 1 ? 'line' : 'lines'} changed
              </span>
            </div>

            {/* 2-Column Diff */}
            <div className="grid grid-cols-1 lg:grid-cols-2">
              {/* Left Read-only Original */}
              <div className="border-b lg:border-r lg:border-b-0" style={{ borderColor: 'var(--rf-line)' }}>
                <div
                  className="flex items-center justify-between border-b px-4 py-1.5 text-[11px]"
                  style={{ borderColor: 'var(--rf-line)', color: 'var(--rf-muted)' }}
                >
                  <span className="font-semibold">Original payload</span>
                  <span className="font-mono-num">READ ONLY</span>
                </div>
                <div className="font-mono-num overflow-x-auto py-2 text-[12px] leading-6">
                  {originalLines.map((line, i) => {
                    const changed = (candidateLines[i] ?? '') !== line;
                    return (
                      <div
                        key={`${i}_${line}`}
                        className="flex px-3"
                        style={{
                          backgroundColor: changed ? 'var(--rf-red-bg)' : 'transparent',
                        }}
                      >
                        <span className="w-6 shrink-0 select-none text-right pr-2" style={{ color: 'var(--rf-muted)' }}>
                          {i + 1}
                        </span>
                        <span
                          className="w-4 shrink-0 select-none"
                          style={{ color: changed ? 'var(--rf-red-text)' : 'transparent' }}
                        >
                          -
                        </span>
                        <span className="whitespace-pre">{line}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Right Candidate (Diff View / Editable Toggle) */}
              <div>
                <div
                  className="flex items-center justify-between border-b px-4 py-1.5 text-[11px]"
                  style={{ borderColor: 'var(--rf-line)', color: 'var(--rf-muted)' }}
                >
                  <span className="font-semibold">Replay payload</span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono-num">CANDIDATE</span>
                    <button
                      type="button"
                      onClick={() => setIsEditingJson((v) => !v)}
                      className="rounded border px-2 py-0.5 text-[10.5px] font-medium transition-colors"
                      style={{
                        borderColor: 'var(--rf-line)',
                        backgroundColor: 'var(--rf-subtle)',
                        color: 'var(--rf-ink)',
                      }}
                    >
                      {isEditingJson ? 'Show Diff' : 'Edit JSON'}
                    </button>
                  </div>
                </div>
                {isEditingJson ? (
                  <textarea
                    value={candidateText}
                    onChange={(e) => setCandidateText(e.target.value)}
                    spellCheck={false}
                    rows={Math.max(8, originalLines.length + 1)}
                    className="font-mono-num w-full resize-none bg-transparent p-3 text-[12px] leading-6 outline-none"
                    style={{ color: 'var(--rf-ink)' }}
                  />
                ) : (
                  <div className="font-mono-num overflow-x-auto py-2 text-[12px] leading-6">
                    {candidateLines.map((line, i) => {
                      const changed = (originalLines[i] ?? '') !== line;
                      return (
                        <div
                          key={`${i}_${line}`}
                          className="flex px-3"
                          style={{
                            backgroundColor: changed ? 'var(--rf-green-bg)' : 'transparent',
                          }}
                        >
                          <span className="w-6 shrink-0 select-none pr-2 text-right" style={{ color: 'var(--rf-muted)' }}>
                            {i + 1}
                          </span>
                          <span
                            className="w-4 shrink-0 select-none"
                            style={{ color: changed ? 'var(--rf-green-text)' : 'transparent' }}
                          >
                            +
                          </span>
                          <span className="whitespace-pre">{line}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
                {jsonError && (
                  <div className="px-3 pb-2 text-[11.5px]" style={{ color: 'var(--rf-red-text)' }}>
                    {jsonError}
                  </div>
                )}
              </div>
            </div>

            {/* Footer */}
            <div
              className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3"
              style={{
                backgroundColor: 'var(--rf-subtle)',
                borderColor: 'var(--rf-line)',
              }}
            >
              <div>
                <div className="text-[12.5px] font-semibold">
                  Replay starts at <span className="font-mono-num">{selectedJob.failedNodeId}</span>. Earlier steps won&apos;t run again.
                </div>
                <div className="text-[11.5px]" style={{ color: 'var(--rf-muted)' }}>
                  The original idempotency key is preserved for audit traceability.
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleReplay()}
                disabled={isReplaying}
                className="inline-flex h-9 items-center gap-2 rounded-[6px] px-4 text-[13px] font-semibold text-white disabled:opacity-50"
                style={{ backgroundColor: 'var(--rf-cobalt)' }}
              >
                <span>{isReplaying ? 'Replaying...' : 'Replay from Failed Step'}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </section>
        )}
      </div>
    </AppShell>
  );
}
