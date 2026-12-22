import { Link } from 'react-router-dom';
import { recorded } from '../api/recording';
import { Menu, RefreshCw } from 'lucide-react';
import { Wordmark } from '../components/Logo';
import { Badge, StatusDot, type Tone } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Select } from '../components/ui/Select';
import { NODES, nodeLabel } from '../config/nodes';
import { useTelemetry, type Connection } from '../features/telemetry/TelemetryProvider';
import { REFRESH_OPTIONS, useSettings } from '../hooks/useSettings';
import { useNow } from '../hooks/useNow';
import type { Scope } from '../types/telemetry';
import { cn } from '../utils/cn';
import { formatAgo } from '../utils/format';

const CONNECTION: Record<Connection, { tone: Tone; label: string }> = {
  connecting: { tone: 'neutral', label: 'Connecting' },
  connected: { tone: 'ok', label: 'Connected' },
  degraded: { tone: 'warn', label: 'Degraded' },
  disconnected: { tone: 'bad', label: 'Disconnected' },
};

export function TopBar({ onOpenMenu }: { onOpenMenu: () => void }) {
  const { connection, clusterName, snapshot, isFetching, updatedAt, refresh } = useTelemetry();
  const { refreshMs, setRefreshMs, scope, setScope } = useSettings();
  const now = useNow(1000);
  const status = CONNECTION[connection];
  const up = snapshot?.nodes.filter((n) => n.reachable).length ?? 0;
  const live = refreshMs > 0;

  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-surface px-3">
      <button
        type="button"
        onClick={onOpenMenu}
        aria-label="Open navigation"
        className="inline-flex size-8 items-center justify-center rounded text-fg-muted hover:bg-raised hover:text-fg md:hidden"
      >
        <Menu className="size-4" aria-hidden="true" />
      </button>
      {recorded ? (
        <Link to="/" aria-label="RivetKV home" title="Back to website">
          <Wordmark />
        </Link>
      ) : (
        <Wordmark />
      )}

      <span
        className="sm:hidden"
        role="status"
        aria-label={recorded ? 'Recorded run' : `Connection: ${status.label}`}
        title={recorded ? 'Recorded run' : status.label}
      >
        <StatusDot tone={recorded ? 'neutral' : status.tone} />
      </span>
      <div className="hidden h-5 w-px bg-line-strong sm:block" />
      <div className="hidden min-w-0 items-center gap-2 sm:flex">
        <span className="text-xs text-fg-dim">Cluster</span>
        <span className="truncate font-mono text-[13px] text-fg">{clusterName ?? 'unknown'}</span>
        <Badge
          tone={recorded ? 'neutral' : status.tone}
          title={
            !recorded && snapshot
              ? `${up} of ${snapshot.nodes.length} nodes answered the last poll`
              : undefined
          }
        >
          <StatusDot tone={recorded ? 'neutral' : status.tone} />
          {recorded ? 'Recorded run' : status.label}
          {!recorded && snapshot ? ` ${up}/${snapshot.nodes.length}` : ''}
        </Badge>
      </div>

      <div className="ml-auto flex items-center gap-2">
        {recorded ? (
          <span className="rounded border border-rivet/40 px-2 py-1 text-xs text-rivet-strong">
            Read only
          </span>
        ) : (
          <span className="hidden items-center gap-1.5 text-xs text-fg-muted lg:flex" aria-live="off">
            <StatusDot
              tone={!live ? 'neutral' : connection === 'disconnected' ? 'bad' : 'ok'}
              pulse={live && connection !== 'disconnected'}
            />
            {live ? 'Live' : 'Paused'}
            {updatedAt ? <span className="text-fg-dim">updated {formatAgo(updatedAt, now)}</span> : null}
          </span>
        )}
        <Select
          label="Node scope"
          value={String(scope)}
          onChange={(e) => setScope(e.target.value === 'all' ? 'all' : (Number(e.target.value) as Scope))}
        >
          <option value="all">All nodes</option>
          {NODES.map((n) => (
            <option key={n.id} value={n.id}>
              {nodeLabel(n.id)}
            </option>
          ))}
        </Select>
        {!recorded && (
          <>
            <Select
              label="Refresh interval"
              value={String(refreshMs)}
              onChange={(e) => setRefreshMs(Number(e.target.value))}
              className="hidden sm:block"
            >
              {REFRESH_OPTIONS.map((o) => (
                <option key={o.ms} value={o.ms}>
                  {o.ms === 0 ? 'Refresh off' : `Every ${o.label}`}
                </option>
              ))}
            </Select>
            <Button onClick={refresh} aria-label="Refresh now" disabled={isFetching} className="px-2.5">
              <RefreshCw className={cn('size-3.5', isFetching && 'animate-spin')} aria-hidden="true" />
              <span className="hidden sm:inline">Refresh</span>
            </Button>
          </>
        )}
      </div>
    </header>
  );
}
