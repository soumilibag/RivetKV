import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';

export function Panel({ title, description, actions, children, className, flush = false }: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Remove body padding, for tables that run edge to edge. */
  flush?: boolean;
}) {
  return (
    <section className={cn('flex min-w-0 flex-col rounded border border-line bg-surface', className)}>
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-3 py-2">
        <div className="min-w-0">
          <h2 className="break-words text-[13px] font-medium text-fg">{title}</h2>
          {description ? <p className="mt-0.5 text-xs text-fg-dim">{description}</p> : null}
        </div>
        {actions ? <div className="max-w-full">{actions}</div> : null}
      </header>
      <div className={cn('min-h-0 flex-1', !flush && 'p-3')}>{children}</div>
    </section>
  );
}
