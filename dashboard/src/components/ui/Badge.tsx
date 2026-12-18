import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';

export type Tone = 'neutral' | 'accent' | 'ok' | 'warn' | 'bad';

const TONES: Record<Tone, string> = {
  neutral: 'border-line-strong text-fg-muted',
  accent: 'border-rivet/50 bg-rivet/10 text-rivet-strong',
  ok: 'border-ok/40 bg-ok/10 text-ok',
  warn: 'border-warn/40 bg-warn/10 text-warn',
  bad: 'border-bad/40 bg-bad/10 text-bad',
};

export function Badge({ tone = 'neutral', children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span title={title} className={cn('inline-flex items-center gap-1 rounded-sm border px-1.5 py-px font-mono text-[11px] leading-4', TONES[tone])}>
      {children}
    </span>
  );
}

const DOTS: Record<Tone, string> = {
  neutral: 'bg-fg-dim',
  accent: 'bg-rivet',
  ok: 'bg-ok',
  warn: 'bg-warn',
  bad: 'bg-bad',
};

export function StatusDot({ tone = 'neutral', pulse = false }: { tone?: Tone; pulse?: boolean }) {
  return <span aria-hidden="true" className={cn('inline-block size-2 shrink-0 rounded-full', DOTS[tone], pulse && 'animate-pulse')} />;
}
