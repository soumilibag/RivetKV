import type { SelectHTMLAttributes } from 'react';
import { cn } from '../../utils/cn';

/** Native select: keyboard and screen-reader behaviour come for free. */
export function Select({ label, className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { label: string }) {
  return (
    <label className="inline-flex items-center gap-1.5">
      <span className="sr-only">{label}</span>
      <select
        {...rest}
        className={cn('h-8 rounded border border-line-strong bg-raised px-2 text-[13px] text-fg hover:border-fg-dim', className)}
      >
        {children}
      </select>
    </label>
  );
}
