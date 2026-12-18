import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';
import type { Tone } from './Badge';

const RAIL: Record<Tone, string> = {
  neutral: 'border-l-line-strong',
  accent: 'border-l-rivet',
  ok: 'border-l-ok',
  warn: 'border-l-warn',
  bad: 'border-l-bad',
};

/**
 * One telemetry value. `value` is null when the backend did not supply it, in
 * which case a dash and the reason are shown instead of a guessed number.
 */
export function StatTile({ label, value, unit, detail, tone = 'neutral' }: {
  label: string;
  value: ReactNode | null;
  unit?: string;
  detail?: ReactNode;
  tone?: Tone;
}) {
  return (
    <div className={cn('min-w-0 rounded border border-l-2 border-line bg-surface px-3 py-2', RAIL[tone])}>
      <div className="truncate text-xs text-fg-muted">{label}</div>
      <div className="mt-1 flex items-baseline gap-1 font-mono text-xl font-medium leading-6 text-fg tabular-nums">
        {value === null ? <span className="text-fg-dim" aria-label="No data">&mdash;</span> : value}
        {value !== null && unit ? <span className="text-xs font-normal text-fg-muted">{unit}</span> : null}
      </div>
      {detail ? <div className="mt-0.5 line-clamp-2 text-xs leading-snug text-fg-dim">{detail}</div> : null}
    </div>
  );
}
