import { useQuery } from '@tanstack/react-query';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { capture, recorded, snapshots } from '../../api/recording';
import { collectSnapshot } from '../../api/node';
import { NODES } from '../../config/nodes';
import { useSettings } from '../../hooks/useSettings';
import type { GroupView, ObservedEvent, RatePoint, Snapshot } from '../../types/telemetry';
import {
  buildGroupViews,
  computeRatePoint,
  detectEvents,
  summarizeAvailability,
  type AvailabilitySummary,
} from './derive';

const HISTORY_LIMIT = 180;
const EVENT_LIMIT = 200;

export type Connection = 'connecting' | 'connected' | 'degraded' | 'disconnected';

interface TelemetryValue {
  snapshot: Snapshot | null;
  groups: GroupView[];
  availability: AvailabilitySummary | null;
  history: RatePoint[];
  events: ObservedEvent[];
  connection: Connection;
  clusterName: string | null;
  isFetching: boolean;
  updatedAt: number | null;
  refresh: () => void;
}

const TelemetryContext = createContext<TelemetryValue | null>(null);

/**
 * Polls every configured node in one cancellable query and derives rates and
 * change events from consecutive snapshots. History and events live in memory
 * only: they describe what this tab has observed, not what the cluster stored.
 */
export function TelemetryProvider({ children }: { children: ReactNode }) {
  const { refreshMs } = useSettings();
  const replay = useQuery({
    queryKey: ['recording'],
    retry: false,
    queryFn: capture,
    enabled: recorded,
    staleTime: Infinity,
  });
  const frames = useMemo(() => (replay.data ? snapshots(replay.data) : []), [replay.data]);
  const query = useQuery({
    enabled: !recorded,
    queryKey: ['telemetry'],
    queryFn: ({ signal }) => collectSnapshot(NODES, signal),
    refetchInterval: refreshMs > 0 ? refreshMs : false,
    retry: false,
    staleTime: 0,
  });

  const [history, setHistory] = useState<RatePoint[]>([]);
  const [events, setEvents] = useState<ObservedEvent[]>([]);
  const previous = useRef<Snapshot | null>(null);

  useEffect(() => {
    const next = query.data;
    if (!next || previous.current?.at === next.at) return;
    const before = previous.current;
    previous.current = next;
    if (before) {
      const point = computeRatePoint(before, next);
      if (point) setHistory((h) => [...h, point].slice(-HISTORY_LIMIT));
    }
    const fresh = detectEvents(before, next);
    if (fresh.length > 0) setEvents((e) => [...fresh.reverse(), ...e].slice(0, EVENT_LIMIT));
  }, [query.data]);

  const snapshot = (recorded ? frames.at(-1) : query.data) ?? null;
  const recordedHistory = useMemo(
    () => frames.slice(1).flatMap((frame, i) => computeRatePoint(frames[i]!, frame) ?? []),
    [frames],
  );
  const recordedEvents = useMemo(
    () => frames.flatMap((frame, i) => detectEvents(frames[i - 1] ?? null, frame)).reverse(),
    [frames],
  );
  const groups = useMemo(() => (snapshot ? buildGroupViews(snapshot) : []), [snapshot]);
  const availability = useMemo(
    () => (snapshot ? summarizeAvailability(snapshot, groups) : null),
    [snapshot, groups],
  );

  const connection: Connection = !snapshot
    ? 'connecting'
    : (() => {
        const up = snapshot.nodes.filter((n) => n.reachable).length;
        return up === 0 ? 'disconnected' : up < snapshot.nodes.length ? 'degraded' : 'connected';
      })();

  const clusterName =
    snapshot?.nodes.find((n) => n.status)?.status?.cluster ??
    (snapshot && groups.length === 0 ? 'standalone' : null);
  const { refetch } = query;
  const refresh = useCallback(() => {
    if (!recorded) void refetch();
  }, [refetch]);

  const value = useMemo<TelemetryValue>(
    () => ({
      snapshot,
      groups,
      availability,
      history: recorded ? recordedHistory : history,
      events: recorded ? recordedEvents : events,
      connection,
      clusterName,
      isFetching: query.isFetching,
      updatedAt: query.dataUpdatedAt || null,
      refresh,
    }),
    [
      snapshot,
      groups,
      availability,
      recordedHistory,
      recordedEvents,
      history,
      events,
      connection,
      clusterName,
      query.isFetching,
      query.dataUpdatedAt,
      refresh,
    ],
  );
  if (recorded && replay.isError)
    return (
      <div className="m-6 notice">
        Recording unavailable.{' '}
        <button className="action" onClick={() => void replay.refetch()}>
          Retry
        </button>
      </div>
    );
  return <TelemetryContext.Provider value={value}>{children}</TelemetryContext.Provider>;
}

export function useTelemetry(): TelemetryValue {
  const value = useContext(TelemetryContext);
  if (!value) throw new Error('useTelemetry must be used inside TelemetryProvider');
  return value;
}
