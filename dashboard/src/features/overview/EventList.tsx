import { CircleAlert, CircleCheck, Info, TriangleAlert, Radio, type LucideIcon } from 'lucide-react';
import { EmptyState } from '../../components/ui/States';
import type { EventSeverity, ObservedEvent } from '../../types/telemetry';
import { formatClock } from '../../utils/format';

const ICONS: Record<EventSeverity, { icon: LucideIcon; className: string }> = {
  info: { icon: Info, className: 'text-fg-dim' },
  ok: { icon: CircleCheck, className: 'text-ok' },
  warn: { icon: TriangleAlert, className: 'text-warn' },
  error: { icon: CircleAlert, className: 'text-bad' },
};

export function EventList({ events, limit = 8 }: { events: ObservedEvent[]; limit?: number }) {
  if (events.length === 0) {
    return (
      <EmptyState icon={Radio} title="No changes observed yet">
        Entries appear when a node stops answering, a leader changes or a Raft term advances while this tab is open.
      </EmptyState>
    );
  }
  return (
    <ol className="divide-y divide-line">
      {events.slice(0, limit).map((e) => {
        const { icon: Icon, className } = ICONS[e.severity];
        return (
          <li key={e.id} className="flex gap-2.5 px-3 py-2">
            <Icon className={`mt-0.5 size-3.5 shrink-0 ${className}`} aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="text-[13px] text-fg">{e.title}</p>
              {e.detail ? <p className="text-xs text-fg-dim">{e.detail}</p> : null}
            </div>
            <time dateTime={new Date(e.at).toISOString()} className="shrink-0 font-mono text-xs text-fg-dim">{formatClock(e.at)}</time>
          </li>
        );
      })}
    </ol>
  );
}
