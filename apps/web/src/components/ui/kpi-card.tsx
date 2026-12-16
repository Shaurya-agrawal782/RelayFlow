interface KpiCardProps {
  label: string;
  value: string;
  unit?: string;
  subtext: string;
  dotColor?: 'green' | 'amber' | 'red';
}

const DOT_VAR: Record<'green' | 'amber' | 'red', string> = {
  green: 'var(--rf-green)',
  amber: 'var(--rf-amber)',
  red: 'var(--rf-red)',
};

export function KpiCard({ label, value, unit, subtext, dotColor }: KpiCardProps) {
  return (
    <div
      className="flex h-[82px] flex-col justify-between rounded-[8px] border px-3.5 py-2.5"
      style={{
        backgroundColor: 'var(--rf-surface)',
        borderColor: 'var(--rf-line)',
      }}
    >
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-medium" style={{ color: 'var(--rf-secondary)' }}>
          {label}
        </span>
        {dotColor && (
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: DOT_VAR[dotColor] }}
          />
        )}
      </div>
      <div className="flex items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-1">
          <span
            className="font-mono-num text-[22px] font-semibold leading-none tracking-tight"
            style={{ color: 'var(--rf-ink)' }}
          >
            {value}
          </span>
          {unit && (
            <span className="font-mono-num text-[11.5px]" style={{ color: 'var(--rf-muted)' }}>
              {unit}
            </span>
          )}
        </div>
        <span className="truncate text-[11px]" style={{ color: 'var(--rf-muted)' }}>
          {subtext}
        </span>
      </div>
    </div>
  );
}
