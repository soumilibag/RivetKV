import { ServerCrash, WifiOff } from 'lucide-react';
import { recorded } from '../api/recording';
import { Link } from 'react-router-dom';
import { lazy, Suspense } from 'react';
import { PageHeader } from '../components/PageHeader';
import { Panel } from '../components/ui/Panel';
import { EmptyState, ErrorNotice } from '../components/ui/States';
import { NODES, nodeLabel } from '../config/nodes';
import { EventList } from '../features/overview/EventList';
import { GroupsTable } from '../features/overview/GroupsTable';
import { MetricTiles } from '../features/overview/MetricTiles';
import { NodeHealthTable } from '../features/overview/NodeHealthTable';
import { useTelemetry } from '../features/telemetry/TelemetryProvider';
import { useSettings } from '../hooks/useSettings';

// Recharts is the heaviest dependency; load it only when this page renders.
const ThroughputChart = lazy(() =>
  import('../features/overview/ThroughputChart').then((m) => ({ default: m.ThroughputChart })),
);

export function OverviewPage() {
  const { snapshot, groups, availability, history, events, connection } = useTelemetry();
  const { scope } = useSettings();
  const scopeText = scope === 'all' ? 'all nodes' : nodeLabel(scope);

  return (
    <>
      <PageHeader
        title="Overview"
        actions={
          <Link to="/failure-lab" className="action">
            {recorded ? 'Replay leader failure' : 'Open Failure Lab'}
          </Link>
        }
        description={
          recorded
            ? 'Recorded on a real three-voter RivetKV cluster. Explore the final state or replay the election.'
            : `Telemetry from ${NODES.length} configured node${NODES.length === 1 ? '' : 's'}. Storage and request figures cover ${scopeText}; availability always covers the cluster.`
        }
      />

      {connection === 'disconnected' ? (
        <div className="mb-3">
          <ErrorNotice title="No node answered the last poll">
            Start the cluster with <code className="font-mono">make cluster-up</code> and confirm the node
            URLs in <code className="font-mono">RIVETKV_NODES</code>. The dashboard keeps polling.
          </ErrorNotice>
        </div>
      ) : null}

      <div className="flex flex-col gap-3">
        <MetricTiles
          snapshot={snapshot}
          groups={groups}
          availability={availability}
          history={history}
          scope={scope}
        />

        <div className="grid gap-3 lg:grid-cols-3">
          <Panel
            className="lg:col-span-2"
            title="Request throughput"
            description={`Requests per second handled by ${scopeText}, from counter deltas between polls`}
          >
            <Suspense fallback={<div className="h-56" aria-busy="true" />}>
              <ThroughputChart history={history} scope={scope} />
            </Suspense>
          </Panel>
          <Panel
            title="Recent cluster events"
            actions={
              <Link className="action" to="/events">
                Logs
              </Link>
            }
            description="Changes between samples"
            flush
          >
            <div className="max-h-[248px] overflow-y-auto">
              <EventList events={events} />
            </div>
          </Panel>
        </div>

        <Panel
          title="Raft groups"
          description="Leadership is per group. Indexes are from each group's leader."
          flush
        >
          {groups.length > 0 ? (
            <GroupsTable groups={groups} />
          ) : (
            <EmptyState
              icon={snapshot ? ServerCrash : WifiOff}
              title={snapshot ? 'No Raft groups reported' : 'Waiting for the first poll'}
            >
              {snapshot
                ? 'No reachable node returned groups from GET /v1/cluster. The server may be running standalone or every node is down.'
                : undefined}
            </EmptyState>
          )}
        </Panel>

        <Panel title="Node health" description="One row per configured node" flush>
          {snapshot ? (
            <NodeHealthTable snapshot={snapshot} history={history} />
          ) : (
            <EmptyState icon={WifiOff} title="Waiting for the first poll" />
          )}
        </Panel>
      </div>
    </>
  );
}
