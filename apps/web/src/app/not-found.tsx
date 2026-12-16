import Link from 'next/link';

export default function NotFoundPage() {
  return (
    <main
      className="flex min-h-screen flex-col items-center justify-center px-6 text-center"
      style={{ backgroundColor: 'var(--rf-canvas)', color: 'var(--rf-ink)' }}
    >
      <div
        className="w-full max-w-md rounded-[8px] border p-6"
        style={{ backgroundColor: 'var(--rf-surface)', borderColor: 'var(--rf-line)' }}
      >
        <div className="font-mono-num text-[12px]" style={{ color: 'var(--rf-muted)' }}>
          404 · NOT_FOUND
        </div>
        <h1 className="mt-2 text-[18px] font-semibold">Route not found</h1>
        <p className="mt-1 text-[13px]" style={{ color: 'var(--rf-secondary)' }}>
          The requested workflow or run could not be located in this workspace.
        </p>
        <Link
          href="/"
          className="mt-4 inline-flex h-8 items-center rounded-[6px] px-4 text-[12.5px] font-semibold text-white"
          style={{ backgroundColor: 'var(--rf-cobalt)' }}
        >
          Return to Overview
        </Link>
      </div>
    </main>
  );
}
