import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Play, Pause, RotateCcw, ShieldCheck } from 'lucide-react';
import * as lab from '../api/proposed';
import { capture, recorded, snapshots } from '../api/recording';
import { collectSnapshot } from '../api/node';
import { describeError } from '../api/http';
import { NODES } from '../config/nodes';
import { Panel } from '../components/ui/Panel';
import { Button } from '../components/ui/Button';
import { Dialog } from '../components/ui/Dialog';
import { PageHeader } from '../components/PageHeader';
import { Topology } from '../features/cluster/Topology';
import { buildGroupViews } from '../features/telemetry/derive';
import { useTelemetry } from '../features/telemetry/TelemetryProvider';
import type { Snapshot } from '../types/telemetry';
import type { LabState, VerifyResult, FaultRequest } from '../types/lab';

function Layout({ snapshot, isolated = false }: { snapshot?: Snapshot | null; isolated?: boolean }) {
  const [focus, setFocus] = useState(1);
  const [group, setGroup] = useState(0);
  const groups = snapshot ? buildGroupViews(snapshot) : [];
  const g = groups.find((x) => x.id === group) ?? groups[0];
  const selected = g?.members.find((m) => m.nodeId === focus);
  return (
    <Panel
      title="Replication topology"
      description={
        isolated
          ? 'A network fault is active. HTTP responses alone cannot confirm quorum.'
          : g
            ? 'Term ' + g.term + ' · ' + g.reachable + ' reporting · ' + g.quorum + ' needed'
            : 'Waiting for reports'
      }
      actions={
        groups.length > 1 ? (
          <select
            aria-label="Raft group"
            className="field"
            value={group}
            onChange={(e) => setGroup(+e.target.value)}
          >
            {groups.map((x) => (
              <option key={x.id} value={x.id}>
                Group {x.id}
              </option>
            ))}
          </select>
        ) : null
      }
    >
      {snapshot ? (
        <div className="mesh">
          <Topology snapshot={snapshot} group={g} selectedNode={focus} onSelect={setFocus} />
        </div>
      ) : (
        <p className="note">Awaiting topology</p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-canvas p-3 font-mono text-xs">
        <span className="text-rivet-strong">Node {focus}</span>
        {selected ? (
          <>
            <span>{selected.role}</span>
            <span>Commit {selected.commit}</span>
            <span>Applied {selected.applied}</span>
            <span>Snapshot {selected.snapshot}</span>
          </>
        ) : (
          <span>No report</span>
        )}
      </div>
    </Panel>
  );
}

function Replay() {
  const q = useQuery({ queryKey: ['recording'], queryFn: capture, staleTime: Infinity });
  const frames = useMemo(() => (q.data ? snapshots(q.data) : []), [q.data]);
  const [index, seek] = useState(0);
  const [playing, play] = useState(false);
  const chapter = q.data?.frames
    .slice(0, index + 1)
    .reverse()
    .find((x) => x.title);
  const first = frames[0]?.at ?? 0;
  useEffect(() => {
    if (!playing) return;
    if (index >= frames.length - 1) {
      play(false);
      return;
    }
    const id = window.setTimeout(() => seek(index + 1), q.data?.frames[index]?.title ? 1750 : 450);
    return () => clearTimeout(id);
  }, [index, playing, frames.length, q.data]);
  if (!q.data) return <p className="note">{q.isError ? 'Recording unavailable.' : 'Loading recording…'}</p>;
  return (
    <>
      <PageHeader
        title="Failure Lab"
        description="Recorded experiment · Three local voters, one Raft group. Step through actual snapshots at presentation speed."
      />
      <div className="grid items-start gap-3 lg:grid-cols-[1fr_23rem]">
        <div className="space-y-3">
          <Layout snapshot={frames[index]} />
          <Panel
            title={chapter?.title ?? 'Cluster run'}
            actions={
              <span className="font-mono text-fg-muted">
                +{(((frames[index]?.at ?? first) - first) / 1000).toFixed(2)} s
              </span>
            }
          >
            <input
              className="w-full"
              type="range"
              aria-label="Recorded snapshot"
              min={0}
              max={frames.length - 1}
              value={index}
              onChange={(e) => {
                play(false);
                seek(+e.target.value);
              }}
            />
            <div className="mt-2 flex items-center gap-2">
              <Button
                variant="primary"
                onClick={() => {
                  if (index === frames.length - 1) seek(0);
                  play(!playing);
                }}
              >
                {playing ? <Pause size={15} /> : <Play size={15} />}
                {playing ? 'Pause' : 'Play run'}
              </Button>
              <Button
                disabled={!index}
                onClick={() => {
                  play(false);
                  seek(index - 1);
                }}
              >
                Back
              </Button>
              <Button
                disabled={index === frames.length - 1}
                onClick={() => {
                  play(false);
                  seek(index + 1);
                }}
              >
                Next
              </Button>
              <span className="ml-auto text-xs text-fg-muted">
                {index + 1} / {frames.length}
              </span>
            </div>
          </Panel>
        </div>
        <Panel title="Experiment log" description="Select a milestone to inspect the cluster." flush>
          {q.data.frames.map((frame, i) =>
            frame.title ? (
              <button
                className={'step ' + (frame === chapter ? 'selected' : '')}
                key={i}
                onClick={() => {
                  play(false);
                  seek(i);
                }}
              >
                <span className="font-mono text-xs text-fg-muted">
                  +{((frame.at - first) / 1000).toFixed(2)}s
                </span>
                {frame.title}
              </button>
            ) : null,
          )}
          <p className="note p-4">
            Only the local application can control Docker. This replay uses a separate test dataset.
          </p>
        </Panel>
      </div>
    </>
  );
}

const steps = [
  'Start a continuous writer',
  'Stop the elected leader',
  'Observe the new election',
  'Confirm majority writes',
  'Restart the stopped voter',
  'Wait for all voters to catch up',
  'Isolate each voter and observe a failed write',
  'Restore connectivity and verify acknowledged keys',
];
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function state(): Promise<LabState> {
  const r = await lab.fetchLabState();
  if (!r.available) throw Error(r.reason);
  return r.value;
}
async function until(test: () => Promise<boolean>, seconds = 22) {
  const untilTime = Date.now() + seconds * 1000;
  while (Date.now() < untilTime) {
    if (await test()) return;
    await pause(450);
  }
  throw Error('Condition not observed within ' + seconds + ' s. Inspect the lab state.');
}
function LiveLab() {
  const { snapshot, refresh } = useTelemetry();
  const caps = useQuery({
    queryKey: ['caps'],
    queryFn: async () => lab.fetchLabCapabilities(),
    retry: false,
    refetchInterval: 30000,
  });
  const info = caps.data?.available ? caps.data.value : null;
  const query = useQuery({
    queryKey: ['lab'],
    queryFn: state,
    enabled: !!info,
    refetchInterval: 2500,
    retry: false,
  });
  const current = query.data;
  const [target, setTarget] = useState(1);
  const [kind, setKind] = useState<'partition' | 'packet_loss' | 'latency'>('partition');
  const [delay, setDelay] = useState(150);
  const [loss, setLoss] = useState(15);
  const [rate, setRate] = useState(5);
  const [bytes, setBytes] = useState(64);
  const [prefix, setPrefix] = useState('lab/');
  const [ttl, setTtl] = useState('');
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmation, confirm] = useState<{ title: string; run: () => Promise<unknown> } | null>(null);
  const [verified, setVerified] = useState<VerifyResult>();
  const [step, setStep] = useState(-1);
  const [guided, setGuided] = useState(false);
  const cancel = useRef(false);
  useEffect(() => {
    cancel.current = false;
    return () => {
      cancel.current = true;
    };
  }, []);
  const writer = current?.writers.at(-1);
  const running = current?.writers.some((w) => w.running);
  const available = !!info && !!current && !query.isError;
  const blocked = busy || !available;
  const ask = (title: string, run: () => Promise<unknown>) => confirm({ title, run });
  async function act(run: () => Promise<unknown>) {
    setBusy(true);
    setFailure('');
    setMessage('');
    setVerified(undefined);
    try {
      await run();
      setMessage('Operation completed. Check the latest voter reports below.');
    } catch (error) {
      setFailure(describeError(error));
    } finally {
      setBusy(false);
      refresh();
      void query.refetch();
    }
  }
  const check = () => {
    if (cancel.current) throw Error('Experiment cancelled');
  };
  async function guide() {
    cancel.current = false;
    setGuided(true);
    setStep(0);
    const view = async () => {
      check();
      return buildGroupViews(await collectSnapshot(NODES))[0];
    };
    const synced = async () => {
      const g = await view();
      return (
        !!g &&
        g.reachable === 3 &&
        g.state === 'available' &&
        g.members.every(
          (m) =>
            m.healthy &&
            m.applied === g.members[0]?.commit &&
            m.commit === m.applied &&
            m.leader === g.leaderNode,
        )
      );
    };
    let changed = false;
    try {
      const before = await state();
      if (
        before.faults.length ||
        before.writers.some((w) => w.running) ||
        before.nodes.some((n) => n.container !== 'running')
      )
        throw Error('Start with three running voters, no faults and no active writer.');
      await until(synced, 10);
      const initial = await collectSnapshot(NODES);
      if (
        initial.nodes.some((n) => n.status?.cluster !== 'lab' || n.status.groups.length !== 1) ||
        NODES.map((n) => n.id)
          .sort()
          .join(',') !== '1,2,3'
      )
        throw Error('The guided experiment needs the three lab voters and one Raft group.');
      const old = (await view())?.leaderNode;
      if (!old) throw Error('No current leader');
      check();
      changed = true;
      const w = await lab.startWriter({ ratePerSecond: 3, keyPrefix: 'guide/', valueBytes: 32 });
      const count = async () => {
        check();
        return (await state()).writers.find((v) => v.id === w.id);
      };
      await until(async () => ((await count())?.acknowledged ?? 0) >= 3);
      check();
      setStep(1);
      await lab.stopNode(old);
      refresh();
      setStep(2);
      await until(async () => {
        const g = await view();
        return !!g?.leaderNode && g.leaderNode !== old && g.state === 'available';
      });
      setStep(3);
      const previous = (await count())!.acknowledged;
      await until(async () => ((await count())?.acknowledged ?? 0) > previous);
      check();
      setStep(4);
      await lab.startNode(old);
      refresh();
      setStep(5);
      await lab.stopWriter(w.id);
      const expected = (await count())?.acknowledged;
      await until(synced);
      check();
      setStep(6);
      await lab.injectFault({ kind: 'partition', sides: [[1], [2], [3]] });
      check();
      const probe = await lab.startWriter({ ratePerSecond: 1, keyPrefix: 'quorum-test/', valueBytes: 12 });
      await until(async () => {
        check();
        return (await state()).writers.some((v) => v.id === probe.id && v.failed > 0);
      });
      await lab.stopWriter(probe.id);
      setStep(7);
      await lab.restoreHealthyCluster();
      await until(synced);
      const result = await lab.verifyWrites(w.id);
      setVerified(result);
      if (result.missing || result.mismatched || !result.checked || result.checked !== expected)
        throw Error('Verification incomplete');
      changed = false;
      setStep(8);
    } finally {
      try {
        if (changed) await lab.restoreHealthyCluster();
      } finally {
        setGuided(false);
      }
    }
  }
  const fault: FaultRequest =
    kind === 'partition'
      ? { kind, sides: [[target], NODES.map((n) => n.id).filter((i) => i !== target)] }
      : kind === 'packet_loss'
        ? { kind, targets: [target], lossPercent: loss }
        : { kind, targets: [target], delayMs: delay };
  const canInject =
    kind === 'partition' ? info?.partition : kind === 'latency' ? info?.latency : info?.packetLoss;
  return (
    <>
      <PageHeader
        title="Failure Lab"
        description="Local Docker experiment · Changes affect the dedicated rivetkv-cluster project."
        actions={
          <div className="flex gap-2">
            {guided ? (
              <Button
                onClick={() => {
                  cancel.current = true;
                  setMessage('Cancelling and restoring…');
                }}
              >
                Cancel experiment
              </Button>
            ) : (
              <Button
                variant="primary"
                disabled={
                  blocked ||
                  !info?.partition ||
                  !info.writers ||
                  !info.verify ||
                  !info.startNode ||
                  !info.stopNode ||
                  !!running
                }
                onClick={() => ask('Run the guided failure experiment?', guide)}
              >
                Run guided demo
              </Button>
            )}
            <Button
              disabled={busy || !info?.restore}
              onClick={() =>
                ask('Clear faults, stop writers and start all voters?', lab.restoreHealthyCluster)
              }
            >
              <RotateCcw size={14} />
              Restore
            </Button>
          </div>
        }
      />
      {!available && (caps.isPending || (info && query.isPending)) ? (
        <p className="note">Connecting to the local controller…</p>
      ) : (
        !available && (
          <div className="notice">
            Lab unavailable. Start the isolated cluster and loopback controller with <code>make lab-up</code>{' '}
            and <code>make lab-controller</code>.{' '}
            <Button
              onClick={() => {
                void caps.refetch();
                void query.refetch();
              }}
            >
              Reconnect
            </Button>
          </div>
        )
      )}
      {failure && (
        <div className="notice text-bad" role="alert">
          {failure}
        </div>
      )}
      {message && (
        <div className="notice" role="status">
          {message}
        </div>
      )}
      {verified && (
        <div className="notice" role={verified.missing || verified.mismatched ? 'alert' : 'status'}>
          <ShieldCheck size={17} />
          Checked {verified.checked} · missing {verified.missing} · mismatched {verified.mismatched} ·{' '}
          {verified.durationMs} ms {verified.sample.join(', ')}
        </div>
      )}
      <div className="grid items-start gap-3 xl:grid-cols-[1.15fr_1fr]">
        <div className="space-y-3">
          <Layout snapshot={snapshot} isolated={!!current?.faults.length} />
          <Panel title="Voters" description="Container state is read directly from Docker.">
            {current?.nodes.map((n) => (
              <div key={n.id} className="setting border-b border-line py-2">
                Node {n.id}
                <span className={n.container === 'running' ? 'text-ok' : 'text-warn'}>{n.container}</span>
                {n.container === 'running' ? (
                  <Button
                    variant="danger"
                    disabled={blocked || !info?.stopNode}
                    onClick={() => ask('Stop node ' + n.id + '?', () => lab.stopNode(n.id))}
                  >
                    Stop
                  </Button>
                ) : (
                  <Button
                    disabled={blocked || !info?.startNode || n.container !== 'stopped'}
                    onClick={() => void act(() => lab.startNode(n.id))}
                  >
                    Start
                  </Button>
                )}
              </div>
            ))}
          </Panel>
        </div>
        <div className="space-y-3">
          <Panel
            title="Network faults"
            description="Partition one voter from both peers or impair its outgoing traffic."
          >
            <div className="toolbar">
              <select
                aria-label="Target voter"
                className="field"
                value={target}
                onChange={(e) => setTarget(+e.target.value)}
              >
                {NODES.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Network fault"
                value={kind}
                className="field"
                onChange={(e) => setKind(e.target.value as typeof kind)}
              >
                <option value="partition">Partition</option>
                <option value="latency">Latency</option>
                <option value="packet_loss">Packet loss</option>
              </select>
              {kind === 'latency' && (
                <label>
                  ms{' '}
                  <input
                    className="field w-24"
                    type="number"
                    min={1}
                    max={3000}
                    value={delay}
                    onChange={(e) => setDelay(+e.target.value)}
                  />
                </label>
              )}
              {kind === 'packet_loss' && (
                <label>
                  %{' '}
                  <input
                    className="field w-20"
                    type="number"
                    min={1}
                    max={100}
                    value={loss}
                    onChange={(e) => setLoss(+e.target.value)}
                  />
                </label>
              )}
              <Button
                variant="danger"
                disabled={blocked || !canInject}
                onClick={() =>
                  ask('Apply ' + kind.replace('_', ' ') + ' to node ' + target + '?', () =>
                    lab.injectFault(fault),
                  )
                }
              >
                Apply
              </Button>
            </div>
            {current?.faults.map((f) => (
              <div className="setting" key={f.id}>
                <span className="text-warn">
                  {f.kind} ·{' '}
                  {f.kind === 'partition' ? f.sides.map((s) => s.join(',')).join(' / ') : f.targets.join(',')}
                </span>
                <Button disabled={blocked} onClick={() => void act(() => lab.clearFault(f.id))}>
                  Clear
                </Button>
              </div>
            ))}
            {available && !current?.faults.length && <span className="note">No active faults</span>}
          </Panel>
          <Panel
            title="Continuous writes"
            description="Writes use unique keys. Expired keys count as missing during verification."
          >
            <div className="grid grid-cols-2 gap-3">
              <label>
                Keys per second
                <input
                  className="field w-full"
                  type="number"
                  min={1}
                  max={100}
                  value={rate}
                  onChange={(e) => setRate(+e.target.value)}
                />
              </label>
              <label>
                Value bytes
                <input
                  className="field w-full"
                  type="number"
                  min={0}
                  max={65536}
                  value={bytes}
                  onChange={(e) => setBytes(+e.target.value)}
                />
              </label>
              <label>
                Prefix
                <input className="field w-full" value={prefix} onChange={(e) => setPrefix(e.target.value)} />
              </label>
              <label>
                TTL
                <input
                  className="field w-full"
                  value={ttl}
                  placeholder="No expiry"
                  onChange={(e) => setTtl(e.target.value)}
                />
              </label>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {writer?.running ? (
                <Button disabled={blocked} onClick={() => void act(() => lab.stopWriter(writer.id))}>
                  Stop writer
                </Button>
              ) : (
                <Button
                  disabled={blocked || !info?.writers}
                  onClick={() =>
                    ask('Start writing test keys?', () =>
                      lab.startWriter({
                        ratePerSecond: rate,
                        keyPrefix: prefix,
                        valueBytes: bytes,
                        ...(ttl ? { ttl } : {}),
                      }),
                    )
                  }
                >
                  Start writer
                </Button>
              )}
              <Button
                disabled={blocked || !writer || !info?.verify || !!running}
                onClick={() => void act(async () => setVerified(await lab.verifyWrites(writer?.id)))}
              >
                Verify last writer
              </Button>
            </div>
            {current?.writers
              .slice(-3)
              .reverse()
              .map((w) => (
                <p className="note" key={w.id}>
                  {w.keyPrefix} · {w.running ? 'running' : 'stopped'} · {w.attempted} attempts ·{' '}
                  {w.acknowledged} acknowledged · {w.failed} failed {w.lastError}
                </p>
              ))}
          </Panel>
          <Panel
            title="Guided experiment"
            description={
              step === 8
                ? 'All original writer acknowledgements verified.'
                : 'Each step waits for observed state.'
            }
          >
            {steps.map((title, i) => (
              <div
                key={title}
                className={
                  'py-1 ' + (i === step ? 'text-rivet-strong' : i < step ? 'text-ok' : 'text-fg-muted')
                }
              >
                {i + 1}. {title}
              </div>
            ))}
          </Panel>
        </div>
      </div>
      {confirmation && (
        <Dialog title={confirmation.title} onClose={() => confirm(null)}>
          <p className="mb-4">
            This changes the local test cluster. A loss of quorum temporarily prevents reads and writes. Test
            data stays in the cluster after restoration.
          </p>
          <div className="flex justify-end gap-2">
            <Button onClick={() => confirm(null)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={() => {
                const fn = confirmation.run;
                confirm(null);
                void act(fn);
              }}
            >
              Confirm
            </Button>
          </div>
        </Dialog>
      )}
    </>
  );
}
export function FailureLab() {
  return recorded ? <Replay /> : <LiveLab />;
}
