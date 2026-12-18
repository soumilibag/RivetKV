import type { ButtonHTMLAttributes } from 'react';
import { cn } from '../../utils/cn';

type Variant = 'neutral' | 'primary' | 'danger';

const VARIANTS: Record<Variant, string> = {
  neutral: 'border-line-strong bg-raised text-fg hover:border-fg-dim',
  primary: 'border-rivet bg-rivet text-canvas font-medium hover:bg-rivet-strong hover:border-rivet-strong',
  danger: 'border-bad/60 bg-bad/10 text-bad hover:bg-bad/20',
};

export function Button({ variant = 'neutral', className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      type="button"
      {...rest}
      className={cn(
        'inline-flex h-8 items-center justify-center gap-1.5 rounded border px-3 text-[13px] transition-colors disabled:opacity-45 disabled:hover:border-line-strong',
        VARIANTS[variant],
        className,
      )}
    />
  );
}
