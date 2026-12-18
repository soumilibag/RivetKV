import { CircleAlert, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export function EmptyState({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
      <Icon className="size-5 text-fg-dim" aria-hidden="true" />
      <p className="text-[13px] font-medium text-fg">{title}</p>
      {children ? <div className="max-w-md text-xs text-fg-muted">{children}</div> : null}
    </div>
  );
}

export function ErrorNotice({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded border border-bad/40 bg-bad/10 px-3 py-2">
      <CircleAlert className="mt-0.5 size-4 shrink-0 text-bad" aria-hidden="true" />
      <div className="min-w-0">
        <p className="text-[13px] font-medium text-fg">{title}</p>
        {children ? <div className="text-xs text-fg-muted">{children}</div> : null}
      </div>
    </div>
  );
}
