import type { CircuitState, RunStatus } from '@relayflow/shared';

type BadgeVariant = RunStatus | CircuitState | 'PUBLISHED' | 'PAUSED' | 'INFO';

interface BadgeTone {
  dotColor: string;
  textColor: string;
  bgColor: string;
  borderColor: string;
  label: string;
}

const TONE_MAP: Record<BadgeVariant, BadgeTone> = {
  SUCCEEDED: {
    dotColor: 'var(--rf-green)',
    textColor: 'var(--rf-green-text)',
    bgColor: 'var(--rf-green-bg)',
    borderColor: 'var(--rf-green-border)',
    label: 'SUCCEEDED',
  },
  CLOSED: {
    dotColor: 'var(--rf-green)',
    textColor: 'var(--rf-green-text)',
    bgColor: 'var(--rf-green-bg)',
    borderColor: 'var(--rf-green-border)',
    label: 'CLOSED',
  },
  RETRYING: {
    dotColor: 'var(--rf-amber)',
    textColor: 'var(--rf-amber-text)',
    bgColor: 'var(--rf-amber-bg)',
    borderColor: 'var(--rf-amber-border)',
    label: 'RETRYING',
  },
  HALF_OPEN: {
    dotColor: 'var(--rf-amber)',
    textColor: 'var(--rf-amber-text)',
    bgColor: 'var(--rf-amber-bg)',
    borderColor: 'var(--rf-amber-border)',
    label: 'HALF-OPEN',
  },
  RUNNING: {
    dotColor: 'var(--rf-cobalt)',
    textColor: 'var(--rf-active-text)',
    bgColor: 'var(--rf-active)',
    borderColor: 'var(--rf-line)',
    label: 'RUNNING',
  },
  PENDING: {
    dotColor: 'var(--rf-muted)',
    textColor: 'var(--rf-secondary)',
    bgColor: 'var(--rf-subtle)',
    borderColor: 'var(--rf-line)',
    label: 'PENDING',
  },
  DEAD_LETTER: {
    dotColor: 'var(--rf-red)',
    textColor: 'var(--rf-red-text)',
    bgColor: 'var(--rf-red-bg)',
    borderColor: 'var(--rf-red-border)',
    label: 'DEAD_LETTER',
  },
  OPEN: {
    dotColor: 'var(--rf-red)',
    textColor: 'var(--rf-red-text)',
    bgColor: 'var(--rf-red-bg)',
    borderColor: 'var(--rf-red-border)',
    label: 'OPEN',
  },
  PUBLISHED: {
    dotColor: 'var(--rf-green)',
    textColor: 'var(--rf-secondary)',
    bgColor: 'var(--rf-subtle)',
    borderColor: 'var(--rf-line)',
    label: 'PUBLISHED',
  },
  PAUSED: {
    dotColor: 'var(--rf-muted)',
    textColor: 'var(--rf-muted)',
    bgColor: 'var(--rf-subtle)',
    borderColor: 'var(--rf-line)',
    label: 'PAUSED',
  },
  INFO: {
    dotColor: 'var(--rf-cobalt)',
    textColor: 'var(--rf-secondary)',
    bgColor: 'var(--rf-subtle)',
    borderColor: 'var(--rf-line)',
    label: 'INFO',
  },
};

export function StatusBadge({
  status,
  showDot = true,
  labelOverride,
}: {
  status: BadgeVariant;
  showDot?: boolean;
  labelOverride?: string;
}) {
  const tone = TONE_MAP[status];
  return (
    <span
      className="font-mono-num inline-flex items-center gap-1.5 rounded-[6px] border px-2 py-0.5 text-[11px] font-medium leading-4 tracking-tight"
      style={{
        backgroundColor: tone.bgColor,
        borderColor: tone.borderColor,
        color: tone.textColor,
      }}
    >
      {showDot && (
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: tone.dotColor }}
        />
      )}
      {labelOverride ?? tone.label}
    </span>
  );
}
