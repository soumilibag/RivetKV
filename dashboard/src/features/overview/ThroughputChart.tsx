import { Activity } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { EmptyState } from '../../components/ui/States';
import { nodeLabel } from '../../config/nodes';
import type { RatePoint, Scope } from '../../types/telemetry';
import { formatClock, formatRate } from '../../utils/format';
import { pointThroughput } from '../telemetry/derive';

export function ThroughputChart({ history, scope }: { history: RatePoint[]; scope: Scope }) {
  const data = history.map((p) => ({ at: p.at, rps: pointThroughput(p, scope) }));
  if (data.length < 2) {
    return (
      <EmptyState icon={Activity} title="Collecting samples">
        Throughput is the change in rivetkv_requests_total between polls, so the first point appears after the second poll.
      </EmptyState>
    );
  }
  const last = data.at(-1)?.rps;
  return (
    <div className="h-56 w-full" role="img" aria-label={`Requests per second for ${scope === 'all' ? 'all nodes' : nodeLabel(scope)}. Latest ${last == null ? 'unavailable' : formatRate(last)} per second.`}>
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--color-line)" vertical={false} />
          <XAxis dataKey="at" type="number" scale="time" domain={['dataMin', 'dataMax']} tickFormatter={formatClock} tick={{ fill: 'var(--color-fg-dim)', fontSize: 11 }} stroke="var(--color-line-strong)" minTickGap={48} />
          <YAxis width={44} allowDecimals tick={{ fill: 'var(--color-fg-dim)', fontSize: 11 }} stroke="var(--color-line-strong)" domain={[0, 'auto']} tickFormatter={(v: number) => formatRate(v)} />
          <Tooltip
            isAnimationActive={false}
            contentStyle={{ background: 'var(--color-raised)', border: '1px solid var(--color-line-strong)', borderRadius: 4, fontSize: 12 }}
            labelStyle={{ color: 'var(--color-fg-muted)' }}
            labelFormatter={(v) => formatClock(Number(v))}
            formatter={(v) => [typeof v === 'number' ? `${formatRate(v)} req/s` : 'no data', 'Throughput']}
          />
          <Line type="linear" dataKey="rps" stroke="var(--color-rivet)" strokeWidth={1.75} dot={false} isAnimationActive={false} connectNulls={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
